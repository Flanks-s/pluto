'use strict';

const { constants } = require('node:fs');
const { open, opendir } = require('node:fs/promises');
const path = require('node:path');
const { resolveCodexHome } = require('./codex-home.cjs');

const CHUNK_BYTES = 64 * 1024;
const TAIL_BYTES = 16 * 1024 * 1024;
const readFlags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);
const missing = error => ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code);

async function findRollout(root, suffix) {
  const dir = await opendir(root).catch(error => { if (!missing(error)) throw error; });
  if (!dir) return;
  for await (const entry of dir) {
    const file = path.join(root, entry.name);
    if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith(suffix)) return file;
    if (entry.isDirectory()) {
      const found = await findRollout(file, suffix);
      if (found) return found;
    }
  }
}

function tokenCount(line) {
  if (!line.includes('"token_count"')) return;
  let event;
  try { event = JSON.parse(line.toString('utf8')); }
  catch { return; } // The writer may not have finished the final JSONL record.
  if (event?.type !== 'event_msg' || event.payload?.type !== 'token_count') return;
  const info = event.payload.info;
  const totalTokens = info?.last_token_usage?.total_tokens;
  const modelContextWindow = info?.model_context_window;
  if (Number.isSafeInteger(totalTokens) && totalTokens >= 0 &&
      Number.isSafeInteger(modelContextWindow) && modelContextWindow > 0) {
    return { last: { totalTokens }, modelContextWindow };
  }
}

async function readTokenCountTail(file, size) {
  const floor = Math.max(0, size - TAIL_BYTES);
  const suffix = [];
  for (let end = size; end > floor;) {
    const start = Math.max(floor, end - CHUNK_BYTES);
    const chunk = Buffer.allocUnsafe(end - start);
    const { bytesRead } = await file.read(chunk, 0, chunk.length, start);
    if (bytesRead !== chunk.length) throw new Error('The rollout changed during the read.');
    let lineEnd = chunk.length;
    for (let sep = chunk.lastIndexOf(10); sep >= 0; sep = sep > 0 ? chunk.lastIndexOf(10, sep - 1) : -1) {
      const prefix = chunk.subarray(sep + 1, lineEnd);
      const usage = tokenCount(suffix.length ? Buffer.concat([prefix, ...suffix.reverse()]) : prefix);
      if (usage) return usage;
      suffix.length = 0;
      lineEnd = sep;
    }
    if (lineEnd) suffix.push(chunk.subarray(0, lineEnd));
    end = start;
  }
  if (floor === 0) return tokenCount(Buffer.concat(suffix.reverse()));
}

class RolloutUsageReader {
  #paths = new Map();
  #cache = new Map();
  #resolveHome;
  #home;

  constructor(resolveHome = resolveCodexHome) {
    this.#resolveHome = resolveHome;
  }

  remember(thread) {
    if (typeof thread?.id !== 'string' || !/^[\w-]{1,128}$/.test(thread.id)) return;
    const file = thread.path;
    this.#paths.set(thread.id, typeof file === 'string' && path.isAbsolute(file) && path.extname(file) === '.jsonl'
      ? file : undefined);
  }

  async read(id) {
    // Only the thread ID crosses IPC. A path can only come from a successful Core read.
    if (typeof id !== 'string' || !this.#paths.has(id)) return { status: 'no-rollout' };
    const cached = this.#cache.get(id);
    const paths = new Set([this.#paths.get(id), cached?.path]);
    try {
      for (const file of paths) {
        if (!file) continue;
        const result = await this.#readFile(id, file);
        if (result) return result;
      }
      const home = await (this.#home ??= this.#resolveHome());
      for (const folder of ['sessions', 'archived_sessions']) {
        const file = await findRollout(path.join(home, folder), `-${id}.jsonl`);
        if (file && !paths.has(file)) {
          const result = await this.#readFile(id, file);
          if (result) return result;
        }
      }
    } catch {
      return { status: 'unreadable' };
    }
    this.#cache.delete(id);
    return { status: 'no-rollout' };
  }

  async #readFile(id, filename) {
    const file = await open(filename, readFlags).catch(error => { if (!missing(error)) throw error; });
    if (!file) return;
    try {
      const info = await file.stat();
      if (!info.isFile()) return;
      const { size, mtimeMs, dev, ino } = info;
      const cached = this.#cache.get(id);
      if (cached?.path === filename && cached.size === size && cached.mtimeMs === mtimeMs &&
          cached.dev === dev && cached.ino === ino) return cached.result;
      const usage = await readTokenCountTail(file, size);
      const result = usage ? { status: 'known', usage } : { status: 'no-token-count' };
      this.#cache.set(id, { path: filename, size, mtimeMs, dev, ino, result });
      return result;
    } finally {
      await file.close();
    }
  }
}

module.exports = { RolloutUsageReader, readTokenCountTail };
