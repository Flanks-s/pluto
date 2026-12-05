// Full column transcript: virtualised (an answer is windowed block by block, so a 100k-character answer scrolls
// like a short one), follows streaming at the bottom only while the reader is at the bottom, never jumps when the
// reader has scrolled up, and keeps its place and open rows when the column is rebuilt.
// S0102-D1: native Codex turns (units.ts, work.tsx: "Worked for …" folds the work, one live status line while running);
// in the Organic full column the text runs full bleed behind the header and the composer under scroll edges (W6-29);
// new blocks rise, the streaming block shows whole words and a caret and is the only row that re-renders per token.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { oc, useOC } from '../store';
import { useT } from '../i18n';
import type { ConvId, TranscriptItem } from '../store/types';
import { isRequestRecord, pendingRequestRecords } from '../store/requestRecords';
import { briefReadingKey, rememberBrief } from './briefReading';
import { estimate, UnitBuilder, type Unit } from './units';
import { blocksOf } from './markdown';
import { LiveStatus, WorkRow } from './work';
import { rise } from './rise';
import { EDGE_BOTTOM, EDGE_TOP, EDGE_UNDER_CAPSULE, ScrollEdge, edgeMask } from '../organic/columns/scrollEdge';
import { bleedText } from '../organic/columns/bleed';
import { MarkdownBlock } from './markdown';
import { AnnotationContext, annotationsByTurn } from './Directives';
import type { ResponseAnnotation } from '../core/messageText';
import { ErrorCard, NoteRow, UserBubble } from './rows';
import { ApprovalCard, QuestionCard } from './cards';
import { RequestRecordRow } from './RequestRecordRow';
import { ArrowDown } from './icons';
import { OverlayScroller } from './OverlayScroller';
import { CONTENT, HEADER } from '../organic/layout/geometry';
import { dockRise } from '../organic/layout/dockRise';
import { useDockLift } from './dockLift';
import { anchorKey, findQuote, parseAnchors, setRanges } from './sidechat/anchors';
import { MarginAsk, placeAsk, type AskState } from './sidechat/MarginAsk';
import { onSwap, useSwapClass } from './swap';
import { createScrollMotion, scrollEnd } from './scrollMotion';
import { LongIndex } from './longindex/LongIndex';
import { historyItemKey, type HistoryDirection } from '../core/history';
import { transcriptKeyDirection, useMemoryTranscript, useTranscriptEdges, useTranscriptWheel } from './paging';
import { HistoryLoading } from './HistoryLoading';
import type { IndexTarget } from './longindex/model';
import './transcript.css';

const EMPTY: TranscriptItem[] = [];
export const READ_MAX = 720;
const BLEED_TOP = 196;
const EDGE_TOP_H = HEADER.full.capsuleTop + HEADER.full.capsuleHeight + EDGE_UNDER_CAPSULE;
/** S0201-13: the full form's header ends at its title capsule's lower edge (the full bleed's feather starts under it). */
const BLEED_HEADER = HEADER.full.capsuleTop + HEADER.full.capsuleHeight;
/** The bottom edge reaches 70 px above the composer (150 px at the resting 48 px bar 32 px above the window bottom);
 *  the last line ends 10 px above it (board `.lane` padding-bottom 160) and the Jump pill stands 12 px above the
 *  composer, inside the edge, so it never covers readable text (W6-45). */
const EDGE_OVER_COMPOSER = 70;
const READ_END_GAP = 10;
const JUMP_OVER_COMPOSER = 12;
/** Side padding inside the column body. */
const SIDE = 4;
/** The scroll bar ends this far above the column bottom (the input row starts under it). */
const SB_GAP = 6;
const JUMP_DISTANCE = 160;

// Per conversation, outside React: survives the column being unmounted and mounted again (column moves).
const expandedByConv = new Map<ConvId, Set<string>>();
/** "Worked for" folds the reader opened or closed (native: an explicit disclosure state overrides the default). */
const foldsByConv = new Map<ConvId, Map<string, boolean>>();
/** Rows already shown in this conversation's list: only rows that arrive later rise (rise.ts). */
const seenByConv = new Map<ConvId, Set<string>>();
/** Where the reader was, and the row sizes measured then (TanStack's snapshot) at that reading width, so the same
 *  offset lands on the same words when the column comes back (estimates alone drift by hundreds of rows in a long
 *  conversation). */
interface ScrollMemory { stick: boolean; top: number; snap?: VirtualItem[]; w?: number; first?: number }
const scrollMemory = new Map<ConvId, ScrollMemory>();
// A conversation whose content was swapped (debug "Long conversation") starts at the bottom, following, nothing open,
// also for views that are not mounted right now.
onSwap((conv, phase, follow) => {
  if (phase !== 'in') return;
  expandedByConv.delete(conv);
  foldsByConv.delete(conv);
  if (follow) scrollMemory.set(conv, { stick: true, top: 0 });
});

function Footer({ conv, live }: { conv: ConvId; live: boolean }) {
  const run = useOC(s => s.conversations[conv]?.run);
  const empty = useOC(s => !s.conversations[conv]?.items.length && !s.conversations[conv]?.pending);
  // Sidechats have a pane and composer but no Pulse or Dock Tide of their own.
  const interactive = useOC(s => s.mode === 'normie' || !!s.conversations[conv]?.parentId);
  // An empty conversation shows nothing here: L4's empty-column placeholder speaks for it (M43).
  if (empty && run !== 'running') return null;
  return (
    <div className="oc-footer">
      {interactive && <><ApprovalCard conv={conv} /><QuestionCard conv={conv} /></>}
      {run === 'running' && !live && <LiveStatus conv={conv} />}
    </div>
  );
}

