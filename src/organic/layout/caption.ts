// The Windows caption buttons (S0402-03). On Windows the window keeps the system's own minimize / maximize / close
// (Electron titleBarOverlay, electron/main.cjs) in its top-right corner, drawn over the page: nothing of Organic may
// sit under them or take a press there. Normie keeps clear of the same corner with the same numbers
// (src/normie/layout.ts N.captionW / captionH); this is the one place Organic reads them. macOS has no such corner (the
// traffic lights are top left): the corner is empty there, so nothing below moves anything on a Mac.
import { isMac } from '../../shell/keys';
import { N } from '../../normie/layout';

export const CAPTION = isMac ? { w: 0, h: 0 } : { w: N.captionW, h: N.captionH };

/** How far something whose box is `x0 … x1`, `y0 … y1` (window px) must move down to stand `gap` px below the corner
 *  of a `vw` wide window: 0 when it is clear of it (always on macOS). */
export function captionDrop(box: { x0: number; y0: number; x1: number; y1: number }, vw: number, gap = 0): number {
  const bottom = CAPTION.h + gap;
  if (!CAPTION.w || box.x1 <= vw - CAPTION.w || box.y0 >= bottom) return 0;
  return bottom - box.y0;
}

/** A clip-path for a layer at `left, top` (window px), `width` wide, in a `vw` wide window that leaves the corner out:
 *  a click-catching backdrop then takes no press under the buttons. undefined when it does not reach the corner. */
export function captionClip(left: number, top: number, width: number, vw: number): string | undefined {
  const x = vw - CAPTION.w - left, y = CAPTION.h - top;
  if (!CAPTION.w || y <= 0 || x >= width) return undefined;
  return `polygon(0 0, ${x}px 0, ${x}px ${y}px, 100% ${y}px, 100% 100%, 0 100%)`;
}
