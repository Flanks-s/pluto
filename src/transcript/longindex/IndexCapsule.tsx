// W5-21 (S3002-03, board 2 LongIndex round 3): while the index is open, the conversation's live activity stands at the
// index header's top right: the column header's capsule rises there, renamed "Index summary", its ring and count =
// stages ready, changing in the same frame as the stage dots (both read summaries.ts). Released before it finishes, the
// capsule glides back to the column header and the dots fly along the same curves into its ring, each to its own
// segment, merging 0.12 s after they land; then the column's own capsule takes over and S3002-02's Pulse says "Index
// summary" once (capsuleSeam.ts). Opened again, the dots peel off the ring back to their stages while it rises.
//
// The capsule here is a copy of the column's (rule 3: it appears in the frame the column's hides, and the column's comes
// back in the frame it goes). Ring, check and count are S3002-02's marks (ActivityMarks.tsx), one look everywhere.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useReducedMotion } from 'motion/react';
import type { ConvId } from '../../store/types';
import { useLang, useT } from '../../i18n';
import { columnMotion } from '../../organic/layout/columnMotion';
import { ActivityCheck, ActivityRing, CountRoll, countText } from '../../organic/notify/ActivityMarks';
import { setIndexCapsule } from './capsuleSeam';
import type { StageState } from './summaries';

// Board 2 D / E at 1x: rise and reopen 0.54 s on Constellation's home curves, collapse 0.66 s on its departure curves;
// dots land 0.1 s after the capsule and merge in 0.12 s; stagger 25 ms a dot; the check replaces the ring 0.52 s after
// the last stage (settle); widths 0.44 s; label cross-fade in 0.11 s after 0.06 s, out 0.07 s.
const D = { flyOut: 660, flyBack: 540, land: 100, merge: 120, settle: 520, closeW: 440, inn: 110, out: 70, inDelay: 60, stagger: 25 };
const E = { fly: 'cubic-bezier(.2,.12,.24,1)', flyY: 'cubic-bezier(.55,0,.3,1)', home: 'cubic-bezier(.32,0,.2,1)',
  homeY: 'cubic-bezier(.2,0,.45,1)', closeW: 'cubic-bezier(.3,1.05,.4,1)' };
/** The shipped column capsule is 32 tall (columns.css .oc-head-cap; the board draws 30). Padding 14, lead 14 + 8,
 *  count 20 + 8 (board 2 .la-cmp / .la-lead / .la-count). */
const H = 32;
/** Docked: right edge on the index header's right edge (board 2: 40 in from the stage edge), centred on its 38 px row
 *  at 44 (longIndex.css .oc-li-head): 44 + (38 - 32) / 2 = 47. */
const DOCK_RIGHT = 40, DOCK_TOP = 47;
/** Board 2 DIM_OP / DIM_BL: the column behind the index (transcript .28, head .45 of that), blurred 7. */
const DIM = { op: .28 * .45, blur: 7 };

type Phase = 'dock' | 'home';
interface Rect { x: number; y: number; w: number }
interface Fly { dir: 'out' | 'back'; go: boolean; landed: boolean; pts: {
  i: number; x0: number; y0: number; x1: number; y1: number; state?: StageState;
}[] }

function headCap(conv: ConvId) {
  return document.querySelector<HTMLElement>(`.oc-stage-organic [data-head-cap="${CSS.escape(conv)}"]`);
}
/** The column capsule's place (its centre x, top, width); S3002-02 already widens it for its ring and count. */
function homeRect(conv: ConvId): Rect | null {
  const el = headCap(conv);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || getComputedStyle(el).visibility === 'hidden') return null;
  return { x: r.left + r.width / 2, y: r.top, w: r.width };
}

/** The stage dot centres on screen (only those the stage list shows). */
function dotCentres(conv: ConvId) {
  const root = `.oc-li[data-index="${CSS.escape(conv)}"]`;
  const list = document.querySelector(`${root} .oc-li-stages`)?.getBoundingClientRect();
  return [...document.querySelectorAll<HTMLElement>(`${root} [data-li-dot]`)].map(el => {
    const r = el.getBoundingClientRect(), y = r.top + r.height / 2;
    return { i: Number(el.dataset.liDot), x: r.left + r.width / 2, y, inside: !list || (y >= list.top && y <= list.bottom) };
  });
}

