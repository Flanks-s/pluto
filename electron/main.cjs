// Electron main process for Organic Codex WebUI (shown to the user as Pluto, S0402-01).
// Keep this file small: window creation, CLI flags, single instance, clean close.
// Windows: our own title area under Electron's caption buttons (titleBarOverlay). macOS (batch 11, the MBP): the
// traffic lights inset top left as macOS 0.8's window (OrganicWindow.swift: fullSizeContentView, transparent title
// bar, hidden title), a minimal app menu (Quit, Edit, Window) that takes none of our shortcuts, and closing the window
// or Cmd+Q quits at once. Settings open in a second window (R11, round 2); closing the main window still quits.
// Flags:
//   --dev                 load the Vite dev server (http://localhost:5173) instead of dist/
//   --cdp=<port>          expose Chrome DevTools Protocol for the in-page input driver (tools/drive.mjs)
//   --x=<px> --y=<px>     window position (screen px); default: centred on the primary display
//   --w=<px> --h=<px>     content size; default 1296x859 (same as the WinUI A/B launcher)
//   --title=<text>        window title (used to tell side-by-side windows apart)
//   --scenario=<name>     passed to the renderer as ?scenario=<name>
//   --autoplay=<0|secs>   passed to the renderer as ?autoplay=<value>
//   --outline=<kinds>     S0201-16, test only: outline mode on for switch,drawer,editing (or all); also OC_OUTLINE=…
//   --intent              S0201-17, test only: record what the code means to update per frame (src/debug/intent.ts); also OC_INTENT=1
//   --ablate=<kinds>      S0201-17, test only: take kinds out (src/debug/ablate.ts: shadows,pills,edges-top,...); also OC_ABLATE=…
//   --motion              S0401-03, test only: log what the column motion planned and wrote per frame into the trace
//                         (src/debug/motionLog.ts, for tools/motion/expr.mjs); also OC_MOTION=1
//   --jank=<mode>         S0401-03, test only: drop frames on purpose (src/debug/jank.ts: busy, comp, skip, hold); also
//                         OC_JANK=…; turns --motion on
//   --mock | --live-core default to the mock engine, or enable the Core connection
//   --core-url=<url>     attach to a loopback Core in live mode without owning its process
//   --input-trace        write LL pointer, mouse and wheel diagnostics to JSONL in userData
//   --offscreen           never show a window: render offscreen at 60 fps for a driver over --cdp (self-checks while
//                         the user has the real window). Its own profile, so it never meets the real window's
//                         single-instance lock, settings or GPU cache.
//   --test-profile=<offscreen|realtest>  pick an isolated userData before the single-instance lock (tools/oc.py).
//   --offscreen-user-data=<absolute path>  use a fresh per-run profile for an offscreen tool launch.
//   --crash-test          enable fault injection and a test save destination in an explicit offscreen profile
//   --warmup-only         an offscreen warm-up with the real window's profile (its GPU cache): a few mode switches,
//                         Customize, a New Chat, Reset, then quit (about 15 s). Start-OC-WebUI.command --warmup.
//   --dpr=<n>             device pixel ratio (e.g. 2 for a Retina check). Offscreen: device emulation (a forced scale
//                         factor breaks the offscreen size); a driver may change it live (Emulation.*).
//   --test-home=<absolute dir>  S0402-05: run on a test profile with <dir> standing in for the home folder (below).
//                         The packaged app (Pluto, app.isPackaged) honours this flag and no other: it is live only.
'use strict';
// The quiet-machine guard first of all (sprint 261202): while another worktree measures in the real window, an app
// started from here exits at once, whatever started it. The user's own checkout is never blocked (quiet-guard.cjs).
// S0402-05: not in the packaged app, which belongs to no worktree.
if (!require('electron').app.isPackaged) {
  const why = require('./quiet-guard.cjs').quietBlocks({ root: require('node:path').resolve(__dirname, '..') });
  if (why) {
    console.error(`[quiet] ${why}`);
    process.exit(3);
  }
}
const { app, BrowserWindow, Menu, screen, protocol, net, ipcMain, shell, systemPreferences, powerSaveBlocker,
  Notification, dialog, nativeTheme } = require('electron');
