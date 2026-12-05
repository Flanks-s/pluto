// Which conversation Normie shows. One source of truth (ARCHITECTURE rule 1): Normie's selection IS Organic's
// full column. Selecting a row makes that conversation the full one, which is exactly what macOS does when the
// sidebar hides ("the chat you were reading comes back into Organic, full", Playground02 hideSidebar), and showing
// the sidebar again selects the full column (Playground02 showSidebar: sel = current()).
import { oc, useOC } from '../store';
import type { ConvId } from '../store/types';

export function useNormieSelection(): ConvId | null {
  return useOC(s => s.layout.full ?? s.layout.columns[0] ?? null);
}

export function selectInNormie(id: ConvId) {
  const s = oc();
  if (s.editingDraft) return;
  const { columns, dock, full } = s.layout;
  if (full === id) return;
  if (columns.includes(id)) { s.focusColumn(id); return; }
  if (dock.includes(id) && full) { s.swapIntoColumn(id, full); return; }
  if (s.source === 'live-core' && s.conversations[id]) {
    if (!full) s.applyLayout({ ...s.layout, columns: [id], full: id, dock: dock.filter(x => x !== id) });
    else s.applyLayout({ ...s.layout, columns: columns.map(x => x === full ? id : x),
      full: id, dock: s.conversations[full]?.archived ? dock : [full, ...dock] });
  }
}
