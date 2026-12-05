// Drawer r3 journey engine (lane S0102-D4b). A port of the merged board's GravityWell engine
// (design/sprint-26120102/project/Drawer.dc.html, canvas v36: well(), geom(), draw(), warpPts(), drawGrid(), shatter(),
// reform(), bounce(), badChange() / stepBad() (m3), drawX() (m3 ✕, variant A), flashK(), tick(), busy(), the editing
// drags editMove() / editUp() / snap(), the way in spiral() / dropToBottom() / smash() / startForm() and the ways out
// escape() / save() / close()). Formulas, curves and timings are the board's; the board drew with per-frame SVG
// attribute writes (~650 grid lines, 18 rings, 170 meridian segments), this draws the same lines on two canvases
// (brief §Performance). The frame loop runs only while something moves (board busy()); at rest nothing runs (rule 8).
//
// Coordinates: GravityWell's 900-high frame anchored to the window's foot (frame.ts). The engine knows nothing about
// React or the store; journey.ts owns it and wires it to the contract and the store.
import {
  BOTTOM, BRK, BTN_R, CARD_FOOT9, DAMP_BAD, ELL, ESC_D, H9, ME, MF, MOUTH_L, MOUTH_RX, N, NF, NM, PIN, R9, SUN9, WH,
  backOut, buildGrid, clamp, ease, lerp, mixRGB, pdOf, sstep, type GridSeg, type Piece, type Pt, type RGB,
} from './frame';

export type Mode = 'closed' | 'fall' | 'thud' | 'form' | 'edit' | 'save' | 'leave';

/** What the DOM layers (GravityLayer) draw from: the board's React state that the engine's own CSS reads. */
export interface GravityView {
  mode: Mode;
  /** board settled: the entry is over (drags, hover streamer, Esc allowed). */
  settled: boolean;
  sunOut: boolean; floatOn: boolean; formN: number; formDur: number; flowN: number; savedOn: boolean;
  free: boolean; onTarget: boolean; saving: boolean; snapN: number;
  /** One-shot flash ring: 'corona' at the sun (save), 'ring' at home (break free, leave). n restarts it. */
  flash: { kind: 'corona' | 'ring'; n: number } | null;
  bad: boolean; badCount: number;
  /** The editing list's width (D4c's --dr-cw, 290 → 230): the note stands 14 px right of it, the capsule ends 16 px
   *  short of it (board noteCss / LV). */
  cw: number;
  /** board 'leaving': the Drawer fades first, then the UI expands. */
  fade: boolean;
  slow: number;
}

interface Timeline { t0: number; dur: number; step: (u: number, now: number) => void; done?: () => void }
interface Anim { t0: number; dur: number; from: number; to: number; fn?: (u: number) => number; done?: () => void }
interface EditDrag { sx: number; sy: number; moved: boolean; kind: 'thru' | 'pull' | null; free: boolean; armed: boolean }
interface Ring { x: number; y: number; tx: number; ty: number; r: number; rxk: number; mo: number; o: number; v: number; col: RGB; lcol: RGB; q: number }

/** Where each canvas sits in the engine frame (window x; frame y) and its CSS size. The grid's pieces stay inside
 *  x −?…760, y 280…900 (shards fly ≤ ~160 px, the shattered ellipse reaches y 480); the wormhole / well inside
 *  x 0…400, y 600…900 (the tilted well's mouth is at y 741, the spiral starts within 48 px of it). */
export const GRID_CV = { x: 0, y: 280, w: 760, h: 620 } as const;
export const WORM_CV = { x: 0, y: 600, w: 400, h: 300 } as const;

export interface EngineHooks {
  /** The view changed (React re-renders the DOM layers). */
  view(v: GravityView): void;
  /** The button moved this frame (notifyButtonPose). */
  pose(): void;
  /** Card foot stretch during the fall (px added at the list card's foot). */
  fall(px: number): void;
  /** The journey's moments (journey.ts maps them onto the contract and the store). */
  moment(m: 'thud' | 'form' | 'settled' | 'free' | 'unfree' | 'save' | 'leave' | 'fade' | 'exit' | 'closed' | 'bounce'): void;
}

const css = (c: RGB) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;

export class Engine {
  v: GravityView = { mode: 'closed', settled: false, sunOut: false, floatOn: false, formN: 0, formDur: 1400, flowN: 0, savedOn: false,
    free: false, onTarget: false, saving: false, snapN: 0, flash: null, bad: false, badCount: 0, fade: false, slow: 1, cw: 290 };
  hooks: EngineHooks;
  readonly grid = buildGrid();

  // ── the button, engine frame (board btn: s = 1 is the 40 px editing button; q = squash) ──
  btn = { x: H9.x, y: H9.y, s: 0.9, o: 1, r: 0, q: 0 };
  /** The pose is ours (from the drop until the close has handed the button back). */
  poseOn = false;

  // ── the body (board resetBody) ──
  k = 0; kT = 0; lean = { x: 0, y: 0 }; extra = 0; wE = 0; wET = 0; tube = 0; tubeT: number | null = 0; wb: number | null = null;
  mu = 0; muA: Anim | null = null; radA: { t0: number; dur: number; kind: 'collapse' | 'contract' } | null = null; radF = 1;
  lineFade = 1; fadeA = 0; mpA = 0; flowT0 = 0; passX: number | null = null; bulgeX: number | null = null;
  pinBase = 1; A = 0; Lv = 0;
  teth = { x: 0, y: 0 }; tethV = { x: 0, y: 0 }; tethT = { x: 0, y: 0 }; ripple: ((i: number) => number) | null = null;
  follow = false; btnT: { x: number; y: number; s: number } | null = null;
  gm: 'off' | 'intact' | 'shattered' | 'shardFade' | 'reform' | 'drain' | 'fade' = 'off'; gT0 = 0; gDt = 0.016; gOffDrawn = false;
  warp = 0; formA: { t0: number; dur: number } | null = null; bodyO = 1; joltA = 0;
  ellRx: number = ELL.rx0; ellRy: number = ELL.ry0; bk = 0;
  // m3: saveable ⇄ unsaveable as a transition (throat spring, amber ring by ring, the ✕'s own spring)
  pinP = 0; pinT = 0; pinVel = 0; ambV: number[] = Array(N).fill(0); ambT = 0; ambT0: number | null = null;
  xS = 0; xT = 0; xVel = 0; armH = 0; armT = 0; badN = 0; okAt = 0;
  bad = false;
  engineOn = false;

  // ── colours (theme; journey.ts sets them from the --dr-* tokens) ──
  LC: RGB = [255, 255, 255]; GD: RGB = [255, 226, 168]; PC: RGB = [255, 214, 150]; AMB: RGB = [255, 179, 64]; SCENE: RGB = [7, 9, 11];

  // ── loop ──
  raf = 0; lastT = 0; tl: Timeline | null = null; timers: number[] = []; lastFlow = 0; flowWait = 0;
  bd: EditDrag | null = null;

  // ── DOM ──
  gridCv: HTMLCanvasElement | null = null; wormCv: HTMLCanvasElement | null = null;
  gblurEl: HTMLElement | null = null; homeEl: HTMLElement | null = null; joltEl: HTMLElement | null = null;
  dpr = 1;

  constructor(hooks: EngineHooks) {
    this.hooks = hooks;
    this.tick = this.tick.bind(this);
    this.resetBody();
  }

