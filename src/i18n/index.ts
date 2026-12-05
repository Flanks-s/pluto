import { useMemo } from 'react';
import { create } from 'zustand';
import { oc, useOC } from '../store';
import { register } from '../debug/api';
import { ZH } from './zh';

export type Lang = 'en' | 'zh-Hans';
export type LangSetting = 'system' | Lang;
export type Msg = keyof typeof ZH;
export type Vars = Record<string, string | number>;
export type T = (msg: Msg, vars?: Vars) => string;

const CTX = /^[a-z][\w.-]*\|/;

export const APP_NAME = 'Pluto';

/** The system's preferred languages, BCP 47, most preferred first. */
function shellLanguages(): string[] {
  try {
    const shell = (window as unknown as { ocShell?: { languages?: unknown } }).ocShell;
    if (Array.isArray(shell?.languages) && shell.languages.length) return shell.languages.map(String);
  } catch { /* no shell */ }
  try { return [...(navigator.languages?.length ? navigator.languages : [navigator.language || 'en'])]; }
  catch { return ['en']; }
}

/** The system languages as this page sees them; a check may replace them (`__oc.actions['i18n.system']`). */
export const useSystemLanguages = create<{ languages: string[] }>()(() => ({ languages: shellLanguages() }));

/** Simplified Chinese for zh-Hans*, zh-CN, zh-SG and a bare zh; Traditional (zh-Hant, zh-TW, zh-HK, zh-MO) is not
 *  Simplified, so English until it has its own dictionary. */
export function isSimplifiedChinese(tag: string): boolean {
  const t = tag.toLowerCase().replace(/_/g, '-');
  if (!/^zh(-|$)/.test(t)) return false;
  if (/-hant(-|$)/.test(t)) return false;
  if (/-hans(-|$)/.test(t)) return true;
  return !/-(tw|hk|mo)(-|$)/.test(t);
}

/** The language a setting resolves to. 'system' looks at the first preferred language only (macOS's own rule: the
 *  top of Language & Region decides the app's language). */
export function resolveLang(setting: string | undefined, systemLanguages: readonly string[]): Lang {
  if (setting === 'en' || setting === 'zh-Hans') return setting;
  const first = systemLanguages[0];
  return first && isSimplifiedChinese(first) ? 'zh-Hans' : 'en';
}

/** The language now, outside React (helpers that build strings call it while their caller renders). */
export function currentLang(): Lang {
  return resolveLang(oc().settings.appLanguage, useSystemLanguages.getState().languages);
}

function fill(text: string, vars?: Vars) {
  return vars ? text.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : text;
}

/** English of a msgid: the msgid itself without its context prefix. */
export function english(msg: string): string {
  return CTX.test(msg) ? msg.slice(msg.indexOf('|') + 1) : msg;
}

function translate(lang: Lang, msg: string, vars?: Vars): string {
  if (lang === 'zh-Hans') {
    const zh = (ZH as Record<string, string>)[msg];
    if (zh !== undefined) return fill(zh, vars);
  }
  return fill(english(msg), vars);
}

/** Is this plain string one of the dictionary's msgids (a product word that arrived as data)? */
export function isMsg(text: string): text is Msg {
  return Object.prototype.hasOwnProperty.call(ZH, text);
}

/** Translate in the current language. Components use `useT()` so they re-render when the language changes. */
export const t: T = (msg, vars) => translate(currentLang(), msg, vars);

/** For text that arrives as a plain string from a table or a wire value: the dictionary's Chinese when the English
 *  is a known msgid, otherwise the text unchanged. Prefer `t()` (typed) wherever the English is a literal. */
export function tr(text: string, vars?: Vars, lang: Lang = currentLang()): string {
  if (lang === 'zh-Hans' && !vars && !isMsg(text)) {
    for (const [lead, name, msg] of LEADS) {
      if (text.startsWith(lead)) return translate(lang, msg, { [name]: tr(text.slice(lead.length), undefined, lang) });
    }
  }
  return translate(lang, text, vars);
}

/** Sentences our code builds as our lead plus Core's words (core/client.ts, core/runtime.ts): tr() says the lead in
 *  the language and passes the tail through tr() again, so a known tail is translated and any other stays. */
