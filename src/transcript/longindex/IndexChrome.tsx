// S0102-D3 (board LongIndex 0.4+): the open index's left (stage names beside the rail, each with its summary indicator
// to the right of the name, W6-41), B's mini card (W6-43), and the bottom bar drawn as line art in the composer's exact
// shape with the hover ladder back to the conversation (W6-38 / W6-39).
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform, type MotionValue } from 'motion/react';
import { useOC } from '../../store';
import { useLang, useT } from '../../i18n';
import { stageLead, workedLabel } from './model';
import type { ConvId } from '../../store/types';
import type { Exchange, Stage } from './model';
import type { StageState } from './summaries';
import type { IndexStageText } from './indexWire';
import { K, WORDS, smooth, type Columns } from './layout';
import { SwapBox, useSwap } from './swap';
import { zoomed } from './rail';
import { bezier } from './swap';

const bzOut = bezier([.22, 1, .36, 1]);

// ---- the indicator (W6-41): right of the name, apart from the rail's ticks ----

/** Board `.ind`: hollow ring = not started; ring + "Waiting to summarise" = queued; spinner + "Summarising…" = writing;
 *  green dot + "Smart summary ready" = done. Ring, spinner and dot cross-fade in 0.14 s, the words in 0.2 s (0.14 s
 *  out) through a 3 px blur; the dot pops from 1.7x once (0.26 s, bzOut). */
export function Indicator({ index, state }: { index: number; state?: StageState }) {
  useLang(); // WORDS follow the interface language
  const dot = useRef<HTMLElement>(null);
  const last = useRef(state);
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = state;
    if (!dot.current || prev === state || state !== 'ready') return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    dot.current.animate([{ transform: 'scale(1.7)' }, { transform: 'scale(1)' }],
      { duration: K.POP * 1000, easing: 'cubic-bezier(.22,1,.36,1)' });
  }, [state]);
  const s = state ?? 'none';
  return (
    <span className="oc-li-ind" data-state={s}>
      <span className="oc-li-mk" data-li-dot={index} data-state={s}>
        <i className="oc-li-ring" data-on={s === 'none' || s === 'queued' || s === 'failed' || undefined} />
        <svg className="oc-li-spin" data-on={s === 'writing' || undefined} viewBox="0 0 9 9" fill="none" aria-hidden>
          <circle cx="4.5" cy="4.5" r="3.4" stroke="rgba(255,255,255,.16)" strokeWidth="1.5" />
          <path d="M4.5 1.1a3.4 3.4 0 0 1 3.4 3.4" stroke="#30d158" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <i className="oc-li-gdot" ref={dot} data-on={s === 'ready' || undefined} />
      </span>
      <span className="oc-li-itx">
        <span data-on={s === 'queued' || undefined}>{WORDS.queued}</span>
        <span data-on={s === 'writing' || undefined} aria-label={WORDS.writingFull}>{WORDS.writing}</span>
        <span className="t2" data-on={s === 'ready' || undefined}>{WORDS.ready}</span>
        <span className="t3" data-on={s === 'failed' || undefined}>{WORDS.failed}</span>
      </span>
    </span>
  );
}

// ---- the stage names (board `.lab` / `.ind`) ----

interface LabelsProps {
  stages: Stage[];
  texts: (IndexStageText | undefined)[];
  states: (StageState | undefined)[];
  /** The stage mids on the rail before magnification, and which ones have room for a name (16 px apart). */
  points: number[];
  shown: number[];
  active: number;
  /** The stage the wheel is leaning into at a stage's end (board `pre`), or -1. */
  pre: number;
  indicators: boolean;
  cols: Columns;
  center: MotionValue<number>;
  zoom: MotionValue<number>;
  /** Board `zl`: the names dim to 0.7 while the pointer works the right side. */
  zl: MotionValue<number>;
  fromY: number;
  onSelect: (i: number) => void;
}

export const StageLabels = memo(function StageLabels(p: LabelsProps) {
  const t = useT();
  return (
    <div className="oc-li-stages" aria-label={t('Stages')}>
      {p.shown.map(i => (
        <StageLabel key={i} index={i} stage={p.stages[i]} text={p.texts[i]} state={p.states[i]} point={p.points[i]}
          active={i === p.active} pre={i === p.pre} indicator={p.indicators} cols={p.cols} center={p.center} zoom={p.zoom}
          zl={p.zl} fromY={p.fromY} onSelect={p.onSelect} />
      ))}
    </div>
  );
});

