import { useSyncExternalStore } from 'react';
import { oc, type OCState } from '../store';
import type { ConvId } from '../store/types';
import { canRemoveFromOrganic, removeFromOrganic } from '../organic/drag/remove';
import { register } from '../debug/api';
import type { Msg } from '../i18n';

export type OrbVariant = 'A' | 'B' | 'C';
export const VARIANTS: OrbVariant[] = ['A', 'B', 'C'];
export const VARIANT_NAMES: Record<OrbVariant, string> = { A: 'Track group', B: 'Overview row', C: 'More bead' };
export type TrackLayout = 'grouped' | 'flat';
export const TRACK_LAYOUTS: TrackLayout[] = ['grouped', 'flat'];
/** Sub-agents on the right track (the board's three). */
export const BLK_MAX = 3;

const KEY = 'oc.orbDetailVariant';
const TRACK_LAYOUT_KEY = 'oc.orbDetailTrackLayout';
let current: OrbVariant = (() => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'A' || v === 'B' || v === 'C' ? v : 'A';
  } catch { return 'A'; }
})();
const subs = new Set<() => void>();
function subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
export function getOrbVariant(): OrbVariant { return current; }
export function setOrbVariant(v: OrbVariant) {
  if (v !== 'A' && v !== 'B' && v !== 'C') return;
  current = v;
  try { localStorage.setItem(KEY, v); } catch { /* storage blocked: the choice lasts this session */ }
  subs.forEach(f => f());
}
export function useOrbVariant(): OrbVariant {
  return useSyncExternalStore(subscribe, getOrbVariant);
}
register('orbDetailVariant', v => {
  if (typeof v === 'string') setOrbVariant(v.toUpperCase() as OrbVariant);
  return current;
});

// The 'computed' / 'fixed' spacing preference (oc.orbDetailTrack) is gone: the rail is the original board's five
// stations (W6-11, leftTrack.ts).

let trackLayout: TrackLayout = (() => {
  try { return localStorage.getItem(TRACK_LAYOUT_KEY) === 'flat' ? 'flat' : 'grouped'; }
  catch { return 'grouped'; }
})();
export function getTrackLayout() { return trackLayout; }
export function setTrackLayout(layout: TrackLayout) {
  if (layout === trackLayout) return;
  trackLayout = layout;
  try { localStorage.setItem(TRACK_LAYOUT_KEY, layout); } catch { /* storage blocked: session preference */ }
  subs.forEach(f => f());
}
export function useTrackLayout() { return useSyncExternalStore(subscribe, getTrackLayout); }
register('orbDetailTrackLayout', layout => {
  if (layout === 'grouped' || layout === 'flat') setTrackLayout(layout);
  return trackLayout;
});

const BELL_ICON = 'M7 2.3v1.2M3.3 10.2h7.4l-.9-1.3V6.5a2.8 2.8 0 0 0-5.6 0v2.4zM5.9 11.9a1.2 1.2 0 0 0 2.2 0';
export const ICONS = {
  pin: 'M7 9.5V13M3.6 9.5h6.8L9.2 6V2H4.8v4z',
  archive: 'M1.8 2.6h10.4v2.6H1.8zM2.8 5.2v6.2h8.4V5.2M5.4 7.8h3.2',
  more: 'M3.2 7h.01M7 7h.01M10.8 7h.01',
  bell: BELL_ICON,
  manage: 'M4.5 3.5h7M4.5 7h7M4.5 10.5h7M2 3.5h.01M2 7h.01M2 10.5h.01',
  pencil: 'M2.5 9.5 2 12l2.5-.5 7.3-7.3a1.4 1.4 0 0 0-2-2zM8.6 3.4l2 2',
  body: 'M11.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0zM8.6 3.2a6.4 6.4 0 0 0-3.2 7.6',
  colour: 'M7 1.8c-1.3 2.1-3.6 4.4-3.6 6.5a3.6 3.6 0 0 0 7.2 0C10.6 6.2 8.3 3.9 7 1.8z',
};

