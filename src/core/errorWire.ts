import type { SummaryEffort, SummaryModel, SummarySpeed, SummaryUsage } from '../summary/options';

export interface ErrorTranslationInput {
  text: string;
  language: string;
  model: SummaryModel;
  effort: SummaryEffort;
  speed: SummarySpeed;
}

export interface ErrorTranslationText {
  title: string;
  message: string;
  action?: string;
}

export interface ErrorTranslationResult extends ErrorTranslationText {
  threadId: string;
  usage?: SummaryUsage;
  cacheHit?: true;
}
