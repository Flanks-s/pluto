// Notify layer (W10, W13), owner L4: Pulse islands over the column headers, Tide capsules in the Dock row,
// identity-coloured glows, the empty-conversation placeholder and new-planet arrivals. NotifyController writes all
// motion; a closed island is display: none, so nothing of it is ever drawn at rest.
import { OverlayBoundary } from '../SurfaceBoundary';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Planet } from '../../celestial/Planet';
import { useOC } from '../../store';
import { LiveRequestActions } from './LiveRequestActions';
import type { ConvId } from '../../store/types';
import { NotifyController, pillWords, type IslandDom, type NotifyScene } from './NotifyController';
import { noticeText, type Notice } from './notices';
import { titleText, useT } from '../../i18n';
import { DetailsCard, DetailsPanel } from './Details';
import { installNotifyDemo } from './demo';
import { EmptyColumns } from './EmptyColumn';
import { Arrivals } from './Arrivals';
import { ActivityCheck, ActivityRing, CountRoll, countText } from './ActivityMarks';
import { onDebugReset } from './reset';
import { dragController } from '../drag/DragLayer';
import { headerCapsuleClick } from '../columns/columnClicks';
import { isOrbSwapClick } from '../dock/orbRoutes';
import { geo } from '../drag/seats';
import '../drag/drag.css';
import './notify.css';

function Icon({ n }: { n: Notice }) {
  switch (n.kind) {
    case 'approval': return <span className="l4n-ic l4n-ic-ask">!</span>;
    case 'question': return <span className="l4n-ic l4n-ic-ask">?</span>;
    case 'retryingError': case 'stoppedError': case 'subFailed': return <span className="l4n-ic l4n-ic-err">!</span>;
    case 'subWaiting': return <span className="l4n-ic l4n-ic-ask">!</span>;
    case 'done': return (
      <span className="l4n-ic l4n-ic-done">
        <svg width="12" height="10" viewBox="0 0 12 10" aria-hidden="true"><path d="M1 5.2 4.3 8.4 11 1.4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
    );
    case 'tests': case 'plan': return <span className="l4n-ic l4n-ic-ring" style={{ ['--p' as string]: `${Math.round((n.progress ?? 0) * 100)}%` }} />;
    // S3002-02 (board 1): the live activity's ring while it runs, its check when ready.
    case 'activity': {
      const a = n.activity;
      if (a?.state === 'failed') return <span className="l4n-ic l4n-ic-err">!</span>;
      return (
        <span className="l4n-ic l4n-ic-activity">
          {a?.state === 'ready' ? <ActivityCheck /> : <ActivityRing frac={a ? a.done / a.total : 0} size={16} />}
        </span>
      );
    }
    default: return (
      <span className="l4n-ic l4n-ic-dots">
        <svg width="16" height="4" viewBox="0 0 16 4" aria-hidden="true"><circle cx="2" cy="2" r="1.6" /><circle cx="8" cy="2" r="1.6" /><circle cx="14" cy="2" r="1.6" /></svg>
      </span>
    );
  }
}

const isErr = (n: Notice) => n.kind === 'retryingError' || n.kind === 'stoppedError' || n.kind === 'subFailed';

function RequestCount({ n }: { n: Notice }) {
  const t = useT();
  const position = n.requestPosition;
  return position && (
    <span className="l4n-request-count">{t('island|{index} of {total}', { index: position.index, total: position.total })}</span>
  );
}

/** S3002-02 (board 1 .la-blm): a Pulse for the live activity: its ring, the conversation over what it does
 *  ("Smart summary", then "Smart summary ready"), the count at the right while it runs. */
function ActivityLines({ n, title }: { n: Notice; title: string }) {
  const a = n.activity;
  return (
    <>
      <div className="l4n-text" data-activity-state={a?.state}>
        <div className="l4n-small l4n-title"><span className="l4n-title-t">{title}</span></div>
        <div className="l4n-mainrow">
          <span className={a?.state === 'failed' ? 'l4n-main l4n-err' : 'l4n-main'}>{noticeText(n)}</span>
        </div>
      </div>
      {a?.state === 'running' && <CountRoll text={countText(a)} />}
    </>
  );
}

/** Conversation title above the notice, with an optional clock beside the notice. */
function Lines({ n, title, clock }: {
  n: Notice; title: string; clock?: (el: HTMLSpanElement | null) => void;
}) {
  const err = isErr(n);
  return (
    <div className="l4n-text">
      <div className={`l4n-small l4n-title${n.requestPosition ? ' l4n-request-heading' : ''}`}>
        <span className="l4n-title-t">{title}</span>
        <RequestCount n={n} />
      </div>
      <div className="l4n-mainrow">
        <span className={err ? 'l4n-main l4n-err' : 'l4n-main'}>{noticeText(n)}</span>
        {clock && <span className="l4n-clock" ref={clock} />}
      </div>
    </div>
  );
}


