// Details (owner L4, batch 16; CANDIDATES L1-04, user 11-27 DECISIONS row 5): a click on the current column's title
// capsule pins its island open to its details, as macOS HeaderIsland.togglePin / IslandGeometry .expanded: a title
// row (a click on it unpins) and a 2 x 2 grid (sub-agents, changes, context, status), each opening its panel under
// the island (macOS: a 360 x 420 popover under the button, IslandPanels). A second click, Esc, or a press outside
// unpins it (one overlay at a time: store overlay 'islandDetails'). Everything reads the store. Words are never cut:
// labels wrap, and the card is as tall as its words need (measured; 116 is macOS's height).
import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { oc, useOC } from '../../store';
import type { Conversation, ConvId } from '../../store/types';
import { useEscape, useOutsidePress } from '../dock/overlay';
import type { NotifyController } from './NotifyController';
import { detailsOf } from './detailsApi';
import { plural, t as tNow, titleText, useT, type Msg, type T } from '../../i18n';

export type DetailPanel = 'subAgents' | 'changes' | 'context' | 'status';
const PANELS: DetailPanel[] = ['subAgents', 'changes', 'context', 'status'];

// ---------- What the island says (macOS HeaderIsland.render: actionButtons[0..3]) ----------

interface FileChange { path: string; name: string; added: number; removed: number }

/** Files this conversation edited, in the order first edited, with their lines added and removed. */
export function changesOf(c: Conversation | undefined): FileChange[] {
  const byPath = new Map<string, FileChange>();
  for (const it of c?.items ?? []) {
    if (it.kind !== 'edit') continue;
    const path = it.text;
    const m = it.meta as { added?: unknown; removed?: unknown } | undefined;
    const f = byPath.get(path) ?? { path, name: path.split('/').pop() || path, added: 0, removed: 0 };
    f.added += typeof m?.added === 'number' ? m.added : 0;
    f.removed += typeof m?.removed === 'number' ? m.removed : 0;
    byPath.set(path, f);
  }
  return [...byPath.values()];
}

/** What the conversation is doing, in a few words (macOS signals.words), in the language of `t`. */
export function statusWords(c: Conversation | undefined, t: T = tNow): string {
  switch (c?.run) {
    case 'running': return t('Working');
    case 'waiting': return c.pending?.question ? t('Asked a question') : t('Needs approval');
    case 'failed': return t('Stopped by an error');
    case 'cancelled': return t('Stopped');
    case 'done': return t('Done');
    default: return c && c.items.length ? t('Done') : t('Nothing yet');
  }
}

/** The four buttons' labels and whether they open anything (macOS: sub-agents and changes only when there are any). */
export function detailLabels(c: Conversation | undefined, t: T = tNow): Record<DetailPanel, { text: string; enabled: boolean }> {
  const subs = c?.subAgents ?? [];
  const running = subs.filter(s => s.run === 'running').length;
  const files = changesOf(c);
  const added = files.reduce((n, f) => n + f.added, 0), removed = files.reduce((n, f) => n + f.removed, 0);
  const pct = Math.round((c?.contextUsed ?? 0) * 100);
  return {
    subAgents: {
      text: running ? t(running === 1 ? '1 sub-agent' : '{n} sub-agents', { n: running })
        : subs.length ? t('{n} done', { n: subs.length }) : t('{n} sub-agents', { n: 0 }),
      enabled: subs.length > 0,
    },
    changes: {
      text: files.length
        ? t(files.length === 1 ? '1 file +{added} −{removed}' : '{n} files +{added} −{removed}', { n: files.length, added, removed })
        : t('No changes'),
      enabled: files.length > 0,
    },
    context: { text: c?.contextKnown === false ? t('Context unavailable') : t('Context {pct}%', { pct }), enabled: c?.contextKnown !== false },
    status: { text: statusWords(c, t), enabled: true },
  };
}

// ---------- Icons (macOS symbols: circle.hexagongrid, doc.text, circle.dashed, sparkle) ----------

function DetailIcon({ panel, context }: { panel: DetailPanel; context?: number }) {
  if (panel === 'context') {
    return <span className="l4n-ic l4n-ic-ring l4d-ic" style={{ ['--p' as string]: `${Math.round((context ?? 0) * 100)}%` }} />;
  }
  return (
    <svg className="l4d-ic" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      {panel === 'subAgents' && (<><circle cx="7" cy="3.6" r="2" /><circle cx="3.6" cy="9.6" r="2" /><circle cx="10.4" cy="9.6" r="2" /></>)}
      {panel === 'changes' && (<><path d="M3.5 1.5h4.6L10.5 4v8.5h-7z" /><path d="M5.5 7h3M5.5 9.5h3" /></>)}
      {panel === 'status' && <path d="M7 1.5 8.3 5.7 12.5 7 8.3 8.3 7 12.5 5.7 8.3 1.5 7 5.7 5.7Z" />}
    </svg>
  );
}

