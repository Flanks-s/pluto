// C-L4-8: the first switch after the window opens mounts the new full column cold (production: 94 ms in one frame,
// 25 ms once warm). Most of it is the browser laying out text it has never shaped (the list measures its rows in
// the commit) plus code that has never run. So once, while the window is idle after it opens, every other
// conversation of the Organic view (the brief columns, then the Dock) has the rows its full column would show laid
// out out of sight, a few rows per idle slot, and dropped again: the code runs once, the text is shaped once, the
// transcript's own caches fill (markdown lexing). The box is invisible and off-screen, takes no input, and only rows
// are rendered (no list, no scroller, no column state), so nothing that shows changes. No timer or loop is left
// behind: the last slot ends it. Owner: L1.
import { startTransition, useEffect, useMemo, useState } from 'react';
import { oc, useOC } from '../../store';
import type { ConvId, TranscriptItem } from '../../store/types';
import { READ_MAX, Row } from '../../transcript/TranscriptView';
import { estimate, UnitBuilder } from '../../transcript/units';
import { lyricsMoving, onLyricsRest } from '../../transcript/lyricSheet';
import { columnMotion, liveColumn } from '../layout/columnMotion';

/** Rows the list shows at the bottom of a column when it becomes the full one (a window's worth and its overscan). */
const WARM_ROWS = 24;
/** Rows added per idle slot: each slot stays a short frame. */
const STEP = 2;
const NONE: TranscriptItem[] = [];
const noop = () => {};

interface Job { id: ConvId; w: number; upto: number; last: number }

/** Once per page: the warm-up is for the first switches after the window opens. */
let started = false;

type Idle = (f: (d: IdleDeadline) => void, o?: IdleRequestOptions) => number;

/** The list's rows of one conversation, rendered the way TranscriptView renders them, without the list. */
function WarmRows({ conv, upto }: { conv: ConvId; upto: number }) {
  const items = useOC(s => s.conversations[conv]?.items ?? NONE);
  const streamingId = useOC(s => s.conversations[conv]?.streamingItemId);
  const units = useMemo(() => new UnitBuilder().build(items, streamingId), [items, streamingId]);
  return (
    <div className="oc-tr-content">
      {units.slice(-WARM_ROWS).slice(0, upto).map(u => (
        <div key={u.key} className={`oc-row oc-row-${u.kind}`} style={{ paddingTop: u.pad }}>
          <Row unit={u} conv={conv} open={false} live={false} onToggle={noop} />
        </div>
      ))}
    </div>
  );
}

/**
 * S0201-12 (W7-04): every brief column of a live Core window has, from the start, the history its full form shows: a
 * transcript is laid out from its newest page (Core: the newest turn) and asks for older ones once shown, so the first
 * switch to a column flew into a column that was still filling in (real window, the user's data: the history came in
 * ~330 ms after the click, every row moved, the pieces flew after their words). While the window is idle, each brief
 * column's conversation gets older pages, one at a time, until its rows' estimated height (the list's own estimate, at
 * the full column's reading width) fills two screens, as the transcript's own prefetch would (paging.ts: two
 * viewports), or it has no older history. Once, while the window idles: never during a motion, never for the column
 * under the pointer, no timer (OC Main 12-03 09:5x; OC Design DESIGN-ANSWER-S0201-12 item 2). What lands never moves a
 * line the brief shows (lyricSheet.ts, brief.ts settledItems).
 */
