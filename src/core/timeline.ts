import type { Conversation, PlanStep, SubAgent, TranscriptItem } from '../store/types';
import { workedFor } from './duration.ts';
import { array, childStates, epochMs, num, record, runOf, str, textParts, transcriptRow } from './normalize.ts';
import type { HistoryDirection } from './history.ts';
import type { CoreQuote } from './resources';
import type { CoreContextProjection, CoreEvent, CoreItem, CoreItemRow, CoreRolloutUsage, CoreTurn, MissingRolloutUsage } from './wire.ts';
import { isRequestRecord, type RequestRecord } from '../store/requestRecords.ts';

interface Entry {
  row: TranscriptItem;
  event: number;
  final: boolean;
  startedHere?: boolean;
  summary?: string[];
  askedAt?: number;
  followsItem?: string;
}
interface Turn {
  wire: CoreTurn;
  keys: string[];
  event: number;
  hasRequests?: boolean;
  hasOlderItems?: boolean;
  hasNewerItems?: boolean;
}

export const terminal = (status: string) => ['completed', 'failed', 'interrupted', 'cancelled'].includes(status);
const itemKey = (turnId: string, id: string) => JSON.stringify([turnId, id]);

function contextFraction(value: unknown) {
  const usage = record(value);
  const tokens = num(record(usage.last).totalTokens);
  const limit = num(usage.modelContextWindow);
  if (tokens == null || tokens < 0 || limit == null || limit <= 0) return;
  return Math.min(1, tokens / limit);
}

export class CoreTimeline {
  private entries = new Map<string, Entry>();
  private turnBriefs = new Map<string, TranscriptItem[]>();
  private turns = new Map<string, Turn>();
  private order: string[] = [];
  private children = new Map<string, { agent: SubAgent; rank: number }>();
  private eventId = 0;
  private planId = 0;
  private usageId = 0;
  private runId = 0;
  private threadRun: Conversation['run'] = 'idle';
  private active?: string;
  private plan?: PlanStep[];
  private planRev = 0;
  private contextUsed?: number;
  private rolloutUsageMissing?: MissingRolloutUsage;
  private streaming?: string;
  private compactions = new Map<string, number>();
  private firstUnread?: { type: string; turnId?: string } | null;
  private unreadId = 0;
  private unreadTurns = new Set<string>();
  private quotes: CoreQuote[] = [];

  seedQuotes(quotes: CoreQuote[]) { this.quotes = quotes; }

  get activeTurnId() { return this.active; }
  finishedTurn(id: string) { return terminal(this.turns.get(id)?.wire.status ?? ''); }
  get contextKnown() { return this.contextUsed !== undefined; }

  acceptTurn(turn: CoreTurn, through: number) {
    if (terminal(this.turns.get(turn.id)?.wire.status ?? '')) return;
    this.ensureTurn(turn, 0, false);
    this.mergePage(turn, [], through, true);
  }

  recordRequest(row: RequestRecord, followsItem?: string, askedAt?: number) {
    const key = itemKey(row.turnId, row.id);
    const previous = this.entries.get(key);
    if (!previous) {
      const turn = this.turns.get(row.turnId) ?? this.ensureTurn({ id: row.turnId, status: 'inProgress' }, 0, false);
      turn.hasRequests = true;
      turn.keys.push(key);
    }
    this.entries.set(key, { row: previous?.row.meta?.result ? previous.row : row, event: this.eventId, final: true,
      askedAt: previous?.askedAt ?? askedAt, followsItem: previous?.followsItem ?? followsItem });
  }

  expireRequest(id: string) {
    for (const entry of this.entries.values()) {
      const { row } = entry;
      if (!isRequestRecord(row) || row.meta.result || row.id !== `request:${row.meta.requestKind}:${id}`) continue;
      entry.row = { ...row, meta: { ...row.meta, result: 'Expired' } };
    }
  }

