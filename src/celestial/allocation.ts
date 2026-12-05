import type { Conversation, ConvId, OrganicLayout, PlanetBody } from '../store/types';
import { CONVERSATION_BODIES, IDENTITY_TINTS, conversationBody, type BodyKey } from './bodies';
import { automaticOrder, organicIds } from '../organic/auto/members';
import { colourOfBody } from '../customize/catalog';
import type { ReservedBodies } from '../organic/drawer/arrangement';

export interface PlanetAlloc {
  /** Holder -> its body. At most 11 entries, no body twice. Everyone else has no planet. */
  holders: Record<ConvId, PlanetBody>;
  /** Explicit r2 locks for current holders and reserved owners. */
  locks: ConvId[];
  reserved: ReservedBodies;
}

export const EMPTY_ALLOC: PlanetAlloc = { holders: {}, locks: [], reserved: {} };

/** What the allocation reads from the store. */
export interface AllocWorld {
  conversations: Record<ConvId, Conversation>;
  layout: OrganicLayout;
  newChatDraft: ConvId | null;
  newChatHidden: ConvId[];
}

/** The body a conversation draws: its planet, the Moon for a sidechat, or null (no planet: a ring is drawn). */
export function bodyOf(s: Pick<AllocWorld, 'conversations'> & { planets: Record<ConvId, PlanetBody> },
  id: ConvId): BodyKey | null {
  const c = s.conversations[id];
  if (c?.parentId) return 'moon';
  return s.planets[id] ?? null;
}

const inOrganic = (l: OrganicLayout, id: ConvId) => l.columns.includes(id) || l.dock.includes(id);

/** May hold a planet: a real chat (not a sidechat, not an unsent New Chat draft), not archived unless it still stands
 *  in Organic (the live Core keeps an archived full column until the user moves on). */
export function holdable(w: Pick<AllocWorld, 'layout' | 'conversations' | 'newChatDraft' | 'newChatHidden'>, id: ConvId): boolean {
  const c = w.conversations[id];
  if (!c || c.parentId || id === w.newChatDraft || w.newChatHidden.includes(id)) return false;
  return !c.archived || inOrganic(w.layout, id);
}

/** Organic's chats in position order (columns, then the Dock). */
export function organicOrder(w: AllocWorld): ConvId[] {
  return organicIds(w.layout).filter(id => holdable(w, id));
}

/** The allocation list: Organic first by position, then other chats in the existing Auto fill order. */
export function holderOrder(w: AllocWorld): ConvId[] {
  const org = organicOrder(w);
  const inOrg = new Set(org);
  const others = Object.keys(w.conversations).filter(id => !inOrg.has(id) && holdable(w, id));
  return [...org, ...automaticOrder(others, w.conversations)];
}

/** Bodies neither held nor reserved, in W5-28 hand-out order. */
export function freeBodies(holders: Record<ConvId, PlanetBody>, reserved: ReservedBodies = {}): PlanetBody[] {
  const held = new Set(Object.values(holders));
  return CONVERSATION_BODIES.filter(b => !held.has(b) && !reserved[b]);
}

function give(holders: Record<ConvId, PlanetBody>, reserved: ReservedBodies, id: ConvId): boolean {
  const [body] = freeBodies(holders, reserved);
  if (!body) return false;
  holders[id] = body;
  return true;
}

/** Read the persisted allocation. v1/Q12 locks were implicit hand-picks. Keep their exact assignments. */
export function cleanAlloc(v: unknown): PlanetAlloc | null {
  if (!v || typeof v !== 'object') return null;
  const raw = v as { v?: unknown; holders?: unknown; locks?: unknown; reserved?: unknown };
  if (!raw.holders || typeof raw.holders !== 'object') return null;
  const holders: Record<ConvId, PlanetBody> = Object.create(null);
  const used = new Set<PlanetBody>();
  for (const [id, b] of Object.entries(raw.holders)) {
    const body = conversationBody(typeof b === 'string' ? b : undefined);
    if (!body || used.has(body)) continue;
    used.add(body);
    holders[id] = body;
  }
  const reserved: ReservedBodies = {};
  const owners = new Set<ConvId>();
  const locks: ConvId[] = [];
  if (raw.v === 2) {
    if (raw.reserved && typeof raw.reserved === 'object') {
      for (const body of CONVERSATION_BODIES) {
        const id = (raw.reserved as Record<string, unknown>)[body];
        if (!used.has(body) && typeof id === 'string' && id && !Object.hasOwn(holders, id) && !owners.has(id)) {
          reserved[body] = id;
          owners.add(id);
        }
      }
    }
    if (Array.isArray(raw.locks)) {
      for (const id of raw.locks) {
        if (typeof id === 'string' && Object.hasOwn(holders, id) && !locks.includes(id)) locks.push(id);
      }
    }
    locks.push(...owners);
  }
  return { holders, locks, reserved };
}

