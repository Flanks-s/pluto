// The running shimmer on "Thinking", "Running", "Working" (S0102-10, W6-17: compositor only).
// The look is the old one exactly: ink at .42 with a band to .92 (stops 0 / 45 / 90 % of a 220 % wide tile) sweeping
// left to right once every 1.8 s. The old rule moved `background-position` of a `background-clip: text` gradient, which
// repaints the text on the main thread every display frame while anything runs (60-144 paints a second for a word).
// Now the word itself is the dim .42 ink, and a copy of it in ink .5 is added on top (`plus-lighter`, inside the
// word's own isolated group): .42 + .5 x band = the old .42 .. .92 at every pixel. The band is a mask on a wide strip
// that moves by `transform`, the copy inside it moves back by the same amount so it stays on the word: both are
// transform animations the compositor runs without the main thread (ARCHITECTURE rule 8). transcript.css has the
// numbers. The copy is a pseudo-element (`data-t`), so the word's text content stays one word.
// The two loops are Web Animations on one start time, not CSS animations: a CSS animation fires `animationiteration`
// at every lap (React listens for it at the root), and Blink wakes the main thread for each one (measured: 2 main
// frames a second per word, each repainting the page's root layers).
// The dim ink is its own block (`.oc-shimmer-ink`, S0401 B3), not the shimmer's box: Chromium repaints a
// `background-clip: text` box in full whenever anything inside it is checked for paint invalidation
// (object_paint_invalidator.cc, "to update the background on any change in the subtree"), and the moving band was
// inside it, so every main frame (any other motion, a tool's trace) re-painted and re-rastered the word. The ink has no
// moving descendant now. The highlight box keeps a still, invisible spacer as wide as its widest band position, so the
// band's move no longer changes its scrollable overflow each frame (which re-cloned the fragments up to the root).
import { memo, useLayoutEffect, useRef } from 'react';

/** Strip and copy, from and to (transcript.css says where the numbers come from). One lap = 1.8 s, linear. */
const LAP_MS = 1800;
const BAND: Keyframe[] = [{ transform: 'translateX(-55.1515%)' }, { transform: 'translateX(-15.1515%)' }];
const COPY: Keyframe[] = [{ transform: 'translateX(364%)' }, { transform: 'translateX(100%)' }];

export const Shimmer = memo(function Shimmer({ text, className }: { text: string; className?: string }) {
  const band = useRef<HTMLSpanElement>(null);
  const copy = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const b = band.current, c = copy.current;
    if (!b || !c || typeof b.animate !== 'function') return;
    const timing: KeyframeAnimationOptions = { duration: LAP_MS, iterations: Infinity, easing: 'linear' };
    const laps = [b.animate(BAND, { ...timing, id: 'oc-shimmer-band' }), c.animate(COPY, { ...timing, id: 'oc-shimmer-copy' })];
    // One clock for both, so the copy never drifts off the word.
    const t0 = document.timeline.currentTime;
    if (t0 != null) for (const a of laps) a.startTime = t0;
    return () => { for (const a of laps) a.cancel(); };
  }, []);
  return (
    <span className={`oc-shimmer${className ? ` ${className}` : ''}`}>
      <span className="oc-shimmer-ink">{text}</span>
      <span className="oc-shimmer-hl" aria-hidden><span ref={band} className="oc-shimmer-band"><span ref={copy} className="oc-shimmer-copy" data-t={text} /></span></span>
    </span>
  );
});
