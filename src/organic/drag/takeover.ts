// Takeover: while the drag or notify layer draws a conversation's part itself (a lifted planet, a planet making
// way, a bar morphing into its orb, a header island blooming into a Pulse), the part's owner must not draw it.
//
// INTEGRATION CONTRACT (L1, L2): put two attributes on the element that draws each part:
//   data-oc-conv="<ConvId>"  data-oc-part="dock-orb" | "header-orb" | "title" | "bar"
// The element stays laid out (its live rect is where flights land); this module hides it with a stylesheet rule
// that it rewrites synchronously, so a hand-off happens in one frame (ARCHITECTURE rule 3): the copy disappears in
// the same task that the rule is removed. React owners that prefer state can read `useTakenOver(conv, part)`, but
// that re-renders a frame later; the attributes are what makes the hand-off atomic.
import { useSyncExternalStore } from 'react';
import type { ConvId } from '../../store/types';

export type Part = 'dock-orb' | 'header-orb' | 'title' | 'bar';

const owners = new Map<string, Set<string>>();
const listeners = new Set<() => void>();
let styleEl: HTMLStyleElement | null = null;
let version = 0;

const keyOf = (conv: ConvId, part: Part) => `${conv}|${part}`;

/** Until every owner carries data-oc-part, the parts as L1 / L2 mark them today (director, 11-27). */
const LEGACY: Record<Part, string> = {
  'title': 'data-head-cap',
  'bar': 'data-bar',
  'header-orb': 'data-head-planet',
  'dock-orb': 'data-dock-orb',
};

function selectorsOf(conv: ConvId, part: Part): string[] {
  const id = CSS.escape(conv);
  // Never an L4 island (a stand-in is not the part it stands in for).
  return [`[data-oc-conv="${id}"][data-oc-part="${part}"]`, `[${LEGACY[part]}="${id}"]:not([data-l4-island])`];
}

/**
 * What belongs to a planet and must go with it: L2's sub-agent satellites (Constellation, `[data-cn]`). While a planet
 * is carried, floated, or stands in a Tide, its satellites are not left orbiting an empty seat (audit U28 / U29).
 * L2 (batch 16, L2-13): a Dock planet's Constellation is not hidden here any more: it reads isTaken() and fades out
 * and back itself (.16 s / .3 s), where this rule's `opacity: 0 !important` popped its plate in one frame.
 */
function companionsOf(conv: ConvId, part: Part): string[] {
  const id = CSS.escape(conv);
  if (part === 'header-orb') return [`.oc-cn--header[data-cn="${id}"]`];
  return [];
}

function flush() {
  if (typeof document === 'undefined') return;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.setAttribute('data-l4-takeover', '');
    document.head.appendChild(styleEl);
  }
  const rules: string[] = [];
  for (const [key, set] of owners) {
    if (!set.size) continue;
    const [conv, part] = key.split('|');
    rules.push(...selectorsOf(conv, part as Part), ...companionsOf(conv, part as Part));
    // A Tide keeps folding in place when the drag carrier takes its planet.
    if (part === 'dock-orb' && set.has('drag')) rules.push(`.l4n-tide[data-l4-island="${CSS.escape(conv)}"] + .l4n-planet`);
  }
  styleEl.textContent = rules.length
    ? `${rules.join(',\n')} { opacity: 0 !important; pointer-events: none !important; }`
    : '';
  version++;
  listeners.forEach(l => l());
}

/** `owner` takes the part over (several owners may hold the same part; it shows again when all let go). */
export function take(owner: string, conv: ConvId, part: Part) {
  const k = keyOf(conv, part);
  let set = owners.get(k);
  if (!set) owners.set(k, (set = new Set()));
  if (set.has(owner)) return;
  set.add(owner);
  flush();
}

export function release(owner: string, conv: ConvId, part: Part) {
  const k = keyOf(conv, part);
  const set = owners.get(k);
  if (!set || !set.delete(owner)) return;
  if (!set.size) owners.delete(k);
  flush();
}

/** Release everything `owner` holds (end of a drag, reset). */
export function releaseAll(owner: string) {
  let changed = false;
  for (const [k, set] of owners) {
    if (set.delete(owner)) { changed = true; if (!set.size) owners.delete(k); }
  }
  if (changed) flush();
}

/** Owners currently holding a part, for drivers and checks. */
export function takenKeys(): string[] {
  return [...owners.entries()].filter(([, s]) => s.size).map(([k, s]) => `${k}<${[...s].join(',')}>`);
}

export function isTaken(conv: ConvId, part: Part) {
  return !!owners.get(keyOf(conv, part))?.size;
}

export function subscribeTakeover(f: () => void) {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

/** React: true while someone else draws this part. */
export function useTakenOver(conv: ConvId, part: Part): boolean {
  return useSyncExternalStore(
    subscribeTakeover,
    () => isTaken(conv, part),
    () => false,
  );
}

/** The live element drawing a part (hidden or not), if its owner follows the contract. */
export function partEl(conv: ConvId, part: Part): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const sel of selectorsOf(conv, part)) {
    // Inside the Organic view only (Normie and mode flights draw their own copies).
    const el = document.querySelector<HTMLElement>(`.oc-organic ${sel}`) ?? document.querySelector<HTMLElement>(sel);
    if (el) return el;
  }
  return null;
}

export function _version() { return version; }
