// Drawer r3 journey (lane S0102-D4b): the board engine's constants and pure helpers, ported from the merged board
// design/sprint-26120102/project/Drawer.dc.html (#artboard-Drawer; snapshot 12-02 02:16, which already carries m3).
// Every number below is the board's; the comment says which board name it had. Nothing here animates or schedules.
//
// The engine runs in GravityWell's own 900-high frame anchored to the window's foot: frame y = window y − (H − 900),
// x is the window's own x. ROW is 844 in the frame at any window height (contract row(H) = H − 56), so every
// GravityWell number (the well, the wormhole, the grid round the button's home, the sun) holds at any window size.
import { BTN_R, HOME_X, SUN_X, WORMHOLE, BREAK } from '../r3/contract';

export type Pt = { x: number; y: number };

/** Board R9 / H9: the bottom row and the action button's home, engine frame. */
export const R9 = 844;
export const H9: Pt = { x: HOME_X, y: R9 };
export { BTN_R };
/** Board WH (contract WORMHOLE) plus its throat x (46 % of the way from the left mouth). */
export const WH = { ...WORMHOLE, xt: WORMHOLE.x0 + (WORMHOLE.x1 - WORMHOLE.x0) * 0.46 };
/** Board SUN9 / MOUTH_L. */
export const SUN9: Pt = { x: SUN_X, y: R9 };
export const MOUTH_L: Pt = { x: WH.x0, y: R9 };
/** Board N (rings), NF (rings of the funnel), NM (meridians), NS (burst shards), MOUTH_RX, PIN (sealed throat). */
export const N = 18, NF = 6, NM = 10, NS = 14, MOUTH_RX = 27, PIN = 2.4;
/** Board DAMP_BAD (can't save: damping depth), ESC_D (escape: the button's give), R2 (well pull radius), BRK. */
export const DAMP_BAD = 46, ESC_D = 30, R2 = 48, BRK = BREAK;
export const EASE_GW = 'cubic-bezier(.32,.72,0,1)';
/** Board EASE / SPRING (the merged board's general curves). */
export const EASE = 'cubic-bezier(.32,.72,.24,1)';

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function sstep(e0: number, e1: number, x: number) { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
/** Board ease (cubic in-out) and backOut. */
export const ease = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
export const backOut = (x: number) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2);

// ───── the capture grid (board buildGrid): squares of 26 round the button's home, cut to the largest quarter ellipse ─────

/** Board GC, GI0..GI1, GJ0..GJ1 (cells round home). */
export const GC = 26, GI0 = -4, GI1 = 18, GJ0 = -16, GJ1 = 4;
/** Board ELL: the blur / grid extent, a quarter ellipse at the window's bottom-left: rest 330 × 150 (the user's sketch),
 *  shattered 470 × 420. */
export const ELL = { rx0: 330, ry0: 150, rx1: 470, ry1: 420 } as const;

export interface GridSeg {
  a: number; b: number; cx: number; cy: number; d: number; th: number; vert: boolean; strip: boolean;
  /** Flying piece (shattered / smashed): pose + velocity, opacity. */
  f: Piece | null;
  /** Where a reforming piece started. */
  p: Piece | null;
}
export interface Piece { cx: number; cy: number; ang: number; len: number; vx: number; vy: number; w: number; o: number }

export function buildGrid() {
  const pts: Pt[] = [], idx: Record<string, number> = {}, segs: GridSeg[] = [];
  for (let j = GJ0; j <= GJ1; j++) for (let i = GI0; i <= GI1; i++) { idx[i + ',' + j] = pts.length; pts.push({ x: H9.x + i * GC, y: H9.y + j * GC }); }
  const add = (a: number, b: number) => {
    const A = pts[a], B = pts[b], cx = (A.x + B.x) / 2, cy = (A.y + B.y) / 2, d = Math.hypot(cx - H9.x, cy - H9.y);
    if (Math.hypot(cx / (ELL.rx1 + 20), (cy - 900) / (ELL.ry1 + 20)) > 1) return;
    segs.push({ a, b, cx, cy, d, th: Math.atan2(cy - H9.y, cx - H9.x), f: null, p: null, vert: A.x === B.x,
      strip: Math.abs(cy - R9) <= 54 && cx >= 62 && cx <= 280 });
  };
  for (let j = GJ0; j <= GJ1; j++) for (let i = GI0; i <= GI1; i++) {
    const k = idx[i + ',' + j];
    if (i < GI1) add(k, idx[(i + 1) + ',' + j]);
    if (j < GJ1) add(k, idx[i + ',' + (j + 1)]);
  }
  return { pts, segs };
}

/** Board BOTTOM: where the falling button lands (its foot on the window's foot). */
export const BOTTOM: Pt = { x: HOME_X, y: 880 };
/** Board pdOf: how far along the wormhole a point is, as the squeeze's per-x delay (0 … .45). */
export const pdOf = (x: number) => clamp((x - 66) / 214, 0, 1) * 0.45;

/** Board whR with a fixed throat (the m3 throat spring lives in the engine): the wormhole's radius at x. */
export function whR(x: number, pinch: boolean) {
  const t = x < WH.xt ? (WH.xt - x) / (WH.xt - WH.x0) : (x - WH.xt) / (WH.x1 - WH.xt);
  const rm = x < WH.xt ? WH.rL : WH.rR, rt = pinch ? 1.6 : WH.rT;
  return rt + (rm - rt) * Math.pow(clamp(t, 0, 1), 2.1);
}

// ───── the floating list card and its well (DrawerFloat r6, solved in its own 960-high frame) ─────

