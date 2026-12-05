import { useLayoutEffect, useRef, useState } from 'react';
import { useOC } from '../store';
import { crashReports, useCrashSummary } from './layout/crashReports';
import { useT, type Msg } from '../i18n';
import './crashReports.css';

interface Report { id: string; json: string }

export function CrashReports() {
  const t = useT();
  const summary = useCrashSummary();
  const overlayOpen = useOC(s => s.overlay.kind !== 'none');
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const id = summary?.next;

  if (!crashReports) return null;
  const host = crashReports;

  async function reply(id: string, view: boolean) {
    setBusy(true);
    setProblem(false);
    try {
      if (view) {
        const json = await host.view(id);
        if (json === null) setProblem(true);
        else setReport({ id, json });
      } else if (!await host.dismiss(id)) setProblem(true);
    } catch { setProblem(true); }
    finally { setBusy(false); }
  }

  if (report) return <ReportSheet report={report} close={() => setReport(null)} />;
  if (!id || overlayOpen) return null;
  return (
    <div className="oc-crash-notice">
      <div role="status">{problem ? t('Couldn’t open crash reports') : t('Pluto quit unexpectedly last time')}</div>
      <button type="button" disabled={busy} onClick={() => void reply(id, true)}>{t('View report')}</button>
      <button type="button" disabled={busy} onClick={() => void reply(id, false)}>{t('Dismiss')}</button>
    </div>
  );
}

function ReportSheet({ report, close }: { report: Report; close: () => void }) {
  const t = useT();
  const sheet = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  // The status is kept as its msgid and translated at render, so a language change re-words it.
  const [status, setStatus] = useState<Msg | ''>('');
  useLayoutEffect(() => {
    const dialog = sheet.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  async function act(remove: boolean) {
    setBusy(true);
    setStatus('');
    try {
      if (remove) {
        if (await crashReports?.deleteReport(report.id)) close();
        else setStatus('Couldn’t delete the report.');
      } else {
        const result = await crashReports?.exportReport(report.id);
        if (result === 'saved') setStatus('Report exported.');
        else if (result !== 'canceled') setStatus('Couldn’t export the report.');
      }
    } catch { setStatus(remove ? 'Couldn’t delete the report.' : 'Couldn’t export the report.'); }
    finally { setBusy(false); }
  }

  return (
    <dialog ref={sheet} className="oc-crash-sheet" aria-labelledby="oc-crash-title"
      onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
      <header>
        <h2 id="oc-crash-title">{t('Crash report')}</h2>
        <button type="button" onClick={close} disabled={busy} autoFocus>{t('Close')}</button>
      </header>
      <pre tabIndex={0} aria-label={t('Crash report JSON')}>{report.json}</pre>
      <footer>
        <span role="status">{status && t(status)}</span>
        <button type="button" disabled={busy} onClick={() => void act(true)}>{t('Delete')}</button>
        <button type="button" disabled={busy} onClick={() => void act(false)}>{t('Export…')}</button>
      </footer>
    </dialog>
  );
}
