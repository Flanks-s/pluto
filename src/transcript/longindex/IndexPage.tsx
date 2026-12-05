// S0102-D3 (W6-37/40): the open index's centre and right, as the board LongIndex 0.4+ (0.4's layout): the selected
// stage's exchanges on one hairline (your words right-aligned small to its left, the answer large to its right, then
// "Worked for" and the file pills), and the stage itself in the right column (kicker, title, time, summary, outputs).
// The 7th's "You said" column is gone (W6-37).
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { animate, motion, useIsPresent, useMotionValue, useReducedMotion, usePresenceData, useTransform,
  type MotionValue } from 'motion/react';
import { formatWorked, outputKind, promptText, stageLead, workedLabel, type Exchange, type IndexOutput,
  type IndexTarget, type OutputKind, type Stage } from './model';
import { currentLang, useLang, useT, type Lang } from '../../i18n';
import type { IndexStageText } from './indexWire';
import { K, WORDS, smooth, spring, type Columns } from './layout';
import { SwapBox, blurOf, bzIn, progressOf, useSwap, type Swap } from './swap';

const formats = new Map<Lang, { calendar: Intl.DateTimeFormat; clock: Intl.DateTimeFormat }>();
function formatsFor(lang: Lang) {
  let f = formats.get(lang);
  if (!f) {
    const locale = lang === 'zh-Hans' ? 'zh-Hans' : 'en-GB';
    formats.set(lang, f = { calendar: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      clock: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) });
  }
  return f;
}
const c01 = (x: number) => Math.min(1, Math.max(0, x));

export function stageLabel(stage: number, count: number, length: number) {
  return count > 1 ? WORDS.stage(stage + 1, count) : WORDS.exchanges(length);
}

/** "27 Nov 12:06–12:40" within a day, "27 Nov 12:06 – 30 Nov 18:40" across days (board LongIndex `span`). */
export function spanOf(at?: number, end?: number, lang: Lang = currentLang()) {
  if (!at) return '';
  const { calendar, clock } = formatsFor(lang);
  const a = new Date(at);
  if (!end || end <= at) return calendar.format(a);
  const b = new Date(end);
  return a.toDateString() === b.toDateString() ? `${calendar.format(a)}–${clock.format(b)}` : `${calendar.format(a)} – ${calendar.format(b)}`;
}

export function stageSpan(entries: Exchange[], stage: Stage, lang?: Lang) {
  return spanOf(entries[stage.first]?.at, entries[stage.last]?.end ?? entries[stage.last]?.at, lang);
}

// ---- glyphs (board LongIndex 0.4+ / 0.4 `.ic` paths: one per kind; the kind is the glyph, never a colour) ----

const PATHS: Record<OutputKind, string> = {
  doc: 'M3.6 1.8h4.4l2.8 2.8v7.6H3.6zM8 1.8v2.8h2.8',
  img: 'M2.2 3h9.6v8H2.2zM2.6 10.2l3-3.1 2.4 2.4 1.6-1.6 2.2 2.2',
  zip: 'M3.6 1.8h6.8v10.4H3.6zM7 1.8v1.4M7 4v1.4M7 6.2v1.4M6.2 8.4h1.6v1.8H6.2z',
  code: 'M5 4 2.4 7 5 10M9 4l2.6 3L9 10M7.8 3 6.2 11',
  vid: 'M2 3.2h7.4v7.6H2zM9.4 6l2.6-1.6v5.2L9.4 8',
};
export function KindGlyph({ name }: { name: string }) {
  const kind = outputKind(name);
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"
      strokeLinecap="round" aria-hidden data-kind={kind}><path d={PATHS[kind]} /></svg>
  );
}
/** Board `.oc.mo .th`: a four-point star for what the model says the stage produced. */
function StarGlyph() {
  return <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M6 .8 7.1 4.9 11.2 6 7.1 7.1 6 11.2 4.9 7.1.8 6 4.9 4.9z" fill="rgba(255,255,255,.95)" /></svg>;
}
function Diff({ output }: { output: IndexOutput }) {
  if (!output.added && !output.removed) return null;
  return <span className="oc-li-diff">{!!output.added && <b>+{output.added}</b>}{!!output.added && !!output.removed && ' '}
    {!!output.removed && <s>−{output.removed}</s>}</span>;
}

/** Board `.chip`: a file pill under an answer. */
export function ChipInk({ output }: { output: IndexOutput }) {
  return <><span className="oc-li-chip-i"><KindGlyph name={output.name} /></span><span className="oc-li-chip-n">{output.name}</span><Diff output={output} /></>;
}

