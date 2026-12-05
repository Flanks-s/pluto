// The action button carried over the floating Drawer (lane D4a): where it is drawn and what it is over, written by
// LLButton on each pointer move, read by the Drawer's float layers (FloatLayers.tsx: the drop leads, triangles,
// grooves, orb rings, the trash) and the well's hint. Board: Drawer.dc.html `fdrag` / `fhover`.
// Per-move values go to imperative listeners (no React render per move); React readers re-render only when the drag
// starts or ends or the thing under the button changes.
import { useSyncExternalStore } from 'react';
import type { ConvId } from '../../../store/types';

/** What the button is over (board targetAt): the well, the trash, an input bubble or a Dock planet. */
export interface FloatHover { kind: 'well' | 'trash' | 'bubble' | 'orb'; id?: ConvId }
export interface FloatDrag {
  dragging: boolean;
  /** The button's centre as drawn (pulled toward the well or a groove), window px. */
  bx: number;
  by: number;
  hv: FloatHover | null;
}

let st: FloatDrag = { dragging: false, bx: 0, by: 0, hv: null };
const moves = new Set<(d: FloatDrag) => void>();
const changes = new Set<() => void>();
let key = '';
const keyOf = (d: FloatDrag) => `${d.dragging ? 1 : 0}|${d.hv ? `${d.hv.kind}:${d.hv.id ?? ''}` : ''}`;

export const floatDrag = () => st;
export function setFloatDrag(p: Partial<FloatDrag>) {
  st = { ...st, ...p };
  for (const f of [...moves]) { try { f(st); } catch { /* rule 12 */ } }
  const k = keyOf(st);
  if (k !== key) { key = k; for (const f of [...changes]) { try { f(); } catch { /* rule 12 */ } } }
}
/** Called on every write (each pointer move while carried). */
export function onFloatDrag(fn: (d: FloatDrag) => void) { moves.add(fn); return () => { moves.delete(fn); }; }
/** React: the drag's on/off and its target (`dragging|kind:id`). */
export function useFloatKey(): string {
  return useSyncExternalStore(f => { changes.add(f); return () => { changes.delete(f); }; }, () => key);
}
