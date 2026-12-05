export const scrollEnd = (el: HTMLElement) => Math.max(0, el.scrollHeight - el.clientHeight);
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// NativeTranscript.scrollToEnd is immediate in macOS 0.8. For W2-23 use the normalized step response
// of a critically damped spring. Truncate its tail so the last frame lands exactly on the target.
const response = (x: number) => 1 - (1 + x) * Math.exp(-x);
const springEnd = response(7);
const spring = (t: number) => t >= 1 ? 1 : response(7 * Math.max(0, t)) / springEnd;
const smooth = (t: number) => t * t * (3 - 2 * t);
const JUMP_MS = 350;
const FADE_OUT_MS = 75;
const FADE_IN_MS = 100;

export function createScrollMotion(el: HTMLElement, root: HTMLElement, onShift: () => void) {
  let frame = 0;
  let shift = 0;

  // --oc-tr-shift and --oc-tr-scroll-alpha do not inherit (transcript.css, S0401 B1): a new reader below the root
  // needs `inherit` on each element between it and the root.
  function paintShift(y: number) {
    shift = y;
    if (y) root.style.setProperty('--oc-tr-shift', `0 ${y}px`);
    else root.style.removeProperty('--oc-tr-shift');
    onShift();
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (shift) paintShift(0);
    root.style.removeProperty('--oc-tr-scroll-alpha');
  }

  /** The virtual list is already at the real offset. Ease its ink into view without losing the saved anchor
   *  or exposing an older scroll offset while pinned. The 28 px transcript bottom inset contains this shift. */
  function settle(delta: number, ms = 160) {
    const from = Math.min(24, shift + delta);
    cancelAnimationFrame(frame);
    if (reduced()) { stop(); return; }
    paintShift(from);
    const start = performance.now();
    function tick(now: number) {
      const y = from * (1 - spring((now - start) / ms));
      paintShift(y);
      frame = y ? requestAnimationFrame(tick) : 0;
    }
    frame = requestAnimationFrame(tick);
  }

  function jump(onEnd: () => void) {
    stop();
    const initialTop = el.scrollTop;
    let travel = scrollEnd(el) - initialTop;
    function finish() {
      el.scrollTop = scrollEnd(el);
      stop();
      onEnd();
    }
    if (reduced() || travel <= 2) { finish(); return; }

    const start = performance.now();
    const far = travel > el.clientHeight;
    const departure = Math.min(el.clientHeight * 0.08, travel - el.clientHeight);
    let travelStart = far ? 0 : start;
    function tick(now: number) {
      if (!travelStart) {
        const fade = Math.min(1, (now - start) / FADE_OUT_MS);
        root.style.setProperty('--oc-tr-scroll-alpha', String(1 - smooth(fade)));
        if (fade < 1) {
          el.scrollTop = initialTop + departure * smooth(fade);
        } else {
          // Move past the intervening history at zero opacity. The next frame mounts the destination rows
          // before they fade back in, so even a very long transcript only travels a screenful in view.
          travel = Math.min(el.clientHeight, scrollEnd(el));
          el.scrollTop = scrollEnd(el) - travel;
          travelStart = now;
        }
      } else {
        const elapsed = now - travelStart;
        if (elapsed >= JUMP_MS) { finish(); return; }
        el.scrollTop = scrollEnd(el) - travel * (1 - spring(elapsed / JUMP_MS));
        if (far) root.style.setProperty('--oc-tr-scroll-alpha', String(smooth(Math.min(1, elapsed / FADE_IN_MS))));
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }

  return { jump, settle, stop };
}