/** The r2 allocation is versioned once, beside the old layout and Auto member keys. */
export function storedAlloc(a: PlanetAlloc) {
  return { v: 2, holders: a.holders, locks: a.locks, reserved: a.reserved };
}

export interface Reconciled {
  alloc: PlanetAlloc;
  /** Chats in Organic left without a planet: they leave Organic (only a chat that pushed in, or more chats than
   *  planets from before this rule, can cause it). */
  evict: ConvId[];
  /** Holders whose body changed (given, taken, swapped). */
  moved: ConvId[];
}

export interface ReconcileOpts {
  /** Chats that came into Organic with this change (a drawer row, New Chat's first message, Normie, an arrival). */
  entered?: ReadonlySet<ConvId>;
  /** Chats that previously stood in Organic, and left in this store change. */
  left?: readonly ConvId[];
  /** A holder whose conversation is not in the store: gone for good (true), or not loaded yet (false; the live Core
   *  loads its index page by page). Default: gone. */
  gone?: (id: ConvId) => boolean;
}

/** The allocation brought up to date after a change. The only ways planets move: holders that went release theirs;
 *  every chat in Organic gets one (a free one, else the last holder's outside Organic: 2.2); free ones go down the
 *  list (2.1). */
export function reconcile(a: PlanetAlloc, w: AllocWorld, opts: ReconcileOpts = {}): Reconciled {
  const before = a.holders;
  const holders: Record<ConvId, PlanetBody> = { ...a.holders };
  const reserved = { ...a.reserved };
  const org = organicOrder(w);
  const orgSet = new Set(org);
  const gone = (id: ConvId) => !w.conversations[id] && (opts.gone?.(id) ?? true);
  for (const body of CONVERSATION_BODIES) {
    const owner = reserved[body];
    if (!owner) continue;
    // Reservations are explicit, including ones left by a deleted chat during editing.
    if (!orgSet.has(owner)) continue;
    holders[owner] = body;
    delete reserved[body];
  }
  for (const id of opts.left ?? []) {
    const body = holders[id];
    if (!body || !a.locks.includes(id) || orgSet.has(id) || gone(id)) continue;
    reserved[body] = id;
    delete holders[id];
  }
  // (b) Holders that went: archived outside Organic, a sidechat or a draft by now, or gone from the store.
  for (const id of Object.keys(holders)) {
    if (w.conversations[id] ? !holdable(w, id) : gone(id)) delete holders[id];
  }

  const order = holderOrder(w);
  const entered = opts.entered ?? new Set<ConvId>();
  const evict: ConvId[] = [];
  const unlocked = (id: ConvId) => !a.locks.includes(id);
  // Q12: every chat in Organic has a planet.
  for (const id of org) {
    if (holders[id] || evict.includes(id)) continue;
    if (give(holders, reserved, id)) continue;
    // 2.2: the last holder in the list outside Organic (holders the live Core has not loaded yet are older than any it
    // has, so they come last), skipping explicit locks.
    const outside = [...order, ...Object.keys(holders).filter(x => !w.conversations[x])]
      .filter(x => holders[x] && !orgSet.has(x) && unlocked(x));
    let from = outside.at(-1);
    // Organic is full: a chat that pushed in (New Chat, Normie, Undo) still takes the last planet in the list, and
    // that chat leaves Organic (never a column, never another newcomer). A chat that was already in without one (more
    // chats than planets from before this rule) leaves instead.
    if (!from && entered.has(id)) {
      from = org.filter(x => holders[x] && unlocked(x) && !entered.has(x) && !w.layout.columns.includes(x)).at(-1);
      if (from) evict.push(from);
    }
    if (from) { holders[id] = holders[from]; delete holders[from]; continue; }
    evict.push(id);
  }
  // 2.1: free bodies go down the list. A reserved owner already occupies a place in the allocation.
  const reservedOwners = new Set(Object.values(reserved));
  for (const id of order) {
    if (holders[id] || evict.includes(id) || reservedOwners.has(id)) continue;
    if (!give(holders, reserved, id)) break;
  }
  const locks = a.locks.filter(id => holders[id] || Object.values(reserved).includes(id));
  const moved = Object.keys(holders).filter(id => holders[id] !== before[id]);
  const same = moved.length === 0 && Object.keys(before).every(id => Object.hasOwn(holders, id)) &&
    locks.length === a.locks.length && CONVERSATION_BODIES.every(b => reserved[b] === a.reserved[b]);
  return { alloc: same ? a : { holders, locks, reserved }, evict, moved };
}