/** macOS puts two choices directly on the island and uses Answer question to open longer forms. The WebUI opens
 * that form inside the island so switching columns is unnecessary, including when a Tide raises from the Dock. */
function RequestActions({ conv, n, ctl }: { conv: ConvId; n: Notice; ctl: NotifyController }) {
  const t = useT();
  const live = useOC(s => s.source === 'live-core');
  const q = useOC(s => s.conversations[conv]?.pending?.question);
  const rid = n.requestId;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const editor = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (editing) editor.current?.focus({ preventScroll: true });
    else if (restoreFocus.current) { restoreFocus.current = false; opener.current?.focus({ preventScroll: true }); }
  }, [editing]);
  if (live) return <LiveRequestActions key={rid} conv={conv} id={rid} />;
  if (n.kind === 'approval') {
    return (
      <div className="l4n-buttons">
        <button type="button" className="l4n-b" onClick={() => ctl.act(conv, 'cancel', '', rid)}>{t('Cancel')}</button>
        <button type="button" className="l4n-b" onClick={() => ctl.act(conv, 'deny', '', rid)}>{t('Deny')}</button>
        <button type="button" className="l4n-b l4n-go" onClick={() => ctl.act(conv, 'run', '', rid)}>{t('Run')}</button>
      </div>
    );
  }
  const labels = n.options ?? [];
  const open = () => { ctl.openRequest(conv); setEditing(true); };
  const answer = (label: string) => ctl.act(conv, 'answer', label, rid);
  if (editing) {
    return (
      <form className="l4n-answer" data-island-answer
        onSubmit={e => { e.preventDefault(); if (text.trim()) answer(text); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            e.preventDefault(); e.stopPropagation(); restoreFocus.current = true; setEditing(false);
          }
          if (e.key === 'Enter' && e.shiftKey) e.preventDefault();
          if (e.target !== editor.current && /^[1-9]$/.test(e.key)) {
            const label = labels[Number(e.key) - 1];
            if (label) { e.preventDefault(); answer(label); }
          }
        }}>
        {labels.length > 0 && labels.length !== 2 && <div className="l4n-answer-choices">
          {labels.map((label, i) => (
            <button type="button" key={i} className="l4n-b l4n-answer-choice" onClick={() => answer(label)}>
              <span>{`${i + 1}. ${label}`}</span>
              {q?.id === rid && q?.options[i]?.detail && <small>{q.options[i].detail}</small>}
            </button>
          ))}
        </div>}
        <div className="l4n-answer-entry">
          <input ref={editor} value={text} aria-label={t('Your answer')} placeholder={t('Something else…')}
            onChange={e => setText(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault();
            }} />
          <button type="submit" className="l4n-b l4n-go" disabled={!text.trim()}>{t('Send')}</button>
        </div>
      </form>
    );
  }
  if (labels.length !== 2) return (
    <div className="l4n-buttons">
      <button type="button" className="l4n-b" ref={opener} onClick={open}>{t('Answer question')}</button>
    </div>
  );
  return (
    <>
      <div className="l4n-buttons">
        {labels.map((label, k) => (
          <button key={k} type="button" className={k === 1 ? 'l4n-b l4n-go' : 'l4n-b'} title={`${k + 1}: ${label}`}
            onClick={() => answer(label)}>{label}</button>
        ))}
      </div>
      <button type="button" className="l4n-other" ref={opener} onClick={open}>{t('Something else…')}</button>
    </>
  );
}

/**
 * Glows go under the columns (Playground02 .pg-amb sits under the lyrics at z 0): a layer of L4's, put first in the
 * Organic root, so a glow lights the window behind the words and never tints the words themselves.
 */
function useUnderLayer(anchor: HTMLElement | null): HTMLDivElement | null {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = anchor?.closest('.oc-organic');
    if (!root) return;
    const d = document.createElement('div');
    d.className = 'l4-under';
    root.prepend(d);
    setEl(d);
    return () => { d.remove(); };
  }, [anchor]);
  return el;
}

