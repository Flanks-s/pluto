import { register } from './api';
import { JANK, JANK_AT, jankBusy, jankProbe, jankTouch, setJank } from './jank';
import type { ColumnLive } from '../organic/layout/columnMotion';
import type { ConvId } from '../store/types';

export const MOTION = { on: false };
export const MOTION_TAG = 'oc-motion:';

type Rec = Record<string, unknown> & { k: string; at: number };
type Rect = { x: number; y: number; w: number; h: number };
type Entries = ReadonlyMap<ConvId, { live: ColumnLive }>;

const MAX = 20000;
let buf: Rec[] = [];
let marks: { n: string; t: number }[] = [];
let po: PerformanceObserver | null = null;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

function emit(rec: Rec) {
  try {
    if (buf.length >= MAX) buf.splice(0, buf.length - MAX + 1);
    buf.push(rec);
    console.timeStamp(MOTION_TAG + JSON.stringify(rec));
  } catch { /* never breaks the app */ }
}

// ---- geometry: how far a column's drawn parts are apart between two states (CSS px) ----
const edges = (a: Rect, b: Rect) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y),
  Math.abs(a.x + a.w - b.x - b.w), Math.abs(a.y + a.h - b.y - b.h));
const origin = (a: Rect, b: Rect) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** The title capsule is drawn at its title's width, centred: its centre and top, not the widest box it may get. */
const centre = (a: Rect, b: Rect) => Math.max(Math.abs(a.x + a.w / 2 - b.x - b.w / 2), Math.abs(a.y - b.y));
function dist(a: ColumnLive, b: ColumnLive): number {
  let d = Math.max(edges(a.frame, b.frame), edges(a.bar, b.bar), centre(a.title, b.title),
    origin(a.fullBody, b.fullBody), origin(a.briefBody, b.briefBody),
    Math.abs(a.orb.cx - b.orb.cx), Math.abs(a.orb.cy - b.orb.cy), Math.abs(a.orb.d - b.orb.d) / 2);
  if (a.separator && b.separator) d = Math.max(d, Math.abs(a.separator.x - b.separator.x));
  return Number.isFinite(d) ? d : 0;
}

// ---- one motion (start .. landing) ----
interface Run {
  /** Frames so far, and moving ones (step > 0). */
  n: number;
  moving: number;
  /** Each column's state at the last frame, and as last written to the page. */
  prev: Map<ConvId, ColumnLive>;
  written: Map<ConvId, ColumnLive>;
  /** Spring ms since the last frame that wrote (flight pieces move by that much when they are drawn again). */
  sinceWrite: number;
  /** Flight pieces' planned speed (device px per spring-ms), from the last frame that drew them. */
  fv: number;
  /** The last frame's planned change (device px): jank=skip skips only mid-motion. */
  lastP: number;
  held: boolean;
}
let run: Run | null = null;
let inFrame = false;
let pieceMax = 0;
let frameT = 0;
let frameDt = 0;
let tag = '';

function snapshot(entries: Entries): Map<ConvId, ColumnLive> {
  const m = new Map<ConvId, ColumnLive>();
  for (const [id, e] of entries) m.set(id, e.live);
  return m;
}
function fresh(entries: Entries): Run {
  const prev = snapshot(entries);
  return { n: 0, moving: 0, prev, written: new Map(prev), sinceWrite: 0, fv: 0, lastP: 0, held: false };
}

/** columnMotion.start(): a motion starts (the springs have their new targets; nothing has stepped yet). */
export function motionStart(entries: Entries, holdLeft: number) {
  if (!MOTION.on) return;
  try {
    run = fresh(entries);
    emit({ k: 's', at: r2(performance.now()), h: r2(Math.max(0, holdLeft) * 1000), dpr: devicePixelRatio || 1,
      j: JANK.mode });
    if (JANK.mode === 'comp') jankProbe(r => emit(r as Rec));
  } catch { /* idem */ }
}

/** S0401-08: a record of another module's (outline mode's decision, {k:'o'}); nothing when the log is off. */
export function motionNote(rec: Rec) {
  if (MOTION.on) emit(rec);
}

