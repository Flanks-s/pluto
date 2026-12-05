'use strict';

const fs = require('node:fs');
const { writeFile } = require('node:fs/promises');
const path = require('node:path');
const { BrowserWindow, dialog, shell } = require('electron');
const { createCrashLog, reasons, actions } = require('./crashlog.cjs');

function installRecovery(app, ipc, { directory, getCore, offscreen, testing, enabled }) {
  const windows = new Map();
  const recentActions = [];
  const pendingAtLaunch = new Set();
  let quitting = false;
  let exportOpen = false;

  function attempt(action, fallback = null) {
    try { return action(); } catch { return fallback; }
  }
  const log = enabled ? attempt(() => createCrashLog(app, directory)) : null;
  for (const { id, seen } of attempt(() => log?.list() ?? [], [])) {
    if (!seen) pendingAtLaunch.add(id);
  }
  const summary = () => {
    const files = log?.list() ?? [];
    return { count: files.length, next: files.find(({ id, seen }) => !seen && pendingAtLaunch.has(id))?.id ?? null };
  };

  function changed() {
    for (const contents of windows.keys()) {
      // A crashed or closed recipient must not interrupt the request that changed the store.
      if (!contents.isDestroyed() && !contents.isCrashed()) attempt(() => contents.send('oc:crashes-changed'));
    }
  }

  function remember(action) {
    recentActions.push(action);
    if (recentActions.length > 6) recentActions.shift();
  }

  const record = (fault, announce = true) => attempt(() => {
    if (!log) return;
    const core = getCore()?.crashState() ?? { mode: 'mock' };
    log.record({ ...fault, core, recentActions });
    if (announce) changed();
  });

  app.on('before-quit', () => {
    quitting = true;
    for (const page of windows.values()) page.layoutCheckpoint = null;
  });
  process.on('uncaughtException', error => {
    record({ process: 'main', event: 'uncaught-exception',
      errorName: attempt(() => error?.name), stack: attempt(() => error?.stack) }, false);
    attempt(() => getCore()?.stopAfterMainFault());
    app.exit(1);
  });
  app.on('child-process-gone', (_event, details) => {
    if (quitting || !reasons.has(details.reason) || details.reason === 'killed') return;
    record({ process: details.type === 'GPU' ? 'gpu' : 'electron-child', event: 'child-exit', exit: details });
  });

  function trusted(event) {
    const page = windows.get(event.sender);
    const frame = event.senderFrame;
    return page && frame && frame === event.sender.mainFrame && frame.url === page.url ? page : null;
  }
  ipc.on('oc:layout-checkpoint-save', (event, checkpoint) => {
    const page = trusted(event);
    if (!quitting && page?.acceptLayoutCheckpoints) page.layoutCheckpoint = checkpoint;
  });
  ipc.handle('oc:layout-checkpoint-take', event => {
    const page = trusted(event);
    if (quitting || page?.surface !== 'main') return null;
    page.acceptLayoutCheckpoints = true;
    if (!page.restoreLayout) return null;
    page.restoreLayout = false;
    return page.layoutCheckpoint;
  });
  ipc.on('oc:renderer-fault', (event, surface, errorName, stack) => {
    const page = trusted(event);
    if (page) record({ process: 'renderer', event: 'surface-exception', surface, errorName, stack, pageUrl: page.url });
  });
  ipc.on('oc:crashes-action', (event, action) => {
    if (!log || !trusted(event) || !actions.has(action)) return;
    remember(action);
  });

  const handle = (channel, handler) => ipc.handle(`oc:crashes-${channel}`, async (event, id) => {
    const page = trusted(event);
    if (!log || !page) return null;
    try { return await handler(event, id, page); } catch { return null; }
  });
  handle('summary', () => summary());
  handle('view', (_event, id, page) => {
    if (page.surface !== 'main') return null;
    const json = log.view(id);
    page.preview = json === null ? null : { id, json };
    changed();
    return json;
  });
  handle('dismiss', (_event, id, page) => {
    if (page.surface !== 'main') return null;
    log.dismiss(id);
    changed();
    return true;
  });
  handle('delete', (_event, id, page) => {
    if (page.surface !== 'main') return null;
    log.delete(id);
    if (page.preview?.id === id) page.preview = null;
    changed();
    return true;
  });
  handle('delete-all', (_event, _id, page) => {
    if (page.surface !== 'settings') return null;
    try {
      log.deleteAll();
      for (const view of windows.values()) view.preview = null;
    } finally { changed(); }
    return true;
  });
  handle('show', async (_event, _id, page) => {
    if (page.surface !== 'settings') return null;
    fs.mkdirSync(log.directory, { recursive: true, mode: 0o700 });
    if (offscreen) return testing;
    return !await shell.openPath(log.directory);
  });
  handle('export', async (event, id, page) => {
    if (page.surface !== 'main' || exportOpen || !page.preview || page.preview.id !== id) return null;
    const contents = page.preview.json;

    exportOpen = true;
    try {
      const defaultPath = `organic-crash-${id}.json`;
      let filePath;
      if (offscreen) {
        if (!testing) return 'canceled';
        const exports = path.join(app.getPath('userData'), 'exports');
        fs.mkdirSync(exports, { recursive: true, mode: 0o700 });
        filePath = path.join(exports, defaultPath);
      } else {
        const parent = BrowserWindow.fromWebContents(event.sender);
        if (!parent) return null;
        const result = await dialog.showSaveDialog(parent, {
          title: 'Export Crash Report', defaultPath,
          filters: [{ name: 'JSON', extensions: ['json'] }],
        });
        if (result.canceled || !result.filePath) return 'canceled';
        filePath = result.filePath;
      }
      await writeFile(filePath, contents, { mode: 0o600 });
      return 'saved';
    } finally { exportOpen = false; }
  });

  if (testing) {
    ipc.on('oc:crashes-test', (event, kind) => {
      if (trusted(event)?.surface !== 'main') return;
      if (kind === 'renderer') event.sender.forcefullyCrashRenderer();
      if (kind === 'core') getCore()?.debugCrash();
      // Exercise the real uncaught-exception path with text that must not reach disk.
      if (kind === 'main') setImmediate(() => {
        throw new TypeError('PLANTED_CONVERSATION_S2902 /Users/report-test/Private Project/notes.txt report-test@example.test sk-report-test-secret');
      });
    });
  }

  function watchWindow(window, url, surface) {
    const contents = window.webContents;
    // Keep the checkpoint in main memory, scoped to this window and this app process.
    const page = { url, surface, layoutCheckpoint: null, restoreLayout: false, acceptLayoutCheckpoints: false };
    windows.set(contents, page);
    let timer;
    let reloadAt = 0;
    let delay = 0;
    let startingCrashReload = false;
    window.once('closed', () => { windows.delete(contents); clearTimeout(timer); });
    contents.on('did-start-navigation', event => {
      if (!event.isMainFrame || event.isSameDocument) return;
      page.restoreLayout = startingCrashReload && event.url === url;
      startingCrashReload = false;
      page.acceptLayoutCheckpoints = false;
      if (!page.restoreLayout) page.layoutCheckpoint = null;
    });
    contents.on('render-process-gone', (_event, details) => {
      page.preview = null;
      if (details.reason === 'clean-exit' || quitting) return;
      record({ process: 'renderer', event: 'renderer-exit', surface, exit: details });
      if (timer) return;
      // Recover the first crash immediately and back off if the new renderer also fails at startup.
      delay = Date.now() - reloadAt > 30000 ? 0 : Math.min(30000, Math.max(1000, delay * 2));
      timer = setTimeout(() => {
        timer = undefined;
        if (contents.isDestroyed() || quitting || !contents.isCrashed()) return;
        reloadAt = Date.now();
        // Only the navigation started here may take the checkpoint. Keep the trusted page URL unchanged.
        startingCrashReload = surface === 'main';
        void contents.loadURL(url).catch(() => { startingCrashReload = false; });
      }, delay);
    });
  }

  return {
    watchWindow,
    settingsOpened: event => { if (log && trusted(event)) remember('Open Settings'); },
    coreExited: exit => record({ process: 'core', event: 'child-exit',
      exit: { reason: exit.signal ? 'killed' : 'unexpected-exit', ...exit } }),
  };
}

module.exports = { installRecovery };