  // ───── view ─────
  setView(p: Partial<GravityView>) {
    let changed = false;
    for (const k of Object.keys(p) as (keyof GravityView)[]) if (this.v[k] !== p[k]) { changed = true; break; }
    if (!changed) return;
    this.v = { ...this.v, ...p };
    this.hooks.view(this.v);
  }
  get slow() { return this.v.slow; }
  ms(v: number) { return Math.round(v * this.slow); }
  later(fn: () => void, ms: number) {
    this.timers.push(window.setTimeout(() => { try { fn(); } catch (e) { console.error('[oc.gravity]', e); } }, ms * this.slow));
  }
  clearLater() { this.timers.forEach(clearTimeout); this.timers = []; clearTimeout(this.flowWait); }
  run(dur: number, step: Timeline['step'], done?: () => void) { this.tl = { t0: performance.now(), dur, step, done }; this.kick(); }
  runFromNextFrame(dur: number, step: Timeline['step'], done?: () => void) { this.tl = { t0: NaN, dur, step, done }; this.kick(); }

  // ───── the body (well ⇄ wormhole) ─────
  well() { const t = this.wE; return { x: lerp(MF.x, ME.x, t), y: lerp(MF.y, ME.y, t), a: lerp(MF.a, ME.a, t) }; }
  depth() { return 24 + 8 * this.k + this.extra; }
  toLocal(p: Pt) { const W = this.well(), dx = p.x - W.x, dy = p.y - W.y; return { x: dx * Math.cos(-W.a) - dy * Math.sin(-W.a), y: dx * Math.sin(-W.a) + dy * Math.cos(-W.a) }; }
  toWorld(lx: number, ly: number) { const W = this.well(); return { x: W.x + lx * Math.cos(W.a) - ly * Math.sin(W.a), y: W.y + lx * Math.sin(W.a) + ly * Math.cos(W.a) }; }
  /** Board whP: the wormhole's radius at x with the m3 throat spring (pinP 0 open … 1 pinched). */
  whP(x: number) {
    const t = x < WH.xt ? (WH.xt - x) / (WH.xt - WH.x0) : (x - WH.xt) / (WH.x1 - WH.xt), rm = x < WH.xt ? WH.rL : WH.rR;
    const rt = Math.max(0.6, WH.rT + (1.6 - WH.rT) * this.pinP);
    return rt + (rm - rt) * Math.pow(clamp(t, 0, 1), 2.1);
  }
  wormR(x: number) { return x < WH.x0 ? 99 : this.whP(Math.min(x, WH.x1)) * (1 + 0.5 * this.A * clamp(1 - (x - WH.x0) / 40, 0, 1)); }
  flashK(ft: number, j: number) {
    if (ft < 0) return 0;
    let k = 0;
    for (let p = 0; p < 2; p++) { const u = ft - p * 1500 - j * 70; if (u >= 0 && u < 90) k = Math.max(k, u / 90); else if (u >= 90 && u < 240) k = Math.max(k, 1 - (u - 90) / 150); }
    return k;
  }

  geom(now: number): Ring[] {
    const e = this.mu, eC = clamp(e, 0, 1), W = this.well(), D = this.depth(), Lt = Math.max(0, this.tube), bad = this.bad, sl = this.slow;
    const Lvis = D + Lt, a = W.a;
    const Sw = { x: W.x - Lvis * Math.sin(a), y: W.y + Lvis * Math.cos(a) }, thW = a - Math.PI / 2;
    const th = lerp(thW, 0, e), Sx = lerp(Sw.x, WH.x0, e), Sy = lerp(Sw.y, R9, e);
    const dir = { x: Math.cos(th), y: Math.sin(th) }, lag = { x: dir.y, y: -dir.x }, nrm0 = { x: -dir.y, y: dir.x };
    const Lh = WH.x1 - WH.x0, Ltot = lerp(Lvis, Lh, e), bend = 0.22 * Math.sin(Math.PI * eC) * Ltot;
    const lean = clamp(this.lean.x * 0.12, -8, 8) * this.k * (1 - eC);
    const mp = this.mpA ? Math.sin(Math.PI * clamp((now - this.mpA) / (320 * sl), 0, 1)) : 0;
    const ft = this.flowT0 ? (now - this.flowT0) / sl : -1;
    const dim = 1 - 0.45 * this.Lv, out: Ring[] = [];
    for (let i = 0; i < N; i++) {
      // the well: a funnel whose throat is sealed, and a pinched tube the button has pulled out
      let dw: number, rw: number, vw: number, tf = 0;
      if (i < NF) { tf = i / (NF - 1); dw = D * Math.pow(tf, 1.35); rw = MOUTH_RX * (1 - Math.pow(tf, 0.75)) + PIN * Math.pow(tf, 0.75); vw = 1; }
      else { dw = D + 9 * (i - NF + 1); rw = PIN; const z = dw - D; vw = Lt > 0.5 && z <= Lt + 0.5 ? (z / Lt > 0.82 ? (1 - z / Lt) / 0.18 : 1) : 0; tf = 1; }
      if (this.wb != null) rw = Math.max(rw, 7.8 * Math.exp(-Math.pow((dw - this.wb) / 11, 2)));
      const ow = i === 0 ? 0.55 : i < NF ? 0.3 * (1 - 0.45 * tf) : 0.3 * vw;
      // the wormhole
      const q = i / (N - 1), xh = WH.x1 - Lh * q, pin = this.pinBase;
      const pinched = PIN + (WH.rR - PIN) * Math.exp(-Math.pow(q / 0.13, 2));
      let rh = lerp(this.whP(xh), pinched, pin);
      if (this.bulgeX != null) rh = Math.max(rh, (BTN_R + 3) * Math.exp(-Math.pow((xh - this.bulgeX) / 24, 2)));
      if (!bad) rh *= 1 + 0.55 * this.A * Math.pow(q, 3);
      const sW = Lvis - dw, sH = xh - WH.x0, s = lerp(sW, sH, e), f = Ltot > 0 ? s / Ltot : 0;
      let px = Sx + dir.x * s + lag.x * bend * f * f, py = Sy + dir.y * s + lag.y * bend * f * f;
      const lo = lean * (i < NF ? Math.pow(tf, 1.2) : 1); px += nrm0.x * lo; py += nrm0.y * lo;
      const tw = q * q * eC; px += this.teth.x * tw; py += this.teth.y * tw;
      let tx = dir.x + lag.x * 2 * bend * f / Math.max(1, Ltot), ty = dir.y + lag.y * 2 * bend * f / Math.max(1, Ltot);
      if (eC > 0.5 && (this.teth.x || this.teth.y) && i > 0) { const pv = out[i - 1]; tx = pv.x - px; ty = pv.y - py; }
      const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      const pulse = 1 + 0.4 * mp * Math.pow(1 - q, 3) * eC;
      let r = Math.max(0.6, lerp(rw, rh, eC) * this.radF * pulse), mo = 1;
      const v = lerp(vw, 1, eC);
      let o = lerp(ow, i === 0 || i === N - 1 ? 0.5 : 0.26, eC)
        + (this.k * (i === 0 ? 0.35 : 0.28) * (1 - eC) + (this.ripple ? this.ripple(i) * (1 - eC) : 0)) * lerp(vw, 1, eC);
      if (eC > 0.5 && pin > 0.5) o = Math.max(o, 0.34);  // taut
      let col = this.LC;
      if (eC > 0.5) {
        const base = this.whP(xh), near = Math.abs(xh - WH.xt) < Lh * 0.24;
        if (this.bulgeX != null && rh > base + 0.5) { col = this.AMB; o = Math.max(o, 0.8); }
        else if (near && pin < 0.5 && this.ambV[i] > 0.001) { const av = this.ambV[i]; col = mixRGB(col, this.AMB, av); o = lerp(o, Math.max(o, 0.85), av); }
        else if (this.passX != null && xh < this.passX) { col = this.PC; o = Math.max(o, 0.75); }
        if (!bad && this.A > 0) { const lit = clamp(this.A * 1.25 - (1 - q) * 0.9, 0, 1); o = Math.max(o, 0.26 + 0.5 * lit); if (lit > 0.05 && col === this.LC) col = mixRGB(this.LC, this.PC, lit); }
        o *= dim;
      }
      const lcol = col, fk = eC > 0.5 && !bad ? this.flashK(ft, N - 1 - i) : 0;   // the early streamer: this ring's own flash
      if (fk > 0.001) { col = mixRGB(col, this.GD, fk); o = lerp(o, 1, fk); }
      const F = this.formA;
      if (F) {
        const u = clamp((now - F.t0) / (F.dur * sl), 0, 1), rF = r, pd = pdOf(xh), e2 = sstep(pd + 0.2, pd + 0.36, u);
        r = Math.max(0.6, rF * lerp(0.75, 1, e2)); o *= e2; mo = e2;
      }
      out.push({ x: px, y: py, tx, ty, r, rxk: 0.31, mo, o: o * this.lineFade * this.bodyO, v, col, lcol, q });
    }
    return out;
  }