  get unread() {
    const p = this.firstUnread;
    const at = p?.type === 'threadStart' ? 0 : p?.turnId ? this.order.indexOf(p.turnId) : -1;
    const count = new Set(this.unreadTurns);
    if (p) for (const id of this.order.slice(Math.max(0, at))) {
      if (at >= 0 && terminal(this.turns.get(id)!.wire.status)) count.add(id);
    }
    return Math.max(p ? 1 : 0, count.size);
  }

  markRead() { this.firstUnread = null; this.unreadTurns.clear(); }

  seedReadState(value: typeof this.firstUnread, through: number) {
    if (this.unreadId <= through && value !== undefined) this.firstUnread = value;
  }

  seedContext(...snapshots: unknown[]) {
    for (const snapshot of snapshots) {
      this.contextUsed ??= contextFraction(snapshot);
      if (this.contextUsed !== undefined) return;
    }
  }

  seedRolloutUsage(result: CoreRolloutUsage) {
    if (this.contextKnown) return;
    if (result.status === 'known') this.seedContext(result.usage);
    else this.rolloutUsageMissing = result.status;
  }

  seedStatus(status: unknown, active?: string, through = 0) {
    if (this.runId > through) return;
    this.threadRun = runOf(status);
    if (active) this.active = active;
  }

  retireLostTurn(active: string | null | undefined, through: number) {
    if (!this.active || this.active === active || this.runId > through) return false;
    const turn = this.turns.get(this.active);
    for (const key of turn?.keys ?? []) {
      const entry = this.entries.get(key);
      if (entry?.row.status === 'running') entry.row = { ...entry.row, status: 'cancelled' };
    }
    this.active = active ?? undefined;
    this.streaming = undefined;
    this.threadRun = active ? 'running' : 'idle';
    return true;
  }

  private ensureTurn(wire: CoreTurn, event: number, older: boolean) {
    let turn = this.turns.get(wire.id);
    if (!turn) {
      turn = { wire, keys: [], event };
      this.turns.set(wire.id, turn);
      if (older) this.order.unshift(wire.id); else this.order.push(wire.id);
    } else if (event >= turn.event) {
      turn.wire = { ...turn.wire, ...wire };
      turn.event = event;
    }
    return turn;
  }

  private applyChildren(item: CoreItem, rank: number, at?: number) {
    for (const agent of childStates(item, at)) this.updateChild(agent, rank);
  }

  updateChild(agent: SubAgent, rank: number) {
    const old = this.children.get(agent.id);
    if (old && old.rank > rank) return;
    this.children.set(agent.id, { rank, agent: { ...agent, startedAt: old?.agent.startedAt ?? agent.startedAt,
      lines: agent.lines ?? old?.agent.lines } });
  }

  enrichChild(agent: SubAgent) {
    const old = this.children.get(agent.id);
    if (old) this.children.set(agent.id, { ...old, agent });
  }

  updateChildRun(id: string, status: Conversation['run'], rank: number) {
    const last = this.children.get(id);
    if (!last || last.agent.run === status || (status === 'idle' && last.agent.run === 'done')) return false;
    this.updateChild({ ...last.agent, run: status }, rank);
    return true;
  }

  get subAgents() { return [...this.children.values()].map(v => v.agent); }

