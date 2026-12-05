// Normie sidebar: Hide Sidebar (= go to Organic), search, project groups with every conversation, account row.
// Every conversation in the store has a row with its planet, so every planet has a place to fly to (M15). A New Chat
// draft has none until its first message (L5-09, as macOS); while one is open only LL flies (ModeStage).
import { memo, useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useOC } from '../store';
import type { Conversation, ConvId } from '../store/types';
import { Planet } from '../celestial/Planet';
import { Icon, RowStatus } from './bits';
import { AccountMenu } from './AccountMenu';
import { selectInNormie, useNormieSelection } from './selection';
import { requestModeToggle } from '../organic/flight/modeSwitch';
import { startNewChat } from './newChat';
import { liveReadOnly } from '../core/controls';
import { keys } from '../shell/keys';
import { convFacts } from '../store/convFacts';
import { APP_NAME, titleText, useT, type T } from '../i18n';

/** S0102-10 (W6-17): what the list reads of a chat (grouping, order, title, status); the sidebar renders when one of
 *  these changes, not on every streamed token (it held the whole conversations map). */
const sideFacts = convFacts(c => ({
  id: c.id, parentId: c.parentId, title: c.title, project: c.project, projectKey: c.projectKey, archived: c.archived,
  coreUpdatedAt: c.coreUpdatedAt, updatedMinutesAgo: c.updatedMinutesAgo, run: c.run,
  asks: c.pending?.question && !c.pending?.approval ? 'question' : c.pending?.approval ? 'approval' : '',
}));
type SideRow = ReturnType<typeof sideFacts>[ConvId];
interface Group { key: string; name: string; rows: SideRow[]; path?: string }

const NO_PROJECT = 'Chats';
/** Group names are built in the language of the render that grouped them (the memo below lists `t`). */
const archivedName = (t: T, name: string) => t('Archived · {name}', { name });

function newestFirst(a: Pick<Conversation, 'coreUpdatedAt' | 'updatedMinutesAgo'>, b: Pick<Conversation, 'coreUpdatedAt' | 'updatedMinutesAgo'>) {
  if (a.coreUpdatedAt !== undefined && b.coreUpdatedAt !== undefined) return b.coreUpdatedAt - a.coreUpdatedAt;
  return a.updatedMinutesAgo - b.updatedMinutesAgo;
}

export function disambiguate(groups: Group[], t: T): void {
  const parts = (g: Group) => (g.path ?? '').split(/[\\/]+/).filter(Boolean);
  const label = (g: Group, depth: number) => {
    const p = parts(g);
    const own = p.length ? p.slice(-depth).join('/') : g.name;
    return g.key.startsWith('archive:') ? archivedName(t, own) : own;
  };
  const depth = new Map<Group, number>();
  const named = groups.filter(g => g.key !== 'pinned' && g.path && parts(g).length);
  for (const g of named) depth.set(g, 1);
  for (let round = 0; round < 8; round++) {
    const seen = new Map<string, Group[]>();
    for (const g of named) seen.set(label(g, depth.get(g)!), [...(seen.get(label(g, depth.get(g)!)) ?? []), g]);
    let again = false;
    for (const same of seen.values()) {
      if (same.length < 2) continue;
      for (const g of same) if (depth.get(g)! < parts(g).length) { depth.set(g, depth.get(g)! + 1); again = true; }
    }
    if (!again) break;
  }
  // Only groups that collided change; a lone "work" keeps its plain name.
  const count = new Map<string, number>();
  for (const g of named) count.set(g.name, (count.get(g.name) ?? 0) + 1);
  for (const g of named) if ((count.get(g.name) ?? 0) > 1) g.name = label(g, depth.get(g)!);
}

function groupConversations(t: T, all: SideRow[], pinned: ConvId[] = []): Group[] {
  const byKey = new Map<string, Group>();
  const pins = new Set(pinned);
  const pinRows = all.filter(c => pins.has(c.id) && !c.archived);
  for (const c of all) {
    if (pins.has(c.id) && !c.archived) continue;
    const key = c.archived ? 'archive:' + (c.projectKey ?? '') : c.projectKey ?? c.project ?? '';
    let g = byKey.get(key);
    if (!g) {
      const name = c.project ?? t(NO_PROJECT);
      g = { key, name: c.archived ? archivedName(t, name) : name, rows: [], path: c.projectKey };
      byKey.set(key, g);
    }
    g.rows.push(c);
  }
  const groups = [...byKey.values()];
  disambiguate(groups, t);
  // Most recent first inside a group; projects ordered by their most recent chat; loose chats last.
  for (const g of groups) g.rows.sort(newestFirst);
  groups.sort((a, b) => (a.key === '' ? 1 : 0) - (b.key === '' ? 1 : 0)
    || newestFirst(a.rows[0], b.rows[0]));
  // Pinned (Keyboard Shortcuts > Pin Chat): in the order they were pinned, above every project.
  if (pinRows.length) {
    pinRows.sort((a, b) => pinned.indexOf(a.id) - pinned.indexOf(b.id));
    groups.unshift({ key: 'pinned', name: t('Pinned'), rows: pinRows });
  }
  return groups;
}

