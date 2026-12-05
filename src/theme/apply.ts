// Applies Settings > Appearance to this window (S3002-09a): the theme layer's custom properties on <html>, the code
// theme, Light / Dark / Auto (Auto follows the system live: prefers-color-scheme, which Electron drives from
// nativeTheme), and tells the Electron shell so native materials (the settings window's sidebar vibrancy, the
// traffic lights) follow. Both windows run it; a change in one reaches the other through the settings channel.
import { useOC } from '../store';
import { type SettingsValues } from '../store/slices/settings';
import { codeTheme } from '../settings/catalog';
import { themeOf, type LookInput, type Mode } from './canopy';
import { codeBgFor, themeVars } from './tokens';
import './light.css';

type Appearance = Pick<SettingsValues, 'appearance' | 'windowTheme' | 'glass' | 'accent' | 'codeTheme' | 'customBg'
  | 'customFg' | 'customAccent'>;
const KEYS = ['appearance', 'windowTheme', 'glass', 'accent', 'codeTheme', 'customBg', 'customFg',
  'customAccent'] as const;

/** The theme layer's input for these settings in `mode` (W6-44: the custom colours included). */
export const lookInput = (a: Omit<Appearance, 'appearance' | 'codeTheme'>, mode: Mode): LookInput => ({
  theme: a.windowTheme, mode, glass: a.glass, accent: a.accent, customBg: a.customBg, customFg: a.customFg,
  customAccent: a.customAccent,
});

const darkQuery = () => {
  try { return window.matchMedia('(prefers-color-scheme: dark)'); } catch { return null; }
};

/** The mode a setting resolves to now (Auto: the system's appearance). */
export function resolveMode(appearance: SettingsValues['appearance']): Mode {
  if (appearance === 'light' || appearance === 'dark') return appearance;
  return darkQuery()?.matches === false ? 'light' : 'dark';
}

function codeVars(a: Appearance, mode: Mode): Record<string, string | null> {
  // Match Window follows the window theme (Canopy's 'match': the code colours of the theme in use).
  const th = a.codeTheme === 'match' ? codeTheme(a.windowTheme) : codeTheme(a.codeTheme);
  const out: Record<string, string | null> = {
    '--oc-code-bg': th.bg, '--oc-code-fg': th.fg, '--hl-k': th.keyword, '--hl-t': th.type, '--hl-s': th.string,
    '--hl-n': th.number, '--hl-c': th.comment, '--hl-f': th.fn,
  };
  // The default (Codex) leaves them unset, so the transcript's own values apply.
  if (th.id === 'codex') for (const k of Object.keys(out)) out[k] = null;
  // Light: code keeps its dark colours on a dark plate (board 8, Light: the code block stays the theme's dark
  // code ground, Canopy's mix(bg, #000, .18)); the transcript's own translucent panel would be a light grey.
  if (mode === 'light' && th.bg == null) out['--oc-code-bg'] = codeBgFor(themeOf(a.windowTheme).bg);
  return out;
}

let last = '';
let first = true;
let fadeId = 0;

type Fade = { skipTransition?: () => void };
/** The theme crossfade in flight, if any. */
let fading: Fade | null = null;

/** While a View Transition runs, Chromium hit-tests the whole document as <html>: `pointer-events: none` on
 *  ::view-transition does not change that (measured on Electron 45 / Chrome 156, elementFromPoint is <html> from
 *  the start of the transition to its end). A press during the 360 ms theme crossfade was lost, e.g. the Dark click
 *  right after the system turned light under Auto. So a press on <html> during the crossfade ends it at once and goes,
 *  with the rest of that click, to what is under the pointer (S0101-09t). Registered at module load, before any
 *  component's capture listener, so an outside-press handler sees the real target too. */
let press: { to: Element; mouse: boolean } | null = null;

function redispatch(e: MouseEvent, to: Element): boolean {
  const init: PointerEventInit = {
    bubbles: true, cancelable: true, composed: true, view: window, detail: e.detail, screenX: e.screenX,
    screenY: e.screenY, clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey,
    altKey: e.altKey, metaKey: e.metaKey, button: e.button, buttons: e.buttons,
  };
  if (e instanceof PointerEvent) {
    Object.assign(init, { pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary,
      width: e.width, height: e.height, pressure: e.pressure });
    return to.dispatchEvent(new PointerEvent(e.type, init));
  }
  return to.dispatchEvent(new MouseEvent(e.type, init));
}

function pressThrough(e: Event) {
  const root = document.documentElement;
  if (!(e instanceof MouseEvent) || !e.isTrusted) return;
  if (e.type === 'pointerdown') {
    press = null;
    if (!fading || e.target !== root) return;
    fading.skipTransition?.();
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    if (!hit || hit === root) return;
    e.stopImmediatePropagation();
    // A handler that cancels the press also cancels its mouse events, as for a real pointerdown.
    press = { to: hit, mouse: redispatch(e, hit) };
    return;
  }
  if (!press || e.target !== root) return;
  const { to, mouse } = press;
  if (e.type === 'click') press = null;
  e.stopImmediatePropagation();
  if (e.type === 'mousedown') e.preventDefault(); // focus goes to the real target below, not to <body>
  if ((e.type === 'mousedown' || e.type === 'mouseup') && !mouse) return;
  const ok = redispatch(e, to);
  if (e.type === 'mousedown' && ok) {
    const f = to.closest('input, textarea, select, button, a[href], [tabindex], [contenteditable="true"]');
    if (f instanceof HTMLElement) f.focus({ preventScroll: true });
  }
}

