// A body sprite in a canvas of `size` CSS px, drawn once per (body, size, lit, light, state) from the sprite cache.
// Before its map has loaded it shows a shaded disc of the body's tint, never an empty or white frame (M05, M37).
// A change of state colour or of the lit side is never one frame (M11.45): from what is on screen now it crossfades
// to the new sprite (render.ts PHASE.fade), and into or out of a blood moon the red front sweeps across the disc from
// the side away from LL (macOS BodyPhaseLighting, failSweep / failEdge). Frames run only while that lasts.
// Owner: L2.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { BODIES, type BodyKey } from './bodies';
import {
  PHASE, preloadTextures, sprite, subscribeTextures, texturesVersion, type PhaseSt, type SpriteSpec,
} from './render';
import { useDpr } from '../shell/dpr';

preloadTextures();

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** S0102-10 (W6-17): the crossfade's old sprite fades out on the compositor: its opacity 1 - smooth(t), sampled. */
const FADE_OUT: Keyframe[] = Array.from({ length: 17 }, (_, k) => ({ offset: k / 16, opacity: 1 - smooth(k / 16) }));
const reduced = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function BodyCanvas({ body, size, planet, lit, dir, st = 'none', pixelScale = 1, className }: {
  body: BodyKey; size: number; planet: number; lit: number; dir: number; st?: PhaseSt; pixelScale?: number;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const shown = useRef<SpriteSpec | null>(null);
  const raf = useRef(0);
  /** The old sprite on top of the new one while it fades out (a plain crossfade). */
  const fade = useRef<{ el: HTMLCanvasElement; anim: Animation } | null>(null);
  const endFade = () => { const f = fade.current; fade.current = null; if (f) { f.anim.cancel(); f.el.remove(); } };
  const tv = useSyncExternalStore(subscribeTextures, texturesVersion);
  // Live (L5 batch 11): moving between a Retina and a 1x screen redraws the backing store at the new ratio.
  const dpr = Math.max(1, Math.min(3, useDpr()));
  const px = Math.max(4, Math.round(size * dpr * pixelScale));
  useEffect(() => () => { cancelAnimationFrame(raf.current); endFade(); }, []);
  useLayoutEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const g = cv.getContext('2d');
    if (!g) return;
    const spec: SpriteSpec = { body, px, planet, lit, dir, st };
    const sp = sprite(spec);
    const prev = shown.current;
    // Only a change of state or lit side animates; a new size, body or light direction (a move) draws at once.
    const same = !!prev && prev.body === body && prev.px === px && prev.planet === planet
      && Math.abs(prev.dir - dir) < 1e-3;
    const changed = !!prev && (prev.st !== st || Math.abs(prev.lit - lit) > 0.004);
    let from: HTMLCanvasElement | null = null;
    if (sp && same && changed && cv.width === px && !reduced()) {
      from = document.createElement('canvas');
      from.width = px; from.height = px;
      const fg = from.getContext('2d')!;
      fg.drawImage(cv, 0, 0);
      // What shows now includes the old sprite still fading out on top.
      const f = fade.current;
      const o = f ? Number(getComputedStyle(f.el).opacity) : 0;
      if (f && o > 0) { fg.globalAlpha = o; fg.drawImage(f.el, 0, 0); fg.globalAlpha = 1; }
    }
    cancelAnimationFrame(raf.current); raf.current = 0;
    endFade();
    if (cv.width !== px) { cv.width = px; cv.height = px; }
    g.clearRect(0, 0, px, px);
    if (!sp) {
      // Loading: the body's own tint, shaded toward LL like the sprite will be.
      shown.current = null;
      const c = px / 2, R = c * planet;
      const gr = g.createRadialGradient(c + Math.cos(dir) * R * 0.45, c + Math.sin(dir) * R * 0.45, R * 0.1, c, c, R);
      gr.addColorStop(0, BODIES[body].hex); gr.addColorStop(1, 'rgba(40,40,40,1)');
      g.fillStyle = gr; g.beginPath(); g.arc(c, c, R, 0, Math.PI * 2); g.fill();
      return;
    }
    shown.current = spec;
    if (!from) { g.drawImage(sp, 0, 0); return; }
    const old = from, fromFail = prev!.st === 'fail', toFail = st === 'fail';
    const sweep = fromFail !== toFail;
    const dur = (sweep ? PHASE.failSweep : PHASE.fade[st]) * 1000;
    // The red front: along the direction toward LL, red where the projection is below it (soft over failEdge).
    const c = px / 2, R = c * planet, ux = Math.cos(dir), uy = Math.sin(dir), edge = PHASE.failEdge;
    const tmp = sweep ? document.createElement('canvas') : null;
    if (tmp) { tmp.width = px; tmp.height = px; }
    const red = toFail ? sp : old, other = toFail ? old : sp;
    if (!tmp) {
      // A plain crossfade: the new sprite drawn once, the old one on a copy of this canvas laid exactly over it, faded
      // out by the compositor (it was both drawn again every display frame). Same pixels: old x (1 - e) over new.
      g.drawImage(sp, 0, 0);
      const el = cv.cloneNode(false) as HTMLCanvasElement;
      el.width = px; el.height = px;
      el.getContext('2d')!.drawImage(old, 0, 0);
      for (const k of Object.keys(el.dataset)) delete el.dataset[k];
      el.dataset.ocFade = '';
      el.setAttribute('aria-hidden', 'true');
      el.style.pointerEvents = 'none';
      const pos = getComputedStyle(cv).position;
      if (pos === 'static' || pos === 'relative') {
        el.style.position = 'absolute'; el.style.left = `${cv.offsetLeft}px`; el.style.top = `${cv.offsetTop}px`;
      }
      cv.after(el);
      const anim = el.animate(FADE_OUT, { duration: dur, easing: 'linear', fill: 'forwards' });
      fade.current = { el, anim };
      anim.onfinish = () => { if (fade.current?.el === el) endFade(); };
      return;
    }
    const t0 = performance.now();
    const frame = () => {
      const e = smooth((performance.now() - t0) / dur);
      g.clearRect(0, 0, px, px);
      if (e >= 1) { g.drawImage(sp, 0, 0); raf.current = 0; return; }
      // Into or out of a blood moon: the red front sweeps across the disc (a mask that moves: drawn per frame, rare).
      const front = toFail ? -1.3 + 2.6 * e : 1.3 - 2.6 * e;
      const t = tmp.getContext('2d')!;
      t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, px, px); t.drawImage(red, 0, 0);
      const a = front - edge, b = front + edge;
      const gr = t.createLinearGradient(c + a * R * ux, c + a * R * uy, c + b * R * ux, c + b * R * uy);
      gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      t.globalCompositeOperation = 'destination-in'; t.fillStyle = gr; t.fillRect(0, 0, px, px);
      t.globalCompositeOperation = 'source-over';
      g.drawImage(other, 0, 0); g.drawImage(tmp, 0, 0);
      raf.current = requestAnimationFrame(frame);
    };
    frame();
  }, [body, px, planet, lit, dir, st, tv]);
  return <canvas ref={ref} className={`oc-body${className ? ` ${className}` : ''}`} width={px} height={px} style={{ width: size, height: size }} />;
}