function useHistoryAhead() {
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: Idle; cancelIdleCallback?: (h: number) => void };
    const ric: Idle = w.requestIdleCallback?.bind(window) ?? (f => window.setTimeout(() => f({ didTimeout: true, timeRemaining: () => 0 }), 200));
    const cancel = w.cancelIdleCallback?.bind(window) ?? window.clearTimeout;
    const builder = new UnitBuilder();
    /** Columns that hold their two screens, or have no older history: never looked at again. */
    const done = new Set<ConvId>();
    let handle = 0;
    let waiting: (() => void) | null = null;
    // Waits for one event (the motion's end, the pointer leaving a column), then looks again: no timer, no loop.
    const after = (attach: (go: () => void) => () => void) => {
      if (waiting) return;
      const off = attach(() => { off(); waiting = null; schedule(); });
      waiting = off;
    };
    const step = () => {
      handle = 0;
      const s = oc();
      if (s.source !== 'live-core' || s.mode !== 'organic' || s.core?.status !== 'connected') return;
      // Never during a motion (a switch, a resize): after it.
      if (columnMotion.moving) {
        after(go => columnMotion.onFrame(() => { if (!columnMotion.moving) go(); }));
        return;
      }
      // Nor while a brief's lyrics spring (a new lyric rising, a page turning): after they rest.
      if (lyricsMoving()) { after(onLyricsRest); return; }
      const full = s.layout.full ? liveColumn(s.layout.full) : undefined;
      const width = Math.min(Math.round(full?.fullBody.w ?? 640) - 8, READ_MAX);
      const want = 2 * window.innerHeight;
      for (const id of s.layout.columns) {
        if (id === s.layout.full || done.has(id)) continue;
        const h = s.coreHistory[id];
        if (!h?.ready || h.loading || h.error) continue;
        const c = s.conversations[id];
        if (!c) continue;
        let height = 0;
        for (const u of builder.build(c.items, c.streamingItemId)) { height += estimate(u, width); if (height >= want) break; }
        if (height >= want || !h.hasOlder) { done.add(id); continue; }
        // Never under the pointer: the brief the user is looking at takes its history once the pointer has left it.
        const clip = document.querySelector<HTMLElement>(`.oc-col-clip[data-col="${CSS.escape(id)}"]`);
        if (clip?.matches(':hover')) {
          after(go => { clip.addEventListener('pointerleave', go, { once: true }); return () => clip.removeEventListener('pointerleave', go); });
          continue;
        }
        s.loadCoreHistory?.(id, true);
        return;
      }
    };
    const schedule = () => { if (!handle) handle = ric(step, { timeout: 2000 }); };
    // Again as each page lands (its history state changes), the columns change or Core connects.
    const off = useOC.subscribe((s, p) => {
      if (s.coreHistory !== p.coreHistory || s.layout !== p.layout || s.core?.status !== p.core?.status) schedule();
    });
    schedule();
    return () => { off(); waiting?.(); if (handle) cancel(handle); };
  }, []);
}

export function ColumnPrewarm() {
  useHistoryAhead();
  const [job, setJob] = useState<Job | null>(null);
  useEffect(() => {
    if (started) return;
    const w = window as Window & { requestIdleCallback?: Idle; cancelIdleCallback?: (h: number) => void };
    const ric: Idle = w.requestIdleCallback?.bind(window) ?? (f => window.setTimeout(() => f({ didTimeout: true, timeRemaining: () => 0 }), 50));
    const cancel = w.cancelIdleCallback?.bind(window) ?? window.clearTimeout;
    let queue: ConvId[] | null = null;
    let cur: Job | null = null;
    let handle = 0;
    const step = () => {
      // Marked when it really starts (StrictMode runs this effect twice in development; the first run is cancelled).
      started = true;
      const s = oc();
      if (s.mode !== 'organic') { startTransition(() => setJob(null)); return; }
      queue ??= [...s.layout.columns.filter(id => id !== s.layout.full), ...s.layout.dock];
      if (cur && cur.upto < cur.last) cur = { ...cur, upto: cur.upto + STEP };
      else {
        const id = queue.shift();
        if (!id) { startTransition(() => setJob(null)); return; }
        // At the full column's reading width (the width its rows get when it becomes the full one).
        const full = s.layout.full ? liveColumn(s.layout.full) : undefined;
        // A conversation has at most one row per item and the footer.
        const last = Math.min(WARM_ROWS, (s.conversations[id]?.items.length ?? 0) + 1);
        cur = { id, w: Math.round(full?.fullBody.w ?? 640), upto: STEP, last };
      }
      const next = cur;
      startTransition(() => setJob(next));
      // The next slot after React has rendered this one and the browser has laid it out.
      handle = ric(step, { timeout: 4000 });
    };
    handle = ric(step, { timeout: 4000 });
    return () => cancel(handle);
  }, []);
  if (!job) return null;
  return (
    <div className="oc-col-prewarm" aria-hidden inert>
      <div className="oc-tr" style={{ width: job.w }}>
        <WarmRows key={job.id} conv={job.id} upto={job.upto} />
      </div>
    </div>
  );
}
