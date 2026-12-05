// S0201-14: every helper here returns text in the interface language at call time (global `t`); the components that
// draw it subscribe (useT() / useLang()) so a language switch redraws it. Plan names other than Free are names.
import { currentLang, t } from '../i18n';

const shortDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const localDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const shortDayZh = new Intl.DateTimeFormat('zh-CN', { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
const localDayZh = new Intl.DateTimeFormat('zh-CN', { day: 'numeric', month: 'numeric' });
const localTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const localTimeZh = new Intl.DateTimeFormat('zh-CN', { hour: 'numeric', minute: '2-digit' });

export function shortDate(date: Date, utc = false) {
  if (currentLang() === 'zh-Hans') return (utc ? shortDayZh : localDayZh).format(date);
  return (utc ? shortDay : localDay).format(date).replace(/\bSept\b/, 'Sep');
}

export function resetDate(timestamp: number) {
  const date = new Date(timestamp < 1e12 ? timestamp * 1000 : timestamp);
  const time = (currentLang() === 'zh-Hans' ? localTimeZh : localTime).format(date);
  return t('{date}, {time}', { date: shortDate(date), time });
}

const plans: Record<string, string> = {
  free: 'Free', go: 'Go', plus: 'Plus', pro: 'Pro', prolite: 'Pro Lite', pro_lite: 'Pro Lite',
  team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu',
};

export function planName(plan?: string | null) {
  if (!plan) return undefined;
  const slug = plan.toLowerCase();
  if (slug === 'free') return t('plan|Free');
  return Object.hasOwn(plans, slug) ? plans[slug] :
    plan.split(/[-_ ]+/).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

export function windowLabel(minutes: number | null | undefined) {
  if (minutes == null || !(minutes > 0)) return undefined;
  if (minutes === 10_080) return t('Weekly');
  if (minutes === 1_440) return t('Daily');
  if (minutes % 1_440 === 0) return t('{n}-day', { n: minutes / 1_440 });
  return minutes % 60 === 0 ? t('{n}-hour', { n: minutes / 60 }) : t('{n}-minute', { n: minutes });
}

export function limitName(minutes: number | null | undefined) {
  if (minutes == null || !(minutes > 0)) return t('Usage limit');
  if (minutes === 10_080) return t('Weekly limit');
  if (minutes === 1_440) return t('Daily limit');
  if (minutes % 1_440 === 0) return t('{n}-day limit', { n: minutes / 1_440 });
  return minutes % 60 === 0 ? t('{n}-hour limit', { n: minutes / 60 }) : t('{n}-minute limit', { n: minutes });
}

/** One wording for quota use everywhere: what is left, as Canopy says it ("72% left", the bar filled to what is left;
 *  Prototype.dc.html:1664, 2646-2648). */
export function percentLeft(usedPercent: number) {
  return Math.max(0, Math.min(100, Math.round(100 - usedPercent)));
}
export const leftText = (usedPercent: number) => t('{n}% left', { n: percentLeft(usedPercent) });
