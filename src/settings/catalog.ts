import type { TextSize } from '../store/slices/settings';
import { THEMES } from '../theme/canopy';
import type { Msg } from '../i18n';

/** Canopy's sidebar tiles: a white symbol on a vertical gradient. */
const G = (a: string, b: string) => `linear-gradient(180deg, ${a}, ${b})`;
const TILE = {
  gray: G('#a1a1a6', '#6c6c72'), red: G('#ff6a5f', '#e0362c'), blue: G('#4aa3ff', '#1a6ef0'),
  indigo: G('#8587ff', '#5050e0'), purple: G('#cd85ff', '#9a4fe6'), dark: G('#5a5a60', '#2c2c30'),
  brown: G('#c3a47c', '#8f7350'), green: G('#55d97a', '#25a84b'), orange: G('#ffad4a', '#f07a12'),
  teal: G('#56dcd5', '#1fa7a8'), cyan: G('#6fd0ff', '#1e9ee0'), graphite: G('#98989d', '#5e5e63'),
  leaf: G('#6bd39a', '#2b8a6a'),
};

// S0201-14: pane names, group names and subpane names are English msgids, translated where they are drawn
// (SettingsPage). The search words stay English; the page also searches the translated names.
const PANE_GROUPS = [
  { group: '', panes: [
    ['account', 'Account', 'person.crop.circle', TILE.leaf, 'plan name username email sign out delete'],
  ] },
  { group: 'Personal', panes: [
    ['general', 'General', 'gearshape.fill', TILE.gray, 'daybreak permissions access composer send messages enter return queue steer sleep files folder language'],
    ['notifications', 'Notifications', 'bell.badge.fill', TILE.red, 'pulse tide finish approval errors cloud banners sound dock'],
    ['import', 'Import', 'square.and.arrow.down', TILE.blue, 'sync claude code project mcp files'],
    ['profile', 'Profile', 'person.text.rectangle', TILE.indigo, 'activity tokens privacy share stats plugins insights'],
    ['appearance', 'Appearance', 'circle.lefthalf.filled', TILE.dark, 'dark light window themes glass background foreground accent color text size code theme font transcript reset defaults'],
    ['archived', 'Archived Chats', 'archivebox.fill', TILE.brown, 'archive filter search devices projects unarchive delete'],
    ['storage', 'Storage', 'internaldrive.fill', TILE.gray, 'device disk usage worktrees cleanup logs caches'],
    ['configuration', 'Configuration', 'slider.horizontal.3', TILE.graphite, 'config.toml approval policy sandbox web search output detail reasoning models workspace dependencies'],
    ['personalization', 'Personalization', 'sparkles', TILE.purple, 'memories custom rules permissions agents.md instructions'],
    ['shortcuts', 'Keyboard Shortcuts', 'keyboard', TILE.gray, 'keys record number shortcuts command rebinding'],
    ['usage', 'Usage & Billing', 'gauge.medium', TILE.blue, 'plan limits analytics device project model tokens'],
    ['data', 'Data Controls', 'hand.raised.fill', TILE.blue, 'privacy improve model training shared links archive delete export crash reports'],
  ] },
  { group: 'Integrations', panes: [
    ['plugins', 'Plugins', 'puzzlepiece.extension.fill', TILE.orange, 'extensions skills tools directory mcp servers'],
    ['computer', 'Computer Use', 'cursorarrow.rays', TILE.teal, 'accessibility screen recording control always allowed'],
    ['appshots', 'Appshots', 'camera.viewfinder', TILE.cyan, 'screenshot hotkey send sound'],
    ['browser', 'Browser', 'globe', TILE.blue, 'web links local urls screenshots history data site permissions'],
  ] },
  { group: 'Coding', panes: [
    ['connections', 'Connections', 'network', TILE.green, 'device pairing ssh hosts remote keep awake'],
  ] },
  { group: 'app|Pluto', panes: [
    ['organic', 'Organic', 'leaf.fill', TILE.leaf, 'brief summary tone playful plain retell dock magnify magnification '
      + 'hover zoom performance outline mode dashed switch columns conversations moving threshold smoother resize '
      + 'window chat titles names rename'],
    ['about', 'About', 'info.circle', TILE.graphite, 'version runtime electron chromium fonts planet textures credits license cc by nasa'],
  ] },
] as const;

