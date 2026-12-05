// Notices (W10), owner L4: what Pulse (header islands) and Tide (Dock planets) announce, derived from changes to
// the conversations in the store. Semantics follow macOS Core/ConversationNotice.swift (kinds, hold times, urgency,
// halo levels); the producer is the store, so L3's mock engine and a future Core feed reach the same path.
// At start the current state is the baseline: nothing already there is announced again (macOS `ingest`).
import { useOC } from '../../store';
import type { Conversation, ConvId, TranscriptItem } from '../../store/types';
import { isMsg, t as translate, tr, type Msg, type Vars } from '../../i18n';
import { ACTIVITY_HOLD, type ActivityTask } from './activity';

export type NoticeKind =
  | 'command' | 'step' | 'spawn' | 'finish' | 'tests' | 'approval' | 'question'
  | 'retryingError' | 'stoppedError' | 'done' | 'context' | 'reply'
  /** A sub-agent failed (red), was stopped, or needs the user (it asks in its own place, the Constellation). */
  | 'subFailed' | 'subStopped' | 'subWaiting'
  /** The plan changed (user 11-27, M01 answer 2: plan progress in the island, only when the plan updates). */
  | 'plan'
  /** The conversation's live activity (S3002-02, activity.ts): a smart summary started, or is ready / failed. */
  | 'activity';

/** Playground02 HALO: none, card-sized, or column-wide (stopping failure, approval leaving the sandbox, context >= 90%). */
export type Halo = 'none' | 'card' | 'column';

export interface Notice {
  id: number;
  conv: ConvId;
  kind: NoticeKind;
  /** The words in the language of the moment it was said (what readers that do not translate show, and what the plan
   *  feed compares). Shown words come from noticeText(), which says them in the language now. */
  text: string;
  /** S0201-14: the words as a msgid and its vars, translated where shown (noticeText), so a language switch reaches a
   *  notice that is already out. Absent: `text` is the request's own words (a question as asked, an approval's title). */
  msg?: Msg;
  vars?: Vars;
  /** Vars that are msgids themselves (a live activity's label), translated with it. */
  msgVars?: string[];
  /** Pending request this notice asks about (approval / question id). */
  requestId?: string;
  requestPosition?: { index: number; total: number };
  /** Option labels as asked (a card that is leaving keeps its own buttons). */
  options?: string[];
  progress?: number;
  context?: number;
  /** Plan notices: the step being worked on (1-based; total + 1 once all are done), steps done, steps in all. */
  plan?: { at: number; done: number; total: number };
  /** Live activity notices: the task as it was when said (activity.ts). */
  activity?: Pick<ActivityTask, 'id' | 'kind' | 'label' | 'done' | 'total' | 'state'>;
  halo: Halo;
  urgent: boolean;
  /** Seconds it stays out (macOS ConversationNotice.hold). */
  hold: number;
}

const HOLD: Record<NoticeKind, number> = {
  command: 3, done: 3, step: 2.4, tests: 2.4, context: 2.4, spawn: 2, finish: 2.2,
  approval: 7, question: 7, retryingError: 5, stoppedError: 5, reply: 1.8,
  subFailed: 5, subStopped: 2.2, subWaiting: 5, plan: 3,
  // Board 1: the start is said for 2.4 s (as tests), the end for 3 s (as done); activityNotice sets the end's.
  activity: ACTIVITY_HOLD.start,
};

/** An approval is column-level only when its request says it leaves the sandbox (never inferred from command text). */
function approvalLeaves(c: Conversation): boolean {
  const a = c.pending?.approval as (Record<string, unknown> | undefined);
  return !!a && (a.leavesSandbox === true || a.destructive === true || a.networkAccess === true);
}

