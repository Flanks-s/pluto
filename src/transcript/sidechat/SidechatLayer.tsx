// Sidechat02: the moon moves between its parent orbit and a carved reading column.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { isSendKey } from '../../settings/sendKey';
import { oc, useOC } from '../../store';
import { t, titleText, useT } from '../../i18n';
import type { ConvId } from '../../store/types';
import { useGeometry } from '../../organic/layout/useGeometry';
import { bindDockRise } from '../../organic/layout/dockRise';
// L1 (L3-14 make-way): the pane and its bar ride L1's column engine; their CSS enter / leave animations give way to it.
import { bindColumn, columnMotion, liveColumn, type ColumnLive } from '../../organic/layout/columnMotion';
import { barPresence, paneAlpha, paneBarAlpha, paneGroundAlpha } from '../../organic/layout/fades';
import { paneBar } from '../../organic/layout/geometry';
import { TranscriptView } from '../index';
import { sidechatPaneRect, type PaneGeometry } from './geometry';
import { PaneMoon } from './PaneMoon';
import { animateMarginGlass } from './marginFlight';
import './sidechat.css';

/** Sidechat02 ISL_Y 92 / ISL_H 27, label y 140, transcript 16 px inside the pane. */
const CAP = { top: 40, h: 27 };
const OF_TOP = 85;
const BODY_TOP = 94;
const FOOT_H = 40;
const LEAVE_MS = 200;
const RETURN_DELAY_MS = 120;
/** Keep the retiring moon until its flight has returned to the parent. */
const FOLD_MS = 1050;

/**
 * While the pane stands over a column (static v1), that column fades out underneath and comes back after: its body,
 * header, bar, and what L4 draws for it (Pulse / Tide island, the glow in front of it, the empty-column card), so
 * nothing shows through the pane. The store says which column is covered (`sidechatCovering`), for L4 to skip it.
 */
function useCover(id: ConvId | null) {
  useEffect(() => {
    oc().setSidechatCovering(id);
    if (!id) return;
    const q = CSS.escape(id);
    const parts = [`.oc-col-clip[data-col="${q}"]`, `[data-head-planet="${q}"]`, `[data-head-cap="${q}"]`, `.oc-bar[data-bar="${q}"]`,
      `[data-l4-island="${q}"]`, `.l4n-glow:has(+ [data-l4-island="${q}"])`, `[data-l4-empty="${q}"]`];
    const sel = parts.join(', ');
    const all = parts.flatMap(p => [p, `${p} *`]).join(', ');
    const style = document.createElement('style');
    style.dataset.ocSidechatCover = id;
    style.textContent = `${sel} { opacity: 0 !important; transition: opacity 180ms ease !important; } ${all} { pointer-events: none !important; }`;
    document.head.appendChild(style);
    return () => {
      // Let it fade back in once the pane is mostly gone (no two bars' words on top of each other), then drop the
      // rule (inline values from L1's motion apply again).
      style.textContent = `${sel} { transition: opacity ${LEAVE_MS}ms ease ${RETURN_DELAY_MS}ms !important; }`;
      window.setTimeout(() => style.remove(), LEAVE_MS + RETURN_DELAY_MS + 60);
      if (oc().sidechatCovering === id) oc().setSidechatCovering(null);
    };
  }, [id]);
}

/** The narrowest composer that shows the leaving words in a trade (.oc-sc-was: 18 left, 41 right, a glyph or two). */
const WAS_MIN_W = 72;
/** What a composer shows when it is empty. */
const placeholderOf = (hasItems: boolean) => (hasItems ? t('Ask a follow-up…') : t('Ask this sidechat…'));

/** The bud is clipped to the available seam when the neighbouring bars move on different clocks. */
function composerRect(live: ColumnLive) {
  const bar = paneBar(live.bar);
  if (!live.pane || live.pane.overlay) return bar;
  const mid = bar.x + bar.w / 2;
  let left = bar.x, right = bar.x + bar.w;
  for (const view of columnMotion.getViews()) {
    if (view.pane) continue;
    const other = liveColumn(view.id);
    if (!other || barPresence(other) <= 0.08) continue;
    const b = other.bar;
    if (b.y >= bar.y + bar.h || b.y + b.h <= bar.y) continue;
    if (b.x + b.w / 2 < mid) left = Math.max(left, b.x + b.w);
    else right = Math.min(right, b.x);
  }
  return paneBar({ ...live.bar, x: left, w: Math.max(0, right - left) });
}

