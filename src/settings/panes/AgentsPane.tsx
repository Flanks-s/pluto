import { useState } from 'react';
import { Section } from '../controls';
import { settingsCall } from '../coreSettings';
import { useT } from '../../i18n';
import { ActionError, LoadStatus, useResource, useSettingAction } from './CoreControls';

const read = () => settingsCall(bridge => bridge.readAgents());

export function AgentsPane() {
  const t = useT();
  const file = useResource(read);
  const save = useSettingAction();
  const [edit, setEdit] = useState<{ version: string; text: string }>();
  const { data } = file;
  const text = edit?.text ?? data?.text ?? '';
  const dirty = !!edit && text !== data?.text;
  return <>
    <LoadStatus {...file} />
    <ActionError error={save.error} reload={file.retry} />
    {data && <Section title={t('Global AGENTS.md')} plain note={t('Instructions for new Codex sessions on this device.')}>
      <textarea className="ocs-editor" aria-label="AGENTS.md" value={text} readOnly={!data.writable || save.busy}
        onChange={event => setEdit({ version: edit?.version ?? data.version, text: event.target.value })} />
      <div className="ocs-actions">
        <button className="ocs-btn" type="button" disabled={!edit || save.busy} onClick={() => setEdit(undefined)}>{t('Revert')}</button>
        <button className="ocs-btn prominent" type="button" disabled={!dirty || !data.writable || save.busy || file.loading}
          onClick={() => edit && void save.run(async () => {
            file.setData(await settingsCall(bridge => bridge.saveAgents(edit)));
            setEdit(undefined);
          })}>{t('Save')}</button>
      </div>
    </Section>}
  </>;
}