  mergePage(turn: CoreTurn, rows: CoreItemRow[], through: number, first: boolean, hasOlderItems?: boolean,
    direction: HistoryDirection = 'older', hasNewerItems?: boolean) {
    const current = this.ensureTurn(turn, 0, direction === 'older');
    if (hasOlderItems !== undefined) current.hasOlderItems = hasOlderItems;
    if (hasNewerItems !== undefined) current.hasNewerItems = hasNewerItems;
    if (first) this.seedContext(turn.tokenUsage);
    if (first && this.runId <= through && (!this.active || this.active === turn.id)) {
      const status = runOf(turn.status);
      if (status === 'running') { this.active = turn.id; this.threadRun = status; }
      else if (terminal(turn.status)) {
        this.threadRun = status;
        this.active = undefined;
        this.streaming = undefined;
      }
    }
    if (turn.items) this.turnBriefs.set(turn.id, turn.items.flatMap(item => {
      if (item.type !== 'userMessage' && item.type !== 'agentMessage') return [];
      const row = transcriptRow({ turnId: turn.id, item });
      return row.text || row.meta?.annotations ? [row] : [];
    }));
    const keys: string[] = [];
    let snapshotStream: string | undefined;
    for (const wire of rows) {
      const key = itemKey(wire.turnId, wire.item.id);
      if (keys.includes(key)) continue;
      keys.push(key);
      const old = this.entries.get(key);
      const final = terminal(turn.status) || wire.completedAtMs != null || wire.item.completedAtMs != null;
      if (old?.final || (old && old.event > through && !final) || (old?.startedHere && !final)) continue;
      const running = !final && ['agentMessage', 'reasoning'].includes(wire.item.type);
      this.entries.set(key, { row: transcriptRow(wire, running), event: old?.event ?? 0, final, summary: textParts(wire.item.summary) });
      if (running && wire.item.type === 'agentMessage' && this.active === turn.id) snapshotStream = wire.item.id;
      this.applyChildren(wire.item, wire.startedAtMs ?? num(wire.item.startedAtMs) ?? epochMs(num(turn.startedAt)) ?? 0,
        wire.startedAtMs ?? num(wire.item.startedAtMs));
    }
    if (first) this.streaming ??= snapshotStream;
    const shown = new Set(keys);
    current.keys = direction === 'older' ? [...keys, ...current.keys.filter(key => !shown.has(key))]
      : [...current.keys, ...keys.filter(key => !current.keys.includes(key))];
  }

  readDetail(wire: CoreItemRow, through: number, requestedOutput: boolean) {
    const key = itemKey(wire.turnId, wire.item.id);
    const old = this.entries.get(key);
    if ((!old && requestedOutput) || (old?.final && (!requestedOutput || !old.row.meta?.outputDeferred)) || (old?.event ?? 0) > through || (!requestedOutput && terminal(this.turns.get(wire.turnId)?.wire.status ?? ''))) return;
    if (!old) {
      const turn = this.turns.get(wire.turnId) ?? this.ensureTurn({ id: wire.turnId, status: 'inProgress' }, 0, false);
      turn.keys.push(key);
    }
    const final = old?.final || wire.completedAtMs != null || wire.item.completedAtMs != null;
    if (wire.item.type === 'agentMessage') {
      if (!final) this.streaming = wire.item.id;
      else if (this.streaming === wire.item.id) this.streaming = undefined;
    }
    this.entries.set(key, { ...old, event: old?.event ?? 0, row: transcriptRow(wire, !final), final,
      summary: textParts(wire.item.summary) });
  }

  metadata(event: CoreEvent) {
    const p = record(event.params);
    if (event.method === 'turn/plan/updated' && event.id > this.planId && Array.isArray(p.plan)) {
      this.planId = event.id;
      const plan = p.plan.map(record).map((v, i) => ({ id: `${p.turnId ?? 'plan'}:${i}`, title: str(v.step) ?? '',
        done: v.status === 'completed', current: v.status === 'inProgress' }));
      if (JSON.stringify(this.plan) !== JSON.stringify(plan)) { this.plan = plan; this.planRev++; }
    }
    if (event.method === 'thread/tokenUsage/updated' && event.id > this.usageId) {
      const value = contextFraction(p.tokenUsage ?? p);
      if (value !== undefined) {
        this.usageId = event.id;
        this.contextUsed = value;
      }
    }
  }

