
const UNITS = { en: { d: 'd', h: 'h', m: 'm', s: 's', gap: '' }, 'zh-Hans': { d: '天', h: '小时', m: '分', s: '秒', gap: ' ' } };

export function workedDuration(ms: number, lang: 'en' | 'zh-Hans' = 'en'): string {
  const u = UNITS[lang] ?? UNITS.en;
  const unit = (n: number, k: 'd' | 'h' | 'm' | 's') => `${n}${u.gap}${u[k]}`;
  const total = Math.floor(Math.max(ms, 0) / 1000);
  if (total < 60) return unit(total, 's');
  const d = Math.floor(total / 86400), h = Math.floor(total / 3600) % 24, m = Math.floor(total % 3600 / 60), s = total % 60;
  const parts = d > 0 || h > 0
    ? [d && unit(d, 'd'), h && unit(h, 'h'), m && unit(m, 'm'), s && unit(s, 's')]
    : [unit(m, 'm'), s && unit(s, 's')];
  return parts.filter(Boolean).join(' ');
}

/** The stored note's text ("Worked for 2m 39s"): English, read back for its seconds (transcript/units.ts); the
 *  transcript shows its own label in the interface language (transcript/work.tsx). */
export const workedFor = (ms: number) => `Worked for ${workedDuration(ms)}`;
