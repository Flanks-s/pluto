import type { StoreApi } from 'zustand';
import { register } from '../debug/api';
import { organicIds } from '../organic/auto/members';
import { oc, useOC, type OCState } from '../store';
import type { ConvId } from '../store/types';
import { reserveSummary, saveSummary, summaryUsage } from '../summary/cache';
import type { SummaryUsage } from '../summary/options';
import type { CoreReply } from './wire';
import { isDist } from '../edition';

interface Target { id: ConvId; title: string }
interface Name extends Target { short: string }
interface Batch { names: Name[]; cacheHit?: boolean; usage?: SummaryUsage }

declare module './wire' {
  interface CoreBridge {
    readShortNames?(rows: Target[]): Promise<CoreReply<Name[]>>;
    requestShortNames?(rows: Target[]): Promise<CoreReply<Batch>>;
  }
}

export interface ShortNameState {
  shortNames: { scope: string; names: ReadonlyMap<ConvId, Name> } | null;
}

// The six seeded conversations have fixed labels so mock rehearsals make no model calls.
const mockNames = new Map([
  ['Sidebar density pass', 'Sidebar density'], ['Approval copy review', 'Approval copy'],
  ['Release notes outline', 'Release notes'], ['Speed up batch render', 'Batch render'],
  ['Rebuild search index', 'Search index'], ['Synthetic UI layout specimen', 'UI layout'],
]);
// H08-02 check (mock only): long short names a check gives some titles (nine chats with long Chinese names asked for
// a minimum window wider than the screen). Empty unless a check fills it (`shortNames.mock`).
const testNames = new Map<string, string>();
const limit = 24; // S0102-12's maximum titles per worker request.
export const shortNameScope = (s: OCState) => JSON.stringify([s.coreScope, s.core?.info?.codexHome]);

/** Use in a store selector for live updates. The caller supplies the full-title fallback and tooltip. */
export function shortNameOf(id: ConvId, s = oc()): string | undefined {
  const title = s.conversations[id]?.title;
  if (!title) return;
  if (s.source === 'mock') return testNames.get(title) ?? mockNames.get(title);
  if (s.shortNames?.scope !== shortNameScope(s)) return;
  const name = s.shortNames.names.get(id);
  if (name?.title === title) return name.short;
}

function remember(scope: string, names: Name[]) {
  if (!names.length) return;
  useOC.setState(s => {
    if (s.source !== 'live-core' || scope !== shortNameScope(s)) return s;
    const next = new Map(s.shortNames?.scope === scope ? s.shortNames.names : undefined);
    let changed = false;
    for (const name of names) {
      if (s.conversations[name.id]?.title !== name.title || !name.short ||
          (next.get(name.id)?.title === name.title && next.get(name.id)?.short === name.short)) continue;
      next.set(name.id, name);
      changed = true;
    }
    return changed ? { shortNames: { scope, names: next } } : s;
  });
}

export function rememberShortName(scope: string, id: ConvId, title: string, short: string) {
  remember(scope, [{ id, title, short }]);
}

function targets(ids: readonly ConvId[], s: OCState): Target[] {
  return [...new Set(ids)].flatMap(id => {
    const c = s.conversations[id];
    return c?.title.trim() && c.title.length <= 2048 && !c.archived && !c.parentId && id !== s.newChatDraft &&
      !shortNameOf(id, s) ? [{ id, title: c.title }] : [];
  }).slice(0, limit);
}

function connected(s: OCState) {
  return s.source === 'live-core' && s.core?.status === 'connected';
}

async function hydrate(scope: string, rows: Target[]) {
  if (!rows.length) return;
  const reply = await window.ocCore?.readShortNames?.(rows);
  if (reply?.ok) remember(scope, reply.value);
}

let session: { asked: boolean } | undefined;
let pending = Promise.resolve();

