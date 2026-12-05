import { oc, useOC, type OCState } from '../../store';
import type { Mode, OrganicLayout } from '../../store/types';

interface LayoutCheckpoint {
  mode: Mode;
  layout: OrganicLayout;
  autoSnapshot: OrganicLayout | null;
  scope?: string;
}

interface LayoutRecoveryBridge {
  save(checkpoint: LayoutCheckpoint): void;
  take(): Promise<LayoutCheckpoint | null>;
}

function availableLayout(layout: OrganicLayout | null | undefined, s: OCState): OrganicLayout | null {
  if (!layout || !['auto', 'focused', 'split'].includes(layout.arrangement) ||
    !Array.isArray(layout.columns) || !Array.isArray(layout.dock)) return null;
  const seen = new Set<string>();
  const keep = (id: string) => typeof id === 'string' && Object.hasOwn(s.conversations, id) &&
    !s.conversations[id].archived && !s.conversations[id].parentId && id !== s.newChatDraft && !seen.has(id) && seen.add(id);
  const columns = layout.columns.filter(keep);
  const dock = layout.dock.filter(keep);
  if (!columns.length && !dock.length && (layout.columns.length || layout.dock.length)) return null;
  return {
    arrangement: layout.arrangement === 'split' && columns.length === 1 ? 'focused' : layout.arrangement,
    columns, dock, full: columns.includes(layout.full ?? '') ? layout.full : columns[0] ?? null,
    parked: Array.isArray(layout.parked) ? layout.parked.filter(id => dock.includes(id)) : undefined,
    browserOpen: s.source === 'mock' && layout.browserOpen === true,
    newChatFull: columns.includes(layout.newChatFull ?? '') ? layout.newChatFull : undefined,
  };
}

/** Electron hands back a checkpoint only on its crash reload. Wait until the live index knows its IDs. */
export async function installLayoutRecovery() {
  // Older Electron builds left checkpoints in the profile's session storage.
  try { sessionStorage.removeItem('oc-renderer-layout-v1'); } catch { /* Storage may be unavailable. */ }
  const bridge = (window as Window & { ocLayoutRecovery?: LayoutRecoveryBridge }).ocLayoutRecovery;
  if (!bridge) return;
  let pending = await bridge.take().catch(() => null);
  const restore = (s: OCState) => {
    const saved = pending;
    pending = null;
    if (!saved || saved.scope !== s.coreScope) return;
    const layout = availableLayout(saved.layout, s);
    useOC.setState({
      mode: saved.mode,
      ...(layout ? { layout, layoutRev: s.layoutRev + 1, autoSnapshot: availableLayout(saved.autoSnapshot, s) } : {}),
    });
  };
  const save = ({ mode, layout, autoSnapshot, coreScope }: OCState) => {
    try {
      bridge.save({ mode, layout, autoSnapshot, scope: coreScope });
    } catch { /* The main process may be shutting down. */ }
  };
  if (oc().source === 'mock' || oc().coreIndexReady) { restore(oc()); save(oc()); }
  useOC.subscribe((s, prev) => {
    if (s.source === 'live-core') {
      if (!s.coreIndexReady) return;
      if (!prev.coreIndexReady) { restore(s); save(oc()); return; }
    }
    if (s.mode !== prev.mode || s.layout !== prev.layout || s.autoSnapshot !== prev.autoSnapshot) save(s);
  });
}
