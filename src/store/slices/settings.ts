// User preferences (W19 Settings). Owner: L3. Only settings that really take effect in this build live here.
// They are preferences, not app state: Reset (M-RESET) leaves them alone; they persist in localStorage and stay in
// step between the main window and the settings window (R11, BroadcastChannel below).
import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { SummaryEffort, SummaryModel, SummarySpeed } from '../../summary/options';
import { isDist } from '../../edition';

export type TextSize = 'small' | 'default' | 'large' | 'larger' | 'largest';
export type CodeFont = 'system' | 'sf' | 'menlo' | 'monaco' | 'courier';
export type FollowUp = 'queue' | 'steer';
export type BriefTone = 'playful' | 'plain';
/** Pulse / Tide: everything, only what needs the user or failed (Notice.urgent), or nothing. */
export type NotifyLevel = 'all' | 'important' | 'off';
/** General > Send messages with (S3002-09c): Return, ⌘/Ctrl+Return, or one recorded combo (`sendKeyCustom`). */
export type SendKey = 'return' | 'mod' | 'custom';
export type OpenFilesIn = 'default' | 'finder' | 'xcode' | 'terminal' | 'textedit';
/** Notifications > Notify me when: a banner, a banner with the system sound, or nothing. */
export type SystemNotify = 'banner' | 'sound' | 'off';
/** Browser > Open web links in: the browser orb, or the system's default browser. */
export type LinkTarget = 'app' | 'default';

/** Settings > Appearance (S3002-09a): Light / Dark, or follow the system (Auto). */
export type AppearanceMode = 'auto' | 'light' | 'dark';
export type GlassStyle = 'clear' | 'tinted';
/** W6-44: a colour per resolved appearance mode, '#rrggbb' or '' (= the window theme's own). */
export interface ModeColors { dark: string; light: string }
export const NO_COLORS: ModeColors = { dark: '', light: '' };
const HEX = /^#[0-9a-f]{6}$/;
/** A stored colour as '#rrggbb' (lower case), or '' when it is not one. */
export const hexOrNone = (v: unknown) => (typeof v === 'string' && HEX.test(v.toLowerCase()) ? v.toLowerCase() : '');
const modeColors = (v: unknown): ModeColors => {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<ModeColors>;
  return { dark: hexOrNone(o.dark), light: hexOrNone(o.light) };
};

export interface SettingsValues {
  // ---- S3002-09a: Appearance (board 8; Canopy's defaults: dark, canopy, tinted, multi) ----
  appearance: AppearanceMode;
  /** A Canopy window theme id (src/theme/canopy.ts THEMES). */
  windowTheme: string;
  glass: GlassStyle;
  /** An accent id (src/theme/canopy.ts ACCENTS); 'multi' = the theme's own accent, 'custom' = customAccent. */
  accent: string;
  customBg: ModeColors;
  customFg: ModeColors;
  /** W6-44: the Custom accent dot's colour, one for both modes like the other dots ('' = not chosen yet). */
  customAccent: string;
  textSize: TextSize;
  codeTheme: string;
  codeSize: number;
  codeFont: CodeFont;
  followUp: FollowUp;
  composerEfforts: string[] | null;
  appshotSound: boolean;
  appshotDestination: string | null;
  briefTone: BriefTone;
  smartSummary: boolean;
  summaryModel: SummaryModel;
  summaryEffort: SummaryEffort;
  /** W5-05: the summary job's speed tier. */
  summarySpeed: SummarySpeed;
  /** Which one-time summary-default migration this store has had (SUMMARY_DEFAULTS_VERSION). */
  summaryDefaults: number;
  summaryDailyCap: number | null;
  titleFresh: boolean;
  titleBackfill: boolean;
  /** The dist edition's welcome guide (src/shell/Welcome.tsx) was dismissed once. */
  welcomeSeen: boolean;
  notifications: NotifyLevel;
  numberShortcuts: 'off' | 'chats';
  magnifyDock: boolean;
  indexOpen: 'hover' | 'mini';
  /** Shortcut command id -> key combo ("Ctrl+N"); '' = no shortcut. Missing ids use the defaults. */
  keys: Record<string, string>;
  // ---- S3002-09c: shell-side preferences (Electron or the WebUI shell acts on them) ----
  sendKey: SendKey;
  /** The recorded send combo ("Ctrl+Enter", "Shift+Cmd+Enter"), used when sendKey is 'custom'. */
  sendKeyCustom: string;
  /** Hold the machine awake while any run is active (Electron powerSaveBlocker 'prevent-app-suspension'). */
  preventSleep: boolean;
  /** Working directory for new chats that belong to no project; '' = Core's own default. */
  projectlessDir: string;
  openFilesIn: OpenFilesIn;
  /** S0201-14: the interface language. 'system' follows the system's preferred language (src/i18n). It replaces the
   *  9th's `language: 'en'`, which never was a choice (only English worked), so an old store follows the system. */
  appLanguage: 'system' | 'en' | 'zh-Hans';
  notifyDone: SystemNotify;
  notifyApproval: SystemNotify;
  notifyError: SystemNotify;
  notifyInactiveOnly: boolean;
  dockBadge: boolean;
  dockBounce: boolean;
  browserOn: boolean;
  webLinksIn: LinkTarget;
  localUrlsIn: LinkTarget;
  showFullUrl: boolean;
  /** Connections > Keep this Mac awake: the blocker is held for as long as the app runs. */
  keepAwake: boolean;
  outlineSwitch?: boolean;
  /** N: outline mode once at least this many conversations start moving together (an integer 1-10). */
  outlineMinMoving?: number;
}

