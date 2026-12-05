import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type WheelEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useMock } from '../mock/engineStore';
import { CONTENT_GAUSSIAN } from '../organic/flight/contentGaussian';
import { BRIEF, briefFrame } from '../organic/layout/geometry';
import { ScrollEdge, EDGE_BOTTOM, EDGE_BOTTOM_H, EDGE_TOP_HELD, edgeMask } from '../organic/columns/scrollEdge';
import { bleedText } from '../organic/columns/bleed';
import { bodyOf } from '../celestial/allocation';
import { oc, useOC } from '../store';
import type { ConvId } from '../store/types';
import { briefSheet, stateNote, summaryStretches, type BriefLine } from './brief';
import { SummaryText } from '../summary/BriefSummary';
import { useSummary } from '../summary/useSummary';
import { setBriefBody, useBriefBody, type BriefBody } from '../summary/briefView';
import { useLiveActivity } from '../organic/notify/activity';
import { useLang, useT } from '../i18n';
import { workedLabel } from './longindex/model';
import { Spinner } from './icons';
import { DirectiveExtras } from './Directives';
import { hanQuoteMarks, hanSplit, hanText } from './han';
import { useSwapClass } from './swap';
import { coverOf, type Cover } from './briefCovers';
import { coverPalette } from './coverPalette';
import { CoverHead } from './BriefCover';
import { LyricSheet, type SheetView } from './lyricSheet';
import { useGoalIsland } from './goalIsland';
import { register } from '../debug/api';
import { briefReadingKey, useBriefReading } from './briefReading';
import './brief.css';

/** Break chances inside a path or an identifier: after "/" and "_", and after a "." that a letter follows
 *  ("SidebarView.swift", "Scripts/lint-copy.sh"; not "0.1.2"). */
const PATH_BREAK = /(?<=\S[/_])(?=\S)|(?<=\w\.)(?=[A-Za-z])/;
let measure: CanvasRenderingContext2D | null | undefined;
const fitCache = new Map<string, ReactNode>();

/**
 * A word wider than the brief column (a narrow brief beside a sidechat pane is ~165 px) gets break chances at its
 * path and identifier seams, so it wraps as "SidebarView." + "swift", not "SidebarView.swif" + "t". Words that fit
 * stay whole and move to the next line as before; overflow-wrap: anywhere stays the last resort. Chinese quotes go
 * full width (han.tsx).
 */
function fitWords(text: string, width: number): ReactNode {
  if (!/[./_]/.test(text) || width <= 0) return hanText(text);
  const px = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--oc-brief-size')) || 20;
  const key = `${px}|${Math.round(width)}|${text}`;
  const hit = fitCache.get(key);
  if (hit !== undefined) return hit;
  if (measure === undefined) measure = document.createElement('canvas').getContext('2d');
  if (!measure) return hanText(text);
  // The brief's own face (brief.css: 700, letter-spacing -0.2px): --oc-font-display, which is SF Pro on Mac.
  const face = getComputedStyle(document.documentElement).getPropertyValue('--oc-font-display').trim()
    || '"Segoe UI Variable Display", "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif';
  measure.font = `700 ${px}px ${face}`;
  let changed = false;
  const marks = hanQuoteMarks(text);
  let at = 0;
  const out = text.split(/(\s+)/).map((w, i) => {
    const base = at;
    at += w.length;
    const whole = <Fragment key={i}>{hanSplit(w, marks, base)}</Fragment>;
    if (!/[./_]/.test(w) || measure!.measureText(w).width - 0.2 * w.length <= width) return whole;
    const parts = w.split(PATH_BREAK);
    if (parts.length < 2) return whole;
    changed = true;
    let pAt = base;
    return (
      <Fragment key={i}>
        {parts.map((p, j) => {
          const pb = pAt;
          pAt += p.length;
          return <Fragment key={j}>{j > 0 && <wbr />}{hanSplit(p, marks, pb)}</Fragment>;
        })}
      </Fragment>
    );
  });
  const res = changed ? out : hanText(text);
  if (fitCache.size > 400) fitCache.clear();
  fitCache.set(key, res);
  return res;
}

