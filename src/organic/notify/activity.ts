// Live activity tasks (S3002-02; W5-06, W5-07, W5-25; board 1 `design/sprint-26113002/project/Main.dc.html`).
// A conversation's long job for the user (a smart summary, later an index summary) reports its progress in that
// conversation's own live activity: the column's title capsule and its Pulse, the Dock planet's Tide and ring, the Peek's
// title capsule. This module is the one state behind all of them: tasks keyed by conversation, each with done / total
// parts and a state. The live activity shows the conversation's EARLIEST running task (`activityOf`).
//
// Plugging in another kind (S3002-03's 'index-summary'): add it to `ActivityKind` and to `ACTIVITY_KINDS` (its label,
// and the short word a Dock pill uses), then call
// `startActivity(conv, kind, total)` when the job starts, `advanceActivity(id)` as each part is ready and
// `finishActivity(id, 'ready' | 'failed')` at the end (`cancelActivity(id)` when it is called off). Every host (capsule
// ring and count, Pulse / Tide notices, the Peek capsule) reads the registry or listens with `onActivity`; nothing else
// needs to change.
import { create } from 'zustand';
import type { ConvId } from '../../store/types';
import { onReset, register } from '../../debug/api';
import { oc } from '../../store';
import type { Msg } from '../../i18n';

export type ActivityKind = 'smart-summary' | 'index-summary';
export type ActivityState = 'running' | 'ready' | 'failed';

export interface ActivityTask {
  id: string;
  conv: ConvId;
  kind: ActivityKind;
  /** What it is, as the live activity says it ("Smart summary"): an English msgid, translated where shown (`tr`); a
   *  caller's own label that is not one shows as is. */
  label: string;
  /** Parts completed, parts in all (the ring is done / total). */
  done: number;
  total: number;
  state: ActivityState;
  /** performance.now() when it started / ended. */
  startedAt: number;
  endedAt?: number;
}

export const ACTIVITY_KINDS: Record<ActivityKind, {
  label: Msg;
  /** A Dock pill's word ("Summary 2/4", "Summary ready"; board 1 Tide). English msgids, translated where shown. */
  short: Msg;
}> = {
  'smart-summary': { label: 'Smart summary', short: 'Summary' },
  'index-summary': { label: 'Index summary', short: 'Index' },
};

/** Board 1 holds: the start is said for 2.4 s (notices.ts HOLD tests), the finish for 3 s (HOLD done); a finished
 *  task leaves the registry when its 3 s are over. */
export const ACTIVITY_HOLD = { start: 2.4, done: 3 } as const;

export type ActivityEvent = {
  type: 'start' | 'step' | 'finish' | 'cancel';
  task: ActivityTask;
  /** The task is the conversation's live activity, the one its capsule shows (for a finish or a cancel: just before it
   *  ended). Board 2: only that task speaks through the capsule (Pulse, Tide, Peek capsule); a later task concurrent on
   *  the same orb is a Constellation plate (S3002-03), which says its own start and end. */
  capsule: boolean;
};

export const useActivity = create<{ tasks: Record<ConvId, ActivityTask[]> }>(() => ({ tasks: {} }));

const listeners = new Set<(e: ActivityEvent) => void>();
const pruneTimers = new Map<string, number>();
let serial = 0;

