import { create } from 'zustand';
import type { SummaryPart, SummaryUsage } from './options';
import type { IndexStageText } from '../transcript/longindex/indexWire';
import type { ErrorTranslationText } from '../core/errorWire';

type Receipt<T> =
  | { state: 'sending' | 'failed' | 'unknown'; day: string; counted: boolean }
  | { state: 'cancelled'; day: string; counted: true }
  | ({ state: 'ready'; day: string; counted: boolean; usage?: SummaryUsage } & T);

type Entry = Receipt<{ lines: string[]; parts?: SummaryPart[] }>;

export const useSummaryCache = create<{ revision: number }>(() => ({ revision: 0 }));
const changed = () => useSummaryCache.setState(s => ({ revision: s.revision + 1 }));

export function summaryDay() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-');
}

function receipts<T>(prefix: string) {
  const memory = new Map<string, Receipt<T>>();

  function get(key: string): Receipt<T> | undefined {
    const current = memory.get(key);
    if (current) return current;
    try {
      const receipt = JSON.parse(localStorage.getItem(prefix + key) ?? 'null') as Receipt<T> | null;
      // A reservation from another window or before a reload still counts. Its outcome is unknown here.
      return receipt?.state === 'sending' ? { ...receipt, state: 'unknown' } : receipt ?? undefined;
    } catch { return undefined; }
  }

  function keys(namespace: string) {
    const result = new Set<string>();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix + namespace)) result.add(k.slice(prefix.length));
      }
    } catch { /* In-memory receipts are still available. */ }
    for (const key of memory.keys()) if (key.startsWith(namespace)) result.add(key);
    return result;
  }

  function save(key: string, receipt: Receipt<T>, requirePersistence = false) {
    try { localStorage.setItem(prefix + key, JSON.stringify(receipt)); }
    catch (error) { if (requirePersistence) throw error; }
    memory.set(key, receipt);
    changed();
  }

  function remove(key: string) {
    try { localStorage.removeItem(prefix + key); }
    catch { /* A persisted reservation remains counted if it could not be removed. */ }
    memory.delete(key);
    changed();
  }

  window.addEventListener('storage', event => {
    if (event.key === null || event.key.startsWith(prefix)) changed();
  });
  return { get, keys, save, remove };
}

const summaryReceipts = receipts<{ lines: string[]; parts?: SummaryPart[] }>('oc.summary.v1:');
export const indexReceipts = receipts<{ text: IndexStageText }>('oc.index.v1:');
export const errorReceipts = receipts<{ text: ErrorTranslationText }>('oc.error-translation.v1:');
export const { get: cachedSummary, save: saveSummary } = summaryReceipts;

export interface CachedStretch { state: Entry['state']; line?: string; part?: SummaryPart }

/** Older receipts batch lyrics in one request. Resolve them by answer ID when the reader revisits a stretch. */
export function cachedStretches(prefix: string, group: string, ids: readonly string[]) {
  const entries = new Map<string, CachedStretch>();
  const wanted = new Set(ids);
  const examine = (key: string) => {
    if (!key.startsWith(prefix)) return;
    try {
      // Receipts before W5-05 carry no tier: the worker ran them all at the default (standard) tier.
      const [scope, conv, turn, answers, model, effort, tone, speed = 'standard'] =
        JSON.parse(key.slice(prefix.length));
      if (!Array.isArray(answers) || JSON.stringify([scope, conv, turn, model, effort, tone, speed]) !== group) return;
      const entry = cachedSummary(key);
      if (!entry) return;
      answers.forEach((id, index) => {
        if (!wanted.has(id) || entries.get(id)?.state === 'ready') return;
        // A receipt from before W5-18 has lines only: its line is the lead.
        const ready = entry.state === 'ready';
        const line = ready ? entry.lines[index] : undefined;
        const part = ready ? entry.parts?.[index] ?? (line ? { lead: line } : undefined) : undefined;
        entries.set(id, { state: entry.state, line, part });
      });
    } catch { /* An invalid receipt cannot supply a lyric. */ }
  };
  for (const key of summaryReceipts.keys(prefix)) examine(key);
  return entries;
}

export function summaryUsage(mock: boolean) {
  const day = summaryDay();
  const prefix = mock ? 'mock:' : 'live:';
  let count = 0;
  let credits = 0;
  let reported = 0;
  for (const store of [summaryReceipts, indexReceipts, errorReceipts]) {
    for (const key of store.keys(prefix)) {
      const entry = store.get(key);
      if (entry?.day !== day || !entry.counted) continue;
      count++;
      if (entry.state === 'ready' && typeof entry.usage?.credits === 'number') {
        credits += entry.usage.credits;
        reported++;
      }
    }
  }
  return { count, credits: reported === count && reported > 0 ? credits : undefined };
}

/** Keep the cache check, cap check, and durable sending receipt in one synchronous reservation. */
export async function reserveSummary(mock: boolean, admit: () => { cap: number | null } | undefined,
  save: (day: string) => void) {
  const reserve = () => {
    const admitted = admit();
    if (!admitted || (admitted.cap !== null && summaryUsage(mock).count >= admitted.cap)) return;
    const day = summaryDay();
    save(day);
    return day;
  };
  try {
    // The live renderer owns writes. Web Locks also protect reservations when another same-origin window is open.
    return navigator.locks ? await navigator.locks.request('oc-summary-reservation', reserve) : reserve();
  } catch (error) {
    console.warn('[summary] could not reserve a local receipt', error);
  }
}
