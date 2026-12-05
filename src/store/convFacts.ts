// Narrow views of the conversations for components that need a few facts of many chats (W6-17 round 10b, S0102-10).
// `useOC(s => s.conversations)` re-renders on every streamed token (each one is a new conversations map). A facts
// selector keeps its result's identity while every chat's facts are equal, so the component renders only when one of
// them changes. Facts are flat records of primitives (compared key by key).
import type { OCState } from './index';
import type { Conversation, ConvId } from './types';

export type Facts = Record<string, string | number | boolean | null | undefined>;

const sameFacts = (a: Facts, b: Facts) => {
  for (const k in b) if (!Object.is(a[k], b[k])) return false;
  for (const k in a) if (!(k in b)) return false;
  return true;
};

/** A selector of `pick(conversation)` for every conversation (sidechats too: filter in `pick`'s caller), stable while
 *  nothing picked changes. One instance per use (module level), so its memo is its own. */
export function convFacts<T extends Facts>(pick: (c: Conversation) => T): (s: OCState) => Record<ConvId, T> {
  let lastIn: Record<ConvId, Conversation> | null = null;
  let lastOut: Record<ConvId, T> = {};
  const refs = new Map<ConvId, Conversation>();
  return s => {
    const all = s.conversations;
    if (all === lastIn) return lastOut;
    lastIn = all;
    const next: Record<ConvId, T> = {};
    let changed = false, n = 0;
    for (const id in all) {
      n++;
      const c = all[id], prev = lastOut[id];
      if (prev && refs.get(id) === c) { next[id] = prev; continue; }
      refs.set(id, c);
      const v = pick(c);
      if (prev && sameFacts(prev, v)) next[id] = prev;
      else { next[id] = v; changed = true; }
    }
    if (n !== Object.keys(lastOut).length) changed = true;
    for (const id of [...refs.keys()]) if (!(id in all)) refs.delete(id);
    if (changed) lastOut = next;
    return lastOut;
  };
}
