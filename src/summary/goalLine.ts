// The goal's smart one-liner (S0102-D2, W6-08; director 12-02, option B): it rides on the brief's own
// `summary/generate` request (Luna / Low / Fast, no new request type). A run's first part carries the goal only while
// its one-liner is missing or stale for the goal's current text (cached by a hash of that text), so a goal is
// summarised once per change, never on every brief summary. A missing or invalid one-liner leaves the local one
// (brief.ts goalLine) in place. The mock never asks (it shows the local line).
import { create } from 'zustand';
import { oc, useOC } from '../store';
import type { ConvId } from '../store/types';
import { onReset } from '../debug/api';

const PREFIX = 'oc.goal-line.v1:';

/** FNV-1a, 32 bit: the cache key of a goal's text (a changed goal is a new key). */
export function goalHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const useGoalCache = create<{ revision: number }>(() => ({ revision: 0 }));
const inFlight = new Set<string>();
const keyOf = (scope: string | null | undefined, conv: ConvId, text: string) => PREFIX + JSON.stringify([scope ?? null, conv, goalHash(text)]);

function read(key: string): string | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as { line?: unknown } | null;
    return typeof v?.line === 'string' && v.line ? v.line : undefined;
  } catch { return undefined; }
}

/** The smart one-liner of `conv`'s goal as it reads now, if one was written for this text. */
export function useGoalSummary(conv: ConvId, text: string | undefined): string | undefined {
  const scope = useOC(s => s.coreScope);
  useGoalCache(s => s.revision);
  return text ? read(keyOf(scope, conv, text)) : undefined;
}

/** For a run's next request: the goal text to send along, when its one-liner is still to be written (and nobody is
 *  writing it). Marks it in flight; `goalDone` settles it. */
export function goalToSend(conv: ConvId, text: string | undefined, mock: boolean): { text: string; key: string } | undefined {
  if (mock || !text) return;
  const key = keyOf(oc().coreScope, conv, text);
  if (inFlight.has(key) || read(key)) return;
  inFlight.add(key);
  return { text, key };
}

/** The request came back: keep a valid one-liner (one line, at most 80 characters), or let a later run ask again. */
export function goalDone(key: string, line: unknown) {
  inFlight.delete(key);
  if (typeof line !== 'string') return;
  const clean = line.replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > 80) return;
  try { localStorage.setItem(key, JSON.stringify({ line: clean })); } catch { /* lasts until the next change */ }
  useGoalCache.setState(s => ({ revision: s.revision + 1 }));
}

window.addEventListener('storage', e => {
  if (e.key === null || e.key.startsWith(PREFIX)) useGoalCache.setState(s => ({ revision: s.revision + 1 }));
});
onReset(() => inFlight.clear());
