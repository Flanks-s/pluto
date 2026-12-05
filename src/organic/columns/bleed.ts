import { register } from '../../debug/api';
import { INTENT, intentBands, intentMark } from '../../debug/intent';
import { ABLATE } from '../../debug/ablateFlags';

export const BLEED = {
  off: { feather: 90, blurFrom: 30, end: 120 },
  wait: 600,
  on: { blur: 160, featherFrom: 80, end: 360, slide: 12 },
  gap: 6,
  band: 56,
} as const;

type V = { m: number; b: number; s: number };
const ON: V = { m: 0, b: 1, s: 0 };
type Phase = 'out' | 'off' | 'in';
interface Col {
  phase: Phase;
  start?: number;
  spinAt?: number;
  spin?: { el: HTMLDivElement; shown: number };
  rejoin?: boolean;
  /** S0201-13 r2: the fade-in runs on the compositor (`coverIn`): its animations, and when it was set up. */
  comp?: { anims: Animation[]; root: Animation | null; at: number; timer: number };
  /** The phase's first frame (rAF time); NaN until that frame. */
  t0: number;
  from: V;
  v: V;
  /** When its last hold was released (performance.now()); NaN while held. */
  released: number;
}
/** Columns whose bleed is not fully on. A column at rest with its bleed on has no entry. */
const cols = new Map<string, Col>();
const holds = new Map<string, Set<string> | 'all'>();

/** A text layer (the full form's scroller, the brief's sheet): the feather goes on it. `top`: the header's lower edge,
 *  px from its top; `bot`: the composer's upper edge, px from its bottom (its box is the window's height from y 0). */
interface Text { clip: HTMLElement | null; form: 'full' | 'brief'; top: number; bot: number; on?: boolean; m?: string; s?: string }
const texts = new Map<HTMLElement, Text>();
/** A scroll edge's blur layer. */
const blurs = new Map<HTMLElement, { clip: HTMLElement | null; b?: number }>();

const colOf = (clip: HTMLElement | null) => (clip?.isConnected ? clip.dataset.col ?? null : null);
const quiet = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeOut = (x: number) => { const k = clamp01(x); return 1 - (1 - k) * (1 - k); };
/** CSS cubic-bezier, inverted by bisection. */
function bezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const f = (a: number, b: number, s: number) => 3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (f(x1, x2, m) < x) lo = m; else hi = m; }
  return f(y1, y2, (lo + hi) / 2);
}
const easeInOut = (x: number) => bezier(0.42, 0, 0.58, 1, x);
const easeIn2 = (x: number) => bezier(0.22, 0.61, 0.36, 1, x);
const smooth = (x: number) => { const k = clamp01(x); return k * k * (3 - 2 * k); };

function held(id: string): boolean {
  for (const h of holds.values()) if (h === 'all' || h.has(id)) return true;
  return false;
}
/** Every column that has a registered layer now. */
function knownCols(): Set<string> {
  const out = new Set<string>();
  for (const x of texts.values()) { const id = colOf(x.clip); if (id) out.add(id); }
  for (const x of blurs.values()) { const id = colOf(x.clip); if (id) out.add(id); }
  return out;
}

export function holdBleed(reason: string, which: Iterable<string> | 'all', fresh = false) {
  if (ABLATE.bleed) return; // S0201-17 ablation (test only): the full bleed never turns off
  try {
    const prev = holds.get(reason);
    let next: Set<string> | 'all';
    if (which === 'all' || prev === 'all') next = 'all';
    else { next = new Set(prev ?? []); for (const id of which) next.add(id); }
    holds.set(reason, next);
    for (const [, c] of cols) if (c.start !== undefined) { dequeue(c); c.rejoin = true; c.released = NaN; }
    for (const id of next === 'all' ? knownCols() : next) toOff(id, fresh);
    mark();
  } catch { /* never breaks a motion */ }
}

