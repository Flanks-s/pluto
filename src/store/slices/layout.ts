// Mode and Organic layout. Owner: lane L1 (columns). Keep actions pure state changes;
// motion is derived in the view from before/after layouts, never stored here.
import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { Arrangement, ConvId, Mode, OrganicLayout } from '../types';
import { coreMode } from '../../shell/coreMode';
import { seedLayout } from '../../mock/seed';
import { splitCapacity } from '../../organic/layout/geometry';
import { graft, sameLayout } from '../../organic/drag/plans';
import { AUTO_MAX, applyMembers, fillAutomatic, organicIds } from '../../organic/auto/members';

type SplitAvailability = { on: true } | { on: false; why: string };

export interface LayoutSlice {
  mode: Mode;
  layout: OrganicLayout;
  /** Monotonic counter bumped on every layout change; views use it to start one transition per change. */
  layoutRev: number;
  /** Composer attachments per conversation (mock: names only), kept across column moves like the draft. */
  attachments: Record<ConvId, string[]>;
  /** The Auto layout before Focused / Split, so Back to Auto returns to it (macOS AutoScene.autoSnapshot). */
  autoSnapshot: OrganicLayout | null;
  setMode: (mode: Mode) => void;
  setArrangement: (a: Arrangement) => void;
  /** Make a column the full one (Auto), or the current one of a Split. */
  focusColumn: (id: ConvId) => void;
  /** Focused: one conversation, centred at reading width; its bar is the capsule with LL at its left end; every other
   *  conversation is a Dock planet, half on each side in screen order (M52). */
  openFocused: (id: ConvId) => void;
  /** Open a Split pair with the receiving conversation on the left and current. */
  openSplit: (receiving: ConvId, incoming: ConvId) => void;
  splitAvailability: (source: ConvId, width?: number, height?: number) => SplitAvailability;
  /** Start from an orb. The Dock menu's orb arrives on the right of the chosen conversation. */
  requestSplit: (source: ConvId, incoming?: boolean) => void;
  previewSplitChoice: (candidate: ConvId | null) => void;
  confirmSplitChoice: (candidate: ConvId) => void;
  /** Back to Auto as it was before Focused / Split, with the current conversation full. */
  openAuto: () => void;
  /** The browser Earth comes into (or leaves) the Dock: the columns make room for its rail (macOS BrowserHostLayout). */
  setBrowserOpen: (open: boolean) => void;
  /** Swap a Dock conversation into the column slot of `target` (Alt+click, drag onto orb). */
  swapIntoColumn: (dockId: ConvId, target: ConvId) => void;
  addAttachment: (id: ConvId, name: string) => void;
  removeAttachment: (id: ConvId, index: number) => void;
  clearAttachments: (id: ConvId) => void;
  resetLayout: () => void;
  // L4 (drag) addition: commit a whole layout computed by a pure plan (src/organic/drag/plans.ts: swap, Split,
  // to Dock, reorder, remove from Organic, Undo). The same plan is the drag rehearsal, so rehearsal = commit.
  // S3001-06: `autoMembers` (when given) changes Auto's member list in the same change (an editing drag).
  applyLayout: (next: OrganicLayout, autoMembers?: ConvId[] | null) => void;
}

function check(l: OrganicLayout): OrganicLayout {
  const seen = new Set<ConvId>();
  const columns = l.columns.filter(id => !seen.has(id) && seen.add(id));
  const dock = l.dock.filter(id => !seen.has(id) && seen.add(id));
  const full = l.full && columns.includes(l.full) ? l.full : columns[0] ?? null;
  const parked = l.parked?.filter(id => dock.includes(id));
  return { ...l, columns, dock, full, ...(parked?.length ? { parked } : { parked: undefined }) };
}

function splitPair(l: OrganicLayout, left: ConvId, right: ConvId): OrganicLayout {
  return { ...l, arrangement: 'split', columns: [left, right], full: left, parked: undefined,
    dock: [...l.columns, ...l.dock].filter(id => id !== left && id !== right) };
}

function splitOptions(l: OrganicLayout, source: ConvId, width: number, height: number): { candidates: ConvId[]; why?: string } {
  const screen = [...l.columns, ...l.dock];
  const empty = (why: string) => ({ candidates: [], why });
  if (!screen.includes(source)) return empty('Conversation is outside Organic');
  if (l.arrangement === 'split' && l.columns.includes(source)) return empty('Already in Split');
  if (screen.length < 2) return empty('No other chat to split with');
  const capacity = splitCapacity(width, height, l);
  if (l.arrangement === 'split') {
    if (l.columns.length >= capacity) return empty('Split is full at this width');
    return { candidates: l.columns };
  }
  if (capacity < 2) return empty('Needs a wider window');
  return { candidates: screen.filter(id => id !== source) };
}

function splitChoice(l: OrganicLayout, source: ConvId, candidate: ConvId, incoming: boolean) {
  if (l.arrangement === 'split') {
    const next = graft(l, source, l.columns.indexOf(candidate) + 1);
    return next && check(next);
  }
  return incoming ? splitPair(l, candidate, source) : splitPair(l, source, candidate);
}