function JumpToLatest({ travelling, onClick }: { travelling: boolean; onClick: () => void }) {
  const t = useT();
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const hidden = { opacity: 0, scale: reduced ? 1 : 0.94 };
  // W6-45: the full column places it 12 over the composer; the composer rises with the Dock row, so does the pill.
  const ref = useRef<HTMLButtonElement>(null);
  useDockLift(ref);
  return (
    <motion.button ref={ref} type="button" className="oc-jump" data-smear="solid" inert={!present || travelling} onClick={onClick}
      initial={hidden} animate={{ opacity: 1, scale: 1 }} exit={hidden}
      whileTap={reduced ? undefined : { scale: 0.94 }}
      transition={{ duration: reduced ? 0 : 0.22, ease: [0.2, 0.75, 0.25, 1] }}>
      <ArrowDown /><span data-smear="ink">{t('Jump to latest')}</span>
    </motion.button>
  );
}

interface RowProps {
  unit: Unit; conv: ConvId; open: boolean; live: boolean; annotations?: ResponseAnnotation[];
  onToggle: (id: string, loadOutput?: boolean) => void;
  /** Work rows: the open groups and members inside (newline-joined keys), the fold's toggle, the streaming item. */
  openKeys?: string; onFold?: (key: string) => void; streamingId?: string;
}

export function wholeWords(src: string): string {
  if (!/[\p{L}\p{N}_]$/u.test(src) || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u.test(src)) return src;
  const m = /^[\s\S]*[^\p{L}\p{N}_]/u.exec(src);
  return m ? m[0] : '';
}

/** The block being written. It reads its own text from the store, so a token re-renders this block and nothing else
 *  (W6-17 streaming cost: the list above it keeps its last structure until a block or a row is added). */
const StreamingBlock = memo(function StreamingBlock({ conv, itemId, index, src }: { conv: ConvId; itemId: string; index: number; src: string }) {
  const live = useOC(s => {
    const it = s.conversations[conv]?.items.findLast(x => x.id === itemId);
    return it ? blocksOf(itemId, it.text)[index] : undefined;
  });
  return <div className="oc-md-stream"><MarkdownBlock src={wholeWords(live ?? src)} streaming /></div>;
});

/** Exported for L1's warm-up (organic/columns/Prewarm.tsx, C-L4-8): it renders rows the way the list does. */
export const Row = memo(function Row({ unit, conv, open, live, annotations, onToggle, openKeys, onFold, streamingId }: RowProps) {
  switch (unit.kind) {
    case 'user': return <UserBubble item={unit.item} conv={conv} />;
    case 'work': return <WorkRow work={unit.work} conv={conv} open={open} openKeys={openKeys ?? ''} onToggle={onToggle}
      onFold={() => onFold?.(unit.key)} streamingId={streamingId} />;
    case 'note': return isRequestRecord(unit.item) ? <RequestRecordRow record={unit.item} /> : <NoteRow item={unit.item} conv={conv} />;
    case 'error': return <ErrorCard item={unit.item} command={unit.command} running={live} conv={conv} />;
    case 'md': return unit.streaming ? (
      <AnnotationContext.Provider value={annotations}>
        <StreamingBlock conv={conv} itemId={unit.item.id} index={Number(unit.key.slice(unit.key.lastIndexOf('#') + 1))} src={unit.src} />
      </AnnotationContext.Provider>
    ) : unit.src ? (
      <AnnotationContext.Provider value={annotations}>
        <MarkdownBlock src={unit.src} streaming={false} />
      </AnnotationContext.Provider>
    ) : <div className="oc-md-empty" />;
    case 'footer': return <Footer conv={conv} live={live} />;
  }
});

/**
 * The conversation's items, held while only the block being written grows (W6-17: a token used to re-render the whole
 * list, ~20 a second per streaming chat). A new item, a changed row, or a new block in the streaming text (a paragraph
 * break) passes through; StreamingBlock reads the text in between.
 */
function useListItems(conv: ConvId): TranscriptItem[] {
  const held = useRef<{ items: TranscriptItem[]; blocks: number } | null>(null);
  return useOC(s => {
    const c = s.conversations[conv];
    const items = c?.items ?? EMPTY;
    const h = held.current;
    if (h && h.items !== items && items.length === h.items.length) {
      const id = c.streamingItemId;
      let ok = true;
      for (let i = 0; i < items.length && ok; i++) {
        const a = h.items[i], b = items[i];
        if (a === b) continue;
        // The block being written, or a reasoning row still thinking (reasoning text is not drawn in the list).
        ok = a.id === b.id && a.kind === b.kind && a.status === b.status && a.meta === b.meta && b.text.startsWith(a.text) &&
          (a.id === id ? blocksOf(id, b.text).length === h.blocks : a.kind === 'thought' && a.status === 'running');
      }
      if (ok) return h.items;
    }
    const id = c?.streamingItemId;
    const streaming = id ? items.findLast(x => x.id === id) : undefined;
    held.current = { items, blocks: streaming ? blocksOf(streaming.id, streaming.text).length : 0 };
    return items;
  });
}

