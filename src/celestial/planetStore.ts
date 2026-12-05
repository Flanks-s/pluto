// W5-28 / Drawer r2 planet allocation. Notify the store atomically with an ordinary allocation change,
// or persist the complete allocation already committed by Drawer r2 save. Mock and live use the same v2 format
// in their existing planets keys (oc-mock:planets / <scope>:planets).
import { oc, useOC, type OCState } from '../store';
import type { Conversation, ConvId, OrganicLayout, PlanetBody } from '../store/types';
import { onReset, register } from '../debug/api';
import { dockRoom } from '../organic/auto/autoStore';
import { organicIds } from '../organic/auto/members';
import { editableChat } from '../organic/drawer/editingState';
import { CONVERSATION_BODIES, conversationBody, type BodyKey } from './bodies';
import {
  cleanAlloc, firstAlloc, holdable, holderOrder, identityPatches, pickBody, planetRoom, reconcile, storedAlloc,
  type AllocWorld, type PlanetAlloc,
} from './allocation';

const MOCK_KEY = 'oc-mock:planets';
/** dockRoom's stand-in for a chat that does not exist yet (an arrival). */
const INCOMING = '\u0000incoming';

let installed = false;
let busy = false;
/** The key whose allocation is in the store; null: none loaded yet (live: before the first index page). */
let loaded: string | null = null;
/** The body each chat held last. Organic's own drawings (header, Dock) keep it for a chat that has just left Organic
 *  with it taken (a Dock ghost fading out), so Organic never draws a ring. */
const lastHeld = new Map<ConvId, PlanetBody>();

export const lastBody = (id: ConvId): BodyKey | null => lastHeld.get(id) ?? null;

const world = (s: OCState): AllocWorld => s;
const allocOf = (s: OCState): PlanetAlloc => ({ holders: s.planets, locks: s.planetLocks, reserved: s.planetReserved });

function keyOf(s: OCState): string | null {
  if (s.source === 'mock') return MOCK_KEY;
  return s.coreScope ? `${s.coreScope}:planets` : null;
}

/** Every chat Core has is in the store (the live index loads page by page; a holder not loaded yet is kept). */
const indexComplete = (s: OCState) => s.source !== 'live-core' || (!!s.coreIndexReady && !s.coreIndexMore);

function readJson(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
}

function save(key: string | null, a: PlanetAlloc) {
  if (!key) return;
  try { localStorage.setItem(key, JSON.stringify(storedAlloc(a))); }
  catch { /* private mode or blocked storage: the allocation lasts this session */ }
}

/** Commit an allocation, the identities that follow it and the chats that leave Organic, in one store change.
 *  `syncAll`: every holder's identity is checked (a saved allocation over fresh data), else only the moved ones. */
function commit(alloc: PlanetAlloc, evict: readonly ConvId[], syncAll = false) {
  const s = oc();
  const ids = Object.keys(alloc.holders).filter(id => syncAll || alloc.holders[id] !== s.planets[id]);
  const patches = identityPatches(s.conversations, alloc.holders, ids);
  const out = evict.filter(id => s.layout.dock.includes(id) && !s.layout.columns.includes(id));
  const same = alloc.holders === s.planets && alloc.locks === s.planetLocks && alloc.reserved === s.planetReserved;
  for (const [id, b] of Object.entries(alloc.holders)) lastHeld.set(id, b);
  if (same && !Object.keys(patches).length && !out.length) return;
  busy = true;
  try {
    useOC.setState(st => {
      const next: Partial<OCState> = { planets: alloc.holders, planetLocks: alloc.locks, planetReserved: alloc.reserved };
      if (Object.keys(patches).length) {
        const conversations = { ...st.conversations };
        for (const [id, p] of Object.entries(patches)) if (conversations[id]) conversations[id] = { ...conversations[id], ...p };
        next.conversations = conversations;
      }
      if (out.length) {
        // Q12: it leaves Organic (its drawer row turns grey); the Dock fades it out where it stood (DockOrbs ghost).
        const dock = st.layout.dock.filter(id => !out.includes(id));
        const parked = st.layout.parked?.filter(id => dock.includes(id));
        next.layout = { ...st.layout, dock, parked: parked?.length ? parked : undefined };
        next.layoutRev = st.layoutRev + 1;
      }
      return next;
    });
  } finally { busy = false; }
  if (!same) save(keyOf(oc()), alloc);
}

