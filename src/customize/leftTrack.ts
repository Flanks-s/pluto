
export const RAIL = {
  /** PanelsOrbital02 LT / FunctionPanelGeometry.leftX: the ellipse, stage px. */
  cx: 170, cy: 130, rx: 115, ry: 170,
  /** The stroked span (board arc(true, LT.top, LT.bot); drawArc stride 8 ... 227). */
  top: 8, bot: 227,
  /** OPT.y / leftStations, top to bottom. */
  stations: [46, 80, 114, 148, 182] as readonly number[],
  pitch: 34,
  /** A hovered bead grows this much, in place (board 6 .bead transform scale 1.3). */
  zoom: 1.3,
  /** The arc fades out over this many px before an occluder's edge (OC Design 261201, 12-01: "~8 px, no hard cut"). */
  fade: 8,
  /** Px a bead keeps from the capsule's glass, resting, hovered or leaving (ours, main 12-01: a bead's place snaps to
   *  device pixels, up to 0.5 px, and the goo-fused capsule's outline stands about a pixel outside its rect; at 0 px
   *  a hovered ≡ visibly met the capsule's corner, runs/S0102-06/branch/arc/z207.png). */
  capClear: 2,
  /** Window px: the highest a faded waiting button's centre goes (a 21 px bead with its blur stays inside the window;
   *  round 3). */
  ghostTop: 16,
} as const;

/** A rounded rect in stage px (the name capsule, the panel). */
export interface RRect { x: number; y: number; w: number; h: number; r: number }

export interface RailSpec {
  /** The name capsule where it stands open (stage px). */
  cap: RRect;
  /** The largest bead on the rail, px. */
  beadD: number;
  /** The overlay host's top in window px (the stage's top). */
  hostTop: number;
}

export interface RailFit {
  cx: number; cy: number; rx: number; ry: number;
  /** The name capsule this opening was fitted to (a bead's hover zoom keeps clear of it). */
  cap: RRect;
  /** The stroked span. */
  top: number; bot: number;
  /** The stations in use, lowest first (rank 0 = the lowest). */
  stations: number[];
  /** The lowest and the highest station in use. */
  yLow: number; yHigh: number;
  pitch: number;
  /** How far above the top station faded buttons may stand, and how far below the lowest one a leaving bead slides. */
  room: number; below: number;
  /** Stations left out because a resting bead there would come within capClear of the capsule. */
  dropped: number;
}

/** The arc's x at height y (board ltX). */
export function railX(f: { cx: number; cy: number; rx: number; ry: number }, y: number) {
  const k = (y - f.cy) / f.ry;
  return f.cx - f.rx * Math.sqrt(Math.max(0, 1 - k * k));
}

export function railPoint(f: RailFit, y: number) { return { x: railX(f, y), y }; }

/** A point `off` px off the arc at height y, along its outward normal (variant A's tick). */
export function railNormal(f: RailFit, y: number, off: number) {
  const p = railPoint(f, y), nx = (p.x - f.cx) / (f.rx * f.rx), ny = (p.y - f.cy) / (f.ry * f.ry);
  const n = Math.hypot(nx, ny) || 1;
  return { x: p.x + nx / n * off, y: p.y + ny / n * off };
}