/**
 * `was`: the sidechat whose composer this one takes over (another sidechat took the pane: a trade). Its words are drawn
 * inside this glass, crossfading with this one's own, so the one glass in that place has words on it in every frame
 * (explore round 3: the leaving words went before the entering ones came, two to five frames of bare glass).
 * `handed`: this one is leaving and another composer has taken over its words.
 */
function PaneComposer({ side, leaving, restW, was, handed }: {
  side: ConvId; bar: PaneGeometry['bar']; leaving: boolean; restW: number; was: ConvId | null; handed: boolean;
}) {
  const tx = useT();
  const draft = useOC(s => s.conversations[side]?.draft ?? '');
  const hasItems = useOC(s => (s.conversations[side]?.items.length ?? 0) > 0);
  const color = useOC(s => s.conversations[side]?.color);
  const running = useOC(s => s.conversations[side]?.run === 'running');
  const quote = useOC(s => s.conversations[side]?.sidechatDraftAnchor?.quote);
  // The taken-over composer's words, as it shows them (its draft, or its placeholder).
  const wasWords = useOC(s => {
    if (!was) return '';
    const c = s.conversations[was];
    return c?.draft ? `d${c.draft}` : `p${placeholderOf((c?.items.length ?? 0) > 0)}`;
  });
  const el = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const wasEl = useRef<HTMLSpanElement>(null);
  const trade = useRef({ was: !!wasWords, handed });
  trade.current = { was: !!wasWords, handed };
  // Rise with the rest of the Dock row (L1's shared value).
  // (L1: not when it stands over the window above the Dock row, `pane.overlay`.)
  const over = useRef(false);
  useLayoutEffect(() => bindDockRise(r => { if (el.current) el.current.style.translate = over.current ? '' : `0 ${-r.px}px`; }), []);
  // L1: where the bar is right now (beside the parent's bar, joined to it by L1's neck); presence fades the glass
  // itself, never an ancestor of it.
  useLayoutEffect(() => {
    const place = () => {
      const live = liveColumn(side);
      const r = el.current;
      if (!live || !r) return;
      over.current = !!live.pane?.overlay;
      const b = composerRect(live);
      r.style.left = `${b.x}px`; r.style.top = `${b.y}px`; r.style.width = `${b.w}px`; r.style.height = `${b.h}px`;
      const a = paneBarAlpha({ ...live, bar: b });
      // Never a bare glass (explore round 2, U31 class): outside a trade the words are at least as present as the glass,
      // so they come in with it as it grows out of the seam and go with it as it folds back; the glass clips them
      // (overflow hidden), which is how they draw in and out with it. In a trade this glass carries the leaving words
      // too (complementary: one of the two is at least half there); a leaving one that handed them over shows none.
      // Outside a trade the words go with the glass whole (the shape's opacity is the glass's): never a glass at .45
      // with its words at .2.
      const { was: hasWas, handed: gave } = trade.current;
      let words = 1, wasA = 0;
      if (live.replacing) {
        // Only a glass wide enough to show the leaving words takes them; a bud out of the seam shows its own arrow.
        if (hasWas && b.w >= WAS_MIN_W) { words = a.words; wasA = 1 - a.words; }
      } else if (live.replaced) words = gave ? 0 : a.words;
      const shape = r.firstElementChild as HTMLElement | null;
      if (shape) {
        // A ghost that handed its words over draws nothing at all: out of sight as a whole (not a see-through layer at 1
        // over the entering glass, which is what readers of opacity would take it for).
        const glassA = live.replaced && gave ? 0 : a.glass;
        shape.style.opacity = glassA >= 1 ? '' : String(glassA);
        shape.classList.toggle('is-ghost', a.ghost);
        for (const k of shape.children) {
          const v = k === wasEl.current ? wasA : words;
          (k as HTMLElement).style.opacity = v >= 1 ? '' : String(v);
        }
      }
      // L1-11: drawn from here on (hidden by CSS until the engine has placed it; React never renders this attribute).
      r.dataset.placed = '';
    };
    place();
    return columnMotion.onFrame(place);
  }, [side, restW]);
  // A new sidechat takes the keyboard (Ctrl+Shift+N, the margin ask, the orb menu: every entry goes through newSidechat).
  const focusMe = useOC(s => s.sidechatFocus === side);
  useLayoutEffect(() => {
    if (!focusMe || leaving) return;
    // Sidechat02 PANE_IN: give the bubble time to grow before the caret appears.
    const t = window.setTimeout(() => {
      if (oc().sidechatFocus !== side) return;
      ta.current?.focus({ preventScroll: true });
      useOC.setState({ sidechatFocus: null });
    }, 160);
    return () => clearTimeout(t);
  }, [focusMe, leaving, side]);
  const stop = running && !draft.trim();
  const send = () => {
    const s = oc();
    if (stop) s.stopRun(side);
    else s.send(side, draft);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      const s = oc();
      const parent = s.conversations[side]?.parentId;
      if (parent) {
        e.preventDefault();
        e.stopPropagation();
        s.openSidechat(parent, null);
      }
    }
    if (isSendKey(e.nativeEvent) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (draft.trim()) send();
    }
  };
  return (
    <div ref={el} className={`oc-sc-bar${leaving ? ' leave' : ''}`} inert={leaving} style={{ '--oc-sc-color': color } as CSSProperties}>
      <div className="oc-sc-bar-shape oc-glass-bar" onClick={() => ta.current?.focus()}>
        <span ref={wasEl} className={`oc-sc-was${wasWords.startsWith('p') ? ' ph' : ''}`} style={{ opacity: 0 }} aria-hidden>
          {wasWords.slice(1)}
        </span>
        {quote && <span className="oc-sc-draft-quote" title={quote}>{quote}</span>}
        <textarea ref={ta} className="oc-sc-ta" rows={1} value={draft} data-dock-editor=""
          placeholder={placeholderOf(hasItems)} tabIndex={leaving ? -1 : undefined}
          onChange={e => oc().setDraft(side, e.target.value)} onKeyDown={onKey} aria-label={tx('Sidechat message')} />
        <button type="button" className="oc-sc-go" disabled={leaving || (!draft.trim() && !stop)}
          aria-label={stop ? tx('Stop sidechat') : tx('Send to the sidechat')} onClick={send}>
          {stop ? <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden>
            <rect x="1.5" y="1.5" width="9" height="9" rx="2" />
          </svg> :
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8 13V3M3.8 7.2 8 3l4.2 4.2" /></svg>}
        </button>
      </div>
    </div>
  );
}