/** core/runtime.ts hash(): the live Core's default identity for a chat is IDENTITIES[hash(`${scope}:${id}`) % 11]. */
function coreHash(value: string) {
  let n = 0;
  for (const ch of value) n = (Math.imul(n, 31) + ch.charCodeAt(0)) >>> 0;
  return n;
}

/** A body picked by hand in orb detail before the first allocation of `scope` (`<scope>:orb:<id>`). The orb entry is
 *  also written when only the colour or the notifications were changed, and by New Chat for the chats the WebUI made;
 *  so a saved body counts as picked when it is not the chat's default identity and the WebUI did not make the chat. */
function storedPick(scope: string, created: readonly ConvId[], id: ConvId): PlanetBody | undefined {
  if (created.includes(id)) return undefined;
  const saved = readJson(`${scope}:orb:${id}`) as { body?: string } | null;
  const body = conversationBody(saved?.body);
  const identity = CONVERSATION_BODIES[coreHash(`${scope}:${id}`) % CONVERSATION_BODIES.length];
  return body && body !== identity ? body : undefined;
}

function legacyPicks(s: OCState): Record<ConvId, PlanetBody> {
  const out: Record<ConvId, PlanetBody> = {};
  if (s.source !== 'live-core' || !s.coreScope) return out;
  for (const id of Object.keys(s.conversations)) {
    const body = holdable(s, id) ? storedPick(s.coreScope, s.coreCreated, id) : undefined;
    if (body) out[id] = body;
  }
  return out;
}

/** The chats with a stored pick, while `scope` has no allocation yet (its first one will read the picks). The live
 *  Core lists chats 50 a page and the first allocation runs on the first page, so core/runtime.ts reads the ones that
 *  page does not list by ID: an older chat keeps its pick, and a pick of a chat that no longer exists is ignored
 *  (S0101-INT-orb-picks). Sorted, so the reads and the allocation order do not depend on storage key order. */
export function unallocatedPicks(scope: string, created: readonly ConvId[]): ConvId[] {
  const out: ConvId[] = [];
  try {
    if (cleanAlloc(readJson(`${scope}:planets`))) return out;
    const prefix = `${scope}:orb:`;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix) && storedPick(scope, created, key.slice(prefix.length))) out.push(key.slice(prefix.length));
    }
  } catch { /* blocked storage: no stored picks */ }
  return out.sort();
}

/** The saved allocation of `key` (or the first one) into the store. */
function load(s: OCState, key: string) {
  loaded = key;
  lastHeld.clear();
  const saved = cleanAlloc(readJson(key));
  const r = saved ? reconcile(saved, world(s), { gone: () => indexComplete(s) }) : firstAlloc(world(s), legacyPicks(s));
  commit(r.alloc, r.evict, true);
  save(key, allocOf(oc()));
}

const sameMembers = (a: OrganicLayout, b: OrganicLayout) => {
  const x = organicIds(a), y = organicIds(b);
  return x.length === y.length && x.every(id => y.includes(id));
};

/** Whether a change can move a planet (see the header). Cheap: runs on every store change. */
function relevant(s: OCState, prev: OCState): boolean {
  if (s.layout !== prev.layout && !sameMembers(s.layout, prev.layout)) return true;
  if (s.newChatDraft !== prev.newChatDraft || s.newChatHidden !== prev.newChatHidden) return true;
  if (s.coreIndexReady !== prev.coreIndexReady || s.coreIndexMore !== prev.coreIndexMore) return true;
  if (s.conversations !== prev.conversations) {
    const a = s.conversations, b = prev.conversations;
    let n = 0;
    for (const id in a) {
      n++;
      const c: Conversation = a[id], p: Conversation | undefined = b[id];
      if (!p || p.archived !== c.archived || p.parentId !== c.parentId) return true;
    }
    if (n !== Object.keys(b).length) return true;
  }
  return false;
}

/** Chats that came into Organic with this change (or became chats there: a New Chat draft's first message). */
function enteredOf(s: OCState, prev: OCState): Set<ConvId> {
  const before = new Set(organicIds(prev.layout).filter(id => holdable(prev, id)));
  return new Set(organicIds(s.layout).filter(id => holdable(s, id) && !before.has(id)));
}