function StageLabel({ index, stage, text, state, point, active, pre, indicator, cols, center, zoom, zl, fromY, onSelect }: {
  index: number; stage: Stage; text?: IndexStageText; state?: StageState; point: number; active: boolean; pre: boolean;
  indicator: boolean; cols: Columns; center: MotionValue<number>; zoom: MotionValue<number>; zl: MotionValue<number>;
  fromY: number; onSelect: (i: number) => void;
}) {
  const reduced = useReducedMotion();
  const lang = useLang();
  const swap = useSwap(!!text);
  const width = useMotionValue(0);
  const cur = useMotionValue(active ? 1 : 0);
  const lean = useMotionValue(pre ? 1 : 0);
  useEffect(() => { cur.set(active ? 1 : 0); lean.set(pre ? 1 : 0); }, [active, pre, cur, lean]);
  // Board labY / g / sc: the name stands at its stage's mid on the magnified rail and grows near the pointer.
  const y = useTransform([center, zoom] as MotionValue<number>[], ([mid, z]: number[]) => zoomed(point, mid, z) - 8);
  const g = useTransform([center, zoom] as MotionValue<number>[], ([mid, z]: number[]) =>
    Math.exp(-(((zoomed(point, mid, z) - mid) / (K.ZOOM_S * 1.4)) ** 2)) * z);
  const end = cols.capX - 16 - cols.labX, dot = indicator ? 25 : 0;
  const room = Math.max(48, Math.min(176, end - dot)), smartRoom = Math.max(48, Math.min(260, end - dot));
  const grow = useTransform(width, w => Math.min(.12, Math.max(0, (end - dot) / Math.max(1, w) - 1)));
  const scale = useTransform([g, cur, lean, grow] as MotionValue<number>[], ([v, c, p, k]: number[]) => 1 + .3 * v + k * c + .06 * p);
  const opacity = useTransform([g, zl, cur, lean] as MotionValue<number>[], ([v, z, c, p]: number[]) =>
    Math.min(1, c ? 1 : .3 + .45 * v + .5 * p) * (c || p ? Math.max(z, .85) : z));
  // The indicator stands 10 right of the name as drawn (its width on the swap's spring, times its scale).
  const indX = useTransform([width, scale] as MotionValue<number>[], ([w, sc]: number[]) => w * sc + 10);
  const indOpacity = useTransform([opacity, cur] as MotionValue<number>[], ([v, c]: number[]) => (c ? 1 : Math.max(.62, Math.min(1, v + .2))));
  const words = useRef<HTMLSpanElement>(null);
  const [wordsW, setWordsW] = useState(0);
  useLayoutEffect(() => {
    const on = words.current?.querySelector<HTMLElement>('.oc-li-itx > [data-on]');
    setWordsW(on ? on.offsetWidth : 0);
  }, [state]);
  const fit = useTransform([width, grow, cur] as MotionValue<number>[], ([w, k, c]: number[]) => (w * (1 + k * c) + 25 + wordsW <= end ? 1 : 0));
  const wait = reduced ? 0 : Math.min(.24, Math.abs(point - fromY) * .0003);
  return (
    <motion.div className="oc-li-lab" data-li-stage={index} aria-current={active ? 'step' : undefined} data-pre={pre || undefined}
      style={{ y, left: cols.labX }}
      initial={{ opacity: 0, x: -10, filter: 'blur(4px)' }}
      animate={{ opacity: 1, x: pre ? 4 : 0, filter: 'blur(0px)', transition: { duration: reduced ? 0 : K.LINE_IN, ease: smooth, delay: wait } }}
      exit={{ opacity: 0, x: -10, filter: 'blur(4px)', transition: { duration: reduced ? 0 : K.LINE_OUT, ease: smooth } }}>
      <motion.button type="button" className="oc-li-name" style={{ scale, opacity }}
        title={text?.title ?? stageLead(stage, lang)}
        onClick={() => onSelect(index)}>
        <SwapBox swap={swap} axis="x" className="oc-li-lt" size={width} maxSize={text ? smartRoom : room}
          raw={<span className="oc-li-lt-raw" style={{ maxWidth: room }}>{stageLead(stage, lang)}</span>}
          smart={<span className="oc-li-lt-smart" style={{ maxWidth: smartRoom }}>{text?.title}</span>} />
      </motion.button>
      {indicator && (
        <motion.span className="oc-li-indw" ref={words} style={{ x: indX, opacity: indOpacity, '--li-words': fit } as never}>
          <Indicator index={index} state={state} />
        </motion.span>
      )}
    </motion.div>
  );
}

// ---- B: the mini card (board `.mc`) ----

