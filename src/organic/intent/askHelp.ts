
import { oc } from '../../store';
import { flags } from '../../flags';

export const ASK_HELP = { count: 3, windowMs: 10_000 } as const;

/** Anything that answers a right click (or is meant to be pressed) is not "empty". */
const ANSWERS = 'button, a[href], input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="button"], [role="menuitem"], [role="menu"], [data-oc-press], [data-oc-menu], .oc-planet, [data-oc-part], .oc-ll-hit';

type Listener = () => void;
const listeners = new Set<Listener>();

/** The action button's island subscribes here (S3001-04). */
export function onAskHelp(l: Listener): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

let installed = false;
let asked = false;
let hits: number[] = [];

/** For self-judging steps and the debug panel. */
export function askHelpState() { return { asked, recent: hits.length }; }

export function installAskHelp() {
  if (installed) return;
  installed = true;
  window.addEventListener('contextmenu', e => {
    try {
      // W6-33: off by the code-level switch (src/flags.ts); while off, right-clicks are not even counted.
      if (!flags.askHelpIsland || asked || oc().mode !== 'organic' || oc().dragging) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest(ANSWERS)) return;
      if (String(window.getSelection?.() ?? '').trim()) return; // a right click on selected text is a copy, not a question
      const now = performance.now();
      hits = hits.filter(h => now - h < ASK_HELP.windowMs).concat(now);
      if (hits.length < ASK_HELP.count) return;
      asked = true;
      hits = [];
      for (const l of [...listeners]) { try { l(); } catch { /* rule 12 */ } }
    } catch { /* rule 12 */ }
  });
}
