import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { HISTORY_PAGE_SIZE, type HistoryDirection } from '../core/history';
import type { TranscriptEdge } from '../store/slices/live';
import type { TranscriptItem } from '../store/types';
import { bandPush, bandSpringStep, bandStretch, WHEEL_FEEL, wheelFeelState, wheelMovement } from './wheelFeel';
import { INTENT, intentMark } from '../debug/intent';

/** One viewport on screen and one more in the reading direction (W5-16). */
export function useTranscriptEdges(
  scroll: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  edges: Record<HistoryDirection, TranscriptEdge>,
  request: (direction: HistoryDirection) => void,
  canPage: () => boolean,
) {
  const more = edges.older.more || edges.newer.more;
  const direction = useRef<HistoryDirection>('newer');
  const current = useRef({ edges, request, canPage });
  current.current = { edges, request, canPage };

  function check(next?: HistoryDirection) {
    if (next) direction.current = next;
    const el = scroll.current;
    const { edges, request, canPage } = current.current;
    // S0201-05 (W7-11): whether this view may page at all first (no layout read): a brief, a restoring or a jumping
    // view never pages, and reading its height forced a layout of the page for nothing.
    if (!el || !canPage() || !el.clientHeight) return;
    const { clientHeight: height, scrollHeight, scrollTop } = el;
    const travel = direction.current;
    const short = scrollHeight < 2 * height;
    const edge = edges[travel];
    const other = travel === 'older' ? 'newer' : 'older';
    const target = short && !edge.more ? other : travel;
    const gap = target === 'older' ? scrollTop : scrollHeight - height - scrollTop;
    const { more, loading, error } = edges[target];
    if (more && !loading && !error && (short || gap < height)) request(target);
  }

  const checkRef = useRef(check);
  checkRef.current = check;
  useLayoutEffect(() => {
    const el = scroll.current, rows = content.current;
    if (!more || !el || !rows) return;
    const ro = new ResizeObserver(() => checkRef.current());
    ro.observe(el);
    ro.observe(rows);
    return () => ro.disconnect();
  }, [content, more, scroll]);
  // A page can add items without changing the height of the collapsed activity row.
  // S0201-05 (W7-11): looked at when the page is idle, not in the next animation frame: run there, after every render
  // of the view, its height read forced a style and layout of the whole page before that frame's own (2-4 ms each,
  // ~19 a column switch on the user's data, 12-02 real-window trace), and the frame then laid out again.
  useLayoutEffect(() => {
    if (!more) return;
    const idle = whenIdle(() => checkRef.current());
    return idle;
  });
  return { check, setDirection: (next: HistoryDirection) => { direction.current = next; } };
}

type IdleFn = (f: () => void, o?: { timeout: number }) => number;
/** Runs `fn` once the page is idle (at most 300 ms later); returns the cancel. */
function whenIdle(fn: () => void): () => void {
  const w = window as Window & { requestIdleCallback?: IdleFn; cancelIdleCallback?: (h: number) => void };
  if (w.requestIdleCallback && w.cancelIdleCallback) {
    const h = w.requestIdleCallback(fn, { timeout: 300 });
    return () => w.cancelIdleCallback!(h);
  }
  const t = window.setTimeout(fn, 50);
  return () => window.clearTimeout(t);
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Move the scroller and tell its scroll listeners in the same frame. The virtual list compensates rows measured
 *  above the fold from the offset its scroll listener last read; with the browser's own scrolling that read comes
 *  first in the frame, but an offset written here would only be read in the next one, and the compensation in
 *  between would be written from the stale offset, dropping this frame's movement (rows stepping back and forth by
 *  the estimate error, ~23 px per newly measured row in the S3002-01b flick). */
function scrollTo(el: HTMLElement, top: number, later = false) {
  const before = el.scrollTop;
  el.scrollTop = top;
  if (el.scrollTop === before) return;
  if (INTENT.on) intentMark(el, 'brief-page: scroll');
  // From a layout effect, tell them right after the commit (still before the frame paints).
  if (later) queueMicrotask(() => el.dispatchEvent(new Event('scroll')));
  else el.dispatchEvent(new Event('scroll'));
}