  apply(event: CoreEvent, selected: boolean): { turnId: string; itemId: string } | undefined {
    if (event.id <= this.eventId) return;
    this.eventId = event.id;
    this.metadata(event);
    const p = record(event.params);
    const turn = record(p.turn);
    const id = str(p.turnId) ?? str(turn.id) ?? this.active;
    const at = num(event.emittedAtMs) ?? epochMs(event.time);
    switch (event.method) {
      case 'thread/compacted':
        if (id && !this.compactions.has(id)) this.compactions.set(id, at ?? 0);
        break;
      case 'thread/status/changed': {
        const status = record(p.status);
        const run = runOf(status.type);
        if (run !== 'idle' || this.threadRun === 'running' || this.threadRun === 'waiting') this.threadRun = run;
        if (run === 'idle') this.active = undefined;
        this.runId = event.id;
        break;
      }
      case 'thread/readState/changed': {
        this.unreadId = event.id;
        const unread = record(record(p.readState).firstUnread);
        if (!unread.type) this.markRead();
        else this.firstUnread = { type: String(unread.type), turnId: str(unread.turnId) };
        break;
      }
      case 'turn/started':
        if (!id || terminal(this.turns.get(id)?.wire.status ?? '')) break;
        this.ensureTurn({ ...turn, id, status: 'inProgress', startedAt: num(turn.startedAt) ?? event.time }, event.id, false);
        this.active = id;
        this.threadRun = 'running';
        this.runId = event.id;
        break;
      case 'turn/completed': {
        if (!id) break;
        const status = str(turn.status) ?? 'completed';
        const alreadyFinished = terminal(this.turns.get(id)?.wire.status ?? '');
        const current = this.ensureTurn({ ...turn, id, status }, event.id, false);
        for (const value of array(turn.items)) {
          const item = record(value);
          if (typeof item.type === 'string' && typeof item.id === 'string') this.upsert(id, item as CoreItem, true, event.id, at);
        }
        for (const key of current.keys) {
          const entry = this.entries.get(key);
          if (entry?.row.status !== 'running') continue;
          entry.row = { ...entry.row, status: status === 'interrupted' ? 'cancelled' : 'ok' };
        }
        if (this.active && this.active !== id) break;
        this.active = undefined;
        this.streaming = undefined;
        this.threadRun = runOf(status);
        this.runId = event.id;
        if (!selected && !alreadyFinished) this.unreadTurns.add(id);
        break;
      }
      case 'item/started': case 'item/completed': {
        const item = record(p.item);
        if (id && typeof item.id === 'string' && typeof item.type === 'string')
          this.upsert(id, item as CoreItem, event.method === 'item/completed', event.id, at);
        break;
      }
      case 'item/agentMessage/delta': case 'item/commandExecution/outputDelta': case 'item/reasoning/summaryTextDelta': {
        const itemId = str(p.itemId);
        const delta = str(p.delta);
        if (!id || !itemId || !delta || terminal(this.turns.get(id)?.wire.status ?? '')) break;
        const key = itemKey(id, itemId);
        const entry = this.entries.get(key);
        if (entry?.final) break;
        // The server does not attach offsets to deltas. An item whose start we missed may already
        // include this chunk in a page snapshot. Read the item authoritatively when coverage is unclear.
        if (!entry?.startedHere) return { turnId: id, itemId };
        entry.event = event.id;
        const row = entry.row;
        if (event.method === 'item/agentMessage/delta') {
          entry.row = { ...row, text: row.text + delta };
          this.streaming = itemId;
        } else if (event.method === 'item/commandExecution/outputDelta') {
          entry.row = { ...row, meta: { ...row.meta, output: (str(row.meta?.output) ?? '') + delta } };
        } else {
          const index = num(p.summaryIndex) ?? 0;
          if (!Number.isSafeInteger(index) || index < 0 || index > 1000) break;
          const parts = entry.summary ??= [];
          parts[index] = (parts[index] ?? '') + delta;
          entry.row = { ...row, text: parts.filter(Boolean).join('\n\n') };
        }
        break;
      }
      case 'error': {
        if (!id) break;
        const current = this.ensureTurn({ id, status: 'inProgress' }, 0, false);
        const error = record(p.error);
        const key = JSON.stringify([id, 'error', event.id]);
        // 'Core error' is our word for an error without a message; the card says it in the interface language.
        const row: TranscriptItem = { id: key, turnId: id, kind: 'error', text: str(error.message) ?? 'Core error',
          meta: { at, stillRunning: p.willRetry === true } };
        current.keys.push(key);
        this.entries.set(key, { row, event: event.id, final: true });
        break;
      }
    }
  }

