// Auto's members, the store side (S3001-06, PLAN-S3001 §F). Pure rules: ./members.ts.
// - sync: after a layout change made elsewhere (swap, bar reorder, New Chat, Undo), an edited member list follows it.
// - refill: an edited Auto whose column left Organic takes its next waiting member (a never-edited Auto keeps M11.37:
//   a removal does not pull a Dock planet up; it fills again when it returns from Split / Focused or starts up).
// - rotation: a waiting member that starts running or needs the user trades places with the least active column,
//   calmly (one trade per ROTATE_GAP at most, never while something is carried or another change is still moving).
// - persistence: mock builds keep the list in localStorage (`oc-mock:auto-members`); the live Core keeps it next to its
//   layout (`<scope>:autoMembers`, src/core/runtime.ts). Debug Reset forgets it.
import { useMemo } from 'react';
import { oc, useOC, type OCState } from '../../store';
import type { Conversation, ConvId, OrganicLayout } from '../../store/types';
import { computeGeometry, type OrganicGeometry } from '../layout/geometry';
import { swapSeats } from '../drag/plans';
import { onReset, register } from '../../debug/api';
import { readAutoCols, restoreOrganicLayout } from '../drawer/persistence';
import {
  AUTO_MAX, applyMembers, automaticColumns, isActive, organicIds, rotationPartner, sameIds, syncMembers, waitingOf,
  type Eligible,
} from './members';

const ROTATE_GAP = 4000;
/** A rotation waits until the last layout change is this old (its columns have settled: Auto spring ~0.6 s). */
const ROTATE_SETTLE = 1200;
const MOCK_KEY = 'oc-mock:auto-members';
const MOCK_LAYOUT = 'oc-mock:layout';
const MOCK_AUTO_COLS = 'oc-mock:auto-cols';
const MOCK_CHATS = 'oc-mock:arrangement-chats';

/** Which conversations may be Auto members: real chats (not a sidechat, archived, or an unsent New Chat draft). */
export function eligibleIn(s: Pick<OCState, 'conversations' | 'newChatDraft' | 'newChatHidden'>): Eligible {
  return id => {
    const c = s.conversations[id];
    return !!c && !c.parentId && !c.archived && id !== s.newChatDraft && !s.newChatHidden.includes(id);
  };
}

const view = () => ({ w: window.innerWidth, h: window.innerHeight });

/** The Auto columns the window shows for `l` (the geometry keeps the full one and the first others that fit). */
export function shownColumns(l: OrganicLayout): ConvId[] {
  const { w, h } = view();
  return computeGeometry(l, w, h, null).columnIds;
}

/** Room for one more Auto column: within the Auto target, and the geometry would show one more. */
export function columnRoom(l: OrganicLayout, carried: ConvId): boolean {
  if (l.arrangement !== 'auto') return false;
  const columns = l.columns.filter(id => id !== carried);
  if (columns.length >= (oc().autoColsOverride ?? AUTO_MAX)) return false;
  const now = shownColumns({ ...l, columns, dock: l.dock.filter(id => id !== carried) }).length;
  const next = shownColumns({ ...l, columns: [...columns, carried], dock: l.dock.filter(id => id !== carried) }).length;
  return next > now;
}

export function dockRoom(l: OrganicLayout, conv: ConvId): boolean {
  if (organicIds(l).includes(conv)) return true;
  const { w, h } = view();
  const a = computeGeometry(l, w, h, null);
  const b = computeGeometry({ ...l, dock: [...l.dock, conv] }, w, h, null);
  if (b.columns.length < a.columns.length || (!!b.dockRailTop && !a.dockRailTop)) return false;
  const stageLeft = Math.min(a.ll.cx - a.ll.d / 2, ...a.columns.map(c => c.frame.x));
  return b.dockOrbs.every(o => o.cx - o.d / 2 >= stageLeft && o.cx + o.d / 2 <= w);
}

/** Commit a layout and the member list in one change (so nothing draws the in-between: rule 3). `members` undefined:
 *  the list stays as it is. */
export function commitAuto(next: OrganicLayout, members?: ConvId[] | null) {
  const s = oc();
  s.applyLayout(next, members === undefined || sameIds(s.autoMembers, members) ? undefined : members);
}

/** The member list after a hand edit: the list there is (or, never edited, the columns), changed by `edit`. */
export function editedMembers(s: OCState, layout: OrganicLayout, edit: (m: ConvId[]) => ConvId[]): ConvId[] {
  const ok = eligibleIn(s);
  const base = s.autoMembers ? syncMembers(s.autoMembers, layout, ok) : layout.columns.filter(ok);
  return edit(base).filter((id, i, a) => ok(id) && a.indexOf(id) === i);
}

