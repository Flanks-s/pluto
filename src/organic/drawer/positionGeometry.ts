import type { ArrangementDraft } from './arrangement';
import { tunedMetrics, type OrganicMetrics } from '../layout/geometry';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** The list column's width and its narrowest (principle 5, step 1), the stage's floor. */
export const CW0 = 290, CW_MIN = 230, FLOOR = 0.6;
/** The tips band's height (board TIPS0) and the orbit band's, from the window's foot (BAND_H). */
export const TIPS_H = 64, BAND_H = 148;
/** The four gaps (board GAPS0; the user looked at them on the board and kept them). */
export const GAPS = { ds: 24, ts: 16, so: 16, rm: 24 } as const;
/** The sun's x (GravityWell, fixed; contract SUN_X) and the bottom row's centre line (ROW = H − 56). */
export const SUN_X = 262;
export const rowOf = (H: number) => H - 56;
/** Column planets sit one row up (board RAISED = ROW − 66). */
export const RAISE = 66;
export const CLEAR = 44, PITCH = 50;
/** W6-24 r3: Auto's maximum = ⌊(W − 430) / 250⌋ in 1–10 (window points); 1180 / 1296 → 3, 1440 → 4, 1840 / 1920 → 5,
 *  2240 → 7, 2560 → 8, ≥ 2930 → 10. Never more than the chats in Organic (the caller caps that). */
export const AUTO_BASE = 430, AUTO_PER = 250, AUTO_CAP = 10;
export function maxCols(W: number): number { return clamp(Math.floor((W - AUTO_BASE) / AUTO_PER), 1, AUTO_CAP); }
/** The first (full) bubble's share of the bottom row for k columns (board FULLF). */
export const FULLF: Record<number, number> = { 1: 1, 2: 0.56, 3: 0.46, 4: 0.38, 5: 0.32, 6: 0.28, 7: 0.25, 8: 0.22, 9: 0.2, 10: 0.18 };
/** Bodies a conversation may hold (celestial/bodies.ts CONVERSATION_BODIES: 11). Kept here as a number so this
 *  module stays free of the celestial imports. */
export const BODY_COUNT = 11;
/** Name tags: two lines, A just under the raised (column) row, B just under ROW (board LINE). */
export const LINE = { A: -36, B: 30 } as const;
export const SLOT = 85, SLOT_MAX = 176;
let slot = SLOT;
/** The band module keeps this at the widest name's tag among the chats in Organic (held while editing). */
export function setNameSlot(px: number) { slot = Math.ceil(clamp(px || SLOT, SLOT, SLOT_MAX)); }
export const nameSlot = () => slot;
/** The main window's own minimum (electron/main.cjs minWidth / minHeight 720 × 520; the board assumed 760 × 480). */
export const APP_MIN = { w: 720, h: 520 } as const;

// ───── text widths without layout reads (canvas measureText, cached) ─────
let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
let fontStack = '';
const widths = new Map<string, number>();
/** Width of `s` in the band's tag font (500 11 px, the app's --oc-font): a canvas measurement, cached, no layout. */
export function textWidth(s: string, px = 11, weight = 500): number {
  const key = `${weight}|${px}|${s}`;
  const hit = widths.get(key);
  if (hit !== undefined) return hit;
  let w = 0;
  try {
    if (!ctx) {
      ctx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(4, 4).getContext('2d')
        : document.createElement('canvas').getContext('2d');
      try { fontStack = getComputedStyle(document.documentElement).getPropertyValue('--oc-font').trim(); } catch { /* */ }
      if (!fontStack) fontStack = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
    }
    if (ctx) { ctx.font = `${weight} ${px}px ${fontStack}`; w = ctx.measureText(s).width; }
  } catch { w = 0; }
  if (!(w > 0)) {   // the board's estimate when nothing can measure
    for (const ch of s) w += /[⺀-鿿＀-￯　-〿]/.test(ch) ? px : /[A-Z]/.test(ch) ? px * 0.66 : px * 0.55;
  }
  widths.set(key, w);
  return w;
}