/** Plain words of an answer for the card's body (no markdown marks, no code). */
function plain(text: string) {
  let fence = false;
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence || !line || line.startsWith('|')) continue;
    out.push(line.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]+/g, '').replace(/^#+\s*/, '').replace(/^([-*+]|\d+[.)])\s+/, ''));
  }
  return out.join(' ');
}

export function MiniCard({ entry, x, y, cardRef }: { entry: Exchange; x: number; y: MotionValue<number>; cardRef: (el: HTMLDivElement | null) => void }) {
  const lang = useLang();
  const body = plain(entry.answerText ?? entry.excerpt ?? '');
  return (
    <motion.div className="oc-li-mcw" ref={cardRef} style={{ left: x, y }} data-li-card={entry.user.id}>
      <div className="oc-li-mc">
        <div className="oc-li-mt">{entry.steer && <span className="oc-li-steer">↳ </span>}{entry.prompt}</div>
        {body && <div className="oc-li-mb">{body}</div>}
        <div className="oc-li-mf"><span>{workedLabel(entry.worked, lang)}</span><span className="oc-li-sp" /><span className="oc-li-kbd">{WORDS.space}</span><span>{WORDS.expand}</span></div>
      </div>
    </motion.div>
  );
}

// ---- the bottom bar as line art (W6-38 / W6-39) ----

interface Shape { x: number; y: number; w: number; h: number; r: [number, number, number, number]; own: boolean }

// The pieces of the bottom row the index covers, drawn again as 1 px outlines in their places (W5-19). A composer is
// measured on its glass (`.oc-bar-shape`: radius 24, taller with each extra line, per-corner radii in Split / a
// sidechat), never on its 48-high outer box (W6-39).
const PIECES = [
  ['.oc-stage-organic .oc-ll-disc, .oc-overlays .oc-ll-disc', 'circle'],
  ['.oc-stage-organic .oc-bar[data-bar] .oc-bar-shape', 'bar'],
  ['.oc-stage-organic .oc-dock-orb', 'circle'],
  ['.oc-stage-normie [data-normie-composer]', 'bar'],
] as const;

function radii(style: CSSStyleDeclaration, h: number): Shape['r'] {
  const r = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
    .map(v => Math.min(parseFloat(v) || 0, h / 2));
  return r as Shape['r'];
}

export function readShapes(skin: 'organic' | 'normie', focus: ConvId): Shape[] {
  const shapes: Shape[] = [];
  const vh = document.documentElement.clientHeight;
  for (const [selector, kind] of PIECES) {
    if ((skin === 'normie') !== selector.includes('normie')) continue;
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.top < vh * .4 || r.bottom > vh + 2) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      const own = kind === 'bar' && (skin === 'normie' || el.closest<HTMLElement>('[data-bar]')?.dataset.bar === focus);
      const round = kind === 'circle' ? Array(4).fill(Math.min(r.width, r.height) / 2) as Shape['r'] : radii(style, r.height);
      shapes.push({ x: r.left, y: r.top, w: r.width, h: r.height, r: round, own });
    }
  }
  return shapes;
}

/** The composer's glass the index stands above (its top bounds the index; B's card stays above it). */
export function ownBarTop(skin: 'organic' | 'normie', conv: ConvId) {
  const el = skin === 'organic'
    ? document.querySelector<HTMLElement>(`.oc-stage-organic .oc-bar[data-bar="${CSS.escape(conv)}"] .oc-bar-shape`)
    : document.querySelector<HTMLElement>('.oc-stage-normie [data-normie-composer]');
  const r = el?.getBoundingClientRect();
  return r && r.height > 4 ? r.top : undefined;
}

/** Board `.la`: 1 px line art in the bars' exact rects. The own composer reads "Hover to return": resting on it runs the
 *  11-29 ladder (0.4 s wait, a 0.65 s creep with a visible fill to 30 %, where it fires, then a 0.14 s rush and the
 *  index closes; leaving before 30 % runs the fill back in 0.22 s). A left click returns at once. */
