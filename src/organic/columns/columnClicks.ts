import type { MouseEvent } from 'react';
import { oc } from '../../store';
import type { ConvId } from '../../store/types';
import { anyModifier } from '../../shell/keys';
import { headerPlanetClick } from '../dock/orbRoutes';
import { openRequestIsland } from '../notify/requestRoute';
import { columnMotion } from '../layout/columnMotion';

/** A led switch whose store update has not gone out yet (S0201-02). */
let pending: (() => void) | null = null;
/** Runs what a led switch still owes, all of it (the views, then the store). */
const flush = () => { for (let i = 0; pending && i < 4; i++) pending(); };

/** Clicks that land on these keep their own meaning and never switch columns. */
const INTERACTIVE = 'button, a, input, textarea, select, [contenteditable="true"], [data-no-switch]';

export function switchTo(id: ConvId, e: MouseEvent) {
  flush();
  const s = oc();
  // An open overlay only closes on a click outside it (U19).
  if (s.overlay.kind !== 'none') { s.closeOverlay(); return; }
  if (e.button !== 0 || anyModifier(e) || s.layout.full === id) return;
  // In Split, the other half is already full-size. A click makes it current.
  if (s.layout.arrangement === 'split') { s.focusColumn(id); return; }
  if (s.layout.arrangement !== 'auto') return;
  const target = e.target as Element;
  if (target.closest?.(INTERACTIVE) && !target.closest('.oc-head-planet, .oc-head-cap')) return;
  // S0201-02 (W7-01): the columns start moving now (columnMotion.lead) and the store follows once the first frame is
  // out, so the frame carries no React work (the click's task was 24-28 ms on the user's data, real window).
  const before = s.layout;
  const commit = columnMotion.lead({ ...before, full: id });
  // S0201-05 (W7-01): the views (what React mounts for the motion) go out after the first frame and the store one frame
  // later, in a task of its own: the two in one task ran 11-14 ms on the user's data (12-02 real-window trace), one
  // refresh or two of the switch's first frames without a new picture.
  const store = () => {
    if (pending !== store) return;
    pending = null;
    if (oc().layout === before) oc().focusColumn(id);
    else columnMotion.resync();
  };
  const views = () => {
    if (pending !== views) return;
    pending = store;
    commit();
    requestAnimationFrame(() => window.setTimeout(store, 0));
  };
  pending = views;
  requestAnimationFrame(() => window.setTimeout(views, 0));
}

export function headerCapsuleClick(id: ConvId, e: MouseEvent) {
  if (e.button === 0 && !anyModifier(e) && (e.target as Element).closest('.oc-head-mark') && openRequestIsland(id)) return;
  if (oc().layout.full === id && headerPlanetClick(id, e)) return;
  switchTo(id, e);
}
