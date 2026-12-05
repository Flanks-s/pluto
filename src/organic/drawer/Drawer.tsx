import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useOC } from '../../store';
import type { Conversation, ConvId } from '../../store/types';
import { attentionOf } from '../dock/status';
import { dockLive, useEscape, useOutsidePress, useOverlayRoot } from '../dock/overlay';
import { closePeek } from '../dock/Peek';
import { onSpace } from '../intent';
import { startNewChat } from '../../normie/newChat';
import { requestSearch } from '../flight/modeSwitch';
import { openSettings } from '../../settings/shortcuts';
import { oc } from '../../store';
import { register } from '../../debug/api';
import { useGeometryPick, useViewport } from '../layout/useGeometry';
import type { OrganicGeometry } from '../layout/geometry';
import { convFacts } from '../../store/convFacts';
import { resetToAutomatic } from '../auto/autoStore';
import { EditLayer } from './EditLayer';
import { DrawerMenu, type DrawerMenuAt } from './DrawerMenu';
import { pinBusy, usePinField } from './pin';
import { lastTag, type ArrangementDraft } from './arrangement';
import { inScene, journey, leaveEditingNow, registerLeave, setJourney, useJourney, useLeaveHot, type Journey } from './r3/contract';
import { isMac } from '../../shell/keys';
import { useDrawerLook, type DrawerLook } from './drawerTheme';
import { FloatLayers } from './float/FloatLayers';
import { DrawerList, type Group, type Row } from './list/DrawerList';
import { leaveOrganicSoftly } from '../ll/trash';
import { titleText, useT, type T } from '../../i18n';
import './drawer.css';

type Pose = 'closed' | 'floating' | 'editing';


/** Debug / step actions (never throw; mock builds only): drawer('float' | 'pin' | 'close'). 'pin' enters Drawer r2
 *  editing mode (S0101-03: r2 replaced pinning; the gesture's way in is the wrench, pin.ts); nothing changes while it
 *  is open. */
register('drawer', (what: unknown) => {
  const s = oc();
  if (s.editingDraft) return { pinned: s.drawerPinned, editing: true, overlay: s.overlay.kind };
  if (what === 'float') s.openOverlay({ kind: 'drawer' });
  else if (what === 'pin') s.pinDrawer();
  else { s.unpinDrawer(); if (s.overlay.kind === 'drawer') s.closeOverlay(); }
  const n = oc();
  return { pinned: n.drawerPinned, editing: !!n.editingDraft, overlay: n.overlay.kind };
});

const leaveCalls: string[] = [];
register('drawer.journey', (j: unknown) => {
  const all: Journey[] = ['closed', 'float', 'fall', 'thud', 'form', 'edit', 'free', 'save', 'leave'];
  if (typeof j === 'string' && (all as string[]).includes(j)) setJourney(j as Journey);
  return journey().j;
});
register('drawer.leaveStub', (arg: unknown) => {
  if (arg === 'off') { registerLeave(null); return []; }
  if (arg === 'calls') return [...leaveCalls];
  leaveCalls.length = 0;
  registerLeave(how => { leaveCalls.push(how ?? ''); return true; });
  return [];
});

/** Checks of the folders and sticky titles need a long list (mock builds): drawer.many(n) adds n chats that are not in
 *  Organic, spread over four folders (cloned from the first chat; Reset removes them). */
