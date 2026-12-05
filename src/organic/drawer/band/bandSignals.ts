import { useSyncExternalStore } from 'react';
import type { ConvId } from '../../../store/types';

type Listener = () => void;

export type BandTip = 'tag' | 'lock' | 'drop' | null;
let tip: BandTip = null;
const tipListeners = new Set<Listener>();
const subscribeTip = (f: Listener) => { tipListeners.add(f); return () => { tipListeners.delete(f); }; };
export function setBandTip(next: BandTip) {
  if (next === tip) return;
  tip = next;
  tipListeners.forEach(f => { try { f(); } catch { /* a listener never breaks the band */ } });
}
export const bandTip = () => tip;
export function useBandTip(): BandTip { return useSyncExternalStore(subscribeTip, bandTip); }

/** What a tag shows for its chat's live activity: a label, an optional progress ring (0..1) and count ("2/4"), or a
 *  finished mark. Drawn with the shipped notify icon styles (notify.css .l4n-ic-ring / .l4n-ic-done). */
export interface TagActivity { label: string; progress?: number; count?: string; done?: boolean }
export interface TagActivitySource { get: (id: ConvId) => TagActivity | null; subscribe: (f: Listener) => () => void }

const empty: TagActivitySource = { get: () => null, subscribe: () => () => {} };
let source: TagActivitySource = empty;
let version = 0;
const activityListeners = new Set<Listener>();
let unhook: (() => void) | null = null;
const bump = () => { version++; activityListeners.forEach(f => { try { f(); } catch { /* never breaks the band */ } }); };

/** Replace the live-activity source (null = none). */
export function setTagActivitySource(next: TagActivitySource | null) {
  unhook?.();
  source = next ?? empty;
  unhook = source.subscribe(bump);
  bump();
}
export function tagActivity(id: ConvId): TagActivity | null {
  try { return source.get(id); } catch { return null; }
}
/** Re-render on any activity change; read each tag with tagActivity(id) during render. */
const subscribeActivity = (f: Listener) => { activityListeners.add(f); return () => { activityListeners.delete(f); }; };
const activityVersion = () => version;
export function useTagActivityVersion(): number {
  return useSyncExternalStore(subscribeActivity, activityVersion);
}

// 4. Springy moves (Drawer r3, board springUntil): for 900 ms after the Kuiper belt hands a planet over, the band's
//    planets, names and orbits and the stage's bottom row move on SPRING_P over 640 ms instead of EASE over 520, in the
//    same frames, so every planet stays under its bubble (W6-26). Read at render time by both.
let springUntil = 0;
let reducedQ: MediaQueryList | null = null;
const reducedMotion = () => {
  try { if (typeof window === 'undefined') return false; reducedQ ??= window.matchMedia('(prefers-reduced-motion: reduce)'); return reducedQ.matches; }
  catch { return false; }
};
export function markSpringy(ms = 900) { springUntil = performance.now() + ms; }
export const springy = () => !reducedMotion() && performance.now() < springUntil;
/** The bottom row's and the band's shared move: duration (ms) and curve (board MOVE / MV, EASE / EZ). */
export function moveTiming(): { ms: number; ease: string } {
  return springy() ? { ms: 640, ease: 'cubic-bezier(.34,1.32,.5,1)' } : { ms: 520, ease: 'cubic-bezier(.32,.72,.24,1)' };
}

let entry: { x: number; y: number } | null = null;
export function handOffToBand(at: { x: number; y: number } | null) { entry = at; }
/** Read once by the band when an editing session starts. */
export function takeBandEntry() { const e = entry; entry = null; return e; }
