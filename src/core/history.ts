import type { CoreClient } from './client.ts';
import type { CoreRpc, CoreTurn } from './wire.ts';

// Existing Core transcript page bound, including when a turn has hundreds of tool calls.
export const HISTORY_PAGE_SIZE = 20;
export type HistoryDirection = 'older' | 'newer';
type ItemCursor = CoreRpc['thread/items/list']['params']['cursor'];
type TurnPage = CoreRpc['thread/turns/list']['result'];
type ItemPage = CoreRpc['thread/items/list']['result'];
type Target = { turnId: string; id: string };
type Edge = { turn?: CoreTurn; cursor?: ItemCursor; exhausted?: boolean };
const deferOutput = { commandExecution: true, mcpToolCall: true } as const;

export const historyItemKey = ({ turnId, id }: Target) => JSON.stringify([turnId, id]);

export class CoreHistory {
  private readonly directory = new Map<string | undefined, TurnPage>();
  private readonly reads = new Map<string | undefined, Promise<TurnPage>>();
  private readonly itemReads = new Map<HistoryDirection, Promise<ItemPage>>();
  private readonly tail = new CoreHistoryRange(this);

  private readonly client: CoreClient;
  private readonly threadId: string;

  constructor(client: CoreClient, threadId: string) {
    this.client = client;
    this.threadId = threadId;
  }

  get hasOlder() { return this.tail.has('older'); }

  read() {
    return this.client.rpc('thread/read', { threadId: this.threadId, includeTurns: false });
  }

  older() { return this.tail.page('older'); }

  /** Index pages already form a descending cursor chain from the newest turn. Keep only turn metadata here. */
  rememberTurns(cursor: string | undefined, page: TurnPage) {
    this.directory.set(cursor, { ...page, data: page.data.map(({ items, ...turn }) => turn) });
  }

  private turns(cursor: string | undefined, summary: boolean) {
    const cached = this.directory.get(cursor);
    if (!summary && cached) return Promise.resolve(cached);
    const reading = !summary && this.reads.get(cursor);
    if (reading) return reading;
    const request = this.client.rpc('thread/turns/list', {
      threadId: this.threadId, cursor, limit: summary ? 1 : HISTORY_PAGE_SIZE,
      itemsView: summary ? 'summary' : 'notLoaded', sortDirection: 'desc',
    }).then(page => {
      // A slower identity read may race with the index fetching a summary page for the same cursor.
      if (!this.directory.has(cursor)) this.rememberTurns(cursor, page);
      return page;
    }).finally(() => { if (!summary) this.reads.delete(cursor); });
    if (!summary) this.reads.set(cursor, request);
    return request;
  }

  private async *orderedTurns(current: () => boolean) {
    const seenCursors = new Set<string | undefined>();
    const seenTurns = new Set<string>();
    let cursor: string | undefined;
    while (current() && !seenCursors.has(cursor)) {
      seenCursors.add(cursor);
      const page = await this.turns(cursor, false);
      if (!current()) return;
      for (const turn of page.data) {
        if (seenTurns.has(turn.id)) continue;
        seenTurns.add(turn.id);
        yield turn;
      }
      if (!page.nextCursor) return;
      cursor = page.nextCursor;
    }
  }

  async adjacent(turnId: string | undefined, direction: HistoryDirection, current: () => boolean) {
    let newer: CoreTurn | undefined;
    let found = false;
    for await (const turn of this.orderedTurns(current)) {
      if (!turnId || found) return turn;
      if (turn.id === turnId) {
        if (direction === 'newer') return newer;
        found = true;
      }
      newer = turn;
    }
    if (turnId && !found && current()) throw new Error('Core no longer lists this turn.');
  }

  private async findTurn(turnId: string, current: () => boolean) {
    for await (const turn of this.orderedTurns(current)) if (turn.id === turnId) return turn;
  }

  tailTurns(cursor?: string) { return this.turns(cursor, true); }

