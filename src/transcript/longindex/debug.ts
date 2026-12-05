// S3002-03 drivers (mock data only, never product paths; ARCHITECTURE rule 12). Registered on window.__oc.actions.
import { oc } from '../../store';
import type { ConvId } from '../../store/types';
import { register } from '../../debug/api';
import { advanceActivity, finishActivity, startActivity } from '../../organic/notify/activity';
import type { IndexStageText } from './indexWire';
import type { Msg } from '../../i18n';

// S0102-D3: a check can give the mock model its words per stage (the board's titles, summaries and output cards), so
// the app and the board can be compared side by side. Mock data only; the product path never reads this.
const mockTexts = new Map<ConvId, IndexStageText[]>();
export function mockStageText(conv: ConvId, number: number): IndexStageText | undefined {
  return oc().source === 'mock' ? mockTexts.get(conv)?.[number - 1] : undefined;
}
register('indexMockText', (conv, texts) => {
  if (oc().source !== 'mock' || typeof conv !== 'string' || !Array.isArray(texts)) return false;
  mockTexts.set(conv, texts.filter((t): t is IndexStageText => !!t && typeof t.title === 'string' &&
    typeof t.summary === 'string' && Array.isArray(t.outputs)));
  return mockTexts.get(conv)!.length;
});

/** Empty a conversation and rename it, so a check can build its own long thread with appendItem. */
register('indexThread', (conv, title) => {
  const s = oc();
  if (s.source !== 'mock' || typeof conv !== 'string' || !s.conversations[conv]) return false;
  s.patchConversation(conv, { items: [], subAgents: [], ...(typeof title === 'string' ? { title } : {}) });
  return true;
});

register('activityDemo', (conv, label, total, every) => {
  const s = oc();
  if (s.source !== 'mock' || typeof conv !== 'string' || !s.conversations[conv as ConvId]) return false;
  const n = Math.max(1, Math.min(Number(total) || 4, 50)), ms = Math.max(50, Math.min(Number(every) || 1800, 10_000));
  // A driver's label is shown as it is given (an unknown msgid shows its own text).
  const id = startActivity(conv, 'smart-summary', n, (typeof label === 'string' ? label : 'Smart summary') as Msg);
  for (let i = 1; i <= n; i++) window.setTimeout(() => (i < n ? advanceActivity(id, i) : finishActivity(id, 'ready')), ms * i);
  return id;
});
