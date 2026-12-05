// W5-20 / W5-21 (S3002-03): LLM titles and summaries for the long-conversation index, one request per stage through
// `index/summarize`. W6-36 runs stages in parallel and cancels unfinished work when the index closes. Results are
// kept per conversation + stage range (first and last message, message count) and the summary settings, in
// localStorage like the smart summary's receipts, so a stage is never paid twice, survives a reload, and a second
// open reads the cache. Progress goes to the conversation's live activity (S3002-02 activity.ts, kind
// 'index-summary': count = stages completed) and to the stage dots, from this one store.
//
// Gate: exactly the smart summary's (src/summary/useSummary.ts canRead + connected): Smart summary on; in mock data
// only with `?summaryMock=success|failure`; on live Core only when it is writable (never read-only, never the
// allowlist mode the director uses on the user's real threads), connected, and under the daily cap, which index
// requests count against together with the brief's.
import { create } from 'zustand';
import { CoreClient, CoreRequestError } from '../../core/client';
import { failedReceipt } from '../../core/receipts';
import { rememberShortName, shortNameOf, shortNameScope } from '../../core/shortNames';
import { oc, useOC } from '../../store';
import type { ConvId } from '../../store/types';
import { mockSummaryConfig } from '../../summary/request';
import { indexReceipts, reserveSummary, summaryDay, summaryUsage, useSummaryCache } from '../../summary/cache';
import { runSummaryParts } from '../../summary/parallel';
import { summarySpeedFor, type SummaryUsage } from '../../summary/options';
import { advanceActivity, cancelActivity, finishActivity, startActivity } from '../../organic/notify/activity';
import { onReset, register } from '../../debug/api';
import type { IndexStageText, IndexSummaryInput, IndexSummaryResult } from './indexWire';
import { shortTitle, type Exchange, type Stage } from './model';
import { mockStageText } from './debug';

export type StageState = 'queued' | 'writing' | 'ready' | 'failed';

const { get: cached, save } = indexReceipts;

interface Store {
  revision: number;
  /** Keys waiting for a reservation or a completion receipt. */
  queued: Record<string, true>;
}
export const useIndexSummaries = create<Store>(() => ({ revision: 0, queued: {} }));
const bump = (patch: Partial<Store> = {}) => useIndexSummaries.setState(s => ({ ...patch, revision: s.revision + 1 }));

useSummaryCache.subscribe(() => bump());

function indexUsage(mock: boolean) {
  const day = summaryDay();
  const count = [...indexReceipts.keys(mock ? 'mock:' : 'live:')].filter(key => {
    const entry = cached(key);
    return entry?.day === day && entry.counted;
  }).length;
  return { count };
}

export function stageText(key: string): IndexStageText | undefined {
  const e = cached(key);
  return e?.state === 'ready' ? e.text : undefined;
}

export function stageState(key: string, s: Store = useIndexSummaries.getState()): StageState | undefined {
  const e = cached(key);
  if (!e) return s.queued[key] ? 'queued' : undefined;
  if (e.state === 'cancelled') return undefined;
  return e.state === 'ready' ? 'ready' : e.state === 'sending' ? 'writing' : 'failed';
}

/** Whether a new index summary may be requested now (the smart summary's gate). */
export function indexSummaryAllowed() {
  const s = oc();
  if (!s.settings.smartSummary) return false;
  if (s.source === 'mock') return !!mockSummaryConfig();
  return !!window.ocCore && !!s.core?.info && s.core.info.readOnly === false && s.core.info.writeMode !== 'allowlist' &&
    s.core.status === 'connected';
}

function settingsKey() {
  const { summaryModel: model, summaryEffort: effort, summarySpeed } = oc().settings;
  return { model, effort, speed: summarySpeedFor(model, summarySpeed) };
}

/** The cache key of one stage: conversation + range + the settings that wrote it. */
export function stageKey(conv: ConvId, entries: Exchange[], stage: Stage) {
  return rangeKey(conv, entries[stage.first], entries[stage.last], stage.last - stage.first + 1);
}

function rangeKey(conv: ConvId, first: Exchange | undefined, last: Exchange | undefined, count: number) {
  const s = oc(), { model, effort, speed } = settingsKey();
  const prefix = s.source === 'mock' ? 'mock:' : 'live:';
  return prefix + JSON.stringify([s.coreScope ?? null, conv, first?.user.id, last?.user.id, count, model, effort, speed]);
}

export interface StageJob {
  key: string;
  number: number;
  count: number;
  exchanges: Exchange[];
  stage: Stage;
}