/** A scroller inside the transcript (a Shell output, a request record) that can still move this way keeps the wheel. */
function innerScroller(target: EventTarget | null, root: HTMLElement, dy: number) {
  for (let node = target instanceof Element ? target : null; node && node !== root; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight + 1) continue;
    const { overflowY } = getComputedStyle(node);
    if (overflowY !== 'auto' && overflowY !== 'scroll') continue;
    if (dy < 0 ? node.scrollTop > 0 : node.scrollTop < node.scrollHeight - node.clientHeight - 1) return true;
  }
  return false;
}

export interface TranscriptWheel {
  /** The band's stretch (px) at the older edge; 0 when closed. */
  band(): number;
  /** The older page landed above the band: turn the stretch into scroll offset, so nothing moves on screen.
   *  Returns the px moved from the band into the offset. */
  absorb(): number;
  /** The older edge changed state (landed, failed, exhausted): let the band rest where it now belongs. */
  settle(): void;
}

interface WheelEdge { more?: boolean; loading?: boolean; error?: unknown }

/** W5-16 / Q18: the transcript takes the wheel (Normie, Organic full, Peek; not the brief column) and moves by
 *  wheelMovement (1:1 when slow, a bounded gain when fast, wheelFeel.ts); past the top it stretches a rubber band
 *  while the older page is requested, rests open for its pill while it loads, and gives the stretch to the scroll
 *  offset when the page lands (`absorb`). The band translates the scroller itself, so row positions measured
 *  against the scroller (prepend anchors, index landings) stay band-free. Nothing runs at rest: the only frame loop
 *  is the band's release, and it stops when the band does. */
export function useTranscriptWheel(scroll: RefObject<HTMLElement | null>, intent: (direction: HistoryDirection) => void,
  options: { older?: () => WheelEdge; onBand?: (px: number) => void } = {}): TranscriptWheel {
  const current = useRef({ intent, options });
  current.current = { intent, options };
  const band = useRef({ stretch: 0, velocity: 0, pushed: -Infinity, peak: 0, frame: 0, last: 0, pos: 0 });
  const control = useMemo<TranscriptWheel & { paint(px: number): void; run(): void }>(() => ({
    band: () => band.current.stretch,
    paint(px) {
      const b = band.current, el = scroll.current;
      b.stretch = px > 0.01 ? px : 0;
      if (el) el.style.translate = b.stretch ? `0 ${b.stretch}px` : '';
      current.current.options.onBand?.(b.stretch);
    },
    run() {
      const b = band.current;
      if (b.frame || !b.stretch) return;
      b.last = performance.now();
      const tick = (now: number) => {
        b.frame = 0;
        const dt = Math.min(0.05, Math.max(0, now - b.last) / 1000);
        b.last = now;
        if (now / 1000 - b.pushed < WHEEL_FEEL.bandIdle) { b.frame = requestAnimationFrame(tick); return; }
        const edge = current.current.options.older?.();
        // While the older page is on its way the band rests open (never opening further by itself); otherwise it closes.
        const rest = edge?.loading && edge.more !== false && !edge.error ? Math.min(b.stretch, WHEEL_FEEL.bandHold) : 0;
        const step = bandSpringStep(b.stretch - rest, b.velocity, dt);
        if (Math.abs(step.x) < 0.3 && Math.abs(step.v) < 8) { b.velocity = 0; control.paint(rest); return; }
        b.velocity = step.v;
        control.paint(rest + step.x);
        b.frame = requestAnimationFrame(tick);
      };
      b.frame = requestAnimationFrame(tick);
    },
    absorb() {
      const b = band.current, el = scroll.current;
      if (!el || !b.stretch) return 0;
      const top = el.scrollTop;
      scrollTo(el, top - Math.min(b.stretch, top), true);
      b.pos = el.scrollTop;
      const moved = top - el.scrollTop;
      control.paint(b.stretch - moved);
      control.run();
      return moved;
    },
    settle() { control.run(); },
  }), [scroll]);

  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const feel = wheelFeelState();
    const b = band.current;
    b.pos = el.scrollTop;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY) return;
      // Use the same line and page units as the brief wheel input.
      const dy = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1);
      const direction = dy < 0 ? 'older' : 'newer';
      // The brief column keeps the native wheel (Q17); so does a nested scroller, and a gesture the browser already
      // latched before this listener could cancel it.
      if (!event.cancelable || el.closest('[data-form="brief"]') || innerScroller(event.target, el, dy)) {
        current.current.intent(direction);
        return;
      }
      event.preventDefault();
      const t = event.timeStamp / 1000;
      // A new gesture (a pause, or the other way) measures its pushes into the band afresh.
      if (!(t - feel.t <= WHEEL_FEEL.gestureGap) || Math.sign(dy) !== feel.dir) b.peak = 0;
      let move = wheelMovement(feel, dy, t, el.clientHeight);
      // Moving down while the band is open relaxes it first, along the same curve.
      if (b.stretch && move > 0) {
        const push = bandPush(b.stretch) - move;
        cancelAnimationFrame(b.frame); b.frame = 0; b.velocity = 0;
        control.paint(bandStretch(push));
        move = Math.max(0, -push);
      }
      // Keep the fractional position (scrollTop snaps to device pixels); follow it when something else moved it.
      if (Math.abs(el.scrollTop - b.pos) >= 1) b.pos = el.scrollTop;
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      const next = b.pos + move;
      b.pos = Math.min(max, Math.max(0, next));
      scrollTo(el, b.pos);
      if (next < 0 && !reducedMotion()) {
        // A push stretches and holds the band while it keeps its strength. A fading one (the tail of a momentum
        // that ran into the edge) is absorbed: the release spring is already pulling back, as a native bounce does.
        const push = -next;
        b.peak = Math.max(b.peak, push);
        if (push >= WHEEL_FEEL.bandMinPush && push >= b.peak * WHEEL_FEEL.bandFade) {
          cancelAnimationFrame(b.frame); b.frame = 0; b.velocity = 0;
          b.pushed = t;
          control.paint(bandStretch(bandPush(b.stretch) + push));
        }
      }
      current.current.intent(direction);
      control.run();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      cancelAnimationFrame(b.frame);
      b.frame = 0;
      control.paint(0);
    };
  }, [control, scroll]);
  return control;
}

