import { useSyncExternalStore } from 'react';
import { oc, useOC } from '../../../store';
import { journey, setJourney, type Journey } from '../r3/contract';
import { register } from '../../../debug/api';
import { savedArrangement, pruneDraft } from '../editingState';
import { check, toDraft, type ArrangementDraft } from '../arrangement';

export type BandPhase = 'off' | 'pre' | 'in' | 'on' | 'out';
export interface BandView {
  phase: BandPhase;
  /** How the band leaves: back to the stage (escape, discard) or to Organic after a save. */
  exit: 'esc' | 'save';
  /** performance.now() when the phase began. */
  since: number;
  /** The draft the band draws while it is not the store's (pre: the one enterEditing will open; out: the last one). */
  draft: ArrangementDraft | null;
  /** Bumped by the store-less entry (no journey) to make the band draw one hidden frame first. */
  n: number;
}

/** Board timings (ms). IN_END: from 'form' to settled (journey 'edit' = thud + 3380, 'form' = thud + 320). */
export const BAND_T = { idleMount: 700, inEnd: 3060, outEsc: 1000, outSave: 1150 } as const;

let view: BandView = { phase: 'off', exit: 'esc', since: 0, draft: null, n: 0 };
const subs = new Set<() => void>();
let timer = 0;
let sawSave = false;

function set(next: Partial<BandView>) {
  const was = view.phase;
  view = { ...view, ...next, since: next.phase && next.phase !== was ? performance.now() : view.since };
  if (typeof document !== 'undefined') {
    if (view.phase === 'off') document.documentElement.removeAttribute('data-dr-band');
    else document.documentElement.dataset.drBand = view.phase === 'out' ? `out-${view.exit}` : view.phase;
  }
  subs.forEach(f => { try { f(); } catch { /* a view never breaks the band */ } });
}
const clear = () => { if (timer) { clearTimeout(timer); timer = 0; } };
const later = (fn: () => void, ms: number) => { clear(); timer = window.setTimeout(() => { timer = 0; try { fn(); } catch (e) { console.error('[oc.band]', e); } }, ms); };
const idle = (fn: () => void, timeout = 1200) => {
  const ric = (window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(fn, { timeout }); else window.setTimeout(fn, 60);
};

export const bandView = () => view;
export function useBandView(): BandView {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => view);
}

/** The draft enterEditing() would open now (store slices/drawer.ts enterEditing). */
function upcomingDraft(): ArrangementDraft | null {
  try { const s = oc(); return s.mode === 'organic' ? pruneDraft(s, toDraft(savedArrangement(s))) : null; } catch { return null; }
}

function premount() {
  if (view.phase !== 'off') return;
  const d = upcomingDraft();
  if (d) set({ phase: 'pre', draft: d });
}

function startIn() {
  if (view.phase === 'in' || view.phase === 'on') return;
  if (view.phase === 'off' || view.phase === 'out') {
    // Mounted hidden first, so the entry's transitions run from that frame.
    set({ phase: 'pre', draft: oc().editingDraft ?? upcomingDraft(), n: view.n + 1 });
    requestAnimationFrame(() => requestAnimationFrame(() => { if (view.phase === 'pre') enterIn(); }));
    return;
  }
  enterIn();
}
function enterIn() {
  set({ phase: 'in', draft: null });
  later(() => { if (view.phase === 'in') set({ phase: 'on' }); }, BAND_T.inEnd);
}

function startOut(exit: 'esc' | 'save') {
  if (view.phase !== 'in' && view.phase !== 'on') { if (view.phase === 'pre') set({ phase: 'off', draft: null }); return; }
  const d = oc().editingDraft ?? view.draft;
  set({ phase: 'out', exit, draft: d });
  later(() => set({ phase: 'off', draft: null }), exit === 'save' ? BAND_T.outSave : BAND_T.outEsc);
}

function onJourney(j: Journey) {
  switch (j) {
    case 'float': clear(); window.setTimeout(() => { if (journey().j === 'float') idle(premount); }, BAND_T.idleMount); return;
    case 'fall': return;
    case 'thud': if (view.phase === 'off') premount(); return;   // the drop came before the idle mount
    case 'form': sawSave = false; startIn(); return;
    case 'edit': if (view.phase === 'pre' || view.phase === 'off') startIn(); else if (view.phase === 'in') { clear(); set({ phase: 'on' }); } return;
    case 'free': return;
    case 'save': sawSave = true; return;
    case 'leave': startOut(sawSave ? 'save' : 'esc'); return;
    case 'closed':
      if (view.phase === 'pre') { if (oc().editingDraft) startIn(); else set({ phase: 'off', draft: null }); }
      else if ((view.phase === 'in' || view.phase === 'on') && !oc().editingDraft) startOut('esc');
      return;
  }
}

if (typeof window !== 'undefined') {
  let last = journey().j;
  new MutationObserver(() => {
    const j = journey().j;
    if (j === last) return;
    last = j;
    try { onJourney(j); } catch (e) { console.error('[oc.band] journey', e); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-dr-journey'] });
  useOC.subscribe((s, prev) => {
    const d = s.mode === 'organic' ? s.editingDraft : null, p = prev.mode === 'organic' ? prev.editingDraft : null;
    if (!!d === !!p) return;
    const j = journey().j;
    // Without the journey (a draft opened or closed by the API or the menu, the Drawer closed or floating; lane D4b's
    // drop sets 'thud' before enterEditing()): the draft itself drives the band.
    if (d && (j === 'closed' || j === 'float')) startIn();
    else if (!d && (view.phase === 'in' || view.phase === 'on')) startOut(sawSave ? 'save' : 'esc');
    else if (!d && view.phase === 'pre' && j !== 'float') set({ phase: 'off', draft: null });
  });
}

/** Can the draft be saved (the band's own read of check(); lane D4b publishes canSave on the journey). */
export const draftOk = (d: ArrangementDraft | null) => !d || check(d).ok;

register('band.journey', (j: unknown) => {
  const ok: Journey[] = ['closed', 'float', 'fall', 'thud', 'form', 'edit', 'free', 'save', 'leave'];
  if (typeof j !== 'string' || !ok.includes(j as Journey)) return false;
  setJourney(j as Journey);
  return true;
});
register('band.view', () => ({ phase: view.phase, exit: view.exit, since: view.since, n: view.n }));
