'use strict';

const { createReadStream } = require('node:fs');
const { readFile, readdir, stat } = require('node:fs/promises');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { userTitleItem } = require('./core-title.cjs');

// Scan only WebUI's own retained live launches. Bound migration reads because
// Core's logs can contain arbitrarily large tool results.
const maxLogBytes = 32 * 1024 * 1024;
const maxSessionsBytes = 4 * 1024 * 1024;

async function* provisionalHistory(root, signal) {
  const dirs = await readdir(root, { withFileTypes: true });
  for (const dir of dirs.reverse()) {
    signal.throwIfAborted();
    if (!dir.isDirectory() || !/^live-[A-Za-z0-9]{6}$/.test(dir.name)) continue;
    const folder = path.join(root, dir.name);
    try {
      yield* await readLaunch(folder, signal);
    } catch (error) {
      signal.throwIfAborted();
      // Missing, oversized or incomplete traces provide no provenance.
    }
  }
}

async function readLaunch(folder, signal) {
  const file = path.join(folder, 'sessions.json');
  if ((await stat(file)).size > maxSessionsBytes) return [];
  const sessions = JSON.parse(await readFile(file, { encoding: 'utf8', signal }));
  const expected = new Map(Object.values(sessions).filter(s => s?.autoName === false && typeof s.id === 'string' &&
    typeof s.name === 'string' && s.name && s.name !== s.id.slice(-8)).map(s => [s.id, s.name]));
  if (!expected.size) return [];
  const log = path.join(folder, 'events.jsonl');
  const size = (await stat(log)).size;
  if (!size || size > maxLogBytes) return [];
  const source = createReadStream(log, { end: size - 1, signal });
  const lines = createInterface({ input: source, crlfDelay: Infinity });
  const found = new Map();
  let previous = 0;
  try {
    for await (const line of lines) {
      const { id, method, params: p } = JSON.parse(line);
      if (id !== ++previous) return [];
      const threadId = p?.threadId ?? (method === 'thread/started' ? p?.thread?.id : undefined);
      if (!expected.has(threadId)) continue;
      if (method === 'thread/started' && !found.has(threadId)) {
        found.set(threadId, { threadId, names: [] });
      }
      const entry = found.get(threadId);
      if (!entry) continue;
      if (method === 'thread/name/updated') {
        entry.names.push(p.threadName ?? p.name);
        if (entry.names.length > 2 || entry.turnId) expected.delete(threadId);
      }
      if (method === 'thread/archived' || method === 'thread/deleted') expected.delete(threadId);
      if (method === 'turn/started' && !entry.turnId) {
        if (entry.names.length !== 2) expected.delete(threadId);
        entry.turnId = p.turn?.id;
      }
      if (!entry.first) {
        const item = (method === 'item/started' || method === 'item/completed') ? p.item :
          method === 'turn/completed' ? p.turn?.items?.find(i => i?.type === 'userMessage') : undefined;
        if (item?.type === 'userMessage') {
          const turnId = method === 'turn/completed' ? p.turn.id : p.turnId;
          if (!entry.turnId || turnId !== entry.turnId) expected.delete(threadId);
          entry.first = userTitleItem(item);
        }
      }
    }
  } finally {
    lines.close();
    source.destroy();
  }
  return [...found.values()].flatMap(({ threadId, turnId, names, first }) => {
    if (turnId && first && first.sessionName === expected.get(threadId) && names[0] === threadId.slice(-8) &&
        names[1] === first.provisional) {
      return [{ threadId, turnId, ...first, historical: true }];
    }
    return [];
  });
}

module.exports = { provisionalHistory };
