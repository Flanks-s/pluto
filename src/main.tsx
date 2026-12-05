import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/base.css';
import { App } from './App';
import { installDebugApi } from './debug/api';
import { installArrangementDebug } from './debug/arrangement';
import { startMockEngine } from './mock/engine';
import { connectLiveCore } from './core/runtime';
import { syncTitlePolicy } from './core/titlePolicy';
import { coreMode } from './shell/coreMode';
import { mountDebugLayer } from './debug/mount';
import { markPlatform } from './shell/keys';
import { installLayoutRecovery } from './organic/layout/recovery';
import { rememberCrashActions } from './organic/layout/crashReports';
import { installIntent } from './organic/intent';
import { installLanguage } from './i18n';
import './debug/ablate'; // S0201-17: ablation switches (test only; ?ablate= / __oc.actions['ablate.set'])

markPlatform();
installLanguage(); // S0201-14: <html lang> follows the interface language
rememberCrashActions();
if (coreMode === 'mock') {
  installDebugApi();
  installArrangementDebug();
}
if (new URLSearchParams(location.search).get('window') !== 'settings') {
  installIntent(); // S3001-01: hover intent, Space routing, long-press nope, right-click help
  if (coreMode === 'mock') startMockEngine();
  else {
    connectLiveCore();
    syncTitlePolicy(); // S0402: Settings › Organic › Chat titles reach Core's title jobs
    // S0402-05: the packaged app has no debug panel (LANES-S0402 contract 5); development keeps it.
    if ((window as Window & { ocShell?: { packaged?: boolean } }).ocShell?.packaged !== true) mountDebugLayer();
  }
  if (new URLSearchParams(location.search).get('shell') === 'electron') await installLayoutRecovery();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
