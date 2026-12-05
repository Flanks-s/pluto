
/** Seconds. */
export const HOVER = {
  /** Nothing at all changes for this long. */
  wait: 0.4,
  /** Slow ease-in from 0 to `threshold`. */
  creep: 0.65,
  /** Progress at which the hover counts as intent. */
  threshold: 0.3,
  /** Fast ease-out from `threshold` to 1. */
  finish: 0.24,
  /** Exponent of the creep (p = threshold * u^exp): slow first, so moving away early costs nothing. */
  exp: 2.2,
  /** Fold-away time before / after the threshold. */
  retractEarly: 0.14,
  retractLate: 0.22,
  /** A shown hint waits this long after the pointer leaves before it folds (so crossing a gap never flickers). */
  grace: 0.14,
  /** Warm hand-off glide between neighbours. */
  scan: 0.3,
} as const;

export const HOVER_DONE = HOVER.wait + HOVER.creep + HOVER.finish;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
export const easeInOutQuad = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/** Progress 0..1 after resting `t` seconds on a target. */
export function hoverProgress(t: number): number {
  if (t <= HOVER.wait) return 0;
  const u = (t - HOVER.wait) / HOVER.creep;
  if (u < 1) return HOVER.threshold * Math.pow(u, HOVER.exp);
  return HOVER.threshold + (1 - HOVER.threshold) * easeOutCubic((t - HOVER.wait - HOVER.creep) / HOVER.finish);
}

/** The inverse of `hoverProgress`: how long a rest takes to reach progress `p`. */
function curveTimeOf(p: number): number {
  if (p <= 0) return 0;
  if (p < HOVER.threshold) return HOVER.wait + HOVER.creep * Math.pow(p / HOVER.threshold, 1 / HOVER.exp);
  const x = Math.min(1, (p - HOVER.threshold) / (1 - HOVER.threshold));
  return HOVER.wait + HOVER.creep + HOVER.finish * (1 - Math.cbrt(1 - x));
}

export type HoverPhase = 'idle' | 'wait' | 'creep' | 'commit' | 'shown' | 'grace' | 'retract';

export type HoverFrame<K> = {
  /** The target the hint belongs to (kept while it folds away). */
  key: K | null;
  /** The pointer is on `key` now. */
  live: boolean;
  /** 0..1 along the curve (or folding back). */
  p: number;
  phase: HoverPhase;
  /** Past the threshold: counts as intent. */
  committed: boolean;
  /** A warm hand-off in progress: 0..1 and the sine bump (0 at both ends, 1 midway) the view turns into blur. */
  scan: { from: K; to: K; u: number; bump: number } | null;
  /** The key whose content to draw (swaps at the scan's midpoint). */
  shown: K | null;
};

/** Seconds-based state machine; the caller feeds `performance.now() / 1000`. */
export class HoverIntent<K> {
  private key: K | null = null;
  private live = false;
  private since = 0;
  private leftAt = 0;
  private leftP = 0;
  private scanFrom: K | null = null;
  private scanAt = 0;
  private shownKey: K | null = null;

  enter(key: K, now: number) {
    if (this.live && this.key === key) return;
    const prev = this.frame(now);
    const warm = prev.key !== null && prev.key !== key && prev.committed && (prev.live || prev.phase === 'grace' || prev.phase === 'retract');
    if (warm) {
      this.scanFrom = prev.key;
      this.scanAt = now;
      this.since = now - HOVER_DONE;
    } else if (prev.key === key && prev.p > 0) {
      // The same target again before its hint folded away (the pointer slipped off and back within the grace or the
      // retract): carry on along the curve from where the hint is, never from zero (a one-frame drop; S3001-02).
      this.since = now - curveTimeOf(prev.p);
    } else {
      this.scanFrom = null;
      this.shownKey = key;
      this.since = now;
    }
    this.key = key;
    this.live = true;
  }

  leave(key: K, now: number) {
    if (!this.live || this.key !== key) return;
    this.leftP = this.frame(now).p;
    this.leftAt = now;
    this.live = false;
  }

  /** Forget everything at once (a press, a drag, Peek opening). */
  reset() {
    this.key = null;
    this.live = false;
    this.scanFrom = null;
    this.shownKey = null;
    this.leftP = 0;
  }

  frame(now: number): HoverFrame<K> {
    let p = 0;
    let phase: HoverPhase = 'idle';
    if (this.key !== null && this.live) {
      const t = now - this.since;
      p = hoverProgress(t);
      phase = t < HOVER.wait ? 'wait' : p < HOVER.threshold ? 'creep' : p < 0.999 ? 'commit' : 'shown';
    } else if (this.key !== null) {
      const late = this.leftP >= HOVER.threshold;
      const t = now - this.leftAt - (late ? HOVER.grace : 0);
      if (t < 0) { p = this.leftP; phase = 'grace'; }
      else {
        const r = t / (late ? HOVER.retractLate : HOVER.retractEarly);
        if (r < 1) { p = this.leftP * (1 - easeOutCubic(r)); phase = 'retract'; }
      }
    }
    let scan: HoverFrame<K>['scan'] = null;
    if (this.scanFrom !== null && this.key !== null) {
      const u = clamp01((now - this.scanAt) / HOVER.scan);
      if (u >= 1) { this.scanFrom = null; this.shownKey = this.key; }
      else {
        scan = { from: this.scanFrom, to: this.key, u: easeInOutQuad(u), bump: Math.sin(Math.PI * u) };
        if (u >= 0.5) this.shownKey = this.key;
      }
    }
    if (phase === 'idle') { this.key = null; this.shownKey = null; }
    return { key: this.key, live: this.live, p, phase, committed: p >= HOVER.threshold, scan, shown: this.shownKey ?? this.key };
  }

  /** Something still moves (the caller keeps its frame loop running only while this is true). */
  busy(now: number): boolean {
    const f = this.frame(now);
    return f.key !== null && (f.phase !== 'shown' || f.scan !== null || !f.live);
  }
}