/** What a frame hook returns: whether this frame writes, a designed hold to add now (s), and the hook to call after. */
export interface MotionFrame {
  write: boolean;
  hold: number;
  done: (entries: Entries, step: number, holdLeft: number, moving: boolean) => void;
}
const FRAME: MotionFrame = { write: true, hold: 0, done: motionDone };

/** columnMotion.frame(), before the springs step: `t` the rAF timestamp, `dt` its frame time (s). With a jank mode on,
 *  it may ask this frame not to write (skip) or to add a designed hold (hold). */
export function motionFrame(t: number, dt: number): MotionFrame {
  FRAME.write = true;
  FRAME.hold = 0;
  tag = '';
  inFrame = true;
  pieceMax = 0;
  frameT = t;
  frameDt = dt;
  try {
    const r = run;
    if (r && JANK.mode === 'skip') {
      jankTouch();
      // Mid-motion only: the motion's last frames always write, so it lands where it should.
      if (r.n % 2 === 1 && r.lastP > 1) { FRAME.write = false; tag = 'skip'; }
    } else if (r && JANK.mode === 'hold' && !r.held && r.n === JANK_AT.holdFrame) {
      r.held = true;
      FRAME.hold = JANK_AT.holdS;
      tag = 'hold';
    }
  } catch { FRAME.write = true; FRAME.hold = 0; }
  return FRAME;
}

function motionDone(entries: Entries, step: number, holdLeft: number, moving: boolean) {
  inFrame = false;
  try {
    const r = run ?? (run = fresh(entries));
    const dpr = devicePixelRatio || 1;
    let p = 0, m = 0;
    for (const [id, e] of entries) {
      const now = e.live;
      const before = r.prev.get(id);
      if (before) p = Math.max(p, dist(before, now));
      r.prev.set(id, now);
      if (FRAME.write) {
        const w = r.written.get(id);
        if (w) m = Math.max(m, dist(w, now));
        r.written.set(id, now);
      }
    }
    if (r.prev.size > entries.size) {
      for (const id of [...r.prev.keys()]) if (!entries.has(id)) { r.prev.delete(id); r.written.delete(id); }
    }
    const sMs = Math.max(0, step) * 1000;
    r.sinceWrite += sMs;
    const fl = pieceMax * dpr;
    if (FRAME.write) {
      if (r.sinceWrite > 0) r.fv = fl / r.sinceWrite;
      r.sinceWrite = 0;
    }
    p *= dpr;
    m *= dpr;
    r.lastP = p;
    let busy = 0;
    if (sMs > 0) {
      r.moving++;
      if (JANK.mode === 'busy' && r.moving % JANK_AT.busyEvery === 0) { tag = 'busy'; busy = JANK_AT.busyMs; }
    }
    if (JANK.mode === 'comp' && r.n === JANK_AT.blockFrame) { tag = 'block'; busy = JANK_AT.blockMs; }
    const rec: Rec = { k: 'f', n: r.n, t: r2(frameT), at: r2(performance.now()), dt: r2(frameDt * 1000), s: r2(sMs),
      h: r2(Math.max(0, holdLeft) * 1000), p: r2(p), m: r2(m), w: FRAME.write ? 1 : 0, fl: r2(fl), fv: r4(r.fv) };
    if (tag) rec.j = tag;
    if (busy) rec.ms = busy;
    emit(rec);
    r.n++;
    if (busy) jankBusy(busy);
    if (!moving && holdLeft <= 0) {
      emit({ k: 'e', at: r2(performance.now()), n: r.n });
      run = null;
    }
  } catch { /* idem */ }
}

