// Drawer r2 projection and atomic save. Layout owns position order, planet allocation owns bodies,
// and Auto owns its members and optional r2 column setting. There is no second saved arrangement.
import type { StoreApi } from 'zustand';
import type { OCState } from '../../store';
import type { ConvId, OrganicLayout } from '../../store/types';
import { identityPatches, reconcile } from '../../celestial/allocation';
import { organicIds } from '../auto/members';
import { maxCols } from './positionGeometry';
import { clampAutoCols, fromDraft, leave, type ArrangementDraft, type SavedArrangement } from './arrangement';

type ArrangementState = Pick<OCState, 'layout' | 'planets' | 'planetLocks' | 'planetReserved' |
  'autoColsOverride' | 'autoSnapshot' | 'conversations' | 'newChatDraft' | 'newChatHidden'>;

/** The editor excludes archived chats even if the main layout is still holding their seats. */
export function editableChat(s: Pick<ArrangementState, 'conversations' | 'newChatDraft' | 'newChatHidden'>, id: ConvId): boolean {
  const c = s.conversations[id];
  return !!c && !c.archived && !c.parentId && id !== s.newChatDraft && !s.newChatHidden.includes(id);
}

/** Read committed Organic positions and bodies. Focused/Split temporarily sit over the saved Auto order. */
export function savedArrangement(s: ArrangementState): SavedArrangement {
  const visible = organicIds(s.layout).filter(id => id !== s.newChatDraft && !s.newChatHidden.includes(id));
  const auto = s.layout.arrangement === 'auto' ? s.layout : s.autoSnapshot ?? s.layout;
  const arr = [...new Set([...organicIds(auto).filter(id => visible.includes(id)), ...visible])];
  const bodyOf = Object.fromEntries(arr.flatMap(id => s.planets[id] ? [[id, s.planets[id]]] : []));
  const locked = Object.fromEntries(s.planetLocks.map(id => [id, true]));
  const columns = auto.columns.filter(id => visible.includes(id)).length;
  const target = auto.arrangement !== 'auto' ? s.autoColsOverride ?? columns : columns;
  // The editor starts at most at Auto's maximum for this window (W6-24 r3, board orgLayout: min(autoCols, maxCols(W),
  // chats)); what the window can't draw waits in the Dock (Q16).
  const fit = typeof window === 'undefined' ? arr.length : maxCols(window.innerWidth);
  const autoCols = clampAutoCols(Math.min(target, fit), arr.length);
  return { arr, bodyOf, locked, reserved: s.planetReserved, autoCols };
}

/** Drop invalid tags using the same orbit rules as a user dropping them on the list. */
export function pruneDraft(s: Pick<ArrangementState, 'conversations' | 'newChatDraft' | 'newChatHidden'>, draft: ArrangementDraft) {
  for (const id of draft.orb.flatMap(o => o.tags)) if (!editableChat(s, id)) draft = leave(draft, id);
  return draft;
}

export function saveArrangement(s: OCState, draft: ArrangementDraft): Partial<OCState> | null {
  const next = fromDraft(draft);
  if (!next) return null;
  const columns = next.arr.slice(0, next.autoCols);
  const dock = next.arr.slice(next.autoCols);
  const layout = {
    ...s.layout, arrangement: 'auto' as const, columns, dock, parked: undefined, newChatFull: undefined,
    ...(s.layout.browserOpen && !s.settings.browserOn ? { browserOpen: undefined } : {}),
    full: s.layout.full && columns.includes(s.layout.full) ? s.layout.full : columns[0] ?? null,
  };
  const taken = new Set([...Object.values(next.bodyOf), ...Object.keys(next.reserved)]);
  const previouslyPlaced = new Set(organicIds(s.layout));
  const holders = Object.fromEntries(Object.entries(s.planets)
    .filter(([id, body]) => !previouslyPlaced.has(id) && !next.bodyOf[id] && !taken.has(body)));
  for (const id of next.arr) holders[id] = next.bodyOf[id]!;
  const locks = Object.keys(next.locked).filter(id => next.locked[id]);
  const { alloc } = reconcile({ holders, locks, reserved: next.reserved }, { ...s, layout }, {
    gone: id => s.editingDepartures.includes(id) || s.source !== 'live-core' || (!!s.coreIndexReady && !s.coreIndexMore),
  });
  const planets = alloc.holders;
  const patches = identityPatches(s.conversations, planets, Object.keys(planets));
  const conversations = Object.keys(patches).length ? { ...s.conversations } : s.conversations;
  for (const [id, patch] of Object.entries(patches)) conversations[id] = { ...conversations[id], ...patch };
  return {
    layout, layoutRev: s.layoutRev + 1, autoSnapshot: null, autoMembers: columns.slice(),
    autoColsOverride: next.autoCols, planets, planetReserved: alloc.reserved, planetLocks: alloc.locks,
    conversations,
  };
}