export function Sidebar() {
  const t = useT();
  const conversations = useOC(sideFacts);
  const hidden = useOC(s => s.newChatHidden);
  const pinned = useOC(s => s.pinned);
  const selected = useNormieSelection();
  const live = useOC(s => s.source === 'live-core');
  const readOnly = useOC(liveReadOnly);
  const index = useOC(useShallow(s => ({
    more: s.coreIndexMore, archive: s.coreArchive, loading: s.coreIndexLoading, error: s.coreIndexError, load: s.loadCoreIndex,
  })));

  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = Object.values(conversations).filter(c => !c.parentId && !hidden.includes(c.id))
      .filter(c => !q || c.title.toLowerCase().includes(q) || (c.project ?? '').toLowerCase().includes(q));
    return groupConversations(t, all, pinned);
  }, [conversations, hidden, query, pinned, t]);

  useEffect(() => {
    if (live && query.trim() && index.more && !index.loading && !index.error) index.load?.();
  }, [live, query, index]);

  return (
    <aside className="nm-side" data-normie-layer="side" aria-label={t('Chats')}>
      <div className="nm-side-brand">{APP_NAME}</div>
      <button type="button" className="nm-ibtn nm-side-hide oc-no-drag" aria-label={t('Hide Sidebar')}
        title={t('Hide Sidebar · Organic view ({key})', { key: keys('Ctrl+Alt+S', '⌃⌘S') })}
        onClick={() => requestModeToggle()}>
        {Icon.sidebar}
      </button>
      <button type="button" className="nm-ibtn nm-side-new oc-no-drag" aria-label={t('New Chat')}
        title={t('New Chat ({key})', { key: keys('Ctrl+N', '⌘N') })}
        data-normie-new disabled={readOnly} onClick={() => startNewChat()}>
        {Icon.compose}
      </button>
      <label className="nm-search">
        {Icon.search}
        <input type="text" placeholder={t('Search')} aria-label={t('Search chats')} value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape') setQuery(''); }} />
        {query && <button type="button" className="nm-search-x" aria-label={t('Clear search')}
          onClick={() => setQuery('')}>{Icon.close}</button>}
      </label>
      <div className="nm-side-list" data-normie-list onScroll={e => {
        const el = e.currentTarget;
        if (index.more && !index.loading && !index.error && el.scrollHeight - el.scrollTop - el.clientHeight < 120) index.load?.();
      }}>
        {groups.map(g => {
          const open = !closed[g.key] || !!query;
          return (
            <div key={g.key} className="nm-grp-wrap">
              <button type="button" className={`nm-grp${open ? ' open' : ''}`} aria-expanded={open}
                data-normie-group={g.rows.map(r => r.id).join(' ')}
                onClick={() => setClosed(s => ({ ...s, [g.key]: open }))}>
                {Icon.chevron}
                <span className="nm-grp-t" title={g.path}>{g.name}</span>
                <span className="nm-grp-n">{g.rows.length}</span>
              </button>
              {open && g.rows.map(c => <Row key={c.id} c={c} selected={selected === c.id} />)}
            </div>
          );
        })}
        {index.loading && <div className="nm-side-none" role="status">{t('Loading chats…')}</div>}
        {index.error && <button className="nm-grp" onClick={() => index.load?.()}>{t('Retry chat history')}</button>}
        {index.more && !index.loading &&
          <button className="nm-grp" onClick={() => index.load?.()}>{t('Load more chats')}</button>}
        {index.archive && !index.loading &&
          <button className="nm-grp" onClick={() => index.load?.(true)}>{t('Load archived chats')}</button>}
        {groups.length === 0 && !index.loading &&
          <div className="nm-side-none">{t('No chats match “{query}”', { query })}</div>}
      </div>
      <div className="nm-side-foot" />
      <AccountMenu selected={selected} />
    </aside>
  );
}

const Row = memo(function Row({ c, selected }: { c: SideRow; selected: boolean }) {
  const t = useT(); // the draft's placeholder title (titleText) follows the language
  const id: ConvId = c.id;
  return (
    <button type="button" className={`nm-row${selected ? ' sel' : ''}`} aria-current={selected ? 'page' : undefined}
      onClick={() => selectInNormie(id)} title={titleText(c.title, t)}>
      <span className="nm-row-bg" />
      <span className="nm-row-planet" data-normie-planet={id}>
        <Planet conv={id} size={16} variant="menu" satellites={false} />
      </span>
      <span className="nm-row-t">{titleText(c.title, t)}</span>
      <RowStatus c={c} />
    </button>
  );
});
