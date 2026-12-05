// App root. Owner: director.
// The mode switch (Normie <-> Organic) and its flight live in <ModeStage> (L5, src/organic/flight/): it mounts
// <OrganicView> or <NormieView> at rest and both while the planets fly.
import { useEffect, useRef } from 'react';
import { oc, useOC } from './store';
import { ModeStage } from './organic/flight/ModeStage';
import { OverlayBoundary, StageBoundary } from './organic/SurfaceBoundary';
import { CrashReports } from './organic/CrashReports';
import { TitleBar } from './shell/TitleBar';
import { SettingsLayer, SettingsWindow } from './settings';
import { tr, useT } from './i18n';
import { FirstRun } from './shell/FirstRun';
import { useFirstRunShown } from './shell/firstRunState';
import { Welcome } from './shell/Welcome';

/** Which window this page is: the main window, or the settings window (R11, round 2: `?window=settings`). */
const WINDOW = new URLSearchParams(location.search).get('window');

export function App() {
  return WINDOW === 'settings' ? <SettingsWindowRoot /> : <MainWindow />;
}

function MainWindow() {
  const mode = useOC(s => s.mode);
  const live = useOC(s => s.source === 'live-core');
  const coreStatus = useOC(s => s.core?.status);
  const coreError = useOC(s => s.core?.error);
  const indexReady = useOC(s => s.coreIndexReady);
  const indexError = useOC(s => s.coreIndexError);
  const noChats = useOC(s => !Object.keys(s.conversations).length);
  const loadIndex = useOC(s => s.loadCoreIndex);
  const t = useT();
  // S0402-08: until the live Core first connects (or when it cannot), FirstRun says what to do instead of this line.
  const firstRun = useFirstRunShown();
  return (
    <div className="oc-window" data-mode={mode} data-source={live ? "live-core" : "mock"}>
      {live && !firstRun && (noChats || coreStatus !== "connected") && (
        <div role="status" style={{ position: 'absolute', top: 48, left: 16, zIndex: 3 }}>
          {(coreError && tr(coreError)) ?? (coreStatus === "connected" ? (indexError && tr(indexError)) ?? (indexReady ? t("No Core chats") : t("Loading Core chats…")) : t("Connecting to Core…"))}
          {indexError && <button onClick={() => loadIndex?.()}>{t('Retry')}</button>}
        </div>
      )}
      <TitleBar />
      <StageBoundary><ModeStage /></StageBoundary>
      {/* Shared overlay root for both modes (so Normie can use the same model picker and menus). */}
      <div id="oc-overlays" className="oc-overlays" />
      {/* W19 Settings (L3): applies settings, owns the shortcut keymap, shows the page over both modes. */}
      <OverlayBoundary kind="settings"><SettingsLayer /></OverlayBoundary>
      <CrashReports />
      <FirstRun />
      {/* S0402 onboarding: the dist edition's welcome guide (never in the self edition). */}
      <Welcome />
    </div>
  );
}

type Shell = { onSettingsPane?: (fn: (pane: string | null) => void) => () => void };

/**
 * The settings window's root (director). Until L3's dedicated settings window view lands, it shows L3's settings page
 * filling the window: opened on load (at `?pane=`), moved to a pane when the main window asks again, and closing the
 * page closes the window.
 */
function SettingsWindowRoot() {
  const open = useOC(s => s.overlay.kind === 'settings');
  useEffect(() => {
    const pane = new URLSearchParams(location.search).get('pane') ?? undefined;
    oc().openOverlay({ kind: 'settings', pane });
    const shell = (window as unknown as { ocShell?: Shell }).ocShell;
    return shell?.onSettingsPane?.(p => oc().openOverlay({ kind: 'settings', pane: p ?? undefined }));
  }, []);
  // The page closed (Esc, Back): the window goes with it.
  const wasOpen = useRef(false);
  useEffect(() => { if (open) wasOpen.current = true; else if (wasOpen.current) window.close(); }, [open]);
  return (
    <div className="oc-window" data-window="settings">
      <OverlayBoundary kind="settings" onFault={() => window.close()}><SettingsWindow /></OverlayBoundary>
      <Welcome />
    </div>
  );
}