  /** The wormhole canvas: meridians, the ✕'s knock-out, rings, the amber ✕ (board wellsvg order). */
  draw(now: number) {
    const cv = this.wormCv, ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const d = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(d, 0, 0, d, -WORM_CV.x * d, -WORM_CV.y * d);
    const G = this.geom(now);
    // meridians
    const pt = (g: Ring, ph: number) => { const nx = -g.ty, ny = g.tx, c = Math.cos(ph) * g.r, sn = Math.sin(ph) * g.rxk * g.r; return [g.x + nx * c + g.tx * sn, g.y + ny * c + g.ty * sn]; };
    ctx.lineWidth = 0.8; ctx.lineCap = 'butt';
    const muC = clamp(this.mu, 0, 1);
    for (let m = 0; m < NM; m++) {
      const ph = m / NM * Math.PI * 2, front = Math.sin(ph) >= 0;
      for (let i = 0; i < N - 1; i++) {
        const a = G[i], b = G[i + 1], vv = Math.min(a.v, b.v);
        const o = ((front ? 0.3 : 0.12) * vv * (1 - 0.45 * this.Lv * muC) + this.k * 0.18 * (1 - muC) * vv) * this.lineFade * this.bodyO * Math.min(a.mo, b.mo);
        if (o <= 0.001) continue;
        const p = pt(a, ph), q = pt(b, ph);
        ctx.globalAlpha = Math.min(1, o); ctx.strokeStyle = css(a.lcol);
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      }
    }
    // m3 ✕ (variant A): the knock-out in the scene's colour under the rings
    const X = this.xGeom(now);
    if (X) {
      ctx.save(); ctx.translate(X.x, R9); ctx.scale(X.sc, X.sc);
      ctx.lineCap = 'round'; ctx.lineWidth = 3.6; ctx.strokeStyle = css(this.SCENE); ctx.globalAlpha = Math.min(1, 0.9 * X.op);
      ctx.beginPath(); ctx.moveTo(-4.6, -4.6); ctx.lineTo(4.6, 4.6); ctx.moveTo(4.6, -4.6); ctx.lineTo(-4.6, 4.6); ctx.stroke();
      ctx.restore();
    }
    // rings
    ctx.lineWidth = 0.9;
    for (const g of G) {
      const o = g.o * (g.v > 0 ? 1 : 0);
      if (o <= 0.001) continue;
      ctx.globalAlpha = Math.min(1, o); ctx.strokeStyle = css(g.col);
      ctx.beginPath(); ctx.ellipse(g.x, g.y, Math.max(0.15, g.r * g.rxk), Math.round(g.r * 10) / 10, Math.atan2(g.ty, g.tx), 0, Math.PI * 2); ctx.stroke();
    }
    if (X) {
      ctx.save(); ctx.translate(X.x, R9); ctx.scale(X.sc, X.sc);
      ctx.lineCap = 'round'; ctx.lineWidth = 1.4; ctx.strokeStyle = css(this.AMB); ctx.globalAlpha = Math.min(1, X.op);
      ctx.beginPath(); ctx.moveTo(-4.6, -4.6); ctx.lineTo(4.6, 4.6); ctx.moveTo(4.6, -4.6); ctx.lineTo(-4.6, 4.6); ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    // m3: held back home in free mode, the home ring glows (releasing here resumes)
    if (this.homeEl) this.homeEl.style.opacity = (0.85 * this.armH).toFixed(3);
  }
  /** Board drawX (variant A): the ✕ follows its own spring (ω 18, ζ .45) and jiggles when the button pushes in. */
  xGeom(now: number) {
    const xs = this.xS, push = this.bulgeX != null && this.bad ? clamp((this.bulgeX - H9.x) / DAMP_BAD, 0, 1) : 0;
    if (xs <= 0.002) return null;
    const bob = push * 1.4 * Math.sin(now / (70 * this.slow)), sc = Math.max(0, xs) * (1 + 0.12 * push), op = clamp(xs * 1.4, 0, 1) * this.lineFade * this.bodyO;
    if (op <= 0.001) return null;
    return { x: WH.xt + bob, sc, op };
  }

  // ───── the capture grid ─────
  gridAge(now: number) { return (now - this.gT0) / this.slow; }
  warpPts(now: number): Pt[] {
    const out: Pt[] = [], B = this.btn, s = this.warp, sig = 66 + 46 * s;
    const F = this.formA, u = F ? clamp((now - F.t0) / (F.dur * this.slow), 0, 1) : 0;
    for (const P of this.grid.pts) {
      let x = P.x, y = P.y;
      const dx = H9.x - x, dy = H9.y - y, d = Math.hypot(dx, dy);
      const dip = 0.07 * Math.exp(-d * d / (2 * 70 * 70)); x += dx * dip; y += dy * dip;   // the button's own small dip
      if (s > 0) { const bx = B.x - P.x, by = B.y - P.y, f = s * Math.exp(-(bx * bx + by * by) / (2 * sig * sig)); x += bx * f; y += by * f; }   // pulled toward the button
      if (F) {
        const k = u < 0.84 ? sstep(pdOf(x), pdOf(x) + 0.3, u) : Math.max(-0.3, 1 - backOut(clamp((u - 0.84) / 0.16, 0, 1)));
        const xs = sstep(WH.x0 - 40, WH.x0, x) * (1 - sstep(WH.x1, WH.x1 + 40, x)), ly = y - R9, ad = Math.abs(ly);
        if (Math.abs(k) > 0.001 && xs > 0 && ad < 140) {
          const rt = whR0(clamp(x, WH.x0, WH.x1)) + 2, tgt = Math.sign(ly) * Math.min(ad, rt + ad * 0.12), w = Math.exp(-ly * ly / (2 * 62 * 62)) * xs;
          y = R9 + lerp(ly, tgt, k * w);
        }
      }
      out.push({ x, y });
    }
    return out;
  }
  intactPose(g: GridSeg, P: Pt[]) { const A = P[g.a], Bp = P[g.b]; return { cx: (A.x + Bp.x) / 2, cy: (A.y + Bp.y) / 2, ang: Math.atan2(Bp.y - A.y, Bp.x - A.x), len: Math.hypot(Bp.x - A.x, Bp.y - A.y) }; }
  /** Board baseO: .22 inside 62 % of the quarter ellipse, gone by 100 %; halved on the wormhole's strip; × .4 under
   *  DRAG TO SAVE (EditLayout r3, its contrast). */
  baseO(g: GridSeg) {
    const e = Math.hypot(g.cx / this.ellRx, (g.cy - 900) / this.ellRy); let o = 0.22 * (1 - sstep(0.62, 1.0, e));
    if (Math.abs(g.cy - R9) < 30 && g.cx > 66 && g.cx < 282) o *= 0.5; else if (g.cy > R9 + 18 && g.cy < R9 + 48 && g.cx > 96 && g.cx < 248) o *= 0.4;
    return o;
  }
  shatter() {
    const now = performance.now(), P = this.warpPts(now), B = this.btn;
    this.grid.segs.forEach(g => {
      const q = this.intactPose(g, P), dx = q.cx - B.x, dy = q.cy - B.y, dd = Math.hypot(dx, dy) || 1, sp = (90 + 170 * Math.random()) * (1 - Math.min(dd / 260, 1) * 0.6);
      g.f = { ...q, vx: dx / dd * sp + (Math.random() - 0.5) * 40, vy: dy / dd * sp + (Math.random() - 0.5) * 40, w: (Math.random() - 0.5) * 7, o: Math.min(0.5, this.baseO(g) * 1.9 + 0.04) };
    });
    this.gm = 'shattered'; this.gT0 = now; this.warp = 0;
  }
  reform() {
    if (this.gm !== 'shattered') return;
    const now = performance.now();
    this.grid.segs.forEach(g => { g.p = g.f ? { ...g.f } : null; });
    this.gm = 'reform'; this.gT0 = now;
  }
  hintPose(f: Piece) {
    const dx = H9.x - f.cx, dy = H9.y - f.cy, d = Math.hypot(dx, dy) || 1, k = 7 * this.armH * Math.exp(-d * d / (2 * 120 * 120)) / d;
    return { cx: f.cx + dx * k, cy: f.cy + dy * k, ang: f.ang, len: f.len };
  }
  drawGrid(now: number) {
    const mode = this.gm, cv = this.gridCv, ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const d = this.dpr;
    if (mode === 'off') {
      if (!this.gOffDrawn) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); this.gOffDrawn = true; }
      return;
    }
    this.gOffDrawn = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(d, 0, 0, d, -GRID_CV.x * d, -GRID_CV.y * d);
    ctx.lineWidth = 0.8; ctx.lineCap = 'round';
    const age = this.gridAge(now), dt = this.gDt, P = this.warpPts(now);
    const ft = this.flowT0 ? (now - this.flowT0) / this.slow : -1;
    let allIn = true, cur: RGB | null = null;
    for (const g of this.grid.segs) {
      let q = this.intactPose(g, P), o = this.baseO(g), col: RGB = this.LC;
      if (mode === 'shattered' || mode === 'shardFade') {
        const f = g.f;
        if (f) {
          const k = Math.exp(-2.4 * dt); f.vx *= k; f.vy *= k; f.cx += f.vx * dt; f.cy += f.vy * dt; f.ang += f.w * dt; f.w *= Math.exp(-1.8 * dt);
          q = this.armH > 0.001 ? this.hintPose(f) : f; o = f.o * (0.5 + 0.5 * Math.exp(-age / 420));
          if (age < 160 && mode === 'shattered') col = mixRGB(this.GD, this.LC, age / 160);   // warm → white in 160 ms
          if (mode === 'shardFade') o *= 1 - clamp(age / 360, 0, 1);
        }
      } else if (mode === 'reform') {
        const f = g.p;
        if (f) {
          const u = clamp((age - g.d * 1.1) / 420, 0, 1), e = backOut(u); if (u < 1) allIn = false;
          const da = ((q.ang - f.ang + Math.PI / 2) % Math.PI + Math.PI) % Math.PI - Math.PI / 2;
          q = { cx: lerp(f.cx, q.cx, e), cy: lerp(f.cy, q.cy, e), ang: f.ang + da * e, len: lerp(f.len, q.len, clamp(e, 0, 1.2)) };
          o = lerp(f.o * 0.5, o, clamp(u * 1.4, 0, 1));
        }
      } else if (mode === 'drain') {
        const src = g.f || q, u = clamp((age - g.d * 0.9) / 380, 0, 1), e = u * u; if (u < 1) allIn = false;
        q = { cx: lerp(src.cx, H9.x, e), cy: lerp(src.cy, H9.y, e), ang: src.ang + (g.f ? g.f.w * 0.1 * u : 0), len: src.len * (1 - e) };
        o = (g.f ? g.f.o * 0.5 : o) * (1 - u) + 0.3 * Math.sin(Math.PI * u) * (1 - e);
      } else if (mode === 'fade') o *= 1 - clamp(age / 360, 0, 1);
      // the streamer: the grid's middle line lights in step with the rings (+.3)
      if (ft >= 0 && !this.bad && mode === 'intact' && Math.abs(g.cy - R9) < 30 && g.cx > H9.x - 10 && g.cx < SUN9.x + 10) {
        const b = this.flashK(ft, (g.cx - WH.x0) / (WH.x1 - WH.x0) * (N - 1));
        if (b > 0.001) { o = Math.min(0.9, o + 0.3 * b); col = mixRGB(this.LC, this.GD, b); }
      }
      if (o <= 0.002) continue;
      const hx = Math.cos(q.ang) * q.len / 2, hy = Math.sin(q.ang) * q.len / 2;
      if (col !== cur) { ctx.strokeStyle = css(col); cur = col; }
      ctx.globalAlpha = Math.min(1, o);
      ctx.beginPath(); ctx.moveTo(q.cx - hx, q.cy - hy); ctx.lineTo(q.cx + hx, q.cy + hy); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (mode === 'reform' && allIn && age > 200) { this.gm = 'intact'; this.grid.segs.forEach(g => { g.f = null; g.p = null; }); }
    if (mode === 'drain' && allIn) this.gm = 'off';
    if ((mode === 'fade' || mode === 'shardFade') && age > 380) this.gm = 'off';
  }