/** Apply real background departures to the committed positions when the user's draft is discarded. */
export function discardArrangement(s: OCState): Partial<OCState> {
  const left = new Set(s.editingDepartures);
  const keep = (id: ConvId) => !left.has(id);
  const strip = (l: OrganicLayout): OrganicLayout => {
    const columns = l.columns.filter(keep);
    const dock = l.dock.filter(keep);
    if (columns.length === l.columns.length && dock.length === l.dock.length) return l;
    return { ...l, columns, dock, full: l.full && keep(l.full) ? l.full : columns[0] ?? null,
      parked: l.parked?.filter(keep), newChatFull: l.newChatFull && keep(l.newChatFull) ? l.newChatFull : undefined };
  };
  let layout = strip(s.layout);
  if (layout.browserOpen && !s.settings.browserOn) layout = { ...layout, browserOpen: undefined };
  const autoSnapshot = s.autoSnapshot && strip(s.autoSnapshot);
  const autoMembers = s.autoMembers?.some(id => left.has(id)) ? s.autoMembers.filter(keep) : s.autoMembers;
  return {
    ...(layout !== s.layout ? { layout, layoutRev: s.layoutRev + 1 } : {}),
    ...(autoSnapshot !== s.autoSnapshot ? { autoSnapshot } : {}),
    ...(autoMembers !== s.autoMembers ? { autoMembers } : {}),
  };
}

const FROZEN = ['mode', 'layout', 'layoutRev', 'autoSnapshot', 'autoMembers', 'autoColsOverride', 'dragPreview',
  'planets', 'planetLocks', 'planetReserved'] as const;

/** Both slice actions and direct runtime patches pass here. Conversation data and its draft departures are
 * published together while the committed layout and allocation stay frozen until the exit transaction. */
export function guardEditing(set: StoreApi<OCState>['setState'], get: StoreApi<OCState>['getState']): typeof set {
  return (update, replace) => {
    const s = get();
    if (!s?.editingDraft) {
      if (replace) set(update as OCState | ((state: OCState) => OCState), true);
      else set(update);
      return;
    }
    let patch = typeof update === 'function' ? update(s) : update;
    if (patch === s) return;
    if (patch.editingDraft !== null) {
      if (FROZEN.some(key => Object.hasOwn(patch, key))) {
        patch = { ...patch };
        for (const key of FROZEN) delete patch[key];
      }
      if (patch.conversations || patch.editingDraft) {
        const world = patch.conversations ? { ...s, conversations: patch.conversations } : s;
        const draft = pruneDraft(world, patch.editingDraft ?? s.editingDraft);
        const departed = new Set(s.editingDepartures);
        if (patch.conversations) {
          const relevant = [...organicIds(s.layout), ...Object.keys(s.planets)];
          for (const id of relevant) {
            const vanished = s.conversations[id] && !world.conversations[id];
            if (vanished || (editableChat(s, id) && !editableChat(world, id))) departed.add(id);
          }
        }
        patch = {
          ...patch,
          ...(draft !== s.editingDraft || patch.editingDraft ? { editingDraft: draft } : {}),
          ...(departed.size !== s.editingDepartures.length ? { editingDepartures: [...departed] } : {}),
        };
      }
    }
    if (replace) set({ ...s, ...patch }, true);
    else if (Object.keys(patch).length) set(patch);
  };
}
