import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Planet } from '../../../celestial/Planet';
import type { ConvId } from '../../../store/types';
import { useT, type Msg } from '../../../i18n';
import './list.css';

export type Tag = '' | 'AUTO' | 'AUTO · WAIT' | 'DOCKED';
/** S0201-14: a tag's words (the Tag value is an id: data-tag and the checks read it). AUTO is Organic's own name. */
const TAG_WORDS: Record<Exclude<Tag, ''>, Msg> = { 'AUTO': 'drawer|AUTO', 'AUTO · WAIT': 'drawer|AUTO · WAIT', 'DOCKED': 'drawer|DOCKED' };
export interface Row { id: ConvId; title: string; tag: Tag; mark?: string; tone?: string; inOrganic: boolean; col: boolean }
export interface Group { key: string; name: string; rows: Row[] }

const ROW_H = 30;
/** The stuck fold: one curve for the rows' height and the scroll (EASE_GW-like settle). */
const FOLD_MS = 260;
const foldEase = (t: number) => 1 - Math.pow(1 - t, 3.2);

// ───── folded folders, remembered (a per-viewer convenience: storage may be unavailable) ─────
const FOLDED_KEY = 'oc.drawer.folded';
function readFolded(): Set<string> {
  try { const v = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]'); return new Set(Array.isArray(v) ? v.filter(x => typeof x === 'string') : []); }
  catch { return new Set(); }
}
function writeFolded(s: Set<string>) { try { localStorage.setItem(FOLDED_KEY, JSON.stringify([...s])); } catch { /* not kept */ } }

/** The title's matched letters (board `parts`). */
function parts(title: string, q: string) {
  if (!q) return [title];
  const out: (string | { hit: string })[] = [], lo = title.toLowerCase();
  let i = 0;
  for (;;) {
    const j = lo.indexOf(q, i);
    if (j < 0) { if (i < title.length) out.push(title.slice(i)); break; }
    if (j > i) out.push(title.slice(i, j));
    out.push({ hit: title.slice(j, j + q.length) });
    i = j + q.length;
  }
  return out;
}

