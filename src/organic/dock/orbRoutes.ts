import type { MouseEvent } from 'react';
import { oc } from '../../store';
import type { ConvId } from '../../store/types';
import { openOrbDetail } from '../../customize';
import { anyModifier, isMac } from '../../shell/keys';
import { withPeekOrbOrigin } from '../flight/orbSwap';

/** Option on macOS, Alt or Ctrl on Windows. macOS Ctrl-click is the native context-menu gesture. */
export function isOrbSwapClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.shiftKey && !e.metaKey
    && (isMac ? e.altKey && !e.ctrlKey : e.altKey || e.ctrlKey);
}

/** A plain left click on a header planet. Returns true when handled (the column's own click must not run). */
export function headerPlanetClick(conv: ConvId, e: MouseEvent): boolean {
  if (isOrbSwapClick(e)) {
    const s = oc();
    if (s.overlay.kind !== 'none') s.closeOverlay();
    else if (s.layout.arrangement === 'auto') s.focusColumn(conv);
    return true;
  }
  if (e.button !== 0 || anyModifier(e)) return false;
  const s = oc();
  if (s.overlay.kind !== 'none') { s.closeOverlay(); return true; }
  openOrbDetail(conv);
  return true;
}

/** A right-click on a header planet: its orb detail, never a menu. */
export function headerPlanetMenu(conv: ConvId, e: MouseEvent) {
  e.preventDefault();
  const s = oc();
  if (s.overlay.kind !== 'none') { s.closeOverlay(); return; }
  openOrbDetail(conv);
}

/** Peek's top planet: L3's orb detail closes Peek, brings the conversation into the column and opens once it lands. */
export function peekPlanetClick(conv: ConvId, planet: HTMLElement) {
  withPeekOrbOrigin(planet, () => openOrbDetail(conv));
}
