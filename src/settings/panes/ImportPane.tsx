import { useEffect, useState } from 'react';
import { Row, Section } from '../controls';
import { settingsCall } from '../coreSettings';
import type { ImportJob, Preview, PreviewEntry } from '../coreSettingsR2';
import { tr, useT } from '../../i18n';
import { ActionError, Footnote, useSettingAction } from './CoreControls';

let lastJob: ImportJob | undefined;
export function ImportPane() {
  const t = useT();
  const scan = useSettingAction();
  const apply = useSettingAction();
  const [found, setFound] = useState<(Preview & { entries: (PreviewEntry & { kind: string })[] })>();
  const [selected, setSelected] = useState<string[]>([]);
  const [job, setJob] = useState(lastJob);
  const [pollError, setPollError] = useState<string>();
  useEffect(() => {
    if (!job || job.done) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void settingsCall(bridge => bridge.importStatus(job.token)).then(next => {
        if (active) { lastJob = next; setJob(next); setPollError(undefined); }
      }, error => {
        if (active) setPollError(error.message);
      });
    }, 450); // Polling interval for Core's import progress event stream.
    return () => { active = false; window.clearTimeout(timer); };
  }, [job]);
  const running = !!job && !job.done;
  return <>
    <Section title={t('Detected on this device')}>
      <Row title="Claude Code" detail={t('Scan for settings, instructions, skills, chats and MCP servers that Core can import.')}>
        <button className="ocs-btn" type="button" disabled={scan.busy || running} onClick={() => void scan.run(async () => {
          const preview = await settingsCall(bridge => bridge.detectImport());
          setFound(preview);
          setSelected(preview.entries.map(item => item.id));
        })}>{scan.busy ? t('Scanning…') : t('Scan…')}</button>
      </Row>
    </Section>
    <ActionError error={scan.error ?? apply.error} />
    {found && <Section title={t('Import content')}>
      {found.entries.map(item => <Row key={item.id} title={item.label}>
        <input type="checkbox" aria-label={t('Import {name}', { name: item.label })} checked={selected.includes(item.id)} disabled={running || apply.busy}
          onChange={e => setSelected(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />
      </Row>)}
      {!found.entries.length && <Row title={t('No importable content found')} />}
      {!!found.entries.length && <Row title={t('{n} selected', { n: selected.length })}>
        <button className="ocs-btn prominent" type="button" disabled={!found.writable || !selected.length || running || apply.busy}
          onClick={() => void apply.run(async () => {
            const next = await settingsCall(bridge => bridge.startImport({ token: found.token, ids: selected }));
            lastJob = next;
            setJob(next);
            setFound(undefined);
          })}>{t('Import Selected')}</button>
      </Row>}
    </Section>}
    {job && <Section title={job.done ? t('Import complete') : t('Importing…')}>
      {job.results.map(result => <Row key={result.kind} title={result.kind}
        detail={t('{imported} imported, {failed} failed', { imported: result.imported, failed: result.failed })} />)}
      {!job.results.length && <Row title={job.done ? t('Core reported no imported items.') : t('Waiting for Core…')} />}
      {pollError && <Row title={tr(pollError)}>
        <button className="ocs-btn" type="button" onClick={() => setJob({ ...job })}>{t('Retry')}</button>
      </Row>}
    </Section>}
    <Footnote>{t('Continuous sync is unavailable because Core provides an import history and one-time imports.')}</Footnote>
  </>;
}
