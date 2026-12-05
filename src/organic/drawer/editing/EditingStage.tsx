import { useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { oc } from '../../../store';
import type { ConvId } from '../../../store/types';
import type { ArrangementDraft } from '../arrangement';
import { positionGeometry } from '../positionGeometry';
import { useGeometry, useViewport } from '../../layout/useGeometry';
import { bindColumn, useColumnViews, type ColumnLive, type ColumnView } from '../../layout/columnMotion';
import { headAlpha, shownPresence } from '../../layout/fades';
import { register } from '../../../debug/api';
import { draftCounts, stageLayoutOf } from './stageLayout';
import { editCut, editingPhase, useEditingView, writeCut } from './editingPhase';
import { moveTiming } from '../band/bandSignals';
import { useT } from '../../../i18n';
import './editLayoutSync';
import './editing.css';

/** Board nope (a short sideways shake, 380 ms); alternating names restart it. */
const nopeClass = (n: number) => (n ? (n % 2 ? 'oc-ed-nope-a' : 'oc-ed-nope-b') : '');

register('editing.state', () => {
  const s = oc();
  const vw = window.innerWidth, vh = window.innerHeight;
  const d = s.editingDraft;
  const c = d ? draftCounts(d) : null;
  const geo = positionGeometry(vw, vh, c?.k ?? 0, c?.d ?? 0, c?.u ?? 0, false);
  return { phase: editingPhase(), row: s.editingRow, counts: c, stage: geo.stage, editRow: geo.editRow, rowY: geo.rowY,
    layout: d ? stageLayoutOf(s.layout, d) : null };
});
/** Checks: ask for a Dock Peek (refused while editing: the Dock's planets are on the band); returns the overlay shown. */
register('editing.tryPeek', (conv: unknown) => {
  if (typeof conv === 'string') oc().openOverlay({ kind: 'peek', conv });
  return oc().overlay.kind;
});

/** A host element for a portal, made at `where` in the first element matching `selector` while `on`. */
function useHost(on: boolean, selector: string, where: 'prepend' | 'append', className: string) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!on) return;
    const parent = document.querySelector(selector);
    if (!parent) return;
    const el = document.createElement('div');
    el.className = className;
    if (where === 'prepend') parent.prepend(el); else parent.append(el);
    setHost(el);
    return () => { el.remove(); setHost(null); };
  }, [on, selector, where, className]);
  return host;
}


export function EditingStage() {
  const { phase, draft: shown } = useEditingView();
  const on = phase !== 'off';

  // Nothing in the stage takes input meanwhile: what had the focus lets go, and the stage's own layers are inert (the
  // shield and the bubbles above them answer with a nope).
  useLayoutEffect(() => {
    if (phase !== 'mount' && phase !== 'in') return;
    const view = document.querySelector('.oc-stage-organic .oc-organic');
    const a = document.activeElement;
    if (view && a instanceof HTMLElement && view.contains(a)) a.blur();
  }, [phase]);
  const live = phase === 'on';
  useLayoutEffect(() => {
    if (!live) return;
    const view = document.querySelector('.oc-stage-organic .oc-organic');
    if (!view) return;
    const made: Element[] = [];
    for (const el of view.children) {
      if (el.classList.contains('oc-ed-under') || el.classList.contains('oc-ed-chrome')) continue;
      if (el.hasAttribute('inert')) continue;
      el.setAttribute('inert', '');
      made.push(el);
    }
    return () => made.forEach(el => el.removeAttribute('inert'));
  }, [live]);

  const under = useHost(on, '.oc-stage-organic .oc-organic', 'prepend', 'oc-ed-under');
  const chrome = useHost(on, '.oc-stage-organic .oc-organic', 'append', 'oc-ed-chrome');
  if (!on) return null;
  return (
    <>
      {under && createPortal(<StageUnder />, under)}
      {chrome && createPortal(<StageChrome draft={shown} mount={phase === 'mount'} />, chrome)}
    </>
  );
}

const STAGE_GROUND = 'radial-gradient(circle calc(max(100vw, 100vh) * 0.75) at 100% 0%, var(--oc-wash-tr), transparent '
  + '100%), radial-gradient(circle calc(max(100vw, 100vh) * 0.80) at 0% 100%, var(--oc-wash-bl), transparent 100%), '
  + 'var(--oc-bg)';
function StageUnder() {
  return (
    <>
      <div className="oc-ed-stagebg" style={{ background: STAGE_GROUND }} />
      <div className="oc-ed-edge" />
    </>
  );
}

