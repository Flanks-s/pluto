// D 0.3 mode flight sampler: a pure function from time to every flying thing's pose.
// Port of macOS organic-shell-v2/Sources/OrganicShell/Engine/ModeOrreryFlight.swift, which itself samples the
// Main.dc.html board ("Orb Flights", variant planet3). Every number below comes from those two files:
// - stage 0.16 s: the row glyph grows into a 22 px planet before it leaves (M11.27).
// - lap 0.38 s: one turn around LL per planet, entering and leaving at the same point (D 0.2, the user's).
// - stagger lap/6: one planet per sixth of a turn.
// - forward (Normie -> Organic): ring rx 36 / ry 20 around the Dock LL, clockwise, entry 0.26 s, trip out 0.42 s.
// - back (Organic -> Normie): ring rx 21 / ry 12 around the small sidebar avatar ("ring tight in Normie"),
//   counter-clockwise, entry 0.30 s, trip out 0.36 s, then 0.16 s shrinking into the row.
// Coordinates are window CSS px, top-left origin (1 CSS px = 1 macOS pt).

export interface Rect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }

export interface Pose {
  /** Square rect of the flying planet. */
  rect: Rect;
  /** 1 = planet look, 0 = row look (only differs during the stage phases). */
  glass: number;
  visible: boolean;
  /** True once the flying copy has reached its destination (hand-off time). */
  landed: boolean;
  /** 5 = behind LL on the far side of the ring, 7 = in front. LL itself is 6. */
  depth: number;
}

export const STAGE = 0.16;
export const LAP = 0.38;
export const STAGGER = LAP / 6;

export const smooth = (x: number) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };

/** CSS-style cubic-bezier easing, inverted by bisection exactly as the board does (22 steps). */
export function bezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const f = (a: number, b: number, s: number) => 3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
  let lo = 0, hi = 1;
  for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (f(x1, x2, m) < x) lo = m; else hi = m; }
  return f(y1, y2, (lo + hi) / 2);
}

const centre = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mix = (a: Point, b: Point, u: number): Point => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
function cubic(a: Point, b: Point, c: Point, d: Point, u: number): Point {
  const m = 1 - u, c0 = m * m * m, c1 = 3 * m * m * u, c2 = 3 * m * u * u, c3 = u * u * u;
  return { x: c0 * a.x + c1 * b.x + c2 * c.x + c3 * d.x, y: c0 * a.y + c1 * b.y + c2 * c.y + c3 * d.y };
}

// The board's 6ea3220 LL log, [t, x, y, w, h]. Each coordinate is mapped between the actual endpoints,
// so a different window size or layout still lands exactly (ModeOrreryFlight.avatar).
const AVATAR_FWD = [[0, 17, 777, 26, 26], [0.086, 21.8, 765.5, 29.7, 29.7], [0.139, 25.4, 756.9, 32.5, 32.5], [0.187, 27.7, 751.5, 34.2, 34.2], [0.233, 29.0, 748.3, 35.2, 35.2], [0.273, 29.7, 746.8, 35.7, 35.7], [0.315, 30.0, 746.0, 36.0, 36.0], [0.356, 30.1, 745.7, 36.1, 36.1], [0.395, 30.1, 745.7, 36.1, 36.1], [0.431, 30.1, 745.7, 36.1, 36.1], [0.465, 30.1, 745.8, 36.1, 36.1], [0.502, 30.1, 745.8, 36.1, 36.1], [0.536, 30, 745.9, 36, 36], [0.569, 30, 745.9, 36, 36], [0.602, 30, 746.0, 36, 36], [0.636, 30, 746, 36, 36], [0.669, 30, 746, 36, 36], [0.686, 30, 746, 36, 36]];
const AVATAR_BACK = [[0, 30, 746, 36, 36], [0.036, 28.8, 748.9, 35.1, 35.1], [0.074, 26.1, 755.4, 33.0, 33.0], [0.223, 18.2, 774.1, 26.9, 26.9], [0.257, 17.5, 775.7, 26.4, 26.4], [0.302, 17.1, 776.8, 26.1, 26.1], [0.336, 16.9, 777.2, 25.9, 25.9], [0.369, 16.9, 777.3, 25.9, 25.9], [0.402, 16.9, 777.3, 25.9, 25.9], [0.436, 16.9, 777.3, 25.9, 25.9], [0.469, 16.9, 777.2, 25.9, 25.9], [0.502, 16.9, 777.2, 25.9, 25.9], [0.536, 17, 777.1, 26, 26], [0.569, 17, 777.1, 26, 26], [0.602, 17, 777.0, 26, 26], [0.636, 17, 777, 26, 26], [0.669, 17, 777, 26, 26], [0.686, 17, 777, 26, 26]];

