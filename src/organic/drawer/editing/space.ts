// Drawer r2 editing mode: the space behind the shrunk stage (board "Drawer r2", Main.dc.html STARS and THEMES).
// A static starfield (seeded, never animated: ARCHITECTURE rule 8) on the window theme's "space" colour.
//
// The board's THEMES table is board 8's organicLook() in dark (space = the canvas pulled 40 % toward black).
// `spaceLook()` follows settings.windowTheme through the theme layer (S0101-09t).
import { oc } from '../../../store';
import { darkSpace } from '../../../theme/tokens';

export interface SpaceLook {
  label: string;
  /** The Organic canvas (the stage's own background) and its two washes. */
  canvas: string; washTR: string; washBL: string;
  /** The window behind the stage: space, with a faint wash of the same two glows. */
  space: string; spaceTR: string; spaceBL: string;
  /** The island glass (the band's lit name tags). */
  island: string;
  /** Input bubbles in editing mode: the dense low-saturation theme-coloured hatch (W5-14). */
  hatch: string;
  /** Star colours: most stars, and the tinted fifth. */
  star: string; starTint: string;
}

/** Board THEMES (Main.dc.html), only the fields editing mode draws. */
export const SPACE_LOOKS: Record<'canopy' | 'dracula' | 'nord' | 'solarized', SpaceLook> = {
  canopy: { label: 'Canopy', canvas: '#1e1e1e', washTR: 'rgba(87,194,122,.13)', washBL: 'rgba(59,175,194,.10)',
    space: '#121212', spaceTR: 'rgba(87,194,122,.05)', spaceBL: 'rgba(59,175,194,.06)', hatch: 'rgba(87,194,122,.16)',
    star: '#ffffff', starTint: '#8fd6e2', island: 'rgba(58,60,58,.72)' },
  dracula: { label: 'Dracula', canvas: '#282a36', washTR: 'rgba(255,121,198,.15)', washBL: 'rgba(139,233,253,.11)',
    space: '#181920', spaceTR: 'rgba(255,121,198,.06)', spaceBL: 'rgba(139,233,253,.05)',
    hatch: 'rgba(255,121,198,.16)', star: '#f8f8f2', starTint: '#ffb3df', island: 'rgba(66,68,78,.72)' },
  nord: { label: 'Nord', canvas: '#2e3440', washTR: 'rgba(136,192,208,.15)', washBL: 'rgba(143,188,187,.11)',
    space: '#1c1f26', spaceTR: 'rgba(136,192,208,.06)', spaceBL: 'rgba(143,188,187,.05)',
    hatch: 'rgba(136,192,208,.16)', star: '#eceff4', starTint: '#b3dbe6', island: 'rgba(67,73,85,.72)' },
  solarized: { label: 'Solarized', canvas: '#002b36', washTR: 'rgba(203,75,22,.15)', washBL: 'rgba(38,139,210,.11)',
    space: '#001a21', spaceTR: 'rgba(203,75,22,.06)', spaceBL: 'rgba(38,139,210,.06)', hatch: 'rgba(203,75,22,.16)',
    star: '#eee8d5', starTint: '#93c4e8', island: 'rgba(18,58,67,.72)' },
};

/** The look for the window theme in use (S0101-09t: Settings > Appearance through the theme layer), or for `id`. The
 *  board's four sampled themes keep their board values exactly; every other theme, an accent override or Clear glass
 *  takes the same mapping from the theme layer (src/theme/tokens.ts darkSpace). Always the dark variant: editing is a
 *  space scene, and a light theme renders it dark (apply.ts). */
export function spaceLook(id?: string | null): SpaceLook {
  const s = oc().settings;
  const theme = id ?? s.windowTheme;
  const sampled = (SPACE_LOOKS as Record<string, SpaceLook>)[theme];
  // W6-44: a custom Dark ground or ink is not one of the board's samples.
  if (sampled && s.accent === 'multi' && s.glass === 'tinted' && !s.customBg.dark && !s.customFg.dark) return sampled;
  return darkSpace({ theme, glass: s.glass, accent: s.accent, customBg: s.customBg, customFg: s.customFg,
    customAccent: s.customAccent });
}

/** The board's PRNG (mulberry32), so the field is the board's, star for star. */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export interface Star { x: number; y: number; r: number; o: number; tint: boolean }

/** Board STARS: 210 stars over the 1440 x 900 window (seed 26113002); x / y are fractions of the window, so the
 *  field fills any window with the same stars; radii stay in px (0.42-0.92, the brightest 1.2). */
export const STARS: readonly Star[] = (() => {
  const r = rng(26113002);
  const out: Star[] = [];
  for (let i = 0; i < 210; i++) {
    const x = r() * 1440, y = r() * 900, m = r(), q = r(), t = r();
    const big = m > 0.968;
    out.push({ x: +x.toFixed(1) / 1440, y: +y.toFixed(1) / 900, r: big ? 1.2 : +(0.42 + q * 0.5).toFixed(2),
      o: big ? 0.78 : +(0.14 + q * 0.4).toFixed(2), tint: t < 0.2 });
  }
  return out;
})();