  async items(turn: CoreTurn, direction: HistoryDirection, cursor: ItemCursor, current: () => boolean) {
    // A replacement range can start while a request for the old range is still over IPC.
    let active = this.itemReads.get(direction);
    while (active && current()) {
      try { await active; } catch { /* The active range owns its own retry. */ }
      active = this.itemReads.get(direction);
    }
    if (!current()) return;
    const request = this.client.rpc('thread/items/list', {
      threadId: this.threadId, turnId: turn.id, cursor, limit: HISTORY_PAGE_SIZE,
      sortDirection: direction === 'older' ? 'desc' : 'asc', deferOutput,
    });
    this.itemReads.set(direction, request);
    try { return await request; }
    finally { this.itemReads.delete(direction); }
  }

  async anchor(target: Target, current: () => boolean) {
    const turn = await this.findTurn(target.turnId, current);
    if (!turn || !current()) return;
    const cursor = { type: 'item', itemId: target.id } as const;
    const newer = await this.items(turn, 'newer', cursor, current);
    if (!newer || !current()) return;
    // Reversing an opaque cursor includes the boundary item. The assembly below removes the overlap.
    const older = await this.items(turn, 'older', newer.backwardsCursor ?? cursor, current);
    if (!older || !current()) return;
    const candidates = [...older.data].reverse().concat(newer.data).filter(row => row.turnId === turn.id);
    if (!candidates.some(row => row.item.id === target.id)) {
      const exact = await this.detail(turn.id, target.id);
      if (!exact || !current()) return;
      candidates.splice(older.data.filter(row => row.turnId === turn.id).length, 0, exact);
    }
    const rows = [...new Map(candidates.map(row => [row.item.id, row])).values()];
    return {
      turn, rows, hasNewerItems: !!newer.nextCursor, hasOlderItems: !!older.nextCursor,
      range: new CoreHistoryRange(this, {
        older: { turn, cursor: older.nextCursor ?? undefined },
        newer: { turn, cursor: newer.nextCursor ?? undefined },
      }),
    };
  }

  async detail(turnId: string, itemId: string) {
    const { data } = await this.client.rpc('thread/items/read', { threadId: this.threadId, turnId, itemIds: [itemId] });
    return data.find(row => row.turnId === turnId && row.item.id === itemId);
  }
}

/** Both opens use turn-scoped item pages. The two edges advance independently through adjacent turns. */
class CoreHistoryRange {
  private tailCursor?: string;
  private hasTailTurns = true;
  private pending = new Set<HistoryDirection>();
  private readonly edges: Record<HistoryDirection, Edge>;
  private readonly history: CoreHistory;
  private readonly anchored: boolean;

  constructor(history: CoreHistory, anchorEdges?: Record<HistoryDirection, Edge>) {
    this.history = history;
    this.anchored = !!anchorEdges;
    this.edges = anchorEdges ?? { older: {}, newer: { exhausted: true } };
  }

  has(direction: HistoryDirection) {
    const edge = this.edges[direction];
    return !edge.exhausted && (this.anchored || !!edge.cursor || this.hasTailTurns);
  }

  async page(direction: HistoryDirection, current = () => true) {
    if (!this.has(direction) || this.pending.has(direction)) return;
    this.pending.add(direction);
    const edge = this.edges[direction];
    try {
      const turnPage: TurnPage | undefined = edge.cursor || this.anchored ? undefined : await this.history.tailTurns(this.tailCursor);
      const turn = edge.cursor ? edge.turn : turnPage ? turnPage.data[0] : await this.history.adjacent(edge.turn?.id, direction, current);
      if (!current()) return;
      if (!turn) { edge.exhausted = true; return; }
      const page = await this.history.items(turn, direction, edge.cursor, current);
      if (!page || !current()) return;
      const { data, nextCursor } = page;
      if (turnPage) {
        this.hasTailTurns = !!turnPage.nextCursor && turnPage.nextCursor !== this.tailCursor;
        this.tailCursor = turnPage.nextCursor ?? undefined;
      }
      edge.turn = turn;
      edge.cursor = nextCursor && nextCursor !== edge.cursor ? nextCursor : undefined;
      const rows = data.filter(row => row.turnId === turn.id);
      return { turn, rows: direction === 'older' ? rows.reverse() : rows,
        hasOlderItems: direction === 'older' ? !!edge.cursor : undefined,
        hasNewerItems: direction === 'newer' ? !!edge.cursor : undefined };
    } finally { this.pending.delete(direction); }
  }
}
export type AnchoredHistory = NonNullable<Awaited<ReturnType<CoreHistory['anchor']>>>['range'];
