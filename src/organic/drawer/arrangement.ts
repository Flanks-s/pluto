// Drawer r2 (Main.dc.html, arrangement model). Saved order is columns then Dock.
// Draft orbits and check().bad/L are zero-based. Edits return a cloned draft on success,
// or the same reference when refused. Only the store may commit a draft.
import type { ConvId, PlanetBody } from '../../store/types';
import { CONVERSATION_BODIES } from '../../celestial/bodies';

/** W6-24 r3: Auto holds at most 10 columns (board AUTO_CAP); the window's own maximum ⌊(W − 430) / 250⌋ caps it
 *  further where it is drawn (positionGeometry maxCols). */
export const MAX_AUTO_COLS = 10;
export type BodyOf = Partial<Record<ConvId, PlanetBody>>;
export type Locked = Partial<Record<ConvId, boolean>>;
export type ReservedBodies = Partial<Record<PlanetBody, ConvId>>;

export interface SavedArrangement {
  arr: ConvId[];
  bodyOf: BodyOf;
  locked: Locked;
  reserved: ReservedBodies;
  autoCols: number;
}

export interface Orbit {
  tags: ConvId[];
  bodies: PlanetBody[];
}

export interface ArrangementDraft {
  orb: Orbit[];
  autoCols: number;
  locked: Locked;
  reserved: ReservedBodies;
  /** Tracks each locked pair even when its orbit temporarily has overlapping tags or bodies. */
  lockedBodyOf: BodyOf;
}

export function clampAutoCols(count: number, chats: number): number {
  return Math.max(1, Math.min(MAX_AUTO_COLS, chats, Number.isFinite(count) ? Math.round(count) : 1));
}

/** Seed a position-ordered arrangement. Picks take their places before automatic hand-out and start unlocked. */
export function initialSaved(order: readonly ConvId[], autoCols: number, picked: BodyOf = {}): SavedArrangement {
  const arr = [...new Set(order)].slice(0, CONVERSATION_BODIES.length);
  const bodyOf: BodyOf = {};
  const free = new Set(CONVERSATION_BODIES);
  for (const id of arr) {
    const body = picked[id];
    if (body && free.delete(body)) bodyOf[id] = body;
  }
  for (const id of arr) {
    if (bodyOf[id]) continue;
    const body = free.values().next().value!;
    bodyOf[id] = body;
    free.delete(body);
  }
  return { arr, bodyOf, locked: {}, reserved: {}, autoCols: clampAutoCols(autoCols, arr.length) };
}

export function toDraft(saved: SavedArrangement): ArrangementDraft {
  const lockedBodyOf: BodyOf = {};
  const orb = saved.arr.map(id => {
    const body = saved.bodyOf[id];
    if (body && saved.locked[id]) lockedBodyOf[id] = body;
    return { tags: [id], bodies: body ? [body] : [] };
  });
  const reserved = CONVERSATION_BODIES.filter(body => saved.reserved[body]);
  const used = new Set([...orb.flatMap(o => o.bodies), ...reserved]);
  for (const body of [...reserved, ...CONVERSATION_BODIES.filter(b => !used.has(b))]) {
    orb.push({ tags: [], bodies: [body] });
  }
  return { orb, autoCols: saved.autoCols, locked: { ...saved.locked }, reserved: { ...saved.reserved }, lockedBodyOf };
}

export const orbitOfTag = (d: ArrangementDraft, id: ConvId) => d.orb.findIndex(o => o.tags.includes(id));
export const orbitOfBody = (d: ArrangementDraft, body: PlanetBody) => d.orb.findIndex(o => o.bodies.includes(body));
export const lastTag = (d: ArrangementDraft) => d.orb.findLastIndex(o => o.tags.length > 0);

export function check(d: ArrangementDraft): { ok: boolean; bad: number[]; L: number } {
  const L = lastTag(d);
  const bad: number[] = [];
  d.orb.forEach(({ tags, bodies }, i) => {
    const owner = d.reserved[bodies[0]];
    if (bodies.length > 1 ||
        (i <= L && (tags.length !== 1 || bodies.length !== 1 || (owner && owner !== tags[0])))) bad.push(i);
  });
  return { ok: !bad.length, bad, L };
}

/** Returns null while any orbit blocks save. */
export function fromDraft(d: ArrangementDraft): SavedArrangement | null {
  if (!check(d).ok) return null;
  const arr = d.orb.flatMap(o => o.tags);
  const bodyOf: BodyOf = {};
  for (const { tags, bodies } of d.orb) {
    if (tags.length) bodyOf[tags[0]] = bodies[0];
  }
  const reserved = Object.fromEntries(Object.entries(d.reserved).filter(([, owner]) => !arr.includes(owner)));
  return { arr, bodyOf, locked: { ...d.locked }, reserved, autoCols: clampAutoCols(d.autoCols, arr.length) };
}

