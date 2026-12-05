// Transcript items -> the rows the virtual list shows, in native Codex's turn structure (S0102-D1, W6-04; SOL-ANSWER
// §3, shots 02 / 03, board Main #artboard-Main): the user's bubble, then the turn's work folded under one
// "Worked for 2m 26s ›" (narration paragraphs and activity groups inside), then the answer. While the turn runs the
// work is open under one live status line ("Working for 12s · Reading 3 files"); it folds once the answer starts
// (Core's `phase: final_answer`) or the turn ends. The one-line-per-item Ran / Thought list is gone (W6-04).
//
// A turn segment starts at a user message (or a turn change, or a standalone note such as a date). Its tail stays
// outside the fold: the answer (trailing agent messages; while the turn runs, a message Core marks as commentary is
// narration and stays inside), a terminal error (with the failed command it explains), a request still waiting for the
// user, a stop note. Everything before the tail is the fold. "Worked for" notes (mock engine, Core projection) give the
// fold its duration and are not drawn themselves. Reasoning rows are not drawn (native shows "Thinking" while live).
//
// A finished Core turn is one segment even when the user wrote into it while it ran (a steering message: a second
// userMessage in the same turn), with one "Worked for" for the whole turn, as native (S0102-D1-06, the 12-02 real-data
// acceptance: a steered turn read "Worked ›" three times with no duration). Under that row stay in view, in order,
// what native keeps out of its fold: the steering messages and every final answer, also one that tools ran after
// (native `collapsibleUnits` / `persistentUnits`; before this a final answer followed by a command was folded away).
// The live turn keeps a steering message inline, in order, as native's working block does.
//
// Rows keep their object identity while their inputs do not change, so React skips them during streaming.
import type { TranscriptItem } from '../store/types';
import { isRequestRecord } from '../store/requestRecords';
import { blocksOf } from './markdown';
import { groupSummary, isEmptyThought, isGroupable, liveActivity, sameAct, type GroupIcon, type GroupPart, type LiveAct } from './activity';

/** One thing inside the fold. */
export type WorkEntry =
  | { key: string; kind: 'md'; item: TranscriptItem }
  | { key: string; kind: 'group'; items: TranscriptItem[]; label: GroupPart[]; icon: GroupIcon }
  | { key: string; kind: 'error'; item: TranscriptItem; command?: TranscriptItem }
  | { key: string; kind: 'note'; item: TranscriptItem };

export interface Work {
  entries: WorkEntry[];
  /** The live segment of a running turn: the header is the live status line, the fold is open by default. */
  live: boolean;
  /** The answer has started (Core final_answer, or the segment is over): the fold is closed by default. */
  answered: boolean;
  /** "Worked for" duration (ms), when known. */
  durationMs?: number;
  /** The live line's activity ("Reading 3 files"), its words made at render; null between tools. */
  act: LiveAct | null;
  /** When the work began (ms epoch), for "Working for …": the first timed row of the work, else the request. */
  since?: number;
}

export type Unit =
  | { key: string; kind: 'user'; item: TranscriptItem; pad: number }
  | { key: string; kind: 'work'; item: TranscriptItem; work: Work; pad: number }
  | { key: string; kind: 'note'; item: TranscriptItem; pad: number }
  | { key: string; kind: 'error'; item: TranscriptItem; command?: TranscriptItem; pad: number }
  | { key: string; kind: 'md'; item: TranscriptItem; src: string; streaming: boolean; pad: number }
  | { key: string; kind: 'footer'; pad: number };

/** Vertical rhythm (px above a row), measured on the board (Main.dc.html full column, its margins collapsed): a bubble
 *  34 under anything, 28 above what follows it; 6 under "Worked for"; paragraphs and tables 14 apart, 18 under a table;
 *  the error card 14 under text (6 + 8 when it follows the work row directly). */
