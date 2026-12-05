// Crossings in the Dock row and the header row (coordinator 11-27, L1-08 / L1-06, U28: nothing slips behind an input
// or runs over another header). Owner: L1.
//
// When a layout change would carry a Dock planet across an input (Focused <-> Split: the planets beside the capsule
// go to the bank at the right end and back), or an input would sweep over a planet where it is, the planet fades and
// shrinks a little where it stands before anything reaches it, moves while out of sight and comes back at its new
// slot once that is clear. Planets that cross nothing slide as before. Header capsules that would pass over one
// another do the same: the one that moves farther fades for the crossing. The column engine makes the plan when a
// change starts (it knows every input's place now and where it is going) and, when something would be reached at
// once, holds the columns for CROSS.hold so the fade is done first; the Dock (L2's DockOrbs) reads the plan.
import type { ConvId } from '../../store/types';

export const CROSS = {
  /** Out of sight: a critically damped spring to 0 (under 0.1 after ~0.1 s, never in one frame). */
  out: { response: 0.16, damping: 1 },
  /** Back in at the new place. */
  in: { response: 0.24, damping: 1 },
  /** Scale at opacity 0 (a planet shrinks a little as it fades). */
  scale: 0.8,
  /** Columns wait this long when one of their inputs or headers would reach a fading thing at once (s). */
  hold: 0.12,
  /** "Clear" is this far from an input's glass or another header (px). */
  margin: 6,
} as const;

export interface Span { l: number; r: number; y0: number; y1: number }
export interface Circle { cx: number; cy: number; d: number }

/** The Dock's plan for the layout change that just started (made by the column engine, read by the Dock). */
export const dockCrossing = {
  /** performance.now() / 1000 when the plan was made. */
  at: -1,
  /** Planets that fade out where they are and come back at their new slot. */
  cross: new Set<ConvId>(),
  /** Planets arriving in the Dock on a slot an input is still on or passing over: they start out of sight. */
  wait: new Set<ConvId>(),
  /** Whether a planet at `c` is clear of every input now and of the way each input still has to go. */
  clear: (_c: Circle): boolean => true,
  /** The plan if it was made for the change happening now (within `fresh` s), else nothing to do. */
  take(now: number, fresh = 0.6): { cross: Set<ConvId>; wait: Set<ConvId> } {
    if (now - this.at > fresh) return { cross: new Set(), wait: new Set() };
    const out = { cross: this.cross, wait: this.wait };
    this.cross = new Set(); this.wait = new Set(); this.at = -1;
    return out;
  },
};

/** The x span a circle occupies, widened by the margin, and its y extent. */
export const circleSpan = (c: Circle, margin: number = CROSS.margin): Span =>
  ({ l: c.cx - c.d / 2 - margin, r: c.cx + c.d / 2 + margin, y0: c.cy - c.d / 2, y1: c.cy + c.d / 2 });

export const meets = (a: Span, b: Span) => a.l < b.r && b.l < a.r && a.y0 < b.y1 && b.y0 < a.y1;

/** Everything a thing covers on its way from `a` to `b` (the row only: x widened, y the union). */
export const sweep = (a: Span, b: Span): Span =>
  ({ l: Math.min(a.l, b.l), r: Math.max(a.r, b.r), y0: Math.min(a.y0, b.y0), y1: Math.max(a.y1, b.y1) });
