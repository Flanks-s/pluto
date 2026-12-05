// Keyboard shortcuts: one keymap, one window listener. Commands listed here are dispatched here, so rebinding one
// really rebinds it. Keys other lanes handle themselves are listed as fixed (shown, not editable).
// Combos are stored as "Ctrl+Shift+N" on Windows and "Shift+Cmd+N" on Mac (tokens Ctrl, Opt, Shift, Cmd), where the
// defaults are macOS 0.8's (Settings/SettingsCatalog.swift shortcuts, Normie/NormieMenus.swift); src/shell/keys.ts
// keyLabel() writes them as "⇧⌘N" there.
import { oc } from '../store';
import { requestSearch } from '../organic/flight/modeSwitch';
import { startNewChat } from '../normie/newChat';
import { selectInNormie } from '../normie/selection';
import { openCustomize } from '../customize';
import { isMac, keyLabel, keys as onMac } from '../shell/keys';
import { t, tr, type Msg, type T } from '../i18n';

// S0201-14: names, notes and group names are English msgids; Settings > Keyboard Shortcuts translates them where it
// draws them, and logic compares ids (never the shown text).
type ShortcutGroup = 'Chats' | 'Composer' | 'View' | 'App';

export interface Command {
  id: string; name: Msg; group: ShortcutGroup; key: string; run: () => void;
  /** What it does, shown under the name (Canopy's `desc`) where the scope needs saying. */
  note?: Msg;
  /** False = leave the key alone (no preventDefault): the focused text field keeps its own ⌘Z / ⌘⌫. */
  when?: (e: KeyboardEvent) => boolean;
}

/** A text field has the caret: editing keys belong to it. */
export function editingText(target: EventTarget | null = document.activeElement): boolean {
  const el = target instanceof HTMLElement ? target : null;
  if (!el) return false;
  return el.isContentEditable || el instanceof HTMLTextAreaElement
    || (el instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'range', 'submit'].includes(el.type));
}

function labelled(base: string, english: string): string {
  return [...new Set([english, tr(english)])]
    .map(label => `${base}[aria-label="${label.replace(/["\\]/g, '\\$&')}"]`).join(', ');
}

/** Attach Files: press the current composer's own Attach button (Organic bar or Normie), so one code path adds files. */
function attachFiles() {
  closeSettings();
  const id = currentConv();
  const root = oc().mode === 'normie' ? document.querySelector('[data-normie-composer]')
    : id ? document.querySelector(`.oc-bar-full textarea[data-composer="${id}"]`)?.closest('.oc-bar-full') ?? document : null;
  // By its label in either language; failing that, by its place (Normie's round + button, the bar's leading button).
  const btn = root?.querySelector<HTMLButtonElement>(labelled('button', 'Attach'))
    ?? root?.querySelector<HTMLButtonElement>('.nm-comp-row > button.nm-round, .oc-bar-side:not(.oc-bar-right) > .oc-cbtn');
  if (btn && !btn.disabled) btn.click();
}

function currentConv(): string | null {
  const { layout } = oc();
  return layout.full ?? layout.columns[0] ?? null;
}

function focusComposer() {
  const id = currentConv();
  const el = oc().mode === 'normie'
    ? document.querySelector<HTMLTextAreaElement>('.nm-comp-ta')
    : id ? document.querySelector<HTMLTextAreaElement>(`.oc-bar-full textarea[data-composer="${id}"]`) : null;
  el?.focus();
}

/** This page is the settings window (R11: Electron loads the app with `?window=settings`). */
export const IS_SETTINGS_WINDOW = new URLSearchParams(location.search).get('window') === 'settings';

type Shell = { openSettings?: (pane?: string) => void };
/** The Electron shell's settings window, when there is one to open (not in a plain browser, not from inside it). */
function settingsWindowShell(): Shell | null {
  if (IS_SETTINGS_WINDOW) return null;
  const shell = (window as unknown as { ocShell?: Shell }).ocShell;
  return typeof shell?.openSettings === 'function' ? shell : null;
}

/**
 * Settings (R11): in Electron its own window, opened or brought front on `pane`. In the settings window itself, and in
 * a plain browser (dev server, step files), the store overlay: the settings window's page moves to `pane`, the browser
 * shows the page over the app (so the Dock stays still while it is open: M14).
 */
export function openSettings(pane?: string) {
  const shell = settingsWindowShell();
  if (shell) shell.openSettings!(pane);
  else oc().openOverlay({ kind: 'settings', pane });
}
export function closeSettings() { if (oc().overlay.kind === 'settings') oc().closeOverlay(); }
/** ⌘, / Ctrl+,: a separate window only comes front (as on macOS); the in-page fallback opens and closes. */
export function toggleSettings() {
  if (!settingsWindowShell() && oc().overlay.kind === 'settings') closeSettings(); else openSettings();
}

