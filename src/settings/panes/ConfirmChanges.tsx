import type { PreviewEntry, Result } from '../coreSettingsR2';
import { plural, tr, useLang, useT } from '../../i18n';
import { ConfirmSheet } from './CoreControls';

export function ConfirmChanges({ title, label, busy, items, close, apply }: {
  title: string; label: string; busy: boolean; items: PreviewEntry[]; close: () => void; apply: () => void;
}) {
  const t = useT();
  return <ConfirmSheet title={title} label={label} busy={busy} close={close} confirm={apply} text={
    <ul className="ocs-preview-list">
      {items.map(item => <li key={item.id}>
        {item.dirty ? t('{name} (uncommitted changes)', { name: item.label }) : item.label}
      </li>)}
    </ul>
  } />;
}

export function ChangeResult({ result }: { result: { receipt: Result; entries: PreviewEntry[] } | undefined }) {
  const lang = useLang();
  if (!result) return null;
  const { receipt, entries } = result;
  const labels = new Map(entries.map(item => [item.id, item.label]));
  return <>
    {!!receipt.changed.length && <p className="ocs-note" role="status">
      {plural(receipt.changed.length, '1 item changed.', '{n} items changed.', undefined, lang)}
    </p>}
    {!!receipt.failed.length && <div className="ocs-availability" role="alert">
      <div><b>{plural(receipt.failed.length, '1 item needs attention', '{n} items need attention', undefined, lang)}</b>
        <ul>{receipt.failed.map(item => <li key={item.id}>{labels.get(item.id) ?? item.id} — {tr(item.error)}</li>)}</ul>
      </div>
    </div>}
  </>;
}
