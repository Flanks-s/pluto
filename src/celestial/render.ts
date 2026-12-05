// Planet sprites: each body's equirectangular map projected per pixel onto a sphere (orthographic), lit from LL's
// side, at 2x the device pixels and drawn down once. One sprite per (body, size, lit fraction, light direction);
// nothing re-renders at rest and nothing spins (user rule 11-05). Port of the PlanetBodies / MoonPhase board painters
// and macOS Bodies/BodyPhaseLighting.swift. Owner: L2.
import { BODIES, type BodyKey } from './bodies';

/** Lighting recipe (macOS BodyProfile v2 + BodyPhaseProfile; MoonPhase N). */
export const LIGHT = {
  // The unused side keeps 42% of the map, so a new conversation (context ~0) still shows its texture, not a dark disc
  // with a thin crescent (D-01, user 11-27; M37). Was .28 (macOS M01 mock v2: .30, a reference); .42 still leaves the
  // terminator clear at context .2-.8 (day side .74-1.0 of the map) and the state colours (amber night side, blood,
  // ash, haze) on top of it read as before.
  night: 0.42,
  soft: 0.30,    // terminator width in n·l: wide and soft
  limb: 0.22,    // brightness lost at the very limb
  diffuseBase: 0.74, diffuseGain: 0.26,
  floor: 0.14,   // lit fraction never below this, so a fresh conversation still shows a crescent (BodyPhaseProfile.floor)
  ss: 2,         // supersampling
  ringIn: 1.18, ringOut: 2.33, // Saturn's ring radii in planet radii (PlanetBodies RING)
};

/** A conversation's state on its planet (macOS M11.45, BodyPhaseState / BodyPhaseProfile; board MoonPhase): what
 *  needs the user turns the night side amber, a stopped error is a blood moon, a cancelled turn goes ash grey, running
 *  with no plan has a hazy terminator. Unlike macOS the lit side stays the context used (user 11-27, M01): no
 *  "done = full moon" and no lit-by-steps; the colour sits on top of the context phase. */
export type PhaseSt = 'none' | 'haze' | 'wait' | 'fail' | 'cancel';
export const PHASE = {
  haze: 0.70,                    // terminator width in n·l with no plan (BodyProfile.haze)
  wait: [0.62, 0.48, 0.10],      // night side = this x the surface's own grey (waitRGB, "earthshine")
  fail: [0.80, 0.19, 0.09],      // surface = this x its own grey, brighter toward LL (failRGB)
  failEdge: 0.22, failSweep: 0.8, // the red front sweeps in from the far side (failEdge, failSweep s)
  cancelLevel: 0.36, cancelFloor: 16, // surface = grey x .36 + 16 of 255 (cancelLevel, cancelFloor)
  /** Cancelled: the night side keeps this much of the ash, so a low-context planet still reads grey, not black (macOS
   *  goes flat ash at full light; here the context phase stays, softened). */
  cancelNight: 0.6,
  /** Failed: the same for the blood moon's night side (macOS reddens the whole disc; here the phase stays). */
  failNight: 0.4,
  /** Seconds to fade into each state (waitFade, hazeFade, cancelFade; back to none / a context change: 0.5). */
  fade: { none: 0.5, haze: 0.4, wait: 0.35, fail: 0.8, cancel: 0.5 } as Record<PhaseSt, number>,
};

type Level = { d: Uint8ClampedArray; W: number; H: number };
interface Tex { img: HTMLImageElement; ok: boolean; failed: boolean; levels: Map<number, Level> }

const texs = new Map<string, Tex>();
const listeners = new Set<() => void>();
let version = 0;
/** True when the page cannot read pixels (tainted canvas); sprites then use the flat fallback. */
let pixelsBlocked = false;

function bump() { version++; listeners.forEach(f => { try { f(); } catch { /* a listener must never break loading */ } }); }
export function subscribeTextures(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }
export function texturesVersion() { return version; }

function texUrl(name: string, png = false) {
  return `${import.meta.env.BASE_URL}tex/${name}.${png ? 'png' : 'jpg'}`;
}

