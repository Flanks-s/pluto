// Drawer r2 editing mode's timeline (lane S0101-03): which part of the way in or out the stage is in, on <html
// data-oc-editing> for editing.css. It follows the store synchronously (a store subscription, not a React effect), so
// the attribute changes in the same style update as the drawer's pose and the stage's layout: a transition that starts
// on that change always takes editing mode's timing (board renderVals dIn / dOut), never the shipped one.
import { useSyncExternalStore } from 'react';
import { oc, useOC } from '../../../store';
import type { ArrangementDraft } from '../arrangement';
import { positionGeometry } from '../positionGeometry';
import { tunedMetrics, type OrganicGeometry } from '../../layout/geometry';
import { geometryFor } from '../../layout/useGeometry';
import { spaceLook } from './space';

/** 'mount': the first frame (everything drawn where it starts, so the transitions run); 'in': the entry (board dIn);
 *  'on': at rest; 'out': the way back (board dOut); 'off': not in editing mode. */
export type EditingPhase = 'off' | 'mount' | 'in' | 'on' | 'out';

export const EDITING_T = {
  /** Bars and the Dock's rings move into the position index: with the entry (board v36 bars at the thud). */
  row: 0,
  /** The entry ends: the journey's 'edit' (settled) moment, thud + 3380 ms. */
  inEnd: 3380,
  /** Board discard -> idle; the stage is back by 120 + 600 and the drawer tucked by 160 + 320. */
  outEnd: 1100,
} as const;

interface View { phase: EditingPhase; draft: ArrangementDraft | null }
let view: View = { phase: 'off', draft: null };
const listeners = new Set<() => void>();
let timers: number[] = [];

/** The stage's place and the unit for this window (positionGeometry().stage does not depend on the draft). */
export function stageFrame(vw = window.innerWidth, vh = window.innerHeight) {
  const m = tunedMetrics(vw, vh);
  const geo = positionGeometry(vw, vh, 0, 0, 0, false);
  const u = Math.min(m.barHeight / 48, vw / 720, vh / 450);
  return { stage: geo.stage, rowY: geo.rowY, u };
}

const written = new Map<string, string>();
function writeVars() {
  const root = document.documentElement;
  const vw = window.innerWidth, vh = window.innerHeight;
  const { stage, rowY, u } = stageFrame(vw, vh);
  // Board DRW.P: the list card runs to 14 above the window's foot; its rows end on the band's top (board 790 = Dock row
  // 844 - 54), so nothing hides under the wrench and the wormhole.
  const listCut = Math.max(0, vh - 14 - (rowY - 54 * u));
  // W7-05: the dashed column frames' top and bottom (EditingStage ColumnFrame: 22 above the column top, 14 above the
  // input), as insets from the window's top and foot in stage px, for the columns' clip (editing.css).
  const m = tunedMetrics(vw, vh);
  const barTop = vh - m.bottomInset - m.barHeight;
  const look = spaceLook();
  const vars: Record<string, string> = {
    '--oc-ed-x': `${stage.x.toFixed(2)}px`, '--oc-ed-y': `${stage.y.toFixed(2)}px`, '--oc-ed-s': stage.s.toFixed(5),
    '--oc-ed-u': u.toFixed(4), '--oc-ed-listcut': `${listCut.toFixed(1)}px`, '--oc-ed-hatch': look.hatch,
    '--oc-ed-ftop': `${Math.max(0, m.topInset - 22).toFixed(1)}px`, '--oc-ed-fbot': `${Math.max(0, vh - (barTop - 14)).toFixed(1)}px`,
    // The orbit band (lane S0101-04, band.css) takes the same space and island colours for its name tags.
    '--oc-editing-space': look.space, '--oc-editing-island': look.island,
  };
  for (const [k, v] of Object.entries(vars)) {
    if (written.get(k) === v) continue;
    root.style.setProperty(k, v); written.set(k, v);
  }
  try { writeCut(editCut(geometryFor(oc(), vw, vh))); } catch { /* EditingStage writes it at the entry */ }
}

/** How far a full transcript's end (22 past the column bottom) reaches below the dashed frame's bottom (editing.css
 *  --oc-ed-cut: the full column's fade and the transcript's end move up by it). */