export function LineArtBar({ skin, conv, onReturn }: { skin: 'organic' | 'normie'; conv: ConvId; onReturn: () => void }) {
  const [shapes, setShapes] = useState<Shape[]>(() => readShapes(skin, conv));
  const layoutRev = useOC(s => s.layoutRev);
  useLayoutEffect(() => {
    const measure = () => setShapes(readShapes(skin, conv));
    measure();
    window.addEventListener('resize', measure);
    // A draft that grows or shrinks the composer while the index is open (its height transitions .32 s).
    const glass = skin === 'organic'
      ? document.querySelector(`.oc-stage-organic .oc-bar[data-bar="${CSS.escape(conv)}"] .oc-bar-shape`)
      : document.querySelector('.oc-stage-normie [data-normie-composer]');
    const observer = new ResizeObserver(measure);
    if (glass) observer.observe(glass);
    return () => { window.removeEventListener('resize', measure); observer.disconnect(); };
  }, [skin, conv, layoutRev]);
  return (
    <div className="oc-li-lineart" data-shapes={shapes.length}>
      {shapes.map((s, i) => s.own
        ? <OwnBar key={i} shape={s} textLeft={wordsLeft(s, shapes)} onReturn={onReturn} />
        : <div key={i} className={s.r[0] * 2 >= s.h - .5 && s.w <= s.h + .5 ? 'oc-li-la-orb' : 'oc-li-la-bar'} aria-hidden
          style={{ left: s.x, top: s.y, width: s.w, height: s.h, borderRadius: s.r.map(v => `${v}px`).join(' ') }} />)}
    </div>
  );
}

/** Board `.lx`: the words stand 18 in from the glass's left end, and clear (12 px) of any circle drawn inside it (Split
 *  embeds the conversation's planet at the bar's left end: director 12-02, walk-7). */
function wordsLeft(own: Shape, shapes: Shape[]) {
  let left = 18;
  for (const o of shapes) {
    if (o === own || o.own) continue;
    const round = o.r[0] * 2 >= o.h - .5 && o.w <= o.h + .5;
    const inside = o.x < own.x + own.w / 2 && o.x + o.w > own.x && o.y < own.y + own.h && o.y + o.h > own.y;
    if (round && inside) left = Math.max(left, o.x + o.w - own.x + 12);
  }
  return left;
}

function OwnBar({ shape, textLeft, onReturn }: { shape: Shape; textLeft: number; onReturn: () => void }) {
  useT(); // WORDS.back follows the interface language
  const reduced = useReducedMotion();
  const p = useMotionValue(0);
  const hv = useMotionValue(0);
  const run = useRef<{ stop: () => void }[]>([]);
  const fired = useRef(false);
  const ret = useRef(onReturn);
  ret.current = onReturn;
  const stop = () => { run.current.forEach(r => r.stop()); run.current = []; };
  useEffect(() => stop, []);
  const enter = () => {
    if (fired.current) return;
    stop();
    run.current.push(animate(hv, 1, { duration: .16, ease: 'linear' }));
    // Wait, then the creep: p = 0.3 c² over 0.65 s (board ladTick), then the rush to 1 and back to the conversation.
    const from = p.get(), c0 = Math.sqrt(from / K.LAD_FIRE);
    const creep = animate(0, 1, {
      delay: from > 0 ? 0 : K.LAD_WAIT, duration: (1 - c0) * K.LAD_CREEP, ease: 'linear',
      onUpdate: c => p.set(K.LAD_FIRE * (c0 + (1 - c0) * c) ** 2),
      onComplete: () => {
        fired.current = true;
        run.current.push(animate(p, 1, { duration: reduced ? 0 : K.LAD_RUSH, ease: 'linear', onComplete: () => ret.current() }));
      },
    });
    run.current.push(creep);
  };
  const leave = () => {
    if (fired.current) return;
    stop();
    run.current.push(animate(hv, 0, { duration: .2, ease: 'linear' }));
    run.current.push(animate(p, 0, { duration: p.get() / K.LAD_FIRE * K.LAD_BACK, ease: 'linear' }));
  };
  const border = useTransform([hv, p] as MotionValue<number>[], ([h, v]: number[]) => `rgba(var(--oc-ink-rgb), ${(.26 + .2 * h + .2 * v).toFixed(3)})`);
  const ink = useTransform(hv, h => `rgba(var(--oc-ink-rgb), ${(.3 + .3 * h).toFixed(3)})`);
  const round = shape.r.map(v => `${v}px`).join(' ');
  const clip = useTransform(p, v => `inset(0 ${((1 - v) * 100).toFixed(2)}% 0 0 round ${round})`);
  return (
    <div className="oc-li-la-own" data-li-return style={{ left: shape.x, top: shape.y, width: shape.w, height: shape.h } as CSSProperties}
      onPointerEnter={enter} onPointerLeave={leave}
      onClick={e => { if (e.button === 0) { e.stopPropagation(); stop(); fired.current = true; ret.current(); } }}>
      <motion.div className="oc-li-la-fill" style={{ clipPath: clip, borderRadius: round }} />
      <motion.div className="oc-li-la-ol" style={{ borderColor: border, borderRadius: round }} />
      <motion.span className="oc-li-la-tx" style={{ color: ink, left: textLeft }}>{WORDS.back}</motion.span>
    </div>
  );
}

export { bzOut };