function haloOf(kind: NoticeKind, c: Conversation, context?: number): Halo {
  switch (kind) {
    case 'done': case 'question': return 'card';
    case 'approval': return approvalLeaves(c) ? 'column' : 'card';
    case 'stoppedError': return 'column';
    case 'context': return (context ?? 0) >= 0.9 ? 'column' : 'none';
    default: return 'none';
  }
}

/** What a notice says: product words as a msgid and vars (translated where shown), or a request's own words as is. */
type Said = string | { msg: Msg; vars?: Vars; msgVars?: string[] };
const say = (msg: Msg, vars?: Vars, msgVars?: string[]): Said => ({ msg, vars, msgVars });
/** A request's own words as they are; our fallback words (core/normalize.ts: "Allow this request?", "Request for
 *  input") said in the interface language. */
const sayAsIs = (text: string): Said => (isMsg(text) ? say(text) : text);

function sayNow(w: { msg: Msg; vars?: Vars; msgVars?: string[] }): string {
  let vars = w.vars;
  if (vars && w.msgVars?.length) {
    vars = { ...vars };
    for (const k of w.msgVars) if (k in vars) vars[k] = tr(String(vars[k]));
  }
  return translate(w.msg, vars);
}

/** A notice's words in the current language (S0201-14). The component that shows them subscribes to the language
 *  (useT / useLang), so a switch re-renders them. */
export function noticeText(n: Pick<Notice, 'text' | 'msg' | 'vars' | 'msgVars'>): string {
  return n.msg ? sayNow({ msg: n.msg, vars: n.vars, msgVars: n.msgVars }) : n.text;
}

let serial = 0;
function make(c: Conversation, kind: NoticeKind, said: Said, extra: Partial<Notice> = {}): Notice {
  const halo = haloOf(kind, c, extra.context);
  const words = typeof said === 'string' ? { text: said }
    : { text: sayNow(said), msg: said.msg, ...(said.vars ? { vars: said.vars } : {}), ...(said.msgVars ? { msgVars: said.msgVars } : {}) };
  return {
    id: ++serial, conv: c.id, kind, ...words, halo,
    urgent: kind === 'approval' || kind === 'question' || kind === 'retryingError' || kind === 'stoppedError'
      || kind === 'subFailed' || kind === 'subWaiting' || halo === 'column',
    hold: HOLD[kind], ...extra,
  };
}

/** A live activity task as a notice (S3002-02, board 1): "Smart summary" while it runs (its ring and count beside),
 *  "Smart summary ready" / "… failed" when it ends, said for ACTIVITY_HOLD.done. Null for a conversation not in the
 *  store. */
export function activityNotice(t: ActivityTask): Notice | null {
  const c = useOC.getState().conversations[t.conv];
  if (!c) return null;
  // The label is an English msgid ("Smart summary"; a caller's own label passes through as is).
  const text = t.state === 'running' ? say(t.label as Msg)
    : say(t.state === 'ready' ? '{label} ready' : '{label} failed', { label: t.label }, ['label']);
  return make(c, 'activity', text, {
    progress: t.done / t.total,
    activity: { id: t.id, kind: t.kind, label: t.label, done: t.done, total: t.total, state: t.state },
    ...(t.state === 'running' ? {} : { hold: ACTIVITY_HOLD.done }),
  });
}

/** The pending request of a conversation as a notice (re-opened by hovering its compact island). */
const pendingNotices = new WeakMap<NonNullable<Conversation['pending']>, Notice>();
export function pendingNotice(c: Conversation | undefined): Notice | null {
  if (!c?.pending) return null;
  const cached = pendingNotices.get(c.pending);
  if (cached) return cached;
  const n = c.pending.approval ? make(c, 'approval', approvalText(c), { requestId: c.pending.approval.id, requestPosition: requestPosition(c) })
    : c.pending.question ? questionNotice(c) : null;
  if (n) pendingNotices.set(c.pending, n);
  return n;
}

