// The live activity's marks (S3002-02, board 1 Main.dc.html `.la-ring`, `.la-count`, `.la-roll`): the progress ring and
// the rolling "n/N" count. One look for every host: the column's title capsule, its Pulse, the Dock planet's Tide and
// shoulder ring, the Peek's title capsule (and S3002-03's index header).
import { useLayoutEffect, useRef, useState } from 'react';
import { activityCount, type ActivityTask } from './activity';

/** Board 1 rings: 14 px (r 5.5, stroke 3) in capsules and pills, 16 px (r 6.25, stroke 3.5) in a bloom; #30d158 on
 *  white .16 (notify.css .l4n-ic-ring); each step eases over 0.5 s (board `ringTr`, Constellation N). */
export function ActivityRing({ frac, size = 14, className }: { frac: number; size?: 14 | 16; className?: string }) {
  const r = size === 16 ? 6.25 : 5.5, sw = size === 16 ? 3.5 : 3, c = 2 * Math.PI * r, mid = size / 2;
  const f = Math.max(0, Math.min(1, frac));
  return (
    <svg className={`oc-la-ring${className ? ' ' + className : ''}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true" data-ring={f.toFixed(3)}>
      <circle className="t" cx={mid} cy={mid} r={r} strokeWidth={sw} />
      <circle className="f" cx={mid} cy={mid} r={r} strokeWidth={sw} strokeDasharray={`${(c * f).toFixed(2)} ${c.toFixed(2)}`} />
    </svg>
  );
}

/** Board 1 ✓ (14 / 16): drawn in once (.la-ok, 260 ms after 120 ms). */
export function ActivityCheck({ size = 16 }: { size?: 14 | 16 }) {
  return (
    <svg className="oc-la-ok" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8.2 6.3 11.4 13 4.4" stroke="#30d158" strokeWidth={size === 14 ? 1.9 : 1.7} strokeLinecap="round"
        strokeLinejoin="round" fill="none" />
    </svg>
  );
}

/** "2/4" that rolls when it changes: the old number leaves upward (0.28 s, ease-in), the new one comes up from below
 *  (0.46 s, cubic-bezier(.22,1,.36,1)), both through a 5 px blur (board 1 laIn / laOut). */
export function CountRoll({ text, className }: { text: string; className?: string }) {
  const [state, setState] = useState({ cur: text, prev: '', serial: 0 });
  const last = useRef(text);
  useLayoutEffect(() => {
    if (last.current === text) return;
    setState(s => ({ cur: text, prev: last.current, serial: s.serial + 1 }));
    last.current = text;
  }, [text]);
  return (
    <span className={`oc-la-count${className ? ' ' + className : ''}`} data-count={state.cur}>
      {/* The resting number keeps the box its width. */}
      <span className="oc-la-roll-size" aria-hidden="true">{state.cur}</span>
      {state.prev && <span key={`o${state.serial}`} className="oc-la-roll out" aria-hidden="true">{state.prev}</span>}
      <span key={`i${state.serial}`} className={`oc-la-roll${state.serial ? ' in' : ''}`}>{state.cur}</span>
    </span>
  );
}

/** The count text of a task: "2/4". */
export function countText(t: Pick<ActivityTask, 'kind' | 'done' | 'total' | 'state'>) {
  const { at, total } = activityCount(t);
  return `${at}/${total}`;
}
