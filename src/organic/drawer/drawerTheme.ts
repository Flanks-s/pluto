import { useMemo, useSyncExternalStore } from 'react';
import { useOC } from '../../store';
import { lookInput, resolveMode } from '../../theme/apply';
import { THEMES, accentOf, canopyLook, isHex, readableInk, themeOf, type WindowTheme } from '../../theme/canopy';
import { FIXED, type DrVar } from './r3/contract';

// The board's THEMES table (id, name, bg, fg, accent, ty, str) is a copy of canopy.ts THEMES: checked 12-02, all 29
// rows equal field for field, so the app's table is used directly.

export type DrawerTone = 'dark' | 'light';
/** An sRGB triple; channels may be fractional (the board mixes without rounding until a colour is written out). */
export type RGB = number[];

/** The drop leads, triangles, grooves, the well's ring and glow, the tag pill label (board K.fk). Numbers are alphas. */
export interface DrawerFk {
  line: string; lit: string; mid: number; far: number; home: number; triMin: number; ring: string; label: string;
  grooveRim: string; wellEdge: number; glow: string;
}
/** The worst spots the contrast rule measured on (board K.surf): the editing scene, the floating card, the editing
 *  head, the search field (rule themes only) and the dimmed Organic under the cards. */
export interface DrawerSurfaces { scene: RGB; card: RGB; head: RGB; field?: RGB; og: RGB }

/** The board's computed colours (the object its template calls K = this.look()). */
export interface DrawerK {
  id: string; dark: boolean; sky: boolean; sceneDark: boolean;
  /** Canopy + dark: the signed-off reference values (no rule ran). */
  ref: boolean;
  exc: string[];
  // line art and the scene
  lineHex: string; uiLineHex: string; sceneHex: string; accHex: string; rockHex: string; voyLine: string;
  star: string; starTint: string; starK: number;
  // fixed colours (light: darkened along their hue)
  gold: string; pass: string; amber: string;
  // the list, cards and head
  rowCd: string; rowCdOther: string; lhdCd: string; hint: string; tileTx: string;
  rowSp: string; rowSpOther: string; lhdSp: string;
  dotCd: (a: number) => string; dotSp: (a: number) => string; dotCdOther: number;
  tagCd: (a: number) => string; tagSp: (a: number) => string; hiCss: string;
  fk: DrawerFk; grooveSh: string;
  // the orbit band's name tags, glyphs, locks, the AUTO pill, tips
  tagBg: string; tagRim: string; tagHot: string; tagTx: (surface: RGB) => string; badTag: string;
  glyphInk: string; lockInk: string; reservedInk: string; lockOn: string;
  pillBg: string; pillTx: (surface: RGB) => string; pillTxHot: (surface: RGB) => string;
  tipTx: string; tipOn: string; orbitA: number; never: string;
  surf: DrawerSurfaces;
  /** Only the board's own stand-in for Organic (columns, caps, bubbles, transcript, stage replica); the app's Organic
   *  has its own theming (src/theme). Kept for reference and value checks. */
  organic: { vars: Record<string, string>; okHex: string; okTx: string; okEditTx: string; runTx: string };
}

export interface DrawerLook {
  /** The board's custom properties (--ui-*, --sp-*, --st-*… minus the Organic-only ones, see K.organic) and the
   *  11 --dr-* seam variables. */
  vars: Record<string, string>;
  K: DrawerK;
}
export interface DrawerLookOptions {
  /** An accent colour that replaces the theme's own ('#rrggbb'; the theme's own or none = Multicolor). */
  accent?: string;
  /** W6-44: the user's Background / Foreground for this look ('#rrggbb'). */
  customBg?: string;
  customFg?: string;
}

export const DRAWER_THEME_IDS: string[] = THEMES.map(t => t.id);