function questionNotice(c: Conversation): Notice {
  const q = c.pending!.question!;
  return make(c, 'question', sayAsIs(q.prompt), { requestId: q.id, options: (q.options ?? []).map(o => o.label),
    requestPosition: requestPosition(c) });
}

function requestPosition(c: Conversation): Notice['requestPosition'] {
  const queue = c.pending?.queue;
  return queue && { index: queue.index, total: queue.total };
}

function approvalText(c: Conversation) {
  const a = c.pending!.approval!;
  return a.command ? say('Run {command}?', { command: a.command }) : sayAsIs(a.title);
}

/** Tests progress, if a command item carries it: meta.tests = { done, total } (L3 mock / future Core). */
function testsOf(it: TranscriptItem): { done: number; total: number } | null {
  const t = it.meta?.tests as { done?: number; total?: number } | undefined;
  if (t && typeof t.done === 'number' && typeof t.total === 'number' && t.total > 0) return { done: t.done, total: t.total };
  return null;
}

/** The plan as a notice: "Step 2 of 5 · <that step's title>", the ring filled by steps done. */
function planNotice(c: Conversation): Notice | null {
  const steps = c.plan ?? [];
  if (!steps.length) return null;
  const done = steps.filter(s => s.done).length, current = steps.findIndex(s => s.current), total = steps.length;
  const open = current < 0 ? steps.findIndex(s => !s.done) : current;
  const text = open < 0 ? say('All {n} steps done', { n: total })
    : say('Step {at} of {total} · {title}', { at: open + 1, total, title: steps[open].title });
  return make(c, 'plan', text, { progress: done / total, plan: { at: open < 0 ? total + 1 : open + 1, done, total } });
}

/** What identifies a plan update: L3's `planRev` (+1 on every plan change; absent until the first one, cleared by
 *  Reset, which also re-baselines the feed), else what the steps say (titles and done). */
function planKey(c: Conversation): string {
  if (typeof c.planRev === 'number') return `rev ${c.planRev}`;
  return (c.plan ?? []).map(s => `${s.done ? 1 : 0}${s.title}`).join('');
}

interface Snap {
  ref: Conversation;
  run: Conversation['run'];
  approval?: string;
  question?: string;
  len: number;
  /** Status (and tests count) of the last few items, by id. */
  tail: Map<string, string>;
  subs: Map<string, string>;
  ctxBand: number;
  startedAt: number;
  edits: number;
  plan: string;
}

const TAIL = 6;
const band = (x: number) => (x >= 0.9 ? 2 : x >= 0.8 ? 1 : 0);

function snap(c: Conversation, prev?: Snap): Snap {
  const tail = new Map<string, string>();
  for (const it of c.items.slice(-TAIL)) {
    const t = testsOf(it);
    tail.set(it.id, `${it.status ?? ''}|${t ? `${t.done}/${t.total}` : ''}`);
  }
  return {
    ref: c, run: c.run, approval: c.pending?.approval?.id, question: c.pending?.question?.id, len: c.items.length, tail,
    subs: new Map(c.subAgents.map(s => [s.id, s.run])), ctxBand: band(c.contextUsed),
    startedAt: prev?.startedAt ?? performance.now(), edits: prev?.edits ?? 0, plan: planKey(c),
  };
}

