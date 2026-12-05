import {
  CLEAR_RATIO, canopyLook, channels, hexA, mixHex, organicLook, rgbOf, sideMaterial, type Look, type LookInput,
} from './canopy';

/** Shipped dark surfaces of the Organic stage and Normie, by role: the default value each CSS rule had. Other looks
 *  derive from it with Canopy's glass recipe g(k, a) = mix(--canvas, --label, k) at alpha a, where k is how far the
 *  shipped grey sits from the shipped ground (#1e1e1e) toward white; Clear takes CLEAR_RATIO of the alpha. */
const SURFACES: Record<string, string> = {
  'island-hi': 'rgba(58, 60, 58, 0.86)',    // Q-peek capsule (dock.css)
  'panel': 'rgba(44, 46, 44, 0.78)',        // Dock / orb menus and tips (dock.css --oc-glass, drag.css --l4-panel-bg)
  'field-focus': 'rgba(44, 45, 44, 0.92)',  // Peek reply, focused (dock.css)
  'menu': 'rgba(47, 48, 47, 0.94)',         // Normie account menu (normie.css)
  'comp': 'rgba(40, 41, 40, 0.92)',         // Normie composer (normie.css), Organic plain composer (composer.css)
  'bar': 'rgba(52, 53, 52, 0.62)',          // Organic composer bar (composer.css .oc-bar-shape)
  'bar-focus': 'rgba(60, 61, 60, 0.7)',     // ... with the caret
  'drawer': 'rgba(40, 43, 42, 0.84)',       // Organic Drawer card (drawer.css)
  'popup': 'rgba(42, 46, 45, 0.9)',         // permission picker (permissionPicker.css)
  'popup-nm': 'rgba(36, 38, 38, 0.92)',     // ... in Normie
  'standin': 'rgba(46, 48, 46, 0.66)',      // drag stand-in composer (standins.css)
  'sc-band': 'rgba(32, 33, 32, 0.6)',       // sidechat strip (sidechat.css)
  'card': '#262626',                        // transcript cards (transcript.css .oc-card)
  'pill': '#2d2e2d',                        // Jump to latest / history pills (transcript.css)
  'pill-hover': '#363736',
  'pill-press': '#414241',
  'neck': '#272827',                        // sidechat pane neck (sidechat.css)
  'moon': '#3a3b3a',                        // sidechat moon disc (sidechat.css)
  'crash': 'rgba(36, 37, 39, 0.94)',        // crash notice (crashReports.css)
  'crash-sheet': '#242527',
  'crash-well': '#1d1e20',
  'tip': '#20232a',                         // directive tooltip (directives.css)
  'mp': 'rgba(40, 41, 40, 0.9)',            // island menu (composer.css .oc-mp)
  'plate': 'rgba(70, 72, 70, 0.72)',        // sub-agent plates (constellation.css)
  'glove': 'rgb(50, 52, 50)',               // ... their glove (constellation.css)
  'bead': 'rgba(70, 72, 70, 0.88)',         // orb detail beads and notes (orbdetail.css)
  'bead-hover': 'rgba(86, 88, 86, 0.92)',
  'chip': 'rgba(74, 76, 74, 1)',            // orb detail chip (orbdetail.css)
  'od-side': '#232423',                     // orb detail art (orbdetail.css)
  'od-side-2': '#303130',
  'od-gs': '#353735',
  // S3002-09t: what the 7th sprint's design lanes added after 7043d76.
  'li-solid': '#141517',                    // long index: the scrim without blur, the status pill (longIndex.css)
  'li-carried': '#323534',                  // long index: a chip being carried (longIndex.css)
  // S0101-09t: Drawer r2's orbit band (band.css), always in the editing scene's dark look.
  'band-hot': 'rgba(40, 44, 48, 0.96)',     // the Kuiper belt label while dragged / hovered
  'band-carried': 'rgba(44, 46, 46, 0.96)', // a name tag being carried
  'band-carry': 'rgba(40, 42, 42, 0.94)',   // the carry pill
  // S0101-09t (director 12-01): the action button's glass follows the theme like the other islands and menus.
  'll': 'rgba(32, 38, 42, 0.8)',            // its right-click menu (usage block included) and its island (ll.css)
  'll-hint': 'rgba(32, 38, 42, 0.78)',      // its hover hint (ll.css)
};

