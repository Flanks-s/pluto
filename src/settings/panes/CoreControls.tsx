import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Row, Section, Sym, ui } from '../controls';
import { isMac } from '../../shell/keys';
import webLinks from '../../../electron/settings-links.json';
import { settingsCall, type WebDestination } from '../coreSettings';
import { tr, useT } from '../../i18n';
import './corePanes.css';

export function useResource<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [state, setState] = useState<{ loading: boolean; error?: string }>({ loading: true });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setState({ loading: true });
    void load().then(value => {
      if (!current) return;
      setData(value);
      setState({ loading: false });
    }, error => {
      if (current) setState({ loading: false, error: error.message });
    });
    return () => { current = false; };
  }, [attempt, load]);
  return { data, setData, ...state, retry: () => setAttempt(n => n + 1) };
}

export function useSettingAction() {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError(undefined);
    try { await action(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}

// An error line shows `tr(error)`: our own messages travel as English msgids (thrown by the panes, the bridge or
// Electron) and are translated when drawn; text Core sends that is not a msgid passes through unchanged.
export function LoadStatus({ loading, error, retry }: { loading: boolean; error?: string; retry: () => void }) {
  const t = useT();
  if (loading) return <p className="ocs-availability" role="status">{t('Loading from Core…')}</p>;
  if (!error) return null;
  return <p className="ocs-availability" role="alert"><span>{tr(error)}</span>
    <button type="button" className="ocs-btn" onClick={retry}>{t('Reload')}</button></p>;
}
export function ActionError({ error, reload }: { error?: string; reload?: () => void }) {
  const t = useT();
  return error && <p className="ocs-availability" role="alert">{tr(error)}
    {reload && <button type="button" className="ocs-btn" onClick={reload}>{t('Reload')}</button>}</p>;
}
export function EmptyState({ icon, title }: { icon: string; title: string }) {
  return <div className="ocs-empty"><Sym name={icon} /><b>{title}</b></div>;
}
export function Footnote({ children }: { children: ReactNode }) {
  return <p className="ocs-note core-footnote">{children}</p>;
}
export function LocalDevice() {
  const t = useT();
  return <Section><Row title={t('Device')}>
    <span className="ocs-value">{isMac ? t('This Mac') : t('This device')}</span>
  </Row></Section>;
}
export function WebButton({ destination, children, danger }: { destination: WebDestination; children: ReactNode; danger?: boolean }) {
  const action = useSettingAction();
  const className = `ocs-btn${danger ? ' danger' : ''}`;
  if (!window.ocCoreSettings) return <a className={className} href={webLinks[destination]}
    target="_blank" rel="noopener noreferrer">{children}<Sym name="square.and.arrow.up" /></a>;
  return <>
    <button type="button" className={className} disabled={action.busy}
      onClick={() => void action.run(() => settingsCall(bridge => bridge.openWeb(destination)))}>
      {children}<Sym name="square.and.arrow.up" />
    </button>
    <ActionError error={action.error} />
  </>;
}

export function ConfirmSheet({ title, text, label, busy, close, confirm }: {
  title: string; text: ReactNode; label: string; busy: boolean; close: () => void; confirm: () => void;
}) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    ui.sheetOpen = true;
    element?.showModal();
    return () => {
      element?.close();
      ui.sheetOpen = false;
    };
  }, []);
  return <dialog ref={dialog} className="ocs-confirm" aria-labelledby="ocs-confirm-title" aria-describedby="ocs-confirm-text"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <Sym name="exclamationmark.shield.fill" />
    <b id="ocs-confirm-title">{title}</b>
    <div id="ocs-confirm-text" className="ocs-confirm-text">{text}</div>
    <div className="ocs-confirm-actions">
      <button type="button" className="ocs-btn" autoFocus disabled={busy} onClick={close}>{t('Cancel')}</button>
      <button type="button" className="ocs-btn danger" disabled={busy} onClick={confirm}>{busy ? t('Working…') : label}</button>
    </div>
  </dialog>;
}
