import type { ConvId } from '../../store/types';
import { HOVER } from '../intent';
import { register } from '../../debug/api';
import { oc } from '../../store';
import { BROWSER_ID } from './browser';

export const MORPH = {
  /** ms: HOVER.scan (the Q hint's glide between planets); Peek.tsx PEEK.out. */
  open: HOVER.scan * 1000, close: 260,
  /** overlayBackdrop.css blur; QPeek.tsx QPEEK.scanBlur (the peak, at g = .5). */
  blur: 22, bump: 7,
  /** A (board 7 round 2, adopted): from the Q card, px at the card's full size. */
  a: { dy: -40, rx: 340, ry: 245, s0: 0.45, s1: 0.66, floor: [-6, 8] as const },
  /** The full end: an ellipse solid out to the halo's corners, so the walls alone shape it. */
  full: { s0: 0.72, s1: 0.86 },
  /** dock.css .oc-peek --peek-feather / --peek-dock-feather (macOS PeekHalo.outer). */
  feather: 84, dockFeather: 18,
  /** Windows in g (the same both ways). */
  win: { hint: [0, 0.35], swap: [0.35, 0.65], chev: [0.6, 1], done: [0.6, 0.9], reply: [0.65, 0.98], wake: 0.2 },
  /** ms: today's Peek close fade (dock.css .oc-peek.out). */
  fade: 100,
} as const;

type Dir = 'open' | 'close';
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const e3 = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const sm = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, g: number) => a + (b - a) * g;
/** Progress at `t` ms into a direction (board gOf), and the time that direction reaches `g` (board tOf). */
export const gOf = (dir: Dir, t: number) => (dir === 'open' ? e3(t / MORPH.open) : 1 - e3(t / MORPH.close));
export const tOf = (dir: Dir, g: number) =>
  (dir === 'open' ? MORPH.open * (1 - Math.cbrt(1 - clamp01(g))) : MORPH.close * (1 - Math.cbrt(clamp01(g))));
/** The glass's blur at g: 22, +7 at the fastest point. */
export const blurAt = (g: number) => MORPH.blur + MORPH.bump * Math.sin(Math.PI * clamp01(g));

export interface Box { l: number; t: number; r: number; b: number }
interface Ell { cx: number; cy: number; rx: number; ry: number; s0: number; s1: number }
type Q4 = [number, number, number, number];
/** A glass shape (window px): the ellipse, and two feathered walls (outer, inner, inner, outer) in x and in y. */
export interface Shape { e: Ell; x: Q4; y: Q4; wash: Box }

/** The Q peek's glass, A, for a card drawn at `card` (window px, scaled as drawn). */
export function qShape(card: Box): Shape {
  const A = MORPH.a, k = (card.r - card.l) / 280, F = MORPH.feather;
  const e = { cx: (card.l + card.r) / 2, cy: (card.t + card.b) / 2 + A.dy * k, rx: A.rx * k, ry: A.ry * k, s0: A.s0, s1: A.s1 };
  const f0 = card.b + A.floor[0] * k, f1 = card.b + A.floor[1] * k;
  return {
    e, x: [e.cx - e.rx - F, e.cx - e.rx, e.cx + e.rx, e.cx + e.rx + F], y: [e.cy - e.ry - F, e.cy - e.ry, f0, f1],
    wash: { l: e.cx - e.rx, t: e.cy - e.ry, r: e.cx + e.rx, b: f1 },
  };
}

/** The full Peek's glass for its card `frame`: 84 past the card left, right and top (a brief column's from the
 *  window's top), 18 under it (dock.css .oc-peek > .oc-peek-halo). */
export function fullShape(frame: Box, brief: boolean): Shape {
  const F = MORPH.feather, top = brief ? 0 : frame.t;
  const H = { l: frame.l - F, r: frame.r + F, t: top - F, b: frame.b + MORPH.dockFeather };
  const hx = (H.r - H.l) / 2, hy = (H.b - H.t) / 2, s0 = MORPH.full.s0;
  return {
    e: { cx: H.l + hx, cy: H.t + hy, rx: hx * Math.SQRT2 / s0, ry: hy * Math.SQRT2 / s0, s0, s1: MORPH.full.s1 },
    x: [H.l, frame.l, frame.r, H.r], y: [H.t, top, frame.b, H.b], wash: H,
  };
}