const parse = (c: string): [number, number, number, number] => {
  if (c.startsWith('#')) return [...rgbOf(c), 1];
  const n = c.match(/\d*\.?\d+/g)!.map(Number);
  return [n[0], n[1], n[2], n[3] ?? 1];
};

/** One shipped surface in another look. */
function surface(L: Look, def: string): string {
  const [r, g, b, a] = parse(def);
  const k = ((r + g + b) / 3 - 30) / 225;
  const alpha = a < 1 && L.clear ? +(a * CLEAR_RATIO).toFixed(3) : a;
  // Darker than the shipped ground (a sink, e.g. #141517): the theme's ground taken as far toward black.
  if (L.dark && k < 0) return hexA(mixHex(L.bg, '#000000', (30 - (r + g + b) / 3) / 30), alpha);
  if (L.dark) return hexA(mixHex(L.bg, L.fg, k), alpha);
  // Light first pass (board: the island lifts --canvas 70% to white): translucent glass is near-white; opaque
  // greys become a light grey a little darker than the ground.
  if (a < 1) return hexA(mixHex(L.bg, '#ffffff', 0.7), alpha);
  return mixHex(L.bg, L.fg, Math.min(0.12, Math.max(0.02, k * 0.6)));
}

/** Properties that are only set when the look moves away from the default. */
export const OVERRIDE_ONLY = [
  '--oc-accent-hover', '--oc-accent-press', '--oc-accent-alt', '--oc-link', '--oc-accent-soft', '--oc-accent-soft-rgb',
  '--oc-nm-accent', '--oc-accent-alt-rgb', '--oc-scrim-rgb',
] as const;

