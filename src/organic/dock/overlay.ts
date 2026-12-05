// Overlay plumbing for L2's overlays (Peek, orb menu, LL hover): the portal root, outside presses that only close
// (U19: they never reach what is underneath), and the Dock's live pose for hit tests. Owner: L2.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ConvId } from '../../store/types';

/** Live, on-screen state shared by the Dock, its tooltip and Peek. Written by the Dock's frame, never by React. */
export const dockLive = {
  /** Current (magnified) orb circles in window px, and `v`: how much of the planet shows (L1 crossing.ts: below 1
   *  while it is out of sight crossing an input). While v < 1 the circle glides along the planet's slot spring
   *  instead of following its jump, so whatever rides it (its Dock constellation, L4's Tide beside it) never jumps;
   *  hit tests skip a planet that hardly shows. */
  orbs: new Map<ConvId, { cx: number; cy: number; d: number; v: number }>(),
  /** Peek's glass in window px while it is shown. */
  peekRect: null as DOMRect | null,
  /** Peek holds itself open while its reply field has focus or text. */
  peekHold: false,
  /** Called after every Dock frame (things that follow a Dock planet: its Constellation). */
  followers: new Set<() => void>(),
  /** Trash surfaces and the tooltip that yields to their live bounds. */
  tipSurfaces: [] as (HTMLElement | null)[],
  placeTip: null as (() => void) | null,
};

export interface DockYield {
  /** The trash or one of its Undo surfaces is on screen (L4 DragController.trashOut()). */
  trashOut: boolean;
  /** Where a raised Tide card stands (its target, window px), or null (L4 NotifyController). */
  tideRaised: { x: number; y: number; w: number; h: number } | null;
}
/** What a Dock Constellation plate gives way to besides a drag (C-L4-5, L2-10). L4's controllers write it from their
 *  frames through noteDockYield; React reads it with useSyncExternalStore (subscribeDockYield / dockYield). */
let yieldNow: DockYield = { trashOut: false, tideRaised: null };
const yieldWatch = new Set<() => void>();
export const dockYield = () => yieldNow;
export function subscribeDockYield(f: () => void) { yieldWatch.add(f); return () => { yieldWatch.delete(f); }; }
export function noteDockYield(patch: Partial<DockYield>) {
  const next = { ...yieldNow, ...patch };
  const a = yieldNow.tideRaised, b = next.tideRaised;
  const same = next.trashOut === yieldNow.trashOut && (a === b || (!!a && !!b && Math.abs(a.x - b.x) < 1
    && Math.abs(a.y - b.y) < 1 && Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1));
  if (same) return;
  yieldNow = next;
  for (const f of [...yieldWatch]) { try { f(); } catch { /* a reader must never break the writer's frame */ } }
}

/** `#oc-overlays`, once it is in the document (it mounts with OrganicView, after the lanes' layers). */
export function useOverlayRoot(): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setEl(document.getElementById('oc-overlays')); }, []);
  return el;
}

/** Swallow the rest of a press (mouseup, click, contextmenu) that already closed an overlay. */
export function swallowRestOfPress() {
  const types = ['mousedown', 'mouseup', 'click', 'auxclick', 'contextmenu', 'dblclick'] as const;
  const stop = (e: Event) => {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (e.type === 'click' || e.type === 'contextmenu' || e.type === 'auxclick') done();
  };
  const done = () => { types.forEach(t => window.removeEventListener(t, stop, true)); clearTimeout(timer); };
  types.forEach(t => window.addEventListener(t, stop, true));
  const timer = window.setTimeout(done, 700);
}

/** While `active`, a press outside `inside` closes the overlay and nothing else happens (U19). */
export function useOutsidePress(active: boolean, inside: (t: Element) => boolean, dismiss: () => void) {
  const latest = useRef({ inside, dismiss });
  latest.current = { inside, dismiss };
  useEffect(() => {
    if (!active) return;
    const down = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t && latest.current.inside(t)) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      swallowRestOfPress();
      latest.current.dismiss();
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [active]);
}

/** Esc while `active`. Capture phase, so the overlay closes before anything under it sees the key. */
export function useEscape(active: boolean, onEscape: () => void) {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault(); e.stopPropagation();
      latest.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [active]);
}
