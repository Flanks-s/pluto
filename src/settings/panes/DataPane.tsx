import { useState } from 'react';
import type { PaneId } from '../catalog';
import { Row, Section } from '../controls';
import { settingsCall } from '../coreSettings';
import type { ChatsAction, Preview, Result } from '../coreSettingsR2';
import { CrashReportsRow } from '../CrashReportsRow';
import { ActionError, WebButton, useSettingAction } from './CoreControls';
import { ChangeResult, ConfirmChanges } from './ConfirmChanges';
import { useT } from '../../i18n';
import { isMac } from '../../shell/keys';

export function DataPane({ go }: { go: (id: PaneId) => void }) {
  const t = useT();
  const request = useSettingAction();
  const [result, setResult] = useState<{ receipt: Result; entries: Preview['entries'] }>();
  const [preview, setPreview] = useState<{ action: 'archive' | 'delete'; data: Preview }>();
  // S0201-14: whether to say "nothing to do" (worded at render, not stored as text).
  const [none, setNone] = useState(false);
  const review = (action: Exclude<ChatsAction, 'cleanup'>) => void request.run(async () => {
    setNone(false);
    const data = await settingsCall(bridge => bridge.previewChats({ action }));
    // Shown as is by ActionError: worded in the language of the moment it is thrown.
    if (!data.writable) throw new Error(t('Connect to writable Core.'));
    if (!data.entries.some(item => !item.blocked)) { setNone(true); return; }
    setPreview({ action, data });
  });
  const entries = preview?.data.entries.filter(item => !item.blocked) ?? [];
  return <>
    <CrashReportsRow />
    <Section>
      <Row title={t('Improve the model for everyone')}><WebButton destination="data">{t('Manage…')}</WebButton></Row>
      <Row title={t('Shared links')}><WebButton destination="data">{t('Manage Links…')}</WebButton></Row>
      <Row title={t('Archived chats')}><button className="ocs-btn" type="button" onClick={() => go('archived')}>
        {t('Manage…')}</button></Row>
      <Row title={t('Export data')}><WebButton destination="data">{t('Export…')}</WebButton></Row>
    </Section>
    {/* S0402-07: Windows names this PC, not the Mac. The note is the user's wording (12-04). */}
    <Section note={isMac ? t('Only affects chats on this Mac. Chats in progress are skipped.')
      : t('Only affects chats on this PC. Chats in progress are skipped.')}>
      <Row title={isMac ? t('Archive all chats on this Mac') : t('Archive all chats on this PC')}>
        <button className="ocs-btn" type="button"
        disabled={request.busy} onClick={() => review('archive')}>{t('Archive All…')}</button></Row>
      <Row title={isMac ? t('Delete all chats on this Mac') : t('Delete all chats on this PC')}>
        <button className="ocs-btn danger" type="button"
        disabled={request.busy} onClick={() => review('delete')}>{t('Delete All…')}</button></Row>
    </Section>
    <ActionError error={request.error} />
    {none && <p className="ocs-note" role="status">{t('No inactive chats are available for this action.')}</p>}
    <ChangeResult result={result} />
    {preview && <ConfirmChanges title={preview.action === 'archive'
      ? isMac ? t('Archive these chats on this Mac?') : t('Archive these chats on this PC?')
      : isMac ? t('Permanently delete these chats on this Mac?') : t('Permanently delete these chats on this PC?')}
      label={preview.action === 'archive' ? t('Archive All') : t('Delete All')} busy={request.busy} items={entries}
      close={() => setPreview(undefined)} apply={() => void request.run(async () => {
        try {
          const receipt = await settingsCall(bridge => bridge.applyChats({ token: preview.data.token, ids: entries.map(entry => entry.id) }));
          setResult({ receipt, entries });
        } finally { setPreview(undefined); }
      })} />}
  </>;
}
