// The transcript's scroll bar (R12, WM05), drawn over the content like macOS's overlay scroller (NativeTranscript:
// autohidesScrollers, scrollerStyle .overlay). The native bar is hidden. This one's track is the column's safe area
// only, from the content top to the column bottom, so it never reaches under the header or the input row, while the
// content still runs full bleed under the column's fades (ColumnNode.shapeFade). It shows while the reader scrolls
// (wheel, keys, touch, dragging the knob) or brings the pointer to the right edge, and fades out 0.9 s after.
// Programmatic scrolling (following a streaming answer, restoring a position) does not show it. The knob drags; a
// click on the track pages, as macOS does by default.
import { useEffect, useRef, type RefObject } from 'react';

/** Idle time before it fades out (macOS overlay scrollers linger about this long). */
const HIDE_MS = 900;
/** A scroll this soon after a wheel / key / touch is the reader's. */
const INTENT_MS = 400;
/** The pointer this close to the right edge, over the track, reveals it. */
const EDGE = 16;
const MIN_KNOB = 28;
const KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

export function OverlayScroller({ scroll, top, bottom, onScrollIntent, onDrag }: {
  scroll: RefObject<HTMLDivElement | null>;
  /** Track insets from the scroll area's top and bottom. */
  top: number;
  bottom: number;
  onScrollIntent?: () => void;
  /** The knob is being dragged (the reader moves the position). */
  onDrag?: (on: boolean) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onScrollIntent, onDrag });
  callbacks.current = { onScrollIntent, onDrag };

  useEffect(() => {
    const el = scroll.current, tr = track.current, kn = knob.current;
    if (!el || !tr || !kn) return;
    let intent = 0, hideT = 0, shown = false, hover = false;
    let drag: { y: number; top: number; per: number } | null = null;

    const geo = () => {
      const max = el.scrollHeight - el.clientHeight;
      const th = tr.clientHeight;
      if (max <= 1 || th < MIN_KNOB * 1.5) return null;
      const kh = Math.max(MIN_KNOB, Math.round((th * el.clientHeight) / el.scrollHeight));
      return { max, th, kh, y: (th - kh) * Math.min(1, Math.max(0, el.scrollTop / max)) };
    };
    const setShown = (v: boolean) => {
      if (v === shown) return;
      shown = v;
      tr.classList.toggle('on', v);
      if (!v) tr.classList.remove('wide');
    };
    const place = () => {
      const g = geo();
      if (!g) { setShown(false); return null; }
      kn.style.height = `${g.kh}px`;
      kn.style.transform = `translateY(${g.y.toFixed(1)}px)`;
      return g;
    };
    const laterHide = () => {
      clearTimeout(hideT);
      if (!hover && !drag) hideT = window.setTimeout(() => setShown(false), HIDE_MS);
    };
    const show = () => {
      if (!place()) return;
      setShown(true);
      laterHide();
    };
    const setHover = (v: boolean) => {
      if (v === hover) return;
      hover = v;
      if (v) { show(); if (shown) tr.classList.add('wide'); clearTimeout(hideT); return; }
      if (!drag) { tr.classList.remove('wide'); laterHide(); }
    };

    const mark = () => { intent = performance.now() + INTENT_MS; };
    const onKey = (e: KeyboardEvent) => { if (KEYS.has(e.key)) mark(); };
    const onScroll = () => {
      if (drag || performance.now() < intent) show();
      else if (shown) place();
    };
    // Revealing at the edge goes through the scroll area while the track is hidden (it takes no pointer then).
    const onMove = (e: PointerEvent) => {
      if (drag || e.buttons) return;
      const r = el.getBoundingClientRect(), t = tr.getBoundingClientRect();
      setHover(e.clientX >= r.right - EDGE && e.clientX <= r.right && e.clientY >= t.top && e.clientY <= t.bottom);
    };
    const onLeave = () => { if (!tr.matches(':hover')) setHover(false); };
    const onTrackLeave = () => setHover(false);

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      callbacks.current.onScrollIntent?.();
      const g = place();
      if (!g) return;
      if (e.target === kn) {
        drag = { y: e.clientY, top: el.scrollTop, per: g.max / Math.max(1, g.th - g.kh) };
        kn.setPointerCapture(e.pointerId);
        tr.classList.add('drag');
        callbacks.current.onDrag?.(true);
        clearTimeout(hideT);
        return;
      }
      // Track: a page toward the click.
      mark();
      const k = kn.getBoundingClientRect();
      el.scrollBy({ top: (e.clientY < k.top ? -1 : 1) * el.clientHeight * 0.9 });
    };
    const onKnobMove = (e: PointerEvent) => {
      if (!drag) return;
      el.scrollTop = drag.top + (e.clientY - drag.y) * drag.per;
    };
    const onUp = (e: PointerEvent) => {
      if (!drag) return;
      drag = null;
      if (kn.hasPointerCapture(e.pointerId)) kn.releasePointerCapture(e.pointerId);
      tr.classList.remove('drag');
      callbacks.current.onDrag?.(false);
      if (!tr.matches(':hover')) { hover = false; tr.classList.remove('wide'); }
      laterHide();
    };

    // While it shows, keep the knob true to content that grows or shrinks without a scroll.
    const ro = new ResizeObserver(() => { if (shown) place(); });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);

    el.addEventListener('wheel', mark, { passive: true });
    el.addEventListener('touchmove', mark, { passive: true });
    el.addEventListener('keydown', onKey);
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    tr.addEventListener('pointerdown', onDown);
    tr.addEventListener('pointerleave', onTrackLeave);
    kn.addEventListener('pointermove', onKnobMove);
    kn.addEventListener('pointerup', onUp);
    kn.addEventListener('pointercancel', onUp);
    return () => {
      clearTimeout(hideT);
      ro.disconnect();
      el.removeEventListener('wheel', mark);
      el.removeEventListener('touchmove', mark);
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      tr.removeEventListener('pointerdown', onDown);
      tr.removeEventListener('pointerleave', onTrackLeave);
      kn.removeEventListener('pointermove', onKnobMove);
      kn.removeEventListener('pointerup', onUp);
      kn.removeEventListener('pointercancel', onUp);
      if (drag) callbacks.current.onDrag?.(false);
    };
  }, [scroll]);

  return (
    <div ref={track} className="oc-sb" style={{ top, bottom }} aria-hidden>
      <div ref={knob} className="oc-sb-knob" data-smear="solid" />
    </div>
  );
}
