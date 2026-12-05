import { register } from '../../debug/api';
import { holdBleed, releaseBleed } from './bleed';
import { INTENT, intentMark } from '../../debug/intent';
import { MOTION, motionNote } from '../../debug/motionLog';
import { OUTLINE_DEFAULTS, outlineMinMovingOf } from '../../store/slices/settings';

export type OutlineKind = 'switch';

export const OUTLINE: Record<OutlineKind, boolean> = { switch: OUTLINE_DEFAULTS.outlineSwitch };
export const OUTLINE_RULE = { min: OUTLINE_DEFAULTS.outlineMinMoving as number, eps: 0.5 };
const outlineMinOf = outlineMinMovingOf;

type Ch = 'c' | 's' | 'f' | 'g';
type Ease = 'in' | 'out';
type Lane = readonly [delay: number, duration: number, ease: Ease];
export const OL = {
  moveAt: 60,
  minWait: 0.15,
  in: { c: [0, 80, 'in'], s: [0, 70, 'out'], f: [20, 80, 'out'], g: [0, 70, 'in'] } as Record<Ch, Lane>,
  out: { c: [0, 90, 'out'], s: [30, 60, 'in'], f: [0, 60, 'out'], g: [0, 90, 'out'] } as Record<Ch, Lane>,
  land: 1,
  near: 8,
  pre: 0.01,
  flights: 80,
};
const CH: Ch[] = ['c', 's', 'f', 'g'];
const REST: Record<Ch, number> = { c: 1, s: 0, f: 0, g: 1 };
const OUTL: Record<Ch, number> = { c: 0, s: 1, f: 1, g: 0 };
const EASE: Record<Ease, (x: number) => number> = { in: x => x * x, out: x => 1 - (1 - x) * (1 - x) };
/** The same curves as CSS: control points at thirds keep x = t, so these are exactly t² and 1 - (1 - t)². */
export const CSS_EASE: Record<Ease, string> = {
  in: 'cubic-bezier(0.3333, 0, 0.6667, 0.3333)', out: 'cubic-bezier(0.3333, 0.6667, 0.6667, 1)',
};

/** One conversation as the change finds it: drawn now (x0, w0; its form f0 and sidechat split s0), its new target
 *  (x1, w1, f1, s1); `dh`: its frame's height changes (the window's, a resize). `kind`: one coming in or going
 *  (counted; it comes and goes on its presence as today, never in the outline). */
export interface OutlineMover {
  id: string; x0: number; w0: number; x1: number; w1: number;
  f0?: number; f1?: number; s0?: number; s1?: number; dh?: boolean; kind?: 'enter' | 'leave';
}
const FORM_EPS = 0.001;
const moves = (m: OutlineMover) => !!m.kind || !!m.dh
  || Math.abs(m.x0 - m.x1) > OUTLINE_RULE.eps || Math.abs(m.w0 - m.w1) > OUTLINE_RULE.eps
  || Math.abs((m.f0 ?? 0) - (m.f1 ?? 0)) > FORM_EPS || Math.abs((m.s0 ?? 0) - (m.s1 ?? 0)) > FORM_EPS;
/** Goes into the outline: a present column that moves. */
const outlined = (m: OutlineMover) => !m.kind && moves(m);

interface Curve { from: number; to: number; t0: number; delay: number; dur: number; ease: Ease }
interface Col {
  id: string;
  ch: Record<Ch, Curve>;
  anchor: 'left' | 'right';
  anims: Partial<Record<Ch, Animation[]>>;
  /** Its covered parts are hidden now (text, glass), and its text is back in under the prewarm. */
  hideC: boolean;
  hideG: boolean;
  pre: boolean;
}

