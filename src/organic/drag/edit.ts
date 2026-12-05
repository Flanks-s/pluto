// Editing drags (S3001-06, PLAN-S3001 §E; board EditDrag.dc.html). While a row is carried out of the floating drawer
// the drag controller's targets mean editing outcomes (S0101-03: the pinned drawer is gone; Drawer r2's editing mode
// edits on its orbit band, lane S0101-04, so the pinned-only drawer zone below is too):
//   Dock planet  -> column area: joins Auto where it is dropped (the columns open a place for it); columns full: nope
//                   on the spot, a beat, then it flies into the Dock as a waiting Auto member (user answer 2).
//   header planet -> column area: moves within Auto;  -> Dock: leaves Auto (stays in the Dock).
//   drawer row    -> anywhere on the UI: joins Organic (Dock);  -> column area: joins Organic and Auto.
//   planet        -> the drawer: leaves Organic (the row turns grey; the conversation stays in the list).
// W5-28 (S3002-06, Q12): a row may join Organic only while Organic can give it a planet (11 at most); else nope and
// back to the drawer ('organicFull', as the Dock-full rule).
// Zones and outcomes follow the board's zone() / tagFor() / up(); plans are pure, so the rehearsal (store dragPreview)
// and the commit are the same layout (rule: preview = commit). The controller (DragController.ts) does the carrying.
import type { OCState } from '../../store';
import type { ConvId, OrganicLayout } from '../../store/types';
import type { OrganicGeometry, Rect } from '../layout/geometry';
import { AUTO_MAX, organicIds, syncMembers, waitingOf } from '../auto/members';
import { columnRoom, dockRoom, editedMembers, eligibleIn } from '../auto/autoStore';
import { organicRoom } from '../../celestial/planetStore';
import * as plans from './plans';
import type { Msg } from '../../i18n';

export type EditZone = 'drawer' | 'dock' | 'area' | 'ui';
/** Where the carried conversation is now: a shown column, an Auto member waiting in the Dock, a plain Dock planet, or
 *  not in Organic (a grey drawer row). */
export type EditStatus = 'col' | 'wait' | 'dock' | 'none';
export type EditOutcome =
  | 'move' | 'join' | 'leaveAuto' | 'addOrganic' | 'remove'
  /** Refused: nope, a beat, then to the Dock as a waiting member ('full') or back to the drawer ('bothFull',
   *  'dockFull', 'organicFull': every planet is in Organic, W5-28). */
  | 'full' | 'bothFull' | 'dockFull' | 'organicFull'
  | 'cancel' | 'none';
export type Tone = 'blue' | 'green' | 'amber' | 'red' | 'grey';

export interface EditTarget {
  zone: EditZone | null;
  status: EditStatus;
  outcome: EditOutcome;
  /** move / join: the place in the shown columns; leaveAuto / addOrganic: the place among the Dock planets. */
  index: number;
  /** addOrganic: the Dock planet it goes in front of (none: the Dock's end). */
  before?: ConvId;
  /** What a drop does, as an English msgid (translated where shown: drawer/EditLayer.tsx). */
  tag: Msg;
  tone: Tone;
}

/** Board EditDrag tagFor(): the pill beside the carried planet says what a drop does. */
const TAGS: Record<EditOutcome, [Msg, Tone]> = {
  move: ['Move here', 'blue'],
  join: ['Add to Auto', 'blue'],
  leaveAuto: ['Out of Auto', 'amber'],
  addOrganic: ['Add to Organic', 'green'],
  remove: ['Remove from Organic', 'red'],
  full: ['Columns full · will wait in the Dock', 'amber'],
  bothFull: ['Columns and Dock are full', 'grey'],
  dockFull: ['Dock is full', 'grey'],
  organicFull: ['Organic is full', 'grey'],
  cancel: ['Cancel', 'grey'],
  none: ['…', 'grey'],
};

/** The drawer floats over the UI. */
export function drawerVisible(s: OCState): boolean {
  return s.mode === 'organic' && s.overlay.kind === 'drawer';
}

export function statusOf(s: OCState, conv: ConvId, shown: readonly ConvId[]): EditStatus {
  const l = s.layout;
  if (shown.includes(conv)) return 'col';
  if (l.arrangement === 'auto' && waitingOf(l, s.autoMembers, shown).includes(conv)) return 'wait';
  if (l.dock.includes(conv) || l.columns.includes(conv)) return 'dock';
  return 'none';
}

/** Column outlines reach up round their header islands' sub-agent plates (board: the column card holds its planet and
 *  title), 20 clear of the window's top. */
const HEAD_ROOM = 20;
/** A column's card: its frame, reaching up round its header island. */
export function columnCard(f: Rect): Rect {
  const y = Math.max(8, f.y - HEAD_ROOM);
  return { x: f.x, y, w: f.w, h: f.y + f.h - y };
}