const LEADS = (['Core disconnected. Reconnecting… {error}', 'Queue paused. {message}',
  'Rename outcome unknown. {message}'] satisfies Msg[]).map(msg => {
  const [, lead, name] = /^(.*)\{(\w+)\}$/.exec(msg)!;
  return [lead, name, msg] as const;
});

/** A chat's title as shown: the placeholder titles are the product's own words and are said in the language now (the
 *  draft's 'New Chat', store/slices/newchat.ts NEW_CHAT_TITLE; an empty sidechat's 'New sidechat', store/slices/data.ts
 *  sidechatTitle); every other title is the user's or the model's and stays. Nullish stays nullish. */
export function titleText<S extends string | null | undefined>(title: S, tx: T = t): S {
  if (title === 'New Chat') return tx('New Chat') as S;
  if (title === 'New sidechat') return tx('title|New sidechat') as S;
  return title;
}

/** `n === 1 ? one : other`, translated, with {n} filled. */
export function plural(n: number, one: Msg, other: Msg, vars?: Vars, lang: Lang = currentLang()): string {
  return translate(lang, n === 1 ? one : other, { n, ...vars });
}

/** Subscribe to the language (re-renders on a change). */
export function useLang(): Lang {
  const setting = useOC(s => s.settings.appLanguage);
  const languages = useSystemLanguages(s => s.languages);
  return resolveLang(setting, languages);
}

const bound = new Map<Lang, T>();
function boundT(lang: Lang): T {
  let fn = bound.get(lang);
  if (!fn) bound.set(lang, fn = (msg, vars) => translate(lang, msg, vars));
  return fn;
}

/** `const t = useT()`: a translator for the current language that changes identity when the language changes, so
 *  memoised text that lists `t` in its dependencies is rebuilt. */
export function useT(): T {
  const lang = useLang();
  return useMemo(() => boundT(lang), [lang]);
}

/** The macOS application menu's words (electron/main.cjs macMenu builds the menu from them; `{app}` is the app's
 *  name). English = Electron's own role labels; Chinese from ChatGPT.app's native menu (electron.appMenu.*). */
const MENU: Record<string, Msg> = {
  about: 'menu|About {app}', hide: 'menu|Hide {app}', hideOthers: 'menu|Hide Others', unhide: 'menu|Show All',
  quit: 'menu|Quit {app}', edit: 'menu|Edit', undo: 'menu|Undo', redo: 'menu|Redo', cut: 'menu|Cut', copy: 'menu|Copy',
  paste: 'menu|Paste', selectAll: 'menu|Select All', window: 'menu|Window', minimize: 'menu|Minimize',
  close: 'menu|Close Window',
};
let menuSent: Lang | null = null;
/** Tell the main process the menu's words in `lang` (once per language; Electron only). */
function sendMenu(lang: Lang) {
  if (menuSent === lang) return;
  try {
    const shell = (window as unknown as { ocShell?: { setMenuLabels?: (labels: Record<string, string>) => void } }).ocShell;
    if (typeof shell?.setMenuLabels !== 'function') return;
    shell.setMenuLabels(Object.fromEntries(Object.entries(MENU).map(([key, msg]) => [key, translate(lang, msg)])));
    menuSent = lang;
  } catch { /* no shell */ }
}

/** `<html lang>` follows the language (CJK fallback picks PingFang SC / Microsoft YaHei for Han, and line breaking
 *  follows Chinese rules), the app menu is built again in it, and drivers get `i18n.*` actions. Call once at
 *  startup. */
export function installLanguage() {
  const apply = () => {
    try {
      const lang = currentLang();
      document.documentElement.lang = lang === 'zh-Hans' ? 'zh-Hans' : 'en';
      document.documentElement.dataset.lang = lang;
      sendMenu(lang);
    } catch { /* no document */ }
  };
  apply();
  useOC.subscribe((s, p) => { if (s.settings.appLanguage !== p.settings.appLanguage) apply(); });
  useSystemLanguages.subscribe(apply);
  // A check stands in for the system's preferred languages (the Electron value comes from the preload once).
  register('i18n.system', (list?: unknown) => {
    if (Array.isArray(list)) useSystemLanguages.setState({ languages: list.map(String) });
    return useSystemLanguages.getState().languages;
  });
  register('i18n.state', () => ({
    setting: oc().settings.appLanguage, system: useSystemLanguages.getState().languages, lang: currentLang(),
    shell: shellLanguages(),
  }));
}
