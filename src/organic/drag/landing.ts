import { Loop, Spr, clamp, lerp, phase, type Tune } from './kit';
import type { Rect } from '../layout/geometry';

export const LANDING = {
  /** v1 appAccent with Canopy's multicolor accent: the system accent, dark-mode system blue #0A84FF. */
  ACCENT: '10 132 255',
  H: 4, GLOW_A: 0.45, RING_A: 0.65, DIM_A: 0.3,
  BAR_K: 0.5, BAR_MIN: 18, BAR_MAX: 120, BAR_BELOW: 4,
  ORB_W: 18, ORB_BELOW: 8,
  DIV_W: 24, DIV_GAP: 4, DIV_A: 0.65, DIV_LINE: 2, DIV_INSET: 14,
  IN: 0.09, MOVE: 0.12, OUT: 0.08, SCALE: [0.18, 0.9] as Tune, SCALE_FROM: 0.6, LABEL_AFTER: 0.2, LABEL_IN: 0.12,
  Z: 41,
};

export interface LandingTarget {
  /** bar: a line under the bar; orb: a short line under the orb and a ring round it; divider: two strokes under a
   *  Split divider (rect: the divider's box, its height the capsule's) and the divider lit. */
  kind: 'bar' | 'orb' | 'divider';
  rect: Rect;
  /** Back where it was: the short line at .30 and no ring. */
  dim?: boolean;
  /** An orb with something right under it (a header planet over its title capsule): the line goes under that instead,
   *  by the bar rule (a line 8 below a header planet lay across its capsule's words); the ring stays round the orb. */
  under?: Rect;
  /** The input seat opened by a bar-to-column swap, in addition to the header cue. */
  inputSeat?: Rect;
  /** A word above the place, LABEL_AFTER after it lights ("Compare", "Auto"). */
  label?: string;
  /** The place's identity: a new key carries the line there (MOVE); the same key follows its rect at once. */
  key?: string;
  /** The measured rect already has the layout spring, including its width. */
  follow?: boolean;
}

interface Pose { cx: number; cy: number; w: number }

const barPose = (r: Rect): Pose => ({
  cx: r.x + r.w / 2, cy: r.y + r.h + LANDING.BAR_BELOW,
  w: clamp(r.w * LANDING.BAR_K, LANDING.BAR_MIN, LANDING.BAR_MAX),
});

/** Where the line (and the ring) stand for a target. */
export function landingPose(t: LandingTarget): Pose & { ring: Rect | null } {
  const r = t.rect, cx = r.x + r.w / 2;
  if (t.kind === 'divider') return { cx, cy: r.y + r.h + LANDING.BAR_BELOW, w: 2 * LANDING.DIV_W + LANDING.DIV_GAP, ring: null };
  if (t.kind === 'orb' && t.under) {
    const pose = barPose(t.under), ring = !t.dim ? { x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 } : null;
    return { ...pose, w: t.dim ? LANDING.ORB_W : pose.w, ring };
  }
  if (t.kind === 'orb' || t.dim) {
    const ring = t.kind === 'orb' && !t.dim ? { x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 } : null;
    return { cx, cy: r.y + r.h + (t.kind === 'orb' ? LANDING.ORB_BELOW : LANDING.BAR_BELOW), w: LANDING.ORB_W, ring };
  }
  return { ...barPose(r), ring: null };
}

const keyOf = (t: LandingTarget) => t.key ?? `${t.kind}|${t.dim ? 1 : 0}|${Math.round(t.rect.x)},${Math.round(t.rect.y)},${Math.round(t.rect.w)},${Math.round(t.rect.h)}`;
const easeOut = (k: number) => 1 - (1 - k) * (1 - k);
const mixPose = (a: Pose, b: Pose, k: number): Pose =>
  ({ cx: lerp(a.cx, b.cx, k), cy: lerp(a.cy, b.cy, k), w: lerp(a.w, b.w, k) });

export class LandingLine {
  private root: HTMLDivElement;
  private line: HTMLDivElement;
  private line2: HTMLDivElement;
  private ring: HTMLDivElement;
  private div: HTMLDivElement;
  private word: HTMLDivElement;
  private loop = new Loop(dt => this.tick(dt));
  private owner = '';
  private want: LandingTarget | null = null;
  private shown: LandingTarget | null = null;
  private key = '';
  private o = 0;
  private s = new Spr(1);
  private pose: Pose = { cx: 0, cy: 0, w: 0 };
  private from: Pose = { cx: 0, cy: 0, w: 0 };
  private input: Pose | null = null;
  private inputFrom: Pose | null = null;
  private inputK = 0;
  private moveT = 1;
  private ringK = 0;
  private dimK = 0;
  private wordT = 0;
  private wordK = 0;

