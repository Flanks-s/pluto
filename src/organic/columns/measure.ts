// Text measuring for header titles (one canvas, cached per string). Owner: L1.
import { columnMotion } from '../layout/columnMotion';

const cache = new Map<string, number>();
let ctx: CanvasRenderingContext2D | null = null;

if (typeof document !== 'undefined' && document.fonts) {
  // Titles measured before the UI font arrived were measured in a fallback; measure again and re-place the capsules.
  void document.fonts.ready.then(() => { cache.clear(); columnMotion.reapply(); });
}

/** Width of `text` in the app's UI font at `font` ("weight size", e.g. "500 12px"). */
export function measureText(text: string, font: string): number {
  const key = font + '\u0001' + text;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  if (typeof document === 'undefined') return text.length * 7;
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * 7;
  const family = getComputedStyle(document.body).fontFamily || 'Segoe UI';
  ctx.font = `${font} ${family}`;
  const w = Math.ceil(ctx.measureText(text).width);
  if (document.fonts?.status === 'loaded') cache.set(key, w);
  return w;
}

/** Width of `text` in the header title style at 13 px (weight 600, the app's UI font). */
export function measureTitle(text: string): number {
  const hit = cache.get(text);
  if (hit !== undefined) return hit;
  if (typeof document === 'undefined') return text.length * 7;
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * 7;
  const family = getComputedStyle(document.body).fontFamily || 'Segoe UI';
  ctx.font = `600 13px ${family}`;
  const w = Math.ceil(ctx.measureText(text).width);
  if (document.fonts?.status === 'loaded') cache.set(text, w);
  return w;
}
