// Details API (owner L4, batch 16; L1-04): state for the column's pinned island details.
import { oc } from '../../store';
import type { ConvId } from '../../store/types';
import { pendingNotice } from './notices';

/** The conversation whose island is pinned open to its details (store overlay 'islandDetails'), if any. */
export function detailsOf(s = oc()): ConvId | null {
  return s.overlay.kind === 'islandDetails' ? s.overlay.conv : null;
}

/** Whether a click on `conv`'s capsule may pin its island open to its details: the current column (Auto's full one,
 *  Focused, Split's current half), with something in it (macOS: not a New Chat), nothing asked. */
export function detailsAllowed(conv: ConvId, s = oc()): boolean {
  const c = s.conversations[conv];
  return !!c && s.layout.full === conv && c.items.length > 0 && !pendingNotice(c);
}

/** macOS HeaderIsland.togglePin: pins `conv`'s island open to its details, or unpins it. One overlay at a time: with
 *  another open it does nothing (the caller's click only closes that one, U19). True when it acted. */
export function toggleIslandDetails(conv: ConvId): boolean {
  const s = oc();
  if (detailsOf(s) === conv) { s.closeOverlay(); return true; }
  if (s.overlay.kind !== 'none' || !detailsAllowed(conv, s)) return false;
  s.openOverlay({ kind: 'islandDetails', conv });
  return true;
}
