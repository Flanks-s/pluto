// Transient overlays. Rule: at most one modal-ish overlay at a time; opening one closes the others.
// While any overlay is open, the Dock does not react to hover (M14), and a click outside only
// dismisses the overlay: it never reaches the column underneath (U19).
import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { ConvId } from '../types';

/** R10 orb detail: its five pages (PanelsOrbital02 FN). */
export type OrbTab = 'overview' | 'library' | 'files' | 'background' | 'outputs';

export type Overlay =
  | { kind: 'none' }
  | { kind: 'llHover'; panel: 'satellites' | 'usage' | 'account' | 'attention' }
  /** `from: 'drawer'` (W5-09, S0101-02): opened from a floating Organic Drawer row, which stays open under it. */
  | { kind: 'peek'; conv: ConvId; from?: 'drawer' }
  | { kind: 'orbMenu'; conv: ConvId; x: number; y: number }
  | { kind: 'splitPick'; source: ConvId; incoming: boolean; candidates: ConvId[]; revision: number }
  | { kind: 'modelPicker'; conv: ConvId }
  | { kind: 'permissionPicker'; conv: ConvId }
  | { kind: 'longIndex'; conv: ConvId }
  /** L1: the column header's title-capsule menu (Open in Focused / Open in Split / Back to Auto). */
  | { kind: 'islandMenu'; conv: ConvId }
  /** W19 Settings page (L3, src/settings): covers the window; `pane` is the page it opens on. */
  | { kind: 'settings'; pane?: string }
  /** R10 orb detail (was W17 Customize; L3, src/customize): the stage over the conversation's full column; `tab` is
   *  the page it opens on (Overview when missing), `rename` starts in the name. */
  | { kind: 'customize'; conv: ConvId; rename?: boolean; tab?: OrbTab }
  /** L4 (L1-04): the current column's island pinned open to its details; `panel` is the detail panel open under it. */
  | { kind: 'islandDetails'; conv: ConvId; panel?: 'subAgents' | 'changes' | 'context' | 'status' }
  /** S3001: the drawer, floating over the UI (pinned is drawerPinned, not an overlay). */
  | { kind: 'drawer' }
  /** S3001: the action button's right-click menu ("ask"), anchored at the button. */
  | { kind: 'llMenu' }
  /** S0102-08 (W6-32): a transcript image or app shot, large, with zoom and its accessibility text
   *  (src/transcript/attachments.tsx holds what it shows). */
  | { kind: 'imageView' };

export interface OverlaySlice {
  overlay: Overlay;
  /** First-time trash tip already shown and closed (per session in mock mode). */
  trashTipSeen: boolean;
  openOverlay: (o: Overlay) => void;
  closeOverlay: () => void;
  setTrashTipSeen: (v: boolean) => void;
  resetOverlays: () => void;
}

const replaceOverlay = (s: OCState, overlay: Overlay) => ({
  overlay, ...(s.overlay.kind === 'splitPick' ? { dragPreview: null } : {}),
});

export const createOverlaySlice: StateCreator<OCState, [], [], OverlaySlice> = (set) => ({
  overlay: { kind: 'none' },
  trashTipSeen: false,
  // S0101-03: in Drawer r2 editing mode the Dock's planets are on the orbit band; no Peek and no orb menu opens.
  openOverlay: overlay => set(s => (s.editingDraft && (overlay.kind === 'peek' || overlay.kind === 'orbMenu') ? s
    : replaceOverlay(s, overlay))),
  closeOverlay: () => set(s => replaceOverlay(s, { kind: 'none' })),
  setTrashTipSeen: trashTipSeen => set({ trashTipSeen }),
  resetOverlays: () => set(s => ({ ...replaceOverlay(s, { kind: 'none' }), trashTipSeen: false })),
});
