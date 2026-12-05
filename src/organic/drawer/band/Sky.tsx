import { useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import type { EditGeo } from '../positionGeometry';
import { ROCKS } from './glyphs';
import type { BandPhase } from './bandPhase';
import { VoyagerArt, type VoyState } from '../editing/voyager/Voyager';
import { tipsLayout } from '../editing/TipsBand';
import { useLang } from '../../../i18n';

const f1 = (v: number) => (+v).toFixed(1);
const f2 = (v: number) => (+v).toFixed(2);

/** The board's PRNG (mulberry32), so the field is the board's, star for star. */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
/** Board STARF: r2's density (210 stars per 1440 × 900) over a 5200 × 1500 field, seed 26113002, in window px from the
 *  top left (a bigger window shows more of the same field; nothing stretches). */
const STARF = (() => {
  const r = rng(26113002), out: { x: number; y: number; r: number; o: number; tint: boolean }[] = [];
  const n = Math.round(210 * (5200 * 1500) / (1440 * 900));
  for (let i = 0; i < n; i++) {
    const x = r() * 5200, y = r() * 1500, m = r(), q = r(), t = r(), big = m > 0.968;
    out.push({ x, y, r: big ? 1.1 : 0.4 + q * 0.45, o: big ? 0.78 : 0.14 + q * 0.4, tint: t < 0.2 });
  }
  return out;
})();
const starMemo = new Map<string, { tint: boolean; o: string; d: string }[]>();
/** The stars inside the window, one path per colour × opacity step (board starPaths). */
function starPaths(W: number, H: number) {
  const key = `${W}x${H}`;
  const hit = starMemo.get(key);
  if (hit) return hit;
  const bk = new Map<string, string>();
  for (const s of STARF) {
    if (s.x > W || s.y > H) continue;
    const k = (s.tint ? 't' : 'w') + (Math.round(s.o * 10) / 10).toFixed(1);
    bk.set(k, (bk.get(k) ?? '') + `M ${f1(s.x - s.r)} ${f1(s.y)} a ${f2(s.r)} ${f2(s.r)} 0 1 0 ${f2(2 * s.r)} 0 a ${f2(s.r)} ${f2(s.r)} 0 1 0 ${f2(-2 * s.r)} 0 `);
  }
  const out = [...bk].map(([k, d]) => ({ tint: k[0] === 't', o: k.slice(1), d }));
  if (starMemo.size > 16) starMemo.clear();
  starMemo.set(key, out);
  return out;
}

/** The belt's live state while it is dragged (OrbitBand's loop): its radius, the pointer, the strain. */
export interface BeltLive { R: number; Rptr: number; aPtr: number; strain: number; light: boolean }
/** One draw of the belt: `live` while dragged, null at rest; `on` = dragging. */
export type BeltDraw = (live: BeltLive | null, on: boolean) => void;

/** The belt's dots, glow and halo arc for a radius (board renderVals beltArcD / beltArcCss / beltPaths / beltGlowO). */
function beltPaths(sun: { x: number; y: number }, R: number, S: number, aP: number, reach: number, hot: boolean, dragging: boolean) {
  const arcPt = (a: number) => `${f1(sun.x + R * Math.cos(a))} ${f1(sun.y + R * Math.sin(a))}`;
  const a0 = -58 * Math.PI / 180, a1 = 14 * Math.PI / 180;
  const arc = `M ${arcPt(a0)} A ${f1(R)} ${f1(R)} 0 0 1 ${arcPt(a1)}`;
  const buckets = new Map<string, string>();
  let glow = '';
  for (const q of ROCKS) {
    const near = Math.exp(-Math.pow((q.a - aP) / 0.3, 2)), r = R + q.g * (1 - 0.6 * S) + S * reach * 0.85 * near;
    const x = sun.x + r * Math.cos(q.a), y = sun.y + r * Math.sin(q.a);
    const o = Math.min(0.95, q.o + 0.16 + (dragging ? 0.14 + S * 0.5 * Math.exp(-Math.pow((q.a - aP) / 0.4, 2)) : 0)).toFixed(1);
    const qr = +(q.r * 1.2).toFixed(2);
    const dot = `M ${f1(x - qr)} ${f1(y)} a ${qr} ${qr} 0 1 0 ${f2(2 * qr)} 0 a ${qr} ${qr} 0 1 0 ${f2(-2 * qr)} 0 `;
    buckets.set(o, (buckets.get(o) ?? '') + dot);
    glow += dot;
  }
  return {
    arc, glow, buckets,
    arcWidth: 16 * (1 - 0.45 * S), arcOpacity: 0.13 + (hot ? 0.09 : 0) + 0.2 * S,
    glowOpacity: Math.min(1, 0.55 + (hot ? 0.25 : 0) + 0.3 * S),
  };
}
const BUCKETS = ['0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8', '0.9', '1.0'];

export interface OrbitView { r: number; used: boolean; bad: boolean; entry: string }

export function Sky({ G, vw, vh, orbits, badN, moveTr, vis, entering, voy, beltR, hotBelt, beltDragging, drawers, phase }: {
  G: EditGeo; vw: number; vh: number; orbits: OrbitView[]; badN: number; moveTr: string; vis: boolean; entering: boolean;
  voy: VoyState; beltR: number; hotBelt: boolean; beltDragging: boolean; drawers: MutableRefObject<Set<BeltDraw>>;
  phase: BandPhase;
}) {
  const sun = G.sun, CW = G.fit.cw, ROW = G.ROW;
  const stars = useMemo(() => starPaths(vw, vh), [vw, vh]);
  // The tips' widths are measured in the current language (S0201-14): a switch lays their quiet place out again.
  useLang();
  const tips = tipsLayout(G, voy.place);
  // Board quietS / quietO: soft (σ 10) black rects in the masks, by how much each place is quieted.
  const dts = { x: 112, y: ROW + 22, w: 118, h: 22 };
  const tipsQ = { x: tips.left - 10, y: 27, w: tips.width + 20, h: 34 };
  const flashAB = badN % 2 ? 'A' : 'B';
  return (
    <>
      <div className="oc-ed-sky-ground" />
      {/* Three layers, each its own paint (and compositing) layer, so a frame that redraws the belt never repaints the
          stars or the orbits under their soft masks (measured at 2560 × 1080: one svg repainted everything per frame). */}
      <svg className="oc-ed-sky-svg" width={vw} height={vh} viewBox={`0 0 ${vw} ${vh}`} data-sky="stars">
        <defs>
          <filter id="oc-sky-soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="10" /></filter>
          <mask id="oc-sky-quietS" maskUnits="userSpaceOnUse" x={-200} y={-200} width={vw + 400} height={vh + 400}>
            <rect x="-200" y="-200" width={vw + 400} height={vh + 400} fill="#fff" />
            <g filter="url(#oc-sky-soft)">
              <rect x="-40" y="-40" width={CW + 30} height={vh + 80} fill="#000" fillOpacity=".72" />
              <rect x={dts.x} y={dts.y} width={dts.w} height={dts.h} fill="#000" fillOpacity=".9" />
              <rect x={tipsQ.x} y={tipsQ.y} width={tipsQ.w} height={tipsQ.h} fill="#000" fillOpacity=".85" />
            </g>
          </mask>
        </defs>
        <g className="oc-ed-stars" mask="url(#oc-sky-quietS)">
          {stars.map(s => <path key={(s.tint ? 't' : 'w') + s.o} d={s.d} fillOpacity={s.o} data-tint={s.tint || undefined}
            style={{ fill: s.tint ? 'var(--b-star-tint)' : 'var(--b-star)' }} />)}
        </g>
      </svg>
      {/* The orbits' two masks (the upward fade, the soft quieting) are CSS masks on two wrappers, referencing the same
          SVG masks in a defs-only svg: a mask there is its own compositing layer, drawn once. Inside the orbits' svg the
          masks (one with a σ 10 Gaussian over the whole window) were redrawn with every frame of the orbits' entry,
          exit and moves (S0201-09: the orbits alone held edit in / out at 0.79 / 0.76 of the 144 Hz refreshes, 0.86 /
          0.84 without them). Same masks, same order (content × quieting × fade), same user space: the wrappers sit at
          the sky's origin, the svg's view box is the window in px. */}
      <svg className="oc-ed-sky-defs" width={0} height={0} aria-hidden>
        <defs>
          <linearGradient id="oc-sky-orbfade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity=".1" />
            <stop offset=".69" stopColor="#fff" stopOpacity=".45" />
            <stop offset=".865" stopColor="#fff" stopOpacity="1" />
            <stop offset="1" stopColor="#fff" stopOpacity="1" />
          </linearGradient>
          <filter id="oc-sky-soft2" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="10" /></filter>
          <mask id="oc-sky-orbmask" maskUnits="userSpaceOnUse" x={-200} y={-200} width={vw + 400} height={vh + 400}>
            <rect x="0" y={vh - 1100} width={vw + 200} height="1100" fill="url(#oc-sky-orbfade)" />
          </mask>
          <mask id="oc-sky-quietO" maskUnits="userSpaceOnUse" x={-200} y={-200} width={vw + 400} height={vh + 400}>
            <rect x="-200" y="-200" width={vw + 400} height={vh + 400} fill="#fff" />
            <g filter="url(#oc-sky-soft2)">
              <rect x="-200" y="-200" width={Math.max(0, sun.x - 2 + 200)} height={vh + 400} fill="#000" />
              <rect x="-40" y="-40" width={CW + 30} height={vh + 80} fill="#000" fillOpacity=".55" />
              <rect x={dts.x} y={dts.y} width={dts.w} height={dts.h} fill="#000" fillOpacity=".9" />
              <rect x={tipsQ.x} y={tipsQ.y} width={tipsQ.w} height={tipsQ.h} fill="#000" fillOpacity=".8" />
            </g>
          </mask>
        </defs>
      </svg>
      <div className="oc-ed-orbits" data-mask="fade">
        <div className="oc-ed-orbits" data-mask="quiet">
          <svg className="oc-ed-sky-svg" width={vw} height={vh} viewBox={`0 0 ${vw} ${vh}`} data-sky="orbits">
            {orbits.map((o, i) => (
              <circle key={i} className={o.bad && badN ? `oc-orbflash-${flashAB}` : undefined} data-band-orbit={i}
                data-bad={o.bad || undefined} cx={sun.x} cy={sun.y} fill="none" strokeWidth={1}
                strokeDasharray={o.used || o.bad ? undefined : '2 5'}
                style={{
                  stroke: o.bad ? 'var(--b-amber)' : 'var(--b-line)', strokeOpacity: o.bad ? 0.8 : 0.36,
                  r: `${o.r.toFixed(2)}px`, opacity: vis ? 1 : 0, transform: `scale(${vis ? 1 : 0.84})`,
                  transformBox: 'view-box', transformOrigin: `${f1(sun.x)}px ${f1(sun.y)}px`,
                  transition: `${moveTr}, ${o.entry}`,
                } as React.CSSProperties} />
            ))}
          </svg>
        </div>
      </div>
      {/* The belt: the orbits' upward fade (a CSS mask, the board's orbfade stops), clipped right of the sun (it never
          reaches the list or DRAG TO SAVE; the tips row's soft quieting is left out of this layer). Its halo and glow
          are blurred by the compositor (CSS filter on their own layers), not by SVG filters re-rastered on the CPU
          every frame of a drag (measured: dropped frames at 2560 × 1080). Same Gaussian (CSS blur = σ). */}
      <div className="oc-ed-belt" style={{
        clipPath: `inset(0 0 0 ${f1(sun.x)}px)`,
        maskImage: `linear-gradient(to bottom, rgba(0,0,0,.1) ${vh - 1100}px, rgba(0,0,0,.45) ${f1(vh - 1100 + 0.69 * 1100)}px, #000 ${f1(vh - 1100 + 0.865 * 1100)}px)`,
        WebkitMaskImage: `linear-gradient(to bottom, rgba(0,0,0,.1) ${vh - 1100}px, rgba(0,0,0,.45) ${f1(vh - 1100 + 0.69 * 1100)}px, #000 ${f1(vh - 1100 + 0.865 * 1100)}px)`,
      }}>
        <BeltArt sun={sun} R={beltR} hot={hotBelt} dragging={beltDragging} drawers={drawers} vis={vis} entering={entering} vw={vw} vh={vh} />
      </div>
      <VoyagerArt voy={voy} phase={phase} />
    </>
  );
}

function BeltArt({ sun, R, hot, dragging, drawers, vis, entering, vw, vh }: {
  sun: { x: number; y: number }; R: number; hot: boolean; dragging: boolean;
  drawers: MutableRefObject<Set<BeltDraw>>; vis: boolean; entering: boolean; vw: number; vh: number;
}) {
  const arc = useRef<SVGPathElement>(null), glowL = useRef<SVGSVGElement>(null), glow = useRef<SVGPathElement>(null);
  const haloL = useRef<SVGSVGElement>(null);
  const dots = useRef<(SVGPathElement | null)[]>([]);
  // S0201-09: the halo's and the glow's Gaussians are baked into their layers' raster at rest (an SVG filter: drawn
  // once), and run as the compositor's CSS filter only while the belt is redrawn every frame (dragged or springing
  // back, `live`). As CSS filters at rest they were two full-window blur passes in every frame the window drew: in
  // the real window the belt's blurs alone held edit in / out at 0.83 / 0.83 of the 144 Hz refreshes (0.88 / 0.87
  // without them). Same Gaussians (CSS blur(r) is sigma r; stdDeviation is sigma, in the window's px).
  const bake = (on: boolean) => {
    const h = haloL.current, g = glowL.current;
    if (h) h.style.filter = on ? 'none' : 'blur(7px)';
    if (g) g.style.filter = on ? 'none' : 'blur(3.2px)';
    if (on) { arc.current?.setAttribute('filter', 'url(#oc-belt-halo)'); glow.current?.setAttribute('filter', 'url(#oc-belt-glow)'); }
    else { arc.current?.removeAttribute('filter'); glow.current?.removeAttribute('filter'); }
  };
  const draw = (R2: number, S: number, aP: number, reach: number, hot2: boolean, drag2: boolean, baked = false) => {
    bake(baked);
    const P = beltPaths(sun, R2, S, aP, reach, hot2, drag2);
    arc.current?.setAttribute('d', P.arc);
    if (arc.current) { arc.current.style.strokeWidth = `${f1(P.arcWidth)}px`; arc.current.style.strokeOpacity = P.arcOpacity.toFixed(2); }
    glow.current?.setAttribute('d', P.glow || 'M 0 0');
    if (glowL.current) glowL.current.style.opacity = P.glowOpacity.toFixed(2);
    BUCKETS.forEach((b, i) => dots.current[i]?.setAttribute('d', P.buckets.get(b) || 'M 0 0'));
  };
  const drawRef = useRef(draw); drawRef.current = draw;
  useLayoutEffect(() => {
    const fn: BeltDraw = (live, on) => {
      if (live) drawRef.current(live.R, live.strain, live.aPtr, Math.max(-46, Math.min(46, live.Rptr - live.R)), true, on);
      else drawRef.current(R, 0, 0, 0, hot, false, true);
    };
    drawers.current.add(fn);
    return () => { drawers.current.delete(fn); };
  });
  // At rest (and on hover) the belt is drawn from its rest radius.
  useLayoutEffect(() => { if (!dragging) draw(R, 0, 0, 0, hot, false, true); });
  const box = { width: vw, height: vh, viewBox: `0 0 ${vw} ${vh}` };
  return (
    <div className="oc-band-belt" style={{ opacity: vis ? 1 : 0, transition: `opacity ${vis ? 500 : 300}ms ease ${vis && entering ? 1500 : 0}ms` }}>
      <svg className="oc-ed-belt-l" data-belt="halo" ref={haloL} {...box} style={{ filter: 'none' }}>
        <defs>
          <filter id="oc-belt-halo" filterUnits="userSpaceOnUse" x={-60} y={-60} width={vw + 120} height={vh + 120}
            colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation="7" /></filter>
          <filter id="oc-belt-glow" filterUnits="userSpaceOnUse" x={-60} y={-60} width={vw + 120} height={vh + 120}
            colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation="3.2" /></filter>
        </defs>
        <path ref={arc} fill="none" strokeLinecap="round" filter="url(#oc-belt-halo)" style={{ stroke: 'var(--b-acc)' }} />
      </svg>
      <svg className="oc-ed-belt-l" data-belt="glow" ref={glowL} {...box} style={{ filter: 'none' }}>
        <path ref={glow} filter="url(#oc-belt-glow)" style={{ fill: 'var(--b-acc)' }} />
      </svg>
      <svg className="oc-ed-belt-l" data-belt="dots" {...box}>
        {BUCKETS.map((b, i) => <path key={b} ref={el => { dots.current[i] = el; }} fillOpacity={b} style={{ fill: 'var(--b-rock)' }} />)}
      </svg>
    </div>
  );
}
