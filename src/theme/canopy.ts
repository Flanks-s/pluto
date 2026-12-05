
/** A window theme: id, name, group, ground, text, accent and the code colours (each theme's dark variant). */
export interface WindowTheme {
  id: string; name: string; group: 'Organic' | 'Codex';
  bg: string; fg: string; accent: string; kw: string; ty: string; str: string; com: string; fn: string;
}

const T = (id: string, name: string, group: WindowTheme['group'], bg: string, fg: string, accent: string, kw: string,
  ty: string, str: string, com: string, fn: string): WindowTheme => ({ id, name, group, bg, fg, accent, kw, ty, str, com, fn });

/** Canopy Prototype.dc.html THEMES (29), in Canopy's order. */
export const THEMES: WindowTheme[] = [
  T('canopy', 'Canopy', 'Organic', '#1e1e1e', '#ffffff', '#3478f6', '#ff7ab2', '#6bdfff', '#fc8a6d', '#7f8c98', '#a6e3a1'),
  T('chatgpt', 'ChatGPT', 'Organic', '#212121', '#ececec', '#339cff', '#ff7b72', '#79c0ff', '#a5d6ff', '#8b949e', '#d2a8ff'),
  T('absolutely', 'Absolutely', 'Codex', '#2b2a27', '#f5f2ea', '#d97757', '#e58f6b', '#e0b36a', '#b8c98a', '#8a857a', '#9fb7d9'),
  T('ayu', 'Ayu', 'Codex', '#0b0e14', '#bfbdb6', '#e6b450', '#ff8f40', '#59c2ff', '#aad94c', '#5c6773', '#ffb454'),
  T('catppuccin', 'Catppuccin', 'Codex', '#1e1e2e', '#cdd6f4', '#cba6f7', '#cba6f7', '#f9e2af', '#a6e3a1', '#6c7086', '#89b4fa'),
  T('dracula', 'Dracula', 'Codex', '#282a36', '#f8f8f2', '#ff79c6', '#ff79c6', '#8be9fd', '#f1fa8c', '#6272a4', '#50fa7b'),
  T('everforest', 'Everforest', 'Codex', '#2d353b', '#d3c6aa', '#a7c080', '#e67e80', '#83c092', '#a7c080', '#859289', '#dbbc7f'),
  T('github', 'GitHub', 'Codex', '#0d1117', '#e6edf3', '#2f81f7', '#ff7b72', '#ffa657', '#a5d6ff', '#8b949e', '#d2a8ff'),
  T('gruvbox', 'Gruvbox', 'Codex', '#282828', '#ebdbb2', '#83a598', '#fb4934', '#fabd2f', '#b8bb26', '#928374', '#8ec07c'),
  T('linear', 'Linear', 'Codex', '#16171d', '#e2e3e9', '#5e6ad2', '#9ba3f7', '#4cb782', '#f2c94c', '#6b6f80', '#b4b8f5'),
  T('lobster', 'Lobster', 'Codex', '#1f1b1b', '#f2e8e6', '#ef4444', '#ff6b6b', '#ffb37a', '#f6d38b', '#8b7a77', '#ff9e9e'),
  T('material', 'Material', 'Codex', '#263238', '#eeffff', '#80cbc4', '#c792ea', '#ffcb6b', '#c3e88d', '#546e7a', '#82aaff'),
  T('matrix', 'Matrix', 'Codex', '#030a05', '#a8f5bb', '#22e35a', '#22e35a', '#7dffa0', '#d2ffdd', '#2f7a46', '#5cff8a'),
  T('monokai', 'Monokai', 'Codex', '#272822', '#f8f8f2', '#a6e22e', '#f92672', '#66d9ef', '#e6db74', '#75715e', '#a6e22e'),
  T('nightowl', 'Night Owl', 'Codex', '#011627', '#d6deeb', '#82aaff', '#c792ea', '#ffcb8b', '#ecc48d', '#637777', '#82aaff'),
  T('nord', 'Nord', 'Codex', '#2e3440', '#d8dee9', '#88c0d0', '#81a1c1', '#8fbcbb', '#a3be8c', '#616e88', '#88c0d0'),
  T('notion', 'Notion', 'Codex', '#191919', '#e3e2e0', '#2383e2', '#e0796c', '#79b8e7', '#c6a96a', '#7d7c78', '#9a8fe0'),
  T('og', 'OG', 'Codex', '#171d1b', '#ececf1', '#10a37f', '#19c37d', '#7fd8c4', '#e6c07b', '#6b7a76', '#8fd4ff'),
  T('one', 'One', 'Codex', '#282c34', '#abb2bf', '#61afef', '#c678dd', '#e5c07b', '#98c379', '#5c6370', '#61afef'),
  T('oscurange', 'Oscurange', 'Codex', '#0e0d10', '#e6e1dc', '#f9b98c', '#f9b98c', '#ffd7a8', '#b5cea8', '#6f6a66', '#f6a27a'),
  T('raycast', 'Raycast', 'Codex', '#1a1a1a', '#e8e8e8', '#ff6363', '#ff6363', '#ffc531', '#59d499', '#7a7a7a', '#56c2ff'),
  T('rosepine', 'Rose Pine', 'Codex', '#191724', '#e0def4', '#ebbcba', '#31748f', '#9ccfd8', '#f6c177', '#6e6a86', '#ebbcba'),
  T('sentry', 'Sentry', 'Codex', '#1d1127', '#ebe6ef', '#7553ff', '#a68cff', '#ff70bc', '#f8d77a', '#7f6e8c', '#6fd3ff'),
  T('solarized', 'Solarized', 'Codex', '#002b36', '#93a1a1', '#cb4b16', '#859900', '#268bd2', '#2aa198', '#586e75', '#b58900'),
  T('temple', 'Temple', 'Codex', '#030f0b', '#d7e8de', '#d6f22b', '#d6f22b', '#6fe3c2', '#f1d48a', '#567a6c', '#9bf0a8'),
  T('tokyonight', 'Tokyo Night', 'Codex', '#1a1b26', '#c0caf5', '#7aa2f7', '#bb9af7', '#2ac3de', '#9ece6a', '#565f89', '#7aa2f7'),
  T('vercel', 'Vercel', 'Codex', '#000000', '#ededed', '#0a72ef', '#ff4d8d', '#52a8ff', '#62c073', '#7a7a7a', '#c472fb'),
  T('vscodeplus', 'VS Code Plus', 'Codex', '#1e1e1e', '#d4d4d4', '#0078d4', '#569cd6', '#4ec9b0', '#ce9178', '#6a9955', '#dcdcaa'),
  T('xcode', 'Xcode', 'Codex', '#1f1f24', '#f2f2f5', '#0a84ff', '#fc5fa3', '#5dd8ff', '#fc6a5d', '#6c7986', '#67b7a4'),
];
export const themeOf = (id: string) => THEMES.find(t => t.id === id) ?? THEMES[0];

