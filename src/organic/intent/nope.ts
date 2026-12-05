
import { oc } from '../../store';

const SHAKE: Keyframe[] = [
  { transform: 'translateX(0px)' },
  { transform: 'translateX(-7px)', offset: 0.2 },
  { transform: 'translateX(6px)', offset: 0.4 },
  { transform: 'translateX(-4px)', offset: 0.6 },
  { transform: 'translateX(2px)', offset: 0.8 },
  { transform: 'translateX(0px)' },
];
const SHAKE_MS = 380;

const running = new WeakMap<Element, Animation>();

/** Shake `el` once. A shake already running restarts rather than stacking. */
export function nope(el: Element | null | undefined) {
  if (!el || !(el instanceof HTMLElement || el instanceof SVGElement)) return;
  try {
    running.get(el)?.cancel();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const a = el.animate(reduce ? SHAKE.map(k => ({ ...k, transform: 'translateX(0px)', opacity: k.offset === 0.4 ? 0.6 : 1 })) : SHAKE,
      { duration: SHAKE_MS, easing: 'cubic-bezier(.3,.7,.4,1)', composite: 'add' });
    running.set(el, a);
    a.onfinish = () => { if (running.get(el) === a) running.delete(el); };
    window.__ocNope = (window.__ocNope ?? 0) + 1; // read by self-judging steps
  } catch {
    /* never throw into the app (ARCHITECTURE rule 12) */
  }
}

declare global { interface Window { __ocNope?: number } }

// ---------- Long press ----------

/** A press that lasts this long without moving and without anyone claiming it shakes its pressable. */
export const LONG_PRESS_MS = 450;
const MOVE_SLOP = 6;

/** What counts as pressable. Text fields are left alone (a long press there selects text). */
const PRESSABLE = 'button, a[href], [role="button"], [role="menuitem"], [role="tab"], [role="switch"], [data-oc-press], .oc-planet, [data-oc-part]';
const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

let claimedBy: Event | null = null;

/**
 * Whoever gives a press a hold behaviour (the drag controller lifting a planet, the action button's press, a bar grip)
 * claims it in its pointerdown handler, passing that event; a claimed press never shakes. Keyed by the event object,
 * so the order of the window capture listeners does not matter.
 */
export function claimPress(e: Event) { claimedBy = e; }

let installed = false;

export function installLongPressNope() {
  if (installed) return;
  installed = true;
  let timer = 0;
  let start: { x: number; y: number; el: Element; ev: Event } | null = null;
  let swallowUntil = 0;
  const cancel = () => { clearTimeout(timer); timer = 0; start = null; };
  window.addEventListener('pointerdown', e => {
    cancel();
    if (e.button !== 0 || !(e.target instanceof Element)) return;
    if (e.target.closest(EDITABLE)) return;
    const el = e.target.closest(PRESSABLE);
    if (!el) return;
    start = { x: e.clientX, y: e.clientY, el, ev: e };
    timer = window.setTimeout(() => {
      const s = start;
      cancel();
      if (!s || claimedBy === s.ev) return;
      try { if (oc().dragging) return; } catch { /* store not ready */ }
      nope(s.el);
      // The press said nothing; its release must not then act as a click.
      swallowUntil = performance.now() + 4000;
    }, LONG_PRESS_MS);
  }, true);
  window.addEventListener('click', e => {
    if (!swallowUntil) return;
    const until = swallowUntil;
    swallowUntil = 0;
    if (performance.now() > until) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  }, true);
  window.addEventListener('pointermove', e => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_SLOP) cancel();
  }, true);
  window.addEventListener('pointerup', cancel, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('blur', cancel);
}
