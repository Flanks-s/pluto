
/** Every constant of the transcript wheel feel. px, seconds; `h` is the scroller's clientHeight. */
export const WHEEL_FEEL = {
  // ---- Acceleration ----
  /** Smoothed input speed (px/s) up to which movement is exactly 1:1. A deliberate reading scroll on a MacBook
   *  trackpad or a mouse wheel runs at about 100–600 px/s; a flick starts well above 1,500. */
  onset: 800,
  /** Input speed (px/s) at which the gain ramps at its full rate (a sustained flick). */
  full: 2400,
  /** Seconds of sustained input at `full` speed for the gain to reach its ceiling: "continued" fast scrolling. */
  ramp: 0.3,
  /** Time constant (s) of the gain falling back once input slows below `onset`: it decays within a few frames. */
  decay: 0.1,
  /** Time constant (s) of the input speed estimate, about three 60 Hz events. */
  speedTau: 0.05,
  /** A pause longer than this (s), or a direction change, starts a new gesture at 1:1. Longer than any gap between
   *  macOS momentum events, shorter than a deliberate stop. */
  gestureGap: 0.16,
  /** Gain ceiling. */
  maxGain: 2,
  /** What acceleration may add, in viewports per second of gesture: about one extra page per second of fast
   *  scrolling, the Space-like part (director's bound in the S3002-01b brief). It also keeps a fast trackpad flick,
   *  already several viewports per second natively, close to its native travel. */
  maxExtra: 1,

  // ---- Rubber band at the older edge ----
  /** Asymptotic stretch (px): "tens of px". */
  bandMax: 56,
  /** Stretch per px of input at the start of the band (half the input moves the content). */
  bandResist: 0.5,
  /** While the older page is on its way the band rests at most this open: room for the 24 px loading pill at 8 px
   *  above the 18 px content inset (geometry CONTENT.above), with a few px to spare. */
  bandHold: 36,
  /** Seconds without a real push into the edge before the band lets go (two 60 Hz momentum events). */
  bandIdle: 0.09,
  /** A push smaller than this (px) neither stretches nor holds the band: the last of a momentum tail lets it go. */
  bandMinPush: 3,
  /** Nor does a push weaker than this share of the strongest one into the band so far: a fading momentum tail
   *  (macOS momentum halves in about 0.25 s) is absorbed and the band returns while it still runs, instead of
   *  creeping back against it. */
  bandFade: 0.5,
  /** Release spring: critically damped, angular frequency in rad/s; from 56 px it settles in about 0.3 s. */
  bandSpring: 20,
} as const;

export interface WheelFeelState { t: number; dir: number; speed: number; drive: number }
export const wheelFeelState = (): WheelFeelState => ({ t: -Infinity, dir: 0, speed: 0, drive: 0 });

const smoothstep = (x: number) => x * x * (3 - 2 * x);

/** How far the speed is into the fast range: 0 at `onset` and below, 1 from `full`. */
const fastness = (speed: number) => Math.min(1, Math.max(0, (speed - WHEEL_FEEL.onset) / (WHEEL_FEEL.full - WHEEL_FEEL.onset)));

/** The gain the next event would get. `drive` says the fast input has lasted (it ramps in); the current speed scales
 *  it, so the gain falls as soon as the input slows (a momentum tail ends 1:1, as natively) and the bound caps it. */
export function wheelGain(s: WheelFeelState, h: number) {
  const F = WHEEL_FEEL;
  const k = fastness(s.speed);
  if (s.drive <= 0 || k <= 0) return 1;
  const gain = 1 + (F.maxGain - 1) * smoothstep(Math.min(1, s.drive)) * smoothstep(k);
  // Bound what acceleration adds: speed × (gain − 1) ≤ maxExtra viewports per second.
  return Math.min(gain, 1 + F.maxExtra * Math.max(1, h) / s.speed);
}

/** Movement (px, signed) for one wheel delta `dy` (px, signed) at time `t` (s) in a viewport `h` px tall.
 *  The first event of a gesture and every slow event are exactly 1:1; the gain applied to an event comes from the
 *  input before it, so a single big notch is never scaled. */
export function wheelMovement(s: WheelFeelState, dy: number, t: number, h: number) {
  const F = WHEEL_FEEL;
  const dir = Math.sign(dy);
  if (!dir) return 0;
  const gap = t - s.t;
  s.t = t;
  // A gesture's first event only starts the clock: it moves 1:1 and says nothing about speed yet.
  if (!(gap >= 0 && gap <= F.gestureGap) || dir !== s.dir) {
    s.dir = dir; s.speed = 0; s.drive = 0;
    return dy;
  }
  const gain = wheelGain(s, h);
  // Event spacing, floored so a doubled event cannot spike the speed.
  const dt = Math.max(gap, 1 / 250);
  s.speed += (Math.abs(dy) / dt - s.speed) * (1 - Math.exp(-dt / F.speedTau));
  const excess = fastness(s.speed);
  s.drive = excess > 0 ? Math.min(1, s.drive + excess * dt / F.ramp) : s.drive * Math.exp(-dt / F.decay);
  if (s.drive < 1e-3) s.drive = 0;
  return dy * gain;
}

/** Band stretch (px) for `push` px of input past the edge: slope `bandResist` at 0, approaching `bandMax`. */
export function bandStretch(push: number) {
  const F = WHEEL_FEEL;
  return push <= 0 ? 0 : F.bandMax * (1 - Math.exp(-F.bandResist * push / F.bandMax));
}

/** The push (px) that gives a stretch: the inverse of bandStretch, so input continues from where the band is. */
export function bandPush(stretch: number) {
  const F = WHEEL_FEEL;
  if (stretch <= 0) return 0;
  return -F.bandMax / F.bandResist * Math.log(1 - Math.min(stretch, F.bandMax * 0.999) / F.bandMax);
}

/** One step of the critically damped release spring: offset `x` from the rest value and velocity `v`, after `dt` s. */
export function bandSpringStep(x: number, v: number, dt: number) {
  const w = WHEEL_FEEL.bandSpring, e = Math.exp(-w * dt), k = v + w * x;
  return { x: (x + k * dt) * e, v: (v - w * k * dt) * e };
}
