import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { register } from '../../debug/api';
import { measureText } from '../columns/measure';
import { permissionLabel } from './permissions';
import type { ResolvedPermissionMode } from '../../core/permissionMode';
import { SPEED_NAMES, effortText, speedText, type Speed } from './models';
import { t, useT } from '../../i18n';
import './marks.css';

export type Family = 'sol' | 'terra' | 'luna' | 'astra' | 'neutral';

/** "GPT-6.1 Sol" / "GPT-6.2-Sol" -> family "Sol", version "6.1" (Core display names may use a hyphen). */
export function chipName(name: string) {
  const match = /^(GPT)-([0-9]+(?:\.[0-9]+)*)(?:[ -]+(.+))?$/i.exec(name);
  return match ? { family: match[3] ?? match[1], version: match[2] } : { family: name, version: '' };
}
export const familyOf = (family: string): Family =>
  /^(sol|terra|luna|astra)$/i.test(family) ? family.toLowerCase() as Family : 'neutral';

// ---------- shared glyphs ----------

/** Board bolt (viewBox -5.5 -8 11 16). */
export const BOLT = 'M1.5 -6.2 -3.3 0.9H-0.1L-1.5 6.2 3.3 -0.9H0.1Z';
/** Board gold: the bolt #ffc35a, the tail rgba(255,190,80,.85) fading to 0. */
export const GOLD = '#ffc35a';