/** Each stage owns its share of the ring (stage 1 from the top, clockwise); its dot lands on the middle of it. The ring
 *  is the capsule's lead: 14 in from its left edge, 14 wide (r 5.5), centred on its height. */
function ringSpot(rect: Rect, i: number, n: number) {
  const cx = rect.x - rect.w / 2 + 14 + 7, cy = rect.y + H / 2;
  const a = (360 / Math.max(1, n)) * (i + .5) * Math.PI / 180;
  return { x: cx + 5.5 * Math.sin(a), y: cy - 5.5 * Math.cos(a) };
}

export function IndexCapsule({ conv, name, open, started, running, ready, done, total, states, mount }: {
  conv: ConvId;
  name: string;
  open: boolean;
  started: boolean;
  running: boolean;
  ready: number;
  done: number;
  total: number;
  states: (StageState | undefined)[];
  mount: HTMLElement | null;
}) {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<Phase | null>(null);
  const [at, setAt] = useState<Rect | null>(null);
  const [instant, setInstant] = useState(true);
  const [fly, setFly] = useState<Fly | null>(null);
  const [fin, setFin] = useState(false);
  /** Where there is no column capsule to rise from (Normie), the capsule fades in at the dock (the index's 0.26 s). */
  const [appear, setAppear] = useState(false);
  const t = useT();
  const lang = useLang();
  const [lblW, setLblW] = useState(93);
  const measure = useRef<HTMLSpanElement>(null);
  const timers = useRef<number[]>([]);
  const frames = useRef<number[]>([]);
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };
  // FLIP: the start is committed, its style flushed, and the target set before the first paint, so the move starts
  // in the very frame the index opens or closes (no frames lost waiting for paints).
  const [then, setThen] = useState<{ fn: () => void } | null>(null);
  const nextFrame = (fn: () => void) => setThen({ fn });
  useLayoutEffect(() => {
    if (!then) return;
    void document.body.offsetWidth;
    setThen(null);
    then.fn();
  }, [then]);
  const clear = () => {
    timers.current.forEach(clearTimeout); timers.current = [];
    frames.current.forEach(cancelAnimationFrame); frames.current = [];
    setThen(null);
  };
  const live = useRef({ running, open });
  live.current = { running, open };
  // The dots peel off the ring only if the ring carried them when the index opened (board openIdx: inCap && running).
  const carriedAtOpen = useRef(false);
  const openedAt = useRef(0);
  const wasOpen = useRef(open);
  if (open !== wasOpen.current) {
    wasOpen.current = open;
    if (open) { carriedAtOpen.current = running; openedAt.current = performance.now(); }
  }
  /** Board 2: in the column behind an open index the capsule is dimmed with it (.28 x .45, blur 7); rising, it comes
   *  sharp in 0.3 s. It starts dim only if the index has been open longer than its own 0.26 s fade. */
  const [dim, setDim] = useState(false);
  const [fade, setFade] = useState(false);

  // Measured again when the language changes (the label's words change width).
  useLayoutEffect(() => { if (measure.current) setLblW(measure.current.offsetWidth); }, [lang]);
  const dockW = 28 + 22 + lblW + 28;
  const dockRect = (): Rect => ({ x: document.documentElement.clientWidth - DOCK_RIGHT - dockW / 2, y: DOCK_TOP, w: dockW });

  // The finished ring settles, then turns into a check (board finish(): D.settle).
  useEffect(() => {
    if (!started || running || ready < total) { setFin(false); return; }
    const t = window.setTimeout(() => setFin(true), reduced ? 0 : D.settle);
    return () => clearTimeout(t);
  }, [started, running, ready, total, reduced]);

  // The column's own capsule is out of sight while this copy stands for it (same frame: rule 3).
  const held = phase !== null;
  useLayoutEffect(() => {
    const el = headCap(conv);
    if (held && el) el.dataset.liAway = '';
    setIndexCapsule(conv, held, held ? 'docked' : undefined);
    return () => { if (el) delete el.dataset.liAway; setIndexCapsule(conv, false); };
  }, [held, conv]);

  // While their copies fly, the list's own dots are out of sight (board 2 dotOp: flying ? 0 : 1).
  const flying = !!fly;
  useLayoutEffect(() => {
    if (!flying) return;
    const root = document.documentElement;
    root.dataset.liFly = conv;
    return () => { if (root.dataset.liFly === conv) delete root.dataset.liFly; };
  }, [flying, conv]);

  const handOver = (landed: boolean) => {
    clear();
    setPhase(null); setAt(null); setFly(null);
    // The column's capsule is back in this frame; S3002-02's Pulse says the line once (capsuleSeam.ts).
    setIndexCapsule(conv, false, landed ? 'landed' : 'home');
  };

  // Open with summaries: rise to the dock from the column's capsule (fade in where there is none, as in Normie).
  useLayoutEffect(() => {
    if (!open || !started || phase === 'dock') return;
    clear();
    const from = phase === 'home' && at ? at : homeRect(conv);
    if (!from || reduced) { setInstant(true); setAppear(!reduced); setPhase('dock'); setAt(dockRect()); setFly(null); return; }
    setAppear(false);
    setInstant(true);
    setDim(performance.now() - openedAt.current > 260);
    setPhase('home');
    setAt(from);
    let flying = 0;
    if (running && carriedAtOpen.current) {
      const pts = dotCentres(conv).filter(d => d.inside).map(d => {
        const s = ringSpot(from, d.i, states.length);
        return { i: d.i, x0: s.x, y0: s.y, x1: d.x, y1: d.y };
      });
      flying = pts.length;
      setFly({ dir: 'back', go: false, landed: false, pts });
    } else setFly(null);
    // Two frames later the browser has drawn the start positions: go.
    nextFrame(() => {
      setInstant(false);
      setDim(false);
      setPhase('dock');
      setAt(dockRect());
      setFly(f => f && f.dir === 'back' ? { ...f, go: true } : f);
      later(() => setFly(f => f?.dir === 'back' ? null : f), D.flyBack + Math.max(0, flying - 1) * D.stagger + 60);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, started]);

  // Closed: glide home; while it runs the dots fly into the ring.
  useLayoutEffect(() => {
    if (open || phase !== 'dock') return;
    clear();
    const home = homeRect(conv);
    if (reduced) { handOver(false); return; }
    // No column capsule to go home to (Normie): it fades out with the index (0.26 s).
    if (!home) { setInstant(false); setDim(true); setFade(true); later(() => { setFade(false); handOver(false); }, 260); return; }
    const carry = live.current.running;
    setInstant(false);
    setPhase('home');
    setAt(home);
    if (!carry) { later(() => handOver(false), D.flyOut + D.land); return; }
    const pts = dotCentres(conv).filter(d => d.inside).map(d => {
      const s = ringSpot(home, d.i, states.length);
      return { i: d.i, x0: d.x, y0: d.y, x1: s.x, y1: s.y, state: states[d.i] };
    });
    setFly({ dir: 'out', go: false, landed: false, pts });
    nextFrame(() => setFly(f => f?.dir === 'out' ? { ...f, go: true } : f));
    // Board 2 closeIdx: landed at flyOut + 0.1 s (four dots, 25 ms apart, are all down by then), merged and handed
    // over 0.12 s later (flyOut + 0.22 s); more dots push both by their extra stagger.
    const landed = D.flyOut + D.land + Math.max(0, pts.length - 4) * D.stagger;
    later(() => setFly(f => f?.dir === 'out' ? { ...f, landed: true } : f), landed);
    later(() => handOver(true), landed + D.merge);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Flying home, follow the column's capsule in the frame it moves (rule 2).
  useEffect(() => {
    if (phase !== 'home' || instant) return;
    const follow = () => {
      const home = homeRect(conv);
      if (home) setAt(a => a && Math.abs(a.x - home.x) < .5 && Math.abs(a.y - home.y) < .5 && Math.abs(a.w - home.w) < .5 ? a : home);
    };
    const off = columnMotion.onFrame(follow);
    window.addEventListener('resize', follow);
    return () => { off(); window.removeEventListener('resize', follow); };
  }, [phase, conv, instant]);
  useEffect(() => () => clear(), []);

  if (!mount) return null;
  const dock = phase === 'dock';
  const carry = dock || (phase === 'home' && (running || !!fly));
  const ms = (x: number) => `${reduced ? 0 : x}ms`;
  const move = dock ? { x: `transform ${ms(D.flyBack)} ${E.home}`, y: `transform ${ms(D.flyBack)} ${E.homeY}` }
    : { x: `transform ${ms(D.flyOut)} ${E.fly}`, y: `transform ${ms(D.flyOut)} ${E.flyY}` };
  const swap = (vis: boolean) => vis ? `opacity ${ms(D.inn)} ease-out ${ms(D.inDelay)}, filter ${ms(D.inn)} ease-out ${ms(D.inDelay)}`
    : `opacity ${ms(D.out)} linear, filter ${ms(D.out)} linear`;
  const check = fin && !running;
  const w = at?.w ?? dockW;
  const count = countText({ kind: 'index-summary', done, total: Math.max(1, total), state: running ? 'running' : 'ready' });

  return createPortal(
    <div className="oc-li-caplayer" data-index-cap={conv} data-phase={phase ?? 'none'}>
      <span className="oc-li-cap-measure" ref={measure} aria-hidden>{t('Index summary')}</span>
      {phase && at && (
        <div className="oc-li-cap-x" style={{ transform: `translateX(${at.x}px)`, transition: instant ? 'none' : move.x }}>
          <div className="oc-li-cap-y" style={{ transform: `translateY(${at.y}px)`, transition: instant ? 'none' : move.y }}>
            <div className="oc-li-cap" role="status" aria-label={t('Index summary {done} of {total}', { done, total })} data-count={count}
              data-check={check || undefined} data-appear={appear || undefined}
              style={{ width: w, opacity: fade ? 0 : dim ? DIM.op : 1, filter: dim ? `blur(${DIM.blur}px)` : undefined,
                transition: instant ? 'none' : `width ${ms(D.closeW)} ${E.closeW}, opacity ${ms(300)} ease-out, filter ${ms(300)} ease-out` }}>
              <span className="oc-li-cap-lead">
                {check ? <ActivityCheck size={14} key="ok" /> : (
                  <span style={{ opacity: carry ? 1 : 0, transition: 'opacity 120ms ease' }}>
                    <ActivityRing frac={total ? done / total : 0} />
                  </span>
                )}
              </span>
              <span className="oc-li-cap-lbl" style={{ width: dock ? lblW : Math.max(0, w - 28 - 22 - (carry ? 28 : 0)) }}>
                <span style={{ opacity: dock ? 0 : 1, filter: `blur(${dock ? 6 : 0}px)`, transition: swap(!dock) }}>{name}</span>
                <span style={{ opacity: dock ? 1 : 0, filter: `blur(${dock ? 0 : 6}px)`, transition: swap(dock) }}>{t('Index summary')}</span>
              </span>
              <span className="oc-li-cap-count" style={{ width: carry ? 20 : 0, marginLeft: carry ? 8 : 0, opacity: carry ? 1 : 0 }}>
                <CountRoll text={count} />
              </span>
            </div>
          </div>
        </div>
      )}
      {fly?.pts.map(p => {
        const out = fly.dir === 'out', go = fly.go, st = out ? p.state : states[p.i];
        const delay = ms(out ? p.i * D.stagger : (fly.pts.length - 1 - p.i) * D.stagger);
        const dur = ms(out ? D.flyOut : D.flyBack);
        const x = go ? p.x1 : p.x0, y = go ? p.y1 : p.y0;
        const sz = go ? (out ? 4 : 7) : (out ? 7 : 4);
        return (
          <div key={p.i} className="oc-li-fly-x" style={{ transform: `translateX(${x}px)`, transition: go ? `transform ${dur} ${out ? E.fly : E.home} ${delay}` : 'none' }}>
            <div className="oc-li-fly-y" style={{ transform: `translateY(${y}px)`, transition: go ? `transform ${dur} ${out ? E.flyY : E.homeY} ${delay}` : 'none' }}>
              <span className="oc-li-dot oc-li-fly-dot" data-fly-dot={p.i} data-state={st ?? 'none'}
                style={{ width: sz, height: sz, opacity: out && fly.landed ? 0 : 1,
                  transition: go ? `width ${dur} ease ${delay}, height ${dur} ease ${delay}, opacity ${ms(D.merge)} linear, background-color 120ms linear, border-color 120ms linear` : 'none' } as CSSProperties} />
            </div>
          </div>
        );
      })}
    </div>,
    mount);
}
