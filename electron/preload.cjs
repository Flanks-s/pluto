// Preload: expose only what the renderer needs.
// - platform / shell tags.
// - openSettings(pane?): show the settings window (R11, round 2: a separate window as macOS 0.8 and Canopy).
// - onSettingsPane(fn): in the settings window, the pane asked for when the window was already open.
// - setAppearance(mode): Settings > Appearance's Light / Dark / Auto, for nativeTheme (S3002-09a).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ocShell', {
  platform: process.platform,
  shell: 'electron',
  coreMode: process.argv.includes('--oc-core-mode=live-core') ? 'live-core' : 'mock',
  // S0402-05: the packaged app (live only: no debug layer; main.cjs PACKAGED).
  packaged: process.argv.includes('--oc-packaged'),
  // S0201-14: the system's preferred languages (main.cjs systemLanguagesArg), for Settings > Language "Follow system".
  languages: (process.argv.find(a => a.startsWith('--oc-languages=')) || '').slice('--oc-languages='.length)
    .split(',').filter(Boolean),
  openSettings: (pane) => ipcRenderer.send('oc:open-settings', typeof pane === 'string' ? pane : null),
  // S3002-09a: Settings > Appearance (auto / light / dark) for native materials and the traffic lights.
  setAppearance: (mode) => ipcRenderer.send('oc:appearance', mode),
  // S0201-14: the app menu's words in the interface language (main.cjs builds the menu from them).
  setMenuLabels: (labels) => ipcRenderer.send('oc:menu-labels', labels),
  // S0201-14 check hook (test profiles only): the installed application menu, read in the main process.
  ...(process.argv.includes('--oc-menu-probe') ? { readMenu: () => ipcRenderer.invoke('oc:menu-read') } : {}),
  // H08-02 check hook (test profiles only): the main window's size, minimum and work area; maximize / unmaximize /
  // bounds ({ x, y, width, height }) first when asked (main.cjs oc:test-window).
  ...(process.argv.includes('--oc-menu-probe')
    ? { testWindow: (op, arg) => ipcRenderer.invoke('oc:test-window', op, arg) } : {}),
  logRendererFault: (surface, name, stack) => ipcRenderer.send('oc:renderer-fault', surface, name, stack),
  // S0102-D4c (W6-20): the main window's minimum content size, so editing mode's stage keeps its 0.6 floor and the
  // orbit band fits (the renderer computes it from the chats in Organic; Electron takes a rectangle only).
  setMinSize: (w, h) => ipcRenderer.send('oc:min-size', w, h),
  // S0401-08: the main window's edge drag ended (main.cjs `resized`): outline mode leaves
  // (src/organic/columns/outline.ts).
  onResized: (fn) => {
    const h = () => { try { fn(); } catch { /* the page's own error */ } };
    ipcRenderer.on('oc:resized', h);
    return () => ipcRenderer.removeListener('oc:resized', h);
  },
  onSettingsPane: (fn) => {
    const h = (_e, pane) => { try { fn(pane); } catch { /* the page's own error */ } };
    ipcRenderer.on('oc:settings-pane', h);
    return () => ipcRenderer.removeListener('oc:settings-pane', h);
  },
});

// S3002-09c: typed shell requests for Settings (electron/shell-system.cjs validates every one).
const sys = (channel, ...args) => ipcRenderer.invoke(`oc:sys:${channel}`, ...args);
// Offscreen self-checks never get the real thing (no banners, Dock badge or sleep blocker on the user's Mac): their
// steps install a recording `window.ocSystem` instead.
if (!process.argv.includes('--oc-no-system')) contextBridge.exposeInMainWorld('ocSystem', {
  setPower: (reason, on) => sys('power', { reason, on }),
  notify: input => sys('notify', input),
  setBadge: count => sys('badge', count),
  bounce: () => sys('bounce'),
  chooseFolder: () => sys('choose-folder'),
  openFile: (file, app) => sys('open-file', { file, app }),
  openExternal: url => sys('open-external', url),
  permissions: () => sys('permissions'),
  openPrivacy: which => sys('open-privacy', which),
  onNotifyClick: fn => {
    const h = (_e, conv) => { try { fn(conv); } catch { /* the page's own error */ } };
    ipcRenderer.on('oc:sys:notify-click', h);
    return () => ipcRenderer.removeListener('oc:sys:notify-click', h);
  },
});