const { execFile } = require('node:child_process');
const { registerShellSystem } = require('./shell-system.cjs');
const path = require('path');
const { pathToFileURL } = require('url');
const { CoreService, coreOptions } = require('./core-service.cjs');
const { registerCoreIpc } = require('./core-ipc.cjs');
const { registerSettingsIpc } = require('./settings-ipc.cjs');
const { installRecovery } = require('./recovery.cjs');
const { registerLLInputTrace } = require('./ll-input-trace.cjs');

// Serve dist/ from app://oc/ instead of file://: a real origin, so the renderer may read its own textures' pixels
// (canvas getImageData is refused on file:// pages, which flattened the planets; CANDIDATES L2-5).
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);
const DIST = path.join(__dirname, '..', 'dist');
const MAC = process.platform === 'darwin';
// S0402-05 (LANES-S0402 contract 5): the packaged app is live only. None of the test or debug switches reach it: no
// OC_* environment, no flag but --test-home (flag() reads ARGV), the live Core always (main window below), no debug
// layer (preload `packaged`, src/main.tsx). Unpackaged runs (development, the tools) are unchanged.
const PACKAGED = app.isPackaged;
if (PACKAGED) for (const key of Object.keys(process.env)) if (key.startsWith('OC_')) delete process.env[key];
const ARGV = PACKAGED ? process.argv.filter(a => a.startsWith('--test-home=')) : process.argv;

/** macOS app menu: Quit (Cmd+Q), Edit (copy / paste / select all / undo in inputs), Window (minimize, close). No View
 *  menu (its reload / zoom / devtools keys) and nothing on Cmd+N, F, L, ., comma, Ctrl+Cmd+S or Shift+Cmd+Enter.
 *  S0201-14: the labels come from the renderer's dictionary in the interface language (`oc:menu-labels`, src/i18n
 *  MENU); `labels` null = Electron's own role labels (English), as before the renderer has said anything. Every item
 *  that shows text gets an explicit label then, because the app has no .lproj and Electron's role labels are English. */
const MENU_KEYS = ['about', 'hide', 'hideOthers', 'unhide', 'quit', 'edit', 'undo', 'redo', 'cut', 'copy', 'paste',
  'selectAll', 'window', 'minimize', 'close'];
function macMenu(labels = null) {
  const L = key => (labels && labels[key] ? { label: labels[key].replaceAll('{app}', app.name) } : {});
  return Menu.buildFromTemplate([
    { role: 'appMenu', submenu: [
      { role: 'about', ...L('about') }, { type: 'separator' },
      { role: 'hide', ...L('hide') }, { role: 'hideOthers', ...L('hideOthers') }, { role: 'unhide', ...L('unhide') },
      { type: 'separator' },
      { role: 'quit', ...L('quit') },
    ] },
    { role: 'editMenu', ...L('edit'), submenu: [
      { role: 'undo', ...L('undo') }, { role: 'redo', ...L('redo') }, { type: 'separator' },
      { role: 'cut', ...L('cut') }, { role: 'copy', ...L('copy') }, { role: 'paste', ...L('paste') },
      { role: 'selectAll', ...L('selectAll') },
    ] },
    { role: 'windowMenu', ...L('window'), submenu: [{ role: 'minimize', ...L('minimize') }, { role: 'close', ...L('close') }] },
  ]);
}

/** S0201-14: labels from a renderer, checked (known keys, short plain strings, all present) or null. */
function menuLabelsFrom(value) {
  if (!value || typeof value !== 'object') return null;
  const out = {};
  for (const key of MENU_KEYS) {
    const v = value[key];
    if (typeof v !== 'string' || !v.trim() || v.length > 80 || /[\u0000-\u001f]/.test(v)) return null;
    out[key] = v;
  }
  return out;
}