  constructor(parent: HTMLElement) {
    const el = (cls: string) => { const d = document.createElement('div'); d.className = cls; return d; };
    this.root = el('l4-land');
    this.root.setAttribute('aria-hidden', 'true');
    this.root.style.setProperty('--l4-accent', LANDING.ACCENT);
    this.root.style.zIndex = String(LANDING.Z);
    this.ring = el('l4-land-ring');
    this.div = el('l4-land-div');
    this.line = el('l4-land-line');
    this.line2 = el('l4-land-line');
    this.word = el('l4-land-word');
    this.root.append(this.ring, this.div, this.line, this.line2, this.word);
    parent.appendChild(this.root);
  }

  /** Light (or move to) a place for `owner`; null clears it. Cheap when nothing changed. */
  set(t: LandingTarget | null, owner = '') {
    if (t) this.owner = owner;
    else if (owner && owner !== this.owner) return;
    this.want = t;
    this.loop.kick();
  }

  /** Clear it if `owner` lit it. */
  release(owner = '') { this.set(null, owner); }

  /** For checks (l4.landing): what is lit now and where the line is drawn. */
  probe() {
    const r = this.line.getBoundingClientRect(), g = this.ring.getBoundingClientRect();
    return {
      on: !!this.want, key: this.key, kind: this.shown?.kind ?? null, dim: !!this.shown?.dim, owner: this.owner,
      opacity: +this.o.toFixed(3), line: { x: r.x, y: r.y, w: r.width, h: r.height },
      ring: this.ringK > 0.01 ? { x: g.x, y: g.y, w: g.width, h: g.height } : null,
      word: this.wordK > 0.01 ? this.word.textContent : '',
    };
  }

  destroy() { this.loop.stop(); this.root.remove(); }

  get element() { return this.root; }

  private tick(dt: number): boolean {
    const t = this.want;
    let more = false;
    if (t) {
      const k = keyOf(t), to = landingPose(t);
      if (this.o <= 0.001 || !this.shown) {
        // Coming in: at its place at once, growing in on the scale spring.
        this.pose = { cx: to.cx, cy: to.cy, w: to.w }; this.moveT = 1;
        this.input = null; this.inputFrom = null; this.inputK = 0;
        this.s.set(LANDING.SCALE_FROM);
        this.wordT = 0; this.wordK = 0;
      } else if (k !== this.key) {
        // To another place: carried there over MOVE from where it is drawn now.
        this.from = { ...this.pose }; this.moveT = 0;
        this.inputFrom = this.input;
        this.wordT = 0; this.wordK = 0;
      } else if (!t.follow && this.moveT >= 1 && Math.abs(to.w - this.pose.w) > 4) {
        // The same place, measured anew (a capsule's real width once it is laid out): eased, not snapped.
        this.from = { ...this.pose }; this.moveT = 0;
        this.inputFrom = this.input;
      }
      this.key = k;
      this.shown = t;
      if (this.moveT < 1) {
        this.moveT = Math.min(1, this.moveT + dt / LANDING.MOVE);
        this.pose = mixPose(this.from, to, easeOut(this.moveT));
        more = true;
      } else this.pose = { cx: to.cx, cy: to.cy, w: to.w };
      if (t.inputSeat) {
        const next = barPose(t.inputSeat);
        this.input = this.inputFrom ? mixPose(this.inputFrom, next, easeOut(this.moveT)) : next;
      }
      this.inputK = phase(this.inputK, t.inputSeat ? 1 : 0, dt, LANDING.IN, LANDING.OUT);
      if (!this.inputK) this.input = null;
      this.o = Math.min(1, this.o + dt / LANDING.IN);
      const wantRing = to.ring ? 1 : 0, wantDim = t.dim ? 1 : 0;
      this.ringK = wantRing ? Math.min(1, this.ringK + dt / LANDING.IN) : Math.max(0, this.ringK - dt / LANDING.OUT);
      this.dimK = wantDim ? Math.min(1, this.dimK + dt / LANDING.MOVE) : Math.max(0, this.dimK - dt / LANDING.MOVE);
      this.wordT += dt;
      this.wordK = t.label && this.wordT >= LANDING.LABEL_AFTER ? Math.min(1, this.wordK + dt / LANDING.LABEL_IN) : t.label ? 0 : Math.max(0, this.wordK - dt / LANDING.OUT);
      if (this.o < 1 || this.ringK % 1 !== 0 || this.dimK % 1 !== 0 || (t.label && this.wordK < 1)) more = true;
    } else {
      this.o = Math.max(0, this.o - dt / LANDING.OUT);
      this.ringK = Math.max(0, this.ringK - dt / LANDING.OUT);
      this.wordK = Math.max(0, this.wordK - dt / LANDING.OUT);
      if (this.o > 0) more = true;
      else { this.shown = null; this.key = ''; }
    }
    if (this.s.step(1, dt, LANDING.SCALE)) more = true;
    this.draw();
    // While lit it keeps sampling: its place can move under it (a rehearsal springs the bars).
    return more || !!t;
  }