export type AccentId = 'multi' | 'blue' | 'purple' | 'pink' | 'red' | 'orange' | 'yellow' | 'green' | 'graphite'
  | 'custom';
/** Canopy's accent dots. Multicolor = the theme's own accent. */
export const ACCENTS: { id: AccentId; name: string; color: string }[] = [
  { id: 'multi', name: 'Multicolor', color: '#3478f6' },
  { id: 'blue', name: 'Blue', color: '#0a84ff' }, { id: 'purple', name: 'Purple', color: '#bf5af2' },
  { id: 'pink', name: 'Pink', color: '#ff375f' }, { id: 'red', name: 'Red', color: '#ff453a' },
  { id: 'orange', name: 'Orange', color: '#ff9f0a' }, { id: 'yellow', name: 'Yellow', color: '#ffd60a' },
  { id: 'green', name: 'Green', color: '#30d158' }, { id: 'graphite', name: 'Graphite', color: '#8e8e93' },
];
export const accentOf = (id: string) => ACCENTS.find(a => a.id === id) ?? ACCENTS[0];

// ---- colour helpers (the board's rgbOf / mixHex / lum / hexA) ----
export const rgbOf = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const mixHex = (a: string, b: string, t: number) => {
  const x = rgbOf(a), y = rgbOf(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
export const lum = (h: string) => {
  const c = rgbOf(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const hexA = (hex: string, a: number) => {
  const [r, g, b] = rgbOf(hex);
  return `rgba(${r},${g},${b},${a})`;
};
export const channels = (hex: string) => rgbOf(hex).join(', ');

// ---- W6-44: colour picker maths (Canopy Prototype.dc.html hsvOf / hexOfHsv) and the readability guard ----
export const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);
export const hsvOf = (hex: string): [number, number, number] => {
  const [r, g, b] = rgbOf(hex).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((h * 60) + 360) % 360, mx ? d / mx : 0, mx];
};
export const hexOfHsv = (h: number, sat: number, v: number) => {
  const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * sat * Math.max(0, Math.min(k, 4 - k, 1)); };
  return '#' + [f(5), f(3), f(1)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
};
/** WCAG 2 contrast ratio of two opaque colours (1 to 21). */
export const contrast = (a: string, b: string) => {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** Body text needs 4.5:1 (WCAG 2 AA, 1.4.3); W6-44's ink is held there (director + OC Design 12-01). */
export const MIN_TEXT_CONTRAST = 4.5;
/** Non-text marks need 3:1 (WCAG 2 AA, 1.4.11): below it the accent row says so (director 12-01). */
export const MIN_MARK_CONTRAST = 3;
/** The ink nearest `fg` that reads on `bg`: `fg` moved toward white or black (whichever reads better on `bg`) just
 *  far enough to reach `min`, or all the way when even that end cannot (a mid-grey ground). */
export function readableInk(fg: string, bg: string, min = MIN_TEXT_CONTRAST): string {
  if (contrast(fg, bg) >= min) return fg;
  const end = contrast('#ffffff', bg) >= contrast('#000000', bg) ? '#ffffff' : '#000000';
  if (contrast(end, bg) < min) return end;
  let lo = 0, hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (contrast(mixHex(fg, end, mid), bg) >= min) hi = mid; else lo = mid;
  }
  return mixHex(fg, end, hi);
}

/** Canopy tokens (tokens.css), the ones the WebUI reads. Light first, as tokens.css. */
export const TOKENS: Record<'light' | 'dark', Record<string, string>> = {
  light: {
    'canvas': '#ffffff', 'moss': '#3f9a5c', 'teal': '#2c8c9c', 'canvas-tint-moss': 'rgba(63,154,92,0.10)',
    'canvas-tint-teal': 'rgba(44,140,156,0.08)', 'label': 'rgba(0,0,0,0.85)', 'label-secondary': 'rgba(0,0,0,0.50)',
    'label-tertiary': 'rgba(0,0,0,0.26)', 'placeholder': 'rgba(0,0,0,0.25)', 'fill-tertiary': 'rgba(0,0,0,0.06)',
    'separator': 'rgba(0,0,0,0.10)', 'control-fill': 'rgba(0,0,0,0.07)', 'control-hover': 'rgba(0,0,0,0.06)',
    'search-field': 'rgba(0,0,0,0.05)', 'slider-track': 'rgba(0,0,0,0.10)', 'slider-tick': 'rgba(0,0,0,0.28)',
    'slider-knob': '#ffffff', 'selection': '#dcdcdc', 'accent': '#3478f6', 'on-accent': '#ffffff',
    'accent-bubble': 'rgba(52,120,246,0.12)', 'focus-ring': 'rgba(52,120,246,0.50)', 'status-green': '#22bd4b',
    'status-orange': '#f18322', 'glass': 'rgba(249,250,250,0.85)', 'glass-sidebar': 'rgba(246,249,249,0.88)',
    'glass-control': 'rgba(255,255,255,0.60)', 'glass-popover': 'rgba(250,251,251,0.93)', 'form-section': 'rgba(0,0,0,0.035)',
    'seg-selected': '#ffffff', 'tile-fg': '#ffffff', 'speed-fast': '#e6a700',
    'ultra-1': '#7c5cf0', 'ultra-2': '#d9409f', 'ultra-3': '#f59a2e', 'ultra-glow': 'rgba(217,64,159,0.40)',
    'rim-glass': 'inset 0 0 0 1px rgba(255,255,255,0.90)', 'shadow-glass': '0 0 1px rgba(0,0,0,0.12), 0 4px 22px rgba(0,0,0,0.10)',
    'shadow-popover': '0 0 0 0.5px rgba(0,0,0,0.12), 0 10px 32px rgba(0,0,0,0.16)',
  },
  dark: {
    'canvas': '#1e1e1e', 'moss': '#57c27a', 'teal': '#3bafc2', 'canvas-tint-moss': 'rgba(87,194,122,0.13)',
    'canvas-tint-teal': 'rgba(59,175,194,0.10)', 'label': 'rgba(255,255,255,0.85)', 'label-secondary': 'rgba(255,255,255,0.55)',
    'label-tertiary': 'rgba(255,255,255,0.25)', 'placeholder': 'rgba(255,255,255,0.25)', 'fill-tertiary': 'rgba(255,255,255,0.08)',
    'separator': 'rgba(255,255,255,0.10)', 'control-fill': 'rgba(255,255,255,0.10)', 'control-hover': 'rgba(255,255,255,0.09)',
    'search-field': 'rgba(255,255,255,0.07)', 'slider-track': 'rgba(255,255,255,0.16)', 'slider-tick': 'rgba(255,255,255,0.35)',
    'slider-knob': '#e6e6e6', 'selection': '#464646', 'accent': '#3478f6', 'on-accent': '#ffffff',
    'accent-bubble': 'rgba(52,120,246,0.20)', 'focus-ring': 'rgba(52,120,246,0.60)', 'status-green': '#4ae672',
    'status-orange': '#f18322', 'glass': 'rgba(32,33,32,0.86)', 'glass-sidebar': 'rgba(27,31,32,0.88)',
    'glass-control': 'rgba(27,30,28,0.60)', 'glass-popover': 'rgba(40,41,40,0.93)', 'form-section': 'rgba(255,255,255,0.05)',
    'seg-selected': 'rgba(255,255,255,0.17)', 'tile-fg': '#ffffff', 'speed-fast': '#ffd60a',
    'ultra-1': '#8b5cf6', 'ultra-2': '#e152c4', 'ultra-3': '#ffb35c', 'ultra-glow': 'rgba(236,92,196,0.55)',
    'rim-glass': 'inset 0 0 0 1px rgba(255,255,255,0.10)', 'shadow-glass': '0 0 1px rgba(0,0,0,0.40), 0 6px 18px rgba(0,0,0,0.22)',
    'shadow-popover': '0 0 0 0.5px rgba(0,0,0,0.60), 0 10px 32px rgba(0,0,0,0.40)',
  },
};

export type Mode = 'light' | 'dark';
export type Glass = 'clear' | 'tinted';
export interface LookInput {
  theme: string; mode: Mode; glass: Glass; accent: string;
  /** W6-44: the user's Background / Foreground per mode ('' or missing = the theme's) and the Custom accent. */
  customBg?: { dark: string; light: string }; customFg?: { dark: string; light: string }; customAccent?: string;
}
export interface Look {
  v: Record<string, string>; t: WindowTheme; dark: boolean; clear: boolean; custom: boolean;
  bg: string; fg: string; accent: string; hue2: string;
  /** W6-44: the theme's own ground in this mode and its ink for this look's tone (what a well shows when nothing
   *  custom is set). `dark` is the tone: the mode, unless a custom ground is the other way round. */
  themeBg: string; themeFg: string;
  /** W6-44: the ink asked for (custom or the theme's) before the readability guard; `fg` is what is used. */
  fgWanted: string;
  /** W6-44: the guard moved the ink (the pair was under MIN_TEXT_CONTRAST). */
  fgAdjusted: boolean;
  /** Canopy + Dark + Tinted: the confirmed default, left exactly as shipped (the accent may still differ). */
  isDefault: boolean;
  /** The accent is Canopy's own #3478f6 (Canopy + Multicolor). */
  accentIsDefault: boolean;
}

/**
 * A port of Canopy's themeStyle() (board canopyLook). Dark is Canopy's themeStyle() line for line. Light is the
 * board's first pass: Canopy only has light values for its own theme (tokens.css light); for the other themes the
 * light ground is white tinted 4% to the theme's accent, the ink is the theme's dark ground (every rgba(0,0,0,a)
 * light token becomes that ink at the same alpha), the two glows are the accent and the theme's second colour at
 * Canopy's light glow alphas (.10 / .08), and pale accents are darkened 30%.
 */
export function canopyLook(st: LookInput): Look {
  const t = themeOf(st.theme);
  const ac = st.accent === 'custom' ? { id: 'custom', color: '' } : accentOf(st.accent);
  const themed = t.id !== 'canopy', clear = st.glass === 'clear';
  const themeBg = st.mode === 'dark' ? t.bg : (themed ? mixHex('#ffffff', t.accent, 0.04) : '#ffffff');
  // W6-44: a custom Background / Foreground replaces the theme's in this mode, and like Canopy's themeStyle()
  // (`custom = t.id !== 'canopy' || HEX.test(lk.bg) || HEX.test(lk.fg)`) the palette is then derived from the pair.
  const cBg = st.customBg?.[st.mode], cFg = st.customFg?.[st.mode];
  const custom = themed || isHex(cBg) || isHex(cFg);
  const bg = isHex(cBg) ? cBg.toLowerCase() : themeBg;
  // A custom ground sets the look's tone: a dark ground picked in Light takes the dark recipe (the light one would lay
  // near-white glass under the ink that reads on that ground), a light ground picked in Dark the light one.
  const dark = isHex(cBg) ? contrast('#ffffff', bg) >= contrast('#000000', bg) : st.mode === 'dark';
  const base = dark ? TOKENS.dark : TOKENS.light;
  const v: Record<string, string> = { ...base };
  const themeFg = dark ? t.fg : (themed ? t.bg : '#000000');
  const fgWanted = isHex(cFg) ? cFg.toLowerCase() : themeFg;
  // Never unreadable text (W6-44): a pair under 4.5:1 takes the nearest ink that reads; the pane says so.
  const fg = isHex(cBg) || isHex(cFg) ? readableInk(fgWanted, bg) : fgWanted;
  let accent = ac.id === 'multi' ? t.accent : ac.id === 'custom'
    ? (isHex(st.customAccent) ? st.customAccent.toLowerCase() : t.accent) : ac.color;
  if (!dark && lum(accent) > 0.45) accent = mixHex(accent, fg, 0.3);
  const onAccent = lum(accent) > 0.5 ? 'rgba(0,0,0,0.85)' : '#ffffff';
  if (accent !== base.accent) {
    v.accent = accent; v['on-accent'] = onAccent;
    v['focus-ring'] = hexA(accent, dark ? 0.6 : 0.5); v['accent-bubble'] = hexA(accent, dark ? 0.2 : 0.12);
  }
  if (custom && dark) {
    const lift = (x: number) => mixHex(bg, fg, x);
    v.canvas = bg; v['canvas-tint-moss'] = hexA(accent, 0.15); v['canvas-tint-teal'] = hexA(t.ty, 0.11);
    v.label = hexA(fg, 0.9); v['label-secondary'] = hexA(fg, 0.58); v['label-tertiary'] = hexA(fg, 0.28); v.placeholder = hexA(fg, 0.3);
    v['fill-tertiary'] = hexA(fg, 0.08); v.separator = hexA(fg, 0.1); v['control-fill'] = hexA(fg, 0.1); v['control-hover'] = hexA(fg, 0.09);
    v['search-field'] = hexA(fg, 0.07); v['slider-track'] = hexA(fg, 0.16); v['slider-tick'] = hexA(fg, 0.35); v['seg-selected'] = hexA(fg, 0.17);
    v['form-section'] = hexA(fg, 0.05); v.selection = lift(0.2);
    v['rim-glass'] = 'inset 0 0 0 1px ' + hexA(fg, clear ? 0.16 : 0.1);
  }
  if (custom && !dark) {
    for (const k of Object.keys(base)) {
      const m = /^rgba\(0,0,0,([0-9.]+)\)$/.exec(base[k]);
      if (m) v[k] = hexA(fg, +m[1]);
    }
    v.canvas = bg; v['canvas-tint-moss'] = hexA(t.accent, 0.10); v['canvas-tint-teal'] = hexA(t.ty, 0.08);
    v.selection = mixHex(bg, fg, 0.14);
  }
  if (custom || clear) {
    const g = (x: number, a: number) => hexA(mixHex(bg, fg, x), a);
    if (dark) {
      if (clear) { v.glass = g(0.04, 0.58); v['glass-sidebar'] = g(0.03, 0.6); v['glass-control'] = g(0.04, 0.38); v['glass-popover'] = g(0.08, 0.82); }
      else { v.glass = g(0.04, 0.88); v['glass-sidebar'] = g(0.03, 0.9); v['glass-control'] = g(0.04, 0.62); v['glass-popover'] = g(0.08, 0.94); }
    } else if (clear) {
      v.glass = g(0.02, 0.58); v['glass-sidebar'] = g(0.035, 0.6); v['glass-control'] = hexA('#ffffff', 0.38); v['glass-popover'] = g(0.02, 0.82);
    } else {
      v.glass = g(0.02, 0.85); v['glass-sidebar'] = g(0.035, 0.88); v['glass-control'] = hexA('#ffffff', 0.6); v['glass-popover'] = g(0.02, 0.93);
    }
  }
  return {
    v, t, dark, clear, custom, bg, fg, accent, hue2: custom ? t.ty : base.teal, themeBg, themeFg, fgWanted,
    fgAdjusted: fg !== fgWanted, isDefault: !custom && dark && !clear, accentIsDefault: accent === TOKENS.dark.accent,
  };
}

/** Clear glass lets more through: Canopy's clear-to-tinted ratio (.58 / .88, the board's island .48 / .72). */
export const CLEAR_RATIO = 2 / 3;

/** The board's organicLook(): one function from a Canopy look to the Organic stage colours. Planet textures are not
 *  in it: identity, not theme. Canopy + Dark + Tinted gives exactly the shipped Organic values. */
export function organicLook(L: Look) {
  const { v, fg, dark } = L;
  return {
    canvas: v.canvas,                         // --canvas: the stage ground (shipped --oc-bg #1e1e1e)
    washTR: v['canvas-tint-moss'],            // --canvas-tint-moss: glow from the top right
    washBL: v['canvas-tint-teal'],            // --canvas-tint-teal: glow from the bottom left
    island: L.isDefault ? 'rgba(58,60,58,0.72)'
      : dark ? hexA(mixHex(L.bg, fg, 0.125), L.clear ? 0.48 : 0.72)
      : hexA(mixHex(L.bg, '#ffffff', 0.7), L.clear ? 0.48 : 0.72),
    islandEdge: dark ? `inset 0 0 0 0.5px ${hexA(fg, 0.26)}, inset 0 1px 1px ${hexA(fg, 0.16)}`
      : `inset 0 0 0 0.5px rgba(255,255,255,0.9), 0 0 0 0.5px ${hexA(fg, 0.1)}`,
    islandDepth: dark ? '0 8px 22px rgba(0,0,0,0.32)' : v['shadow-glass'],
    field: v.glass,                           // --glass: reply fields, Peek (shipped rgba(32,33,32,.86) = Canopy dark --glass)
    fieldEdge: dark ? `inset 0 0 0 1px ${hexA(fg, 0.08)}` : `${v['rim-glass']}, ${v['shadow-glass']}`,
    accent: v.accent,
    onAccent: v['on-accent'],
    ok: v['status-green'],                    // a status colour: follows Light / Dark, not the theme
    star: hexA(fg, dark ? 0.7 : 0.35),        // Drawer starfield points (sprint 26120101)
    starTint: hexA(L.hue2, dark ? 0.8 : 0.55),
  };
}

/** The settings window's sidebar (board renderVals). Dark: the shipped rgba(46,47,46,.82) is the ground lifted 7.1%
 *  toward the text, so other themes take mix(ground, text, .071) at .82 (Clear .55); the default keeps the shipped
 *  number exactly. Light (first pass): Canopy's own --glass-sidebar. Divider: text at the shipped .07 (dark),
 *  --separator (light). */
export function sideMaterial(L: Look) {
  const fill = L.dark
    ? (L.isDefault ? 'rgba(46,47,46,0.82)' : hexA(mixHex(L.bg, L.fg, 0.071), L.clear ? 0.55 : 0.82))
    : L.v['glass-sidebar'];
  const line = L.dark ? hexA(L.fg, 0.07) : L.v.separator;
  return { fill, line };
}
