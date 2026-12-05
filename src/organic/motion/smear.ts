// The motion blur engine (S0102-05, W6-06). Owner: L1.
//
// One exposure model for everything that moves on the screen in a motion of the columns: each element is treated by
// its OWN per-frame step (px a frame), gated from 4 to 10 px a frame (Exposure.swift: 1.08 -> 2.7 mm at 0.27 mm a px),
// so a slow tail is sharp and a fast step is smeared. The user's rule (10-28, memory 60hz-motion-direction):
// "Glyphs use time accumulation ... gated from 4 to 10 pt per frame ... Solid shapes (orb, planets, capsules, dots,
// glass) use stretch and deformation", and speed-gated blur "must still never hide dropped, duplicate or uneven
// frames" (so columnMotion never steps more than 1.5 frames at once). OC Main and OC Design 261201 confirmed it for
// the WebUI on 12-01 (option A).
//
// Elements say what they are with one attribute, `data-smear`:
//   "ink"   glyphs and line art (text, icons, marks, separators): a gaussian along the motion, as long as the step
//           (sigma = length / sqrt 12, the box it sweeps), drawn half a step back. Never stretched on its own.
//   "solid" glass, planets, plates, pills, covers, thumbnails, card and table backgrounds: stretched along the motion
//           to cover the length it sweeps, its trailing edge drawn back; never blurred by this engine.
//   "none"  moves only (no blur, no stretch): e.g. a scroll-edge (progressive blur) layer of a column.
// Untagged elements take what their nearest tagged ancestor gets. Tags nest as the CSS does: an ink element's filter
// reaches everything inside it, so tag the smallest container that is all ink; a solid inside an ink container also
// smears with it. Ink inside a solid is never meant to be stretched (the rule: stretching text only distorts its
// outline). Where the glass can stretch while its words stand still, the owner gives the words the inverse (DockBars:
// a bar's glass stretches on a window resize while "Reply…" stays put). Where glass and words move as one (a header
// capsule, an L4 island: at most ~1.07x), the words are stretched with the glass and smeared on top, so no sharp
// stretched outline shows. A later lane adds an element by tagging it; nothing else changes.
//
// A mover is one thing that follows one spring (a column's body, its header planet, its capsule, its bar's two ends,
// a separator). Its applier calls `move()` once a frame with its position and `apply()` on its root: ink under the
// root reads the mover's filter from CSS variables while the root carries `.oc-smearing`; layout-positioned solids
// under it get the individual `scale` / `translate` properties (their size read once as the motion starts, never in a
// frame after a write); an element the applier positions by `transform` appends `stretch()` to its own transform.
// At rest nothing is written and no filter is left on anything (ARCHITECTURE rule 8). S0401 B1: the two variables
// (constant for a mover: its filters' ids) are written once, when the mover first meets its root (usually as the
// root mounts), and stay until the mover leaves it; a motion only adds and removes the class. The variables inherit,
// so writing them restyled every element under the root (a whole column body) at the start and end of each smear;
// the class only restyles the tagged elements its selectors match. Nothing reads them without the class.
//
// How to tag a new element (lanes adding to a column):
//   1. Inside a column's body (transcript, brief), header capsule, Dock bar, sub-agent constellation or an L4 island,
//      put `data-smear="ink" | "solid" | "none"` on the element in its JSX. Nothing else: the column's movers find it
//      when a motion starts (ColumnsLayer body / capsule, DockBars, Constellation, NotifyController).
//   2. Ink is drawn with `filter` (from .oc-smearing CSS): tag an element whose own `filter` is not written inline or
//      animated (motion's initial / animate, a fade's blur), or tag a child of it; an inline filter wins and the
//      element stays sharp. Tag the smallest container that is all ink (one filter for a paragraph, not one per span).
//   3. A solid laid out by CSS gets the individual `scale` / `translate` properties (sized once as the motion starts),
//      which compose with its own `transform`. A solid placed by its own per-frame transform (a planet, a capsule)
//      appends `smearOf(key).stretch(w, h, k)` to that transform instead and carries `data-smear-own`.
//   4. Something that moves on its own clock, outside these (a flight of its own): give it a mover,
//      `const m = smearOf(key); m.move(x, y, frame)` once a frame (frame = columnMotion.frameNo, or frameKey() in a
//      rAF of your own), then `m.apply(root)` for tagged children and / or `m.stretch(...)` for itself;
//      `dropSmear(key)` when it is gone.
import { smoothstep } from '../layout/spring';
import './smear.css';
import { INTENT, intentMark } from '../../debug/intent';
import { ABLATE } from '../../debug/ablateFlags';

/** px a frame where the smear starts and where it is whole (Exposure.swift onsetMM 1.08 / fullMM 2.7, 0.27 mm a px). */
export const SMEAR = { onset: 4, full: 10 } as const;
/** Below this the smear is gone (sub-pixel; Exposure.swift lets it shrink to nothing with the gate). */
const MIN = 0.5;
/** A solid stretches at most this much along its step. A planet swapped between the Dock and a header (35 px a frame,
 *  ~35 px wide in flight) drew as an egg twice its height uncapped (S0102-05 swap f010-f014); game-style stretch
 *  reads as speed up to about here and as a different shape past it. */
