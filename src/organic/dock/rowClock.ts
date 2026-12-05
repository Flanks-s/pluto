// R03 (WM02): an input bubble and a Dock planet are one thing (macOS DockNode.swift:4-7, AutoSceneTransition.swift:
// 178-182): on a layout change they move on one spring from one start. L1's column motion notes each animated change
// here (its spring and when); the Dock aims its planets' slot springs with the same spring from the same start, so
// no planet arrives early and leaves a gap beside a bubble still widening. A change the columns do not animate (a
// window resize: they re-lay at rest) leaves the Dock on its own slot spring, which keeps WM10's fly-in. Owner: L2.
import { now } from './motion';

type SpringSpec = { response: number; damping: number };

export const rowClock = { spring: { response: 0.42, damping: 0.86 } as SpringSpec, at: -Infinity, tideOnly: false };

/** L1 calls this from its layout sync when the change animates. */
export function noteRowChange(spring: SpringSpec, at = now(), tideOnly = false) {
  rowClock.spring = { response: spring.response, damping: spring.damping };
  rowClock.at = at;
  rowClock.tideOnly = tideOnly;
}

/** The spring and start for a Dock retarget at `t`: the columns' when they changed just now (same task), else null. */
export function rowChangeAt(t: number): { spring: SpringSpec; at: number; tideOnly: boolean } | null {
  return t - rowClock.at <= 0.1 ? { spring: rowClock.spring, at: rowClock.at, tideOnly: rowClock.tideOnly } : null;
}
