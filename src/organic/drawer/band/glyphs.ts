// Line drawings of unclaimed planets on the orbit band (board GLYPH, verbatim; unchanged in the merged board r3): the outline plus each body's own mark.
// Body radius 12 in a 40-unit box centred on 0; `fill` parts are filled with the space colour so a ring passes behind.
import type { PlanetBody } from '../../../store/types';

export interface GlyphPart { d: string; t?: string; fill?: boolean }

function circ(cx: number, cy: number, r: number) { return `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0`; }
function chord(y: number) { const h = Math.sqrt(144 - y * y); return `M ${(-h).toFixed(2)} ${y} L ${h.toFixed(2)} ${y}`; }
function ell(cx: number, cy: number, rx: number, ry: number) { return `M ${cx - rx} ${cy} a ${rx} ${ry} 0 1 0 ${2 * rx} 0 a ${rx} ${ry} 0 1 0 ${-2 * rx} 0`; }
const BODY = circ(0, 0, 12);

export const GLYPH: Record<Exclude<PlanetBody, 'moon'>, GlyphPart[]> & Partial<Record<PlanetBody, GlyphPart[]>> = {
  mercury: [{ d: BODY }, { d: circ(-4, -4, 1.8) }, { d: circ(4.5, 3, 2.4) }, { d: circ(-2.5, 6.5, 1.3) }],
  venus: [{ d: BODY }, { d: 'M -10.5 -3 Q 0 -8.5 10.5 -3' }, { d: 'M -10 4 Q 0 -0.5 10 4' }],
  mars: [{ d: BODY }, { d: 'M -5.2 -10.8 Q 0 -8.4 5.2 -10.8' }, { d: 'M -9 2.5 Q -4.5 5.5 0 1.5 Q 4 -2 8.5 1.5' }],
  ceres: [{ d: BODY }, { d: circ(3, -2.5, 1.5) }],
  jupiter: [{ d: BODY }, { d: chord(-5) }, { d: chord(-1) }, { d: chord(3.5) }, { d: ell(4, 6.8, 2.6, 1.5) }],
  saturn: [{ d: 'M -19 0 A 19 5 0 0 1 19 0', t: 'rotate(-14)' }, { d: BODY, fill: true }, { d: chord(-4) }, { d: chord(2) },
    { d: 'M -19 0 A 19 5 0 0 0 19 0', t: 'rotate(-14)' }],
  uranus: [{ d: 'M 0 -18 A 3.6 18 0 0 1 0 18', t: 'rotate(10)' }, { d: BODY, fill: true },
    { d: 'M 0 -18 A 3.6 18 0 0 0 0 18', t: 'rotate(10)' }],
  neptune: [{ d: BODY }, { d: ell(-4, -3, 2.8, 1.6) }, { d: chord(5.5) }],
  pluto: [{ d: BODY }, { d: 'M 3.2 0.4 C 3.2 -2.4 -1 -2.4 -0.9 0.9 C -0.8 4 3.2 7.4 3.2 7.4 C 3.2 7.4 7.2 4 7.3 0.9 C 7.4 -2.4 3.2 -2.4 3.2 0.4 Z' }],
  haumea: [{ d: 'M -17 0 A 17 3.2 0 0 1 17 0', t: 'rotate(-8)' }, { d: ell(0, 0, 13.5, 8), t: 'rotate(-8)', fill: true },
    { d: 'M -17 0 A 17 3.2 0 0 0 17 0', t: 'rotate(-8)' }],
  eris: [{ d: BODY }, { d: circ(15.5, -11, 2) }],
};

/** Kuiper belt rocks in polar form round the sun (board ROCKS, seed 1992: 1992 QB1 was the first one found after
 *  Pluto; Drawer r3: −58° … +14°). Angle a in radians, g = radial offset in px. */
export const ROCKS = (() => {
  let seed = 1992;
  const r = () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const out: { a: number; g: number; r: number; o: number }[] = [];
  for (let k = 0; k < 300; k++) {
    const a = (-58 + r() * 72) * Math.PI / 180, g = (r() + r() + r() - 1.5) * 7.5, big = r() > .965;
    out.push({ a, g, r: big ? 1.2 : +(0.35 + r() * 0.55).toFixed(2), o: big ? 0.7 : +(0.22 + r() * 0.4).toFixed(2) });
  }
  return out;
})();