function padFor(kind: Unit['kind'], prev: Unit | undefined, item?: TranscriptItem, src?: string): number {
  if (!prev) return 0;
  const pk = prev.kind;
  const prevTable = pk === 'md' && /^\s*\|/.test(prev.src);
  switch (kind) {
    case 'user': return 34;
    case 'work': return pk === 'user' ? 28 : prevTable ? 18 : 14;
    case 'note': {
      const v = item?.meta?.variant;
      if (v === 'date') return 34;
      if (v === 'sidechat') return 16;
      return pk === 'user' ? 28 : prevTable ? 18 : 14;
    }
    case 'error': return pk === 'user' ? 28 : pk === 'work' ? 12 : prevTable ? 18 : 14;
    case 'md': {
      const table = !!src && /^\s*\|/.test(src);
      if (pk === 'work') return table ? 10 : 6;
      if (pk === 'user') return 28;
      if (prevTable) return 18;
      return 14;
    }
    case 'footer': return 14;
  }
}

/** Seconds in a "Worked for 1m 4s" note (mock notes carry only the text; Core's carry `seconds`). */
function noteSeconds(item: TranscriptItem): number {
  if (typeof item.meta?.seconds === 'number') return item.meta.seconds;
  let s = 0;
  for (const m of item.text.matchAll(/(\d+)\s*([dhms])/g)) s += Number(m[1]) * ({ d: 86400, h: 3600, m: 60, s: 1 } as Record<string, number>)[m[2]];
  return s;
}

/** Notes between turns: they end a segment. */
const OUTSIDE = new Set(['date', 'sidechat']);
const isOutsideNote = (it: TranscriptItem) => it.kind === 'note' && OUTSIDE.has(String(it.meta?.variant));
/** Turn-level notices that stay in view when the work is folded (hook feedback, an agent created or finished, a model
 *  change or reroute, context compacted): shown after the work row, before the answer, in their order. */
const PINNED = new Set(['hook', 'agent', 'model', 'compaction']);
const isPinnedNote = (it: TranscriptItem) => it.kind === 'note' && PINNED.has(String(it.meta?.variant));
const isWorked = (it: TranscriptItem) => it.kind === 'note' && it.meta?.variant === 'worked';

export interface BuildOptions {
  /** The conversation's run is going and this list ends at its live edge: its last segment is live. */
  live?: boolean;
}

export class UnitBuilder {
  private cache = new Map<string, Unit>();
  private footer: Unit = { key: '~footer', kind: 'footer', pad: 14 };