/** Every start, step and finish, in order (NotifyController turns them into Pulse / Tide notices). */
export function onActivity(fn: (e: ActivityEvent) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emit(e: ActivityEvent) {
  for (const fn of [...listeners]) { try { fn(e); } catch (err) { console.warn('[activity] listener', err); } }
}

function write(conv: ConvId, list: ActivityTask[]) {
  useActivity.setState(s => {
    const tasks = { ...s.tasks };
    if (list.length) tasks[conv] = list; else delete tasks[conv];
    return { tasks };
  });
}

export function activityTask(id: string): ActivityTask | undefined {
  for (const list of Object.values(useActivity.getState().tasks)) {
    const t = list.find(x => x.id === id);
    if (t) return t;
  }
}

function replace(task: ActivityTask) {
  const list = useActivity.getState().tasks[task.conv] ?? [];
  write(task.conv, list.map(t => (t.id === task.id ? task : t)));
}

/** A task starts with `total` parts, none done. A finished task of the same kind on the same conversation (still
 *  being announced) makes way for it. Returns the task id. */
export function startActivity(conv: ConvId, kind: ActivityKind, total: number, label = ACTIVITY_KINDS[kind].label): string {
  const id = `${kind}:${conv}:${++serial}`;
  const task: ActivityTask = { id, conv, kind, label, done: 0, total: Math.max(1, Math.round(total)), state: 'running',
    startedAt: performance.now() };
  const list = (useActivity.getState().tasks[conv] ?? []).filter(t => t.kind !== kind || t.state === 'running');
  write(conv, [...list, task]);
  emit({ type: 'start', task, capsule: activityOf(conv)?.id === id });
  return id;
}

/** One more part is ready (or `done` parts are); `total` may grow when the job gains parts while it runs. */
export function advanceActivity(id: string, done?: number, total?: number) {
  const t = activityTask(id);
  if (!t || t.state !== 'running') return;
  const n = Math.max(1, Math.round(total ?? t.total));
  const next = { ...t, total: n, done: Math.max(0, Math.min(n, Math.round(done ?? t.done + 1))) };
  if (next.done === t.done && next.total === t.total) return;
  replace(next);
  emit({ type: 'step', task: next, capsule: activityOf(t.conv)?.id === id });
}

/** The task ends: 'ready' fills the ring; it is announced, then leaves the registry after ACTIVITY_HOLD.done. */
export function finishActivity(id: string, state: 'ready' | 'failed' = 'ready') {
  const t = activityTask(id);
  if (!t || t.state !== 'running') return;
  const next: ActivityTask = { ...t, state, done: state === 'ready' ? t.total : t.done, endedAt: performance.now() };
  const capsule = activityOf(t.conv)?.id === id;
  replace(next);
  emit({ type: 'finish', task: next, capsule });
  pruneTimers.set(id, window.setTimeout(() => {
    pruneTimers.delete(id);
    const list = useActivity.getState().tasks[next.conv] ?? [];
    if (list.some(x => x.id === id)) write(next.conv, list.filter(x => x.id !== id));
  }, ACTIVITY_HOLD.done * 1000));
}

/** The task stops without being announced (its job was called off: the conversation left, the settings changed). */
export function cancelActivity(id: string) {
  const t = activityTask(id);
  if (!t) return;
  const capsule = activityOf(t.conv)?.id === id;
  clearTimeout(pruneTimers.get(id));
  pruneTimers.delete(id);
  write(t.conv, (useActivity.getState().tasks[t.conv] ?? []).filter(x => x.id !== id));
  emit({ type: 'cancel', task: t, capsule });
}

/** The conversation's live activity: its earliest running task (null when nothing runs). */
export function activityOf(conv: ConvId, tasks = useActivity.getState().tasks): ActivityTask | null {
  let best: ActivityTask | null = null;
  for (const t of tasks[conv] ?? []) if (t.state === 'running' && (!best || t.startedAt < best.startedAt)) best = t;
  return best;
}

/** React: the conversation's live activity (earliest running task). */
export function useLiveActivity(conv: ConvId | null | undefined): ActivityTask | null {
  return useActivity(s => (conv ? activityOf(conv, s.tasks) : null));
}

export function activityShown(conv: ConvId, tasks = useActivity.getState().tasks): ActivityTask | null {
  const running = activityOf(conv, tasks);
  if (running) return running;
  let last: ActivityTask | null = null;
  for (const t of tasks[conv] ?? []) if (t.state === 'ready' && (!last || (t.endedAt ?? 0) > (last.endedAt ?? 0))) last = t;
  return last;
}

export function useShownActivity(conv: ConvId | null | undefined): ActivityTask | null {
  return useActivity(s => (conv ? activityShown(conv, s.tasks) : null));
}

/** W6-36: the count beside the ring is the number of completed parts as several can be writing at once. */
export function activityCount(t: Pick<ActivityTask, 'kind' | 'done' | 'total' | 'state'>): { at: number; total: number } {
  return { at: t.done, total: t.total };
}

onReset(() => {
  for (const timer of pruneTimers.values()) clearTimeout(timer);
  pruneTimers.clear();
  useActivity.setState({ tasks: {} }, true);
});
register('activity', () => useActivity.getState().tasks);
// Mock only (rule 12): drive tasks by hand, for checks of who speaks when several run on one orb.
register('activity.drive', (op?: unknown, a?: unknown, b?: unknown) => {
  if (oc().source !== 'mock') return 'mock only';
  if (op === 'start' && typeof a === 'string') return startActivity(a, 'smart-summary', typeof b === 'number' ? b : 3);
  if (op === 'advance' && typeof a === 'string') { advanceActivity(a); return activityTask(a)?.done; }
  if (op === 'finish' && typeof a === 'string') { finishActivity(a, b === 'failed' ? 'failed' : 'ready'); return 'finished'; }
  if (op === 'cancel' && typeof a === 'string') { cancelActivity(a); return 'cancelled'; }
  return 'start conv [total] | advance id | finish id [failed] | cancel id';
});