function texture(name: string, png = false): Tex {
  let t = texs.get(name);
  if (!t) {
    const img = new Image();
    t = { img, ok: false, failed: false, levels: new Map() };
    texs.set(name, t);
    const tt = t;
    img.decoding = 'async';
    img.onload = () => { tt.ok = true; bump(); };
    img.onerror = () => { tt.failed = true; bump(); };
    img.src = texUrl(name, png);
  }
  return t;
}

/** Start loading every map now, so a conversation that arrives later has its texture at once (M37). */
export function preloadTextures() {
  for (const b of Object.values(BODIES)) { texture(b.tex); if (b.clouds) texture(b.clouds); }
  texture('saturn_ring', true);
}

/** One map level, made on demand from the full image (only the widths actually drawn are kept). */
function level(name: string, W: number, png = false): Level | null {
  const t = texture(name, png);
  if (!t.ok || pixelsBlocked) return null;
  const hit = t.levels.get(W);
  if (hit) return hit;
  const nat = t.img.naturalWidth || 2048;
  const w = Math.min(W, nat), h = png ? (t.img.naturalHeight || 1) : Math.max(1, Math.round(w / 2));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  if (!cx) return null;
  cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
  cx.drawImage(t.img, 0, 0, w, h);
  try {
    const lv = { d: cx.getImageData(0, 0, w, h).data, W: w, H: h };
    t.levels.set(W, lv);
    return lv;
  } catch {
    // file:// pages may refuse pixel reads; fall back to the flat sprite instead of throwing into the app.
    pixelsBlocked = true;
    return null;
  }
}

const sm = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

export interface SpriteSpec {
  body: BodyKey;
  /** Canvas side in device pixels. */
  px: number;
  /** Planet diameter as a share of the canvas side (1 = bare body; < 1 inside a glass orb). */
  planet: number;
  /** Lit fraction of the disc, 0..1 (context used). */
  lit: number;
  /** Screen angle (radians, y down) from the body toward LL: the light comes from there. */
  dir: number;
  /** The conversation's state colour (default none). */
  st?: PhaseSt;
}

const cache = new Map<string, HTMLCanvasElement>();
const CACHE_MAX = 240;

export function spriteKey(s: SpriteSpec) {
  return `${s.body}|${s.px}|${s.planet.toFixed(3)}|${s.lit.toFixed(2)}|${s.dir.toFixed(3)}|${s.st ?? 'none'}|`
    + (pixelsBlocked ? 'f' : 'p');
}

/** The sprite for a spec, or null while its map is still loading. Never throws. */
export function sprite(s: SpriteSpec): HTMLCanvasElement | null {
  const key = spriteKey(s);
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  let cv: HTMLCanvasElement | null = null;
  try { cv = paint(s); } catch (err) { console.warn('[celestial] sprite failed', err); cv = null; }
  if (!cv) return null;
  cache.set(spriteKey(s), cv);
  if (cache.size > CACHE_MAX) { const first = cache.keys().next().value; if (first !== undefined) cache.delete(first); }
  return cv;
}

