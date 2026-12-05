// Motion kit for the drag and notify layers (owner: L4).
// Same integrator as the Orrery boards (DragMakeWay02 `sp`, macOS PulseSpring): a spring given as
// [response in s, damping ratio], stepped at 240 Hz, at rest under 0.004 / 0.04. Everything is retargeted from
// the current value, so any motion can be interrupted (ARCHITECTURE rule 5).
// One requestAnimationFrame loop per layer, and only while something moves (rule 8: nothing animates at rest).

export type Tune = readonly [response: number, damping: number];

export class Spr {
  x: number;
  v = 0;
  constructor(x: number) { this.x = x; }
  /** Step toward `to`. Returns true while still moving. */
  step(to: number, dt: number, c: Tune): boolean {
    if (this.x === to && this.v === 0) return false;
    const w = (2 * Math.PI) / c[0], k = w * w, d = 2 * c[1] * w;
    let n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    while (n-- > 0) { this.v += (k * (to - this.x) - d * this.v) * h; this.x += this.v * h; }
    if (Math.abs(to - this.x) < 0.004 && Math.abs(this.v) < 0.04) { this.x = to; this.v = 0; return false; }
    return true;
  }
  set(x: number) { this.x = x; this.v = 0; }
}

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** Smoothstep on 0..1. */
export const sm = (x: number) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

/** Linear phase toward 0 or 1 (content layers: in over `inS`, out over `outS`), as macOS PulseContentPhase. */
export function phase(k: number, to: 0 | 1, dt: number, inS: number, outS: number): number {
  return to === 1 ? Math.min(1, k + dt / inS) : Math.max(0, k - dt / outS);
}

/** One-layer appear / disappear: Gaussian blur and fade (boards' `fb`). */
export function blurFade(el: HTMLElement | null, k: number, blur: number) {
  if (!el) return;
  el.style.opacity = k.toFixed(3);
  el.style.filter = k >= 1 || k <= 0 || blur <= 0 ? 'none' : `blur(${((1 - k) * blur).toFixed(2)}px)`;
  // display, not only visibility: a child that sets its own visibility would still show inside a hidden parent.
  el.style.display = k <= 0 ? 'none' : '';
  el.style.visibility = k <= 0 ? 'hidden' : 'visible';
}

/** A rAF loop that runs `tick(dt)` until it returns false, and starts again on `kick()`. */
export class Loop {
  private raf = 0;
  private last = 0;
  private readonly tick: (dt: number) => boolean;
  constructor(tick: (dt: number) => boolean) { this.tick = tick; }
  kick() {
    if (this.raf) return;
    this.last = performance.now();
    const run = (now: number) => {
      // Clamp dt so a hidden tab or a long frame never throws things across the window.
      const dt = Math.min(1 / 30, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      let more = false;
      try { more = this.tick(dt); } catch (err) { console.warn('[L4 loop] tick error', err); more = false; }
      this.raf = more ? requestAnimationFrame(run) : 0;
    };
    this.raf = requestAnimationFrame(run);
  }
  stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }
  get running() { return this.raf !== 0; }
}

/** Write a box (left/top as transform) in one go. */
export function place(el: HTMLElement | null, x: number, y: number, w: number, h: number, r?: number, extra = '') {
  if (!el) return;
  el.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)${extra}`;
  el.style.width = `${Math.max(0, w).toFixed(2)}px`;
  el.style.height = `${Math.max(0, h).toFixed(2)}px`;
  if (r !== undefined) el.style.borderRadius = `${Math.max(0, r).toFixed(2)}px`;
}

/** Shown or not drawn at all (display none, so no child can outlive it with its own visibility). */
export function show(el: HTMLElement | null, on: boolean) {
  if (!el) return;
  el.style.display = on ? '' : 'none';
  el.style.visibility = on ? 'visible' : 'hidden';
}
