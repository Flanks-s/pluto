import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { Conversation, ConvId, OrganicLayout, PlanetBody } from '../types';
import { coreModelChoice, newCoreModelChoice } from '../../organic/composer/models';
import { CONVERSATION_BODIES, IDENTITY_TINTS } from '../../celestial/bodies';
import { incomingBody, tintOf } from '../../celestial/allocation';
import { AUTO_MAX } from '../../organic/auto/members';

export interface NewChatSlice {
  /** Open the New Chat draft (or take the open one up again). Returns its id, or null when refused (Organic Focused /
   *  Split). */
  newChat: () => ConvId | null;
  /** The open draft, if any: in the store and on screen, but not a conversation until its first message. */
  newChatDraft: ConvId | null;
  /** A draft opened in Normie still owes Organic its LL entry. Keep the layout its mode flight comes into. */
  newChatPendingArrival: OrganicLayout | null;
  arriveNewChatInOrganic: () => void;
  /** Drafts not to be listed as conversations: the open one, and a closed one until its column has gone. */
  newChatHidden: ConvId[];
  /** Esc in the draft's composer (macOS cancelNewChat): the draft goes, the columns come back as they were. */
  closeNewChat: () => void;
  /** Bind the first submission's Core thread while keeping its column and local appearance. */
  bindCoreNewChat: (draft: ConvId, conversation: Conversation) => void;
  /** Debug Reset (M-RESET; src/normie/newChat.ts calls it from onReset, after the store is re-seeded): no draft open,
   *  no words kept, nothing pending. */
  resetNewChat: () => void;
}

/** How long a closed draft's data stays for its column to leave (L1's exit; macOS close spring 0.36). */
const RETIRE_MS = 1200;

export const NEW_CHAT_TITLE = 'New Chat';

// Identity order: celestial/bodies CONVERSATION_BODIES (macOS OrbIdentity order), tints from OrbTint as the seed and
// L4's / L3's arrival tables use them. The Moon is the satellites', Earth the browser's: never a conversation's.
export const IDENTITIES: { body: PlanetBody; color: string }[] =
  CONVERSATION_BODIES.map(body => ({ body, color: IDENTITY_TINTS[body]! }));

/** Where the New Chat goes (see the header). `id` may already be on screen (a New Chat taken up again). */
export function placeNewChat(l: OrganicLayout, id: ConvId, mode: 'organic' | 'normie'): OrganicLayout | null {
  if (l.arrangement !== 'auto' && mode === 'organic') return null;
  // Already a column (a New Chat taken up again): it only becomes the full / current one.
  if (l.columns.includes(id)) return l.full === id ? l : { ...l, full: id };
  const cols = l.columns.slice();
  const dock = l.dock.filter(x => x !== id);
  const cur = l.full && cols.includes(l.full) ? l.full : cols[0];
  if (!cur) return { ...l, columns: [id], full: id, dock };
  cols[cols.indexOf(cur)] = id;
  return { ...l, columns: cols, full: id, dock: [cur, ...dock], newChatFull: id };
}

const titleFrom = (text: string) => {
  const line = text.split('\n').map(s => s.trim()).find(Boolean) ?? '';
  return line.length > 60 ? `${line.slice(0, 59)}…` : line || NEW_CHAT_TITLE;
};

let serial = 0;

const hasMessage = (c: Conversation | undefined) => !!c && c.items.some(it => it.kind === 'user');

/** A Core receipt replaces the selected draft record and its ID in one store update. */
export function coreNewChatBinding(state: OCState, previous: OCState) {
  const draft = previous.newChatDraft;
  const thread = state.layout.full;
  if (state.source === 'live-core' && draft && previous.layout.full === draft && thread && thread !== draft &&
      !state.newChatDraft && !state.conversations[draft] && state.conversations[thread]) return { draft, thread };
}