/** LL's rect at `time`: `from` is where it starts this flight, `to` where it ends. Progress per axis follows the log. */
export function avatarAt(time: number, forward: boolean, from: Rect, to: Rect): Rect {
  const log = forward ? AVATAR_FWD : AVATAR_BACK;
  const start = log[0], end = log[log.length - 1];
  const t = Math.max(0, time);
  if (t >= end[0]) return to;
  let i = 1;
  while (i < log.length - 1 && log[i][0] < t) i++;
  const a = log[i - 1], b = log[i], k = (t - a[0]) / (b[0] - a[0]);
  const p = (j: number) => (a[j] + (b[j] - a[j]) * k - start[j]) / (end[j] - start[j]);
  return { x: from.x + (to.x - from.x) * p(1), y: from.y + (to.y - from.y) * p(2), w: from.w + (to.w - from.w) * p(3), h: from.h + (to.h - from.h) * p(4) };
}

/** Avatar log length: after this LL rests at its destination (the flying copy stays until the flight ends). */
export const AVATAR_LOG_END = 0.686;

export interface PlanInput {
  forward: boolean;
  /** The sidebar row's planet rect at rest. */
  row: Rect;
  /** The Organic planet rect (header or Dock). */
  real: Rect;
  rank: number;
  lastRank: number;
  avatarFrom: Rect;
  avatarTo: Rect;
  /**
   * The Organic end is a Dock slot: the trip between the ring and the slot bows over the Dock row instead of sliding
   * across the bars (M49). Playground02 SUN.lap bow1 40 / bow2 90 ("lands in the Dock from above"); going back the
   * same bow mirrored (it rises out of its slot first).
   */
  dock?: boolean;
  /** Share of the way from the slot to the ring at which the slot-side control point sits (board 0.22). */
  dockLead?: number;
  /** Extra lift (px) of the slot-side control point, e.g. for a taller composer or bars in the way. */
  dockLift?: number;
  /** How much taller than one line the bars in the way are (px): going to Organic every planet climbs out of LL's
   *  ring before it turns right (Dock trips: both control points rise by it as well). */
  dockRise?: number;
  /**
   * Going to Organic: how far right of LL's centre the ring may reach (px, before its tilt). The first Dock bar starts
   * 12 px right of LL; the board's 36 px ring put every planet over that bar's end for part of its lap (audit M49).
   */
  ringRight?: number;
}

/** Playground02 SUN.lap: the outgoing curve's control points lift by these (px). */
export const BOW1 = 40, BOW2 = 90;

export class Plan {
  readonly forward: boolean;
  readonly row: Rect;
  real: Rect;
  readonly rank: number;
  readonly lastRank: number;
  readonly avatarFrom: Rect;
  readonly avatarTo: Rect;
  readonly dock: boolean;
  readonly dockLead: number;
  readonly dockLift: number;
  /** Mutable: the flight raises it once the bars it must clear have their final height. */
  dockRise: number;
  readonly ringRight: number;

  constructor(p: PlanInput) {
    this.forward = p.forward; this.row = p.row; this.real = p.real; this.rank = p.rank; this.lastRank = p.lastRank;
    this.avatarFrom = p.avatarFrom; this.avatarTo = p.avatarTo; this.dock = !!p.dock;
    this.dockLead = p.dockLead ?? 0.22; this.dockLift = p.dockLift ?? 0; this.dockRise = p.dockRise ?? 0;
    this.ringRight = p.ringRight ?? Infinity;
  }