export function transcriptKeyDirection(key: string, shift: boolean): HistoryDirection | undefined {
  if (key === 'ArrowUp' || key === 'PageUp' || key === 'Home' || (key === ' ' && shift)) return 'older';
  if (key === 'ArrowDown' || key === 'PageDown' || key === 'End' || key === ' ') return 'newer';
}

interface MemoryRange { first: number; end?: number }

/** Mock already owns the full timeline in memory. Use the same viewport/intent paging with bounded slices. */
export function useMemoryTranscript(items: TranscriptItem[], savedFirst?: number) {
  const initial = Math.max(0, items.length - HISTORY_PAGE_SIZE);
  const [range, setRange] = useState<MemoryRange>(() => ({ first: Math.min(savedFirst ?? initial, initial) }));
  const inFlight = useRef(false);
  const first = range.first;
  const end = range.end ?? items.length;
  const selected = useMemo(() => first === 0 && end >= items.length ? items : items.slice(first, end), [end, first, items]);
  useLayoutEffect(() => { inFlight.current = false; }, [range]);
  return {
    first,
    items: selected,
    older: first > 0,
    newer: end < items.length,
    page(direction: HistoryDirection) {
      if (inFlight.current) return;
      inFlight.current = true;
      setRange(previous => {
        const start = previous.first;
        const stop = previous.end ?? items.length;
        if (direction === 'older') return { ...previous, first: Math.max(0, start - HISTORY_PAGE_SIZE) };
        const next = stop + HISTORY_PAGE_SIZE;
        return { first: start, end: next < items.length ? next : undefined };
      });
    },
    anchor(index: number) {
      const end = index + HISTORY_PAGE_SIZE;
      setRange({ first: Math.max(0, index - HISTORY_PAGE_SIZE), end: end < items.length ? end : undefined });
    },
    toTail() { setRange({ first: initial }); },
  };
}
