import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode } from 'react';
import { HOVER, HoverIntent } from '../intent';
import { useOC } from '../../store';
import type { Conversation, ConvId, TranscriptItem } from '../../store/types';
import { briefSheet, summaryStretches, type BriefLine } from '../../transcript/brief';
import { hanText } from '../../transcript/han';
import { DirectiveExtras } from '../../transcript/Directives';
import { coverOf, type Cover } from '../../transcript/briefCovers';
import { CoverHead } from '../../transcript/BriefCover';
import { coverPalette } from '../../transcript/coverPalette';
import { useGoal } from '../../transcript/goalIsland';
import { LYRIC, LyricSheet, type SheetView } from '../../transcript/lyricSheet';
import { register } from '../../debug/api';
import { GoalLine, TargetMark } from '../columns/titleIsland';
import { bodyOf } from '../../celestial/allocation';
import { useMock } from '../../mock/engineStore';
import { SummaryText } from '../../summary/BriefSummary';
import { useSummary } from '../../summary/useSummary';
import { useBriefBody } from '../../summary/briefView';
import { onActivity, useLiveActivity, useShownActivity } from '../notify/activity';
import { noticeText } from '../notify/notices';
import { activityNotice, type Notice } from '../notify/notices';
import { ActivityCheck, ActivityRing, CountRoll, countText } from '../notify/ActivityMarks';
import { N } from '../notify/NotifyController';
import { Loop, Spr, clamp, lerp, sm, phase } from '../drag/kit';
import { noticeAllowed } from '../../settings';
import { useLang, useT } from '../../i18n';
import { workedLabel } from '../../transcript/longindex/model';
import '../../transcript/brief.css';

/** The Peek against the brief (C 0.2): its lyric is the brief's x .9 (18 / 23 for 20 / 26; settings/textSize.css). */
export const PEEK_K = 0.9;
/** The Peek's title island, the brief's (geometry BRIEF.island: 276 x 50, radius 20; open 408 x 106) x PEEK_K. */
export const PEEK_ISLAND = { w: 248, h: 45, r: 18, openW: 367, openH: 95 } as const;
/** Where a hover on the shared curve counts as intent (the brief island's and the mini peek's): wait + creep. */
const INTENT_MS = (HOVER.wait + HOVER.creep) * 1000;

/** The sheet's top line inside the body (the lines' top fade, dock.css .oc-peek-lyrics, runs 20 px from the top), and
 *  its bottom line above the body's foot (the body's bottom fade, dock.css: a block of an older screen that runs past
 *  the bottom line fades out there instead of being cut). */
const SHEET_TOP = 12, SHEET_FOOT = 12;

const sheets = new Map<ConvId, LyricSheet>();
// Debug and checks (rule 12: never throws): a Peek's sheet and page turns as the wheel would make them.
register('peek.sheet', (conv?: unknown) => (typeof conv === 'string' ? sheets.get(conv)?.state() ?? null : null));

