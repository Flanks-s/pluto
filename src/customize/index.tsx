// R10 orb detail (was W17 Customize; owner L3). Public surface:
// - openOrbDetail(conv, tab?, { rename? }): opens the conversation's orb detail on `tab` (Overview by default). It
//   stands on the full column: a conversation that is not the full column is entered first (a brief column becomes
//   full, a Dock planet swaps into the full column), then the panel opens once its header has landed. L2 routes the
//   clicks (header planet: Overview; Peek's top planet: enter, then open).
// - openCustomize(conv, { rename? }): the same, kept for the orb menu (Customize…, Rename…).
// - closeOrbDetail() / closeCustomize()
// - <CustomizeLayer/>: mounted once in Organic; renders the stage into #oc-overlays while the overlay is open and keeps
//   it through its way home. The overlay is { kind: 'customize', conv, tab?, rename? }: while it is open the Dock does
//   not react to hover (M14) and a click outside only closes it (U19).
import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { oc, useOC } from '../store';
import type { ConvId } from '../store/types';
import type { OrbTab } from '../store/slices/overlays';
import { OrbDetail, takeAfterGone, warmOrbDetail } from './OrbDetail';
import { liveRef, orbSpeed } from './engine';
import { EDIT_PICKERS, noteEntered } from './variants';
import { register } from '../debug/api';
import { orbSwapInFlight } from '../organic/flight/orbSwap';
import './orbdetail.css';

export type { OrbTab };
const TABS: OrbTab[] = ['overview', 'library', 'files', 'background', 'outputs'];

// Drivers: window.__oc.actions.orbDetail(conv?, tab?) opens it for `conv` (default: the full column).
register('orbDetail', (conv, tab) => {
  const id = typeof conv === 'string' ? conv : oc().layout.full;
  if (!id) return false;
  openOrbDetail(id, TABS.includes(tab as OrbTab) ? (tab as OrbTab) : undefined);
  return true;
});
// Kept for older drivers: customize(conv?, rename?, tab?).
register('customize', (conv, rename, tab) => {
  const id = typeof conv === 'string' ? conv : oc().layout.full;
  if (!id) return false;
  openOrbDetail(id, TABS.includes(tab as OrbTab) ? (tab as OrbTab) : undefined, { rename: rename === true });
  return true;
});
// Slow motion for review: orbDetailSpeed(.25) runs springs and CSS at a quarter (the board's 1/4 button).
register('orbDetailSpeed', v => {
  const n = Number(v); if (!(n > 0 && n <= 4)) return orbSpeed.v;
  orbSpeed.v = n; liveRef.e?.root?.style.setProperty('--k', String(1 / n)); return n;
});
// Probe: where the live orb detail is (mode, page, open option, grown sub-agent, seconds since the last mode change).
register('orbDetailState', () => {
  const e = liveRef.e; if (!e) return null;
  const s = e.state;
  const opt = e.trackLayout === 'grouped' ? EDIT_PICKERS.findIndex(p => p.id === s.opt) : e.beads.findIndex(b => b.id === s.opt);
  return { mode: s.mode, fn: s.fn, opt, optId: s.opt, subHot: s.subHot, pin: s.pin,
    arch: s.arch,
    pinned: s.pinned, ph: e.ph, variant: e.D.variant, beads: e.beads.map(b => b.id),
    // W5-31: the rail fitted at this opening (frozen while open), the set shown and its turn.
    rail: { ...e.rail, set: e.railSet, turn: e.railTurn } };
});

// While closed it does no work of its own: no store subscription, no timer, no idle painting. A sprite painted at an
// idle moment landed on other lanes' animations (R-W16), and an idle period long enough for it rarely comes while
// planets orbit. The big planet is painted ahead only when the panel is about to open: a press on the full column's
// header planet (its moons excepted), the 50-100 ms before the click that opens the panel. Already painted, it costs
// nothing; otherwise it paints when the panel mounts.
document.addEventListener('pointerdown', e => {
  const t = e.target instanceof Element ? e.target : null;
  const pl = t?.closest<HTMLElement>('[data-head-planet]');
  const conv = pl && !t!.closest('.oc-side-moon') ? pl.dataset.headPlanet : undefined;
  if (conv && standsOn(conv) && oc().overlay.kind !== 'customize') warmOrbDetail(conv);
}, { capture: true, passive: true });

/** Where a pending "enter, then open" waits for the column to land. */
let pending: { conv: ConvId; tab?: OrbTab; rename: boolean; t0: number; raf: number } | null = null;