/** What changed between two snapshots, as notices (oldest first). */
function diff(p: Snap, c: Conversation): { out: Notice[]; next: Snap } {
  const out: Notice[] = [];
  const next = snap(c, p);
  if (p.run !== 'running' && c.run === 'running') { next.startedAt = performance.now(); next.edits = 0; out.push(make(c, 'command', say('Working'))); }
  // New items.
  for (const it of c.items.slice(p.len)) {
    if (it.kind === 'command') {
      const t = testsOf(it);
      if (t) out.push(make(c, 'tests', say('Tests {done}/{total}', { done: t.done, total: t.total }), { progress: t.done / t.total }));
      else if (it.status === 'running') out.push(make(c, 'command', say('Running {command}', { command: it.text })));
      else if (it.status === 'ok') out.push(make(c, 'step', say('Finished · {command}', { command: it.text })));
    } else if (it.kind === 'edit') {
      next.edits += 1;
      out.push(make(c, 'step', say('Edited {file}', { file: it.text.split('/').pop() ?? it.text })));
    } else if (it.kind === 'error') {
      const still = it.meta?.stillRunning === true;
      out.push(make(c, still ? 'retryingError' : 'stoppedError',
        // Core's words as they are; our fallback ('Core error', core/timeline.ts) in the interface language.
        say(still ? 'Error · still working: {error}' : 'Stopped: {error}', { error: it.text }, ['error'])));
    }
  }
  // Status changes on items that were already there.
  for (const it of c.items.slice(Math.max(0, Math.min(p.len, c.items.length) - TAIL), Math.min(p.len, c.items.length))) {
    const was = p.tail.get(it.id);
    if (was === undefined) continue;
    const t = testsOf(it);
    const now = `${it.status ?? ''}|${t ? `${t.done}/${t.total}` : ''}`;
    if (now === was) continue;
    if (it.kind === 'command' && t) out.push(make(c, 'tests', say('Tests {done}/{total}', { done: t.done, total: t.total }), { progress: t.done / t.total }));
    else if (it.kind === 'command' && it.status === 'ok') out.push(make(c, 'step', say('Finished · {command}', { command: it.text })));
    else if (it.kind === 'command' && it.status === 'running') out.push(make(c, 'command', say('Running {command}', { command: it.text })));
  }
  // Requests.
  if (c.pending?.queue || p.ref.pending?.queue) {
    const head = pendingNotice(c);
    const previous = p.approval ?? p.question;
    if (head && head.requestId !== previous) out.push(head);
    if (!head && previous) out.push(make(c, 'reply', say('Response received')));
  } else {
    if (c.pending?.approval && c.pending.approval.id !== p.approval) out.push(pendingNotice(c)!);
    if (c.pending?.question && c.pending.question.id !== p.question) out.push(questionNotice(c));
    if ((p.approval && !c.pending?.approval) || (p.question && !c.pending?.question)) out.push(make(c, 'reply', say('Response received')));
  }
  // Sub-agents (Constellation tells the rest; Pulse only counts).
  const running = c.subAgents.filter(s => s.run === 'running').length;
  // One msgid per sentence, with and without the running count (" · 2 running").
  const sub = (alone: Msg, counted: Msg, vars: Vars) => (running ? say(counted, { ...vars, running }) : say(alone, vars));
  for (const s of c.subAgents) {
    const was = p.subs.get(s.id);
    const title = s.title;
    if (was === undefined) {
      if (s.run === 'failed') out.push(make(c, 'subFailed', sub('{title} failed', '{title} failed · {running} running', { title })));
      else if (s.run === 'waiting') out.push(make(c, 'subWaiting', say('{title} needs your approval', { title })));
      else {
        out.push(make(c, 'spawn', sub('Sub-agent {n} started', 'Sub-agent {n} started · {running} running',
          { n: c.subAgents.indexOf(s) + 1 })));
      }
      continue;
    }
    if (was === s.run) continue;
    // What it became, not only that it stopped running (L2-15: a failure read as "finished").
    if (s.run === 'failed') out.push(make(c, 'subFailed', sub('{title} failed', '{title} failed · {running} running', { title })));
    else if (s.run === 'waiting') out.push(make(c, 'subWaiting', say('{title} needs your approval', { title })));
    else if (s.run === 'cancelled') {
      out.push(make(c, 'subStopped', sub('{title} stopped', '{title} stopped · {running} running', { title })));
    } else if (s.run === 'done' && was === 'running') {
      out.push(make(c, 'finish', sub('{title} finished', '{title} finished · {running} running', { title })));
    } else if (s.run === 'running' && was === 'waiting') {
      out.push(make(c, 'spawn', sub('{title} running again', '{title} running again · {running} running', { title })));
    }
  }
  // Context bands: 80 % and 90 %.
  if (next.ctxBand > p.ctxBand) {
    out.push(make(c, 'context', say('Context {pct}% used', { pct: Math.round(c.contextUsed * 100) }), { context: c.contextUsed }));
  }
  // The plan changed. After the work notices of the same write (it says where the work now is); before the turn's end,
  // which says more.
  if (next.plan !== p.plan) { const n = planNotice(c); if (n) out.push(n); }
  // The turn ends.
  if (p.run === 'running' || p.run === 'waiting') {
    if (c.run === 'done') {
      const s = Math.max(0, (performance.now() - p.startedAt) / 1000);
      const m = Math.floor(s / 60), sec = Math.floor(s % 60), n = next.edits;
      const done: Msg = m ? (!n ? 'Done in {m}m {s}s' : n === 1 ? 'Done in {m}m {s}s · {n} file changed'
        : 'Done in {m}m {s}s · {n} files changed')
        : !n ? 'Done in {s}s' : n === 1 ? 'Done in {s}s · {n} file changed' : 'Done in {s}s · {n} files changed';
      out.push(make(c, 'done', say(done, { m, s: sec, n })));
    } else if (c.run === 'failed' && !out.some(n => n.kind === 'stoppedError')) {
      const last = [...c.items].reverse().find(i => i.kind === 'error');
      out.push(make(c, 'stoppedError', last ? say('Stopped: {error}', { error: last.text }, ['error'])
        : say('Stopped: the run stopped')));
    }
  }
  return { out, next };
}