export function PeekBody({ conv, c, items, sheetRef, onOldest, loadingOlder = false }: {
  conv: ConvId; c: Conversation; items: TranscriptItem[];
  /** The Peek's sheet, for its wheel and keys (Peek.tsx). */
  sheetRef?: MutableRefObject<LyricSheet | null>;
  /** Load older history (Peek.tsx's own: Core's pages or the mock's window); true when a page is on its way. Called
   *  past the oldest screen loaded (the Peek turns once it is in) and to keep a screen of history ready above the one
   *  shown (the 9th's two viewports, S3002-01: a turn never waits for a page). */
  onOldest?: () => boolean;
  loadingOlder?: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const tone = useOC(s => s.settings.briefTone);
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reachesStart = useOC(s => s.source === 'mock' || !s.coreHistory[conv]?.hasOlder);
  const planet = useOC(s => bodyOf(s, conv));
  // Debug panel "File covers" (W2-02), as the brief.
  const showCovers = useMock(s => s.richBrief);
  // The Peek reads its own loaded window (Peek.tsx pages the mock's in memory): the brief's sheet over it. The goal is
  // the conversation's first request when the window reaches it (else the thread's preview, as the brief).
  const view = useMemo(() => ({ ...c, coreBriefItems: undefined, items }), [c, items]);
  const complete = reachesStart && items[0] === c.items[0];
  // `t`: the sheet's own words (step notes) are rebuilt in a new language.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sheet = useMemo(() => briefSheet(view, tone, complete), [view, tone, complete, t]);
  const lines = sheet.lines;
  const briefLines = useMemo(() => sheet.lines.filter((l): l is BriefLine => l.kind !== 'ask'), [sheet.lines]);
  const stretches = useMemo(() => summaryStretches(view, briefLines), [view, briefLines]);
  const summary = useSummary(conv, stretches, undefined, 'peek', undefined, sheet.goal?.text);
  const body = useBriefBody(conv);
  const smart = body === 'smart';
  const running = useLiveActivity(conv)?.kind === 'smart-summary';
  const anySmart = summary.parts.some(Boolean);
  const palette = coverPalette(planet === 'moon' ? null : planet);

  // The lyric track (the body's width): covers are laid out at it, as the brief lays them out at its track.
  const root = useRef<HTMLDivElement>(null);
  const [track, setTrack] = useState(0);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const read = () => setTrack(el.clientWidth);
    read();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  // Covers: one per block with rich content; the current one is the newest agent block's, shown full.
  const covers = useMemo(() => {
    const m = new Map<string, Cover>();
    if (!showCovers) return m;
    for (const l of sheet.lines) {
      const order = l.kind === 'stretch' ? stretches.findIndex(s => s.row === l.key) : -1;
      const cover = coverOf(view, l, order >= 0 ? summary.parts[order] : undefined);
      if (cover) m.set(l.key, cover);
    }
    return m;
  }, [view, sheet.lines, stretches, summary.parts, showCovers]);
  const lastAgent = lines.findLast(l => l.kind !== 'input' && l.kind !== 'goal');
  const current = lastAgent && covers.has(lastAgent.key) ? lastAgent.key : undefined;
  const bright = [lines.at(-1)?.key, current].filter((k): k is string => !!k);

  // The brief's lyric sheet: every block on its own spring, a screen at a time (lyricSheet.ts, as BriefView drives it).
  const [sheetView, setSheetView] = useState<SheetView>({ page: 0, newCount: 0, visible: [] });
  const oldest = useRef(onOldest);
  oldest.current = onOldest;
  /** A turn waiting for older history: the first block when it was asked for. */
  const pending = useRef<string | null>(null);
  const loadingRef = useRef(loadingOlder);
  loadingRef.current = loadingOlder;
  // Buffer (S3002-01, the 9th's rule in paging.ts useTranscriptEdges: a view holds two viewports, at least one of them
  // above the one read): while less than a screen of history stands above the screen shown, load the next older page.
  // On the sheet's targets (where every block is going), read after each layout; it stops when nothing older is left.
  const buffer = () => {
    if (loadingRef.current || !oldest.current) return;
    const st = engine.state(), first = st.blocks[0];
    const screen = st.bottom - st.top;
    if (!first || !Number.isFinite(first.t) || screen <= 0) return;
    if (st.top - first.t < screen) oldest.current();
  };
  const keys = lines.map(l => l.key);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const engine = useMemo(() => new LyricSheet(conv, setSheetView, () => {
    // Asked for now, or already on its way (a prefetch): the turn follows when it is in.
    if (oldest.current?.() || loadingRef.current) pending.current = keysRef.current[0] ?? '';
  }), [conv]);
  engine.reduce = reduce;
  useEffect(() => {
    sheets.set(conv, engine);
    if (sheetRef) sheetRef.current = engine;
    return () => {
      if (sheets.get(conv) === engine) sheets.delete(conv);
      if (sheetRef?.current === engine) sheetRef.current = null;
      engine.dispose();
    };
  }, [conv, engine, sheetRef]);
  const blocks = useRef(new Map<string, HTMLElement>());
  // The sheet's height: its blocks stacked as the sheet stacks them (heights + LYRIC.gap), asked of the Peek's flex
  // column; what the column gives (the Peek at its maximum gives less) is the screen.
  const fit = () => {
    const el = root.current;
    if (!el) return;
    let sum = 0, n = 0;
    for (const k of keysRef.current) {
      const b = blocks.current.get(k);
      if (b) { sum += b.offsetHeight; n++; }
    }
    const want = `${Math.ceil(SHEET_TOP + sum + LYRIC.gap * Math.max(0, n - 1) + SHEET_FOOT)}px`;
    if (el.style.height !== want) el.style.height = want;
    engine.setFrame(SHEET_TOP, el.clientHeight - SHEET_FOOT);
  };
  const ro = useMemo(() => typeof ResizeObserver === 'undefined' ? null
    : new ResizeObserver(() => { fit(); engine.remeasure(); buffer(); }), [engine]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => ro?.disconnect(), [ro]);
  useLayoutEffect(() => {
    const el = root.current;
    if (el) ro?.observe(el);
  }, [ro]);
  const binders = useRef(new Map<string, (el: HTMLDivElement | null) => void>());
  const bind = (key: string) => {
    let fn = binders.current.get(key);
    if (!fn) {
      fn = (el: HTMLDivElement | null) => {
        engine.bind(key, el);
        if (el) { blocks.current.set(key, el); ro?.observe(el); }
        else { blocks.current.delete(key); binders.current.delete(key); }
      };
      binders.current.set(key, fn);
    }
    return fn;
  };
  useLayoutEffect(() => {
    fit();
    engine.sync(keys, bright);
    // Older history asked for at the oldest screen: once it is in (blocks above the old first one), turn to it.
    if (pending.current !== null && !loadingOlder) {
      const was = pending.current;
      pending.current = null;
      if (keys[0] !== was) engine.older();
    }
    buffer();
  });

  return (
    <div ref={root} className="oc-brief oc-brief-peek" data-brief-body={smart && (anySmart || running) ? 'smart' : body}
      data-peek-body={conv} data-peek-sheet data-page={sheetView.page} data-sheet-top={SHEET_TOP} data-sheet-foot={SHEET_FOOT}
      style={{ '--pk-trim': `${Math.round(LYRIC.gap * PEEK_K) - LYRIC.gap}px` } as CSSProperties}>
      <div className="oc-peek-sheet" style={{ top: SHEET_TOP }}>
      {lines.map(l => {
        const me = l.kind === 'input' || l.kind === 'goal';
        const cover = covers.get(l.key);
        const order = l.kind === 'stretch' ? stretches.findIndex(s => s.row === l.key) : -1;
        const part = smart && order >= 0 ? summary.parts[order] : undefined;
        const rewriting = smart && order >= 0 && summary.rewriting[order];
        const worked = l === lastAgent && l.kind === 'stretch' ? l.note : undefined;
        const text = part ? part.lead : l.text;
        let words: ReactNode;
        if (text == null) words = <span className="oc-bl-dots" aria-label={t('Working')}><i /><i /><i /></span>;
        else if (order < 0 || !smart) words = hanText(text);
        else words = <SummaryText rule={hanText(l.text ?? '')} smart={part && `lead:${part.lead}`} order={order} width={track}
          reduce={reduce} text={part && <span className="oc-smart-lyric">{hanText(part.lead)}</span>} />;
        return (
          <div key={l.key} ref={bind(l.key)} className="oc-bw" data-block={l.key}>
            <div data-brief-line={l.key} data-kind={l.kind} data-rewriting={rewriting || undefined}
              className={`oc-bl ly${me ? ' me' : ''}${!me && !smart ? ' orig' : ''}${part ? ' smart' : ''}${rewriting ? ' rewriting' : ''}${cover ? ' has-file-cover' : ''}${l.kind === 'ask' ? ' ask' : ''}`}>
              <div className="oc-bl-in">
                {worked && <div className="oc-bl-note">{workedLabel(worked, lang)}</div>}
                {/* Laid out at track / K and zoomed by K (dock.css): the brief's cover, the Peek's size. */}
                {cover && track > 0 && <CoverHead cover={cover} palette={palette} width={track / PEEK_K} full={l.key === current} />}
                <div className="oc-bl-text">
                  {words}
                  {l.kind !== 'ask' && l.directives && <DirectiveExtras values={l.directives} annotations={l.annotations} citations={false} />}
                </div>
              </div>
            </div>
          </div>
        );
      })}
      </div>
      {sheetView.page > 0 && sheetView.newCount > 0 && (
        <button type="button" className="oc-peek-new" data-no-switch onClick={() => engine.toLive()}>
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M6 2v8M2.5 6.5L6 10l3.5-3.5" />
          </svg>
          {t('{n} new', { n: sheetView.newCount })}
        </button>
      )}
    </div>
  );
}

/** The lead the capsule shows when nothing runs (Peek.tsx's own: the working dots or a mark that needs the user). */
export type PeekLead = { kind: 'dots' } | { kind: 'mark'; tone: string; mark: string } | null;

/** One phase per content layer (NotifyController's Layer): k 0..1 toward `to`, after `delay`. */
interface Layer { k: number; to: 0 | 1; delay: number }

export function PeekCapsule({ conv, title, lead, className }: { conv: ConvId; title: string; lead: PeekLead; className?: string }) {
  const t = useT();
  const task = useLiveActivity(conv);
  const drawn = useShownActivity(conv);
  // What is being said and its serial: start and end are said once (2.4 s / 3 s, kept out while the pointer rests on
  // it); a step only changes the words of the one that is out, never its time.
  const [said, setSaid] = useState<{ n: Notice; serial: number } | null>(null);
  const say = said?.n ?? null;
  const [hover, setHover] = useState(false);
  // The goal's opening: the brief island's hover intent (S0201-04 titleIsland.tsx, the Dock mini peek's HoverIntent).
  // A timer through the wait and the grace, then a frame or two until the intent has turned: nothing runs at rest.
  const intent = useMemo(() => new HoverIntent<ConvId>(), []);
  const [goalHover, setGoalHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const wake = useRef({ timer: 0, raf: 0 });
  const [dwelt, setDwelt] = useState(false);
  useEffect(() => onActivity(e => {
    if (e.task.conv !== conv) return;
    if (e.type === 'cancel') { setSaid(s => (s?.n.activity?.id === e.task.id ? null : s)); return; }
    if (e.type === 'step') {
      setSaid(s => {
        const n = s?.n.activity?.id === e.task.id && s.n.activity.state === 'running' ? activityNotice(e.task) : null;
        return n && s ? { n, serial: s.serial } : s;
      });
      return;
    }
    // Only the task the capsule shows speaks through it (board 2: other tasks are Constellation plates).
    if (!e.capsule) return;
    const n = activityNotice(e.task);
    if (n && noticeAllowed(n)) setSaid(s => ({ n, serial: (s?.serial ?? 0) + 1 }));
  }), [conv]);
  const holdS = say?.hold ?? 0, serial = said?.serial ?? 0;
  useEffect(() => {
    if (!serial || hover) return;
    const t = window.setTimeout(() => setSaid(s => (s?.serial === serial ? null : s)), holdS * 1000);
    return () => window.clearTimeout(t);
  }, [serial, holdS, hover]);
  // Hover opens it after DWELL (0.28 s) while something runs; it folds GRACE (0.14 s) after the pointer leaves.
  useEffect(() => {
    const t = window.setTimeout(() => setDwelt(hover), (hover ? N.DWELL : N.GRACE) * 1000);
    return () => window.clearTimeout(t);
  }, [hover]);
  const hoverNotice = useMemo(() => (dwelt && task && noticeAllowed({ urgent: false, conv }) ? activityNotice(task) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dwelt, task?.id, task?.done, task?.total, conv]);
  const want = say ?? hoverNotice;
  const [shown, setShown] = useState<Notice | null>(null);
  if (want && want !== shown) setShown(want);
  // S0201-08: the goal rides in the capsule (line two); hovered with nothing running, it opens to the whole goal (the
  // brief's island opens the same way). A live activity keeps the bloom for itself.
  const goal = useGoal(conv);
  const goalOpen = !want && !task && !!goal && (goalHover || focused);
  useEffect(() => () => { window.clearTimeout(wake.current.timer); cancelAnimationFrame(wake.current.raf); }, []);
  const [bloomKind, setBloomKind] = useState<'notice' | 'goal'>('notice');
  const kind = want ? 'notice' : goalOpen ? 'goal' : null;
  if (kind && kind !== bloomKind) setBloomKind(kind);

  const island = useRef<HTMLDivElement>(null);
  const compact = useRef<HTMLDivElement>(null);
  const bloom = useRef<HTMLDivElement>(null);
  const [slotW, setSlotW] = useState(0);
  const open = !!want || goalOpen;
  const m = useRef<{ w: Spr; h: Spr; r: Spr; layers: { compact: Layer; bloom: Layer }; open: boolean; loop: Loop | null;
    step: ((dt: number) => boolean) | null; goal: boolean; island: boolean }>(
    { w: new Spr(0), h: new Spr(27), r: new Spr(13.5), open: false, loop: null, step: null, goal: false, island: false,
      layers: { compact: { k: 1, to: 1, delay: 0 }, bloom: { k: 0, to: 0, delay: 0 } } }).current;
  // One spring loop for the capsule's glass and its two content layers; it runs only while something moves (rule 8).
  useLayoutEffect(() => {
    const tick = (dt: number) => {
      const el = island.current, cp = compact.current, bl = bloom.current;
      if (!el || !cp || !bl) return false;
      let more = false;
      const ch = cp.offsetHeight || 27;
      const room = el.closest('.oc-peek')?.getBoundingClientRect().width;
      if (room) bl.style.setProperty('--l4n-room', `${room - N.SIDE}px`);
      // The goal opens to the brief island's open size x PEEK_K, never past the Peek less SIDE; its words wrap there.
      const open = m.open ? (m.goal ? PEEK_ISLAND.openW : N.BLOOM.w) : 0;
      if (room) bl.style.setProperty('--pk-goal-w', `${Math.floor(Math.min(PEEK_ISLAND.openW, room - N.SIDE)) - 32}px`);
      const W = m.open ? Math.floor(Math.min(open, room ? room - N.SIDE : open)) : cp.offsetWidth;
      const H = m.open ? Math.max(m.goal ? PEEK_ISLAND.openH : N.BLOOM.h, bl.offsetHeight) : ch;
      const R = m.open ? (m.goal ? PEEK_ISLAND.r : N.BLOOM.r) : m.island ? PEEK_ISLAND.r : ch / 2;
      const opening = m.open && H >= m.h.x;
      if (m.w.step(W, dt, opening ? N.OPEN_W : N.CLOSE_W)) more = true;
      if (m.h.step(H, dt, opening ? N.OPEN_H : N.CLOSE_H)) more = true;
      if (m.r.step(R, dt, opening ? N.OPEN_H : N.CLOSE_H)) more = true;
      // One visible text plane at a time: the entering layer moves only once the leaving one is gone.
      const L = m.layers;
      const entering = m.open ? L.bloom : L.compact, leaving = m.open ? L.compact : L.bloom;
      for (const layer of [leaving, entering]) {
        if (layer.delay > 0) { layer.delay -= dt; more = true; continue; }
        if (layer === entering && leaving.k > 0) { more = true; continue; }
        if (layer.k !== layer.to) { layer.k = phase(layer.k, layer.to, dt, N.IN, N.OUT); more = true; }
      }
      const w = m.w.x, h = m.h.x;
      el.style.width = `${w.toFixed(2)}px`;
      el.style.height = `${h.toFixed(2)}px`;
      el.style.marginLeft = `${(-w / 2).toFixed(2)}px`;
      el.style.borderRadius = `${Math.min(m.r.x, h / 2, w / 2).toFixed(2)}px`;
      for (const [node, layer, isBloom] of [[cp, L.compact, false], [bl, L.bloom, true]] as const) {
        const op = sm(layer.k);
        const size = { w: node.offsetWidth, h: node.offsetHeight };
        // The bloom's words fit the growing glass (no line cut mid-morph), as a Pulse's do.
        const fit = isBloom ? clamp(Math.min(w / Math.max(1, size.w), h / Math.max(1, size.h)), 0, 1) : 1;
        node.style.opacity = op.toFixed(3);
        node.style.filter = op > 0 && op < 1 ? `blur(${((1 - op) * N.BLUR).toFixed(2)}px)` : 'none';
        node.style.transform = `translateX(${((w - size.w) / 2).toFixed(2)}px) scale(${(lerp(N.SCALE, 1, op) * fit).toFixed(4)})`;
        node.style.pointerEvents = op > 0.6 ? '' : 'none';
      }
      return more;
    };
    m.loop = new Loop(tick);
    m.step = tick;
    return () => { m.loop?.stop(); m.loop = null; m.step = null; };
  }, [m]);
  useLayoutEffect(() => {
    const cp = compact.current;
    if (!cp) return;
    const cw = cp.offsetWidth;
    if (cw !== slotW) setSlotW(cw);
    m.island = !!goal;
    m.goal = bloomKind === 'goal';
    if (!m.w.x) { m.w.set(cw); m.h.set(cp.offsetHeight || 27); m.r.set(goal ? PEEK_ISLAND.r : (cp.offsetHeight || 27) / 2); }
    // Pulse content phases (macOS PulseContentPhase via NotifyController.setMode): the outgoing words leave at once,
    // the incoming wait DELAY_OPEN (0.06 s) opening or DELAY_COMPACT (0.14 s) going back.
    if (m.open !== open) {
      m.open = open;
      m.layers.compact = { ...m.layers.compact, to: open ? 0 : 1, delay: open ? 0 : N.DELAY_COMPACT };
      m.layers.bloom = { ...m.layers.bloom, to: open ? 1 : 0, delay: open ? N.DELAY_OPEN : 0 };
    }
    // Written now, so the first painted frame already has the capsule's shape; then it moves on its loop.
    if (m.step?.(0)) m.loop?.kick();
  });

  const ring = !!drawn;
  const ringLeads = ring && lead?.kind !== 'mark';
  const n = shown;
  const clock = () => performance.now() / 1000;
  const stopWake = () => {
    window.clearTimeout(wake.current.timer);
    cancelAnimationFrame(wake.current.raf);
    wake.current = { timer: 0, raf: 0 };
  };
  // Open while the hover counts (on it past the threshold, or in the grace after leaving).
  const sync = (poll = false) => {
    wake.current = { timer: 0, raf: 0 };
    const f = intent.frame(clock());
    setGoalHover(f.live ? f.committed : f.phase === 'grace');
    const turning = f.key !== null && (f.live ? !f.committed : f.phase === 'grace');
    if (poll && turning) wake.current.raf = requestAnimationFrame(() => sync(true));
  };
  const enter = () => {
    setHover(true);
    const t = clock();
    intent.enter(conv, t);
    stopWake();
    if (intent.frame(t).committed) sync();
    else wake.current.timer = window.setTimeout(() => sync(true), INTENT_MS);
  };
  const leave = () => {
    setHover(false);
    const t = clock();
    intent.leave(conv, t);
    stopWake();
    sync();
    if (intent.frame(t).phase === 'grace') wake.current.timer = window.setTimeout(() => sync(true), HOVER.grace * 1000);
  };
  return (
    <div className={`oc-peek-isl-slot${goal ? ' has-goal' : ''}${className ? ' ' + className : ''}`} style={{ width: slotW || undefined }}
      data-peek-capsule={conv} data-open={open ? (goalOpen ? 'goal' : true) : undefined}>
      <div ref={island} className="oc-peek-isl" onPointerEnter={enter} onPointerLeave={leave}
        onPointerDown={() => { if (!intent.frame(clock()).committed) { intent.reset(); stopWake(); } }}
        tabIndex={goal ? 0 : -1} aria-label={goal ? t('{title}. Goal: {goal}', { title, goal: goal.line }) : undefined}
        onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setFocused(true); }} onBlur={() => setFocused(false)}>
        <div ref={compact} className={`oc-peek-isl-c${goal ? ' has-goal' : ''}`}>
          <div className="oc-peek-isl-row">
            {ringLeads ? <ActivityRing frac={drawn.done / drawn.total} />
              : lead?.kind === 'dots' ? <span className="oc-dots">···</span>
              : lead?.kind === 'mark' ? <span className={`oc-mark oc-tone-${lead.tone}`}>{lead.mark}</span> : null}
            <span className="oc-peek-isl-t">{title}</span>
            <span className="oc-chev">›</span>
            {ring && (
              <span className="oc-peek-isl-activity" data-head-activity={drawn.kind}>
                {!ringLeads && <ActivityRing frac={drawn.done / drawn.total} />}
                <CountRoll text={countText(drawn)} />
              </span>
            )}
          </div>
          {goal && (
            <span className="oc-peek-isl-goal" data-goal-line={goal.smart ? 'smart' : 'local'}>
              <TargetMark />
              <GoalLine line={goal.line} />
            </span>
          )}
        </div>
        <div ref={bloom} className="oc-peek-isl-b" aria-hidden={!open || undefined}>
          {bloomKind === 'goal' && goal ? (
            <div className="oc-peek-goalfull" data-peek-goal-full>
              <span className="oc-peek-goal-eye"><TargetMark />{t('GOAL')}</span>
              <span className="oc-peek-goal-text">{hanText(goal.text)}</span>
            </div>
          ) : n?.activity && (
            <div className="l4n-row" data-activity={n.activity.state}>
              <span className="l4n-ic l4n-ic-activity">
                {n.activity.state === 'ready' ? <ActivityCheck />
                  : n.activity.state === 'failed' ? <span className="l4n-ic l4n-ic-err">!</span>
                  : <ActivityRing frac={n.activity.done / n.activity.total} size={16} />}
              </span>
              <div className="l4n-text">
                <div className="l4n-small l4n-title"><span className="l4n-title-t">{title}</span></div>
                <div className="l4n-mainrow"><span className={n.activity.state === 'failed' ? 'l4n-main l4n-err' : 'l4n-main'}>{noticeText(n)}</span></div>
              </div>
              {n.activity.state === 'running' && <CountRoll text={countText(n.activity)} />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

