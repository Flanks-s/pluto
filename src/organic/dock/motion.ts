// Analytic springs on an explicit clock (port of macOS SunHoverMotion): retargeting keeps the current value and
// velocity, so every motion is interruptible from where it is on screen (ARCHITECTURE rule 5). Owner: L2.

export interface SpringSpec { response: number; damping: number }
export const spring = (response: number, damping: number): SpringSpec => ({ response, damping });

export const now = () => performance.now() / 1000;

export class Motion {
  private initial: number;
  private velocity = 0;
  private start = 0;
  private spec: SpringSpec = { response: 0.3, damping: 1 };
  private fade: number | null = null;
  target: number;
  constructor(value: number) { this.initial = value; this.target = value; }

  /** Aim at `goal` from the value and velocity at time `t` (seconds), optionally after `delay`. */
  aim(goal: number, t: number, spec: SpringSpec, delay = 0, fade: number | null = null) {
    if (this.target === goal && this.fade === fade) return;
    const [v, vel] = this.sample(t);
    this.initial = v; this.velocity = vel; this.target = goal; this.start = t + delay; this.spec = spec; this.fade = fade;
  }
  /** Move the whole motion by `d` (where it is, where it goes), its velocity kept: a goal moved by something else. */
  shift(d: number) { this.initial += d; this.target += d; }
  /** Jump to a value with no motion. */
  set(value: number) { this.initial = value; this.target = value; this.velocity = 0; this.fade = null; }
  value(t: number) { return this.sample(t)[0]; }
  moving(t: number) {
    const [v, vel] = this.sample(t);
    return Math.abs(v - this.target) > 1e-4 || Math.abs(vel) > 1e-3;
  }
  private sample(t: number): [number, number] {
    const dt = Math.max(0, t - this.start);
    if (this.fade != null) {
      const q = Math.min(1, dt / this.fade), s = q * q * (3 - 2 * q);
      return [this.initial + (this.target - this.initial) * s, 0];
    }
    const w = (2 * Math.PI) / this.spec.response, z = this.spec.damping, a = this.initial - this.target;
    if (z >= 1) {
      const b = this.velocity + w * a, e = Math.exp(-w * dt);
      return [this.target + (a + b * dt) * e, (b - w * (a + b * dt)) * e];
    }
    const wd = w * Math.sqrt(1 - z * z), b = (this.velocity + z * w * a) / wd;
    const c = Math.cos(wd * dt), s = Math.sin(wd * dt), e = Math.exp(-z * w * dt);
    return [this.target + e * (a * c + b * s), e * (-z * w * (a * c + b * s) + wd * (-a * s + b * c))];
  }
}

export const smooth = (x: number) => { const q = Math.min(1, Math.max(0, x)); return q * q * (3 - 2 * q); };
export const mix = (a: number, b: number, q: number) => a + (b - a) * q;
