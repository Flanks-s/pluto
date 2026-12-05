// Voyager 1 (W6-21): fine hollow line art after the reference model (audits/handtest-webui-261201/refs/
// Voyager_spacecraft_model.png), one colour, no fill. Ported verbatim from the merged board (design/sprint-26120102/
// project/Drawer.dc.html v36, VOY / VOY_U / VOY_O / voyPlace). Box 176 × 75: the dish faces right; the bus behind it;
// the science platform up-left; the RTG on a boom down-left; two long thin antennas down-left; the lattice
// magnetometer boom runs far to the lower right. Every line is also kept as points so its real extent is known.
type P2 = [number, number];
const f2 = (v: number) => (+v).toFixed(2);
const P = (p: P2) => `${f2(p[0])} ${f2(p[1])}`;
const poly = (pts: P2[], close?: boolean) => pts.map((p, i) => (i ? 'L ' : 'M ') + P(p)).join(' ') + (close ? ' Z' : '');
const rot = (x: number, y: number, deg: number): P2 => {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
};
function ellPts(cx: number, cy: number, rx: number, ry: number, deg: number, t0: number, t1: number, n: number): P2[] {
  const out: P2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (t0 + (t1 - t0) * i / n) * Math.PI / 180, q = rot(rx * Math.cos(t), ry * Math.sin(t), deg);
    out.push([cx + q[0], cy + q[1]]);
  }
  return out;
}
function rotRect(cx: number, cy: number, len: number, wid: number, deg: number): P2[] {
  const h = len / 2, w = wid / 2;
  return ([[-h, -w], [h, -w], [h, w], [-h, w]] as P2[]).map(([x, y]) => { const q = rot(x, y, deg); return [cx + q[0], cy + q[1]] as P2; });
}
const lerpP = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export interface VoyLine { d: string; o: string; w: number }
/** The drawing's paths (opacity and stroke width each) and its sample points. */
export const VOY: { lines: VoyLine[]; pts: P2[] } = (() => {
  const out: VoyLine[] = [], lines: P2[][] = [];
  const add = (pts: P2[], close: boolean, o?: number, w?: number) => {
    out.push({ d: poly(pts, close), o: f2((o == null ? 1 : o) * 0.72), w: w || 0.8 });
    lines.push(close ? [...pts, pts[0]] : pts);
  };
  const DX = 64, DY = 30, RX = 8.4, RY = 21, DR = -7;
  const rim = (t: number) => ellPts(DX, DY, RX, RY, DR, t, t, 1)[0];
  add(ellPts(DX, DY, RX, RY, DR, 0, 360, 56), true, 1, 0.9);
  add(ellPts(DX - 3.6, DY + 0.4, RX * 0.86, RY * 0.93, DR, 96, 264, 28), false, 0.6);
  add([rim(-90), ellPts(DX - 3.6, DY + 0.4, RX * 0.86, RY * 0.93, DR, -90, -90, 1)[0]], false, 0.6);
  add([rim(90), ellPts(DX - 3.6, DY + 0.4, RX * 0.86, RY * 0.93, DR, 90, 90, 1)[0]], false, 0.6);
  add(ellPts(DX + 0.5, DY, RX * 0.5, RY * 0.52, DR, 0, 360, 36), true, 0.32);
  add(rotRect(66.4, 29.7, 4.6, 2.6, -4), true, 0.8);
  add(ellPts(68.7, 29.55, 0.45, 1.3, -4, 0, 360, 12), true, 0.7);
  const S: P2 = [79.4, 29.0];
  add([rim(-58), S], false, 0.85, 0.7); add([rim(62), S], false, 0.85, 0.7); add([rim(178), S], false, 0.4, 0.7);
  add([[78.0, 26.4], [83.4, 28.9], [78.0, 31.6]], false, 1);
  add(ellPts(78.0, 29.0, 0.75, 2.6, 0, 0, 360, 16), true, 0.8);
  add(ellPts(84.2, 28.9, 0.7, 0.7, 0, 0, 360, 10), true, 0.8);
  const BX = 45.6, BY = 31, BRX = 3.1, BRY = 12.6, BL = 10.2;
  const dec: P2[] = [];
  for (let i = 0; i < 10; i++) { const a = (18 + i * 36) * Math.PI / 180; dec.push([BX + BRX * Math.cos(a), BY + BRY * Math.sin(a)]); }
  add(dec, true, 1);
  [3, 4, 5, 6].forEach(i => add([dec[i], [dec[i][0] + BL - 1.5, dec[i][1]]], false, i === 3 || i === 6 ? 0.45 : 0.25, 0.6));
  add([[BX, BY - BRY], [BX + BL, BY - BRY]], false, 0.95); add([[BX, BY + BRY], [BX + BL, BY + BRY]], false, 0.95);
  add([[47.4, 33.4], [53.6, 33.4], [53.6, 41.4], [47.4, 41.4]], true, 0.6);
  for (let i = 1; i <= 3; i++) add([[47.4 + i * 1.55, 34.4], [47.4 + i * 1.55, 40.4]], false, 0.34, 0.55);
  const b0: P2 = [51.2, 18.6], b1: P2 = [47.2, 6.6], c0: P2 = [54.0, 18.6], c1: P2 = [50.0, 6.6];
  add([b0, b1], false, 0.85); add([c0, c1], false, 0.85);
  const zz: P2[] = [];
  for (let i = 0; i <= 6; i++) zz.push(lerpP(i % 2 ? c0 : b0, i % 2 ? c1 : b1, i / 6));
  add(zz, false, 0.45, 0.6);
  add([b1, [42.6, 5.6]], false, 0.8); add([c1, [44.2, 7.4]], false, 0.6);
  add(rotRect(38.6, 6.2, 9.6, 6.4, -8), true, 1);
  add([[34.4, 4.3], [42.4, 3.2]], false, 0.45, 0.6);
  add(rotRect(31.6, 9.6, 6.2, 5.0, -8), true, 0.95);
  add(rotRect(29.3, 14.4, 5.6, 2.3, 74), true, 0.9);
  add(ellPts(28.5, 17.1, 1.25, 0.55, -16, 0, 360, 12), true, 0.7);
  add(rotRect(33.6, 13.8, 4.2, 1.9, 70), true, 0.85);
  add(rotRect(40.4, 11.6, 3.4, 2.6, -8), true, 0.7);
  add(rotRect(49.0, 12.4, 2.8, 2.2, -20), true, 0.6);
  const ra: P2 = [47.6, 42.4], rb: P2 = [40.6, 49.4];
  add([ra, rb], false, 0.9); add([[49.2, 43.8], [41.8, 50.6]], false, 0.45, 0.6);
  const RD = 136;
  ([[37.9, 52.3], [33.8, 56.4], [29.7, 60.5]] as P2[]).forEach(c => {
    add(rotRect(c[0], c[1], 4.6, 6.0, RD), true, 1);
    const fa = rot(0, -4.6, RD), fb = rot(0, 4.6, RD);
    add([[c[0] + fa[0], c[1] + fa[1]], [c[0] + fb[0], c[1] + fb[1]]], false, 0.55, 0.6);
  });
  add([[52.4, 43.8], [5.0, 73.4]], false, 0.6, 0.65); add([[54.6, 45.0], [33.0, 69.6]], false, 0.6, 0.65);
  const A0: P2 = [68.8, 45.8], Z0: P2 = [173.0, 70.8], v: P2 = [Z0[0] - A0[0], Z0[1] - A0[1]], Lv = Math.hypot(v[0], v[1]);
  const n: P2 = [-v[1] / Lv, v[0] / Lv];
  const at = (t: number, side: number): P2 => {
    const h = 1.9 - 1.35 * t;
    return [A0[0] + v[0] * t + n[0] * h * side, A0[1] + v[1] * t + n[1] * h * side];
  };
  const up: P2[] = [], lo: P2[] = [];
  for (let i = 0; i <= 20; i++) { up.push(at(i / 20, -1)); lo.push(at(i / 20, 1)); }
  add(up, false, 0.85, 0.7); add(lo, false, 0.85, 0.7);
  const zg: P2[] = [];
  for (let i = 0; i <= 26; i++) zg.push(at(i / 26, i % 2 ? 1 : -1));
  add(zg, false, 0.5, 0.55);
  [0, 0.2, 0.4, 0.6, 0.8].forEach(t => add([at(t, -1), at(t, 1)], false, 0.75, 0.65));
  const s1 = at(0.6, 0), s2 = at(1, 0);
  add(rotRect(s1[0], s1[1], 2.6, 2.6, 13.5), true, 0.85, 0.7); add(rotRect(s2[0] + 1.2, s2[1] + 0.3, 3.2, 2.6, 13.5), true, 0.95, 0.7);
  const pts: P2[] = [];
  lines.forEach(L => {
    for (let i = 1; i < L.length; i++) {
      const a = L[i - 1], b = L[i], m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
      for (let j = 0; j <= m; j++) pts.push(lerpP(a, b, j / m));
    }
  });
  return { lines: out, pts };
})();

