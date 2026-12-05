import { useState } from 'react';
import type { PaneId } from '../catalog';
import { Row, Section, Sym } from '../controls';
import { settingsCall, type ConfigKey } from '../coreSettings';
import { ActionError, ConfirmSheet, Footnote, LoadStatus, LocalDevice, useSettingAction } from './CoreControls';
import { useConfig } from './useConfig';
import { useT } from '../../i18n';

export function PersonalizationPane({ go }: { go: (id: PaneId) => void }) {
  const t = useT();
  const config = useConfig();
  const reset = useSettingAction();
  const [confirm, setConfirm] = useState<string>();
  const [resetDone, setResetDone] = useState(false);
  const snapshot = config.data;
  const enabled = snapshot?.values['features.memories'] === true;
  function memorySwitch(key: ConfigKey, title: string, checked: boolean, requiresFeature: boolean) {
    const lock = snapshot?.locks[key];
    // A lock's text is Core's own (config.toml / requirements), shown as it comes.
    const detail = lock ?? (!snapshot?.writable ? t('Core is read-only.') :
      requiresFeature && !enabled ? t('Enable Codex memory to use this setting.') : undefined);
    return <Row title={title} detail={detail}>
      <button type="button" className="ocs-switch" role="switch" aria-label={title} aria-checked={checked}
        disabled={!snapshot?.writable || !!lock || config.busy || requiresFeature && !enabled}
        onClick={() => void config.change(key, !checked)} />
    </Row>;
  }
  return <>
    <LocalDevice />
    <LoadStatus {...config} />
    <ActionError error={config.writeError} reload={config.retry} />
    <ActionError error={reset.error} />
    {resetDone && <p className="ocs-note" role="status">{t('Memories deleted.')}</p>}
    {snapshot && <Section title={t('Codex memory')}>
      {memorySwitch('features.memories', t('Enable memories'), enabled, false)}
      {memorySwitch('memories.use_memories', t('Use memories'),
        enabled && snapshot.values['memories.use_memories'] !== false, true)}
      {memorySwitch('memories.generate_memories', t('Generate memories'),
        enabled && snapshot.values['memories.generate_memories'] !== false, true)}
      <Row title={t('Delete memories')}><button type="button" className="ocs-btn danger"
        disabled={!snapshot.writable || !snapshot.version || reset.busy}
        onClick={() => { setResetDone(false); setConfirm(snapshot.version ?? undefined); }}>{t('Delete…')}</button></Row>
    </Section>}
    <Section title={t('Permissions')}>
      <Row title={t('Custom rules')}><button className="ocs-btn" type="button" aria-label={t('Custom rules')}
        onClick={() => go('personalization/rules')}>{t('View')}<Sym name="chevron.right" /></button></Row>
    </Section>
    <Section title={t('Custom instructions')}>
      <Row title="AGENTS.md"><button className="ocs-btn" type="button" aria-label="AGENTS.md"
        onClick={() => go('personalization/agents')}>{t('View')}<Sym name="chevron.right" /></button></Row>
    </Section>
    <Footnote>{t('Tool-use chat inclusion is unavailable because Codex has no setting for all chats that use tools.')}</Footnote>
    {confirm && <ConfirmSheet title={t('Delete all memories on this device?')}
      text={t('Codex will forget what it learned from your chats. Your chats will be kept.')}
      label={t('Delete Memories')} busy={reset.busy} close={() => setConfirm(undefined)}
      confirm={() => void reset.run(async () => {
        try { await settingsCall(bridge => bridge.resetMemory(confirm)); setResetDone(true); }
        finally { setConfirm(undefined); }
      })} />}
  </>;
}