// S0102-10 (W6-17): memo (a scene change for one island rendered every island) and the title only (the conversation
// is a new object on every streamed token).
const IslandView = memo(function IslandView({ conv, ctl, state, under }: { conv: ConvId; ctl: NotifyController; state?: NotifyScene['islands'][string]; under: HTMLDivElement | null }) {
  // S0201-14: the notices' words follow the language (noticeText), so a switch re-renders an island that is out.
  const tl = useT();
  const title = titleText(useOC(s => s.conversations[conv]?.title ?? ''), tl);
  const splitOption = useOC(s => s.overlay.kind === 'splitPick' && s.overlay.candidates.includes(conv));
  const dom = useRef<IslandDom>({ island: null, compact: null, bloom: null, action: null, details: null, planet: null, glow: null, clock: null });
  const current = useOC(s => s.layout.full === conv);
  useLayoutEffect(() => {
    dom.current.compact?.firstElementChild?.classList.toggle('is-current', current);
  }, [current]);
  useEffect(() => {
    ctl.dom.set(conv, dom.current);
    return () => { if (ctl.dom.get(conv) === dom.current) ctl.dom.delete(conv); };
  }, [conv, ctl]);
  const n = state?.notice ?? null;
  const tide = state?.where === 'tide';
  const raisedRef = useCallback((el: HTMLDivElement | null) => ctl.observeRaised(conv, el), [ctl, conv]);
  const pulseRef = useCallback((el: HTMLDivElement | null) => el ? ctl.observePulse(el) : undefined, [ctl]);
  // Each layer keeps the notice it last showed, so a layer that is fading out still has its words: answering a
  // request turns the action layer into the bloom layer, and with one shared notice the outgoing action layer was
  // empty at once (~80 ms of bare Pulse glass after Cancel on the card, explore seed 505).
  const keep = useRef<{ bloom: Notice | null; action: Notice | null; any: Notice | null }>({ bloom: null, action: null, any: null });
  if (n) {
    keep.current.any = n;
    // A Tide's raised card takes a new request only while it is raised: going down after an answer it keeps the one it
    // showed (it read the next question for ~150 ms, with the old question over the new options, batch 15 frames).
    const asks = n.kind === 'approval' || n.kind === 'question';
    if (asks && (!tide || state?.mode === 'action' || !keep.current.action)) keep.current.action = n;
    else if (!asks) keep.current.bloom = n;
  }
  const bn = keep.current.bloom, an = keep.current.action, tn = n ?? keep.current.any;
  // The compact copy has the same action as the column's capsule.
  const onClick = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input, form')) return;
    if (!tide && ctl.isCompactPulse(conv)) { headerCapsuleClick(conv, e); return; }
    // The Tide stands in for the Dock planet, including its swap gesture.
    if (isOrbSwapClick(e) && ctl.altClickIsland(conv)) return;
    ctl.clickIsland(conv, e.clientX, e.clientY);
  };
  // Right-click on a Tide (its planet or its capsule, not its buttons): the conversation's orb menu (L5-12).
  const onMenu = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (ctl.menuIsland(conv, e.clientX)) { e.preventDefault(); e.stopPropagation(); }
  };
  return (
    <>
      {under && createPortal(<div className="l4n-glow" ref={el => { dom.current.glow = el; }} />, under)}
      <div className={`l4n-island l4-glass ${tide ? 'l4n-tide' : 'l4n-pulse'}`} ref={el => { dom.current.island = el; }}
        data-l4-island={conv} onClick={onClick} onContextMenu={onMenu}>
        <div className="l4n-layer l4n-compact" ref={el => { dom.current.compact = el; }} />
        <div className="l4n-layer l4n-bloom" ref={el => { dom.current.bloom = el; }}>
          {bn && !tide && (
            <div className="l4n-row" data-pulse-content="bloom" data-conv={conv} ref={pulseRef}
              data-activity={bn.kind === 'activity' ? bn.activity?.state : undefined}>
              <Icon n={bn} />
              {bn.kind === 'activity' ? <ActivityLines n={bn} title={title} />
                : <Lines n={bn} title={title} clock={el => { dom.current.clock = el; }} />}
            </div>
          )}
          {tn && tide && (() => {
            // The controller picks the word for the slot's full width (never an ellipsis); '' or null: the icon alone.
            const pw = state?.pw ?? '';
            return (
              <div className={pw ? 'l4n-pill' : 'l4n-pill l4n-pill-icon'} data-activity={tn.activity?.state}
                role={tn.requestId ? 'button' : undefined} tabIndex={tn.requestId && state?.mode === 'bloom' ? 0 : undefined}
                aria-label={tn.requestId ? `${title} · ${noticeText(tn)}` : undefined}>
                {(pillWords(tn).icon || !pw) && <Icon n={tn} />}
                {pw && <span className={isErr(tn) ? 'l4n-pw l4n-err' : 'l4n-pw'}>{pw}</span>}
              </div>
            );
          })()}
        </div>
        <div className="l4n-layer l4n-details" ref={el => { dom.current.details = el; }}>
          {!tide && current && <OverlayBoundary kind="islandDetails"><DetailsCard conv={conv} ctl={ctl} /></OverlayBoundary>}
        </div>
        <div className="l4n-layer l4n-action" inert={state?.mode !== 'action'} ref={el => { dom.current.action = el; }}>
          {an && (
            tide ? (
              <div className="l4n-raised" data-conv={conv} ref={raisedRef}>
                <Lines n={an} title={title} />
                <RequestActions key={an.requestId} conv={conv} n={an} ctl={ctl} />
              </div>
            ) : (
              <div className={`l4n-act${an.options?.length === 2 ? ' has-other' : ''}`} data-pulse-content="action" data-conv={conv} ref={pulseRef}>
                <Icon n={an} />
                <div className={`l4n-act-title${an.requestPosition ? ' l4n-request-heading' : ''}`}>
                  <span>{title}</span><RequestCount n={an} />
                </div>
                <div className="l4n-act-text" title={noticeText(an)}>{noticeText(an)}</div>
                <div className="l4n-act-buttons"><RequestActions key={an.requestId} conv={conv} n={an} ctl={ctl} /></div>
              </div>
            )
          )}
        </div>
      </div>
      {/* A Tide's planet rides the capsule's left end while the Dock's own planet is hidden. */}
      {tide && (
        <div className="l4n-planet" data-oc-conv={conv} data-split-option={splitOption || undefined}
          ref={el => { dom.current.planet = el; }}><Planet conv={conv} size={56} variant="dock" /></div>
      )}
    </>
  );
});

