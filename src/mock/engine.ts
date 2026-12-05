// The mock engine: timers that make conversations A–F move (macOS MockReplay + the demo autoplay).
// - A streams its work and answers in an endless cycle; its sub-agents finish and new ones start.
// - B waits on its approval; Run / Deny / Cancel each continue the way they should.
// - C waits on its question; an answer or Skip continues it.
// - D keeps running after its error. E stays stopped. F is done.
// - Plans move (user 11-27, M01 answer 2: the plan shows in the island when it changes): every finished piece of work
//   (a command that passed, an edit, a written answer) ticks a step off; A's and D's rounds set out a new plan once
//   the last one is done; debug "Plan Update" does one step by hand. Every change counts up `planRev`.
// - Autoplay injects one event every N seconds (`?autoplay=<secs>`, 0 = off, default 8 s), rotating over the
//   conversations and the nine events exactly as macOS AppDemos.startDemoAutoplay does. An open New Chat draft is
//   no conversation yet (L5-09, macOS composingNew): neither autoplay nor an injection without a target touches it.
// - Reset stops every timer, re-seeds the store and starts again (M-RESET, M26).
// Nothing here may throw into the app: timer callbacks and injected events catch and log.
import { oc } from '../store';
import { setConversationRuntime, type ApprovalDecision } from '../store/slices/data';
import type { Conversation, ConvId, PlanStep, Question, TranscriptItem } from '../store/types';
import { register, resetAll, setResetHandler } from '../debug/api';
import { organicRoom, placeOrganicArrival } from '../celestial/planetStore';
import { mountDebugLayer } from '../debug/mount';
import { MOCK_EVENTS, mockLog, useMock, type MockEvent } from './engineStore';
import { swapContent } from '../transcript/swap';
import { workedFor as workedText } from '../core/duration';
import {
  A_CYCLE, APPROVAL_INJECT, ARRIVALS, B_AFTER_RUN, D_CYCLE, DENIED, ERROR_RUNNING, ERROR_STOPPED, PLANS_INJECT, QUESTIONS_INJECT,
  RECOVERY, SKIPPED_QUESTION, SUB_AGENT_TITLES, briefDone, briefNext, briefStart, replyTo, sidechatReply, steerReply,
  type Step,
} from './scripts';

/** Engine tick. Streaming at ~70 characters a second (macOS: 16 characters per 0.25 s tick) in 50 ms steps. */
const TICK_MS = 50;
const DEFAULT_CPS = 70;
/** Sub-agents finish / start on their own every this many ms (macOS background events: 20 s; faster for the demo). */
const SUB_TICK_MS = 12_000;

interface Run {
  turnId: string;
  steps: Step[];
  i: number;
  /** The item the current step is producing. */
  item?: string;
  written: number;
  acc: number;
  wait: number;
  /** The next round of an endless cycle (A, D). */
  next?: () => Step[];
  /** An approval id the run waits on. */
  blocked?: string;
  /** When the current stretch of work began (for "Worked for"). */
  stretchStart?: number;
  hadWork: boolean;
  startedAt: number;
  /** The long prose case (scenario=long, debug "Long conversation"): autoplay leaves it alone, so nothing settles it. */
  long?: boolean;
}

/** The long prose streams at this rate: the ~55k characters left after the prefill take about two minutes, so there is
 *  time to scroll up and around while it grows (hand test U02 / U-PERF). */
const LONG_CPS = 450;

const params = new URLSearchParams(location.search);
const scenario = params.get('scenario');

let runs = new Map<ConvId, Run>();
/** Questions still to ask, one at a time, after the one on screen. */
let questionQueue = new Map<ConvId, { asked: Question[]; answers: string[]; rest: Question[] }>();
let tickTimer: number | null = null;
let subTimer: number | null = null;
let autoplayTimer: number | null = null;
let autoplayTick = 0;
let serial = 0;
let arrivals = 0;
let lastTick = 0;
let generation = 0;
let planInjects = 0;
const cycleIndex = new Map<ConvId, number>();

const now = () => Date.now();
const uid = (p: string) => `${p}-m${++serial}`;
const s = () => oc();
const conv = (id: ConvId): Conversation | undefined => s().conversations[id];
const lastTurn = (c: Conversation) => c.items.at(-1)?.turnId ?? `${c.id}-t0`;

function guard<A extends unknown[], R>(name: string, fn: (...a: A) => R) {
  return (...a: A): R | undefined => {
    try { return fn(...a); } catch (err) { console.warn(`[mock.${name}] ignored error`, err); return undefined; }
  };
}

function cycle(id: ConvId, rounds: Step[][]): () => Step[] {
  return () => {
    const n = cycleIndex.get(id) ?? 0;
    cycleIndex.set(id, n + 1);
    return rounds[n % rounds.length];
  };
}

function newRun(c: Conversation, steps: Step[], extra: Partial<Run> = {}): Run {
  return { turnId: lastTurn(c), steps, i: 0, written: 0, acc: 0, wait: 400, hadWork: false, startedAt: now(), ...extra };
}

// ---- Plans ---------------------------------------------------------------------------------------------------------

/** Every change of a plan goes through here: it counts up `planRev`, the signal that the plan was updated. */
function setPlan(id: ConvId, plan: PlanStep[]) {
  const c = conv(id);
  if (!c) return;
  s().patchConversation(id, { plan, planRev: (c.planRev ?? 0) + 1 });
}