function onChange(s: OCState, prev: OCState) {
  if (busy || s.editingDraft) return;
  if (s.source === 'live-core') {
    if (s.coreScope !== prev.coreScope && loaded) {
      // Another Core: its own allocation comes with its index.
      loaded = null;
      lastHeld.clear();
      busy = true;
      try { useOC.setState({ planets: {}, planetLocks: [], planetReserved: {} }); } finally { busy = false; }
    }
    const key = keyOf(s);
    if (loaded !== key) {
      if (key && Object.keys(s.conversations).length) load(oc(), key);
      return;
    }
  }
  // Editing commits layout, bodies, identities, locks and reservations in the same notification.
  if (s.planets !== prev.planets || s.planetLocks !== prev.planetLocks || s.planetReserved !== prev.planetReserved) {
    for (const [id, b] of Object.entries(s.planets)) lastHeld.set(id, b);
    save(keyOf(s), allocOf(s));
    return;
  }
  if (!prev.editingDraft && !relevant(s, prev)) return;
  const r = reconcile(allocOf(s), world(s), {
    entered: enteredOf(s, prev),
    left: organicIds(prev.layout).filter(id => !organicIds(s.layout).includes(id)),
    gone: id => !!prev.conversations[id] || prev.editingDepartures.includes(id) || indexComplete(s),
  });
  commit(r.alloc, r.evict);
}

/** Orb detail hand-pick. Actual protection is set by the editing draft's explicit lock. */
export function pickPlanet(conv: ConvId, body: PlanetBody) {
  const s = oc();
  if (s.editingDraft || !holdable(s, conv) || !conversationBody(body)) return false;
  const r = reconcile(pickBody(allocOf(s), conv, body), world(s), { gone: () => indexComplete(s) });
  commit(r.alloc, r.evict);
  return oc().planets[conv] === body;
}

/** Q12: may a chat come into Organic now (`id` undefined: one that does not exist yet)? Organic holds at most as many
 *  chats as there are planets to give (11) and as the Dock row has room for (`dockRoom`, user 11-30 answer 2);
 *  `asColumn`: it would be the only column, so the Dock's room does not matter. */
export function organicRoom(id?: ConvId, asColumn = false): boolean {
  try {
    const s = oc();
    if (id && organicIds(s.layout).includes(id)) return true;
    return planetRoom(allocOf(s), s, id) && (asColumn || dockRoom(s.layout, id ?? INCOMING));
  } catch (err) {
    console.warn('[planets.organicRoom] ignored error', err);
    return true;
  }
}

/** Place an already indexed arrival, checking the layout and allocation at the moment it can land. */
export function placeOrganicArrival(id: ConvId, columnWhenEmpty = false) {
  const s = oc();
  const { layout } = s;
  if (s.editingDraft || !editableChat(s, id) || organicIds(layout).includes(id)) return;
  const asColumn = columnWhenEmpty && !layout.full;
  if (!organicRoom(id, asColumn)) return;
  if (asColumn) s.applyLayout({ ...layout, columns: [id], full: id });
  else s.applyLayout({ ...layout, dock: [...layout.dock, id] });
}

export function installPlanets() {
  if (installed || typeof window === 'undefined') return;
  if (new URLSearchParams(location.search).get('window') === 'settings') return;
  installed = true;
  const s = oc();
  if (s.source === 'mock') load(s, MOCK_KEY);
  useOC.subscribe(onChange);
  onReset(() => {
    try { localStorage.removeItem(MOCK_KEY); } catch { /* optional */ }
    const n = oc();
    if (n.source === 'mock') load(n, MOCK_KEY);
  });
  // Drivers (mock): the allocation, the list, the cap, a hand pick.
  register('planets', () => {
    const n = oc();
    // room: Organic can give a newcomer a planet; dock: the Dock row has room for one more (the other half of the cap).
    return { holders: n.planets, locks: n.planetLocks, reserved: n.planetReserved, order: holderOrder(n), room: planetRoom(allocOf(n), n),
      dock: dockRoom(n.layout, INCOMING) };
  });
  register('planets.pick', (conv: unknown, body: unknown) => {
    if (typeof conv !== 'string' || typeof body !== 'string') return false;
    return pickPlanet(conv, body as PlanetBody);
  });
  register('planets.room', (conv: unknown) => organicRoom(typeof conv === 'string' ? conv : undefined));
}

installPlanets();