function enterSplit(s: OCState, layout: OrganicLayout) {
  return {
    layout, layoutRev: s.layoutRev + 1,
    autoSnapshot: s.layout.arrangement === 'auto' ? s.layout : s.autoSnapshot,
    dragPreview: null, overlay: { kind: 'none' } as const,
  };
}

/** Fold from the right on resize, keeping the current conversation and the order of both queues. */
export function fitSplit(layout: OrganicLayout, capacity: number): OrganicLayout {
  if (layout.arrangement !== 'split' || layout.columns.length <= capacity) return layout;
  const { columns, full, dock } = layout;
  const kept = columns.slice(0, capacity);
  if (full && !kept.includes(full)) kept[capacity - 1] = full;
  return {
    ...layout, arrangement: capacity === 1 ? 'focused' : 'split', columns: kept,
    dock: [...columns.filter(id => !kept.includes(id)), ...dock],
  };
}

export const createLayoutSlice: StateCreator<OCState, [], [], LayoutSlice> = (set, get) => ({
  mode: 'organic',
  layout: coreMode === 'mock' ? seedLayout() : { arrangement: 'auto', columns: [], full: null, dock: [] },
  layoutRev: 0,
  attachments: {},
  autoSnapshot: null,
  setMode: mode => set(s => s.editingDraft ? s : ({
    mode, layoutRev: s.layoutRev + 1,
    ...(s.overlay.kind === 'splitPick' ? { dragPreview: null, overlay: { kind: 'none' } as const } : {}),
  })),
  // Used by the arrangement replay fixtures. User-facing Split commands go through requestSplit.
  setArrangement: arrangement => {
    const s = get();
    if (arrangement === 'split' && s.layout.arrangement === 'split') return;
    const cur = s.layout.full ?? s.layout.columns[0];
    if (!cur) return;
    if (arrangement === 'focused') s.openFocused(cur);
    else if (arrangement === 'auto') s.openAuto();
    else {
      const screen = [...s.layout.columns, ...s.layout.dock];
      const i = screen.indexOf(cur);
      const next = screen[i + 1] ?? screen[i - 1];
      if (next) s.openSplit(cur, next);
    }
  },
  focusColumn: id =>
    set(s => (s.layout.columns.includes(id) && s.layout.full !== id && s.layout.arrangement !== 'focused'
      ? { layout: check({ ...s.layout, full: id }), layoutRev: s.layoutRev + 1 }
      : s)),
  openFocused: id =>
    set(s => {
      const l = s.layout;
      const screen = [...l.columns, ...l.dock];
      if (!screen.includes(id) || (l.arrangement === 'focused' && l.columns[0] === id)) return s;
      return {
        autoSnapshot: l.arrangement === 'auto' ? l : s.autoSnapshot,
        layout: check({ ...l, arrangement: 'focused', columns: [id], full: id, dock: screen.filter(x => x !== id), parked: undefined }),
        layoutRev: s.layoutRev + 1,
      };
    }),
  openSplit: (receiving, incoming) =>
    set(s => {
      const l = s.layout;
      const screen = [...l.columns, ...l.dock];
      if (receiving === incoming || !screen.includes(receiving) || !screen.includes(incoming)) return s;
      if (l.arrangement === 'split' && l.columns.length === 2 && l.columns[0] === receiving && l.columns[1] === incoming) return s;
      return {
        autoSnapshot: l.arrangement === 'auto' ? l : s.autoSnapshot,
        layout: splitPair(l, receiving, incoming),
        layoutRev: s.layoutRev + 1,
      };
    }),
  splitAvailability: (source, width = window.innerWidth, height = window.innerHeight) => {
    const s = get();
    if (s.editingDraft) return { on: false, why: 'Finish editing the Organic Drawer first.' };
    const { why } = splitOptions(s.layout, source, width, height);
    return why ? { on: false, why } : { on: true };
  },
  requestSplit: (source, incoming = false) => set(s => {
    if (s.editingDraft || s.mode !== 'organic' || s.dragging || s.overlay.kind === 'splitPick') return s;
    const { candidates } = splitOptions(s.layout, source, window.innerWidth, window.innerHeight);
    if (candidates.length === 0) return s;
    if (candidates.length === 1) {
      const next = splitChoice(s.layout, source, candidates[0], incoming);
      return next ? enterSplit(s, next) : s;
    }
    return { overlay: { kind: 'splitPick', source, incoming, candidates, revision: s.layoutRev } };
  }),
  previewSplitChoice: candidate => set(s => {
    const pick = s.overlay;
    if (pick.kind !== 'splitPick' || pick.revision !== s.layoutRev) return s;
    const dragPreview = candidate !== null && pick.candidates.includes(candidate)
      ? splitChoice(s.layout, pick.source, candidate, pick.incoming) : null;
    return sameLayout(dragPreview, s.dragPreview) ? s : { dragPreview };
  }),
  confirmSplitChoice: candidate => set(s => {
    const pick = s.overlay;
    if (pick.kind !== 'splitPick') return s;
    const { candidates } = splitOptions(s.layout, pick.source, window.innerWidth, window.innerHeight);
    if (pick.revision !== s.layoutRev || !candidates.includes(candidate)) {
      return { overlay: { kind: 'none' }, dragPreview: null };
    }
    const next = splitChoice(s.layout, pick.source, candidate, pick.incoming);
    // Commit the same layout object the column and Dock springs are already drawing.
    const preview = s.dragPreview;
    return next ? enterSplit(s, preview && sameLayout(preview, next) ? preview : next) : s;
  }),
  openAuto: () =>
    set(s => {
      const l = s.layout;
      if (l.arrangement === 'auto') return s;
      const all = [...l.columns, ...l.dock];
      const cur = l.full ?? l.columns[0];
      const snap = s.autoSnapshot;
      const max = s.autoColsOverride ?? AUTO_MAX;
      let columns: ConvId[];
      if (snap) {
        columns = snap.columns.filter(id => all.includes(id));
        if (cur && !columns.includes(cur)) {
          // The current one takes the slot the full column had; that one goes to the front of the Dock.
          const fi = snap.full ? columns.indexOf(snap.full) : -1;
          if (fi >= 0) columns[fi] = cur;
          else if (columns.length < max) columns.push(cur);
          else columns[columns.length - 1] = cur;
        }
      } else {
        columns = [cur, ...all.filter(x => x !== cur)].filter(Boolean).slice(0, max) as ConvId[];
      }
      const order = snap ? [...snap.columns, ...snap.dock, ...all] : all;
      const dock = order.filter((id, i) => all.includes(id) && !columns.includes(id) && order.indexOf(id) === i);
      let layout = check({ ...l, arrangement: 'auto', columns, full: cur, dock, parked: snap?.parked });
      // S3001-06 (PLAN §F, S2902-17): back in Auto the columns fill up from the member list: an edited list in its
      // order, else the free columns from the Dock in the automatic order (running first, then the newest stopped).
      const ok = (id: ConvId) => {
        const c = s.conversations[id];
        return !!c && !c.parentId && !c.archived && id !== s.newChatDraft && !s.newChatHidden.includes(id);
      };
      const members = s.autoMembers?.filter(id => organicIds(layout).includes(id) && ok(id));
      layout = check(members?.length ? applyMembers(layout, members, max, cur)
        : fillAutomatic(layout, s.conversations, ok, max));
      return { autoSnapshot: null, layout, layoutRev: s.layoutRev + 1 };
    }),
  setBrowserOpen: open =>
    set(s => (s.source === 'live-core' || !!s.layout.browserOpen === open || (open && !s.settings.browserOn) ? s
      : { layout: check({ ...s.layout, browserOpen: open || undefined }), layoutRev: s.layoutRev + 1 })),
  swapIntoColumn: (dockId, target) =>
    set(s => {
      const { columns, dock, full, parked } = s.layout;
      const ci = columns.indexOf(target);
      const di = dock.indexOf(dockId);
      if (ci < 0 || di < 0) return s;
      const nextColumns = columns.slice();
      nextColumns[ci] = dockId;
      const nextDock = dock.slice();
      nextDock[di] = target;
      return {
        layout: check({ ...s.layout, columns: nextColumns, dock: nextDock, full: full === target ? dockId : full,
          parked: parked?.map(id => id === dockId ? target : id) }),
        layoutRev: s.layoutRev + 1,
      };
    }),
  addAttachment: (id, name) => set(s => ({ attachments: { ...s.attachments, [id]: [...(s.attachments[id] ?? []), name] } })),
  removeAttachment: (id, index) =>
    set(s => ({ attachments: { ...s.attachments, [id]: (s.attachments[id] ?? []).filter((_, i) => i !== index) } })),
  clearAttachments: id => set(s => (s.attachments[id]?.length ? { attachments: { ...s.attachments, [id]: [] } } : s)),
  resetLayout: () =>
    set(s => s.source === 'live-core' ? s : { mode: 'organic', layout: seedLayout(), layoutRev: s.layoutRev + 1, attachments: {}, autoSnapshot: null }),
  // L4 addition (see the interface). Leaving Auto keeps the Auto layout for Back to Auto; returning to Auto drops it.
  applyLayout: (next, autoMembers) =>
    set(s => ({
      // Window-level state a plan does not know about stays as it was (the browser in the Dock).
      layout: check({ ...next, browserOpen: next.browserOpen ?? s.layout.browserOpen }),
      layoutRev: s.layoutRev + 1,
      autoSnapshot: next.arrangement === 'auto' ? null : s.layout.arrangement === 'auto' ? s.layout : s.autoSnapshot,
      ...(autoMembers !== undefined ? { autoMembers } : {}),
    })),
});
