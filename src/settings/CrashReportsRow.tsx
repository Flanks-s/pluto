import { useState } from 'react';
import { crashReports, useCrashSummary } from '../organic/layout/crashReports';
import { isMac } from '../shell/keys';
import { Row, Section } from './controls';
import { plural, useT, type Msg } from '../i18n';

export function CrashReportsRow() {
  const t = useT();
  const summary = useCrashSummary();
  const [busy, setBusy] = useState(false);
  // S0201-14: the msgid, translated at render (a language switch while it shows re-renders it).
  const [problem, setProblem] = useState<Msg | ''>('');
  if (!crashReports) return null;
  const host = crashReports;
  const count = summary?.count;
  // W6-05 (S0102-08): the count once it is known; while loading or after a failed read nothing is drawn there.
  const detail = count === undefined ? undefined : plural(count, '1 report', '{n} reports');

  async function act(remove: boolean) {
    setBusy(true);
    setProblem('');
    const ok = await (remove ? host.deleteAll() : host.showFolder()).catch(() => false);
    if (!ok) setProblem(remove ? 'Couldn’t delete crash reports.' : 'Couldn’t open the crash reports folder.');
    setBusy(false);
  }

  return (
    <Section note={problem && <span role="status">{t(problem)}</span>} warn={Boolean(problem)}>
      <Row title={isMac ? t('Crash reports: stored on this Mac only') : t('Crash reports: stored on this PC only')}
        detail={detail && <span data-crash-count={count}>{detail}</span>}>
        <button type="button" className="ocs-btn" disabled={busy || !summary} onClick={() => void act(false)}>
          {isMac ? t('Show in Finder') : t('Show folder')}
        </button>
        <button type="button" className="ocs-btn danger" disabled={busy || !count} onClick={() => void act(true)}>
          {t('Delete all')}
        </button>
      </Row>
    </Section>
  );
}
