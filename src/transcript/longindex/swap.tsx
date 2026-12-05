// W6-37 (board LongIndex 0.4+ `swap` / `room` / `SW`): when a stage's summary lands, the raw words blur out while the
// summary sharpens in, 420 ms (the error translation's crossfade); the box they share follows on a spring. A box that
// grows moves early (the new text sharpens into the room it gets, its opacity held to how much room it has); one that
// shrinks waits until the old text has blurred away, so nothing ever stands on anything else.
//
// Motion values only: nothing runs once the swap is done (ARCHITECTURE rule 8).
import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform, type MotionValue } from 'motion/react';
import { EASE_IN, K, spring } from './layout';

/** Board `bez`: a CSS cubic-bezier as a function of x. */
export function bezier([x1, y1, x2, y2]: readonly number[]) {
  const a = (p: number, q: number) => 1 - 3 * q + 3 * p, b = (p: number, q: number) => 3 * q - 6 * p, c = (p: number) => 3 * p;
  const f = (t: number, p: number, q: number) => ((a(p, q) * t + b(p, q)) * t + c(p)) * t;
  const df = (t: number, p: number, q: number) => 3 * a(p, q) * t * t + 2 * b(p, q) * t + c(p);
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) { const d = df(t, x1, x2); if (Math.abs(d) < 1e-6) break; t -= (f(t, x1, x2) - x) / d; }
    return f(Math.min(1, Math.max(0, t)), y1, y2);
  };
}
export const bzIn = bezier(EASE_IN);
const c01 = (x: number) => Math.min(1, Math.max(0, x));

export interface Swap {
  /** 0 = the raw words, 1 = the summary; animates linearly between them over K.SWAP. */
  s: MotionValue<number>;
  /** The side it is going to (1 = summary). */
  dir: { current: number };
  /** The side asked for in this render (the summary has landed). */
  ready: boolean;
}

/** One clock per stage: every box of the stage (title, summary, outputs heading, cards) swaps on it together. */
export function useSwap(ready: boolean): Swap {
  const reduced = useReducedMotion();
  const s = useMotionValue(ready ? 1 : 0);
  const dir = useRef(ready ? 1 : 0);
  useEffect(() => {
    const to = ready ? 1 : 0;
    if (dir.current === to && s.get() === to) return;
    dir.current = to;
    if (reduced) { s.set(to); return; }
    // The clock starts on the first frame after the commit that brought the summary (that commit re-renders the
    // index; a long one must not eat the start of the crossfade).
    let run: { stop: () => void } | undefined;
    const start = requestAnimationFrame(() => {
      run = animate(s, to, { duration: Math.abs(to - s.get()) * K.SWAP, ease: 'linear' });
    });
    return () => { cancelAnimationFrame(start); run?.stop(); };
  }, [ready, reduced, s]);
  return useMemo(() => ({ s, dir, ready }), [s, ready]);
}

/** The swap's progress toward the side it is going to (board W.p). */
export const progressOf = (swap: Swap, s = swap.s.get()) => swap.dir.current ? s : 1 - s;
/** Board `swap`: the leaving text's opacity, and the arriving one's before the room it has. */
export const leaving = (p: number) => 1 - bzIn(c01(p / .72));
export const arriving = (p: number) => bzIn(c01((p - .2) / .8));
const blurOf = (v: number) => (v >= 1 || v <= 0 ? 'none' : `blur(${((1 - v) * K.SWAP_BLUR).toFixed(2)}px)`);

/** The box size the swap stands at now: the old size until the new text needs (or no longer needs) the room. */
function sizeTarget(swap: Swap, sizes: [number, number], s = swap.s.get()) {
  const d = swap.dir.current, from = sizes[1 - d], to = sizes[d], p = progressOf(swap, s);
  return p >= (to < from ? .74 : .2) ? to : from;
}

/** A box whose two texts cross-fade on `swap`, and whose height (or width) follows on a spring. `size` can be given
 *  from outside (the stage list's indicator follows a name's width). */
export function SwapBox({ swap, axis = 'y', raw, smart, className, style, size: given, maxSize }: {
  swap: Swap;
  axis?: 'x' | 'y';
  raw: ReactNode;
  smart: ReactNode;
  className?: string;
  style?: CSSProperties;
  size?: MotionValue<number>;
  maxSize?: number;
}) {
  const reduced = useReducedMotion();
  const rawRef = useRef<HTMLDivElement>(null);
  const smartRef = useRef<HTMLDivElement>(null);
  const sizes = useRef<[number, number]>([0, 0]);
  const own = useMotionValue(0);
  const size = given ?? own;
  const target = useRef(-1);
  const springTo = (to: number, jump = false) => {
    if (to === target.current) return;
    target.current = to;
    if (jump || reduced) size.jump(to); else animate(size, to, spring(axis === 'x' ? K.WIDTH : K.HEIGHT, .2));
  };
  // Measure both texts (fonts, a window resize or new words change them) and stand at the right size at once when the
  // swap is not moving.
  useLayoutEffect(() => {
    const measure = () => {
      const m = (el: HTMLElement | null) => !el ? 0 : axis === 'x' ? el.offsetWidth : el.offsetHeight;
      const next: [number, number] = [m(rawRef.current), m(smartRef.current)];
      if (maxSize != null) for (const i of [0, 1]) next[i] = Math.min(next[i], maxSize);
      const moved = next[0] !== sizes.current[0] || next[1] !== sizes.current[1];
      sizes.current = next;
      const s = swap.s.get();
      if (moved || target.current < 0) springTo(sizeTarget(swap, next, s), s === 0 || s === 1 || target.current < 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (rawRef.current) observer.observe(rawRef.current);
    if (smartRef.current) observer.observe(smartRef.current);
    return () => observer.disconnect();
  });
  useEffect(() => swap.s.on('change', s => springTo(sizeTarget(swap, sizes.current, s))), [swap]);

  const room = (now: number) => {
    const d = swap.dir.current, from = sizes.current[1 - d], to = sizes.current[d];
    return to > from + .5 ? Math.sqrt(c01((now - from) / (to - from))) : 1;
  };
  const opacityOf = (side: 0 | 1) => (s: number, now: number) => {
    const p = progressOf(swap, s);
    return swap.dir.current === side ? arriving(p) * room(now) : leaving(p);
  };
  const rawOpacity = useTransform([swap.s, size] as MotionValue<number>[], ([s, now]: number[]) => opacityOf(0)(s, now));
  const smartOpacity = useTransform([swap.s, size] as MotionValue<number>[], ([s, now]: number[]) => opacityOf(1)(s, now));
  const rawFilter = useTransform(rawOpacity, blurOf);
  const smartFilter = useTransform(smartOpacity, blurOf);
  const sized = axis === 'x' ? { width: size } : { height: size };
  return (
    <motion.div className={className} style={{ ...style, ...sized }} data-swap={swap.ready ? 'smart' : 'raw'}>
      <motion.div ref={rawRef} className="oc-li-sw-raw" style={{ opacity: rawOpacity, filter: rawFilter,
        ...(axis === 'x' && maxSize != null && { maxWidth: maxSize }) }}>{raw}</motion.div>
      <motion.div ref={smartRef} className="oc-li-sw-smart" style={{ opacity: smartOpacity, filter: smartFilter,
        ...(axis === 'x' && maxSize != null && { maxWidth: maxSize }) }}>{smart}</motion.div>
    </motion.div>
  );
}

export { blurOf };