  private upsert(turnId: string, item: CoreItem, completed: boolean, event: number, at?: number) {
    const key = itemKey(turnId, item.id);
    const previous = this.entries.get(key);
    if (previous?.final && !completed) return;
    const turn = this.turns.get(turnId) ?? this.ensureTurn({ id: turnId, status: 'inProgress' }, 0, false);
    if (terminal(turn.wire.status) && !completed) return;
    const row = transcriptRow({ turnId, item, startedAtMs: num(item.startedAtMs) ?? num(previous?.row.meta?.at) ?? at,
      completedAtMs: completed ? num(item.completedAtMs) ?? at : undefined }, !completed && item.type !== 'userMessage');
    if (!previous) turn.keys.push(key);
    this.entries.set(key, { row, event, final: completed, startedHere: !completed, summary: textParts(item.summary) });
    this.applyChildren(item, at ?? 0, num(row.meta?.at));
    if (item.type === 'agentMessage') {
      if (!completed) this.streaming = item.id;
      else if (this.streaming === item.id) this.streaming = undefined;
    }
  }

  projection(pendingRecords?: ReadonlySet<string>): Pick<Conversation, 'run' | 'items' | 'streamingItemId' | 'plan' | 'planRev' | 'subAgents' | 'unread' | 'coreBriefItems' | 'runStartedAt'> & CoreContextProjection {
    const items: TranscriptItem[] = [];
    const briefItems: TranscriptItem[] = [];
    let hasSummaryOnly = false;
    let day: string | undefined;
    for (const id of this.order) {
      const turn = this.turns.get(id)!;
      const start = items.length;
      const at = epochMs(num(turn.wire.startedAt));
      if (at) {
        const date = new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        if (date !== day) items.push({ id: `core-date:${id}`, turnId: id, kind: 'note', text: date, meta: { at, variant: 'date' } });
        day = date;
      }
      if (this.compactions.has(id) && !turn.keys.some(key => this.entries.get(key)?.row.meta?.variant === 'compaction'))
        items.push({ id: `core-compaction:${id}`, turnId: id, kind: 'note', text: 'Context compacted', meta: { variant: 'compaction', at: this.compactions.get(id), l10n: { msg: 'Context compacted' } } });
      for (const quote of this.quotes) {
        if (quote.anchorTurnId !== id) continue;
        items.push({ id: `core-sidechat-quote:${quote.id}`, turnId: id, kind: 'note', text: quote.summary,
          meta: { variant: 'sidechat', title: quote.source } });
      }
      if (turn.hasRequests) {
        for (const row of this.rowsWithRequests(turn, pendingRecords)) items.push(row);
      } else {
        for (const key of turn.keys) items.push(this.entries.get(key)!.row);
      }
      const error = str(record(turn.wire.error).message);
      if (!turn.hasNewerItems && error && !turn.keys.some(key => this.entries.get(key)?.row.kind === 'error'))
        items.push({ id: `core-error:${id}`, turnId: id, kind: 'error', text: error });
      if (!turn.hasNewerItems && turn.wire.status === 'interrupted') items.push({ id: `core-stop:${id}`, turnId: id, kind: 'note', text: 'Turn interrupted',
        meta: { variant: 'stopped', l10n: { msg: 'Turn interrupted' } } });
      const duration = num(turn.wire.durationMs);
      // S0102-D1: a failed turn worked too (board Main: "Worked for 41s" over the turn that ended in the 503 card).
      if (!turn.hasNewerItems && (turn.wire.status === 'completed' || turn.wire.status === 'failed') && duration != null && duration >= 1000)
        // W6-04: the native duration ("Worked for 2m 39s", core/duration.ts), not rounded seconds.
        items.push({ id: `core-worked:${id}`, turnId: id, kind: 'note', text: workedFor(duration),
          meta: { variant: 'worked', seconds: Math.floor(duration / 1000) } });
      const page = items.slice(start);
      const pageIds = new Set(page.map(row => row.id));
      // Summary rows before the first loaded message belong ahead of this page. Match shared IDs so
      // an earlier answer or steer never moves behind later messages when an older page arrives.
      let next = 0;
      const summary = this.turnBriefs.get(id) ?? [];
      if (summary.some(row => !pageIds.has(row.id))) {
        hasSummaryOnly = true;
        const positions = new Map(summary.map((row, i) => [row.id, i]));
        const first = page.find(row => positions.has(row.id));
        const prefix = first ? positions.get(first.id)! : summary.length;
        while (next < prefix) briefItems.push(summary[next++]);
        for (const row of page) {
          const position = positions.get(row.id);
          if (position !== undefined) {
            while (next < position) {
              const earlier = summary[next++];
              if (!pageIds.has(earlier.id)) briefItems.push(earlier);
            }
            next = Math.max(next, position + 1);
          }
          briefItems.push(row);
        }
        for (const row of summary.slice(next)) if (!pageIds.has(row.id)) briefItems.push(row);
      } else briefItems.push(...page);
    }
    for (const quote of this.quotes) {
      if (quote.anchorTurnId) continue;
      const row: TranscriptItem = { id: `core-sidechat-quote:${quote.id}`, turnId: 'attachments', kind: 'note', text: quote.summary,
        meta: { variant: 'sidechat', title: quote.source } };
      items.push(row);
      briefItems.push(row);
    }
    const coreBriefItems = hasSummaryOnly ? briefItems : undefined;
    const runStartedAt = this.active ? epochMs(num(this.turns.get(this.active)?.wire.startedAt)) : undefined;
    return { run: this.threadRun, items, coreBriefItems, runStartedAt, streamingItemId: this.streaming, contextUsed: this.contextUsed,
      rolloutUsageMissing: this.contextKnown ? undefined : this.rolloutUsageMissing,
      plan: this.plan, planRev: this.planRev, subAgents: this.subAgents, unread: this.unread };
  }