  // ───── m3: saveable ⇄ unsaveable is a transition, not a switch ─────
  // The throat's radius follows a spring (ω 13, ζ .55: ~280 ms to the peak, ~16 % past closed, then settles; opening
  // overshoots outward the same way). Amber spreads from the throat outward, ring by ring 28 ms apart (each ring fades in
  // 140 ms), and drains back the same way. Toggling mid-way re-aims from where it is. The ✕ has its own spring (ω 18, ζ .45).
  badChange(bad: boolean) {
    if (bad === this.bad) return;
    this.bad = bad;
    const now = performance.now(); this.pinT = bad ? 1 : 0; this.ambT = bad ? 1 : 0; this.ambT0 = now; this.xT = bad ? 1 : 0;
    if (bad) this.badN++; else this.okAt = now;
    if (!this.engineOn) { this.pinP = this.pinT; this.pinVel = 0; this.ambV.fill(this.ambT); this.ambT0 = null; this.xS = this.xT; this.xVel = 0; }
    else this.kick();
  }
  stepBad(dt: number, now: number) {
    { const w = 13, z = 0.55, a = w * w * (this.pinT - this.pinP) - 2 * z * w * this.pinVel; this.pinVel += a * dt; this.pinP += this.pinVel * dt;
      if (Math.abs(this.pinT - this.pinP) < 0.002 && Math.abs(this.pinVel) < 0.01) { this.pinP = this.pinT; this.pinVel = 0; } }
    { const w = 18, z = 0.45, a = w * w * (this.xT - this.xS) - 2 * z * w * this.xVel; this.xVel += a * dt; this.xS += this.xVel * dt;
      if (Math.abs(this.xT - this.xS) < 0.002 && Math.abs(this.xVel) < 0.01) { this.xS = this.xT; this.xVel = 0; } }
    if (this.ambT0 != null) {
      const el = (now - this.ambT0) / this.slow, step = (WH.x1 - WH.x0) / (N - 1); let moving = false;
      for (let i = 0; i < N; i++) {
        const xh = WH.x1 - step * i, delay = Math.abs(xh - WH.xt) / step * 28, v = this.ambV[i], tg = this.ambT;
        if (v === tg) continue; moving = true; if (el < delay) continue;
        this.ambV[i] = tg > v ? Math.min(tg, v + dt / 0.14) : Math.max(tg, v - dt / 0.14);
      }
      if (!moving) this.ambT0 = null;
    }
    this.armH += (this.armT - this.armH) * (1 - Math.exp(-dt / 0.12)); if (Math.abs(this.armT - this.armH) < 0.003) this.armH = this.armT;
  }
  badBusy() { return this.pinP !== this.pinT || this.pinVel !== 0 || this.xS !== this.xT || this.xVel !== 0 || this.ambT0 != null || this.armH !== this.armT; }