export const createNewChatSlice: StateCreator<OCState, [], [], NewChatSlice> = (set, get, api) => {
  /** New Chats that have not had a message yet (for the title). */
  const fresh = new Set<ConvId>();
  /** The layout before the open draft came in, and the columns it pushed into the Dock. */
  let before: OrganicLayout | null = null;
  let displaced: ConvId[] = [];
  /** The words of a draft that was closed, for the next one (macOS keeps them). */
  let kept = '';

  /** Closed drafts whose data goes once their column has left. */
  const retiring = new Set<number>();

  const forget = () => { before = null; displaced = []; };

  /** The draft closes: its words are kept, the layout `next` applied, its data dropped once its column has gone. */
  const retire = (id: ConvId, next: OrganicLayout | null) => {
    kept = get().conversations[id]?.draft ?? '';
    forget();
    // Not open any more before the layout moves, so that change does not read as leaving it again.
    set({ newChatDraft: null, newChatPendingArrival: null });
    if (next) get().applyLayout(next);
    const timer = window.setTimeout(() => {
      retiring.delete(timer);
      const s = get();
      const hidden = s.newChatHidden.filter(x => x !== id);
      const c = s.conversations[id];
      const placed = s.layout.columns.includes(id) || s.layout.dock.includes(id);
      if (c && !placed && !hasMessage(c)) {
        const conversations = { ...s.conversations };
        delete conversations[id];
        const attachments = { ...s.attachments };
        delete attachments[id];
        fresh.delete(id);
        set({ conversations, attachments, newChatHidden: hidden });
      } else {
        set({ newChatHidden: hidden });
      }
    }, RETIRE_MS);
    retiring.add(timer);
  };

  /** Ids that still exist, other than the draft. */
  const keep = (id: ConvId) => (x: ConvId) => x !== id && !!get().conversations[x];

  /** The layout from before the draft (what went meanwhile left out, what arrived meanwhile at the Dock's front), with
   *  `pick` as the full one when it is a column there. */
  const restored = (id: ConvId, cur: OrganicLayout, from: OrganicLayout, pick: ConvId | null): OrganicLayout => {
    const ok = keep(id);
    const columns = from.columns.filter(ok);
    const dock = from.dock.filter(ok);
    const known = new Set([...columns, ...dock]);
    const extra = [...cur.columns, ...cur.dock].filter(x => ok(x) && !known.has(x));
    const full = pick && columns.includes(pick) ? pick
      : from.full && columns.includes(from.full) ? from.full : columns[0] ?? null;
    return {
      ...cur, arrangement: from.arrangement, columns, dock: [...extra, ...dock], full,
      newChatFull: from.newChatFull, parked: from.parked?.filter(x => ok(x) && dock.includes(x)),
    };
  };

  /** Left because another column became full (or it left the columns). Auto keeps what the user did and brings the
   *  columns the draft pushed out back while there is room; elsewhere the old layout with the user's pick. */
  const leftFor = (id: ConvId, cur: OrganicLayout, from: OrganicLayout): OrganicLayout => {
    const pick = cur.full && cur.full !== id ? cur.full : null;
    if (from.arrangement !== 'auto' || cur.arrangement !== 'auto') {
      const r = restored(id, cur, from, pick);
      if (!pick || r.columns.includes(pick) || !r.dock.includes(pick) || !r.full) return r;
      // The pick was in the Dock (Normie: its row): it takes the full one's place, as selecting it does.
      const columns = r.columns.map(x => (x === r.full ? pick : x));
      return { ...r, columns, full: pick, dock: [r.full, ...r.dock.filter(x => x !== pick)] };
    }
    const ok = keep(id);
    const columns = cur.columns.filter(ok);
    const dock = cur.dock.filter(ok);
    for (const d of displaced) {
      if (columns.length >= (get().autoColsOverride ?? AUTO_MAX)) break;
      const k = dock.indexOf(d);
      if (k < 0 || columns.includes(d)) continue;
      dock.splice(k, 1);
      const at = from.columns.indexOf(d);
      columns.splice(at < 0 ? columns.length : Math.min(at, columns.length), 0, d);
    }
    const full = pick && columns.includes(pick) ? pick
      : from.full && columns.includes(from.full) ? from.full : columns[0] ?? null;
    // Brought back: out of the parked rail; the ones parked before the draft stay parked.
    const parked = cur.parked?.filter(x => ok(x) && dock.includes(x));
    return { ...cur, columns, dock, full, newChatFull: from.newChatFull, parked: parked?.length ? parked : undefined };
  };

  /** No longer a draft (Reset took it, or its first message made it a conversation). */
  const settle = (id: ConvId, keepWords: boolean) => {
    if (get().newChatDraft !== id) return;
    forget();
    if (!keepWords) kept = '';
    set({ newChatDraft: null, newChatPendingArrival: null, newChatHidden: get().newChatHidden.filter(x => x !== id) });
  };

  api.subscribe(st => {
    // First message: the title becomes its first line. Deferred out of the store's notification loop.
    if (fresh.size) {
      for (const id of [...fresh]) {
        const c = st.conversations[id];
        if (!c) { fresh.delete(id); continue; }
        const first = c.items.find(it => it.kind === 'user');
        if (!first) continue;
        fresh.delete(id);
        if (c.title === NEW_CHAT_TITLE) {
          const title = titleFrom(first.text);
          queueMicrotask(() => get().patchConversation(id, { title }));
        }
      }
    }
    const id = st.newChatDraft;
    if (!id) return;
    const c = st.conversations[id];
    // Reset took it: nothing to restore, nothing to keep. Its first message: a conversation now, where it stands.
    if (!c || hasMessage(c)) { queueMicrotask(() => settle(id, false)); return; }
    const left = (l: OrganicLayout) =>
      l.full !== id || !l.columns.includes(id) || (!!before && l.arrangement !== before.arrangement);
    if (left(st.layout)) {
      // Judged again when it runs: newChat itself sets the draft a moment before its layout.
      queueMicrotask(() => {
        const s = get();
        if (s.newChatDraft === id && left(s.layout)) retire(id, before ? leftFor(id, s.layout, before) : null);
      });
    }
  });

  return {
    newChatDraft: null,
    newChatPendingArrival: null,
    arriveNewChatInOrganic: () => {
      if (get().newChatPendingArrival) set({ newChatPendingArrival: null });
    },
    newChatHidden: [],
    newChat: () => {
      const s = get();
      if (s.editingDraft) return null;
      if (s.source === 'live-core' && s.core?.info?.readOnly !== false) return null;
      const l = s.layout;
      // Already open: it only takes the focus again (macOS newChat).
      const open = s.newChatDraft;
      if (open && s.conversations[open] && l.columns.includes(open)) return open;
      let n = ++serial;
      while (s.conversations[`NC${n}`]) n = ++serial;
      const id = `NC${n}`;
      const next = placeNewChat(l, id, s.mode);
      if (!next) return null;
      const cur = l.full ? s.conversations[l.full] : undefined;
      // W5-28 (S3002-06): New Chat follows the planet allocation: its identity is the planet it will take when its first
      // message makes it a chat in Organic (a free one, else the last one in the list: celestial/allocation.ts).
      const body = incomingBody({ holders: s.planets, locks: s.planetLocks, reserved: s.planetReserved }, s);
      const who = { body, color: tintOf(body) };
      const conv: Conversation = {
        id, title: NEW_CHAT_TITLE, project: cur?.project, projectKey: cur?.projectKey, coreCwd: cur?.coreCwd,
        body: who.body, color: who.color, contextUsed: 0,
        run: 'idle', items: [], subAgents: [], model: s.core?.info?.writeMode === 'allowlist' ? coreModelChoice('gpt-6.1-terra', 'max') :
          s.source === 'live-core' ? newCoreModelChoice(cur?.model) : cur ? { ...cur.model } : { name: 'GPT-6.1 Sol', effort: 'High' },
        draft: kept, queued: [], unread: 0, updatedMinutesAgo: 0,
      };
      if (s.source === 'mock') fresh.add(id);
      before = l;
      displaced = l.columns.filter(x => !next.columns.includes(x));
      // Data first, then the layout (L4's newConversation does the same): the new id appears in a column, never in
      // the Dock first, so L4's Dock arrival does not play for it.
      set({
        conversations: { ...s.conversations, [id]: conv }, newChatDraft: id, newChatHidden: [...s.newChatHidden, id],
        newChatPendingArrival: s.mode === 'normie' ? l : null,
      });
      get().applyLayout(next);
      return id;
    },
    resetNewChat: () => {
      for (const t of retiring) window.clearTimeout(t);
      retiring.clear();
      forget();
      fresh.clear();
      kept = '';
      set({ newChatDraft: null, newChatPendingArrival: null, newChatHidden: [] });
    },
    closeNewChat: () => {
      const s = get();
      const id = s.newChatDraft;
      if (!id || hasMessage(s.conversations[id])) return;
      retire(id, before ? restored(id, s.layout, before, null) : null);
    },
    bindCoreNewChat: (id, conversation) => {
      const s = get();
      const real = conversation.id;
      const { [id]: submission, ...remainingWrites } = s.coreWrites;
      const coreWrites = submission ? { ...remainingWrites, [real]: submission } : s.coreWrites;
      if (s.newChatDraft !== id) {
        set({ conversations: { ...s.conversations, [real]: conversation }, coreWrites });
        return;
      }
      const { [id]: local, ...conversations } = s.conversations;
      const map = (ids: ConvId[]) => ids.filter(x => x !== real).map(x => x === id ? real : x);
      const layout = { ...s.layout, columns: map(s.layout.columns), dock: map(s.layout.dock),
        parked: s.layout.parked && map(s.layout.parked), full: s.layout.full === id ? real : s.layout.full,
        ...(s.layout.newChatFull === id ? { newChatFull: real } : {}) };
      forget();
      kept = '';
      set({ conversations: { ...conversations, [real]: { ...conversation, draft: local?.draft ?? conversation.draft } },
        coreWrites,
        newChatDraft: null, newChatPendingArrival: null, newChatHidden: s.newChatHidden.filter(x => x !== id),
        layout, layoutRev: s.layoutRev + 1 });
    },
  };
};