export function TranscriptInner({ conv, width, height, bleed = false }: { conv: ConvId; width: number; height: number; bleed?: boolean }) {
  const t = useT();
  const scope = useOC(s => s.coreScope);
  const selected = useOC(s => s.layout.full === conv);
  const history = useOC(s => s.coreHistory[conv]);
  const liveCore = useOC(s => s.source === 'live-core');
  const connected = useOC(s => s.core?.status === 'connected');
  const historyKey = scope ? JSON.stringify([scope, conv]) : conv;
  const records = useOC(s => s.mode === 'organic' && !s.conversations[conv]?.parentId);
  const transcript = useListItems(conv);
  const summary = useOC(s => s.conversations[conv]?.coreBriefItems);
  const indexItems = useMemo(() => {
    if (!summary) return transcript;
    // The scroll page may start after the message that opened its turn. Insert that
    // turn's lightweight input/answer from the existing brief projection if needed.
    const known = new Set(transcript.map(historyItemKey));
    const extra = summary.filter(item => !known.has(historyItemKey(item)));
    const turn = extra[0]?.turnId;
    const first = transcript.findIndex(item => item.turnId === turn);
    return first < 0 ? [...transcript, ...extra] : [...transcript.slice(0, first),
      ...extra.filter(item => item.kind === 'user'), ...transcript.slice(first), ...extra.filter(item => item.kind === 'assistant')];
  }, [summary, transcript]);
  const instance = useOC(s => s.core?.health?.instanceId);
  const coreRange = useOC(s => s.coreTranscript[conv]);
  const ownerRef = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const owner = new AbortController();
    ownerRef.current = owner;
    return () => { owner.abort(); oc().closeCoreTranscript?.(conv, owner.signal); };
  }, [conv, instance, scope, selected]);
  const mem = useRef(scrollMemory.get(historyKey));
  const mock = useMemoryTranscript(liveCore ? EMPTY : transcript, mem.current?.first);
  const atTail = liveCore ? !coreRange?.newer.more : !mock.newer;
  const items = useMemo(() => {
    if (!liveCore) return mock.items;
    if (!coreRange) return transcript;
    if (!atTail) return coreRange.items;
    // A joined range keeps its older edge. The overlapping suffix comes from the live projection,
    // so an item that was paged from disk can subsequently stream or be completed in place.
    const keys = new Set(coreRange.items.filter(item => item.meta?.coreType).map(historyItemKey));
    const overlap = transcript.findIndex(item => keys.has(historyItemKey(item)));
    if (overlap < 0) {
      const coveredTurns = new Set(coreRange.items.map(item => item.turnId));
      return [...coreRange.items, ...transcript.filter(item => !coveredTurns.has(item.turnId))];
    }
    const firstLive = historyItemKey(transcript[overlap]);
    const prefix = coreRange.items.slice(0, coreRange.items.findIndex(item => historyItemKey(item) === firstLive));
    return [...prefix, ...transcript.slice(overlap)];
  }, [atTail, coreRange, liveCore, mock.items, transcript]);
  const annotationItems = coreRange || !liveCore ? items : summary ?? transcript;
  const annotations = useMemo(() => annotationsByTurn(annotationItems), [annotationItems]);
  const pending = useOC(s => s.conversations[conv]?.pending);
  const streamingId = useOC(s => s.conversations[conv]?.streamingItemId);
  const run = useOC(s => s.conversations[conv]?.run);
  const running = run === 'running';
  const builder = useMemo(() => new UnitBuilder(), []);
  const units = useMemo(() => {
    if (!atTail) return builder.build(items, undefined).slice(0, -1);
    const command = pending?.approval?.command;
    const waiting = command ? items.findLast(it => it.kind === 'command' && it.status === 'waiting' && it.text === command) : undefined;
    const visibleItems = records
      ? [...items.filter(it => it !== waiting && !it.meta?.requestEcho), ...pendingRequestRecords({ items, pending })]
      : items.filter(it => !isRequestRecord(it));
    return builder.build(visibleItems, streamingId, { live: running });
  }, [atTail, builder, items, pending, records, streamingId, running]);

  // The error the agent is still working past: the last error with no answer after it.
  const liveError = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].kind === 'assistant') return null;
      if (items[i].kind === 'error') return items[i].id;
    }
    return null;
  }, [items]);

  const [, bump] = useReducer((x: number) => x + 1, 0);
  const expanded = useMemo(() => {
    let set = expandedByConv.get(historyKey);
    if (!set) { set = new Set(); expandedByConv.set(historyKey, set); }
    return set;
  }, [historyKey]);
  const onToggle = useCallback((id: string, loadOutput = true) => {
    if (expanded.has(id)) expanded.delete(id);
    else {
      expanded.add(id);
      if (loadOutput && !id.startsWith('group:')) oc().loadCoreOutput?.(conv, id);
    }
    bump();
  }, [conv, expanded]);
  const folds = useMemo(() => {
    let map = foldsByConv.get(historyKey);
    if (!map) { map = new Map(); foldsByConv.set(historyKey, map); }
    return map;
  }, [historyKey]);
  /** A work row's fold: the reader's choice, else open while the turn runs and its answer has not started (native). */
  const foldOpen = (u: Extract<Unit, { kind: 'work' }>) => folds.get(u.key) ?? (u.work.live && !u.work.answered);
  const onFold = useCallback((key: string) => {
    const u = unitsRef.current.find(x => x.key === key);
    if (!u || u.kind !== 'work') return;
    folds.set(key, !(folds.get(key) ?? (u.work.live && !u.work.answered)));
    bump();
  }, [folds]);
  const unitsRef = useRef<Unit[]>([]);
  unitsRef.current = units;
  /** The open groups and members inside a work row, as a stable string (the row is memoised). */
  const openKeysOf = (u: Extract<Unit, { kind: 'work' }>) => {
    const keys: string[] = [];
    for (const e of u.work.entries) {
      if (e.kind !== 'group') continue;
      if (expanded.has(e.key)) keys.push(e.key);
      for (const it of e.items) if (expanded.has(it.id)) keys.push(it.id);
    }
    return keys.join('\n');
  };
  // Rows that arrive after the list first showed rise (rise.ts); those there on mount, or paged in above, do not.
  const seen = useMemo(() => {
    let set = seenByConv.get(historyKey);
    if (!set) { set = new Set(); seenByConv.set(historyKey, set); }
    return set;
  }, [historyKey]);
  const mountedOnce = useRef(false);
  const fresh = useRef(new Set<string>());
  if (!mountedOnce.current) { for (const u of units) seen.add(u.key); }
  else if (atTail) {
    let last = -1;
    units.forEach((u, i) => { if (seen.has(u.key)) last = i; });
    for (let i = last + 1; i < units.length; i++) if (units[i].kind !== 'footer') fresh.current.add(units[i].key);
    for (const u of units) seen.add(u.key);
  } else for (const u of units) seen.add(u.key);
  useEffect(() => { mountedOnce.current = true; }, []);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const scrollMotion = useRef<ReturnType<typeof createScrollMotion> | null>(null);
  const jumping = useRef(false);
  /** Follow the bottom. Only the reader's own scrolling up turns it off; reaching the bottom turns it on. */
  const stick = useRef(mem.current?.stick ?? true);
  /** The offset to come back to, until the list is laid out far enough to take it (on mount its rows are not there
   *  yet: the content is as high as the view, which also reads as "at the bottom"). */
  const restoring = useRef<number | null>(mem.current && !mem.current.stick ? mem.current.top : null);
  const dragging = useRef(false);
  const olderAnchor = useRef<{ key: string; item: TranscriptItem; offset: number; items: TranscriptItem[]; settling?: number } | null>(null);
  const lastTop = useRef(0);
  const lastScrollEnd = useRef(0);
  const [indexAnchor, setIndexAnchor] = useState<IndexTarget>();
  const indexFlash = useRef<Animation | null>(null);
  const [jumpControl, setJumpControl] = useState<'hidden' | 'ready' | 'travelling'>('hidden');

  // ---- W6-29 full bleed: the scroller runs from the window top to its bottom, behind the header and the composer ----
  // First guess from the column geometry (the layer sits at the full header's content top less 18, 28 in from the
  // column's sides; the composer 80 over the window bottom at rest), so a column mounts without a second render when
  // the measure agrees (it does at rest; a column arriving mid-motion re-measures).
  // S0201-05 (W7-11): the column's width is not part of it: the edges span the column clip by CSS (`100cqw`, the clip is
  // their size container), so a column whose width springs in a switch no longer renders the whole transcript again in
  // every frame of it (its ResizeObserver set the clip's width here each frame: ~19 renders a switch on the user's data,
  // each with the paging check's forced layout after it).
  const [frame, setFrame] = useState<{ top: number; bottom: number; composer: number; left: number }>(() => {
    const top = HEADER.full.contentTop - CONTENT.above;
    return { top, bottom: Math.max(0, window.innerHeight - top - height), composer: 80, left: CONTENT.fullPad };
  });
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!bleed || !root) return;
    const layer = root.parentElement, clip = root.closest<HTMLElement>('.oc-col-clip');
    if (!layer || !clip) return;
    let shape: HTMLElement | null = null;
    const ro = new ResizeObserver(() => measure());
    const measure = () => {
      const vh = clip.clientHeight;
      const top = layer.offsetTop;
      const bottom = Math.max(0, vh - top - layer.offsetHeight);
      const next = document.querySelector<HTMLElement>(`.oc-stage-organic [data-bar="${CSS.escape(conv)}"] .oc-bar-shape`)
        ?? document.querySelector<HTMLElement>(`[data-bar="${CSS.escape(conv)}"] .oc-bar-shape`);
      if (next !== shape) { if (shape) ro.unobserve(shape); shape = next; if (shape) ro.observe(shape); }
      // The composer's top, from the window bottom: where it rests (its row) less how far it grew with its lines. The
      // Dock rise (12 px while a composer has the keyboard) is left out: it moves by transform, with no resize to
      // measure again on, so what follows it reads it live (`--oc-dock-rise`, useDockLift).
      const r = shape?.getBoundingClientRect(), c = clip.getBoundingClientRect();
      const composer = r && r.height > 0 ? Math.round(c.bottom - r.top - dockRise.get().px) : 80;
      // The edges span the whole column, not just the reading box (board: `.edge` left 0 / right 0 of the column): from
      // the layer's left inset to the clip's width (`100cqw`).
      const left = layer.offsetLeft;
      setFrame(f => (f.top === top && f.bottom === bottom && f.composer === composer && f.left === left ? f
        : { top, bottom, composer, left }));
    };
    measure();
    ro.observe(clip);
    ro.observe(layer);
    // The bars mount with the column; look again once they are there.
    const t = window.setTimeout(measure, 300);
    return () => { ro.disconnect(); window.clearTimeout(t); };
  }, [bleed, conv, height]);
  useLayoutEffect(() => (bleed ? bleedText(scrollRef.current, 'full', BLEED_HEADER, frame.composer) : undefined), [bleed, frame.composer]);
  const edgeBottom = frame.composer + EDGE_OVER_COMPOSER;
  /** The readable band in the scroller (px from its top and bottom): under the top edge, above the bottom edge. */
  const insetTop = bleed ? BLEED_TOP : CONTENT.above;
  const insetBottom = bleed ? edgeBottom + READ_END_GAP : CONTENT.below;
  // The edges' dim fades the text itself (edgeMask), so no darker slab sits on the canvas washes beside the column.
  const fade = bleed ? edgeMask({ spec: EDGE_TOP, height: EDGE_TOP_H }, { spec: EDGE_BOTTOM, height: edgeBottom }) : undefined;
  const scrollerStyle = bleed ? { top: -frame.top, bottom: -frame.bottom, maskImage: fade, WebkitMaskImage: fade,
    ['--oc-edge-mask' as string]: fade, ['--oc-bf-top' as string]: `${BLEED_HEADER}px`, ['--oc-bf-bot' as string]: `${frame.composer}px` } : undefined;
  const edgeX = bleed ? { left: -frame.left, right: 'auto', width: '100cqw' } : undefined;
  // The dim fades out over the column's own inset at both sides (no box edge on the canvas at the column's border): solid
  // from the layer's left inset to the reading box's right end, measured from the edge's own left end.
  const edgeFade = bleed ? { left: frame.left, right: 0, end: frame.left + width } : undefined;
  /** W6-45: the Jump pill's bottom in this view's box: 12 above the composer, inside the bottom edge. */
  const jumpBottom = frame.composer + JUMP_OVER_COMPOSER - frame.bottom;

  const innerW = Math.min(width - SIDE * 2, READ_MAX);
  const virtualizer = useVirtualizer({
    count: units.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: i => { const u = units[i]; return estimate(u, innerW, u?.kind === 'work' && foldOpen(u)); },
    getItemKey: i => units[i]?.key ?? i,
    overscan: 6,
    // The resize observer owns bottom-follow. The virtualizer anchors row keys while reading history.
    anchorTo: stick.current ? 'start' : 'end',
    initialOffset: () => (stick.current ? 1e9 : mem.current?.top ?? 0),
    initialMeasurementsCache: mem.current && !mem.current.stick && mem.current.w === innerW ? mem.current.snap : undefined,
  });
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = stick.current ? () => false : undefined;
  const live = useRef({ virtualizer, innerW, coreRange, mock });
  live.current = { virtualizer, innerW, coreRange, mock };
  const older = coreRange?.older ?? (liveCore
    ? { more: !!history?.hasOlder, loading: history?.loading, error: history?.error }
    : { more: mock.older });
  const newer = coreRange?.newer ?? { more: !liveCore && mock.newer };
  const olderEdge = useRef(older);
  olderEdge.current = older;
  const savePrependAnchor = () => {
    const el = scrollRef.current;
    // A landed page still settling keeps its anchor: a next older page asked for at once (a folded turn's tools fill
    // no lines, W6-04) must not take a new anchor where the rows stand mid-settle (S3002-01b: 26 px kept).
    if (!el || stick.current || olderAnchor.current?.settling) return;
    const top = el.getBoundingClientRect().top;
    for (const node of rowsRef.current?.querySelectorAll<HTMLElement>('[data-index]') ?? []) {
      const unit = units[Number(node.dataset.index)];
      if (!unit || unit.kind === 'footer' || unit.item.meta?.variant === 'date') continue;
      const bounds = node.getBoundingClientRect();
      if (bounds.bottom <= top + insetTop) continue;
      if (bounds.top >= top + el.clientHeight) break;
      olderAnchor.current = { key: unit.key, item: unit.item, offset: bounds.top - top, items };
      return;
    }
  };
  const requestPage = (direction: HistoryDirection, retry = false) => {
    if (direction === 'older') savePrependAnchor();
    if (coreRange) oc().pageCoreTranscript?.(conv, direction, retry);
    else if (liveCore) {
      if (direction === 'older') oc().loadCoreHistory?.(conv, !!history?.ready);
    } else mock.page(direction);
  };
  // S0201-12 (W7-04): a brief column's transcript never pages, except the full form laid out ahead while the pointer
  // rests on the column (columnMotion.prepare, `data-prepared`): it loads the history its screen needs now, so the
  // switch flies into a column already laid out as it will rest. Held back until the switch (the 10th), the history
  // came in ~330 ms after the click, after the pieces had landed: every row jumped (the newest turn ~700 px down) and
  // the pieces flew after their words again (real window, user's data, accept-frames-b0822cf c3 / c5 switch r1).
  const paging = useTranscriptEdges(scrollRef, contentRef, { older, newer }, requestPage, () => {
    const el = scrollRef.current;
    // On Core its pages land in the conversation, which its brief shows: a brief takes history only while the window
    // idles, never under the pointer (OC Main 12-03 09:5x; Prewarm.tsx useHistoryAhead does it).
    return restoring.current == null && !jumping.current && !indexAnchor &&
      !el?.closest(liveCore ? '[data-form="brief"]' : '[data-form="brief"]:not([data-prepared="full"])') && (!liveCore || connected);
  });

  useLayoutEffect(() => {
    if (older.loading && !olderAnchor.current?.settling) { savePrependAnchor(); return; }
    const anchor = olderAnchor.current;
    if (!anchor) return;
    if (older.error) { olderAnchor.current = null; return; }
    if (anchor.items === items && !anchor.settling) return;
    olderAnchor.current = null;
    // The virtualizer retains a stable row key across prepends. A date heading can stay at the
    // same address, and extending a group can change its key, so retain the visible item as well.
    let index = units.findIndex(unit => unit.key === anchor.key);
    const anchorKey = historyItemKey(anchor.item);
    if (index < 0) index = units.findIndex(unit => unit.kind === 'work' && (historyItemKey(unit.item) === anchorKey ||
      unit.work.entries.some(e => (e.kind === 'group' ? e.items : [e.item]).some(item => historyItemKey(item) === anchorKey))));
    const row = virtualizer.measurementsCache[index];
    const el = scrollRef.current;
    if (!el || !row || stick.current) return;
    const node = rowsRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`);
    const start = node ? el.scrollTop + node.getBoundingClientRect().top - el.getBoundingClientRect().top
      : row.start + insetTop;
    if (Math.abs(start - anchor.offset - el.scrollTop) > 0.5) virtualizer.scrollToOffset(start - anchor.offset);
    // Not rendered yet, the row's start came from estimated sizes of the rows just prepended (20 answers estimated a
    // few px short each put it ~96 px off, S3002-01b). The scroll renders it before the next paint; finish there.
    // W5-16: the page landed above an open band. Positions here are measured against the scroller, which the band
    // translates, so they are band-free; the band's stretch now becomes scroll offset and nothing moves on screen.
    const absorbed = wheel.absorb();
    if (!node && (anchor.settling ?? 0) < 3) {
      olderAnchor.current = { ...anchor, items, offset: anchor.offset + absorbed, settling: (anchor.settling ?? 0) + 1 };
    }
    lastTop.current = el.scrollTop;
  });
  // A page that failed, or an edge that ran out, lets an open band close (an arriving page was absorbed above).
  useLayoutEffect(() => { wheel.settle(); }, [older.loading, older.error, older.more]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || restoring.current != null) return;
    const end = scrollEnd(el);
    const resized = end !== lastScrollEnd.current;
    lastScrollEnd.current = end;
    if (atTail && stick.current && !jumping.current && !dragging.current && resized) el.scrollTop = end;
    const top = el.scrollTop;
    const dist = end - top;
    if (jumping.current) {
      if (dist <= JUMP_DISTANCE) setJumpControl('hidden');
      return;
    }
    const movedUp = top < lastTop.current - 1;
    const movedDown = top > lastTop.current + 1;
    // An anchored short page can be at its local bottom while newer pages are still missing.
    if (!atTail) stick.current = false;
    else if (dist <= 2) {
      if (movedDown || !older.loading) stick.current = true;
    } else if (movedUp || dragging.current) stick.current = false;
    lastTop.current = top;
    setJumpControl(!atTail || (!stick.current && dist > JUMP_DISTANCE) ? 'ready' : 'hidden');
    if (older.loading) savePrependAnchor();
    paging.check(!stick.current && movedUp ? 'older' : movedDown ? 'newer' : undefined);
  };

  const rememberReadingPosition = () => {
    const el = scrollRef.current;
    if (!el || restoring.current != null || jumping.current || el.closest('[data-form="brief"]')) return;
    const key = briefReadingKey(conv, scope);
    if (stick.current) { rememberBrief(key); return; }
    // Use the middle of the readable area, beyond the top and bottom fades. The virtual row stays
    // identifiable even in the middle of a long, block-by-block answer.
    const y = el.scrollTop + (el.clientHeight + insetTop - insetBottom) / 2;
    const row = virtualizer.getVirtualItems().find(v => {
      const unit = units[v.index];
      return v.end > y - insetTop && unit && unit.kind !== 'footer' && !isRequestRecord(unit.item);
    });
    const unit = row && units[row.index];
    if (unit && unit.kind !== 'footer') rememberBrief(key, { turnId: unit.item.turnId, id: unit.item.id });
  };
  useLayoutEffect(rememberReadingPosition);

  // ---- W16: sidechat anchors and the margin ask -------------------------------------------------------------
  // The margin ask lives on the Organic full column only (not Normie, not inside a sidechat).
  const askable = useOC(s => s.source === 'mock' && s.mode === 'organic' && s.layout.full === conv && !s.conversations[conv]?.parentId);
  const anchorsKey = useOC(s => anchorKey(s, conv));
  const anchors = useMemo(() => parseAnchors(anchorsKey), [anchorsKey]);
  const owner = useMemo(() => `tr:${conv}:${Math.random().toString(36).slice(2)}`, [conv]);
  const [ask, setAsk] = useState<AskState | null>(null);
  const closeAsk = useCallback(() => setAsk(null), []);
  // The ask stays beside its words while the transcript scrolls (streaming pins it too); it goes when they leave.
  const askRef = useRef(ask);
  askRef.current = ask;
  const followAsk = useCallback(() => {
    const a = askRef.current, el = scrollRef.current;
    if (!a || !el) return;
    if (!a.range.startContainer.isConnected) { setAsk(null); return; }
    const r = a.range.getBoundingClientRect(), col = el.getBoundingClientRect();
    if (r.bottom < col.top || r.top > col.bottom) { setAsk(null); return; }
    const pos = placeAsk(r, col);
    if (pos.x !== a.x || pos.y !== a.y) setAsk({ ...a, ...pos });
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current, content = contentRef.current, root = rootRef.current;
    if (!el || !content || !root) return;
    const animator = createScrollMotion(el, root, followAsk);
    scrollMotion.current = animator;
    let prevBottom = scrollEnd(el), prevW = el.clientWidth, prevH = el.clientHeight;
    const pin = (initial = false) => {
      const bottom = scrollEnd(el);
      const sameSize = prevW === el.clientWidth && prevH === el.clientHeight;
      const back = restoring.current;
      if (back != null) {
        // Lay out at the saved anchor before the column's arriving layer measures its flight destinations.
        if (!content.querySelector('[data-index]')) return;
        el.scrollTop = back;
        lastTop.current = el.scrollTop;
        restoring.current = null;
        if (lastTop.current > 0) animator.settle(Math.min(8, lastTop.current));
      } else if (stick.current && !jumping.current) {
        // Preserve the true bottom in the growth frame. Offset the rendered rows briefly so new lines ease in.
        const growth = bottom - Math.max(prevBottom, el.scrollTop);
        el.scrollTop = bottom;
        if (!initial && sameSize && growth > 0 && !el.closest('.oc-col-layer.is-moving')) animator.settle(growth);
      }
      prevBottom = bottom;
      prevW = el.clientWidth;
      prevH = el.clientHeight;
    };
    pin(true);
    const ro = new ResizeObserver(() => pin());
    ro.observe(content);
    ro.observe(el);
    const up = () => { dragging.current = false; };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      animator.stop();
      scrollMotion.current = null;
      ro.disconnect();
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const { virtualizer: v, innerW: w, coreRange: range, mock: memory } = live.current;
      const top = restoring.current ?? el.scrollTop;
      if (!range && !memory.newer) scrollMemory.set(historyKey, {
        stick: stick.current, top, snap: stick.current ? undefined : v.takeSnapshot(), w, first: memory.first,
      });
      // A reconnected layout effect (including Strict Mode's mount replay) restores the same anchor.
      restoring.current = stick.current ? null : top;
    };
  }, [historyKey, followAsk]);

  // The sidechat whose pane is open beside this column: its words are tinted while it shows (Sidechat02).
  const paneSide = useOC(s => (s.mode === 'organic' && s.layout.full === conv ? s.sidechatOpen[conv] : undefined));
  const parentColor = useOC(s => s.conversations[conv]?.color ?? '#888888');
  const [hoverSide, setHoverSide] = useState<string | null>(null);
  const tintSide = hoverSide ?? paneSide ?? null;
  const tint = anchors.find(a => a.side === tintSide)?.color;
  /** Dots in the right margin, one per anchor, in content coordinates (they scroll with the text). */
  const [dots, setDots] = useState<{ key: string; side: string; y: number; color: string; title: string }[]>([]);
  const dotsKey = useRef('');
  const dotLayer = useRef<HTMLDivElement>(null);
  const placeDots = useCallback(() => {
    if (dotLayer.current && scrollRef.current) dotLayer.current.style.transform = `translateY(${-scrollRef.current.scrollTop}px)`;
  }, []);
  // After every render (rows mount and unmount as the list scrolls), find the anchored words again.
  useLayoutEffect(() => {
    const root = contentRef.current, rows = rowsRef.current;
    const found: { key: string; side: string; range: Range; color: string; quote: string }[] = [];
    if (root && anchors.length) {
      for (const a of anchors) {
        for (const row of root.querySelectorAll<HTMLElement>(`.oc-row[data-item="${CSS.escape(a.itemId)}"]`)) {
          const r = findQuote(row, a.quote);
          if (r) { found.push({ key: JSON.stringify([a.side, a.itemId, a.quote]), side: a.side, range: r, color: a.color, quote: a.quote }); break; }
        }
      }
    }
    setRanges(owner, found.filter(f => f.side === tintSide));
    let next: typeof dots = [];
    if (askable && rows && found.length) {
      // Row rectangles include the current visual scroll shift. Store the dots without it, then shift them together.
      const top = rows.getBoundingClientRect().top - rows.offsetTop;
      next = found.map(f => {
        const first = f.range.getClientRects()[0] ?? f.range.getBoundingClientRect();
        return { key: f.key, side: f.side, y: Math.round(first.top + first.height / 2 - top), color: f.color, title: f.quote };
      });
    }
    const key = JSON.stringify(next);
    if (key !== dotsKey.current) { dotsKey.current = key; setDots(next); }
    placeDots();
  });
  useEffect(() => () => setRanges(owner, []), [owner]);
  // A selection inside a transcript that goes away (the column turns brief, the chat closes) must not linger (U22).
  useEffect(() => () => {
    const sel = window.getSelection();
    const el = scrollRef.current;
    if (sel && sel.rangeCount && (!sel.anchorNode?.isConnected || (el && el.contains(sel.anchorNode)))) sel.removeAllRanges();
  }, []);
  const manualScroll = (direction?: HistoryDirection) => {
    scrollMotion.current?.stop();
    if (jumping.current) {
      jumping.current = false;
      stick.current = false;
      lastTop.current = scrollRef.current?.scrollTop ?? 0;
      onScroll();
    }
    if (direction === 'older') stick.current = false;
    if (direction) paging.check(direction);
  };

  const wheel = useTranscriptWheel(scrollRef, manualScroll, {
    older: () => olderEdge.current,
    // The sidechat dots stand beside the text: they move with the band.
    onBand: px => {
      const clip = rootRef.current?.querySelector<HTMLElement>('.oc-anc-clip');
      if (clip) clip.style.translate = px ? `0 ${px}px` : '';
    },
  });

  const onPointerUp = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    // Let the selection settle first (the browser updates it after pointerup).
    requestAnimationFrame(() => {
      const sel = window.getSelection();
      const el = scrollRef.current;
      if (!sel || !el || sel.isCollapsed || !askable) return;
      const range = sel.getRangeAt(0);
      const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
      const row = start?.closest<HTMLElement>('.oc-row-md');
      if (!row || !el.contains(row)) return;
      const quote = sel.toString().replace(/\s+/g, ' ').trim();
      if (!quote || quote.length > 300) return;
      const rect = range.getBoundingClientRect();
      const pos = placeAsk(rect, el.getBoundingClientRect());
      setAsk({ itemId: row.dataset.item ?? '', quote, range: range.cloneRange(), ...pos });
    });
  }, [askable]);

  const toBottom = useCallback(() => {
    const el = scrollRef.current, animator = scrollMotion.current;
    if (!el || !animator || jumping.current) return;
    el.focus({ preventScroll: true });
    if (!atTail) {
      stick.current = true;
      olderAnchor.current = null;
      paging.setDirection('newer');
      const owner = ownerRef.current;
      if (liveCore && owner) oc().closeCoreTranscript?.(conv, owner.signal);
      else mock.toTail();
      requestAnimationFrame(() => {
        if (stick.current && el.isConnected) el.scrollTop = scrollEnd(el);
      });
      setJumpControl('hidden');
      return;
    }
    jumping.current = true;
    stick.current = true;
    setJumpControl('travelling');
    animator.jump(() => {
      jumping.current = false;
      lastTop.current = el.scrollTop;
      setJumpControl('hidden');
    });
  }, [atTail, conv, liveCore, mock, paging]);
  // Content swapped under this view: land at the bottom and follow (the virtual list measures the new rows first).
  const swapCls = useSwapClass(conv, follow => {
    expanded.clear();
    mock.toTail();
    if (!follow) return;
    const pin = () => {
      const el = scrollRef.current;
      if (!el) return;
      stick.current = true;
      el.scrollTop = scrollEnd(el);
      setJumpControl('hidden');
    };
    pin();
    requestAnimationFrame(pin);
  }, () => { manualScroll(); setAsk(null); });

  // Jump in when a card that needs the reader appears while they are scrolled up? No: Codex leaves the reader where
  // they are; the "Jump to latest" pill says something new is below.
  useEffect(() => { if (!stick.current) onScroll(); }, [units, atTail]);

  const jumpFromIndex = async (target: IndexTarget, signal: AbortSignal) => {
    const key = historyItemKey(target);
    const owner = ownerRef.current;
    const needsPage = !items.some(item => historyItemKey(item) === key);
    if (needsPage && liveCore) {
      if (!owner || !await oc().openCoreTranscript?.(conv, target, owner.signal, signal)) return false;
    }
    if (signal.aborted || owner?.signal.aborted) return false;
    if (needsPage && !liveCore) {
      const index = transcript.findIndex(item => historyItemKey(item) === key);
      if (index < 0) return false;
      mock.anchor(index);
    }
    manualScroll();
    stick.current = false;
    restoring.current = null;
    olderAnchor.current = null;
    paging.setDirection('newer');
    if (needsPage || !atTail) setJumpControl('ready');
    setIndexAnchor(target);
    return true;
  };

  useLayoutEffect(() => {
    if (!indexAnchor) return;
    const i = units.findIndex(unit => unit.kind !== 'footer' && historyItemKey(unit.item) === historyItemKey(indexAnchor));
    const el = scrollRef.current;
    if (!el || i < 0) { setIndexAnchor(undefined); return; }
    virtualizer.scrollToIndex(i, { align: 'start' });
    el.focus({ preventScroll: true });
    let frame = 0;
    const land = (attempt: number) => {
      const row = rowsRef.current?.querySelector<HTMLElement>(`.oc-row[data-index="${i}"]`);
      if (!row) {
        if (attempt < 4) frame = requestAnimationFrame(() => land(attempt + 1));
        return;
      }
      const inset = insetTop + 12;
      el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - inset;
      lastTop.current = el.scrollTop;
      indexFlash.current?.cancel();
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        indexFlash.current = row.animate([{ backgroundColor: 'color-mix(in srgb, ' + parentColor + ' 19%, transparent)' },
          { backgroundColor: 'transparent' }], { duration: 1400, easing: 'ease-out' });
      }
      setIndexAnchor(undefined);
    };
    frame = requestAnimationFrame(() => land(0));
    return () => cancelAnimationFrame(frame);
  }, [indexAnchor, parentColor, units, virtualizer]);

  // One stable ref for every row (a new function per render made React detach and re-attach every row's ref, i.e. a
  // measure of each row, on every render of the list).
  const rowRef = useCallback((el: HTMLDivElement | null) => {
    virtualizer.measureElement(el);
    if (el && fresh.current.delete(el.dataset.unit ?? '')) rise(el);
  }, [virtualizer]);
  // The run's live line is in its work row until the answer starts; while the answer streams its caret says so; once
  // it is written and the run still goes (the mock's next stretch), the footer carries the line.
  const liveWork = units.some(u => u.kind === 'work' && u.work.live && (!u.work.answered || !!streamingId));
  const vItems = virtualizer.getVirtualItems();
  const visibleIds = useMemo(() => new Set(vItems.flatMap(({ index, start, end }) => {
    const unit = units[index], top = scrollRef.current?.scrollTop ?? 0;
    return unit && unit.kind !== 'footer' && end > top && start < top + height ? [unit.item.id] : [];
  })), [height, units, vItems]);
  const total = virtualizer.getTotalSize();
  const padTop = vItems[0]?.start ?? 0;
  const padBottom = vItems.length ? Math.max(0, total - vItems[vItems.length - 1].end) : 0;

  return (
    <div ref={rootRef} className={`oc-tr${swapCls}${bleed ? ' is-bleed' : ''}`} style={{ width, height, ['--oc-hl' as string]: tint, ['--oc-hl-ask' as string]: parentColor,
      ...(bleed ? { ['--oc-jump-bottom' as string]: `${jumpBottom}px`, ['--oc-bleed-top' as string]: `${frame.top}px`,
        ['--oc-bleed-bottom' as string]: `${frame.bottom}px` } : {}) }}>
      <div
        ref={scrollRef}
        className="oc-tr-scroll"
        style={scrollerStyle}
        data-smear="ink"
        data-core-rows={liveCore ? items.length : undefined}
        data-core-first-page-ms={history?.firstPageMs}
        data-core-history={liveCore ? (older.loading ? 'loading' : older.error ? 'error' : history?.ready ? 'ready' : 'pending') : undefined}
        data-core-older={liveCore ? older.more : undefined}
        data-core-run={liveCore ? run : undefined}
        tabIndex={-1}
        onScroll={() => { onScroll(); rememberReadingPosition(); followAsk(); placeDots(); }}
        onPointerDown={() => manualScroll()}
        onPointerUp={onPointerUp}
        onTouchMove={() => { stick.current = false; }}
        onKeyDown={e => {
          if (!e.defaultPrevented && e.target === e.currentTarget) {
            const direction = transcriptKeyDirection(e.key, e.shiftKey);
            if (direction) manualScroll(direction);
          }
        }}
      >
        <div ref={contentRef} className="oc-tr-content" style={{ maxWidth: READ_MAX + SIDE * 2, paddingTop: insetTop,
          ...(bleed ? { paddingBottom: insetBottom } : {}) }}>
          <div ref={rowsRef} className="oc-tr-rows" style={{ paddingTop: padTop, paddingBottom: padBottom }}>
            {vItems.map(vi => {
              const u = units[vi.index];
              if (!u) return null;
              return (
                <div key={vi.key} data-index={vi.index} data-item={u.kind === 'footer' ? undefined : u.kind === 'work' ? u.key : u.item.id} data-unit={u.key}
                  ref={rowRef} className={`oc-row oc-row-${u.kind}`} style={{ paddingTop: u.pad }}>
                  <Row
                    unit={u}
                    conv={conv}
                    annotations={u.kind === 'md' ? annotations.get(u.item.turnId) : undefined}
                    open={u.kind === 'work' ? foldOpen(u) : expanded.has(u.key)}
                    openKeys={u.kind === 'work' ? openKeysOf(u) : undefined}
                    onFold={onFold}
                    streamingId={u.kind === 'work' ? streamingId : undefined}
                    live={u.kind === 'footer' ? liveWork : atTail && u.kind === 'error' && running && u.item.id === liveError}
                    onToggle={onToggle}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <HistoryLoading older={older} newer={newer} opening={liveCore && !history?.ready}
        retry={direction => requestPage(direction, true)} />
      {/* R12: the scroll bar, inside the safe area only (content top to the column bottom). */}
      {bleed && <>
        <ScrollEdge side="top" height={EDGE_TOP_H} spec={EDGE_TOP} offset={-frame.top} style={edgeX} sideFade={edgeFade} dim={false} />
        <ScrollEdge side="bottom" height={edgeBottom} spec={EDGE_BOTTOM} offset={-frame.bottom} style={edgeX} sideFade={edgeFade} dim={false} />
      </>}
      <OverlayScroller scroll={scrollRef} top={bleed ? insetTop - frame.top : CONTENT.above}
        bottom={bleed ? insetBottom - frame.bottom : CONTENT.below + SB_GAP}
        onScrollIntent={() => manualScroll()} onDrag={on => { dragging.current = on; }} />
      <LongIndex conv={conv} items={indexItems} root={rootRef} visibleIds={visibleIds} onJump={jumpFromIndex} />
      <AnimatePresence>
        {jumpControl !== 'hidden' && <JumpToLatest travelling={jumpControl === 'travelling'} onClick={toBottom} />}
      </AnimatePresence>
      {dots.length > 0 && (
        <div className="oc-anc-clip">
          <div ref={dotLayer} className="oc-anc-layer">
            {dots.map(d => (
              <button key={d.key} type="button" className={`oc-anc${d.side === paneSide ? ' on' : ''}`} style={{ top: d.y - 4, color: d.color }}
                title={t('Sidechat: “{title}”', { title: d.title })} aria-label={t('Open the sidechat about “{title}”', { title: d.title })}
                onMouseEnter={() => setHoverSide(d.side)} onMouseLeave={() => setHoverSide(h => (h === d.side ? null : h))}
                onFocus={() => setHoverSide(d.side)} onBlur={() => setHoverSide(h => (h === d.side ? null : h))}
                onClick={() => oc().openSidechat(conv, d.side)}><i /></button>
            ))}
          </div>
        </div>
      )}
      {ask && askable && <MarginAsk parent={conv} ask={ask} onClose={closeAsk} />}
    </div>
  );
}
