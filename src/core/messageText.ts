import { projectUserText, type ResponseAnnotation } from './userContent.ts';

export type { ResponseAnnotation } from './userContent.ts';

/** The user's own words in a message Core returns (thread previews, brief and Peek lines): injected context sections,
 *  envelopes and the request marker taken out the way the native reader does (core/userContent.ts). */
export function readUserText(source: string): { text: string; annotations?: ResponseAnnotation[] } {
  if (!source) return { text: source };
  const { text, annotations } = projectUserText(source);
  return { text, annotations };
}
