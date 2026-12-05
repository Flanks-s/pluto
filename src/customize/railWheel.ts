
export const RAIL_WHEEL = {
  notchGap: 40,
  idle: 160,
  threshold: 51,
  stepGap: 150,
  coast: 0.8, decay: 5,
  /** Smoothing of the stream's speed (per event). */
  ema: 0.4,
  /** A new push while coasting: RISE events in a row growing, or one this many times the smallest coasting one and at
   *  least `pushMin` px. */
  rise: 3, push: 2, pushMin: 4,
  /** Isolated events smaller than this are jitter, not notches. */
  notchMin: 2,
  /** deltaMode 1: px per line (Chromium's 40 px per Cocoa tick); deltaMode 2 uses the page given. */
  line: 40,
} as const;

export interface WheelInput { t: number; dx: number; dy: number; mode: number }

export interface WheelState {
  /** The isolated event waiting to be judged a notch or the start of a stream. */
  pending: { t: number; px: number } | null;
  lastT: number; dir: number;
  acc: number; ema: number; peak: number; stepped: number; lastStep: number;
  coasting: boolean; coastMin: number;
  /** Events in a row the smoothed speed fell / the raw size grew, and the last raw size. */
  dec: number; inc: number; lastA: number;
}

export const wheelState = (): WheelState => ({
  pending: null, lastT: -Infinity, dir: 0, acc: 0, ema: 0, peak: 0, stepped: 0, lastStep: -Infinity,
  coasting: false, coastMin: Infinity, dec: 0, inc: 0, lastA: 0,
});

const W = RAIL_WHEEL;

function startGesture(s: WheelState, dir: number) {
  s.dir = dir; s.acc = 0; s.ema = 0; s.peak = 0; s.stepped = 0; s.lastStep = -Infinity;
  s.coasting = false; s.coastMin = Infinity; s.dec = 0; s.inc = 0; s.lastA = 0;
}

/** A notch: one station; it also ends whatever stream was going. */
function notch(s: WheelState, t: number, px: number) {
  const dir = Math.sign(px);
  startGesture(s, dir);
  s.lastT = t;
  return Math.abs(px) >= W.notchMin ? dir : 0;
}

/** One event of a stream. Returns the stations it turns (0 or ±1). */
function stream(s: WheelState, t: number, px: number) {
  const dir = Math.sign(px), a = Math.abs(px);
  if (dir !== s.dir || t - s.lastT >= W.idle) startGesture(s, dir);
  s.lastT = t;
  const ema = s.ema ? s.ema + W.ema * (a - s.ema) : a;
  s.dec = s.ema && ema < s.ema ? s.dec + 1 : 0;
  s.inc = s.lastA && a > s.lastA ? s.inc + 1 : 0;
  s.ema = ema; s.lastA = a;
  s.peak = Math.max(s.peak, ema);
  if (s.coasting) {
    if (s.inc >= W.rise || (a >= W.push * s.coastMin && a >= W.pushMin)) {
      startGesture(s, dir);
      s.ema = s.peak = s.lastA = a;
    } else {
      s.coastMin = Math.min(s.coastMin, a);
      return 0;
    }
  } else if (s.stepped > 0 && s.dec >= W.decay && s.ema < W.coast * s.peak) {
    s.coasting = true; s.coastMin = a; s.acc = 0;
    return 0;
  }
  s.acc = Math.max(-W.threshold, Math.min(W.threshold, s.acc + px));
  if (Math.abs(s.acc) >= W.threshold - 1e-9 && t - s.lastStep >= W.stepGap) {
    s.acc -= dir * W.threshold; s.stepped++; s.lastStep = t;
    return dir;
  }
  return 0;
}

/** Feed one wheel event. `steps`: stations to turn now (positive: deltaY > 0, the board's off + 1). `wait`: call
 *  wheelFlush this many ms later (an isolated event is judged then). */
export function wheelFeed(s: WheelState, e: WheelInput, page = 300): { steps: number; wait: number } {
  const raw = Math.abs(e.dy) >= Math.abs(e.dx) ? e.dy : e.dx;
  const px = raw * (e.mode === 1 ? W.line : e.mode === 2 ? page : 1);
  if (!px) return { steps: 0, wait: 0 };
  let steps = 0;
  const p = s.pending;
  if (p) {
    s.pending = null;
    if (e.mode === 0 && e.t - p.t < W.notchGap && Math.sign(px) === Math.sign(p.px)) {
      // Not alone: it began a stream. The gap before it decides whether that stream continues an earlier one.
      steps += stream(s, p.t, p.px);
      steps += stream(s, e.t, px);
      return { steps, wait: 0 };
    }
    steps += notch(s, p.t, p.px);
  }
  if (e.mode !== 0) return { steps: steps + notch(s, e.t, px), wait: 0 };
  if (e.t - s.lastT >= W.notchGap) {
    s.pending = { t: e.t, px };
    return { steps, wait: W.notchGap };
  }
  return { steps: steps + stream(s, e.t, px), wait: 0 };
}

/** Judge a waiting isolated event once NOTCH_GAP has passed with nothing after it: a notch. */
export function wheelFlush(s: WheelState, t: number) {
  const p = s.pending;
  if (!p || t - p.t < W.notchGap - 1e-6) return 0;
  s.pending = null;
  return notch(s, p.t, p.px);
}