/** The column area: from the first shown column to the last, from their headers down to the Dock row's band. */
export function areaRect(g: OrganicGeometry, rowAbove: number): Rect | null {
  if (!g.columns.length) return null;
  const x0 = Math.min(...g.columns.map(c => c.frame.x)), x1 = Math.max(...g.columns.map(c => c.frame.x + c.frame.w));
  const y0 = Math.max(8, Math.min(...g.columns.map(c => c.frame.y)) - HEAD_ROOM);
  const y1 = g.dockRow.y - rowAbove;
  return { x: x0, y: y0, w: x1 - x0, h: Math.max(0, y1 - y0) };
}

/** Around the Dock's planets (board: the tray), for its outline and its hit region. */
export function trayRect(g: OrganicGeometry, without?: ConvId): Rect | null {
  const orbs = g.dockOrbs.filter(o => o.id !== without);
  if (!orbs.length) {
    // An empty Dock: a planet's room at the row's right end, right of the last bar.
    const last = g.columns.at(-1)?.bar;
    if (!last) return null;
    const cx = last.x + last.w + g.metrics.orbGap + g.metrics.orb / 2;
    return { x: cx - 26, y: g.ll.cy - 26, w: 52, h: 52 };
  }
  const x0 = Math.min(...orbs.map(o => o.cx - o.d / 2)) - 10, x1 = Math.max(...orbs.map(o => o.cx + o.d / 2)) + 10;
  const cy = orbs[0].cy;
  return { x: x0, y: cy - 26, w: x1 - x0, h: 52 };
}

const inside = (r: Rect | null, x: number, y: number, pad = 0) =>
  !!r && x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;

export interface EditHit {
  /** The committed geometry (hit regions do not move with the rehearsal, as the controller's own targets). */
  g: OrganicGeometry;
  px: number; py: number;
  conv: ConvId;
  fromDrawer: boolean;
  /** The Dock row's band (controller K.ROW_ABOVE / ROW_BELOW). */
  rowAbove: number; rowBelow: number;
}

/** Which zone the pointer is in (board zone()). */
export function zoneAt(s: OCState, h: EditHit): EditZone | null {
  const { g, px, py } = h;
  const row = g.dockRow;
  const inRow = py >= row.y - h.rowAbove && py <= row.y + row.h + h.rowBelow;
  const bars = g.columns.map(c => c.bar);
  const barsRight = bars.length ? Math.max(...bars.map(b => b.x + b.w)) : 0;
  if (s.layout.arrangement === 'auto') {
    if (inRow && px > barsRight + 4) return 'dock';
    if (inside(areaRect(g, h.rowAbove), px, py)) return 'area';
  }
  if (h.fromDrawer && px >= 0 && px <= g.viewport.w && py >= 0 && py <= g.viewport.h) return 'ui';
  return null;
}

/** Room for a column / a Dock planet, for one layout and one carried conversation (asked every frame of a carry; the
 *  answer only changes with the layout, the window or the drawer). */
interface Room {
  l: OrganicLayout; conv: ConvId; w: number; h: number; col?: boolean; dock?: boolean; planet?: boolean;
}
let room: Room | null = null;
function roomFor(s: OCState, conv: ConvId, w: number, h: number) {
  let r = room;
  if (!r || r.l !== s.layout || r.conv !== conv || r.w !== w || r.h !== h) {
    r = room = { l: s.layout, conv, w, h };
  }
  return {
    col: () => (r.col ??= columnRoom(s.layout, conv)),
    dock: () => (r.dock ??= dockRoom(s.layout, conv)),
    // W5-28 Q12: Organic can give it a planet (asked only for a chat not in Organic).
    planet: () => (r.planet ??= organicRoom(conv, true)),
  };
}

/** What a drop here would do (board tagFor() + up()). */
export function editTarget(s: OCState, h: EditHit): EditTarget {
  const { g, px, conv } = h;
  const l = s.layout;
  const shown = g.columnIds;
  const status = statusOf(s, conv, shown);
  const zone = zoneAt(s, h);
  let outcome: EditOutcome = 'none', index = 0;
  const others = g.columns.filter(c => c.id !== conv);
  const orbs = g.dockOrbs.filter(o => o.id !== conv);
  const fits = roomFor(s, conv, g.viewport.w, g.viewport.h);
  let before: ConvId | undefined;
  if (zone === 'area') {
    index = others.filter(c => c.frame.x + c.frame.w / 2 < px).length;
    if (status === 'col') outcome = 'move';
    else if (status === 'none' && !fits.planet()) outcome = 'organicFull';
    else if (fits.col()) outcome = 'join';
    else outcome = status === 'none' && !fits.dock() ? 'bothFull' : 'full';
  } else if (zone === 'dock') {
    index = orbs.filter(o => o.cx < px).length;
    before = orbs[index]?.id;
    if (status === 'col') outcome = plans.moveToDock(l, conv, index) ? 'leaveAuto' : 'none';
    else if (status === 'wait') outcome = 'leaveAuto';
    else if (status === 'none') outcome = !fits.planet() ? 'organicFull' : fits.dock() ? 'addOrganic' : 'dockFull';
  } else if (zone === 'ui') {
    index = orbs.length;
    if (status === 'none') outcome = !fits.planet() ? 'organicFull' : fits.dock() ? 'addOrganic' : 'dockFull';
  } else if (zone === 'drawer') {
    outcome = status === 'none' ? 'cancel' : plans.canRemove(l, conv) ? 'remove' : 'none';
  }
  const [tag, tone] = TAGS[outcome];
  return { zone, status, outcome, index, before, tag, tone };
}

