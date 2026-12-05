import { memo, type CSSProperties } from 'react';
import { bleedBlur } from './bleed';

/** One blur layer: `blur` px, its mask opaque from the edge to `solid` % of the edge's height, clear at `clear` %. */
export interface EdgeLayer { blur: number; solid: number; clear: number }
/** The layers, then the dim: [stop %, alpha of the canvas colour] from the edge inwards. */
export interface EdgeSpec { layers: EdgeLayer[]; dim: [stop: number, alpha: number][] }

export const EDGE_TOP: EdgeSpec = {
  layers: [{ blur: 1, solid: 70, clear: 100 }, { blur: 3, solid: 55, clear: 82 }, { blur: 7, solid: 40, clear: 66 },
    { blur: 14, solid: 25, clear: 50 }],
  dim: [[0, 0.9], [55, 0.78], [82, 0.3], [100, 0]],
};
export const EDGE_TOP_HELD: EdgeSpec = {
  layers: [{ blur: 2, solid: 84, clear: 100 }, { blur: 5, solid: 80, clear: 94 }, { blur: 10, solid: 78, clear: 88 },
    { blur: 18, solid: 74, clear: 84 }],
  dim: [[0, 0.9], [72, 0.82], [88, 0.3], [100, 0]],
};
/** Board `.edge.bot`: the top edge's blur layers mirrored; dim .8 → 50 % .3 → 100 % 0. */
export const EDGE_BOTTOM: EdgeSpec = {
  layers: EDGE_TOP.layers,
  dim: [[0, 0.8], [50, 0.3], [100, 0]],
};

export const EDGE_UNDER_CAPSULE = 70;
export const EDGE_BOTTOM_H = 150;

const dir = (side: 'top' | 'bottom') => (side === 'top' ? 'to bottom' : 'to top');

/**
 * S0201-13: the blur layers are turned off and back on only by the full bleed's off -> wait -> in (bleed.ts,
 * DESIGN-SWITCH-BLEED-S0201): each layer registers there and is written there (its opacity while it fades, not drawn at
 * all while off). The edge shedding of S0201-02 (d7ee60f, d780616, 55a29c6, fa2b4fc; an A/B since a75f592) is gone with
 * it: one way to turn edges off, not two (OC Main, 12-03).
 */
const track = (el: HTMLElement | null) => bleedBlur(el);

/** `end` (optional, S0201-05): where the solid part ends, in px from the edge's left end, for an edge whose own width
 *  follows its column by CSS (a right fade given from the right would change with the width in every frame of a switch).
 *  Past the edge's right end it is solid to that end, as a `right` of 0. */
type SideFade = { left: number; right: number; end?: number };
const across = (fade: SideFade) =>
  `linear-gradient(to right, transparent 0, #000 ${fade.left}px, #000 ${fade.end !== undefined ? `${fade.end}px` : `calc(100% - ${fade.right}px)`}, transparent 100%)`;

/** S0201-02 (W7-01): each blur layer's box ends where its mask is clear (`clear` % of the edge from its side): past that
 *  it drew nothing but cost a blur of the backdrop every frame. Its mask's stops are the same places in that box. */
function layerBox(side: 'top' | 'bottom', l: EdgeLayer): CSSProperties {
  return { position: 'absolute', left: 0, right: 0, [side]: 0, height: `${l.clear}%` };
}

function layerStyle(side: 'top' | 'bottom', l: EdgeLayer, fade?: SideFade): CSSProperties {
  const solid = Math.round((l.solid / Math.max(1, l.clear)) * 10000) / 100;
  const down = `linear-gradient(${dir(side)}, #000 0%, #000 ${solid}%, transparent 100%)`;
  const blur = `blur(${l.blur}px)`;
  if (!fade) return { backdropFilter: blur, WebkitBackdropFilter: blur, maskImage: down, WebkitMaskImage: down };
  // Both masks at once (intersected): the band towards the edge, and the side fade.
  const mask = `${down}, ${across(fade)}`;
  return { backdropFilter: blur, WebkitBackdropFilter: blur, maskImage: mask, WebkitMaskImage: mask,
    maskComposite: 'intersect', WebkitMaskComposite: 'source-in' };
}