export type PickerId = 'planet' | 'colour' | 'notify' | 'more';
/** `label`: an English msgid, translated where it is drawn (OrbDetail.tsx). */
export const EDIT_PICKERS: readonly { id: 'planet' | 'colour' | 'notify'; label: Msg; icon: string; y: number }[] = [
  { id: 'planet', label: 'Body', icon: ICONS.body, y: 46 },
  { id: 'colour', label: 'Colour', icon: ICONS.colour, y: 80 },
  { id: 'notify', label: 'Notifications', icon: ICONS.bell, y: 114 },
];

export type MenuId = 'focused' | 'exit-focused' | 'split' | 'exit-split' | 'swap' | 'sidechat' | 'remove';
/** `label`, `big`, `small`, `hint`: English msgids, translated where they are drawn (OrbDetail.tsx); `big` is
 *  English as is when it is an Organic name (Focused, Split). `disabledReason` comes from the store's split check
 *  (English; compared below as English, drawn through tr()). */
interface MenuItem {
  id: MenuId; label: Msg; big: Msg | 'Focused' | 'Split'; small: Msg; icon: string;
  hint?: Msg; disabledReason?: string;
}
const MENU: Record<MenuId, MenuItem> = {
  focused: { id: 'focused', label: 'Open in Focused', big: 'Focused', small: 'orbface|Open in',
    icon: 'M4.2 2h5.6v10H4.2zM2 4.5v5M12 4.5v5' },
  'exit-focused': { id: 'exit-focused', label: 'Exit Focused', big: 'Focused', small: 'orbface|Exit',
    icon: 'M4.2 2h5.6v10H4.2zM2.8 5l-2 2 2 2M11.2 5l2 2-2 2' },
  split: { id: 'split', label: 'Open in Split', big: 'Split', small: 'orbface|Open in',
    hint: 'Choose a conversation to split with',
    icon: 'M1.8 2.2h4.4v9.6H1.8zM7.8 2.2h4.4v9.6H7.8z' },
  'exit-split': { id: 'exit-split', label: 'Exit Split', big: 'Split', small: 'orbface|Exit',
    icon: 'M1.8 2.2h4.4v9.6H1.8zM8.4 7h4.4M10.6 4.8 12.8 7l-2.2 2.2' },
  swap: { id: 'swap', label: 'Swap into Column', big: 'orbface|Swap', small: 'orbface|Into the column',
    icon: 'M4.5 12V2M2.5 4l2-2 2 2M9.5 2v10M7.5 10l2 2 2-2' },
  sidechat: { id: 'sidechat', label: 'New Sidechat', big: 'orbface|Sidechat', small: 'orbface|New',
    icon: 'M2 2.8h10v6.4H6.6L4 11.6V9.2H2zM7 4.4v3.2M5.4 6h3.2' },
  remove: { id: 'remove', label: 'Remove from Organic', big: 'orbface|Remove', small: 'orbface|From Organic',
    icon: 'M2.6 4h8.8M5.4 4V2.6h3.2V4M3.8 4l.6 7.4h5.2l.6-7.4' },
};

// An orb promoted on the way into detail still comes in on the right, as from its Dock menu.
const promoted = new Set<ConvId>();
export function noteEntered(conv: ConvId, from: ConvId | null) {
  if (from && from !== conv) promoted.add(conv);
  else promoted.delete(conv);
}

/** Buttons, face words and actions share the same live eligibility. */
export function menuItems(conv: ConvId, s: OCState, width = window.innerWidth, height = window.innerHeight): MenuItem[] {
  const { arrangement, columns, dock, full } = s.layout;
  const inColumn = columns.includes(conv);
  if (!s.conversations[conv] || s.conversations[conv].parentId || (!inColumn && !dock.includes(conv))) return [];
  const items = [MENU[arrangement === 'focused' && full === conv ? 'exit-focused' : 'focused']];
  if (arrangement === 'split' && inColumn) items.push(MENU['exit-split']);
  else {
    const available = s.splitAvailability(conv, width, height);
    if (available.on) items.push(MENU.split);
    // A narrow rail omits Split. With no partner, keep the reason discoverable.
    else if (available.why !== 'Needs a wider window') items.push({ ...MENU.split, disabledReason: available.why });
  }
  if (arrangement === 'auto' && full && full !== conv) items.push(MENU.swap);
  items.push(MENU.sidechat);
  if (canRemoveFromOrganic(conv)) items.push(MENU.remove);
  return items;
}