  resetBody() {
    this.k = 0; this.kT = 0; this.lean = { x: 0, y: 0 }; this.extra = 0; this.wE = 0; this.wET = 0; this.tube = 0; this.tubeT = 0; this.wb = null;
    this.mu = 0; this.muA = null; this.radA = null; this.radF = 1; this.lineFade = 1; this.fadeA = 0; this.mpA = 0; this.flowT0 = 0; this.passX = null; this.bulgeX = null;
    this.pinBase = 1; this.A = 0; this.Lv = 0;
    this.teth = { x: 0, y: 0 }; this.tethV = { x: 0, y: 0 }; this.tethT = { x: 0, y: 0 }; this.ripple = null; this.follow = false; this.btnT = null;
    this.gm = 'off'; this.gT0 = 0; this.warp = 0; this.formA = null; this.bodyO = 1; this.joltA = 0;
    this.grid.segs.forEach(g => { g.f = null; g.p = null; });
    const b0 = this.bad ? 1 : 0; this.pinP = b0; this.pinT = b0; this.pinVel = 0; this.ambV = Array(N).fill(b0); this.ambT = b0; this.ambT0 = null;
    this.xS = b0; this.xT = b0; this.xVel = 0; this.armH = 0; this.armT = 0;
  }

  // ───── the streamer (the early Drawer r2 version): ring j from the button flashes at j × 70 ms, 1500 ms passes, two of
  // them. Runs when the scene settles, after an edit that leaves the draft saveable (after the throat has opened:
  // 420 ms), on hovering the button (at most once per 2.6 s). Never while dragging or when it can't save. ─────
  flowStart() { this.flowT0 = performance.now(); this.lastFlow = Date.now(); this.setView({ flowN: this.v.flowN + 1 }); this.kick(); }
  flow(force: boolean) {
    const v = this.v;
    if (v.mode !== 'edit' || !v.settled || v.saving || this.bad || (this.bd && this.bd.moved)) return;
    if (!force && Date.now() - this.lastFlow < 2600) return;
    const wait = this.okAt + 420 * this.slow - performance.now();
    if (wait > 0) { clearTimeout(this.flowWait); this.flowWait = window.setTimeout(() => this.flow(force), wait + 10); return; }
    this.flowStart();
  }