/** The glass at g between the Q end `a` and the full end `b`. At g = 0 every wall stands where it does not cut A
 *  (where the full Peek's stands when that is further out: board, "the left and top walls stand where full Peek's are
 *  from the start"); the floor slides from A's to the Peek's. */
export function shapeAt(a: Shape, b: Shape, g: number): Shape {
  const x0: Q4 = [Math.min(a.x[0], b.x[0]), Math.min(a.x[1], b.x[1]), Math.max(a.x[2], b.x[2]), Math.max(a.x[3], b.x[3])];
  const y0: Q4 = [Math.min(a.y[0], b.y[0]), Math.min(a.y[1], b.y[1]), a.y[2], a.y[3]];
  const l4 = (p: Q4, q: Q4): Q4 => [lerp(p[0], q[0], g), lerp(p[1], q[1], g), lerp(p[2], q[2], g), lerp(p[3], q[3], g)];
  const E = (k: keyof Ell) => lerp(a.e[k], b.e[k], g);
  return {
    e: { cx: E('cx'), cy: E('cy'), rx: E('rx'), ry: E('ry'), s0: E('s0'), s1: E('s1') }, x: l4(x0, b.x), y: l4(y0, b.y),
    wash: { l: lerp(a.wash.l, b.wash.l, g), t: lerp(a.wash.t, b.wash.t, g), r: lerp(a.wash.r, b.wash.r, g),
      b: lerp(a.wash.b, b.wash.b, g) },
  };
}

const ramp4 = (v: number, q: Q4) =>
  (v <= q[0] || v >= q[3] ? 0 : v < q[1] ? (v - q[0]) / (q[1] - q[0]) : v > q[2] ? (q[3] - v) / (q[3] - q[2]) : 1);
/** How much glass there is at (x, y) (board alphaAt; the checks sample it against the screen). */
export function alphaAt(S: Shape, x: number, y: number) {
  const e = S.e, dx = (x - e.cx) / e.rx, dy = (y - e.cy) / e.ry, r = Math.sqrt(dx * dx + dy * dy);
  const a = r <= e.s0 ? 1 : r <= e.s1 ? 1 - 0.4 * (r - e.s0) / (e.s1 - e.s0) : r < 1 ? 0.6 * (1 - r) / (1 - e.s1) : 0;
  return a * ramp4(x, S.x) * ramp4(y, S.y);
}

const px = (n: number) => n.toFixed(1) + 'px';
/** The element's box: where the shape has any glass, inside the window. */
function boxOf(S: Shape, vw: number, vh: number): Box {
  const e = S.e;
  const l = Math.max(S.x[0], e.cx - e.rx, 0), r = Math.min(S.x[3], e.cx + e.rx, vw);
  const t = Math.max(S.y[0], e.cy - e.ry, 0), b = Math.min(S.y[3], e.cy + e.ry, vh);
  return { l: Math.floor(l), t: Math.floor(t), r: Math.ceil(Math.max(l, r)), b: Math.ceil(Math.max(t, b)) };
}
function maskOf(S: Shape, o: Box) {
  const e = S.e;
  const lin = (dir: string, q: Q4, z: number) => `linear-gradient(${dir}, rgba(0,0,0,0) ${px(q[0] - z)}, #000 ${px(q[1] - z)}, `
    + `#000 ${px(q[2] - z)}, rgba(0,0,0,0) ${px(q[3] - z)})`;
  return `radial-gradient(${px(e.rx)} ${px(e.ry)} at ${px(e.cx - o.l)} ${px(e.cy - o.t)}, rgba(0,0,0,1) `
    + `${(e.s0 * 100).toFixed(2)}%, rgba(0,0,0,.6) ${(e.s1 * 100).toFixed(2)}%, rgba(0,0,0,0) 100%), `
    + `${lin('to right', S.x, o.l)}, ${lin('to bottom', S.y, o.t)}`;
}
/** overlayBackdrop.css's washes (closest-side in the glass's box), at explicit sizes so they slide with the shape. */
function washOf(w: Box, o: Box) {
  const W = w.r - w.l, H = w.b - w.t;
  const at = (fx: number, fy: number, rx: number, ry: number) =>
    `${px(rx * W)} ${px(ry * H)} at ${px(w.l + fx * W - o.l)} ${px(w.t + fy * H - o.t)}`;
  return `radial-gradient(${at(0.62, 0.3, 0.38, 0.3)}, var(--oc-wash-tr), transparent 85%), `
    + `radial-gradient(${at(0.32, 0.78, 0.32, 0.22)}, var(--oc-wash-bl), transparent 85%), `
    + `radial-gradient(${at(0.5, 0.5, 0.5, 0.5)}, color-mix(in srgb, var(--oc-bg) 46%, transparent) 0%, `
    + 'color-mix(in srgb, var(--oc-bg) 30%, transparent) 60%, transparent 100%)';
}