const D2R = Math.PI / 180;
/** Board CARD1: the list card while floating (top 273, foot 58 px above ROW, turned 1.4° about (24, foot), nudged). */
export const CARD1 = { x: 22, y: 273, w: 330, foot: 58, ox: 24, tx: -7, ty: 1, rot: 1.4 } as const;
/** Board WELL_*: the static funnel (6 rings, mouth rx 27, sealed throat 2.4, 24 deep, mouth 46 px above the card's
 *  foot, 10 meridians, ellipse ratio .31). */
export const WELL_N = 6, WELL_RX = 27, WELL_PIN = 2.4, WELL_D = 24, WELL_UP = 46, WELL_NM = 10, WELL_RXK = 0.31;
/** Board WELL960: the mouth in DrawerFloat's 960 frame (x 52 right above the button's home, y 801.3) and the card's
 *  foot under the button (847.3), plus the mouth's x in the card's own frame (35.88). */
export const WELL960 = (() => {
  const h = 573, c = Math.cos(CARD1.rot * D2R), s = Math.sin(CARD1.rot * D2R), Ox = CARD1.x + CARD1.ox, Oy = CARD1.y + h;
  const toWin = (lx: number, ly: number) => {
    const dx = CARD1.x + lx - Ox, dy = CARD1.y + ly - Oy;
    return { x: Ox + CARD1.tx + dx * c - dy * s, y: Oy + CARD1.ty + dx * s + dy * c };
  };
  const ly = h - WELL_UP, lx = Ox + (HOME_X - Ox - CARD1.tx - WELL_UP * s) / c - CARD1.x, m = toWin(lx, ly);
  const fx = (HOME_X - Ox - CARD1.tx) / c, foot = Oy + CARD1.ty + fx * s;
  return { lx, x: m.x, y: m.y, foot };
})();
/** Board MF / ME: the well's mouth in the engine frame, tilted with the card while floating, square once it is a
 *  wormhole. CARD_FOOT9: the card's foot under the button, engine frame (the falling button drags it from there). */
export const MF = { x: WELL960.x, y: WELL960.y - 60, a: CARD1.rot * D2R };
export const ME = { x: MF.x, y: MF.y, a: 0 };
export const CARD_FOOT9 = WELL960.foot - 60;

/** Board wellArt(): the static funnel drawn round its mouth's centre (0, 0) in the card's own frame (rings going down,
 *  front / back / edge meridians). Same lines the engine draws when the fall starts. */
export const WELL_ART = (() => {
  const f = (v: number) => v.toFixed(2), rings: { y: number; r: number; o: number }[] = [];
  for (let i = 0; i < WELL_N; i++) {
    const tf = i / (WELL_N - 1);
    rings.push({ y: WELL_D * Math.pow(tf, 1.35), r: WELL_RX * (1 - Math.pow(tf, 0.75)) + WELL_PIN * Math.pow(tf, 0.75),
      o: i === 0 ? 0.55 : 0.3 * (1 - 0.45 * tf) });
  }
  let front = '', back = '', edge = '';
  for (let m = 0; m < WELL_NM; m++) {
    const ph = m / WELL_NM * Math.PI * 2, cs = Math.cos(ph), sn = Math.sin(ph);
    for (let i = 0; i < WELL_N - 1; i++) {
      const a = rings[i], b = rings[i + 1];
      const seg = `M ${f(cs * a.r)} ${f(a.y - sn * WELL_RXK * a.r)} L ${f(cs * b.r)} ${f(b.y - sn * WELL_RXK * b.r)} `;
      if (m === 0 || m === WELL_NM / 2) edge += seg; else if (sn >= 0) front += seg; else back += seg;
    }
  }
  return { front: front.trim(), back: back.trim(), edge: edge.trim(),
    rings: rings.map(g => ({ cy: +f(g.y), rx: +f(g.r), ry: +f(g.r * WELL_RXK), o: +g.o.toFixed(3) })) };
})();

// ───── colour ─────

export type RGB = [number, number, number];
export function parseColor(s: string | null | undefined, fallback: RGB): RGB {
  if (!s) return fallback;
  const t = s.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(t);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map(c => c + c).join('') : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const m = /rgba?\(([^)]+)\)/i.exec(t);
  if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); if (p.length >= 3 && p.slice(0, 3).every(Number.isFinite)) return [p[0], p[1], p[2]]; }
  return fallback;
}
export const hexOf = (c: RGB) => '#' + c.map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
/** Board mix(c1, c2, t) on parsed colours. */
export const mixRGB = (a: RGB, b: RGB, t: number): RGB => {
  const k = clamp(t, 0, 1);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
};
const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
export const lum = (c: RGB) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
export const contrast = (a: RGB, b: RGB) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Board needC: push a fixed colour (gold, amber) toward black on a light sky (white on a dark one) until it reaches
 *  the target contrast against the scene: the hue stays, only the depth moves. */
export function needC(c: RGB, bg: RGB, target: number): RGB {
  const far: RGB = lum(bg) > 0.18 ? [0, 0, 0] : [255, 255, 255];
  let t = 0, out = c;
  while (contrast(out, bg) < target && t < 1) { t = Math.min(1, t + 0.02); out = mixRGB(c, far, t); }
  return out;
}
/** Board needA: raise a colour's opacity over `bg` until it reaches the target contrast. */
export function needA(c: RGB, a0: number, bg: RGB, target: number) {
  let a = a0;
  while (a < 1 && contrast(mixRGB(bg, c, a), bg) < target) a = Math.min(1, a + 0.01);
  return +a.toFixed(2);
}
/** Board TXT / MARK: the Drawer's own text 5:1 (4.5 with a margin), marks 3.1:1. */
export const TXT = 5, MARK = 3.1;
