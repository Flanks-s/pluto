import { useState } from 'react';
import { IconButton, Row, Section, Toggle } from '../controls';
import { settingsCall } from '../coreSettings';
import type { ComputerEdit } from '../coreSettingsR2';
import { useT } from '../../i18n';
import { ActionError, ConfirmSheet, LoadStatus, useResource, useSettingAction } from './CoreControls';

const read = () => settingsCall(bridge => bridge.readComputer());

export function ComputerPolicies() {
  const t = useT();
  const policy = useResource(read);
  const action = useSettingAction();
  const [bundle, setBundle] = useState('');
  const [remove, setRemove] = useState<string>();
  const writable = policy.data?.writable && !action.busy;
  const change = (edit: ComputerEdit) => void action.run(async () => {
    const version = policy.data?.version;
    if (!version) return;
    try {
      policy.setData(await settingsCall(bridge => bridge.writeComputer({ ...edit, version })));
      if (edit.action === 'add') setBundle('');
    } finally { setRemove(undefined); }
  });
  return <>
    <LoadStatus {...policy} />
    <ActionError error={action.error} reload={policy.retry} />
    {policy.data && <>
      <Section title={t('Control')} note={t('This policy applies to Codex Computer Use on this Mac.')}>
        <Row title={t('Any app')} detail={policy.data.locked ? t('Managed by Codex requirements.')
          : policy.data.any == null ? t('Using the Codex default.') : undefined}>
          <Toggle label={t('Any app')} on={policy.data.any === 'allow'} disabled={!writable || policy.data.locked}
            onChange={on => change({ action: 'default', on })} />
        </Row>
      </Section>
      <Section title={t('Always allowed')}>
        {policy.data.apps.map(app => <Row key={app.id} title={app.id}
          detail={app.locked ? t('Set by another configuration layer.') : undefined}>
          <IconButton label={t('Remove {name}', { name: app.id })} symbol="trash" disabled={!writable || app.locked} onClick={() => setRemove(app.id)} />
        </Row>)}
        {!policy.data.apps.length && <Row title={t('No apps always allowed')} />}
        <form className="ocs-policy-form" onSubmit={event => { event.preventDefault(); change({ action: 'add', bundle }); }}>
          <input className="ocs-field" aria-label={t('macOS bundle ID')} placeholder="com.apple.Safari"
            value={bundle} onChange={event => setBundle(event.target.value)} />
          <button type="submit" className="ocs-btn" disabled={!bundle.trim() || !writable}>{t('Add App…')}</button>
        </form>
      </Section>
    </>}
    {remove && <ConfirmSheet title={t('Remove {name}?', { name: remove })} text={t('This app will follow the default Computer Use policy.')}
      label={t('Remove')} busy={action.busy} close={() => setRemove(undefined)} confirm={() => change({ action: 'remove', bundle: remove })} />}
  </>;
}
