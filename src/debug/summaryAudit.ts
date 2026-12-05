// Offscreen W6-36 / W6-42 checks. The fixture owns the only bridge this driver can exercise.
import { translateError } from '../core/errorTranslation';
import { onActivity } from '../organic/notify/activity';
import { oc } from '../store';
import { summarySpeedFor } from '../summary/options';
import { runSummary } from '../summary/runner';
import { summaryJob } from '../summary/useSummary';

if (!(window as Window & { ocShell?: { platform?: string } }).ocShell?.platform && new URLSearchParams(location.search).get('scenario') === 's0102-summary') {
  const events: { type: string; kind: string; done: number; total: number }[] = [];
  onActivity(({ type, task }) => { events.push({ type, kind: task.kind, done: task.done, total: task.total }); });
  Object.assign(window, { summaryAudit: {
    activity: () => events.slice(),
    summary(conv: string, name: string) {
      const s = oc();
      if (s.core?.health?.instanceId !== 's0102-summary-fixture') return;
      const { summaryModel: model, summaryEffort: effort, summarySpeed, briefTone: tone } = s.settings;
      runSummary(conv, Array.from({ length: 4 }, (_, i) => ({
        id: `${name}-${i + 1}`, turn: name, row: name, rule: '', input: `Part ${i + 1}`, answer: 'The synthetic part is finished.',
      })), summaryJob(conv, { scope: s.coreScope, mock: false, model, effort, speed: summarySpeedFor(model, summarySpeed), tone }));
    },
    error(conv: string, text: string) {
      if (oc().core?.health?.instanceId === 's0102-summary-fixture') return translateError(conv, text);
    },
  } });
}