export const MAX_STRETCH = 1.4;
const stretchOf = (L: number, size: number) => Math.min(MAX_STRETCH, 1 + L / Math.max(1, size));

/** The exposure of one per-frame step: how far the gate is open and how long the smear is (px). */
export function exposureOf(step: number): { gate: number; length: number } {
  const gate = smoothstep(SMEAR.onset, SMEAR.full, step);
  return { gate, length: step * gate };
}

const SVGNS = 'http://www.w3.org/2000/svg';
let defs: SVGDefsElement | null = null;
function defsRoot(): SVGDefsElement | null {
  if (defs?.isConnected) return defs;
  if (typeof document === 'undefined' || !document.body) return null;
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'oc-smear-defs');
  svg.setAttribute('aria-hidden', 'true');
  defs = document.createElementNS(SVGNS, 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return defs;
}

let serial = 0;
/** One gaussian (and its half-step offset) that a mover's ink shares. */
function makeFilter(offset: boolean) {
  const id = `oc-smear-${++serial}`;
  const filter = document.createElementNS(SVGNS, 'filter');
  filter.id = id;
  // Wide enough for any step on a small element ("Done" is ~30 px wide); Skia only draws what the blur reaches.
  for (const [k, v] of [['x', '-300%'], ['y', '-300%'], ['width', '700%'], ['height', '700%'],
    ['color-interpolation-filters', 'sRGB']]) filter.setAttribute(k, v);
  const blur = document.createElementNS(SVGNS, 'feGaussianBlur');
  blur.setAttribute('stdDeviation', '0 0');
  filter.appendChild(blur);
  let shift: SVGFEOffsetElement | null = null;
  if (offset) {
    shift = document.createElementNS(SVGNS, 'feOffset');
    shift.setAttribute('dx', '0');
    shift.setAttribute('dy', '0');
    filter.appendChild(shift);
  }
  defsRoot()?.appendChild(filter);
  return { id, filter, blur, shift };
}

type Solid = { el: HTMLElement; w: number; h: number };

/** One mover. `frame` is the motion's frame number: a second call in the same frame keeps that frame's exposure. */
export class Smear {
  private x = NaN;
  private y = NaN;
  private px = NaN;
  private py = NaN;
  private frame = -1;
  /** This frame's smear: its length (px) and direction (unit vector). */
  length = 0;
  dx = 0;
  dy = 0;
  private ink: ReturnType<typeof makeFilter> | null = null;
  private inner: ReturnType<typeof makeFilter> | null = null;
  private root: HTMLElement | null = null;
  private solids: Solid[] | null = null;

  /** The mover is at (x, y) in frame `frame` (columnMotion.frameNo). Returns this frame's smear length. */
  move(x: number, y: number, frame: number): number {
    if (frame !== this.frame) {
      this.frame = frame;
      this.px = this.x;
      this.py = this.y;
    }
    this.x = x;
    this.y = y;
    const sx = x - this.px, sy = y - this.py;
    const step = Number.isFinite(sx) && Number.isFinite(sy) ? Math.hypot(sx, sy) : 0;
    const { length } = exposureOf(step);
    this.length = length > MIN ? length : 0;
    this.dx = step > 0 ? sx / step : 0;
    this.dy = step > 0 ? sy / step : 0;
    return this.length;
  }

  /** Forget the last position (a column that remounts, or a jump that is not motion). */
  reset() {
    this.x = this.y = this.px = this.py = NaN;
    this.length = 0;
  }

  /** The transform a solid positioned by its own transform appends (local space): it stretches along the motion to
   *  cover the length it swept, its trailing edge drawn back. `w`, `h`: its size on screen; `k`: the scale its
   *  transform has already applied (the shift is local); `cx`, `cy`: its centre in local px when its
   *  transform-origin is not its centre (0, 0 when it is). */
  stretch(w: number, h: number, k = 1, cx = 0, cy = 0): string {
    if (!this.length || w <= 0 || h <= 0) return '';
    const L = this.length;
    const along = Math.abs(this.dx) * w + Math.abs(this.dy) * h;
    const s = stretchOf(L, along);
    const deg = (Math.atan2(this.dy, this.dx) * 180) / Math.PI;
    // Drawn back by half the length the stretch covers (all of L, or what the cap leaves).
    const back = -((s - 1) * along) / 2 / k;
    const turn = Math.abs(this.dy) > 1e-3 ? [` rotate(${deg.toFixed(2)}deg)`, ` rotate(${(-deg).toFixed(2)}deg)`] : ['', ''];
    const [c0, c1] = cx || cy ? [` translate(${cx}px,${cy}px)`, ` translate(${-cx}px,${-cy}px)`] : ['', ''];
    return `${c0} translate(${(this.dx * back).toFixed(2)}px,${(this.dy * back).toFixed(2)}px)${turn[0]} scale(${s.toFixed(4)},1)${turn[1]}${c1}`;
  }

