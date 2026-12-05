import { shortDate } from '../format';
import { useState, type CSSProperties } from 'react';
import { Section, Segmented } from '../controls';
import { settingsCall, type TokenDay } from '../coreSettings';
import { EmptyState } from './CoreControls';
import { useT, type Msg } from '../../i18n';

export const readUsage = () => settingsCall(bridge => bridge.readUsage());
export const tokensFormat = new Intl.NumberFormat();
const dayMs = 86_400_000;
type Range = 'daily' | 'weekly' | 'cumulative';
/** S0201-14: what each range's bars show (the caption over them and the group's label). */
const RANGE_TEXT: Record<Range, Msg> = {
  daily: 'Tokens per day', weekly: 'Tokens per week', cumulative: 'Running token total',
};

function activity(daily: TokenDay[], range: Range): TokenDay[] {
  const sorted = [...daily].sort((a, b) => a.date.localeCompare(b.date));
  if (range === 'weekly') {
    const weeks = new Map<string, number>();
    for (const day of sorted) {
      const date = new Date(day.date);
      const monday = new Date(date.getTime() - (date.getUTCDay() + 6) % 7 * dayMs).toISOString().slice(0, 10);
      weeks.set(monday, (weeks.get(monday) ?? 0) + day.tokens);
    }
    return [...weeks].map(([date, tokens]) => ({ date, tokens }));
  }
  let total = 0;
  return range === 'cumulative' ? sorted.map(day => ({ ...day, tokens: total += day.tokens })) : sorted;
}

/** `title`: translated by the caller (default: "Token activity"). */
export function TokenActivity({ daily, title: given, recent = false }: {
  daily?: TokenDay[] | null; title?: string; recent?: boolean;
}) {
  const t = useT();
  const title = given ?? t('Token activity');
  const [range, setRange] = useState<Range>('daily');
  if (!daily?.length) return <Section title={title} plain><EmptyState icon="chart.bar.fill"
    title={daily === null ? t('Token activity unavailable') : t('No token activity reported')} /></Section>;
  // Canopy displays 14 daily bars in Recent usage.
  const display = recent || range !== 'daily' ? 'bars' : 'grid';
  const sorted = activity(daily, recent ? 'daily' : range);
  const end = Date.parse(sorted.at(-1)!.date);
  // Canopy's heatmap uses one year of calendar weeks. Blank cells remain blank when Core omits days.
  const data = recent ? sorted.slice(-14) : display === 'grid' ?
    sorted.filter(day => Date.parse(day.date) >= end - 365 * dayMs) : sorted;
  const max = Math.max(1, ...data.map(day => day.tokens));
  const dates = [data[0], data.at(-1)!].map(day => shortDate(new Date(day.date), true));
  const first = new Date(data[0].date);
  const epoch = first.getTime() - (first.getUTCDay() + 6) % 7 * dayMs;
  const weeks = Math.floor((end - epoch) / (7 * dayMs)) + 1;
  return <Section title={title}>
    <div className="ocs-token-chart">
      {!recent && <div className="ocs-range">
        <span>{t(RANGE_TEXT[range])}</span>
        <Segmented<Range> label={t('Range')} value={range} onChange={setRange} options={[
          { id: 'daily', label: t('Daily') }, { id: 'weekly', label: t('Weekly') },
          { id: 'cumulative', label: t('Cumulative') },
        ]} />
      </div>}
      <div className={`ocs-token-${display}`} role="group" aria-label={t(RANGE_TEXT[recent ? 'daily' : range])}
        style={display === 'grid' ? { '--weeks': weeks } as CSSProperties : undefined}>
        {data.map(day => {
          const pct = 100 * day.tokens / max;
          const label = t('{date} · {n} tokens', { date: day.date, n: tokensFormat.format(day.tokens) });
          const offset = (Date.parse(day.date) - epoch) / dayMs;
          const style = display === 'grid' ? {
            '--activity': `${Math.ceil(pct / 25) * 25}%`, gridRow: offset % 7 + 1, gridColumn: Math.floor(offset / 7) + 1,
          } as CSSProperties : { height: `${pct}%` };
          return <i key={day.date} role="img" aria-label={label} title={label} style={style} />;
        })}
      </div>
      <div className="ocs-token-dates"><span>{dates[0]}</span><span>{dates[1]}</span></div>
    </div>
  </Section>;
}