/** The next step of the plan is done (a piece of work finished). False when there is no plan or it is all done. */
function planStep(id: ConvId): boolean {
  const plan = conv(id)?.plan;
  const at = plan ? plan.findIndex(p => !p.done) : -1;
  if (!plan || at < 0) return false;
  setPlan(id, plan.map((p, i) => (i === at ? { ...p, done: true } : p)));
  return true;
}

/** A new plan, only once the one there is done (or there is none): a plan in progress is finished first. */
function newPlan(id: ConvId, titles: string[]): boolean {
  const plan = conv(id)?.plan;
  if (!titles.length || plan?.some(p => !p.done)) return false;
  const base = uid(`${id}-plan`);
  setPlan(id, titles.map((title, i) => ({ id: `${base}-${i}`, title, done: false })));
  return true;
}

// ---- Run stepping ----------------------------------------------------------------------------------------------

function stream(id: ConvId, run: Run, text: string, cps: number, dt: number): boolean {
  run.acc += (cps * dt) / 1000;
  const n = Math.floor(run.acc);
  if (n <= 0) return run.written >= text.length;
  run.acc -= n;
  let end = Math.min(text.length, run.written + n);
  // Never cut a surrogate pair: a lone half shows as a replacement box for one tick.
  const code = text.charCodeAt(end - 1);
  if (end < text.length && code >= 0xd800 && code <= 0xdbff) end += 1;
  if (end > run.written && run.item) s().appendText(id, run.item, text.slice(run.written, end));
  run.written = end;
  return end >= text.length;
}

/** W6-04: the native duration format (core/duration.ts); at least a second, as before. */
const workedFor = (ms: number) => workedText(Math.max(1000, ms));

function advance(id: ConvId, run: Run, dt: number) {
  if (run.blocked) return;
  if (run.wait > 0) { run.wait -= dt; return; }
  const step = run.steps[run.i];
  if (!step) { finish(id, 'done'); return; }
  const st = s();
  switch (step.k) {
    case 'think': {
      if (!run.item) {
        run.item = uid(id);
        run.stretchStart ??= now();
        run.hadWork = true;
        st.appendItem(id, { id: run.item, turnId: run.turnId, kind: 'thought', text: '', status: 'running', meta: { startedAt: now() } });
        run.written = 0; run.acc = 0;
      }
      if (stream(id, run, step.text, DEFAULT_CPS, dt)) {
        const item = conv(id)?.items.findLast(x => x.id === run.item);
        const started = (item?.meta?.startedAt as number) ?? now();
        st.updateItem(id, run.item, { status: 'ok', meta: { seconds: Math.max(1, Math.round((now() - started) / 1000)) } });
        run.item = undefined; run.i++; run.wait = 350;
      }
      break;
    }
    case 'command': {
      if (!run.item) {
        run.item = uid(id);
        run.stretchStart ??= now();
        run.hadWork = true;
        st.appendItem(id, { id: run.item, turnId: run.turnId, kind: 'command', text: step.cmd, status: 'running', meta: { startedAt: now() } });
        run.wait = step.ms ?? 1100;
        break;
      }
      const item = conv(id)?.items.findLast(x => x.id === run.item);
      const started = (item?.meta?.startedAt as number) ?? now();
      const exit = step.exit ?? 0;
      st.updateItem(id, run.item, { status: exit === 0 ? 'ok' : 'failed', meta: { output: step.output, exitCode: exit, durationMs: now() - started } });
      st.patchConversation(id, { contextUsed: Math.min(0.98, (conv(id)?.contextUsed ?? 0) + 0.004) });
      // A command that failed finished nothing of the plan.
      if (exit === 0) planStep(id);
      run.item = undefined; run.i++; run.wait = 300;
      break;
    }
    case 'edit': {
      run.stretchStart ??= now();
      run.hadWork = true;
      st.appendItem(id, { id: uid(id), turnId: run.turnId, kind: 'edit', text: step.file, status: 'ok', meta: { added: step.added, removed: step.removed, diff: step.diff } });
      planStep(id);
      run.i++; run.wait = 450;
      break;
    }
    case 'write': {
      if (!run.item) {
        if (run.hadWork && run.stretchStart) {
          st.appendItem(id, { id: uid(id), turnId: run.turnId, kind: 'note', text: workedFor(now() - run.stretchStart), meta: { variant: 'worked' } });
        }
        run.item = uid(id);
        const pre = step.prefill ?? 0;
        st.appendItem(id, { id: run.item, turnId: run.turnId, kind: 'assistant', text: step.text.slice(0, pre), status: 'streaming' });
        st.patchConversation(id, { streamingItemId: run.item, updatedMinutesAgo: 0 });
        run.written = pre; run.acc = 0;
      }
      if (stream(id, run, step.text, step.cps ?? DEFAULT_CPS, dt)) {
        st.updateItem(id, run.item, { status: 'ok' });
        st.patchConversation(id, { streamingItemId: undefined, contextUsed: Math.min(0.98, (conv(id)?.contextUsed ?? 0) + 0.006) });
        planStep(id);
        run.item = undefined; run.hadWork = false; run.stretchStart = undefined; run.i++; run.wait = 500;
      }
      break;
    }
    case 'error': {
      st.appendItem(id, { id: uid(id), turnId: run.turnId, kind: 'error', text: step.text, meta: { title: step.title, stillRunning: step.stillRunning } });
      if (!step.stillRunning) { finish(id, 'failed'); return; }
      run.i++; run.wait = 800;
      break;
    }
    case 'plan': {
      // A new plan stands a moment before its first step is ticked off (an edit right after it would tick it at once:
      // two updates 0.4 s apart, too quick to read).
      run.wait = newPlan(id, step.steps) ? 1200 : 250;
      run.i++;
      break;
    }
    case 'finish': {
      if (run.next) { run.steps = run.next(); run.i = 0; run.wait = 1500; break; }
      finish(id, 'done');
      return;
    }
  }
}