register('drawer.many', (n: unknown) => {
  const k = typeof n === 'number' && n > 0 && n <= 200 ? Math.floor(n) : 30, s = oc(), base = Object.values(s.conversations)[0];
  if (!base) return 0;
  const folders = [['projects', 'Projects'], ['work', 'Work'], ['organic-codex', 'Organic Codex'], ['notes', 'Notes']];
  const words = ['Measure', 'Tidy', 'Rename', 'Index', 'Probe', 'Sketch', 'Audit', 'Port', 'Trace', 'Sort'];
  const things = ['row heights', 'the sidebar', 'search index', 'release notes', 'the dock', 'shortcuts', 'themes', 'logs'];
  const add: Record<string, Conversation> = {};
  for (let i = 0; i < k; i++) {
    const [key, name] = folders[i % folders.length], id = `many-${i}` as ConvId;
    add[id] = { ...base, id, title: `${words[i % words.length]} ${things[(i * 3) % things.length]} ${i + 1}`, projectKey: key, project: name,
      parentId: undefined, archived: false, updatedMinutesAgo: 30 + i } as Conversation;
  }
  useOC.setState(st => ({ conversations: { ...st.conversations, ...add } }));
  return Object.keys(oc().conversations).length;
});

/** A Peek from a drawer row closes 0.4 s after the pointer has left the drawer's cards and Peek (the Dock's
 *  PEEK_CLOSE_S), unless Peek holds itself (its reply field). */
const PEEK_LEAVE_MS = 400;


/** S0102-10 (W6-17): what the list, its counts and its order read of a conversation; the Drawer renders only when
 *  one of these changes, not on every streamed token (it held the whole conversations map). */
const rowFacts = convFacts(c => {
  const a = attentionOf(c);
  return {
    id: c.id, parentId: c.parentId, archived: c.archived, projectKey: c.projectKey, project: c.project, title: c.title,
    coreUpdatedAt: c.coreUpdatedAt, updatedMinutesAgo: c.updatedMinutesAgo, run: c.run, mark: a?.mark, tone: a?.tone,
  };
});
type RowFacts = ReturnType<typeof rowFacts>[ConvId];
const columnIdsOf = (g: OrganicGeometry) => g.columnIds.join('|');

/** Normie's sidebar order (normie/Sidebar.tsx newestFirst): newest first. */
function newestFirst(a: Pick<Conversation, 'coreUpdatedAt' | 'updatedMinutesAgo'>, b: Pick<Conversation, 'coreUpdatedAt' | 'updatedMinutesAgo'>) {
  if (a.coreUpdatedAt !== undefined && b.coreUpdatedAt !== undefined) return b.coreUpdatedAt - a.coreUpdatedAt;
  return a.updatedMinutesAgo - b.updatedMinutesAgo;
}

function groupRows(conversations: Record<ConvId, RowFacts>, hidden: ConvId[], columns: ConvId[], dock: ConvId[],
  parked: ConvId[], shown: ConvId[], t: T): Group[] {
  const groups = new Map<string, Group>();
  const all = Object.values(conversations).filter(c => c && !c.parentId && !c.archived && !hidden.includes(c.id)).sort(newestFirst);
  for (const c of all) {
    const id = c.id;
    const key = c.projectKey ?? c.project ?? '';
    const name = c.project ?? (key ? key.split('/').filter(Boolean).pop() ?? key : t('drawer|Other'));
    if (!groups.has(key)) groups.set(key, { key, name, rows: [] });  // insertion order = newest chat first
    const a = c.tone ? { mark: c.mark ?? '', tone: c.tone } : null;
    const inO = columns.includes(id) || dock.includes(id) || parked.includes(id), col = inO && shown.includes(id);
    groups.get(key)!.rows.push({
      id, title: titleText(c.title, t), inOrganic: inO, col,
      tag: inO ? (col ? 'AUTO' : 'AUTO · WAIT') : '',
      mark: a && (a.tone === 'red' || a.tone === 'yellow') ? a.mark : undefined, tone: a?.tone,
    });
  }
  const list = [...groups.values()];
  return list.sort((a, b) => (a.key === '' ? 1 : 0) - (b.key === '' ? 1 : 0));
}

function draftRows(groups: Group[], draft: ArrangementDraft): Group[] {
  const order = draft.orb.flatMap(o => o.tags);
  const k = Math.min(draft.autoCols, order.length);
  return groups.map(g => ({ ...g, rows: g.rows.map(r => {
    const pos = order.indexOf(r.id);
    return { ...r, inOrganic: pos >= 0, col: pos >= 0 && pos < k, tag: pos < 0 ? '' : pos < k ? 'AUTO' : 'DOCKED' } as Row;
  }) }));
}