export function editCut(g: OrganicGeometry): number {
  const c0 = g.columns[0];
  return c0 ? Math.max(0, c0.fullBody.y + c0.fullBody.h - (c0.bar.y - 14)) : 0;
}
/** --oc-ed-cut on <html>, only when it changed. Every rule that reads it sits under :root[data-oc-editing="in" | "on"], so
 *  its value outside editing changes nothing, and it is never removed. */
export function writeCut(cut: number) {
  const v = `${cut.toFixed(1)}px`;
  if (written.get('--oc-ed-cut') === v) return;
  document.documentElement.style.setProperty('--oc-ed-cut', v); written.set('--oc-ed-cut', v);
}

function writeRoot(phase: EditingPhase) {
  const root = document.documentElement;
  if (phase === 'off') { root.removeAttribute('data-oc-editing'); return; }
  writeVars();   // a no-op unless the window or the theme changed since they were written
  root.setAttribute('data-oc-editing', phase);
}

function set(next: Partial<View>) {
  view = { ...view, ...next };
  try { writeRoot(view.phase); } catch { /* the DOM is not there (tests) */ }
  listeners.forEach(f => { try { f(); } catch { /* a view never breaks the timeline */ } });
}

function later(fn: () => void, ms: number) {
  timers.push(window.setTimeout(() => { try { fn(); } catch (e) { console.error('[oc.editing]', e); } }, ms));
}
function clearLater() { timers.forEach(clearTimeout); timers = []; }

function open(draft: ArrangementDraft) {
  const was = view.phase;
  clearLater();
  if (was === 'off') {
    // Frame 0 draws everything where it starts; the next frame sets the targets, so the transitions run.
    set({ phase: 'mount', draft });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (view.phase !== 'mount') return;
      set({ phase: 'in' });
      // the bottom row moves with the entry, in the same style update (no second re-layout a frame later)
      if (EDITING_T.row === 0) oc().setEditingRow(true);
    }));
  } else { set({ phase: 'in', draft }); if (EDITING_T.row === 0) oc().setEditingRow(true); }
  if (EDITING_T.row > 0) later(() => oc().setEditingRow(true), EDITING_T.row);
  later(() => { if (view.phase === 'in') set({ phase: 'on' }); }, EDITING_T.inEnd);
}

function close() {
  clearLater();
  set({ phase: 'out' });
  later(() => set({ phase: 'off', draft: null }), EDITING_T.outEnd);
}

const shown = (s: { mode: string; editingDraft: ArrangementDraft | null }) =>
  (s.mode === 'organic' ? s.editingDraft : null);

if (typeof window !== 'undefined') {
  useOC.subscribe((s, prev) => {
    const d = shown(s), p = shown(prev);
    if (d === p) return;
    if (d && !p) open(d);
    else if (!d && p) close();
    else set({ draft: d });
  });
  window.addEventListener('resize', () => { try { writeVars(); } catch { /* never breaks the timeline */ } });
  // The theme's space colours follow Settings; the first write waits for the app to be up.
  useOC.subscribe((s, prev) => { if (s.settings !== prev.settings) { try { writeVars(); } catch { /* idem */ } } });
  setTimeout(() => { try { writeVars(); } catch { /* idem */ } }, 0);
  let seeded = false;
  const unseed = useOC.subscribe(s => {
    if (seeded) return;
    try {
      const g = geometryFor(s, window.innerWidth, window.innerHeight);
      if (!g.columns.length) return;
      seeded = true;
      writeCut(editCut(g));
      unseed();
    } catch { /* EditingStage writes it at the entry */ }
  });
}

export const editingPhase = () => view.phase;

// Where the orbit band (lane S0101-04) draws its orbits and the Kuiper belt: under the shrunk stage, over the stars
// (board: the orbits are "faded upward behind the stage", which is translucent), while the stage's space is up.
let orbitHost: HTMLElement | null = null;
const hostListeners = new Set<() => void>();
export function setOrbitHost(el: HTMLElement | null) {
  if (el === orbitHost) return;
  orbitHost = el;
  hostListeners.forEach(f => { try { f(); } catch { /* never breaks the stage */ } });
}
export function useOrbitHost(): HTMLElement | null {
  return useSyncExternalStore(f => { hostListeners.add(f); return () => { hostListeners.delete(f); }; }, () => orbitHost);
}

export function useEditingView(): View {
  return useSyncExternalStore(f => { listeners.add(f); return () => { listeners.delete(f); }; }, () => view);
}