// ───── the stage's fit (board stageFit; squeeze off) ─────
export interface Fit {
  top: number; bot: number; left: number; right: number; availW: number; availH: number;
  sw: number; sh: number; sx: number; sy: number; cw: number; narrowed: boolean;
  w: number; h: number; x: number; y: number;
}
export function stageFit(W: number, H: number, cw: number, tipsH = TIPS_H): Fit {
  const g = GAPS;
  const top = tipsH + g.ts, bot = H - BAND_H - g.so, availH = bot - top, sh = availH / H;
  const left = cw + g.ds, right = W - g.rm, availW = right - left, sw = availW / W;
  const s = Math.min(sw, sh), w = W * s, h = H * s;
  return { top, bot, left, right, availW, availH, sw, sh, sx: s, sy: s, cw, narrowed: cw < CW0, w, h,
    x: left + (availW - w) / 2, y: top + (availH - h) / 2 };
}

/** One editing layout for a window and a chat count (board G). */
export interface EditGeo {
  W: number; H: number; n: number; fit: Fit; ROW: number; RAISED: number; bandTop: number; bandEnd: number;
  /** Auto's maximum for this width (W6-24), before the chat count. */
  kmax: number;
  sun: { x: number; y: number };
  m: OrganicMetrics;
  /** Why the list column narrowed: 'floor' (0.6), 'band' (the orbit band), 'none' (nothing fits: the window minimum). */
  why: 'floor' | 'band' | 'none' | null;
  /** The name slot the band was checked with. */
  slot: number;
}

function geoFor(W: number, H: number, n: number, cw: number, sl = slot): EditGeo {
  const fit = stageFit(W, H, cw), ROW = rowOf(H), m = tunedMetrics(W, H);
  return { W, H, n, fit, ROW, RAISED: ROW - RAISE, bandTop: H - BAND_H, bandEnd: Math.min(W - GAPS.rm - 6, W - 30),
    kmax: maxCols(W), sun: { x: SUN_X, y: ROW }, m, why: null, slot: sl };
}

/** The bottom row's left end and the gap before the Dock in stage px (board 82 = window inset 34 + the 36 px action
 *  button + 12; 56 = the Dock pitch, orb 32 + 24). The board's numbers, not the window's metrics: the index is the
 *  editing layout's own (the window minimum 1070 × 610 for 6 chats comes out of them), and at every window at least
 *  676 high the app's metrics are these values anyway. */
const rowStart = (_m: OrganicMetrics) => 82;
const dockGap = (_m: OrganicMetrics) => 56;

export interface EditRow {
  /** Input bubbles in stage px: x, width and centre. */
  bubbles: { x: number; w: number; cx: number }[];
  /** Dock positions in stage px. */
  dock: number[];
  /** Unused planets at the band's right end, window px. */
  unused: number[];
}
/** The bottom row in editing mode (board editRow): input bubbles shrink sideways to the left (same proportions), the
 *  Dock spreads over the room that frees, the unused planets keep the band's right end. */