export const OUTLINE_DEFAULTS = { outlineSwitch: true, outlineMinMoving: 3, minMoving: 1, maxMoving: 10 } as const;

export function outlineMinMovingOf(v: unknown, fallback: number = OUTLINE_DEFAULTS.outlineMinMoving): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(OUTLINE_DEFAULTS.maxMoving, Math.max(OUTLINE_DEFAULTS.minMoving, Math.round(n)));
}

/** The two outline settings in effect (defaults where the user never changed them). */
export function outlineSettingsOf(s: Pick<SettingsValues, 'outlineSwitch' | 'outlineMinMoving'>) {
  return {
    on: typeof s.outlineSwitch === 'boolean' ? s.outlineSwitch : OUTLINE_DEFAULTS.outlineSwitch,
    min: outlineMinMovingOf(s.outlineMinMoving),
  };
}

const SUMMARY_DEFAULTS_VERSION = 2;

export const DEFAULT_SETTINGS: SettingsValues = {
  appearance: 'dark',
  windowTheme: 'canopy',
  glass: 'tinted',
  accent: 'multi',
  customBg: NO_COLORS,
  customFg: NO_COLORS,
  customAccent: '',
  textSize: 'default',
  codeTheme: 'codex',
  codeSize: 12.5,
  codeFont: 'system',
  // The WebUI queued from the start (L1 shows the count, U23); macOS defaults to steer. Either works here.
  followUp: 'queue',
  composerEfforts: null,
  appshotSound: false,
  appshotDestination: null,
  briefTone: 'playful',
  smartSummary: true,
  // W6-36: the user confirmed Luna Low in Fast mode for all summary jobs.
  summaryModel: 'gpt-6-luna',
  summaryEffort: 'low',
  summarySpeed: 'fast',
  summaryDefaults: SUMMARY_DEFAULTS_VERSION,
  summaryDailyCap: null,
  titleFresh: true,
  // Friends won't want Pluto renaming their existing chats; the user's own build keeps backfilling.
  titleBackfill: !isDist,
  welcomeSeen: false,
  notifications: 'all',
  // Canopy's default (Prototype.dc.html numKeys: 'chats'): ⌘1–9 select the first nine chats.
  numberShortcuts: 'chats',
  magnifyDock: false,
  indexOpen: 'hover',
  keys: {},
  // Defaults follow Canopy's settings (Prototype.dc.html general / notif); Return sends as the WebUI always did.
  sendKey: 'return',
  sendKeyCustom: '',
  preventSleep: true,
  projectlessDir: '',
  openFilesIn: 'default',
  appLanguage: 'system',
  notifyDone: 'banner',
  notifyApproval: 'sound',
  notifyError: 'banner',
  notifyInactiveOnly: true,
  dockBadge: true,
  dockBounce: false,
  browserOn: true,
  webLinksIn: 'app',
  localUrlsIn: 'app',
  showFullUrl: false,
  keepAwake: false,
};

const KEY = 'oc.settings.v1';
const LANGS = new Set(['system', 'en', 'zh-Hans']);

function migrateSummary(v: Partial<SettingsValues>): Partial<SettingsValues> {
  if ((v.summaryDefaults ?? 0) >= SUMMARY_DEFAULTS_VERSION) return v;
  const { summaryModel, summaryEffort, summarySpeed, summaryDefaults } = DEFAULT_SETTINGS;
  return { ...v, summaryModel, summaryEffort, summarySpeed, summaryDefaults };
}