contextBridge.exposeInMainWorld('ocLayoutRecovery', {
  save: checkpoint => ipcRenderer.send('oc:layout-checkpoint-save', checkpoint),
  take: () => ipcRenderer.invoke('oc:layout-checkpoint-take'),
});

const crashRequest = (method, id) => ipcRenderer.invoke(`oc:crashes-${method}`, id);
contextBridge.exposeInMainWorld('ocCrashReports', {
  summary: () => crashRequest('summary'),
  view: id => crashRequest('view', id),
  dismiss: id => crashRequest('dismiss', id),
  exportReport: id => crashRequest('export', id),
  deleteReport: id => crashRequest('delete', id),
  deleteAll: () => crashRequest('delete-all'),
  showFolder: () => crashRequest('show'),
  action: name => ipcRenderer.send('oc:crashes-action', name),
  onChange: fn => {
    const listener = () => fn();
    ipcRenderer.on('oc:crashes-changed', listener);
    return () => ipcRenderer.removeListener('oc:crashes-changed', listener);
  },
});
if (process.argv.includes('--oc-crash-test')) {
  contextBridge.exposeInMainWorld('ocCrashTest', kind => ipcRenderer.send('oc:crashes-test', kind));
}
if (process.argv.includes('--oc-ll-input-trace')) {
  contextBridge.exposeInMainWorld('ocLLInputTrace', rows => ipcRenderer.send('oc:ll-input-trace', rows));
}

if (process.argv.includes('--oc-core-client')) {
  contextBridge.exposeInMainWorld('ocCore', {
    info: () => ipcRenderer.invoke('oc:core:info'),
    // S0402-08: { ok, value: { reason, detail? } } (src/core/wire.ts CoreStatus); onStatus gets the bare status.
    status: () => ipcRenderer.invoke('oc:core:status'),
    retry: () => ipcRenderer.invoke('oc:core:retry'),
    // S0402 onboarding: { fresh, backfill } from Settings › Organic › Chat titles.
    setTitlePolicy: policy => ipcRenderer.invoke('oc:core:titles', policy),
    onStatus: fn => {
      const listener = (_event, status) => fn(status);
      ipcRenderer.on('oc:core:status', listener);
      return () => ipcRenderer.removeListener('oc:core:status', listener);
    },
    request: input => ipcRenderer.invoke('oc:core:request', input),
    rolloutUsage: id => ipcRenderer.invoke('oc:core:rollout-usage', id),
    readAttachment: ref => ipcRenderer.invoke('oc:core:attachment', ref),
    readShortNames: rows => ipcRenderer.invoke('oc:core:short-names:read', rows),
    requestShortNames: rows => ipcRenderer.invoke('oc:core:short-names:request', rows),
    write: (input, id) => ipcRenderer.invoke('oc:core:write', input, id),
    cancelWrite: id => ipcRenderer.invoke('oc:core:write:cancel', id),
    openEvents: (id, checkpoint) => ipcRenderer.invoke('oc:core:events:open', id, checkpoint),
    closeEvents: id => ipcRenderer.invoke('oc:core:events:close', id),
    onEvents: fn => {
      const listener = (_event, id, message) => fn(id, message);
      ipcRenderer.on('oc:core:events:message', listener);
      return () => ipcRenderer.removeListener('oc:core:events:message', listener);
    },
  });
}

