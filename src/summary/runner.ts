// Smart summary runs (S3002-02; W5-06, W5-07, W5-25; board 1). A conversation's missing summaries are written part by
// part, one request per stretch, so the live activity can say honestly where the job is: "Smart summary 2/4", the ring
// stepping as each part finishes. Dispatch the newest parts first, in parallel (W6-36).
// One run per conversation; a run that is going takes new parts too, and as the newest they go next (the total grows).
// A run outlives the view that asked for it (a Peek closed mid-run hands its progress back to the Dock), and stops at its
// next reservation when the settings or the conversation's place no longer admit it.
import type { ConvId } from '../store/types';
import { advanceActivity, cancelActivity, finishActivity, startActivity } from '../organic/notify/activity';
import { onReset } from '../debug/api';
import { cachedSummary, summaryUsage } from './cache';
import { requestSummary, summaryAvailable } from './request';
import { runSummaryParts } from './parallel';
import type { SummaryInput, SummaryStretch } from './options';

export interface SummaryJob {
  /** One part's receipt key (cache.ts: prefix + [scope, conv, turn, [answer id], model, effort, tone, speed]). */
  keyOf: (stretch: SummaryStretch) => string;
  input: Omit<SummaryInput, 'stretches'>;
  mock: boolean;
  /** Whether this part may still be sent (settings, scope, the conversation's place, Core); with the daily cap. */
  admit: (stretch: SummaryStretch) => { cap: number | null } | undefined;
  /** S0102-D2: the goal to send along with the next part, while its one-liner is still to be written (goalLine.ts). */
  goal?: () => { text: string; key: string } | undefined;
}

interface Run {
  conv: ConvId;
  activity: string;
  job: SummaryJob;
  queue: SummaryStretch[];
  seen: Set<string>;
  done: number;
  total: number;
  ready: number;
  failed: number;
}

const runs = new Map<ConvId, Run>();
const SETTLE_MS = 520;
let generation = 0;

/** Ask for `stretches` of `conv` to be summarised. Parts already queued or written by its current run are not asked
 *  twice. */
export function runSummary(conv: ConvId, stretches: SummaryStretch[], job: SummaryJob) {
  const current = runs.get(conv);
  if (current) {
    current.job = job;
    const fresh = stretches.filter(s => !current.seen.has(s.id));
    if (!fresh.length) return;
    for (const s of fresh) current.seen.add(s.id);
    current.queue.push(...fresh);
    current.total += fresh.length;
    advanceActivity(current.activity, current.done, current.total);
    return;
  }
  if (!stretches.length) return;
  // Nothing starts that could not send its first part (no bridge or mock, not admitted, the daily cap reached): a
  // live activity that starts only to be called off would open a Pulse for nothing.
  const first = job.admit(stretches[stretches.length - 1]);
  if (!summaryAvailable(job.mock) || !first || (first.cap !== null && summaryUsage(job.mock).count >= first.cap)) return;
  const run: Run = { conv, job, activity: '', queue: [...stretches], seen: new Set(stretches.map(s => s.id)),
    done: 0, total: stretches.length, ready: 0, failed: 0 };
  runs.set(conv, run);
  run.activity = startActivity(conv, 'smart-summary', run.total);
  void drive(run, generation);
}

async function drive(run: Run, gen: number) {
  let stopped = false;
  let order = 0;
  await runSummaryParts(() => stopped || gen !== generation ? undefined : run.queue.pop(), async stretch => {
    const { job } = run;
    const key = job.keyOf(stretch);
    const goal = job.goal?.();
    const outcome = await requestSummary(key, { ...job.input, stretches: [{ input: stretch.input, answer: stretch.answer }],
      ...(goal ? { goal: goal.text } : {}) }, [stretch], job.mock, () => gen === generation ? job.admit(stretch) : undefined,
    order++, goal?.key);
    if (gen !== generation) return; // Reset while it was out.
    if (outcome === 'skipped') {
      // A receipt meanwhile (another window, an earlier run) counts as done. None: the part was not admitted any more
      // or the daily cap is reached, and the run stops here.
      const entry = cachedSummary(key);
      if (!entry) { stopped = true; return; }
      if (entry.state === 'ready') run.ready++;
    } else if (outcome === 'ready') run.ready++;
    else run.failed++;
    run.done++;
    advanceActivity(run.activity, run.done, run.total);
  });
  if (gen !== generation) return;
  runs.delete(run.conv);
  // Board 1 (D.settle 520 ms): the full ring shows a moment before the end is said.
  if (run.done && run.done === run.total) await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
  if (gen !== generation) return;
  if (run.done === run.total && run.ready && !run.failed) finishActivity(run.activity, 'ready');
  else if (run.failed) finishActivity(run.activity, 'failed');
  else cancelActivity(run.activity);
}

/** The conversation's run, if one is going (debug and checks). */
export function summaryRun(conv: ConvId) {
  const r = runs.get(conv);
  return r && { done: r.done, total: r.total, queued: r.queue.map(s => s.id) };
}

onReset(() => { generation++; runs.clear(); });
