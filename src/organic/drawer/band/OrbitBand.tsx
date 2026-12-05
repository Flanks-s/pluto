import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE } from 'react';
import { createPortal } from 'react-dom';
import { oc, useOC } from '../../../store';
import type { ConvId, PlanetBody } from '../../../store/types';
import { register } from '../../../debug/api';
import { BodyCanvas } from '../../../celestial/BodyCanvas';
import { CONVERSATION_BODIES } from '../../../celestial/bodies';
import { computeGeometry } from '../../layout/geometry';
import { useViewport } from '../../layout/useGeometry';
import { useOverlayRoot } from '../../dock/overlay';
import { shortNameOf } from '../../../core/shortNames';
import { claim, check, fromDraft, leave, moveBody, moveTag, orbitOfBody, orbitOfTag, setAutoCols, toggleLock,
  unreserve, type ArrangementDraft } from '../arrangement';
import { editableChat } from '../editingState';
import { stageLayoutOf } from '../editing/stageLayout';
import { maxCols, textWidth, type EditGeo } from '../positionGeometry';
import { journey, onCantSave, useJourney, SUN_X } from '../r3/contract';
import { GLYPH } from './glyphs';
import { EASE, EASE_GW, MOVED, SNAP, SPRING, TAG_PAD, bandFrame, bandGeo, beltBegin, beltLabelAt, beltStep, bodySpot, orbitAt,
  restR, type BandFrame, type BeltState } from './bandFrame';
import { markSpringy, moveTiming, setBandTip, setTagActivitySource, tagActivity, useTagActivityVersion, type BandTip,
  type TagActivity } from './bandSignals';
import { registryTagSource } from './tagActivityWire';
import { useBandView, type BandView } from './bandPhase';
import { Sky, type BeltDraw, type BeltLive } from './Sky';
import { VoyagerHit, useVoyager } from '../editing/voyager/Voyager';
import { TipsBand } from '../editing/TipsBand';
import { tr as say, useT } from '../../../i18n';
import './band.css';

type DragKind = 'tag' | 'planet' | 'belt' | 'row';
interface Drag {
  kind: DragKind; id?: ConvId; body?: PlanetBody; pairBody?: PlanetBody | null;
  sx: number; sy: number; x: number; y: number; moved: boolean; snapped: boolean;
}
type Spot = { x: number; y: number; d: number };

const D = 30;   // a band planet (board d 30; 32 while carried)
const IN_ORDER = CONVERSATION_BODIES;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
let reducedQ: MediaQueryList | null = null;
const reduced = () => { try { reducedQ ??= window.matchMedia('(prefers-reduced-motion: reduce)'); return reducedQ.matches; } catch { return false; } };
/** The list column (board inList: x 0…CW, y from head B's foot 110 to ROW − 40): a name dropped here leaves Organic. */
const inList = (G: EditGeo, x: number, y: number) => x >= 0 && x <= G.fit.cw && y >= 110 && y <= G.ROW - 40;

/** Where each chat's planet stands on the stage: the shrunk stage's spots (the entry, and the way out without saving:
 *  board edPos mapped through the fit) or, `full`, Organic's at full size for a layout (after a save: board orgPos). */
function stageSpots(G: EditGeo, draft: ArrangementDraft, full: boolean): Map<ConvId, Spot> {
  const out = new Map<ConvId, Spot>();
  try {
    const s = oc(), vw = G.W, vh = G.H;
    let layout = stageLayoutOf(s.layout, draft);
    if (full) {
      const saved = fromDraft(draft);
      if (saved) {
        const k = Math.max(1, Math.min(saved.autoCols, maxCols(vw), saved.arr.length));
        const columns = saved.arr.slice(0, k);
        layout = { ...s.layout, arrangement: 'auto', columns, dock: saved.arr.slice(k), parked: undefined,
          newChatFull: undefined, full: s.layout.full && columns.includes(s.layout.full) ? s.layout.full : columns[0] ?? null };
      }
    }
    const g = computeGeometry(layout, vw, vh);
    const f = full ? { x: 0, y: 0, sx: 1 } : G.fit;
    for (const c of g.columns) out.set(c.id, { x: f.x + c.orb.cx * f.sx, y: f.y + c.orb.cy * f.sx, d: c.orb.d * f.sx });
    for (const o of g.dockOrbs) if (!out.has(o.id)) out.set(o.id, { x: f.x + o.cx * f.sx, y: f.y + o.cy * f.sx, d: o.d * f.sx });
  } catch (e) { console.error('[oc.band] stage spots', e); }
  return out;
}

/** A flight between a stage spot and the band (board polar placement: every move is an arc round the sun): keyframes
 *  of the offset from `at` (the element's own place) along the arc, with the size change. */