/** The conversation can carry the stage as it is: it is the full column (or a Split half). */
function standsOn(conv: ConvId): boolean {
  const L = oc().layout;
  return L.full === conv || (L.arrangement === 'split' && L.columns.includes(conv));
}

export function openOrbDetail(conv: ConvId, tab?: OrbTab, opts: { rename?: boolean } = {}) {
  const s = oc();
  const c = s.conversations[conv];
  if (!c || c.parentId || s.mode !== 'organic') return;
  if (pending) { cancelAnimationFrame(pending.raf); pending = null; }
  noteEntered(conv, standsOn(conv) ? null : s.layout.full);
  if (standsOn(conv)) { s.openOverlay({ kind: 'customize', conv, rename: !!opts.rename, tab }); return; }
  // Enter first: the conversation becomes the full column, then the panel opens over it once its header has landed.
  if (s.overlay.kind !== 'none') s.closeOverlay();
  const L = s.layout;
  if (L.dock.includes(conv)) { if (L.full) s.swapIntoColumn(conv, L.full); }
  else if (L.columns.includes(conv)) s.focusColumn(conv);
  const p = { conv, tab, rename: !!opts.rename, t0: performance.now(), raf: 0 };
  let last = '', same = 0;
  const wait = () => {
    if (pending !== p) return;
    const el = document.querySelector<HTMLElement>(`[data-head-planet="${CSS.escape(conv)}"]`);
    const r = el?.getBoundingClientRect();
    const key = r ? `${r.left.toFixed(1)},${r.top.toFixed(1)},${r.width.toFixed(1)}` : '';
    same = key && key === last ? same + 1 : 0; last = key;
    const landed = standsOn(conv) && !orbSwapInFlight() && !!r && r.width >= 40 && same >= 4;
    if (landed || performance.now() - p.t0 > 1600) {
      pending = null;
      if (standsOn(conv) && oc().overlay.kind === 'none') {
        oc().openOverlay({ kind: 'customize', conv, rename: p.rename, tab: p.tab });
      }
      return;
    }
    p.raf = requestAnimationFrame(wait);
  };
  pending = p;
  p.raf = requestAnimationFrame(wait);
}

/** The orb menu's Customize… and Rename…: the orb detail on Overview. */
export function openCustomize(conv: ConvId, opts: { rename?: boolean } = {}) { openOrbDetail(conv, undefined, opts); }

export function closeOrbDetail() {
  if (pending) { cancelAnimationFrame(pending.raf); pending = null; }
  if (oc().overlay.kind === 'customize') oc().closeOverlay();
}
export const closeCustomize = closeOrbDetail;

export function clearOrbDetailAfterFault() {
  if (pending) { cancelAnimationFrame(pending.raf); pending = null; }
  takeAfterGone();
}

interface Shown { conv: ConvId; tab: OrbTab; tabKey: number; rename: boolean; closing: boolean; id: number }
let seq = 0;

export function CustomizeLayer() {
  const overlay = useOC(s => s.overlay);
  const mode = useOC(s => s.mode);
  const want = overlay.kind === 'customize' && mode === 'organic' ? overlay : null;
  const [shown, setShown] = useState<Shown | null>(null);
  // The stage belongs to Organic: switching to Normie closes it (it never waits hidden to come back).
  useEffect(() => { if (mode !== 'organic' && oc().overlay.kind === 'customize') oc().closeOverlay(); }, [mode]);
  // Before paint: the stage mounts (and starts home) in the frame the overlay changes.
  useLayoutEffect(() => {
    setShown(cur => {
      if (want) {
        const tab = want.tab ?? 'overview';
        // The same conversation again (another tab, or opened again on its way home): the stage on screen takes it.
        if (cur && cur.conv === want.conv) return { ...cur, tab, tabKey: cur.tabKey + 1, rename: !!want.rename, closing: false };
        return { conv: want.conv, tab, tabKey: 0, rename: !!want.rename, closing: false, id: ++seq };
      }
      return cur ? (cur.closing ? cur : { ...cur, closing: true }) : null;
    });
  }, [want]);
  const host = document.getElementById('oc-overlays');
  if (!shown || !host) return null;
  return createPortal(
    <OrbDetail key={shown.id} conv={shown.conv} tab={shown.tab} tabKey={shown.tabKey} rename={shown.rename}
      closing={shown.closing} onReopen={() => openOrbDetail(shown.conv)} onGone={() => {
        setShown(cur => (cur && cur.closing ? null : cur));
        const f = takeAfterGone(); if (f) requestAnimationFrame(f);
      }} />,
    host,
  );
}
export const OrbDetailLayer = CustomizeLayer;
