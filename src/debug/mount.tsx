// The debug layer: its own React root in a fixed layer above the app (debug panel, and the dev-only transcript
// harness behind `?harness=transcript`). Mounted by the mock engine, so no product file has to know about it.
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useMock } from '../mock/engineStore';
import { DebugPanel, type EngineControls } from './DebugPanel';
import { Harness } from './Harness';
import { isMac } from '../shell/keys';
import { coreMode } from '../shell/coreMode';
import { useOC } from '../store';
import './debug.css';

function DebugLayer({ engine }: { engine?: EngineControls }) {
  const harness = new URLSearchParams(location.search).get('harness');
  const open = useMock(s => s.panelOpen);
  const core = useOC(s => open ? s.core : undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl+Shift+D toggles the panel; on Mac ⌥⇧⌘D, as macOS 0.8's Debug window (DebugWindows.swift).
      const hit = isMac
        ? e.metaKey && e.altKey && e.shiftKey && !e.ctrlKey && e.code === 'KeyD'
        : e.ctrlKey && e.shiftKey && !e.altKey && (e.key === 'D' || e.key === 'd');
      if (hit) {
        e.preventDefault();
        useMock.setState(m => ({ panelOpen: !m.panelOpen }));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <>
      {coreMode === 'mock' && harness === 'transcript' && <Harness />}
      <DebugPanel engine={engine} core={core} />
    </>
  );
}

export function mountDebugLayer(engine?: EngineControls) {
  if (document.getElementById('oc-debug-layer')) return;
  if (new URLSearchParams(location.search).get('scenario') === 's0102-summary') void import('./summaryAudit').catch(() => {});
  const el = document.createElement('div');
  el.id = 'oc-debug-layer';
  document.body.appendChild(el);
  createRoot(el).render(<DebugLayer engine={engine} />);
}
