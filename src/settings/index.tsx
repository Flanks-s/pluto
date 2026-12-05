// W19 Settings (owner L3). Public surface:
// - <SettingsLayer/>: mounted once by the main window; applies the settings, owns the shortcut keymap, and in a plain
//   browser (no Electron shell) shows the page over the app.
// - <SettingsWindow/>: R11, the settings window's content (`?window=settings`, rendered by App's SettingsWindowRoot).
// - openSettings(pane?) / closeSettings() / toggleSettings(): entry points (LL account panel "Settings…", ⌘, / Ctrl+,).
//   In Electron openSettings opens or fronts the settings window (window.ocShell.openSettings).
// - noticeAllowed(n): for L4's Pulse / Tide, Settings > Notifications (All / Important / Off).
import { useEffect } from 'react';
import { oc, useOC } from '../store';
import { useSettingsEffects } from './effects';
import { installShortcuts } from './shortcuts';
import { installShellEffects } from './shellEffects';
import { SettingsPage } from './SettingsPage';
import './settings.css';

export { openSettings, closeSettings, toggleSettings } from './shortcuts';

/**
 * Whether a notice may show: Settings > Notifications and the conversation's own level (Customize, W17); the
 * stricter one wins. `urgent` = needs the user or a failure (L4's Notice, which also carries `conv`).
 */
export function noticeAllowed(n: { urgent: boolean; conv?: string }): boolean {
  const s = oc();
  const ok = (level: string | undefined) => !level || level === 'all' || (level === 'important' && n.urgent);
  return ok(s.settings.notifications) && ok(n.conv ? s.conversations[n.conv]?.notify : undefined);
}

export function SettingsLayer() {
  useSettingsEffects();
  useEffect(() => installShortcuts(), []);
  useEffect(() => installShellEffects(), []);
  const overlay = useOC(s => s.overlay);
  const open = overlay.kind === 'settings';
  // While the page is open the app behind it is inert: Tab cannot wander into hidden controls, clicks cannot reach
  // them. Focus moves into the page and comes back to where it was on close.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const marked: Element[] = [];
    const win = document.querySelector('.oc-window');
    for (const el of Array.from(win?.children ?? [])) {
      if (el.classList.contains('ocs-page') || el.hasAttribute('inert')) continue;
      el.setAttribute('inert', '');
      marked.push(el);
    }
    document.querySelector<HTMLElement>('.ocs-page')?.focus({ preventScroll: true });
    return () => {
      for (const el of marked) el.removeAttribute('inert');
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [open]);
  return open ? <SettingsPage host="overlay" request={overlay.kind === 'settings' ? overlay : null} /> : null;
}

/**
 * R11: the settings window. The page fills it; the pane it opens on and later asks for arrive as the store's settings
 * overlay (App's SettingsWindowRoot opens it from `?pane=` and from ocShell.onSettingsPane), and Esc closes the
 * overlay, which closes the window. Settings changed here reach the main window through the settings slice's channel.
 */
const FIRST_PANE = new URLSearchParams(location.search).get('pane');

export function SettingsWindow() {
  useSettingsEffects();
  const overlay = useOC(s => s.overlay);
  useEffect(() => { document.querySelector<HTMLElement>('.ocs-page')?.focus({ preventScroll: true }); }, []);
  // The first pane comes from the URL, so the window opens on it with no history behind it.
  return <SettingsPage host="window" request={overlay.kind === 'settings' ? overlay : null} initial={FIRST_PANE} />;
}
