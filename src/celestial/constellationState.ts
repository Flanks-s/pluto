// Which Dock sub-agents are flying, on a plate, or flying home. Dock and Peek hide these orbit copies
// for the duration of the flight and hold (ARCHITECTURE rule 3). Header orbits follow the live column form.
import { useSyncExternalStore } from 'react';
import type { ConvId } from '../store/types';

const out = new Map<ConvId, Set<string>>();
const listeners = new Set<() => void>();
const snap = new Map<ConvId, string>();

function emit(conv: ConvId) {
  snap.set(conv, [...(out.get(conv) ?? [])].sort().join(','));
  listeners.forEach(f => { try { f(); } catch { /* never break a writer */ } });
}

export function setOut(conv: ConvId, id: string, isOut: boolean) {
  let s = out.get(conv);
  if (!s) { s = new Set(); out.set(conv, s); }
  if (isOut === s.has(id)) return;
  if (isOut) s.add(id); else s.delete(id);
  emit(conv);
}

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Comma-joined ids of this conversation's sub-agents that are out (stable string for React). */
export function useOutIds(conv: ConvId): string {
  return useSyncExternalStore(subscribe, () => snap.get(conv) ?? '');
}
