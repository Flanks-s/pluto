// The Dock row's rise (organic/layout/dockRise.ts: the whole bottom row goes up 12 px while a composer has the
// keyboard, or under the pointer with "Magnify Dock on hover") as `--oc-dock-rise` on one element, so a pill that
// stands a set distance over the composer rises with it (W6-45: Jump to latest keeps its 12 px over the composer in
// every state). Only the element itself gets the variable (on the transcript root it would restyle the whole list
// every frame of the rise); it is written only while the rise moves, nothing runs at rest (ARCHITECTURE rule 8).
import { useLayoutEffect, type RefObject } from 'react';
import { bindDockRise } from '../organic/layout/dockRise';

export function useDockLift(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => bindDockRise(r => { ref.current?.style.setProperty('--oc-dock-rise', `${r.px}px`); }), [ref]);
}
