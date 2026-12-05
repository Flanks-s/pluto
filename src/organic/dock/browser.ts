// W15 browser orb: mock browser state until the store carries a browser. The current tab is the Earth; every other
// tab is a Moon on the Earth's own orbit (BrowserOrb "Moons for every tab but the current one, evenly spaced").
// Pages are the board's invented local dev sites and one staging site on a reserved .test domain. History per tab
// (Back / Forward), loading (a link takes 2.4 s, Back and Forward come from the cache in 0.6 s: BrowserOrb K.LOAD_T,
// K.CACHE_T), website settings per host. Owner: L2.
import { useSyncExternalStore } from 'react';
import { register } from '../../debug/api';
import { useOC } from '../../store';
import { t } from '../../i18n';

/** The browser's id in Dock lists, Peek and the orb menu (it is not a conversation). */
export const BROWSER_ID = 'browser';

export type PageId = 'a' | 't' | 'g' | 's' | 'n' | `u${number}`;
export interface Page { id: PageId; title: string; url: string; fav: 'orbit' | 'grid' | 'doc' | 'plus' }
export const PAGES: Record<string, Page> = {
  a: { id: 'a', title: 'Orbit Lab · Sidebar', url: 'http://127.0.0.1:8765/preview/sidebar', fav: 'orbit' },
  t: { id: 't', title: 'Spacing tokens', url: 'http://127.0.0.1:8765/tokens/spacing?theme=dark&density=compact&platform=macos', fav: 'orbit' },
  g: { id: 'g', title: 'Component gallery', url: 'http://localhost:6006/?path=/story/sidebar--compact', fav: 'grid' },
  s: { id: 's', title: 'Orbit 0.1.2 · Release notes', url: 'https://staging.orbit.test/releases/0.1.2', fav: 'doc' },
  n: { id: 'n', title: 'New Tab', url: '', fav: 'plus' },
};

export interface BrowserTab { id: string; history: PageId[]; at: number }
export type Perm = 'ask' | 'allow' | 'deny';
export interface Site { cookies: number; camera: Perm; microphone: Perm; location: Perm }
export interface BrowserState {
  tabs: BrowserTab[];
  current: string;
  /** Loading the current tab: 0..1 progress start time, or null. */
  loading: { tab: string; started: number; ms: number } | null;
  sites: Record<string, Site>;
}

const seed = (): BrowserState => ({
  tabs: [
    { id: 'tab-1', history: ['a'], at: 0 },
    { id: 'tab-2', history: ['g'], at: 0 },
    { id: 'tab-3', history: ['s'], at: 0 },
  ],
  current: 'tab-1',
  loading: null,
  sites: {
    '127.0.0.1': { cookies: 6, camera: 'ask', microphone: 'ask', location: 'deny' },
    localhost: { cookies: 2, camera: 'ask', microphone: 'ask', location: 'ask' },
    'staging.orbit.test': { cookies: 11, camera: 'deny', microphone: 'deny', location: 'deny' },
  },
});

let state = seed();
const listeners = new Set<() => void>();
const set = (next: BrowserState) => { state = next; listeners.forEach(f => { try { f(); } catch { /* never break a writer */ } }); };
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
let loadTimer = 0;
let urlSeq = 0;

const LOAD_MS = 2400, CACHE_MS = 600;

function patchTab(id: string, fn: (t: BrowserTab) => BrowserTab) {
  set({ ...state, tabs: state.tabs.map(t => (t.id === id ? fn(t) : t)) });
}
function startLoading(ms: number) {
  clearTimeout(loadTimer);
  set({ ...state, loading: { tab: state.current, started: performance.now(), ms } });
  loadTimer = window.setTimeout(() => set({ ...state, loading: null }), ms);
}