/** Up to ten exchanges of the stage (the first five and the last five), bounded like the smart summary's input. */
function stageInput(job: StageJob): IndexSummaryInput['stage'] {
  const rows = job.exchanges.length > 10 ? [...job.exchanges.slice(0, 5), ...job.exchanges.slice(-5)] : job.exchanges;
  return { number: job.number, count: job.count, exchanges: rows
    .map(e => ({ input: e.request.slice(0, 600), answer: (e.answerText ?? e.excerpt ?? '').slice(0, 1600) }))
    .filter(e => e.input.trim() || e.answer.trim()) };
}

/** Mock data: a deterministic stand-in for the model, written from the stage itself (or what a check gave it). */
function mockText(job: StageJob, conv: ConvId): IndexStageText {
  const given = mockStageText(conv, job.number);
  if (given) return given;
  const request = job.exchanges.find(e => e.request)?.request ?? job.exchanges.find(e => e.excerpt)?.excerpt ?? `Stage ${job.number}`;
  const clause = request.split(/[，,。.;；:：!?！？\n]/u)[0].trim() || request;
  // About five words or fourteen CJK characters (28 width units, CJK counts 2), cut between words: never an ellipsis.
  const tokens = clause.match(/[A-Za-z0-9À-ɏ'’\-_./@#]+|\s+|./gu) ?? [];
  let title = '', width = 0, words = 0;
  for (const t of tokens) {
    const cjk = /[⺀-꓏가-힣＀-￯]/u.test(t);
    const w = /^\s+$/.test(t) ? 1 : cjk ? 2 : t.length;
    if (title && (width + w > 28 || (words >= 5 && !cjk && /\S/.test(t)))) break;
    title += t; width += w;
    if (/^[A-Za-z0-9]/.test(t)) words++;
  }
  title = title.trim();
  const leads = [...new Set(job.exchanges.map(e => e.excerpt).filter((x): x is string => !!x))];
  const summary = (leads.length > 1 ? [leads[0], leads[leads.length - 1]] : leads).join(' ') ||
    shortTitle(request, 180);
  return { title, summary: summary.slice(0, 400), outputs: job.stage.outputs.slice(0, 3).map(o => o.name) };
}

interface Job {
  conv: ConvId;
  activity: string;
  keys: Set<string>;
  queue: StageJob[];
  abort: AbortController;
  done: number;
  failed: boolean;
  reopen?: StageJob[];
  shortRequested?: boolean;
}
const jobs = new Map<ConvId, Job>();

/** Ask for the stages that have no summary yet. New pages can add stages while the index stays open. */
export function summariseIndex(conv: ConvId, stages: StageJob[]) {
  const existing = jobs.get(conv);
  if (existing?.abort.signal.aborted) {
    // A quick reopen waits for cancellation receipts before deciding which stages can be dispatched.
    existing.reopen = stages;
    return true;
  }
  const missing = stages.filter(j => !existing?.keys.has(j.key) && !cached(j.key));
  if (!missing.length || !indexSummaryAllowed()) return !!existing;
  if (existing) {
    enqueue(existing, missing);
    return true;
  }
  const s = oc();
  const mock = s.source === 'mock';
  const cap = s.settings.summaryDailyCap;
  if (cap !== null && summaryUsage(mock).count >= cap) return false;

  const settled = stages.filter(j => {
    const state = cached(j.key)?.state;
    return state && state !== 'sending' && state !== 'cancelled';
  });
  const job: Job = { conv, activity: '', keys: new Set(stages.map(j => j.key)), queue: [],
    abort: new AbortController(), done: settled.length, failed: settled.some(j => cached(j.key)?.state !== 'ready') };
  jobs.set(conv, job);
  job.activity = startActivity(conv, 'index-summary', job.keys.size);
  enqueue(job, missing);
  void run(job, mock, s.coreScope);
  return true;
}

export function preferIndexStage(conv: ConvId, key: string) {
  const queue = jobs.get(conv)?.queue;
  const i = queue?.findIndex(part => part.key === key) ?? -1;
  if (queue && i > 0) queue.unshift(...queue.splice(i, 1));
}

function enqueue(job: Job, stages: StageJob[]) {
  const queued = { ...useIndexSummaries.getState().queued };
  for (const part of stages) {
    job.keys.add(part.key);
    job.queue.push(part);
    queued[part.key] = true;
  }
  bump({ queued });
  advanceActivity(job.activity, job.done, job.keys.size);
}

function unqueue(keys: Iterable<string>) {
  const queued = { ...useIndexSummaries.getState().queued };
  for (const key of keys) delete queued[key];
  bump({ queued });
}

async function run(job: Job, mock: boolean, scope: string | undefined) {
  const config = mock ? mockSummaryConfig() : undefined;
  const search = new URLSearchParams(location.search);
  const writeMs = Math.max(0, Math.min(Number(search.get('indexDelay') ?? 1800) || 0, 30_000));
  const stagger = Math.max(0, Math.min(Number(search.get('indexStagger')) || 0, 30_000));
  const signal = job.abort.signal;
  await runSummaryParts(() => signal.aborted ? undefined : job.queue.shift(), async part => {
    const delay = Math.min(30_000, writeMs + (part.number - 1) * stagger);
    const result = await requestStage(job, part, mock, config, delay, scope, signal);
    unqueue([part.key]);
    if (signal.aborted) return;
    if (result !== 'ready') job.failed = true;
    if (result !== 'skipped') advanceActivity(job.activity, ++job.done, job.keys.size);
  });
  if (jobs.get(job.conv) !== job) return;
  jobs.delete(job.conv);
  if (!signal.aborted) finishActivity(job.activity, job.failed || job.done < job.keys.size ? 'failed' : 'ready');
  if (job.reopen) summariseIndex(job.conv, job.reopen);
}

function mockStage(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

async function requestStage(owner: Job, job: StageJob, mock: boolean, config: ReturnType<typeof mockSummaryConfig>, writeMs: number,
  scope: string | undefined, signal: AbortSignal): Promise<'ready' | 'failed' | 'skipped'> {
  const { conv } = owner;
  const input = stageInput(job);
  if (!input.exchanges.length) return 'skipped';
  let settings = settingsKey();
  const day = await reserveSummary(mock, () => {
    const s = oc();
    if (signal.aborted || s.coreScope !== scope || !indexSummaryAllowed() || cached(job.key) ||
        job.key !== rangeKey(conv, job.exchanges[0], job.exchanges.at(-1), job.exchanges.length)) return;
    settings = settingsKey();
    return { cap: s.settings.summaryDailyCap };
  }, day => save(job.key, { state: 'sending', day, counted: true }, !mock));
  if (!day) return 'skipped';

  try {
    let text: IndexStageText, usage: SummaryUsage | undefined;
    if (config) {
      await mockStage(writeMs, signal);
      if (config.failure) throw new Error('Mock index summary failed.');
      text = mockText(job, conv);
    } else {
      const s = oc();
      const title = s.conversations[conv]?.title;
      const nameScope = shortNameScope(s);
      // Only one of the parallel stages offers to produce the conversation name. The worker checks its durable cache.
      const conversation = !owner.shortRequested && title && !shortNameOf(conv, s) ? { id: conv, title } : undefined;
      if (conversation) owner.shortRequested = true;
      const params = { ...settings, stage: input, ...(conversation && { conversation }) };
      const result: IndexSummaryResult & { short?: string } = await new CoreClient(window.ocCore!).write('index/summarize', params, signal);
      text = { title: result.title, summary: result.summary, outputs: result.outputs,
        ...(Array.isArray(result.details) && { details: result.details }) };
      usage = result.usage;
      if (conversation && result.short) rememberShortName(nameScope, conv, conversation.title, result.short);
    }
    save(job.key, { state: 'ready', day, counted: true, text, usage });
    return 'ready';
  } catch (error) {
    const receipt = failedReceipt(error);
    if (signal.aborted) {
      // Reopening can request work that stopped before dispatch. A spent or ambiguous slot stays counted.
      if (mock || receipt.state === 'refused') indexReceipts.remove(job.key);
      else save(job.key, { state: 'cancelled', day, counted: true });
      return 'skipped';
    }
    console.warn('[index summary]', receipt.state, receipt.message);
    const known = !!config || receipt.state === 'refused' ||
      (error instanceof CoreRequestError && error.detail.code === 'INDEX_FAILED');
    save(job.key, { state: known ? 'failed' : 'unknown', day, counted: !!config || receipt.state !== 'refused' });
    return 'failed';
  }
}

/** Active requests abort through Core IPC. A dispatched request with no receipt stays counted. */
export function cancelIndexSummaries(conv: ConvId) {
  const job = jobs.get(conv);
  if (!job) return;
  job.reopen = undefined;
  job.abort.abort();
  job.queue.length = 0;
  unqueue(job.keys);
  cancelActivity(job.activity);
}

function cancelAll() {
  for (const conv of jobs.keys()) cancelIndexSummaries(conv);
}

/** Mock data only: forget every mock receipt (Reset brings the conversations back to their first state). */
function forgetMock() {
  for (const key of indexReceipts.keys('mock:')) indexReceipts.remove(key);
}

useOC.subscribe((next, prev) => { if (next.coreScope !== prev.coreScope) cancelAll(); });
onReset(() => { cancelAll(); forgetMock(); });
register('indexSummaries', () => ({
  jobs: [...jobs.values()].map(j => ({ conv: j.conv, keys: j.keys.size, total: j.keys.size,
    ready: [...j.keys].filter(key => cached(key)?.state === 'ready').length })),
  usage: indexUsage(oc().source === 'mock'),
}));