/** End the run and leave the conversation in `state`. A queued message starts the next turn (U23: queue). */
function finish(id: ConvId, state: 'done' | 'failed') {
  runs.delete(id);
  const c = conv(id);
  if (!c) return;
  // Unread only for conversations not on screen as a column.
  const seen = s().layout.columns.includes(id);
  s().patchConversation(id, { run: state, streamingItemId: undefined, unread: seen ? c.unread : c.unread + 1, updatedMinutesAgo: 0 });
  if (state === 'done' && c.queued.length) {
    const [first, ...rest] = c.queued;
    const anchors = c.queuedSidechatAnchors;
    s().patchConversation(id, { queued: rest, ...(anchors ? { queuedSidechatAnchors: anchors.slice(1) } : {}) });
    s().send(id, first, c.parentId ? anchors?.[0] ?? null : undefined);
  }
  wake();
}

/**
 * Finish whatever the run was in the middle of, so nothing stays "running" on screen and no sentence is left cut off:
 * text being written is completed at once. With `keepRun` the run stays, moved to the step after the one it was on.
 */
function settle(id: ConvId, keepRun = false) {
  const c = conv(id);
  if (!c) return;
  const st = s();
  const run = runs.get(id);
  if (run?.item) {
    const step = run.steps[run.i];
    if (step && (step.k === 'write' || step.k === 'think') && run.written < step.text.length) {
      st.appendText(id, run.item, step.text.slice(run.written));
    }
    if (step && step.k === 'think') st.updateItem(id, run.item, { status: 'ok', meta: { seconds: Math.max(1, Math.round((now() - run.startedAt) / 1000)) } });
    run.item = undefined; run.written = 0; run.acc = 0; run.i++;
  }
  for (const it of conv(id)?.items.slice(-12) ?? []) {
    if (it.kind === 'thought' && it.status === 'running') st.updateItem(id, it.id, { status: 'ok', meta: { seconds: 1 } });
    if (it.kind === 'command' && (it.status === 'running' || it.status === 'waiting')) st.updateItem(id, it.id, { status: 'cancelled' });
    if (it.kind === 'assistant' && it.status === 'streaming') st.updateItem(id, it.id, { status: 'ok' });
  }
  st.patchConversation(id, { streamingItemId: undefined, pending: undefined });
  questionQueue.delete(id);
  if (!keepRun) runs.delete(id);
  else if (run) { run.blocked = undefined; if (run.i >= run.steps.length) run.i = run.steps.length - 1; }
}

// ---- Timers ----------------------------------------------------------------------------------------------------

function tick() {
  const t = performance.now();
  const dt = Math.min(250, t - lastTick);
  lastTick = t;
  for (const [id, run] of [...runs]) {
    try { advance(id, run, dt); } catch (err) { console.warn('[mock.tick] ignored error', err); runs.delete(id); }
  }
  if (![...runs.values()].some(r => !r.blocked)) sleep();
}

/** Run the tick only while some run can move: nothing ticks at rest (ARCHITECTURE rule 8). */
function wake() {
  if (tickTimer != null || useMock.getState().paused) return;
  if (![...runs.values()].some(r => !r.blocked)) return;
  lastTick = performance.now();
  tickTimer = window.setInterval(tick, TICK_MS);
}
function sleep() {
  if (tickTimer != null) { clearInterval(tickTimer); tickTimer = null; }
}

function subTick() {
  if (useMock.getState().paused || !useMock.getState().subAgentTicks) return;
  const st = s();
  const c = Object.values(st.conversations).find(x => x.run === 'running' && x.subAgents.length > 0);
  if (!c) return;
  if (c.subAgents.some(a => a.run === 'running')) inject('subAgentDone', c.id, true);
  else inject('addSubAgent', c.id, true);
  // W17: the ones still running say one more thing (their brief on the right track of Customize).
  const after = s().conversations[c.id];
  if (!after) return;
  let moved = false;
  const subAgents = after.subAgents.map(a => {
    if (a.run !== 'running') return a;
    const next = briefNext(a.title, a.lines?.length ?? 0);
    if (!next) return a;
    moved = true;
    return { ...a, lines: [...(a.lines ?? []), next] };
  });
  if (moved) s().patchConversation(c.id, { subAgents });
}

function setTimers() {
  clearTimers();
  const m = useMock.getState();
  if (m.paused) return;
  wake();
  subTimer = window.setInterval(guard('subTick', subTick), SUB_TICK_MS);
  if (m.autoplaySecs > 0) {
    autoplayTimer = window.setInterval(guard('autoplay', autoplay), Math.max(3, m.autoplaySecs) * 1000);
  }
}
function clearTimers() {
  sleep();
  if (subTimer != null) { clearInterval(subTimer); subTimer = null; }
  if (autoplayTimer != null) { clearInterval(autoplayTimer); autoplayTimer = null; }
}