/** "Reset to automatic" (drawer): forget the list; Auto takes what it would choose by itself now. */
export function resetToAutomatic() {
  const s = oc();
  if (s.editingDraft) return;
  const l = s.layout;
  s.setAutoMembers(null);
  if (s.mode !== 'organic' || l.arrangement !== 'auto' || s.dragging) return;
  const next = automaticColumns(l, s.conversations, eligibleIn(s));
  if (next !== l && (next.columns.join() !== l.columns.join() || next.full !== l.full)) s.applyLayout(next);
}

/** The drawer's switch turned off while Auto fills itself: Auto keeps the columns it has, as the user's order. */
export function keepThisOrder() {
  const s = oc();
  if (s.autoMembers) return;
  s.setAutoMembers(s.layout.columns.filter(eligibleIn(s)));
}

/** Dock planets that are Auto members waiting for room (DockOrbs draws them with a blue ring). */
export function useAutoWaiting(g: OrganicGeometry): Set<ConvId> {
  const layout = useOC(s => s.dragPreview ?? s.layout);
  const members = useOC(s => s.autoMembers);
  return useMemo(() => new Set(waitingOf(layout, members, g.columnIds).filter(id => g.dockOrbs.some(o => o.id === id))),
    [layout, members, g]);
}

// ---------- Store glue ----------

let lastLayoutChange = 0, lastRotation = -ROTATE_GAP, rotateTimer = 0;
const wantIn: ConvId[] = [];
let installed = false;

function loadMock(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
}
function saveMock(v: ConvId[] | null) {
  try { if (v) localStorage.setItem(MOCK_KEY, JSON.stringify(v)); else localStorage.removeItem(MOCK_KEY); }
  catch { /* private mode or blocked storage: the list lasts this session */ }
}

type Scope = Pick<OCState, 'conversations' | 'newChatDraft' | 'newChatHidden'>;
/** Restore a saved member list into `layout` (start-up): the list filtered to what exists, and Auto laid out from
 *  it. */
export function restoreMembers(layout: OrganicLayout, saved: unknown, s: Scope, max = AUTO_MAX):
  { layout: OrganicLayout; members: ConvId[] | null } {
  if (!Array.isArray(saved)) return { layout, members: null };
  const ok = eligibleIn(s);
  const members = saved.filter((id, i): id is ConvId => typeof id === 'string' && ok(id) && saved.indexOf(id) === i);
  if (!members.length) return { layout, members: saved.length ? null : [] };
  // A member that is not in Organic any more is not brought back; one that is in it but not in the layout is.
  const org = organicIds(layout);
  const kept = members.filter(id => org.includes(id));
  if (!kept.length || layout.arrangement !== 'auto') return { layout, members: kept.length ? kept : null };
  return { layout: applyMembers(layout, kept, max, layout.full), members: kept };
}

function process() {
  rotateTimer = 0;
  const s = oc();
  if (!wantIn.length) return;
  const now = performance.now();
  const blocked = s.mode !== 'organic' || s.layout.arrangement !== 'auto' || s.dragging || !!s.dragPreview || !!s.editingDraft
    || (s.overlay.kind !== 'none' && s.overlay.kind !== 'drawer');
  const wait = Math.max(lastRotation + ROTATE_GAP, lastLayoutChange + ROTATE_SETTLE) - now;
  // Asked again later (a drag, an overlay, a change still settling); at most once a second while it waits.
  if (blocked || wait > 0) { rotateTimer = window.setTimeout(process, Math.max(1000, wait)); return; }
  const shown = shownColumns(s.layout);
  while (wantIn.length) {
    const id = wantIn.shift()!;
    const members = s.autoMembers ?? s.layout.columns;
    if (!members.includes(id) || shown.includes(id) || !isActive(s.conversations[id])) continue;
    const partner = rotationPartner(s.layout, shown, s.conversations);
    if (!partner) continue;
    const next = swapSeats(s.layout, id, partner);
    if (!next) continue;
    let list: ConvId[] | null = s.autoMembers;
    if (list) {
      list = list.slice();
      const a = list.indexOf(id), b = list.indexOf(partner);
      if (a >= 0 && b >= 0) { list[a] = partner; list[b] = id; }
    }
    lastRotation = performance.now();
    commitAuto(next, list);
    break;
  }
  if (wantIn.length) rotateTimer = window.setTimeout(process, ROTATE_GAP);
}