export function runMenu(id: MenuId, conv: ConvId) {
  const s = oc(), { dock, full } = s.layout;
  if (!menuItems(conv, s).some(m => m.id === id && !m.disabledReason)) return;
  switch (id) {
    case 'swap':
      if (dock.includes(conv) && full) s.swapIntoColumn(conv, full);
      else s.focusColumn(conv);
      break;
    case 'focused': s.openFocused(conv); break;
    case 'exit-split': s.focusColumn(conv); s.openAuto(); break;
    case 'exit-focused': s.openAuto(); break;
    case 'split': s.requestSplit(conv, promoted.has(conv)); break;
    case 'sidechat': s.newSidechat(conv); break;
    case 'remove': removeFromOrganic(conv); break;
  }
}

/** One bead on the left track: its station (y), size and where the others tuck while its fan is open (board DOTS; a
 *  bead with no dot steps out). The opening stagger comes from the station a bead stands on, top first (W6-09,
 *  engine.ts fromTop), no longer from the bead: ≡ first at 0.4 was the old bottom-up order. */
export interface BeadDef { id: string; y: number; d: number; dots?: Record<number, number> }

/** Grouped (the default): the ≡ bead, then the manage set behind it (Pin, Archive), then the menu. The rail shows
 *  either the main set (≡ and the menu) or the manage set (≡ as Back, Pin, Archive) on the same arc (W5-31, board 6;
 *  engine.ts rankIn). `y` is unused there: the rail places them (leftTrack.ts). */
export const MANAGEMENT_BEADS = 3;
export function groupedBeads(menu: readonly MenuId[]): BeadDef[] {
  return [
    { id: 'manage', y: 42, d: 21 },
    { id: 'pin', y: 42, d: 21 },
    { id: 'archive', y: 42, d: 21 },
    ...menu.map(id => ({ id, y: 42, d: 18 })),
  ];
}

/** The board's five (OPT.y, OPT.d / colD, G.bead, DOTS). */
const BOARD: BeadDef[] = [
  { id: 'planet', y: 46, d: 26, dots: { 1: 210, 2: 215, 3: 220, 4: 225 } },
  { id: 'colour', y: 80, d: 18, dots: { 0: 14, 2: 208, 3: 215, 4: 222 } },
  { id: 'notify', y: 114, d: 26, dots: { 0: 11, 1: 19, 3: 210, 4: 218 } },
  { id: 'pin', y: 148, d: 26 },
  { id: 'archive', y: 182, d: 26 },
];

export function beadLayout(v: OrbVariant, menu: readonly MenuId[]): BeadDef[] {
  if (v === 'B') return BOARD.map(b => ({ ...b }));
  if (v === 'C') {
    // The five move up 12-20 (pitch 32 from 34) so More, after Archive, clears the capsule's left end.
    const y = [34, 66, 98, 130, 162];
    return [
      { ...BOARD[0], y: y[0], dots: { 1: 205, 2: 210, 3: 215, 4: 220, 5: 225 } },
      { ...BOARD[1], y: y[1], dots: { 0: 14, 2: 203, 3: 210, 4: 217, 5: 224 } },
      { ...BOARD[2], y: y[2], dots: { 0: 11, 1: 19, 3: 203, 4: 211, 5: 219 } },
      { ...BOARD[3], y: y[3] }, { ...BOARD[4], y: y[4] },
      { id: 'more', y: 194, d: 24, dots: { 0: 11, 1: 17, 2: 23, 3: 29, 4: 35 } },
    ];
  }
  // A: the board's five at 21 (colour 15), pitch 22.5, from 19; a tick; the group at 16, pitch 18.5, from 134. The
  // last one ends at y 216, clear of the capsule's left end.
  const main = BOARD.map((b, i) => ({ ...b, y: 19 + 22.5 * i, d: b.id === 'colour' ? 15 : 21 }));
  const group = menu.map((id, k) => ({ id, y: 134 + 18.5 * k, d: 16 }));
  return [...main, ...group];
}