/** macOS AppDemos.startDemoAutoplay: conversation ids sorted, event and target both rotate with the tick. */
const AUTOPLAY_EVENTS: MockEvent[] = ['approval', 'question', 'complete', 'errorStopped', 'addSubAgent', 'subAgentDone', 'contextUp'];
function autoplay() {
  const { layout, newChatDraft } = s();
  const ids = [...layout.columns, ...layout.dock].filter(x => x !== newChatDraft).sort();
  if (!ids.length) return;
  let id = ids[autoplayTick % ids.length];
  // The long prose case is left alone: an approval, a question, Complete or an error would settle it, which writes
  // the rest of the text at once (the director's run 261127-041226: END-0900 after 2.5 s).
  if (runs.get(id)?.long) id = ids[(autoplayTick + 1) % ids.length];
  const event = AUTOPLAY_EVENTS[autoplayTick % AUTOPLAY_EVENTS.length];
  autoplayTick++;
  if (runs.get(id)?.long || conv(id)?.pending?.queue) return;
  const ok = inject(event, id, true);
  mockLog(`autoplay ${event} → ${id}${ok ? '' : ' (nothing to do)'}`);
}

// ---- Runtime: what the store tells us after the user acts -------------------------------------------------------

setConversationRuntime({
  sent: guard('sent', (id: ConvId, text: string) => {
    const c = conv(id);
    if (!c) return;
    settle(id);
    s().patchConversation(id, { run: 'running' });
    // A sidechat answers about its parent; its first question carries the margin quote (W16).
    const first = c.items.filter(i => i.kind === 'user').length <= 1;
    const steps = c.parentId ? sidechatReply(text, first ? c.anchor?.quote : undefined) : replyTo(text);
    runs.set(id, newRun(c, steps, { turnId: lastTurn(c) }));
    wake();
  }),
  approval: guard('approval', (id: ConvId, approvalId: string, decision: ApprovalDecision) => {
    const run = runs.get(id);
    const c = conv(id);
    if (!c) return;
    if (decision === 'cancel') { runs.delete(id); questionQueue.delete(id); mockLog(`${id}: approval cancelled`); return; }
    const toolId = c.items.findLast(x => x.kind === 'command' && (x.status === 'running' || x.status === 'declined'))?.id;
    if (run && run.blocked === approvalId) {
      run.blocked = undefined;
      if (decision === 'run') {
        run.item = toolId; // the waiting command row now runs
        const step = run.steps[run.i];
        run.wait = step && step.k === 'command' ? (step.ms ?? 1100) : 600;
        run.stretchStart ??= now();
        run.hadWork = true;
      } else {
        run.item = undefined; run.steps = DENIED; run.i = 0; run.wait = 600;
      }
    } else {
      // No run waiting on it (e.g. the store was changed by hand): continue sensibly anyway.
      runs.set(id, newRun(c, decision === 'run' ? APPROVAL_INJECT.steps.slice(1).concat({ k: 'finish' }) : DENIED));
      if (decision === 'run' && toolId) s().updateItem(id, toolId, { status: 'ok', meta: { exitCode: 0, durationMs: 900, output: '' } });
    }
    mockLog(`${id}: approval ${decision}`);
    wake();
  }),
  answered: guard('answered', (id: ConvId, questionId: string, answer: string | null) => {
    const c = conv(id);
    if (!c) return;
    const q = questionQueue.get(id);
    // One question at a time: an answer or a Skip moves to the next one; after the last, the agent continues.
    if (q && q.rest.length) {
      const [next, ...rest] = q.rest;
      if (answer != null) q.answers.push(answer);
      q.asked.push(next);
      q.rest = rest;
      if (c.pending?.question?.id !== next.id) s().patchConversation(id, { pending: { ...c.pending, question: next }, run: 'waiting' });
      mockLog(`${id}: answered ${questionId}, next question`);
      return;
    }
    const answers = q ? [...q.answers, ...(answer != null ? [answer] : [])] : answer != null ? [answer] : [];
    questionQueue.delete(id);
    runs.delete(id);
    if (!answers.length) {
      const turnId = lastTurn(c);
      s().appendItem(id, { id: uid(id), turnId, kind: 'note', text: 'Question skipped', meta: { variant: 'skipped', requestEcho: true } });
      s().patchConversation(id, { run: 'running' });
      runs.set(id, newRun(c, SKIPPED_QUESTION));
      wake();
    } else {
      // Normie shows the user's message (macOS MockReplay.answer). Organic shows each answer on its own request row.
      const text = answers.join('\n');
      const turnId = lastTurn(c);
      s().appendItem(id, { id: uid(id), turnId, kind: 'user', text, meta: { at: now(), requestEcho: true } });
      s().patchConversation(id, { run: 'running', updatedMinutesAgo: 0 });
      runs.set(id, newRun(conv(id)!, replyTo(text), { turnId }));
      wake();
    }
    mockLog(`${id}: ${answer == null ? 'skipped' : 'answered'} ${questionId}`);
  }),
  steered: guard('steered', (id: ConvId, text: string) => {
    const c = conv(id);
    if (!c) return;
    const run = runs.get(id);
    const extra = steerReply(text);
    if (!run) { runs.set(id, newRun(c, [...extra, { k: 'finish' }])); wake(); return; }
    // After the step it is on (a step in progress finishes first), before the rest of the plan.
    const at = run.item ? run.i + 1 : run.i;
    run.steps = [...run.steps.slice(0, at), ...extra, ...run.steps.slice(at)];
    mockLog(`${id}: steered`);
    wake();
  }),
  stopped: guard('stopped', (id: ConvId) => {
    runs.delete(id);
    questionQueue.delete(id);
    mockLog(`${id}: stopped`);
  }),
});