/** Everything drawn over the stage in editing mode, in stage px (it shrinks with the stage). */
function StageChrome({ draft, mount }: { draft: ArrangementDraft | null; mount: boolean }) {
  const views = useColumnViews();
  const g = useGeometry();
  const { w: vw, h: vh } = useViewport();
  const [nopes, setNopes] = useState<Record<string, number>>({});
  const nope = (...keys: string[]) => setNopes(n => {
    const next = { ...n };
    for (const k of keys) next[k] = (next[k] ?? 0) + 1;
    return next;
  });
  const cols = views.filter(v => !v.pane);
  const order = cols.filter(v => !v.leaving).sort((a, b) => a.slot - b.slot).map(v => v.id);
  const edgeNope = (id: ConvId, side: 'l' | 'r') => {
    const i = order.indexOf(id);
    const other = side === 'l' ? order[i - 1] : order[i + 1];
    nope(`frame:${id}`, ...(other ? [`frame:${other}`] : []));
  };

  // The position index (board editRow): k hatched bubbles, the Dock's rings, in stage px.
  const counts = draft ? draftCounts(draft, vw) : { k: 0, d: 0, u: 0, L: -1 };
  const er = positionGeometry(vw, vh, counts.k, counts.d, counts.u, false).editRow;
  const m = g.metrics, rowY = g.dockRow.y + g.dockRow.h / 2, barH = m.barHeight;
  // Frame 0 ('mount') draws the bubbles where Organic's inputs are, so they slide into the index (board bars: left /
  // width over MOVE from Organic's bubbles to editRow's).
  const organicBars = g.columns.map(c => c.bar);
  const mv = moveTiming();
  const move = `left ${mv.ms}ms ${mv.ease}, width ${mv.ms}ms ${mv.ease}`;
  const ids = draft ? draft.orb.flatMap(o => o.tags) : [];
  const right = vw - m.inset - m.orb / 2;
  const rings = ids.slice(counts.k).map((id, j) => ({ id, x: er.dock[j] ?? right, d: m.orb }));
  // A chat that changes segment (the Kuiper belt hands its planet over) has its new bubble grow out of its ring, or its
  // new ring slide out of its bubble, with the same timing as its planet on the band, so the planet stays under it on
  // every frame (W6-26). Last frame's centres, by chat, in stage px:
  const last = useRef(new Map<ConvId, { cx: number; kind: 'bubble' | 'ring' }>());
  const was = last.current;
  useLayoutEffect(() => {
    const next = new Map<ConvId, { cx: number; kind: 'bubble' | 'ring' }>();
    er.bubbles.forEach((b, i) => { if (ids[i]) next.set(ids[i], { cx: b.cx, kind: 'bubble' }); });
    rings.forEach(r => next.set(r.id, { cx: r.x, kind: 'ring' }));
    last.current = next;
  });
  // How far a full transcript's end (22 past the column bottom) reaches below the dashed frame's bottom (editing.css).
  const cut = editCut(g);
  useLayoutEffect(() => { writeCut(cut); }, [cut]);

  return (
    <>
      {/* Presses on the stage go nowhere (the bubbles and the dashed edges above answer with a nope). */}
      <div className="oc-ed-shield" onPointerDown={e => e.preventDefault()} onWheel={e => e.stopPropagation()}
        onContextMenu={e => e.preventDefault()} />
      <div className="oc-ed-edit">
        {cols.map(v => (
          <ColumnFrame key={v.key} v={v} frameNope={nopes[`frame:${v.id}`] ?? 0} onEdge={side => edgeNope(v.id, side)} />
        ))}
      </div>
      <div className="oc-ed-row">
        {er.bubbles.map((b, i) => {
          const at = mount ? organicBars[i] : null;
          const id = ids[i] ?? `#${i}`, prev = was.get(id);
          return (
            <HatchBubble key={id} id={id} first={i === 0} x={at ? at.x : b.x} w={at ? at.w : b.w} top={rowY - barH / 2} h={barH}
              move={mount ? 'none' : move} from={!mount && prev?.kind === 'ring' ? prev.cx : null} d={m.orb}
              nopes={nopes[`bar:${id}`] ?? 0} onNope={() => nope(`bar:${id}`)} />
          );
        })}
      </div>
      <div className="oc-ed-rings" aria-hidden>
        {cols.map(v => <HeadRing key={v.key} v={v} />)}
        {rings.map(r => {
          const prev = was.get(r.id);
          return <DockRing key={r.id} id={r.id} x={r.x} y={rowY} d={r.d} mv={mv}
            from={prev?.kind === 'bubble' ? prev.cx : null} />;
        })}
        {/* The action button's home (board ghosts: the LL home, 36 px). */}
        <span className="oc-ed-ring" data-ring="ll"
          style={{ left: g.ll.cx - g.ll.d / 2, top: g.ll.cy - g.ll.d / 2, width: g.ll.d, height: g.ll.d }} />
      </div>
    </>
  );
}

/** A hatched input bubble of the position index (stage px). A new one (its chat just crossed into the columns) grows out
 *  of where its Dock ring was, on the band's timing. */
