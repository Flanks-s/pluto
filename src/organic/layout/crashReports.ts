import { useEffect, useState } from 'react';

interface CrashSummary { count: number; next: string | null }
interface CrashBridge {
  summary(): Promise<CrashSummary | null>;
  view(id: string): Promise<string | null>;
  dismiss(id: string): Promise<boolean | null>;
  exportReport(id: string): Promise<'saved' | 'canceled' | null>;
  deleteReport(id: string): Promise<boolean | null>;
  deleteAll(): Promise<boolean | null>;
  showFolder(): Promise<boolean | null>;
  action(name: string): void;
  onChange(fn: () => void): () => void;
}

export const crashReports = (window as Window & { ocCrashReports?: CrashBridge }).ocCrashReports;

export function useCrashSummary() {
  const [summary, setSummary] = useState<CrashSummary | null>();
  useEffect(() => {
    if (!crashReports) return;
    let live = true;
    const refresh = () => {
      void crashReports.summary().then(value => {
        if (live) setSummary(value);
      }, () => { if (live) setSummary(null); });
    };
    const unsubscribe = crashReports.onChange(refresh);
    refresh();
    return () => { live = false; unsubscribe(); };
  }, []);
  return summary;
}

// Only fixed action names go to the crash log. No labels, attribute values or events from text inputs.
export function rememberCrashActions() {
  if (!crashReports) return;
  const controls = [
    ['[data-head-planet]', 'Open orb detail'],
    ['[data-model-label]', 'Open model picker'],
    ['[data-dock-orb]', 'Open Dock orb'],
  ];
  document.addEventListener('click', event => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const target = event.target;
    const control = controls.find(([selector]) => target.closest(selector));
    if (control) crashReports.action(control[1]);
  }, true);
}