/** The board's list card: top 273, its foot 58 above ROW (H − 56), so its height is H − 387 (board card1H). */
const listHeight = (vh: number) => vh - 56 - 58 - 273;

/** The Drawer theme on <html>: the board's variables and the list's inks, written only when they change. */
function useDrawerVars(look: DrawerLook) {
  useLayoutEffect(() => {
    const K = look.K, r = document.documentElement, vars: Record<string, string> = {
      ...look.vars,
      '--dr-row': K.rowCd, '--dr-row-other': K.rowCdOther, '--dr-lhd': K.lhdCd, '--dr-hint': K.hint,
      '--dr-tag-col': K.tagCd(0.95), '--dr-tag': K.tagCd(0.78), '--dr-tile-tx': K.tileTx, '--dr-label': K.fk.label,
      '--dr-row-sp': K.rowSp, '--dr-row-sp-other': K.rowSpOther, '--dr-lhd-sp': K.lhdSp,
      '--dr-tag-sp-col': K.tagSp(0.95), '--dr-tag-sp': K.tagSp(0.78),
      '--dr-dot-in': K.dotCd(0.6), '--dr-dot-other': K.dotCd(K.dotCdOther), '--dr-dot-sp-in': K.dotSp(0.6), '--dr-dot-sp-other': K.dotSp(0.4),
      // board hiCss ("color:…;background:…;border-radius:3px"): the search's matched letters
      '--dr-hi': /(?:^|;)color:([^;]+)/.exec(K.hiCss)?.[1] ?? 'rgb(196,218,255)',
      '--dr-hi-bg': /background:([^;]+)/.exec(K.hiCss)?.[1] ?? 'rgba(127,176,255,.24)',
    };
    for (const [k, v] of Object.entries(vars)) if (r.style.getPropertyValue(k) !== v) r.style.setProperty(k, v);
  }, [look]);
}

/** Board coreLine in editing mode: "6 in · 5 free" (names on the band, planets nobody holds). */
function draftLine(draft: ArrangementDraft, t: T): string {
  const L = lastTag(draft);
  return t('{in} in · {free} free', { in: draft.orb.flatMap(o => o.tags).length, free: draft.orb.length - (L + 1) });
}

/** A text field or editable has the key (the composer, a rename): '/' is typed there, not a shortcut. */
function isTyping(t: EventTarget | null) {
  return t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
}