// ---- brief pages: watched, not hooked ----
// A brief's lines move on the sheet's own rAF springs (src/transcript/lyricSheet.ts apply(): `translate3d(0,<y>px,0)`
// on each `.oc-bw` block), outside this lane's files. With the log on, a MutationObserver sees those writes (a
// microtask after the sheet's rAF callback: still that frame, before its Commit) and records per frame that moved a
// line a frame record of source 'lyrics': p = m = the largest move (device px), s = frame time since the last such
// frame (at most 1/30 s, as the sheet steps), w = 1. Its plan is what it wrote (no record when the sheet did not run;
// the last record's rate stands). A new motion ('s') starts after 120 ms without a moved line. Lines placed outside a
// frame (a React commit) are recorded the same way.
let mo: MutationObserver | null = null;
let lineY = new WeakMap<Element, number>();
const lyr = { n: 0, lastT: -1, lastAt: -1e9 };
const LINE_Y = /translate3d\(\s*0(?:px)?\s*,\s*(-?[\d.]+)px/;

function lyricFrame(list: MutationRecord[]) {
  try {
    let d = 0;
    for (const r of list) {
      const el = r.target as HTMLElement;
      if (!el.classList || !el.classList.contains('oc-bw')) continue;
      const m = LINE_Y.exec(el.style.transform);
      if (!m) continue;
      const y = Number(m[1]);
      const was = lineY.get(el);
      lineY.set(el, y);
      if (was !== undefined) d = Math.max(d, Math.abs(y - was));
    }
    if (!(d > 0)) return;
    const at = performance.now();
    const tl = Number(document.timeline?.currentTime);
    const t = Number.isFinite(tl) ? tl : at;
    const dpr = devicePixelRatio || 1;
    if (at - lyr.lastAt > 120) {
      lyr.n = 0;
      lyr.lastT = -1;
      emit({ k: 's', src: 'lyrics', at: r2(at), h: 0, dpr, j: JANK.mode });
    }
    const dt = lyr.lastT >= 0 && t > lyr.lastT ? t - lyr.lastT : 1000 / 60;
    emit({ k: 'f', src: 'lyrics', n: lyr.n++, t: r2(t), at: r2(at), dt: r2(dt), s: r2(Math.min(1000 / 30, dt)), h: 0,
      p: r2(d * dpr), m: r2(d * dpr), w: 1, fl: 0, fv: 0 });
    lyr.lastT = t;
    lyr.lastAt = at;
  } catch { /* idem */ }
}

function watchLyrics(on: boolean) {
  try {
    if (!on) { mo?.disconnect(); mo = null; lineY = new WeakMap(); return; }
    if (mo || typeof MutationObserver !== 'function') return;
    mo = new MutationObserver(lyricFrame);
    mo.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['style'] });
  } catch { /* idem */ }
}

/** flights.ts moveCarrier: a flight piece drawn `step` CSS px from where it was last drawn. */
export function motionPiece(step: number) {
  if (inFrame && step > pieceMax && Number.isFinite(step)) pieceMax = step;
}

/** Turns the log on or off; returns whether it is on. */
export function setMotion(on: boolean): boolean {
  if (on === MOTION.on) return on;
  MOTION.on = on;
  run = null;
  watchLyrics(on);
  try {
    if (on && typeof PerformanceObserver === 'function') {
      po = new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          if (e.name.startsWith('perf:')) marks.push({ n: e.name, t: r2(e.startTime) });
        }
        if (marks.length > 4000) marks.splice(0, marks.length - 4000);
      });
      po.observe({ type: 'mark' });
    } else { po?.disconnect(); po = null; }
  } catch { /* idem */ }
  return MOTION.on;
}

/** Everything recorded since the last drain (and clears it). */
function drain() {
  const out = { meta: { dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, origin: performance.timeOrigin,
    now: performance.now(), jank: JANK.mode }, marks, records: buf };
  buf = [];
  marks = [];
  return out;
}

declare global {
  interface Window {
    __ocMotion?: {
      on: (v?: boolean) => boolean; drain: typeof drain; size: () => number; jank: (m?: unknown) => string;
    };
  }
}
function expose() {
  try {
    window.__ocMotion = {
      on: v => (typeof v === 'boolean' ? setMotion(v) : MOTION.on), drain, size: () => buf.length,
      jank: m => (m === undefined ? JANK.mode : setJank(m)),
    };
  } catch { /* idem */ }
}
if (typeof window !== 'undefined' && typeof location !== 'undefined') {
  try {
    register('motion.on', (v?: unknown) => { expose(); return setMotion(v !== false); });
    register('motion.drain', () => drain());
    register('motion.jank', (m?: unknown) => { expose(); setMotion(true); return setJank(m); });
    const q = new URLSearchParams(location.search);
    const j = q.get('jank');
    if (q.get('motion') === '1' || (j && j !== 'none')) { expose(); setMotion(true); if (j) setJank(j); }
  } catch { /* idem */ }
}