  build(items: TranscriptItem[], streamingId: string | undefined, opts: BuildOptions = {}): Unit[] {
    const out: Unit[] = [];
    const next = new Map<string, Unit>();
    const reuse = <U extends Unit>(u: U): U => {
      const old = this.cache.get(u.key);
      let keep: Unit = u;
      if (old && old.kind === u.kind && old.pad === u.pad) {
        if (u.kind === 'md') {
          const o = old as Extract<Unit, { kind: 'md' }>;
          if (o.src === u.src && o.streaming === u.streaming && o.item === u.item) keep = old;
        } else if (u.kind === 'error') {
          const o = old as Extract<Unit, { kind: 'error' }>;
          if (o.item === u.item && o.command === u.command) keep = old;
        } else if (u.kind === 'work') {
          const o = old as Extract<Unit, { kind: 'work' }>;
          if (sameWork(o.work, u.work) && o.item === u.item) keep = old;
        } else if (u.kind === 'footer' || (old as { item: unknown }).item === (u as { item: unknown }).item) keep = old;
      }
      next.set(u.key, keep);
      return keep as U;
    };
    // S0102-08: rows Core sends that the transcript does not draw (normalize's 'hidden' notes) take no place.
    const visible = items.filter(it => !isEmptyThought(it) && it.meta?.variant !== 'hidden');

    let seg: TranscriptItem[] = [];
    /** Turns that already have a work row in this build (the key of a turn's first one is the turn's own, so it holds
     *  while older pages of that turn arrive: its first rows and then its request join it, S3002-01b). */
    const turnsWithWork = new Set<string>();
    let head: TranscriptItem | undefined;
    let open = false;
    const emitMd = (it: TranscriptItem) => {
      const streaming = it.id === streamingId;
      const blocks = blocksOf(it.id, it.text);
      if (!blocks.length || (blocks.length === 1 && !blocks[0])) {
        if (streaming) out.push(reuse({ key: `${it.id}#0`, kind: 'md', item: it, src: '', streaming, pad: padFor('md', out.at(-1), it, '') }));
        return;
      }
      for (let b = 0; b < blocks.length; b++) {
        const last = b === blocks.length - 1;
        out.push(reuse({ key: `${it.id}#${b}`, kind: 'md', item: it, src: blocks[b], streaming: streaming && last,
          pad: padFor('md', out.at(-1), it, blocks[b]) }));
      }
    };
    const flush = (isLast: boolean) => {
      if (!open) return;
      open = false;
      const live = isLast && !!opts.live;
      const body = seg.filter(it => !isWorked(it) && !isPinnedNote(it));
      let pinned = seg.filter(isPinnedNote);
      const worked = seg.filter(isWorked);
      // The tail, from the end: messages, a terminal error (and the failed command it explains), a request waiting for
      // the user, a stop note.
      let t = body.length;
      while (t > 0) {
        const it = body[t - 1];
        if (it.kind === 'assistant') { t--; continue; }
        if (it.kind === 'error' && !(live && it.meta?.stillRunning === true)) {
          const before = body[t - 2];
          t -= before?.kind === 'command' && before.status === 'failed' && before.turnId === it.turnId ? 2 : 1;
          continue;
        }
        if (isRequestRecord(it) || (it.kind === 'note' && it.meta?.variant === 'stopped')) { t--; continue; }
        break;
      }
      // Narration before the answer belongs to the work: with Core's phases, the tail starts at the final answer;
      // while the turn runs, a message Core marks as commentary is narration even at the end. A finished turn without
      // a final answer keeps its last words outside (board Main, the turn that ended in the 503 card).
      const final = body.findIndex((it, i) => i >= t && it.kind === 'assistant' && it.meta?.phase === 'final_answer');
      if (final >= 0) t = final;
      else if (live) while (t < body.length && body[t].kind === 'assistant' && body[t].meta?.phase === 'commentary') t++;
      // A request record (asked on the island, then Approved / Denied / Answered) is never folded: it stays one row in
      // view, so its status changes in place (R3-13) and the decision reads without opening anything (R-W04). Once the
      // turn is over, neither are its steering messages and final answers (native keeps them out of the fold).
      const keep = (it: TranscriptItem) => isRequestRecord(it) ||
        (!live && (it.kind === 'user' || (it.kind === 'assistant' && it.meta?.phase === 'final_answer')));
      const kept = new Set<TranscriptItem>(body.slice(0, t).filter(keep));
      if (kept.size) pinned = seg.filter(it => isPinnedNote(it) || kept.has(it));
      const fold = body.slice(0, t).filter(it => !kept.has(it));
      const tail = body.slice(t);
      const entries = foldEntries(fold);
      // Native folds the work once the final answer starts (SOL-ANSWER §3): Core says so by phase; the mock engine writes
      // its "Worked for" note right before the answer of a stretch of work.
      const finalItem = tail.find(it => it.kind === 'assistant' && (it.meta?.phase === 'final_answer' || (!it.meta?.phase && worked.length > 0)));
      const answered = !live || !!finalItem;
      const at = (it: TranscriptItem | undefined) => (typeof it?.meta?.startedAt === 'number' ? it.meta.startedAt
        : typeof it?.meta?.at === 'number' ? it.meta.at : undefined);
      // Core counts from the turn's start, as native does; the mock engine's notes count from its first work row.
      const firstWork = at(fold.find(it => at(it) !== undefined));
      const since = seg.some(it => it.meta?.coreType) ? at(head) ?? firstWork : firstWork ?? at(head);
      let durationMs: number | undefined = worked.length ? worked.reduce((n, it) => n + noteSeconds(it), 0) * 1000 : undefined;
      // Answered while the turn still runs (Core sends its duration with the turn's end): the work lasted until the
      // answer began.
      if (durationMs === undefined && live && finalItem) {
        const start = at(head) ?? since, end = at(finalItem);
        if (start !== undefined && end !== undefined && end > start) durationMs = end - start;
      }
      // The mock engine writes no note for a turn that failed or waits; its rows carry their own times.
      if (durationMs === undefined && !live && entries.length && !fold.some(it => it.meta?.coreType)) {
        const ms = fold.reduce((n, it) => n + (typeof it.meta?.durationMs === 'number' ? it.meta.durationMs
          : it.kind === 'thought' && typeof it.meta?.seconds === 'number' ? it.meta.seconds * 1000 : 0), 0);
        if (ms >= 1000) durationMs = ms;
      }
      const anchor = head ?? fold[0] ?? tail[0] ?? seg[0];
      // "Worked for" reports work: tools or narration to fold (a disclosure), or only reasoning (the line alone, nothing to
      // open). A turn that only answered has none.
      if (anchor && (live || entries.length || (durationMs !== undefined && fold.some(it => it.kind === 'thought')))) {
        const work: Work = { entries, live, answered, durationMs, act: live && !answered ? liveActivity(fold) : null, since };
        const turn = (head ?? seg[0])?.turnId;
        const opening = !!turn && !turnsWithWork.has(turn) && (!head || !head.meta?.steer);
        if (turn) turnsWithWork.add(turn);
        out.push(reuse({ key: opening ? `work:${turn}` : `work:${anchor.id}`, kind: 'work', item: anchor, work, pad: padFor('work', out.at(-1)) }));
      }
      for (const it of pinned) {
        if (it.kind === 'user') out.push(reuse({ key: it.id, kind: 'user', item: it, pad: padFor('user', out.at(-1)) }));
        else if (it.kind === 'assistant') emitMd(it);
        else out.push(reuse({ key: it.id, kind: 'note', item: it, pad: padFor('note', out.at(-1), it) }));
      }
      for (let i = 0; i < tail.length; i++) {
        const it = tail[i];
        if (it.kind === 'assistant') emitMd(it);
        else if (it.kind === 'command' && tail[i + 1]?.kind === 'error') {
          const err = tail[++i];
          out.push(reuse({ key: err.id, kind: 'error', item: err, command: it, pad: padFor('error', out.at(-1)) }));
        } else if (it.kind === 'error') out.push(reuse({ key: it.id, kind: 'error', item: it, pad: padFor('error', out.at(-1)) }));
        else out.push(reuse({ key: it.id, kind: 'note', item: it, pad: padFor('note', out.at(-1), it) }));
      }
      seg = [];
      head = undefined;
    };

    // The turn that is still running (its steering messages stay inline, in order).
    const liveTurn = opts.live ? visible.at(-1)?.turnId : undefined;
    for (let i = 0; i < visible.length; i++) {
      const it = visible[i];
      if (it.kind === 'user') {
        // A steering message of a finished Core turn joins the turn's segment (kept in view under its work row).
        if (open && it.meta?.coreType && it.turnId !== undefined && it.turnId !== liveTurn && (head ?? seg[0])?.turnId === it.turnId) {
          seg.push(it);
          continue;
        }
        flush(false);
        out.push(reuse({ key: it.id, kind: 'user', item: it, pad: padFor('user', out.at(-1)) }));
        head = it;
        open = true;
        continue;
      }
      if (isOutsideNote(it)) {
        flush(false);
        out.push(reuse({ key: it.id, kind: 'note', item: it, pad: padFor('note', out.at(-1), it) }));
        continue;
      }
      if (open && seg.length && seg[seg.length - 1].turnId !== it.turnId && head?.turnId !== it.turnId) flush(false);
      // The mock engine's endless turns (A, D) work again after an answer: each stretch of work with its answer is folded
      // on its own, the way consecutive turns read (Core turns have one answer and their note at the end).
      else if (open && it.kind !== 'assistant' && !isOutsideNote(it) && seg.at(-1)?.kind === 'assistant' && seg.some(isWorked)) flush(false);
      if (!open) { open = true; head = undefined; }
      seg.push(it);
    }
    flush(true);
    // A live run whose request has not reached the list yet (nothing after the last message): its status line alone.
    const f = { ...this.footer, pad: padFor('footer', out[out.length - 1]) };
    out.push(reuse(f));
    this.cache = next;
    return out;
  }
}