function Pane({ side, parent, geo, leaving, close }: {
  side: ConvId; parent: ConvId; geo: PaneGeometry; leaving: boolean; close: () => void;
}) {
  const tx = useT();
  const c = useOC(s => s.conversations[side]);
  const parentTitle = titleText(useOC(s => s.conversations[parent]?.title ?? ''), tx);
  const el = useRef<HTMLDivElement>(null);
  const restW = geo.pane.w;
  const carrier = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (leaving || !el.current || !carrier.current) return;
    return animateMarginGlass(side, carrier.current, el.current, geo.pane);
  }, [side, leaving, geo.pane]);
  // L1-11: bind again once the pane's element exists (it renders nothing while its conversation is missing), so the
  // engine's write reaches it at once and not on the engine's next frame (which never comes at rest).
  const present = !!c;
  // L1: the pane opens out of the seam beside its parent and folds back into it. Its content keeps its rest width,
  // centred on the pane's live centre and clipped to the live width, so nothing reflows while it opens or closes.
  useLayoutEffect(() => bindColumn(side, 'sc-pane', live => {
    const r = el.current;
    if (!r) return;
    const f = live.frame;
    const cut = Math.max(0, (restW - f.w) / 2);
    r.style.left = `${(f.x + f.w / 2 - restW / 2).toFixed(2)}px`;
    r.style.clipPath = cut > 0.01 ? `inset(0 ${cut.toFixed(2)}px)` : '';
    // Ground first, words after (in a trade the panes crossfade whole).
    const ground = paneGroundAlpha(live);
    const words = live.replaced || live.replacing ? 1 : paneAlpha(live);
    r.style.opacity = ground >= 1 ? '' : String(ground);
    for (const k of r.children) {
      const style = (k as HTMLElement).style;
      style.opacity = words >= 1 ? '' : String(words);
      style.filter = words > 0 && words < 1 && !k.classList.contains('oc-sc-cap')
        ? `blur(${((1 - words) * 7).toFixed(2)}px)` : '';
    }
    // L1-11: drawn from the engine's first write on (hidden by CSS until then: never a frame at its unplaced spot,
    // whichever comes first, React's mount or the engine's entry for the pane).
    r.dataset.placed = '';
  }), [side, restW, present]);
  if (!c) return null;
  const { pane } = geo;
  const answer = c.items.findLast(i => i.kind === 'assistant' && i.id !== c.streamingItemId);
  const sent = answer?.meta?.sentToMain === true;
  const status = c.run === 'running' ? (c.streamingItemId ? tx('Running') : tx('Thinking')) :
    c.run === 'waiting' ? tx('Needs you') : c.run === 'cancelled' ? tx('status|Stopped') : answer ? tx('status|Done') : '';
  const bodyH = pane.h - BODY_TOP - (answer ? FOOT_H : 0);
  return (
    <>
    <div ref={el} className={`oc-sc-pane${leaving ? ' leave' : ''}${geo.carved ? '' : ' overlay'}`}
      inert={leaving} role="complementary" aria-label={tx('Sidechat: {title}', { title: titleText(c.title, tx) })}
      style={{ top: pane.y, width: pane.w, height: pane.h, '--oc-sc-color': c.color } as CSSProperties}>
      <div className="oc-sc-cap" style={{ top: CAP.top, height: CAP.h }}>
        <span className={`oc-sc-dot${c.run === 'running' ? ' running' : ''}`} aria-hidden />
        <span className="oc-sc-title" title={titleText(c.title, tx)}>{titleText(c.title, tx)}</span>
        {status && <span className="oc-sc-status">{status}</span>}
        <button type="button" className="oc-sc-x" aria-label={tx('Close sidechat')} title={tx('Close sidechat')} onClick={close}>
          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
      <div className="oc-sc-of" style={{ top: OF_TOP }}>{tx('Sidechat of {title}', { title: parentTitle })}</div>
      <div className="oc-sc-body" style={{ top: BODY_TOP, left: 16, width: pane.w - 32, height: Math.max(40, bodyH) }}>
        <TranscriptView conv={side} width={pane.w - 32} height={Math.max(40, bodyH)} />
      </div>
      {answer && (
        <div className="oc-sc-foot" style={{ height: FOOT_H }}>
          {sent
            ? <span className="oc-sc-sent">{tx('Sent')}</span>
            : <button type="button" className="oc-sc-tomain" onClick={() => oc().sendSidechatToMain(side)}>{tx('Send to main')}</button>}
        </div>
      )}
    </div>
    <div ref={carrier} className="oc-sc-margin-flight" aria-hidden />
    </>
  );
}

