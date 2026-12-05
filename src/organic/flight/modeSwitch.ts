// Mode switch entry points: the Normie Hide Sidebar button, Ctrl+Alt+S (macOS ⌃⌘S "Toggle Sidebar") in both modes
// until L2's LL "Sidebar" satellite exists, and window.__oc.actions.toggleMode for drivers.
// They only change `mode` in the store; <ModeStage> sees the change and flies (or reverses a flight in the air).
import { oc } from '../../store';
import type { Mode } from '../../store/types';
import { isMac } from '../../shell/keys';

export function requestMode(mode: Mode) {
  const s = oc();
  if (!s.editingDraft && s.mode !== mode) s.setMode(mode);
}

export function requestModeToggle() {
  requestMode(oc().mode === 'organic' ? 'normie' : 'organic');
}

/** What to do once a flight has landed in Normie (LL's Search satellite: Playground02 searchAfter). */
let afterNormie: 'search' | null = null;

export function focusNormieSearch() {
  document.querySelector<HTMLInputElement>('.nm-search input')?.focus();
}

/**
 * LL's Search satellite (L2) and anything else that wants the sidebar search: in Normie it focuses the field at once;
 * in Organic it flies to Normie and the field takes the caret when the flight lands.
 */
export function requestSearch() {
  if (oc().editingDraft) return;
  if (oc().mode === 'normie') { focusNormieSearch(); return; }
  afterNormie = 'search';
  requestMode('normie');
}

/** For <ModeStage>: called once per landing. */
export function landed(end: Mode) {
  const next = afterNormie;
  afterNormie = null;
  if (end === 'normie' && next === 'search') focusNormieSearch();
}

/** Debug-only knob: flight time scale (1 = real speed). Drivers use it to look at hand-off frames slowly. */
export const flightDebug = {
  speed: 1,
  /** Blur in the cross-fades (debug switch for GPU cost comparisons). */
  blur: true,
  /**
   * Header capsules wait for their planet and grow out from under it (going to Organic). Off = macOS 0.8, where
   * hideHeader hides only the orb and the capsule comes with its column (WindowShell.swift hideHeader). Director decides.
   */
  capsuleWaits: false,
  /** Last flight: direction, start/end (ms, performance.now) and the intervals between its frames (ms). */
  last: null as null | { forward: boolean; startedAt: number; endedAt?: number; end?: Mode; frames: number[];
    composerHold?: number; barFade?: number },
};

/** Installs the shortcut and the debug actions; returns the cleanup (StrictMode mounts twice in dev). */
export function installModeSwitch(): () => void {
  const onKey = (e: KeyboardEvent) => {
    // Ctrl+Alt+S; on Mac ⌃⌘S (NormieMenus.swift: Toggle Sidebar).
    const hit = isMac
      ? e.ctrlKey && e.metaKey && !e.altKey && !e.shiftKey
      : e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey;
    if (hit && e.code === 'KeyS' && !e.repeat) {
      e.preventDefault();
      requestModeToggle();
    }
  };
  window.addEventListener('keydown', onKey, true);
  const api = window.__oc;
  api?.register('toggleMode', () => { requestModeToggle(); return oc().mode; });
  api?.register('search', () => { requestSearch(); return oc().mode; });
  api?.register('setMode', (m: unknown) => { if (m === 'organic' || m === 'normie') requestMode(m); return oc().mode; });
  api?.register('flightSpeed', (k: unknown) => { const n = Number(k); if (n > 0 && n <= 4) flightDebug.speed = n; return flightDebug.speed; });
  api?.register('flightCapsuleWaits', (on: unknown) => { flightDebug.capsuleWaits = on !== false; return flightDebug.capsuleWaits; });
  api?.register('flightBlur', (on: unknown) => { flightDebug.blur = on !== false; return flightDebug.blur; });
  api?.register('flightInfo', () => JSON.parse(JSON.stringify(flightDebug.last)));
  return () => window.removeEventListener('keydown', onKey, true);
}
