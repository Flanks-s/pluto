// Drawer r2 state transitions. The floating drawer is an overlay and r2 editing is a draft in useOC.
// S0101-03: the r2 editing stage (src/organic/drawer/editing/) replaced the S3001 pinned presentation; drawerPinned is
// now just "editing mode is up" for the action button's code, and pinning the drawer means entering editing mode.
import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { ConvId } from '../types';
import { toDraft, type ArrangementDraft } from '../../organic/drawer/arrangement';
import { discardArrangement, pruneDraft, saveArrangement, savedArrangement } from '../../organic/drawer/editingState';

export interface DrawerSlice {
  editingDraft: ArrangementDraft | null;
  /** Internal journal for the editor. Runtime arrivals replay in arrival order against the exit layout. */
  editingArrivals: ReadonlyMap<ConvId, () => void>;
  editingDepartures: readonly ConvId[];
  deferOrganicArrival: (id: ConvId, arrive: () => void) => boolean;
  /** Enter r2 editing. False if Organic cannot enter now. Calling again keeps the current draft. */
  enterEditing: () => boolean;
  /** Save or discard and close the drawer. False only for an invalid save. */
  exitEditing: (save: boolean) => boolean;
  /** Apply a pure draft edit. False for a refused edit or when editing is closed. */
  editArrangement: (edit: (draft: ArrangementDraft) => ArrangementDraft) => boolean;
  /** S0101-03: editing mode's bottom row is laid out as the position index (input bubbles shrunk to the left, the
   *  Dock spread out). Set by the editing stage 700 ms into the entry (board bars delay); off with the draft. */
  editingRow: boolean;
  setEditingRow: (on: boolean) => void;
  /** Editing mode is up (set with the draft, cleared on exit); read by the action button's code. */
  drawerPinned: boolean;
  /** The action button is being carried: the drawer shows its ghost fan with the slot as a drop target. */
  llCarry: boolean;
  /** Pinned drawer: the slot card shows the action button's details (a click on the action button toggles it). */
  drawerDetails: boolean;
  /** Auto's members in order; null = never edited by hand (Auto fills itself: running, newest stopped, older). */
  autoMembers: ConvId[] | null;
  /** R2 belt setting; null keeps the shipped Auto default. */
  autoColsOverride: number | null;
  /** S0101-03: r2 replaced pinning: this enters editing mode (enterEditing). */
  pinDrawer: () => boolean;
  unpinDrawer: () => void;
  setLLCarry: (v: boolean) => void;
  toggleDrawerDetails: () => void;
  setAutoMembers: (ids: ConvId[] | null) => void;
}

export const createDrawerSlice: StateCreator<OCState, [], [], DrawerSlice> = (set, get) => {
  const noArrivals = new Map<ConvId, () => void>();
  const noDepartures: readonly ConvId[] = [];
  const close = { editingDraft: null, editingArrivals: noArrivals, editingDepartures: noDepartures,
    drawerPinned: false, editingRow: false, llCarry: false, dragPreview: null,
    overlay: { kind: 'none' } as const };
  return {
    editingDraft: null,
    editingArrivals: noArrivals,
    editingDepartures: noDepartures,
    deferOrganicArrival: (id, arrive) => {
      const s = get();
      if (!s.editingDraft) return false;
      if (!s.editingArrivals.has(id)) set({ editingArrivals: new Map(s.editingArrivals).set(id, arrive) });
      return true;
    },
    enterEditing: () => {
      const s = get();
      if (s.editingDraft) return true;
      if (s.mode !== 'organic' || s.newChatDraft || s.dragging || (s.source === 'live-core' && !s.coreIndexReady)) return false;
      const saved = savedArrangement(s);
      set({ ...close, drawerPinned: true, drawerDetails: true, editingDraft: pruneDraft(s, toDraft(saved)) });
      return true;
    },
    exitEditing: save => {
      const s = get();
      if (!s.editingDraft) return true;
      const result = save ? saveArrangement(s, s.editingDraft) : discardArrangement(s);
      if (!result) return false;
      set({ ...result, ...close, mode: 'organic' });
      // The completed edit is visible to every subscriber before the normal arrival paths run.
      for (const arrive of s.editingArrivals.values()) arrive();
      return true;
    },
    editArrangement: update => {
      const draft = get().editingDraft;
      if (!draft) return false;
      const next = update(draft);
      if (next === draft) return false;
      set({ editingDraft: next });
      return true;
    },
    editingRow: false,
    setEditingRow: on => { if (get().editingDraft && get().editingRow !== on) set({ editingRow: on }); },
    drawerPinned: false,
    llCarry: false,
    drawerDetails: true,
    autoMembers: null,
    autoColsOverride: null,
    pinDrawer: () => get().enterEditing(),
    unpinDrawer: () => { if (!get().editingDraft) set({ drawerPinned: false }); },
    setLLCarry: llCarry => set({ llCarry }),
    toggleDrawerDetails: () => set(s => ({ drawerDetails: !s.drawerDetails })),
    setAutoMembers: autoMembers => set(autoMembers === null ? { autoMembers, autoColsOverride: null } : { autoMembers }),
  };
};