function paint(s: SpriteSpec): HTMLCanvasElement | null {
  const b = BODIES[s.body];
  const t = texture(b.tex);
  if (t.failed) return flat(s);
  if (!t.ok) return null;
  const px = Math.max(4, Math.round(s.px));
  const N = px * LIGHT.ss, c0 = N / 2;
  const Rp = c0 * s.planet;             // planet radius in supersampled pixels
  // Map level: about one texel per rendered pixel round the equator.
  let W = 256; while (W < 2 * Math.PI * Rp && W < 2048) W *= 2;
  const lv = level(b.tex, W);
  if (!lv) return pixelsBlocked ? flat(s) : null;
  const ringTex = b.ring ? level('saturn_ring', 1024, true) : null;
  if (b.ring && !ringTex && !pixelsBlocked) return null;
  const cloud = b.clouds ? level(b.clouds, W) : null;
  if (b.clouds && !cloud && !pixelsBlocked) return null;

  // Basis: pole, meridian, east (PlanetBodies basis()).
  const d2r = Math.PI / 180, ti = b.tilt * d2r, el = b.elev * d2r;
  const ce = Math.cos(el), se = Math.sin(el), ct = Math.cos(ti), st = Math.sin(ti);
  const P = [ce * st, ce * ct, se], M = [-se * st, -se * ct, ce], E = [ct, -st, 0];
  // Light: toward LL in the picture plane; the phase angle sets how much of the disc is lit (MoonPhase paint()).
  const k = Math.max(LIGHT.floor, clamp01(s.lit));
  const al = Math.acos(Math.max(-1, Math.min(1, 2 * k - 1))), sa = Math.sin(al);
  const dx = Math.cos(s.dir), dy = Math.sin(s.dir);
  const L = [dx * sa, -dy * sa, Math.cos(al)];  // y up
  const ph = s.st ?? 'none', haze = ph === 'haze', wait = ph === 'wait', fail = ph === 'fail', ash = ph === 'cancel';
  const hs = (haze ? PHASE.haze : LIGHT.soft) / 2, night = LIGHT.night, ex = b.exposure, limb0 = LIGHT.limb;
  const atm = fail || ash ? null : b.atm;
  const W8 = PHASE.wait, F8 = PHASE.fail, cl = PHASE.cancelLevel, cf = PHASE.cancelFloor;
  const pL = P[0] * L[0] + P[1] * L[1] + P[2] * L[2];
  const rIn = LIGHT.ringIn, rOut = LIGHT.ringOut, ringShade = (0.25 + 0.75 * k) * ex * (ash ? 0.3 : 1);

  const out = new ImageData(N, N);
  // How lit each pixel is (a blood moon lifts its red by this, so the context phase stays readable).
  const litAt = fail ? new Float32Array(N * N) : null;
  const D = out.data, ld = lv.d, LW = lv.W, LH = lv.H, turn = b.turn;
  const I2 = 1 / (2 * Math.PI), IP = 1 / Math.PI;

  const sample = (u: number, v: number, o: number[]) => {
    const fx = u * LW - 0.5, fy = v * LH - 0.5;
    let x0 = Math.floor(fx); const y0f = Math.floor(fy), tx = fx - x0, ty = fy - y0f;
    x0 = ((x0 % LW) + LW) % LW; const x1 = x0 + 1 === LW ? 0 : x0 + 1;
    const ya = y0f < 0 ? 0 : y0f >= LH ? LH - 1 : y0f, yb = y0f + 1 < 0 ? 0 : y0f + 1 >= LH ? LH - 1 : y0f + 1;
    const i00 = (ya * LW + x0) * 4, i10 = (ya * LW + x1) * 4, i01 = (yb * LW + x0) * 4, i11 = (yb * LW + x1) * 4;
    const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
    o[0] = ld[i00] * w00 + ld[i10] * w10 + ld[i01] * w01 + ld[i11] * w11;
    o[1] = ld[i00 + 1] * w00 + ld[i10 + 1] * w10 + ld[i01 + 1] * w01 + ld[i11 + 1] * w11;
    o[2] = ld[i00 + 2] * w00 + ld[i10 + 2] * w10 + ld[i01 + 2] * w01 + ld[i11 + 2] * w11;
  };
  const ringAt = (rho: number): [number, number, number, number] | null => {
    if (!ringTex) return null;
    const u = (rho - rIn) / (rOut - rIn);
    if (u < 0 || u > 1) return null;
    const xi = Math.min(ringTex.W - 1, Math.floor(u * ringTex.W)), q = ((ringTex.H >> 1) * ringTex.W + xi) * 4;
    return [ringTex.d[q], ringTex.d[q + 1], ringTex.d[q + 2], ringTex.d[q + 3] / 255];
  };
  const S = [0, 0, 0];

  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = (i + 0.5 - c0) / Rp, y = (c0 - j - 0.5) / Rp, r2 = x * x + y * y, r = Math.sqrt(r2);
      const o = (j * N + i) * 4;
      let cr = 0, cg = 0, cb = 0, ca = 0;
      const a = clamp01((1 - r) * Rp + 0.5);
      let nz = 0;
      if (a > 0) {
        let nx = x, ny = y;
        if (r >= 1) { nx = x / r; ny = y / r; nz = 0; } else nz = Math.sqrt(1 - r2);
        const bx = nx * E[0] + ny * E[1] + nz * E[2], by = nx * P[0] + ny * P[1] + nz * P[2], bz = nx * M[0] + ny * M[1] + nz * M[2];
        let u = 0.5 + Math.atan2(bx, bz) * I2 - turn; u -= Math.floor(u);
        const v = 0.5 - Math.asin(by > 1 ? 1 : by < -1 ? -1 : by) * IP;
        sample(u, v, S);
        if (cloud) {
          // Clouds over the surface (BrowserOrb paint: toward 240/242/245 by the cloud map x .85).
          const cx0 = Math.floor(u * cloud.W) % cloud.W, cy0 = Math.min(cloud.H - 1, Math.max(0, Math.floor(v * cloud.H)));
          const cv = (cloud.d[(cy0 * cloud.W + cx0) * 4] / 255) * 0.85;
          S[0] += (240 - S[0]) * cv; S[1] += (242 - S[1]) * cv; S[2] += (245 - S[2]) * cv;
        }
        const ndl = nx * L[0] + ny * L[1] + nz * L[2];
        let lit = sm((ndl + hs) / (2 * hs));
        // The ring's shadow on the globe.
        if (ringTex && pL > 0.02) {
          const tt = -(nx * P[0] + ny * P[1] + nz * P[2]) / pL;
          if (tt > 0) {
            const sx = nx + tt * L[0], sy = ny + tt * L[1], sz = nz + tt * L[2], rs = ringAt(Math.sqrt(sx * sx + sy * sy + sz * sz));
            if (rs) lit *= 1 - 0.7 * rs[3];
          }
        }
        const dif = LIGHT.diffuseBase + LIGHT.diffuseGain * Math.sqrt(ndl > 0 ? ndl : 0);
        const lim = (1 - limb0 * (1 - nz) * (1 - nz)) * ex, ul = 1 - lit;
        // State colour: the surface (day side) and the night side; the context phase (lit / ul) stays as it is.
        let sr = S[0], sg = S[1], sb = S[2];
        const lum = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
        if (fail) { const q = lum * (0.75 + 0.25 * (x * dx - y * dy)); sr = q * F8[0]; sg = q * F8[1]; sb = q * F8[2]; }
        else if (ash) { sr = sg = sb = lum * cl + cf; }
        const nk = ash ? PHASE.cancelNight : fail ? PHASE.failNight : night;
        let qr = sr * nk, qg = sg * nk, qb = sb * nk;
        if (wait) { qr = lum * W8[0]; qg = lum * W8[1]; qb = lum * W8[2]; }
        if (litAt) litAt[j * N + i] = lit;
        cr = (qr * ul + sr * lit * dif) * lim;
        cg = (qg * ul + sg * lit * dif) * lim;
        cb = (qb * ul + sb * lit * dif) * lim;
        if (atm) {
          const ra = sm((r - 0.8) / 0.2) * 0.32 * lit;
          cr += atm[0] * 255 * ra; cg += atm[1] * 255 * ra; cb += atm[2] * 255 * ra;
        }
        ca = a;
      }
      // A thin dark edge round a planet inside a glass orb separates it from the glass (phase.css edge .75 pt, .38).
      if (s.planet < 1 && a < 1 && r < 1 + 3 / Rp) {
        const oa = 0.38 * clamp01((1 - r) * Rp + 1.5 + 0.5) * (1 - a), ta = a + oa;
        if (ta > 0) { cr *= a / ta; cg *= a / ta; cb *= a / ta; }
        ca = ta;
      }
      if (ringTex) {
        const zr = -(P[0] * x + P[1] * y) / P[2], rho = Math.sqrt(r2 + zr * zr);
        if (rho >= rIn && rho <= rOut && (r >= 1 || zr > nz)) {
          const rs = ringAt(rho);
          // Clipped to the canvas circle (the orb), anti-aliased.
          const rc = Math.sqrt((i + 0.5 - c0) ** 2 + (j + 0.5 - c0) ** 2) / c0;
          const cc = clamp01((1 - rc) * c0 + 0.5);
          const ra = rs ? rs[3] * 0.92 * cc : 0;
          if (rs && ra > 0) {
            // In the planet's shadow (behind it, seen from the light) the ring darkens.
            const qL = x * L[0] + y * L[1] + zr * L[2], perp = rho * rho - qL * qL;
            const shade = (qL < 0 && perp < 1) ? 0.3 : 1;
            const rr = rs[0] * ringShade * shade, rg = rs[1] * ringShade * shade, rb = rs[2] * ringShade * shade;
            const oa = ra + ca * (1 - ra);
            cr = (rr * ra + cr * ca * (1 - ra)) / oa; cg = (rg * ra + cg * ca * (1 - ra)) / oa; cb = (rb * ra + cb * ca * (1 - ra)) / oa;
            ca = oa;
          }
        }
      }
      D[o] = cr; D[o + 1] = cg; D[o + 2] = cb; D[o + 3] = ca * 255;
    }
  }
  // A blood moon reads red on any body: lift red toward a mean of 72 (BodyPhaseBlood, texture kept).
  // Measured on the lit side and given in proportion to how lit each pixel is: the night side stays dark red.
  if (litAt) {
    let red = 0, n = 0;
    for (let o = 0, q = 0; o < D.length; o += 4, q++) if (D[o + 3] > 250 && litAt[q] > 0.5) { red += D[o]; n++; }
    const mean = n ? red / n : 255, lift = mean >= 72 ? 0 : (73 - mean) / (255 - mean);
    if (lift > 0) for (let o = 0, q = 0; o < D.length; o += 4, q++) D[o] += lift * litAt[q] * (D[o + 3] - D[o]);
  }
  const big = document.createElement('canvas');
  big.width = N; big.height = N;
  big.getContext('2d')!.putImageData(out, 0, 0);
  const cv = document.createElement('canvas');
  cv.width = px; cv.height = px;
  const g = cv.getContext('2d')!;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(big, 0, 0, px, px);
  return cv;
}