export function releaseBleed(reason: string) {
  try {
    const was = holds.get(reason);
    if (!was) return;
    holds.delete(reason);
    const now = performance.now();
    for (const [id, c] of cols) if (((was === 'all' || was.has(id)) || c.rejoin) && !held(id)) { c.released = now; c.rejoin = false; }
    schedule();
  } catch { /* idem */ }
}

/** Whether `reason` holds anything now. */
export const bleedHeld = (reason: string) => holds.has(reason);

function toOff(id: string, fresh = false) {
  const c = cols.get(id);
  if (!c) {
    if (fresh) { cols.set(id, { phase: 'off', t0: NaN, from: { m: 1, b: 0, s: 0 }, v: { m: 1, b: 0, s: 0 }, released: NaN }); paint(id, cols.get(id)!.v); return; }
    cols.set(id, { phase: 'out', t0: NaN, from: { ...ON }, v: { ...ON }, released: NaN });
    start();
    return;
  }
  c.released = NaN;
  c.rejoin = false;
  if (c.start !== undefined) dequeue(c);
  if (c.phase === 'in') {
    // A compositor fade-in hands over to the frame loop at the values it shows now, in this task (the next frame draws
    // the same thing through the text mask).
    if (c.comp) { c.v = compValues(c); coverStop(id, c); paint(id, c.v); }
    c.phase = 'out'; c.t0 = NaN; start();
  }
}

let raf = 0;
let timer = 0;
function start() {
  if (raf || typeof requestAnimationFrame !== 'function') return;
  raf = requestAnimationFrame(frame);
}
let timerDue = Infinity;
function schedule() {
  let due = Infinity;
  for (const [id, c] of cols) {
    if (c.phase === 'in' || !Number.isFinite(c.released) || held(id)) continue;
    due = Math.min(due, c.start ?? c.released + BLEED.wait);
    if (c.spinAt !== undefined && !c.spin) due = Math.min(due, c.spinAt);
  }
  if (due === timerDue && (timer || !Number.isFinite(due))) return;
  if (timer) { clearTimeout(timer); timer = 0; }
  timerDue = due;
  if (!Number.isFinite(due)) return;
  // 2 ms early: the frame after it is the frame of its time (a frame loop polling the last frames before a turn would be
  // main-thread work while a spinner turns).
  timer = window.setTimeout(() => { timer = 0; timerDue = Infinity; start(); }, Math.max(0, due - performance.now() - 2));
}

function frame(t: number) {
  raf = 0;
  let more = false;
  for (const [id, c] of [...cols]) {
    if (c.phase === 'off') {
      if (held(id) || !Number.isFinite(c.released)) continue;
      const due = c.released + BLEED.wait;
      // The frame whose time is nearest the due time (half a frame early at most).
      if (t < due - 4) { if (due - t < 40) more = true; continue; }
      if (c.start === undefined) enqueue(t);
      if (c.spinAt !== undefined && !c.spin && t >= c.spinAt - 4) spinShow(id, c, t);
      const turn = c.start ?? t;
      if (t < turn - 4) { if (turn - t < 40 || (c.spinAt !== undefined && !c.spin && c.spinAt - t < 40)) more = true; continue; }
      if (c.spin) spinHide(c);
      c.start = undefined;
      c.spinAt = undefined;
      c.phase = 'in';
      c.t0 = NaN;
      // r2: set up once, then the compositor runs it (no frame of this loop, no mask painted again).
      if (impl === 'cover' && coverIn(id, c, t)) continue;
    }
    if (c.comp) continue;
    if (Number.isNaN(c.t0)) { c.t0 = t; c.from = { ...c.v }; }
    const dt = t - c.t0;
    if (c.phase === 'out') {
      const k = easeOut(dt / BLEED.off.feather);
      const kb = easeOut((dt - BLEED.off.blurFrom) / (BLEED.off.end - BLEED.off.blurFrom));
      c.v = { m: c.from.m + (1 - c.from.m) * k, b: c.from.b * (1 - kb), s: c.from.s * (1 - k) };
      if (dt >= BLEED.off.end) { c.v = { m: 1, b: 0, s: 0 }; c.phase = 'off'; } else more = true;
    } else {
      const kb = easeInOut(dt / BLEED.on.blur);
      const k = easeIn2((dt - BLEED.on.featherFrom) / (BLEED.on.end - BLEED.on.featherFrom));
      c.v = { m: c.from.m * (1 - k), b: c.from.b + (1 - c.from.b) * kb, s: quiet() ? 0 : BLEED.on.slide * k };
      if (dt >= BLEED.on.end) { cols.delete(id); paint(id, null); continue; }
      more = true;
    }
    paint(id, c.v);
  }
  mark();
  if (more) start();
  schedule();
}