/** The gold bolt after the level (W5-02). Ultrafast takes the picker's Ultrafast bolt colours (picker.css speed-3). */
export function Bolt({ speed, className, height }: { speed: Speed; className?: string; height: number }) {
  const id = useId();
  const ultra = speed === 3;
  return (
    <svg className={className} width={(height * 11) / 16} height={height} viewBox="-5.5 -8 11 16" aria-hidden
      data-bolt={SPEED_NAMES[speed].toLowerCase()}>
      {ultra && (
        <defs>
          <linearGradient id={`${id}u`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ffb35c" />
            <stop offset=".55" stopColor="#e152c4" />
            <stop offset="1" stopColor="#8b5cf6" />
          </linearGradient>
        </defs>
      )}
      <path d={BOLT} fill={ultra ? `url(#${id}u)` : GOLD} stroke={ultra ? `url(#${id}u)` : GOLD} strokeWidth="1"
        strokeLinejoin="round" />
    </svg>
  );
}

// Shields (board legend; the shield is PermissionPicker's, centred): one inner mark per policy.
const SHIELD = 'M0 -6.2 5 -4.4v4c0 3.2-2.1 5.4-5 6.6-2.9-1.2-5-3.4-5-6.6v-4z';
const SHIELD_MARK: Partial<Record<ResolvedPermissionMode, string>> = {
  read: 'M-3.1 0.3C-2.2 -1.2-1.1-1.8 0-1.8S2.2 -1.2 3.1 0.3C2.2 1.8 1.1 2.4 0 2.4S-2.2 1.8-3.1 0.3ZM0 0.3h.01',
  auto: 'm-2.3 -0.4 1.5 1.5 3-3',
  review: 'M-3.4 -0.1-2.3 1 0 -1.4M-0.4 0 0.7 1.1 3 -1.3',
  full: 'M0 -3.1v2.9M0 2.3h.01',
};
/** Board ink: line art and its words the same grey; only Full Access warm. The grey is the window theme's ink
 *  (S3002-09t: --oc-ink-rgb, white at the default look). */
const INK = 'rgba(var(--oc-ink-rgb), .52)', TEXT = 'rgba(var(--oc-ink-rgb), .42)', WARM = 'rgba(255,192,138,.85)';

export function PolicyShield({ mode, size, ink }: { mode?: ResolvedPermissionMode; size: number; ink?: string }) {
  const c = ink ?? (mode === 'full' ? WARM : INK);
  const mark = mode && SHIELD_MARK[mode];
  return (
    <svg width={size} height={size} viewBox="-8 -8 16 16" fill="none" style={{ stroke: c }} strokeWidth="1.3"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden data-shield={mode} className="oc-shield">
      <path d={SHIELD} />
      {mark && <path d={mark} />}
    </svg>
  );
}

// ---------- the brief marks ----------

/** One board px in real px: the 16-unit box at the legend's 12 px 1x size. */
const K = 12 / 16;
/** Board DUR: wide <-> narrow, the same as the model label's hover (modelChip.css --chip-lift 360 ms). */
export const MARKS_MS = 360;
/** Board words: 14 px Inter 400 at 1.4x -> 10.5 px here. */
const WORD_FONT = '400 10.5px';

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const inout = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const out = (x: number) => 1 - Math.pow(1 - x, 3);
const GOLD_BOLT = [255, 195, 90, 1];
/** INK as numbers for the bolt's gold -> ink blend: the theme's ink channels (255, 255, 255 at the default look). */
const inkRgba = () => {
  const ch = getComputedStyle(document.documentElement).getPropertyValue('--oc-ink-rgb').split(',').map(Number);
  return ch.length === 3 && ch.every(Number.isFinite) ? [...ch, 0.52] : [255, 255, 255, 0.52];
};
const mix = (a: number[], b: number[], t: number) =>
  `rgba(${[0, 1, 2].map(i => Math.round(lerp(a[i], b[i], t))).join(',')},${lerp(a[3], b[3], t).toFixed(3)})`;

/** Board `phases(p)`: p = 0 the wide words, p = 1 the narrow line art; narrowing plays p 0 -> 1 in 360 ms. */
export function phases(p: number) {
  return {
    c: inout(clamp01(p / 0.5)),                     // 0-180 ms: the words clip away right to left
    tOp: 1 - clamp01(p / 0.38),                     // and fade a little ahead of the clip
    d: inout(clamp01((p - 1 / 6) / 0.5)),           // 60-240 ms: the colour drains toward the centre
    ring: clamp01((p - 1 / 6) / 0.11),              // the rim it leaves behind: Terra's ring, Luna's limb
    q: inout(clamp01((p - 1 / 3) / (140 / 360))),   // 120-260 ms: tail and bolt fade from gold to line
    m: out(clamp01((p - 0.5) / 0.5)),               // 180-360 ms: the rest of the mark draws
  };
}

/** The 16-unit planet mark: gold tail, the family's line art (drawn by `paint`), and the planet's colour fill. */
interface MarkIds { gold: string; ink: string; ko: string }
function FamilyMark({ family, fast, ids }: { family: Family; fast: boolean; ids: MarkIds }) {
  const dash = { pathLength: 1, strokeDasharray: '1 1' } as const;
  const cone = (a: string, b: string, late: boolean) => (
    <g data-part="cone" data-late={late ? '1' : undefined}>
      <path d={a} {...dash} /><path d={b} {...dash} />
    </g>
  );
  return (
    <svg className="oc-bmk-svg" width="16" height="16" viewBox="-8 -8 16 16" aria-hidden>
      <defs>
        <linearGradient id={ids.gold} gradientUnits="userSpaceOnUse" x1="-17" y1="0" x2="-4.5" y2="0">
          <stop offset="0" stopColor="#ffbe50" stopOpacity="0" />
          <stop offset="1" stopColor="#ffbe50" stopOpacity=".85" />
        </linearGradient>
        <linearGradient id={ids.ink} gradientUnits="userSpaceOnUse" x1="-14" y1="0" x2="-3.3" y2="0">
          <stop offset="0" style={{ stopColor: 'rgb(var(--oc-ink-rgb))' }} stopOpacity="0" />
          <stop offset="1" style={{ stopColor: 'rgb(var(--oc-ink-rgb))' }} stopOpacity="1" />
        </linearGradient>
        {family === 'astra' && (
          // Astra's knockout: the front star plus a 1.0 gap each side of its 1.3 stroke is cut out of the back star.
          <mask id={ids.ko} maskUnits="userSpaceOnUse" x="-9" y="-9" width="18" height="18">
            <rect x="-9" y="-9" width="18" height="18" fill="#fff" />
            <path d={ASTRA_FRONT} fill="#000" stroke="#000" strokeWidth="3.3" strokeLinejoin="round" />
          </mask>
        )}
      </defs>
      {fast && (
        <path data-part="gold" d="M-17 0H-5" stroke={`url(#${ids.gold})`} strokeWidth="2" strokeLinecap="round" />
      )}
      {/* One group at .52 so strokes that meet (horns, cross ends) do not double up. */}
      <g fill="none" style={{ stroke: 'rgb(var(--oc-ink-rgb))' }} strokeLinecap="round" strokeLinejoin="round" opacity=".52">
        {fast && (
          <g stroke={`url(#${ids.ink})`} strokeWidth="1.15">
            {family === 'terra' && cone('M-3.3 -4.45 -13.6 0', 'M-3.3 4.45 -13.6 0', false)}
            {family === 'sol' && cone('M-13.6 0-4.95 -4.95', 'M-13.6 0-4.95 4.95', true)}
            {family === 'luna' && cone('M-3.11 -5.01 -13.6 0', 'M-3.11 4.31 -13.6 0', false)}
            {family === 'astra' && cone('M-13.6 1.3-1.3 -4.125', 'M-13.6 1.3-1.3 6.725', true)}
            {family === 'neutral' && cone('M-3.3 -4.45 -13.6 0', 'M-3.3 4.45 -13.6 0', false)}
          </g>
        )}
        {(family === 'terra' || family === 'neutral') && <circle data-part="rim" r="5.4" strokeWidth="1.3" />}
        {family === 'terra' && <path data-part="draw" d="M-4.3 0H4.3M0 -4.3V4.3" strokeWidth="1.15" {...dash} />}
        {family === 'sol' && <circle data-part="disc" r="2.4" strokeWidth="1.3" />}
        {family === 'sol' && (
          <g data-part="draw" strokeWidth="1.3" strokeDasharray="1 1">
            {SOL_RAYS.map(d => <path key={d} d={d} pathLength={1} />)}
          </g>
        )}
        {family === 'luna' && <path data-part="rim" d="M6.1 .4A5.8 5.8 0 1 1-.4 -6.1" strokeWidth="1.3" />}
        {family === 'luna' && <path data-part="draw" d="M-.4 -6.1A4.6 4.6 0 1 0 6.1 .4" strokeWidth="1.3" {...dash} />}
        {family === 'astra' && (
          <g data-part="draw" strokeWidth="1.3" strokeDasharray="1 1">
            <path d={ASTRA_BACK} pathLength={1} mask={`url(#${ids.ko})`} />
            <path d={ASTRA_FRONT} pathLength={1} />
          </g>
        )}
      </g>
    </svg>
  );
}
// Board round 3: Sol = disc r 2.4 + 8 rays r 4.7-7; Astra = two copies of the old Astra star (x1.55 front at
// (-1.3, 1.3), x1.25 back at (2.3, -2.3) = 0.8x the front), the front one masking a 1.0 gap out of the back one.
const SOL_RAYS = ['M4.7 0H7', 'M3.32 3.32 4.95 4.95', 'M0 4.7V7', 'M-3.32 3.32-4.95 4.95', 'M-4.7 0H-7',
  'M-3.32 -3.32-4.95 -4.95', 'M0 -4.7V-7', 'M3.32 -3.32 4.95 -4.95'];
const ASTRA_FRONT = 'M-1.3 -4.125Q-.525 .525 4.125 1.3Q-.525 2.075-1.3 6.725'
  + 'Q-2.075 2.075-6.725 1.3Q-2.075 .525-1.3 -4.125Z';
const ASTRA_BACK = 'M2.3 -6.675Q2.925 -2.925 6.675 -2.3Q2.925 -1.675 2.3 2.075'
  + 'Q1.675 -1.675-2.075 -2.3Q1.675 -2.925 2.3 -6.675Z';

let slow = 1;
register('briefMarksSlow', f => { slow = typeof f === 'number' && f >= 1 && f <= 20 ? f : 1; return slow; });
/** Debug: hold every brief mark at progress `p` (0 wide .. 1 narrow) to set it beside the board's frame at the same
 *  progress; null lets them go back to their own. */
let pose: number | null = null;
const painters = new Set<() => void>();
register('briefMarksPose', v => {
  pose = typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : null;
  for (const f of [...painters]) f();
  return pose;
});

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface BriefMarksProps {
  mode?: ResolvedPermissionMode; mock: boolean; model: string; effort: string; speed: Speed; daybreak: boolean;
  /** Narrow form, from the bar's rest width. */
  narrow: boolean;
}

/** Widths of the two forms (real px), for the bar to decide which one its rest width can hold. */
export function briefMarksWidths(mode: ResolvedPermissionMode | undefined, model: string, speed: Speed, mock: boolean) {
  const { family, version } = chipName(model);
  const fast = speed > 1;
  const pt = measureText(permissionLabel(mode, mock, true) ?? '', WORD_FONT) + 1;
  const mt = measureText(`${family} ${version}`.trim(), WORD_FONT) + 1;
  const bolt = fast ? 11 : 0;
  const narrow = 16 + 7 + (fast ? 6.5 : 0) + 16 + (fast ? 3 + bolt : 0);
  const wide = 16 + 5 + 11 + (fast ? 10 : 0) + 16 + 6 + (fast ? 5 + bolt : 0);
  return { narrow: narrow * K, wide: wide * K + pt + mt };
}
/** Full name on hover (board tipText): policy · model · level (· speed), in the language shown. */
export function marksTitle({ mode, mock, model, effort, speed, daybreak }: Omit<BriefMarksProps, 'narrow'>) {
  const label = permissionLabel(mode, mock);
  const policy = mock && mode === 'auto' && label ? t('{policy} (Auto)', { policy: label }) : label;
  const extra = [speed > 1 ? speedText(speed) : undefined, daybreak ? 'Daybreak' : undefined];
  return [policy, model, effort ? effortText(effort) : undefined, ...extra].filter(Boolean).join(' · ');
}

/**
 * The brief bar's approval and model, wide (words + planet colour) or narrow (line art). Motion is written straight to
 * the elements from one progress value and runs only while the form changes (ARCHITECTURE rule 8).
 */
export function BriefMarks(props: BriefMarksProps) {
  useT(); // the policy's words and the title follow the language
  const { mode, mock, model, speed, narrow } = props;
  const { family: famName, version } = chipName(model);
  const family = familyOf(famName);
  const fast = speed > 1;
  const uid = useId().replace(/:/g, '');
  const ids = { gold: `${uid}g`, ink: `${uid}i`, ko: `${uid}k` };
  const root = useRef<HTMLSpanElement>(null);
  const p = useRef(narrow ? 1 : 0);
  const raf = useRef(0);
  const [tip, setTip] = useState<DOMRect | null>(null);
  const pt = permissionLabel(mode, mock, true) ?? '', mt = `${famName} ${version}`.trim();
  const ptW = measureText(pt, WORD_FONT) + 1, mtW = measureText(mt, WORD_FONT) + 1;

  /** Board `cluster(p)` + `marks(fam, k, fast)`, board px times K. */
  const paint = (v0: number) => {
    const el = root.current;
    if (!el) return;
    const v = pose ?? v0;
    const k = phases(v), on = k.m > 0 ? 1 : 0;
    el.dataset.p = v.toFixed(3);
    el.dataset.form = v >= 1 ? 'narrow' : v <= 0 ? 'wide' : 'moving';
    const q = (s: string) => el.querySelector<HTMLElement>(s);
    const qa = (s: string) => [...el.querySelectorAll<SVGElement>(s)];
    const fade = `${(8 * K * clamp01(k.c * 4)).toFixed(2)}px`;
    const words = (w: HTMLElement | null, width: number, gap: number) => {
      if (!w) return;
      w.style.maxWidth = `${(width * (1 - k.c)).toFixed(2)}px`;
      w.style.marginLeft = `${(gap * K * (1 - k.c)).toFixed(2)}px`;
      w.style.opacity = k.tOp.toFixed(3);
      w.style.setProperty('--fade', fade);
      w.style.visibility = k.tOp <= 0.001 ? 'hidden' : '';
    };
    words(q('.oc-bmk-pt'), ptW, 5);
    words(q('.oc-bmk-mt'), mtW, 6);
    const room = fast ? lerp(10, 6.5, k.q) : 0;
    const mark = q('.oc-bmk-mark');
    if (mark) mark.style.marginLeft = `${((lerp(11, 7, k.c) + room) * K).toFixed(2)}px`;
    const gold = el.querySelector<SVGElement>('[data-part="gold"]');
    if (gold) gold.style.opacity = (1 - k.q).toFixed(3);
    for (const c of qa('[data-part="cone"]')) {
      const late = c.dataset.late === '1';
      c.style.opacity = String(late ? on : 1);
      c.style.strokeDashoffset = (late ? 1 - k.m : 1 - k.q).toFixed(4);
    }
    for (const r of qa('[data-part="rim"]')) r.style.opacity = k.ring.toFixed(3);
    for (const d of qa('[data-part="disc"]')) d.style.opacity = clamp01((k.d - 0.42) / 0.16).toFixed(3);
    for (const d of qa('[data-part="draw"]')) {
      d.style.opacity = String(on);
      d.style.strokeDashoffset = (1 - k.m).toFixed(4);
    }
    const fill = q('.oc-bmk-fill');
    if (fill) {
      const dd = 12 * (1 - k.d) * K;
      fill.style.width = fill.style.height = `${dd.toFixed(2)}px`;
      fill.style.left = fill.style.top = `${(8 * K - dd / 2).toFixed(2)}px`;
      fill.style.visibility = dd <= 0.01 ? 'hidden' : '';
    }
    const bolt = q('.oc-bmk-bolt');
    if (bolt) {
      bolt.style.marginLeft = `${(lerp(5, 3, k.c) * K).toFixed(2)}px`;
      const path = bolt.querySelector<SVGPathElement>('path');
      if (path) {
        path.style.fillOpacity = (1 - k.q).toFixed(3);
        path.style.stroke = speed === 3 && k.q < 0.001 ? '' : mix(GOLD_BOLT, inkRgba(), k.q);
      }
    }
  };

  // Paint every render (the family or speed may have changed the parts), then move toward the form asked for.
  useLayoutEffect(() => { paint(p.current); });
  useLayoutEffect(() => {
    const to = narrow ? 1 : 0;
    cancelAnimationFrame(raf.current);
    const from = p.current;
    if (from === to) return;
    if (reduced()) { p.current = to; paint(to); return; }
    const dur = MARKS_MS * slow * Math.abs(to - from);
    let t0 = -1;
    const step = (now: number) => {
      if (t0 < 0) t0 = now;
      const t = Math.min(1, (now - t0) / dur);
      p.current = from + (to - from) * t;
      paint(p.current);
      raf.current = t < 1 ? requestAnimationFrame(step) : 0;
    };
    raf.current = requestAnimationFrame(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrow]);
  const repaint = useRef(() => {});
  repaint.current = () => paint(p.current);
  useEffect(() => {
    const f = () => repaint.current();
    painters.add(f);
    return () => { painters.delete(f); cancelAnimationFrame(raf.current); };
  }, []);
  useEffect(() => { if (!narrow) setTip(null); }, [narrow]);

  const title = marksTitle(props);
  const host = typeof document !== 'undefined' ? document.getElementById('oc-overlays') : null;
  const warm = mode === 'full';
  return (
    <span ref={root} className="oc-bmk" data-family={family} data-mode={mode} data-speed={speed} role="img"
      aria-label={title} data-brief-marks={narrow ? 'narrow' : 'wide'}
      onPointerEnter={e => { if (narrow && p.current >= 0.99) setTip(e.currentTarget.getBoundingClientRect()); }}
      onPointerLeave={() => setTip(null)}>
      <PolicyShield mode={mode} size={16 * K} />
      <span className="oc-bmk-pt" style={{ color: warm ? WARM : TEXT }}>{pt}</span>
      <span className="oc-bmk-mark">
        <FamilyMark family={family} fast={fast} ids={ids} />
        <span className="oc-bmk-fill" />
      </span>
      <span className="oc-bmk-mt">{mt}</span>
      {fast && (
        <svg className="oc-bmk-bolt" width={11 * K} height={16 * K} viewBox="-5.5 -8 11 16" aria-hidden>
          <path d={BOLT} fill={GOLD} stroke={GOLD} strokeWidth="1.15" strokeLinejoin="round" />
        </svg>
      )}
      {tip && host && createPortal(<MarksTip at={tip} text={title} />, host)}
    </span>
  );
}

/** Hover: the full name in the shipped glass hint (dock.css .oc-dock-tip), above the marks, 12 px inside the window. */
function MarksTip({ at, text }: { at: DOMRect; text: string }) {
  const el = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: 'hidden' });
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    const w = t.offsetWidth, h = t.offsetHeight;
    const host = t.offsetParent?.getBoundingClientRect() ?? new DOMRect();
    const x = Math.max(12, Math.min(innerWidth - 12 - w, at.left + at.width / 2 - w / 2));
    const y = at.top - 10 - h - host.top;
    setPos({ transform: `translate3d(${(x - host.left).toFixed(1)}px,${y.toFixed(1)}px,0)` });
    const r = requestAnimationFrame(() => t.classList.add('on'));
    return () => cancelAnimationFrame(r);
  }, [at, text]);
  return (
    <div ref={el} className="oc-dock-tip oc-bmk-tip" role="tooltip" style={pos}>
      <div className="oc-dock-tip-t">{text}</div>
    </div>
  );
}
