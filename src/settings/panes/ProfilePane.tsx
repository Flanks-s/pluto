import { Sym } from '../controls';
import { readAccount } from './AccountPane';
import { Footnote, LoadStatus, WebButton, useResource } from './CoreControls';
import { readUsage, TokenActivity, tokensFormat } from './TokenActivity';
import { useT, type T } from '../../i18n';

const stats = [
  ['lifetimeTokens', 'Lifetime tokens'], ['peakDailyTokens', 'Peak day'], ['longestRunningTurnSec', 'Longest running turn'],
  ['longestStreakDays', 'Longest streak'], ['currentStreakDays', 'Current streak'],
] as const;
function duration(seconds: number, t: T) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return hours ? t('{h}h {m}m', { h: hours, m: minutes })
    : minutes ? t('{m}m {s}s', { m: minutes, s: seconds % 60 }) : t('{s}s', { s: seconds });
}

export function ProfilePane() {
  const t = useT();
  const account = useResource(readAccount);
  const usage = useResource(readUsage);
  return <>
    <div className="ocs-profile">
      <span className="ocs-avatar big"><Sym name="person.crop.circle" /></span>
      {account.data?.account?.email && <b>{account.data.account.email}</b>}
      <div className="ocs-profile-actions">
        <WebButton destination="profile">{t('Edit Profile…')}</WebButton>
        <WebButton destination="profile">{t('Visibility…')}</WebButton>
        <WebButton destination="profile">{t('Share…')}</WebButton>
      </div>
    </div>
    <LoadStatus {...account} />
    <LoadStatus {...usage} />
    {usage.data && <>
      <div className="ocs-stats">
        {stats.map(([key, label]) => {
          const value = usage.data?.summary[key];
          return value == null ? null : <div key={key}>
            <b>{key === 'longestRunningTurnSec' ? duration(value, t) : key.endsWith('Days')
              ? t('{n} d', { n: tokensFormat.format(value) }) : tokensFormat.format(value)}</b><span>{t(label)}</span>
          </div>;
        })}
      </div>
      <TokenActivity daily={usage.data.daily} />
    </>}
    <Footnote>{t('Core does not report top plugins or activity by model, reasoning, speed, device, or skill.')}</Footnote>
  </>;
}
