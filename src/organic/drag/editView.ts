// What an editing drag shows besides the carried planet (S3001-06): the outcome tag, the drop zone's outline, the place
// the columns open, the drawer's "Remove from Organic" cover. The drag controller sets it when the target changes (not
// per frame); the tag's position is written per frame straight to its node (editDom.tag), like the carrier.
import { useSyncExternalStore } from 'react';
import type { ConvId } from '../../store/types';
import type { Rect } from '../layout/geometry';
import type { EditTarget } from './edit';

export interface EditView {
  /** An editing carry is on (from the lift until the drop; a refused drop keeps it through its nope). */
  carrying: boolean;
  /** A refused drop shaking where it was dropped: its tag stays up until it flies. */
  nope: boolean;
  conv: ConvId | null;
  target: EditTarget | null;
  /** The column area's outline (a join or a move). */
  area: Rect | null;
  /** The Dock tray's outline and its word (a planet leaving Auto, a row joining Organic). */
  tray: Rect | null;
  trayWord: string;
  /** The column a join opens, once the columns have been asked to make room. */
  hole: Rect | null;
}

const EMPTY: EditView = {
  carrying: false, nope: false, conv: null, target: null, area: null, tray: null, trayWord: '', hole: null,
};
let view: EditView = EMPTY;
const listeners = new Set<() => void>();

const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
const same = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h));

export const editView = {
  get: () => view,
  set(patch: Partial<EditView>) {
    const next = { ...view, ...patch };
    const unchanged = next.carrying === view.carrying && next.nope === view.nope && next.conv === view.conv
      && next.target === view.target && same(next.area, view.area) && same(next.tray, view.tray)
      && next.trayWord === view.trayWord && same(next.hole, view.hole);
    if (unchanged) return;
    view = next;
    // The page's own flag for CSS (transcripts blur while carried: board EditDrag textBlur 5 / textOp .5).
    try { document.documentElement.toggleAttribute('data-oc-edit-carry', view.carrying); } catch { /* no DOM */ }
    listeners.forEach(l => l());
  },
  clear() { editView.set(EMPTY); },
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
};

export function useEditView(): EditView {
  return useSyncExternalStore(editView.subscribe, editView.get, editView.get);
}

/** Nodes the controller writes per frame. */
export const editDom = { tag: null as HTMLElement | null };
