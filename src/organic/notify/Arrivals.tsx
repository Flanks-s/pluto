// W13 new conversation arrives (owner L4; IslandBirth timing, M37, M38). A conversation that appears in the Dock
// arrives as its own textured planet (never a dark disc): the Dock makes room (its owner moves the other planets on
// the layout change) while this layer draws the newcomer growing out of nothing, a small swell past full size and
// back (IslandBirth: swell to 1.07, recoil [.3, .62]), with a one-layer blur fade. Then it hands back to the Dock's
// own planet in one task (takeover).
import { memo, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Planet } from '../../celestial/Planet';
import { useOC } from '../../store';
import type { ConvId } from '../../store/types';
import { Spr, Loop, sm, blurFade, type Tune } from '../drag/kit';
import { take, release } from '../drag/takeover';
import { geo } from '../drag/seats';
import { dockLive } from '../dock/overlay';
import { sprite } from '../../celestial/render';
import { BODIES, planetDiameter, type BodyKey } from '../../celestial/bodies';

const OWNER = 'arrive';

/**
 * Warm the planet renderer before anything arrives (M38 audit): the first sprite of a body at a size decodes its map
 * level and shades the sphere on the main thread (~60 ms for a new conversation: one long frame right as the Dock
 * makes room). In idle time, one body and size at a time, every body is drawn once at the Dock, brief-header and
 * full-header sizes, so an arrival only shades its own light angle. Uses the renderer's public sprite(); nothing is
 * shown.
 */
let warmed = false;
function warmPlanets() {
  if (warmed || typeof window === 'undefined') return;
  warmed = true;
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const jobs: { body: BodyKey; size: number }[] = [];
  for (const body of Object.keys(BODIES) as BodyKey[]) for (const size of [32, 44, 56]) jobs.push({ body, size });
  const idle = (fn: () => void) => {
    const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(fn, { timeout: 1500 }); else setTimeout(fn, 50);
  };
  const step = () => {
    const j = jobs[0];
    if (!j) return;
    try {
      const px = Math.max(4, Math.round(j.size * dpr));
      const out = sprite({ body: j.body, px, planet: planetDiameter(j.size) / j.size, lit: 1, dir: Math.PI * 0.75 });
      if (!out) { idle(step); return; } // its map is not loaded yet: try again later
    } catch { /* never into the app */ }
    jobs.shift();
    if (jobs.length) idle(step);
  };
  idle(step);
}
const A = { RECOIL: [0.3, 0.62] as Tune, IN: 0.12, BLUR: 8, D: 56, DELAY: 0.06 };

/** `d`: the planet is drawn at its Dock seat's own size, so its sprite is the one the Dock's planet uses next (one
 *  render, shared through the renderer's cache) instead of a second, larger one scaled down. */
interface Arrival { conv: ConvId; s: Spr; k: number; t: number; d: number }

// S0102-10 (W6-17): memo (no props): its parent's renders (a Dock frame, a notice scene) no longer render it.
export const Arrivals = memo(function Arrivals() {
  useEffect(() => { warmPlanets(); }, []);
  const [list, setList] = useState<ConvId[]>([]);
  const els = useRef(new Map<ConvId, HTMLElement>());
  const live = useRef(new Map<ConvId, Arrival>());
  const loop = useRef<Loop | null>(null);
  if (!loop.current) {
    loop.current = new Loop(dt => {
      const s = useOC.getState();
      const g = geo(s.dragPreview ?? s.layout);
      let more = false;
      const done: ConvId[] = [];
      for (const a of live.current.values()) {
        a.t += dt;
        const el = els.current.get(a.conv);
        // The Dock's own live numbers for its planet (L2: magnification and rise included), never a layout read:
        // reading the element's rect here forced a full layout in the frame the newcomer mounts (~23 ms, audit M38).
        const o = dockLive.orbs.get(a.conv) ?? g.dockOrbs.find(x => x.id === a.conv);
        const r = o ? { x: o.cx - o.d / 2, y: o.cy - o.d / 2, w: o.d, h: o.d } : null;
        if (!el || !r) { done.push(a.conv); continue; }
        let moving = false;
        if (a.t >= A.DELAY) {
          if (a.s.step(1, dt, A.RECOIL)) moving = true;
          a.k = Math.min(1, a.k + dt / A.IN);
          if (a.k < 1) moving = true;
        } else moving = true;
        const d = r.w, D = a.d;
        el.style.transform = `translate(${(r.x + r.w / 2 - D / 2).toFixed(2)}px,${(r.y + r.h / 2 - D / 2).toFixed(2)}px) scale(${((d / D) * Math.max(0, a.s.x)).toFixed(4)})`;
        blurFade(el, sm(a.k), A.BLUR);
        if (!moving) done.push(a.conv);
        else more = true;
      }
      if (done.length) {
        for (const id of done) {
          live.current.delete(id);
          const el = els.current.get(id);
          if (el) { el.style.display = 'none'; el.style.visibility = 'hidden'; }
          release(OWNER, id, 'dock-orb');
        }
        setList([...live.current.keys()]);
      }
      return more;
    });
  }

  useEffect(() => {
    // Conversations seen so far; new ones wait here until their Dock slot exists (data and layout are two writes).
    const known = new Set(Object.keys(useOC.getState().conversations));
    const waiting = new Set<ConvId>();
    const unsub = useOC.subscribe(st => {
      for (const id of Object.keys(st.conversations)) {
        if (known.has(id)) continue;
        known.add(id); waiting.add(id);
        // W5-28 (S3002-06, Q12): one that is not in the layout by the end of this task stays in the Organic Drawer
        // (Organic full, or a chat Core lists that never came in): no arrival; dragged in later, it lands as a drag.
        window.setTimeout(() => waiting.delete(id), 0);
      }
      if (!waiting.size) return;
      const fresh = [...waiting].filter(id => st.layout.dock.includes(id) || st.layout.columns.includes(id));
      if (!fresh.length) return;
      for (const id of fresh) waiting.delete(id);
      const docked = fresh.filter(id => st.layout.dock.includes(id));
      if (!docked.length) return;
      // Render the newcomers first, then hide the Dock's own planets in the same task.
      const g = geo(st.dragPreview ?? st.layout);
      for (const id of docked) {
        const seat = g.dockOrbs.find(o => o.id === id);
        live.current.set(id, { conv: id, s: new Spr(0), k: 0, t: 0, d: Math.max(8, Math.round(seat?.d ?? 32)) });
      }
      flushSync(() => setList([...live.current.keys()]));
      for (const id of docked) { take(OWNER, id, 'dock-orb'); const el = els.current.get(id); if (el) blurFade(el, 0, 0); }
      loop.current!.kick();
    });
    return () => { unsub(); loop.current?.stop(); };
  }, []);

  return (
    <>
      {list.map(id => {
        const D = live.current.get(id)?.d ?? A.D;
        return (
          <div key={id} className="l4n-arrive" style={{ width: D, height: D }}
            ref={el => { if (el) els.current.set(id, el); else els.current.delete(id); }}>
            <Planet conv={id} size={D} variant="dock" />
          </div>
        );
      })}
    </>
  );
});