export const browser = {
  get: () => state,
  reset: () => { clearTimeout(loadTimer); set(seed()); },
  /** Whether the Earth is in Organic lives in the store (layout.browserOpen, L1): it is off by default, and with it
   *  off the geometry is exactly as without a browser. */
  show: (open: boolean) => useOC.getState().setBrowserOpen(open),
  current: (): BrowserTab => state.tabs.find(t => t.id === state.current) ?? state.tabs[0],
  page: (t?: BrowserTab): Page => { const tab = t ?? browser.current(); return PAGES[tab.history[tab.at]] ?? PAGES.n; },
  addTab: (page: PageId = 'n') => {
    const id = `tab-${Date.now().toString(36)}`;
    set({ ...state, tabs: [...state.tabs, { id, history: [page], at: 0 }] });
    return id;
  },
  closeTab: (id?: string) => {
    if (state.tabs.length <= 1) return false;
    const gone = id && state.tabs.some(t => t.id === id) ? id : state.tabs[state.tabs.length - 1].id;
    const tabs = state.tabs.filter(t => t.id !== gone);
    set({ ...state, tabs, current: state.current === gone ? tabs[0].id : state.current });
    return gone;
  },
  /** A tab becomes the Earth; the one that was falls out as a moon. */
  switchTo: (id: string) => { if (state.tabs.some(t => t.id === id)) set({ ...state, current: id, loading: null }); },
  navigate: (page: PageId) => {
    patchTab(state.current, t => ({ ...t, history: [...t.history.slice(0, t.at + 1), page], at: t.at + 1 }));
    startLoading(LOAD_MS);
  },
  /** A link from a chat (S3002-09c, Browser > Open web links in > Organic Codex): the Earth comes in and a tab holds the
   *  address. This preview browser draws only its demo pages, so the new tab shows the address, not the site. */
  openUrl: (url: string) => {
    const id = `u${++urlSeq}` as PageId;
    PAGES[id] = { id, title: hostOf(url) || url, url, fav: 'doc' };
    const tab = browser.addTab(id);
    browser.switchTo(tab);
    browser.show(true);
    browserColumn.set(true);
    return tab;
  },
  canBack: () => browser.current().at > 0,
  canForward: () => { const t = browser.current(); return t.at < t.history.length - 1; },
  back: () => { if (!browser.canBack()) return; patchTab(state.current, t => ({ ...t, at: t.at - 1 })); startLoading(CACHE_MS); },
  forward: () => { if (!browser.canForward()) return; patchTab(state.current, t => ({ ...t, at: t.at + 1 })); startLoading(CACHE_MS); },
  reload: () => startLoading(LOAD_MS),
  stop: () => { clearTimeout(loadTimer); set({ ...state, loading: null }); },
  setPerm: (host: string, key: 'camera' | 'microphone' | 'location', v: Perm) => {
    const site = state.sites[host] ?? { cookies: 0, camera: 'ask', microphone: 'ask', location: 'ask' };
    set({ ...state, sites: { ...state.sites, [host]: { ...site, [key]: v } } });
  },
  clearCookies: (host: string) => {
    const site = state.sites[host];
    if (site) set({ ...state, sites: { ...state.sites, [host]: { ...site, cookies: 0 } } });
  },
};

/** The Earth opened over the full column (interim host until the column layout carries the browser, CANDIDATES). */
let columnOpen = false;
export const browserColumn = {
  get: () => columnOpen,
  set: (v: boolean) => { if (columnOpen === v) return; columnOpen = v; listeners.forEach(f => { try { f(); } catch { /* never break */ } }); },
};
export function useBrowserColumn(): boolean {
  return useSyncExternalStore(subscribe, () => columnOpen);
}

export function useBrowser(): BrowserState {
  return useSyncExternalStore(subscribe, () => state);
}

/** A page's title as shown: the empty tab's own name is the app's words, so it follows the language (the demo sites'
 *  titles are the sites' own). Callers subscribe (useT). */
export function pageTitle(page: Page): string {
  return page.id === 'n' ? t('browser|New Tab') : page.title;
}

/** Display host of a URL ("127.0.0.1:8765", "staging.orbit.test"). */
export function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}
export function hostnameOf(url: string): string {
  try { return new URL(url).hostname; } catch { return url; }
}

// Driver / debug actions (never throw: register wraps them).
register('browserShow', v => { browser.show(v !== false); return !!useOC.getState().layout.browserOpen; });
register('browserAddTab', p => browser.addTab(typeof p === 'string' && p in PAGES ? p as PageId : 'n'));
register('browserCloseTab', id => browser.closeTab(typeof id === 'string' ? id : undefined));
register('browserNavigate', p => { if (typeof p === 'string' && p in PAGES) browser.navigate(p as PageId); return browser.page().url; });
register('browserState', () => JSON.parse(JSON.stringify(browser.get())));
