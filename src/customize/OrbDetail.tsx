// Orb detail (R10; was "Customize"): the conversation's planet leaves its header and grows at the stage's top left,
// its name in the capsule under it, the options on a "(" track on its left, its sub-agents on a ")" track on its
// right, the tabs under the capsule and the panel under them. Markup and classes are PanelsOrbital02.dc.html's; the
// frame loop is its Component class (engine.ts). The column behind goes soft (panels02.css .pn-colA.soft) and comes
// back on close after 130 ms over 240 ms. Owner: L3.
import {
  useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState,
  type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type MouseEvent, type ReactNode, type Ref,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import { oc, useOC } from '../store';
import type { ConvId, Conversation, NotifyLevel, PlanetBody, SubAgent } from '../store/types';
import type { CoreArtifact, CoreBackgroundRow } from '../core/resources';
import type { CoreContextProjection, MissingRolloutUsage } from '../core/wire';
import { blockedStop, readOnlyThread } from '../core/controls';
import type { OrbTab } from '../store/slices/overlays';
import { BodyCanvas } from '../celestial/BodyCanvas';
import { BODIES, conversationBody, planetDiameter, type BodyKey } from '../celestial/bodies';
import { bodyOf } from '../celestial/allocation';
import { pickPlanet as allocatePlanet } from '../celestial/planetStore';
import { lightAngle, litOf, sprite } from '../celestial/render';
import { dprNow } from '../shell/dpr';
import { paneFromKey, paneKey } from '../organic/layout/sidechat';
import { phaseOf } from '../celestial/Planet';
import { take, release } from '../organic/drag/takeover';
import { liveColumn } from '../organic/layout/columnMotion';
import { headScale } from '../organic/layout/fades';
import { useViewport } from '../organic/layout/useGeometry';
import { computeGeometry } from '../organic/layout/geometry';
import { captionClip } from '../organic/layout/caption';
import { swallowRestOfPress } from '../organic/dock/overlay';
import { inject } from '../mock/engine';
import { BODY_CHOICES, COLOUR_CHOICES, NOTIFY_CHOICES, colourIndex, colourOfBody } from './catalog';
import { RAIL } from './leftTrack';
import { isDockPinned, setDockPinned } from './dockPins';
import { FN, OrbEngine, liveRef, orbSpeed, subHitIndex, type OrbData, type OrbState, type StageGeo, type SubSlot } from './engine';
import { COV, FAN, FILT, SHELF, T as TASKS, WALL, type DeckCard, type DiffRow } from './sample';
import { holdBleed, releaseBleed } from '../organic/columns/bleed';
import { BLK_MAX, EDIT_PICKERS, ICONS, getOrbVariant, getTrackLayout, menuItems, runMenu,
  type MenuId, type PickerId } from './variants';
import { titleText, tr, useT, plural, type Msg, type T } from '../i18n';
import { effortText } from '../organic/composer/models';

type BeadExtra = ButtonHTMLAttributes<HTMLButtonElement> & { 'data-menu-item'?: string; 'data-management'?: string };

const OWNER = 'orb-detail';
/** macOS FunctionPanelGeometry.stageWidth: the box the stage is centred and clamped with. */
const STAGE_BOX = 598;
/** The stage's own box (the board's goo layer is 600 wide). */
const STAGE_W = 600;
/** The column header paints a 56 px sprite, then scales the whole orb for the brief form. */
const HEADER_ORB_SIZE = 56;
/** A ringed body in the orb detail keeps its whole ring: the ring reaches this many orb radii (WM22). */
const RING_REACH = 1.28;
const RING_OUT = 2.33;

export type { OrbTab };
export const TAB_INDEX: Record<OrbTab, number> = { overview: 0, library: 1, files: 2, background: 3, outputs: 4 };

/** Board PL / NT strings for the fans, from our catalogues. English msgids, translated where they are drawn. */
const RUN_LABEL: Record<string, Msg> = {
  waiting: 'Needs you', done: 'status|Done', failed: 'Failed', cancelled: 'Stopped', idle: 'Idle',
};
const CONTEXT_MISS: Record<MissingRolloutUsage, Msg> = {
  'no-rollout': 'No local rollout was found for this chat.',
  'no-token-count': 'No token count with a context window was found in the rollout tail.',
  unreadable: 'The local rollout could not be read.',
};
/** The line stopSub adds to a sub-agent's brief (stored English, drawn translated). */
const STOPPED_BY_YOU = 'Stopped by you' satisfies Msg;
/** A menu item's big face word: Organic's own names (Focused, Split) stay English. */
const faceWord = (t: T, w: Msg | 'Focused' | 'Split') => (w === 'Focused' || w === 'Split' ? w : t(w));
const RUN_ST = (r: string): SubSlot['st'] =>
  (r === 'running' || r === 'waiting' ? 'run' : r === 'done' || r === 'idle' ? 'done' : 'stop');

function hostRect() {
  const h = document.getElementById('oc-overlays');
  const r = h?.getBoundingClientRect();
  return r && r.width > 0 ? r : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

/** Where the stage stands (macOS FunctionPanelGeometry.init): the 598 box centred on its column, inside the window. */
function stagePlace(conv: ConvId) {
  const s = oc(), host = hostRect();
  const geo = computeGeometry(s.layout, host.width, host.height);
  const col = geo.columns.find(c => c.id === conv) ?? geo.columns.find(c => c.id === s.layout.full) ?? geo.columns[0];
  const mid = col ? col.frame.x + col.frame.w / 2 : host.width / 2;
  const x = Math.round(Math.max(0, Math.min(mid - STAGE_BOX / 2, host.width - STAGE_BOX)));
  return { x, host, geo, col };
}

/** Our header planet and capsule for `conv`, in stage coordinates. */
function measureRest(conv: ConvId, stageX: number): StageGeo['rest'] | null {
  const q = CSS.escape(conv), host = hostRect();
  const pl = document.querySelector<HTMLElement>(`[data-head-planet="${q}"]`)?.getBoundingClientRect();
  const cap = document.querySelector<HTMLElement>(`[data-head-cap="${q}"]:not([data-l4-island])`)
    ?.getBoundingClientRect();
  if (!pl || pl.width <= 0) return null;
  const cx = pl.left + pl.width / 2 - host.left - stageX;
  const capOn = !!cap && cap.width > 0;
  return { cx, top: pl.top - host.top, d: pl.width, isl: capOn ? cap!.left + cap!.width / 2 - host.left - stageX : cx,
    capW: cap && cap.width > 0 ? cap.width : 188 };
}

/** How a body sits in a glass orb of `size`: its canvas size and planet fraction. A ringed body keeps its whole ring
 *  (WM22): a smaller planet, whose ring reaches RING_REACH orb radii, on a canvas larger than the orb. */
function orbFrame(body: BodyKey, size: number) {
  if (!BODIES[body]?.ring) return { S: size, planet: planetDiameter(size) / size };
  const p = RING_REACH * size / RING_OUT, S = Math.ceil(p * RING_OUT + 4);
  return { S, planet: p / S };
}
function OrbBody({ body, size, lit, dir, st, pixelScale }: {
  body: BodyKey; size: number; lit: number; dir: number; st?: ReturnType<typeof phaseOf>; pixelScale?: number;
}) {
  const { S, planet } = orbFrame(body, size);
  if (S === size) return <BodyCanvas body={body} size={size} planet={planet} lit={lit} dir={dir} st={st} pixelScale={pixelScale} />;
  return (
    <span className="od-ringed" style={{ left: (size - S) / 2, top: (size - S) / 2, width: S, height: S }}>
      <BodyCanvas body={body} size={S} planet={planet} lit={lit} dir={dir} st={st} pixelScale={pixelScale} />
    </span>
  );
}

/** The live geometry, as L1's useGeometry computes it (shown layout, Tide, sidechat pane), cached per input. */
let geoMemo: { k: unknown[]; g: ReturnType<typeof computeGeometry> } | null = null;
function liveGeometry() {
  const s = oc(), host = hostRect(), layout = s.dragPreview ?? s.layout, pk = paneKey(s);
  const k = [layout, host.width, host.height, s.dockTide, pk];
  if (!geoMemo || geoMemo.k.some((v, i) => v !== k[i])) {
    geoMemo = { k, g: computeGeometry(layout, host.width, host.height, s.dockTide, paneFromKey(pk)) };
  }
  return geoMemo.g;
}

/**
 * Paint the panel's big planet for `conv` ahead of its opening (the one sprite that costs: ~35 ms at 1x). Same spec as
 * the view's, so BodyCanvas finds it cached. Called only when the panel is about to open (index.tsx).
 */
/** The orb detail opens on a chat in Organic, which always has a planet (W5-28 Q12); its own body otherwise. */
function orbBody(s: ReturnType<typeof oc>, conv: ConvId): BodyKey {
  return bodyOf(s, conv) ?? conversationBody(s.conversations[conv]?.body) ?? 'mercury';
}

export function warmOrbDetail(conv: ConvId) {
  const c = oc().conversations[conv];
  if (!c) return;
  const p = stagePlace(conv), body = orbBody(oc(), conv), dpr = Math.max(1, Math.min(3, dprNow()));
  const { S, planet } = orbFrame(body, 150);
  try {
    sprite({ body, px: Math.max(4, Math.round(S * dpr)), planet, lit: litOf(c.contextUsed),
      dir: lightAngle(p.x + 170, 115, p.geo.ll.cx, p.geo.ll.cy), st: phaseOf(c) });
  } catch { /* it paints when the panel mounts instead */ }
}

function Ico({ d, w = 1.3, box = '0 0 14 14', cls = 'pn-ico' }: { d: string; w?: number; box?: string; cls?: string }) {
  return (
    <svg className={cls} viewBox={box} aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

/** Files: what this conversation changed (its edit rows). */
function deckOf(c: Conversation): DeckCard[] {
  const m = new Map<string, DeckCard>();
  for (const i of c.items) {
    if (i.kind !== 'edit') continue;
    const k = i.text, slash = k.lastIndexOf('/');
    const card = m.get(k)
      ?? { dir: slash >= 0 ? k.slice(0, slash + 1) : '', name: slash >= 0 ? k.slice(slash + 1) : k, add: 0, del: 0,
        lines: [] };
    card.add = (card.add ?? 0) + Number(i.meta?.added ?? 0);
    card.del = (card.del ?? 0) + Number(i.meta?.removed ?? 0);
    const diff = Array.isArray(i.meta?.diff) ? (i.meta.diff as { k: string; t: string }[]) : [];
    card.lines = [...(card.lines ?? []), ...diff.map((l): DiffRow => ({
      c: l.k === '+' ? 'oy-diffa' : l.k === '-' ? 'oy-diffr' : 'oy-dctx', t: `${l.k === ' ' ? ' ' : l.k} ${l.t}` }))];
    m.set(k, card);
  }
  return [...m.values()];
}

/** "Worked for 1m 47s" notes added up, and the running turn since its message. */
function workedOf(c: Conversation): () => number {
  let total = 0, lastUser = 0;
  for (const i of c.items) {
    if (i.kind === 'user' && typeof i.meta?.at === 'number') lastUser = i.meta.at as number;
    if (i.kind !== 'note' || !/^Worked for /.test(i.text)) continue;
    const seconds = i.meta?.seconds;
    if (typeof seconds === 'number' && Number.isFinite(seconds)) total += seconds;
    else {
      const unit = { d: 86400, h: 3600, m: 60, s: 1 } as const;
      for (const [, value, suffix] of i.text.matchAll(/(\d+)([dhms])\b/g)) {
        total += Number(value) * unit[suffix as keyof typeof unit];
      }
    }
  }
  const live = c.run === 'running' && lastUser > 0 ? lastUser : 0;
  return () => total + (live ? Math.max(0, (Date.now() - live) / 1000) : 0);
}

/**
 * The column behind goes soft as one layer (panels02.css .pn-colA): opacity .4, blur 18, scale .985 over 240 ms, and
 * back on close after 130 ms over 240 ms. Archive takes it out (.out: opacity 0, blur 10). Through `filter: opacity()`
 * (it multiplies with what the column's owner sets) and the `scale` property (it composes with their transform).
 * Other columns and the sidechat pane go soft too where the stage stands over them; the conversation's own
 * Constellation and island step out.
 */
let bleedBack = 0;
function useSoftBehind(conv: ConvId, stageX: number, restCx: number, cls: '' | 'soft' | 'out') {
  const styleRef = useRef<HTMLStyleElement | null>(null);
  useLayoutEffect(() => {
    const st = document.createElement('style');
    st.dataset.ocOrbDetail = conv;
    document.head.appendChild(st);
    styleRef.current = st;
    return () => { st.remove(); styleRef.current = null; window.clearTimeout(bleedBack); releaseBleed('orbdetail'); };
  }, [conv]);
  useLayoutEffect(() => {
    const st = styleRef.current; if (!st) return;
    // Where things are comes from the layout's geometry, not from the DOM: a rect read here would lay out the window
    // again right after the stage went in (ours).
    const host = hostRect(), q = CSS.escape(conv), geo = liveGeometry();
    const lo = stageX + 30, hi = stageX + 580;
    const hits = (x: number, w: number) => w > 0 && x + w > lo && x < hi;
    const rules: string[] = [];
    const on = cls !== '';
    const filt = cls === 'soft' ? 'blur(18px) opacity(0.4)' : cls === 'out'
      ? 'blur(10px) opacity(0)' : 'blur(0px) opacity(1)';
    const tr = `240ms ease ${on ? 0 : 130}ms`;
    const parts: string[] = [];
    const soft: string[] = [];
    for (const col of geo.columns) {
      const id = col.id;
      if (id !== conv && !hits(col.frame.x, col.frame.w)) continue;
      soft.push(id);
      const k = CSS.escape(id);
      // Scale about the planet's place, mid-window (the board's transform-origin 311px 410px). The clip's box stands at
      // x 0 (L1 moves it by its transform, which `scale` composes after), so the origin is in window coordinates.
      parts.push(`.oc-col-clip[data-col="${k}"] { transform-origin: ${(stageX + restCx).toFixed(1)}px `
        + `${(host.height * 0.5).toFixed(1)}px !important; }`);
      rules.push(`.oc-col-clip[data-col="${k}"]`);
      if (id !== conv) {
        rules.push(`[data-head-planet="${k}"]`, `[data-head-cap="${k}"]:not([data-l4-island])`, `[data-cn="${k}"]`,
          `[data-l4-island="${k}"]`);
      }
    }
    if (geo.sidechat && hits(geo.sidechat.pane.x, geo.sidechat.pane.w)) rules.push('.oc-sc-pane:not(.leave)');
    window.clearTimeout(bleedBack);
    if (on) holdBleed('orbdetail', soft);
    else bleedBack = window.setTimeout(() => releaseBleed('orbdetail'), 370);
    const gone = [`[data-cn="${q}"]`, `[data-l4-island="${q}"]`, `.l4n-glow:has(+ [data-l4-island="${q}"])`];
    st.textContent = [
      ...parts,
      rules.length ? `${rules.join(', ')} { filter: ${filt} !important; scale: ${on ? 0.985 : 1} !important;
        transition: filter ${tr}, scale ${tr} !important; }` : '',
      `${gone.join(', ')} { opacity: ${on ? 0 : 1} !important; pointer-events: none !important;
        transition: opacity ${on ? '120ms ease' : '200ms ease 130ms'} !important; }`,
    ].join('\n');
  }, [conv, stageX, restCx, cls]);
}

/**
 * What the panel shows of a conversation, compared field by field: a streamed chunk changes the transcript, not these,
 * so the panel does not render again for it (ours; the board has no store).
 */
function viewOf(c: (Conversation & CoreContextProjection) | undefined) {
  if (!c) return null;
  let goal = '', edits = '', notes = '', lastUser = 0, hasMessages = false;
  for (const i of c.items) {
    if (i.kind !== 'note') hasMessages = true;
    if (i.kind === 'user') {
      if (!goal) goal = i.text;
      if (typeof i.meta?.at === 'number') lastUser = i.meta.at as number;
    }
    else if (i.kind === 'edit') edits += i.id + ',';
    else if (i.kind === 'note' && /^Worked for /.test(i.text)) notes += `|${i.text}:${i.meta?.seconds}`;
  }
  return {
    title: c.title, body: c.body, color: c.color, notify: c.notify, contextUsed: Math.round(c.contextUsed * 100) / 100,
    contextKnown: c.contextKnown, rolloutUsageMissing: c.rolloutUsageMissing,
    run: c.run, phase: phaseOf(c), model: c.model, subAgents: c.subAgents, goal, edits, hasMessages,
    workedKey: `${notes}|${lastUser}|${c.run}`,
  };
}

export interface OrbDetailProps {
  conv: ConvId; tab: OrbTab; tabKey: number; rename: boolean; closing: boolean;
  onReopen: () => void; onGone: () => void;
}

export function OrbDetail({ conv, tab, tabKey, rename, closing, onReopen, onGone }: OrbDetailProps) {
  const t = useT();
  const resources = useOC(s => s.coreResources[conv]);
  const history = useOC(s => s.coreHistory[conv]);
  const readOnly = useOC(s => s.source === 'live-core');
  const pinReadOnly = useOC(s => readOnlyThread(s, conv));
  // The reason as a msgid (the selector compares it), translated here.
  const nameReadOnlyMsg = useOC((s): Msg | undefined => {
    if (s.source !== 'live-core') return undefined;
    if (readOnlyThread(s, conv)) return 'Read-only mode';
    if (s.core?.status !== 'connected') return 'Core is disconnected';
    if (s.newChatDraft === conv) return 'Send a message first to create the Core thread';
    if (s.coreWrites[conv]?.renaming) return 'Waiting for Core to confirm the rename';
  });
  const nameReadOnly = nameReadOnlyMsg && t(nameReadOnlyMsg);
  const stopDisabled = useOC(s => blockedStop(s, conv));
  const c = useOC(useShallow(s => viewOf(s.conversations[conv])));
  const layout = useOC(s => s.layout);
  const { w, h } = useViewport();
  const currentMenu = useMemo(() => menuItems(conv, oc(), w, h), [conv, layout, w, h]);
  const menuRef = useRef<ReturnType<typeof menuItems>>([]);
  if (!closing) menuRef.current = currentMenu;
  const menu = menuRef.current;
  // The track and its buttons belong to the opening, including an interrupted return.
  const [{ variant, trackLayout }] = useState(() => ({
    variant: getOrbVariant(), trackLayout: getTrackLayout(),
  }));
  const grouped = trackLayout === 'grouped';
  const [editOpen, setEditOpen] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const focusPicker = useRef(false);
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [frameFailure, setFrameFailure] = useState<{ error: unknown } | null>(null);
  if (frameFailure) throw frameFailure.error;
  const rootRef = useRef<HTMLDivElement>(null);
  const endNameEdit = useRef<() => void>(null);
  const [place] = useState(() => stagePlace(conv));
  const stageX = place.x;
  // The backdrop fills the overlay host, which reaches the window's right edge; w is the window's width now.
  const catchClip = captionClip(place.host.left, place.host.top, w - place.host.left, w);
  // Rest: our header, measured; the geometry's numbers if it is not on screen.
  const [rest0] = useState<StageGeo['rest']>(() => measureRest(conv, stageX) ?? (place.col ? {
    cx: place.col.orb.cx - stageX, top: place.col.orb.cy - place.col.orb.d / 2, d: place.col.orb.d,
    isl: place.col.orb.cx - stageX, capW: 188 } : { cx: 311.5, top: 52, d: 56, isl: 311, capW: 188 }));
  const g = place.geo;
  const llDir = (x: number, y: number) => lightAngle(x, y, g.ll.cx, g.ll.cy);
  const openDir = llDir(stageX + 170, 115), restDir = llDir(stageX + rest0.cx, rest0.top + rest0.d / 2);

  // Sub-agents keep their slot for the whole session (a finished one never jumps): running first, then the latest.
  const slots = useRef<string[]>([]);
  const frozen = useRef(new Map<string, number>());
  const subs: SubSlot[] = useMemo(() => {
    const list = c?.subAgents ?? [];
    const ids = new Set(list.map(a => a.id));
    const keep = slots.current.filter(id => ids.has(id));
    const live = (a: { run: string }) => a.run === 'running' || a.run === 'waiting';
    const fresh = [...list.filter(live), ...list.filter(a => !live(a)).reverse()]
      .map(a => a.id).filter(id => !keep.includes(id));
    while (keep.length < BLK_MAX && fresh.length) keep.push(fresh.shift()!);
    slots.current = keep;
    return keep.map(id => {
      const a = list.find(x => x.id === id)!, st = RUN_ST(a.run);
      if (st !== 'run' && !frozen.current.has(id)) frozen.current.set(id, Date.now());
      if (st === 'run') frozen.current.delete(id);
      const lines = a.lines?.map(line => line.trim()).filter(Boolean);
      return { id, title: a.title, st, lines: lines?.length ? lines : [a.title], startedAt: a.startedAt,
        frozenAt: frozen.current.get(id) };
    });
  }, [c?.subAgents]);
  const full = () => oc().conversations[conv];
  const deck = useMemo(() => (full() ? deckOf(full()!) : []), [c?.edits]);
  // eslint-disable-line react-hooks/exhaustive-deps
  const worked = useMemo(() => (full() ? workedOf(full()!) : () => 0), [c?.workedKey]);
  // eslint-disable-line react-hooks/exhaustive-deps

  const body = useOC(s => orbBody(s, conv)) as PlanetBody;
  const pl = BODY_CHOICES.findIndex(b => b.id === body);
  const col = colourIndex(c?.color ?? '');
  const notify: NotifyLevel = c?.notify ?? 'all';
  const nt = Math.max(0, NOTIFY_CHOICES.findIndex(n => n.id === notify));
  const ctx = (c?.contextUsed ?? 0) * 100;
  const contextUnknown = c?.contextKnown === false;
  const contextPending = contextUnknown && !!window.ocCore?.rolloutUsage && !c.rolloutUsageMissing &&
    (!history?.error || history.ready);
  // W6-05: an unknown (or still loading) context or resource count draws no text (was "Unknown", "…", "—"); the
  // count's element hides when empty (engine.ts), and why it is unknown stays in the title (contextReason).
  const context = contextUnknown ? '' : `${Math.round(ctx)}%`;
  const contextReason = contextUnknown ? c.rolloutUsageMissing ? t(CONTEXT_MISS[c.rolloutUsageMissing])
    : contextPending ? t('Reading the local rollout for context usage.')
      : history?.error && !history.ready ? t('Core could not load this chat’s history.')
        : history?.loading && !history.ready ? t('The chat’s history is still loading.')
          : t('Core did not provide token usage and a context window for this chat.') : undefined;
  const sampleContent = !readOnly && !!c?.hasMessages;
  const tabIndex = TAB_INDEX[tab] ?? 0;
  const data: OrbData = { pl, col, nt, nPl: BODY_CHOICES.length, nCol: COLOUR_CHOICES.length, subs, ctx,
    deckN: deck.length, sampleContent, worked, variant, menu: menu.map(m => m.id), liveCounts: readOnly ? [
      context,
      resources?.artifacts?.length ?? '', deck.length,
      resources?.background?.length ?? '', resources?.artifacts?.length ?? '',
    ] : undefined };

  const engRef = useRef<OrbEngine | null>(null);
  // Panes are built the first time they show, then kept (the board builds all five up front).
  const seen = useRef(new Set<number>([0]));
  const fanEver = useRef(false);
  const restCapRef = useRef<HTMLDivElement>(null);
  if (!engRef.current) {
    const bar = place.col?.bar ?? g.dockRow;
    // Pin's seat (mock): just left of the Dock's first planet, or of an open Tide capsule.
    const firstX = Math.min(...g.dockOrbs.map(o => o.cx - o.d / 2), g.dockTide ? g.dockTide.x : Infinity);
    const seatOrb = g.dockOrbs[0];
    const geo: StageGeo = {
      rest: rest0, panelBottom: Math.min(728, Math.max(420, bar.y - 12 - place.host.top)), w: STAGE_W, h: place.host.height,
      stageLeft: place.host.left + stageX, hostTop: place.host.top, windowW: window.innerWidth,
      sun: { x: g.ll.cx - stageX, y: g.ll.cy },
      seat: seatOrb
        ? { x: firstX - 22 - stageX, y: seatOrb.cy, d: seatOrb.d }
        : { x: g.dockRow.x + g.dockRow.w - 40 - stageX, y: g.ll.cy, d: 32 },
    };
    engRef.current = new OrbEngine(geo, data, trackLayout,
      { fn: tabIndex, top: deck.length > 7 ? 0 : deck.length - 1, pinned: isDockPinned(conv) });
  }
  const eng = engRef.current;
  eng.setData(data);
  eng.onChange = force;
  const s = eng.state;
  // The wheel over the left rail (W6-10): a native listener, not passive, so the rail can keep the page from
  // scrolling while the pointer is over it (React's onWheel is passive).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      const x = e.clientX - place.host.left - stageX, y = e.clientY - place.host.top;
      if (!eng.wheelRail(x, y, { t: e.timeStamp, dx: e.deltaX, dy: e.deltaY, mode: e.deltaMode },
        place.host.height)) return;
      e.preventDefault();
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [eng, place, stageX]);
  useEffect(() => {
    if (!focusPicker.current || !s.opt) return;
    focusPicker.current = false;
    let frame: number;
    const focus = () => {
      const choice = rootRef.current?.querySelector<HTMLElement>('.live.sel:is([data-pl], [data-cd], [data-nt])')
        ?? rootRef.current?.querySelector<HTMLElement>('.live:is([data-pl], [data-cd], [data-nt])');
      if (choice?.offsetWidth) choice.focus({ preventScroll: true });
      else frame = requestAnimationFrame(focus);
    };
    frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [s.opt]);

  // The body swaps by blur (board glyphTo): the incoming one goes into the hidden layer, the layers trade places.
  const layers = useRef<{ b: [BodyKey, BodyKey | null]; front: 0 | 1 }>({ b: [body, null], front: 0 });
  const L = layers.current;
  if (L.b[L.front] !== body) {
    const back = (1 - L.front) as 0 | 1;
    L.b[back] = body; eng.bodySwap(L.front, back); L.front = back; eng.tilt = 0;
  }

  // Face words (board faceWant), from our catalogues.
  eng.faceWant = (st: OrbState) => {
    const wd = (key: string, big: string, small: string, sw?: string) => ({ key, big, small, word: true, sw });
    const plW = (j: number) => wd('p' + j, t(BODY_CHOICES[j]?.name ?? BODIES[body].name), t('orbface|Planet'));
    const coW = (j: number) => (COLOUR_CHOICES[j]
      ? wd('c' + j, t(COLOUR_CHOICES[j].name), t(COLOUR_CHOICES[j].from), COLOUR_CHOICES[j].hex)
      : wd('c-', (c?.color ?? '').toUpperCase(), t('Colour'), c?.color));
    const ntW = (j: number) => wd('n' + j, t(NOTIFY_CHOICES[j].name), t('Notifications'));
    const miW = (id: string) => {
      const m = menu.find(x => x.id === id);
      return m ? wd('m' + id, faceWord(t, m.big), m.disabledReason ? t('Unavailable') : t(m.small)) : null;
    };
    if (st.tip) {
      const k = st.tip[0], rest = st.tip.slice(1), j = Number(rest);
      if (k === 'p') return plW(j); if (k === 'c') return coW(j); if (k === 'n') return ntW(j);
      if (k === 'm' && menu[j]) return miW(menu[j].id)!;
      const id = eng.beads[j]?.id;
      if (id === 'planet') return plW(pl); if (id === 'colour') return coW(col); if (id === 'notify') return ntW(nt);
      if (id === 'pin') {
        return st.pinned ? wd('pin1', t('dock|Pinned'), t('In the Dock')) : wd('pin0', t('dock|Pin'), t('To the Dock'));
      }
      if (id === 'archive') return wd('arc', t('Archive'), t('This chat'));
      if (id === 'manage') {
        return eng.railSet === 'manage' ? wd('back', t('Back'), t('Main actions'))
          : wd('manage', t('Manage'), t('This chat'));
      }
      if (id === 'more') return wd('more', t('More'), t('Layout'));
      const m = miW(id ?? ''); if (m) return m;
    }
    const oid = st.opt;
    if (oid === 'planet') return plW(pl); if (oid === 'colour') return coW(col); if (oid === 'notify') return ntW(nt);
    if (oid === 'more') return wd('more', t('More'), t('Layout'));
    if (contextUnknown) return { key: 'ctx', big: '', small: '', word: false };
    return { key: 'ctx', big: context, small: t('Context'), word: false };
  };

  // Mount: the stage stands exactly where our header is, takes it over in the same task, then opens.
  useLayoutEffect(() => {
    copyHeaderCap(conv, restCapRef.current);
    rootRef.current?.style.setProperty('--k', String(1 / orbSpeed.v));
    eng.root = rootRef.current; eng.els(); eng.frame(0, 0);
    eng.onRest = () => {
      flushSync(() => onGone());
      release(OWNER, conv, 'header-orb'); release(OWNER, conv, 'title');
    };
    eng.start(error => setFrameFailure({ error }));
    take(OWNER, conv, 'header-orb'); take(OWNER, conv, 'title');
    liveRef.e = eng;
    // Once: under StrictMode this effect runs twice, and a second 'panel' would drop the stagger delays.
    if (eng.state.mode === 'rest' && !closing) eng.setMode('panel', tabIndex);
    return () => {
      eng.stop(); if (liveRef.e === eng) liveRef.e = null;
      release(OWNER, conv, 'header-orb'); release(OWNER, conv, 'title');
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Every commit: find the elements again (lists follow the store) and draw them where they are, before paint; then
  // the frame loop runs again if it was resting (S0102-10: every state change comes through a commit).
  useLayoutEffect(() => { eng.root = rootRef.current; eng.els(); eng.frame(0, 0); eng.wake(); });
  // A language change: the frame above rewrote the face words (faceWant uses this render's t); tick(0) rewrites the
  // rest of the text the frame loop owns (durations, background capsules' words), which it otherwise writes only when
  // its clock ticks.
  const lastT = useRef(t);
  useLayoutEffect(() => {
    if (lastT.current === t) return;
    lastT.current = t;
    if (eng.E) eng.tick(0);
  }, [t, eng]);
  // Another tab asked for while open (the header planet again: Overview).
  const lastTabKey = useRef(tabKey);
  useEffect(() => {
    if (lastTabKey.current === tabKey) return;
    lastTabKey.current = tabKey;
    setEditOpen(false);
    if (!closing && eng.state.mode === 'panel') eng.setMode('panel', tabIndex, { opt: null, tip: '' });
  }, [tabKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Closing: everything goes home (rest follows our header), then the header shows again in the same task.
  const wasClosing = useRef(false);
  useLayoutEffect(() => {
    if (closing) {
      setEditOpen(false);
      endNameEdit.current?.();
      // Follow the same live geometry as the header. Retargeting during column motion keeps the spring's
      // current position and velocity, then hands back to the header at its actual location.
      const capW = measureRest(conv, stageX)?.capW ?? eng.geo.rest.capW;
      eng.measureRest = () => {
        const col = liveColumn(conv);
        if (!col) return null;
        const { cx, cy, d } = col.orb;
        return { cx: cx - stageX, top: cy - d / 2, d: d * headScale(col), isl: cx - stageX, capW };
      };
      copyHeaderCap(conv, restCapRef.current);
      wasClosing.current = true; eng.closing = true; eng.restSent = false;
      if (eng.state.arch) eng.setState({ arch: false });
      if (eng.state.mode !== 'rest') eng.setMode('rest', 0);
    } else if (wasClosing.current) {
      // Opened again on its way home: it turns round.
      wasClosing.current = false; eng.closing = false; eng.restSent = false;
      eng.setMode('panel', tabIndex);
    }
  }, [closing]); // eslint-disable-line react-hooks/exhaustive-deps
  const requestClose = () => {
    setEditOpen(false);
    endNameEdit.current?.();
    if (eng.state.mode !== 'rest') eng.setMode('rest', 0);
    if (oc().overlay.kind === 'customize') oc().closeOverlay();
  };
  const closePicker = () => {
    eng.setOpt(null);
    if (grouped) pencil.current?.focus({ preventScroll: true });
  };
  const closeAll = () => {
    if (editOpen) {
      setEditOpen(false);
      pencil.current?.focus({ preventScroll: true });
      return;
    }
    if (!eng.state.opt && eng.state.pin < 0) { requestClose(); return; }
    endNameEdit.current?.();
    if (eng.state.opt) closePicker();
    else eng.setState({ pin: -1 });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || oc().overlay.kind !== 'customize' || closing) return;
      if (document.activeElement === eng.E?.name) return;
      e.preventDefault(); e.stopPropagation();
      // The manage set goes back to the main buttons first (board 6: ≡ is Back there).
      if (eng.railSet === 'manage' && !eng.state.opt && !editOpen) {
        eng.toggleRailSet();
        rootRef.current?.querySelector<HTMLElement>('[data-management="trigger"]')?.focus({ preventScroll: true });
        return;
      }
      closeAll();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  // Archived: the capsule waits with Undo; a press anywhere else puts it back and closes.
  useEffect(() => {
    if (!s.arch || closing) return;
    const down = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('.ic-arch')) return;
      e.preventDefault(); e.stopImmediatePropagation();
      swallowRestOfPress();
      requestClose();
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [s.arch, closing]); // eslint-disable-line react-hooks/exhaustive-deps

  const panel = s.mode === 'panel';
  if (panel) seen.current.add(s.fn);
  useSoftBehind(conv, stageX, rest0.cx, s.arch ? 'out' : panel ? 'soft' : '');

  if (!c) return null;
  const hex = c.color;
  const lit = litOf(c.contextUsed), phase = c.phase;
  const on = (b: boolean) => (b ? 'on' : '');
  const tf = (b: boolean) => (b ? 'true' : 'false');
  const ackd = (k: string, a: string, b: string) => (s.acks[k] ? b : a);
  const tipOn = (t: string) => () => { if (eng.state.tip !== t) eng.setState({ tip: t }); };
  const tipOff = (t: string) => () => { if (eng.state.tip === t) eng.setState({ tip: '' }); };
  const pick = (patch: Partial<Conversation>) => oc().patchConversation(conv, patch);
  // W5-28: an orb detail pick keeps the new identity. Drawer r2 owns explicit locks.
  const pickPlanet = (j: number) => {
    const id = BODY_CHOICES[j].id;
    if (allocatePlanet(conv, id)) pick({ body: id, color: colourOfBody(id) });
  };
  const pickColour = (j: number) => pick({ color: COLOUR_CHOICES[j].hex });
  const pickNotify = (j: number) => pick({ notify: NOTIFY_CHOICES[j].id });
  const menuGo = (id: MenuId) => { if (menu.some(m => m.id === id && !m.disabledReason)) closeThen(id, conv); };
  // The store's reason is English (tr: its Chinese when it is a known msgid).
  const menuTitle = (m: (typeof menu)[number]) => (m.disabledReason ? tr(m.disabledReason) : m.hint && t(m.hint));
  const togglePin = (i: number) => eng.setState({ pin: eng.state.pin === i ? -1 : i });
  const fanLive = (id: PickerId) => (panel && s.opt === id ? 'live' : '');

  // Library: every cover's place comes from the filter and the chosen cover; CSS carries it there.
  const V = WALL;
  const vis = COV.map((cv, i) => (s.cf === 'all' || cv.k === s.cf ? i : -1)).filter(i => i >= 0);
  const cur = s.cov >= 0 && vis.indexOf(s.cov) >= 0 ? s.cov : -1, restCov = vis.filter(i => i !== cur);
  const rowsW = Math.ceil(vis.length / 3), rowsT = Math.ceil(restCov.length / 2);
  const ambI = s.ambH >= 0 ? s.ambH : cur;
  if (ambI >= 0) lastAmb.current = COV[ambI].amb;
  const lib = panel && s.fn === 1;
  // Files: order never changes. Cards behind the chosen one fan up, cards in front slide down.
  const nDeck = deck.length, t0 = Math.max(0, Math.min(s.top, nDeck - 1));
  const deckH = FAN.top + (nDeck - 1) * FAN.pitch + 266 + 12;
  // The trailing fan shows headers. Include their full height and rotation in the scroll extent.
  const deckTail = t0 < nDeck - 1 ? 22 : 0;
  // Background
  const Lc = eng.capLayout(s), bgOn = panel && s.fn === 3, finN = Lc.fin.length;
  const nRun = subs.filter(u => u.st === 'run').length;
  const k = panel ? eng.hotK(s) : -1;
  const ctxN = Math.round(ctx);
  const stateLabel = c.run === 'running'
    ? nRun ? plural(nRun, 'Running · 1 sub-agent', 'Running · {n} sub-agents') : t('Running')
    : RUN_LABEL[c.run] ? t(RUN_LABEL[c.run]) : c.run;
  const compactNote = readOnly ? (contextPending ? t('Reading context usage…') : contextUnknown
    ? '' : t('Context {pct} used.', { pct: context }))
    : s.compacted ? t('Compacted just now, {from}% to {to}%. Auto at 85%.', s.compacted)
    : t('Context {n}% used. Auto at 85%.', { n: ctxN });
  const running = c.run === 'running';
  const rootCls = `${panel ? 'pn-open ' : ''}${s.arch ? 'ic-archived ' : ''}${s.settled ? 'pq-settled' : ''}`;
  // The fan's bodies paint once the stage has landed (or the fan opens first): never in the opening's first frames.
  if (s.settled || s.opt === 'planet') fanEver.current = true;
  const fanBodies = fanEver.current;
  const bodyCanvas = (b: BodyKey | null, size: number, dir: number, pixelScale?: number) =>
    (b ? <OrbBody body={b} size={size} lit={lit} dir={dir} st={phase} pixelScale={pixelScale} /> : null);
  const beadBtn = (i: number, label: string, cls: string, click: (e: MouseEvent<HTMLButtonElement>) => void,
    inner: ReactNode, extra?: BeadExtra) => (
    <button key={eng.beads[i].id} type="button" className={`pq-bead ${cls} ${panel ? 'live' : ''}`} data-bead={i}
      aria-label={label}
      onPointerDown={e => { if (grouped && e.button === 0) e.currentTarget.setPointerCapture(e.pointerId); }}
      onClick={click} onMouseEnter={tipOn('b' + i)} onMouseLeave={tipOff('b' + i)}
      onFocus={() => eng.revealBead(i)} {...extra}>
      <span className="pq-bb" /><span className="pq-bi" data-bi={i}>{inner}</span>
    </button>
  );

  return (
    <div ref={rootRef} className={`oc-od ${rootCls}${closing ? ' closing' : ''}`} data-orb-detail={conv}
      data-variant={variant} data-track-layout={trackLayout}
      style={{ '--id': hex, '--pane-max': `${eng.PANEL.bottom - eng.infoTop}px` } as CSSProperties} role="dialog"
      aria-label={t('{title}: orb detail', { title: titleText(c.title, t) })}
      onClickCapture={e => {
        if (!editOpen || !(e.target instanceof Element) || e.target.closest('[data-orb-edit], .ic-rename, .pn-catch')) return;
        e.stopPropagation();
        setEditOpen(false);
        pencil.current?.focus({ preventScroll: true });
      }}
      onPointerMove={e => {
        if (!panel || !(e.target instanceof Element) || e.pointerType === 'touch') return;
        eng.hoverSub(subHitIndex(e.target), { x: e.clientX, y: e.clientY, time: e.timeStamp });
      }}
      onPointerLeave={() => { eng.hoverSub(-1); }}>
      {/* S0402-03: on Windows the backdrop leaves the caption buttons' corner out (layout/caption.ts). */}
      <button type="button" className={`pn-catch ${on(panel)}`} aria-label={t('Close')}
        style={catchClip ? { clipPath: catchClip } : undefined} onClick={requestClose} />
      <div className="oc-od-stage" style={{ left: stageX, width: STAGE_W, height: place.host.height }}>
        <div className={`po-amb ${on(lib && ambI >= 0)}`} style={{ backgroundColor: lastAmb.current }} />
        <div className={`po-peek ${on(bgOn && !s.fan && finN >= 2)}`}
          style={{ left: 88, top: Lc.stackY + 7, width: 447, background: '#2d2f2d' }} />
        <div className={`po-peek ${on(bgOn && !s.fan && finN >= 3)}`}
          style={{ left: 100, top: Lc.stackY + 14, width: 423, background: '#272927' }} />

        {/* All glass that fuses: the capsule, five chips, four extra capsules, a sub-agent's grown block. */}
        <svg className="po-defs" aria-hidden="true">
          <filter id="oc-od-goo" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceGraphic" stdDeviation="5" />
            <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9" />
          </filter>
        </svg>
        <div className="po-goo" data-goo="1">
          <div className="po-gs" data-gs="isl" />
          {FN.map((_, i) => <div key={i} className="po-gs" data-gs={'c' + i} />)}
          {[0, 1, 2, 3].map(j => <div key={j} className="po-gs" data-gs={'x' + j} />)}
          {[0, 1, 2].map(j => <div key={j} className="po-gs" data-gs={'b' + j} />)}
        </div>
        <div className="po-real oy-glass" data-real="1" />

        {/* What each swollen chip holds. The clip follows that chip's glass. */}
        <div className="po-clip" data-clip="1">
          {/* Overview: the planet above is the panel's first half */}
          <div className={`po-pane ${on(panel && s.fn === 0)}`} data-pane="0">
            <div className="po-ov">
              {c.goal ? <>
                <div className="oy-note" style={{ marginBottom: 3 }}>{t('Goal')}</div>
                <div className="po-goal">{c.goal}</div>
              </> : !c.hasMessages && !history?.error && <OrbEmpty icon={FN[0].icon} text={history?.loading && !history.ready
                ? t('Loading messages…') : t('No messages in this chat yet')} />}
              {/* W6-05 (S0102-04-03, main 12-01): a failed read draws nothing here, never a fallback label. */}
              <div className="po-stats">
                <div className="po-stat"><span className="oy-note">{t('State')}</span>{stateLabel}</div>
                <div
                  className="po-stat"><span className="oy-note">{t('Model')}</span>
                  {`${c.model.name} · ${effortText(c.model.effort)}`}</div>
                <div className="po-stat"><span className="oy-note">{t('orbstat|Worked')}</span><span data-el="w" /></div>
              </div>
              <div className="po-cmp">
                <span className="pn-grow" title={contextReason}>{compactNote}</span>
                <button type="button" className="oy-btn" disabled={readOnly || (ctxN < 10 && !s.compacted)} onClick={() => {
                  if (s.compacted) return;
                  const from = ctxN; inject('compaction', conv);
                  const to = Math.round((oc().conversations[conv]?.contextUsed ?? 0) * 100);
                  eng.setState({ compacted: { from, to } });
                }}>{s.compacted ? t('Compacted') : t('Compact')}</button>
              </div>
              <div className="po-qa">
                <button type="button" className="oy-btn" disabled={readOnly} onClick={() => eng.ack('fork')}>
                  <Ico d="M4 2v2.5a3 3 0 0 0 3 3 3 3 0 0 0 3-3V2M7 7.5V12" />{ackd('fork', t('Fork'), t('Forked'))}
                </button>
                <button type="button" className="oy-btn" disabled={readOnly} onClick={() => eng.ack('export')}>
                  <Ico d="M7 8.5V2M4.6 4.2 7 1.8l2.4 2.4M2.2 8v3.6h9.6V8" />{ackd('export', t('Export'), t('Exported'))}
                </button>
                <button type="button" className="oy-btn" disabled={stopDisabled || !running} onClick={e => {
                  if (!readOnly) oc().stopRun(conv);
                  else if (e.isTrusted) oc().coreActions?.stop(conv);
                }}>
                  <Ico d="M4.2 4.2h5.6v5.6H4.2z" />{t('Stop')}
                </button>
              </div>
              {variant === 'B' && (
                <div className="po-qa od-menu-row" role="group" aria-label={t('Layout')}>
                  {menu.map((m, j) => (
                    <button key={m.id} type="button" className="oy-btn" data-menu-item={m.id}
                      title={menuTitle(m)} disabled={!!m.disabledReason}
                      onClick={() => menuGo(m.id)} onMouseEnter={tipOn('m' + j)}
                      onMouseLeave={tipOff('m' + j)}><Ico d={m.icon} />{t(m.label)}</button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Library: an album wall of C 0.2 covers */}
          <div className={`po-pane po-lib ${on(lib)}`} data-pane="1"
            style={sampleContent ? { height: cur >= 0 ? V.tileTop + rowsT * V.tileY + 12 : V.top + Math.max(rowsW, 1) * V.pitchY + 6 } : undefined}>
            {readOnly && seen.current.has(1) && <CoreArtifacts conv={conv} artifacts={resources?.artifacts} loaded={!!resources} icon={FN[1].icon} />}
            {!readOnly && !sampleContent && <OrbEmpty icon={FN[1].icon} text={t('No artifacts in this chat yet')} />}
            {sampleContent && seen.current.has(1) && <>
            <div className="po-fil">
              {FILT.map(f => (
                <button key={f[0]} type="button" className={`po-word ${on(s.cf === f[0])}`}
                  aria-pressed={tf(s.cf === f[0])}
                  onClick={() => eng.setState({ cf: f[0], cov: -1 })}>{t(f[1])}</button>
              ))}
            </div>
            <div className="po-wall">
              {COV.map((cv, i) => {
                const slot = vis.indexOf(i), shown = slot >= 0, focus = cur === i, wall = cur < 0;
                let x = (Math.max(slot, 0) % 3) * V.pitchX, y = V.top + Math.floor(Math.max(slot, 0) / 3) * V.pitchY,
                  sc: number, rad: number;
                const nx = x, ny = y + V.labelY;
                const kk = restCov.indexOf(i), tcol = Math.max(kk, 0) % 2, trow = Math.floor(Math.max(kk, 0) / 2);
                const tx = tcol * V.tileX + 44, ty = V.tileTop + trow * V.tileY + 2;
                if (wall) { sc = V.s; rad = V.rad; }
                else if (focus) { x = 0; y = V.top; sc = 1; rad = 14; }
                else { x = tcol * V.tileX; y = V.tileTop + trow * V.tileY; sc = V.tile; rad = 60; }
                return (
                  <span key={cv.name} style={{ display: 'contents' }}>
                    <button type="button" className={`po-cov ${shown ? '' : 'gone'}`} aria-label={cv.name}
                      style={{ left: `${x.toFixed(1)}px`, top: `${y.toFixed(1)}px`, transform: `scale(${sc})`,
                        borderRadius: rad, zIndex: focus ? 2 : 1 }}
                      onClick={() => eng.setState({ cov: focus ? -1 : i })}
                      onMouseEnter={() => eng.setState({ ambH: i })} onMouseLeave={() => eng.setState({ ambH: -1 })}>
                      <span className={`po-cv ${cv.tone ?? ''}`}>
                        {cv.d && <span className={`pn-draw ${cv.d}`}><i /><i /><i /><i /><i /><i /><i /><i /></span>}
                        {cv.sm && <span className="po-cvsm">{cv.sm}</span>}
                        {cv.big && <span className="po-big">{cv.big}</span>}
                        {cv.code && <span className="po-cvcode">{cv.code}</span>}
                        {cv.sm2 && <span className="po-cvsm">{cv.sm2}</span>}
                      </span>
                    </button>
                    <span className={`po-covl ${wall && shown ? '' : 'gone'}`}
                      style={{ left: `${nx.toFixed(1)}px`, top: `${ny.toFixed(1)}px`, width: 144 }}>{cv.name}</span>
                    <span className={`po-covl tile ${!wall && !focus && shown ? '' : 'gone'}`}
                      style={{ left: tx, top: ty, width: 182 }}>{cv.step}</span>
                  </span>
                );
              })}
            </div>
            {COV.map((cv, i) => (
              <div key={cv.name} className={`po-info ${on(cur === i)}`}>
                <div className="oy-note pn-trunc">{cv.name}</div>
                <div className="oy-note pn-trunc">{cv.meta}</div>
                <div className="oy-ly">{cv.ly}</div>
                <div className="po-infob">
                  <button type="button" className="oy-btn pc-small"
                    onClick={() => eng.ack('covo')}>{ackd('covo', t('Open'), t('Opened'))}</button>
                  <button type="button" className="oy-btn pc-small"
                    onClick={() => eng.ack('covc')}>{ackd('covc', t('Copy'), t('Copied'))}</button>
                  <button type="button" className="oy-btn pc-small"
                    onClick={() => eng.setState({ cov: -1 })}>{t('Wall')}</button>
                </div>
              </div>
            ))}
            </>}
          </div>

          {/* Files: a fan of cards */}
          <div className={`po-pane ${on(panel && s.fn === 2)}`} data-pane="2">
            {!nDeck ? <OrbEmpty icon={FN[2].icon} text={history?.loading && !history.ready
              ? t('Loading changes…') : history?.error && !history.ready ? t('Changes unavailable')
                : history?.hasOlder ? t('No changes in loaded history') : t('No changes in this chat yet')} />
              : <div className="po-deck-window">
                <div className="po-deck" style={{ height: deckH + deckTail - 26 }}>
                  {seen.current.has(2) && <>
                  {deck.map((cd, i) => {
                    const dep = t0 - i, y = i <= t0 ? FAN.top + i * FAN.pitch : deckH - 6 - (nDeck - i) * FAN.pitch;
                    const depth = Math.max(-6, Math.min(6, dep));
                    const rot = depth > 0 ? FAN.back * depth : -FAN.front * depth, gg = 60 + Math.min(i, 6) * 3,
                      changed = !!cd.lines?.length;
                    return (
                      <div key={cd.dir + cd.name} className={`po-card ${i === t0 ? 'top' : ''}`}
                        style={{ top: y - 14, transform: `translateX(${depth > 0 ? -depth * 2 : 0}px) rotate(${rot.toFixed(2)}deg)`,
                          background: `rgb(${gg},${gg + 2},${gg})`, zIndex: i,
                          '--d': `${Math.abs(depth) * 14}ms` } as CSSProperties}>
                        <button type="button" className="po-chead" aria-pressed={tf(i === t0)}
                          onClick={() => eng.setState({ top: i })}>
                          <span className="po-cname"><span className="pc-dir">{cd.dir}</span>{cd.name}</span>
                          {changed && (
                            <span className="po-cnum">
                              <span className="plus">+{cd.add ?? 0}</span> <span className="minus">−{cd.del ?? 0}</span>
                            </span>
                          )}
                        </button>
                        <div className="po-cbody">
                          {changed && (
                            <div className="po-cdiff">{cd.lines!.map((l, j) => <span key={j} className={l.c}>{l.t}</span>)}
                            </div>
                          )}
                          {!changed && <div className="po-cex">{t('Diff unavailable')}</div>}
                          <div className="po-cfoot">
                            <span>{t('Changed in this conversation')}</span>
                            <button type="button" className="oy-btn pc-small" disabled={readOnly}
                              onClick={() => eng.ack('card' + i)}>{ackd('card' + i, t('Open'), t('Opened'))}</button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  </>}
                </div>
              </div>}
          </div>

          {/* Outputs: a shelf with large previews */}
          <div className={`po-pane ${on(panel && s.fn === 4)}`} data-pane="4">
            {readOnly && seen.current.has(4) && <CoreArtifacts conv={conv} artifacts={resources?.artifacts}
              loaded={!!resources} icon={FN[4].icon} />}
            {!readOnly && !sampleContent && <OrbEmpty icon={FN[4].icon} text={t('No outputs in this chat yet')} />}
            {sampleContent && seen.current.has(4) && <div className="po-shelfw">
              <div className="po-shelf-window"><div className="po-track"
                style={{ transform: `translateX(${(491 / 2 - (s.shelf * 232 + 108)).toFixed(1)}px)` }}>
                {SHELF.map((o, i) => (
                  <button key={o.name} type="button" className={`po-sc ${on(s.shelf === i)}`} aria-label={o.name}
                    onClick={() => eng.setState({ shelf: i })}>
                    <span className={`po-scb ${o.tone ?? ''}${o.d ? ' flush' : ''}`}>
                      {o.d && <span className={`pn-draw ${o.d}`}><i /><i /><i /><i /><i /><i /><i /><i /></span>}
                      {o.t && <span className="po-sct">{tr(o.t)}</span>}
                      {o.p && <span className="po-scp">{o.p}</span>}
                      {o.lines && (
                        <span className="po-scd">{o.lines.map((l, j) => <span key={j} className={l.c}>{l.t}</span>)}
                        </span>
                      )}
                      {o.l && <span className="po-scly">{o.l}</span>}
                    </span>
                  </button>
                ))}
              </div></div>
              <div className="po-shline" />
              <button type="button" className="pn-iconbtn po-arrow" style={{ left: 16 }} aria-label={t('Previous')}
                onClick={() => eng.setState({ shelf: (s.shelf + SHELF.length - 1) % SHELF.length })}>
                <Ico d="M8.5 3 4.5 7l4 4" w={1.5} />
              </button>
              <button type="button" className="pn-iconbtn po-arrow" style={{ right: 16 }} aria-label={t('Next')}
                onClick={() => eng.setState({ shelf: (s.shelf + 1) % SHELF.length })}>
                <Ico d="M5.5 3l4 4-4 4" w={1.5} />
              </button>
              {SHELF.map((o, i) => (
                <div key={o.name} className={`po-capt ${on(s.shelf === i)}`}>
                  <div><div className="pc-ftt">{o.name}</div><div className="pc-ftm">{o.meta}</div></div>
                  <div className="po-infob">
                    <button type="button" className="oy-btn"
                      onClick={() => eng.ack('out' + i)}>{ackd('out' + i, t('Open'), t('Opened'))}</button>
                    <button type="button" className="oy-btn"
                      onClick={() => eng.ack('cp' + i)}>{ackd('cp' + i, t('Copy'), t('Copied'))}</button>
                  </div>
                </div>
              ))}
            </div>}
          </div>

          {!sampleContent && <div className={`po-pane ${on(bgOn)}`} data-pane="3"
            style={{ '--od-background-limit': 'var(--pane-max)' } as CSSProperties}>
            {readOnly ? seen.current.has(3) && <CoreBackground rows={resources?.background} loaded={!!resources} />
              : <OrbEmpty icon={FN[3].icon} text={t('No background activity in this chat yet')} />}
          </div>}
        </div>

        {/* Background: capsules. Each one's glass is in the goo layer; this is its progress and words. */}
        <div className={`po-bgn ${on(bgOn && finN > 0)}`} style={{ top: Lc.noteY }}>
          <span>{t('Stopped and finished · {n}', { n: finN })}</span>
          <button type="button" className="po-word" style={{ fontSize: 11 }}
            onClick={() => eng.setState({ fan: !s.fan })}>{s.fan ? t('Stack') : t('Show all')}</button>
        </div>
        {sampleContent && seen.current.has(3) && TASKS.map((task, j) => {
          const run = eng.taskRun(task, s), stopped = !!s.bgStop[task.id] || (!run && !!task.restart),
            under = !run && !s.fan && Lc.fin.indexOf(task) > 0;
          return (
            <div key={task.id} className={`po-capel ${on(bgOn)}${under ? ' under' : ''}${run ? '' : ' small'}`}
              data-capel={j}>
              <span className="po-capfill" data-capfill={j} />
              <button type="button" className="po-capmain" aria-expanded={tf(s.bgExp === task.id)}
                onClick={() => (run ? eng.setState({ bgExp: s.bgExp === task.id ? -1 : task.id })
                  : eng.setState({ fan: !s.fan }))}>
                <span className="po-capc">{task.cmd}</span><span className="po-capm" data-capm={j} />
              </button>
              <div className="po-caplog">{task.log}</div>
              <button type="button" className="pn-iconbtn po-capr"
                aria-label={run ? t('Stop') : stopped ? t('Restart') : t('Copy log')} onClick={() => {
                if (run) {
                  const re = s.bgRe[task.id]; eng.frozen['b' + task.id] = (re ? 0 : task.base) + eng.clock - (re || 0);
                  eng.setState({ bgStop: { ...s.bgStop, [task.id]: 1 }, bgExp: s.bgExp === task.id ? -1 : s.bgExp });
                } else if (stopped) {
                  const m = { ...s.bgStop }; delete m[task.id]; eng.prog[task.id] = 0; delete eng.frozen['b' + task.id];
                  eng.setState({ bgStop: m, bgRe: { ...s.bgRe, [task.id]: eng.clock || 0.001 } });
                } else eng.ack('bg' + task.id);
              }}>
                <Ico w={1.4}
                  d={run ? 'M4.3 4.3h5.4v5.4H4.3z' : stopped ? 'M3 7a4 4 0 1 0 1.3-3M3 2.4V5h2.6'
                    : s.acks['bg' + task.id] ? 'M3 7.5l2.5 2.5L11 4' : 'M5 5h6.5v7H5zM3 9V2h6'} />
              </button>
            </div>
          );
        })}

        {/* Five chips: labels and clicks; their glass is in the goo layer */}
        {FN.map((f, i) => (
          <button key={f.id} type="button" data-chip={i} aria-label={t(f.label)} data-tab={f.id}
            className={`po-chip ${panel ? (i === s.fn ? 'act' : 'tuck') : 'rest'} `
              + `${s.hot === i || (panel && i === 0 && s.fn !== 0) ? 'hot' : ''} ${i === 0 ? 'pq-lab' : ''}`}
            style={{ '--d': `${160 + i * 30}ms` } as CSSProperties}
            onClick={() => eng.setMode('panel', i, { hot: -1 })} onMouseEnter={() => eng.setState({ hot: i })}
            onMouseLeave={() => eng.setState({ hot: -1 })}>
            <span className="po-chipin"><Ico d={f.icon} />
              <span className="po-lb">
                <span>{t(f.label)}</span><span className="po-cnt" data-cnt={i} />
                {i === 3 && Lc.run.length > 0 && <span className="pn-live" />}
              </span>
            </span>
          </button>
        ))}

        {/* The left rail runs behind the name capsule's and the info panel's glass (W6-11): where it would meet them it
            fades out (the gradient's y1 / y2 come from the frame loop, railFade). The right rail keeps its layer. */}
        <svg className="pq-tracks pq-tracks-left" width="600" height="300" viewBox="0 0 600 300" aria-hidden="true">
          <defs>
            <linearGradient id="oc-od-tlfade" data-tlg="1" gradientUnits="userSpaceOnUse" x1="0" y1="1000" x2="0"
              y2="1001">
              <stop offset="0" style={{ stopColor: 'rgb(var(--oc-ink-rgb))', stopOpacity: 0.3 }} />
              <stop offset="1" style={{ stopColor: 'rgb(var(--oc-ink-rgb))', stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <path className="pq-tl" data-tl="1" pathLength={1} d={eng.railPath()} />
          {variant === 'A' && !grouped && menu.length > 0 && (
            <path className="od-sep" data-sep="1" />
          )}
        </svg>
        {subs.length > 0 && (
          <svg className="pq-tracks" width="600" height="300" viewBox="0 0 600 300" aria-hidden="true">
            <path className="pq-tr" data-tr="1" pathLength={1} d={eng.arc(eng.RT.top, eng.RT.bot)} />
          </svg>
        )}

        {/* Left track: options threaded on one arc. Glass shape and place come from the frame loop. */}
        {eng.beads.map((b, i) => {
          const id = b.id;
          if (id === 'manage') {
            // Board 6: ≡ swaps the buttons on the same arc for the manage set (Pin to Dock, Archive) and back.
            return beadBtn(i, eng.railSet === 'manage' ? t('Back to actions') : t('Manage conversation'), '',
              () => eng.toggleRailSet(),
              <Ico d={ICONS.manage} />, { 'data-management': 'trigger', 'aria-expanded': eng.railSet === 'manage' });
          }
          if (id === 'planet') {
            return beadBtn(i, t('Planet, {name}', { name: t(BODIES[body].name) }), '',
              () => eng.setOpt(s.opt === id ? null : id),
              <span className="od-beadbody">{bodyCanvas(body, 26, openDir, RAIL.zoom)}</span>,
                { 'aria-expanded': tf(s.opt === id) });
          }
          if (id === 'colour') {
            return beadBtn(i, t('Colour, {name}', { name: col >= 0 ? t(COLOUR_CHOICES[col].name) : hex }), 'pq-bcol',
              () => eng.setOpt(s.opt === id ? null : id), null,
              { 'aria-expanded': tf(s.opt === id) });
          }
          if (id === 'notify') {
            return beadBtn(i, t('Notifications, {name}', { name: t(NOTIFY_CHOICES[nt].name) }), '',
              () => eng.setOpt(s.opt === id ? null : id),
              <Ico d={NOTIFY_CHOICES[nt].icon} />, {
              'aria-expanded': tf(s.opt === id),
              onKeyDown: (ev: RKeyboardEvent) => {
                const steps: Record<string, number> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };
                const stp = steps[ev.key];
                if (stp) {
                  ev.preventDefault();
                  if (eng.state.opt !== id) eng.setOpt(id);
                  pickNotify(eng.clamp(nt + stp, 0, NOTIFY_CHOICES.length - 1));
                }
                else if (ev.key === 'Escape' && eng.state.opt === id) { ev.stopPropagation(); closePicker(); }
              },
            });
          }
          if (id === 'pin') {
            return beadBtn(i, s.pinned ? t('Pinned to Dock') : t('Pin to Dock'), on(s.pinned), () => {
              if (pinReadOnly) return;
              const v = !eng.state.pinned; setDockPinned(conv, v);
              eng.setState({ pinned: v });
            }, <Ico d={ICONS.pin} w={1.4} />, { 'aria-pressed': tf(s.pinned), 'data-management': grouped ? id : undefined,
              disabled: pinReadOnly, title: pinReadOnly ? t('Read-only mode') : undefined });
          }
          if (id === 'archive') {
            return beadBtn(i, t('Archive'), '', () => {
              if (readOnly) return;
              endNameEdit.current?.(); eng.setMode('rest', 0, { arch: true });
            }, <Ico d={ICONS.archive} w={1.4} />, { 'data-management': grouped ? id : undefined, disabled: readOnly,
              title: pinReadOnly ? t('Read-only mode')
                : readOnly ? t('Archive is unavailable in live Core') : undefined });
          }
          if (id === 'more') {
            return beadBtn(i, t('More'), '', () => eng.setOpt(s.opt === id ? null : id), <Ico d={ICONS.more} w={2.2} />,
              { 'aria-expanded': tf(s.opt === id) });
          }
          const m = menu.find(x => x.id === id)!;
          return beadBtn(i, t(m.label), '', () => menuGo(m.id), <Ico d={m.icon} />,
            { title: menuTitle(m), 'aria-disabled': m.disabledReason ? true : undefined, 'data-menu-item': m.id });
        })}

        {/* What opens along the track */}
        {BODY_CHOICES.map((p, j) => (
          <button key={p.id} type="button"
            className={`oy-orb pq-pl ${j === pl ? 'sel' : ''} ${fanLive('planet')}`}
            data-pl={j} aria-label={t(p.name)} aria-pressed={tf(j === pl)}
            style={{ width: eng.FANP.d, height: eng.FANP.d, color: j === pl ? hex : BODIES[p.id].hex }}
            onClick={() => { if (j === pl) closePicker(); else pickPlanet(j); }}
            onMouseEnter={tipOn('p' + j)} onMouseLeave={tipOff('p' + j)}>
            <span className="ball" />
            <span className="od-fanbody">{fanBodies ? bodyCanvas(p.id, eng.FANP.d, openDir) : null}</span>
          </button>
        ))}
        {COLOUR_CHOICES.map((cc, j) => (
          <button key={cc.hex} type="button"
            className={`pq-cd ${j === col ? 'sel' : ''} ${fanLive('colour')}`}
            data-cd={j}
            style={{ background: cc.hex, width: eng.FANC.d, height: eng.FANC.d }}
            aria-label={t('{colour}, {body}', { colour: t(cc.name), body: t(cc.from) })}
            aria-pressed={tf(j === col)} onClick={() => { if (j === col) closePicker(); else pickColour(j); }}
            onMouseEnter={tipOn('c' + j)} onMouseLeave={tipOff('c' + j)} />
        ))}
        {NOTIFY_CHOICES.map((n, j) => (
          <button key={n.id} type="button"
            className={`pq-nt ${j === nt ? 'sel' : ''} ${fanLive('notify')}`}
            data-nt={j}
            aria-label={t('Notifications, {name}', { name: t(n.name) })} aria-pressed={tf(j === nt)}
            onClick={() => { if (j === nt) closePicker(); else pickNotify(j); }}
            onMouseEnter={tipOn('n' + j)} onMouseLeave={tipOff('n' + j)}
            onKeyDown={ev => { if (ev.key !== 'Escape') return; ev.stopPropagation(); closePicker(); }}>
            <Ico d={n.icon} />
          </button>
        ))}
        {!grouped && variant === 'C' && menu.map((m, j) => (
          <button key={m.id} type="button" className={`pq-nt od-mi ${fanLive('more')}`} data-mi={j}
            aria-label={t(m.label)} title={menuTitle(m)} data-menu-item={m.id}
            aria-disabled={m.disabledReason ? true : undefined}
            onClick={() => menuGo(m.id)} onMouseEnter={tipOn('m' + j)} onMouseLeave={tipOff('m' + j)}>
            <Ico d={m.icon} />
          </button>
        ))}

        {!subs.length && <div className={`pq-subempty ${on(panel && s.settled)}`}>
          <p className="pq-subempty-row">
            <Ico cls="pn-ico pq-subempty-ico" box="0 -0.5 14 14" w={1.1}
              d="M5.5 9a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM13.5 4a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM5 7.5 9 5.3" />
            <span>{t('No sub-agents in this chat yet')}</span>
          </p>
        </div>}
        {subs.map((u, i) => {
          const n = u.lines.length, d0 = eng.BLKD[i] ?? 600;
          return (
            <div key={u.id} className={`pq-blk ${on(panel)}${k === i ? ' exp' : k >= 0 ? ' cmp' : ''}`} data-blk={i}
              data-sub={u.id} onClick={() => togglePin(i)}>
              <div className="pq-bhead pq-fx" style={{ '--d': `${d0}ms` } as CSSProperties}>
                <span className="pq-bname" title={u.title}>{u.title}</span>
                <span className={`po-sst ${u.st === 'run' ? '' : u.st}`}>
                  {u.st === 'run' ? t('Running') : u.st === 'done' ? t('Finished') : t('Stopped')}
                </span>
                <span className="pq-btime" data-el={i} />
                {u.st === 'run' && !readOnly && (
                  <button type="button" className="oy-btn pc-small pq-bstop"
                    onClick={ev => { ev.stopPropagation(); stopSub(conv, u.id); }}>{t('Stop')}</button>
                )}
              </div>
              <div className="pq-hist" data-hist={i}><div className="pq-lines" data-lines={i}>
                {u.lines.map((line, j) => {
                  const goal = j === 0 && n > 1;
                  return (
                    <div key={j}
                      className={`pq-ln pq-fx ${j === n - 1 ? 'now' : ''}${goal ? ' goal' : ''}`
                        + `${eng.fresh[i] === j ? ' pq-new' : ''}`}
                      style={{ '--d': `${d0 + 50 + Math.max(0, 2 - (n - 1 - j)) * 55}ms` } as CSSProperties}>
                      {goal && <div className="oy-note">{t('Goal')}</div>}
                      <div>{line === STOPPED_BY_YOU ? t(STOPPED_BY_YOU) : line}</div>
                    </div>
                  );
                })}
              </div></div>
            </div>
          );
        })}
        {/* Satellites: 12 pt on the orbit, 20 pt on the track */}
        {subs.map((u, i) => (
          <button key={u.id} type="button"
            className={`po-sat pq-sat ${panel ? 'live ' : ''}${u.st === 'run' ? '' : u.st}`} data-sat={i}
            aria-label={u.title} aria-pressed={tf(s.pin === i)} onClick={() => togglePin(i)}>
            <span className="po-disc" />
            <span className="po-globe"><span className="po-gtide" data-stide={i} /><span className="pq-smark" /></span>
          </button>
        ))}

        {/* The island and the planet, always attached. The name is edited in place. */}
        <div className={`po-title${editOpen ? ' ic-menu-open' : ''}`} data-title="1">
          <div className="od-restcap" data-restcap="1" ref={restCapRef} aria-hidden="true" />
          <div className={`pn-cap ${s.arch ? 'ic-out' : ''}`} data-row="1">
            <span className="ic-mark">···</span>
            <NameEditor ref={endNameEdit} conv={conv} title={c.title} eng={eng} active={panel && !closing}
              requested={rename} nameReadOnly={nameReadOnly} pencil={pencil} grouped={grouped} editOpen={editOpen && panel && !closing}
              setEditOpen={setEditOpen} onPicker={(id, keyboard) => {
                focusPicker.current = keyboard;
                eng.setOpt(id);
              }} />
          </div>
          <button type="button" className="ic-capbtn" aria-label={t('Open this chat')} aria-expanded={tf(panel)}
            onClick={() => eng.setMode('panel', 0)} />
          <div className="ic-arch">
            <span>{t('Archived')}</span>
            <button type="button" className="ic-undo" onClick={() => requestClose()}>{t('Undo')}</button>
          </div>
        </div>
        <div className="oy-orb pn-orb" data-orb="1">
          <span className="ball od-ball" />
          {/* Both resolutions fill the same box as the glass. The smaller backing store matches the header. */}
          <span className="od-small" data-small="1">
            <BodyCanvas body={body} size={eng.OPEN.d} pixelScale={HEADER_ORB_SIZE / eng.OPEN.d}
              planet={planetDiameter(HEADER_ORB_SIZE) / HEADER_ORB_SIZE} lit={lit} dir={restDir} st={phase} />
          </span>
          <span className="od-large" data-large="1">
            <span className="od-gl" data-gl="0">{bodyCanvas(L.b[0], eng.OPEN.d, openDir)}</span>
            <span className="od-gl" data-gl="1">{bodyCanvas(L.b[1], eng.OPEN.d, openDir)}</span>
          </span>
          <span className="od-rim" />
          <span className="po-pct" data-pct="1" />
          <span className="po-pctl" data-pctl="1">{t('Context')}</span>
        </div>
        <button type="button" className="pq-orbbtn" data-obtn="1"
          aria-label={!panel ? t('Open this chat') : s.fn !== 0 ? t('Back to Overview') : t('Close')}
          title={panel ? contextReason : undefined} aria-description={panel ? contextReason : undefined}
          onClick={() => {
            if (closing) onReopen();
            else if (!panel) { if (!s.arch) eng.setMode('panel', 0); }
            else if (s.opt) closePicker();
            else if (s.fn !== 0) eng.setMode('panel', 0);
            else requestClose();
          }} />
        <span className="ic-meas" data-meas="1" />
        <div className="oy-orb ic-dock" data-dock="1" style={{ '--d0': `${rest0.d}px` } as CSSProperties}>
          <span className="ball" />{bodyCanvas(body, 32, openDir)}
        </div>
      </div>
    </div>
  );
}

/**
 * At rest the stage's capsule shows what our header's capsule shows (its lead, centred title and chevron, as L1 lays
 * them out), copied from it, so the hand-off in both directions is the same picture; the board's row (mark, name typed
 * in place, pencil) takes over as the planet grows. The copy is inert and carries no part attributes (the takeover
 * hides the original by them).
 */
function copyHeaderCap(conv: ConvId, into: HTMLElement | null) {
  if (!into) return;
  const src = document.querySelector<HTMLElement>(`[data-head-cap="${CSS.escape(conv)}"]:not([data-l4-island])`);
  into.replaceChildren();
  if (!src) return;
  const cap = src.cloneNode(true) as HTMLElement;
  for (const el of [cap, ...cap.querySelectorAll<HTMLElement>('*')]) {
    for (const a of [...el.attributes]) {
      if (a.name.startsWith('data-') || a.name.startsWith('aria-')) el.removeAttribute(a.name);
    }
    if (el instanceof HTMLButtonElement) el.tabIndex = -1;
  }
  const fs = src.style.fontSize;
  cap.removeAttribute('style');
  cap.classList.remove('is-open');
  cap.classList.add('od-restcap-in');
  if (fs) cap.style.fontSize = fs;
  into.appendChild(cap);
}

const lastAmb = { current: '#6d7682' };

function OrbEmpty({ icon, text }: { icon: string; text: string }) {
  return <div className="po-empty"><Ico d={icon} w={0.85} /><span>{text}</span></div>;
}

function CoreArtifacts({ conv, artifacts, loaded, icon }: {
  conv: ConvId; artifacts?: CoreArtifact[]; loaded: boolean; icon: string;
}) {
  const t = useT();
  const [selected, setSelected] = useState<string>();
  if (!artifacts?.length) return <OrbEmpty icon={icon} text={!loaded ? t('Loading artifacts…')
    : !artifacts ? t('Artifacts unavailable') : t('No artifacts in this chat yet')} />;
  return <div className="po-core-list">
    {artifacts.map(a => (
          <div key={a.id}>
            <button type="button" className="oy-btn" aria-expanded={selected === a.id}
              onClick={() => { setSelected(selected === a.id ? undefined : a.id); oc().loadCoreAnnotations?.(conv, a.id); }}>
              {a.name}
            </button>
            {selected === a.id && <div className="oy-note">
              {[a.mimeType, a.bytes == null ? undefined : t('{n} bytes', { n: a.bytes.toLocaleString() })]
                .filter(Boolean).join(' · ')}
              {a.annotations?.map((text, i) => <div key={i}>{text}</div>)}
            </div>}
          </div>
        ))}
  </div>;
}

const BACKGROUND_KIND: Record<CoreBackgroundRow['kind'], Msg> = {
  Job: 'background|Job', Run: 'background|Run', Notification: 'background|Notification',
};
/** A scheduler run's state (Core's enum: Runtime/Core adapters/scheduler/adapter.py); an unknown one as it is. */
const RUN_STATUS: Record<string, Msg> = {
  preparingThread: 'run|Preparing chat', submitting: 'run|Submitting', submissionUnknown: 'run|Submission unknown',
  notSubmitted: 'run|Not submitted', submissionFailed: 'run|Submission failed',
  submissionUnconfirmed: 'run|Submission unconfirmed', inProgress: 'run|In progress', completed: 'run|Completed',
  failed: 'run|Failed', interrupted: 'run|Interrupted',
};
const runStatusText = (status: string, t: T) => (Object.hasOwn(RUN_STATUS, status) ? t(RUN_STATUS[status]) : status);

function CoreBackground({ rows, loaded }: { rows?: CoreBackgroundRow[]; loaded: boolean }) {
  const t = useT();
  if (!rows?.length) return <OrbEmpty icon={FN[3].icon} text={!loaded ? t('Loading background activity…')
    : !rows ? t('Background activity unavailable') : t('No background activity in this chat yet')} />;
  return <div className="po-core-list">
    {rows.map(row => {
      // Core's own words as they are; ours (the kind, Paused, a run's state) in the interface language.
      const detail = row.paused ? t('Paused') : row.status ? runStatusText(row.status, t) : row.detail;
      return <div key={row.id}>
        {row.name ?? t(BACKGROUND_KIND[row.kind])}{detail && <div className="oy-note">{detail}</div>}
      </div>;
    })}
  </div>;
}

function stopSub(conv: ConvId, id: string) {
  const c = oc().conversations[conv];
  if (!c) return;
  const stop = (a: SubAgent): SubAgent =>
    ({ ...a, run: 'cancelled', lines: [...(a.lines ?? [a.title]), STOPPED_BY_YOU] });
  oc().patchConversation(conv, { subAgents: c.subAgents.map(a => (a.id === id ? stop(a) : a)) });
}

/** A menu item: the panel closes, then the item runs (Remove waits until the stage is gone: its planet flies). */
let afterGone: (() => void) | null = null;
export function takeAfterGone() { const f = afterGone; afterGone = null; return f; }
function closeThen(id: MenuId, conv: ConvId) {
  if (oc().overlay.kind === 'customize') oc().closeOverlay();
  if (id === 'remove') { afterGone = () => runMenu(id, conv); return; }
  requestAnimationFrame(() => runMenu(id, conv));
}

/** Edit menu Rename and Dock Rename both focus the same title field. */
function NameEditor({ ref, conv, title, eng, active, requested, nameReadOnly, pencil, grouped, editOpen, setEditOpen, onPicker }: {
  ref: Ref<() => void>; conv: ConvId; title: string; eng: OrbEngine; active: boolean; requested: boolean;
  nameReadOnly?: string;
  pencil: RefObject<HTMLButtonElement | null>; grouped: boolean; editOpen: boolean; setEditOpen: (open: boolean) => void;
  onPicker: (id: PickerId, keyboard: boolean) => void;
}) {
  const t = useT();
  const prev = useRef(title);
  const input = useRef<HTMLInputElement>(null);
  const editing = useRef(false);
  const menu = useRef<HTMLDivElement>(null);
  const trustedEdit = useRef(false);
  const canRename = active && !nameReadOnly;
  const begin = () => {
    if (!canRename) return;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  };
  useEffect(() => {
    if (!canRename || !requested) return;
    const t = window.setTimeout(begin, 520);
    return () => window.clearTimeout(t);
  }, [canRename, requested]);
  useLayoutEffect(() => {
    if (!editOpen) return;
    const root = menu.current;
    if (!root?.contains(document.activeElement)) root?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [editOpen, canRename]);
  useEffect(() => {
    const n = input.current; if (!n || editing.current) return;
    n.value = title; prev.current = title; if (eng.E) eng.measure(title);
  }, [title, eng]);
  const finish = (save: boolean) => {
    const n = input.current;
    if (!n || !editing.current) return;
    editing.current = false;
    const t = (save && n.value.trim()) || prev.current;
    const s = oc();
    const live = s.source === 'live-core';
    n.value = live ? prev.current : t;
    if (t !== prev.current) {
      if (live) {
        if (canRename && trustedEdit.current) s.coreActions?.rename(conv, t);
      } else {
        prev.current = t;
        s.patchConversation(conv, { title: t });
      }
      eng.tilt = 0;
    }
    if (eng.E) eng.measure(n.value);
  };
  useImperativeHandle(ref, () => () => {
    finish(true);
    input.current?.blur();
  });
  return (
    <>
      <input ref={input} className="ic-name" data-name="1" aria-label={t('Chat name')} spellCheck={false}
        defaultValue={title}
        tabIndex={canRename ? 0 : -1}
        readOnly={!canRename && oc().source === 'live-core'}
        onFocus={() => { editing.current = true; trustedEdit.current = false; }}
        onInput={e => { trustedEdit.current ||= e.isTrusted; if (eng.E) eng.measure(e.currentTarget.value); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
          e.preventDefault();
          if (e.key === 'Escape') e.stopPropagation();
          finish(e.key === 'Enter');
          pencil.current?.focus({ preventScroll: true });
        }}
        onBlur={() => finish(true)} />
      {/* Hold the press if the capsule resizes before release. */}
      <button ref={pencil} type="button" className="ic-rename" disabled={!active || (!grouped && !!nameReadOnly)}
        title={grouped ? undefined : nameReadOnly}
        aria-label={grouped ? t('Edit conversation') : t('Rename conversation')}
        aria-haspopup={grouped ? 'menu' : undefined} aria-expanded={grouped ? editOpen : undefined}
        onPointerDown={e => { if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId); }}
        onClick={() => { if (grouped) setEditOpen(!editOpen); else begin(); }}
        onKeyDown={e => { if (grouped && e.key === 'ArrowDown') { e.preventDefault(); setEditOpen(true); } }}>
        <Ico d={ICONS.pencil} />
      </button>
      {editOpen && (
        <div ref={menu} className="ic-edit-menu oy-glass" data-orb-edit role="menu" aria-label={t('Edit conversation')}
          onKeyDown={e => {
            const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index + items.length - 1) % items.length,
              Home: 0, End: items.length - 1 }[e.key];
            if (next !== undefined) { e.preventDefault(); items[next]?.focus(); }
            if (e.key === 'Tab') { e.preventDefault(); setEditOpen(false); pencil.current?.focus({ preventScroll: true }); }
          }}>
          <button type="button" tabIndex={-1} role="menuitem" data-edit-action="rename" aria-label={t('Rename')}
            disabled={!canRename} title={nameReadOnly} aria-description={nameReadOnly}
            onClick={() => { setEditOpen(false); begin(); }}>
            <Ico d={ICONS.pencil} /><span>{t('Rename')}{nameReadOnly && <small>{nameReadOnly}</small>}</span>
          </button>
          {EDIT_PICKERS.map(picker => (
            <button key={picker.id} type="button" tabIndex={-1} role="menuitem" data-edit-action={picker.id}
              onClick={e => { setEditOpen(false); onPicker(picker.id, e.detail === 0); }}>
              <Ico d={picker.icon} /><span>{t(picker.label)}…</span><Ico d="M5.5 3.5 9 7l-3.5 3.5" />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