const sharp = { opacity: 1, filter: 'none' };
const blurred = { opacity: 0, filter: `blur(${CONTENT_GAUSSIAN.radius}px)` };
const contentTransition = { duration: CONTENT_GAUSSIAN.duration, ease: [1 / 3, 0, 2 / 3, 1] } as const;

/** Blocks laid out at a time from the newest (a window grows by this much at the oldest page; see BriefInner). */
const SHEET_WINDOW = 120;
/** Board setMode: the whole column blurs and fades to .25 (.28 s), the content swaps after 200 ms, then comes back. */
const SWAP = { at: 200, back: 260 } as const;

const sheets = new Map<ConvId, LyricSheet>();
// Debug and checks (rule 12: never throws): a brief's page and springs, and page turns as the wheel would make them.
register('brief.sheet', (conv?: unknown) => (typeof conv === 'string' ? sheets.get(conv)?.state() ?? null : null));
register('brief.page', (conv?: unknown, dir?: unknown) => {
  const s = typeof conv === 'string' ? sheets.get(conv) : undefined;
  if (!s) return null;
  if (dir === 'older') s.older(); else if (dir === 'newer') s.newer(); else if (dir === 'live') s.toLive();
  return s.state().page;
});

export const BriefInner = memo(function BriefInner({ conv, width, height }: { conv: ConvId; width: number; height: number }) {
  const c = useOC(s => s.conversations[conv]);
  const tone = useOC(s => s.settings.briefTone);
  const complete = useOC(s => s.source === 'mock' || !s.coreHistory[conv]?.hasOlder);
  const planet = useOC(s => bodyOf(s, conv));
  const reduce = !!useReducedMotion();
  const transition = reduce ? { duration: 0 } : contentTransition;
  const browsable = useOC(s => s.mode === 'organic' && s.layout.arrangement === 'auto' &&
    s.layout.full !== conv && s.layout.columns.includes(conv));
  const body = useBriefBody(conv);
  const grow = useGoalIsland(s => s[conv] ?? 0);
  const frame = briefFrame(height);
  const bleedTop = frame.switchTop + BRIEF.switchH + grow, bleedBot = height - frame.barTop;
  const sheetRef = useCallback((el: HTMLDivElement | null) => bleedText(el, 'brief', bleedTop, bleedBot), [bleedTop, bleedBot]);
  const track = Math.max(60, width - 2 * BRIEF.pad);
  const palette = coverPalette(planet === 'moon' ? null : planet);
  // Debug panel "File covers" (W2-02): covers can be switched off to compare.
  const showCovers = useMock(s => s.richBrief);

  // S0201-14: the sheet's own words (state notes, placeholders) are translated when it is built: rebuilt per language.
  const t = useT();
  const lang = useLang();
  const sheet = useMemo(() => briefSheet(c, tone, complete), [c, tone, complete, t]); // eslint-disable-line react-hooks/exhaustive-deps
  // A very long conversation is laid out in windows of SHEET_WINDOW blocks from the newest, one more window each time
  // the reader reaches the oldest page laid out (blocks above are added on top, which moves nothing: the sheet stacks
  // from its bottom), so a brief never mounts thousands of blocks.
  const [laidOut, setLaidOut] = useState(SHEET_WINDOW);
  const lines = useMemo(() => sheet.lines.slice(-laidOut), [sheet.lines, laidOut]);
  const more = useRef(false);
  more.current = sheet.lines.length > lines.length;
  const [view, setView] = useState<SheetView & { turnAt?: number }>({ page: 0, newCount: 0, visible: [] });
  const engine = useMemo(() => {
    const e = new LyricSheet(conv, v => setView(prev => ({ ...v, turnAt: v.page !== prev.page ? performance.now() : prev.turnAt })),
      () => {
        // At the oldest page laid out: lay out the next window; at the oldest loaded one, page in older history (live
        // Core). The next wheel turn reads it.
        if (more.current) { setLaidOut(n => n + SHEET_WINDOW); return; }
        const history = oc().coreHistory[conv];
        if (history?.hasOlder && !history.loading && !history.error) oc().loadCoreHistory?.(conv, true);
      });
    return e;
  }, [conv]);
  engine.reduce = reduce;
  useEffect(() => {
    sheets.set(conv, engine);
    return () => { if (sheets.get(conv) === engine) sheets.delete(conv); engine.dispose(); };
  }, [conv, engine]);

  // Smart summaries: every block shows its own once written; requests go out for the blocks on screen only (the
  // newest page at once, an older page after its dwell).
  const briefLines = useMemo(() => lines.filter((l): l is BriefLine => l.kind !== 'ask'), [lines]);
  const stretches = useMemo(() => summaryStretches(c, briefLines), [c, briefLines]);
  const onScreen = view.visible.length ? view.visible : lines.slice(-6).map(l => l.key);
  const want = stretches.filter(s => onScreen.includes(s.row)).map(s => s.id);
  const summary = useSummary(conv, stretches, view.page > 0 ? { wheelAt: view.turnAt } : undefined, 'brief', want,
    sheet.goal?.text);
  const running = useLiveActivity(conv)?.kind === 'smart-summary';
  const anySmart = summary.parts.some(Boolean);
  const smart = body === 'smart';

  // Covers: one per block with rich content; the current one is the newest agent block's, shown full.
  const covers = useMemo(() => {
    const m = new Map<string, Cover>();
    if (!c || !showCovers) return m;
    for (const l of lines) {
      const order = l.kind === 'stretch' ? stretches.findIndex(s => s.row === l.key) : -1;
      const cover = coverOf(c, l, order >= 0 ? summary.parts[order] : undefined);
      if (cover) m.set(l.key, cover);
    }
    return m;
  }, [c, lines, stretches, summary.parts, showCovers]);
  const lastAgent = lines.findLast(l => l.kind !== 'input' && l.kind !== 'goal');
  const current = lastAgent && covers.has(lastAgent.key) ? lastAgent.key : undefined;
  const newest = lines.at(-1);
  const bright = [newest?.key, current].filter((k): k is string => !!k);
  const dots = !!newest && newest.kind === 'stretch' && newest.text == null;
  const note = stateNote(sheet.state, dots);

  // Board setMode: blur the column, swap after 200 ms (a cut, on the newest page), let it clear. Timed on the animation
  // clock (rAF and performance.now, only for these 260 ms) so the swap keeps its place in the blur frame by frame.
  const [swapping, setSwapping] = useState(false);
  const swapRaf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(swapRaf.current), []);
  const pick = (b: BriefBody) => {
    if (b === body) return;
    cancelAnimationFrame(swapRaf.current);
    if (reduce) { engine.cut(); setBriefBody(conv, b); return; }
    setSwapping(true);
    const start = performance.now();
    let swapped = false;
    const step = () => {
      const t = performance.now() - start;
      if (!swapped && t >= SWAP.at) { swapped = true; engine.cut(); setBriefBody(conv, b); }
      if (t >= SWAP.back) { setSwapping(false); return; }
      swapRaf.current = requestAnimationFrame(step);
    };
    swapRaf.current = requestAnimationFrame(step);
  };

  // Content swapped (the debug panel's long conversation): the views fade; the sheet starts at the newest page.
  const swapCls = useSwapClass(conv, () => engine.toLive());

  // Lay the sheet out after every render, and again whenever a block changes height (a cover shrinking, a smart line
  // arriving), so each spring follows.
  engine.setFrame(frame.top, frame.bottom);
  const keys = lines.map(l => l.key);
  // The full column's reading place (TranscriptView remembers it): a brief that arrives opens on the page that shows it,
  // so it reads on where the transcript was and the column flight lands where its lines are (flights.ts pairs them).
  const scope = useOC(s => s.coreScope);
  const opened = useRef(false);
  useLayoutEffect(() => {
    engine.sync(keys, bright);
    if (opened.current) return;
    opened.current = true;
    const anchor = useBriefReading.getState()[briefReadingKey(conv, scope)]?.anchor;
    if (!anchor || !c) return;
    const turnOf = new Map(c.items.map(item => [item.id, item.turnId]));
    const all = sheet.lines;
    const i = all.findLastIndex(l => turnOf.get(l.key.slice(l.key.indexOf(':') + 1)) === anchor.turnId);
    if (i < 0) return;
    // Beyond the window laid out: widen it first (the reveal runs on the next layout).
    if (all.length - i > laidOut) { setLaidOut(all.length - i + 8); opened.current = false; return; }
    engine.reveal(all[i].key);
  });
  const ro = useMemo(() => typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => engine.remeasure()), [engine]);
  useEffect(() => () => ro?.disconnect(), [ro]);
  // One ref callback per block for its lifetime (a new one each render would unbind and rebind it every render).
  const binders = useRef(new Map<string, (el: HTMLDivElement | null) => void>());
  const bind = (key: string) => {
    let fn = binders.current.get(key);
    if (!fn) {
      fn = (el: HTMLDivElement | null) => {
        engine.bind(key, el);
        if (el) ro?.observe(el);
        else binders.current.delete(key);
      };
      binders.current.set(key, fn);
    }
    return fn;
  };

  // Wheel and keys: one swipe, one wheel run or one PageUp / PageDown is one page (lyricSheet.ts).
  const onWheel = (event: WheelEvent) => {
    if (!browsable || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY) return;
    engine.wheel(event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1));
  };
  const hovered = useRef(false);
  useEffect(() => {
    if (!browsable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
      const t = e.target as Element | null;
      const mine = !!t?.closest?.(`[data-brief="${CSS.escape(conv)}"]`);
      if (!mine && (!hovered.current || t?.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"]'))) return;
      const older = e.key === 'PageUp' || (mine && e.key === 'ArrowUp');
      const newer = e.key === 'PageDown' || (mine && e.key === 'ArrowDown');
      if (!older && !newer) return;
      e.preventDefault();
      if (older) engine.older(); else engine.newer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [browsable, conv, engine]);

  // No request yet (a new, empty conversation): nothing at all (C-L4-4); L4's empty-column placeholder speaks for it.
  if (!sheet.goal && !lines.length) return <div className={`oc-brief oc-lyrics${swapCls}`} style={{ width, height }} />;

  const edgeTop = frame.edge + grow;
  // The text's fade at rest (the open island covers what its growth would add).
  const sheetMask = edgeMask({ spec: EDGE_TOP_HELD, height: frame.edge }, { spec: EDGE_BOTTOM, height: EDGE_BOTTOM_H });
  return (
    <div className={`oc-brief oc-lyrics${swapCls}`} style={{ width, height }} data-brief={conv}
      data-brief-body={smart && (anySmart || running) ? 'smart' : body} onWheel={browsable ? onWheel : undefined}>
      <div className="oc-brief-hit" style={{ top: frame.hitTop, height: Math.max(0, frame.hitBottom - frame.hitTop) }}
        tabIndex={browsable ? 0 : -1} aria-label={t('Brief')} onPointerEnter={() => { hovered.current = true; }}
        onPointerLeave={() => { hovered.current = false; }} />
      {/* The text fades under the edges by the edges' own curve (D1 edgeMask): nothing painted on the canvas, so no darker
          slab with sides over the window's washes. Nothing inside uses backdrop-filter (the mask is a backdrop root). */}
      <div ref={sheetRef} className="oc-brief-sheet" style={{ WebkitMaskImage: sheetMask, maskImage: sheetMask,
        ['--oc-edge-mask' as string]: sheetMask, ['--oc-bf-top' as string]: `${bleedTop}px`, ['--oc-bf-bot' as string]: `${bleedBot}px` }}>
      <div className={`oc-brief-lines${swapping ? ' swap' : ''}`} style={{ left: BRIEF.pad, right: BRIEF.pad, top: frame.top }}>
        {lines.map((l, i) => {
          const me = l.kind === 'input' || l.kind === 'goal';
          const cover = covers.get(l.key);
          const order = l.kind === 'stretch' ? stretches.findIndex(s => s.row === l.key) : -1;
          const part = smart && order >= 0 ? summary.parts[order] : undefined;
          const rewriting = smart && order >= 0 && summary.rewriting[order];
          const last = i === lines.length - 1;
          const worked = l === lastAgent && l.kind === 'stretch' ? l.note : undefined;
          const text = part ? part.lead : l.text;
          return (
            <div key={l.key} ref={bind(l.key)} className="oc-bw" data-block={l.key}>
              <div data-brief-line={l.key} data-kind={l.kind} data-rewriting={rewriting || undefined}
                className={`oc-bl ly${me ? ' me' : ''}${!me && !smart ? ' orig' : ''}${part ? ' smart' : ''}${rewriting ? ' rewriting' : ''}${cover ? ' has-file-cover' : ''}${l.kind === 'ask' ? ' ask' : ''}`}>
                <div className="oc-bl-in">
                  {worked && <div className="oc-bl-note" data-smear="ink">{workedLabel(worked, lang)}</div>}
                  {/* S0201-12: a cover that comes later (older history brought the edit it shows) comes in through the
                      content gaussian where it stands, never at once (OC Design, DESIGN-ANSWER-S0201-12 item 2). */}
                  <AnimatePresence initial={false}>
                    {cover && (
                      <motion.div key="cover" initial={blurred} animate={sharp} exit={blurred} transition={transition}>
                        <CoverHead cover={cover} palette={palette} width={track} full={l.key === current} />
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <div className="oc-bl-text" data-smear="ink" style={{ position: 'relative' }}>
                    <AnimatePresence initial={false} mode="popLayout">
                      {text == null ? (
                        <motion.span key="dots" className="oc-bl-dots" aria-label={t('Working')}
                          initial={blurred} animate={sharp} exit={blurred} transition={transition}>
                          <i /><i /><i />
                        </motion.span>
                      ) : (
                        <motion.div key="words" initial={blurred} animate={sharp} exit={blurred} transition={transition}>
                          {order < 0 || !smart ? fitWords(text, track) : (
                            <SummaryText rule={fitWords(l.text ?? '', track)} smart={part && `lead:${part.lead}`} order={order}
                              width={track} reduce={reduce} text={part && <span className="oc-smart-lyric">{fitWords(part.lead, track)}</span>} />
                          )}
                          {l.kind !== 'ask' && l.directives && <DirectiveExtras values={l.directives} annotations={l.annotations} citations={false} />}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
                {last && (
                  <div className="oc-bl-state-slot">
                    <AnimatePresence initial={false}>
                      {note && (
                        <motion.div key={note.text} className={`oc-bl-state ${note.tone}`}
                          initial={blurred} animate={sharp} exit={blurred} transition={transition}>
                          {sheet.state === 'running' && <span data-smear="ink" style={{ display: 'inline-flex' }}><Spinner /></span>}
                          <span data-smear="ink">{note.text}</span>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      </div>
      <ScrollEdge side="top" height={edgeTop} spec={EDGE_TOP_HELD} sideFade={{ left: BRIEF.pad, right: BRIEF.pad }} dim={false}
        className="oc-brief-edge" style={{ transition: 'height .46s cubic-bezier(.32,.72,0,1)' }} />
      <ScrollEdge side="bottom" height={EDGE_BOTTOM_H} spec={EDGE_BOTTOM} sideFade={{ left: BRIEF.pad, right: BRIEF.pad }} dim={false}
        className="oc-brief-edge" />
      {(anySmart || running) && <BodySwitch body={body} top={frame.switchTop + grow} onPick={pick} />}
      <AnimatePresence>
        {view.page > 0 && view.newCount > 0 && (
          <motion.button key="new" type="button" className="oc-brief-new" style={{ top: frame.pillTop }} data-no-switch
            initial={{ opacity: 0, y: 8, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: 8, filter: 'blur(6px)' }} transition={{ duration: reduce ? 0 : 0.42, ease: [0.32, 0.72, 0, 1] }}
            onClick={() => engine.toLive()}>
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M6 2v8M2.5 6.5L6 10l3.5-3.5" />
            </svg>
            {view.newCount} new
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
});

function BodySwitch({ body, top, onPick }: { body: BriefBody; top: number; onPick: (b: BriefBody) => void }) {
  const t = useT();
  return (
    // Ink (motion/smear.ts): it smears with its column. It went with its form's gaussian before (S0201-02: a leaving
    // form now fades out sharp, WM09).
    <div className="oc-brief-switch" role="radiogroup" aria-label={t('Brief body')} data-no-switch data-smear="ink" style={{ top }}>
      {(['original', 'smart'] as const).map((b, i) => (
        <Fragment key={b}>
          {i > 0 && <span className="oc-brief-switch-bar" aria-hidden>｜</span>}
          <button type="button" role="radio" aria-checked={body === b} className={body === b ? 'on' : undefined}
            data-brief-switch={b} onClick={() => onPick(b)}>{b === 'smart' ? t('brief|Smart') : t('Original')}</button>
        </Fragment>
      ))}
    </div>
  );
}