interface Shown { key: string; side: ConvId; parent: ConvId; geo: PaneGeometry; leaving: boolean }

/** The two Split segments at the pane's seam regain round ends in proportion to the gap between them. */
function useSplitSeam(side: ConvId | undefined, parent: ConvId | undefined, columns: ConvId[]) {
  const ids = columns.join(',');
  useLayoutEffect(() => {
    if (!side || !parent) return;
    const list = ids.split(','), i = list.indexOf(parent);
    const a = i === list.length - 1 ? list[i - 1] : parent;
    const b = i === list.length - 1 ? parent : list[i + 1];
    if (!a || !b) return;
    const shape = (id: ConvId) => document.querySelector<HTMLElement>(`.oc-bar[data-bar="${CSS.escape(id)}"] .oc-bar-shape`);
    const left = shape(a), right = shape(b);
    const place = () => {
      const first = liveColumn(a), next = liveColumn(b), pane = liveColumn(side);
      const gap = first && next && pane?.arrangement === 'split' && !pane.pane?.overlay
        ? Math.max(0, next.bar.x - first.bar.x - first.bar.w) : 0;
      const radius = gap > 0.1 ? `${Math.min(24, gap * 0.5)}px` : '';
      left?.style.setProperty('--oc-sc-right-radius', radius);
      right?.style.setProperty('--oc-sc-left-radius', radius);
      left?.toggleAttribute('data-sc-round-right', !!radius);
      right?.toggleAttribute('data-sc-round-left', !!radius);
    };
    place();
    const unbind = columnMotion.onFrame(place);
    return () => {
      unbind();
      left?.removeAttribute('data-sc-round-right');
      right?.removeAttribute('data-sc-round-left');
      left?.style.removeProperty('--oc-sc-right-radius');
      right?.style.removeProperty('--oc-sc-left-radius');
    };
  }, [side, parent, ids]);
}

