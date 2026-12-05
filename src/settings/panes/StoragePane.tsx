import { useState } from 'react';
import type { PaneId } from '../catalog';
import { IconButton, Row, Section } from '../controls';
import { shortDate } from '../format';
import { settingsCall } from '../coreSettings';
import type { Preview, PreviewEntry, Result, SettingsBridgeR2 } from '../coreSettingsR2';
import { useT, type Msg } from '../../i18n';
import { ActionError, EmptyState, LoadStatus, LocalDevice, useResource, useSettingAction } from './CoreControls';
import { ChangeResult, ConfirmChanges } from './ConfirmChanges';

const readStorage = () => settingsCall(bridge => bridge.readStorage());
const readWorktrees = () => settingsCall(bridge => bridge.readWorktrees());
const categories = [['chats', 'Chats'], ['subagents', 'Subagents'], ['archived', 'Archived chats'],
  ['worktrees', 'Worktrees'], ['logs', 'Logs and caches']] as const;

function bytes(size: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(Math.max(1, size)) / Math.log(1024)));
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(size / 1024 ** index)} ${units[index]}`;
}

function useStorageChanges(refresh: () => void) {
  const t = useT();
  const request = useSettingAction();
  const [result, setResult] = useState<{ receipt: Result; entries: PreviewEntry[] }>();
  const [preview, setPreview] = useState<{ data: Preview; title: string; label: string }>();
  const [note, setNote] = useState<Msg>(); // A msgid, translated when drawn.
  return {
    busy: request.busy,
    review: (input: Parameters<SettingsBridgeR2['previewStorage']>[0], title: string, label: string) =>
      void request.run(async () => {
        setNote(undefined);
        const data = await settingsCall(bridge => bridge.previewStorage(input));
        if (!data.writable) throw new Error('Connect to writable Core.' satisfies Msg);
        if (data.entries.length) setPreview({ data, title, label });
        else setNote('No items are available for this action.');
      }),
    feedback: <>
      <ActionError error={request.error} />
      {note && <p className="ocs-note" role="status">{t(note)}</p>}
      <ChangeResult result={result} />
      {preview && <ConfirmChanges title={preview.title} label={preview.label} busy={request.busy}
        items={preview.data.entries} close={() => setPreview(undefined)} apply={() => void request.run(async () => {
          try {
            const receipt = await settingsCall(bridge => bridge.applyStorage({ token: preview.data.token }));
            setResult({ receipt, entries: preview.data.entries });
            refresh();
          } finally { setPreview(undefined); }
        })} />}
    </>,
  };
}

export function StoragePane({ go }: { go: (id: PaneId) => void }) {
  const t = useT();
  const usage = useResource(readStorage);
  const changes = useStorageChanges(usage.retry);
  const sizes = usage.data?.sizes;
  const total = sizes && Object.values(sizes).reduce((sum, amount) => sum + amount, 0);
  const colors = ['#3478f6', '#a85aff', '#bf9152', '#4cb389', '#69737c']; // Canopy category accents.
  const renderLink = (id: PaneId, label: string) => <button className="ocs-btn" type="button" onClick={() => go(id)}>{label}</button>;
  return <>
    <LocalDevice />
    <LoadStatus {...usage} />
    <Section title={t('storage|Usage')} plain actions={<button className="ocs-btn" type="button" disabled={usage.loading}
      onClick={usage.retry}>{t('Refresh')}</button>}>
      {sizes && <div className="ocs-storage ocs-group">
        <b>{bytes(total ?? 0)}</b>
        <div className="ocs-storage-track" style={{ display: 'flex', overflow: 'hidden' }} aria-hidden>
          {categories.map(([key], i) => <i key={key} style={{ width: `${total ? sizes[key] / total * 100 : 0}%`, background: colors[i] }} />)}
        </div>
        <div className="ocs-legend">{categories.map(([key, label]) => <span key={key}>{t(label)}<small>{bytes(sizes[key])}</small></span>)}</div>
      </div>}
    </Section>
    <Section>
      <Row title={t('Clean up old chats')} detail={t('Find chats that have not been updated in a number of weeks.')}>
        {renderLink('storage/cleanup', t('Review…'))}
      </Row>
      <Row title={t('Worktrees')}>{renderLink('storage/worktrees', t('Manage Worktrees…'))}</Row>
      <Row title={t('Archived chats')}>{renderLink('archived', t('Manage Archived Chats…'))}</Row>
      <Row title={t('Logs and caches')} detail={t('Files in this Core’s local Codex home.')}>
        <button className="ocs-btn danger" type="button" disabled={!usage.data?.writable || changes.busy}
          onClick={() => changes.review({ action: 'clear' }, t('Clear these logs and caches?'), t('Clear'))}>{t('Clear…')}</button>
      </Row>
    </Section>
    {changes.feedback}
  </>;
}

export function WorktreesPane() {
  const t = useT();
  const worktrees = useResource(readWorktrees);
  const changes = useStorageChanges(worktrees.retry);
  const [keep, setKeep] = useState('3'); // Initial cleanup review count.
  return <>
    <LoadStatus {...worktrees} />
    {worktrees.data && <Section title={t('Worktrees on this device')}
      note={t('Bulk removal keeps dirty worktrees. Select a dirty worktree individually to review its removal.')}>
      <Row title={t('Keep the newest')}>
        <input className="ocs-field" type="number" min="0" max="1000" aria-label={t('Worktrees to keep')} value={keep}
          onChange={e => setKeep(e.target.value)} />
        <button className="ocs-btn" type="button" disabled={!worktrees.data.writable || changes.busy || !/^\d+$/.test(keep)}
          onClick={() => changes.review({ action: 'keep', count: Number(keep) }, t('Remove these older worktrees?'), t('Remove'))}>
          {t('Review…')}</button>
      </Row>
      {worktrees.data.entries.map(item => <Row key={item.id} title={item.label}
        detail={item.dirty ? t('Uncommitted changes') : item.updatedAt ? shortDate(new Date(item.updatedAt)) : undefined}>
        <IconButton label={t('Remove {name}', { name: item.label })} symbol="trash" disabled={!worktrees.data?.writable || changes.busy}
          onClick={() => changes.review({ action: 'remove', id: item.id }, t('Remove {name}?', { name: item.label }), t('Remove'))} />
      </Row>)}
      {!worktrees.data.entries.length && <Row title={t('No worktrees in this Codex home')} />}
    </Section>}
    {changes.feedback}
  </>;
}

export function CleanupPane() {
  const t = useT();
  const [weeks, setWeeks] = useState('3'); // Canopy's initial threshold, expressed as last updated.
  const [found, setFound] = useState<Preview>();
  const [ids, setIds] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<{ receipt: Result; entries: PreviewEntry[] }>();
  const action = useSettingAction();
  const selected = found?.entries.filter(item => ids.includes(item.id)) ?? [];
  return <>
    <Section title={t('Chats not updated in recent weeks')}>
      <Row title={t('Weeks since last update')}>
        <input aria-label={t('Weeks since last update')} className="ocs-field" type="number" min="1" max="520"
          value={weeks} onChange={event => { setWeeks(event.target.value); setFound(undefined); }} />
        <button className="ocs-btn" type="button" disabled={action.busy || !/^\d+$/.test(weeks)} onClick={() => void action.run(async () => {
          const preview = await settingsCall(bridge => bridge.previewChats({ action: 'cleanup', weeks: Number(weeks) }));
          setFound(preview);
          setIds(preview.entries.filter(item => !item.blocked).map(item => item.id));
        })}>{t('Review…')}</button>
      </Row>
      {found?.entries.map(item => <Row key={item.id} title={item.label}
        detail={item.updatedAt ? t('Updated {date}', { date: shortDate(new Date(item.updatedAt)) }) : undefined}>
        <input type="checkbox" aria-label={t('Select {name}', { name: item.label })} disabled={item.blocked || action.busy} checked={ids.includes(item.id)}
          onChange={e => setIds(e.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))} />
      </Row>)}
    </Section>
    {found && !found.entries.length && <EmptyState icon="archivebox" title={t('No chats match this age')} />}
    {found && <div className="ocs-actions"><button className="ocs-btn danger" type="button"
      disabled={!found.writable || !selected.length || action.busy} onClick={() => setConfirm(true)}>{t('Delete Chats…')}</button></div>}
    <ActionError error={action.error} />
    <ChangeResult result={result} />
    {found && confirm && <ConfirmChanges title={t('Permanently delete these chats?')} label={t('Delete')} busy={action.busy}
      items={selected} close={() => setConfirm(false)} apply={() => void action.run(async () => {
        try {
          const receipt = await settingsCall(bridge => bridge.applyChats({ token: found.token, ids }));
          setResult({ receipt, entries: selected });
          setFound(undefined);
        } finally { setConfirm(false); }
      })} />}
  </>;
}