  // ───── the frame loop (board tick / busy), stopped whenever nothing moves ─────
  kick() { if (!this.raf) { this.lastT = performance.now(); this.raf = requestAnimationFrame(this.tick); } }
  tick(now: number) {
    this.raf = 0;
    try { this.frame(now); } catch (e) { console.error('[oc.gravity] frame', e); return; }
    if (!this.raf && this.busy(now)) this.raf = requestAnimationFrame(this.tick);
  }
  frame(now: number) {
    // (board: min(.05, (now − lastT) / 1000) — but a rAF timestamp can be earlier than the performance.now() a kick
    // stored, and a negative dt makes every exponential follower diverge; the board's own demo shows the button at
    // scale −9.6 at the drop because of it. Here a non-positive step counts as one 60 Hz frame.)
    const raw = (now - (this.lastT || now)) / 1000, sl = this.slow, dt = (raw > 0 ? Math.min(0.05, raw) : 0.016) / sl;
    this.lastT = Math.max(now, this.lastT); this.gDt = dt;
    const t = this.tl;
    if (t && Number.isNaN(t.t0)) t.t0 = now;
    if (this.joltA < 0) this.joltA = now;
    if (t) { const u = (now - t.t0) / (t.dur * sl); t.step(Math.min(1, Math.max(0, u)), now); if (u >= 1 && this.tl === t) { this.tl = null; t.done?.(); } }
    if (this.muA) { const A = this.muA, u = clamp((now - A.t0) / (A.dur * sl), 0, 1); this.mu = lerp(A.from, A.to, (A.fn || ease)(u)); if (u >= 1) { this.mu = A.to; this.muA = null; A.done?.(); } }
    if (this.radA) {
      const A = this.radA, u = clamp((now - A.t0) / (A.dur * sl), 0, 1);
      this.radF = A.kind === 'collapse' ? 1 - ease(u) : u < .45 ? 1 - .45 * (u / .45) : u < .78 ? .55 + .55 * ((u - .45) / .33) : 1.1 - .1 * ((u - .78) / .22);
      if (u >= 1) { if (A.kind !== 'collapse') this.radF = 1; this.radA = null; }
    }
    { // the blur / grid ellipse grows with the pull, to its largest when shattered (board bk, 90 ms time constant)
      const bT = this.v.free ? 1 : this.Lv; this.bk += (bT - this.bk) * (1 - Math.exp(-dt / 0.09)); if (Math.abs(bT - this.bk) < 0.002) this.bk = bT;
      this.ellRx = lerp(ELL.rx0, ELL.rx1, this.bk); this.ellRy = lerp(ELL.ry0, ELL.ry1, this.bk);
      const gb = this.gblurEl;
      if (gb) { const rx = this.ellRx, ry = this.ellRy; gb.style.left = (-rx).toFixed(1) + 'px'; gb.style.top = (900 - ry).toFixed(1) + 'px'; gb.style.width = (2 * rx).toFixed(1) + 'px'; gb.style.height = (2 * ry).toFixed(1) + 'px'; }
    }
    if (this.joltA > 0 && this.joltEl) {
      const t2 = (now - this.joltA) / sl;
      if (t2 > 640) { this.joltA = 0; this.joltEl.style.translate = ''; }
      else this.joltEl.style.translate = `0 ${(5 * Math.exp(-t2 / 120) * Math.cos(t2 / 30)).toFixed(2)}px`;
    }
    if (this.formA && now - this.formA.t0 >= this.formA.dur * sl) this.formA = null;
    if (this.fadeA) { const u = clamp((now - this.fadeA) / (260 * sl), 0, 1); this.lineFade = 1 - u; if (u >= 1) this.fadeA = 0; }
    const e = (x: number) => 1 - Math.exp(-dt / x);
    this.k += (this.kT - this.k) * e(0.07); if (Math.abs(this.kT - this.k) < 0.002) this.k = this.kT;
    this.wE += (this.wET - this.wE) * e(0.11); if (Math.abs(this.wET - this.wE) < 0.001) this.wE = this.wET;
    if (this.tubeT != null) { this.tube += (this.tubeT - this.tube) * e(0.08); if (Math.abs(this.tubeT - this.tube) < 0.05) this.tube = this.tubeT; }
    if (this.follow && this.btnT) { const b = this.btn, T = this.btnT; b.x += (T.x - b.x) * e(0.03); b.y += (T.y - b.y) * e(0.03); b.s += (T.s - b.s) * e(0.04); }
    (['x', 'y'] as const).forEach(k => {
      const a = 260 * (this.tethT[k] - this.teth[k]) - 16 * this.tethV[k]; this.tethV[k] += a * dt; this.teth[k] += this.tethV[k] * dt;
      if (Math.abs(this.teth[k]) < 0.05 && Math.abs(this.tethV[k]) < 0.05 && !this.tethT[k]) { this.teth[k] = 0; this.tethV[k] = 0; }
    });
    this.stepBad(dt, now);
    if (this.poseOn) this.hooks.pose();
    if (this.engineOn) { this.draw(now); this.drawGrid(now); }
  }
  busy(now: number) {
    const sl = this.slow;
    if (this.tl || this.muA || this.radA || this.formA || this.fadeA || this.joltA || this.follow || this.ripple || (this.bd && this.bd.moved)) return true;
    if (this.k !== this.kT || this.wE !== this.wET || (this.tubeT != null && this.tube !== this.tubeT)) return true;
    if (this.teth.x || this.teth.y || this.tethV.x || this.tethV.y || this.tethT.x || this.tethT.y) return true;
    if (Math.abs(this.bk - (this.v.free ? 1 : this.Lv)) > 0) return true;
    if (this.gm !== 'off' && this.gm !== 'intact') return true;
    if (this.gm === 'off' && !this.gOffDrawn && this.engineOn) return true;
    if (this.flowT0 && now - this.flowT0 < 3200 * sl) return true;
    if (this.mpA && now - this.mpA < 340 * sl) return true;
    if (this.badBusy()) return true;
    if (this.bulgeX != null && this.bad) return true;
    return false;
  }
  drawOnce() { const now = performance.now(); this.draw(now); this.drawGrid(now); }
  /** Size the canvases for the device pixel ratio (at mount, and at each drop: the window may have moved screens). */
  sizeCanvases() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    this.dpr = dpr;
    for (const [cv, box] of [[this.gridCv, GRID_CV], [this.wormCv, WORM_CV]] as const) {
      if (!cv) continue;
      const w = Math.round(box.w * dpr), h = Math.round(box.h * dpr);
      if (cv.width !== w) cv.width = w;
      if (cv.height !== h) cv.height = h;
    }
  }
  clearCanvases() {
    for (const cv of [this.gridCv, this.wormCv]) { const c = cv?.getContext('2d'); if (cv && c) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); } }
    this.gOffDrawn = true;
    if (this.homeEl) this.homeEl.style.opacity = '0';
  }

  // ───── editing: the button is held at home by gravity ─────
  springBack(to: Pt, done?: () => void) {
    this.follow = false; const b = this.btn, x0 = b.x, y0 = b.y, s0 = b.s;
    this.run(420, u => { const e = 1 - Math.pow(1 - u, 3) * Math.cos(u * 3.2); b.x = x0 + (to.x - x0) * e; b.y = y0 + (to.y - y0) * e; b.s = lerp(s0, 1, Math.min(1, u * 1.6)); },
      () => { b.x = to.x; b.y = to.y; b.s = 1; done?.(); });
  }
  bounce() {
    this.follow = false; this.A = 0;
    const b = this.btn, x0 = b.x; this.radA = { t0: performance.now(), dur: 260, kind: 'contract' };
    this.hooks.moment('bounce');
    this.run(560, u => { const e = 1 - Math.pow(1 - u, 2.4) * Math.cos(u * 4.2); b.x = lerp(x0, H9.x, e); b.y = R9; b.s = 1; if (u > 0.3) this.bulgeX = null; },
      () => { b.x = H9.x; this.bulgeX = null; });
  }
  /** Organic's own home for the button, engine frame (journey.ts: contract buttonHome). */
  homeOut: () => Pt = () => H9;
  /** The escape target, window px: the red capsule across the lights' row, x 86 … cw − 16, y 9 … 41 (board LV;
   *  the contract's LEAVE at cw 290; S0402-04 option 2: was x 80, y 6 … 38). Set by setListWidth(). */
  leaveAt: { x: number; y: number; hw: number; hh: number } = { x: 180, y: 25, hw: 96, hh: 16 };
  /** The editing list's width changed (scene start, settle, resize): the capsule's hit box and the note follow it. */
  setListWidth(cw: number) {
    const x0 = 86, x1 = cw - 16;
    this.leaveAt = { x: (x0 + x1) / 2, y: 25, hw: (x1 - x0) / 2 + 2, hh: 16 };
    this.setView({ cw });
  }
  frameY() { return window.innerHeight - 900; }
  editMove(d: EditDrag, p: Pt) {
    const bad = this.bad;
    const inCh = p.x > H9.x - 14 && Math.abs(p.y - R9) < 44 && p.x < SUN9.x + 40, nearHome = Math.hypot(p.x - H9.x, p.y - H9.y) < 44;
    if (d.free) {
      // escaped and still held: the button follows the pointer; back in the capture area (home or the wormhole) the grid
      // does NOT reassemble — it only shows that releasing here will (fragments lean in, the home ring glows)
      this.follow = true; this.A = 0; this.passX = null; this.bulgeX = null; this.Lv = 0; this.warp = 0; this.tethT = { x: 0, y: 0 };
      this.btnT = { x: p.x, y: p.y, s: 1.06 };
      const inArea = inCh || nearHome;
      if (inArea !== d.armed) { d.armed = inArea; this.armT = inArea ? 1 : 0; }
      // escaped + touching the sun with a saveable draft saves (user: keep)
      if (!bad && Math.hypot(p.x - SUN9.x, p.y - SUN9.y) < 26) { this.bd = null; this.save(); return; }
      const L = this.leaveAt, ly = L.y - this.frameY();
      const on = !inArea && Math.abs(p.x - L.x) < L.hw && Math.abs(p.y - ly) < L.hh;
      if (on !== this.v.onTarget) this.setView({ onTarget: on });
      return;
    }
    d.kind = inCh ? 'thru' : 'pull';
    this.follow = true;
    const dl = Math.hypot(p.x - MOUTH_L.x, p.y - MOUTH_L.y);
    this.A = bad ? 0 : clamp(1 - dl / 150, 0, 1);
    if (d.kind === 'thru') {
      this.Lv = 0; this.warp = 0;
      if (bad) {
        const pp = Math.max(0, p.x - H9.x), dd = DAMP_BAD * (1 - Math.exp(-pp / DAMP_BAD));
        this.btnT = { x: H9.x + dd, y: R9, s: 1 }; this.bulgeX = H9.x + dd; this.tethT = { x: 0, y: 0 };
        if (pp > DAMP_BAD * 1.6) { this.bd = null; this.bounce(); }
        return;
      }
      const x = clamp(p.x, H9.x, SUN9.x); this.bulgeX = null;
      this.btnT = { x, y: R9, s: clamp(this.wormR(x) / BTN_R, 0.32, 1) }; this.passX = x;
      this.tethT = x < WH.x0 + 6 ? { x: (x - MOUTH_L.x) * 0.45 * this.A, y: 0 } : { x: 0, y: 0 };
      if (x >= SUN9.x - 6) { this.bd = null; this.save(); }
      return;
    }
    this.passX = null; this.bulgeX = null;
    const dx = p.x - H9.x, dy = p.y - H9.y, pp = Math.hypot(dx, dy);
    if (pp > BRK) { d.free = true; d.armed = false; this.snap(); this.btnT = { x: p.x, y: p.y, s: 1.06 }; this.Lv = 0; this.warp = 0; this.tethT = { x: 0, y: 0 }; return; }
    const kk = pp ? ESC_D * (1 - Math.exp(-pp / ESC_D)) / pp : 0;
    this.btnT = { x: H9.x + dx * kk, y: H9.y + dy * kk, s: 1.04 }; this.Lv = clamp(pp / BRK, 0, 1);
    this.warp = 0.62 * Math.pow(this.Lv, 1.15); this.tethT = { x: (this.btnT.x - H9.x) * 0.8, y: (this.btnT.y - H9.y) * 0.8 };
  }
  editUp(d: EditDrag) {
    this.follow = false; this.Lv = 0; this.A = 0; this.warp = 0; this.tethT = { x: 0, y: 0 };
    if (!d.moved) return;
    if (d.free) {
      this.armT = 0;
      if (this.v.onTarget) { this.escape(); return; }
      // released: in the capture area = resume; anywhere else = change of mind — both reassemble now, on the release,
      // never while the pointer is still held (m3, user 12-01 23:5x)
      this.setView({ free: false, onTarget: false }); this.hooks.moment('unfree');
      this.springBack(H9); this.later(() => { this.reform(); this.kick(); }, d.armed ? 40 : 140);
      return;
    }
    if (d.kind === 'thru') {
      if (this.bad && this.btn.x - H9.x > 6) { this.bounce(); return; }
      this.bulgeX = null;
      this.springBack(H9, () => { this.passX = null; });
      return;
    }
    this.springBack(H9);
  }
  snap() {
    this.tethT = { x: 0, y: 0 }; this.shatter();
    this.setView({ free: true, snapN: this.v.snapN + 1, flash: { kind: 'ring', n: (this.v.flash?.n ?? 0) + 1 } });
    this.hooks.moment('free');
    this.kick();
  }

  spiral(done: () => void) {
    const b = this.btn, s0 = b.s, L0 = this.toLocal(b), r0 = Math.max(6, Math.hypot(L0.x, L0.y / 0.32)), a0 = Math.atan2(L0.y / 0.32, L0.x);
    this.kT = 1; this.lean = { x: 0, y: 40 };
    this.run(420, u => {
      const g = u * u, a = a0 + g * Math.PI * 2.2, r = r0 * (1 - g), D = this.depth(), ly = Math.sin(a) * r * 0.32 + D * g;
      const w = this.toWorld(Math.cos(a) * r, ly); b.x = w.x; b.y = w.y; b.s = s0 * (1 - 0.64 * g); b.r = 220 * g; this.extra = 6 * g; this.wb = u > 0.55 ? D * g : null;
    }, () => {
      const t0 = performance.now();
      this.ripple = i => { const age = (performance.now() - t0) / this.slow - (NF - 1 - Math.min(i, NF - 1)) * 40; return age > 0 && age < 300 ? 0.5 * Math.sin(age / 300 * Math.PI) : 0; };
      this.later(() => { this.ripple = null; }, 700);
      done();
    });
  }
  dropToBottom(done: () => void) {
    const b = this.btn; this.tubeT = null;
    this.run(440, u => {
      const W = this.well(), D = this.depth(), y0 = W.y + D, g = u * u;
      b.x = lerp(W.x, BOTTOM.x, g); b.y = lerp(y0, BOTTOM.y, g); b.r = 220 + 140 * u;
      b.s = 0.36 + 0.64 * clamp((b.y - (BOTTOM.y - 50)) / 50, 0, 1);
      this.tube = Math.max(0, b.y - y0 + 6); this.wb = D + Math.max(0, b.y - y0);
      this.hooks.fall(Math.max(0, b.y + 20 * b.s - CARD_FOOT9));   // the card's foot rides on the button's foot
    }, () => { b.r = 0; b.x = BOTTOM.x; b.y = BOTTOM.y; b.s = 1; done(); });
  }
  smash() {
    const now = performance.now(), b = this.btn;
    this.bodyO = 0; this.wb = null; this.extra = 0; this.kT = 0; this.tube = 0; this.tubeT = 0; this.joltA = -1;   // starts on the next frame
    this.grid.segs.forEach(g => {   // the well and the card's lower outline break into the grid's pieces
      const r = Math.random(); let x: number, y: number, ang: number;
      if (r < 0.3) { x = 52 + (Math.random() < .5 ? -8 : 8); y = 770 + Math.random() * 110; ang = Math.PI / 2; }
      else if (r < 0.5) { x = 15; y = 560 + Math.random() * 340; ang = Math.PI / 2; }
      else if (r < 0.66) { x = 345; y = 560 + Math.random() * 340; ang = Math.PI / 2; }
      else { x = 15 + Math.random() * 330; y = 899; ang = 0; }
      const dx = x - 52, dy = y - 908, dd = Math.hypot(dx, dy) || 1, sp = 120 + 260 * Math.random();
      g.f = { cx: x, cy: y, ang: ang + (Math.random() - 0.5) * 0.4, len: 8 + Math.random() * 16, vx: dx / dd * sp + (Math.random() - 0.5) * 60, vy: dy / dd * sp - 40 * Math.random(), w: (Math.random() - 0.5) * 9, o: 0.42 };
    });
    this.gm = 'shattered'; this.gT0 = now; this.warp = 0;
    this.hooks.fall(0);
    this.setView({ mode: 'thud', settled: false, sunOut: false, floatOn: false });
    this.hooks.moment('thud');
    this.runFromNextFrame(560, u => { b.x = H9.x; b.s = 1; b.q = 0.24 * Math.exp(-u * 7) * Math.cos(u * 15); b.y = BOTTOM.y - (BOTTOM.y - H9.y) * backOut(clamp((u - 0.08) / 0.92, 0, 1)); },
      () => { b.q = 0; b.y = H9.y; });
    this.later(() => { this.reform(); this.kick(); }, 300);
    this.later(() => { this.setView({ mode: 'form' }); this.hooks.moment('form'); }, 320);
    this.later(() => this.startForm(), 680);
  }
  startForm() {
    const now = performance.now(), dur = 1400;
    this.mu = 1; this.pinBase = 0; this.bodyO = 1; this.radF = 1; this.lineFade = 1; this.flowT0 = 0;
    this.formA = { t0: now, dur };
    this.setView({ sunOut: true, floatOn: false, settled: false, formDur: dur, formN: this.v.formN + 1 });
    this.later(() => { this.mpA = performance.now(); this.setView({ floatOn: true }); this.kick(); }, dur);
    this.later(() => { if (!this.bad) this.flowStart(); }, dur + 260);
    this.later(() => { this.setView({ mode: 'edit', settled: true }); this.hooks.moment('settled'); }, dur + 1300);
    this.kick();
  }
  /** Released in the well at `at` (engine frame) with the button at scale s0: the fall. */
  fallIn(at: Pt, s0: number) {
    this.clearLater(); this.resetBody();
    this.engineOn = true; this.pinBase = 1; this.poseOn = true;
    Object.assign(this.btn, { x: at.x, y: at.y, s: s0, o: 1, r: 0, q: 0 });
    this.setView({ mode: 'fall', settled: false, sunOut: false, floatOn: false, savedOn: false, free: false, onTarget: false, saving: false, fade: false, flash: null });
    this.spiral(() => { this.wET = 1; this.dropToBottom(() => this.smash()); });
  }

  // ───── leaving ─────
  /** Board leaveEdit: the red pill / Esc. Only once settled, never while saving. */
  leaveEdit() {
    const v = this.v;
    if ((v.mode !== 'edit') || v.saving || !v.settled) return false;
    this.bd = null;
    this.setView({ snapN: v.snapN + 1, flash: { kind: 'ring', n: (v.flash?.n ?? 0) + 1 } });
    this.escape();
    return true;
  }
  escape() {
    this.setView({ mode: 'leave', sunOut: false, settled: false, free: false, onTarget: false });
    this.hooks.moment('leave');
    this.tethT = { x: 0, y: 0 }; this.passX = null; this.bulgeX = null; this.flowT0 = 0; this.A = 0; this.Lv = 0; this.warp = 0; this.follow = false; this.armT = 0;
    const b = this.btn, x0 = b.x, y0 = b.y;
    this.run(360, u => { const q = ease(u); b.x = lerp(x0, H9.x, q); b.y = lerp(y0, H9.y, q); b.s = 1; }, () => { b.x = H9.x; b.y = H9.y; });
    this.later(() => { this.radA = { t0: performance.now(), dur: 340, kind: 'collapse' }; this.kick(); }, 120);
    this.later(() => { this.fadeA = performance.now(); this.kick(); }, 420);
    this.later(() => { this.gm = 'drain'; this.gT0 = performance.now(); this.kick(); }, 260);
    this.later(() => { this.run(260, u => { b.s = 1 + 0.12 * Math.sin(Math.PI * u); }, () => { b.s = 1; }); }, 560);
    this.later(() => this.leaving(false), 860);
  }
  save() {
    if (this.bad) return false;
    this.follow = false; this.A = 0; this.armT = 0;
    this.setView({ mode: 'save', saving: true, settled: false, free: false, onTarget: false, flash: { kind: 'corona', n: (this.v.flash?.n ?? 0) + 1 } });
    this.hooks.moment('save');
    const b = this.btn;
    this.later(() => { const x0 = b.x, y0 = b.y; this.run(380, u => { b.x = lerp(x0, H9.x, ease(u)); b.y = lerp(y0, R9, ease(u)); b.s = 1; }, () => { b.x = H9.x; b.y = R9; }); }, 240);
    this.later(() => { this.radA = { t0: performance.now(), dur: 300, kind: 'collapse' }; this.flowT0 = 0; this.passX = null; this.gm = this.gm === 'shattered' ? 'shardFade' : 'fade'; this.gT0 = performance.now(); this.kick(); }, 280);
    this.later(() => { this.fadeA = performance.now(); this.setView({ savedOn: true }); this.kick(); }, 600);
    this.later(() => this.leaving(true), 1800);
    return true;
  }
  /** Board 'leaving': the Drawer fades first (160 ms), the UI expands 170 ms later, the scene closes 480 ms in. */
  leaving(saved: boolean) {
    this.setView({ mode: 'leave', fade: true, settled: false });
    this.hooks.moment(saved ? 'leave' : 'fade');
    if (saved) this.hooks.moment('fade');
    this.later(() => this.hooks.moment('exit'), 170);
    this.later(() => this.close(), 480);
  }
  close() {
    this.clearLater(); this.tl = null;
    this.resetBody(); this.engineOn = false; this.clearCanvases();
    this.bd = null;
    if (this.joltEl) this.joltEl.style.translate = '';
    Object.assign(this.btn, { x: H9.x, y: H9.y, r: 0, q: 0 });
    this.setView({ mode: 'closed', saving: false, sunOut: false, savedOn: false, free: false, onTarget: false, settled: false, fade: false, floatOn: false });
    this.hooks.moment('closed');
    // Hand the button back where Organic draws it (contract buttonHome: D4a's real home, the board's (52, ROW) by
    // default) at Organic's size (board dfStep: s → .9 on a 40 ms time constant); the last pose before null is there.
    const b = this.btn, s0 = b.s, x0 = b.x, y0 = b.y, H = this.homeOut();
    const k = (u: number) => (1 - Math.exp(-u * 4)) / (1 - Math.exp(-4));
    this.run(160, u => { b.s = lerp(s0, 0.9, k(u)); b.x = lerp(x0, H.x, k(u)); b.y = lerp(y0, H.y, k(u)); },
      () => { b.s = 0.9; b.x = H.x; b.y = H.y; this.poseOn = false; this.hooks.pose(); });
  }
  /** Anything that pulls the rug (a reset, the draft closing from outside): everything off at once. */
  hardStop() {
    this.clearLater(); this.tl = null; cancelAnimationFrame(this.raf); this.raf = 0;
    this.resetBody(); this.engineOn = false; this.bd = null; this.poseOn = false;
    if (this.joltEl) this.joltEl.style.translate = '';
    this.hooks.fall(0);
    this.clearCanvases();
    this.setView({ mode: 'closed', saving: false, sunOut: false, savedOn: false, free: false, onTarget: false, settled: false, fade: false, floatOn: false });
    this.hooks.pose();
  }

  // ───── pointer (LLButton forwards these while the scene is up; board llDown / btnMove / btnUp) ─────
  down(p: Pt) {
    const v = this.v;
    if (v.mode !== 'edit' || !v.settled || v.saving || this.bd || this.tl) return;
    this.bd = { sx: p.x, sy: p.y, moved: false, kind: null, free: false, armed: false };
  }
  move(p: Pt) {
    const d = this.bd; if (!d) return;
    if (!d.moved && Math.hypot(p.x - d.sx, p.y - d.sy) < 6) return;   // contract DRAG_MIN
    d.moved = true; this.editMove(d, p); this.kick();
  }
  up() { const d = this.bd; this.bd = null; if (!d) return; this.editUp(d); this.kick(); }
}

/** whR with the throat open (the squeeze's target shape; board whR(x, false)). */
function whR0(x: number) {
  const t = x < WH.xt ? (WH.xt - x) / (WH.xt - WH.x0) : (x - WH.xt) / (WH.x1 - WH.xt);
  const rm = x < WH.xt ? WH.rL : WH.rR, rt = WH.rT;
  return rt + (rm - rt) * Math.pow(clamp(t, 0, 1), 2.1);
}