// ───────── colour helpers (board hx, mixC, toHex, trip, rgba, lumC, crC, overC) ─────────
const W8: RGB = [255, 255, 255], K0: RGB = [0, 0, 0];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const hx = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mixC = (a: RGB, b: RGB, t: number): RGB => a.map((v, i) => v + (b[i] - v) * t);
const toHex = (c: RGB) => '#' + c.map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
const trip = (c: RGB) => c.map(v => clamp(Math.round(v), 0, 255)).join(',');
const rgba = (c: RGB, a: number) => `rgba(${trip(c)},${(+a).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')})`;
const lumC = (c: RGB) => {
  const l = c.map(v => { v = clamp(v, 0, 255) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
};
const crC = (a: RGB, b: RGB) => { const x = lumC(a), y = lumC(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const overC = (c: RGB, a: number, bg: RGB): RGB => c.map((v, i) => v * a + bg[i] * (1 - a));

// The token rules that keep contrast on every theme (no per-theme numbers): a text or mark colour keeps its design
// alpha unless that misses the target over its surface's worst spot; then the alpha rises just enough. A colour that
// can't (an accent tint, gold, amber, a red) moves toward the surface's far end (white on dark, black on light). A
// theme's own ink is never moved: where even alpha 1 misses, the theme's own pair is accepted (K.exc).
/** The Drawer's own text: 4.5:1 with a margin (blurred content under glass, stars under text); marks 3:1. */
const TXT = 5, MARK = 3.1;
function needA(c: RGB, a0: number, bg: RGB, target: number) {
  let a = a0;
  while (a < 1 && crC(overC(c, a, bg), bg) < target) a = Math.min(1, a + 0.01);
  return +a.toFixed(2);
}
function needC(c: RGB, bg: RGB, target: number): RGB {
  const far = lumC(bg) > 0.18 ? K0 : W8;
  let t = 0, out = c;
  while (crC(out, bg) < target && t < 1) { t = Math.min(1, t + 0.02); out = mixC(c, far, t); }
  return out;
}
const brightest = (cs: RGB[]) => cs.reduce((a, c) => (lumC(c) > lumC(a) ? c : a));
const darkest = (cs: RGB[]) => cs.reduce((a, c) => (lumC(c) < lumC(a) ? c : a));

/** The board's variables that only its stand-in Organic reads (stage replica, column caps, bubbles, transcript). */
const ORGANIC_VARS = new Set(['--ui-ground', '--og-pill', '--og-pill-rim', '--ui-bubble', '--ui-bubble-rim',
  '--ui-divider', '--ui-user', '--st-glass', '--st-rim', '--st-dash', '--st-bar-dash', '--st-hatch', '--st-ghost',
  '--st-cap', '--st-cap-rim', '--t-og1', '--t-og2', '--t-og3', '--t-ph2']);

type BoardK = Omit<DrawerK, 'organic'>;
interface Built { vars: Record<string, string>; K: BoardK; ok: { okHex: string; okTx: string; okEditTx: string; runTx: string } }

// ───────── Canopy + dark: the three signed-off boards, value for value ─────────
/** Canopy's soft accent (the signed-off boards' one accent, 217°) and its tints toward white. */
const ACC0: RGB = [127, 176, 255];
const tintRef = (t: number) => mixC(ACC0, W8, t);

function canopyRef(): Built {
  const I: RGB = [236, 238, 242], space = hx('#07090b'), wTR = hx('#15202a'), wBL = hx('#1a1412');
  const vars: Record<string, string> = {
    '--ui-ink': trip(I), '--ink-sp': trip(I), '--acc': trip(ACC0), '--acc-ui': trip(ACC0), '--on-acc': '#0a1020',
    '--ui-ground': 'radial-gradient(900px 620px at 72% 22%, rgba(21,32,42,.95) 0%, transparent 70%), radial-gradient(760px 560px at 10% 86%, rgba(26,20,18,.9) 0%, transparent 70%), #07090b',
    '--sp-ground': 'radial-gradient(900px 600px at 78% 30%,#15202a 0%,transparent 70%),radial-gradient(700px 520px at 12% 80%,#1a1412 0%,transparent 70%),#07090b',
    '--ui-glass': 'rgba(40,43,42,.84)', '--ui-rim': 'inset 0 0 0 .5px rgba(255,255,255,.2), inset 0 1px 0 rgba(255,255,255,.1), 0 26px 60px rgba(0,0,0,.6)',
    '--ui-hglass': 'rgba(36,40,46,.56)', '--ui-hrim': 'inset 0 0 0 1px rgba(255,255,255,.1),inset 0 1px 0 rgba(255,255,255,.08),0 18px 50px rgba(0,0,0,.45)',
    '--ui-floor': 'rgba(29,31,31,.55)', '--ui-floor2': 'rgba(29,31,31,.2)', '--ui-tile': 'rgba(255,255,255,.06)', '--ui-tile-rim': 'rgba(255,255,255,.08)',
    '--og-pill': 'rgba(40,44,50,.55)', '--og-pill-rim': 'inset 0 0 0 1px rgba(236,238,242,.1), 0 6px 20px rgba(0,0,0,.35)', '--ui-bubble': 'rgba(34,38,44,.5)', '--ui-bubble-rim': 'rgba(236,238,242,.1)',
    '--ui-groove': 'radial-gradient(circle at 50% 38%, rgba(0,0,0,.52), rgba(0,0,0,.3) 70%)', '--ui-divider': 'rgba(236,238,242,.05)', '--ui-user': 'rgba(58,92,160,.42)',
    '--ui-scrim': 'rgba(4,5,6,.42)', '--ui-tt': 'rgba(24,27,32,.96)', '--ui-tt-rim': 'rgba(255,255,255,.12)', '--ui-field': 'rgba(0,0,0,.22)', '--ui-field-rim': 'rgba(255,255,255,.09)',
    '--row-hover': 'rgba(255,255,255,.045)',
    '--st-glass': 'radial-gradient(1100px 760px at 100% 0%, rgba(87,194,122,.13), transparent 72%), radial-gradient(1000px 760px at 0% 100%, rgba(59,175,194,.10), transparent 72%), #1e1e1e',
    '--st-rim': 'rgba(255,255,255,.2)', '--st-dash': 'rgba(255,255,255,.24)', '--st-bar-dash': 'rgba(255,255,255,.3)', '--st-hatch': 'rgba(87,194,122,.16)', '--st-ghost': 'rgba(255,255,255,.34)',
    '--st-cap': 'rgba(58,60,58,.72)', '--st-cap-rim': 'rgba(255,255,255,.1)',
    '--t-ui1': 'rgba(236,238,242,.92)', '--t-ui2': 'rgba(255,255,255,.5)', '--t-ui3': 'rgba(236,238,242,.62)', '--t-hb1': 'rgba(236,238,242,.95)', '--t-ph': 'rgba(236,238,242,.6)',
    '--t-og2': 'rgba(255,255,255,.52)', '--t-og1': 'rgba(255,255,255,.95)', '--t-og3': 'rgba(255,255,255,.86)', '--t-ph2': 'rgba(236,238,242,.5)', '--t-sp2': 'rgba(236,238,242,.62)', '--t-dts': 'rgba(255,255,255,.52)',
    '--sp-carry': 'rgba(40,44,50,.94)', '--grip': 'rgba(255,255,255,.45)',
    '--gold-tx': '#ffe2a8', '--gold-hi': '#fff3d6', '--gold-ring': 'rgba(255,220,150,.9)', '--note': 'rgba(255,226,168,.94)', '--sun-edge': '0 0 0 0 transparent',
    '--amber': '#ffb340', '--amber-tx': 'rgba(255,179,64,.92)', '--trash-ink': '#ffb3a6', '--leave-tx': '#ffb3a6',
  };
  const K: BoardK = {
    id: 'canopy', dark: true, sky: false, sceneDark: true, ref: true, exc: [],
    lineHex: '#ffffff', uiLineHex: '#ffffff', sceneHex: '#07090b', accHex: 'rgb(127,176,255)', rockHex: 'rgb(176,206,255)',
    gold: '#ffe2a8', pass: '#ffd696', amber: '#ffb340',
    star: '#ffffff', starTint: '#8fd6e2', starK: 1,
    rowCd: 'rgba(255,255,255,.92)', rowCdOther: 'rgba(255,255,255,.56)', lhdCd: 'rgba(255,255,255,.5)', hint: 'rgba(236,238,242,.62)', tileTx: 'rgba(255,255,255,.86)',
    rowSp: 'rgba(236,238,242,.92)', rowSpOther: 'rgba(236,238,242,.62)', lhdSp: 'rgba(236,238,242,.5)',
    dotCd: a => `rgba(255,255,255,${a})`, dotSp: a => `rgba(236,238,242,${a})`, dotCdOther: 0.37,
    tagCd: a => rgba(tintRef(0.09), a), tagSp: a => rgba(tintRef(0.09), a), hiCss: 'color:rgb(196,218,255);background:rgba(127,176,255,.24);border-radius:3px',
    fk: { line: toHex(tintRef(0.53)), lit: toHex(tintRef(0.68)), mid: 0.5, far: 0.45, home: 0.42, triMin: 0.42, ring: toHex(tintRef(0.23)), label: rgba(tintRef(0.34), 0.98),
      grooveRim: 'rgba(255,255,255,.34)', wellEdge: 0.37, glow: 'rgba(127,176,255,.5)' },
    grooveSh: 'inset 0 2px 6px rgba(0,0,0,.75), inset 0 -1px 0 rgba(255,255,255,.1)',
    tagBg: '#121212', tagRim: 'rgba(255,255,255,.2)', tagHot: 'rgba(40,44,50,.96)', tagTx: () => 'rgba(255,255,255,.88)', badTag: 'rgba(84,60,24,1)',
    glyphInk: 'rgba(255,255,255,.42)', lockInk: 'rgba(255,255,255,.42)', reservedInk: rgba(tintRef(0.23), 0.75), lockOn: toHex(tintRef(0.23)),
    pillBg: 'rgba(14,22,36,.94)', pillTx: () => 'rgb(170,203,255)', pillTxHot: () => 'rgb(206,226,255)', tipTx: 'rgba(236,238,242,.58)', tipOn: 'rgba(236,238,242,.95)',
    orbitA: 0.36, voyLine: '#ffffff', never: 'rgba(236,238,242,.78)',
    surf: { scene: wBL, card: overC(hx('#282b2a'), 0.84, overC(K0, 0.42, space)), head: overC(hx('#24282e'), 0.56, wTR), og: space },
  };
  return { vars, K, ok: { okHex: '#4ae672', okTx: '#4ae672', okEditTx: '#30d158', runTx: 'rgba(255,255,255,.62)' } };
}

// ───────── every other theme (and every theme in light): one rule from the theme's own source colours ─────────
//  · The main UI (Organic and its replica, the stage) is the source, untouched: canopyLook + organicLook. Dark: the
//    theme's bg as the canvas with the accent (.15) and ty (.11) glows, text = its fg at the WebUI's label alphas
//    (.9, .58), the island pills and reply fields from bg/fg, the accent as is. Light: white tinted 4 % to the
//    accent, ink = the theme's dark ground, pale accents darkened 30 % (TOKENS light alphas .85 / .5).
//  · The editing scene: dark = the WebUI's darkSpace (the canvas pulled 40 % toward black, the accent and ty glows at
//    .06 / .05, stars = fg + 40 % white); light = the light sky (white tinted 7 % to the accent, the ty / str glows),
//    dark line art, dark faint stars.
//  · The scrim while floating: the theme's own space colour at .42 (dark), dims but keeps the hue; light: its ink .12.
//  · The Drawer's own UI (cards, head, list, tags, belt, tips) keeps the contrast rule, measured on these grounds.
// Options (not on the board; they follow canopyLook): `accent` replaces the theme's accent wherever the board uses it
// as an accent; the light grounds (ground, sky, tag plate) and the light glow keep the theme's own accent, as
// canopyLook's light ground does. A custom Background / Foreground replaces this tone's ground / ink (the ink through
// canopy.ts readableInk, as the app's own text) and makes Canopy take the themed recipe, as canopyLook does.
interface Overrides { accent?: string; bg?: string; fg?: string }
interface MainUI {
  bg: RGB; ink: RGB; acc: RGB; ground: string; ogW: RGB; l1: number; l2: number; l3: number;
  pill: string; pillRim: string; bubble: string; bubbleRim: string; groove: string; grooveSh: string; divider: string; user: string;
  stGlass: string; stC: RGB; stRim: string; stDash: string; stBarDash: string; stHatch: string; stGhost: string;
  stCap: string; stCapRim: string; ok: RGB; onAcc: string;
}

function ruled(T: WindowTheme, tone: DrawerTone, o: Overrides): Built {
  const themed = T.id !== 'canopy', picked = !!(o.bg || o.fg), custom = themed || picked;
  const dark = tone === 'dark', sky = !dark;
  const acT = hx(T.accent), ac = o.accent ? hx(o.accent) : acT, ty = hx(T.ty), sr = hx(T.str);
  let bg = hx(T.bg), fg = hx(T.fg);
  if (dark && picked) { if (o.bg) bg = hx(o.bg); fg = hx(readableInk(o.fg ?? T.fg, toHex(bg))); }
  // ── the main UI: the source
  let U: MainUI;
  if (dark) {
    const tr = custom ? ac : hx('#57c27a'), bl = custom ? ty : hx('#3bafc2'), trA = custom ? 0.15 : 0.13, blA = custom ? 0.11 : 0.10;
    const ground = `radial-gradient(1100px 760px at 100% 0%, ${rgba(tr, trA)}, transparent 72%), radial-gradient(1000px 760px at 0% 100%, ${rgba(bl, blA)}, transparent 72%), ${toHex(bg)}`;
    U = { bg, ink: fg, acc: ac, ground, ogW: brightest([bg, overC(tr, trA, bg), overC(bl, blA, bg)]), l1: 0.9, l2: 0.58, l3: 0.86,
      pill: rgba(mixC(bg, fg, 0.125), 0.72), pillRim: `inset 0 0 0 .5px ${rgba(fg, 0.26)}, inset 0 1px 1px ${rgba(fg, 0.16)}, 0 8px 22px rgba(0,0,0,.32)`,
      bubble: rgba(mixC(bg, fg, 0.04), 0.88), bubbleRim: rgba(fg, 0.08), groove: 'radial-gradient(circle at 50% 38%, rgba(0,0,0,.42), rgba(0,0,0,.22) 70%)',
      grooveSh: 'inset 0 2px 6px rgba(0,0,0,.6), inset 0 -1px 0 rgba(255,255,255,.08)', divider: rgba(fg, 0.06), user: rgba(ac, 0.2),
      stGlass: ground, stC: bg, stRim: rgba(fg, 0.2), stDash: rgba(fg, 0.24), stBarDash: rgba(fg, 0.3), stHatch: rgba(tr, 0.16), stGhost: rgba(fg, 0.34),
      stCap: rgba(mixC(bg, fg, 0.125), 0.72), stCapRim: rgba(fg, 0.1), ok: hx('#4ae672'), onAcc: lumC(ac) > 0.5 ? 'rgba(0,0,0,.85)' : '#ffffff' };
  } else {
    const bg0 = themed ? mixC(W8, acT, 0.04) : W8, ink0 = themed ? bg : K0;
    const bgL = o.bg ? hx(o.bg) : bg0, inkL = picked ? hx(readableInk(o.fg ?? toHex(ink0), toHex(bgL))) : ink0;
    let acL = ac; if (lumC(acL) > 0.45) acL = mixC(acL, inkL, 0.3);
    const tr = custom ? acT : hx('#3f9a5c'), bl = custom ? ty : hx('#2c8c9c');
    const ground = `radial-gradient(1100px 760px at 100% 0%, ${rgba(tr, 0.10)}, transparent 72%), radial-gradient(1000px 760px at 0% 100%, ${rgba(bl, 0.08)}, transparent 72%), ${toHex(bgL)}`;
    U = { bg: bgL, ink: inkL, acc: acL, ground, ogW: darkest([bgL, overC(tr, 0.1, bgL), overC(bl, 0.08, bgL)]), l1: 0.85, l2: 0.5, l3: 0.78,
      pill: rgba(mixC(bgL, W8, 0.7), 0.72), pillRim: `inset 0 0 0 .5px rgba(255,255,255,.9), 0 0 0 .5px ${rgba(inkL, 0.1)}, 0 4px 22px rgba(0,0,0,.1)`,
      bubble: rgba(mixC(bgL, inkL, 0.02), 0.85), bubbleRim: rgba(inkL, 0.1), groove: `radial-gradient(circle at 50% 38%, ${rgba(inkL, 0.16)}, ${rgba(inkL, 0.08)} 70%)`,
      grooveSh: `inset 0 2px 5px ${rgba(inkL, 0.3)}, inset 0 -1px 0 rgba(255,255,255,.8)`, divider: rgba(inkL, 0.1), user: rgba(acL, 0.12),
      stGlass: ground, stC: bgL, stRim: rgba(inkL, 0.2), stDash: rgba(inkL, 0.28), stBarDash: rgba(inkL, 0.3), stHatch: rgba(tr, 0.16), stGhost: rgba(inkL, 0.36),
      stCap: rgba(mixC(bgL, W8, 0.7), 0.78), stCapRim: rgba(inkL, 0.12), ok: hx('#22bd4b'), onAcc: lumC(acL) > 0.5 ? 'rgba(0,0,0,.85)' : '#ffffff' };
  }
  // ── the editing scene (space = the theme's bg darkened 40 %: if it reads too dark, change only this number)
  const space = mixC(bg, K0, 0.4), sky0 = mixC(W8, acT, 0.07);
  const S = dark
    ? { g: space, tr: overC(ac, 0.06, space), bl: overC(ty, 0.05, space), ink: fg, line: mixC(fg, W8, 0.5), dark: true }
    : { g: sky0, tr: mixC(sky0, ty, 0.12), bl: mixC(sky0, sr, 0.09), ink: U.ink, line: U.ink, dark: false };
  const SW = dark ? brightest([S.g, S.tr, S.bl]) : darkest([S.g, S.tr, S.bl]);
  const accSp = dark ? needC(mixC(ac, W8, 0.38), SW, MARK) : needC(U.acc, SW, MARK);
  const tintS = (c: RGB, t: number) => mixC(c, S.dark ? W8 : U.ink, t), tintU = (c: RGB, t: number) => mixC(c, dark ? W8 : U.ink, t);
  // ── the Drawer's own glass: the cards (floating) over the scrimmed Organic, the head (editing) over the scene
  const glassC = dark ? mixC(bg, fg, 0.045) : mixC(U.bg, U.ink, 0.02), glassA = dark ? 0.84 : 0.85;
  const scrimC = dark ? space : U.ink, scrimA = dark ? 0.42 : 0.12, ogDim = overC(scrimC, scrimA, mixC(U.ogW, U.ink, 0.3));
  const CS = overC(glassC, glassA, ogDim), hC = dark ? mixC(bg, fg, 0.03) : mixC(U.bg, U.ink, 0.02), hA = dark ? 0.56 : 0.82, HS = overC(hC, hA, SW);
  const FS = overC(dark ? K0 : U.ink, dark ? 0.22 : 0.05, HS);
  const exc: string[] = [];   // where the theme's own pair can't reach the target even at alpha 1
  const ink = (c: RGB, a0: number, surf: RGB, name: string, tg?: number) => {
    const t = tg || TXT, a = needA(c, a0, surf, t);
    if (crC(overC(c, a, surf), surf) < t - 1e-6) exc.push(name);
    return rgba(c, a);
  };
  const hue = (c: RGB, a0: number, surf: RGB, tg?: number) => { const t = tg || TXT, c2 = needC(c, surf, t); return rgba(c2, needA(c2, a0, surf, t)); };
  const gS = overC(scrimC, scrimA, U.ogW), fkLine = dark ? tintU(U.acc, 0.53) : mixC(U.acc, U.ink, 0.1);
  const vars: Record<string, string> = {
    '--ui-ink': trip(U.ink), '--ink-sp': trip(S.ink), '--acc': trip(accSp), '--acc-ui': trip(U.acc), '--on-acc': U.onAcc,
    '--ui-ground': U.ground, '--sp-ground': `radial-gradient(900px 600px at 78% 30%, ${toHex(S.tr)} 0%, transparent 70%), radial-gradient(700px 520px at 12% 80%, ${toHex(S.bl)} 0%, transparent 70%), ${toHex(S.g)}`,
    '--ui-glass': rgba(glassC, glassA), '--ui-rim': dark ? `inset 0 0 0 .5px ${rgba(fg, 0.2)}, inset 0 1px 0 ${rgba(fg, 0.1)}, 0 26px 60px rgba(0,0,0,.6)` : `inset 0 0 0 .5px rgba(255,255,255,.9), 0 0 0 .5px ${rgba(U.ink, 0.1)}, 0 20px 50px rgba(0,0,0,.16)`,
    '--ui-hglass': rgba(hC, hA), '--ui-hrim': dark ? `inset 0 0 0 1px ${rgba(fg, 0.1)}, inset 0 1px 0 ${rgba(fg, 0.08)}, 0 18px 50px rgba(0,0,0,.45)` : `inset 0 0 0 .5px rgba(255,255,255,.9), 0 0 0 .5px ${rgba(U.ink, 0.14)}, 0 1px 3px ${rgba(U.ink, 0.1)}`,
    '--ui-floor': rgba(dark ? mixC(glassC, K0, 0.3) : glassC, dark ? 0.55 : 0.6), '--ui-floor2': rgba(dark ? mixC(glassC, K0, 0.3) : glassC, dark ? 0.2 : 0.22),
    '--ui-tile': rgba(dark ? fg : U.ink, dark ? 0.06 : 0.045), '--ui-tile-rim': rgba(dark ? fg : U.ink, 0.08),
    '--og-pill': U.pill, '--og-pill-rim': U.pillRim, '--ui-bubble': U.bubble, '--ui-bubble-rim': U.bubbleRim, '--ui-groove': U.groove, '--ui-divider': U.divider, '--ui-user': U.user,
    '--ui-scrim': rgba(scrimC, scrimA), '--ui-tt': dark ? 'rgba(24,27,32,.96)' : 'rgba(255,255,255,.97)', '--ui-tt-rim': dark ? 'rgba(255,255,255,.12)' : rgba(U.ink, 0.12),
    '--ui-field': dark ? 'rgba(0,0,0,.22)' : rgba(U.ink, 0.05), '--ui-field-rim': dark ? rgba(fg, 0.09) : rgba(U.ink, 0.12), '--row-hover': rgba(dark ? fg : U.ink, 0.045),
    '--st-glass': U.stGlass, '--st-rim': U.stRim, '--st-dash': U.stDash, '--st-bar-dash': U.stBarDash, '--st-hatch': U.stHatch, '--st-ghost': U.stGhost, '--st-cap': U.stCap, '--st-cap-rim': U.stCapRim,
    // the main UI's text: the source alphas, no rule
    '--t-og1': rgba(U.ink, U.l1), '--t-og3': rgba(U.ink, U.l3), '--t-og2': rgba(U.ink, U.l2), '--t-ph2': rgba(U.ink, U.l2),
    // the Drawer's own text: the rule
    '--t-ui1': ink(U.ink, 0.95, CS, 'card title'), '--t-ui2': ink(U.ink, 0.5, CS, 'card subtitle'), '--t-ui3': ink(U.ink, 0.62, HS, 'head counts'), '--t-hb1': ink(U.ink, 0.95, HS, 'head title'),
    '--t-ph': ink(U.ink, 0.6, FS, 'search placeholder'), '--t-sp2': ink(S.ink, 0.62, SW, 'list (other)'), '--t-dts': ink(S.ink, 0.52, SW, 'DRAG TO SAVE'),
    '--sp-carry': S.dark ? 'rgba(40,44,50,.94)' : 'rgba(255,255,255,.96)', '--grip': S.dark ? 'rgba(255,255,255,.45)' : rgba(U.ink, 0.45),
    // fixed gold / amber / pink; on the light sky darkened along their own hue
    '--gold-tx': S.dark ? '#ffe2a8' : toHex(needC(hx('#ffe2a8'), SW, TXT)), '--gold-hi': S.dark ? '#fff3d6' : toHex(needC(hx('#f0b040'), SW, TXT)),
    '--gold-ring': S.dark ? 'rgba(255,220,150,.9)' : toHex(needC(hx('#ffd48a'), SW, MARK)), '--note': S.dark ? 'rgba(255,226,168,.94)' : toHex(needC(hx('#ffe2a8'), SW, TXT)),
    '--sun-edge': S.dark ? '0 0 0 0 transparent' : `0 0 0 1.2px ${toHex(needC(hx('#ffb340'), SW, MARK))}`,
    '--amber': S.dark ? '#ffb340' : toHex(needC(hx('#ffb340'), SW, MARK)), '--amber-tx': S.dark ? 'rgba(255,179,64,.92)' : toHex(needC(hx('#ffb340'), SW, TXT)),
    '--trash-ink': toHex(needC(hx('#ffb3a6'), gS, TXT)), '--leave-tx': hue(hx('#ffb3a6'), 1, CS),
  };
  const K: BoardK = {
    id: T.id, dark, sky, sceneDark: S.dark, ref: false, exc,
    lineHex: toHex(S.line), uiLineHex: toHex(dark ? W8 : U.ink), sceneHex: toHex(S.g), accHex: toHex(accSp), rockHex: toHex(tintS(accSp, S.dark ? 0.4 : 0.25)),
    gold: S.dark ? '#ffe2a8' : toHex(needC(hx('#ffe2a8'), SW, MARK)),
    pass: S.dark ? '#ffd696' : toHex(needC(hx('#ffd696'), SW, MARK)), amber: S.dark ? '#ffb340' : toHex(needC(hx('#ffb340'), SW, MARK)),
    star: S.dark ? toHex(mixC(fg, W8, 0.4)) : toHex(U.ink), starTint: S.dark ? toHex(mixC(ac, W8, 0.45)) : toHex(U.acc), starK: S.dark ? 1 : 0.42,
    rowCd: ink(U.ink, 0.92, CS, 'list'), rowCdOther: ink(U.ink, 0.56, CS, 'list (other)'), lhdCd: ink(U.ink, 0.5, CS, 'list header'), hint: ink(U.ink, 0.62, CS, 'well hint'),
    tileTx: ink(U.ink, 0.86, overC(dark ? fg : U.ink, dark ? 0.06 : 0.045, CS), 'tiles'),
    rowSp: ink(S.ink, 0.92, SW, 'list'), rowSpOther: ink(S.ink, 0.62, SW, 'list (other)'), lhdSp: ink(S.ink, 0.5, SW, 'list header'),
    dotCd: a => rgba(U.ink, needA(U.ink, a, CS, MARK)), dotSp: a => rgba(S.ink, needA(S.ink, a, SW, MARK)), dotCdOther: 0.37,
    tagCd: a => hue(tintU(U.acc, 0.09), a, CS), tagSp: a => hue(tintS(accSp, 0.09), a, SW),
    hiCss: `color:${toHex(needC(tintS(accSp, 0.45), SW, TXT))};background:${rgba(accSp, 0.24)};border-radius:3px`,
    fk: { line: toHex(fkLine), lit: toHex(dark ? tintU(U.acc, 0.68) : mixC(U.acc, U.ink, 0.3)),
      mid: needA(fkLine, 0.5, gS, MARK), far: needA(fkLine, 0.45, gS, MARK), home: needA(fkLine, 0.42, gS, MARK), triMin: needA(fkLine, 0.42, gS, MARK),
      ring: toHex(dark ? tintU(U.acc, 0.23) : U.acc), label: toHex(needC(dark ? tintU(U.acc, 0.34) : U.acc, CS, TXT)),
      grooveRim: rgba(dark ? W8 : U.ink, needA(dark ? W8 : U.ink, 0.34, gS, MARK)), wellEdge: needA(dark ? W8 : U.ink, 0.37, CS, MARK), glow: rgba(U.acc, 0.5) },
    grooveSh: U.grooveSh,
    tagBg: S.dark ? toHex(space) : toHex(mixC(W8, acT, 0.03)), tagRim: rgba(S.ink, 0.2), tagHot: S.dark ? 'rgba(40,44,50,.96)' : 'rgba(255,255,255,.98)',
    // board: ink(S.ink, .88, c, 'name tags'), which also appends to exc on every call; same value, exc left alone
    tagTx: c => rgba(S.ink, needA(S.ink, 0.88, c, TXT)), badTag: S.dark ? 'rgba(84,60,24,1)' : toHex(mixC(W8, hx('#ffb340'), 0.22)),
    glyphInk: rgba(S.line, needA(S.line, 0.42, SW, MARK)), lockInk: rgba(S.line, needA(S.line, 0.42, SW, MARK)), reservedInk: rgba(tintS(accSp, 0.23), 0.8), lockOn: toHex(tintS(accSp, 0.23)),
    pillBg: S.dark ? rgba(mixC(S.g, accSp, 0.08), 0.94) : rgba(mixC(W8, ac, 0.1), 0.94),
    pillTx: c => toHex(needC(tintS(accSp, S.dark ? 0.34 : 0), c, TXT)), pillTxHot: c => toHex(needC(tintS(accSp, S.dark ? 0.6 : 0), c, TXT)),
    tipTx: ink(S.ink, 0.58, SW, 'tips'), tipOn: rgba(S.ink, 0.95), orbitA: 0.36, voyLine: toHex(S.line), never: rgba(S.ink, 0.78),
    surf: { scene: SW, card: CS, head: HS, field: FS, og: U.ogW },
  };
  const okHex = toHex(U.ok);
  return { vars, K, ok: { okHex, okTx: okHex, okEditTx: okHex, runTx: rgba(U.ink, U.l2) } };
}

// ───────── the 11 --dr-* seam variables (r3/contract.ts DR_VARS), from the board's values ─────────
function drVars(v: Record<string, string>, K: BoardK): Record<DrVar, string> {
  return {
    '--dr-space': K.sceneHex,                 // the editing sky (board sceneHex: space / light sky)
    '--dr-dim': v['--ui-scrim'],              // the floating scrim: space .42 (light: ink .12)
    '--dr-ink': K.rowSp,                      // the scene's ink, list rows (.92 under the rule)
    '--dr-ink-2': v['--t-sp2'],               // the scene's secondary ink (.62 under the rule)
    '--dr-line': K.lineHex,                   // line art, opaque: well, wormhole, grid, orbits, Voyager take their own alphas
    '--dr-glass': v['--ui-hglass'],           // the editing head's glass
    '--dr-accent': `rgb(${v['--acc']})`,      // the scene accent (board --acc / accHex: belt, home ring, AUTO pill)
    '--dr-gold': K.gold,                      // marks gold (light: darkened along its hue to 3:1; text gold = --gold-tx)
    '--dr-amber': K.amber,                    // can't save (light: darkened to 3:1; text amber = --amber-tx)
    '--dr-red': FIXED.red,
    '--dr-star': rgba(hx(K.star), K.starK),   // star colour × the field's opacity factor (light: faint dark stars, .42)
  };
}

// ───────── the band's per-theme look for lane D4c (director 12-02 03:5x), the board's exact values ─────────
/** The orbit band, tips and editing scene colours D4c reads as var(--dr-<name>, <its derived fallback>): the board's
 *  --sp-ground and the K fields its template uses for the name tags (tagBg / tagRim / tagTx on tagBg / tagHot /
 *  badTag), the AUTO pill (pillBg, pillTx / pillTxHot on the scene), rocks, locks, tips and NEVER SETTLE. */
export const DR_BAND_VARS = ['--dr-sp-ground', '--dr-star-tint', '--dr-tag-bg', '--dr-tag-rim', '--dr-tag-tx', '--dr-tag-hot',
  '--dr-tag-bad', '--dr-pill-bg', '--dr-pill-tx', '--dr-pill-tx-hot', '--dr-rock', '--dr-lock-on', '--dr-tip', '--dr-tip-on',
  '--dr-never'] as const;
function drBandVars(v: Record<string, string>, K: BoardK): Record<(typeof DR_BAND_VARS)[number], string> {
  // board renderVals tags: K.tagTx(hx(bgc.length === 7 ? bgc : '#543c18')); the pill: K.pillTx(K.surf.scene)
  const tagSurf = hx(K.tagBg.length === 7 ? K.tagBg : '#543c18');
  return {
    '--dr-sp-ground': v['--sp-ground'], '--dr-star-tint': K.starTint,
    '--dr-tag-bg': K.tagBg, '--dr-tag-rim': K.tagRim, '--dr-tag-tx': K.tagTx(tagSurf), '--dr-tag-hot': K.tagHot, '--dr-tag-bad': K.badTag,
    '--dr-pill-bg': K.pillBg, '--dr-pill-tx': K.pillTx(K.surf.scene), '--dr-pill-tx-hot': K.pillTxHot(K.surf.scene),
    '--dr-rock': K.rockHex, '--dr-lock-on': K.lockOn, '--dr-tip': K.tipTx, '--dr-tip-on': K.tipOn, '--dr-never': K.never,
  };
}

function assemble(b: Built): DrawerLook {
  const vars: Record<string, string> = {}, og: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.vars)) (ORGANIC_VARS.has(k) ? og : vars)[k] = v;
  Object.assign(vars, drVars(b.vars, b.K), drBandVars(b.vars, b.K));
  return { vars, K: { ...b.K, organic: { vars: og, ...b.ok } } };
}

const LOOKS = new Map<string, DrawerLook>();
const hex6 = (v?: string) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined);

/** The Drawer's look for a window theme × tone (light = the light sky). Canopy + dark with no options is the
 *  signed-off reference; anything else takes the rule. An unknown id falls back to Canopy (canopy.ts themeOf). */
export function drawerLook(themeId: string, tone: DrawerTone, opts?: DrawerLookOptions): DrawerLook {
  const T = themeOf(themeId), t: DrawerTone = tone === 'light' ? 'light' : 'dark';
  let accent = hex6(opts?.accent);
  if (accent === T.accent.toLowerCase()) accent = undefined;
  const o: Overrides = { accent, bg: hex6(opts?.customBg), fg: hex6(opts?.customFg) };
  const key = [T.id, t, o.accent ?? '', o.bg ?? '', o.fg ?? ''].join('|');
  let L = LOOKS.get(key);
  if (!L) {
    L = assemble(T.id === 'canopy' && t === 'dark' && !o.accent && !o.bg && !o.fg ? canopyRef() : ruled(T, t, o));
    LOOKS.set(key, L);
  }
  return L;
}

// ───────── the hook: Settings > Appearance ─────────
const darkQuery = () => { try { return window.matchMedia('(prefers-color-scheme: dark)'); } catch { return null; } };
const onSystem = (f: () => void) => {
  const q = darkQuery();
  q?.addEventListener?.('change', f);
  return () => q?.removeEventListener?.('change', f);
};
const systemDark = () => darkQuery()?.matches !== false;

/** The Drawer's look for the window's current appearance: the window theme, Light / Dark / Auto (resolveMode; Auto
 *  re-renders when the system flips), the accent dot and W6-44's custom Background / Foreground. The tone is the
 *  app's look's tone (canopyLook: a custom ground can turn a mode's look the other way round). */
export function useDrawerLook(): DrawerLook {
  const appearance = useOC(s => s.settings.appearance);
  const windowTheme = useOC(s => s.settings.windowTheme);
  const accent = useOC(s => s.settings.accent);
  const customBg = useOC(s => s.settings.customBg);
  const customFg = useOC(s => s.settings.customFg);
  const customAccent = useOC(s => s.settings.customAccent);
  const sys = useSyncExternalStore(onSystem, systemDark, () => true);
  return useMemo(() => {
    void sys;   // Auto: resolveMode() reads the system; this dependency re-runs it when the system flips
    const mode = resolveMode(appearance);
    const look = canopyLook(lookInput({ windowTheme, glass: 'tinted', accent, customBg, customFg, customAccent }, mode));
    const a = accentOf(accent);
    const acc = accent === 'custom' ? (isHex(customAccent) ? customAccent : undefined) : a.id === 'multi' ? undefined : a.color;
    return drawerLook(windowTheme, look.dark ? 'dark' : 'light', {
      accent: acc, customBg: customBg?.[mode] || undefined, customFg: customFg?.[mode] || undefined,
    });
  }, [appearance, windowTheme, accent, customBg, customFg, customAccent, sys]);
}