/** Writes one column's state on its layers; `null`: fully back (the feather taken off). */
function paint(id: string, v: V | null) {
  for (const [el, x] of texts) if (colOf(x.clip) === id) paintText(el, x, v);
  for (const [el, x] of blurs) if (colOf(x.clip) === id) paintBlur(el, x, v ? v.b : 1);
}
function paintText(el: HTMLElement, x: Text, v: V | null) {
  if (!v || (v.m <= 0 && v.s <= 0)) {
    if (!x.on) return;
    el.removeAttribute('data-bleed');
    el.style.removeProperty('--oc-bf-m');
    el.style.removeProperty('--oc-bf-s');
    x.on = false; x.m = undefined; x.s = undefined;
    return;
  }
  const m = v.m.toFixed(4), s = `${v.s.toFixed(2)}px`;
  if (INTENT.on) intentBands(el, x.top, x.bot, BLEED.gap, BLEED.band + BLEED.on.slide, `bleed: feather m ${m}`);
  if (x.m !== m) { el.style.setProperty('--oc-bf-m', m); x.m = m; }
  if (x.s !== s) { el.style.setProperty('--oc-bf-s', s); x.s = s; }
  if (!x.on) { el.setAttribute('data-bleed', ''); x.on = true; }
}
function paintBlur(el: HTMLElement, x: { b?: number }, b: number) {
  const q = Math.round(clamp01(b) * 1000) / 1000;
  if (x.b === q) return;
  x.b = q;
  if (INTENT.on) intentMark(el, `bleed: blur layer ${q}`);
  el.style.opacity = q >= 1 ? '' : String(q);
  el.style.visibility = q <= 0 ? 'hidden' : '';
}

let marked = '';
/** `<html data-switch-bleed>`: "in" while any column comes back, "off" while any is off or going, gone at rest. */
function mark() {
  let any = false, coming = false;
  for (const c of cols.values()) { any = true; if (c.phase === 'in' || c.start !== undefined) coming = true; }
  const next = coming ? 'in' : any ? 'off' : '';
  if (next === marked || typeof document === 'undefined') return;
  marked = next;
  if (next) document.documentElement.dataset.switchBleed = next;
  else delete document.documentElement.dataset.switchBleed;
}

/** A column that has no state yet takes it on its first layer: off at once if something holds it (a layer that mounts
 *  while its column is off never shows its bleed). */
function stateOf(id: string | null): V | null {
  if (!id) return null;
  let c = cols.get(id);
  if (!c && held(id)) {
    c = { phase: 'off', t0: NaN, from: { m: 1, b: 0, s: 0 }, v: { m: 1, b: 0, s: 0 }, released: NaN };
    cols.set(id, c);
    mark();
  }
  return c ? (c.comp ? compValues(c) : c.v) : null;
}

/** A form's text layer (its feather's geometry: see `Text`). Returns the unregister. */
export function bleedText(el: HTMLElement | null, form: 'full' | 'brief', top: number, bot: number): (() => void) | undefined {
  if (!el) return undefined;
  const x: Text = texts.get(el) ?? { clip: el.closest<HTMLElement>('.oc-col-clip'), form, top, bot };
  x.form = form; x.top = top; x.bot = bot;
  texts.set(el, x);
  paintText(el, x, stateOf(colOf(x.clip)));
  return () => { if (texts.get(el) === x) texts.delete(el); };
}