export function DrawerList({ groups, query = '', scrollRef, onEnterRow, onLeaveRow, onContext, onCount }: {
  groups: Group[];
  /** The head's search (editing); '' shows everything. */
  query?: string;
  scrollRef?: (el: HTMLDivElement | null) => void;
  onEnterRow: (id: ConvId) => void;
  onLeaveRow: (id: ConvId) => void;
  onContext: (e: MouseEvent) => void;
  /** Hits and total for the search box's count (board qCount "4 / 27"). */
  onCount?: (hits: number, total: number) => void;
}) {
  const t = useT();
  const q = query.trim().toLowerCase();
  const [folded, setFolded] = useState(readFolded);
  const scroller = useRef<HTMLDivElement | null>(null);
  const setScroller = useCallback((el: HTMLDivElement | null) => { scroller.current = el; scrollRef?.(el); }, [scrollRef]);
  /** A stuck fold in flight: the folder, the rows' height and the scroll distance it takes back. */
  const fold = useRef<{ key: string; h: number; s0: number; d: number } | null>(null);
  const foldRaf = useRef(0);

  let total = 0, hits = 0;
  const shown = groups.map(g => {
    const rows = g.rows.map(r => { const hit = !q || r.title.toLowerCase().includes(q); total++; if (hit) hits++; return { r, hit }; });
    const n = rows.filter(x => x.hit).length;
    return { g, rows, n, shut: !q && folded.has(g.key) };
  });
  useEffect(() => { onCount?.(hits, total); }, [hits, total, onCount]);

  // Which title is stuck (its blur layer): read on scroll and when the list changes; nothing runs at rest.
  // Measured in the list's own frame (offsets, not screen rects): the floating card is tilted.
  const markStuck = useCallback(() => {
    const el = scroller.current, lst = el?.firstElementChild as HTMLElement | null;
    if (!el || !lst) return;
    const base = lst.offsetTop - el.scrollTop;
    for (const grp of lst.querySelectorAll<HTMLElement>(':scope > .oc-drawer-group')) {
      const t = grp.firstElementChild as HTMLElement | null;
      if (!t) continue;
      const st = parseFloat(getComputedStyle(t).top) || 0, top = base + grp.offsetTop;
      // Stuck: the folder's own top has gone above the sticky line while the folder still reaches below it.
      const stuck = top < st - 0.5 && top + grp.offsetHeight > st + 1 && grp.dataset.shut === undefined;
      t.toggleAttribute('data-stuck', stuck);
    }
  }, []);

  const toggle = (key: string, title: HTMLElement) => {
    const el = scroller.current, grp = title.parentElement;
    const willShut = !folded.has(key);
    cancelAnimationFrame(foldRaf.current); foldRaf.current = 0; fold.current = null;
    if (willShut && el && grp && title.hasAttribute('data-stuck')) {
      // Stuck: the scroll takes back how far the folder's top is above the sticky line.
      const st = parseFloat(getComputedStyle(title).top) || 0, lst = el.firstElementChild as HTMLElement;
      const d = st - (lst.offsetTop + grp.offsetTop - el.scrollTop);
      const rows = grp.querySelector<HTMLElement>('.dr-rows');
      fold.current = { key, h: rows ? rows.offsetHeight : 0, s0: el.scrollTop, d: Math.max(0, d) };
    }
    const next = new Set(folded);
    if (willShut) next.add(key); else next.delete(key);
    setFolded(next);
    writeFolded(next);
  };

  // The stuck fold's frames: React has written height 0 (no CSS transition under data-fold); hold the old height and
  // scroll for the first frame, then run both down one curve.
  useLayoutEffect(() => {
    const f = fold.current, el = scroller.current;
    if (!f || !el) return;
    const rows = el.querySelector<HTMLElement>(`.oc-drawer-group[data-dr-folder="${CSS.escape(f.key)}"] .dr-rows`);
    if (!rows) { fold.current = null; return; }
    rows.setAttribute('data-fold', '');
    rows.style.height = `${f.h}px`; el.scrollTop = f.s0;
    const t0 = performance.now();
    const step = (now: number) => {
      const e = foldEase(Math.min(1, (now - t0) / FOLD_MS));
      rows.style.height = `${(f.h * (1 - e)).toFixed(2)}px`;
      el.scrollTop = f.s0 - f.d * e;
      markStuck();
      if (e < 1) { foldRaf.current = requestAnimationFrame(step); return; }
      foldRaf.current = 0; fold.current = null;
      rows.style.height = '0px'; rows.removeAttribute('data-fold');
    };
    foldRaf.current = requestAnimationFrame(step);
  }, [folded, markStuck]);
  useEffect(() => () => cancelAnimationFrame(foldRaf.current), []);
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) { const id = w.requestIdleCallback(markStuck, { timeout: 800 }); return () => w.cancelIdleCallback?.(id); }
    const id = window.setTimeout(markStuck, 300);
    return () => window.clearTimeout(id);
  }, [groups, query, folded, markStuck]);

  return (
    <div className="oc-drawer-scroll" ref={setScroller} onContextMenu={onContext} onScroll={markStuck}>
      <div className="dr-lst">
        {shown.map(({ g, rows, n, shut }) => (
          <div key={g.key} className="oc-drawer-group" data-dr-folder={g.key} data-shut={shut || undefined}
            data-empty={n === 0 || undefined}>
            <button type="button" className="oc-drawer-group-name dr-lhd" aria-expanded={!shut} data-dr-folder-title=""
              title={shut ? t('Show {folder}', { folder: g.name }) : t('Fold {folder}', { folder: g.name })} onClick={e => toggle(g.key, e.currentTarget)}>
              <span className="dr-lhd-name">{g.name}</span>
              <svg className="dr-chev" width="8" height="8" viewBox="0 0 8 8" aria-hidden><path d="M1.6 2.8 4 5.2 6.4 2.8" /></svg>
            </button>
            <div className="dr-rows" style={{ height: shut ? 0 : n * ROW_H }}>
              {rows.map(({ r, hit }) => (
                <div key={r.id} className="oc-drawer-row dr-lrow" data-conv={r.id} data-oc-drawer-row={r.id}
                  data-in={r.inOrganic || undefined} data-miss={hit ? undefined : ''} aria-hidden={hit ? undefined : true}
                  title={r.inOrganic ? undefined : t('Drag onto the UI to add it to Organic')}
                  onPointerEnter={() => onEnterRow(r.id)} onPointerLeave={() => onLeaveRow(r.id)}>
                  <span className="dr-dot"><Planet conv={r.id} size={12} variant="menu" satellites={false} /></span>
                  <span className="oc-drawer-row-title nm">
                    {parts(r.title, q).map((p, i) => (typeof p === 'string' ? p : <mark key={i} className="dr-hi">{p.hit}</mark>))}
                  </span>
                  {r.mark && <span className="oc-drawer-mark" data-tone={r.tone}>{r.mark}</span>}
                  {r.tag && <span className="oc-drawer-tag tg" data-tag={r.tag.startsWith('AUTO') ? 'AUTO' : r.tag}
                    data-col={r.col || undefined}>{t(TAG_WORDS[r.tag])}</span>}
                </div>
              ))}
            </div>
          </div>
        ))}
        {q && hits === 0 && <div className="dr-nohit">{t('No conversations match “{query}”', { query: query.trim() })}</div>}
      </div>
    </div>
  );
}
