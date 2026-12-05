// Chat commands the keyboard shortcuts (and later menus) run: Archive, Pin, Mark as Unread, and the Undo they share
// (S3002-09c). Undo's scope, stated once: the last reversible app action, newest first: an archive, a pin or unpin,
// a Mark as Unread, or a removal from Organic (the trash). It never touches text in a field (the field's own undo
// keeps ⌘Z there). Live archive and unread commands use Core, while pins belong to WebUI.
import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { ConvId } from '../types';
import { removeFromOrganic, restoreRemoved } from '../../organic/drag/plans';

export interface UndoEntry { label: string; undo: () => void }

const PINS = 'oc.pins.v1';
const UNDO_DEPTH = 20;

function loadPins(): ConvId[] {
  try {
    const v = JSON.parse(localStorage.getItem(PINS) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}
function savePins(pins: ConvId[]) {
  try { localStorage.setItem(PINS, JSON.stringify(pins)); } catch { /* optional */ }
}

export interface ChatOpsSlice {
  /** Pinned chats, newest pin first; the Normie sidebar lists them under "Pinned". */
  pinned: ConvId[];
  undoStack: UndoEntry[];
  pushUndo: (entry: UndoEntry) => void;
  /** Why a chat cannot be archived now, or null when it can. */
  archiveBlocked: (id: ConvId) => string | null;
  archiveChat: (id: ConvId) => boolean;
  togglePin: (id: ConvId) => boolean;
  markUnread: (id: ConvId) => boolean;
  /** Run the newest undo entry; returns its label, or null when there is nothing to undo. */
  undoLast: () => string | null;
}

export const createChatOpsSlice: StateCreator<OCState, [], [], ChatOpsSlice> = (set, get, api) => {
  const push = (entry: UndoEntry) => set(s => ({ undoStack: [...s.undoStack, entry].slice(-UNDO_DEPTH) }));
  // A removal from Organic (drag to the trash) is undoable here too: one entry per new removal.
  api.subscribe((s, prev) => {
    const r = s.lastRemoved;
    if (!r || r === prev.lastRemoved) return;
    push({ label: 'Remove from Organic', undo: () => {
      const cur = get();
      if (cur.lastRemoved !== r) return;
      const next = restoreRemoved(cur.layout, r.before, r.conv);
      if (next) cur.applyLayout(next);
      cur.setLastRemoved(null);
    } });
  });
  return {
    pinned: loadPins(),
    undoStack: [],
    pushUndo: push,
    archiveBlocked: id => {
      const s = get(), c = s.conversations[id];
      if (!c || c.parentId || id === s.newChatDraft) return 'There is no chat to archive.';
      if (s.source === 'live-core' && (s.core?.status !== 'connected' || s.core.info?.readOnly ||
          (s.core.info?.writeMode === 'allowlist' && !s.coreCreated.includes(id)))) return 'Connect to writable Core.';
      if (s.source === 'live-core' && (c.run === 'running' || c.run === 'waiting')) return 'Wait for the current turn to finish.';
      if (c.archived) return 'This chat is already archived.';
      const inCols = s.layout.columns.includes(id);
      if (inCols && s.layout.columns.length <= 1) return 'The last column stays.';
      return null;
    },
    archiveChat: id => {
      if (get().archiveBlocked(id)) return false;
      const s = get();
      const before = s.layout;
      if (s.source === 'live-core') {
        void s.coreActions?.archive(id, true).then(ok => {
          if (ok) push({ label: 'Archive Chat', undo: () => {
            if (get().coreScope !== s.coreScope) return;
            void get().coreActions?.archive(id, false).then(restored => {
              const cur = get();
              const back = restored && restoreRemoved(cur.layout, before, id);
              if (back) cur.applyLayout(back);
            });
          } });
        });
        return !!s.coreActions;
      }
      const plan = removeFromOrganic(before, id);
      s.patchConversation(id, { archived: true });
      if (plan) s.applyLayout(plan);
      push({ label: 'Archive Chat', undo: () => {
        const cur = get();
        cur.patchConversation(id, { archived: false });
        const back = restoreRemoved(cur.layout, before, id);
        if (back) cur.applyLayout(back);
      } });
      return true;
    },
    togglePin: id => {
      const s = get();
      if (!s.conversations[id] || s.conversations[id].parentId) return false;
      const was = s.pinned.includes(id);
      const apply = (on: boolean) => set(cur => {
        const pinned = on ? [id, ...cur.pinned.filter(x => x !== id)] : cur.pinned.filter(x => x !== id);
        savePins(pinned);
        return { pinned };
      });
      apply(!was);
      push({ label: was ? 'Unpin Chat' : 'Pin Chat', undo: () => apply(was) });
      return true;
    },
    markUnread: id => {
      const c = get().conversations[id];
      if (!c || c.parentId) return false;
      const was = c.unread;
      const s = get();
      if (s.source === 'live-core') {
        if (!s.coreActions || c.archived || s.core?.info?.readOnly || s.core?.status !== 'connected') return false;
        void s.coreActions.readState(id, true).then(ok => {
          if (ok && !was) push({ label: 'Mark as Unread', undo: () => {
            if (get().coreScope === s.coreScope) void get().coreActions?.readState(id, false);
          } });
        });
        return true;
      }
      get().patchConversation(id, { unread: Math.max(1, was) });
      push({ label: 'Mark as Unread', undo: () => get().patchConversation(id, { unread: was }) });
      return true;
    },
    undoLast: () => {
      const s = get();
      if (s.editingDraft) return null;
      const entry = s.undoStack.at(-1);
      if (!entry) return null;
      set(s => ({ undoStack: s.undoStack.slice(0, -1) }));
      entry.undo();
      return entry.label;
    },
  };
};
