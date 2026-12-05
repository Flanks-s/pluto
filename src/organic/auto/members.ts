import type { Conversation, ConvId, OrganicLayout } from '../../store/types';

/** Shipped Auto default. Drawer r2 can choose a different target; window geometry still folds to fit. */
export const AUTO_MAX = 3;

/** Organic's members in screen order: columns, then the Dock. */
export const organicIds = (l: OrganicLayout): ConvId[] => [...l.columns, ...l.dock];

/** Running, or waiting on the user mid-turn: both count as running for Auto's fill order and its rotation. */
export const isActive = (c: Conversation | undefined) => c?.run === 'running' || c?.run === 'waiting';

/** Newest first: Core's update time when both have one, else minutes since the last update (Normie's sidebar order). */
function newerFirst(a: Conversation | undefined, b: Conversation | undefined): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  if (a.coreUpdatedAt !== undefined && b.coreUpdatedAt !== undefined) return b.coreUpdatedAt - a.coreUpdatedAt;
  return a.updatedMinutesAgo - b.updatedMinutesAgo;
}

/** The automatic order (user 11-29): running first, then the newest stopped, then older. Stable for ties. */
export function automaticOrder(ids: ConvId[], convs: Record<ConvId, Conversation>): ConvId[] {
  return ids
    .map((id, i) => ({ id, i, c: convs[id] }))
    .sort((a, b) => (isActive(b.c) ? 1 : 0) - (isActive(a.c) ? 1 : 0) || newerFirst(a.c, b.c) || a.i - b.i)
    .map(x => x.id);
}

/** Which conversations may become an Auto column: real chats of Organic (not a sidechat, not archived, not a draft). */
export type Eligible = (id: ConvId) => boolean;

function withDock(l: OrganicLayout, columns: ConvId[], dock: ConvId[], full: ConvId | null): OrganicLayout {
  const parked = l.parked?.filter(id => dock.includes(id));
  return { ...l, arrangement: 'auto', columns, dock, full, parked: parked?.length ? parked : undefined };
}

/** Never edited: the columns stay, the free ones (up to `max`) fill from the Dock in the automatic order. */
export function fillAutomatic(l: OrganicLayout, convs: Record<ConvId, Conversation>, eligible: Eligible,
  max = AUTO_MAX): OrganicLayout {
  if (l.columns.length >= max) return l;
  const columns = l.columns.slice();
  for (const id of automaticOrder(l.dock.filter(eligible), convs)) {
    if (columns.length >= max) break;
    columns.push(id);
  }
  if (columns.length === l.columns.length) return l;
  const dock = l.dock.filter(id => !columns.includes(id));
  return withDock(l, columns, dock, l.full && columns.includes(l.full) ? l.full : columns[0] ?? null);
}

/** "Reset to automatic": Auto as it would choose by itself now, keeping the full column. Columns that stay keep their
 *  places; the ones that come in take the free places (fewest moves). */
export function automaticColumns(l: OrganicLayout, convs: Record<ConvId, Conversation>, eligible: Eligible,
  max = AUTO_MAX): OrganicLayout {
  const all = organicIds(l).filter(eligible);
  const full = l.full && all.includes(l.full) ? l.full : null;
  const chosen = [...(full ? [full] : []), ...automaticOrder(all.filter(id => id !== full), convs)].slice(0, max);
  if (!chosen.length) return l;
  const columns = [...l.columns.filter(id => chosen.includes(id)), ...chosen.filter(id => !l.columns.includes(id))];
  const dock = [...l.columns.filter(id => !columns.includes(id)), ...l.dock.filter(id => !columns.includes(id))];
  return withDock(l, columns, dock, full ?? columns[0]);
}

/** Edited: the first members (up to `max`) are the columns, in their order; everyone else in Organic is in the Dock,
 *  columns that leave going to the Dock's front (as openAuto does). `cur` stays full when it is one of them. */
export function applyMembers(l: OrganicLayout, members: ConvId[], max = AUTO_MAX, cur?: ConvId | null): OrganicLayout {
  const org = organicIds(l);
  const columns = members.filter(id => org.includes(id)).slice(0, max);
  if (!columns.length) return l;
  const dock = [...l.columns.filter(id => !columns.includes(id)), ...l.dock.filter(id => !columns.includes(id))];
  const full = cur && columns.includes(cur) ? cur : l.full && columns.includes(l.full) ? l.full : columns[0];
  return withDock(l, columns, dock, full);
}

/** The member list kept up to date after a layout change made elsewhere (a swap, a bar reorder, New Chat, Undo):
 *  Auto's columns are members in their order, members that left Organic are dropped, the others keep their order
 *  after them (waiting). A column that went to the Dock stays a member (waiting) unless the change said it left
 *  Auto. */
export function syncMembers(members: ConvId[], next: OrganicLayout, eligible: Eligible): ConvId[] {
  const org = organicIds(next);
  const columns = next.columns.filter(eligible);
  const rest = members.filter(id => org.includes(id) && !columns.includes(id));
  return [...columns, ...rest];
}

export function sameIds(a: readonly ConvId[] | null | undefined, b: readonly ConvId[] | null | undefined) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((x, i) => x === b[i]);
}

/** The members of an Auto layout: the list when edited, else its columns. */
export const membersOf = (l: OrganicLayout, members: ConvId[] | null) => members ?? l.columns;

/** Members waiting in the Dock: members that are not shown as a column (`shown`: the geometry's column ids). */
export function waitingOf(l: OrganicLayout, members: ConvId[] | null, shown: readonly ConvId[]): ConvId[] {
  if (l.arrangement !== 'auto') return [];
  return membersOf(l, members).filter(id => !shown.includes(id) && (l.dock.includes(id) || l.columns.includes(id)));
}

export function rotationPartner(l: OrganicLayout, shown: readonly ConvId[],
  convs: Record<ConvId, Conversation>): ConvId | null {
  const pool = shown.filter(id => id !== l.full && l.columns.includes(id) && !isActive(convs[id]));
  if (!pool.length) return null;
  // Least active: the oldest update among the stopped ones.
  return pool.slice().sort((a, b) => newerFirst(convs[b], convs[a]))[0];
}
