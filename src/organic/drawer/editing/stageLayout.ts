// Drawer r3 editing mode: the layout the shrunk stage shows. While a draft is open the stage reflows live from it
// (board stageCols / ordE: the draft's name tags in orbit order; the first kb are Auto's columns, the rest the Dock), so
// a Kuiper belt drag or a torn name moves the real columns. The committed layout itself stays frozen until the exit
// (S0101-01 guardEditing); this is only what the views place things from (store/slices/drag.ts shownLayout). No store
// imports: the store's own slices call it.
import type { OrganicLayout } from '../../../store/types';
import { lastTag, type ArrangementDraft } from '../arrangement';
import { maxCols } from '../positionGeometry';

/** The window's width for Auto's maximum (W6-24); a store test without a window gets the cap. */
const widthNow = () => (typeof window !== 'undefined' ? window.innerWidth : 1e5);

/** positionGeometry's k, d, u for a draft (S0101-01 LOG "data lane verification": the position range runs through
 *  the last name tag, gaps included, so an orbit that cannot be saved yet keeps its place). k is the band's kb (board
 *  bandPos): the draft's Auto count, at most the names through the last tag and Auto's maximum for this width. */
export function draftCounts(draft: ArrangementDraft, vw = widthNow()): { k: number; d: number; u: number; L: number } {
  const L = lastTag(draft);
  const k = Math.max(0, Math.min(draft.autoCols, L + 1, maxCols(vw)));
  return { k, d: Math.max(0, L + 1 - k), u: draft.orb.length - L - 1, L };
}

const byDraft = new WeakMap<ArrangementDraft, { base: OrganicLayout; out: OrganicLayout; k: number }>();
let last: { base: OrganicLayout; out: OrganicLayout } | null = null;
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function stageLayoutOf(layout: OrganicLayout, draft: ArrangementDraft): OrganicLayout {
  const { k: kNow } = draftCounts(draft);
  const hit = byDraft.get(draft);
  if (hit && hit.base === layout && hit.k === kNow) return hit.out;
  const order = draft.orb.flatMap(o => o.tags);
  const k = Math.max(0, Math.min(kNow, order.length));
  const columns = order.slice(0, k);
  const dock = order.slice(k);
  const full = layout.full && columns.includes(layout.full) ? layout.full : columns[0] ?? null;
  const p = last;
  const asIs = layout.arrangement === 'auto' && layout.full === full && same(layout.columns, columns)
    && same(layout.dock, dock) && layout.parked === undefined && layout.newChatFull === undefined;
  const out: OrganicLayout = asIs ? layout
    : p && p.base === layout && p.out.full === full && same(p.out.columns, columns) && same(p.out.dock, dock) ? p.out
      : { ...layout, arrangement: 'auto', columns, dock, full, parked: undefined, newChatFull: undefined };
  byDraft.set(draft, { base: layout, out, k: kNow });
  last = { base: layout, out };
  return out;
}

/** What places the bottom row in editing mode (geometry withEditingRow): '' outside it. Views and the column engine
 *  re-lay when it changes (a belt drag, a name torn onto an empty orbit). */
export function editingRowKey(s: { mode: string; editingDraft: ArrangementDraft | null; editingRow: boolean }): string {
  if (s.mode !== 'organic' || !s.editingDraft || !s.editingRow) return '';
  const { k, d, u } = draftCounts(s.editingDraft);
  return `${k},${d},${u}`;
}