/** A scroll edge's blur layer (scrollEdge.tsx). Returns the unregister. */
export function bleedBlur(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return undefined;
  const x = blurs.get(el) ?? { clip: el.closest<HTMLElement>('.oc-col-clip') };
  blurs.set(el, x);
  const v = stateOf(colOf(x.clip));
  paintBlur(el, x, v ? v.b : 1);
  return () => { if (blurs.get(el) === x) blurs.delete(el); };
}

/** The feather's value (0..1) at window y `y` for this column's `form` as it is now; 1 where it shows everything. */
function featherAt(x: Text, v: V, y: number): number {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
  const top = x.top + BLEED.gap - v.s;
  const bottom = vh - x.bot - BLEED.gap + v.s;
  const f = Math.min(smooth((y - top) / BLEED.band), smooth((bottom - y) / BLEED.band));
  return 1 - v.m * (1 - f);
}

export function bleedAlpha(id: string, form: 'full' | 'brief', y: number): number {
  const c = cols.get(id);
  if (!c) return 1;
  for (const x of texts.values()) if (x.form === form && colOf(x.clip) === id) return featherAt(x, c.v, y);
  return 1;
}

export function bleedHides(id: string, form: 'full' | 'brief', y: number, h: number): boolean {
  if (!cols.has(id)) return false;
  for (const x of texts.values()) {
    if (x.form !== form || colOf(x.clip) !== id) continue;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
    return y + h <= x.top + BLEED.gap || y >= vh - x.bot - BLEED.gap;
  }
  return false;
}

export const LADDER = { spacing: BLEED.on.end, spinAfter: 400, spinIn: 150, spinMin: 300, spinOut: 120 } as const;
type Tier = 'A' | 'B' | 'C';
/** The tier for a window of `n` Organic columns: the lowest tier whose fade-in passes (presented ratio >= 0.90) in the
 *  real window (144 Hz, the user's data; LOG S0201-13 r3, median of 3 repeats of the whole staggered return):
 *    3 columns  A 0.96 (passes)
 *    4 columns  A 0.67 · B 0.89 · C 0.88
 *    5 columns  A 0.54 · B 0.78 · C 0.78
 *  At 4 and 5 no tier passes. C is no better than B: the cost of a frame is the whole stage being drawn again (the
 *  frame's damage is the stage whatever moves under an edge, so every blur layer is redrawn; LOG), not the number of
 *  columns fading at once. So B, which ends sooner than C. */
function tierFor(n: number): Tier {
  return n <= 3 ? 'A' : 'B';
}
function tierNow(n: number): Tier {
  try {
    const o = (window as unknown as { __ocBleedTier?: unknown }).__ocBleedTier;
    if (o === 'A' || o === 'B' || o === 'C') return o;
  } catch { /* the default */ }
  return tierFor(n);
}