type Listener = (n: Notice) => void;

/** One feed per window. Subscribes to the store once; listeners get each notice as it happens. */
export class NoticeFeed {
  private snaps = new Map<ConvId, Snap>();
  private listeners = new Set<Listener>();
  private unsub: (() => void) | null = null;
  started = new Map<ConvId, number>();

  start() {
    if (this.unsub) return;
    const s = useOC.getState();
    for (const c of Object.values(s.conversations)) this.snaps.set(c.id, snap(c));
    this.unsub = useOC.subscribe(st => this.onChange(st.conversations));
  }
  stop() { this.unsub?.(); this.unsub = null; }
  on(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }

  /** Seconds since this conversation's current turn started, for the island clock. */
  elapsed(id: ConvId) { const p = this.snaps.get(id); return p ? (performance.now() - p.startedAt) / 1000 : 0; }

  private onChange(all: Record<ConvId, Conversation>) {
    for (const c of Object.values(all)) {
      const p = this.snaps.get(c.id);
      if (!p) { this.snaps.set(c.id, snap(c)); continue; } // new conversation: baseline, no replay
      if (p.ref === c) continue;
      // Fewer items than before: the conversation was replaced (Reset), not continued. New baseline, no replay.
      if (c.items.length < p.len || c.historyRevision !== p.ref.historyRevision) { this.snaps.set(c.id, snap(c)); continue; }
      let res: { out: Notice[]; next: Snap };
      try { res = diff(p, c); } catch (err) { console.warn('[L4 notices] diff failed', err); this.snaps.set(c.id, snap(c, p)); continue; }
      this.snaps.set(c.id, res.next);
      for (const n of res.out) this.listeners.forEach(l => { try { l(n); } catch (err) { console.warn('[L4 notices] listener', err); } });
    }
    // A reset replaces every conversation: drop snapshots of ones that are gone.
    for (const id of [...this.snaps.keys()]) if (!all[id]) this.snaps.delete(id);
  }

  /** Re-baseline everything (after a full reset). */
  rebase() {
    this.snaps.clear();
    for (const c of Object.values(useOC.getState().conversations)) this.snaps.set(c.id, snap(c));
  }
}