export function editRow(G: EditGeo, k: number, d: number, U: number): EditRow {
  const s = G.fit.sx, X = G.fit.x, x0 = rowStart(G.m), dg = dockGap(G.m);
  k = Math.max(0, k); d = Math.max(0, d); U = Math.max(0, U);
  let res = { PD: 132, W1: 0, u0: G.bandEnd, pu: 40 };
  for (const pu of [40, 34, 28]) {
    const u0 = G.bandEnd - Math.max(0, U - 1) * pu;
    const XE = Math.min(((U ? u0 - 46 : G.bandEnd + 10) - X) / s, G.W - 24);
    let PD = 132, W1 = XE - x0 - dg - d * PD;
    const minW1 = k * 150;
    if (W1 < minW1) { PD = Math.max(78, (XE - x0 - dg - minW1) / Math.max(1, d)); W1 = XE - x0 - dg - d * PD; }
    res = { PD, W1, u0, pu };
    if (W1 >= k * 110) break;
  }
  const PD = res.PD, W1 = Math.max(res.W1, k * 60), Gp = 10, bubbles: EditRow['bubbles'] = [];
  if (k) {
    const w0 = k === 1 ? W1 : W1 * (FULLF[k] ?? 0.18), wb = k > 1 ? (W1 - w0 - (k - 1) * Gp) / (k - 1) : 0;
    let x = x0;
    for (let i = 0; i < k; i++) { const w = i === 0 ? w0 : wb; bubbles.push({ x, w, cx: x + w / 2 }); x += w + Gp; }
  }
  const dock: number[] = [];
  for (let j = 0; j < d; j++) dock.push(x0 + W1 + dg + PD / 2 + j * PD);
  const unused: number[] = [];
  for (let u = 0; u < U; u++) unused.push(res.u0 + u * res.pu);
  return { bubbles, dock, unused };
}

/** A name tag on the band: its planet (px, py), its row, its width; tagLines adds line, x, y and the room it has. */
export interface TagItem { i: number; px: number; py: number; raised: boolean; w: number; line?: 'A' | 'B'; x?: number;
  y?: number; room?: number }
/** Name tags on two lines (board tagLines): each threaded on its planet's orbit at its line; a row whose names would
 *  touch alternates (column names A/B/A…, Dock names B/A/B…); on each line neighbours split the gap in proportion to
 *  what they need. */
export function tagLines(G: EditGeo, items: TagItem[]): TagItem[] {
  const sp = (t: TagItem, L: 'A' | 'B') => {
    const ty = G.ROW + LINE[L], r = Math.hypot(t.px - G.sun.x, t.py - G.sun.y);
    return G.sun.x + Math.sqrt(Math.max(0, r * r - (ty - G.sun.y) ** 2));
  };
  [items.filter(t => t.raised), items.filter(t => !t.raised)].forEach((row, ri) => {
    const nat = ri ? 'B' : 'A', alt = ri ? 'A' : 'B', xs = row.map(t => sp(t, nat));
    const crowd = row.some((t, i) => i > 0 && xs[i] - xs[i - 1] < (t.w + row[i - 1].w) / 2 + 8);
    row.forEach((t, i) => { t.line = crowd && i % 2 ? alt : nat; t.x = sp(t, t.line); t.y = G.ROW + LINE[t.line]; });
  });
  (['A', 'B'] as const).forEach(L => {
    const list = items.filter(t => t.line === L).sort((a, b) => a.x! - b.x!);
    const lim = L === 'A' ? Math.max(G.sun.x + 30, G.fit.cw + 6) : G.sun.x + 30;
    list.forEach((t, j) => {
      const pv = list[j - 1], nx = list[j + 1];
      const lb = pv ? pv.x! + (t.x! - pv.x!) * pv.w / (pv.w + t.w) + 4 : lim;
      const rb = nx ? t.x! + (nx.x! - t.x!) * t.w / (t.w + nx.w) - 4 : G.W - 10;
      t.room = 2 * Math.min(t.x! - lb, rb - t.x!);
    });
  });
  return items;
}

/** The orbit band fits (board bandFits) when, for every column count 1…min(kmax, n): each row's first planet is ≥ 44
 *  right of the sun; planets in a row ≥ 50 apart; unused glyphs ≥ 38 apart; the sections in order; nothing past the
 *  window's right edge (30 px keeps the glyphs' rings in); every name gets a full slot on its line. */
