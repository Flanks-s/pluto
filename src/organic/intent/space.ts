
import { oc } from '../../store';
import { nope } from './nope';

/** Returns true when it handled Space (e.g. opened Peek for the hovered planet). */
export type SpaceHandler = () => boolean;

const handlers = new Set<SpaceHandler>();

/** Register while something hoverable wants Space; returns the unregister function. */
export function onSpace(h: SpaceHandler): () => void {
  handlers.add(h);
  return () => { handlers.delete(h); };
}

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** The bar a stray Space shakes: the focused column's composer, else the first one in the Dock row. */
function composerToNope(): Element | null {
  try {
    const s = oc();
    const id = s.layout.full ?? s.layout.columns[0];
    return (id && document.querySelector(`.oc-bar[data-bar="${CSS.escape(id)}"] .oc-bar-shape`))
      || document.querySelector('.oc-bar .oc-bar-shape');
  } catch {
    return null;
  }
}

let installed = false;
/** The pointer moved after the last key press (reset by every key). */
let pointerSinceKey = false;
/** The previous Space was taken by a hover handler (the hand is still on the hovered thing until it moves away). */
let hoverTookLast = false;

export function installSpaceRouting() {
  if (installed) return;
  installed = true;
  window.addEventListener('pointermove', () => { pointerSinceKey = true; }, { capture: true, passive: true });
  window.addEventListener('keydown', e => {
    const moved = pointerSinceKey;
    pointerSinceKey = false;
    if (e.defaultPrevented || e.key !== ' ' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest(EDITABLE)) return;
    const focusedControl = !!t && t !== document.body && t.matches(':focus-visible');
    const handOnPointer = moved || hoverTookLast;
    hoverTookLast = false;
    if (focusedControl && !handOnPointer) return;
    try { if (oc().mode !== 'organic') return; } catch { return; }
    for (const h of [...handlers]) {
      try {
        if (h()) { e.preventDefault(); hoverTookLast = true; return; }
      } catch { /* a handler never breaks Space (rule 12) */ }
    }
    if (focusedControl) return;
    e.preventDefault();
    nope(composerToNope());
  });
}