// ---------- The two ends ----------

/** Where the Q card is drawn (QPeek.tsx): its box before the transform, the transform's origin and scale. */
export interface QPose { key: ConvId; left: number; bottom: number; cx: number; ty: number; scale: number; W: number;
  H: number; p: number; glass: number; plus: number }
/** The card's box on screen for `q`. */
export function cardBox(q: QPose): Box {
  const ox = q.cx, oy = q.bottom + q.ty, s = q.scale;
  return { l: ox + (q.left - ox) * s, r: ox + (q.left + q.W - ox) * s, t: oy - q.H * s, b: oy };
}

/** The Q side (QPeekCtl). */
export interface QSide {
  root(): HTMLElement | null;
  part(name: 'planet' | 'cap' | 'l1' | 'l2' | 'hint' | 'body'): HTMLElement | null;
  /** The pose of a hint on `key` at progress `p` (null: the planet is not in the Dock row). */
  poseFor(key: ConvId, p: number): QPose | null;
  /** Show the root at `q` (the morph draws its pieces); ask for `key`'s content. */
  hold(q: QPose): void;
  /** The "+" over `key`. */
  setPlus(key: ConvId, v: number): void;
  /** Full reached: hide the hint and forget its hover. */
  release(): void;
  /** Q reached: the hint stands grown on `key` (folding as usual if the pointer has left). */
  resume(key: ConvId): void;
}

interface Piece { el: HTMLElement; r: DOMRect; base: number }
interface Pair { q: Piece | null; f: Piece | null }

export class PeekMorph {
  q: QSide | null = null;
  glass: HTMLDivElement | null = null;
  /** The Dock planet under the pointer (DockOrbs). */
  pointerOn: ConvId | null = null;
  /** Set right before a close by key (Space on the planet, Esc): only those go back to the Q peek. A click (on the
   *  planet it swaps it into the column; elsewhere it is an outside press), a layout change, a drag or the pointer
   *  leaving all fade as before. */
  byKey = false;
  speed = 1;
  seekTo: number | null = null;
  private conv: ConvId | null = null;
  private mode: 'idle' | 'q' | 'morph' | 'full' | 'fade' = 'idle';
  private dir: Dir = 'open';
  private t = 0;
  private last = 0;
  private raf = 0;
  private fadeTimer = 0;
  private qp: QPose | null = null;
  private card: HTMLElement | null = null;
  private brief = false;
  private pieces: { planet: Pair; isl: Pair; l1: Pair; l2: Pair; rows: (Piece & { w: readonly [number, number]; focus: boolean })[];
    hint: HTMLElement | null; hintBase: number; body: HTMLElement | null; chev: HTMLElement | null } | null = null;
  private onGone: (() => void) | null = null;
  /** What the checks read: the mode, the direction and g now. */
  get now() { return { mode: this.mode, dir: this.dir, g: this.g(), conv: this.conv }; }

  private g() {
    if (this.mode === 'full') return 1;
    if (this.mode === 'q' || this.mode === 'idle') return 0;
    return gOf(this.dir, this.t);
  }

  // ---------- The glass ----------