export function Drawer() {
  const t = useT();
  const root = useOverlayRoot();
  const draft = useOC(s => (s.mode === 'organic' ? s.editingDraft : null));
  const editing = !!draft;
  // A Peek opened from a drawer row keeps the floating drawer up under it (W5-09).
  const floating = useOC(s => s.mode === 'organic' && !s.editingDraft
    && (s.overlay.kind === 'drawer' || (s.overlay.kind === 'peek' && s.overlay.from === 'drawer')));
  const drawerOverlay = useOC(s => s.mode === 'organic' && s.overlay.kind === 'drawer');
  const conversations = useOC(rowFacts);
  const layout = useOC(s => s.layout);
  const hidden = useOC(s => s.newChatHidden);
  const live = useOC(s => s.source === 'live-core');
  const closeOverlay = useOC(s => s.closeOverlay);

  const edited = useOC(s => s.autoMembers !== null);
  const shownIds = useGeometryPick(columnIdsOf);
  const columnIds = useMemo(() => (shownIds ? shownIds.split('|') : []), [shownIds]);
  const { h: viewH } = useViewport();
  const look = useDrawerLook();
  useDrawerVars(look);
  const jNow = useJourney().j;
  const wellNear = usePinField('near');
  const leaveHot = useLeaveHot();
  // ───── head B's search (editing): filters the list; ⌘F or / focuses it; Esc clears, then leaves editing ─────
  const [q, setQ] = useState('');
  const [qFocus, setQFocus] = useState(false);
  const [count, setCount] = useState<[number, number]>([0, 0]);
  const onCount = useCallback((h: number, t: number) => setCount(c => (c[0] === h && c[1] === t ? c : [h, t])), []);
  const searchRef = useRef<HTMLInputElement>(null);

  const pose: Pose = editing ? 'editing' : floating ? 'floating' : 'closed';
  useEffect(() => { if (!editing) { setQ(''); searchRef.current?.blur(); } }, [editing]);
  /** Settled editing takes keys and presses on head B (board inEdit); with no journey running (a draft opened without
   *  lane D4b's scene) it is always settled. */
  const settled = editing && (!inScene(jNow) || jNow === 'edit' || jNow === 'free');
  const settledRef = useRef(settled); settledRef.current = settled;
  useEffect(() => {
    if (!editing) return undefined;
    const live = () => { const s = oc(); return !!s.editingDraft && s.mode === 'organic'; };
    // ⌘F (Ctrl+F) or / focuses the search (board onKey). Capture phase: the app's own ⌘F command (Search Chats) stops
    // the key after it, and does nothing while a draft is open (requestSearch).
    const find = (e: KeyboardEvent) => {
      if (e.isComposing || !live()) return;
      const cmdF = e.key.toLowerCase() === 'f' && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey;
      const slash = e.key === '/' && !e.metaKey && !e.ctrlKey && !isTyping(e.target);
      if (!(cmdF || slash) || !settledRef.current) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    // Esc outside the search box leaves editing without saving (same as the pill). Bubble phase: an open menu, a
    // drag or the search box's own Esc take it first.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || !live() || e.target === searchRef.current) return;
      e.preventDefault();
      leaveEditingNow('esc');
    };
    window.addEventListener('keydown', find, true);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('keydown', find, true); window.removeEventListener('keydown', esc); };
  }, [editing]);
  const groups = useMemo(
    () => (draft ? draftRows(groupRows(conversations, hidden, [], [], [], [], t), draft)
      : groupRows(conversations, hidden, layout.columns, layout.dock, layout.parked ?? [], columnIds, t)),
    [conversations, hidden, layout.columns, layout.dock, layout.parked, columnIds, draft, t]);
  // D4a opens and closes the float part of the journey (r3/contract): the rest of it is lane D4b's.
  useLayoutEffect(() => {
    const j = journey().j;
    if (pose === 'floating' && j === 'closed') setJourney('float');
    else if (pose !== 'floating' && j === 'float') setJourney('closed');
  }, [pose]);
  const running = useMemo(() => Object.values(conversations).filter(c => c && c.run === 'running').length, [conversations]);
  const needYou = useMemo(() => [...layout.columns, ...layout.dock].filter(id => {
    const t = conversations[id]?.tone; return t === 'red' || t === 'yellow';
  }).length, [conversations, layout.columns, layout.dock]);

  // ───── right-click menu (Peek; Reset to automatic on the floating drawer when Auto was edited) ─────
  const [menu, setMenu] = useState<DrawerMenuAt | null>(null);
  const menuOpen = useRef(false); menuOpen.current = !!menu;
  const closeMenu = useCallback(() => setMenu(null), []);
  useEffect(() => { if (pose === 'closed') setMenu(null); }, [pose]);
  const onContext = (e: MouseEvent) => {
    e.preventDefault();
    if (pinBusy() || editing) return;
    const row = e.target instanceof Element ? e.target.closest<HTMLElement>('.oc-drawer-row[data-conv]') : null;
    const at: DrawerMenuAt = { x: e.clientX, y: e.clientY, conv: row?.dataset.conv ?? null, reset: floating && edited };
    setMenu(at.conv || at.reset ? at : null);
  };
  const pick = useCallback((id: 'peek' | 'reset', conv: ConvId | null) => {
    setMenu(null);
    if (id === 'peek' && conv) openRowPeek(conv);
    else if (id === 'reset') resetToAutomatic();
  }, []);

  // While the button is in the hand or the wrench holds it, nothing closes the drawer under the gesture; with the menu open, a
  // press outside or Esc closes the menu only (its own handlers).
  useEscape(drawerOverlay, () => { if (!menuOpen.current && !pinBusy()) closeOverlay(); });
  useOutsidePress(drawerOverlay, t => menuOpen.current || pinBusy() || !!t.closest('.oc-drawer-card, .oc-ll-hit, .oc-drawer-menu'),
    closeOverlay);

  // ───── W5-09: hover a row, press Space: Peek (a plain hover never opens it) ─────
  const hoverRow = useRef<ConvId | null>(null);
  const spaceOff = useRef<(() => void) | null>(null);
  const onSpaceKey = useCallback((): boolean => {
    const id = hoverRow.current, s = oc();
    if (!id || s.dragging || s.mode !== 'organic' || pinBusy() || menuOpen.current) return false;
    const o = s.overlay;
    // Space again on the chat being peeked closes the look (Quick Look), back to the drawer.
    if (o.kind === 'peek' && o.conv === id) { closePeek(); return true; }
    return openRowPeek(id);
  }, []);
  const enterRow = (id: ConvId) => {
    hoverRow.current = id;
    if (!spaceOff.current) spaceOff.current = onSpace(onSpaceKey);
  };
  const leaveRow = (id: ConvId) => {
    if (hoverRow.current !== id) return;
    hoverRow.current = null;
    spaceOff.current?.(); spaceOff.current = null;
  };
  useEffect(() => () => { spaceOff.current?.(); spaceOff.current = null; }, []);
  useEffect(() => { if (pose === 'closed' && hoverRow.current) { hoverRow.current = null; spaceOff.current?.(); spaceOff.current = null; } }, [pose]);

  // A drawer Peek holds while the pointer is on the drawer's cards or on Peek; 0.4 s away from both closes it.
  const drawerPeek = useOC(s => s.overlay.kind === 'peek' && s.overlay.from === 'drawer');
  useEffect(() => {
    if (!drawerPeek) return undefined;
    let timer = 0;
    const move = (e: PointerEvent) => {
      const x = e.clientX, y = e.clientY;
      const inRect = (r: DOMRect | null) => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      const onCards = [...document.querySelectorAll('.oc-drawer .oc-drawer-card')].some(el => inRect(el.getBoundingClientRect()));
      if (onCards || inRect(dockLive.peekRect)) { clearTimeout(timer); timer = 0; return; }
      if (timer) return;
      timer = window.setTimeout(() => { timer = 0; if (!dockLive.peekHold) closePeek(); }, PEEK_LEAVE_MS);
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => { window.removeEventListener('pointermove', move); clearTimeout(timer); };
  }, [drawerPeek]);

  const act = (f: () => void) => () => { if (floating) closeOverlay(); f(); };
  if (!root) return null;
  const H = viewH;
  // The cards are up while floating and while the button falls through the well (board: open = F || falling).
  const open = pose === 'floating' || jNow === 'fall';
  /** The floating state proper (board F): not while the button falls through the well (the cards stay up then). */
  const floatUp = pose === 'floating' && jNow !== 'fall';

  return createPortal(
    <>
    <div className="oc-drawer" data-dr-root="" data-pose={open ? 'floating' : pose} aria-hidden={pose === 'closed' && !open ? true : undefined}
      style={{ '--dr-h': `${listHeight(H)}px` } as CSSProperties}>
      {/* Board F (mode 'float'): the scrim and the drop layers leave when the button falls through the well. */}
      <FloatLayers floating={floatUp} />
      <div className="oc-drawer-stack">
        <section className="oc-drawer-card oc-drawer-head" data-dr-card="head" onContextMenu={onContext}>
          <div className="dr-hf" aria-hidden={editing || undefined}>
          <div className="oc-drawer-titlerow">
            <div className="oc-drawer-titles">
              <span className="oc-drawer-title">{t('Drawer')}</span>
              <span className="oc-drawer-sub">{draft ? draftLine(draft, t)
                : live ? t('Core · {running} running · {needYou} need you', { running, needYou })
                  : t('This Mac · {running} running · {needYou} need you', { running, needYou })}</span>
            </div>
          </div>
          <div className="oc-drawer-tiles">
            <button type="button" className="oc-drawer-tile" onClick={act(() => startNewChat())}>
              <svg viewBox="0 0 16 16" aria-hidden><path d="M8 3 V13 M3 8 H13" /></svg><span>{t('New chat')}</span></button>
            <button type="button" className="oc-drawer-tile" onClick={act(() => requestSearch())}>
              <svg viewBox="0 0 16 16" aria-hidden><path d="M7 3 A4 4 0 1 0 7.01 3 M10 10 L13 13" /></svg><span>{t('Search')}</span></button>
            <button type="button" className="oc-drawer-tile" onClick={act(() => openSettings())}>
              <svg viewBox="0 0 16 16" aria-hidden><path d="M8 5.6 A2.4 2.4 0 1 0 8.01 5.6 M8 1.8 V3.4 M8 12.6 V14.2 M1.8 8 H3.4 M12.6 8 H14.2 M3.6 3.6 L4.7 4.7 M11.3 11.3 L12.4 12.4 M3.6 12.4 L4.7 11.3 M11.3 4.7 L12.4 3.6" /></svg><span>{t('Settings')}</span></button>
            <button type="button" className="oc-drawer-tile oc-drawer-tile-leave" onClick={() => leaveOrganicSoftly()}>
              <svg viewBox="0 0 16 16" aria-hidden><path d="M9.5 3 H12.5 V13 H9.5 M3 8 H9.5 M6 5 L3 8 L6 11" /></svg>
              <span>{t('Leave Organic')}</span></button>
          </div>
          </div>
          {draft && <HeadB line={draftLine(draft, t)} free={jNow === 'free'} hot={leaveHot} q={q} setQ={setQ} focus={qFocus}
            setFocus={setQFocus} count={count} inputRef={searchRef} />}
          <svg className="dr-grain" aria-hidden><rect width="100%" height="100%" fill="#fff" filter="url(#dr-gr)" /></svg>
        </section>

        <section className="oc-drawer-card oc-drawer-list" data-oc-drawer-list="" data-dr-card="list">
          <DrawerList groups={groups} query={editing ? q : ''} onEnterRow={enterRow} onLeaveRow={leaveRow}
            onContext={onContext} onCount={onCount} />
          {/* Editing: the list's progressive-blur edges (board .dr-edge: top 64 px, two layers; bottom 110, three). */}
          <div className="dr-edge top" aria-hidden><i /><i /></div>
          <div className="dr-edge bot" aria-hidden><i /><i /><i /></div>
          {/* Under the well the rows pass behind a four-layer blur (board .dr-floor: 2 / 6 / 12 px, then the card's tint). */}
          <div className="dr-floor" aria-hidden><i /><i /><i /><i /></div>
          {/* Lane D4b's well art renders here: a 0 × 0 box at the well mouth's centre in this card's own (tilted) frame
              (board WELL960.lx 35.88, WELL_UP 46 above the foot). */}
          <div className="dr-well-slot" data-dr-well-slot="" aria-hidden />
          <div className="oc-drawer-hint dr-hint" data-on={floatUp || undefined} data-near={wellNear || undefined} aria-hidden>
            {wellNear ? t('Release to edit') : t('Drop the action button here to edit')}
          </div>
          <svg className="dr-grain" aria-hidden><rect width="100%" height="100%" fill="#fff" filter="url(#dr-gr)" /></svg>
        </section>
      </div>
      {/* Board #dr-gr: the cards' grain (fractal noise, 7 % white), on top so the blur under the well cannot smear it. */}
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
        <filter id="dr-gr" x="0" y="0" width="1" height="1">
          <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves={2} seed={7} />
          <feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .07 0" />
        </filter>
      </svg>
    </div>
    <DrawerMenu at={menu} onPick={pick} onClose={closeMenu} />
    <EditLayer />
    </>,
    root,
  );
}

