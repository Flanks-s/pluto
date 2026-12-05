import type { BodyKey } from '../celestial/bodies';

/** The planet's sampled colour the palette starts from. Jupiter, Mars, Saturn and Neptune are the board's own samples
 *  (CoverPalette PLANETS, the user approved those covers). The other bodies are sampled from their maps in public/tex
 *  the way the board's samples sit on them: the mean OKLab colour of the more colourful half of the pixels, weighted by
 *  cos(latitude) (12-02, S0102-D2; on the four board planets this gives the board's hue within 3°). Mercury and Haumea
 *  are grey (C < .003), so their covers are grey. A conversation with no planet (a ring) and a sidechat's Moon take
 *  Mercury's grey. */
export const COVER_SAMPLES: Record<string, string> = {
  mercury: '#908e8e', venus: '#e1b97a', mars: '#a3442a', jupiter: '#8a6a48', saturn: '#c9b48a', uranus: '#a9dce2',
  neptune: '#3f5fd1', pluto: '#745750', ceres: '#a09184', haumea: '#aeaeae', eris: '#9399a4',
};

const SEM = { ok: 145, warn: 75, err: 25 };
type RGB = [number, number, number];

const toLin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const toS = (c: number) => { c = Math.max(0, Math.min(1, c)); return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055); };
const hexRgb = (h: string): RGB => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) as RGB;
export const rgbHex = (c: RGB) => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');

function toLch(rgb: RGB) {
  const [r, g, b] = rgb.map(toLin);
  let l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  let m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  let s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  l = Math.cbrt(l); m = Math.cbrt(m); s = Math.cbrt(s);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return { L, C: Math.hypot(A, B), h: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360 };
}

/** OKLCH to sRGB, lowering chroma until the colour is in gamut (the board's lchRgb). */
function lchRgb(L: number, C: number, h: number): RGB {
  for (let c = C; c >= 0; c -= 0.002) {
    const a = c * Math.cos(h * Math.PI / 180), b = c * Math.sin(h * Math.PI / 180);
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
    const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    if (lin.every(v => v >= -1e-4 && v <= 1 + 1e-4)) return lin.map(toS) as RGB;
  }
  return [0, 0, 0];
}

const lum = (rgb: RGB) => { const [r, g, b] = rgb.map(toLin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** WCAG 2 contrast ratio. */
export const contrast = (a: RGB, b: RGB) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const hd = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

export type CoverFamily = 'data' | 'code' | 'file' | 'act';
export interface FamilyColours { bg: string; ink: string; contrast: number }
export interface CoverPalette extends Record<CoverFamily, FamilyColours> {
  /** The planet's hue and where the accent's came from (debug and checks). */
  hue: number; accentHue: number; accentFrom: 'complement' | 'near complement' | 'magenta';
  pills: { ok: { bg: string; ink: string }; warn: { bg: string; ink: string }; err: { bg: string; ink: string } };
}

function family(L: number, c: number, h: number): FamilyColours {
  const bg = lchRgb(L, c, h);
  const ink: RGB = L < 0.65 ? [255, 255, 255] : lchRgb(0.24, c * 0.6, h);
  return { bg: rgbHex(bg), ink: rgbHex(ink), contrast: contrast(bg, ink) };
}

const pill = (h: number, L: number) => ({ bg: rgbHex(lchRgb(L, 0.15, h)), ink: L < 0.65 ? '#ffffff' : rgbHex([36, 26, 6]) });

/** The palette for one sampled planet colour (board `palette(hex)`). */
export function paletteOf(hex: string): CoverPalette {
  const p = toLch(hexRgb(hex));
  const near = Math.min(...Object.values(SEM).map(s => hd(p.h, s)));
  const C = Math.min(p.C, 0.11) * (near < 20 ? 0.7 : 1);
  let accentHue: number | null = null;
  let accentFrom: CoverPalette['accentFrom'] = 'complement';
  for (const d of [180, 150, 210, 120, 240]) {
    const c = (p.h + d) % 360;
    if (Math.min(...Object.values(SEM).map(s => hd(c, s))) >= 35 && hd(c, p.h) >= 90) {
      accentHue = c;
      accentFrom = d === 180 ? 'complement' : 'near complement';
      break;
    }
  }
  if (accentHue === null) { accentHue = 330; accentFrom = 'magenta'; }
  return {
    hue: p.h, accentHue, accentFrom,
    data: family(0.50, C, p.h), code: family(0.33, C * 0.75, p.h), file: family(0.80, C * 0.6, p.h),
    act: family(0.56, 0.13, accentHue),
    pills: { ok: pill(SEM.ok, 0.52), warn: pill(SEM.warn, 0.78), err: pill(SEM.err, 0.53) },
  };
}

const cache = new Map<string, CoverPalette>();
/** The palette of a conversation's body (null: no planet). */
export function coverPalette(body: BodyKey | null | undefined): CoverPalette {
  const hex = (body && COVER_SAMPLES[body]) || COVER_SAMPLES.mercury;
  let p = cache.get(hex);
  if (!p) { p = paletteOf(hex); cache.set(hex, p); }
  return p;
}