// ---- Injections (debug panel, autoplay, window.__oc.actions) ----------------------------------------------------

function targetId(id?: unknown): ConvId | undefined {
  if (typeof id === 'string' && conv(id)) return id;
  const t = useMock.getState().target;
  if (t && conv(t)) return t;
  const { layout, newChatDraft } = s();
  if (!newChatDraft || layout.full !== newChatDraft) return layout.full ?? undefined;
  // The full one is an open New Chat draft (L5-09): the first other column, else the Dock's first.
  return [...layout.columns, ...layout.dock].find(x => x !== newChatDraft && !!conv(x));
}

export function inject(event: MockEvent, id?: ConvId | null, quiet = false): boolean {
  if (!MOCK_EVENTS.some(e => e.id === event)) return false;
  // An explicit target that does not exist is a driver mistake: do nothing rather than hit another conversation.
  if (id != null && !conv(id)) return false;
  const target = targetId(id);
  const c = target ? conv(target) : undefined;
  if (!target || !c) return false;
  const st = s();
  const turnId = lastTurn(c);
  let ok = true;
  switch (event) {
    case 'approval': {
      if (c.pending?.approval) { ok = false; break; }
      const prev = runs.get(target);
      settle(target, true);
      const cmdId = uid(target);
      st.appendItem(target, { id: cmdId, turnId, kind: 'command', text: APPROVAL_INJECT.command, status: 'waiting' });
      const apId = `${cmdId}-approval`;
      st.patchConversation(target, {
        run: 'waiting', updatedMinutesAgo: 0,
        pending: { approval: { id: apId, title: 'Run this command?', command: APPROVAL_INJECT.command, reason: APPROVAL_INJECT.reason } },
      });
      // Keep an endless cycle (A, D) going after the demo command, so the demo stays alive.
      runs.set(target, newRun(c, [...APPROVAL_INJECT.steps, { k: 'finish' }], { blocked: apId, item: cmdId, next: prev?.next, turnId, hadWork: true, stretchStart: now() }));
      break;
    }
    case 'question': {
      askQuestions(target);
      break;
    }
    case 'errorRunning': {
      const running = runs.get(target);
      settle(target, true);
      st.appendItem(target, { id: uid(target), turnId, kind: 'command', text: ERROR_RUNNING.cmd, status: 'failed', meta: { exitCode: 1, durationMs: 4100, output: ERROR_RUNNING.output } });
      st.appendItem(target, { id: uid(target), turnId, kind: 'error', text: ERROR_RUNNING.text, meta: { title: ERROR_RUNNING.title, stillRunning: true } });
      st.patchConversation(target, { run: 'running', updatedMinutesAgo: 0 });
      if (running) running.wait = 1500;
      else runs.set(target, newRun(c, RECOVERY, { stretchStart: now(), hadWork: true, wait: 1500 }));
      break;
    }
    case 'errorStopped': {
      settle(target);
      st.appendItem(target, { id: uid(target), turnId, kind: 'command', text: ERROR_STOPPED.cmd, status: 'failed', meta: { exitCode: ERROR_STOPPED.exitCode, durationMs: ERROR_STOPPED.durationMs, output: ERROR_STOPPED.output } });
      st.appendItem(target, { id: uid(target), turnId, kind: 'error', text: ERROR_STOPPED.text, meta: { title: ERROR_STOPPED.title, stillRunning: false } });
      st.patchConversation(target, { run: 'failed', updatedMinutesAgo: 0, unread: c.unread + 1 });
      break;
    }
    case 'complete': {
      settle(target);
      st.appendItem(target, { id: uid(target), turnId, kind: 'assistant', text: 'Demo work completed. The checks passed.' });
      st.patchConversation(target, {
        run: 'done', updatedMinutesAgo: 0, unread: c.unread + 1,
        subAgents: c.subAgents.map(a => ({ ...a, run: 'done' as const })),
      });
      break;
    }
    case 'compaction': {
      const before = Math.round(c.contextUsed * 100);
      const used = Math.max(0.06, c.contextUsed * 0.3);
      st.patchConversation(target, { contextUsed: used });
      st.appendItem(target, { id: uid(target), turnId, kind: 'note', text: `Context compacted · ${before}% → ${Math.round(used * 100)}% of the context window`, meta: { variant: 'compaction' } });
      break;
    }
    case 'addSubAgent': {
      const n = c.subAgents.length;
      const title = SUB_AGENT_TITLES[(serial + n) % SUB_AGENT_TITLES.length];
      st.patchConversation(target, { subAgents: [...c.subAgents, { id: uid(`${target}-s`), title, run: 'running', lines: briefStart(title), startedAt: now() }] });
      break;
    }
    case 'subAgentDone': {
      const i = c.subAgents.findIndex(a => a.run === 'running');
      if (i < 0) { ok = false; break; }
      const subAgents = c.subAgents.slice();
      subAgents[i] = { ...subAgents[i], run: 'done', lines: briefDone(subAgents[i].title, subAgents[i].lines) };
      // Keep the orbit readable: once more than six are done, the oldest done one leaves.
      const done = subAgents.filter(a => a.run === 'done');
      st.patchConversation(target, { subAgents: done.length > 6 ? subAgents.filter(a => a !== done[0]) : subAgents });
      break;
    }
    case 'contextUp':
      st.patchConversation(target, { contextUsed: Math.min(1, c.contextUsed + 0.15) });
      break;
    case 'planUpdate':
      // One step by hand; a plan that is done (or none) gets a new one, so the event always updates the plan.
      if (!planStep(target)) newPlan(target, PLANS_INJECT[planInjects++ % PLANS_INJECT.length]);
      break;
  }
  if (!quiet) mockLog(`${MOCK_EVENTS.find(e => e.id === event)?.label ?? event} → ${target}${ok ? '' : ' (nothing to do)'}`);
  wake();
  return ok;
}

