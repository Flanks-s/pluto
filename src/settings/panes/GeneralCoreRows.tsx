import { useOC } from '../../store';
import { configPermissionMode } from '../../core/permissionMode';
import { Choices, Row, Section } from '../controls';
import { tr, useT } from '../../i18n';
import { ActionError, LoadStatus } from './CoreControls';
import { useConfig } from './useConfig';

export function DefaultAccess() {
  const t = useT();
  const config = useConfig();
  const { data } = config;
  const sandbox = data?.values.sandbox_mode;
  const approval = data?.values.approval_policy;
  const mode = configPermissionMode(data?.permissions ?? data?.values);
  const value = mode === 'read' || mode === 'auto' || mode === 'full' ? mode : undefined;
  const lock = data?.locks.sandbox_mode ?? data?.locks.approval_policy;
  const detail = lock != null ? tr(lock) : (data && !data.writable ? t('Core is read-only.') :
    mode && !value ? t('Your configuration uses a custom combination.') :
      data?.limits.sandbox_mode || data?.limits.approval_policy ? t('Choices are limited by managed requirements.') : undefined);
  return <>
    <LoadStatus {...config} />
    <Section title={t('Permissions')}>
      <Row title={t('Default access')} className="choice-row" detail={detail}>
        <Choices label={t('Default access')} value={value} onChange={data?.writable && !config.busy ? next => void config.change('defaultAccess', next) : undefined}
          options={[
            { id: 'read', label: t('Read Only'), thumb: 'access', symbol: 'lock.shield', sandbox: 'read-only', approval: 'on-request' },
            { id: 'auto', label: t('access|Auto'), thumb: 'access', symbol: 'checkmark.shield', sandbox: 'workspace-write', approval: 'on-request' },
            { id: 'full', label: t('access|Full Access'), thumb: 'access', symbol: 'exclamationmark.shield.fill', sandbox: 'danger-full-access', approval: 'never' },
          ].map(choice => ({ ...choice, disabled: !!data && (
            !!data.locks.sandbox_mode && choice.sandbox !== sandbox || !!data.locks.approval_policy && choice.approval !== approval ||
            !!data.limits.sandbox_mode && !data.limits.sandbox_mode.includes(choice.sandbox) ||
            !!data.limits.approval_policy && !data.limits.approval_policy.includes(choice.approval)) }))} />
      </Row>
    </Section>
    <ActionError error={config.writeError} reload={config.retry} />
  </>;
}

export function FollowUpRow() {
  const t = useT();
  const followUp = useOC(s => s.settings.followUp);
  const set = useOC(s => s.setSetting);
  return <Row title={t('While Codex is working')} className="choice-row"
    detail={followUp === 'queue' ? t('Your message waits until the running turn ends.') : t('Your message goes into the running turn.')}>
    <Choices label={t('While Codex is working')} value={followUp} onChange={value => set('followUp', value)} options={[
      { id: 'queue', label: t('Queue'), thumb: 'queue' },
      { id: 'steer', label: t('Steer'), thumb: 'steer' },
    ]} />
  </Row>;
}