type RootPane = (typeof PANE_GROUPS)[number]['panes'][number][0];
export const SUBPANES = {
  'storage/cleanup': { parent: 'storage', name: 'Clean Up Old Chats' },
  'storage/worktrees': { parent: 'storage', name: 'Worktrees' },
  'personalization/rules': { parent: 'personalization', name: 'Custom Rules' },
  'personalization/agents': { parent: 'personalization', name: 'AGENTS.md' },
} as const satisfies Record<string, { parent: RootPane; name: string }>;
export type Subpane = keyof typeof SUBPANES;
export type PaneId = RootPane | Subpane;

export const PANES = PANE_GROUPS.flatMap(({ group, panes }) =>
  panes.map(([id, name, symbol, tile, search]) => ({ id, name, group, symbol, tile, search })));

export const isSubpane = (id: PaneId): id is Subpane => Object.hasOwn(SUBPANES, id);
export const rootPane = (id: PaneId): RootPane => isSubpane(id) ? SUBPANES[id].parent : id;
export const paneInfo = (id: PaneId) => PANES.find(p => p.id === rootPane(id)) ?? PANES[1];
export const paneTitle = (id: PaneId) => isSubpane(id) ? SUBPANES[id].name : paneInfo(id).name;
export const isPane = (id: unknown): id is PaneId =>
  typeof id === 'string' && (PANES.some(p => p.id === id) || Object.hasOwn(SUBPANES, id));

/** Conversation text (transcript and brief), px. Default = native Codex's 14/26 transcript body (shots 02 / 03, board
 *  Main .p; S0102-D1) and the board's 20/26 lyrics. `lh` is the line the transcript body draws at each size (the
 *  Settings sample shows exactly that body); it was 21 / 23 / 24 / 26 / 29 before the transcript went native (+3). */
export const TEXT_SIZES: { id: TextSize; label: Msg; body: number; lh: number; brief: number; briefLh: number }[] = [
  { id: 'small', label: 'textSize|Smaller', body: 13, lh: 24, brief: 18, briefLh: 24 },
  { id: 'default', label: 'Default', body: 14, lh: 26, brief: 20, briefLh: 26 },
  { id: 'large', label: 'textSize|Large', body: 15, lh: 27, brief: 22, briefLh: 28 },
  { id: 'larger', label: 'textSize|Larger', body: 16, lh: 29, brief: 24, briefLh: 30 },
  { id: 'largest', label: 'textSize|Largest', body: 18, lh: 32, brief: 27, briefLh: 34 },
];

export const CODE_SIZES = [9, 10, 11, 12, 12.5, 13, 14, 15, 16, 17, 18];

/** The system entry's label is translated where it is drawn (AppearancePane); the rest are font names. */
export const CODE_FONTS = [
  { id: 'system', label: 'System Monospace', css: null },
  { id: 'sf', label: 'SF Mono', css: '"SF Mono", var(--oc-mono)' },
  { id: 'menlo', label: 'Menlo', css: 'Menlo, var(--oc-mono)' },
  { id: 'monaco', label: 'Monaco', css: 'Monaco, var(--oc-mono)' },
  { id: 'courier', label: 'Courier New', css: '"Courier New", var(--oc-mono)' },
] as const;

export interface CodeTheme {
  id: string; name: string;
  /** null = the transcript's own translucent panel over the canvas. */
  bg: string | null; fg: string;
  keyword: string; type: string; string: string; number: string; comment: string; fn: string;
}

// Canopy's dark window/code palette. Codex preserves the WebUI's existing transcript defaults.
const theme = (id: string, name: string, bg: string, fg: string, accent: string, keyword: string,
  type: string, string: string, comment: string, fn: string): CodeTheme =>
  ({ id, name, bg, fg, keyword, type, string, number: accent, comment, fn });

/** Canopy's 29 window themes (src/theme/canopy.ts THEMES, the board's copy of Canopy's table) as code themes. */
export const CANOPY_THEMES: CodeTheme[] = THEMES.map(t =>
  theme(t.id, t.name, t.bg, t.fg, t.accent, t.kw, t.ty, t.str, t.com, t.fn));
export const CODE_THEMES: CodeTheme[] = [
  { ...CANOPY_THEMES[0], id: 'match', name: 'Match Window' },
  { id: 'codex', name: 'Codex', bg: null, fg: '#d4d4d4',
    keyword: '#ff7b72', type: '#ffa657', string: '#a5d6ff', number: '#79c0ff', comment: '#7f8a96', fn: '#d2a8ff' },
  ...CANOPY_THEMES,
];

export const codeTheme = (id: string) => CODE_THEMES.find(t => t.id === id) ?? CODE_THEMES[1];