/** "New Conversation Arrives": a new conversation with its first message joins the Dock and starts working. */
export function arrive(): ConvId | undefined {
  while (conv(`N${arrivals + 1}`)) arrivals++;
  const tpl = ARRIVALS[arrivals % ARRIVALS.length];
  arrivals++;
  const id = `N${arrivals}`;
  if (conv(id)) return undefined;
  const turnId = `${id}-t1`;
  const c: Conversation = {
    id, title: tpl.title, project: tpl.project, body: tpl.body, color: tpl.color, contextUsed: 0.03, run: 'running',
    items: [{ id: `${id}-1`, turnId, kind: 'user', text: tpl.text, meta: { at: now() } }],
    subAgents: [], model: { name: 'GPT-6.1 Sol', effort: 'High' }, draft: '', queued: [], unread: 1, updatedMinutesAgo: 0,
  };
  // W5-28 (S3002-06, Q12): over Organic's cap (11 planets, the Dock's room) it arrives in the Organic Drawer only.
  const st = s();
  const deferred = st.deferOrganicArrival(id, () => placeOrganicArrival(id));
  st.addConversation(c, !deferred && organicRoom());
  runs.set(id, newRun(c, replyTo(tpl.text), { turnId, wait: 900 }));
  mockLog(`new conversation ${id} · ${tpl.title}`);
  wake();
  return id;
}

// ---- Scenarios ---------------------------------------------------------------------------------------------------

function askQuestions(id: ConvId, simultaneous = false) {
  settle(id);
  const questions: Question[] = QUESTIONS_INJECT.map((q, i) => ({
    id: uid(id), prompt: q.prompt, header: q.header, options: q.options, of: { index: i + 1, total: QUESTIONS_INJECT.length },
  }));
  const [first, ...rest] = questions;
  questionQueue.set(id, { asked: [first], answers: [], rest });
  s().patchConversation(id, { run: 'waiting', updatedMinutesAgo: 0, pending: {
    question: first,
    ...(simultaneous ? { queue: { requests: questions.map(question => ({ question })), index: 1, total: questions.length } } : {}),
  } });
}

/** `?scenario=long`: A becomes the 100k-character mixed Chinese/English "Long prose" case, streaming in. */
async function applyLongScenario(gen: number) {
  const st = s();
  st.patchConversation('A', {
    title: 'Long prose', run: 'running', pending: undefined, streamingItemId: undefined,
    items: [{ id: 'L-1', turnId: 'L-t1', kind: 'user', text: 'Paste the long prose specimen (synthetic, about 100k characters) so I can check scrolling while it streams.', meta: { at: now() } }],
  });
  // Blocked until the fixture is loaded, so the run cannot finish before it has its text.
  runs.set('A', newRun(conv('A')!, [], { turnId: 'L-t1', blocked: 'loading' }));
  const mod = await import('./fixtures/m1-text-oracle.json');
  if (gen !== generation) return; // reset while loading
  type Fixture = { cases: { id: string; sources: { original: string }[] }[] };
  const text = (mod.default as unknown as Fixture).cases.find(c => c.id === 'A')?.sources[0]?.original ?? '';
  // Start with a little under half already written (cut at a paragraph), so there is something to scroll at once.
  const cut = text.indexOf('\n\n', Math.floor(text.length * 0.45));
  const steps: Step[] = [{ k: 'write', text, cps: LONG_CPS, prefill: cut > 0 ? cut + 2 : 0 }, { k: 'finish' }];
  const run = runs.get('A');
  if (!run || run.blocked !== 'loading') return; // something else took A over meanwhile
  run.steps = steps; run.i = 0; run.blocked = undefined; run.wait = 300; run.long = true;
  mockLog(`long prose: ${text.length.toLocaleString()} characters`);
  wake();
}

/**
 * `?scenario=specimen`: F gets a third turn made of the m1 text-oracle cases B–F (Unicode user content, bold / lists /
 * inline code, a CRLF Cascadia Mono fence with tabs, an exact diff, repeated text), so code blocks, diffs and mixed
 * Chinese/English typography can be checked in place (U02, U22, U25). F is done, so nothing else moves it.
 */
