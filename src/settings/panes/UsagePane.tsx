import { leftText, limitName, percentLeft, planName, resetDate } from '../format';
import { accountWindows } from '../../core/accountLimits';
import { Row, Section } from '../controls';
import { settingsCall } from '../coreSettings';
import { readAccount } from './AccountPane';
import { EmptyState, Footnote, LoadStatus, WebButton, useResource } from './CoreControls';
import { readUsage, TokenActivity } from './TokenActivity';
import { tr, useT } from '../../i18n';

const readLimits = () => settingsCall(bridge => bridge.readLimits());

export function UsagePane() {
  const t = useT();
  const account = useResource(readAccount);
  const limits = useResource(readLimits);
  const usage = useResource(readUsage);
  const { windows: ordinary, additional, plan } = accountWindows(limits.data);
  const windows = [
    ...ordinary.map((window, index) => ({ ...window, key: `codex:${index}`, name: limitName(window.minutes) })),
    ...additional.map(window => ({ ...window, name: tr(window.name) })),
  ];
  const shownPlan = planName(account.data?.account?.plan ?? plan);
  return <>
    <LoadStatus {...account} />
    {/* W6-05: a plan Core does not report is not drawn (no "Plan" title). */}
    {shownPlan && <Section title={t('Your plan')}>
      <Row title={shownPlan}><WebButton destination="billing">{t('Manage Plan…')}</WebButton></Row>
    </Section>}
    <LoadStatus {...limits} />
    {!!windows.length && <Section title={t('Plan limits')}>
      {windows.map(({ key, name, usedPercent, resetsAt }) => {
        const remaining = percentLeft(usedPercent);
        return <div key={key} className="ocs-usage-window">
          <Row title={name} detail={resetsAt == null ? undefined : t('Resets {time}', { time: resetDate(resetsAt) })}>
            <span className="ocs-value">{leftText(usedPercent)}</span>
          </Row>
          <div className="ocs-usage-meter" role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={remaining}>
            <i style={{ width: `${remaining}%` }} />
          </div>
        </div>;
      })}
    </Section>}
    {limits.data && !windows.length && <Section title={t('Plan limits')} plain>
      <EmptyState icon="gauge.medium" title={t('No limits reported')} /></Section>}
    <LoadStatus {...usage} />
    {usage.data && <TokenActivity daily={usage.data.daily} title={t('Recent usage')} recent />}
    <Footnote>{t('Core does not report quota history or token usage by model, device, or project.')}</Footnote>
  </>;
}
