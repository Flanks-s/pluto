// Orb detail "Pin to Dock" (S3002-07; docs/CANDIDATES.md S3002-09c-01): it was a session-only Set in OrbDetail.tsx and is
// now kept across reloads. It is the orb detail's own pin (the board's Pin to Dock), not Normie's "Pin Chat"
// (src/store/slices/chatOps.ts, `oc.pins.v1`, the sidebar's Pinned group): a different key, never read by the other.
// - Kept: mock builds in localStorage `oc-mock:dock-pins` (like `oc-mock:auto-members` / `oc-mock:planets`); the live
//   Core beside its layout as `<scope>:dockPins` (like `<scope>:autoMembers` in src/core/runtime.ts). Before the live
//   scope is known the pin lasts the session.
// - Debug Reset forgets the mock list.
// Owner: S3002-07.
import { oc } from '../store';
import type { ConvId } from '../store/types';
import { onReset, register } from '../debug/api';

const MOCK_KEY = 'oc-mock:dock-pins';
/** Pins made before the live Core's scope was known (they last the session). */
const session = new Set<ConvId>();

function keyOf(): string | null {
  const s = oc();
  if (s.source === 'mock') return MOCK_KEY;
  return s.coreScope ? `${s.coreScope}:dockPins` : null;
}

function read(key: string): ConvId[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(v) ? v.filter((x): x is ConvId => typeof x === 'string') : [];
  } catch { return []; }
}

/** Whether `conv` is pinned to the Dock from its orb detail. */
export function isDockPinned(conv: ConvId): boolean {
  const key = keyOf();
  return session.has(conv) || (!!key && read(key).includes(conv));
}

/** Pin or unpin `conv` (written at once: a reload right after keeps it). */
export function setDockPinned(conv: ConvId, on: boolean) {
  const key = keyOf();
  session.delete(conv);
  if (key) {
    const list = read(key).filter(id => id !== conv);
    if (on) list.push(conv);
    try {
      if (list.length) localStorage.setItem(key, JSON.stringify(list)); else localStorage.removeItem(key);
      return;
    } catch { /* blocked storage: the pin lasts this session */ }
  }
  if (on) session.add(conv);
}

let installed = false;
/** Debug hooks (rule 12: never throws). */
export function installDockPins() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  onReset(() => {
    session.clear();
    try { localStorage.removeItem(MOCK_KEY); } catch { /* optional */ }
  });
  register('orbDetailPins', () => { const key = keyOf(); return key ? read(key) : [...session]; });
}
installDockPins();