function onChange(s: OCState, prev: OCState) {
  if (s.layout !== prev.layout) lastLayoutChange = performance.now();
  const ok = eligibleIn(s);
  let members = s.autoMembers;
  // Sync an edited list with a change made elsewhere (one this module or an editing drag made sets both at once).
  if (members && members === prev.autoMembers && s.layout !== prev.layout && s.layout.arrangement === 'auto') {
    const synced = syncMembers(members, s.layout, ok);
    if (!sameIds(synced, members)) { members = synced; oc().setAutoMembers(synced); }
  }
  // Refill: an edited Auto's column left Organic; the next waiting member comes in (after this change has landed).
  if (members && s.layout !== prev.layout && s.layout.arrangement === 'auto' && prev.layout.arrangement === 'auto') {
    const org = organicIds(s.layout);
    const left = prev.layout.columns.some(id => !org.includes(id));
    const waiting = members.filter(id => org.includes(id) && !s.layout.columns.includes(id));
    if (left && waiting.length && s.layout.columns.length < (s.autoColsOverride ?? AUTO_MAX)) {
      queueMicrotask(() => {
        const n = oc();
        const max = n.autoColsOverride ?? AUTO_MAX;
        if (n.editingDraft || !n.autoMembers || n.layout.arrangement !== 'auto' || n.layout.columns.length >= max) return;
        const next = applyMembers(n.layout, n.autoMembers, max, n.layout.full);
        if (next.columns.join() !== n.layout.columns.join()) n.applyLayout(next);
      });
    }
  }
  // Rotation: members waiting in the Dock that just became active.
  if (s.conversations !== prev.conversations && s.mode === 'organic' && s.layout.arrangement === 'auto') {
    let shown: ConvId[] | null = null;
    for (const id of members ?? s.layout.columns) {
      if (!isActive(s.conversations[id]) || isActive(prev.conversations[id]) || wantIn.includes(id)) continue;
      shown ??= shownColumns(s.layout);
      if (!shown.includes(id)) wantIn.push(id);
    }
    if (wantIn.length && !rotateTimer) rotateTimer = window.setTimeout(process, 0);
  }
  if (s.source !== 'mock') return;
  if (s.autoMembers !== prev.autoMembers) saveMock(s.autoMembers);
  // Start keeping mock layout after the first r2 save. Legacy mock scenarios still boot their seed layouts.
  try {
    if (s.autoColsOverride !== prev.autoColsOverride) {
      if (s.autoColsOverride !== null) localStorage.setItem(MOCK_AUTO_COLS, JSON.stringify(s.autoColsOverride));
      else localStorage.removeItem(MOCK_AUTO_COLS);
    }
    if (!s.newChatDraft && s.layout !== prev.layout && (s.autoColsOverride !== null || localStorage.getItem(MOCK_LAYOUT))) {
      localStorage.setItem(MOCK_LAYOUT, JSON.stringify(s.layout));
    }
    if ((s.layout !== prev.layout || s.planetReserved !== prev.planetReserved) &&
        !s.newChatDraft && localStorage.getItem(MOCK_LAYOUT)) {
      const seed = useOC.getInitialState().conversations;
      const ids = [...new Set([...organicIds(s.layout), ...Object.values(s.planetReserved)])];
      // The mock runtime regenerates the seed only. Keep synthetic chats the saved arrangement references.
      const chats = ids.filter(id => !seed[id]).map(id => s.conversations[id]).filter(Boolean);
      if (chats.length) localStorage.setItem(MOCK_CHATS, JSON.stringify(chats));
      else localStorage.removeItem(MOCK_CHATS);
    }
  } catch { /* optional storage */ }
}

export function installAutoMembers() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const s = oc();
  if (s.source === 'mock') {
    const savedChats = loadMock(MOCK_CHATS);
    const extras = Array.isArray(savedChats) ? savedChats.filter((c): c is Conversation =>
      !!c && typeof c.id === 'string' && typeof c.title === 'string' && Array.isArray(c.items) && !s.conversations[c.id]) : [];
    const conversations = extras.length ? { ...s.conversations, ...Object.fromEntries(extras.map(c => [c.id, c])) } : s.conversations;
    const autoColsOverride = readAutoCols(loadMock(MOCK_AUTO_COLS));
    const layout = restoreOrganicLayout(loadMock(MOCK_LAYOUT), conversations) ?? s.layout;
    const r = restoreMembers(layout, loadMock(MOCK_KEY), { ...s, conversations }, autoColsOverride ?? AUTO_MAX);
    useOC.setState({
      conversations, autoMembers: r.members, autoColsOverride,
      ...(r.layout !== s.layout ? { layout: r.layout, layoutRev: s.layoutRev + 1 } : {}),
    });
  }
  useOC.subscribe(onChange);
  onReset(() => {
    wantIn.length = 0;
    clearTimeout(rotateTimer); rotateTimer = 0;
    lastRotation = -ROTATE_GAP;
    const s = oc();
    s.exitEditing(false);
    s.setAutoMembers(null);
    try {
      localStorage.removeItem(MOCK_LAYOUT);
      localStorage.removeItem(MOCK_AUTO_COLS);
      localStorage.removeItem(MOCK_CHATS);
    } catch { /* optional storage */ }
  });
  // Drivers (mock): the list, and the two drawer actions.
  register('auto.members', () => oc().autoMembers);
  register('auto.reset', () => { resetToAutomatic(); return oc().autoMembers; });
  register('auto.set', (ids: unknown) => {
    if (oc().editingDraft || (ids !== null && !Array.isArray(ids))) return false;
    oc().setAutoMembers(ids as ConvId[] | null);
    return true;
  });
}

installAutoMembers();