async function applySpecimenScenario(gen: number) {
  const mod = await import('./fixtures/m1-text-oracle.json');
  if (gen !== generation) return;
  type Fixture = { cases: { id: string; sources: { id: string; original: string }[] }[] };
  const cases = (mod.default as unknown as Fixture).cases;
  const src = (id: string, source = 'body') => cases.find(c => c.id === id)?.sources.find(x => x.id === source)?.original ?? '';
  const diff = src('E', 'diff').split('\n').filter(l => /^[-+ ]/.test(l) && !/^(---|\+\+\+) /.test(l))
    .map(l => ({ k: l[0] as '+' | '-' | ' ', t: l.slice(1) }));
  const summary = src('E', 'summary');
  const file = summary.replace(/\s+\+\d+\s+−\d+\s*$/, '');
  const t = 'F-t3', at = now();
  const items: Conversation['items'] = [
    { id: 'S-0', turnId: t, kind: 'note', text: 'Specimen (m1 text oracle)', meta: { variant: 'date' } },
    { id: 'S-1', turnId: t, kind: 'user', text: src('B'), meta: { at } },
    { id: 'S-2', turnId: t, kind: 'thought', text: 'Synthetic oracle cases: bold and lists, a fenced block with CRLF and tabs, a diff, repeated text.', status: 'ok', meta: { seconds: 3 } },
    { id: 'S-3', turnId: t, kind: 'edit', text: file, status: 'ok', meta: { added: 2, removed: 1, diff } },
    { id: 'S-4', turnId: t, kind: 'note', text: 'Worked for 3s', meta: { variant: 'worked' } },
    { id: 'S-5', turnId: t, kind: 'assistant', text: src('C') },
    { id: 'S-6', turnId: t, kind: 'assistant', text: src('D') },
    { id: 'S-7', turnId: t, kind: 'assistant', text: src('F') },
    // L3-3: curly quotes in Chinese runs (full width, from the CJK face) next to English ones (Latin width).
    { id: 'S-8', turnId: t, kind: 'user', text: '把“设置”里的‘关于’页改成只读——英文界面不要动，比如 “About” 和 it’s 里的撇号。', meta: { at } },
    { id: 'S-9', turnId: t, kind: 'assistant', text: '“**只读**”已经生效：“关于”页的“**确定**”按钮也去掉了，下次启动后仍然保持。\n\nThe English sheet still says “Read only” and ‘Done’, and it’s unchanged.' },
  ];
  const F = conv('F');
  if (!F) return;
  s().patchConversation('F', { items: [...F.items, ...items] });
  mockLog('specimen turn added to F');
}

function seedRuns() {
  cycleIndex.clear();
  const A = conv('A'), B = conv('B'), D = conv('D');
  if (A && A.run === 'running') runs.set('A', newRun(A, A_CYCLE[0], { next: cycle('A', A_CYCLE.slice(1).concat([A_CYCLE[0]])), wait: 1200 }));
  if (B?.pending?.approval) runs.set('B', newRun(B, B_AFTER_RUN, { blocked: B.pending.approval.id, item: 'B-3', hadWork: true, stretchStart: now() - 5000 }));
  if (D && D.run === 'running') runs.set('D', newRun(D, D_CYCLE[0], { next: cycle('D', D_CYCLE.slice(1).concat([D_CYCLE[0]])), wait: 2500, hadWork: true, stretchStart: now() - 3000 }));
  // C's seed question is a single question: no queue, the answer goes straight back.
}

// ---- Lifecycle ---------------------------------------------------------------------------------------------------

function init() {
  generation++;
  runs = new Map();
  questionQueue = new Map();
  autoplayTick = 0;
  arrivals = 0;
  planInjects = 0;
  seedRuns();
  if (scenario === 'twoq') askQuestions('A', true);
  if (scenario === 'long') void applyLongScenario(generation).catch(err => console.warn('[mock.long] ignored error', err));
  if (scenario === 'specimen') void applySpecimenScenario(generation).catch(err => console.warn('[mock.specimen] ignored error', err));
  setTimers();
}

/**
 * Debug "Long conversation (100k)" (U02, U-PERF hand test in one window): A becomes the `?scenario=long` case now,
 * streaming, without a reload. The text is loaded first; then A's views fade out, A changes in one go (its request and
 * the first ~45k characters already written), and they fade in at the bottom, following what streams in.
 * Reset brings the ordinary A back (init only applies the URL's scenario).
 */
export function loadLong(): boolean {
  if (!conv('A')) return false;
  const gen = generation;
  void (async () => {
    type Fixture = { cases: { id: string; sources: { original: string }[] }[] };
    const mod = await import('./fixtures/m1-text-oracle.json');
    if (gen !== generation) return;
    const text = (mod.default as unknown as Fixture).cases.find(c => c.id === 'A')?.sources[0]?.original ?? '';
    const cut = text.indexOf('\n\n', Math.floor(text.length * 0.45));
    const pre = cut > 0 ? cut + 2 : 0;
    await swapContent('A', () => {
      if (gen !== generation) return; // reset while fading
      settle('A');
      runs.delete('A');
      questionQueue.delete('A');
      const st = s();
      // Two writes, so what reports on A starts over honestly: an empty, idle A first (a new baseline for the Pulse /
      // Tide feed, which drops the old "Running swift test …"), then the long run as it stands ("Working", clock 0).
      st.patchConversation('A', { items: [], run: 'idle', pending: undefined, streamingItemId: undefined });
      const at = now();
      st.patchConversation('A', {
        title: 'Long prose', run: 'running', updatedMinutesAgo: 0,
        items: [
          { id: 'L-1', turnId: 'L-t1', kind: 'user', text: 'Paste the long prose specimen (synthetic, about 100k characters) so I can check scrolling while it streams.', meta: { at } },
          { id: 'L-2', turnId: 'L-t1', kind: 'assistant', text: text.slice(0, pre), status: 'streaming' },
        ],
        streamingItemId: 'L-2',
      });
      const run = newRun(conv('A')!, [{ k: 'write', text, cps: LONG_CPS }, { k: 'finish' }], { turnId: 'L-t1', wait: 0, long: true });
      run.item = 'L-2'; run.written = pre; run.acc = 0;
      runs.set('A', run);
      wake();
    }, { follow: true });
    mockLog(`long conversation (100k) → A: ${text.length.toLocaleString()} characters`);
  })().catch(err => console.warn('[mock.loadLong] ignored error', err));
  return true;
}