  private drawGlass(S: Shape, opacity: number, blur: number) {
    const el = this.glass;
    if (!el) return;
    if (opacity <= 0.002) { el.style.visibility = 'hidden'; return; }
    const o = boxOf(S, window.innerWidth, window.innerHeight);
    if (o.r - o.l < 1 || o.b - o.t < 1) { el.style.visibility = 'hidden'; return; }
    el.style.visibility = 'visible';
    el.style.transition = '';
    el.style.transform = `translate(${o.l}px, ${o.t}px)`;
    el.style.width = o.r - o.l + 'px';
    el.style.height = o.b - o.t + 'px';
    const mask = maskOf(S, o);
    el.style.maskImage = mask;
    el.style.setProperty('-webkit-mask-image', mask);
    el.style.background = washOf(S.wash, o);
    const f = `blur(${blur.toFixed(2)}px) saturate(1.5)`;
    el.style.backdropFilter = f;
    el.style.setProperty('-webkit-backdrop-filter', f);
    el.style.opacity = opacity >= 0.999 ? '' : opacity.toFixed(3);
    el.dataset.g = this.g().toFixed(3);
  }

  /** The Q peek at rest (QPeekCtl's frames): A around the card as drawn, at the hint's glass opacity. */
  drawQ(q: QPose | null) {
    if (this.mode === 'morph' || this.mode === 'full') return;
    if (!q || q.glass <= 0.002) {
      // A Peek fading out keeps its glass until the fade is done.
      if (this.mode === 'fade') return;
      if (this.mode === 'q') { this.mode = 'idle'; this.conv = null; }
      if (this.glass) this.glass.style.visibility = 'hidden';
      return;
    }
    if (this.mode === 'fade') this.stopFade();
    this.mode = 'q'; this.conv = q.key;
    this.drawGlass(qShape(cardBox(q)), q.glass, MORPH.blur);
  }

  // ---------- The full side (Peek.tsx) ----------

  /** A Peek card came on screen. Called in its layout effect, before its first paint. */
  attach(conv: ConvId, card: HTMLElement) {
    this.card = card;
    this.brief = card.classList.contains('oc-peek-brief');
    // dock.css: its pieces' own opening animations and transitions stand aside while the morph draws them.
    card.dataset.morph = 'run';
    if (this.mode === 'morph' && this.conv === conv && this.dir === 'open') {
      this.measureFull();
      this.measureQ();
      this.paint();
      this.kick();
      return;
    }
    // Opened with no hint to grow from (the orb menu, a Tide): from the planet, as a hint that had not shown yet.
    this.begin(conv, this.q?.poseFor(conv, 0) ?? null);
    this.measureFull();
    this.measureQ();
    this.paint();
    this.kick();
  }

  /** The card moved or changed size (the Dock's rise, its content): the glass follows it at rest. */
  placeFull() {
    if (this.mode !== 'full' || !this.card) return;
    this.drawGlass(fullShape(this.frameOf(), this.brief), 1, MORPH.blur);
  }

  detach(card: HTMLElement) {
    if (this.card !== card) return;
    this.clearFull();
    this.card = null;
    if (this.mode === 'morph' && this.dir === 'close') this.finish(0);
    else if (this.mode === 'full') {
      // Gone without closing (the mode changed under it): nothing to go back to.
      this.mode = 'idle'; this.conv = null;
      if (this.glass) this.glass.style.visibility = 'hidden';
    }
  }

  /** Peek closes. Back to the Q peek when the pointer is still on its planet: `gone` runs when the Peek is
   *  out of the way. Returns false for the plain fade (the caller runs its own timer). */
  close(conv: ConvId, gone: () => void): boolean {
    // Only to a planet that is still in the Dock (a click on it swaps it into the column and closes the Peek).
    const docked = conv === BROWSER_ID || oc().layout.dock.includes(conv);
    const back = this.byKey && docked && this.pointerOn === conv && this.conv === conv && !!this.card
      && (this.mode === 'full' || this.mode === 'morph') && !!this.q?.poseFor(conv, 1);
    this.byKey = false;
    if (!back) { this.fade(); return false; }
    this.onGone = gone;
    if (this.mode === 'full') {
      this.qp = this.q!.poseFor(conv, 1);
      this.q!.hold(this.qp!);
      this.measureFull();
      this.pieces = null;
      this.measureQ();
      this.dir = 'close'; this.t = 0; this.mode = 'morph';
      if (this.card) this.card.dataset.morph = 'run';
    } else {
      // Mid-way: the same pieces, the other way, from where everything is now.
      const g = this.g();
      this.dir = 'close'; this.t = tOf('close', g);
    }
    this.paint();
    this.kick();
    return true;
  }

