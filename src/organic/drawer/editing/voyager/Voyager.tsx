import { useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties } from 'react';
import type { BandPhase } from '../../band/bandPhase';
import { VOY, VOY_BOX, VOY_DEFAULTS, VOY_O, voyPlace, type VoyPlace } from './voyagerArt';
import { captionDrop } from '../../../layout/caption';
import { useT } from '../../../../i18n';

interface VoyStore { pos: { x: number; y: number } | null; never: boolean; sig: number; dragging: boolean }
let store: VoyStore = { pos: null, never: false, sig: 0, dragging: false };
const subs = new Set<() => void>();
const set = (p: Partial<VoyStore>) => { store = { ...store, ...p }; subs.forEach(f => f()); };
const read = () => store;

export interface VoyState { place: VoyPlace; never: boolean; sig: number; dragging: boolean }
/** Half the hit lines' 16 px (non-scaling) stroke: how far past the drawing a press still takes Voyager. */
const HIT_HALF = 8;
/** S0402-03: on Windows the drawing and its hit lines stay out of the caption buttons' corner (layout/caption.ts).
 *  Where they would reach under it (the user's default centre W − 53, 44 sits under Close there; or a drag up into
 *  it), Voyager stands lower by exactly as much as the corner needs. macOS: the corner is empty, voyPlace's place. */
function placeVoyager(vw: number, pos: { x: number; y: number } | null): VoyPlace {
  const p = voyPlace(vw, pos);
  const d = captionDrop({ x0: p.x0 - HIT_HALF, y0: p.y0 - HIT_HALF, x1: p.x1 + HIT_HALF, y1: p.y1 + HIT_HALF }, vw);
  return d > 0 ? voyPlace(vw, { x: p.C.x, y: p.C.y + d }) : p;
}
const memo = new Map<string, VoyPlace>();
export function useVoyager(vw: number): VoyState {
  const s = useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, read);
  const key = `${vw}|${s.pos ? `${s.pos.x},${s.pos.y}` : ''}`;
  let place = memo.get(key);
  if (!place) { place = placeVoyager(vw, s.pos); if (memo.size > 32) memo.clear(); memo.set(key, place); }
  return { place, never: s.never, sig: s.sig, dragging: s.dragging };
}
export function resetVoyager() { set({ pos: null, never: false, sig: 0, dragging: false }); }

const transformOf = (V: VoyPlace) =>
  `translate(${V.left.toFixed(1)}px,${V.top.toFixed(1)}px) rotate(${V.rot.toFixed(1)}deg) scale(${(V.k * V.m).toFixed(3)},${V.k.toFixed(3)})`;
const boxStyle = (V: VoyPlace): CSSProperties => ({ width: VOY_BOX.w, height: VOY_BOX.h, transform: transformOf(V),
  transformOrigin: `${VOY_O[0]}px ${VOY_O[1]}px` });

/** The drawing and NEVER SETTLE, in the sky (under the stage). */
export function VoyagerArt({ voy, phase }: { voy: VoyState; phase: BandPhase }) {
  const V = voy.place, H = typeof window !== 'undefined' ? window.innerHeight : 900;
  const leftSide = V.x0 - 10 - 120 > 4;
  const neverStyle: CSSProperties = {
    ...(leftSide ? { left: V.x0 - 10, transform: 'translateX(-100%)' } : { left: V.x1 + 10 }),
    top: Math.max(4, Math.min(H - 20, V.y0 + 9)),
  };
  return (
    <>
      <div className="oc-ed-never" data-on={voy.never || undefined} style={neverStyle}>NEVER SETTLE</div>
      <div className="oc-ed-voy" data-phase={phase} style={boxStyle(V)}>
        <svg viewBox="0 0 176 75" width={VOY_BOX.w} height={VOY_BOX.h} fill="none" strokeLinecap="round" strokeLinejoin="round"
          style={{ stroke: 'var(--b-line)' }}>
          {VOY.lines.map((v, i) => <path key={i} d={v.d} vectorEffect="non-scaling-stroke" strokeWidth={v.w} strokeOpacity={v.o} />)}
          <path key={voy.sig} className={voy.sig ? 'oc-ed-signal' : undefined} d="M 88 22.5 Q 91.5 29 88 35.5 M 92.5 18.5 Q 97.5 29 92.5 39.5"
            vectorEffect="non-scaling-stroke" strokeWidth={0.8} strokeOpacity={0.75} style={{ opacity: 0 }} />
        </svg>
      </div>
    </>
  );
}

/** The hit layer (over the stage, invisible): drag by the lines; a click under 4 px toggles NEVER SETTLE. */
export function VoyagerHit({ voy, idle, vw, vh }: { voy: VoyState; idle: boolean; vw: number; vh: number }) {
  const t = useT();
  const V = voy.place;
  const drag = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const el = useRef<SVGGElement>(null);
  useLayoutEffect(() => () => { drag.current = null; }, []);
  const down = (e: React.PointerEvent) => {
    if (!idle || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    drag.current = { sx: e.clientX, sy: e.clientY, ox: e.clientX - V.C.x, oy: e.clientY - V.C.y, moved: false };
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    const move = (ev: PointerEvent) => {
      const d = drag.current; if (!d) return;
      if (!d.moved && Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) <= 4) return;
      if (!d.moved) { d.moved = true; set({ dragging: true }); }
      set({ pos: { x: Math.max(0, Math.min(vw, ev.clientX - d.ox)), y: Math.max(0, Math.min(vh, ev.clientY - d.oy)) } });
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const d = drag.current; drag.current = null;
      if (!d) return;
      if (!d.moved) set({ never: !store.never, sig: !store.never ? store.sig + 1 : store.sig });
      else set({ dragging: false });
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  return (
    <div className="oc-ed-voy-hit" style={boxStyle(V)}>
      <svg viewBox="0 0 176 75" width={VOY_BOX.w} height={VOY_BOX.h} fill="none" aria-label={t('Voyager 1')} role="button">
        <g ref={el} onPointerDown={down} data-voyager-hit=""
          style={{ cursor: voy.dragging ? 'grabbing' : 'grab', pointerEvents: idle ? 'auto' : 'none' }}>
          {VOY.lines.map((v, i) => <path key={i} d={v.d} vectorEffect="non-scaling-stroke" stroke="#000" strokeOpacity={0}
            strokeWidth={16} pointerEvents="stroke" />)}
        </g>
      </svg>
    </div>
  );
}
export { VOY_DEFAULTS };
