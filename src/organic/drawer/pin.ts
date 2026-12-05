import { useSyncExternalStore } from 'react';
import { oc, useOC } from '../../store';
import { onReset, register } from '../../debug/api';
import { dropIntoWellNow, onDropIntoWell, wellMouth } from './r3/contract';

type Pt = { x: number; y: number };

/** Board numbers (Drawer.dc.html). */
export const PIN = {
  /** The well's snap radius and pull (board R2 48, pull .65; contract wellMouth). */
  reach: 48, pull: 0.65,
  /** The menu's Pin: the drawer opens first (its cards fan out over 600 ms), then the button travels into the well
   *  (board autoPin was la = H_R, 640 ms ease after 60 ms) and drops in. */
  autoOpen: 520, autoTravel: 700,
} as const;
/** Board EASE (Drawer.dc.html EASE). */
export const EASE = 'cubic-bezier(.32,.72,.24,1)';

export type PinPhase =
  | 'idle'     // nothing (the drawer may float)
  | 'hand'     // the button is pressed (and maybe carried) over the floating drawer
  | 'auto';    // the menu's Pin: the button travels into the well by itself

export interface PinState {
  phase: PinPhase;
  /** The button's centre while it is in the hand (as drawn, pulled toward the well), and where it was pressed. */
  button: Pt | null;
  from: Pt | null;
  near: boolean;
  slow: number;
}

let st: PinState = { phase: 'idle', button: null, from: null, near: false, slow: 1 };
const subs = new Set<() => void>();
function set(p: Partial<PinState>) {
  st = { ...st, ...p };
  for (const f of [...subs]) { try { f(); } catch { /* a reader never breaks the gesture (rule 12) */ } }
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const pinState = () => st;
export function usePin(): PinState { return useSyncExternalStore(subscribe, pinState); }
/** One field of the gesture's state: the reader re-renders only when that field changes. */
export function usePinField<K extends keyof PinState>(k: K): PinState[K] {
  return useSyncExternalStore(subscribe, () => st[k]);
}
export function subscribePin(f: () => void) { return subscribe(f); }

let timers: number[] = [];
function later(fn: () => void, ms: number) {
  timers.push(window.setTimeout(() => { try { fn(); } catch (e) { console.error('[oc.pin]', e); } }, ms * st.slow));
}
function clearLater() { timers.forEach(clearTimeout); timers = []; }

// ───── the well ─────

/** The pointer `p` is inside the well's snap radius (board targetAt: the well is hit by the pointer). */
export function inWell(p: Pt, vh = innerHeight): boolean {
  const W = wellMouth(vh);
  return Math.hypot(p.x - W.x, p.y - W.y) <= W.r;
}
/** Where the button is drawn for the pointer at `p`: inside the snap radius it is pulled toward the well's centre
 *  (board moveTo: k = (1 − d / r) × pull; the well itself never moves). */
export function wellPull(p: Pt, vh = innerHeight): Pt {
  const W = wellMouth(vh), d = Math.hypot(p.x - W.x, p.y - W.y);
  if (d > W.r) return p;
  const k = (1 - d / W.r) * W.pull;
  return { x: p.x + (W.x - p.x) * k, y: p.y + (W.y - p.y) * k };
}

// ───── the gesture ─────

/** The gesture owns the screen (the drawer must not close under it). */
export function pinBusy() { return st.phase === 'hand' || st.phase === 'auto'; }

/** A left press on the action button with the floating drawer up (the button opened it in the same task if it was
 *  closed): the button is in the hand at `at`, its home. */
export function pinPress(at: Pt) {
  if (st.phase !== 'idle') return;
  clearLater();
  set({ phase: 'hand', button: { ...at }, from: { ...at }, near: false });
}
/** The button moved in the hand: `at` is where it is drawn, `near` whether the pointer is in the well's reach. */
export function pinFollow(at: Pt, near: boolean) {
  if (st.phase !== 'hand') return;
  const b = st.button;
  if (!b || Math.abs(b.x - at.x) > 0.05 || Math.abs(b.y - at.y) > 0.05 || near !== st.near) set({ button: at, near });
}
/** Let go at `at` (where the button is drawn): inside the well it drops in (the journey takes it); else nothing. */
export function pinDrop(at: Pt, pointer: Pt): 'well' | null {
  if (st.phase !== 'hand') return null;
  const into = inWell(pointer);
  set({ phase: 'idle', button: null, from: null, near: false });
  if (!into) return null;
  dropIntoWellNow({ ...at });
  return 'well';
}
/** The press ended without a drop into the well (a short press, a release elsewhere, Esc, the window lost focus). */
export function pinCancel() {
  if (st.phase === 'hand') set({ phase: 'idle', button: null, from: null, near: false });
}

export function autoPin(): boolean {
  const s = oc();
  if (s.mode !== 'organic' || s.editingDraft || s.newChatDraft || s.dragging) return false;
  if (st.phase !== 'idle') return false;
  clearLater();
  const go = () => {
    if (oc().overlay.kind !== 'drawer') return;
    set({ phase: 'auto', button: null, from: null, near: true });
    later(() => {
      if (st.phase !== 'auto') return;
      const W = wellMouth(innerHeight);
      set({ phase: 'idle', near: false });
      dropIntoWellNow({ x: W.x, y: W.y });
    }, PIN.autoTravel);
  };
  if (s.overlay.kind !== 'drawer') { s.openOverlay({ kind: 'drawer' }); later(go, PIN.autoOpen); } else go();
  return true;
}

/** Where the gesture draws the action button now, with how it gets there (the menu's Pin carrying it into the well).
 *  null: the button is its own (home, or in the hand). */
export function pinButton(_vw: number, vh: number): { x: number; y: number; scale: number; transition: string } | null {
  if (st.phase !== 'auto') return null;
  const W = wellMouth(vh), ms = (v: number) => Math.round(v * st.slow);
  return { x: W.x, y: W.y, scale: 1, transition: `transform ${ms(640)}ms ${EASE} ${ms(60)}ms` };
}

// The floating drawer closed under the hand (a short press on the floating drawer, a mode switch): nothing is left half
// way. A Peek opened from a drawer row keeps the drawer up under it (W5-09), so it counts as the drawer.
const drawerUp = (o: { kind: string; from?: string }) => o.kind === 'drawer' || (o.kind === 'peek' && o.from === 'drawer');
useOC.subscribe((s, prev) => {
  if (s.overlay === prev.overlay && s.mode === prev.mode) return;
  if ((st.phase === 'hand' || st.phase === 'auto') && (!drawerUp(s.overlay) || s.mode !== 'organic')) {
    clearLater();
    set({ phase: 'idle', button: null, from: null, near: false });
  }
});

onReset(() => { clearLater(); set({ phase: 'idle', button: null, from: null, near: false }); });

/** Checks only: the drops into the well this page saw (a stub journey until lane D4b registers the real one). */
const drops: Pt[] = [];
register('pin', (arg: unknown) => {
  if (arg && typeof arg === 'object' && 'slow' in arg) set({ slow: Math.max(1, Number((arg as { slow: number }).slow) || 1) });
  else if (arg === 'auto') autoPin();
  else if (arg === 'stub') onDropIntoWell(at => { drops.push({ ...at }); });
  return { phase: st.phase, button: st.button, from: st.from, near: st.near, reach: PIN.reach, well: wellMouth(innerHeight),
    slow: st.slow, drops: drops.slice() };
});
