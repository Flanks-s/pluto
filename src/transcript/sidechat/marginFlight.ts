import type { ConvId } from '../../store/types';
import type { Rect } from '../../organic/layout/geometry';

const origins = new Map<ConvId, DOMRect>();

export function liftMarginGlass(side: ConvId, glass: HTMLElement) {
  const rect = glass.getBoundingClientRect();
  origins.set(side, rect);
  window.setTimeout(() => {
    if (origins.get(side) === rect) origins.delete(side);
  }, 750);
}

/** ExpandPane, margin source: gather, lift to the seam, open down into the pane, then gather into its island. */
export function animateMarginGlass(side: ConvId, carrier: HTMLElement, panel: HTMLElement, rect: Rect): (() => void) | undefined {
  const from = origins.get(side);
  if (!from) return;
  queueMicrotask(() => {
    if (origins.get(side) === from) origins.delete(side);
  });
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const centre = rect.x + rect.w / 2;
  const cap = Math.min(252, rect.w - 24), height = Math.min(652, rect.h - 40);
  const duration = 720;
  const point = (x: number, y: number, w: number, h: number, radius: number, t: number, opacity = 1) => ({
    offset: t / duration, transform: `translate3d(${x}px,${y}px,0)`,
    width: `${w}px`, height: `${h}px`, borderRadius: `${radius}px`, opacity,
    easing: 'cubic-bezier(.22,.75,.3,1)',
  });
  panel.dataset.scMarginFlight = '';
  const lift = carrier.animate([
    point(from.x, from.y, from.width, from.height, 17, 0),
    point(from.x, from.y, from.width, from.height, 17, 40),
    point(from.x, from.y, 120, 24, 12, 105),
    point(centre - 60, rect.y + 36, 120, 24, 12, 280),
    point(rect.x + 7, rect.y + 36, rect.w - 14, height, 22, 430, 0.72),
    point(centre - cap / 2, rect.y + 40, cap, 27, 13.5, 620, 0.8),
    point(centre - cap / 2, rect.y + 40, cap, 27, 13.5, duration, 0),
  ], { duration });
  const reveal = window.setTimeout(() => {
    panel.dataset.scMarginLand = '';
    panel.removeAttribute('data-sc-margin-flight');
  }, 615);
  const settled = window.setTimeout(() => panel.removeAttribute('data-sc-margin-land'), 735);
  return () => {
    clearTimeout(reveal);
    clearTimeout(settled);
    panel.removeAttribute('data-sc-margin-flight');
    panel.removeAttribute('data-sc-margin-land');
    lift.cancel();
  };
}