/** Every Organic column as drawn now (inline geometry only: no layout read), left to right. */
function columnsNow(): { id: string; x: number; w: number; full: boolean }[] {
  const out: { id: string; x: number; w: number; full: boolean }[] = [];
  for (const clip of document.querySelectorAll<HTMLElement>('.oc-stage-organic .oc-col-clip[data-col]')) {
    const m = /translate3d\(([-\d.]+)px/.exec(clip.style.transform);
    out.push({ id: clip.dataset.col!, x: m ? Number(m[1]) : 0, w: parseFloat(clip.style.width) || 0, full: clip.dataset.form === 'full' });
  }
  return out.sort((a, b) => a.x - b.x);
}

/** Gives the columns whose wait is over a turn each (after any batches already waiting). */
function enqueue(t: number) {
  const ready = [...cols].filter(([id, c]) => c.phase === 'off' && c.start === undefined && !held(id)
    && Number.isFinite(c.released) && c.released + BLEED.wait <= t + 4).map(([id]) => id);
  if (!ready.length) return;
  const all = columnsNow();
  const tier = tierNow(all.length);
  // The anchor: the full column; else the widest, then the leftmost.
  const anchor = all.find(c => c.full) ?? [...all].sort((a, b) => b.w - a.w || a.x - b.x)[0];
  const at = anchor ? all.indexOf(anchor) : 0;
  const ring = (id: string) => { const i = all.findIndex(c => c.id === id); return i < 0 ? 99 : Math.abs(i - at); };
  const side = (id: string) => all.findIndex(c => c.id === id) - at;
  const order = ready.sort((a, b) => ring(a) - ring(b) || side(a) - side(b));
  // Batches: A one batch; B both sides of a ring; C one column.
  const batches: string[][] = [];
  for (const id of order) {
    const last = batches[batches.length - 1];
    const same = last && (tier === 'A' || (tier === 'B' && ring(last[0]) === ring(id)));
    if (same) last.push(id); else batches.push([id]);
  }
  // After the batches already waiting their turn, if any.
  let base = t;
  for (const [, c] of cols) if (c.start !== undefined) base = Math.max(base, c.start + LADDER.spacing);
  batches.forEach((b, k) => {
    for (const id of b) {
      const c = cols.get(id)!;
      c.start = base + k * LADDER.spacing;
      c.spinAt = c.start > t + LADDER.spinAfter ? t + LADDER.spinAfter : undefined;
    }
  });
  mark();
}
function dequeue(c: Col) {
  if (c.spin) spinHide(c);
  c.start = undefined;
  c.spinAt = undefined;
}

const SPIN_SVG = (() => {
  // 8 spokes of 2 x 4.5 px with round caps on a 16 px dial, opacity .85 down to .15 (the tail), the whole at .55.
  const spokes = Array.from({ length: 8 }, (_, i) => {
    const a = (0.85 - (0.7 * i) / 7).toFixed(3);
    return `<rect x="7" y="0.5" width="2" height="4.5" rx="1" fill="rgb(var(--oc-ink-rgb, 236, 238, 242))" fill-opacity="${a}" transform="rotate(${-i * 45} 8 8)"/>`;
  }).join('');
  return `<svg class="oc-bleed-spin-dial" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">${spokes}</svg>`;
})();
function spinShow(id: string, c: Col, t: number) {
  try {
    const clip = document.querySelector<HTMLElement>(`.oc-stage-organic .oc-col-clip[data-col="${CSS.escape(id)}"]`);
    if (!clip) return;
    const text = [...texts].find(([el, x]) => x.clip === clip && el.isConnected && el.offsetParent !== null)?.[1];
    const top = (text ? text.top : (clip.dataset.form === 'full' ? 136 : 184)) + 12;
    const el = document.createElement('div');
    el.className = 'oc-bleed-spin';
    el.style.top = `${top}px`;
    el.innerHTML = SPIN_SVG;
    clip.appendChild(el);
    el.animate([{ opacity: 0 }, { opacity: 0.55 }], { duration: LADDER.spinIn, easing: 'ease-out', fill: 'forwards' });
    c.spin = { el, shown: t };
    if (INTENT.on) intentMark(el, 'spinner', 600000);
    // Once shown, it stays at least 300 ms: its turn waits if it would come sooner.
    if (c.start !== undefined) c.start = Math.max(c.start, t + LADDER.spinMin);
  } catch { /* never breaks the return */ }
}
function spinHide(c: Col) {
  const s = c.spin;
  c.spin = undefined;
  if (!s) return;
  try {
    const a = s.el.animate([{ opacity: Number(getComputedStyle(s.el).opacity) || 0.55, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.8)' }],
      { duration: LADDER.spinOut, easing: 'ease-in', fill: 'forwards' });
    const gone = () => s.el.remove();
    a.finished.then(gone, gone);
    window.setTimeout(gone, LADDER.spinOut + 60);
  } catch { s.el.remove(); }
}

type Impl = 'mask' | 'cover';
let impl: Impl = 'cover';
interface CoverEls { root: HTMLDivElement; bands: { band: HTMLDivElement; dir: -1 | 1 }[] }
const coverSets = new Map<string, Map<HTMLElement, CoverEls>>();
const IN_FEATHER = 'cubic-bezier(.22, .61, .36, 1)';

/** The cover's alpha stops (1 - the feather, the same 8 linear pieces as the text mask in columns.css). */
const STEPS = Array.from({ length: 9 }, (_, i) => { const x = i / 8; return { x, f: x * x * (3 - 2 * x) }; });
const coverMask = (y0: number, rising: boolean) => `linear-gradient(to bottom, ${STEPS.map(({ x, f }) => {
  const a = Math.round((rising ? f : 1 - f) * 10000) / 10000;
  return `rgba(0, 0, 0, ${a}) ${(y0 + BLEED.band * x).toFixed(2)}px`;
}).join(', ')})`;
/** The background's top-level layers (commas outside parentheses). */
function layersOf(img: string): number {
  let depth = 0, n = 1;
  for (const ch of img) { if (ch === '(') depth++; else if (ch === ')') depth--; else if (ch === ',' && depth === 0) n++; }
  return n;
}

/** Builds the covers of a column's text layers (opacity 1 = the feather at full strength, no slide). Reads first. */
function coverBuild(id: string): Map<HTMLElement, CoverEls> | null {
  const els = [...texts].filter(([el, x]) => colOf(x.clip) === id && el.isConnected && el.parentElement);
  if (!els.length) return null;
  const win = els[0][0].closest<HTMLElement>('.oc-window');
  if (!win) return null;
  const wr = win.getBoundingClientRect(), cs = getComputedStyle(win);
  const reads = els.map(([el]) => ({ r: el.getBoundingClientRect(), x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }));
  const img = cs.backgroundImage, n = img && img !== 'none' ? layersOf(img) : 1;
  const out = new Map<HTMLElement, CoverEls>();
  els.forEach(([el, t], i) => {
    const g = reads[i];
    if (g.h <= 0 || g.w <= 0) return;
    const root = document.createElement('div');
    root.className = 'oc-bleed-cover';
    root.setAttribute('aria-hidden', 'true');
    Object.assign(root.style, { left: `${g.x}px`, top: `${g.y}px`, width: `${g.w}px`, height: `${g.h}px` });
    const topEnd = t.top + BLEED.gap + BLEED.band, botStart = g.h - t.bot - BLEED.gap - BLEED.band;
    const bands: CoverEls['bands'] = [];
    // Each band is the canvas as the window paints it, at its window place, cut by its fixed mask. It slides by its
    // transform, canvas and all: the washes change by under 0.1/255 over 12 px (radius ~1260 px, alpha .13), so a
    // counter-sliding paint layer (one more compositor layer per band) is not needed.
    const band = (y0: number, h: number, mask: string, dir: -1 | 1) => {
      const b = document.createElement('div');
      b.className = 'oc-bleed-cover-band';
      const px = g.r.left, py = g.r.top + y0;
      Object.assign(b.style, {
        top: `${y0}px`, height: `${h}px`, maskImage: mask, webkitMaskImage: mask, backgroundColor: cs.backgroundColor,
        backgroundImage: img, backgroundRepeat: Array(n).fill('no-repeat').join(', '),
        backgroundSize: Array(n).fill(`${wr.width}px ${wr.height}px`).join(', '),
        backgroundPosition: Array(n).fill(`${(wr.left - px).toFixed(2)}px ${(wr.top - py).toFixed(2)}px`).join(', '),
      });
      root.appendChild(b);
      bands.push({ band: b, dir });
    };
    // Top: opaque to 6 px under the header, clear 56 px lower; bottom: clear 62 px over the composer, opaque from 6.
    band(0, Math.max(0, topEnd), coverMask(t.top + BLEED.gap, false), -1);
    band(Math.max(0, botStart), Math.max(0, g.h - botStart), coverMask(0, true), 1);
    out.set(el, { root, bands });
  });
  for (const [el, c] of out) el.after(c.root);
  coverSets.set(id, out);
  return out;
}
function coverPose(set: Map<HTMLElement, CoverEls>, m: number, s: number) {
  for (const c of set.values()) for (const { band, dir } of c.bands) {
    band.style.opacity = String(m);
    band.style.transform = s ? `translateY(${(dir * s).toFixed(2)}px)` : '';
  }
}
function coverRemove(id: string) {
  const set = coverSets.get(id);
  if (!set) return;
  for (const c of set.values()) c.root.remove();
  coverSets.delete(id);
}

/** Starts a column's fade-in on the compositor (from off: m 1, b 0, s 0). False: not possible here (the frame loop
 *  runs it as before). */
function coverIn(id: string, c: Col, t: number): boolean {
  if (typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function') return false;
  let set: Map<HTMLElement, CoverEls> | null;
  try { set = coverBuild(id); } catch { set = null; }
  if (!set) return false;
  coverPose(set, 1, 0);
  // The text mask goes in the same task the cover comes: the next frame is the same picture.
  for (const [el, x] of texts) if (colOf(x.clip) === id) paintText(el, x, null);
  const anims: Animation[] = [];
  const slide = quiet() ? 0 : BLEED.on.slide;
  const fe: KeyframeAnimationOptions = { delay: BLEED.on.featherFrom, duration: BLEED.on.end - BLEED.on.featherFrom, easing: IN_FEATHER, fill: 'both' };
  let root: Animation | null = null;
  // One animation per band: its opacity (the feather's strength) and its slide together.
  for (const cv of set.values()) for (const { band, dir } of cv.bands) {
    const a = band.animate([{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: `translateY(${dir * slide}px)` }], fe);
    root ??= a;
    anims.push(a);
    if (INTENT.on) intentMark(band, 'bleed-in: feather band', BLEED.on.end);
  }
  for (const [el, x] of blurs) {
    if (colOf(x.clip) !== id) continue;
    el.style.visibility = '';
    el.style.opacity = '0';
    x.b = undefined;
    anims.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: BLEED.on.blur, easing: 'ease-in-out', fill: 'both' }));
    if (INTENT.on) intentMark(el, 'bleed-in: blur layer', BLEED.on.blur);
  }
  c.t0 = t;
  c.from = { m: 1, b: 0, s: 0 };
  const comp = c.comp = { anims, root, at: performance.now(), timer: 0 };
  // It ends with its animations (their own last frame); a timer checks too, for a clock that holds them paused (the
  // checks' virtual clock advances them by hand).
  const check = () => {
    if (c.comp !== comp) return;
    const done = comp.root ? Number(comp.root.currentTime ?? 0) : performance.now() - comp.at;
    if (done >= BLEED.on.end) { coverDone(id, c); return; }
    comp.timer = window.setTimeout(check, Math.max(4, BLEED.on.end - done));
  };
  comp.root?.finished.then(() => { if (c.comp === comp) coverDone(id, c); }, () => {});
  comp.timer = window.setTimeout(check, BLEED.on.end);
  return true;
}
function compValues(c: Col): V {
  const dt = c.comp?.root ? Number(c.comp.root.currentTime ?? 0) : performance.now() - (c.comp?.at ?? 0);
  const kb = easeInOut(dt / BLEED.on.blur);
  const k = easeIn2((dt - BLEED.on.featherFrom) / (BLEED.on.end - BLEED.on.featherFrom));
  return { m: 1 - k, b: kb, s: quiet() ? 0 : BLEED.on.slide * k };
}
function coverStop(id: string, c: Col) {
  if (!c.comp) return;
  clearTimeout(c.comp.timer);
  for (const a of c.comp.anims) a.cancel();
  c.comp = undefined;
  coverRemove(id);
  for (const [, x] of blurs) if (colOf(x.clip) === id) x.b = undefined;
}
function coverDone(id: string, c: Col) {
  coverStop(id, c);
  cols.delete(id);
  paint(id, null);
  mark();
  schedule();
}