export function SidechatLayer() {
  const g = useGeometry();
  const mode = useOC(s => s.mode);
  const full = useOC(s => s.layout.full);
  const side = useOC(s => (s.layout.full ? s.sidechatOpen[s.layout.full] : undefined));
  const exists = useOC(s => !!(side && s.conversations[side]));
  const geo = mode === 'organic' && full && side && exists ? sidechatPaneRect(g, full) : null;
  const want = geo && full && side ? { key: `${full}:${side}`, side, parent: full, geo } : null;

  const [shown, setShown] = useState<Shown[]>([]);
  const [closing, setClosing] = useState<ReadonlySet<ConvId>>(() => new Set());
  const timers = useRef(new Map<string, number>());
  const wantKey = want?.key ?? null;
  const geoKey = want ? JSON.stringify(want.geo) : '';
  useLayoutEffect(() => {
    setShown(list => {
      let next = list.map(p => (p.key === wantKey ? p : p.leaving ? p : { ...p, leaving: true }));
      if (want) {
        const at = next.findIndex(p => p.key === want.key);
        if (at >= 0) next[at] = { ...next[at], geo: want.geo, leaving: false };
        else next = [...next, { ...want, leaving: false }];
      }
      return next;
    });
  }, [wantKey, geoKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving panes go once their fade is over.
  useEffect(() => {
    for (const p of shown) {
      if (p.leaving && !timers.current.has(p.key)) {
        timers.current.set(p.key, window.setTimeout(() => {
          timers.current.delete(p.key);
          setShown(list => list.filter(x => !(x.key === p.key && x.leaving)));
        }, FOLD_MS));
      } else if (!p.leaving && timers.current.has(p.key)) {
        clearTimeout(timers.current.get(p.key));
        timers.current.delete(p.key);
      }
    }
  }, [shown]);
  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t); }, []);

  const current = shown.find(p => !p.leaving);
  const lastLeaving = shown.filter(p => p.leaving).at(-1);
  useCover(current?.geo.covers ?? null);
  const seam = current ?? lastLeaving;
  useSplitSeam(seam?.side, seam?.parent, g.columnIds);
  const close = (parent: ConvId, side: ConvId) => {
    const s = oc();
    const other = Object.values(s.conversations).findLast(x =>
      x.parentId === parent && x.id !== side && !closing.has(x.id));
    s.stopRun(side);
    setClosing(prev => new Set(prev).add(side));
    s.openSidechat(parent, other?.id ?? null);
    window.setTimeout(() => {
      const t = oc();
      // Keep the data mounted for the flight. A session deliberately reopened in the meantime stays.
      if (t.sidechatOpen[parent] !== side) t.closeSidechat(side);
      setClosing(prev => {
        const next = new Set(prev);
        next.delete(side);
        return next;
      });
    }, FOLD_MS);
  };

  return (
    <div className="oc-sc-layer">
      {shown.map(p => (
        <div key={p.key}>
          <Pane side={p.side} parent={p.parent} geo={p.geo} leaving={p.leaving} close={() => close(p.parent, p.side)} />
          <PaneMoon side={p.side} parent={p.parent} leaving={p.leaving} closing={p.leaving && closing.has(p.side)} />
          <PaneComposer side={p.side} bar={p.geo.bar} leaving={p.leaving} restW={p.geo.pane.w}
            was={!p.leaving && lastLeaving ? lastLeaving.side : null} handed={p.leaving && !!current} />
        </div>
      ))}
    </div>
  );
}
