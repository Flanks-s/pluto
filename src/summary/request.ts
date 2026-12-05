import { CoreClient, CoreRequestError } from '../core/client';
import { failedReceipt } from '../core/receipts';
import { cachedSummary, reserveSummary, saveSummary } from './cache';
import { goalDone } from './goalLine';
import type { SummaryInput, SummaryPart, SummaryResult, SummaryStretch } from './options';

export function mockSummaryConfig() {
  const search = new URLSearchParams(location.search);
  const mode = search.get('summaryMock');
  if (mode !== 'success' && mode !== 'failure') return undefined;
  const ms = Number(search.get('summaryDelay') ?? 1800);
  return { failure: mode === 'failure', ms: Number.isFinite(ms) ? Math.max(0, Math.min(ms, 30_000)) : 1800 };
}

const plainText = (text: string) => text.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/:{1,2}[a-z][\w-]*\{[^}]*\}/g, ' ').replace(/[*`#]/g, '').replace(/\s+/g, ' ').trim();
const cut = (text: string, n: number) => (text.length > n ? text.slice(0, n - 1).trimEnd() + '…' : text);

/** The mock's stand-in for the model (no request): the answer's first sentence as the lead, the next one or two as the
 *  body, its "- label: text" bullets as the points. Deterministic, so checks and frames are reproducible. */
export function mockPart({ answer, rule }: Pick<SummaryStretch, 'answer' | 'rule'>): SummaryPart {
  const lines = answer.split('\n');
  const bullets = lines.flatMap(line => {
    const m = line.match(/^\s*[-*]\s+(.+)$/);
    return m ? [plainText(m[1])] : [];
  });
  const prose = plainText(lines.filter(line => !/^\s*[-*]\s+/.test(line) && !/^\s*(\*\*|#)/.test(line)).join('\n'));
  // A sentence ends at CJK end marks, or at . ! ? before a space ("SidebarView.swift" is one word).
  const sentences = prose.split(/(?<=[。！？])\s*|(?<=[.!?])\s+/).map(x => x.trim()).filter(Boolean);
  // The closing answer, so the replay has the original language and a real wrap change.
  const first = sentences[0];
  const lead = cut(first && first !== rule ? first : prose || rule, 160);
  const body = cut(sentences.slice(1, 3).join(' '), 220);
  const points = bullets.slice(0, 4).map(b => {
    const at = b.search(/[:：]\s|\s[—–]\s/);
    return at > 0 && at < 28 ? { label: b.slice(0, at).trim(), text: cut(b.slice(at + 1).replace(/^[\s—–]+/, ''), 80) }
      : { label: `${bullets.indexOf(b) + 1}`, text: cut(b, 80) };
  });
  return { lead, body, points };
}

async function mockSummary(stretches: SummaryStretch[], config: NonNullable<ReturnType<typeof mockSummaryConfig>>): Promise<SummaryResult> {
  await new Promise(resolve => setTimeout(resolve, config.ms));
  if (config.failure) throw new Error('Mock summary failed.');
  const parts = stretches.map(mockPart);
  return { threadId: 'mock-summary', parts, lines: parts.map(p => p.lead) };
}

/** Whether a summary can be requested at all here: the mock's stand-in is on (?summaryMock), or a live Core bridge
 *  exists. Without it nothing starts (no live activity that would only be called off). */
export function summaryAvailable(mock: boolean) {
  return mock ? !!mockSummaryConfig() : !!window.ocCore;
}

/** How a requested part ended: 'ready', 'failed' (or unknown), or 'skipped' (not admitted, cached, over the cap). */
export type SummaryOutcome = 'ready' | 'failed' | 'skipped';

export async function requestSummary(key: string, input: SummaryInput, stretches: SummaryStretch[], mock: boolean,
  admit: () => { cap: number | null } | undefined, order: number, goalKey?: string): Promise<SummaryOutcome> {
  // S0102-D2: when the goal rode on this request (goalLine.ts) it is settled whatever happens; a valid one-liner is kept.
  const settle = { goal: undefined as unknown };
  try { return await sendSummary(key, input, stretches, mock, admit, order, settle); }
  finally { if (goalKey) goalDone(goalKey, settle.goal); }
}

async function sendSummary(key: string, input: SummaryInput, stretches: SummaryStretch[], mock: boolean,
  admit: () => { cap: number | null } | undefined, order: number, settle: { goal: unknown }): Promise<SummaryOutcome> {
  const config = mock ? mockSummaryConfig() : undefined;
  if (mock ? !config : !window.ocCore) return 'skipped';

  const day = await reserveSummary(mock, () => cachedSummary(key) ? undefined : admit(),
    day => saveSummary(key, { state: 'sending', day, counted: true }, !mock));
  if (!day) return 'skipped';

  try {
    // Mock replays can space out completions to make each progress frame observable.
    const stagger = config && Number(new URLSearchParams(location.search).get('summaryStagger') ?? 0);
    const ms = config && config.ms + order * Math.min(30_000, Math.max(0, stagger || 0));
    const result = config ? await mockSummary(stretches, { ...config, ms: ms || 0 }) :
      await new CoreClient(window.ocCore!).write('summary/generate', input);
    settle.goal = result.goal;
    saveSummary(key, { state: 'ready', day, counted: true, lines: result.lines, parts: result.parts, usage: result.usage });
    return 'ready';
  } catch (error) {
    const receipt = failedReceipt(error);
    console.warn('[smart summary]', receipt.state, receipt.message);
    const knownFailure = config || receipt.state === 'refused' ||
      (error instanceof CoreRequestError && error.detail.code === 'SUMMARY_FAILED');
    saveSummary(key, { state: knownFailure ? 'failed' : 'unknown',
      day, counted: !!config || receipt.state !== 'refused' });
    return 'failed';
  }
}