// Checks: which fade-in runs (the visibility test compares the two at the same moments), and a column posed still at
// given values through either (`bleed.pose(id)` alone takes the pose off). Never throws (rule 12).
register('bleed.impl', (v?: unknown) => { if (v === 'mask' || v === 'cover') impl = v; return impl; });
register('bleed.pose', (id?: unknown, m?: unknown, b?: unknown, s?: unknown, how?: unknown) => {
  try {
    if (typeof id !== 'string') return false;
    coverRemove(id);
    if (typeof m !== 'number') { if (!cols.has(id)) paint(id, null); return 'clear'; }
    const v = { m, b: typeof b === 'number' ? b : 1, s: typeof s === 'number' ? s : 0 };
    for (const [el, x] of blurs) if (colOf(x.clip) === id) paintBlur(el, x, v.b);
    if (how === 'cover') {
      for (const [el, x] of texts) if (colOf(x.clip) === id) paintText(el, x, null);
      const set = coverBuild(id);
      if (set) coverPose(set, v.m, v.s);
      return set ? 'cover' : 'no cover';
    }
    for (const [el, x] of texts) if (colOf(x.clip) === id) paintText(el, x, v);
    return 'mask';
  } catch (e) { return String(e); }
});

// Checks (rule 12: never throws): each column's phase and values, the holds, and the layers' last written state.
register('bleed.state', () => ({
  cols: Object.fromEntries([...cols].map(([id, c]) => [id, { phase: c.phase, m: c.v.m, b: c.v.b, s: c.v.s,
    t0: c.t0, released: c.released }])),
  holds: Object.fromEntries([...holds].map(([k, v]) => [k, v === 'all' ? 'all' : [...v]])),
  texts: texts.size,
  blurs: blurs.size,
  // Whether anything of this module runs now (rule 8: nothing at rest once every column is back).
  raf: raf !== 0,
  timer: timer !== 0,
}));