/** The drawing box (166 × 71 px for the 176 × 75 viewBox) and its centre (board VOY_U / VOY_OY / VOY_O). */
export const VOY_BOX = { w: 166, h: 71 } as const;
export const VOY_U = 166 / 176, VOY_OY = 0.13, VOY_O: P2 = [83, 35.5];
const REL0: P2[] = VOY.pts.map(p => [p[0] * VOY_U - VOY_O[0], p[1] * VOY_U + VOY_OY - VOY_O[1]]);

export const VOY_DEFAULTS = { dx: -53, y: 44, tilt: 0, size: 43, opacity: 35, mirror: false } as const;

export interface VoyPlace { C: { x: number; y: number }; left: number; top: number; rot: number; k: number; m: number;
  x0: number; y0: number; x1: number; y1: number;
  /** The leftmost point of the drawing between two heights right of `minX` (board voyRow: the tips band stops there). */
  leftIn(yA: number, yB: number, minX: number): number }
/** Where Voyager is drawn (board voyPlace): by its centre C, tilt and size about that centre, mirror before tilt. */
export function voyPlace(W: number, pos: { x: number; y: number } | null, tilt: number = VOY_DEFAULTS.tilt,
  size: number = VOY_DEFAULTS.size, mirror: boolean = VOY_DEFAULTS.mirror): VoyPlace {
  const rho = tilt * Math.PI / 180, c = Math.cos(rho), s = Math.sin(rho), k = size / 100, m = mirror ? -1 : 1;
  const C = pos || { x: W + VOY_DEFAULTS.dx, y: VOY_DEFAULTS.y };
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const T: P2[] = REL0.map(q => [C.x + k * (m * q[0] * c - q[1] * s), C.y + k * (m * q[0] * s + q[1] * c)]);
  for (const [x, y] of T) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  const leftIn = (yA: number, yB: number, minX: number) => {
    let l = Infinity;
    for (const [x, y] of T) if (y >= yA && y <= yB && x > minX && x < l) l = x;
    return l;
  };
  return { C, left: C.x - VOY_O[0], top: C.y - VOY_O[1], rot: tilt, k, m, x0, y0, x1, y1, leftIn };
}