// ---------- The card in the island (the Pulse's 'details' layer) ----------

export function DetailsCard({ conv, ctl }: { conv: ConvId; ctl: NotifyController }) {
  const t = useT();
  const title = titleText(useOC(s => s.conversations[conv]?.title ?? ''), t);
  // One string, so the card re-renders only when what it shows changes (not on every streamed character); the labels
  // are in the current language (a switch re-renders the card through useT, and the key changes with it).
  const key = useOC(s => { const c = s.conversations[conv]; const l = detailLabels(c, t); return JSON.stringify([l, c?.contextUsed ?? 0]); });
  const [labels, context] = JSON.parse(key) as [Record<DetailPanel, { text: string; enabled: boolean }>, number];
  const open = useOC(s => (s.overlay.kind === 'islandDetails' && s.overlay.conv === conv ? s.overlay.panel ?? null : null));
  const ref = useCallback((el: HTMLDivElement | null) => ctl.observeDetails(conv, el), [ctl, conv]);
  const toggle = (p: DetailPanel) => {
    const s = oc();
    if (s.overlay.kind !== 'islandDetails' || s.overlay.conv !== conv || !labels[p].enabled) return;
    s.openOverlay({ kind: 'islandDetails', conv, panel: s.overlay.panel === p ? undefined : p });
  };
  return (
    <div className="l4d-card" data-conv={conv} ref={ref}>
      <button type="button" className="l4d-title" data-l4-details-title={conv} aria-label={t('{title}: close the details', { title })}
        onClick={() => { if (detailsOf() === conv) oc().closeOverlay(); }}>
        <span className="l4d-title-t">{title}</span><span className="l4d-chev" aria-hidden>{'⌄'}</span>
      </button>
      <div className="l4d-grid">
        {PANELS.map(p => (
          <button key={p} type="button" className={`l4d-b${open === p ? ' is-open' : ''}`} data-l4-detail={p} disabled={!labels[p].enabled}
            aria-expanded={open === p} onClick={() => toggle(p)}>
            <DetailIcon panel={p} context={context} />
            <span className="l4d-bt">{labels[p].text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- The panel under the island ----------

function SubAgentsPanel({ c }: { c: Conversation }) {
  const t = useT();
  const word = (r: string) => t(r === 'running' ? 'Working' : r === 'done' ? 'Finished' : r === 'failed' ? 'Failed'
    : r === 'waiting' ? 'Needs your approval' : r === 'cancelled' ? 'Stopped' : 'Waiting');
  if (!c.subAgents.length) return <p className="l4d-p">{t('No sub-agents yet.')}</p>;
  return (
    <ul className="l4d-list">
      {c.subAgents.map(a => (
        <li key={a.id} className="l4d-row">
          <span className={`l4d-dot is-${a.run}`} aria-hidden />
          <span className="l4d-row-t">{a.title}</span>
          <span className="l4d-row-s">{word(a.run)}</span>
        </li>
      ))}
    </ul>
  );
}

function ChangesPanel({ c }: { c: Conversation }) {
  const t = useT();
  const files = changesOf(c);
  if (!files.length) return <p className="l4d-p">{t('No changes.')}</p>;
  const added = files.reduce((n, f) => n + f.added, 0), removed = files.reduce((n, f) => n + f.removed, 0);
  return (
    <>
      <p className="l4d-p">{plural(files.length, '1 file', '{n} files')} · <span className="l4d-add">+{added}</span> <span className="l4d-del">{'−'}{removed}</span></p>
      <ul className="l4d-list">
        {files.map(f => (
          <li key={f.path} className="l4d-row">
            <span className="l4d-row-t l4d-mono">{f.name}</span>
            <span className="l4d-row-s"><span className="l4d-add">+{f.added}</span> <span className="l4d-del">{'−'}{f.removed}</span></span>
          </li>
        ))}
      </ul>
    </>
  );
}

function ContextPanel({ c }: { c: Conversation }) {
  const t = useT();
  const p = Math.round(c.contextUsed * 100);
  return (
    <>
      <p className="l4d-big">{t('{pct}% used', { pct: p })}</p>
      <div className="l4d-meter" aria-hidden><i style={{ width: `${Math.min(100, Math.max(0, p))}%` }} className={p >= 90 ? 'is-full' : p >= 80 ? 'is-high' : ''} /></div>
      <p className="l4d-p">{p >= 90 ? t('Nearly full. Older turns are compacted when it fills up.')
        : p >= 80 ? t('Getting full. Older turns are compacted when it fills up.')
        : t('How much of the model’s context this conversation uses.')}</p>
    </>
  );
}

function StatusPanel({ c }: { c: Conversation }) {
  const t = useT();
  const plan = c.plan ?? [];
  const at = plan.findIndex(s => !s.done);
  return (
    <>
      <p className="l4d-big">{statusWords(c, t)}</p>
      {plan.length ? (
        <>
          <p className="l4d-p">{t('Plan · {done} of {total} done', { done: plan.filter(s => s.done).length, total: plan.length })}</p>
          <ol className="l4d-plan">
            {plan.map((s, k) => (
              <li key={s.id} className={s.done ? 'is-done' : k === at ? 'is-now' : ''}>
                <span className="l4d-tick" aria-hidden>{s.done ? '✓' : k === at ? '•' : ''}</span>
                <span>{s.title}</span>
              </li>
            ))}
          </ol>
        </>
      ) : <p className="l4d-p">{t('No plan yet.')}</p>}
    </>
  );
}

const TITLES: Record<DetailPanel, Msg> = { subAgents: 'Sub-agents', changes: 'Changes', context: 'Context', status: 'Status' };

/** The open panel (macOS popover: 360 wide, at most 420 tall, under its button), kept inside its column and the
 *  window. Mounted once by NotifyLayer; it follows the island every frame while open. Also owns the details' Esc and
 *  press-outside (both unpin; a press outside does nothing else, U19). */
// S0102-10 (W6-17): memo (no props): its parent's renders (a Dock frame, a notice scene) no longer render it.
export const DetailsPanel = memo(function DetailsPanel() {
  const t = useT();
  const ov = useOC(s => s.overlay);
  const conv = ov.kind === 'islandDetails' ? ov.conv : null;
  const panel = ov.kind === 'islandDetails' ? ov.panel ?? null : null;
  const c = useOC(s => (conv ? s.conversations[conv] : undefined));
  const el = useRef<HTMLDivElement>(null);
  const [, bump] = useState(0);
  const close = () => { if (detailsOf()) oc().closeOverlay(); };
  useEscape(!!conv, close);
  useOutsidePress(!!conv, t => !!conv && !!t.closest(`[data-l4-island="${CSS.escape(conv)}"], .l4d-panel`), close);
  useLayoutEffect(() => {
    if (!conv || !panel) return;
    let raf = 0;
    const place = () => {
      const p = el.current, island = document.querySelector<HTMLElement>(`[data-l4-island="${CSS.escape(conv)}"]`);
      const btn = island?.querySelector<HTMLElement>(`[data-l4-detail="${panel}"]`);
      const col = document.querySelector<HTMLElement>(`.oc-col-clip[data-col="${CSS.escape(conv)}"]`);
      if (p && island && btn) {
        const root = (p.offsetParent as HTMLElement | null)?.getBoundingClientRect() ?? { left: 0, top: 0 };
        const ir = island.getBoundingClientRect(), br = btn.getBoundingClientRect();
        const cr = col?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth };
        const lo = Math.max(8, cr.left + 8), hi = Math.min(window.innerWidth - 8, cr.right - 8);
        const w = Math.min(360, hi - lo);
        const x = Math.max(lo, Math.min(hi - w, br.left + br.width / 2 - w / 2));
        const y = ir.bottom + 8;
        p.style.width = `${w}px`;
        p.style.maxHeight = `${Math.max(120, Math.min(420, window.innerHeight - y - 12))}px`;
        p.style.transform = `translate3d(${(x - root.left).toFixed(1)}px,${(y - root.top).toFixed(1)}px,0)`;
        p.style.visibility = '';
      }
      raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  }, [conv, panel]);
  // Re-render on resize (the column's width changes the panel's).
  useLayoutEffect(() => { const r = () => bump(n => n + 1); window.addEventListener('resize', r); return () => window.removeEventListener('resize', r); }, []);
  if (!conv || !panel || !c) return null;
  return (
    <div ref={el} className="l4d-panel l4-glass" data-l4-panel={panel} data-conv={conv} role="dialog" aria-label={t(TITLES[panel])} style={{ visibility: 'hidden' }}>
      <h3 className="l4d-h">{t(TITLES[panel])}</h3>
      {panel === 'subAgents' && <SubAgentsPanel c={c} />}
      {panel === 'changes' && <ChangesPanel c={c} />}
      {panel === 'context' && <ContextPanel c={c} />}
      {panel === 'status' && <StatusPanel c={c} />}
    </div>
  );
});
