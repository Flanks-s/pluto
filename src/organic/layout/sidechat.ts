// Which sidechat pane the Organic layout makes room for (W16 make-way, L3-14). Owner: L1.
// The pane belongs to the current conversation (Auto's full column, Focused's one, Split's current half): its open
// sidechat (store `sidechatOpen`, L3) while it exists and the window is in Organic. The pane's content is L3's
// (src/transcript/sidechat); its place comes from the geometry (`OrganicGeometry.sidechat`) and moves with the
// column engine (`bindColumn(sideId, ...)`, `ColumnLive.pane`).
import { useOC } from '../../store';
import type { ConvId } from '../../store/types';

export interface PaneSpec { parent: ConvId; side: ConvId }

type PaneState = {
  mode: string;
  layout: { full: ConvId | null };
  sidechatOpen: Record<ConvId, ConvId>;
  conversations: Record<ConvId, unknown>;
};

export function paneSpecOf(s: PaneState): PaneSpec | null {
  if (s.mode !== 'organic') return null;
  const parent = s.layout.full;
  const side = parent ? s.sidechatOpen[parent] : undefined;
  return parent && side && s.conversations[side] && s.conversations[parent] ? { parent, side } : null;
}

/** A stable string for selectors (React re-renders only when the pane changes). */
export const paneKey = (s: PaneState) => {
  const p = paneSpecOf(s);
  return p ? `${p.parent}:${p.side}` : '';
};

export const paneFromKey = (k: string): PaneSpec | null => {
  if (!k) return null;
  const [parent, side] = k.split(':');
  return { parent, side };
};

/** The pane right now, for code outside React (computeGeometry's default). */
export const currentPaneSpec = () => paneSpecOf(useOC.getState());