export const COMMANDS: Command[] = [
  { id: 'newChat', name: 'New Chat', group: 'Chats', key: onMac('Ctrl+N', 'Cmd+N'),
    run: () => { closeSettings(); startNewChat(); } },
  { id: 'search', name: 'Search Chats', group: 'View', key: onMac('Ctrl+F', 'Cmd+F'),
    run: () => { closeSettings(); requestSearch(); } },
  { id: 'sidechat', name: 'New Sidechat', group: 'Chats', key: onMac('Ctrl+Shift+N', 'Shift+Cmd+N'),
    run: () => {
      closeSettings();
      const id = currentConv();
      if (id && oc().mode === 'organic') oc().newSidechat(id);
    } },
  { id: 'focus', name: 'Focus Composer', group: 'Composer', key: onMac('Ctrl+L', 'Cmd+L'),
    run: () => { closeSettings(); requestAnimationFrame(focusComposer); } },
  { id: 'stop', name: 'Stop Response', group: 'Composer', key: onMac('Ctrl+.', 'Cmd+.'),
    run: () => {
      const id = currentConv(), s = oc();
      if (!id) return;
      if (s.source === 'live-core') s.coreActions?.stop(id);
      else s.stopRun(id);
    } },
  { id: 'rename', name: 'Rename Chat', group: 'Chats', key: '',
    run: () => {
      const id = currentConv();
      if (id && oc().mode === 'organic') openCustomize(id, { rename: true });
    } },
  { id: 'changes', name: 'Show Changes', group: 'View', key: '',
    run: () => {
      closeSettings();
      // By its label in either language; failing that, the toolbar's one pressed-state button (the inspector toggle).
      (document.querySelector<HTMLButtonElement>(labelled('.nm-ibtn', 'Toggle inspector'))
        ?? document.querySelector<HTMLButtonElement>('.nm-ibtn[aria-pressed]'))?.click();
    } },
  { id: 'archive', name: 'Archive Chat', group: 'Chats', key: onMac('Ctrl+Backspace', 'Cmd+Backspace'),
    note: 'Archives the current chat and takes it out of Organic.',
    when: e => !editingText(e.target), run: () => { const id = currentConv(); if (id) oc().archiveChat(id); } },
  { id: 'pin', name: 'Pin Chat', group: 'Chats', key: '',
    note: 'Pins or unpins the current chat in this app’s sidebar. The pin is kept here, not in Codex.',
    run: () => { const id = currentConv(); if (id) oc().togglePin(id); } },
  { id: 'unread', name: 'Mark as Unread', group: 'Chats', key: onMac('Ctrl+Shift+U', 'Shift+Cmd+U'),
    run: () => { const id = currentConv(); if (id) oc().markUnread(id); } },
  { id: 'attach', name: 'Attach Files', group: 'Composer', key: onMac('Ctrl+Shift+A', 'Shift+Cmd+A'),
    note: 'Presses the composer’s Attach button (sample files; off with the live Core).', run: attachFiles },
  { id: 'settings', name: 'Settings', group: 'App', key: onMac('Ctrl+,', 'Cmd+,'), run: toggleSettings },
  { id: 'undo', name: 'Undo', group: 'App', key: onMac('Ctrl+Z', 'Cmd+Z'),
    note: 'Undoes the last archive, pin, Mark as Unread or removal from Organic. Text fields keep their own undo.',
    when: e => !editingText(e.target) && oc().undoStack.length > 0, run: () => { oc().undoLast(); } },
];

/** A shortcut shown but not editable here (`id` is what logic compares; `name` is a msgid). */
export interface FixedShortcut { id: string; name: Msg; key: string; group: Command['group'] }

/** Handled elsewhere (composers, L5's mode switch, overlays): shown so the list is complete, not editable. */
export const FIXED: FixedShortcut[] = [
  // The two Return rows follow Settings > General > Send messages with (sendFixedRows below).
  { id: 'toggleSidebar', name: 'Toggle Sidebar (Organic / Normie)', key: onMac('Ctrl+Alt+S', 'Ctrl+Cmd+S'), group: 'View' },
  // Mac only (Windows keeps today's list): the arrangement keys, as macOS lists them in its Organic menu.
  ...(isMac ? [
    { id: 'focusConversation', name: 'Focus Conversation', key: 'Shift+Cmd+Enter', group: 'View' as const },
    { id: 'splitWith', name: 'Choose a Conversation to Split With', key: 'Opt+Cmd+\\', group: 'View' as const },
  ] satisfies FixedShortcut[] : []),
  { id: 'closeMenu', name: 'Close a Menu or Panel', key: 'Esc', group: 'App' },
];

/** Send Message and New Line as the current "Send messages with" setting makes them. */
export function sendRows(): FixedShortcut[] {
  const { sendKey, sendKeyCustom } = oc().settings;
  const send = sendKey === 'mod' ? 'Cmd+Enter' : sendKey === 'custom' && sendKeyCustom ? sendKeyCustom : 'Enter';
  const line = send === 'Enter' ? 'Shift+Enter' : 'Enter';
  const fix = (k: string) => (isMac ? k : k.replace('Cmd', 'Ctrl'));
  return [{ id: 'send', name: 'Send Message', key: fix(send), group: 'Composer' },
    { id: 'newLine', name: 'New Line', key: line, group: 'Composer' }];
}