  // ---------- The Q side (QPeekCtl) ----------

  /** Space on a planet: the hint hands over to Peek from where it stands now (`q`: its pose; null when it has none). */
  begin(conv: ConvId, q: QPose | null) {
    this.byKey = false;
    if (this.mode === 'morph' && this.conv === conv) {
      if (this.dir === 'close') { const g = this.g(); this.dir = 'open'; this.t = tOf('open', g); this.onGone = null; }
      this.kick();
      return;
    }
    if (this.mode === 'morph' || this.mode === 'fade') this.finish(this.mode === 'morph' && this.dir === 'open' ? 1 : 0);
    this.stopFade();
    this.conv = conv; this.mode = 'morph'; this.dir = 'open'; this.t = 0; this.onGone = null;
    this.qp = q;
    this.pieces = null;
    if (q) this.q?.hold(q);
  }

  // ---------- Measuring ----------

  private frameOf(): Box {
    const r = this.card!.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom };
  }
  private fShape: Shape | null = null;
  private measureFull() {
    if (!this.card) return;
    this.clearFull();
    this.fShape = fullShape(this.frameOf(), this.brief);
  }
  /** Both ends' pieces, at their natural places (the Peek's without our styles; the Q's as the hint stands). */
  private measureQ() {
    const card = this.card, Q = this.q;
    if (!card) return;
    const qroot = Q?.root();
    const qReady = !!qroot && !!this.qp && qroot.dataset.dockTip === this.conv;
    const qp = (n: 'planet' | 'cap' | 'l1' | 'l2'): Piece | null => {
      const el = qReady ? Q!.part(n) : null;
      if (!el || getComputedStyle(el).display === 'none') return null;
      el.style.transform = ''; el.style.filter = '';
      return { el, r: el.getBoundingClientRect(), base: 1 };
    };
    const fp = (el: HTMLElement | null): Piece | null => (el ? { el, r: el.getBoundingClientRect(),
      base: +getComputedStyle(el).opacity || 1 } : null);
    const planetF = card.querySelector<HTMLElement>('.oc-peek-planet'), islF = card.querySelector<HTMLElement>('.oc-peek-isl');
    // The lines: Q's newest two are the Peek's rows with the same words (W5-24 may change the Peek's words; then the
    // Q's lines simply blur out and the Peek's rows come in by their own windows).
    const viewport = card.querySelector<HTMLElement>('.oc-peek-lyrics')?.getBoundingClientRect();
    const rowEls = [...card.querySelectorAll<HTMLElement>('.oc-peek-lyrics-in > *')]
      .filter(el => { const r = el.getBoundingClientRect(); return !viewport || (r.bottom > viewport.top && r.top < viewport.bottom); });
    const words = (el: HTMLElement | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const match = (q: Piece | null, not?: HTMLElement) => {
      const w = q ? words(q.el).replace(/…$/, '') : '';
      if (!w) return null;
      for (let i = rowEls.length - 1; i >= 0; i--) {
        const r = rowEls[i];
        if (r !== not && words(r).startsWith(w.slice(0, Math.max(8, Math.min(w.length, 40))))) return r;
      }
      return null;
    };
    const ql1 = qp('l1'), ql2 = qp('l2');
    const fl2 = match(ql2), fl1 = match(ql1, fl2 ?? undefined);
    const islR = islF?.getBoundingClientRect();
    const qCap = qp('cap');
    // Board wake(): a row comes in over .2 once the island's bottom has passed its top (bottom-up), so the island never
    // crosses a line already there; rows under the island's start take the board's "Done" window, the reply its own.
    const fromB = qCap ? qCap.r.bottom : islR ? islR.bottom + 200 : 0, toB = islR ? islR.bottom : fromB;
    const W = MORPH.win;
    const wake = (top: number): readonly [number, number] => {
      const g0 = fromB - toB > 1 ? (fromB - top) / (fromB - toB) : 0;
      if (g0 <= 0) return W.done;
      const a = Math.min(g0, 1 - W.wake);
      return [a, Math.min(1, a + W.wake)];
    };
    // Rows among or under the two handed-over lines (a note, the status) come in with them, after the swap (the board's
    // "Done" window); the ones above wake as the island passes.
    // A row standing between the two (a note) takes their focus pull too.
    const handTop = Math.min(fl1?.getBoundingClientRect().top ?? Infinity, fl2?.getBoundingClientRect().top ?? Infinity);
    const handBottom = Math.max(fl1?.getBoundingClientRect().bottom ?? -Infinity, fl2?.getBoundingClientRect().bottom ?? -Infinity);
    const rows = rowEls.filter(el => el !== fl1 && el !== fl2).map(el => {
      const top = el.getBoundingClientRect().top;
      return { ...fp(el)!, w: top >= handTop - 1 ? W.done : wake(top), focus: top >= handTop - 1 && top < handBottom };
    });
    // Everything else in the card (the reply, write feedback): the reply window.
    for (const el of card.children) {
      if (!(el instanceof HTMLElement) || el === planetF || el === islF || el.matches('.oc-peek-history')) continue;
      rows.push({ ...fp(el)!, w: W.reply, focus: false });
    }
    // The history box's own extras (loading / retry pills) come in with the rows' last window.
    for (const el of card.querySelectorAll<HTMLElement>('.oc-peek-history > :not(.oc-peek-lyrics)')) rows.push({ ...fp(el)!, w: W.done, focus: false });
    this.pieces = {
      planet: { q: qp('planet'), f: fp(planetF) }, isl: { q: qCap, f: fp(islF) },
      l1: { q: ql1, f: fp(fl1) }, l2: { q: ql2, f: fp(fl2) }, rows,
      hint: qReady ? Q!.part('hint') : null, body: qReady ? Q!.part('body') : null,
      hintBase: qReady ? parseFloat(Q!.part('hint')?.style.opacity || '1') || 0 : 0,
      chev: islF?.querySelector<HTMLElement>('.oc-chev') ?? null,
    };
    if (this.pieces.body) this.pieces.body.style.filter = '';
  }

  // ---------- The loop ----------

  private kick() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }
  private loop = (now: number) => {
    this.raf = 0;
    if (this.mode !== 'morph') return;
    const dt = Math.max(0, Math.min(50, now - this.last)) * this.speed;
    this.last = now;
    const D = this.dir === 'open' ? MORPH.open : MORPH.close;
    this.t = this.seekTo !== null ? tOf(this.dir, this.seekTo) : Math.min(D, this.t + dt);
    // The Q's content for a close back to it arrives with React's next commit: measure it then.
    if (this.pieces && this.dir === 'close' && !this.pieces.planet.q && this.q?.root()?.dataset.dockTip === this.conv) {
      this.clearFull();
      this.measureQ();
    }
    this.paint();
    if (this.t >= D && this.seekTo === null) { this.finish(this.dir === 'open' ? 1 : 0); return; }
    this.raf = requestAnimationFrame(this.loop);
  };

  /** Draw everything at the current g. */
  private paint() {
    const g = this.g(), P = this.pieces, qp = this.qp, fS = this.fShape;
    if (!fS) return;
    const qS = qp ? qShape(cardBox(qp)) : null;
    // The glass: from A (as the hint drew it, at its opacity) to the frame.
    const a = qS ?? fS, op0 = qp ? qp.glass : 0;
    this.drawGlass(shapeAt(a, fS, g), lerp(op0, 1, sm(0, 0.35, g)), blurAt(g));
    if (!P) return;
    const W = MORPH.win, bump = MORPH.bump * Math.sin(Math.PI * g), swap = sm(W.swap[0], W.swap[1], g);
    const blur = (b: number) => (b > 0.05 ? `blur(${b.toFixed(2)}px)` : '');
    const s0 = qp?.scale ?? 1;
    // A pair of pieces that hand over at one place: both follow the same rect from the Q's to the Peek's, the Q's
    // fading out and the Peek's in over `win`, both under the focus pull. `k`: the Q piece grows by this much more
    // than the rect (the lines: font size ratio).
    const pair = (p: Pair, win: readonly [number, number], focus: boolean) => {
      const q = p.q, f = p.f;
      const qr = q?.r ?? f?.r, fr = f?.r ?? q?.r;
      if (!qr || !fr) return;
      const cx = lerp(qr.left + qr.width / 2, fr.left + fr.width / 2, g), cy = lerp(qr.top + qr.height / 2, fr.top + fr.height / 2, g);
      const h = lerp(qr.height, fr.height, g), k = sm(win[0], win[1], g), fb = focus ? blur(bump) : '';
      if (q) {
        const sx = (cx - (q.r.left + q.r.width / 2)) / s0, sy = (cy - (q.r.top + q.r.height / 2)) / s0;
        q.el.style.transform = `translate(${sx.toFixed(2)}px, ${sy.toFixed(2)}px) scale(${(h / q.r.height).toFixed(4)})`;
        q.el.style.opacity = (1 - k).toFixed(3);
        q.el.style.filter = fb;
      }
      if (f) {
        const dx = cx - (f.r.left + f.r.width / 2), dy = cy - (f.r.top + f.r.height / 2);
        f.el.style.transform = `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) scale(${(h / f.r.height).toFixed(4)})`;
        f.el.style.opacity = (k * f.base).toFixed(3);
        f.el.style.filter = fb;
      }
    };
    // Lines (board textPair): the Q's line moves to the Peek's line's centre and grows to its font, the Peek's line
    // comes from the Q's place at the Q's size; they cross at peak blur. Never stretched: one scale each.
    const line = (p: Pair) => {
      const q = p.q, f = p.f;
      if (q && f) {
        const qc = { x: q.r.left + q.r.width / 2, y: q.r.top + q.r.height / 2 }, fc = { x: f.r.left + f.r.width / 2, y: f.r.top + f.r.height / 2 };
        const kq = fontOf(f.el) / (fontOf(q.el) * s0) || 1;
        q.el.style.transform = `translate(${((fc.x - qc.x) * g / s0).toFixed(2)}px, ${((fc.y - qc.y) * g / s0).toFixed(2)}px) `
          + `scale(${lerp(1, kq, g).toFixed(4)})`;
        q.el.style.opacity = (1 - swap).toFixed(3);
        q.el.style.filter = blur(bump);
        f.el.style.transform = `translate(${(-(fc.x - qc.x) * (1 - g)).toFixed(2)}px, ${(-(fc.y - qc.y) * (1 - g)).toFixed(2)}px) `
          + `scale(${lerp(1 / kq, 1, g).toFixed(4)})`;
        f.el.style.opacity = (swap * f.base).toFixed(3);
        f.el.style.filter = blur(bump);
      } else if (q) {
        q.el.style.transform = `scale(${lerp(1, 1.3, g).toFixed(4)})`;
        q.el.style.opacity = (1 - swap).toFixed(3);
        q.el.style.filter = blur(bump);
      } else if (f) rowIn(f, W.swap);
    };
    const rowIn = (f: Piece, w: readonly [number, number], focus = false) => {
      const q = sm(w[0], w[1], g);
      f.el.style.opacity = (q * f.base).toFixed(3);
      f.el.style.transform = q >= 0.999 ? '' : `translateY(${(6 * (1 - q)).toFixed(2)}px) scale(${(0.98 + 0.02 * q).toFixed(4)})`;
      f.el.style.filter = focus ? blur(bump) : '';
    };
    // The planet and the capsule stay sharp the whole way (board: one shared element each, only the lines take the
    // focus pull); the hint's and the Peek's copies trade places mid-way, at the same rect.
    pair(P.planet, [0.45, 0.55], false);
    pair(P.isl, [0.45, 0.55], false);
    line(P.l1);
    line(P.l2);
    for (const r of P.rows) rowIn(r, r.w, r.focus);
    if (P.chev) P.chev.style.opacity = sm(W.chev[0], W.chev[1], g).toFixed(3);
    // "press space" and the "+" leave first and come back last.
    const hint = 1 - sm(W.hint[0], W.hint[1], g);
    if (P.hint) P.hint.style.opacity = (hint * P.hintBase).toFixed(3);
    if (qp && this.conv) this.q?.setPlus(this.conv, qp.plus * hint);
  }

  /** The transition reached an end. */
  private finish(end: 0 | 1) {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    const conv = this.conv;
    if (end === 1) {
      this.clearFull();
      this.clearQ();
      this.q?.release();
      this.mode = this.card ? 'full' : 'idle';
      this.t = MORPH.open;
      this.qp = null; this.pieces = null;
      if (this.card) this.card.dataset.morph = 'done';
      this.placeFull();
      return;
    }
    this.clearFull();
    this.clearQ();
    if (this.card) this.card.dataset.morph = 'done';
    this.mode = 'q'; this.pieces = null; this.qp = null;
    const gone = this.onGone;
    this.onGone = null;
    if (conv) this.q?.resume(conv);
    try { gone?.(); } catch { /* rule 12 */ }
  }

  /** Today's close: the glass fades with the Peek's content in 0.1 s (dock.css .oc-peek.out). */
  private fade() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    const wasMorph = this.mode === 'morph';
    this.clearFull();
    if (wasMorph) { this.clearQ(); this.q?.release(); }
    this.mode = 'fade'; this.pieces = null; this.qp = null; this.onGone = null;
    if (this.card) this.card.dataset.morph = 'done';
    const el = this.glass;
    if (!el) return;
    el.style.transition = `opacity ${MORPH.fade}ms ease`;
    el.style.opacity = '0';
    this.fadeTimer = window.setTimeout(() => {
      this.fadeTimer = 0;
      if (this.mode !== 'fade') return;
      this.mode = 'idle'; this.conv = null;
      el.style.visibility = 'hidden'; el.style.transition = '';
    }, MORPH.fade + 20);
  }
  private stopFade() {
    if (this.fadeTimer) { clearTimeout(this.fadeTimer); this.fadeTimer = 0; }
    if (this.glass) this.glass.style.transition = '';
    if (this.mode === 'fade') this.mode = 'idle';
  }

  private clearFull() {
    const card = this.card;
    if (!card) return;
    for (const el of card.querySelectorAll<HTMLElement>('.oc-peek-planet, .oc-peek-isl, .oc-chev, .oc-peek-lyrics-in > *, '
      + '.oc-peek > *, .oc-peek-history > *')) {
      el.style.removeProperty('transform'); el.style.removeProperty('opacity'); el.style.removeProperty('filter');
    }
  }
  private clearQ() {
    const Q = this.q;
    if (!Q) return;
    for (const n of ['planet', 'cap', 'l1', 'l2', 'hint'] as const) {
      const el = Q.part(n);
      if (el) { el.style.removeProperty('transform'); el.style.removeProperty('filter'); el.style.removeProperty('opacity'); }
    }
  }
}

function fontOf(el: HTMLElement) {
  const n = parseFloat(getComputedStyle(el).fontSize);
  return Number.isFinite(n) && n > 0 ? n : 16;
}

/** The one transition (the Dock has one Q peek and one Peek). */
export const peekMorph = new PeekMorph();
// Checks (audit-s3002/S3002-07-*): where the transition is, and the glass's shape there (rule 12: never throws).
register('peekMorph', () => ({ ...peekMorph.now, pointerOn: peekMorph.pointerOn }));
/** Slow motion (the board's ×10 is 0.1) and holding the transition at a progress (null lets it run on). */
register('peekMorph.speed', (v: unknown) => { const n = Number(v); if (n > 0 && n <= 4) peekMorph.speed = n; return peekMorph.speed; });
register('peekMorph.seek', (v: unknown) => {
  peekMorph.seekTo = v === null || v === undefined || v === '' ? null : Math.max(0, Math.min(1, Number(v)));
  return peekMorph.seekTo;
});