/** The fold's rows: narration paragraphs, groups of contiguous tool rows, standalone rows (errors, notes). */
function foldEntries(fold: TranscriptItem[]): WorkEntry[] {
  const entries: WorkEntry[] = [];
  for (let i = 0; i < fold.length; i++) {
    const it = fold[i];
    if (it.kind === 'thought') continue;
    if (it.kind === 'assistant') { if (it.text.trim()) entries.push({ key: it.id, kind: 'md', item: it }); continue; }
    if (it.kind === 'command' && it.status === 'failed' && fold[i + 1]?.kind === 'error' && fold[i + 1].turnId === it.turnId) {
      entries.push({ key: fold[i + 1].id, kind: 'error', item: fold[i + 1], command: it });
      i++;
      continue;
    }
    if (it.kind === 'error') { entries.push({ key: it.id, kind: 'error', item: it }); continue; }
    if (isGroupable(it)) {
      let end = i + 1;
      while (end < fold.length && (isGroupable(fold[end]) || fold[end].kind === 'thought') &&
        !(fold[end].kind === 'command' && fold[end].status === 'failed' && fold[end + 1]?.kind === 'error')) end++;
      const items = fold.slice(i, end).filter(isGroupable);
      const { label, icon } = groupSummary(items);
      entries.push({ key: `group:${it.id}`, kind: 'group', items, label, icon });
      i = end - 1;
      continue;
    }
    entries.push({ key: it.id, kind: 'note', item: it });
  }
  return entries;
}

