// A damped spring with SwiftUI's parameters (response, damping fraction), as macOS uses for Auto
// (Look.swift Motion 0.42 / 0.86). Owner: L1.
// Interruptible by construction: retargeting keeps the current value and velocity, so a new target continues from
// what is on screen (docs/ARCHITECTURE.md rule 5). At rest the value is exactly the target (no residue).

export class Spring {
  value: number;
  velocity = 0;
  target: number;
  private k: number;
  private c: number;

  /** `precision`: how close (in the value's unit) counts as arrived. */
  constructor(value: number, response = 0.42, damping = 0.86, private precision = 0.01) {
    this.value = value;
    this.target = value;
    this.k = (2 * Math.PI / response) ** 2;
    this.c = (4 * Math.PI * damping) / response;
  }

  get moving(): boolean { return this.value !== this.target || this.velocity !== 0; }

  setTarget(t: number) { this.target = t; }

  /** New response / damping from here on (value and velocity kept), e.g. a different spring up and down. */
  tune(response: number, damping: number) {
    this.k = (2 * Math.PI / response) ** 2;
    this.c = (4 * Math.PI * damping) / response;
  }

  snap(v: number) { this.value = v; this.target = v; this.velocity = 0; }

  /** Advance by dt seconds; returns true while still moving. */
  step(dt: number): boolean {
    if (!this.moving) return false;
    let left = Math.min(dt, 0.1);
    while (left > 1e-6) {
      const h = Math.min(left, 1 / 240);
      const a = -this.k * (this.value - this.target) - this.c * this.velocity;
      this.velocity += a * h;
      this.value += this.velocity * h;
      left -= h;
    }
    if (Math.abs(this.value - this.target) < this.precision && Math.abs(this.velocity) < this.precision * 10) {
      this.value = this.target;
      this.velocity = 0;
      return false;
    }
    return true;
  }
}

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