function arcFrames(sun: { x: number; y: number }, from: Spot, to: Spot, at: { x: number; y: number }, opacity?: [number, number]) {
  const r0 = Math.hypot(from.x - sun.x, from.y - sun.y), r1 = Math.hypot(to.x - sun.x, to.y - sun.y);
  const t0 = Math.atan2(from.y - sun.y, from.x - sun.x);
  let dt = Math.atan2(to.y - sun.y, to.x - sun.x) - t0;
  if (dt > Math.PI) dt -= 2 * Math.PI; if (dt < -Math.PI) dt += 2 * Math.PI;
  const frames: Keyframe[] = [];
  const N = 14;
  for (let i = 0; i <= N; i++) {
    const u = i / N, r = r0 + (r1 - r0) * u, t = t0 + dt * u;
    const x = sun.x + r * Math.cos(t) - at.x, y = sun.y + r * Math.sin(t) - at.y, k = (from.d + (to.d - from.d) * u) / D;
    frames.push({ offset: u, transform: `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${k.toFixed(4)})`,
      ...(opacity ? { opacity: opacity[0] + (opacity[1] - opacity[0]) * u } : {}) });
  }
  return frames;
}

export function OrbitBand() {
  const view = useBandView();
  const root = useOverlayRoot();
  const storeDraft = useOC(s => (s.mode === 'organic' ? s.editingDraft : null));
  const live = view.phase === 'in' || view.phase === 'on';
  const draft = live ? storeDraft ?? view.draft : view.draft;
  if (view.phase === 'off' || !draft || !root) return null;
  return <Band view={view} draft={draft} root={root} live={live} />;
}