export const editKey = (t: EditTarget | null) => (t ? `${t.zone}|${t.outcome}|${t.index}` : '');

/** Where in `l.columns` the index-th shown column stands (the store may hold a column the window has no room for). */
function columnIndex(l: OrganicLayout, shown: readonly ConvId[], conv: ConvId, index: number): number {
  const list = shown.filter(id => id !== conv);
  if (index < list.length) return l.columns.filter(id => id !== conv).indexOf(list[index]);
  const last = list.at(-1);
  return last ? l.columns.filter(id => id !== conv).indexOf(last) + 1 : 0;
}

export interface EditPlan {
  layout: OrganicLayout;
  /** Auto's member list after it (undefined: unchanged). */
  members?: ConvId[] | null;
}

/** The layout (and member list) a drop commits; the same layout is rehearsed while the pointer rests. null: nothing
 *  changes (it goes home). The refused outcomes give what happens after the nope: into the Dock, waiting ('full'). */
export function editPlan(s: OCState, t: EditTarget, conv: ConvId, shown: readonly ConvId[]): EditPlan | null {
  const l = s.layout;
  const ok = eligibleIn(s);
  switch (t.outcome) {
    case 'move': {
      const next = plans.moveColumn(l, conv, columnIndex(l, shown, conv, t.index));
      return next ? { layout: next, members: editedMembers(s, next, m => m) } : null;
    }
    case 'join': {
      const at = columnIndex(l, shown, conv, t.index);
      const columns = l.columns.filter(id => id !== conv);
      columns.splice(Math.max(0, Math.min(at, columns.length)), 0, conv);
      if (columns.length > (s.autoColsOverride ?? AUTO_MAX)) return null;
      const dock = l.dock.filter(id => id !== conv);
      const parked = l.parked?.filter(id => dock.includes(id));
      const next: OrganicLayout = { ...l, columns, dock, parked: parked?.length ? parked : undefined };
      return { layout: next, members: editedMembers(s, next, m => m) };
    }
    case 'full': {
      // Into the Dock (at its end when it was not in Organic) as the last waiting member.
      const next: OrganicLayout = organicIds(l).includes(conv) ? l : { ...l, dock: [...l.dock, conv] };
      return { layout: next, members: editedMembers(s, next, m => [...m.filter(id => id !== conv), conv]) };
    }
    case 'leaveAuto': {
      const next = l.columns.includes(conv) ? plans.moveToDock(l, conv, t.index) : l;
      if (!next) return null;
      return { layout: next, members: editedMembers(s, next, m => m.filter(id => id !== conv)) };
    }
    case 'addOrganic': {
      if (organicIds(l).includes(conv) || !ok(conv)) return null;
      const dock = l.dock.slice();
      const at = t.before ? dock.indexOf(t.before) : -1;
      dock.splice(at < 0 ? dock.length : at, 0, conv);
      return { layout: { ...l, dock } };
    }
    case 'remove': {
      const next = plans.removeFromOrganic(l, conv);
      if (!next) return null;
      return { layout: next, members: s.autoMembers ? syncMembers(s.autoMembers, next, ok) : undefined };
    }
    default: return null;
  }
}

/** The parts of the carried conversation a rehearsal keeps out of sight (the carrier stands for them). */
export function editPreviewParts(t: EditTarget): ('header-orb' | 'dock-orb')[] {
  if (t.outcome === 'move' || t.outcome === 'join') return ['header-orb'];
  if (t.outcome === 'leaveAuto' || t.outcome === 'addOrganic') return ['dock-orb'];
  return [];
}

export const rehearsed = (t: EditTarget | null) =>
  !!t && (t.outcome === 'move' || t.outcome === 'join' || t.outcome === 'leaveAuto' || t.outcome === 'addOrganic');

/** The drawer row of a conversation and its planet (the drawer is the source of a row drag and where removals land). */
export function drawerRow(conv: ConvId): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.oc-drawer-row[data-conv="${CSS.escape(conv)}"]`);
}
export function drawerRowPlanet(conv: ConvId): Rect | null {
  const el = drawerRow(conv)?.querySelector<HTMLElement>('.oc-planet') ?? drawerRow(conv);
  const r = el?.getBoundingClientRect();
  return r && r.width ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
}
