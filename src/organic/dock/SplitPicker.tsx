// Split selection uses the real planets and the same layout rehearsal as a drag.
import { useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { oc, useOC } from '../../store';
import type { ConvId } from '../../store/types';
import type { Overlay } from '../../store/slices/overlays';
import { columnMotion } from '../layout/columnMotion';
import { landing } from '../drag/landing';
import { liveRect } from '../drag/seats';
import { useEscape } from './overlay';
import { titleText, useT } from '../../i18n';
import './splitPicker.css';

const OWNER = 'split-picker';
// IslandConstellation03's hover dwell keeps a sweep across the row from auditioning every orb it passes.
const HOVER_ENTER_MS = 120;
const HOVER_LEAVE_MS = 140;
type Pick = Extract<Overlay, { kind: 'splitPick' }>;
type Hit = { id: ConvId; rect: DOMRect };
type Point = { clientX: number; clientY: number };

function distance(rect: DOMRect, { clientX, clientY }: Point) {
  const dx = (clientX - rect.x - rect.width / 2) / (rect.width / 2 + 4);
  const dy = (clientY - rect.y - rect.height / 2) / (rect.height / 2 + 4);
  return Math.hypot(dx, dy);
}

function candidateAt(point: Point): Hit | null {
  let nearest: Hit | null = null;
  let best = 1;
  for (const el of document.querySelectorAll<HTMLElement>('[data-split-option]')) {
    const css = getComputedStyle(el);
    if (css.display === 'none' || css.visibility === 'hidden' || Number(css.opacity) < 0.5) continue;
    const rect = el.getBoundingClientRect();
    const d = distance(rect, point);
    if (d <= best) {
      nearest = { id: el.dataset.ocConv!, rect };
      best = d;
    }
  }
  return nearest;
}

export function SplitPicker({ root, rowTop }: { root: HTMLElement | null; rowTop: number }) {
  const t = useT();
  const pick = useOC(s => s.overlay.kind === 'splitPick' ? s.overlay : null);
  // S0201-02 (W7-01): the picking state is an attribute of the document root, read by splitPicker.css. It was a hidden
  // span matched by `.oc-organic:has([data-split-picking]) …`: every node a column switch inserted under Organic (flight
  // carriers, transcript rows) then re-matched that :has() and restyled the whole Organic tree, ~5,500 elements and
  // 15-30 ms in every frame of the switch (offscreen trace, 12-02).
  const picking = !!pick && !!root;
  useLayoutEffect(() => {
    if (!picking) return;
    document.documentElement.dataset.ocSplitPicking = '';
    return () => { delete document.documentElement.dataset.ocSplitPicking; };
  }, [picking]);
  if (!root) return null;
  return (
    <>
      {createPortal(
        <>
          <div id="oc-split-hint" className={'oc-dock-tip oc-split-hint' + (pick ? ' on' : '')}
            aria-hidden={!pick} style={{ top: rowTop - 19 }}>{t('Choose a conversation to split with · Esc to cancel')}</div>
          {pick && <SplitChoices pick={pick} />}
        </>,
        root,
      )}
    </>
  );
}

function SplitChoices({ pick }: { pick: Pick }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [hot, setHot] = useState<ConvId | null>(null);
  const active = useRef<ConvId | null>(null);
  const anchor = useRef<Hit | null>(null);
  const pending = useRef<{ id: ConvId | null; timer: number } | null>(null);
  const title = titleText(useOC(s => (hot && s.conversations[hot]?.title) || undefined), t);
  useEscape(true, () => oc().closeOverlay());

  const stopTimer = () => {
    clearTimeout(pending.current?.timer);
    pending.current = null;
  };
  const preview = (id: ConvId | null) => {
    stopTimer();
    if (id === active.current) return;
    active.current = id;
    setHot(id);
    oc().previewSplitChoice(id);
  };
  const targetAt = (point: Point) => {
    // Layout motion carries the orb away from the cursor. Keep the original hit while the pointer stays on its seat.
    if (anchor.current && distance(anchor.current.rect, point) <= 1) return anchor.current;
    return candidateAt(point);
  };
  const move = (e: PointerEvent) => {
    const hit = targetAt(e);
    anchor.current = hit;
    const id = hit?.id ?? null;
    if (id && pending.current?.id === id) return;
    stopTimer();
    if (id === active.current) return;
    // Leave after resting off the orbs. During a sweep, keep the last preview until the next choice settles.
    pending.current = { id, timer: window.setTimeout(() => preview(id), id ? HOVER_ENTER_MS : HOVER_LEAVE_MS) };
  };
  const click = (e: MouseEvent) => {
    const hit = targetAt(e);
    if (hit) oc().confirmSplitChoice(hit.id);
    else oc().closeOverlay();
  };

  useLayoutEffect(() => {
    const previous = document.activeElement;
    const original = oc().layout;
    const close = () => {
      if (oc().overlay === pick) oc().closeOverlay();
    };
    ref.current?.focus({ preventScroll: true });

    const line = landing();
    const showLine = () => {
      const s = oc();
      const id = pick.incoming || s.layout.arrangement === 'split' ? pick.source : active.current;
      if (s.overlay !== pick || !active.current || !s.dragPreview || !id) {
        line.release(OWNER);
        return;
      }
      const rect = liveRect(id, 'bar');
      // The incoming bar may mount on the next render when switching from one candidate to another.
      if (rect) line.set({ kind: 'bar', rect, key: `split:${active.current}`, follow: true }, OWNER);
    };
    const stopFrames = columnMotion.onFrame(showLine);
    const unsubscribe = useOC.subscribe(s => {
      if (s.overlay !== pick) return;
      if (s.layoutRev !== pick.revision) close();
      else showLine();
    });
    window.addEventListener('resize', close);
    return () => {
      unsubscribe();
      stopFrames();
      stopTimer();
      line.release(OWNER);
      window.removeEventListener('resize', close);
      queueMicrotask(() => {
        if (oc().layout === original && oc().overlay.kind === 'none' && previous instanceof HTMLElement
            && previous.isConnected && document.activeElement === document.body) previous.focus({ preventScroll: true });
      });
    };
  }, [pick]);

  return (
    <div className="oc-split-choices" data-hot={hot ?? undefined} ref={ref} tabIndex={-1}
      role="dialog" aria-modal="true" aria-labelledby="oc-split-hint" aria-describedby="oc-split-keys"
      onPointerMove={move}
      onPointerLeave={() => { anchor.current = null; preview(null); }}
      onPointerDown={e => e.preventDefault()}
      onClick={click}
      onContextMenu={e => { e.preventDefault(); oc().closeOverlay(); }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.metaKey || e.altKey || e.ctrlKey) return;
        const { key } = e;
        if (key === 'Enter' || key === ' ') {
          if (active.current) oc().confirmSplitChoice(active.current);
        } else if (['Tab', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(key)) {
          const reverse = e.shiftKey && key === 'Tab' || key === 'ArrowLeft' || key === 'ArrowUp';
          const ids = pick.candidates;
          const at = active.current ? ids.indexOf(active.current) : -1;
          const next = (at === -1 && reverse ? ids.length - 1 : at + (reverse ? -1 : 1) + ids.length) % ids.length;
          anchor.current = null;
          preview(ids[next]);
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}>
      <span id="oc-split-keys" className="oc-split-announcement">{t('Use Tab or arrow keys to choose, then Enter to confirm.')}</span>
      <span className="oc-split-announcement" role="status">{title || ''}</span>
    </div>
  );
}