/** S0201-14 check hook: the installed application menu as label / role trees, plus Electron's own role labels for the
 *  same template (what English must equal). */
function menuTree(menu) {
  return menu ? menu.items.map(item => ({ label: item.label, role: item.role || null,
    submenu: item.submenu ? menuTree(item.submenu) : undefined })).filter(item => item.label || item.submenu) : null;
}

/** S0201-14: the system's preferred languages for the renderer's "Follow system" (src/i18n), as one argv entry for the
 *  preload. Test profiles (offscreen self-checks, realtest) report English so checks that read English text stay
 *  deterministic on any machine; OC_SYSTEM_LANGUAGES ("zh-Hans-CN,en") stands in for the system in a check. */
function systemLanguagesArg(isTestProfile) {
  let list = [];
  if (process.env.OC_SYSTEM_LANGUAGES) list = process.env.OC_SYSTEM_LANGUAGES.split(',');
  else if (isTestProfile) list = ['en-US'];
  else {
    try { list = app.getPreferredSystemLanguages(); } catch { list = []; }
    if (!list.length) try { list = [app.getLocale()]; } catch { list = []; }
  }
  list = list.map(s => String(s).trim()).filter(s => /^[A-Za-z0-9-]{1,35}$/.test(s)).slice(0, 8);
  return list.length ? [`--oc-languages=${list.join(',')}`] : [];
}