export function NotifyLayer() {
  const [scene, setSceneState] = useState<NotifyScene['islands']>({});
  const ctl = useRef<NotifyController | null>(null);
  if (!ctl.current) {
    ctl.current = new NotifyController((patch, sync) => {
      const apply = () => setSceneState(s => ({ ...s, ...patch }));
      if (sync) flushSync(apply); else apply();
    });
  }
  const c = ctl.current;
  const ids = useOC(s => { const l = s.dragPreview ?? s.layout; return [...l.columns, ...l.dock].join('|'); });
  useEffect(() => {
    c.attach();
    const api = window.__oc;
    api?.register('l4.notify', () => c.debug());
    api?.register('l4.notifyReset', () => c.reset());
    api?.register('l4.halos', () => c.columnHalos());
    // tools/explore.mjs: what the geometry shows now (columns in order, Dock planets, the column a sidechat covers).
    api?.register('l4.geo', () => {
      const s = useOC.getState();
      const l = s.dragPreview ?? s.layout;
      const g = geo(l);
      return {
        mode: s.mode, arrangement: l.arrangement, full: l.full, overlay: s.overlay.kind,
        columns: g.columns.map(col => col.id), dock: g.dockOrbs.map(o => o.id), covered: c.covered(),
      };
    });
    // Notification level for tests: a conversation's own (Customize; Reset restores it) or, without conv, Settings'.
    api?.register('l4.notifyLevel', (level: unknown, conv?: unknown) => {
      const st = useOC.getState(), lv = level as 'all' | 'important' | 'off';
      if (typeof conv === 'string') st.patchConversation(conv, { notify: lv } as Parameters<typeof st.patchConversation>[1]);
      else st.setSetting('notifications', lv);
      return `${typeof conv === 'string' ? conv : 'settings'} notifications ${lv}`;
    });
    api?.register('l4.loops', () => ({ notify: c.loopRunning(), drag: (window.__oc?.actions['l4.drag']?.() as { loop?: boolean } | undefined)?.loop }));
    const off = useOC.getState().source === 'mock' ? installNotifyDemo() : () => {};
    // Reset (M-RESET): islands, Tide room, the drag rehearsal and any carry go back to rest with everything else.
    const offReset = onDebugReset(() => { c.reset(); dragController()?.reset(); useOC.getState().resetDrag(); });
    return () => { c.detach(); off(); offReset(); };
  }, [c]);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const under = useUnderLayer(anchor);
  return (
    <div className="l4-notify" ref={setAnchor}>
      <EmptyColumns />
      {ids.split('|').filter(Boolean).map(id => <IslandView key={id} conv={id} ctl={c} state={scene[id]} under={under} />)}
      <OverlayBoundary kind="islandDetails"><DetailsPanel /></OverlayBoundary>
      <Arrivals />
    </div>
  );
}

