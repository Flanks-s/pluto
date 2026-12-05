// Peek: a look at a Dock conversation without moving it. A feathered glass halo above its orb with the planet, its
// header island, the latest steps as lyrics and a Reply… bubble. The backdrop shares the Canopy model picker's
// blur and washes (W2-11, macOS PeekNode); opening: halo, then planet, island, lyrics, reply 30 ms apart (here halo, planet and
// island start together, so the halo never shows as an empty blur: L4 EXPLORE-L4); closing: content first
// (0.07 s), the halo 60 ms later (AutoScenePeek.setPeeking); here both fade together in 0.1 s, for the same reason).
// No stray shapes (M06–M09): every piece is one element that fades with itself; nothing waits for a spring to end,
// and any column change closes Peek at once (M09). Owner: L2.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useOC } from '../../store';
import type { ConvId, TranscriptItem } from '../../store/types';
import { useGeometry } from '../layout/useGeometry';
import { Planet } from '../../celestial/Planet';
import { attentionOf, statusOf } from './status';
import { PeekBody, PeekCapsule } from './PeekBody';
import { dockLive, useEscape, useOutsidePress, useOverlayRoot } from './overlay';
import { bindDockRise } from '../layout/dockRise';
import { EarthOrb } from '../../celestial/EarthOrb';
import { BROWSER_ID, browser, browserColumn, hostOf, pageTitle, useBrowser } from './browser';
import { titleText, useT } from '../../i18n';
import { peekPlanetClick } from './orbRoutes';
import { PageView } from './BrowserColumn';
import { sendFrom } from '../composer/DockBars';
import { CoreWriteFeedback } from '../composer/CoreWriteFeedback';
import { blockedSend, readOnlyThread } from '../../core/controls';
import { HistoryLoading } from '../../transcript/HistoryLoading';
import { useMemoryTranscript } from '../../transcript/paging';
import type { LyricSheet } from '../../transcript/lyricSheet';
import { isSendKey } from '../../settings/sendKey';
import { peekMorph } from './peekMorph';
import '../overlayBackdrop.css';

const EMPTY: TranscriptItem[] = [];
const PEEK = { w: 420, browserW: 400, inset: 8, bottomGap: 8, out: 260 };

/** The card's place for the Dock (dockLive) and for its glass: the one glass of the Q peek and the Peek (W5-26,
 *  S3002-07) is peekMorph's, outside the card; it grows into this card's frame when the card comes and follows it
 *  while it is open. */