// ---- the centre: one stage's exchanges ----

interface PageProps {
  entries: Exchange[];
  stage: Stage;
  number: number;
  selected: number;
  hover: number;
  cols: Columns;
  top: number;
  bottom: number;
  /** Where the pointer was when the index opened (rows come in nearest first), or null for a stage change. */
  fromY: number | null;
  /** Board pageOff (the bump a stage change gives) and rub (the marker's lean at a stage's end). */
  bump: MotionValue<number>;
  rub: MotionValue<number>;
  /** Extra delay for every row (B: the card clears first). */
  delay: number;
  onJump: (target: IndexTarget) => void;
}

/** One stage's rows. A long stage scrolls so the selected row stays in the middle (board scrollFor). */
export function IndexPage(props: PageProps) {
  const lang = useLang();
  const { entries, stage, number, selected, hover, cols, top, bottom, fromY, bump, rub, delay, onJump } = props;
  const reduced = useReducedMotion();
  const present = useIsPresent();
  // The direction of a stage change (board side): rows of the arriving page rise from there; leaving ones go the other way.
  const side = (usePresenceData() as number | undefined) ?? 1;
  const list = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ y: number[]; h: number[]; cap: number[] } | null>(null);
  const scroll = useMotionValue(0);
  const markY = useMotionValue(0);
  const markH = useMotionValue(20);
  const placed = useRef(false);
  const rows = entries.slice(stage.first, stage.last + 1);
  const relative = Math.min(rows.length - 1, Math.max(0, selected - stage.first));

  useLayoutEffect(() => {
    const measure = () => {
      const els = [...(list.current?.children ?? [])] as HTMLElement[];
      if (!els.length) return;
      const next = { y: els.map(e => e.offsetTop), h: els.map(e => e.offsetHeight),
        cap: els.map(e => (e.querySelector('.oc-li-you') as HTMLElement | null)?.offsetHeight ?? 20) };
      setGeo(old => old && old.y.join() === next.y.join() && old.h.join() === next.h.join() && old.cap.join() === next.cap.join() ? old : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (list.current) observer.observe(list.current);
    return () => observer.disconnect();
  }, [rows.length, cols.capX, cols.ansW]);

  // Scroll and the marker follow the selected row on springs; the first placement (and reduced motion) jumps.
  useLayoutEffect(() => {
    if (!geo || !present) return;
    const room = bottom - top, end = geo.y.at(-1)! + geo.h.at(-1)!;
    const sy = end <= room ? 0 : c01((geo.y[relative] + geo.h[relative] / 2 - room / 2) / (end - room)) * (end - room);
    const my = geo.y[relative] + 5, mh = geo.cap[relative];
    if (!placed.current || reduced) {
      placed.current = true;
      scroll.jump(sy); markY.jump(my); markH.jump(mh);
      return;
    }
    const runs = [animate(scroll, sy, spring(K.SCROLL)), animate(markY, my, spring(K.MARK)), animate(markH, mh, spring(K.MARK))];
    return () => runs.forEach(r => r.stop());
  }, [geo, relative, top, bottom, present, reduced, scroll, markY, markH]);

  const y = useTransform([scroll, bump] as MotionValue<number>[], ([s, b]: number[]) => top - s + b);
  const markTop = useTransform([scroll, bump, rub, markY] as MotionValue<number>[], ([s, b, r, m]: number[]) => top - s + b + r + m);
  // Rows come in nearest the pointer first when the index opens (board STAG_Y), top down on a stage change (0.03 a row).
  const wait = (j: number) => {
    if (reduced) return 0;
    if (fromY == null) return .02 + Math.min(j, 8) * .03 + delay;
    const at = top + (geo?.y[j] ?? j * 80) - (geo ? scroll.get() : 0);
    return .02 + Math.min(.3, Math.abs(at - fromY) * K.STAG_Y) + delay;
  };
  const enter = { duration: reduced ? 0 : K.LINE_IN, ease: smooth };
  return (
    <div className="oc-li-page" inert={!present} data-stage-page={number}>
      <motion.div className="oc-li-mark" aria-hidden style={{ left: cols.divX - 1.5, y: markTop, height: markH }}
        initial={{ opacity: 0 }} animate={{ opacity: geo ? 1 : 0 }}
        exit={{ opacity: 0, transition: { duration: reduced ? 0 : .08 } }}
        transition={{ duration: reduced ? 0 : .16, delay: reduced ? 0 : .12 + delay }} />
      <motion.div className="oc-li-list" ref={list} style={{ y }}>
        {rows.map((entry, j) => {
          const i = stage.first + j, h = i === selected ? 1 : i === hover ? .35 : 0;
          return (
            <motion.div key={entry.user.id} className="oc-li-xrow" data-li-row={i} data-selected={i === selected || undefined}
              initial={{ opacity: 0, y: K.RISE * side, filter: `blur(${K.BLUR}px)` }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)', transition: { ...enter, delay: wait(j) } }}
              exit={{ opacity: 0, y: -K.RISE * side, filter: `blur(${K.BLUR}px)`,
                transition: { duration: reduced ? 0 : K.LINE_OUT, ease: smooth, delay: reduced ? 0 : Math.min(j, 8) * .012 } }}>
              <motion.button type="button" className="oc-li-you" data-steer={entry.steer || undefined}
                data-attachment={!entry.request || undefined} title={promptText(entry, lang)}
                animate={{ opacity: .5 + .5 * h }} transition={spring(K.HI)} onClick={() => onJump(entry.user)}>
                {promptText(entry, lang)}
              </motion.button>
              <div className="oc-li-ans">
                <motion.button type="button" className="oc-li-ans-t" animate={{ opacity: .42 + .58 * h }} transition={spring(K.HI)}
                  onClick={() => onJump(entry.answer ?? entry.user)}>
                  {entry.excerpt || entry.answerText?.split('\n', 1)[0] || ''}
                </motion.button>
                {entry.worked && <div className="oc-li-ans-n">{workedLabel(entry.worked, lang)}</div>}
                {entry.outputs.length > 0 && (
                  <div className="oc-li-chips">
                    {entry.outputs.map((output, k) => (
                      <button type="button" key={`${output.path}:${k}`} className="oc-li-chip" title={output.path}
                        onClick={() => onJump(entry.answer ?? entry.user)}><ChipInk output={output} /></button>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          );
        })}
      </motion.div>
    </div>
  );
}

// ---- the right: the stage itself ----

const MAX_FILES = 8;

/** Board `.st`: the stage's kicker, title, time and worked, summary, and what it produced. Until the summary lands
 *  the title is the stage's first sentence in your words (19 px grey) and the summary its last answer (grey). */
export function StageDetail({ entries, stage, number, count, text, cols, top, bottom, tint, delay, onJump }: {
  entries: Exchange[];
  stage: Stage;
  number: number;
  count: number;
  text?: IndexStageText;
  cols: Columns;
  top: number;
  bottom: number;
  tint: string;
  delay: number;
  onJump: (target: IndexTarget) => void;
}) {
  const t = useT();
  const lang = useLang();
  const reduced = useReducedMotion();
  const present = useIsPresent();
  const side = (usePresenceData() as number | undefined) ?? 1;
  const swap = useSwap(!!text);
  const rows = entries.slice(stage.first, stage.last + 1);
  const files = stage.outputs;
  // What the model names that is not one of the files already listed (the file cards say those).
  const named = (text?.outputs ?? []).map((name, i) => ({ name, detail: text?.details?.[i] ?? '' }))
    .filter(o => !files.some(f => f.name === o.name || o.name.includes(f.name)));
  const span = stageSpan(entries, stage, lang);
  const line = [span, stage.worked ? formatWorked(stage.worked, lang) : ''].filter(Boolean).join(' · ');
  const answerOf = (output: IndexOutput) => rows.find(e => e.outputs.some(o => o.path === output.path));
  const headRaw = files.length ? `${WORDS.outputs} · ${WORDS.files(files.length)}` : '';
  const headSmart = files.length || named.length ? [WORDS.outputs, named.length ? WORDS.results(named.length) : '',
    files.length ? WORDS.files(files.length) : ''].filter(Boolean).join(' · ') : '';
  const shown = files.slice(0, MAX_FILES);
  return (
    <motion.section className="oc-li-st" aria-label={t('Stage')} inert={!present} data-stage-detail={number} data-ready={!!text}
      style={{ left: cols.stX, width: cols.stW, top, maxHeight: bottom - top + 24, '--li-tint': tint } as CSSProperties}
      initial={{ opacity: 0, y: K.RISE * side, filter: `blur(${K.BLUR}px)` }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: reduced ? 0 : K.LINE_IN, ease: smooth,
        delay: reduced ? 0 : .09 + delay } }}
      exit={{ opacity: 0, y: -K.RISE * side, filter: `blur(${K.BLUR}px)`, transition: { duration: reduced ? 0 : K.LINE_OUT, ease: smooth } }}>
      <div className="oc-li-st-k">{stageLabel(number, count, rows.length)}</div>
      <SwapBox swap={swap} className="oc-li-hbox" raw={<div className="oc-li-h-raw">{stageLead(stage, lang)}</div>}
        smart={<div className="oc-li-h-smart">{text?.title}</div>} />
      {line && <div className="oc-li-st-w">{line}</div>}
      <SwapBox swap={swap} className="oc-li-pbox" raw={<div className="oc-li-p-raw">{stage.summary}</div>}
        smart={<div className="oc-li-p-smart">{text?.summary}</div>} />
      {(headRaw || headSmart) && (
        <>
          <SwapBox swap={swap} className="oc-li-oh" raw={headRaw} smart={headSmart} />
          <ModelCards swap={swap} outputs={named} />
          <div className="oc-li-fls">
            {shown.map((output, i) => {
              const at = answerOf(output);
              return (
                <button type="button" key={`${output.path}:${i}`} className="oc-li-oc" title={output.path}
                  onClick={() => { const t = at?.answer ?? at?.user; if (t) onJump(t); }}>
                  <span className="oc-li-th"><KindGlyph name={output.name} /></span>
                  <span className="oc-li-nm">{output.name}</span>
                  <Diff output={output} />
                </button>
              );
            })}
            {files.length > shown.length && <div className="oc-li-more">{WORDS.more(files.length - shown.length)}</div>}
          </div>
        </>
      )}
    </motion.section>
  );
}

/** Board `mow`: the model's outputs, one card each, before the files; their box opens on the stage's clock once the
 *  summary lands, and each card comes in when there is room for it (0.1 s apart). */
function ModelCards({ swap, outputs }: { swap: Swap; outputs: { name: string; detail: string }[] }) {
  const reduced = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const height = useMotionValue(0);
  const full = useRef(0);
  const target = useRef(-1);
  const goTo = (to: number, jump: boolean) => {
    if (to === target.current) return;
    target.current = to;
    if (jump || reduced) height.jump(to); else animate(height, to, spring(K.HEIGHT, .2));
  };
  const want = (s: number) => {
    const p = progressOf(swap, s), d = swap.dir.current;
    // Growing (to the summary) moves early, shrinking waits for the cards to fade (as SwapBox).
    return d ? (p >= .2 ? full.current : 0) : (p >= .74 ? 0 : full.current);
  };
  useLayoutEffect(() => {
    const cards = [...(box.current?.children ?? [])] as HTMLElement[];
    full.current = cards.length ? cards.at(-1)!.offsetTop + cards.at(-1)!.offsetHeight + 6 : 0;
    const s = swap.s.get();
    goTo(want(s), s === 0 || s === 1 || target.current < 0);
  });
  useLayoutEffect(() => swap.s.on('change', s => goTo(want(s), false)), [swap]);
  return (
    <motion.div className="oc-li-mow" ref={box} style={{ height }}>
      {outputs.map((o, j) => <ModelCard key={o.name} swap={swap} height={height} j={j} name={o.name} detail={o.detail} />)}
    </motion.div>
  );
}

function ModelCard({ swap, height, j, name, detail }: { swap: Swap; height: MotionValue<number>; j: number; name: string; detail: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const opacity = useTransform([swap.s, height] as MotionValue<number>[], ([s, h]: number[]) => {
    const el = ref.current, p = progressOf(swap, s);
    const room = el ? c01((h - el.offsetTop) / Math.max(1, el.offsetHeight)) : 0;
    const e = swap.dir.current ? bzIn(c01((p - .3 - .1 * j) / .6)) : 1 - bzIn(c01(p / .6));
    return Math.min(room, e);
  });
  const filter = useTransform(opacity, blurOf);
  const y = useTransform(opacity, v => (1 - v) * 6);
  return (
    <motion.div ref={ref} className="oc-li-oc oc-li-mo" style={{ opacity, filter, y }} data-li-output={j}>
      <span className="oc-li-th"><StarGlyph /></span>
      <span className="oc-li-tx"><span className="oc-li-nm">{name}</span>{detail && <span className="oc-li-sb">{detail}</span>}</span>
    </motion.div>
  );
}
