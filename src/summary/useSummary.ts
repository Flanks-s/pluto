import { useLayoutEffect, useMemo, useRef } from 'react';
import { oc, useOC } from '../store';
import { summarySpeedFor, type SummaryEffort, type SummaryModel, type SummarySpeed, type SummaryStretch } from './options';
import { deriveBrief, summaryStretches, visibleBriefLines } from '../transcript/brief';
import { register } from '../debug/api';
import { liveColumn } from '../organic/layout/columnMotion';
import { useCoreModels } from '../organic/composer/models';
import { cachedStretches, useSummaryCache, type CachedStretch } from './cache';
import { runSummary, type SummaryJob } from './runner';
import { goalToSend } from './goalLine';

// Leave enough time for momentum-wheel events and the last 100 ms / 35 ms lyric swap to settle.
const READING_DWELL_MS = 400;
const SETTLE_WAIT_MS = 1500;

// Initial background columns are already brief. Only a chat the user has visited gets a paid request.
const visited = new Set<string>();
useOC.subscribe((next, prev) => {
  if (next.coreScope !== prev.coreScope) visited.clear();
  if (next.mode === 'organic' && prev.layout.full && prev.layout.full !== next.layout.full &&
      next.layout.columns.includes(prev.layout.full)) visited.add(prev.layout.full);
});

/** A run's job for `conv` with these settings: per-part receipt keys and the admit check made before each part. */
export function summaryJob(conv: string, o: { scope: string | null | undefined; mock: boolean; model: SummaryModel;
  effort: SummaryEffort; speed: SummarySpeed; tone: 'plain' | 'playful'; goal?: string }): SummaryJob {
  const { scope, mock, model, effort, speed, tone } = o;
  const prefix = mock ? 'mock:' : 'live:';
  const groupOf = (turn: string) => JSON.stringify([scope, conv, turn, model, effort, tone, speed]);
  return {
    keyOf: st => prefix + JSON.stringify([scope, conv, st.turn, [st.id], model, effort, tone, speed]),
    input: { model, effort, speed, tone },
    mock,
    // S0102-D2 (option B): the goal rides on a part's request while its one-liner is missing (goalLine.ts).
    goal: () => goalToSend(conv, o.goal, mock),
    admit: st => {
      const { settings, core, coreScope, layout, mode } = oc();
      if (!settings.smartSummary || settings.summaryModel !== model || settings.summaryEffort !== effort ||
          summarySpeedFor(settings.summaryModel, settings.summarySpeed) !== speed ||
          settings.briefTone !== tone || coreScope !== scope || mode !== 'organic' ||
          !(layout.columns.includes(conv) || layout.dock.includes(conv)) ||
          (!mock && (core?.status !== 'connected' || core.info?.readOnly !== false ||
            core.info.writeMode === 'allowlist')) ||
          cachedStretches(prefix, groupOf(st.turn), [st.id]).size > 0) return;
      return { cap: settings.summaryDailyCap };
    },
  };
}

// Mock only (rule 12): run the smart summary of a conversation's brief now, wherever it is (a column, the Dock), so a
// check can time the live activity in every host. Needs ?summaryMock=success|failure (request.ts); no model request.
register('summary.run', (conv?: unknown) => {
  const s = oc();
  if (s.source !== 'mock' || typeof conv !== 'string' || !s.conversations[conv]) return 'mock only, with a conversation id';
  const c = s.conversations[conv];
  const lines = visibleBriefLines(deriveBrief(c, s.settings.briefTone).lines);
  const stretches = summaryStretches(c, lines);
  const { summaryModel: model, summaryEffort: effort, summarySpeed, briefTone: tone } = s.settings;
  runSummary(conv, stretches, summaryJob(conv, { scope: s.coreScope, mock: true, model, effort,
    speed: summarySpeedFor(model, summarySpeed), tone }));
  return `${conv}: ${stretches.length} parts`;
});

/** Where the summary is read: a brief column (paid requests once the user has visited it) or a Peek the user opened
 *  on the conversation (W5-25: the Peek shows the brief's body and makes its own summary, with the same progress). */
export type SummaryHost = 'brief' | 'peek';