if (process.argv.includes('--oc-settings-client')) {
  contextBridge.exposeInMainWorld('ocCoreSettings', {
    previewChats: input => ipcRenderer.invoke('oc:settings:operation', 'previewChats', input),
    applyChats: input => ipcRenderer.invoke('oc:settings:operation', 'applyChats', input),
    readStorage: () => ipcRenderer.invoke('oc:settings:operation', 'readStorage'),
    readWorktrees: () => ipcRenderer.invoke('oc:settings:operation', 'readWorktrees'),
    previewStorage: input => ipcRenderer.invoke('oc:settings:operation', 'previewStorage', input),
    applyStorage: input => ipcRenderer.invoke('oc:settings:operation', 'applyStorage', input),
    detectImport: () => ipcRenderer.invoke('oc:settings:operation', 'detectImport'),
    startImport: input => ipcRenderer.invoke('oc:settings:operation', 'startImport', input),
    importStatus: input => ipcRenderer.invoke('oc:settings:operation', 'importStatus', input),
    readPlugins: () => ipcRenderer.invoke('oc:settings:operation', 'readPlugins'),
    searchPlugins: input => ipcRenderer.invoke('oc:settings:operation', 'searchPlugins', input),
    pluginDetails: input => ipcRenderer.invoke('oc:settings:operation', 'pluginDetails', input),
    changePlugin: input => ipcRenderer.invoke('oc:settings:operation', 'changePlugin', input),
    readMcp: () => ipcRenderer.invoke('oc:settings:operation', 'readMcp'),
    changeMcp: input => ipcRenderer.invoke('oc:settings:operation', 'changeMcp', input),
    signInMcp: input => ipcRenderer.invoke('oc:settings:operation', 'signInMcp', input),
    readSkills: () => ipcRenderer.invoke('oc:settings:operation', 'readSkills'),
    changeSkill: input => ipcRenderer.invoke('oc:settings:operation', 'changeSkill', input),
    readBrowser: () => ipcRenderer.invoke('oc:settings:operation', 'readBrowser'),
    writeBrowser: input => ipcRenderer.invoke('oc:settings:operation', 'writeBrowser', input),
    readComputer: () => ipcRenderer.invoke('oc:settings:operation', 'readComputer'),
    writeComputer: input => ipcRenderer.invoke('oc:settings:operation', 'writeComputer', input),
    readAppshots: () => ipcRenderer.invoke('oc:settings:operation', 'readAppshots'),
    changeAppshots: input => ipcRenderer.invoke('oc:settings:operation', 'changeAppshots', input),
    readConfig: () => ipcRenderer.invoke('oc:settings:operation', 'readConfig'),
    writeConfig: input => ipcRenderer.invoke('oc:settings:operation', 'writeConfig', input),
    readModels: () => ipcRenderer.invoke('oc:settings:operation', 'readModels'),
    openConfig: () => ipcRenderer.invoke('oc:settings:operation', 'openConfig'),
    readArchives: () => ipcRenderer.invoke('oc:settings:operation', 'readArchives'),
    changeArchived: input => ipcRenderer.invoke('oc:settings:operation', 'changeArchived', input),
    readAccount: () => ipcRenderer.invoke('oc:settings:operation', 'readAccount'),
    readLimits: () => ipcRenderer.invoke('oc:settings:operation', 'readLimits'),
    readUsage: () => ipcRenderer.invoke('oc:settings:operation', 'readUsage'),
    signOut: version => ipcRenderer.invoke('oc:settings:operation', 'signOut', version),
    openWeb: destination => ipcRenderer.invoke('oc:settings:operation', 'openWeb', destination),
    resetMemory: version => ipcRenderer.invoke('oc:settings:operation', 'resetMemory', version),
    readRules: () => ipcRenderer.invoke('oc:settings:operation', 'readRules'),
    saveRules: input => ipcRenderer.invoke('oc:settings:operation', 'saveRules', input),
    readAgents: () => ipcRenderer.invoke('oc:settings:operation', 'readAgents'),
    saveAgents: input => ipcRenderer.invoke('oc:settings:operation', 'saveAgents', input),
  });
}
if (process.argv.includes('--oc-core-client')) {
  contextBridge.exposeInMainWorld('ocCoreSettingsUpdates', {
    playAppshotSound: () => ipcRenderer.invoke('oc:settings:appshot-sound'),
    readDefaults: cwd => ipcRenderer.invoke('oc:settings:defaults', cwd),
    readThreadPermissions: id => ipcRenderer.invoke('oc:settings:thread-permissions', id),
    onChange: fn => {
      const listener = (_event, change) => fn(change);
      ipcRenderer.on('oc:settings:changed', listener);
      return () => ipcRenderer.removeListener('oc:settings:changed', listener);
    },
  });
}