export function themeVars(input: LookInput): { vars: Record<string, string | null>; look: Look } {
  const L = canopyLook(input);
  const og = organicLook(L);
  const side = sideMaterial(L);
  const vars: Record<string, string | null> = {};

  // Canopy tokens, for the settings window and Canopy-built pickers (`.ocs-page`, picker.css read them).
  for (const [k, v] of Object.entries(L.v)) vars[`--cn-${k}`] = v;
  vars['--cn-side-fill'] = side.fill;
  vars['--cn-side-line'] = side.line;
  // Over Electron's own sidebar vibrancy (macOS settings window): the shipped rgba(32,34,33,.72), carried to the
  // theme the same way (the ground lifted 1% toward the text), Clear at CLEAR_RATIO; light lets the light vibrancy
  // show through a half-white veil.
  vars['--cn-side-fill-native'] = L.isDefault ? 'rgba(32,34,33,0.72)'
    : L.dark ? hexA(mixHex(L.bg, L.fg, 0.01), L.clear ? 0.48 : 0.72)
    : hexA(mixHex(L.bg, '#ffffff', 0.5), L.clear ? 0.33 : 0.5);

  // The Organic stage and Normie (organicLook: board 8's mapping).
  vars['--oc-ink-rgb'] = channels(L.fg);
  vars['--oc-ink-ch'] = rgbOf(L.fg).join(' ');
  vars['--oc-bg'] = og.canvas;
  vars['--oc-wash-tr'] = og.washTR;
  vars['--oc-wash-bl'] = og.washBL;
  vars['--oc-accent'] = og.accent;
  vars['--oc-accent-rgb'] = channels(og.accent);
  vars['--oc-on-accent'] = og.onAccent;
  vars['--oc-ok'] = og.ok;
  vars['--oc-glass-island'] = og.island;
  vars['--oc-island-edge'] = og.islandEdge;
  vars['--oc-island-depth'] = og.islandDepth;
  vars['--oc-glass-field'] = og.field;
  vars['--oc-field-edge'] = og.fieldEdge;
  vars['--oc-glass-side'] = side.fill;
  vars['--oc-star'] = og.star;
  vars['--oc-star-tint'] = og.starTint;
  // Black veils (transcript panels and wells): full strength on a dark ground, a quarter on a light one.
  vars['--oc-shade-rgb'] = L.dark ? '0, 0, 0' : channels(L.fg);
  vars['--oc-shade-k'] = L.dark ? '1' : '0.25';
  // Override tokens (CSS: `var(--oc-glass-<role>, <shipped literal>)`), unset in the default look.
  for (const [name, def] of Object.entries(SURFACES)) {
    vars[`--oc-glass-${name}`] = L.isDefault ? null : surface(L, def);
  }

  // Override tokens: unset by default, so the shipped near-variants keep their literal values.
  for (const k of OVERRIDE_ONLY) vars[k] = null;
  // The long index's scrim (shipped rgb 8, 8, 10 under .74-.86, ~71% of the way from the ground to black): a theme
  // takes its own ground that far toward black; light veils the page in its ground lifted toward white, so the
  // index reads in the theme's ink either way.
  if (L.custom || !L.dark) {
    vars['--oc-scrim-rgb'] = channels(L.dark ? mixHex(L.bg, '#000000', 0.71) : mixHex(L.bg, '#ffffff', 0.6));
  }
  if (!L.accentIsDefault || !L.dark) {
    const a = og.accent;
    vars['--oc-accent-hover'] = mixHex(a, '#ffffff', 0.1);
    vars['--oc-accent-press'] = mixHex(a, '#000000', 0.12);
    // Shipped near-accents (#3b78f6 Drawer switch, rgb(51,120,245) action button, #6a95ff meter start).
    vars['--oc-accent-alt'] = a;
    vars['--oc-accent-alt-rgb'] = channels(a);
    // Links and the soft accent family (#7db4ff, rgba(127,176,255,a), #9cc0ff): the accent lifted toward the text.
    const soft = L.dark ? mixHex(a, '#ffffff', 0.4) : mixHex(a, L.fg, 0.15);
    vars['--oc-link'] = soft;
    vars['--oc-accent-soft'] = soft;
    vars['--oc-accent-soft-rgb'] = channels(soft);
    vars['--oc-nm-accent'] = a;
  }
  // The default look writes nothing: base.css (and settings.css's fallbacks) already hold these exact values, so
  // the shipped page keeps an empty <html> style and pays no extra style work (S3002-09a: R3-09's flight copies are
  // frame-count sensitive).
  if (L.isDefault && L.accentIsDefault) for (const k of Object.keys(vars)) vars[k] = null;
  return { vars, look: L };
}

/** Canopy's code plate for a theme ground (Prototype.dc.html isCode bg: mix(bg, #000, .18)). */
export const codeBgFor = (bg: string) => mixHex(bg, '#000000', 0.18);
export { hexA };

/** Drawer r2 editing mode's space (S0101-09t; board drawer-261130 Main.dc.html THEMES, "board 8's organicLook(), dark
 *  samples"): the theme's dark Organic look, its canvas pulled 40% toward black for the space, the two glows faintly
 *  over it (.06 / .05), the editing hatch in the first glow at .16, stars in the theme's text lifted 40% toward white
 *  and the tinted fifth in its accent lifted 45%. Editing is a space scene, so a light theme takes its dark variant. */
export function darkSpace(input: Omit<LookInput, 'mode'>) {
  let L = canopyLook({ ...input, mode: 'dark' });
  // W6-44: a light custom ground picked for Dark gives a light look; the space scene stays the theme's dark one.
  if (!L.dark) L = canopyLook({ ...input, mode: 'dark', customBg: undefined, customFg: undefined });
  const og = organicLook(L);
  const tint = (c: string, a: number) => c.replace(/,\s*[\d.]+\)$/, `,${a})`);
  return {
    label: L.t.name, canvas: og.canvas, washTR: og.washTR, washBL: og.washBL,
    space: mixHex(L.bg, '#000000', 0.4), spaceTR: tint(og.washTR, 0.06), spaceBL: tint(og.washBL, 0.05),
    island: og.island, hatch: tint(og.washTR, 0.16),
    star: mixHex(L.fg, '#ffffff', 0.4), starTint: mixHex(L.accent, '#ffffff', 0.45),
  };
}