export function useSummary(conv: string, stretches: SummaryStretch[], reading?: {
  answer?: string; wheelAt?: number; waiting?: boolean;
}, host: SummaryHost = 'brief', want?: readonly string[], goal?: string) {
  const scope = useOC(s => s.coreScope);
  const mock = useOC(s => s.source === 'mock');
  const historyReady = useOC(s => mock || !!s.coreHistory[conv]?.ready);
  const canRead = useOC(s => s.settings.smartSummary && (mock || (!!s.core?.info && !s.core.info.readOnly && s.core.info.writeMode !== 'allowlist')));
  const canWrite = useOC(s => canRead && s.mode === 'organic' && (mock || s.core?.status === 'connected') && (host === 'peek'
    ? s.overlay.kind === 'peek' && s.overlay.conv === conv && s.layout.dock.includes(conv)
    : s.layout.full !== conv && s.layout.columns.includes(conv) && visited.has(conv)));
  const { summaryModel: model, summaryEffort: effort, summarySpeed: chosen, summaryDailyCap: cap, briefTone: tone } =
    useOC(s => s.settings);
  // W5-05: the tier is part of what a summary is (receipts and the cache key), checked against Core's catalog.
  useCoreModels(s => s.models);
  const speed = summarySpeedFor(model, chosen);
  const prefix = mock ? 'mock:' : 'live:';
  // Receipts are grouped by turn (a Peek reads several turns; a brief reads the latest).
  const groupOf = (turn: string) => JSON.stringify([scope, conv, turn, model, effort, tone, speed]);
  const ids = JSON.stringify(stretches.map(s => [s.turn, s.id]));
  const revision = useSummaryCache(s => s.revision);
  const entries = useMemo(() => {
    if (!canRead || !historyReady || !stretches.length) return undefined;
    const byTurn = new Map<string, string[]>();
    for (const [turn, id] of JSON.parse(ids) as [string, string][]) byTurn.set(turn, [...byTurn.get(turn) ?? [], id]);
    const all = new Map<string, CachedStretch>();
    for (const [turn, list] of byTurn) for (const [id, entry] of cachedStretches(prefix, groupOf(turn), list)) all.set(id, entry);
    return all;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRead, historyReady, prefix, scope, conv, model, effort, tone, speed, ids, revision]);
  // S0102-D2: a brief asks only for what is on its screen (`want`, its blocks in view); `reading.answer` narrows it to
  // one answer when given.
  const missing = entries && !reading?.waiting
    ? stretches.filter(s => (!reading?.answer || s.id === reading.answer) && (!want || want.includes(s.id)) &&
      !entries.has(s.id)) : [];
  const key = missing.length
    ? prefix + JSON.stringify([scope, conv, missing.map(s => s.id), model, effort, tone, speed]) : '';
  const candidates = useRef(missing);
  candidates.current = missing;
  const goalText = useRef(goal);
  goalText.current = goal;

  // The run starts after the dwell (a wheel turn or a quick glance cancels the timer). Its parts run independently
  // from then on, with an admission check before reserving each request.
  useLayoutEffect(() => {
    if (!key || !canWrite) return;
    let raf = 0;
    const at = performance.now();
    const send = () => {
      // Board 1: the start is said over a header at rest; a column still moving into place (the switch that made it a
      // brief) is waited for, at most SETTLE_WAIT_MS.
      if (host === 'brief' && liveColumn(conv)?.moving && performance.now() - at < SETTLE_WAIT_MS) {
        raf = requestAnimationFrame(send);
        return;
      }
      runSummary(conv, candidates.current, summaryJob(conv, { scope, mock, model, effort, speed, tone, goal: goalText.current }));
    };
    const timer = window.setTimeout(send, reading || host === 'peek' ? READING_DWELL_MS : 0);
    return () => { window.clearTimeout(timer); cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, conv, canWrite, mock, model, effort, speed, tone, cap, scope, prefix, host, !!reading, reading?.wheelAt]);

  return {
    /** Each stretch's smart summary, once written. */
    parts: stretches.map(s => entries?.get(s.id)?.part),
    /** The stretch being rewritten now (board 1: it dims first and swaps when ready). */
    rewriting: stretches.map(s => (!reading || s.id === reading.answer) && entries?.get(s.id)?.state === 'sending'),
  };
}
