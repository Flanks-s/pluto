import { shortDate } from '../format';
import { useState } from 'react';
import { IconButton, Popup, Row, Section, Sym } from '../controls';
import { settingsCall, type ArchiveChange, type ArchivedChat } from '../coreSettings';
import { ActionError, ConfirmSheet, EmptyState, LoadStatus, useResource, useSettingAction } from './CoreControls';
import { plural, useT, type T } from '../../i18n';

const read = () => settingsCall(bridge => bridge.readArchives());
const projectKey = (chat: ArchivedChat) => chat.project === null ? 'none' : `project:${chat.project}`;
const projectName = (chat: ArchivedChat, t: T) => chat.projectName || (chat.project ? t('Project') : t('No Project'));

export function ArchivedPane() {
  const t = useT();
  const archive = useResource(read);
  const action = useSettingAction();
  const [search, setSearch] = useState('');
  const [project, setProject] = useState('all');
  // S0201-14: kept as data and worded at render, so a language switch rewords it. `title` null = an unknown chat.
  const [result, setResult] = useState<{
    count: number; type: ArchiveChange['action']; failed: { title: string | null; error: string }[];
  }>();
  const [pending, setPending] = useState<{ scope: string; targets: ArchivedChat[]; all: boolean }>();
  const { data } = archive;
  const chats = data?.chats ?? [];
  const projects = new Map(chats.map(chat => [projectKey(chat), projectName(chat, t)]));
  const activeProject = projects.has(project) ? project : 'all';
  const filtered = chats.filter(chat => (activeProject === 'all' || projectKey(chat) === activeProject) &&
    chat.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const groups = new Map<string, ArchivedChat[]>();
  for (const chat of filtered) {
    const key = projectKey(chat);
    groups.set(key, [...(groups.get(key) ?? []), chat]);
  }
  const writable = data?.writable && !archive.loading && !action.busy;
  const change = (type: ArchiveChange['action'], scope: string, targets: ArchivedChat[]) => void action.run(async () => {
    setResult(undefined);
    try {
      const receipt = await settingsCall(bridge => bridge.changeArchived({ scope, action: type, ids: targets.map(chat => chat.id) }));
      if (receipt.chats) archive.setData({ scope: receipt.scope, chats: receipt.chats, writable: data?.writable ?? false });
      else archive.retry();
      const titles = new Map(targets.map(chat => [chat.id, chat.title]));
      setResult({
        count: receipt.changed.length, type,
        failed: receipt.failed.map(({ id, error }) => ({ title: titles.get(id) ?? null, error })),
      });
    } finally { setPending(undefined); }
  });
  const done = !result?.count ? '' : result.type === 'delete'
    ? plural(result.count, '1 chat deleted.', '{n} chats deleted.')
    : plural(result.count, '1 chat unarchived.', '{n} chats unarchived.');
  const title = pending?.all ? t('Delete all archived chats?')
    : t('Delete “{title}”?', { title: pending?.targets[0].title.slice(0, 60) ?? '' });
  return <>
    <div className="ocs-filterbar">
      <label className="ocs-set-search"><Sym name="magnifyingglass" />
        <input type="search" aria-label={t('Search archived chats')} placeholder={t('Search archived chats')} disabled={!data}
          value={search} onChange={event => setSearch(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape' && search) { event.preventDefault(); setSearch(''); } }} />
      </label>
      <Popup label={t('Filter archived chats by project')} value={activeProject} disabled={!data}
        options={[{ id: 'all', label: t('All Projects') }, ...[...projects].map(([id, label]) => ({ id, label }))]}
        onChange={setProject} />
    </div>
    <LoadStatus {...archive} />
    <ActionError error={action.error} reload={archive.retry} />
    {done && <p className="ocs-note" role="status">{done}</p>}
    {!!result?.failed.length && <div className="ocs-availability" role="alert">
      <div><b>{plural(result.failed.length, '1 chat needs attention', '{n} chats need attention')}</b>
        <ul>{result.failed.map(({ title, error }, index) => <li key={index}>
          {t('{title} — {error}', { title: title ?? t('Chat'), error })}</li>)}</ul></div>
    </div>}
    {data && <>
      {!filtered.length && <Section plain><EmptyState icon={chats.length ? 'magnifyingglass' : 'archivebox'}
        title={chats.length ? t('No Results') : t('No Archived Chats')} /></Section>}
      {[...groups].map(([key, rows]) => <Section key={key} title={projects.get(key)}
        sub={plural(rows.length, '1 chat', '{n} chats')}>
        {rows.map(chat => <Row key={chat.id} title={chat.title} detail={chat.updatedAt == null ? undefined :
          t('Updated {date}', { date: shortDate(new Date(chat.updatedAt < 1e12 ? chat.updatedAt * 1000 : chat.updatedAt)) })}>
          <button className="ocs-btn" type="button" disabled={!writable}
            onClick={() => change('unarchive', data.scope, [chat])}>{t('Unarchive')}</button>
          <IconButton symbol="trash" label={t('Delete {title}', { title: chat.title })} disabled={!writable}
            onClick={() => setPending({ all: false, scope: data.scope, targets: [chat] })} />
        </Row>)}
      </Section>)}
      <div className="ocs-actions"><button className="ocs-btn danger" type="button" disabled={!writable || !chats.length}
        onClick={() => setPending({ all: true, scope: data.scope, targets: [...chats] })}>{t('Delete All…')}</button></div>
    </>}
    {pending && <ConfirmSheet title={title}
      text={pending.all ? t('Permanently delete the {n} archived chats in this list from this device.',
        { n: pending.targets.length }) : t('Permanently delete this archived chat from this device.')}
      label={pending.all ? t('Delete All') : t('Delete')} busy={action.busy}
      close={() => setPending(undefined)} confirm={() => change('delete', pending.scope, pending.targets)} />}
  </>;
}