function flag(name, fallback) {
  const hit = ARGV.find(a => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const eq = hit.indexOf('=');
  return eq < 0 ? true : hit.slice(eq + 1);
}

const testHome = flag('test-home', null);
if (testHome !== null) {
  if (typeof testHome !== 'string' || !path.isAbsolute(testHome)) {
    throw new Error('--test-home requires an absolute path');
  }
  const appData = MAC ? path.join(testHome, 'Library', 'Application Support')
    : process.platform === 'win32' ? path.join(testHome, 'AppData', 'Roaming') : path.join(testHome, '.config');
  process.env.HOME = testHome;
  process.env.CODEX_HOME = path.join(testHome, '.codex');
  for (const name of ['CODEX_SQLITE_HOME', 'ORGANIC_CORE_DATA_DIR', 'ORGANIC_CORE_WORK_ROOT']) delete process.env[name];
  console.log('OC_TEST_HOME ' + JSON.stringify({ home: testHome, codexHome: process.env.CODEX_HOME }));
  if (process.platform === 'win32') Object.assign(process.env, { USERPROFILE: testHome, APPDATA: appData });
  app.setPath('home', testHome);
  app.setPath('appData', appData);
}
// S0402-05: Windows taskbar grouping and notifications follow the installer's shortcut (appId in
// electron-builder.config.cjs).
if (PACKAGED && process.platform === 'win32') app.setAppUserModelId('com.organiccodex.pluto');

const cdp = flag('cdp', null);
if (cdp) app.commandLine.appendSwitch('remote-debugging-port', String(cdp));
const warmupOnly = !!flag('warmup-only', false);
const offscreen = !!flag('offscreen', false) || warmupOnly;
const inputTrace = flag('input-trace', false) === true;
const testProfile = flag('test-profile', offscreen && !warmupOnly ? 'offscreen' : null);
// S0102-10 (W6-17, battery): a window that is minimised, hidden or fully covered stops drawing and its timers slow
// down (Chromium's background throttling, as in any browser tab). Before this every launch turned it off (no reason
// recorded, skeleton 7c75331): Electron then keeps drawing and swapping frames for a hidden window, so the user's
// window behind others or minimised still drew every display frame while a chat ran. Only tool launches keep it off,
// for a documented reason: a CDP driver (--cdp: tools/oc.py, drive.mjs, perf-run.py) and the offscreen runs drive
// and record a window that may be covered or is never shown, and need its frames and timers at full rate there.
// What changes for the user: nothing while the window shows; while it does not, rAF loops and CSS motion pause and
// timers run at most once a second (Core events still arrive at once over IPC, so notifications and the Dock badge
// are not delayed), and the page reports `visibilityState: hidden`.
const throttleHidden = !offscreen && !cdp;
const offscreenUserData = flag('offscreen-user-data', null);
const APP_NAME = 'Pluto';
const EDITION = PACKAGED ? require('../package.json').plutoEdition ?? 'self' : 'self';
if (EDITION !== 'self' && EDITION !== 'dist') throw new Error(`Unknown Pluto edition ${JSON.stringify(EDITION)}`);
const USER_DATA_FOLDERS = { self: 'organic-codex-webui', dist: 'Pluto' };
const APP_DATA_FOLDERS = { self: 'Organic Codex WebUI', dist: 'Pluto' };
const USER_DATA_FOLDER = USER_DATA_FOLDERS[EDITION];
const APP_DATA_FOLDER = APP_DATA_FOLDERS[EDITION];
app.setName(APP_NAME);
{
  let userData = path.join(app.getPath('appData'), USER_DATA_FOLDER);
  if (offscreenUserData !== null) {
    if (!offscreen || warmupOnly || typeof offscreenUserData !== 'string' || !path.isAbsolute(offscreenUserData)) {
      throw new Error('--offscreen-user-data requires an offscreen tool launch and an absolute path');
    }
    userData = offscreenUserData;
  } else if (testProfile !== null) {
    if (testProfile !== 'offscreen' && testProfile !== 'realtest') throw new Error('Invalid --test-profile');
    userData = `${userData}-${testProfile}`;
  }
  app.setPath('userData', userData);
  // Crashpad follows the pinned folder in every run (the same folder Electron derives from userData by default), so
  // no block above needs to read or set userData for it.
  app.setPath('crashDumps', path.join(userData, 'Crashpad'));
}
// macOS About (the app menu's About item): without options AppKit reads the bundle, which says Electron and Electron's
// version in a dev run. An empty build version leaves out the "(…)" after the version.
if (MAC) app.setAboutPanelOptions({ applicationName: APP_NAME, applicationVersion: app.getVersion(), version: '' });
if (offscreenUserData !== null || testProfile !== null || testHome !== null) {
  console.log('OC_TEST_USER_DATA ' + JSON.stringify(app.getPath('userData')));
}
const dpr = Number(flag('dpr', 0));
if (dpr > 0 && !offscreen) app.commandLine.appendSwitch('force-device-scale-factor', String(dpr));
if (offscreen) {
  // macOS: invisible to the user at the MBP: no Dock icon, no menu bar, no activation or focus taken, nothing
  // ordered front. Nothing below calls focus() or activates the app in this mode.
  if (process.platform === 'darwin') {
    try { app.setActivationPolicy('accessory'); } catch { app.dock?.hide(); }
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  let settingsWin = null;
  // H08-02 (hand test 08: after a Zoom the window was wider than the screen and could not be made smaller): the
  // minimum the page asks for (oc:min-size) never goes past the work area of the display the window is on. Set again
  // when the window moves (to another display) and when a display comes, goes or changes its metrics.
  let minWanted = [720, 520];
  const applyMinSize = () => {
    if (!win || win.isDestroyed()) return;
    const wa = screen.getDisplayMatching(win.getBounds()).workArea;
    const mw = Math.max(720, Math.min(minWanted[0], wa.width)), mh = Math.max(520, Math.min(minWanted[1], wa.height));
    const [cw, ch] = win.getMinimumSize();
    if (cw !== mw || ch !== mh) win.setMinimumSize(mw, mh);
  };
  let settingsUrl;
  let mainUrl;
  let pageUrl = null; // (extra query) => the renderer URL, set once the app is ready
  let core = null;
  let coreClosed = false;
  const crashTesting = !app.isPackaged && typeof offscreenUserData === 'string' && flag('crash-test', false) === true;
  const crashRoot = MAC && offscreenUserData === null && testProfile === null
    ? path.join(app.getPath('appData'), APP_DATA_FOLDER) : app.getPath('userData');
  const recovery = installRecovery(app, ipcMain, {
    directory: path.join(crashRoot, 'crashes'), getCore: () => core, offscreen,
    testing: crashTesting, enabled: !warmupOnly,
  });
  app.on('before-quit', event => {
    if (!core || coreClosed) return;
    event.preventDefault();
    win?.hide();
    settingsWin?.hide();
    core.close().catch(error => console.error('OC_CORE_SHUTDOWN_ERROR', error.message)).finally(() => {
      if (coreClosed) return;
      coreClosed = true;
      app.quit();
    });
  });

  /** R11 (round 2): settings in their own window, as macOS 0.8 (SettingsWindow.swift: 880x660, min 760x480, zoom
   *  off, transparent title bar) with Canopy's look. One at a time; asking again brings it front on that pane. In the
   *  offscreen self-check it is offscreen too, so nothing ever shows at the user's screen. */
  function openSettingsWindow(pane) {
    if (!pageUrl) return;
    if (settingsWin) {
      if (pane) settingsWin.webContents.send('oc:settings-pane', pane);
      if (!offscreen) { if (settingsWin.isMinimized()) settingsWin.restore(); settingsWin.focus(); }
      return;
    }
    const W = 880, H = 660;
    const at = win ? win.getBounds() : screen.getPrimaryDisplay().workArea;
    const nativeSidebar = MAC && !offscreen;
    settingsWin = new BrowserWindow({
      x: Math.round(at.x + (at.width - W) / 2), y: Math.round(at.y + Math.max(0, (at.height - H) / 2)),
      width: W, height: H, useContentSize: true, minWidth: 760, minHeight: 480,
      maximizable: false, fullscreenable: false,
      title: 'Settings',
      show: false,
      ...(MAC
        // Electron restores the opaque AppKit frame highlight unless transparent is explicit
        // (NativeWindowMac::OnWidgetInitialized). The title bar still supplies native corners and controls.
        ? {
            titleBarStyle: 'hiddenInset', transparent: true, backgroundColor: '#00000000', hasShadow: true,
            // S3002-09a (board 8 round 3, W4-14): the lights sit in the full-bleed sidebar at Canopy's place
            // (.cn-set-lights 18.5, 18.5), their centre line on the toolbar's (52 / 2).
            trafficLightPosition: { x: 18, y: 18 },
            ...(nativeSidebar ? { vibrancy: 'sidebar' } : {}),
          }
        : {
            backgroundColor: '#1e1e1e', titleBarStyle: 'hidden',
            titleBarOverlay: { color: '#00000000', symbolColor: '#e8e8e8', height: 36 },
          }),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        additionalArguments: ['--oc-settings-client', ...(core ? ['--oc-core-mode=live-core'] : []),
          ...(PACKAGED ? ['--oc-packaged'] : []),
          ...(offscreen ? ['--oc-no-system'] : []), ...systemLanguagesArg(testProfile !== null || offscreenUserData !== null)],
        contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
        backgroundThrottling: throttleHidden,
        ...(offscreen ? { offscreen: true } : {}),
      },
    });
    if (offscreen) settingsWin.webContents.setFrameRate(60);
    if (!MAC) settingsWin.removeMenu();
    if (!offscreen) settingsWin.once('ready-to-show', () => settingsWin && settingsWin.show());
    settingsWin.on('page-title-updated', e => e.preventDefault());
    settingsWin.on('closed', () => { settingsWin = null; });
    const url = settingsUrl = pageUrl({
      window: 'settings', ...(pane ? { pane } : {}), ...(nativeSidebar ? { material: 'sidebar' } : {}),
    });
    recovery.watchWindow(settingsWin, url, 'settings');
    settingsWin.loadURL(url);
  }
  registerSettingsIpc(ipcMain, {
    settings: () => settingsWin && { contents: settingsWin.webContents, url: settingsUrl },
    main: () => win && { contents: win.webContents, url: mainUrl },
    core: () => core,
    openExternal: url => shell.openExternal(url),
    playSound: offscreen ? undefined : () => shell.beep(),
    openEditor: async file => {
      if (MAC) await new Promise((resolve, reject) => execFile('/usr/bin/open', ['-t', file],
        error => error ? reject(new Error('Could not open config.toml in the text editor.')) : resolve()));
      else {
        const error = await shell.openPath(file);
        if (error) throw new Error(error);
      }
    },
    notify: change => {
      if (win && !win.isDestroyed()) win.webContents.send('oc:settings:changed', change);
    },
  });
  // S3002-09a: Settings > Appearance. Light / Dark pin the native appearance (sidebar vibrancy, traffic lights,
  // prefers-color-scheme in both windows); Auto hands it back to the system, which the renderers then follow live.
  ipcMain.on('oc:appearance', (_event, mode) => {
    const source = mode === 'light' || mode === 'dark' ? mode : 'system';
    if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
  });
  ipcMain.on('oc:min-size', (event, w, h) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
    const ok = v => typeof v === 'number' && Number.isFinite(v);
    if (!ok(w) || !ok(h)) return;
    minWanted = [Math.round(Math.min(4000, Math.max(720, w))), Math.round(Math.min(3000, Math.max(520, h)))];
    applyMinSize();
  });
  // S0201-14: the interface language changed (Settings, or the system's under Follow system): the app menu is built
  // again from the renderer's words at once. Only our own windows talk on this channel; offscreen runs install it too
  // (accessory policy: never shown) so the check reads the real menu.
  let menuLabels = null;
  ipcMain.on('oc:menu-labels', (event, labels) => {
    if (!MAC || (event.sender !== win?.webContents && event.sender !== settingsWin?.webContents)) return;
    const next = menuLabelsFrom(labels);
    if (!next || JSON.stringify(next) === JSON.stringify(menuLabels)) return;
    menuLabels = next;
    Menu.setApplicationMenu(macMenu(menuLabels));
  });
  if (testProfile !== null || offscreenUserData !== null) {
    ipcMain.handle('oc:menu-read', () => ({ app: app.name, menu: menuTree(Menu.getApplicationMenu()),
      roles: menuTree(macMenu(null)) }));
    // H08-02 check hook (test profiles only): the main window's size, minimum and work area, a Zoom / maximise and its
    // undoing, and setBounds, so the regress check can do what the user did
    // (tools/steps/audit-s0402/H08-02-zoom.json).
    ipcMain.handle('oc:test-window', (event, op, arg) => {
      if (!win || win.isDestroyed() || event.sender !== win.webContents) return null;
      if (op === 'maximize') win.maximize();
      else if (op === 'unmaximize') win.unmaximize();
      else if (op === 'bounds' && arg && typeof arg === 'object') {
        const b = win.getBounds();
        const n = k => (typeof arg[k] === 'number' && Number.isFinite(arg[k]) ? Math.round(arg[k]) : b[k]);
        win.setBounds({ x: n('x'), y: n('y'), width: n('width'), height: n('height') });
      }
      return { bounds: win.getBounds(), min: win.getMinimumSize(), maximized: win.isMaximized(),
        workArea: screen.getDisplayMatching(win.getBounds()).workArea };
    });
  }
  ipcMain.on('oc:open-settings', (event, pane) => {
    recovery.settingsOpened(event);
    openSettingsWindow(typeof pane === 'string' ? pane : null);
  });

  // S3002-09c: sleep blocker, notifications, Dock badge, folder chooser, open-in, privacy status. Both of our own
  // windows may ask; nothing else can.
  const shellSystem = registerShellSystem({
    ipcMain, app, shell, systemPreferences, powerSaveBlocker, Notification, dialog, execFile,
    mainWindow: () => win, settingsWindow: () => settingsWin,
    trusted: event => {
      const from = event.sender;
      if (!pageUrl || !((win && from === win.webContents) || (settingsWin && from === settingsWin.webContents))) return false;
      try { return new URL(event.senderFrame?.url ?? '').origin === new URL(pageUrl()).origin; } catch { return false; }
    },
  });
  app.on('will-quit', () => shellSystem.dispose());

  app.on('second-instance', () => {
    if (win && !offscreen) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    try {
      const options = coreOptions(PACKAGED ? ['--live-core'] : process.argv, process.env, undefined, offscreen,
        undefined, APP_DATA_FOLDER);
      if (options) {
        if (crashTesting && options.own) options.dataDir = path.join(offscreenUserData, 'Core');
        core = new CoreService(options, console.log, recovery.coreExited);
        // The macOS offscreen launcher uses SIGTERM. Route it through the same cleanup as Cmd+Q.
        process.on('SIGTERM', () => app.quit());
      }
    } catch (error) {
      console.error('OC_CORE_CONFIG_ERROR', error.message);
      app.exit(2);
      return;
    }
    protocol.handle('app', req => {
      const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html';
      const file = path.normalize(path.join(DIST, rel));
      if (!file.startsWith(DIST)) return new Response('forbidden', { status: 403 });
      return net.fetch(pathToFileURL(file).toString());
    });
    const w = Number(flag('w', 1296));
    const h = Number(flag('h', 859));
    const wa = screen.getPrimaryDisplay().workArea;
    const x = flag('x', null) != null ? Number(flag('x')) : Math.round(wa.x + (wa.width - w) / 2);
    const y = flag('y', null) != null ? Number(flag('y')) : Math.round(wa.y + (wa.height - h) / 2);

    win = new BrowserWindow({
      x, y, width: w, height: h, useContentSize: true,
      minWidth: 720, minHeight: 520,
      title: String(flag('title', APP_NAME)),
      backgroundColor: '#1e1e1e',
      show: false,
      ...(MAC
        // macOS: the traffic lights inset top left, over our 36 px drag strip (no titleBarOverlay there).
        // S0402-04 (user 12-04 18:59, option 2): at 18, 18 (the settings window's place), set once here so they never
        // jump between modes; Drawer head B frames them 10 px in (drawer.css). Not setWindowButtonPosition per mode:
        // that jumps 6-7 px.
        ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } }
        // Native Windows caption buttons (with Snap Layouts) drawn over our own title area.
        : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#e8e8e8', height: 36 } }),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        additionalArguments: [
          ...(PACKAGED ? ['--oc-packaged'] : []),
          ...(offscreen ? ['--oc-no-system'] : []),
          ...systemLanguagesArg(testProfile !== null || offscreenUserData !== null),
          ...(testProfile !== null || offscreenUserData !== null ? ['--oc-menu-probe'] : []),
          ...(core ? ['--oc-core-mode=live-core', '--oc-core-client'] : []),
          ...(crashTesting ? ['--oc-crash-test'] : []),
          ...(inputTrace ? ['--oc-ll-input-trace'] : []),
        ],
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: throttleHidden,
        ...(offscreen ? { offscreen: true } : {}),
      },
    });
    if (offscreen) {
      win.webContents.setFrameRate(60);
      if (dpr > 0) {
        const size = { width: w, height: h };
        const emulate = () => win && win.webContents.enableDeviceEmulation({
          screenPosition: 'desktop', screenSize: size, viewPosition: { x: 0, y: 0 }, viewSize: size,
          deviceScaleFactor: dpr, scale: 1,
        });
        win.webContents.on('dom-ready', emulate);
      }
    }
    // S0201-14: offscreen too (accessory activation policy: no menu bar is ever shown), so its check reads the menu.
    if (MAC) Menu.setApplicationMenu(macMenu(menuLabels)); else win.removeMenu();
    if (!offscreen) win.once('ready-to-show', () => win.show());
    // Keep the title we set; the page <title> must not override it.
    win.on('page-title-updated', e => e.preventDefault());
    win.on('resized', () => { if (win && !win.isDestroyed()) win.webContents.send('oc:resized'); });
    for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
      win.on(ev, () => { if (win && !win.isDestroyed()) win.webContents.send('oc:resized'); });
    }
    win.on('moved', applyMinSize);
    for (const ev of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(ev, applyMinSize);
    // Closing the main window ends the app at once, settings window or not (U-CLOSE).
    win.on('closed', () => { win = null; if (settingsWin) settingsWin.destroy(); app.quit(); });

    const query = {};
    if (flag('scenario', null)) query.scenario = String(flag('scenario'));
    if (flag('autoplay', null) != null) query.autoplay = String(flag('autoplay'));
    // S0401-08: outline mode fixed for this run, whatever the setting says (measurements; live Core has no debug API):
    // --outline=switch[,min=N] or --outline=off, --outline-min=N (or OC_OUTLINE=… / OC_OUTLINE_MIN=… in the
    // environment; tools/rw/run-real.sh passes its environment on).
    {
      const ol = flag('outline', process.env.OC_OUTLINE || null);
      if (ol && ol !== true) query.outline = String(ol);
      const n = flag('outline-min', process.env.OC_OUTLINE_MIN || null);
      if (n && n !== true) query['outline-min'] = String(n);
    }
    if (flag('intent', process.env.OC_INTENT === '1')) query.intent = '1'; // S0201-17 (test only): src/debug/intent.ts
    { const ab = flag('ablate', process.env.OC_ABLATE || null); if (ab && ab !== true) query.ablate = String(ab); } // S0201-17 (test only)
    if (flag('motion', process.env.OC_MOTION === '1')) query.motion = '1'; // S0401-03 (test only): src/debug/motionLog.ts
    { const jk = flag('jank', process.env.OC_JANK || null); if (jk && jk !== true) query.jank = String(jk); } // S0401-03 (test only)
    query.shell = 'electron';
    pageUrl = (extra = {}) => {
      const q = new URLSearchParams({ ...query, ...extra }).toString();
      return flag('dev', false) ? `http://localhost:5173/?${q}` : `app://oc/index.html?${q}`;
    };

    if (warmupOnly) {
      // Plays the first uses the GPU compiles pipelines for, then quits (the cache is written on the way out).
      const WARM = `(async () => {
        const A = window.__oc.actions, w = ms => new Promise(r => setTimeout(r, ms));
        A.setPaused(true);
        for (let i = 0; i < 4; i++) { A.toggleMode(); await w(2300); }
        try { A.customize('A'); await w(1500); } catch (e) {}
        window.__oc.reset(); await w(900);
        try { A.newChat(); await w(1500); } catch (e) {}
        window.__oc.reset(); await w(900);
        // R20: Canopy's model picker compiles its blur pipelines on first open (~600 ms, CANDIDATES L6-02).
        try { const l = document.querySelector('[data-model-label]'); if (l) { l.click(); await w(1200); } } catch (e) {}
        window.__oc.reset(); await w(900);
        return 'warm';
      })()`;
      win.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          win.webContents.executeJavaScript(WARM).catch(() => {}).finally(() => app.quit());
        }, 2000);
      });
      setTimeout(() => app.quit(), 60000);
    }

    const url = mainUrl = pageUrl();
    recovery.watchWindow(win, url, 'main');
    if (core) registerCoreIpc(ipcMain, win.webContents, url, core);
    if (inputTrace) registerLLInputTrace(ipcMain, win.webContents, url, app.getPath('userData'));
    win.loadURL(url);
  });

  // Closing the window ends the app at once: no synchronous save on the way out (U-CLOSE).
  app.on('window-all-closed', () => app.quit());
}