/** Reset that really resets (M-RESET, M26): stop every timer, re-seed data, layout and overlays, start again. */
export function resetMock() {
  clearTimers();
  runs.clear();
  questionQueue.clear();
  const st = s();
  st.resetData();
  st.resetLayout();
  st.resetOverlays();
  useMock.setState({ paused: false, log: [] });
  init();
  mockLog('reset');
}

export function setAutoplay(secs: number) {
  if (!Number.isFinite(secs)) return;
  const v = Math.max(0, secs);
  useMock.setState(m => ({ autoplaySecs: v === 0 ? 0 : Math.max(3, v), autoplayLast: v === 0 ? m.autoplayLast : Math.max(3, v) }));
  setTimers();
}

export function setPaused(paused: boolean) {
  useMock.setState({ paused });
  if (paused) clearTimers(); else setTimers();
}

export function startMockEngine(): { stop: () => void } {
  const ap = params.get('autoplay');
  const secs = ap == null ? 8 : Number(ap);
  useMock.setState({
    autoplaySecs: Number.isFinite(secs) && secs > 0 ? Math.max(3, secs) : 0,
    autoplayLast: Number.isFinite(secs) && secs >= 3 ? secs : 8,
    panelOpen: params.get('panel') === '1',
  });
  setResetHandler(resetMock);
  register('inject', (event, id) => inject(event as MockEvent, id as ConvId | undefined));
  for (const e of MOCK_EVENTS) register(e.id, id => inject(e.id, id as ConvId | undefined));
  register('twoQuestions', id => {
    const target = targetId(id);
    if (!target || conv(target)?.pending?.queue) return false;
    askQuestions(target, true);
    return true;
  });
  register('newConversation', () => arrive());
  register('loadLong', () => loadLong());
  register('arrive', () => arrive());
  // W16: a sidechat of the full column (or of `parent`), optionally with a first question.
  register('newSidechat', (parent, question) => {
    const st = s();
    const p = typeof parent === 'string' && conv(parent) ? parent : st.layout.full;
    return p ? st.newSidechat(p, typeof question === 'string' ? { question } : {}) : null;
  });
  // Drivers: replace a conversation's sub-agents (W17 checks: two, three, very long brief lines).
  register('setSubAgents', (id, list) => {
    if (typeof id !== 'string' || !conv(id) || !Array.isArray(list)) return false;
    s().patchConversation(id, { subAgents: list as Conversation['subAgents'] });
    return true;
  });
  register('setContext', (id, used) => {
    if (typeof id !== 'string' || !conv(id) || (used !== null && typeof used !== 'number')) return false;
    s().patchConversation(id, used === null ? { contextKnown: false } : { contextKnown: true, contextUsed: used });
    return true;
  });
  // Drivers: add a transcript item to a conversation (layout checks of rows the mock does not produce on its own).
  register('appendItem', (id, item) => {
    if (typeof id !== 'string' || !conv(id) || !item || typeof item !== 'object') return false;
    const it = item as Partial<TranscriptItem>;
    s().appendItem(id, { id: it.id ?? uid(id), turnId: it.turnId ?? lastTurn(conv(id)!), kind: it.kind ?? 'assistant', text: it.text ?? '', status: it.status, meta: it.meta });
    return true;
  });
  register('setAutoplay', secs => setAutoplay(Number(secs)));
  register('setPaused', p => setPaused(Boolean(p)));
  register('setTarget', id => useMock.setState({ target: typeof id === 'string' ? id : null }));
  // Drivers: bring a conversation into the full column (Dock ones swap with the current full one).
  register('show', id => {
    const st = s();
    if (typeof id !== 'string' || !conv(id)) return false;
    if (st.layout.columns.includes(id)) st.focusColumn(id);
    else if (st.layout.full) st.swapIntoColumn(id, st.layout.full);
    return true;
  });
  register('togglePanel', open => useMock.setState(m => ({ panelOpen: typeof open === 'boolean' ? open : !m.panelOpen })));
  register('mockState', () => ({
    ...useMock.getState(),
    runs: [...runs].map(([id, r]) => ({ id, step: r.steps[r.i]?.k ?? 'end', blocked: r.blocked ?? null, wait: Math.round(r.wait) })),
    ticking: tickTimer != null,
  }));
  init();
  try {
    mountDebugLayer({
      reset: resetAll, // engine reset, then every onReset subscriber
      inject: (e, id) => guard('inject', inject)(e, id) ?? false,
      arrive: guard('arrive', arrive),
      setAutoplay: guard('setAutoplay', setAutoplay) as (s: number) => void,
      setPaused: guard('setPaused', setPaused) as (p: boolean) => void,
    });
  } catch (err) { console.warn('[debug] layer not mounted', err); }
  return { stop: () => { clearTimers(); runs.clear(); } };
}