/** First allocation: preserve old explicit picks, then distribute the remaining bodies in order. */
export function firstAlloc(w: AllocWorld, picked: Record<ConvId, PlanetBody> = {}): Reconciled {
  const holders: Record<ConvId, PlanetBody> = {};
  for (const id of holderOrder(w)) {
    const body = picked[id];
    if (body && !Object.values(holders).includes(body)) holders[id] = body;
  }
  return reconcile({ ...EMPTY_ALLOC, holders }, w, { gone: () => false });
}

/** Orb detail pick. An existing lock still applies, and other people's locks/reservations protect their bodies. */
export function pickBody(a: PlanetAlloc, id: ConvId, body: PlanetBody): PlanetAlloc {
  const owner = Object.keys(a.holders).find(key => a.holders[key] === body);
  if (owner === id || a.reserved[body] || Object.values(a.reserved).includes(id) ||
      (owner && a.locks.includes(owner))) return a;
  const holders = { ...a.holders };
  if (owner) delete holders[owner];
  holders[id] = body;
  return { ...a, holders };
}

/** Q12: may `id` come into Organic? It has a planet, a planet is free, or a holder outside Organic can give one up
 *  (2.2). False: Organic is full. `id` undefined: a chat that does not exist yet (an arrival). */
export function planetRoom(a: PlanetAlloc, w: Pick<AllocWorld, 'layout'>, id?: ConvId): boolean {
  const org = new Set(organicIds(w.layout));
  if (id && org.has(id)) return true;
  if (org.size >= CONVERSATION_BODIES.length) return false;
  if (id && (a.holders[id] || Object.values(a.reserved).includes(id))) return true;
  if (freeBodies(a.holders, a.reserved).length) return true;
  return Object.keys(a.holders).some(x => x !== id && !org.has(x) && !a.locks.includes(x));
}

/** The planet a chat coming into Organic now would get (New Chat's identity, an arrival's): a free one, else the
 *  last holder's outside Organic, else the last one in Organic's Dock (Organic full). */
export function incomingBody(a: PlanetAlloc, w: AllocWorld): PlanetBody {
  const free = freeBodies(a.holders, a.reserved);
  if (free.length) return free[0];
  const org = organicOrder(w);
  const orgSet = new Set(org);
  const unlocked = (x: ConvId) => !!a.holders[x] && !a.locks.includes(x);
  const outside = [...holderOrder(w), ...Object.keys(a.holders).filter(x => !w.conversations[x])]
    .filter(x => unlocked(x) && !orgSet.has(x)).at(-1);
  const inside = org.filter(x => unlocked(x) && !w.layout.columns.includes(x)).at(-1);
  const from = outside ?? inside;
  return from ? a.holders[from] : CONVERSATION_BODIES[0];
}

/** A body's identity colour. */
export const tintOf = (body: PlanetBody) => IDENTITY_TINTS[body] ?? colourOfBody(body);

/** Whether `color` is the default colour of `body` (either identity table), i.e. nobody chose it by hand. */
function isDefaultTint(color: string, body: PlanetBody | undefined): boolean {
  if (!body) return false;
  const c = color.toLowerCase();
  return c === (IDENTITY_TINTS[body] ?? '').toLowerCase() || c === colourOfBody(body).toLowerCase();
}

/** A holder's identity follows its planet: `body` becomes the held one, and a colour that was the old body's default
 *  moves to the new body's (a colour the user picked stays). Patches for the conversations whose identity changes. */
export function identityPatches(convs: Record<ConvId, Conversation>, holders: Record<ConvId, PlanetBody>,
  ids: readonly ConvId[]): Record<ConvId, Pick<Conversation, 'body' | 'color'>> {
  const out: Record<ConvId, Pick<Conversation, 'body' | 'color'>> = {};
  for (const id of ids) {
    const c = convs[id], b = holders[id];
    if (!c || !b || c.body === b) continue;
    out[id] = { body: b, color: isDefaultTint(c.color, conversationBody(c.body)) ? tintOf(b) : c.color };
  }
  return out;
}