  private *rowsWithRequests(turn: Turn, pending?: ReadonlySet<string>) {
    const entries = turn.keys.map(key => this.entries.get(key)!);
    // Health may provide a pending row before its original request event is replayed.
    const requests = entries.filter(({ row }) => isRequestRecord(row))
      .sort((a, b) => (a.askedAt ?? Infinity) - (b.askedAt ?? Infinity));
    const followsLoadedItem = (entry: Entry) =>
      !!entry.followsItem && this.entries.has(itemKey(turn.wire.id, entry.followsItem));
    const visible = ({ row }: Entry) => !!row.meta?.result || !!pending?.has(row.id);
    const byItem = new Map<string, TranscriptItem[]>();
    const unplaced: Entry[] = [];
    for (const entry of requests) {
      if (entry.followsItem && followsLoadedItem(entry)) {
        if (!visible(entry)) continue;
        const rows = byItem.get(entry.followsItem);
        if (rows) rows.push(entry.row);
        else byItem.set(entry.followsItem, [entry.row]);
      } else {
        unplaced.push(entry);
      }
    }
    let index = 0;
    for (const entry of entries) {
      if (!isRequestRecord(entry.row)) {
        yield entry.row;
        yield* byItem.get(entry.row.id) ?? [];
        continue;
      }
      if (followsLoadedItem(entry)) continue;
      const request = unplaced[index++];
      // Older pages may contain the tool. Keep an active request visible while waiting for that page.
      const awaitsTool = request.followsItem && request.row.meta?.result && turn.hasOlderItems && terminal(turn.wire.status);
      if (!awaitsTool && visible(request)) yield request.row;
    }
  }
}