function HeadB({ line, free, hot, q, setQ, focus, setFocus, count, inputRef }: {
  line: string; free: boolean; hot: boolean; q: string; setQ: (v: string) => void; focus: boolean;
  setFocus: (v: boolean) => void; count: [number, number]; inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const t = useT();
  return (
    <div className="dr-hb">
      <div className="dr-hb-top">
        <span className="dr-hb-lights" aria-hidden />
        <span style={{ flex: 1 }} />
        <button type="button" className="dr-lvp" data-free={free || undefined} data-hot={(free && hot) || undefined}
          aria-label={free ? t('Discard changes & leave') : t('Leave edit mode')} data-dr-leave=""
          onClick={() => leaveEditingNow('pill')}>
          <svg aria-hidden width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6"
            strokeLinecap="round" strokeLinejoin="round"><path d="M8.6 2.3h2.6a.9.9 0 0 1 .9.9v7.6a.9.9 0 0 1-.9.9H8.6M5.7 4.3 3 7l2.7 2.7M3.2 7h6.1" /></svg>
          <span className="lb"><span className="lb-long">{t('Discard changes & leave')}</span>
            <span className="lb-short">{t('Discard & leave')}</span></span>
          <span className="dr-tt">{t('Leave edit mode · Esc')}</span>
        </button>
      </div>
      <div className="dr-hb-title"><span className="t">{t('Drawer')}</span><span className="dr-cnt">{line}</span></div>
      <div className="dr-search" data-focus={focus || undefined} data-dr-search=""
        onPointerDown={e => {
          if (e.target === inputRef.current || (e.target instanceof Element && e.target.closest('button'))) return;
          e.preventDefault(); inputRef.current?.focus();
        }}>
        <svg aria-hidden width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <circle cx="6.2" cy="6.2" r="3.9" /><path d="M9.1 9.1l2.9 2.9" /></svg>
        <input ref={inputRef} type="text" aria-label={t('Search conversations')} placeholder={t('Search')} spellCheck={false}
          autoComplete="off"
          value={q} onChange={e => setQ(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
          onKeyDown={e => {
            if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
            // Esc in the box: clear first; with nothing to clear, leave editing (board onQKey).
            e.preventDefault(); e.stopPropagation();
            if (q) setQ('');
            else { inputRef.current?.blur(); leaveEditingNow('esc'); }
          }} />
        {q ? (<>
          <span className="dr-search-n">{count[0]} / {count[1]}</span>
          <button type="button" className="dr-search-x" aria-label={t('Clear search')} onClick={() => { setQ(''); inputRef.current?.focus(); }}>
            <svg aria-hidden width="8" height="8" viewBox="0 0 8 8"><path d="M1.5 1.5l5 5M6.5 1.5l-5 5" strokeWidth="1.3" strokeLinecap="round" /></svg>
          </button>
        </>) : <span className="dr-key" aria-hidden>{isMac ? '⌘F' : 'Ctrl F'}</span>}
      </div>
    </div>
  );
}

/** Peek a drawer row's chat (W5-09) from the floating drawer: the drawer stays up under it and comes back when the
 *  look closes. Not while editing (S0101-03: Dock hover, the Q peek and Peek are off while a draft is open). */
function openRowPeek(id: ConvId): boolean {
  const s = oc(), o = s.overlay;
  if (s.mode !== 'organic' || s.editingDraft || !s.conversations[id]) return false;
  if (o.kind === 'drawer' || (o.kind === 'peek' && o.from === 'drawer')) { s.openOverlay({ kind: 'peek', conv: id, from: 'drawer' }); return true; }
  return false;
}
