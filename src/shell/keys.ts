
type Mods = { ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean };

function detectMac(): boolean {
  try {
    const forced = new URLSearchParams(window.location.search).get('platform');
    if (forced === 'mac') return true;
    if (forced === 'win') return false;
    const shell = (window as unknown as { ocShell?: { platform?: string } }).ocShell?.platform;
    if (shell) return shell === 'darwin';
    return /Mac/i.test(navigator.platform || navigator.userAgent || '');
  } catch {
    return false;
  }
}

export const isMac: boolean = typeof window !== 'undefined' && detectMac();

/** The primary shortcut modifier is down: ⌘ on Mac, Ctrl elsewhere. */
export const primary = (e: Pick<Mods, 'ctrlKey' | 'metaKey'>) => (isMac ? e.metaKey : e.ctrlKey);
/** The other one is down: Ctrl (⌃) on Mac, the Windows key elsewhere. */
export const secondary = (e: Pick<Mods, 'ctrlKey' | 'metaKey'>) => (isMac ? e.ctrlKey : e.metaKey);
/** Any modifier is down (a plain click or key is wanted). */
export const anyModifier = (e: Mods) => e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;

/** A shortcut as written on this platform: the Windows form, or the macOS 0.8 one on Mac. */
export const keys = (win: string, mac: string) => (isMac ? mac : win);

const MAC_MOD: Record<string, string> = { Ctrl: '⌃', Opt: '⌥', Alt: '⌥', Shift: '⇧', Cmd: '⌘' };
const MAC_ORDER = ['⌃', '⌥', '⇧', '⌘'];
const MAC_KEY: Record<string, string> = { Enter: '↩', Backspace: '⌫', Delete: '⌦', Tab: '⇥', Space: 'Space' };

/** A stored combo for display: unchanged on Windows ("Ctrl+Shift+N"); on Mac in menu form ("Shift+Cmd+N" -> "⇧⌘N"). */
export function keyLabel(combo: string): string {
  if (!isMac || !combo) return combo;
  const parts = combo.split('+');
  // A "+" key itself ("Cmd++") leaves an empty last part.
  const key = parts[parts.length - 1] === '' ? '+' : parts[parts.length - 1];
  const mods = parts.slice(0, parts[parts.length - 1] === '' ? -2 : -1).map(m => MAC_MOD[m] ?? m);
  mods.sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b));
  return mods.join('') + (MAC_KEY[key] ?? key);
}

/** Tag the document so CSS can follow the platform (traffic lights, fonts). */
export function markPlatform() {
  if (typeof document !== 'undefined') document.documentElement.dataset.platform = isMac ? 'mac' : 'win';
}