const SCENE = new Set(['fall', 'thud', 'form', 'edit', 'free', 'save', 'leave']);
const DRAWER_MOVE_MS = 640;
const CARRY_END_MS = 320;
if (typeof MutationObserver === 'function' && typeof document !== 'undefined') {
  const root = document.documentElement;
  let was = root.dataset.drJourney ?? 'closed';
  let drawer = 0, carry = 0;
  const watch = () => {
    try {
      const j = root.dataset.drJourney ?? 'closed';
      if (SCENE.has(j) || root.hasAttribute('data-oc-editing')) { if (!bleedHeld('editing')) holdBleed('editing', 'all'); }
      else releaseBleed('editing');
      if (j !== was) {
        if ((was === 'closed' && j === 'float') || (was === 'float' && j === 'closed')) {
          holdBleed('drawer', 'all');
          clearTimeout(drawer);
          drawer = window.setTimeout(() => releaseBleed('drawer'), DRAWER_MOVE_MS);
        }
        was = j;
      }
      if (root.hasAttribute('data-oc-edit-carry')) { clearTimeout(carry); carry = 0; if (!bleedHeld('carry')) holdBleed('carry', 'all'); }
      else if (bleedHeld('carry') && !carry) carry = window.setTimeout(() => { carry = 0; releaseBleed('carry'); }, CARRY_END_MS);
    } catch { /* never breaks the Drawer */ }
  };
  new MutationObserver(watch).observe(root, { attributes: true, attributeFilter: ['data-dr-journey', 'data-oc-editing', 'data-oc-edit-carry'] });
}
