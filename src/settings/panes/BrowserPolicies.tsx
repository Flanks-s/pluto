import { useState } from 'react';
import { IconButton, Popup, Row, Section } from '../controls';
import { settingsCall } from '../coreSettings';
import type { BrowserEdit, BrowserField, SitePolicy } from '../coreSettingsR2';
import { useT, type Msg } from '../../i18n';
import { ActionError, ConfirmSheet, LoadStatus, useResource, useSettingAction } from './CoreControls';

const read = () => settingsCall(bridge => bridge.readBrowser());
// English msgids, translated where drawn. One whole phrase per field and target (Chinese word order differs).
const fields: { id: BrowserField; label: Msg; site: Msg; others: Msg }[] = [
  { id: 'access', label: 'Browse', site: 'Browse for {site}', others: 'Browse for other sites' },
  { id: 'downloads', label: 'Download', site: 'Download for {site}', others: 'Download for other sites' },
  { id: 'uploads', label: 'Upload', site: 'Upload for {site}', others: 'Upload for other sites' },
];

export function BrowserPolicies() {
  const t = useT();
  const policy = useResource(read);
  const action = useSettingAction();
  const [origin, setOrigin] = useState('');
  const [remove, setRemove] = useState<string>();
  const writable = policy.data?.writable && !action.busy;
  const change = (edit: BrowserEdit) => void action.run(async () => {
    const version = policy.data?.version;
    if (!version) return;
    try {
      policy.setData(await settingsCall(bridge => bridge.writeBrowser({ ...edit, version })));
      if (edit.action === 'add') setOrigin('');
    } finally { setRemove(undefined); }
  });
  function rows(site: SitePolicy) {
    return fields.map(field => <Row key={field.id} title={t(field.label)}
      detail={site.locks.includes(field.id) ? t('Managed by Codex requirements.') : undefined}>
      <Popup label={site.origin ? t(field.site, { site: site.origin }) : t(field.others)}
        value={site.values[field.id] ?? 'inherit'} disabled={!writable || site.locks.includes(field.id)}
        onChange={value => change({ action: 'set', origin: site.origin, field: field.id, value: value === 'inherit' ? null : value })}
        options={[{ id: 'inherit', label: t('Inherit') }, { id: 'allow', label: t('Allow') }, { id: 'deny', label: t('Deny') }]} />
    </Row>);
  }
  return <>
    <LoadStatus {...policy} />
    <ActionError error={action.error} reload={policy.retry} />
    {policy.data && <>
      <Section title={t('Site permissions')} sub={t('Other sites')} note={t('These policies apply to Codex Browser Use.')}>
        {rows(policy.data.defaultPolicy)}
      </Section>
      {policy.data.sites.map(site => site.origin && <Section key={site.origin} title={site.origin}
        actions={<IconButton label={t('Remove site {site}', { site: site.origin })} symbol="trash"
          disabled={!writable || !site.owned || !!site.locks.length}
          onClick={() => setRemove(site.origin ?? undefined)} />}>{rows(site)}</Section>)}
      <Section>
        <form className="ocs-policy-form" onSubmit={event => { event.preventDefault(); change({ action: 'add', origin }); }}>
          <input className="ocs-field" value={origin} aria-label={t('Site origin')} placeholder="https://example.com"
            onChange={e => setOrigin(e.target.value)} />
          <button type="submit" className="ocs-btn" disabled={!origin.trim() || !writable}>{t('Add Site…')}</button>
        </form>
      </Section>
    </>}
    {remove && <ConfirmSheet title={t('Remove site permission rules?')}
      text={t('{site} will inherit the default policy.', { site: remove })}
      label={t('Remove')} busy={action.busy} close={() => setRemove(undefined)} confirm={() => change({ action: 'remove', origin: remove })} />}
  </>;
}
