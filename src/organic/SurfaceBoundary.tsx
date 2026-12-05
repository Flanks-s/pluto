import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { register } from '../debug/api';
import { oc, useOC } from '../store';
import type { Overlay } from '../store/slices/overlays';
import { useEscape } from './dock/overlay';
import { useT } from '../i18n';

type OverlayKind = Exclude<Overlay['kind'], 'none'>;
type Surface = OverlayKind | 'stage';
type RecoveryShell = { logRendererFault?: (surface: string, name?: string, stack?: string) => void };

interface BoundaryProps {
  surface: Surface;
  children: ReactNode;
  resetKey?: Overlay | null;
  onFault: () => void;
  fallback?: (retry: () => void) => ReactNode;
}

class SurfaceBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    const detail = error instanceof Error ? error : undefined;
    const shell = (window as Window & { ocShell?: RecoveryShell }).ocShell;
    console.error(`[oc.${this.props.surface}]`, error, info.componentStack);
    try { shell?.logRendererFault?.(this.props.surface, detail?.name, detail?.stack?.slice(0, 16000)); }
    catch { /* Crash reporting must not interrupt recovery. */ }
    this.props.onFault();
  }

  componentDidUpdate(prev: BoundaryProps) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.retry();
  }

  retry = () => this.setState({ failed: false });

  render() {
    if (this.state.failed) return this.props.fallback?.(this.retry) ?? null;
    return <>{testFaults && <FaultProbe surface={this.props.surface} />}{this.props.children}</>;
  }
}

export function OverlayBoundary({ kind, children, onFault }: {
  kind: OverlayKind; children: ReactNode; onFault?: () => void;
}) {
  const active = useOC(s => s.overlay.kind === kind ? s.overlay : null);
  return <SurfaceBoundary surface={kind} resetKey={active} onFault={() => {
    onFault?.();
    if (active && oc().overlay === active) oc().closeOverlay();
  }}>{children}</SurfaceBoundary>;
}

function StageRecovery({ retry }: { retry: () => void }) {
  const t = useT();
  useEscape(true, retry);
  return <button type="button" className="oc-stage-retry" onClick={retry} autoFocus>
    <span>{t('Restore layout')}</span>
  </button>;
}

export function StageBoundary({ children }: { children: ReactNode }) {
  return <SurfaceBoundary surface="stage" onFault={() => {
    oc().closeOverlay();
    oc().resetDrag();
  }} fallback={retry => <StageRecovery retry={retry} />}>{children}</SurfaceBoundary>;
}

// Installed only for the fault-injection replay. The debug action itself never throws.
const testFaults = new URLSearchParams(location.search).get('scenario') === 'w4-22-recovery';
const faultEvent = 'oc-test-surface-fault';
if (testFaults) register('faultSurface', surface => {
  window.dispatchEvent(new CustomEvent(faultEvent, { detail: surface }));
});

function FaultProbe({ surface }: { surface: Surface }) {
  const [fault, fail] = useState(false);
  useEffect(() => {
    const inject = (e: Event) => {
      if ((e as CustomEvent).detail === surface) fail(true);
    };
    window.addEventListener(faultEvent, inject);
    return () => window.removeEventListener(faultEvent, inject);
  }, [surface]);
  if (fault) throw new Error(`W4-22 test fault in ${surface}`);
  return null;
}
