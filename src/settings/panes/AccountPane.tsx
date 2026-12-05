import { planName } from '../format';
import { useState } from 'react';
import { Row, Section } from '../controls';
import { settingsCall } from '../coreSettings';
import { ActionError, ConfirmSheet, Footnote, LoadStatus, WebButton, useResource, useSettingAction } from './CoreControls';
import { useT } from '../../i18n';

export const readAccount = () => settingsCall(bridge => bridge.readAccount());

export function AccountPane() {
  const t = useT();
  const account = useResource(readAccount);
  const action = useSettingAction();
  const [confirm, setConfirm] = useState<string>();
  const value = account.data?.account;
  return <>
    <LoadStatus {...account} />
    <ActionError error={action.error} reload={account.retry} />
    {account.data && !value && <p className="ocs-availability" role="status">
      {t('No account is signed in to this Core.')}</p>}
    <Section title={t('Account')}>
      <Row title={t('account|Plan')}><span className="ocs-value">{planName(value?.plan)}</span>
        <WebButton destination="plans">{t('View Plans…')}</WebButton></Row>
      <Row title={t('Name')}><WebButton destination="profile">{t('Edit Name…')}</WebButton></Row>
      <Row title={t('Username')}><WebButton destination="profile">{t('Edit Username…')}</WebButton></Row>
      <Row title={t('Email')}><span className="ocs-value">{value?.email}</span>
        <WebButton destination="account">{t('Change Email…')}</WebButton></Row>
      {value?.type === 'apiKey' && <Row title={t('Authentication')}><span className="ocs-value">{t('API key')}</span></Row>}
    </Section>
    <Section>
      {value && <Row title={t('Sign out')}><button className="ocs-btn" type="button"
        disabled={!account.data?.writable || !account.data.version || action.busy}
        onClick={() => setConfirm(account.data?.version ?? undefined)}>{t('Sign Out…')}</button></Row>}
      <Row title={t('Delete account')}><WebButton destination="account" danger>{t('Delete Account…')}</WebButton></Row>
    </Section>
    <Footnote>{t('Core does not provide a display name or username. Edit both in your ChatGPT profile.')}</Footnote>
    {confirm && <ConfirmSheet title={t('Sign out of Codex on this device?')}
      text={t('This signs out the account used by this Core.')}
      label={t('Sign Out')} busy={action.busy} close={() => setConfirm(undefined)} confirm={() => void action.run(async () => {
        try { account.setData(await settingsCall(bridge => bridge.signOut(confirm))); }
        finally { setConfirm(undefined); }
      })} />}
  </>;
}
