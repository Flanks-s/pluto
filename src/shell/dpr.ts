// The device pixel ratio as a value views can subscribe to (owner L5, batch 11). It changes at runtime when the window
// moves between the MBP's Retina screen (2) and a 1x external one, or under CDP Emulation.setDeviceMetricsOverride;
// every canvas that sizes its backing store from it must redraw at the new ratio, with no reload. Nothing may read
// window.devicePixelRatio once at startup and keep it.
import { useSyncExternalStore } from 'react';

const read = () => (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

let current = read();
let mq: MediaQueryList | null = null;
const subs = new Set<() => void>();

/** Watch for the ratio leaving its current value (the query stops matching), then watch the new one. */
function watch() {
  mq?.removeEventListener('change', check);
  mq = window.matchMedia(`(resolution: ${current}dppx)`);
  mq.addEventListener('change', check);
}

/** Read the ratio again; tell the subscribers if it moved. Also the debug hook `window.__oc.actions.dpr()`. */
export function checkDpr(): number {
  const v = read();
  if (v !== current) {
    current = v;
    if (typeof window !== 'undefined') watch();
    for (const fn of [...subs]) fn();
  }
  return current;
}
/** devicePixelRatio can still hold the old value when the media query fires (seen under CDP emulation): read it now,
 *  on the next frame and once more a little later. */
function check() {
  checkDpr();
  requestAnimationFrame(() => checkDpr());
  window.setTimeout(checkDpr, 250);
}

let started = false;
function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  current = read();
  watch();
  // A move to another screen may come as a resize only. CDP Emulation.setDeviceMetricsOverride fires neither event
  // (measured in the offscreen app, 11-27): a read once a second catches that too (one number, nothing else).
  window.addEventListener('resize', check);
  window.setInterval(checkDpr, 1000);
}

export function subscribeDpr(fn: () => void): () => void {
  start();
  subs.add(fn);
  return () => { subs.delete(fn); };
}

export const dprNow = () => current;

/** The device pixel ratio, re-rendering the caller when it changes. */
export function useDpr(): number {
  return useSyncExternalStore(subscribeDpr, dprNow, () => 1);
}

/** Debug: `window.__oc.actions.dpr()` reads the ratio again and returns it. Returns the cleanup. */
export function installDpr(): () => void {
  start();
  window.__oc?.register('dpr', () => checkDpr());
  return () => {};
}