function bandFits(G: EditGeo): boolean {
  const n = G.n, U = Math.max(0, BODY_COUNT - n), X = G.fit.x, s = G.fit.sx;
  for (let k = 1; k <= Math.min(G.kmax, n); k++) {
    const er = editRow(G, k, n - k, U), up = er.bubbles.map(b => X + b.cx * s), dk = er.dock.map(x => X + x * s), un = er.unused;
    if (up[0] < G.sun.x + CLEAR) return false;
    for (let i = 1; i < up.length; i++) if (up[i] - up[i - 1] < PITCH) return false;
    if (dk.length && dk[0] < G.sun.x + CLEAR) return false;
    for (let i = 1; i < dk.length; i++) if (dk[i] - dk[i - 1] < PITCH) return false;
    if (dk.length && dk[0] - up[up.length - 1] < 22) return false;
    const lastT = dk.length ? dk[dk.length - 1] : up[up.length - 1];
    if (un.length && un[0] - lastT < (dk.length ? PITCH : 22)) return false;
    for (let i = 1; i < un.length; i++) if (un[i] - un[i - 1] < 38) return false;
    if ((un.length ? un[un.length - 1] : lastT) > G.W - 30) return false;
    const S = G.slot;
    const T = tagLines(G, [...up.map((x, i) => ({ i, px: x, py: G.RAISED, raised: true, w: S })),
      ...dk.map((x, i) => ({ i: 100 + i, px: x, py: G.ROW, raised: false, w: S }))]);
    if (T.some(t => (t.room ?? 0) < S - 0.5)) return false;
  }
  return true;
}

/** Principle 5, the user's chain when space runs out (board solveGeo): 1. narrow the list column, 2. the window minimum
 *  (why 'none': the stage still draws at the narrowest column). */
function solveGeo(W: number, H: number, n: number, step = 2, sl = slot): EditGeo & { floorHit?: boolean; bandHit?: boolean } {
  let floorHit = false, bandHit = false;
  for (let cw = CW0; cw >= CW_MIN; cw -= step) {
    const G = geoFor(W, H, n, cw, sl), fl = Math.min(G.fit.sx, G.fit.sy) >= FLOOR - 1e-6, bd = fl && bandFits(G);
    if (fl && bd) { G.why = cw < CW0 ? (floorHit ? 'floor' : 'band') : null; return G; }
    if (!fl) floorHit = true; else bandHit = true;
  }
  const G = geoFor(W, H, n, CW_MIN, sl);
  return Object.assign(G, { why: 'none' as const, floorHit, bandHit });
}

const memo = new Map<string, EditGeo>();
/** The editing layout for a window and the chats in Organic (memoised; board computeGeo). */
export function editGeo(W: number, H: number, n: number, sl = slot): EditGeo {
  const key = `${Math.round(W)}x${Math.round(H)}/${Math.max(1, n)}/${sl}`;
  let G = memo.get(key);
  if (!G) {
    G = solveGeo(Math.round(W), Math.round(H), Math.max(1, n), 2, sl);
    if (memo.size > 64) memo.clear();
    memo.set(key, G);
  }
  return G;
}

/** The widest minimum the app asks for (the board scans from 2400; the main process clamps to 4000). */
const MIN_CAP = 2400;
const minMemo = new Map<string, { w: number; h: number; wWhy: string; hFloor: boolean }>();
export function minWindow(n: number, sl = slot): { w: number; h: number; wWhy: string; hFloor: boolean } {
  n = Math.max(1, Math.min(BODY_COUNT, Math.round(n)));
  const mk = `${n}/${sl}`;
  const hit = minMemo.get(mk);
  if (hit) return hit;
  const hFloor = Math.ceil((TIPS_H + GAPS.ts + BAND_H + GAPS.so) / (1 - FLOOR)), h = Math.max(APP_MIN.h, hFloor);
  const fits = (w: number) => solveGeo(w, h, n, 2, sl).why !== 'none';
  let fail = 0;
  for (let w = 2400; w >= APP_MIN.w; w -= 8) if (!fits(w)) { fail = w; break; }
  let w: number = APP_MIN.w, why = 'app';
  if (fail) {
    // (Bounded: with a name slot no window can hold, nothing fits and the minimum stops at MIN_CAP.)
    w = fail;
    while (w < fail + 8 && !fits(w + 2)) w += 2;
    w += 2;
    while (w < MIN_CAP && !fits(w)) w += 2;
    w = Math.min(w, MIN_CAP);
    const G = solveGeo(w - 2, h, n, 2, sl);
    why = G.floorHit && !G.bandHit ? 'floor' : 'band';
  }
  const out = { w, h, wWhy: why, hFloor: hFloor > APP_MIN.h };
  minMemo.set(mk, out);
  return out;
}