/** What OutlineLayer.tsx does for the engine: build a column's pieces (measuring its text now), drop them. */
export interface OutlineView {
  build(id: string, anchor: 'left' | 'right'): { s: HTMLElement; f: HTMLElement } | null;
  drop(id: string): void;
}
let view: OutlineView | null = null;
export function setOutlineView(v: OutlineView | null) { view = v; }
let fadeFlights: ((ids: ReadonlySet<string>, ms: number) => void) | null = null;
export function setOutlineFlightFade(fn: typeof fadeFlights) { fadeFlights = fn; }

type Phase = 'rest' | 'enter' | 'move' | 'exit';
let phase: Phase = 'rest';
const cols = new Map<string, Col>();
const pieces = new Map<string, { s: HTMLElement; f: HTMLElement }>();
let inEnd = 0, exitEnd = 0, landed = false, timer = 0, preRaf = 0;
/** The columns left to right (columnMotion's shown order), for the separators. */
let order: string[] = [];
let chain = { on: OUTLINE.switch, min: OUTLINE_RULE.min };
/** The last decision (checks, the motion log): conversations counted, N, the switch, whether it used the outline. */
let last = { k: 0, min: OUTLINE_RULE.min, on: OUTLINE.switch, used: false, inside: false, at: 0, ids: [] as string[] };
/** The ids this sync decided to take into the outline (flights ask before outlineBegin runs). */
let deciding: Set<string> | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const fn of [...listeners]) {
    try { fn(); } catch { /* a view never breaks a motion */ }
  }
};
export function onOutline(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

export function outlineDecide(kind: OutlineKind, movers: readonly OutlineMover[], running: boolean): boolean {
  deciding = null;
  try {
    const inside = phase !== 'rest';
    if (!inside && !running) chain = { on: OUTLINE[kind], min: OUTLINE_RULE.min };
    let k = 0;
    const ids: string[] = [];
    for (const m of movers) { if (moves(m)) k++; if (outlined(m)) ids.push(m.id); }
    const used = inside || (chain.on && k >= Math.max(1, chain.min));
    last = { k, min: chain.min, on: chain.on, used, inside, at: performance.now(), ids };
    if (MOTION.on) {
      motionNote({ k: 'o', at: Math.round(last.at * 100) / 100, n: k, min: chain.min, on: chain.on, used,
        chain: inside ? 1 : 0 });
    }
    if (INTENT.on) {
      intentMark(document.querySelector('.oc-stage-organic'),
        `outline-decide: ${k} moving, N ${chain.min}, ${chain.on ? 'on' : 'off'}, ${used ? 'outline' : 'plain'}`);
    }
    if (used) deciding = new Set(ids);
    return used;
  } catch { return false; }
}

export function outlineFlightsOff(id: string): boolean {
  return !!deciding?.has(id) || (phase !== 'rest' && cols.has(id));
}

const now = () => performance.now();
function cv(c: Col, n: Ch, t: number): number {
  const q = c.ch[n];
  const k = (t - q.t0 - q.delay) / q.dur;
  if (k <= 0) return q.from;
  if (k >= 1) return q.to;
  return q.from + (q.to - q.from) * EASE[q.ease](k);
}
const chEnd = (c: Col) => Math.max(...CH.map(n => c.ch[n].t0 + c.ch[n].delay + c.ch[n].dur));
const fixed = (v: number, t: number): Curve => ({ from: v, to: v, t0: t, delay: 0, dur: 1, ease: 'out' });

// ---- The parts each channel fades ----
const esc = (id: string) => CSS.escape(id);
function partsOf(id: string, n: Ch): Element[] {
  if (typeof document === 'undefined') return [];
  const q = (sel: string) => [...document.querySelectorAll(sel)];
  const p = pieces.get(id);
  switch (n) {
    case 'c': return [...q(`.oc-stage-organic .oc-col-clip[data-col="${esc(id)}"]`),
      ...q(`.oc-stage-organic [data-head-planet="${esc(id)}"] .oc-sats`),
      ...q(`.oc-overlays .oc-cn[data-cn="${esc(id)}"]`)];
    case 'g': return [...q(`.oc-stage-organic .oc-head-capbox > [data-head-cap="${esc(id)}"]`),
      ...q(`.oc-stage-organic [data-bar="${esc(id)}"] > :is(.oc-bar-shape, .oc-bar-shadow, .oc-bar-grip-zone)`)];
    case 's': return p ? [p.s] : [];
    case 'f': return p ? [p.f] : [];
  }
}

/** The parts animated in this episode (outline.css `[data-ol]`: no transition of their own meanwhile). */
const marked = new Set<Element>();
const markPart = (el: Element) => { if (!marked.has(el)) { marked.add(el); el.setAttribute('data-ol', ''); } };

function play(c: Col, n: Ch, t: number) {
  for (const a of c.anims[n] ?? []) { try { a.cancel(); } catch { /* gone */ } }
  const q = c.ch[n], list: Animation[] = [];
  for (const el of partsOf(c.id, n)) {
    markPart(el);
    try {
      const a = el.animate([{ opacity: q.from }, { opacity: q.to }],
        { delay: q.delay, duration: q.dur, easing: CSS_EASE[q.ease], fill: 'both' });
      a.id = 'oc-outline';
      // On the curve's own clock (a phase started by a timer that fired late starts where its curve is by now).
      a.currentTime = Math.max(0, t - q.t0);
      list.push(a);
    } catch { /* an element that cannot animate stays as it is */ }
  }
  c.anims[n] = list;
}

function chSet(c: Col, which: 'in' | 'out', t: number) {
  const spec = which === 'in' ? OL.in : OL.out, to = which === 'in' ? OUTL : REST;
  for (const n of CH) {
    const from = cv(c, n, t), frac = Math.abs(to[n] - from);
    c.ch[n] = { from, to: to[n], t0: t, delay: spec[n][0] * frac, dur: Math.max(1, spec[n][1] * Math.max(frac, 0.25)),
      ease: spec[n][2] };
    play(c, n, t);
  }
}

let sepAnims: Animation[] = [];
function playSeps(t: number) {
  for (const a of sepAnims) { try { a.cancel(); } catch { /* gone */ } }
  sepAnims = [];
  if (typeof document === 'undefined' || !cols.size) return;
  for (const el of document.querySelectorAll<HTMLElement>('.oc-stage-organic .oc-col-sep[data-sep]')) {
    const l = el.dataset.sep!, i = order.indexOf(l), r = i >= 0 ? order[i + 1] : undefined;
    const a = cols.get(l), b = r !== undefined ? cols.get(r) : undefined;
    if (!a && !b) continue;
    const end = Math.max(t + 1, ...[a, b].filter((x): x is Col => !!x).map(chEnd));
    const at = (x: number) => Math.min(a ? cv(a, 'c', x) : 1, b ? cv(b, 'c', x) : 1);
    const frames: Keyframe[] = [];
    const n = Math.max(1, Math.ceil((end - t) / 8));
    for (let k = 0; k <= n; k++) frames.push({ opacity: at(t + ((end - t) * k) / n), offset: k / n });
    markPart(el);
    try {
      const anim = el.animate(frames, { duration: end - t, easing: 'linear', fill: 'both' });
      anim.id = 'oc-outline';
      sepAnims.push(anim);
    } catch { /* idem */ }
  }
}

// ---- Covered parts, not drawn while the outline is whole ----
function hide(c: Col, n: 'c' | 'g', on: boolean) {
  if ((n === 'c' ? c.hideC : c.hideG) === on) return;
  if (n === 'c') c.hideC = on; else c.hideG = on;
  for (const el of partsOf(c.id, n)) {
    if (on) el.setAttribute('data-ol-hide', ''); else el.removeAttribute('data-ol-hide');
  }
}

function later(ms: number, fn: () => void) {
  clearTimeout(timer);
  timer = window.setTimeout(() => { timer = 0; try { fn(); } catch { /* never breaks the app */ } }, Math.max(0, ms));
}

/**
 * The change decided by `outlineDecide` starts (or retargets): returns, per column whose layout waits, how long (ms).
 * Columns already moving inside the outline retarget at once (not in the map). `shown`: the columns left to right.
 */
export function outlineBegin(movers: readonly OutlineMover[], shown: readonly string[]): Map<string, number> {
  const waits = new Map<string, number>();
  const ids = deciding ?? new Set<string>();
  deciding = null;
  try {
    const t = now();
    order = [...shown];
    const wasRest = phase === 'rest', wasExit = phase === 'exit';
    landed = false;
    const joined: Col[] = [];
    const join = (c: Col) => {
      // Waits 60 ms x its text's opacity now (at least 15 %); back from the prewarm or the out, its text is drawn
      // again from here and hidden at the in's end.
      waits.set(c.id, OL.moveAt * Math.max(OL.minWait, cv(c, 'c', t)));
      c.pre = false;
      chSet(c, 'in', t);
      joined.push(c);
    };
    for (const m of movers) {
      if (!outlined(m) || !ids.has(m.id) || cols.has(m.id)) continue;
      const c: Col = { id: m.id, ch: { c: fixed(1, t), s: fixed(0, t), f: fixed(0, t), g: fixed(1, t) },
        anchor: 'left', anims: {}, hideC: false, hideG: false, pre: false };
      c.anchor = Math.abs(m.x1 - m.x0) <= Math.abs(m.x1 + m.w1 - m.x0 - m.w0) ? 'left' : 'right';
      cols.set(m.id, c);
      const p = view?.build(m.id, c.anchor);
      if (p) pieces.set(m.id, p);
      join(c);
    }
    if (wasExit) { for (const c of cols.values()) if (!joined.includes(c)) join(c); }
    // In the motion, a column under the prewarm that moves on: its text is not drawn again until it is near.
    else if (!wasRest) {
      for (const c of cols.values()) {
        if (joined.includes(c) || !c.pre) continue;
        c.pre = false;
        c.ch.c = fixed(0, t);
        play(c, 'c', t);
        hide(c, 'c', true);
      }
    }
    if (!cols.size) { phase = 'rest'; return waits; }
    if (joined.length) fadeFlights?.(new Set(joined.map(c => c.id)), OL.flights);
    inEnd = Math.max(...[...cols.values()].map(chEnd));
    if (joined.length) holdBleed('outline', joined.map(c => c.id));
    if (phase !== 'move' || joined.length) phase = 'enter';
    later(inEnd - t, inDone);
    playSeps(t);
    mark();
    notify();
  } catch { /* never breaks a motion */ }
  return waits;
}

/** The in has ended for every column (the latest to join): their covered parts go; the out starts if landed. */
function inDone() {
  if (phase !== 'enter' && phase !== 'move') return;
  const t = now();
  if (t < inEnd - 1) { later(inEnd - t, inDone); return; }
  phase = 'move';
  for (const c of cols.values()) {
    if (!c.pre && cv(c, 'c', t) <= 0) hide(c, 'c', true);
    if (cv(c, 'g', t) <= 0) hide(c, 'g', true);
  }
  if (landed) startExit();
  else mark();
}

/** The columns in the outline that are moving and have not landed (columnMotion checks the landing each frame); none
 *  while a window drag holds the outline (it lands when the drag ends). */
export function outlineMoving(): ReadonlySet<string> | null {
  return (phase === 'enter' || phase === 'move') && !landed && !dragHold ? new Set(cols.keys()) : null;
}

let dragHold = false;
export function outlineDrag(on: boolean) { dragHold = on; }
export const outlineHas = (id: string) => phase !== 'rest' && cols.has(id);
const released = new Set<() => void>();
/** The window's drag has ended (the mouse went up): Electron main's `resized` (preload `ocShell.onResized`). */
export function onWindowReleased(fn: () => void): () => void {
  released.add(fn);
  return () => { released.delete(fn); };
}
const release = () => { for (const fn of [...released]) { try { fn(); } catch { /* never breaks the app */ } } };
if (typeof window !== 'undefined') {
  try {
    (window as Window & { ocShell?: { onResized?: (fn: () => void) => void } }).ocShell?.onResized?.(release);
  } catch { /* not Electron */ }
}

export function outlineNear() {
  if ((phase !== 'enter' && phase !== 'move') || landed || preRaf) return;
  const t = now();
  const todo = [...cols.values()].filter(c => !c.pre && c.hideC && cv(c, 'c', t) <= 0);
  if (!todo.length) return;
  const step = () => {
    preRaf = 0;
    if ((phase !== 'enter' && phase !== 'move') || landed) return;
    const c = todo.shift();
    if (!c) return;
    if (!c.pre && c.hideC) {
      c.pre = true;
      c.ch.c = fixed(OL.pre, now());
      play(c, 'c', now());
      // Only the clip comes back (the satellites and plates with the out): their glass and backdrops stay undrawn.
      for (const el of partsOf(c.id, 'c')) if (el.classList.contains('oc-col-clip')) el.removeAttribute('data-ol-hide');
    }
    if (todo.length) preRaf = requestAnimationFrame(step);
  };
  preRaf = requestAnimationFrame(step);
}

/** The change has landed (columnMotion: the truncated landing, or the springs at rest): the out starts now, or when
 *  the in ends. Idempotent. */
export function outlineLanded() {
  try {
    if ((phase !== 'enter' && phase !== 'move') || landed || dragHold) return;
    landed = true;
    if (now() >= inEnd - 1) startExit();
    else mark();
  } catch { /* never breaks a motion */ }
}

function startExit() {
  const t = now();
  if (preRaf) { cancelAnimationFrame(preRaf); preRaf = 0; }
  phase = 'exit';
  for (const c of cols.values()) {
    hide(c, 'c', false);
    hide(c, 'g', false);
    chSet(c, 'out', t);
  }
  exitEnd = Math.max(t, ...[...cols.values()].map(chEnd));
  playSeps(t);
  later(exitEnd - t, finish);
  mark();
}

/** The out has ended: everything as it was, the outline's pieces gone, the bleed's hold released (bleed.ts waits). */
function finish() {
  if (phase !== 'exit') return;
  phase = 'rest';
  clearTimeout(timer); timer = 0;
  for (const c of cols.values()) {
    for (const n of CH) for (const a of c.anims[n] ?? []) { try { a.cancel(); } catch { /* gone */ } }
    hide(c, 'c', false); hide(c, 'g', false);
    view?.drop(c.id);
  }
  for (const a of sepAnims) { try { a.cancel(); } catch { /* gone */ } }
  sepAnims = [];
  for (const el of marked) el.removeAttribute('data-ol');
  marked.clear();
  cols.clear();
  pieces.clear();
  mark();
  releaseBleed('outline');
  notify();
}

/** The outline's state of column `id` now (OutlineLayer, checks): its channels, its anchor. */
export function outlineCol(id: string):
  { c: number; s: number; f: number; g: number; anchor: 'left' | 'right' } | null {
  const c = cols.get(id);
  if (!c) return null;
  const t = now();
  return { c: cv(c, 'c', t), s: cv(c, 's', t), f: cv(c, 'f', t), g: cv(c, 'g', t), anchor: c.anchor };
}
export const outlineCols = (): string[] => [...cols.keys()];
export const outlineMounted = () => OUTLINE.switch || phase !== 'rest';

let markedPhase = '';
/** `<html data-outline-phase>`: "in" during the in, "on" while moving, "out" during the out, absent at rest (the
 *  director's measure.mjs stamps outline-in / outline-out segments from it). */
function mark() {
  if (typeof document === 'undefined') return;
  const ph = phase === 'enter' ? 'in' : phase === 'move' ? 'on' : phase === 'exit' ? 'out' : '';
  if (ph === markedPhase) return;
  markedPhase = ph;
  const root = document.documentElement;
  if (ph) root.dataset.outlinePhase = ph; else delete root.dataset.outlinePhase;
  if (INTENT.on && ph) {
    intentMark(document.querySelector('.oc-stage-organic'), `outline-${ph}: ${[...cols.keys()].join(' ')}`);
  }
}

const byParam = { switch: false, min: false };
export function setOutline(patch: { switch?: boolean; min?: number }) {
  if (typeof patch.switch === 'boolean') OUTLINE.switch = patch.switch;
  if (patch.min !== undefined) OUTLINE_RULE.min = outlineMinOf(patch.min, OUTLINE_RULE.min);
  notify();
  return { ...OUTLINE, min: OUTLINE_RULE.min };
}
/** settings.outlineSwitch / outlineMinMoving in effect (columnMotion binds the store, settings.ts outlineSettingsOf):
 *  followed unless a parameter fixed them. */
export function outlineSetting(on: boolean, min: number) {
  if (OUTLINE.switch === on && OUTLINE_RULE.min === min) return;
  setOutline({ ...(byParam.switch ? {} : { switch: on }), ...(byParam.min ? {} : { min }) });
}
// `?outline=switch[,min=N]` / `?outline=off`, `?outline-min=N` (electron/main.cjs passes --outline=… / OC_OUTLINE=…
// and --outline-min=… / OC_OUTLINE_MIN=… as these): measurements and checks; that run follows them, not the settings.
if (typeof location !== 'undefined') {
  try {
    const q = new URLSearchParams(location.search);
    const ol = q.get('outline');
    if (ol) {
      byParam.switch = true;
      const on = ol.split(',').map(s => s.trim());
      OUTLINE.switch = on.includes('switch') || on.includes('all') || on.includes('on');
      const m = on.find(s => s.startsWith('min='));
      if (m) { byParam.min = true; OUTLINE_RULE.min = outlineMinOf(m.slice(4)); }
    }
    const min = q.get('outline-min');
    if (min) { byParam.min = true; OUTLINE_RULE.min = outlineMinOf(min); }
  } catch { /* never breaks the app */ }
}

// Checks and measurements (rule 12: never throws).
register('outline.set', (patch?: unknown) => {
  const p = patch && typeof patch === 'object' ? patch as { switch?: boolean; min?: number } : {};
  if (typeof p.switch === 'boolean') byParam.switch = true;
  if (p.min !== undefined) byParam.min = true;
  return setOutline(p);
});
// Checks: what Electron's `resized` does (the offscreen checks resize the window with no mouse to let go of).
register('outline.released', () => { release(); return true; });
register('outline.state', () => {
  const t = now();
  return {
    switches: { ...OUTLINE }, min: OUTLINE_RULE.min, chain: { ...chain }, phase, landed, drag: dragHold,
    last: { ...last },
    cols: Object.fromEntries([...cols].map(([id, c]) => [id, { c: cv(c, 'c', t), s: cv(c, 's', t), f: cv(c, 'f', t),
      g: cv(c, 'g', t), anchor: c.anchor, hideC: c.hideC, hideG: c.hideG, pre: c.pre }])),
    inEnd: inEnd ? inEnd - t : null, exitEnd: exitEnd ? exitEnd - t : null,
    timer: timer !== 0, raf: preRaf !== 0,
    anims: [...cols.values()].reduce((s, c) => s + CH.reduce((x, n) => x + (c.anims[n]?.length ?? 0), 0), 0)
      + sepAnims.length,
    hidden: typeof document === 'undefined' ? 0 : document.querySelectorAll('[data-ol-hide]').length,
    pieces: typeof document === 'undefined' ? 0 : document.querySelectorAll('.oc-ol-col').length,
  };
});