  get departure() { return (this.forward ? STAGE : 0) + STAGGER * (this.forward ? this.rank : this.lastRank - this.rank); }
  get entry() { return this.departure + (this.forward ? 0.26 : 0.30); }
  get exit() { return this.entry + LAP; }
  get arrival() { return this.exit + (this.forward ? 0.42 : 0.36); }
  /** When the destination takes over: on arrival going to Organic, after shrinking into the row going back. */
  get handoff() { return this.arrival + (this.forward ? 0 : STAGE); }
  get duration() {
    return (this.forward ? STAGE + 0.26 + LAP + 0.42 + 0.14 : 0.30 + LAP + 0.36 + 0.20) + STAGGER * this.lastRank;
  }

  avatar(time: number): Rect { return avatarAt(time, this.forward, this.avatarFrom, this.avatarTo); }

  /**
   * Pose at `time`. `rowDx(t)` is the sidebar's horizontal offset at t: the row moves with the sliding sidebar,
   * so a planet waiting on its row, or landing on it, stays on it (ModeFlight.visibleRow on macOS).
   */
  pose(time: number, rowDx: (t: number) => number = () => 0): Pose {
    const t = Math.max(0, time), fwd = this.forward;
    const rowC = (tt: number) => { const c = centre(this.row); return { x: c.x + rowDx(tt), y: c.y }; };
    const realC = centre(this.real);
    const start = fwd ? rowC(t) : realC, goal = fwd ? realC : rowC(t);
    const rx = fwd ? 36 : 21, ry = fwd ? 20 : 12, nominal = fwd ? 20 : 15, dir = fwd ? 1 : -1;
    const angle = fwd ? -Math.PI / 2 - 0.35 : -0.2;
    const exit = this.exit, entry = this.entry, departure = this.departure, arrival = this.arrival;
    const ring = (tt: number) => {
      const theta = angle + dir * (2 * Math.PI / LAP) * (tt - exit);
      const c = centre(this.avatar(tt)), ct = Math.cos(-0.2), st = Math.sin(-0.2);
      // The right half of the ring may be narrower than the left (ringRight); both halves meet with the same tangent.
      const rxs = Math.cos(theta) > 0 ? Math.min(rx, this.ringRight) : rx;
      const x = rxs * Math.cos(theta), y = ry * Math.sin(theta);
      const dx = -dir * rxs * Math.sin(theta), dy = dir * ry * Math.cos(theta);
      return { p: { x: c.x + x * ct - y * st, y: c.y + x * st + y * ct }, tan: { x: dx * ct - dy * st, y: dx * st + dy * ct }, z: Math.sin(theta) };
    };
    const size = (z: number) => nominal * (1 + 0.18 * z);
    let c: Point, s: number, glass = 1, visible = true, landed = false, depth = 7;
    if (fwd && t < STAGE) {
      const k = smooth(t / STAGE);
      c = start; s = this.row.w + (22 - this.row.w) * k; glass = k;
    } else if (t < departure) {
      c = start; s = fwd ? 22 : this.real.w;
    } else if (t < entry) {
      const r = ring(entry), u = bezier(0.35, 0, 0.7, 0.85, (t - departure) / (fwd ? 0.26 : 0.30));
      const sp = Math.max(1e-12, Math.hypot(r.tan.x, r.tan.y));
      const L = Math.min(fwd ? 40 : 24, dist(r.p, start) * 0.35);
      if (!fwd && this.dock) {
        // Back from a Dock slot: rise out of the slot, bow over the Dock row, enter the ring (forward trip mirrored).
        const c1 = mix(start, r.p, this.dockLead);
        c = cubic(start, { x: c1.x, y: start.y - BOW2 - this.dockLift - this.dockRise },
          { x: r.p.x - r.tan.x / sp * L, y: r.p.y - r.tan.y / sp * L - BOW1 - this.dockRise }, r.p, u);
      } else {
        c = cubic(start, mix(start, r.p, 0.3), { x: r.p.x - r.tan.x / sp * L, y: r.p.y - r.tan.y / sp * L }, r.p, u);
      }
      const from = fwd ? 22 : this.real.w; s = from + (size(r.z) - from) * u;
    } else if (t < exit) {
      const r = ring(t); c = r.p; s = size(r.z); depth = r.z < 0 ? 5 : 7;
    } else if (t < arrival) {
      const r = ring(exit), u = bezier(0.2, 0.25, 0.18, 1, (t - exit) / (fwd ? 0.42 : 0.36));
      const sp = Math.max(1e-12, Math.hypot(r.tan.x, r.tan.y));
      const L = Math.min(fwd ? 120 : 90, dist(goal, r.p) * 0.3);
      if (fwd && this.dock) {
        // Into a Dock slot: leave the ring on its tangent, bow over the Dock row, come down into the slot from above.
        // Taller bars (a long draft) start right of LL's ring: the planet then climbs first and turns right later, so it
        // clears the first bar's top-left corner (audit M49, three-line draft).
        const c2 = mix(goal, r.p, this.dockLead), reach = L * (40 / (40 + 3 * this.dockRise));
        c = cubic(r.p, { x: r.p.x + r.tan.x / sp * reach, y: r.p.y + r.tan.y / sp * reach - BOW1 - this.dockRise * 5 },
          { x: c2.x, y: goal.y - BOW2 - this.dockLift - this.dockRise }, goal, u);
      } else if (fwd && this.dockRise > 0) {
        // To a header over taller bars: climb first as well, then on to the header as usual.
        const reach = L * (40 / (40 + 3 * this.dockRise));
        c = cubic(r.p, { x: r.p.x + r.tan.x / sp * reach, y: r.p.y + r.tan.y / sp * reach - this.dockRise * 5 },
          mix(goal, r.p, 0.22), goal, u);
      } else {
        c = cubic(r.p, { x: r.p.x + r.tan.x / sp * L, y: r.p.y + r.tan.y / sp * L }, mix(goal, r.p, 0.22), goal, u);
      }
      const s0 = size(r.z), mid = s0 + (22 - s0) * Math.min(1, u * 3);
      s = fwd && u >= 2 / 3 ? 22 + (this.real.w - 22) * (u - 2 / 3) * 3 : mid;
    } else if (fwd) {
      // Hand-off on arrival. (The board keeps its copy 0.12 s longer over an identical real orb; here the real
      // planet may carry satellites the copy does not, so the swap is in one frame: docs/ARCHITECTURE.md rule 3.)
      c = realC; s = this.real.w; landed = true; visible = false;
    } else if (t < this.handoff) {
      const k = smooth((t - arrival) / STAGE);
      c = goal; s = 22 + (this.row.w - 22) * k; glass = 1 - k;
    } else {
      c = goal; s = this.row.w; visible = false; landed = true; glass = 0;
    }
    return { rect: { x: c.x - s / 2, y: c.y - s / 2, w: s, h: s }, glass, visible, landed, depth };
  }
}

/**
 * Flight clock. A reversal rewinds the very same authored path (macOS ModeOrreryFlight.Clock): toggling again
 * mid-flight plays the timeline backwards from where it is, so nothing jumps.
 */
export class Clock {
  origin = 0;
  rate = 1;
  constructor(public duration: number) {}
  time(elapsed: number) { return Math.min(this.duration, Math.max(0, this.origin + this.rate * elapsed)); }
  done(elapsed: number) { const t = this.time(elapsed); return this.rate > 0 ? t >= this.duration : t <= 0; }
  /** Reverse at `elapsed`; the caller restarts its elapsed counter from 0. */
  reverse(elapsed: number) { this.origin = this.time(elapsed); this.rate = -this.rate; }
}
