// Shell-side system integration for Settings (S3002-09c): power-save blocker, OS notifications, Dock badge and bounce,
// folder chooser, "Open files in", privacy-permission status and deep links. Every electron module arrives as a
// parameter so tools/shell-system.test.mjs can run the real handlers against mocks (the brief never launches the real
// window). Each channel checks the sender first (the main window's or the settings window's own page), validates
// its input and returns plain data; nothing here reads or writes the user's Codex data.
'use strict';

const path = require('node:path');

const KINDS = new Set(['done', 'approval', 'error']);
const OPEN_IN = { xcode: 'Xcode', terminal: 'Terminal', textedit: 'TextEdit' };
const PRIVACY = {
  notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
};
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max) : '');

function registerShellSystem(deps) {
  const { ipcMain, app, shell, systemPreferences, powerSaveBlocker, Notification, dialog, execFile,
    platform = process.platform, trusted, mainWindow, settingsWindow, log = () => {} } = deps;
  const mac = platform === 'darwin';
  /** Blocker ids by reason: 'running' follows the active runs, 'awake' is Connections > Keep this Mac awake. */
  const blockers = new Map();
  const guard = handler => async (event, ...args) => {
    if (!trusted(event)) throw new Error('Shell request refused: unknown sender.');
    return handler(event, ...args);
  };

  ipcMain.handle('oc:sys:power', guard((_event, input) => {
    const { reason, on } = input ?? {};
    if (reason !== 'running' && reason !== 'awake') throw new Error('Unknown power reason.');
    const held = blockers.get(reason);
    if (on === true && held === undefined) blockers.set(reason, powerSaveBlocker.start('prevent-app-suspension'));
    else if (on !== true && held !== undefined) { powerSaveBlocker.stop(held); blockers.delete(reason); }
    return { running: blockers.has('running'), awake: blockers.has('awake') };
  }));

  ipcMain.handle('oc:sys:notify', guard((_event, input) => {
    const { kind, title, body, sound, conv } = input ?? {};
    if (!KINDS.has(kind) || !Notification.isSupported()) return false;
    const n = new Notification({ title: text(title, 120) || app.name, body: text(body, 240), silent: sound !== true });
    n.on?.('click', () => {
      const win = mainWindow();
      if (!win) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (typeof conv === 'string') win.webContents.send('oc:sys:notify-click', conv);
    });
    n.show();
    return true;
  }));

  ipcMain.handle('oc:sys:badge', guard((_event, count) => {
    const n = Number.isSafeInteger(count) && count > 0 ? Math.min(count, 999) : 0;
    if (mac) app.dock?.setBadge(n ? String(n) : '');
    else app.setBadgeCount?.(n);
    return n;
  }));

  ipcMain.handle('oc:sys:bounce', guard(() => {
    if (!mac || !app.dock) return false;
    app.dock.bounce('informational');
    return true;
  }));

  ipcMain.handle('oc:sys:choose-folder', guard(async () => {
    const parent = settingsWindow() ?? mainWindow() ?? undefined;
    const result = await dialog.showOpenDialog(parent, {
      title: 'Chats without a project', properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Choose',
    });
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
  }));

  ipcMain.handle('oc:sys:open-file', guard(async (_event, input) => {
    const { file, app: target } = input ?? {};
    if (typeof file !== 'string' || !path.isAbsolute(file) || file.length > 4096 || /[\u0000-\u001f]/.test(file)) {
      throw new Error('A file path is required.');
    }
    if (target === 'finder') { shell.showItemInFolder(file); return 'finder'; }
    if (mac && OPEN_IN[target]) {
      await new Promise((resolve, reject) => execFile('/usr/bin/open', ['-a', OPEN_IN[target], '--', file],
        error => (error ? reject(error) : resolve())));
      return target;
    }
    const failure = await shell.openPath(file);
    if (failure) throw new Error(failure);
    return 'default';
  }));

  ipcMain.handle('oc:sys:open-external', guard(async (_event, url) => {
    let parsed;
    try { parsed = new URL(url); } catch { throw new Error('A web address is required.'); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Only web addresses open outside.');
    await shell.openExternal(parsed.href);
    return true;
  }));

  ipcMain.handle('oc:sys:permissions', guard(() => {
    if (!mac) return { supported: false };
    const screen = systemPreferences.getMediaAccessStatus('screen');
    return { supported: true, accessibility: !!systemPreferences.isTrustedAccessibilityClient(false), screen: screen === 'granted' };
  }));

  ipcMain.handle('oc:sys:open-privacy', guard(async (_event, which) => {
    const url = PRIVACY[which];
    if (!mac || !url) return false;
    await shell.openExternal(url);
    return true;
  }));

  log('OC_SHELL_SYSTEM registered');
  return {
    /** Release every blocker (the app is quitting). */
    dispose() { for (const id of blockers.values()) powerSaveBlocker.stop(id); blockers.clear(); },
    blockers: () => [...blockers.keys()],
  };
}

module.exports = { registerShellSystem, PRIVACY };
