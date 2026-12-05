import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { oc, useOC } from '../../store';
import { titleText, useLang, useT } from '../../i18n';
import type { ConvId, TranscriptItem } from '../../store/types';
import { CONTENT } from '../../organic/layout/geometry';
import { columnMotion, liveColumn } from '../../organic/layout/columnMotion';
import { onReset } from '../../debug/api';
import { readIndexPage } from './coreIndex';
import { exchangesOf, mergeExchanges, promptText, stageLead, stagesOf, type Exchange, type IndexTarget } from './model';
import { IndexPage, StageDetail, stageLabel } from './IndexPage';
import { nearestTick, RailInk, RAIL_PAD, RAIL_WIDTH, railStops, TICK_X, zoomed } from './rail';
import { LineArtBar, MiniCard, StageLabels, ownBarTop } from './IndexChrome';
import { IndexCapsule } from './IndexCapsule';
import { cancelIndexSummaries, indexSummaryAllowed, preferIndexStage, stageKey, stageState, stageText, summariseIndex,
  useIndexSummaries } from './summaries';
import { EASE_MORPH, K, band, columns, smooth, spring } from './layout';
import { SwapBox, useSwap } from './swap';
import './longIndex.css';

const DWELL = K.GLANCE_HOLD * 1000;
const ENTRY_INSET = 36;
const TEXT_GAP = 8, TICK_MAX = 28;
/** Board: the open rail's ticks stand at 52 (rail 36 + tick 16); ours are drawn TICK_X into the ribbon. */
const OPEN_LEFT = 52 - TICK_X;
/** Board B card: 40 right of the rail's ticks (card 92, ticks 52), 300 wide, kept 64 from the top and 16 above the bar. */
const CARD_DX = 40, CARD_TOP = 64;
/** Board `labAt` / names: one more name only where there are 16 px for it (pre-7th WebUI port). */
const LABEL_ROOM = 16;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));

interface Geometry { left: number; railInset: number; maxTick: number; entryW: number; top: number; bottom: number; width: number; height: number; barTop: number }
interface Morph { x: number; y: number; w: number; h: number }