/** No pixel access: the map on a disc with a soft phase shade drawn with gradients (no projection). */
function flat(s: SpriteSpec): HTMLCanvasElement {
  const b = BODIES[s.body], t = texs.get(b.tex);
  const px = Math.max(4, Math.round(s.px)), c = px / 2, R = c * s.planet;
  const cv = document.createElement('canvas');
  cv.width = px; cv.height = px;
  const g = cv.getContext('2d')!;
  g.save();
  g.beginPath(); g.arc(c, c, R, 0, Math.PI * 2); g.clip();
  g.fillStyle = b.hex; g.fillRect(0, 0, px, px);
  if (t?.ok) { g.globalAlpha = 1; g.drawImage(t.img, t.img.naturalWidth * 0.25, 0, t.img.naturalWidth * 0.5, t.img.naturalHeight, c - R, c - R, 2 * R, 2 * R); }
  const k = Math.max(LIGHT.floor, clamp01(s.lit)), dx = Math.cos(s.dir), dy = Math.sin(s.dir);
  const off = (1 - 2 * k) * R;
  const gr = g.createLinearGradient(c + dx * (off - R * 0.3), c + dy * (off - R * 0.3), c + dx * (off - R * 1.3), c + dy * (off - R * 1.3));
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, `rgba(0,0,0,${1 - LIGHT.night})`);
  g.fillStyle = gr; g.fillRect(0, 0, px, px);
  // State colour without pixel access: a tint over the disc.
  const tint = { none: null, haze: null, wait: 'rgba(158,122,26,.28)', fail: 'rgba(204,48,23,.55)',
    cancel: 'rgba(92,92,92,.6)' }[s.st ?? 'none'];
  if (tint) {
    g.globalCompositeOperation = s.st === 'cancel' ? 'saturation' : 'source-over';
    g.fillStyle = tint; g.fillRect(0, 0, px, px);
  }
  g.restore();
  return cv;
}

/** Light direction from a body at (x, y) toward LL at (lx, ly), quantised to 24 steps so small moves never redraw. */
export function lightAngle(x: number, y: number, lx: number, ly: number): number {
  const a = Math.atan2(ly - y, lx - x), step = (2 * Math.PI) / 24;
  return Math.round(a / step) * step;
}

/** Lit fraction quantised to whole percent (context used, M01: lit = used). */
export function litOf(contextUsed: number): number {
  return Math.round(clamp01(contextUsed) * 100) / 100;
}