export const MIN_WINDOW_CAP = { w: 1070, h: 610 } as const;
/** The minimum size the window asks Electron for: the editing layout's need (minWindow), at most MIN_WINDOW_CAP, never
 *  below the app's own APP_MIN. */
export function windowMin(n: number, sl = slot): { w: number; h: number } {
  const m = minWindow(n, sl);
  return { w: Math.max(APP_MIN.w, Math.min(m.w, MIN_WINDOW_CAP.w)),
    h: Math.max(APP_MIN.h, Math.min(m.h, MIN_WINDOW_CAP.h)) };
}

// ───── the band's positions for a draft (board bandPos) ─────
export interface BandSlot { x: number; y: number; raised: boolean; r: number }
export interface BandLayout { pos: BandSlot[]; ER: EditRow; kb: number; L: number }
const lastTagOf = (d: ArrangementDraft) => { let L = -1; d.orb.forEach((o, i) => { if (o.tags.length) L = i; }); return L; };
/** One position per orbit, each directly under its stage position (W6-24/25/26 option A): columns under their (shrunk)
 *  input bubbles at the raised row, docked under their Dock orbs at ROW, unused at the right end. */
export function bandPos(G: EditGeo, dr: ArrangementDraft): BandLayout {
  const M = dr.orb.length, L = lastTagOf(dr), kb = Math.max(1, Math.min(dr.autoCols, L + 1, G.kmax));
  const d = Math.max(0, L + 1 - kb), U = Math.max(0, M - (L + 1));
  const ER = editRow(G, kb, d, U), X = G.fit.x, s = G.fit.sx, pos: BandSlot[] = [];
  for (let i = 0; i < M; i++) {
    let x: number, y: number;
    if (i < kb && ER.bubbles[i]) { x = X + ER.bubbles[i].cx * s; y = G.RAISED; }
    else if (i <= L && ER.dock[i - kb] !== undefined) { x = X + ER.dock[i - kb] * s; y = G.ROW; }
    else { x = ER.unused[i - L - 1] ?? G.bandEnd; y = G.ROW; }
    pos.push({ x, y, raised: i < kb, r: Math.max(18, Math.hypot(x - G.sun.x, y - G.sun.y)) });
  }
  return { pos, ER, kb, L };
}

// ───── the chats in Organic (the stage's fit depends on it through the band check) ─────
let chats = 6;
/** The band module keeps this at the number of chats in Organic (the stage fit and the window minimum use it). */
export function setChatCount(n: number) { chats = Math.max(1, Math.min(BODY_COUNT, Math.round(n) || 1)); }
export const chatCount = () => chats;

export interface PositionGeometry {
  stage: { x: number; y: number; s: number; w: number; h: number };
  editRow: EditRow;
  sun: { x: number; y: number };
  rowY: number;
  geo: EditGeo;
}
/** Compatibility for the stage's transform (editingPhase stageFrame) and the bottom row (layout/geometry
 *  withEditingRow): k columns, d occupied Dock positions, u trailing empty orbits. The fit is the one for the chats in
 *  Organic (setChatCount; held while editing, principle 6), never the draft's counts, so a name torn off or a belt
 *  drag never refits the stage. `_belt` is unused: the r3 belt never re-lays the band. */
export function positionGeometry(vw: number, vh: number, k: number, d: number, u: number, _belt = false): PositionGeometry {
  const G = editGeo(vw, vh, chats), f = G.fit;
  return { stage: { x: f.x, y: f.y, s: f.sx, w: f.w, h: f.h }, editRow: editRow(G, k, d, u), sun: G.sun, rowY: G.ROW, geo: G };
}
