// Settings that act on the host rather than through CSS (S3002-09c): the sleep blocker, system notifications, the
// Dock badge and bounce, and the browser orb's on/off. Mounted once by the main window (SettingsLayer). Everything
// is derived from the store, so it follows Core events and the mock engine alike: a run going `running` -> `done` is
// "a run finishes" whichever side produced it. Requests go through shell/system.ts, so a plain browser does nothing
// and a driver can install its own `window.ocSystem` to see exactly what was asked.
import { useOC } from '../store';
import type { OCState } from '../store';
import type { SettingsValues, SystemNotify } from '../store/slices/settings';
import type { Conversation } from '../store/types';
import { ask } from '../shell/system';
import { browserColumn } from '../organic/dock/browser';
import { register } from '../debug/api';
import { selectInNormie } from '../normie/selection';
import { system } from '../shell/system';
import { APP_NAME, t, titleText, tr } from '../i18n';

type Kind = 'done' | 'approval' | 'error';

/** The user is looking at the app: a notification would only repeat what is on screen. */
export const appActive = () => document.visibilityState === 'visible' && document.hasFocus();

export function anyRunning(conversations: Record<string, Conversation>): boolean {
  return Object.values(conversations).some(c => c.run === 'running');
}
export function unreadTotal(conversations: Record<string, Conversation>): number {
  return Object.values(conversations).reduce((n, c) => n + (c.parentId ? 0 : Math.max(0, c.unread)), 0);
}

const how = (s: SettingsValues, kind: Kind): SystemNotify =>
  kind === 'done' ? s.notifyDone : kind === 'approval' ? s.notifyApproval : s.notifyError;

/** Fire one system notification if the settings and the chat's own level allow it. Returns whether it was sent.
 *  S0201-14: its text is made in the interface language of the moment it is sent (a notification is not redrawn). */
export function fire(kind: Kind, conv: Conversation | undefined, body: string, state = useOC.getState()): boolean {
  const s = state.settings, choice = how(s, kind);
  if (choice === 'off') return false;
  if (s.notifyInactiveOnly && appActive()) return false;
  const level = conv?.notify;
  if (level === 'off' || (level === 'important' && kind === 'done')) return false;
  void ask(sys => sys.notify({ kind, title: titleText(conv?.title) || APP_NAME, body, sound: choice === 'sound',
    conv: conv?.id }));
  return true;
}

function approvalText(c: Conversation): string {
  const a = c.pending?.approval;
  // As Pulse says it (organic/notify/notices.ts approvalText): our fallback words in the interface language, a
  // request's own words as they came.
  if (a) return a.command ? t('Run {command}?', { command: a.command }) : tr(a.title);
  const prompt = c.pending?.question?.prompt;
  return prompt ? tr(prompt) : t('Codex is waiting for you.');
}

function onConversations(s: OCState, prev: OCState) {
  if (s.conversations === prev.conversations) return;
  for (const [id, c] of Object.entries(s.conversations)) {
    const p = prev.conversations[id];
    if (!p || p.run === c.run) continue;
    if (c.run === 'done' && (p.run === 'running' || p.run === 'waiting')) fire('done', c, t('Finished.'), s);
    else if (c.run === 'failed' && p.run !== 'failed') fire('error', c, t('The run failed.'), s);
    else if (c.run === 'waiting' && p.run !== 'waiting' && (c.pending?.approval || c.pending?.question)) {
      fire('approval', c, approvalText(c), s);
      if (s.settings.dockBounce) void ask(sys => sys.bounce());
    }
  }
}

export function installShellEffects(): () => void {
  let held = { running: false, awake: false };
  let badge = -1;
  const apply = (s: OCState) => {
    const wantRun = s.settings.preventSleep && anyRunning(s.conversations);
    if (wantRun !== held.running) { held.running = wantRun; void ask(sys => sys.setPower('running', wantRun)); }
    const wantAwake = s.settings.keepAwake;
    if (wantAwake !== held.awake) { held.awake = wantAwake; void ask(sys => sys.setPower('awake', wantAwake)); }
    const count = s.settings.dockBadge ? unreadTotal(s.conversations) : 0;
    if (count !== badge) { badge = count; void ask(sys => sys.setBadge(count)); }
  };
  apply(useOC.getState());
  const unsubscribe = useOC.subscribe((s, prev) => {
    apply(s);
    onConversations(s, prev);
    if (s.core?.status !== prev.core?.status && prev.core?.status === 'connected' && s.core?.status === 'reconnecting') {
      fire('error', undefined, t('The Core connection dropped; reconnecting.'), s);
    }
    // Built-in browser off: the Earth leaves the Dock and its column closes.
    if (prev.settings.browserOn && !s.settings.browserOn) {
      if (s.layout.browserOpen) s.setBrowserOpen(false);
      browserColumn.set(false);
    }
  });
  // A click on a system notification brings its chat forward (the main process fronts the window first).
  const offClick = system()?.onNotifyClick?.(id => {
    const st = useOC.getState();
    if (!st.conversations[id]) return;
    if (st.mode === 'normie') selectInNormie(id);
    else if (st.layout.columns.includes(id)) st.focusColumn(id);
    else st.openFocused(id);
  });
  return () => { unsubscribe(); offClick?.(); };
}

// Driver hooks for the self-judging steps (tools/steps/audit-s3002): read and write what a human would click.
register('s3002.set', (key, value) => { useOC.getState().setSetting(key as keyof SettingsValues, value as never); return true; });
register('s3002.patch', (id, patch) => { useOC.getState().patchConversation(id as string, patch as Partial<Conversation>); return true; });
register('s3002.state', () => {
  const s = useOC.getState();
  return JSON.parse(JSON.stringify({
    settings: s.settings, pinned: s.pinned, undo: s.undoStack.map(u => u.label), layout: s.layout, source: s.source,
    convs: Object.fromEntries(Object.values(s.conversations).map(c => [c.id, { title: c.title, run: c.run, unread: c.unread,
      archived: !!c.archived, project: c.project, projectKey: c.projectKey }])),
  }));
});
register('s3002.chat', (op, id) => {
  const s = useOC.getState();
  if (op === 'archive') return s.archiveChat(id as string);
  if (op === 'pin') return s.togglePin(id as string);
  if (op === 'unread') return s.markUnread(id as string);
  if (op === 'undo') return s.undoLast();
  return null;
});
register('s3002.browserColumn', v => { browserColumn.set(!!v); return browserColumn.get(); });
// The overlay page, directly: in Electron Ctrl+, opens the separate settings window, which a step cannot drive.
register('s3002.openSettings', pane => { useOC.getState().openOverlay({ kind: 'settings', pane: pane as string | undefined }); return true; });