function Band({ view, draft, root, live }: { view: BandView; draft: ArrangementDraft; root: HTMLElement; live: boolean }) {
  const { w: vw, h: vh } = useViewport();
  const j = useJourney().j;
  const ph = view.phase;
  // r2's live activity on a name tag (S0101-INT, the S3002-02 registry): kept in r3, the board only didn't draw it.
  useTagActivityVersion();
  // S0201-14: a tag's live activity says its label in the current language (measured as said).
  const tt = useT();
  // The names on the tags (short name, else the chat's title, never cut) and the full titles for hover.
  const ids = useMemo(() => draft.orb.flatMap(o => o.tags), [draft]);
  const namesKey = useOC(s => ids.map(id => `${shortNameOf(id, s) ?? s.conversations[id]?.title ?? ''}\u0002${
    s.conversations[id]?.title ?? ''}`).join('\u0001'));
  const { nameOf, titleOf } = useMemo(() => {
    const parts = namesKey.split('\u0001'), names = new Map<ConvId, string>(), titles = new Map<ConvId, string>();
    ids.forEach((id, i) => { const [n, t] = (parts[i] ?? '').split('\u0002'); names.set(id, n ?? ''); titles.set(id, t ?? ''); });
    return { nameOf: (id: ConvId) => names.get(id) ?? '', titleOf: (id: ConvId) => titles.get(id) ?? '' };
  }, [namesKey, ids]);
  const F: BandFrame = useMemo(() => bandFrame(vw, vh, draft, nameOf), [vw, vh, draft, nameOf]);
  const { G, BP } = F;
  const sun = G.sun;

  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef(drag); dragRef.current = drag;
  const [hover, setHover] = useState<{ tag?: ConvId; lock?: boolean; belt?: boolean } | null>(null);
  const [fx, setFx] = useState<Record<string, number>>({});
  const [tickDir, setTickDir] = useState<'u' | 'd'>('u');
  const bump = useCallback((...keys: (string | null | false | undefined)[]) => setFx(f => {
    const n = { ...f };
    for (const k of keys) if (k) n[k] = (n[k] ?? 0) + 1;
    return n;
  }), []);
  const fxCls = (key: string, a: string, b: string) => { const n = fx[key]; return n ? (n % 2 ? a : b) : ''; };

  const settled = ph === 'on';
  const idle = settled && (j === 'edit' || j === 'closed') && !document.documentElement.hasAttribute('data-dr-fade');
  const vis = (ph === 'in' || ph === 'on') && j !== 'save' && j !== 'leave';
  const entering = ph === 'in';
  const ms = (v: number) => Math.round(v);

  // ───── can't save: the offending orbits and tags flash amber twice (800 ms) when the draft turns unsavable (board
  // badChange → _badN; contract onCantSave 'became' from lane D4b, or the band's own read of the draft) ─────
  const ck = useMemo(() => check(draft), [draft]);
  const lastFlash = useRef(0);
  const flash = useCallback(() => {
    const now = performance.now();
    if (now - lastFlash.current < 300) return;
    lastFlash.current = now;
    bump('bad');
  }, [bump]);
  useEffect(() => onCantSave(e => { if (e.reason === 'became') flash(); }), [flash]);
  const wasOk = useRef(ck.ok);
  useEffect(() => { if (live && wasOk.current && !ck.ok) flash(); wasOk.current = ck.ok; }, [ck.ok, live, flash]);

  // ───── edits (board moveTag / moveBody / leave / claim / toggleLock / unreserve, with their feedback) ─────
  const edit = useCallback((fn: (d: ArrangementDraft) => ArrangementDraft, ...fxKeys: (string | null)[]) => {
    const s = oc();
    if (!s.editingDraft || !s.editArrangement(fn)) return false;
    bump(...fxKeys);
    return true;
  }, [bump]);
  const doMoveTag = (id: ConvId, to: number) => {
    const d = oc().editingDraft; if (!d) return;
    const target = d.orb[to];
    const lit = !d.lockedBodyOf[id] && target && !target.tags.length && target.bodies.length ? `lit:${target.bodies[0]}` : null;
    edit(x => moveTag(x, id, to), lit);
  };
  const doMoveBody = (b: PlanetBody, to: number) => {
    const d = oc().editingDraft; if (!d) return;
    const target = d.orb[to];
    edit(x => moveBody(x, b, to), target && target.tags.length && !target.bodies.length ? `lit:${b}` : null);
  };
  const doClaim = (id: ConvId, to: number) => {
    const s = oc(); const d = s.editingDraft; if (!d || !editableChat(s, id)) return;
    if (orbitOfTag(d, id) >= 0) { doMoveTag(id, to); return; }
    const o = d.orb[to]; const b = o?.bodies[0];
    if (b && d.reserved[b] && d.reserved[b] !== id) { bump(`nope:${b}`); return; }
    if (!edit(x => claim(x, id, to), b && !o.tags.length ? `lit:${b}` : null) && b) bump(`nope:${b}`);
  };
  const doLock = (id: ConvId) => {
    const d = oc().editingDraft; if (!d) return;
    const on = !d.locked[id], b = d.orb[orbitOfTag(d, id)]?.bodies[0];
    if (oc().editArrangement(x => toggleLock(x, id)) && on && b) bump(`glint:${b}`);
  };

  // ───── the Kuiper belt: detents, a spring across, light detents while the drag stays fast (board beltTick) ─────
  const belt = useRef<{ b: BeltState; raf: number } | null>(null);
  const beltDrawers = useRef(new Set<BeltDraw>());
  const beltLive = useRef<BeltLive | null>(null);
  const drawBelt = (live: BeltLive | null, on: boolean) => beltDrawers.current.forEach(f => { try { f(live, on); } catch { /* */ } });
  const runBelt = useCallback(() => {
    const st = belt.current;
    if (!st) return;
    const s = oc(), dr = s.editingDraft;
    if (!dr) { belt.current = null; beltLive.current = null; setDrag(null); return; }
    const now = performance.now();
    const step = beltStep(st.b, bandGeo(window.innerWidth, window.innerHeight), dr, now, reduced());
    if (step.cols != null && step.cols !== dr.autoCols) {
      markSpringy();
      setTickDir(step.dir > 0 ? 'u' : 'd');
      s.editArrangement(x => setAutoCols(x, step.cols!));
      bump('tick');
    }
    beltLive.current = { R: step.R, Rptr: st.b.Rptr, aPtr: st.b.aPtr, strain: step.strain, light: step.light };
    drawBelt(beltLive.current, true);
    if (step.done) { belt.current = null; beltLive.current = null; drawBelt(null, false); setDrag(null); return; }
    st.raf = requestAnimationFrame(runBelt);
  }, [bump]);
  useEffect(() => () => { if (belt.current) cancelAnimationFrame(belt.current.raf); belt.current = null; }, []);

  // ───── pointer ─────
  const startDrag = useCallback((e: { clientX: number; clientY: number; button?: number; preventDefault(): void;
    stopPropagation(): void }, d: Omit<Drag, 'sx' | 'sy' | 'x' | 'y' | 'moved' | 'snapped'>) => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (belt.current) { cancelAnimationFrame(belt.current.raf); belt.current = null; beltLive.current = null; drawBelt(null, false); }
    const next: Drag = { ...d, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, moved: false, snapped: false };
    dragRef.current = next;
    setDrag(next);
  }, []);

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current; if (!d) return;
      const dist = Math.hypot(e.clientX - d.sx, e.clientY - d.sy);
      const moved = d.moved || dist > MOVED;
      if (d.kind === 'belt') {
        if (!moved) return;   // under 4 px: not a drag, nothing changes (W6-25)
        const R = Math.hypot(e.clientX - sun.x, e.clientY - sun.y), a = Math.atan2(e.clientY - sun.y, e.clientX - sun.x);
        if (!d.moved) { const nd = { ...d, moved: true, x: e.clientX, y: e.clientY }; dragRef.current = nd; setDrag(nd); }
        if (!belt.current) {
          const dr = oc().editingDraft; if (!dr) return;
          const now = performance.now();
          belt.current = { b: beltBegin(BP, R, a, dr.autoCols, now), raf: 0 };
          belt.current.raf = requestAnimationFrame(runBelt);
        } else { belt.current.b.Rptr = R; belt.current.b.aPtr = a; }
        return;
      }
      if (!moved && !d.moved) return;
      const nd: Drag = { ...d, x: e.clientX, y: e.clientY, moved };
      if (d.kind === 'tag' && !d.snapped && dist > SNAP) nd.snapped = true;
      dragRef.current = nd;
      setDrag(nd);
    };
    const up = () => {
      const d = dragRef.current;
      if (d?.kind === 'belt' && belt.current) { belt.current.b.releasing = true; return; }   // springs back, then ends
      dragRef.current = null;
      setDrag(null);
      if (d) drop(d);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  function drop(d: Drag) {
    const dr = oc().editingDraft;
    if (!dr || !d.moved || d.kind === 'belt') return;
    const Fn = bandFrame(window.innerWidth, window.innerHeight, dr, nameOf);
    if (d.kind === 'tag' && d.id) {
      if (!d.snapped) return;
      if (inList(Fn.G, d.x, d.y)) { edit(x => leave(x, d.id!)); return; }
      const o = orbitAt(Fn.G, Fn.BP, d.x, d.y); if (o >= 0) doMoveTag(d.id, o);
      return;
    }
    if (d.kind === 'planet' && d.body) { const o = orbitAt(Fn.G, Fn.BP, d.x, d.y); if (o >= 0) doMoveBody(d.body, o); return; }
    if (d.kind === 'row' && d.id) { const o = orbitAt(Fn.G, Fn.BP, d.x, d.y); if (o >= 0) doClaim(d.id, o); }
  }

  // List rows (lane D4a draws the list): a press on a row while editing carries that chat (claim).
  useEffect(() => {
    if (!idle) return;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || dragRef.current) return;
      const row = (e.target as Element | null)?.closest?.<HTMLElement>('[data-oc-drawer-row]');
      const id = row?.dataset.ocDrawerRow;
      if (!row || !id) return;
      startDrag(e, { kind: 'row', id });
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [idle, startDrag]);

  // ───── the tips band (board renderVals `active`) ─────
  const activeTip: BandTip = drag && drag.moved
    ? (drag.kind === 'tag' ? (drag.snapped && inList(G, drag.x, drag.y) ? 'drop' : 'tag') : drag.kind === 'planet' ? 'tag'
      : drag.kind === 'row' ? 'drop' : null)
    : hover ? (hover.lock ? 'lock' : hover.tag ? 'tag' : null) : null;
  useEffect(() => { setBandTip(activeTip); }, [activeTip]);
  useEffect(() => () => setBandTip(null), []);

  // ───── the planets' flights: in on 'form' (board ④: from their stage spots, 820 ms after 300 + i × 46), back on
  // 'leave' (escape: to the shrunk stage, 520 ms after 40 + i × 18, out at +380; after a save: to Organic, 560 ms after
  // 60 + i × 18, out at +280) ─────
  const planetEls = useRef(new Map<PlanetBody, HTMLDivElement>());
  const flights = useRef<Animation[]>([]);
  useLayoutEffect(() => {
    if (ph !== 'in' && ph !== 'out') return;
    flights.current.forEach(a => a.cancel());
    flights.current = [];
    const Fn = F, spots = stageSpots(Fn.G, draft, ph === 'out' && view.exit === 'save');
    const red = reduced();
    IN_ORDER.forEach(b => {
      const el = planetEls.current.get(b);
      const oi = orbitOfBody(draft, b);
      if (!el || oi < 0) return;
      const o = draft.orb[oi], jj = o.bodies.indexOf(b), p = Fn.BP.pos[oi], owner = o.tags.length && jj === 0 ? o.tags[0] : null;
      const at = bodySpot(sun, p, jj), spot = owner ? spots.get(owner) : undefined;
      const band = { x: at.x, y: at.y, d: D };
      if (ph === 'in') {
        const dl = 300 + oi * 46;
        if (spot && !red) flights.current.push(el.animate(arcFrames(sun, spot, band, at), { duration: 820, delay: dl, easing: EASE_GW, fill: 'backwards' }));
        flights.current.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, delay: dl, easing: 'ease', fill: 'backwards' }));
      } else {
        const save = view.exit === 'save', dl = (save ? 60 : 40) + oi * 18;
        if (spot && !red) flights.current.push(el.animate(arcFrames(sun, band, spot, at), { duration: save ? 560 : 520, delay: dl, easing: EASE_GW, fill: 'forwards' }));
        flights.current.push(el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: save ? 280 : 200, delay: dl + (save ? 280 : 380), easing: 'ease', fill: 'forwards' }));
      }
    });
  }, [ph, view.n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { flights.current.forEach(a => a.cancel()); flights.current = []; }, []);

  // ───────────────────────── render values (board renderVals) ─────────────────────────
  const mv = moveTiming();
  const tr = (props: string[], dur: number, delay = 0, ease = EASE) => props.map(p => `${p} ${ms(dur)}ms ${ease} ${ms(delay)}ms`).join(', ');
  const moveTr = (props: string[]) => tr(props, mv.ms, 0, mv.ease);
  const badSet = F.bad, badN = fx.bad ?? 0, flashAB = badN % 2 ? 'A' : 'B';
  const beltDragging = !!(drag?.kind === 'belt' && drag.moved);

  // orbits (in the sky, under the stage)
  const orbits = BP.pos.map((p, i) => ({ r: p.r, used: i <= BP.L, bad: badSet.has(i),
    entry: entering ? `opacity 560ms ${EASE_GW} ${1200 + i * 42}ms, transform 560ms ${EASE_GW} ${1200 + i * 42}ms` : 'opacity 280ms ease, transform 280ms ease' }));

  // planets
  const planets = IN_ORDER.map(b => {
    const oi = orbitOfBody(draft, b);
    if (oi < 0) return null;
    const o = draft.orb[oi], jj = o.bodies.indexOf(b), p = BP.pos[oi];
    const owner = o.tags.length && jj === 0 ? o.tags[0] : null;
    const lit = !!owner && !(draft.reserved[b] && draft.reserved[b] !== owner);
    const isBad = vis && badSet.has(oi) && (jj > 0 || !owner || (oi <= ck.L && !o.tags.length));
    const dragged = idle && !!drag?.moved && ((drag.kind === 'planet' && drag.body === b) || (drag.kind === 'tag' && drag.snapped && drag.pairBody === b));
    let at = bodySpot(sun, p, jj), d = D;
    if (dragged) { at = drag!.kind === 'planet' ? { x: drag!.x, y: drag!.y } : { x: drag!.x, y: drag!.y - 30 }; d = 32; }
    const ink = draft.reserved[b] ? 'var(--b-reserved)' : isBad ? 'var(--b-amber)' : 'var(--b-glyph)';
    const onDown = (e: RPE) => {
      if (!idle) return;
      const own = owner && draft.lockedBodyOf[owner] === b;
      startDrag(e, own ? { kind: 'tag', id: owner!, pairBody: b } : { kind: 'planet', body: b });
    };
    // Moves are left / top transitions, not transforms: the stage's bubbles move by left / width on the main thread,
    // and a compositor transform would start a frame or two apart from them (measured), so the planet would trail its
    // bubble by a few px through a crossing. Same thread, same style update, same curve: the same x on every frame.
    const xT = dragged ? 'none' : moveTr(['left']), yT = dragged ? 'none' : moveTr(['top']);
    return (
      <div key={b} className="oc-band-planet" style={{ left: +(at.x - d / 2).toFixed(2), transition: xT, zIndex: dragged ? 34 : 12 }}>
        <div className="oc-band-py" style={{ top: +(at.y - d / 2).toFixed(2), transition: yT }}>
          <div className={`oc-band-pf ${idle ? 'oc-band-grab' : ''} ${fxCls(`nope:${b}`, 'oc-nope-A', 'oc-nope-B')}`}
            data-band-planet={b} data-orbit={oi} data-lit={lit || undefined} data-bad={isBad || undefined}
            ref={el => { if (el) planetEls.current.set(b, el); else planetEls.current.delete(b); }}
            style={{ width: d, height: d, pointerEvents: idle ? 'auto' : 'none' }} onPointerDown={onDown}>
            <div className={`oc-band-sprite ${lit ? fxCls(`lit:${b}`, 'oc-lit-A', 'oc-lit-B') : ''}`}
              style={{ opacity: lit ? 1 : 0, filter: lit ? 'drop-shadow(0 2px 6px rgba(0,0,0,.45))' : undefined }}>
              {lit && <BodyCanvas body={b} size={D} planet={1} lit={0.84} dir={Math.PI} />}
            </div>
            <svg className="oc-band-glyph" viewBox="-20 -20 40 40" aria-hidden style={{ opacity: lit ? 0 : 1 }}>
              {(GLYPH[b] ?? []).map((gl, i) => (
                <path key={i} d={gl.d} transform={gl.t} style={{ fill: gl.fill ? 'var(--b-space)' : 'none', stroke: ink }}
                  strokeWidth={1.25} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
              ))}
            </svg>
            <div className="oc-band-badring" style={{ opacity: isBad ? 1 : 0 }} />
          </div>
        </div>
      </div>
    );
  });

  // name tags and locks
  const tagIn = (i: number) => `opacity ${vis ? 300 : 200}ms ease ${entering ? 1520 + i * 34 : 0}ms`;
  const leftLim = Math.max(sun.x + 30, G.fit.cw + 6);
  const tags = F.tags.map(t => {
    const name = nameOf(t.id), title = titleOf(t.id);
    if (!name) return null;
    const hov = idle && !drag && hover?.tag === t.id;
    const act: TagActivity | null = tagActivity(t.id);
    let text = name, w = t.w;
    let tx = t.x, ty = t.y;
    if (act) {
      text = say(act.label);
      w = TAG_PAD + (act.progress !== undefined || act.done ? 18 : 0) + textWidth(text) + (act.count ? 6 + textWidth(act.count) : 0);
    } else if (hov && title && title !== name) {
      text = title; w = textWidth(title) + TAG_PAD + 1;
      tx = clamp(tx, (t.line === 'A' ? leftLim : sun.x + 30) + w / 2, vw - 10 - w / 2);
    }
    const dT = drag?.kind === 'tag' && drag.id === t.id && drag.moved ? drag : null;
    if (dT) {
      const dx = dT.x - dT.sx, dy = dT.y - dT.sy;
      if (!dT.snapped) { tx += dx * 0.55; ty += dy * 0.55; } else { tx = dT.x; ty = dT.y; }
    }
    const bad = badSet.has(t.orbit) && vis;
    const look = dT?.snapped ? 'carried' : hov || act ? 'hot' : bad ? 'bad' : 'rest';
    return (
      <div key={t.id} className={`oc-band-tag ${idle ? 'oc-band-grab' : ''} ${bad && badN ? `oc-tagflash-${flashAB}` : ''}`}
        data-band-tag={t.id} data-orbit={t.orbit} data-line={t.line} data-look={look}
        onPointerDown={e => {
          if (!idle) return;
          const own = draft.locked[t.id] && draft.orb[t.orbit]?.tags[0] === t.id;
          startDrag(e, { kind: 'tag', id: t.id, pairBody: own ? draft.orb[t.orbit].bodies[0] ?? null : null });
        }}
        onPointerEnter={() => { if (idle && !dragRef.current) setHover({ tag: t.id }); }}
        onPointerLeave={() => { if (!dragRef.current) setHover(null); }}
        style={{
          width: w, left: +(tx - w / 2).toFixed(2), top: +(ty - 10).toFixed(2),
          opacity: vis ? 1 : 0, pointerEvents: idle && !beltDragging ? 'auto' : 'none',
          transition: dT ? tagIn(t.orbit) : `${moveTr(['left', 'top'])}, width 300ms ${EASE}, ${tagIn(t.orbit)}`,
          zIndex: dT || hov ? 35 : 13 + t.j,
        }}>
        {act && (act.done
          ? <span className="l4n-ic l4n-ic-done oc-band-tag-ic">✓</span>
          : act.progress !== undefined
            ? <span className="l4n-ic l4n-ic-ring oc-band-tag-ic" style={{ '--p': `${Math.round(clamp(act.progress, 0, 1) * 100)}%` } as React.CSSProperties} />
            : null)}
        <span className="oc-band-tag-text">{text}</span>
        {act?.count && <span className="oc-band-tag-count">{act.count}</span>}
      </div>
    );
  });
  const locks: React.ReactNode[] = [];
  draft.orb.forEach((o, oi) => {
    const p = BP.pos[oi];
    if (!p) return;
    if (o.tags.length && o.bodies.length) {
      const id = o.tags[0], b = o.bodies[0], on = !!draft.locked[id];
      const carried = !!drag?.moved && ((drag.kind === 'tag' && drag.id === id && drag.snapped) || (drag.kind === 'planet' && drag.body === b));
      locks.push(
        <button key={`lock-${id}`} type="button" className={`oc-band-lock ${fxCls(`nope:${b}`, 'oc-nope-A', 'oc-nope-B')}`}
          data-band-lock={id} data-locked={on || undefined} aria-label={on ? tt('Unlock') : tt('Lock')}
          onClick={() => { if (idle) doLock(id); }}
          onPointerEnter={() => { if (idle) setHover({ lock: true }); }} onPointerLeave={() => setHover(null)}
          style={{
            left: +(p.x + 13).toFixed(2), top: +(p.y - 12).toFixed(2),
            opacity: carried || !vis ? 0 : 1, pointerEvents: idle && !beltDragging ? 'auto' : 'none',
            transition: `${moveTr(['left', 'top'])}, ${tagIn(oi)}`,
          }}>
          <span className={`oc-band-glint ${fxCls(`glint:${b}`, 'oc-gl-A', 'oc-gl-B')}`} />
          <Padlock on={on} />
        </button>,
      );
    } else if (!o.tags.length && o.bodies.length && draft.reserved[o.bodies[0]]) {
      const b = o.bodies[0];
      locks.push(
        <button key={`res-${b}`} type="button" className="oc-band-lock" data-band-release={b} data-locked aria-label={tt('Release')}
          onClick={() => { if (idle) edit(x => unreserve(x, b)); }}
          style={{ left: +(p.x + 10).toFixed(2), top: +(p.y - 12).toFixed(2), transform: 'scale(.8)',
            opacity: vis ? 1 : 0, pointerEvents: idle ? 'auto' : 'none', transition: `${tr(['left', 'top'], 520)}, ${tagIn(oi)}` }}>
          <Padlock on />
        </button>,
      );
    }
  });

  // a name being stretched off its orbit
  let thread: React.ReactNode = null;
  if (idle && drag?.kind === 'tag' && drag.moved && !drag.snapped && drag.id) {
    const oi = orbitOfTag(draft, drag.id), p = BP.pos[oi], t0 = F.tags.find(t => t.id === drag.id);
    if (p) {
      const ty = t0?.y ?? p.y + 30, spx = t0?.x ?? p.x, dx = drag.x - drag.sx, dy = drag.y - drag.sy;
      const ex = spx + dx * 0.55, ey = ty + dy * 0.55 + (ty > p.y ? -10 : 10), sy0 = p.y + (ty > p.y ? 15 : -15);
      const stretch = Math.min(1, Math.hypot(dx, dy) / SNAP);
      const d = `M ${p.x.toFixed(1)} ${sy0.toFixed(1)} Q ${((p.x + ex) / 2).toFixed(1)} ${((sy0 + ey) / 2 + 4).toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
      thread = (<>
        <path d={d} fill="none" style={{ stroke: 'var(--b-ink-14)' }} strokeWidth={+(7 - stretch * 4).toFixed(2)} strokeLinecap="round" />
        <path d={d} fill="none" style={{ stroke: 'var(--b-ink-82)' }} strokeWidth={+(2.2 - stretch * 1.3).toFixed(2)} strokeLinecap="round" />
      </>);
    }
  }
  // a list row being carried (claim)
  let carry: React.ReactNode = null;
  if (idle && drag?.kind === 'row' && drag.moved && drag.id) {
    const oi = orbitOfTag(draft, drag.id), b = oi >= 0 ? draft.orb[oi].bodies[0] : null;
    const title = oc().conversations[drag.id]?.title ?? '';
    carry = (
      <div className="oc-band-carry" style={{ transform: `translate(${(drag.x - 14).toFixed(1)}px,${(drag.y - 13).toFixed(1)}px)` }}>
        {b ? <span className="oc-band-carry-orb"><BodyCanvas body={b} size={16} planet={1} lit={0.8} dir={Math.atan2(1, -1)} /></span>
          : <span className="oc-band-carry-none" />}
        {title && <span>{title}</span>}
      </div>
    );
  }

  // the Kuiper belt's handle and pill
  const restRadius = restR(BP);
  const hotBelt = beltDragging || !!hover?.belt;
  const kNow = BP.kb, tickN = fx.tick ?? 0;
  const numCls = tickN ? `oc-tk-${tickDir}${tickN % 2 ? 'A' : 'B'}` : '';
  const pulseCls = tickN ? (tickN % 2 ? 'oc-pl-A' : 'oc-pl-B') : '';
  const label = beltLabelAt(G, restRadius);
  const clipX = Math.max(sun.x + 30, G.fit.cw), clipY = vh - 162;

  const voy = useVoyager(vw);
  const sky = (
    <Sky G={G} vw={vw} vh={vh} orbits={orbits} badN={badN} moveTr={moveTr(['r'])} vis={vis} entering={entering}
      voy={voy} beltR={restRadius} hotBelt={hotBelt} beltDragging={beltDragging} drawers={beltDrawers} phase={ph} />
  );

  const ui = (
    <div className="oc-band" data-phase={ph} data-ok={ck.ok || undefined} data-idle={idle || undefined}>
      <svg className="oc-band-svg" width={vw} height={vh} viewBox={`0 0 ${vw} ${vh}`} aria-hidden style={{ zIndex: 11 }}>
        <defs><clipPath id="oc-band-beltclip"><rect x={clipX} y={clipY} width={vw} height={220} /></clipPath></defs>
        <circle className="oc-band-belt-hit" data-band-belt="" clipPath="url(#oc-band-beltclip)" cx={sun.x} cy={sun.y}
          r={restRadius} fill="none" stroke="#fff" strokeOpacity={0} strokeWidth={26}
          style={{ pointerEvents: idle ? 'stroke' : 'none' }}
          onPointerDown={e => { if (idle) startDrag(e, { kind: 'belt' }); }}
          onPointerEnter={() => { if (!dragRef.current && idle) setHover({ belt: true }); }}
          onPointerLeave={() => { if (!dragRef.current) setHover(null); }} />
      </svg>
      <BeltPill x={label.x} y={label.y} n={kNow} hot={hotBelt} vis={vis} entering={entering} numCls={numCls}
        pulseCls={pulseCls} dragging={beltDragging} drawers={beltDrawers} G={G} />
      {planets}
      {locks}
      {tags}
      <svg className="oc-band-svg" width={vw} height={vh} viewBox={`0 0 ${vw} ${vh}`} aria-hidden style={{ zIndex: 32 }}>{thread}</svg>
      {carry}
      <VoyagerHit voy={voy} idle={idle} vw={vw} vh={vh} />
      <TipsBand G={G} voy={voy} vis={vis} entering={entering} />
    </div>
  );
  return (
    <>
      <SkyHost>{sky}</SkyHost>
      {createPortal(ui, root)}
    </>
  );
}

/** The AUTO · N pill on the belt (board beltLabelCss): accent with a glow, its number flips on a crossing. While the belt
 *  is dragged it follows the belt's radius, written per frame by the belt's loop (no React render per frame). */
function BeltPill({ x, y, n, hot, vis, entering, numCls, pulseCls, dragging, drawers, G }: {
  x: number; y: number; n: number; hot: boolean; vis: boolean; entering: boolean; numCls: string; pulseCls: string;
  dragging: boolean; drawers: React.MutableRefObject<Set<BeltDraw>>; G: EditGeo;
}) {
  const el = useRef<HTMLDivElement>(null);
  const geo = useRef(G); geo.current = G;
  const rest = useRef({ x, y }); rest.current = { x, y };
  useLayoutEffect(() => {
    const fn: BeltDraw = live => {
      const e = el.current; if (!e) return;
      if (!live) {   // the drag ended: back to React's place and the CSS glow
        e.style.left = `${rest.current.x}px`; e.style.top = `${rest.current.y - 9}px`;
        e.style.removeProperty('--glow-r'); e.style.removeProperty('--glow-a');
        return;
      }
      const p = beltLabelAt(geo.current, live.R), S = live.strain;
      e.style.left = `${p.x.toFixed(1)}px`; e.style.top = `${(p.y - 9).toFixed(1)}px`;
      e.style.setProperty('--glow-r', `${(16 + 10 * S).toFixed(1)}px`);
      e.style.setProperty('--glow-a', (0.42 + 0.3 * S).toFixed(2));
    };
    drawers.current.add(fn);
    return () => { drawers.current.delete(fn); };
  }, [drawers]);
  return (
    <div ref={el} className={`oc-band-beltlabel ${pulseCls}`} data-band-beltlabel="" data-hot={hot || undefined}
      style={{
        left: x, top: y - 9, opacity: vis ? 1 : 0,
        transition: `opacity ${vis ? 400 : 300}ms ease ${vis && entering ? 1600 : 0}ms${dragging ? '' : `, left ${MOVE_MS}ms ${EASE}, top ${MOVE_MS}ms ${EASE}`}`,
      }}>
      <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden><path d="M3 2 L1 5 L3 8 M7 2 L9 5 L7 8" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span>AUTO ·</span>
      <span className="oc-band-beltnum"><span className={numCls} data-band-beltn="">{n}</span></span>
    </div>
  );
}
const MOVE_MS = 520;

/** iOS 7 line padlock (board): unlocked with the shackle up and open; locked in the accent tint with it dropped. */
function Padlock({ on }: { on: boolean }) {
  return (
    <svg width="12" height="14" viewBox="0 0 12 14" aria-hidden style={{ overflow: 'visible' }}>
      <path className="oc-band-lock-body" d="M2.2 7 H9.8 A1.4 1.4 0 0 1 11.2 8.4 V12.2 A1.4 1.4 0 0 1 9.8 13.6 H2.2 A1.4 1.4 0 0 1 .8 12.2 V8.4 A1.4 1.4 0 0 1 2.2 7 Z"
        fill="none" strokeWidth="1.3" />
      <path className="oc-band-shackle" d="M3.4 7 V4.6 A2.6 2.6 0 0 1 8.6 4.6 V7" fill="none" strokeWidth="1.3" strokeLinecap="round"
        style={{ transform: on ? 'none' : 'translateY(-1.3px) rotate(-26deg)' }} />
    </svg>
  );
}

/** The sky's host: the first child of the Organic stage's wrapper, under the shrunk stage (it shows through the stage's
 *  80 % glass). Made once the band mounts (while the Drawer floats), removed when it unmounts. */
function SkyHost({ children }: { children: React.ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const parent = document.querySelector('.oc-stage-organic');
    if (!parent) return;
    const el = document.createElement('div');
    el.className = 'oc-ed-sky';
    el.setAttribute('aria-hidden', 'true');
    parent.prepend(el);
    setHost(el);
    return () => { el.remove(); setHost(null); };
  }, []);
  return host ? createPortal(children, host) : null;
}

// ───── debug (mock builds; never throws: register wraps every action) ─────
register('band.state', () => {
  const s = oc(), d = s.editingDraft;
  const out: Record<string, unknown> = { journey: journey().j, band: document.documentElement.dataset.drBand ?? 'off' };
  if (d) {
    const F = bandFrame(window.innerWidth, window.innerHeight, d, id => shortNameOf(id) ?? s.conversations[id]?.title ?? '');
    out.kb = F.BP.kb; out.L = F.BP.L; out.pos = F.BP.pos; out.restR = restR(F.BP); out.sun = F.G.sun; out.fit = F.G.fit;
    out.bubbles = F.BP.ER.bubbles; out.dock = F.BP.ER.dock; out.tags = F.tags; out.ok = F.ok; out.bad = [...F.bad];
  }
  return out;
});
let liveTimer = 0;
register('band.liveDemo', (id: unknown) => {
  const d = oc().editingDraft;
  const target = typeof id === 'string' ? id : d?.orb.find(o => o.tags.length)?.tags[0];
  if (!target) return false;
  window.clearInterval(liveTimer);
  let step = 0;
  const show = (a: TagActivity | null) =>
    setTagActivitySource(a ? { get: x => (x === target ? a : null), subscribe: () => () => {} } : registryTagSource);
  const tick = () => {
    step++;
    if (step <= 4) show({ label: 'Smart summary', progress: (step - 1) / 4, count: `${step}/4` });
    else if (step === 5) show({ label: 'Smart summary ready', done: true });
    else if (step >= 7) { window.clearInterval(liveTimer); show(null); }
  };
  tick();
  liveTimer = window.setInterval(tick, 900);
  return target;
});
void SUN_X; void SPRING;
