// Normie inspector (board .pg-insp): what changed, plan progress, sub-agents, context. Always has content or a
// plain empty line per section (M17: the macOS inspector came up empty after a mode switch).
import { useCallback, useRef } from 'react';
import { useOC, type OCState } from '../store';
import type { Conversation, ConvId } from '../store/types';
import { Spinner } from './bits';
import { effortText } from '../organic/composer/models';
import { useShallow } from 'zustand/react/shallow';
import { useT, type Msg } from '../i18n';

export interface FileChange { path: string; added: number; removed: number }

/** Changed files of a conversation, from its Edited rows (meta.added / removed, plus meta.more for multi-file edits). */
export function changesOf(c: Conversation | undefined): FileChange[] {
  if (!c) return [];
  const byPath = new Map<string, FileChange>();
  const add = (path: string, a: unknown, r: unknown) => {
    const f = byPath.get(path) ?? { path, added: 0, removed: 0 };
    f.added += Number(a) || 0; f.removed += Number(r) || 0;
    byPath.set(path, f);
  };
  for (const it of c.items) {
    if (it.kind !== 'edit') continue;
    add(it.text, it.meta?.added, it.meta?.removed);
    const more = it.meta?.more;
    if (Array.isArray(more)) for (const m of more as { file?: string; added?: number; removed?: number }[]) if (m?.file) add(m.file, m.added, m.removed);
  }
  return [...byPath.values()];
}

const RUN_LABEL: Record<string, Msg> = {
  idle: 'Idle', running: 'Running', waiting: 'Waiting', done: 'status|Done', failed: 'Failed', cancelled: 'Stopped',
};

/** A chat's changes, the same array while they are the same: changesOf runs on every store write, the component renders
 *  only when the list changes (S0102-10, W6-17; it re-rendered on every streamed token). */
export function useChanges(conv: ConvId): FileChange[] {
  const last = useRef<{ key: string; v: FileChange[] } | null>(null);
  const sel = useCallback((s: OCState) => {
    const v = changesOf(s.conversations[conv]), key = JSON.stringify(v);
    if (last.current && last.current.key === key) return last.current.v;
    last.current = { key, v };
    return v;
  }, [conv]);
  return useOC(sel);
}

export function Inspector({ conv, open, rect }: { conv: ConvId; open: boolean; rect: { x: number; y: number; w: number; h: number } }) {
  const t = useT();
  const c = useOC(useShallow(s => {
    const x = s.conversations[conv];
    return x ? { plan: x.plan, subAgents: x.subAgents, contextUsed: x.contextUsed, contextKnown: x.contextKnown, model: x.model } : undefined;
  }));
  const live = useOC(s => s.source === 'live-core');
  const changes = useChanges(conv);
  const plus = changes.reduce((n, f) => n + f.added, 0), minus = changes.reduce((n, f) => n + f.removed, 0);
  const plan = c?.plan ?? [];
  const done = plan.filter(p => p.done).length;
  const current = plan.findIndex(p => p.current);
  const nowIdx = current < 0 ? plan.findIndex(p => !p.done) : current;
  const agents = c?.subAgents ?? [];
  const runningAgents = agents.filter(a => a.run === 'running').length;
  const ctx = Math.round((c?.contextUsed ?? 0) * 100);

  return (
    <section className={`nm-insp${open ? '' : ' closed'}`} aria-label={t('Inspector')} aria-hidden={!open}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
      <div className="nm-insp-sc">
        <div className="nm-insp-h">
          <span>{t('Changes')}</span>
          {changes.length > 0 && <span className="nm-chg-sum"><span className="plus">+{plus}</span><span className="minus">−{minus}</span></span>}
        </div>
        {changes.length === 0 &&
          <div className="nm-insp-none">{live ? t('No changes in loaded history') : t('Nothing changed yet')}</div>}
        {changes.map(f => (
          <div key={f.path} className="nm-insp-f" title={f.path}>
            <span className="nm-path"><span className="nm-path-dir">{dirOf(f.path)}</span>{baseOf(f.path)}</span>
            <span className="plus">+{f.added}</span><span className="minus">−{f.removed}</span>
          </div>
        ))}

        <div className="nm-insp-h">
          <span>{t('Plan')}</span>
          {plan.length > 0 &&
            <span className="nm-insp-num">{t('{n} of {total}', { n: done, total: plan.length })}</span>}
        </div>
        {plan.length === 0 && <div className="nm-insp-none">{/* W6-05 (S0102-08): what is true, like Changes above; never "Plan unavailable" */}
          {live && c?.plan === undefined ? t('No plan in loaded history') : t('No plan for this chat')}</div>}
        {plan.length > 0 && <div className="nm-pbar"><i style={{ width: `${(done / plan.length) * 100}%` }} /></div>}
        {plan.map((p, i) => (
          <div key={p.id} className={`nm-pstep${p.done ? ' done' : i === nowIdx ? ' now' : ''}`}>
            <span className="nm-pdot">{p.done && <svg viewBox="0 0 12 12" width="8" height="8" aria-hidden><path d="M2.5 6.3 5 8.7l4.6-5.2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>
            <span>{p.title}</span>
          </div>
        ))}

        <div className="nm-insp-h">
          <span>{t('Sub-agents')}</span>
          {agents.length > 0 && <span className="nm-insp-num">
            {runningAgents ? t('{n} running', { n: runningAgents }) : `${agents.length}`}</span>}
        </div>
        {agents.length === 0 && <div className="nm-insp-none">{t('No sub-agents')}</div>}
        {agents.map(a => (
          <div key={a.id} className={`nm-agent ${a.run}`}>
            <span className="nm-agent-ic">{a.run === 'running' ? <Spinner size={11} /> : <span className="nm-agent-dot" />}</span>
            <span className="nm-agent-n">{a.title}</span>
            <span className="nm-agent-s">{RUN_LABEL[a.run] ? t(RUN_LABEL[a.run]) : a.run}</span>
          </div>
        ))}

        {/* S0102-04 W6-05: a context Core does not report is not drawn (was "Unavailable"). */}
        {c?.contextKnown !== false && <>
          <div className="nm-insp-h">
            <span>{t('Context')}</span><span className="nm-insp-num">{t('{n}% used', { n: ctx })}</span>
          </div>
          <div className="nm-pbar"><i style={{ width: `${ctx}%` }} /></div>
        </>}
        <div className="nm-insp-meta">{c?.model.name} · {c && effortText(c.model.effort)}</div>
      </div>
    </section>
  );
}

const dirOf = (p: string) => { const i = p.lastIndexOf('/'); return i >= 0 ? p.slice(0, i + 1) : ''; };
const baseOf = (p: string) => { const i = p.lastIndexOf('/'); return i >= 0 ? p.slice(i + 1) : p; };