export function cloneDraft(d: ArrangementDraft): ArrangementDraft {
  return { ...d, orb: d.orb.map(o => ({ tags: [...o.tags], bodies: [...o.bodies] })),
    locked: { ...d.locked }, reserved: { ...d.reserved }, lockedBodyOf: { ...d.lockedBodyOf } };
}

/** The board's edit helper, without the prototype's gesture feedback. */
function edit(d: ArrangementDraft, change: (next: ArrangementDraft) => void): ArrangementDraft {
  const next = cloneDraft(d);
  change(next);
  return next;
}

function pairAt(d: ArrangementDraft, at: number) {
  const o = d.orb[at];
  const id = o.tags[0];
  const body = o.bodies[0];
  if (o.tags.length === 1 && o.bodies.length === 1 && d.locked[id] && !d.lockedBodyOf[id]) {
    d.lockedBodyOf[id] = body;
  }
}

export function moveTag(d: ArrangementDraft, id: ConvId, to: number): ArrangementDraft {
  const from = orbitOfTag(d, id);
  if (from < 0 || from === to || !d.orb[to]) return d;
  const body = d.lockedBodyOf[id];
  return edit(d, next => {
    const source = next.orb[from];
    source.tags = source.tags.filter(tag => tag !== id);
    next.orb[to].tags.push(id);
    if (body) {
      source.bodies = source.bodies.filter(b => b !== body);
      next.orb[to].bodies.push(body);
    }
    pairAt(next, from);
    pairAt(next, to);
  });
}

export function moveBody(d: ArrangementDraft, body: PlanetBody, to: number): ArrangementDraft {
  const from = orbitOfBody(d, body);
  if (from < 0 || from === to || !d.orb[to]) return d;
  const owner = d.orb[from].tags.find(id => d.lockedBodyOf[id] === body);
  if (owner) return moveTag(d, owner, to);
  return edit(d, next => {
    next.orb[from].bodies = next.orb[from].bodies.filter(b => b !== body);
    next.orb[to].bodies.push(body);
    pairAt(next, from);
    pairAt(next, to);
  });
}

export function leave(d: ArrangementDraft, id: ConvId): ArrangementDraft {
  const from = orbitOfTag(d, id);
  if (from < 0) return d;
  const last = lastTag(d);
  return edit(d, next => {
    const orbit = next.orb[from];
    const body = next.lockedBodyOf[id];
    orbit.tags = orbit.tags.filter(tag => tag !== id);
    if (body) next.reserved[body] = id;
    delete next.lockedBodyOf[id];
    if (!orbit.tags.length && orbit.bodies.length <= 1 && from < last) {
      next.orb.splice(from, 1);
      next.orb.splice(last, 0, orbit);
    } else {
      pairAt(next, from);
    }
    next.autoCols = clampAutoCols(next.autoCols, next.orb.flatMap(o => o.tags).length);
  });
}

export function claim(d: ArrangementDraft, id: ConvId, to: number): ArrangementDraft {
  if (orbitOfTag(d, id) >= 0) return moveTag(d, id, to);
  const orbit = d.orb[to];
  if (!orbit || orbit.tags.length || orbit.bodies.length !== 1) return d;
  const body = orbit.bodies[0];
  if (d.reserved[body] && d.reserved[body] !== id) return d;
  const firstFree = lastTag(d) + 1;
  return edit(d, next => {
    const row = next.orb[to];
    row.tags.push(id);
    if (next.reserved[body] === id) delete next.reserved[body];
    pairAt(next, to);
    if (to > firstFree) {
      next.orb.splice(to, 1);
      next.orb.splice(firstFree, 0, row);
    }
  });
}

export function setAutoCols(d: ArrangementDraft, count: number): ArrangementDraft {
  const autoCols = clampAutoCols(count, d.orb.flatMap(o => o.tags).length);
  return autoCols === d.autoCols ? d : edit(d, next => { next.autoCols = autoCols; });
}

export function toggleLock(d: ArrangementDraft, id: ConvId): ArrangementDraft {
  const at = orbitOfTag(d, id);
  if (at < 0) return d;
  return edit(d, next => {
    if (next.locked[id]) {
      delete next.locked[id];
      delete next.lockedBodyOf[id];
    } else {
      next.locked[id] = true;
      pairAt(next, at);
    }
  });
}

export function unreserve(d: ArrangementDraft, body: PlanetBody): ArrangementDraft {
  const owner = d.reserved[body];
  if (!owner) return d;
  return edit(d, next => {
    delete next.reserved[body];
    if (orbitOfTag(next, owner) < 0) delete next.locked[owner];
  });
}
