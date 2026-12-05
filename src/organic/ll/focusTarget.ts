import { useSyncExternalStore } from 'react';
import type { ConvId } from '../../store/types';

let target: ConvId | null = null;
const subs = new Set<() => void>();
export function setLLFocusTarget(id: ConvId | null) {
  if (id === target) return;
  target = id;
  subs.forEach(f => { try { f(); } catch { /* rule 12 */ } });
}
export const llFocusTarget = () => target;
export function useLLFocusTarget(): ConvId | null {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, llFocusTarget);
}
