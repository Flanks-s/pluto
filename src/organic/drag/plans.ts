// What a drop does to the Organic layout, as pure functions (owner: L4). The same plan is the rehearsal while the
// pointer rests (store `dragPreview`) and the commit on drop (layout slice `applyLayout`), so the two can never
// disagree. null = not allowed here.
import type { ConvId, OrganicLayout } from '../../store/types';

const inCols = (l: OrganicLayout, id: ConvId) => l.columns.includes(id);
const inDock = (l: OrganicLayout, id: ConvId) => l.dock.includes(id);

/** Swap: the two trade seats wherever they are (two headers, two Dock slots, or one of each). Columns keep their
 *  shapes, so the full column stays full and takes whoever lands in it (DragMakeWay02 `swapOrbs`). */
export function swapSeats(l: OrganicLayout, a: ConvId, b: ConvId): OrganicLayout | null {
  if (a === b) return null;
  const columns = l.columns.slice(), dock = l.dock.slice();
  const ai = columns.indexOf(a), bi = columns.indexOf(b), aj = dock.indexOf(a), bj = dock.indexOf(b);
  if (ai >= 0 && bi >= 0) { columns[ai] = b; columns[bi] = a; }
  else if (aj >= 0 && bj >= 0) { dock[aj] = b; dock[bj] = a; }
  else if (aj >= 0 && bi >= 0) { dock[aj] = b; columns[bi] = a; }
  else if (ai >= 0 && bj >= 0) { dock[bj] = a; columns[ai] = b; }
  else return null;
  const full = l.full === a ? b : l.full === b ? a : l.full;
  return { ...l, columns, dock, full };
}

/** Split: the receiving conversation keeps the left half and stays current; the incoming one takes the right half;
 *  everyone else shown goes to the front of the Dock (ORRERY-M11X-PLAN, M11.38 Q2; board `splitPlan`). */
export function splitWith(l: OrganicLayout, receiving: ConvId, incoming: ConvId): OrganicLayout | null {
  if (receiving === incoming || !inCols(l, receiving)) return null;
  if (!inCols(l, incoming) && !inDock(l, incoming)) return null;
  const out = l.columns.filter(c => c !== receiving && c !== incoming);
  const dock = [...out, ...l.dock.filter(c => c !== incoming)];
  return { ...l, arrangement: 'split', columns: [receiving, incoming], full: receiving, dock, parked: undefined };
}

/** Insert into the fused capsule in screen order, keeping the active conversation. */
export function graft(l: OrganicLayout, incoming: ConvId, index: number): OrganicLayout | null {
  if (l.arrangement === 'auto' || !inDock(l, incoming)) return null;
  const columns = l.columns.slice();
  columns.splice(index, 0, incoming);
  return { ...l, arrangement: 'split', columns, dock: l.dock.filter(id => id !== incoming) };
}

/** A column's conversation goes to the Dock at `index` (M31). The other columns fill the window; no Dock planet is
 *  promoted (board answer for M11.37: removal does not pull a Dock orb up). The last column stays. */
export function moveToDock(l: OrganicLayout, id: ConvId, index: number): OrganicLayout | null {
  if (!inCols(l, id) || l.columns.length <= 1) return null;
  const columns = l.columns.filter(c => c !== id);
  const dock = l.dock.slice();
  dock.splice(Math.max(0, Math.min(index, dock.length)), 0, id);
  const full = l.full === id ? nearestFull(l.columns, id, columns) : l.full;
  const arrangement = l.arrangement === 'split' && columns.length === 1 ? 'focused' : l.arrangement;
  return { ...l, arrangement, columns, dock, full };
}

/** Reorder columns: `id` moves to column index `to` (bar drag, U27-U31). The full column stays with its conversation. */
export function moveColumn(l: OrganicLayout, id: ConvId, to: number): OrganicLayout | null {
  const from = l.columns.indexOf(id);
  if (from < 0) return null;
  const columns = l.columns.filter(c => c !== id);
  const at = Math.max(0, Math.min(to, columns.length));
  columns.splice(at, 0, id);
  if (columns.every((c, i) => c === l.columns[i])) return null;
  return { ...l, columns };
}

/** Remove from Organic (the trash): it leaves the layout, not the app (it stays in `conversations` / the sidebar). */
export function removeFromOrganic(l: OrganicLayout, id: ConvId): OrganicLayout | null {
  if (inCols(l, id)) {
    if (l.columns.length <= 1) return null; // "The last column stays"
    const columns = l.columns.filter(c => c !== id);
    const full = l.full === id ? nearestFull(l.columns, id, columns) : l.full;
    const arrangement = l.arrangement === 'split' && columns.length === 1 ? 'focused' : l.arrangement;
    return { ...l, arrangement, columns, full };
  }
  if (inDock(l, id)) return { ...l, dock: l.dock.filter(c => c !== id) };
  return null;
}

export function canRemove(l: OrganicLayout, id: ConvId) { return removeFromOrganic(l, id) !== null; }

/** Restore the removed member into the live layout (macOS OrganicRemovePolicy.undo). */
export function restoreRemoved(l: OrganicLayout, before: OrganicLayout, id: ConvId): OrganicLayout | null {
  if (inCols(l, id) || inDock(l, id)) return null;
  const column = before.columns.indexOf(id);
  const dockIndex = before.dock.indexOf(id);
  if (column < 0 && dockIndex < 0) return null;
  if (column >= 0) {
    const vacancy = removeFromOrganic(before, id);
    if (vacancy && l.arrangement === vacancy.arrangement && l.columns.length === vacancy.columns.length
      && l.columns.every((conv, i) => conv === vacancy.columns[i])) {
      const columns = l.columns.slice();
      columns.splice(column, 0, id);
      return { ...l, arrangement: before.arrangement, columns, full: l.full === vacancy.full ? before.full : l.full };
    }
  }
  const dock = l.dock.slice();
  dock.splice(Math.max(0, dockIndex), 0, id);
  const parked = l.parked?.slice() ?? [];
  const parkedIndex = before.parked?.indexOf(id) ?? -1;
  if (parkedIndex >= 0 && l.arrangement === before.arrangement) parked.splice(parkedIndex, 0, id);
  return { ...l, dock, parked };
}

/** When the full column leaves, its neighbour (left first, as the full column's spot) becomes full. */
function nearestFull(before: ConvId[], leaving: ConvId, after: ConvId[]): ConvId | null {
  const i = before.indexOf(leaving);
  return after[Math.max(0, Math.min(i, after.length - 1))] ?? after[0] ?? null;
}

export function sameLayout(a: OrganicLayout | null, b: OrganicLayout | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.arrangement === b.arrangement && a.full === b.full
    && a.columns.length === b.columns.length && a.columns.every((c, i) => c === b.columns[i])
    && a.dock.length === b.dock.length && a.dock.every((c, i) => c === b.dock[i]);
}