export function LongIndex({ conv, items, root, visibleIds, onJump }: {
  conv: ConvId;
  items: TranscriptItem[];
  root: RefObject<HTMLDivElement | null>;
  visibleIds: ReadonlySet<string>;
  onJump: (target: IndexTarget, signal: AbortSignal) => Promise<boolean>;
}) {
  const tx = useT();
  const lang = useLang();
  const name = titleText(useOC(s => s.conversations[conv]?.title ?? ''), tx);
  const color = useOC(s => s.conversations[conv]?.color ?? '#7f9bf5');
  const mode = useOC(s => s.mode);
  const overlay = useOC(s => s.overlay);
  const opening = useOC(s => s.settings.indexOpen);
  const current = useOC(s => (s.layout.full ?? s.layout.columns[0]) === conv && !s.conversations[conv]?.parentId &&
    s.newChatDraft !== conv && !s.dragging);
  const live = useOC(s => s.source === 'live-core');
  const scope = useOC(s => s.coreScope);
  const instance = useOC(s => s.core?.health?.instanceId);
  const connected = useOC(s => s.core?.status === 'connected');
  const reduced = useReducedMotion();
  const [skin, setSkin] = useState<'organic' | 'normie'>();
  const [box, setBox] = useState<Geometry>();
  const [glance, setGlance] = useState(false);
  const [card, setCard] = useState(-1);
  const [selectedId, setSelectedId] = useState('');
  const [edge, setEdge] = useState<{ dir: number; time: number }>();
  const [direction, setDirection] = useState(1);
  const [overRail, setOverRail] = useState(false);
  const [zone, setZone] = useState<'left' | 'right'>('right');
  const [hover, setHover] = useState(-1);
  const [fromY, setFromY] = useState<number | null>(null);
  const [morph, setMorph] = useState<Morph>();
  const [jumpState, setJumpState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [history, setHistory] = useState<{ entries: Exchange[]; cursor?: string; done?: boolean }>({ entries: [] });
  const [requested, setRequested] = useState(false);
  const [pageError, setPageError] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const ribbon = useRef<HTMLDivElement>(null);
  const cardEl = useRef<HTMLDivElement | null>(null);
  const timer = useRef(0);
  const jumpRequest = useRef<AbortController | null>(null);
  const wheel = useRef({ sum: 0, last: -Infinity, input: -Infinity });
  const pointer = useRef({ x: 0, y: 0, velocity: 0, time: 0, slow: 0 });
  const returnFocus = useRef<HTMLElement | null>(null);
  const visited = useRef(false);
  const press = useRef<{ x: number; y: number } | null>(null);
  /** W6-43: a press on the rail (resting or open) and where; its release within 6 px jumps to that tick's turn. */
  const railPress = useRef<{ x: number; y: number; i: number } | null>(null);
  const zoom = useMotionValue(0);
  const center = useMotionValue(0);
  const previewY = useMotionValue(0);
  const slant = useMotionValue(0);
  const cardY = useMotionValue(0);
  const zl = useMotionValue(1);
  const bump = useMotionValue(0);
  const rub = useMotionValue(0);
  const morphK = useMotionValue(1);
  const skewX = useTransform(slant, n => -n);
  const rotate = useTransform(slant, n => n * .25);
  const blur = useTransform(slant, n => (Math.abs(n) > .5 ? `blur(${Math.min(1.2, Math.abs(n) * .06)}px)` : 'none'));
  const tag = useMemo(() => ({ scope, instance }), [scope, instance]);
  // Board expand(): the clip from the card's rect to the window (round 12 -> 14) on the morph's ease.
  const morphRect = useRef<Morph & { W: number; H: number }>({ x: 0, y: 0, w: 0, h: 0, W: 0, H: 0 });
  const clipPath = useTransform(morphK, k => {
    const m = morphRect.current, u = 1 - k;
    return `inset(${(m.y * u).toFixed(1)}px ${((m.W - m.x - m.w) * u).toFixed(1)}px ${((m.H - m.y - m.h) * u).toFixed(1)}px ` +
      `${(m.x * u).toFixed(1)}px round ${(12 * u + 14 * k).toFixed(1)}px)`;
  });

  useEffect(() => {
    const owner = root.current?.closest<HTMLElement>('[data-stage]')?.dataset.stage;
    if (owner === 'organic' || owner === 'normie') setSkin(owner);
  }, [root]);
  // S0201-02 (OC Design 12-02, answer 4): a column that stops being the full one keeps its rail for its first 130 ms,
  // fading out (longIndex.css .is-leaving) at the very start of the switch instead of going with the text.
  const want = !!skin && skin === mode && current;
  const [late, setLate] = useState(false);
  const wanted = useRef(want);
  useLayoutEffect(() => {
    const was = wanted.current;
    wanted.current = want;
    if (want) { setLate(false); return; }
    if (!was) return;
    setLate(true);
    const t = window.setTimeout(() => setLate(false), 130);
    return () => window.clearTimeout(t);
  }, [want]);
  const eligible = want || late;
  const ownsOverlay = overlay.kind === 'longIndex' && overlay.conv === conv;
  const open = eligible && ownsOverlay;
  const free = eligible && overlay.kind === 'none';
  const glancing = free && glance && opening === 'hover';
  const carding = free && card >= 0 && opening === 'mini';
  const peeking = glancing || carding;

  const loaded = useMemo(() => eligible ? exchangesOf(items) : [], [eligible, items]);
  const entries = useMemo(() => live ? mergeExchanges(history.entries, loaded) : loaded, [history.entries, live, loaded]);
  const { stages, stageFor } = useMemo(() => stagesOf(entries, name), [entries, name]);
  // W5-20 / W5-21: each stage's LLM title and summary, and its state for the indicators and the live activity.
  const summarySettings = useOC(s => [s.source, s.coreScope, s.settings.summaryModel, s.settings.summaryEffort,
    s.settings.summarySpeed].join('|'));
  const keys = useMemo(() => eligible ? stages.map(st => stageKey(conv, entries, st)) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conv, eligible, entries, stages, summarySettings]);
  const summaryStore = useIndexSummaries();
  const texts = useMemo(() => keys.map(k => stageText(k)), [keys, summaryStore.revision]);
  const states = useMemo(() => keys.map(k => stageState(k, summaryStore)), [keys, summaryStore]);
  const readyCount = states.filter(st => st === 'ready').length;
  const doneCount = states.filter(st => st === 'ready' || st === 'failed').length;
  const summaryStarted = states.some(Boolean);
  const summaryRunning = states.some(st => st === 'queued' || st === 'writing');
  // The indicators show where summaries can be written (or some already are): a ring that never fills is a fallback.
  const indicators = summaryStarted || (open && indexSummaryAllowed());
  const selected = Math.max(0, entries.findIndex(entry => entry.user.id === selectedId));
  const stage = stageFor[selected] ?? 0;
  const active = stages[stage];
  const length = entries.length;
  const many = stages.length > 1;
  const top = box?.top ?? 112;
  const bottom = box?.bottom ?? 714;
  const stops = useMemo(() => railStops(stageFor, top, bottom, (top + bottom) / 2), [stageFor, top, bottom]);
  const visible = useMemo(() => entries.map(entry => visibleIds.has(entry.user.id) || visibleIds.has(entry.answer?.id ?? '')), [entries, visibleIds]);
  const cols = useMemo(() => columns(box?.width ?? 1296), [box?.width]);
  const rows = useMemo(() => band(box?.height ?? 859, box?.barTop ?? (box?.height ?? 859) - 80), [box?.height, box?.barTop]);
  const pre = open && edge ? stage + edge.dir : -1;

  // The idle rail is a child of the transcript, so the column's own motion moves it in the same frame. The index
  // itself is portalled to the overlay root (rule 6), above everything, the bottom row included (W5-19).
  function geometry(): Geometry | undefined {
    const el = root.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
    const bar = skin === 'organic'
      ? document.querySelector<HTMLElement>(`.oc-stage-organic [data-bar="${CSS.escape(conv)}"]`)
      : document.querySelector<HTMLElement>('.oc-stage-normie [data-normie-composer]');
    const end = Math.min(r.bottom - CONTENT.below, bar?.getBoundingClientRect().top ?? height - 48);
    const side = skin === 'normie' ? document.querySelector('.oc-stage-normie .nm-side')?.getBoundingClientRect().right : undefined;
    // The reading text's left edge (the transcript's content box less its padding; D1's full column centres it).
    const content = el.querySelector<HTMLElement>('.oc-tr-content'), cr = content?.getBoundingClientRect();
    const textLeft = content && cr && cr.width > 0 ? cr.left + (parseFloat(getComputedStyle(content).paddingLeft) || 0) : r.left + 4;
    // What stands to the left: Normie's sidebar, or a column whose box ends before the text (Auto / Focused / Split);
    // and the column's own clip box, which would cut the resting ticks (and their hover) short.
    let leftLimit = side == null ? TEXT_GAP : side + TEXT_GAP;
    const clipLeft = el.closest<HTMLElement>('.oc-col-clip')?.getBoundingClientRect().left;
    if (clipLeft != null) leftLimit = Math.max(leftLimit, clipLeft + 2);
    if (skin === 'organic') {
      for (const col of document.querySelectorAll<HTMLElement>('.oc-stage-organic .oc-col-clip[data-col]')) {
        if (col.dataset.col === conv) continue;
        const c = col.getBoundingClientRect();
        if (c.width > 0 && c.right <= textLeft && Number(getComputedStyle(col).opacity) > 0) leftLimit = Math.max(leftLimit, c.right + TEXT_GAP);
      }
    }
    const tickStart = Math.max(leftLimit, textLeft - TEXT_GAP - TICK_MAX);
    const maxTick = clamp(textLeft - TEXT_GAP - tickStart, 2, TICK_MAX);
    const railInset = r.left - (tickStart - TICK_X);
    const barTop = (skin && ownBarTop(skin, conv)) ?? height - 80;
    // The rail's hover area reaches from its left to the text's 8 px gap (the ticks' whole room).
    return { left: r.left, railInset, maxTick, entryW: TICK_X + maxTick, top: Math.max(0, r.top), bottom: end, width, height, barTop };
  }

  useLayoutEffect(() => {
    if (!eligible || !root.current) return;
    // S0201-02 (W7-08): the rail is placed from where the text and the columns stand at rest. Measured while its column
    // was still moving (a column switching to full mounts its transcript mid-motion: the layer still 1.07x and the
    // neighbour still wide), the rail first showed 17 px right and a little low and jumped a frame later (user rec
    // 01:13.315). While the column moves, a measurement waits for the frame it comes to rest (onFrame below); a rail that
    // already has its place moves with the column meanwhile (it is a child of the transcript).
    let waiting = false;
    // Any column still moving (a neighbour's place is one of the rail's limits, not only its own column's).
    const moving = () => skin === 'organic' && columnMotion.getViews().some(v => liveColumn(v.id)?.moving ?? false);
    const measure = () => {
      if (moving()) { waiting = true; return; }
      waiting = false;
      setBox(geometry());
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root.current);
    const content = root.current.querySelector('.oc-tr-content');
    if (content) observer.observe(content);
    window.addEventListener('resize', measure);
    // The columns move by transform (columnMotion): measure again once a motion has settled (the rail keeps clear of
    // the text and of a neighbouring column where they stand at rest); nothing is read per frame.
    let settle = 0;
    const unbind = columnMotion.onFrame(() => {
      window.clearTimeout(settle);
      if (waiting && !moving()) measure();
      else settle = window.setTimeout(measure, 120);
    });
    measure();
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); unbind(); window.clearTimeout(settle); };
  }, [conv, eligible, root, skin]);

  useEffect(() => {
    setHistory({ entries: [] });
    setRequested(false);
    setPageError(false);
  }, [tag]);
  useEffect(() => {
    if (!live || !connected || !eligible || !requested || history.done || pageError) return;
    let cancelled = false;
    const next = window.setTimeout(() => {
      void readIndexPage(conv, history.cursor).then(page => {
        if (cancelled || scope !== oc().coreScope || instance !== oc().core?.health?.instanceId) return;
        oc().rememberCoreTurns?.(conv, history.cursor, page.turns);
        setHistory(old => ({ entries: [...page.entries, ...old.entries], cursor: page.cursor,
          done: !page.cursor || page.cursor === old.cursor }));
      }).catch(() => { if (!cancelled) setPageError(true); });
    }, 0);
    return () => { cancelled = true; clearTimeout(next); };
  }, [connected, conv, eligible, history, instance, live, pageError, requested, scope, tag]);

  const disarm = () => { window.clearTimeout(timer.current); timer.current = 0; pointer.current.slow = 0; };
  const unpeek = () => { disarm(); setGlance(false); setCard(-1); };
  function dismiss(restore = true) {
    unpeek();
    setMorph(undefined);
    const o = oc().overlay;
    if (o.kind === 'longIndex' && o.conv === conv) oc().closeOverlay();
    if (restore && surface.current?.contains(document.activeElement)) {
      const previous = returnFocus.current;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      else button.current?.focus({ preventScroll: true });
    }
  }
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useLayoutEffect(() => {
    if (!open) return;
    surface.current?.focus({ preventScroll: true });
    return () => {
      unpeek();
      jumpRequest.current?.abort();
      jumpRequest.current = null;
      setJumpState('idle');
      setEdge(undefined);
      setHover(-1);
      setOverRail(false);
      wheel.current = { sum: 0, last: -Infinity, input: -Infinity };
    };
  }, [open]);
  useEffect(() => {
    if (eligible && overlay.kind === 'none') return;
    if (!open) unpeek();
  }, [eligible, overlay.kind, open]);
  const keyList = keys.join('\n');
  // On live Core, only once every page of the history is in: a stage's range is final then, so it is paid once.
  const historyComplete = !live || !!history.done;
  useEffect(() => {
    if (open) return () => cancelIndexSummaries(conv);
  }, [open, conv]);
  useEffect(() => {
    if (!open || !keys.length || !historyComplete) return;
    const order = stages.map((_, i) => i).sort((a, b) => (a === stage ? -1 : b === stage ? 1 : a - b));
    summariseIndex(conv, order.map(i => ({ key: keys[i], number: i + 1, count: stages.length, stage: stages[i],
      exchanges: entries.slice(stages[i].first, stages[i].last + 1) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, keyList, historyComplete]);
  useEffect(() => { if (open && keys[stage]) preferIndexStage(conv, keys[stage]); }, [open, conv, stage, keys]);
  // W5-19: while open, the real bottom row fades out under the index (longIndex.css html[data-li-open]).
  useLayoutEffect(() => {
    if (!open || !skin) return;
    const doc = document.documentElement;
    doc.dataset.liOpen = skin;
    return () => { if (doc.dataset.liOpen === skin) delete doc.dataset.liOpen; };
  }, [open, skin]);
  useEffect(() => {
    if (eligible) return;
    returnFocus.current = null;
    if (ownsOverlay && skin === mode) dismiss(false);
  }, [eligible, ownsOverlay, skin, mode]);
  useEffect(() => {
    if (!eligible) return;
    const reset = onReset(() => { dismissRef.current(false); setSelectedId(''); });
    return () => {
      reset();
      disarm();
      const o = oc().overlay;
      if (o.kind === 'longIndex' && o.conv === conv) oc().closeOverlay();
    };
  }, [conv, eligible]);

  function allowed() {
    const s = oc();
    return eligible && !s.dragging && s.overlay.kind === 'none' &&
      !root.current?.closest('.is-moving') && !document.querySelector('.oc-flight-catch');
  }
  /** Board goStage / sel: a new stage bumps the page (unless quiet: the pointer on the rail, or a jump of the wheel's own). */
  function choose(i: number, quiet = true) {
    if (!entries[i]) return;
    const from = stage, to = stageFor[i] ?? 0;
    const dir = to === from ? (i < selected ? -1 : 1) : to < from ? -1 : 1;
    setDirection(dir);
    setSelectedId(entries[i].user.id);
    setEdge(undefined);
    if (to !== from) {
      setFromY(null);
      if (!quiet && !reduced) { bump.jump(0); animate(bump, 0, { ...spring(K.BUMP), velocity: -140 * dir }); }
    }
  }
  function show(i: number, y: number) {
    if (!allowed() || !entries[i]) return;
    disarm();
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBox(geometry());
    choose(i);
    setFromY(y);
    setRequested(true);
    setGlance(false);
    setCard(-1);
    oc().openOverlay({ kind: 'longIndex', conv });
  }
  /** B: Space grows the index out of the card: the deep backdrop opens from the card's rect (board MORPH 0.46 s). */
  function expand() {
    const i = card, el = cardEl.current?.firstElementChild as HTMLElement | null;
    if (i < 0 || !entries[i]) return false;
    const r = el?.getBoundingClientRect();
    if (r && !reduced) {
      morphRect.current = { x: r.left, y: r.top, w: r.width, h: r.height, W: innerWidth, H: innerHeight };
      setMorph({ x: r.left, y: r.top, w: r.width, h: r.height });
      morphK.jump(0);
      animate(morphK, 1, { duration: K.MORPH, ease: EASE_MORPH, onComplete: () => setMorph(undefined) });
    }
    show(i, r ? r.top + r.height / 2 : pointer.current.y);
    return true;
  }

  function pointInBand(x: number, y: number, left: number) {
    return x >= left && x <= left + RAIL_WIDTH &&
      y >= (stops[0] ?? 0) - RAIL_PAD && y <= (stops.at(-1) ?? 0) + RAIL_PAD;
  }
  function onRail(x: number, y: number) {
    const resting = (root.current?.getBoundingClientRect().left ?? box?.left ?? 0) - (box?.railInset ?? ENTRY_INSET);
    const shown = ribbon.current?.getBoundingClientRect().left ?? resting;
    return pointInBand(x, y, shown) || (!visited.current && pointInBand(x, y, resting));
  }
  const tickAt = (y: number) => nearestTick(stops, y, center.get(), zoom.get());
  /** Board rowAt / labAt: a row owns its whole band (half the 34 gap above and below, caption to answer edge); a name
   *  owns 14 px above and below its line from the rail to ZONE_X. Read from the rows and names on screen. */
  function hit(x: number, y: number): { row: number } | { label: number } | null {
    const ui = surface.current;
    if (!ui) return null;
    if (x >= cols.capX - 10 && x <= cols.ansX + cols.ansW + 10) {
      for (const el of ui.querySelectorAll<HTMLElement>('.oc-li-page:not([inert]) [data-li-row]')) {
        const r = el.getBoundingClientRect();
        if (y >= r.top - K.GAP / 2 && y < r.bottom + K.GAP / 2) return { row: Number(el.dataset.liRow) };
      }
    }
    if (x >= cols.labX - 6 && x <= cols.zoneX) {
      let best: { label: number } | null = null, gap = 14;
      for (const el of ui.querySelectorAll<HTMLElement>('.oc-li-lab[data-li-stage]')) {
        const r = el.getBoundingClientRect(), d = Math.abs(r.top + r.height / 2 - y);
        if (d < gap) { gap = d; best = { label: Number(el.dataset.liStage) }; }
      }
      return best;
    }
    return null;
  }

  function arm(i: number, now: number, velocity: number) {
    window.clearTimeout(timer.current);
    const previous = pointer.current.slow;
    pointer.current.slow = Math.abs(velocity) < K.GLANCE_V ? previous || now : 0;
    const delay = pointer.current.slow ? Math.max(0, DWELL + pointer.current.slow - now)
      : 40 + Math.log(Math.abs(velocity) / K.GLANCE_V) * 1000 / 18 + DWELL;
    // Resolve identity against the latest summary when a page arrived during the dwell.
    const id = entries[i].user.id, y = pointer.current.y;
    timer.current = window.setTimeout(() => activate.current(id, y), delay);
  }
  const activate = useRef((_: string, __: number) => {});
  activate.current = (id, y) => {
    const i = entries.findIndex(entry => entry.user.id === id);
    if (i >= 0) show(i, y);
  };
  const follow = (y: number, first: boolean) => {
    if (first || reduced) { center.jump(y); previewY.jump(y - 34); }
    else { animate(center, y, spring(K.ZOOM_P)); animate(previewY, y - 34, spring(K.ZOOM_P)); }
  };

  function move(e: Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerType' | 'buttons'>) {
    const { clientX: x, clientY: y } = e;
    if (!box || !length || e.pointerType === 'touch') return;
    const now = performance.now(), p = pointer.current;
    const velocity = p.time ? .55 * p.velocity * Math.exp(-.018 * Math.max(0, now - p.time - 40)) +
      .45 * (y - p.y) / Math.max(1000 / 240, now - p.time) * 1000 : 0;
    Object.assign(p, { x, y, velocity, time: now });
    if (e.buttons) return;
    const inRail = onRail(x, y);
    if (open) {
      // Board pMove (open): the rail selects under the pointer at any speed, quietly; left of ZONE_X the wheel steps stages.
      setZone(x < cols.zoneX ? 'left' : 'right');
      if (inRail !== overRail) setOverRail(inRail);
      const h = hit(x, y);
      setHover(h && 'row' in h ? h.row : -1);
      if (inRail) {
        follow(y, false);
        const i = tickAt(y);
        if (i !== selected) choose(i);
      } else visited.current = true;
      return;
    }
    if (!inRail || !allowed() || window.getSelection()?.isCollapsed === false) {
      if (peeking) unpeek();
      return;
    }
    const first = !peeking;
    if (first) setBox(geometry());
    follow(y, first);
    setOverRail(true);
    visited.current = false;
    const i = tickAt(y);
    choose(i);
    if (opening === 'mini') { setCard(i); return; }
    setGlance(true);
    slant.set(reduced ? 0 : clamp(-velocity / 700, -1, 1) * K.SLANT);
    arm(i, now, velocity);
  }
  const moveRef = useRef(move);
  moveRef.current = move;

  useLayoutEffect(() => {
    if (!open && !peeking) return;
    const pointerMove = (e: PointerEvent) => moveRef.current(e);
    // W6-43 / board decision 10: the pointer leaving the window keeps the index open (0.4 closed it); a glance or a
    // card goes (it belongs to the pointer on the rail). A window that loses focus does the same.
    const leave = (e: MouseEvent) => { if (!e.relatedTarget && !oc().overlay.kind.startsWith('longIndex')) unpeekRef.current(); };
    const blurWindow = () => unpeekRef.current();
    window.addEventListener('pointermove', pointerMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', leave);
    window.addEventListener('blur', blurWindow);
    return () => {
      window.removeEventListener('pointermove', pointerMove);
      document.documentElement.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', blurWindow);
    };
  }, [open, peeking]);
  const unpeekRef = useRef(unpeek);
  unpeekRef.current = unpeek;
  // Board pDown / pUp: the tick is taken at the press, so a press that the hover opens the index under still jumps.
  function pressRail(e: { button: number; clientX: number; clientY: number }) {
    if (e.button !== 0) return;
    disarm();
    railPress.current = { x: e.clientX, y: e.clientY, i: tickAt(e.clientY) };
  }
  const releaseRef = useRef((_: PointerEvent) => {});
  releaseRef.current = e => {
    const p = railPress.current;
    railPress.current = null;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= 6 && entries[p.i]) void jump(entries[p.i].user);
  };
  useEffect(() => {
    if (!eligible) return;
    const up = (e: PointerEvent) => releaseRef.current(e);
    window.addEventListener('pointerup', up, true);
    return () => window.removeEventListener('pointerup', up, true);
  }, [eligible]);

  // The rail magnifies around the pointer, and around the current stage while the index is open (board zoom / pz).
  const mid = active ? (stops[active.first] + stops[active.last]) / 2 : 0;
  useLayoutEffect(() => {
    const z = open || peeking ? 1 : 0;
    if (reduced) zoom.jump(z); else animate(zoom, z, spring(K.ZOOM));
    if (open && !overRail) { if (reduced) center.jump(mid); else animate(center, mid, spring(K.LY)); }
    if (!glancing) animate(slant, 0, spring(K.SLANT_R));
  }, [center, mid, open, overRail, peeking, glancing, reduced, slant, zoom]);
  useEffect(() => {
    if (reduced) zl.jump(!open || zone === 'left' ? 1 : .7); else animate(zl, !open || zone === 'left' ? 1 : .7, spring(K.ZONE));
  }, [open, zone, reduced, zl]);
  // B: the card follows the hovered tick at once (board CARD_Y), between 64 from the top and 16 above the bar.
  useLayoutEffect(() => {
    if (!carding) return;
    const h = cardEl.current?.offsetHeight || 90;
    const ty = clamp(zoomed(stops[card], center.get(), zoom.get()) - 20, CARD_TOP, (box?.barTop ?? bottom + 38) - 16 - h);
    if (!cardEl.current?.dataset.placed || reduced) { cardY.jump(ty); if (cardEl.current) cardEl.current.dataset.placed = '1'; }
    else animate(cardY, ty, spring(K.CARD_Y));
  }, [carding, card, stops, box, bottom, reduced, cardY, center, zoom]);

  useEffect(() => {
    if (!edge) return;
    const expire = window.setTimeout(() => setEdge(undefined), K.EDGE_HOLD * 1000);
    return () => window.clearTimeout(expire);
  }, [edge]);

  /** Board nudge: at a stage's end the marker leans (rub) and settles. */
  function nudge(dir: number) {
    if (reduced) return;
    animate(rub, 0, { ...spring(K.NUDGE), velocity: rub.getVelocity() + 230 * dir });
  }
  /** Board wheel(): one notch is one step. Left of ZONE_X it steps stages; right of it messages, and past a stage's last
   *  message the first notch only leans (the next stage's name lights); a second within 0.8 s crosses into it. */
  function step(dir: number, byStage: boolean) {
    if (!active || jumpState === 'loading') return;
    const next = stages[stage + dir];
    if (byStage && many) {
      setEdge(undefined);
      if (next) choose(next.first, false); else nudge(dir);
      return;
    }
    const i = selected + dir;
    if (i >= active.first && i <= active.last) { choose(i); return; }
    if (!next) { nudge(dir); return; }
    const now = performance.now();
    if (edge?.dir === dir && now - edge.time <= K.EDGE_HOLD * 1000) { choose(dir < 0 ? next.last : next.first, false); return; }
    setEdge({ dir, time: now });
    nudge(dir);
  }
  function scroll(e: WheelEvent) {
    if (!box || !open) return;
    e.preventDefault();
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? bottom - top : 1);
    if (!dy) return;
    const w = wheel.current, now = performance.now();
    if (Math.sign(dy) !== Math.sign(w.sum) || now - w.input > 250) w.sum = 0;
    w.input = now;
    w.sum += dy;
    if (Math.abs(dy) < K.WHEEL_BIG && Math.abs(w.sum) < K.WHEEL_STEP) return;
    w.sum = 0;
    if (now - w.last < 45) return;
    w.last = now;
    step(Math.sign(dy), e.clientX < cols.zoneX);
  }
  const scrollRef = useRef(scroll);
  scrollRef.current = scroll;

  async function jump(target: IndexTarget) {
    if (jumpRequest.current) return;
    const request = new AbortController();
    jumpRequest.current = request;
    setJumpState('loading');
    unpeek();
    const ok = await onJump(target, request.signal);
    if (request.signal.aborted) return;
    jumpRequest.current = null;
    setJumpState('idle');
    if (ok) dismiss(false);
    else if (oc().overlay.kind === 'longIndex') setJumpState('error');
  }

  function key(e: KeyboardEvent) {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (e.key === ' ') {
      // Typing keeps its Space (the shared Space rule, intent/space.ts), except in an empty field while B's card shows:
      // there a space types nothing and the hand is on the rail (Normie's composer holds the caret from the start).
      // B: Space expands the card and closes the index again; A: an open index takes Space and does nothing (the
      // composer it would shake is hidden).
      const t = e.target instanceof Element ? e.target : null;
      const field = t?.closest<HTMLElement>('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
      const empty = !field || (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? !field.value
        : !field.textContent);
      if (e.repeat || (field && !(carding && empty))) return;
      if (!open && !(carding && cardEl.current)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (open) { if (opening === 'mini') dismiss(); } else expand();
      return;
    }
    if (e.key !== 'Escape' && (!open || !['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key))) return;
    if (e.key === 'Enter' && e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') dismiss();
    else if (e.key === 'Enter') { if (entries[selected]) void jump(entries[selected].user); }
    else step(e.key === 'ArrowDown' ? 1 : -1, e.altKey || zone === 'left');
  }
  const keyRef = useRef(key);
  keyRef.current = key;
  useLayoutEffect(() => {
    if (!open && !peeking) return;
    const el = surface.current;
    const keys = (e: KeyboardEvent) => keyRef.current(e);
    const wheels = (e: WheelEvent) => scrollRef.current(e);
    el?.addEventListener('wheel', wheels, { passive: false });
    document.addEventListener('keydown', keys, true);
    return () => { el?.removeEventListener('wheel', wheels); document.removeEventListener('keydown', keys, true); };
  }, [open, peeking]);

  const swapGlance = useSwap(!!(stages[stage] && stageText(keys[stage] ?? '')));
  const short = !live && length < 2;
  if (!eligible || !box || !active || bottom - top < 80 || (short && !open && !peeking)) return null;
  const mount = document.getElementById('oc-overlays');
  const railHeight = Math.max(1, Math.round(bottom - top));
  const railTop = Math.max(0, stops[0] - top - RAIL_PAD);
  const bandHeight = Math.min(railHeight - railTop, stops[length - 1] - stops[0] + RAIL_PAD * 2);
  const ink = { stops, offset: top, height: railHeight, stageFor, center, zoom, visible, color, maxTick: box.maxTick };
  const railLeft = box.left - box.railInset;
  const points = stages.map(s => (stops[s.first] + stops[s.last]) / 2);
  // Names only where there is room for them, walking out from the current stage (no two names on each other).
  const shown = new Set([stage]);
  for (const dir of [-1, 1]) {
    let last = points[stage];
    for (let i = stage + dir; i >= 0 && i < stages.length; i += dir) {
      if (Math.abs(points[i] - last) >= LABEL_ROOM) { shown.add(i); last = points[i]; }
    }
  }
  const tint = `linear-gradient(135deg, color-mix(in srgb, ${color} 42%, transparent), color-mix(in srgb, ${color} 24%, transparent)), color-mix(in srgb, ${color} 10%, #111316)`;
  const phase = open ? 'open' : glancing ? 'glance' : 'card';
  const clip = morph ? clipPath : undefined;
  const ribbonSelected = open ? selected : carding ? card : -1;
  const cardEntry = carding ? entries[card] : undefined;
  const peekText = texts[stage];

  return (
    <>
      <button type="button" className={late ? 'oc-li-entry is-leaving' : 'oc-li-entry'} aria-label={tx('Conversation index: click a tick to jump to that turn')} aria-expanded={open}
        data-index-entry={conv} ref={button} style={{ left: -box.railInset, width: box.entryW, top: railTop, height: bandHeight, opacity: open || peeking ? 0 : undefined }}
        onPointerEnter={e => { if (!open && !peeking) move(e.nativeEvent); }}
        onPointerMove={e => { if (!open && !peeking) move(e.nativeEvent); }}
        onPointerLeave={() => { if (!open && !peeking) disarm(); }}
        onPointerDown={e => pressRail(e)}
        onClick={e => {
          e.stopPropagation();
          // W6-43: a click on a tick jumps to that turn (pressRail / pointerup); the keyboard (no pointer) opens the
          // index at what is on screen.
          if (e.detail) return;
          const latest = visible.lastIndexOf(true);
          const i = latest >= 0 ? latest : length - 1;
          setOverRail(false);
          visited.current = false;
          center.jump(stops[i]);
          show(i, stops[i]);
        }}>
        <span style={{ top: -railTop }}><RailInk {...ink} offset={top} selected={-1} stage={-1} /></span>
      </button>
      {mount && createPortal(
        <AnimatePresence initial={false}>
          {(open || peeking) && (
            <motion.div className="oc-li" ref={surface} data-index={conv} data-phase={phase} data-skin={skin} data-opening={opening}
              role={open ? 'dialog' : undefined} aria-label={open ? tx('Conversation index') : undefined} tabIndex={open ? -1 : undefined}
              style={{ '--li-accent': color, '--li-top': `${rows.top}px`, '--li-bottom': `${rows.bottom}px` } as CSSProperties}
              initial={false} exit={{ opacity: 0, transition: { duration: reduced ? 0 : open ? K.OPEN_OUT : glancing ? K.PV_OUT : K.CARD_OUT } }}
              onClick={e => e.stopPropagation()}>
              <motion.div className="oc-li-scrim" aria-hidden initial={{ opacity: 0 }}
                animate={{ opacity: open ? 1 : glancing ? K.PV_SCRIM : 0 }}
                style={clip ? { clipPath: clip } : undefined}
                transition={{ duration: reduced ? 0 : open ? (morph ? .01 : K.OPEN_IN) : K.PV_IN, ease: smooth }}
                onPointerDown={e => { if (open && e.button === 0) press.current = { x: e.clientX, y: e.clientY }; }}
                onPointerUp={e => {
                  const p = press.current;
                  press.current = null;
                  if (!p || Math.hypot(p.x - e.clientX, p.y - e.clientY) > 6) return;
                  // Board pUp: a row's band jumps to it, a name's band picks its stage; empty space closes, as 0.4; the
                  // stage column and the title strip with the capsule do not.
                  const h = hit(e.clientX, e.clientY);
                  if (h && 'row' in h) { if (entries[h.row]) void jump(entries[h.row].user); return; }
                  if (h && 'label' in h) { if (h.label !== stage && stages[h.label]) choose(stages[h.label].first, false); return; }
                  if ((e.clientX < cols.stX - 24 || !cols.stage) && e.clientY > 70) dismiss();
                }} />
              <motion.div key="ribbon" className="oc-li-ribbon" ref={ribbon} initial={{ x: railLeft }}
                animate={{ x: open ? OPEN_LEFT : railLeft }} transition={{ duration: reduced ? 0 : .2, ease: smooth }} style={{ top }}
                onPointerDown={e => { if (open) pressRail(e); }}>
                <RailInk {...ink} selected={ribbonSelected} stage={open || glancing ? stage : -1} pre={pre} maxTick={open ? TICK_MAX : box.maxTick} />
              </motion.div>
              <AnimatePresence>
                {glancing && (
                  <motion.div key="preview" className="oc-li-preview" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, transition: { duration: reduced ? 0 : K.PV_OUT } }}
                    transition={{ duration: reduced ? 0 : K.PV_IN, ease: smooth }}
                    style={{ left: Math.min(railLeft + TICK_X + 58, Math.max(24, box.width - 310)), y: previewY, skewX, rotate, filter: blur }}
                    data-many={many}>
                    <div className="oc-li-pv-k">{many ? stageLabel(stage, stages.length, length) : name}</div>
                    {many ? (
                      <SwapBox swap={swapGlance} className="oc-li-pv-h"
                        raw={<span className="oc-li-pv-raw">{stageLead(active, lang)}</span>}
                        smart={<span className="oc-li-pv-smart">{peekText?.title}</span>} />
                    ) : <div className="oc-li-pv-h">
                      <span className="oc-li-pv-raw">{promptText(entries[selected], lang)}</span></div>}
                  </motion.div>
                )}
                {cardEntry && (
                  <motion.div key="card" className="oc-li-cardw" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, filter: morph ? 'blur(6px)' : 'blur(0px)', transition: { duration: reduced ? 0 : morph ? K.MORPH * .26 : K.CARD_OUT } }}
                    transition={{ duration: reduced ? 0 : K.CARD_IN, ease: smooth }}>
                    <MiniCard entry={cardEntry} x={railLeft + TICK_X + CARD_DX} y={cardY} cardRef={el => { cardEl.current = el; }} />
                  </motion.div>
                )}
              </AnimatePresence>
              {open && (
                <motion.div className="oc-li-open" key="open" style={clip ? { clipPath: clip } : undefined}
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                  transition={{ duration: reduced ? 0 : K.OPEN_IN, ease: smooth, delay: reduced || !morph ? 0 : .14 }}>
                  <StageLabels stages={stages} texts={texts} states={states} points={points} shown={[...shown].sort((a, b) => a - b)}
                    active={stage} pre={pre} indicators={indicators} cols={cols} center={center} zoom={zoom} zl={zl}
                    fromY={fromY ?? pointer.current.y} onSelect={i => { if (i !== stage) choose(stages[i].first, false); }} />
                  <div className="oc-li-dv" aria-hidden style={{ left: cols.divX, top: rows.top - 6, height: rows.bottom - rows.top + 12 }} />
                  <div className="oc-li-pages" style={{ '--li-cap-x': `${cols.capX}px`, '--li-ans-w': `${cols.ansW}px` } as CSSProperties}>
                    <AnimatePresence custom={direction}>
                      <IndexPage key={entries[active.first].user.id} entries={entries} stage={active} number={stage}
                        selected={selected} hover={hover} cols={cols} top={rows.top} bottom={rows.bottom} fromY={fromY}
                        bump={bump} rub={rub} delay={morph ? .1 : 0} onJump={target => void jump(target)} />
                    </AnimatePresence>
                  </div>
                  {cols.stage && (
                    <AnimatePresence custom={direction}>
                      <StageDetail key={entries[active.first].user.id} entries={entries} stage={active} number={stage}
                        count={stages.length} text={texts[stage]} cols={cols} top={rows.top} bottom={rows.bottom} tint={tint}
                        delay={morph ? .1 : 0} onJump={target => void jump(target)} />
                    </AnimatePresence>
                  )}
                  <LineArtBar skin={skin!} conv={conv} onReturn={() => dismiss()} />
                  {live && !history.done && (
                    <div className="oc-li-status" role="status">
                      {pageError ? <button type="button" onClick={() => setPageError(false)}>{tx('Retry loading earlier stages')}</button> : tx('Loading earlier stages…')}
                    </div>
                  )}
                  {jumpState !== 'idle' && (
                    <div className="oc-li-status oc-li-jump-status" role="status" style={{ left: cols.ansX }}>
                      {jumpState === 'loading' ? tx('Opening message…') : tx('Couldn’t open this message. Select it to retry.')}
                    </div>
                  )}
                </motion.div>
              )}
            </motion.div>
          )}
        </AnimatePresence>, mount)}
      <IndexCapsule conv={conv} name={name} open={open} started={summaryStarted} running={summaryRunning}
        ready={readyCount} done={doneCount} total={stages.length} states={states} mount={skin === 'organic' || skin === 'normie' ? mount : null} />
    </>
  );

}