function sameWork(a: Work, b: Work): boolean {
  if (a.live !== b.live || a.answered !== b.answered || a.durationMs !== b.durationMs || !sameAct(a.act, b.act) || a.since !== b.since ||
    a.entries.length !== b.entries.length) return false;
  return a.entries.every((e, i) => {
    const f = b.entries[i];
    if (e.key !== f.key || e.kind !== f.kind) return false;
    if (e.kind === 'group' && f.kind === 'group') return e.items.length === f.items.length && e.items.every((it, j) => it === f.items[j]);
    if (e.kind === 'error' && f.kind === 'error') return e.item === f.item && e.command === f.command;
    return (e as { item: unknown }).item === (f as { item: unknown }).item;
  });
}

/** Body rhythm: 14 px text on 26 px lines (board .p 14/26, from native shots 02 / 03). */
export const LINE = 26;

/** First guess at a row's height before it is measured (keeps the scrollbar honest on long conversations). */
export function estimate(u: Unit, width: number, open = false): number {
  const w = Math.max(200, width);
  const lines = (chars: number, cw: number, room = w) => Math.max(1, Math.ceil((chars * cw) / room));
  switch (u.kind) {
    case 'user': {
      // An attachment strip above the bubble: app-shot cards are 179 px (10 + 140 + 4 + 17 + 8), chips 25 px.
      const m = u.item.meta;
      const strip = (Array.isArray(m?.appshots) && m.appshots.length ? 187 : 0) + (Array.isArray(m?.chips) && m.chips.length ? 33 : 0);
      return u.pad + strip + (u.item.text ? 26 + LINE * lines(u.item.text.length, 8.2, Math.min(488, w)) : 0);
    }
    case 'work': {
      if (!open) return u.pad + LINE;
      return u.pad + LINE + 18 + u.work.entries.reduce((n, e) => n + (e.kind === 'md' ? 14 + LINE * lines(e.item.text.length, 8)
        : e.kind === 'group' ? 38 : e.kind === 'error' ? 110 : 30), 0);
    }
    case 'note': return u.pad + 20;
    case 'error': return u.pad + (u.command ? 190 : 110);
    case 'footer': return 40;
    case 'md': {
      const src = u.src;
      const rows = src.split('\n');
      if (/^\s{0,3}(```|~~~)/.test(src)) return u.pad + 44 + 19 * rows.length;
      if (/^\s*\|/.test(src)) return u.pad + 36 + 50 * Math.max(1, rows.length - 2);
      let visual = 0;
      for (const r of rows) {
        if (!r.trim()) continue;
        const wide = (r.match(/[⺀-鿿가-힯＀-￯]/g) ?? []).length;
        visual += Math.max(1, Math.ceil(((r.length - wide) * 7.3 + wide * 14.2) / w));
      }
      return u.pad + LINE * Math.max(1, visual);
    }
  }
}
