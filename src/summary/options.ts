import { coreMode } from '../shell/coreMode';
import { catalogOf } from '../organic/composer/models';

export const SUMMARY_MODELS = [
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
] as const;
export const SUMMARY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
/** W5-05: the job's speed tier. Fast is `service_tier="fast"` for the CLI (request tier `priority`); Standard is the
 *  default tier. Both summary models offer Fast (Codex docs, Speed: "You can also use it with GPT-6.1 Sol, GPT-6.1
 *  Terra, GPT-6 Astra, GPT-6 Sol, and GPT-6 Luna"; SOL-ANSWER-S3002 §Q3 read it in the local catalog for Luna). */
export const SUMMARY_SPEEDS = [{ id: 'standard', label: 'Standard' }, { id: 'fast', label: 'Fast' }] as const;

export type SummaryModel = typeof SUMMARY_MODELS[number]['id'];
export type SummaryEffort = typeof SUMMARY_EFFORTS[number];
export type SummarySpeed = typeof SUMMARY_SPEEDS[number]['id'];

/** What Core's catalog says about Fast for a summary model: 'no' when it lists the model without a fast tier;
 *  'unknown' with no entry to read (mock data, the settings window, a catalog still loading). */
export function summaryFastOffered(model: SummaryModel): 'yes' | 'no' | 'unknown' {
  if (coreMode !== 'live-core') return 'unknown';
  const def = catalogOf().find(m => m.id === model || m.wireModel === model);
  return !def ? 'unknown' : def.speeds?.includes(2) ? 'yes' : 'no';
}

/** The speed a summary job runs at: the chosen one, unless the catalog lists the model without a fast tier. */
export function summarySpeedFor(model: SummaryModel, speed: SummarySpeed): SummarySpeed {
  return speed === 'fast' && summaryFastOffered(model) === 'no' ? 'standard' : speed;
}

export interface SummaryStretch {
  /** The closed stretch's answer ID and its matched brief row. */
  id: string;
  turn: string;
  row: string;
  input: string;
  answer: string;
  rule: string;
}

export interface SummaryInput {
  model: SummaryModel;
  effort: SummaryEffort;
  speed: SummarySpeed;
  tone: 'plain' | 'playful';
  stretches: Pick<SummaryStretch, 'input' | 'answer'>[];
  /** S0102-D2: the conversation's goal (its first request), sent only while its one-liner is missing (goalLine.ts). */
  goal?: string;
}

export interface SummaryUsage {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
  credits?: number;
}

export interface SummaryPart {
  lead: string;
  body?: string;
  points?: { label: string; text: string }[];
}

export interface SummaryResult {
  /** The leads, as before W5-18. */
  lines: string[];
  parts?: SummaryPart[];
  threadId: string;
  usage?: SummaryUsage;
  /** S0102-D2: the goal's one-liner, when the request carried a goal and the model wrote a valid one. */
  goal?: string;
}