function load(): SettingsValues {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, keys: {} };
    const stored = JSON.parse(raw) as Partial<SettingsValues> & { language?: unknown };
    // S0201-14: the 9th's placeholder `language: 'en'` is gone (appLanguage); drop it from the store once.
    const { language: oldLanguage, ...rest } = stored;
    const v = migrateSummary(rest);
    const next = { ...DEFAULT_SETTINGS, ...v, keys: { ...(v.keys ?? {}) }, ...appearanceColors(v) };
    if (!LANGS.has(next.appLanguage)) next.appLanguage = DEFAULT_SETTINGS.appLanguage;
    // once: the next load sees the version (and no old `language`) and leaves the choice alone
    if (v !== rest || oldLanguage !== undefined) save(next);
    return next;
  } catch {
    return { ...DEFAULT_SETTINGS, keys: {} };
  }
}

/** W6-44: the stored colours, cleaned (a hand-edited or older store never reaches the theme layer malformed). */
function appearanceColors(v: Partial<SettingsValues>) {
  const customAccent = hexOrNone(v.customAccent);
  const accent = v.accent === 'custom' && !customAccent ? 'multi' : v.accent ?? DEFAULT_SETTINGS.accent;
  return { customBg: modeColors(v.customBg), customFg: modeColors(v.customFg), customAccent, accent };
}

function save(v: SettingsValues) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode, full disk: keep in memory */ }
}

// R11: settings live in two windows (the main window and the settings window, same origin). Each window's store
// posts what its own user changed; the other applies it without posting again, so nothing echoes. A message carries
// only the changed keys, so two windows changing different settings at the same moment both keep their change.
type SyncMessage = { v: 1; patch: Partial<SettingsValues> };
const CHANNEL = 'oc.settings.v1';

function openChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try { return new BroadcastChannel(CHANNEL); } catch { return null; }
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function diff(cur: SettingsValues, next: SettingsValues): Partial<SettingsValues> {
  const patch: Partial<SettingsValues> = {};
  for (const k of Object.keys(next) as (keyof SettingsValues)[]) {
    if (!same(cur[k], next[k])) (patch as Record<string, unknown>)[k] = next[k];
  }
  return patch;
}

export interface SettingsSlice {
  settings: SettingsValues;
  setSetting: <K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) => void;
  /** Several settings in one change (one save, one theme crossfade), e.g. a theme pick that clears W6-44's colours. */
  patchSettings: (patch: Partial<SettingsValues>) => void;
  setShortcut: (id: string, combo: string) => void;
  resetAppearance: () => void;
  resetShortcuts: () => void;
}

export const createSettingsSlice: StateCreator<OCState, [], [], SettingsSlice> = (set, get) => {
  const channel = openChannel();
  /** A change made in this window: keep it, show it, tell the other window. */
  const commit = (next: SettingsValues) => {
    const patch = diff(get().settings, next);
    if (!Object.keys(patch).length) return;
    save(next);
    set({ settings: next });
    try { channel?.postMessage({ v: 1, patch } satisfies SyncMessage); } catch { /* channel closed: nothing to tell */ }
  };
  /** A change made in the other window: apply it here, never post it back. */
  if (channel) channel.onmessage = (e: MessageEvent<SyncMessage>) => {
    const patch = e.data?.v === 1 ? e.data.patch : null;
    if (!patch || typeof patch !== 'object') return;
    const cur = get().settings;
    const next = { ...cur, ...patch, keys: { ...(patch.keys ?? cur.keys) } };
    if (!Object.keys(diff(cur, next)).length) return;
    save(next); // the same value the sender stored, now merged with anything this window changed meanwhile
    set({ settings: next });
  };
  return {
    settings: load(),
    setSetting: (key, value) => {
      const cur = get().settings;
      if (cur[key] === value) return;
      commit({ ...cur, [key]: value });
    },
    patchSettings: patch => commit({ ...get().settings, ...patch }),
    setShortcut: (id, combo) => {
      const cur = get().settings;
      commit({ ...cur, keys: { ...cur.keys, [id]: combo } });
    },
    resetAppearance: () => {
      const cur = get().settings;
      // Everything on Settings > Appearance (S3002-09a: theme, Light / Dark / Auto, glass and accent too; W6-44: the
      // custom Background / Foreground of both modes and the Custom accent's colour, director 12-01).
      const { appearance, windowTheme, glass, accent, customBg, customFg, customAccent, textSize, codeTheme, codeSize,
        codeFont } = DEFAULT_SETTINGS;
      commit({ ...cur, appearance, windowTheme, glass, accent, customBg, customFg, customAccent, textSize, codeTheme,
        codeSize, codeFont });
    },
    resetShortcuts: () => commit({ ...get().settings, keys: {}, numberShortcuts: DEFAULT_SETTINGS.numberShortcuts }),
  };
};
