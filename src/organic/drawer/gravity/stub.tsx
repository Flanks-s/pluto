// Test-only stand-ins for lane D4a's floating list card and action button (lane S0102-D4b), shown only under the debug
// flag <html data-dr-stub> (__oc.actions.journey('stub')), never in a normal run. They exist so this lane can be checked
// end to end before D4a lands: a glass list card at the board's CARD1 pose with the contract's hooks (data-dr-root,
// data-dr-card="list", [data-dr-well-slot], height + --dr-fall), and a 40 px button that draws itself at buttonPose(),
// drags into the well like D4a's (6 px, 48 px snap, pull .65) and forwards its pointer to editDrag() in editing.
// gravity.css hides the 8th's drawer, wrench and button copies while the flag is on.
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as RPE } from 'react';
import { DRAG_MIN, buttonPose, editDrag, inScene, journey, onButtonPose, setJourney, useJourney, wellMouth } from '../r3/contract';
import { CARD1, WELL960, WELL_UP } from './frame';
import { dropIntoWell, gravityStubTokens } from './journey';

const flagSubs = new Set<() => void>();
let flagObs: MutationObserver | null = null;
function stubOn() {
  if (typeof document === 'undefined') return 0;
  const r = document.documentElement;
  return r.hasAttribute('data-dr-stub') ? (r.hasAttribute('data-dr-stub-sky') ? 2 : 1) : 0;
}
function useStubFlag() {
  return useSyncExternalStore(f => {
    flagSubs.add(f);
    if (!flagObs) { flagObs = new MutationObserver(() => flagSubs.forEach(g => g())); flagObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-dr-stub', 'data-dr-stub-sky'] }); }
    return () => { flagSubs.delete(f); };
  }, stubOn);
}

export function GravityStub() {
  const on = useStubFlag();
  if (!on) return null;
  return <><StubCard key={on} /><StubButton /></>;
}

function StubCard() {
  const j = useJourney().j;
  const vh = window.innerHeight, h = vh - 56 - CARD1.foot - CARD1.y;
  const open = j === 'float' || j === 'fall';
  return (
    <div className="dr-g-stubroot" data-dr-root="" style={(gravityStubTokens() ?? undefined) as CSSProperties | undefined}>
      <div className="dr-g-stubsky" />
      <div className="dr-g-stubcard" data-dr-card="list" data-open={open || undefined} data-gone={!open && j !== 'closed' || undefined}
        style={{ left: CARD1.x, top: CARD1.y, width: CARD1.w, height: `calc(${h}px + var(--dr-fall, 0px))`,
          transform: `translate(${CARD1.tx}px,${CARD1.ty}px) rotate(${CARD1.rot}deg)`, transformOrigin: `${CARD1.ox}px 100%` }}>
        <div data-dr-well-slot="" style={{ position: 'absolute', left: WELL960.lx, top: h - WELL_UP, width: 0, height: 0 }} />
      </div>
    </div>
  );
}

type Drag = { sx: number; sy: number; moved: boolean; scene: boolean };
function StubButton() {
  const el = useRef<HTMLDivElement>(null);
  const [home, setHome] = useState({ x: 52, y: window.innerHeight - 56 });
  const drag = useRef<Drag | null>(null);
  useEffect(() => {
    const place = () => {
      const e = el.current; if (!e) return;
      const p = buttonPose(innerWidth, innerHeight);
      if (p) { e.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) rotate(${(p.rot ?? 0).toFixed(1)}deg) scale(${p.sx.toFixed(3)},${p.sy.toFixed(3)})`; e.style.opacity = String(p.opacity); }
      else if (!drag.current?.moved) { e.style.transform = `translate(52px,${innerHeight - 56}px) scale(.9)`; e.style.opacity = '1'; }
    };
    const off = onButtonPose(place);
    const onResize = () => { setHome({ x: 52, y: innerHeight - 56 }); place(); };
    window.addEventListener('resize', onResize);
    place();
    return () => { off(); window.removeEventListener('resize', onResize); };
  }, []);
  const at = (e: { clientX: number; clientY: number }) => ({ x: e.clientX, y: e.clientY });
  const pulled = (p: { x: number; y: number }) => {
    const W = wellMouth(innerHeight), d = Math.hypot(p.x - W.x, p.y - W.y);
    if (d > W.r) return { p, inWell: false };
    const k = (1 - d / W.r) * W.pull;
    return { p: { x: p.x + (W.x - p.x) * k, y: p.y + (W.y - p.y) * k }, inWell: true };
  };
  const down = (e: RPE<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
    const scene = inScene(journey().j);
    drag.current = { sx: e.clientX, sy: e.clientY, moved: false, scene };
    if (scene) { editDrag()?.down(at(e)); return; }
    if (journey().j === 'closed') setJourney('float');   // pressing summons the Drawer (W6-15)
  };
  const move = (e: RPE<HTMLDivElement>) => {
    const d = drag.current; if (!d) return;
    if (d.scene) { editDrag()?.move(at(e)); return; }
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < DRAG_MIN) return;
    d.moved = true;
    const { p } = pulled(at(e)), b = el.current;
    if (b) b.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) scale(${(36 * 1.1 / 40).toFixed(3)})`;
  };
  const up = (e: RPE<HTMLDivElement>) => {
    const d = drag.current; drag.current = null; if (!d) return;
    if (d.scene) { editDrag()?.up(at(e)); return; }
    if (!d.moved) { if (journey().j === 'float' && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < DRAG_MIN && d.sx !== -1) { /* short press keeps it floating */ } return; }
    const { p, inWell } = pulled(at(e));
    if (inWell && dropIntoWell(p)) return;
    const b = el.current; if (b) b.style.transform = `translate(${home.x}px,${home.y}px) scale(.9)`;
  };
  return (
    <div ref={el} className="dr-g-stubll" role="button" aria-label="Action button (stub)"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>LA</div>
  );
}
