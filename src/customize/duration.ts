import { t } from '../i18n';

export function formatDuration(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor(total / 3600) % 24;
  const minutes = Math.floor(total / 60) % 60;
  const parts: string[] = [];
  if (days) parts.push(t('dur|{n}d', { n: days }));
  if (hours || parts.length) parts.push(t('dur|{n}h', { n: hours }));
  if (minutes || parts.length) parts.push(t('dur|{n}m', { n: minutes }));
  parts.push(t('dur|{n}s', { n: total % 60 }));
  return parts.join(' ');
}