/** Signed distance from a point to a rounded rect (negative inside). */
export function rrDist(x: number, y: number, o: RRect) {
  const hx = o.w / 2, hy = o.h / 2, r = Math.max(0, Math.min(o.r, hx, hy));
  const qx = Math.abs(x - (o.x + hx)) - (hx - r), qy = Math.abs(y - (o.y + hy)) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/** The board's rail for this opening. Called once per opening (the capsule's open width is known by then). */
export function fitRail(spec: RailSpec): RailFit {
  const base = { cx: RAIL.cx, cy: RAIL.cy, rx: RAIL.rx, ry: RAIL.ry };
  const restR = spec.beadD / 2 + RAIL.capClear;
  const clear = (y: number, r: number) => rrDist(railX(base, y), y, spec.cap) >= r;
  // Lowest first; a station is used only if the resting bead there stays capClear clear of the capsule.
  const all = [...RAIL.stations].sort((a, b) => b - a);
  const stations = all.filter(y => clear(y, restR));
  if (!stations.length) stations.push(all[all.length - 1]);
  const yLow = stations[0], yHigh = stations[stations.length - 1];
  const room = Math.max(0, yHigh - Math.max(RAIL.top, RAIL.ghostTop - spec.hostTop));
  // A bead leaving past the lowest station slides at most 0.45 station (board 6 railSlot) and never onto the capsule.
  let below = 0;
  while (below < RAIL.pitch * 0.45 && clear(yLow + below + 0.5, restR)) below += 0.5;
  return { ...base, cap: spec.cap, top: RAIL.top, bot: RAIL.bot, stations, yLow, yHigh, pitch: RAIL.pitch, room, below,
    dropped: all.length - stations.length };
}

/** How far a bead of size d at height y may grow when hovered: the board 6 1.3x, or less where that would bring it
 *  within capClear of the capsule (never under 1; continuous in the gap, so neighbouring widths look alike). */
export function railZoom(f: RailFit, y: number, d: number) {
  const room = rrDist(railX(f, y), y, f.cap) - RAIL.capClear;
  return Math.max(1, Math.min(RAIL.zoom, 2 * room / Math.max(1, d)));
}

/** The whole board arc, drawn from its top end down (board arc(true, 8, 227): sweep 0), so a stroke-dashoffset reveal
 *  runs top to bottom (W6-09). */
export function railArc(f: RailFit) {
  const x0 = railX(f, f.top), x1 = railX(f, f.bot);
  return `M${x0.toFixed(2)} ${f.top} A${f.rx} ${f.ry} 0 0 0 ${x1.toFixed(2)} ${f.bot}`;
}

/**
 * Where the arc goes behind an occluder: it fades from opaque at y0 (RAIL.fade px from the nearest edge) to nothing at
 * y1 (where it reaches the edge, or its closest approach if it only comes near), and is not drawn below. null: it
 * stays clear of every occluder by more than RAIL.fade px (the board's own clearance at its 188 px capsule is 9.2).
 */
export function railFade(f: RailFit, occluders: RRect[]): { y0: number; y1: number } | null {
  let y0 = NaN, prev = Infinity;
  for (let y = f.top; y <= f.bot + 1e-9; y += 0.5) {
    const p = railPoint(f, y);
    let dist = Infinity;
    for (const o of occluders) dist = Math.min(dist, rrDist(p.x, p.y, o));
    if (Number.isNaN(y0) && dist <= RAIL.fade) y0 = y;
    if (!Number.isNaN(y0) && (dist <= 0 || dist > prev)) return { y0, y1: Math.max(y, y0 + 0.5) };
    prev = dist;
  }
  return Number.isNaN(y0) ? null : { y0, y1: f.bot };
}

/**
 * Where a bead at virtual height `v` (its station yLow - (rank - turn) * pitch, sprung) is drawn (board 6 renderVals):
 * on the arc; past the top station the first one stays faintly in view and the rest wait behind it, never above the
 * faded line; past the lowest station they are gone within one step, sliding at most `below`, so nothing lands on the
 * capsule. `k` is how many steps outside the stations (0 on them).
 */
export function railSlot(f: RailFit, v: number) {
  const step = f.pitch;
  if (v < f.yHigh - 1e-6) {
    const k = (f.yHigh - v) / step;
    const y = f.yHigh - Math.min(f.room, step * (k <= 1 ? k : 1 + (k - 1) * 0.55));
    const op = k <= 1 ? 1 - 0.58 * k : k <= 2 ? 0.42 - 0.3 * (k - 1) : Math.max(0, 0.12 - 0.12 * (k - 2));
    return { y, op, blur: Math.min(6, 3.5 * k), k };
  }
  if (v > f.yLow + 1e-6) {
    const k = (v - f.yLow) / step;
    return { y: f.yLow + Math.min(f.below, step * Math.min(1, k) * 0.45), op: Math.max(0, 1 - k),
      blur: Math.min(6, 5 * k), k };
  }
  return { y: v, op: 1, blur: 0, k: 0 };
}

/** Is a point (stage px) in the rail's wheel zone: within one station pitch of the arc, from its top end to half a
 *  station below the lowest station (the beads, their hover zoom and the gap to the planet's rim; ours, W6-10). */
export function inRailZone(f: RailFit, x: number, y: number) {
  if (y < f.top - f.pitch / 2 || y > f.yLow + f.pitch / 2) return false;
  return Math.abs(x - railX(f, Math.max(f.top, y))) <= f.pitch;
}
