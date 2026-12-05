// Where the sidechat pane stands (W16). L1's make-way (L3-14, Sidechat02): the Organic geometry makes the pane a real
// column beside its parent (src/organic/layout/geometry.ts `paneArrangement`, `OrganicGeometry.sidechat`); the
// parent narrows and the other columns slide aside on L1's column engine, and back when it closes. The pane and its
// bar move with that engine: bind them with `bindColumn(sideId, ...)` (ColumnLive.frame for the pane,
// `paneBar(live.bar)` for its composer). This function keeps the shape the pane was written against (v1).
import type { OrganicGeometry, Rect } from '../../organic/layout/geometry';
import type { ConvId } from '../../store/types';

export interface PaneGeometry {
  /** The pane's column area (header top to just above the Dock row), at rest. */
  pane: Rect;
  /** Its composer bar in the Dock row, at rest. */
  bar: Rect;
  carved: boolean;
  /** Only when the window is too narrow to make room: the column the pane stands over (it steps back meanwhile). */
  covers: ConvId | null;
}

export function sidechatPaneRect(g: OrganicGeometry, parent: ConvId): PaneGeometry | null {
  const s = g.sidechat;
  return s && s.parent === parent ? { pane: s.pane, bar: s.bar, carved: s.carved, covers: s.covers } : null;
}
