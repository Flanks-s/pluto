// Small Normie pieces: spinner, status marks, icons, the account row's Daybreak mark.
import { useLayoutEffect, useRef } from 'react';
import type { Conversation } from '../store/types';
import { t as tNow, useT, type T } from '../i18n';

const TURN: Keyframe[] = [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }];

export function Spinner({ size = 12 }: { size?: number }) {
  const t = useT();
  const spokes = Array.from({ length: 8 }, (_, i) => i);
  // S0102-10 (W6-17): the turn is a Web Animation (same 0.8 s, 8 steps): a CSS animation fires animationiteration
  // every lap, React listens for it at the root and Blink wakes the main thread for each (Normie's list showed five).
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof el.animate !== 'function') return;
    const turn = el.animate(TURN, { duration: 800, iterations: Infinity, easing: 'steps(8, end)', id: 'nm-spin' });
    return () => turn.cancel();
  }, []);
  return (
    <svg ref={ref} className="nm-spin" width={size} height={size} viewBox="0 0 16 16" aria-label={t('Working')}
      role="img">
      {spokes.map(i => (
        // Spoke i sits i steps counter-clockwise from the head at 12 o'clock.
        <rect key={i} x="7.1" y="1" width="1.8" height="4.4" rx="0.9" fill="currentColor"
          opacity={1 - i * 0.11} transform={`rotate(${-45 * i} 8 8)`} />
      ))}
    </svg>
  );
}

/** A sidebar row's age (compact: the row keeps 26 px for it). `t`: the caller's translator (default: the language
 *  now). */
export function minutesLabel(m: number, t: T = tNow): string {
  if (m < 1) return t('age|now');
  if (m < 60) return t('age|{n}m', { n: Math.round(m) });
  if (m < 60 * 24) return t('age|{n}h', { n: Math.round(m / 60) });
  return t('age|{n}d', { n: Math.round(m / 60 / 24) });
}

/** Trailing status of a sidebar row: spinner while running, a mark when it needs you or failed, else the age. */
/** `asks`: what a waiting chat asks for ('question' only when no approval waits too), as the sidebar's facts carry it. */
export function RowStatus({ c }: { c: { run: Conversation['run']; updatedMinutesAgo: number; asks: string } }) {
  const t = useT();
  if (c.run === 'running') return <span className="nm-row-st"><Spinner size={12} /></span>;
  if (c.run === 'waiting') {
    const q = c.asks === 'question';
    // Board statusOf: a question shows "?", an approval its count (one at a time here, as the Dock badge shows).
    return (
      <span className="nm-row-st">
        <span className="nm-mark yellow" title={q ? t('Has a question') : t('Needs approval')}>{q ? '?' : '1'}</span>
      </span>
    );
  }
  if (c.run === 'failed') {
    return <span className="nm-row-st"><span className="nm-mark red" title={t('Failed')}>!</span></span>;
  }
  if (c.run === 'done') {
    return <span className="nm-row-st"><span className="nm-mark green" title={t('status|Done')}><svg viewBox="0 0 12 12" width="8" height="8" aria-hidden><path d="M2.5 6.3 5 8.7l4.6-5.2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg></span></span>;
  }
  return <span className="nm-row-st nm-row-age">{minutesLabel(c.updatedMinutesAgo, t)}</span>;
}

/**
 * The account row's Daybreak mark: a sun rising over the horizon (macOS NormieAccountHorizon, 16 x 8).
 * M18: macOS clipped the arc to its top 4.5 pt and cut its glow flat. Here the whole half disc and its glow are
 * drawn inside a box with room for the glow, and nothing clips it.
 */
export function Daybreak() {
  return (
    <svg className="nm-daybreak" width="24" height="16" viewBox="-4 -4 24 16" aria-hidden overflow="visible">
      <defs>
        <filter id="nm-daybreak-glow" x="-50%" y="-80%" width="200%" height="260%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="1.6" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      {/* Upper half of a 14.4 pt oval sitting on the horizon line, as on macOS, plus the horizon itself. */}
      <path d="M0.8 8 A7.2 7.2 0 0 1 15.2 8" fill="none" stroke="#FFC77A" strokeWidth="1.6" strokeLinecap="round" filter="url(#nm-daybreak-glow)" />
      <path d="M-1.5 8.6 H17.5" stroke="rgba(255,199,122,0.55)" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

export const Icon = {
  sidebar: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2.4" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M6 3v10" stroke="currentColor" strokeWidth="1.2" /></svg>
  ),
  inspector: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2.4" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M10 3v10" stroke="currentColor" strokeWidth="1.2" /></svg>
  ),
  // Board Playground02 .pg-side New Chat (pencil on a square).
  compose: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden><path d="M13 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h3.5M7 9l.6-2.4L12.6 1.6a1.1 1.1 0 0 1 1.6 1.6L9.2 8.4z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ),
  search: (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden><circle cx="7" cy="7" r="4.3" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="m10.4 10.4 3 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
  ),
  close: (
    <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
  ),
  chevron: (
    <svg className="nm-chv" viewBox="0 0 16 16" width="10" height="10" aria-hidden><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ),
  folder: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M1.8 4.2a1 1 0 0 1 1-1h3.4l1.5 1.6h5.5a1 1 0 0 1 1 1v6.4a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>
  ),
  plus: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
  ),
  send: (
    <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden><path d="M7 11.5v-9M3.2 6.3 7 2.5l3.8 3.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>
  ),
  stop: (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
      <rect x="2" y="2" width="8" height="8" rx="1.6" fill="currentColor" />
    </svg>
  ),
  shield: (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden><path d="M8 1.8 13 3.6v4c0 3.2-2.1 5.4-5 6.6-2.9-1.2-5-3.4-5-6.6v-4z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>
  ),
  file: (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden><path d="M4 1.8h5l3 3v9.4H4z M9 1.8v3h3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>
  ),
};
