// The trash the action button is dropped into to leave Organic (board Drawer.dc.html targetAt: 64 px from the right
// edge, half height, a hit within 70). Drawn by the floating Drawer's layers (drawer/float/FloatLayers.tsx: the ball,
// its red arc and its words, fading in from 520 px before the right edge); LLButton reads the hit.
import { requestMode } from '../flight/modeSwitch';

export const TRASH = { fromRight: 64, r: 40, hit: 70 } as const;

/** The trash's centre for this window. */
export function trashCentre(): { x: number; y: number } { return { x: innerWidth - TRASH.fromRight, y: innerHeight / 2 }; }

/** The floating Drawer's fade before the flight to Normie (drawer.css :root[data-dr-leaving]); the flight waits for its
 *  end, at most LEAVE_WAIT_MS. */
export const LEAVE_FADE_MS = 140;
const LEAVE_WAIT_MS = 240;
let leaving = 0;
/** Leave Organic from the floating Drawer (the trash, its Leave Organic tile): the Drawer fades first (<html
 *  data-dr-leaving>, 140 ms), then the mode flight starts. The flight hides everything in #oc-overlays in one frame
 *  (ModeStage, CANDIDATES S0102-07-01); with the Drawer already gone nothing pops. Same order as leaving editing (the
 *  Drawer fades first, then the UI moves). */
export function leaveOrganicSoftly() {
  if (leaving) return;
  const root = document.documentElement, card = document.querySelector<HTMLElement>('[data-dr-card="list"]');
  const go = () => {
    if (!leaving) return;
    window.clearTimeout(leaving); leaving = 0;
    card?.removeEventListener('transitionend', end);
    requestMode('normie');
    // The flight has taken over (or nothing happened, e.g. a draft is open): the Drawer's own rules apply again.
    requestAnimationFrame(() => root.removeAttribute('data-dr-leaving'));
  };
  const end = (e: TransitionEvent) => { if (e.target === card && e.propertyName === 'opacity') go(); };
  // Nothing to fade (the Drawer is not up): leave at once.
  if (!card || getComputedStyle(card).opacity === '0') { requestMode('normie'); return; }
  root.setAttribute('data-dr-leaving', '');
  card.addEventListener('transitionend', end);
  leaving = window.setTimeout(go, LEAVE_WAIT_MS);
}