function dimStyle(side: 'top' | 'bottom', dim: EdgeSpec['dim'], fade?: SideFade): CSSProperties {
  const stops = dim.map(([at, a]) => `color-mix(in srgb, var(--oc-bg) ${Math.round(a * 1000) / 10}%, transparent) ${at}%`);
  const style: CSSProperties = { background: `linear-gradient(${dir(side)}, ${stops.join(', ')})` };
  if (fade) {
    style.maskImage = across(fade);
    style.WebkitMaskImage = across(fade);
  }
  return style;
}

export interface ScrollEdgeProps {
  side: 'top' | 'bottom';
  /** px from `side` inwards. */
  height: number;
  spec?: EdgeSpec;
  /** px between `side` of the positioned parent and the edge's outer end (default 0). */
  offset?: number;
  /** Optional (added after e9d3ef5, backward compatible): the dim fades in over this many px from the edge's left and
   *  right ends, so a column whose text keeps an inset does not draw a dark box with hard sides on the canvas washes
   *  (no seam at the window margin or between columns); the blur layers fade with it (a backdrop blur's own border
   *  shows as a faint line on the washes). */
  sideFade?: SideFade;
  /** Optional (added after f7eb056, backward compatible): false leaves the dim out, for a caller that fades its text
   *  with `edgeMask` instead (same curve on the text, nothing painted on the canvas: no darker slab over the canvas
   *  washes next to a column that has none). */
  dim?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** The edge: absolutely placed in its positioned parent, full width, never takes pointer events. */
export const ScrollEdge = memo(function ScrollEdge({ side, height, spec = side === 'top' ? EDGE_TOP : EDGE_BOTTOM,
  offset = 0, sideFade, dim = true, className, style }: ScrollEdgeProps) {
  return (
    // data-smear "none" (lane 05, motion/smear.ts): a scroll edge moves with its column but is never smeared.
    <div className={`oc-scroll-edge${className ? ` ${className}` : ''}`} data-scroll-edge={side} data-smear="none" aria-hidden
      style={{ position: 'absolute', left: 0, right: 0, [side]: offset, height, pointerEvents: 'none', ...style }}>
      {/* The blur layers: off and back on only through the full bleed's mechanism (bleed.ts). */}
      {spec.layers.map((l, i) => <i key={i} data-edge={spec.layers.length - 1 - i} ref={track}
        style={{ ...layerBox(side, l), ...layerStyle(side, l, sideFade) }} />)}
      {dim && <i style={{ position: 'absolute', inset: 0, ...dimStyle(side, spec.dim, sideFade) }} />}
    </div>
  );
});

/** The dim as a mask for the scrolling text itself (`mask-image` on the scroller): at each point the text keeps
 *  1 − the dim's alpha, so it fades exactly as under the painted dim over a plain canvas, and nothing is drawn on the
 *  canvas. `top` / `bottom`: the edges' heights in px from the scroller's ends (0 = none). */
export function edgeMask(top: { spec?: EdgeSpec; height: number } | null, bottom: { spec?: EdgeSpec; height: number } | null): string {
  const keep = (a: number) => `rgba(0, 0, 0, ${Math.round((1 - a) * 1000) / 1000})`;
  const stops: string[] = [];
  if (top && top.height > 0) for (const [at, a] of (top.spec ?? EDGE_TOP).dim) stops.push(`${keep(a)} ${(top.height * at) / 100}px`);
  else stops.push('#000 0px');
  if (bottom && bottom.height > 0) {
    for (const [at, a] of [...(bottom.spec ?? EDGE_BOTTOM).dim].reverse()) stops.push(`${keep(a)} calc(100% - ${(bottom.height * at) / 100}px)`);
  } else stops.push('#000 100%');
  return `linear-gradient(to bottom, ${stops.join(', ')})`;
}