  /** Writes this frame's smear on `root`: its ink smears, its layout-positioned solids stretch. Call after `move`. */
  apply(root: HTMLElement | null) {
    if (root !== this.root) this.bind(root);
    if (!root) return;
    if (!this.length || ABLATE.flights) { this.rest(); return; }
    this.update();
    const L = this.length;
    if (INTENT.on) intentMark(root, `smear: ${L.toFixed(1)} px`);
    if (!root.classList.contains('oc-smearing')) {
      root.classList.add('oc-smearing');
      // The solids' sizes, read once as the smear starts, at the start of the next frame (before any of its writes):
      // read here, after this frame's writes, they forced a layout of the page in the switch's first frames
      // (S0201-02, W7-01: 3-8 ms). They stretch from that frame on.
      this.solids = [];
      requestAnimationFrame(() => {
        if (this.root !== root || !root.classList.contains('oc-smearing')) return;
        this.solids = [...root.querySelectorAll<HTMLElement>('[data-smear="solid"]')]
          .filter(el => el.dataset.smearOwn === undefined)
          .map(el => ({ el, w: el.offsetWidth, h: el.offsetHeight }));
      });
    }
    for (const s of this.solids ?? []) {
      if (!s.w || !s.h) continue;
      const sx = stretchOf(L * Math.abs(this.dx), s.w), sy = stretchOf(L * Math.abs(this.dy), s.h);
      s.el.style.scale = `${sx.toFixed(4)} ${sy.toFixed(4)}`;
      s.el.style.translate = `${(-Math.sign(this.dx) * (sx - 1) * s.w / 2).toFixed(2)}px ${(-Math.sign(this.dy) * (sy - 1) * s.h / 2).toFixed(2)}px`;
    }
  }

  /** This frame's gaussian on the shared filters. */
  private update() {
    this.ink ??= makeFilter(true);
    this.inner ??= makeFilter(false);
    const L = this.length;
    const sd = `${(L * Math.abs(this.dx) / Math.sqrt(12)).toFixed(2)} ${(L * Math.abs(this.dy) / Math.sqrt(12)).toFixed(2)}`;
    this.ink.blur.setAttribute('stdDeviation', sd);
    this.ink.shift?.setAttribute('dx', (-this.dx * L / 2).toFixed(2));
    this.ink.shift?.setAttribute('dy', (-this.dy * L / 2).toFixed(2));
    this.inner.blur.setAttribute('stdDeviation', sd);
  }

  /** For ink whose owner writes its own `filter` (it composes this with its own): this frame's smear as a filter
   *  function, '' when still. `inner`: inside a solid that is already drawn back by its stretch (no offset). */
  inkFilter(inner = false): string {
    if (!this.length) return '';
    this.update();
    return `url(#${(inner ? this.inner : this.ink)!.id})`;
  }

  /** Leaves the old root (no class, no variables, no stretch left on it) and writes the variables on the new one, once:
   *  they name this mover's filters, which never change while it lives (S0401 B1). */
  private bind(root: HTMLElement | null) {
    this.clear();
    this.root = root;
    if (!root) return;
    this.ink ??= makeFilter(true);
    this.inner ??= makeFilter(false);
    root.style.setProperty('--oc-smear', `url(#${this.ink.id})`);
    root.style.setProperty('--oc-smear-in', `url(#${this.inner.id})`);
  }

  /** Back to rest on the root: no class, no stretch left; the inert variables stay (read only under the class). */
  private rest() {
    // Only when it is there: classList.remove() rewrites the class attribute even when the class is absent.
    if (this.root?.classList.contains('oc-smearing')) this.root.classList.remove('oc-smearing');
    for (const s of this.solids ?? []) { s.el.style.scale = ''; s.el.style.translate = ''; }
    this.solids = null;
  }

  /** Off the root: no class, no variables, no stretch left behind (the next `apply` binds its root again). */
  clear() {
    this.rest();
    this.root?.style.removeProperty('--oc-smear');
    this.root?.style.removeProperty('--oc-smear-in');
    this.root = null;
  }

  /** The mover is gone: its filters too. */
  dispose() {
    this.clear();
    this.ink?.filter.remove();
    this.inner?.filter.remove();
    this.ink = this.inner = null;
  }
}

/** The current frame, for a mover outside columnMotion's frames (its rAF time: the same for every callback of a frame). */
export const frameKey = () => (typeof document !== 'undefined' ? Number(document.timeline?.currentTime ?? 0) : 0);

/** Movers by key (`<conversation>:<part>`), made on first use. */
const movers = new Map<string, Smear>();
export function smearOf(key: string): Smear {
  let m = movers.get(key);
  if (!m) { m = new Smear(); movers.set(key, m); }
  return m;
}
/** H08-02: whether any mover still draws a smear (its last frame's step was long enough). */
export function smearDrawn(): boolean {
  for (const m of movers.values()) if (m.length) return true;
  return false;
}
export function dropSmear(key: string) {
  movers.get(key)?.dispose();
  movers.delete(key);
}