/** Editing calls this once on entry. A rapid reopen waits in the background for the previous batch. */
export function requestShortNames(ids: readonly ConvId[]): Promise<void> {
  const current = session;
  if (!current || current.asked || !connected(oc()) || !window.ocCore?.requestShortNames) return Promise.resolve();
  // S0402 onboarding: the dist edition's guide lists these under Smart summary, so that switch turns them off there.
  if (isDist && !oc().settings.smartSummary) return Promise.resolve();
  current.asked = true;
  const scope = shortNameScope(oc());
  const sameSession = (s: OCState) => session === current && connected(s) && shortNameScope(s) === scope;
  pending = pending.then(async () => {
    if (!sameSession(oc())) return;
    await hydrate(scope, targets(ids, oc())).catch(() => {});
    let rows: Target[] = [];
    // A batch is one summary receipt, regardless of the number of names it returns.
    const key = 'live:' + JSON.stringify(['short-names', crypto.randomUUID()]);
    const day = await reserveSummary(false, () => {
      const s = oc();
      if (!sameSession(s) || s.core?.info?.readOnly !== false || s.core.info.writeMode === 'allowlist') return;
      rows = targets(ids, s);
      if (rows.length) return { cap: s.settings.summaryDailyCap };
    }, day => saveSummary(key, { state: 'sending', day, counted: true }, true));
    if (!day) return;
    if (!sameSession(oc())) {
      saveSummary(key, { state: 'failed', day, counted: false });
      return;
    }
    try {
      const reply = await window.ocCore!.requestShortNames!(rows);
      if (!reply.ok) {
        const sent = reply.error.requestSent;
        saveSummary(key, { state: sent == null ? 'unknown' : 'failed', day, counted: sent !== false });
        return;
      }
      const { names, usage, cacheHit } = reply.value;
      saveSummary(key, { state: 'ready', day, counted: !cacheHit, lines: names.map(name => name.short), usage });
      remember(scope, names);
    } catch { saveSummary(key, { state: 'unknown', day, counted: true }); }
  }).catch(() => {});
  return pending;
}

export function shortNameState(api: StoreApi<OCState>): ShortNameState {
  const lookedUp = new Map<ConvId, string>();
  api.subscribe((s, prev) => {
    if (!s.editingDraft) session = undefined;
    if (s.editingDraft && !prev.editingDraft) {
      const started = session = { asked: false };
      const ids = s.editingDraft.orb.flatMap(orbit => orbit.tags);
      queueMicrotask(() => { if (session === started) void requestShortNames(ids); });
    }
    if (!window.ocCore?.readShortNames || !connected(s)) return;
    const scope = shortNameScope(s);
    if (!connected(prev) || scope !== shortNameScope(prev)) lookedUp.clear();
    else if (s.conversations === prev.conversations && s.layout === prev.layout) return;
    const rows = targets(organicIds(s.layout), s).filter(({ id, title }) => lookedUp.get(id) !== title);
    for (const { id, title } of rows) lookedUp.set(id, title);
    void hydrate(scope, rows).catch(() => {});
  });
  queueMicrotask(() => register('shortNames.name', id => typeof id === 'string' ? shortNameOf(id) : undefined));
  // H08-02 check: { title: short name } for mock chats (replaces the last set; {} clears). The store is touched so the
  // editing layout measures its name slot again at once.
  queueMicrotask(() => register('shortNames.mock', (names: unknown) => {
    if (oc().source !== 'mock') return false;
    testNames.clear();
    if (names && typeof names === 'object') {
      for (const [title, short] of Object.entries(names)) if (typeof short === 'string') testNames.set(title, short);
    }
    useOC.setState(st => ({ conversations: { ...st.conversations } }));
    return testNames.size;
  }));
  if (new URLSearchParams(location.search).get('scenario') === 's0102-short-names') {
    Object.assign(window, { shortNameAudit: { name: shortNameOf, usage: () => summaryUsage(false).count } });
  }
  return { shortNames: null };
}
