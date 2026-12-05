import { oc } from '../../store';
import type { ConvId } from '../../store/types';

export type IndexCapsuleEvent = { conv: ConvId; type: 'docked' | 'landed' | 'home' };
const held = new Set<ConvId>();
const listeners = new Set<(e: IndexCapsuleEvent) => void>();

/** Whether the index holds this conversation's capsule now: its index is open, or the capsule is still flying. */
export function indexCapsuleState(conv: ConvId) {
  const o = oc().overlay;
  return held.has(conv) || (o.kind === 'longIndex' && o.conv === conv);
}

export function onIndexCapsule(fn: (e: IndexCapsuleEvent) => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function setIndexCapsule(conv: ConvId, holds: boolean, event?: IndexCapsuleEvent['type']) {
  if (holds) held.add(conv); else held.delete(conv);
  if (event) for (const fn of [...listeners]) { try { fn({ conv, type: event }); } catch (err) { console.warn('[index capsule]', err); } }
}
