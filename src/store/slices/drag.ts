// Drag state shared with other lanes. Owner: L4. Positions and motion are never stored here (rule 1): only what
// other views must know while something is carried.
import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { ConvId, OrganicLayout } from '../types';
import type { ArrangementDraft } from '../../organic/drawer/arrangement';
import { stageLayoutOf } from '../../organic/drawer/editing/stageLayout';

export interface DragSlice {
  /** True while something is carried. The Dock must not hover-zoom, Peek or show tooltips meanwhile (M42). */
  dragging: boolean;
  /**
   * Rehearsal of where the drop would land (Split, a column going to the Dock, bar reorder). Everything placed from
   * the Organic geometry should use the shown layout, `dragPreview ?? layout` (useGeometry does), so the rehearsal
   * and the commit are the same geometry and nothing jumps on drop.
   */
  dragPreview: OrganicLayout | null;
  /** Last removal from Organic, kept for Undo. The conversation itself stays in `conversations`. */
  lastRemoved: { conv: ConvId; before: OrganicLayout } | null;
  setDragging: (v: boolean) => void;
  setDragPreview: (l: OrganicLayout | null) => void;
  setLastRemoved: (r: DragSlice['lastRemoved']) => void;
  resetDrag: () => void;
}

export const createDragSlice: StateCreator<OCState, [], [], DragSlice> = (set) => ({
  dragging: false,
  dragPreview: null,
  lastRemoved: null,
  setDragging: dragging => set({ dragging }),
  setDragPreview: dragPreview => set({ dragPreview }),
  setLastRemoved: lastRemoved => set({ lastRemoved }),
  resetDrag: () => set({ dragging: false, dragPreview: null, lastRemoved: null }),
});

/** The layout views should place things from: the rehearsal while one is shown; S0101-03: in Drawer r2 editing mode
 *  the draft's order (the stage reflows live while the committed layout stays frozen). */
export const shownLayout = (s: { dragPreview: OrganicLayout | null; layout: OrganicLayout;
  editingDraft?: ArrangementDraft | null }) =>
  s.editingDraft ? stageLayoutOf(s.layout, s.editingDraft) : s.dragPreview ?? s.layout;
