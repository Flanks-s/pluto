// S3002-03 (W5-20): the `index/summarize` write (electron/core-index.cjs). One request summarises one index stage.
import type { SummaryEffort, SummaryModel, SummarySpeed, SummaryUsage } from '../../summary/options';

export interface IndexSummaryInput {
  model: SummaryModel;
  effort: SummaryEffort;
  speed: SummarySpeed;
  stage: { number: number; count: number; exchanges: { input: string; answer: string }[] };
}

export interface IndexStageText {
  /** At most two lines in the index's left column (electron/core-index.cjs checks its width). */
  title: string;
  summary: string;
  outputs: string[];
  /** S0102-D3 (W6-40): each output's grey second line ('' = none), parallel to `outputs`; absent in older receipts. */
  details?: string[];
}

export interface IndexSummaryResult extends IndexStageText {
  threadId: string;
  usage?: SummaryUsage;
}
