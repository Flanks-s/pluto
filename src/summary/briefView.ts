import { create } from 'zustand';
import { oc, useOC, type OCState } from '../store';
import type { ConvId } from '../store/types';
import { onReset, register } from '../debug/api';

export type BriefBody = 'smart' | 'original';

const MOCK_KEY = 'oc-mock:briefView';
const keyOf = (s: Pick<OCState, 'source' | 'coreScope'>) =>
  s.source === 'mock' ? MOCK_KEY : s.coreScope ? `${s.coreScope}:briefView` : null;

const useViews = create<{ key: string | null; original: Record<ConvId, true> }>(() => ({ key: null, original: {} }));

function load(key: string | null) {
  let original: Record<ConvId, true> = {};
  try {
    const saved = key ? JSON.parse(localStorage.getItem(key) ?? 'null') : null;
    if (Array.isArray(saved)) original = Object.fromEntries(saved.filter(x => typeof x === 'string').map(x => [x, true]));
  } catch { /* unreadable or blocked storage: Smart everywhere */ }
  useViews.setState({ key, original });
}

load(keyOf(oc()));
useOC.subscribe((next, prev) => {
  if (next.source !== prev.source || next.coreScope !== prev.coreScope) load(keyOf(next));
});
onReset(() => {
  if (oc().source !== 'mock') return;
  try { localStorage.removeItem(MOCK_KEY); } catch { /* optional */ }
  load(MOCK_KEY);
});

export function useBriefBody(conv: ConvId): BriefBody {
  return useViews(s => (s.original[conv] ? 'original' : 'smart'));
}

export function briefBodyOf(conv: ConvId): BriefBody {
  return useViews.getState().original[conv] ? 'original' : 'smart';
}

export function setBriefBody(conv: ConvId, body: BriefBody) {
  const { key, original } = useViews.getState();
  if ((body === 'original') === !!original[conv]) return;
  const next = { ...original };
  if (body === 'original') next[conv] = true; else delete next[conv];
  useViews.setState({ original: next });
  try { if (key) localStorage.setItem(key, JSON.stringify(Object.keys(next))); } catch { /* lasts this session */ }
}

register('briefBody', (conv?: unknown, body?: unknown) => {
  if (typeof conv === 'string' && (body === 'smart' || body === 'original')) setBriefBody(conv, body);
  return { key: useViews.getState().key, original: Object.keys(useViews.getState().original) };
});