function usePeekSurface(hold: boolean, conv: ConvId) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    dockLive.peekHold = hold;
    if (ref.current) dockLive.peekRect = ref.current.getBoundingClientRect();
    // A new frame (the window or the column moved it) moves its glass too.
    peekMorph.placeFull();
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    peekMorph.attach(conv, el);
    const updateBounds = () => { dockLive.peekRect = el.getBoundingClientRect(); peekMorph.placeFull(); };
    // Receipt and lyric rows can reflow independently of this card.
    const observer = new ResizeObserver(updateBounds);
    observer.observe(el);
    const unbind = bindDockRise(r => {
      el.style.setProperty('--peek-rise', `${Math.max(0, r.px).toFixed(2)}px`);
      updateBounds();
    });
    return () => {
      observer.disconnect();
      unbind();
      peekMorph.detach(el);
      dockLive.peekRect = null;
      dockLive.peekHold = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

function leftOfPeek(anchor: number, width: number, viewport: number) {
  return Math.max(PEEK.inset, Math.min(viewport - width - PEEK.inset, anchor - width / 2));
}

export function Peek() {
  const overlay = useOC(s => s.overlay);
  const layoutRev = useOC(s => s.layoutRev);
  const root = useOverlayRoot();
  const openConv = overlay.kind === 'peek' ? overlay.conv : null;
  // W5-09 (S0101-02): a Peek opened from a floating Organic Drawer row stands beside the drawer and closes back to it.
  const fromDrawer = overlay.kind === 'peek' && overlay.from === 'drawer';
  const [shown, setShown] = useState<{ conv: ConvId; leaving: boolean; fromDrawer: boolean } | null>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  // Before paint, so a close that goes back to the Q peek starts in the same frame the overlay closed.
  useLayoutEffect(() => {
    if (openConv) { setShown({ conv: openConv, leaving: false, fromDrawer }); return; }
    const was = shownRef.current;
    setShown(s => (s && !s.leaving ? { ...s, leaving: true } : s));
    // W5-26: closed with the pointer still on its planet (Space, Esc), the Peek shrinks back into its Q peek and goes
    // when that is done; any other close is today's fade (a drawer row's Peek has no Q peek: it always fades).
    let live = true;
    const gone = () => { if (live) setShown(s => (s?.leaving ? null : s)); };
    if (was && !was.leaving && peekMorph.close(was.conv, gone)) return () => { live = false; };
    const t = window.setTimeout(gone, PEEK.out);
    return () => { live = false; clearTimeout(t); };
  }, [openConv, fromDrawer]);

  // A column change (swap, focus, drag) closes Peek at once (M09).
  const rev = useRef(layoutRev);
  useEffect(() => {
    if (rev.current === layoutRev) return;
    rev.current = layoutRev;
    closePeek();
  }, [layoutRev]);

  // A drag starting (L4) closes Peek too: nothing hovers while something is carried (M42).
  const dragging = useOC(s => s.dragging);
  useEffect(() => { if (dragging) closePeek(); }, [dragging]);

  const close = () => closePeek();
  // A Peek opened from a drawer row (W5-09): a press outside it (the drawer included) only closes it, back to the drawer.
  useOutsidePress(!!openConv, t => !!t.closest(fromDrawer ? '.oc-peek' : '.oc-peek, [data-dock-orb], .l4n-tide'), close);
  // Esc is a close by key: with the pointer still on the planet it goes back to the Q peek (W5-26).
  useEscape(!!openConv, () => { peekMorph.byKey = true; close(); });

  if (!root || !shown) return null;
  return createPortal(shown.conv === BROWSER_ID
    ? <BrowserPeek key={shown.conv} leaving={shown.leaving} />
    : <PeekCard key={shown.conv} conv={shown.conv} leaving={shown.leaving} fromDrawer={shown.fromDrawer} />, root);
}

/** Close Peek. One opened from a floating drawer row goes back to that drawer (W5-09: Space, Esc or a press outside
 *  closes the look, not the drawer under it). */
export function closePeek() {
  const s = useOC.getState(), o = s.overlay;
  if (o.kind !== 'peek') return;
  if (o.from === 'drawer' && s.mode === 'organic') s.openOverlay({ kind: 'drawer' });
  else s.closeOverlay();
}

/** A Peek opened from the Organic Drawer stands beside the floating drawer (its stack: left 22, 330 wide; drawer.css)
 *  instead of over a Dock planet, with Peek's own 24 px gap. */
const DRAWER_PEEK_LEFT = 22 + 330 + 24;

function PeekCard({ conv, leaving, fromDrawer = false }: { conv: ConvId; leaving: boolean; fromDrawer?: boolean }) {
  const t = useT();
  const g = useGeometry();
  const c = useOC(s => s.conversations[conv]);
  const readOnly = useOC(s => readOnlyThread(s, conv));
  const sendDisabled = useOC(s => blockedSend(s, conv));
  const steering = useOC(s => s.source === 'live-core' && s.conversations[conv]?.run === 'running');
  const setDraft = useOC(s => s.setDraft);
  const live = useOC(s => s.source === 'live-core');
  const connected = useOC(s => s.core?.status === 'connected');
  const history = useOC(s => s.coreHistory[conv]);
  const sheet = useRef<LyricSheet | null>(null);
  const hovered = useRef(false);
  const mock = useMemoryTranscript(!live ? c?.items ?? EMPTY : EMPTY);
  const items = live ? c?.items ?? EMPTY : mock.items;
  const older = live ? { more: !!history?.hasOlder, loading: history?.loading, error: history?.error } : { more: mock.older };
  const newer = { more: false };
  /** Load the next older page of history; false when there is none or it cannot load now. */
  const requestOlder = (): boolean => {
    if (leaving) return false;
    if (live) {
      if (!history?.hasOlder || history.loading || !connected) return false;
      useOC.getState().loadCoreHistory?.(conv, !!history.ready);
      return true;
    }
    if (!mock.older) return false;
    mock.page('older');
    return true;
  };
  // PageUp / PageDown (and the arrows with the Peek's lines focused), as the brief takes them: while the pointer rests
  // on the Peek's lines or focus is in them, never from a text field it only hovers.
  useEffect(() => {
    if (leaving) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
      const t = e.target as Element | null;
      const mine = !!t?.closest?.(`[data-peek-lines="${CSS.escape(conv)}"]`);
      if (!mine && (!hovered.current || t?.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"]'))) return;
      const toOlder = e.key === 'PageUp' || (mine && e.key === 'ArrowUp');
      const toNewer = e.key === 'PageDown' || (mine && e.key === 'ArrowDown');
      if (!toOlder && !toNewer) return;
      e.preventDefault();
      if (toOlder) sheet.current?.older(); else sheet.current?.newer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [conv, leaving]);
  const [focus, setFocus] = useState(false);
  const ref = usePeekSurface(focus || !!c?.draft, conv);

  const slot = fromDrawer ? undefined : g.dockOrbs.find(o => o.id === conv);
  const col = fromDrawer ? undefined : g.columns.find(x => x.id === conv);
  const anchorX = slot?.cx ?? col?.orb.cx ?? g.viewport.w - PEEK.w / 2;
  // macOS AutoLayout.peek: the column over the orb includes half of each adjacent gap.
  const gap = g.metrics.gap / 2;
  const brief = fromDrawer ? undefined : g.columns.find(({ full, frame }) =>
    !full && frame.x - gap <= anchorX && anchorX <= frame.x + frame.w + gap)?.frame;
  const width = brief?.w ?? Math.min(PEEK.w, g.viewport.w - 2 * PEEK.inset);
  const left = brief?.x ?? (fromDrawer ? leftOfPeek(DRAWER_PEEK_LEFT + width / 2, width, g.viewport.w)
    : leftOfPeek(anchorX, width, g.viewport.w));
  const dockTop = g.dockRow.y - PEEK.bottomGap;
  const position = {
    left, width, '--peek-bottom': `${g.viewport.h - dockTop}px`,
    '--peek-room': `${dockTop - (brief ? 0 : g.metrics.topInset)}px`,
  } as CSSProperties;

  if (!c) return null;
  const st = statusOf(c), att = attentionOf(c);
  return (
    <div ref={ref} className={`oc-peek${brief ? ' oc-peek-brief' : ''}${leaving ? ' out' : ''}`}
      style={position} inert={leaving}>
      <div className="oc-peek-planet oc-pk-in" role="button" aria-label={t('Open the conversation and its details')}
        data-peek-planet={conv} onClick={e => peekPlanetClick(conv, e.currentTarget)}>
        <Planet conv={conv} size={44} variant="peek" satellites />
      </div>
      <PeekCapsule conv={conv} title={titleText(c.title, t)} className="oc-pk-in2" lead={st.dots ? { kind: 'dots' }
        : att && att.tone !== 'blue' ? { kind: 'mark', tone: att.tone, mark: att.mark } : null} />
      <div className="oc-peek-history oc-pk-in3">
        <div className="oc-peek-lyrics" tabIndex={0} data-peek-lines={conv} aria-label={t('Lines')}
          onPointerEnter={() => { hovered.current = true; }} onPointerLeave={() => { hovered.current = false; }}
          onWheel={e => {
            if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return;
            sheet.current?.wheel(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? e.currentTarget.clientHeight : 1));
          }}>
          <div className="oc-peek-lyrics-in">
            {/* W5-24: the brief's body, not the Dock's lyric lines (no `Ran …` rows; S3002-02, PeekBody.tsx). S0201-08
                (C 0.2): approvals and questions are the body's "for you" covers, so the request rows under it are gone, as
                under the brief (S0102-D2). */}
            <PeekBody conv={conv} c={c} items={items} sheetRef={sheet} onOldest={requestOlder}
              loadingOlder={!!older.loading} />
            {!c.pending && <div className={`oc-ly-status oc-tone-${st.tone}`}>{st.text}</div>}
          </div>
        </div>
        <HistoryLoading older={older} newer={newer} opening={live && !history?.ready} retry={() => { requestOlder(); }} />
      </div>
      <div className="oc-peek-reply-area oc-pk-in4">
        <CoreWriteFeedback id={conv} />
        <div className={`oc-peek-reply${focus ? ' focus' : ''}`}>
          <input type="text" readOnly={readOnly} placeholder={readOnly ? t('Read-only mode') : t('Reply…')} aria-label={readOnly ? t('Read-only mode') : t('Reply')} value={c.draft} data-dock-editor
            onChange={e => setDraft(conv, e.target.value)}
            onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (isSendKey(e.nativeEvent)) {
                e.preventDefault();
                sendFrom(conv, e.isTrusted && !e.repeat);
              }
            }} />
          {c.draft.trim() && (
            <button type="button" className="oc-peek-send" aria-label={steering ? t('Steer') : t('Send')} disabled={sendDisabled}
              onMouseDown={e => e.preventDefault()} onClick={e => sendFrom(conv, e.isTrusted)}>
              <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden><path d="M7 11.5v-9M3.2 6.3 7 2.5l3.8 3.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** The browser's Peek: the Earth, its address, the page small, and its tabs (W15). */
function BrowserPeek({ leaving }: { leaving: boolean }) {
  const t = useT();
  const g = useGeometry();
  const b = useBrowser();
  const ref = usePeekSurface(false, BROWSER_ID);
  const width = Math.min(PEEK.browserW, g.viewport.w - 2 * PEEK.inset);
  const anchorX = g.browserOrb?.cx ?? g.viewport.w - width / 2;
  const left = leftOfPeek(anchorX, width, g.viewport.w);
  const bottom = g.viewport.h - (g.dockRow.y - PEEK.bottomGap);
  const page = browser.page();
  return (
    <div ref={ref} className={`oc-peek oc-peek-browser${leaving ? ' out' : ''}`} style={{ left, bottom, width }} inert={leaving}>
      <div className="oc-peek-planet oc-pk-in">
        <EarthOrb size={44} moons={b.tabs.filter(t => t.id !== b.current).map(t => t.id)} dir={Math.PI} />
      </div>
      <div className="oc-peek-isl oc-pk-in2"><span className="oc-peek-isl-t">{page.url ? hostOf(page.url) : t('browser|New Tab')}</span><span className="oc-chev">›</span></div>
      <div className="br-peek-page oc-pk-in3" onClick={() => { useOC.getState().closeOverlay(); browserColumn.set(true); }}><PageView page={page} /></div>
      <div className="br-peek-tabs oc-pk-in4">{pageTitle(page)}{b.tabs.length > 1 ? ` · ${t('{n} tabs', { n: b.tabs.length })}` : ''}</div>
    </div>
  );
}
