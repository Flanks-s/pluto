import { register } from './api';
import { ABLATE, type AblateKind } from './ablateFlags';
import { OUTLINE, setOutline } from '../organic/columns/outline';

const A = (k: AblateKind) => `html[data-oc-ablate~="${k}"]`;
const CSS: Partial<Record<AblateKind, string>> = {
  pills: `${A('pills')} .oc-head-cap, ${A('pills')} .oc-glass-bar { visibility: hidden !important; }`,
  'pills-blur': `${A('pills-blur')} .oc-head-cap, ${A('pills-blur')} .oc-glass-bar { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }`,
  'edges-top': `${A('edges-top')} .oc-scroll-edge[data-scroll-edge="top"] > i[data-edge] { visibility: hidden !important; }`,
  'edges-bottom': `${A('edges-bottom')} .oc-scroll-edge[data-scroll-edge="bottom"] > i[data-edge] { visibility: hidden !important; }`,
  shadows: `${A('shadows')} { --oc-island-depth: 0 0 0 0 transparent !important; }
${A('shadows')} .oc-glass-bar { box-shadow: inset 0 0 0 .5px rgba(var(--oc-ink-rgb), .16), inset 0 1px 0 rgba(var(--oc-ink-rgb), .05) !important; }`,
  ambient: `${A('ambient')} .oc-sat-x, ${A('ambient')} .oc-sat-y, ${A('ambient')} .oc-sat-v, ${A('ambient')} .oc-cn-wave { animation-play-state: paused !important; }`,
  spinners: `${A('spinners')} :is(.oc-bleed-spin-dial, .oc-spin, .oc-err-spin, .oc-history-ring, .oc-li-spin, .oc-bl-dots i, .oc-shimmer-band, .oc-shimmer-copy),
${A('spinners')} .oc-md-stream > .oc-md *::after, ${A('spinners')} .oc-md-stream > .oc-md::after { animation-play-state: paused !important; }`,
  orbs: `${A('orbs')} .oc-head-planet, ${A('orbs')} .oc-dock-orb { visibility: hidden !important; }`,
  background: `${A('background')} .oc-window { background: var(--oc-bg) !important; }`,
};
const KINDS = Object.keys(ABLATE) as AblateKind[];
let style: HTMLStyleElement | null = null;
let outlineBefore: typeof OUTLINE | null = null;

/** Sets exactly these kinds on (all others off). Unknown names are ignored. Returns the kinds on. */
export function setAblate(kinds: unknown): AblateKind[] {
  try {
    const want = new Set((Array.isArray(kinds) ? kinds : String(kinds ?? '').split(',')).map(s => String(s).trim()));
    for (const k of KINDS) ABLATE[k] = want.has(k);
    const on = KINDS.filter(k => ABLATE[k]);
    if (typeof document !== 'undefined') {
      if (!style) { style = document.createElement('style'); style.id = 'oc-ablate'; document.head.appendChild(style); }
      style.textContent = on.map(k => CSS[k] ?? '').join('\n');
      if (on.length) document.documentElement.dataset.ocAblate = on.join(' ');
      else delete document.documentElement.dataset.ocAblate;
    }
    if (ABLATE.outline) { outlineBefore ??= { ...OUTLINE }; setOutline({ switch: false }); }
    else if (outlineBefore) { setOutline(outlineBefore); outlineBefore = null; }
    return on;
  } catch { return []; }
}

declare global { interface Window { __ocAblate?: { set: (k: unknown) => AblateKind[]; kinds: () => string[] } } }
if (typeof window !== 'undefined' && typeof location !== 'undefined') {
  try {
    const expose = () => { window.__ocAblate = { set: setAblate, kinds: () => [...KINDS] }; };
    register('ablate.set', (k?: unknown) => { expose(); return setAblate(k ?? []); });
    const q = new URLSearchParams(location.search).get('ablate');
    if (q) { expose(); setAblate(q.split(',')); }
  } catch { /* never breaks the app */ }
}