if (typeof window !== 'undefined') {
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    window.addEventListener(type, pressThrough, true);
  }
}


/** W6-44: a settings change that comes within BURST_MS of the previous one, or while its crossfade still runs, lands at
 *  once. A drag in the colour picker is a stream of changes (one per pointer move); Canopy applies them live, and a
 *  crossfade restarted on every move would trail the pointer. Discrete changes (a tile, a dot, a swatch) still fade.
 *  250 ms: a hand that rests briefly mid-drag stays live (offscreen runs measured gaps over 120 ms between moves). */
const BURST_MS = 250;
let lastSettingsChange = -Infinity;
/** The newest look's write. A crossfade calls its update a frame after it starts; by then a burst may have written a
 *  newer look, so the update writes the newest one, never the one it was started with. */
let latestWrite: (() => void) | null = null;

function apply(a: Appearance, cause: 'settings' | 'other' = 'other') {
  const { vars, look } = themeVars(lookInput(a, resolveMode(a.appearance)));
  // The look's tone, not the setting: a custom ground can turn a mode's look the other way round (W6-44, canopyLook).
  const mode: Mode = look.dark ? 'dark' : 'light';
  Object.assign(vars, codeVars(a, mode));
  const key = JSON.stringify(vars);
  if (key === last) return;
  last = key;
  const root = document.documentElement;
  // Canopy's palette (--cn-*) is only read inside the settings page, so it goes on `.ocs-page` through one rule
  // instead of onto <html>: every element of the stage would otherwise inherit ~40 more custom properties.
  const cn = Object.entries(vars).filter(([k, v]) => k.startsWith('--cn-') && v != null).map(([k, v]) => `${k}: ${v};`);
  const write = () => {
    // The swap itself never animates: colour transitions (a drawer's glass, a cover's 1 s glow) would otherwise run
    // their own light -> dark fades under the crossfade. Off for this one style update, then back (S0101-09t).
    root.classList.add('oc-theme-swap');
    for (const [k, v] of Object.entries(vars)) {
      if (k.startsWith('--cn-')) continue;
      if (v == null) root.style.removeProperty(k); else root.style.setProperty(k, v);
    }
    let sheet = document.getElementById('oc-theme-settings');
    if (!sheet && cn.length) {
      sheet = document.createElement('style');
      sheet.id = 'oc-theme-settings';
      document.head.appendChild(sheet);
    }
    if (sheet) sheet.textContent = cn.length ? `.ocs-page { ${cn.join(' ')} }` : '';
    root.dataset.ocMode = mode;
    delete root.dataset.ocSpace;
    root.dataset.ocTheme = look.t.id;
    root.dataset.ocGlass = a.glass;
    root.style.colorScheme = mode;
    void document.body?.offsetHeight;
    root.classList.remove('oc-theme-swap');
  };
  // A change crossfades once and stops (board 8: 360 ms, ease); the first paint and reduced motion do not.
  const reduced = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return true; } })();
  const vt = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition;
  latestWrite = write;
  const now = performance.now();
  const burst = cause === 'settings' && (fading != null || now - lastSettingsChange < BURST_MS);
  if (cause === 'settings') lastSettingsChange = now;
  if (!first && !reduced && !burst && typeof vt === 'function' && document.visibilityState === 'visible') {
    root.classList.add('oc-theme-fade');
    const id = ++fadeId;
    const done = () => {
      if (id === fadeId) { root.classList.remove('oc-theme-fade', 'oc-theme-exit'); fading = null; }
    };
    try {
      const t = vt.call(document, () => (latestWrite ?? write)()) as Fade & { finished?: Promise<unknown>;
        ready?: Promise<unknown>; updateCallbackDone?: Promise<unknown> };
      fading = t;
      // A transition skipped by the next one rejects these: expected, never an error (rule 12).
      t.ready?.catch(() => {});
      t.updateCallbackDone?.catch(() => {});
      t.finished?.catch(() => {}).finally(done);
    } catch { write(); done(); }
  } else write();
  first = false;
}

type ShellAppearance = { setAppearance?: (mode: string) => void };
const tellShell = (appearance: string) => {
  try { (window as unknown as { ocShell?: ShellAppearance }).ocShell?.setAppearance?.(appearance); } catch { /* old shell */ }
};

const pick = (s: SettingsValues): Appearance => ({
  appearance: s.appearance, windowTheme: s.windowTheme, glass: s.glass, accent: s.accent, codeTheme: s.codeTheme,
  customBg: s.customBg, customFg: s.customFg, customAccent: s.customAccent,
});

/** Applies the theme now and keeps it applied. Returns the uninstaller. */
export function installTheme(): () => void {
  const now = () => pick(useOC.getState().settings);
  apply(now());
  tellShell(now().appearance);
  const off = useOC.subscribe((s, prev) => {
    if (KEYS.every(k => s.settings[k] === prev.settings[k])) return;
    if (s.settings.appearance !== prev.settings.appearance) tellShell(s.settings.appearance);
    apply(pick(s.settings), 'settings');
  });
  const q = darkQuery();
  const onSystem = () => { if (useOC.getState().settings.appearance === 'auto') apply(now()); };
  q?.addEventListener?.('change', onSystem);
  return () => { off(); q?.removeEventListener?.('change', onSystem); };
}