  private draw() {
    const t = this.shown, on = this.o > 0.001 && !!t;
    const vis = (el: HTMLElement, v: boolean) => { el.style.display = v ? 'block' : 'none'; };
    if (this.root.parentElement === null) return;
    if (!on || !t) { for (const el of [this.line, this.line2, this.ring, this.div, this.word]) vis(el, false); return; }
    const a = this.o * lerp(1, LANDING.DIM_A, this.dimK);
    const { cx, cy, w } = this.pose, H = LANDING.H, sc = this.s.x;
    const put = (el: HTMLElement, { cx, cy, w }: Pose, opacity = a) => {
      vis(el, true);
      el.style.width = `${w.toFixed(2)}px`;
      el.style.transform = `translate(${(cx - w / 2).toFixed(2)}px,${(cy - H / 2).toFixed(2)}px) scale(${sc.toFixed(4)})`;
      el.style.opacity = opacity.toFixed(3);
    };
    if (t.kind === 'divider') {
      const half = LANDING.DIV_W / 2 + LANDING.DIV_GAP / 2;
      put(this.line, { cx: cx - half, cy, w: LANDING.DIV_W });
      put(this.line2, { cx: cx + half, cy, w: LANDING.DIV_W });
      const r = t.rect, h = Math.max(0, r.h - LANDING.DIV_INSET);
      vis(this.div, true);
      this.div.style.height = `${h.toFixed(2)}px`;
      this.div.style.transform = `translate(${(cx - LANDING.DIV_LINE / 2).toFixed(2)}px,${(r.y + (r.h - h) / 2).toFixed(2)}px)`;
      this.div.style.opacity = (this.o * LANDING.DIV_A).toFixed(3);
    } else {
      put(this.line, { cx, cy, w });
      if (this.input) put(this.line2, this.input, Math.min(a, this.inputK));
      else vis(this.line2, false);
      vis(this.div, false);
    }
    const ring = landingPose(t).ring;
    if (ring && this.ringK > 0.001) {
      vis(this.ring, true);
      this.ring.style.width = `${ring.w.toFixed(2)}px`; this.ring.style.height = `${ring.h.toFixed(2)}px`;
      this.ring.style.transform = `translate(${ring.x.toFixed(2)}px,${ring.y.toFixed(2)}px)`;
      this.ring.style.opacity = (this.o * this.ringK * LANDING.RING_A).toFixed(3);
    } else vis(this.ring, false);
    if (t.label && this.wordK > 0.001) {
      vis(this.word, true);
      if (this.word.textContent !== t.label) this.word.textContent = t.label;
      this.word.style.transform = `translate(${cx.toFixed(2)}px,${(t.rect.y - 12).toFixed(2)}px) translate(-50%,-100%)`;
      this.word.style.opacity = (this.o * this.wordK).toFixed(3);
    } else vis(this.word, false);
  }
}

let shared: LandingLine | null = null;

/** The window's one landing line (one drag at a time), in the Organic root above the bars and planets (z 41, with the
 *  drag layer's carriers above it). Made on first use; moved back in if the Organic root was remounted. */
export function landing(): LandingLine {
  const host = document.querySelector<HTMLElement>('.oc-organic') ?? document.body;
  if (shared && shared.element.parentElement !== host) { shared.destroy(); shared = null; }
  if (!shared) shared = new LandingLine(host);
  return shared;
}