function HatchBubble({ id, first, x, w, top, h, move, from, d, nopes, onNope }: {
  id: string; first: boolean; x: number; w: number; top: number; h: number; move: string; from: number | null; d: number;
  nopes: number; onNope: () => void;
}) {
  const t = useT();
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Start from the ring with the CSS transition itself (not a separate animation), so a later crossing retargets it
    // from where it is, exactly as it retargets the planet.
    const e = el.current;
    if (from == null || !e) return;
    e.style.transition = 'none'; e.style.left = `${from - d / 2}px`; e.style.width = `${d}px`;
    void e.offsetWidth;
    e.style.transition = move; e.style.left = `${x}px`; e.style.width = `${Math.max(0, w)}px`;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={el} className="oc-ed-bubble-at" data-bubble={id} data-first={first || undefined}
      style={{ left: x, top, width: Math.max(0, w), height: h, transition: move }}>
      <div className={`oc-ed-bubble ${nopeClass(nopes)}`} data-nopes={nopes} role="presentation"
        onPointerDown={e => { e.preventDefault(); e.stopPropagation(); }} onClick={onNope}>
        {first && <span className="oc-ed-bubble-label">{t('Editing')}</span>}
      </div>
    </div>
  );
}

/** A Dock position's hollow ring (stage px). A new one (its chat just crossed into the Dock) slides out of where its
 *  bubble's centre was, on the band's timing. */
function DockRing({ id, x, y, d, mv, from }: { id: string; x: number; y: number; d: number; mv: { ms: number; ease: string };
  from: number | null }) {
  const el = useRef<HTMLSpanElement>(null);
  const tr = `left ${mv.ms}ms ${mv.ease}, top ${mv.ms}ms ${mv.ease}`;
  useLayoutEffect(() => {
    const e = el.current;
    if (from == null || !e) return;
    e.style.transition = 'none'; e.style.left = `${from - d / 2}px`;
    void e.offsetWidth;
    e.style.transition = tr; e.style.left = `${x - d / 2}px`;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span ref={el} className="oc-ed-ring" data-ring={id}
      style={{ left: x - d / 2, top: y - d / 2, width: d, height: d, transition: tr }} />
  );
}

/** The hollow ring where a column's header planet stood (board ghosts: the header planet's place and size), placed
 *  every frame from the column's own motion (rule 2). */
function HeadRing({ v }: { v: ColumnView }) {
  const ring = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => bindColumn(v.id, 's0102-d4c-ring', (g: ColumnLive) => {
    const r = ring.current;
    if (!r) return;
    r.style.transform = `translate(${(g.orb.cx - g.orb.d / 2).toFixed(2)}px,${(g.orb.cy - g.orb.d / 2).toFixed(2)}px)`;
    r.style.width = r.style.height = `${g.orb.d.toFixed(2)}px`;
    const a = headAlpha(g);
    r.style.opacity = a >= 0.999 ? '' : a.toFixed(3);
  }), [v.id]);
  return <span ref={ring} className="oc-ed-ring oc-ed-head-ring" data-ring={v.id} />;
}

/** One column's dashed frame (board: 30 below the column top to 94 above its foot, radius 22, 1.5 px dashed fg .24),
 *  placed every frame from the column's own motion (rule 2); pressing or dragging its edges nopes (W5-15). */
function ColumnFrame({ v, frameNope, onEdge }: { v: ColumnView; frameNope: number; onEdge: (side: 'l' | 'r') => void }) {
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => bindColumn(v.id, 's0102-d4c-frame', (g: ColumnLive) => {
    const f = frame.current;
    if (!f) return;
    const y0 = g.frame.y - 22, y1 = g.bar.y - 14;
    f.style.transform = `translate(${g.frame.x.toFixed(2)}px,${y0.toFixed(2)}px)`;
    f.style.width = `${Math.max(0, g.frame.w).toFixed(2)}px`;
    f.style.height = `${Math.max(0, y1 - y0).toFixed(2)}px`;
    const a = shownPresence(g);
    f.style.opacity = a >= 0.999 ? '' : a.toFixed(3);
  }), [v.id]);

  const edge = (side: 'l' | 'r') => ({
    onPointerDown: (e: RPointerEvent<HTMLSpanElement>) => {
      e.preventDefault(); e.stopPropagation();
      const el = e.currentTarget, x0 = e.clientX, y0 = e.clientY;
      let done = false;
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      const move = (ev: PointerEvent) => {
        if (done || Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
        done = true;
        onEdge(side);
      };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up); };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    },
  });

  return (
    <div ref={frame} className="oc-ed-frame" data-frame={v.id} data-leaving={v.leaving || undefined}>
      <div className={`oc-ed-frame-line ${nopeClass(frameNope)}`} data-nopes={frameNope} />
      {!v.leaving && <>
        <span className="oc-ed-edge-hit" data-edge="l" {...edge('l')} />
        <span className="oc-ed-edge-hit" data-edge="r" {...edge('r')} />
      </>}
    </div>
  );
}
