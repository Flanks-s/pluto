'use strict';

const { createHash } = require('node:crypto');
const { mkdir, readFile, rename, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { generateTitle, titleInput, userTitleItem } = require('./core-title.cjs');
const { shortNameCache } = require('./core-title-short-names.cjs');
const { provisionalHistory } = require('./core-title-evidence.cjs');

// S3002-08 review: fresh titles have a runaway guard; history backfill has
// its own smaller UTC-day budget. Q15's six requests apply to the test slot.
const dailyLimits = { fresh: 100, backfill: 20 };
const testSlotLimit = 6;
const sourceOf = candidate => candidate.historical ? 'backfill' : 'fresh';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const utcDay = () => new Date().toISOString().slice(0, 10);
const sameInput = (candidate, item) => item?.prompt === candidate.prompt &&
  (!candidate.clientUserMessageId || !item.clientId || item.clientId === candidate.clientUserMessageId);

class TitleReceipts {
  #file;
  #data;
  #tail = Promise.resolve();

  constructor(directory, home) {
    this.#file = path.join(directory, `${digest(home)}.json`);
  }

  edit(change) {
    const next = this.#tail.then(async () => {
      if (!this.#data) {
        const raw = await readFile(this.#file, 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        this.#data = raw === undefined ? { jobs: {}, manual: {} } : JSON.parse(raw);
        const jobs = Object.values(this.#data.jobs);
        if (jobs.some(job => job.state === 'pending')) {
          for (const job of jobs) if (job.state === 'pending') job.state = 'outcome-unknown';
          await this.#save(this.#data);
        }
      }
      const updated = structuredClone(this.#data);
      const result = change(updated);
      if (result !== undefined) {
        await this.#save(updated);
        this.#data = updated;
      }
      return result;
    });
    this.#tail = next.catch(() => {});
    return next;
  }

  async #save(data) {
    await mkdir(path.dirname(this.#file), { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(data), { mode: 0o600, flush: true });
    await rename(temporary, this.#file);
  }
}

class CoreTitleJobs {
  #created = new Set();
  #first = new Map();
  #manual = new Set();
  #serial = new Map();
  #queue = new Map();
  #active;
  #work;
  #scan;
  #scanAgain = false;
  #budgetTimer;
  #budgetDays = new Map();
  #receipts;
  #home;
  #storageFailed = false;
  #policy = { fresh: true, backfill: undefined };
  #linked = false;

  constructor({ options, coreDir, test, access, signal, log }) {
    Object.assign(this, { options, coreDir, test, access, signal, log });
  }

  /** The window's Chat titles switches. Off drops what is queued for that kind and stops its running job unless the
   *  name is already being written; backfill turned on while connected scans once. */
  policy({ fresh, backfill } = {}) {
    const was = this.#policy.backfill;
    this.#policy = { fresh: fresh !== false, backfill: backfill === true };
    for (const [threadId, candidate] of this.#queue) if (!this.#allowed(candidate)) this.#queue.delete(threadId);
    if (!this.#policy.fresh) this.#first.clear();
    if (this.#active && !this.#allowed(this.#active) && !this.#active.saving) this.#active.cancel.abort();
    if (this.#policy.backfill && was !== true && this.#linked) this.connected();
  }

  #allowed(candidate) {
    return candidate.historical ? this.#policy.backfill === true : this.#policy.fresh;
  }

  created(thread) {
    if (typeof thread?.id === 'string' && thread.name === thread.id.slice(-8)) this.#created.add(thread.id);
  }

  async #scope() {
    const context = await this.access();
    if (!this.#receipts) {
      this.#home = context.home;
      this.#receipts = new TitleReceipts(this.options.dataDir, context.home);
    }
    if (this.#home !== context.home) throw new Error('Title storage scope changed.');
    return context;
  }

  // WebUI's first turn, manual name writes and the guarded automatic read/set
  // share a per-thread queue. The model executes outside the queue.
  #withThread(threadId, run) {
    const tail = this.#serial.get(threadId) ?? Promise.resolve();
    const next = tail.catch(() => {}).then(run);
    this.#serial.set(threadId, next);
    return next.finally(() => {
      if (this.#serial.get(threadId) === next) this.#serial.delete(threadId);
    });
  }

  #block(threadId) {
    this.#created.delete(threadId);
    this.#manual.add(threadId);
    this.#first.delete(threadId);
    this.#queue.delete(threadId);
    if (this.#active?.threadId === threadId && !this.#active.saving) this.#active.cancel.abort();
  }

  rename(threadId, run) {
    this.#block(threadId);
    return this.#withThread(threadId, async () => {
      try {
        await this.#scope();
        await this.#receipts.edit(data => { data.manual[digest(threadId)] = true; return true; });
      } catch {
        this.#storageFailed = true;
        this.log('OC_TITLE_MANUAL_RECEIPT_FAILED');
      }
      return run();
    });
  }

  start({ threadId, input, clientUserMessageId }, run) {
    if (!this.#policy.fresh || !this.#created.has(threadId) || this.#manual.has(threadId)) return run();
    return this.#withThread(threadId, async () => {
      let candidate;
      if (!this.#first.has(threadId) && !this.#manual.has(threadId)) {
        try {
          const context = await this.#scope();
          const [session, thread] = await Promise.all([context.session(threadId), context.read(threadId)]);
          const initial = threadId.slice(-8);
          if (session?.autoName === true && session.name === initial && thread?.id === threadId && thread.name === initial) {
            const first = titleInput(input[0].text);
            if (first.prompt) {
              candidate = { threadId, ...first, instance: context.instance, clientUserMessageId };
              this.#first.set(threadId, candidate);
            }
          }
        } catch { /* Title admission must leave the chat send available. */ }
      }
      try {
        const result = await run();
        const turnId = result?.turn?.id ?? result?.turnId;
        if (candidate && typeof turnId === 'string' && turnId && !this.#manual.has(threadId) &&
            (!candidate.turnId || candidate.turnId === turnId)) {
          candidate.turnId = turnId;
          if (!candidate.itemId && Array.isArray(result.turn?.items)) {
            candidate.itemId = result.turn.items.map(userTitleItem).find(item => sameInput(candidate, item))?.itemId;
          }
          this.#enqueue(candidate);
        }
        return result;
      } catch (error) {
        if (candidate && error.details?.requestSent === false && !candidate.itemId) this.#first.delete(threadId);
        throw error;
      }
    });
  }

  event(event, instance) {
    const { method, params: p } = event;
    const id = p?.threadId;
    const candidate = this.#first.get(id);
    const target = this.#active?.threadId === id ? this.#active : candidate ?? this.#queue.get(id);
    if (target && (method === 'thread/archived' || method === 'thread/deleted' ||
        method === 'thread/name/updated' && !target.saving &&
        ![target.provisional, id.slice(-8), '', null, undefined].includes(p.threadName ?? p.name))) {
      this.#block(id);
      return;
    }
    if (!candidate || candidate.instance !== instance || candidate.itemId) return;
    const isItem = method === 'item/started' || method === 'item/completed';
    const turnId = isItem ? p.turnId : method === 'turn/completed' ? p.turn?.id : undefined;
    if (typeof turnId !== 'string' || !turnId || (candidate.turnId && candidate.turnId !== turnId)) return;
    const items = isItem ? [p.item] : p.turn?.items;
    if (!Array.isArray(items)) return;
    const item = items.map(userTitleItem).find(row => sameInput(candidate, row));
    if (item) {
      candidate.turnId = turnId;
      candidate.itemId = item.itemId;
      this.#enqueue(candidate);
    }
  }

  connected() {
    this.#linked = true;
    this.#drain();
    if (this.test || this.signal.aborted || this.#policy.backfill !== true) return;
    if (this.#scan) { this.#scanAgain = true; return; }
    this.#scan = this.#backfill().catch(() => {}).finally(() => {
      this.#scan = undefined;
      if (this.#scanAgain) {
        this.#scanAgain = false;
        this.connected();
      }
    });
  }

  async #backfill() {
    const context = await this.#scope();
    await this.#receipts.edit(() => {});
    const found = new Map();
    for await (const candidate of provisionalHistory(this.coreDir, this.signal)) {
      if (!this.#manual.has(candidate.threadId)) found.set(candidate.threadId, candidate);
    }
    // Confirm the thread is unarchived in the current Core scope. The current
    // name and first item still need to agree with the retained launch trace.
    let cursor;
    const seen = new Set();
    while (found.size) {
      const page = await context.rpc('thread/list', {
        archived: false, useStateDbOnly: true, sortKey: 'created_at', sortDirection: 'desc', limit: 100, cursor,
      });
      for (const row of page.data) {
        const candidate = found.get(row.id);
        if (candidate && row.name === candidate.provisional) {
          this.#enqueue({ ...candidate, instance: context.instance, createdAt: row.createdAt ?? 0 });
          found.delete(row.id);
        }
      }
      cursor = page.nextCursor;
      if (!cursor || seen.has(cursor)) break;
      seen.add(cursor);
    }
  }

  #enqueue(candidate) {
    const { threadId } = candidate;
    const queued = this.#queue.get(threadId);
    const active = this.#active?.threadId === threadId ? this.#active : undefined;
    if (this.#allowed(candidate) && !this.#manual.has(threadId) && !active?.itemId &&
        (!candidate.historical || !queued)) {
      this.#queue.set(threadId, candidate);
      this.#drain();
    }
  }

  #drain() {
    if (this.#work || this.signal.aborted || this.#storageFailed || !this.#queue.size) return;
    const day = utcDay();
    let next;
    for (const candidate of this.#queue.values()) {
      if (this.#budgetDays.get(sourceOf(candidate)) === day || !this.#allowed(candidate)) continue;
      if (!candidate.historical) {
        next = candidate;
        break;
      }
      if (!next || candidate.createdAt > next.createdAt) next = candidate;
    }
    if (!next) return;
    this.#work = this.#runNext(next).catch(error => {
      if (!this.signal.aborted && error.name !== 'AbortError') this.log('OC_TITLE_JOB_STOPPED');
    }).finally(() => {
      this.#work = undefined;
      this.#drain();
    });
  }

  #defer(candidate, source, day) {
    this.#queue.set(candidate.threadId, candidate);
    this.#budgetDays.set(source, day);
    this.#budgetTimer ??= setTimeout(() => {
      this.#budgetTimer = undefined;
      this.#drain();
    }, Date.parse(day) + 86_400_000 - Date.now()).unref();
  }

  async #runNext(candidate) {
    const { threadId } = candidate;
    const source = sourceOf(candidate);
    this.#queue.delete(threadId);
    const cancel = new AbortController();
    const signal = AbortSignal.any([this.signal, cancel.signal]);
    const target = this.#active = { ...candidate, cancel };
    try {
      const context = await this.#scope();
      if (context.instance !== target.instance) return;
      const admit = async () => {
        signal.throwIfAborted();
        await context.check(signal);
        signal.throwIfAborted();
      };
      const matches = async (allowEmpty = false) => {
        const thread = await context.read(threadId, signal);
        return thread?.id === threadId && !thread.archived &&
          (thread.name === target.provisional || allowEmpty && (thread.name === '' || thread.name == null));
      };
      const already = await this.#receipts.edit(data => {
        if (data.manual[digest(threadId)] || Object.values(data.jobs).some(job => job.threadId === threadId)) return 'skip';
      });
      if (already || this.#manual.has(threadId) || !await matches()) return;
      if (!target.historical) {
        const session = await context.session(threadId, signal);
        if (session?.autoName !== false || session.name !== target.sessionName) return;
      }
      target.itemId ??= candidate.itemId;
      if (!target.itemId || target.historical) {
        const { data: turns } = await context.rpc('thread/turns/list', {
          threadId, limit: 1, sortDirection: 'asc', itemsView: 'summary',
        }, signal);
        if (turns[0]?.id !== target.turnId) return;
        const { data: rows } = await context.rpc('thread/items/list', {
          threadId, turnId: target.turnId, limit: 8, sortDirection: 'asc',
          deferOutput: { commandExecution: true, mcpToolCall: true },
        }, signal);
        const first = userTitleItem(rows.find(row => row.turnId === target.turnId && row.item?.type === 'userMessage')?.item);
        if (!sameInput(target, first) || (target.itemId && target.itemId !== first.itemId)) return;
        target.itemId = first.itemId;
      }
      await admit();
      const key = digest([threadId, target.itemId]);
      let reserved = false;
      const reserve = async () => {
        await admit();
        if (!await matches()) throw new Error('The provisional title changed.');
        await this.#receipts.edit(data => {
          const jobs = Object.values(data.jobs);
          if (this.#manual.has(threadId) || data.manual[digest(threadId)] || jobs.some(job => job.threadId === threadId)) return;
          const day = utcDay();
          // Round-one receipts have no source. Count them toward either
          // production limit on the day they were reserved.
          const used = this.test ? jobs.length : jobs.filter(job =>
            job.day === day && (job.source === undefined || job.source === source)).length;
          if (used >= (this.test ? testSlotLimit : dailyLimits[source])) {
            if (!this.test) this.#defer(candidate, source, day);
            return;
          }
          data.jobs[key] = { threadId, itemId: target.itemId, source, day, state: 'pending' };
          return true;
        }).then(result => { reserved = result === true; });
        if (!reserved) throw new Error('Title request was not reserved.');
      };
      let result;
      try {
        result = await generateTitle({ prompt: target.prompt }, {
          ...this.options, dataDir: path.join(this.options.dataDir, 'scratch'),
          resolveHome: async () => context.home, signal, admit: reserve, log: this.log,
        });
      } catch (error) {
        if (reserved) await this.#receipts.edit(data => {
          Object.assign(data.jobs[key], { state: error.details?.requestSent === null ? 'outcome-unknown' : 'failed' });
          return true;
        });
        return;
      }
      await this.#receipts.edit(data => {
        Object.assign(data.jobs[key], { state: 'generated', generation: result.threadId, usage: result.usage });
        return true;
      });
      if (result.short && !signal.aborted) {
        try {
          const cache = await shortNameCache(this.options.dataDir, context.home);
          // The title event can arrive before the setter replies. Make its exact-title cache entry readable first.
          await cache.save({ id: threadId, title: result.title }, result.short);
        } catch { this.log('OC_TITLE_SHORT_CACHE_FAILED'); }
      }
      await this.#withThread(threadId, async () => {
        if (signal.aborted || this.#manual.has(threadId)) return;
        await admit();
        if (!await matches(true) || signal.aborted || this.#manual.has(threadId)) return;
        target.saving = true;
        // Once dispatched, wait for the setter before allowing a manual write
        // through. Cancelling its HTTP response would release the queue early.
        await context.save(threadId, result.title, this.signal);
        this.log('OC_TITLE_SAVED');
      });
    } finally {
      this.#active = undefined;
      if (target.itemId) {
        this.#created.delete(threadId);
        this.#first.delete(threadId);
      }
    }
  }

  disconnect() {
    this.#linked = false;
    this.#active?.cancel.abort();
  }

  async close() {
    clearTimeout(this.#budgetTimer);
    this.disconnect();
    await this.#work;
    await this.#scan;
  }
}

module.exports = { CoreTitleJobs };