/** Editing keys a shortcut must never take (on Mac also the system's ⌘Q, ⌘W, ⌘H, ⌘M and the Debug panel's ⌥⇧⌘D). */
const RESERVED = new Set(isMac
  ? ['Cmd+A', 'Cmd+C', 'Cmd+V', 'Cmd+X', 'Cmd+Z', 'Shift+Cmd+Z', 'Cmd+Q', 'Cmd+W', 'Cmd+H', 'Cmd+M', 'Opt+Shift+Cmd+D']
  : ['Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+Shift+D']);

const KEY_NAMES: Record<string, string> = {
  ' ': 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Delete: 'Del',
};

/** "Ctrl+Shift+K" (Mac: "Shift+Cmd+K") for a keydown, or null while only modifiers are down. */
export function comboOf(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(e.key)) return null;
  let key = KEY_NAMES[e.key] ?? e.key;
  // Use the physical letter/digit so Shift or a layout does not change the name ("Ctrl+Shift+K", not "Ctrl+Shift+k").
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (key.length === 1) key = key.toUpperCase();
  // On Mac ⌥ changes e.key (⌥⌘\\ gives "«"): name the physical key for the punctuation used here too.
  if (isMac && e.altKey && e.code === 'Backslash') key = '\\';
  return isMac
    ? [e.ctrlKey && 'Ctrl', e.altKey && 'Opt', e.shiftKey && 'Shift', e.metaKey && 'Cmd', key].filter(Boolean).join('+')
    : [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Win', key]
      .filter(Boolean).join('+');
}

export function effectiveKey(id: string, keys: Record<string, string>): string {
  const own = keys[id];
  return own !== undefined ? own : COMMANDS.find(c => c.id === id)?.key ?? '';
}

/** Why a combo cannot be used: a msgid with the key's name and, for a clash, the row that has it (its id for logic,
 *  its name for the text). Kept as data so the text is made in the language at render (comboProblemText). */
export interface ComboProblem { msg: Msg; key: string; usedBy?: { id: string; name: Msg } }

/** Why a combo cannot be used for `id`, or null when it can. */
export function comboProblem(id: string, combo: string, keys: Record<string, string>): ComboProblem | null {
  const name = keyLabel(combo);
  if (isMac ? !/(^|\+)(Cmd|Ctrl|Opt)\+/.test(combo) : !/^(Ctrl|Alt)\+/.test(combo)) {
    return { msg: isMac ? 'Use ⌘, ⌃ or ⌥ with the key.' : 'Use Ctrl or Alt with the key.', key: name };
  }
  if (RESERVED.has(combo)) {
    return isMac ? { msg: '{key} is kept for the system and editing.', key: name }
      : { msg: '{key} is kept for editing text.', key: combo };
  }
  const fixed = [...sendRows(), ...FIXED].find(f => f.key === combo);
  if (fixed) return { msg: '{key} is already used by {name}.', key: name, usedBy: { id: fixed.id, name: fixed.name } };
  const other = COMMANDS.find(c => c.id !== id && effectiveKey(c.id, keys) === combo);
  if (other) return { msg: '{key} is already used by {name}.', key: name, usedBy: { id: other.id, name: other.name } };
  return null;
}

/** A combo problem as text in the current language (`tt` = the caller's useT() translator). */
export function comboProblemText(p: ComboProblem, tt: T = t): string {
  return tt(p.msg, { key: p.key, name: p.usedBy ? tt(p.usedBy.name) : '' });
}

/** Set while a shortcut is being recorded: the dispatcher stands aside so the keys reach the recorder. */
export const recording = { active: false };

/** The number follows the order of the visible chats in the current view. */
function numberedChat(combo: string) {
  const match = (isMac ? /^Cmd\+([1-9])$/ : /^Ctrl\+([1-9])$/).exec(combo);
  const s = oc();
  if (!match || s.editingDraft || s.settings.numberShortcuts !== 'chats' || s.overlay.kind !== 'none') return undefined;
  const ids = s.mode === 'normie'
    ? [...document.querySelectorAll<HTMLElement>('.nm-row [data-normie-planet]')].map(e => e.dataset.normiePlanet)
    : [...s.layout.columns, ...s.layout.dock];
  return ids[Number(match[1]) - 1];
}

/** The one keydown listener for the commands above. Returns the uninstall function. */
export function installShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (recording.active || e.repeat || e.isComposing) return;
    const combo = comboOf(e);
    if (!combo) return;
    const keys = oc().settings.keys;
    const cmd = COMMANDS.find(c => effectiveKey(c.id, keys) === combo);
    const chat = cmd ? undefined : numberedChat(combo);
    if (!cmd && !chat) return;
    if (cmd?.id === 'stop' && oc().source === 'live-core' && !e.isTrusted) return;
    if (cmd?.when && !cmd.when(e)) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      if (cmd) cmd.run();
      else if (chat) selectInNormie(chat);
    } catch (err) { console.warn(`[shortcut ${cmd?.id ?? combo}] ignored error`, err); }
  };
  window.addEventListener('keydown', onKey, true);
  return () => window.removeEventListener('keydown', onKey, true);
}
