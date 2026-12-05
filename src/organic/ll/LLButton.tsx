import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { oc, useOC } from '../../store';
import { useGeometry } from '../layout/useGeometry';
import { useOverlayRoot } from '../dock/overlay';
import { closePeek } from '../dock/Peek';
import { now } from '../dock/motion';
import { bindDockRise, dockRise } from '../layout/dockRise';
import { LLPlace, llLive } from './place';
import { LLDrag, type Special } from './drag';
import { startLLInputTrace } from './inputTrace';
import { LANDING } from '../drag/landing';
import { columnMotion } from '../layout/columnMotion';
import { claimPress } from '../intent/nope';
import { CROSS } from '../layout/crossing';
import { AUTO_SPRING } from '../layout/geometry';
import { Spring } from '../layout/spring';
import { onReset } from '../../debug/api';
import { LLMenu } from './LLMenu';
import { LLIsland, island, islandAnchor } from './LLIsland';
import { TRASH, leaveOrganicSoftly, trashCentre } from './trash';
import { setFloatDrag, type FloatHover } from '../drawer/float/floatDrag';
import { inWell, pinBusy, pinButton, pinCancel, pinDrop, pinFollow, pinPress, pinState, usePinField, wellPull } from '../drawer/pin';
import { buttonPose, editDrag, inScene, journey, onButtonPose, registerButtonHome, row, useJourney } from '../drawer/r3/contract';
import { useT } from '../../i18n';
import './ll.css';

const ACCOUNT_NAME = '';
/** The disc: a 42 px box drawn at LL's 36 (macOS SunHoverParameters llIdle 36 on llOpen 42; the mode flight's copy
 *  is drawn the same way, flight.css .oc-fl-ll), 1.1 x in hand (R06). */
const DISC = { box: 42, d: 36 } as const;
/** The hint stands this far above the button's centre (board Flow: top = centre - 60 on a 44 px button, so its bottom
 *  is 10 px over the button's top). */
const HINT_ABOVE = 56;

const CLOSE_DRAWER_AFTER_DROP = true;

type Pt = { x: number; y: number };
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** The button's own places under its (raw, in-hand) centre: the floating drawer's gravity well, then the trash. */
function specialAt(c: Pt | null, hand: boolean): Special {
  if (!c) return null;
  if (hand && inWell(c)) return 'well';
  if (dist(c, trashCentre()) < TRASH.hit) return 'trash';
  return null;
}

/** The floating drawer is up (a Peek from one of its rows keeps it up under it, W5-09). */
const drawerFloating = (o: { kind: string; from?: string }) => o.kind === 'drawer' || (o.kind === 'peek' && o.from === 'drawer');

export function LLButton() {
  const tt = useT();
  const g = useGeometry();
  const hasDraft = useOC(s => !!s.newChatDraft);
  const root = useOverlayRoot();
  const live = useOC(s => s.source === 'live-core');
  const account = useOC(s => s.coreAccount);
  // Real data or nothing (user principle 1, no visual fallback; director 12-01 from S0102-04's CANDIDATES): a live
  // Core that reports no account leaves the disc empty and the label without a name.
  const accountName = live ? account?.name : ACCOUNT_NAME;
  const initials = live ? account?.initials ?? '' : '';
  const overlayKind = useOC(s => s.overlay.kind);
  // The gesture's phase (pin.ts) and the Drawer's journey (r3/contract: lane D4b places the button while the scene is up).
  const pinPhase = usePinField('phase');
  const journeyNow = useJourney().j;
  const editing = useOC(s => !!s.editingDraft);
  const refs = useRef<Record<string, HTMLElement | null>>({});
  const set = (k: string) => (el: HTMLElement | null) => { refs.current[k] = el; };
  const [hover, setHover] = useState(false);
  /** Pressed or carried: the hint stays away. */
  const [busy, setBusy] = useState(false);

  // LL's place follows L1's column motion frame by frame (place.ts, L1-14), not the geometry's target: it rides the
  // capsule it sits in, and where its way would cross another input it fades out and comes back at its new place.
  const place = useMemo(() => new LLPlace(), []);
  // R06: LL in hand (drag.ts). While held it follows the pointer; let go, it springs to its place.
  const drag = useMemo(() => new LLDrag(), []);
  const homeRef = useRef<Pt>({ x: 0, y: 0 });
  const drawn = useRef<Pt>({ x: 0, y: 0 });
  const gRef = useRef(g); gRef.current = g;
  /** Where the gesture or the journey last drew the button (null: it is the button's own). */
  const heldAt = useRef<Pt | null>(null);
  /** The left press now in progress: whether the drawer was floating before it (a short press then closes it), and
   *  whether a Peek from a drawer row was over it (that press only closes the Peek). */
  const gesture = useRef<{ wasFloating: boolean; peek: boolean } | null>(null);
  const railLifted = g.dockRailTop !== undefined;
  const previousRail = useRef({ lifted: railLifted, hasDraft });
  const slotY = useMemo(() => new Spring(g.ll.cy, AUTO_SPRING.response, AUTO_SPRING.damping), []);
  const lastRailFrame = useRef<number | null>(null);
  const hidden = useRef(false);
  const placeRaf = useRef(0);
  /** A press while the editing scene is up belongs to the journey's drag (r3/contract editDrag, lane D4b). */
  const scenePress = useRef<number | null>(null);

  const applyPlace = useCallback(() => {
    const t = now(), rise = dockRise.get().px, y = slotY.value - rise;
    const p = place.step(gRef.current, t, y);
    const home = { x: p.x, y };
    homeRef.current = home;
    const pose = buttonPose(innerWidth, innerHeight, performance.now());
    const held = pose ? null : pinButton(innerWidth, innerHeight);
    if (!held && !pose && heldAt.current) { drag.rehome(heldAt.current, home, t); heldAt.current = null; }
    let c = pose ? { x: pose.x, y: pose.y } : held ? { x: held.x, y: held.y } : drag.centre(home, t);
    if (held || pose) heldAt.current = c;
    else if (drag.held && pinState().phase === 'hand') {
      // In the hand over the floating drawer (board moveTo): within 48 px of the well it is pulled toward its centre;
      // over a bubble, within 44 px of its groove (6 px in, 36 wide: centre 24 from its left) by .35 (1 − d/44).
      if (inWell(c)) c = wellPull(c);
      else {
        const z = drag.currentZone;
        if (z?.kind === 'target' && !z.orb) {
          const gx = z.rect.x + 24, gy = row(innerHeight), dg = Math.hypot(c.x - gx, c.y - gy);
          if (dg < 44) { const k = 0.35 * (1 - dg / 44); c = { x: c.x + (gx - c.x) * k, y: c.y + (gy - c.y) * k }; }
        }
      }
    }
    drawn.current = c;
    // The Dock reads LL's own place (a planet never lands on it); carried by the Pin or the journey it is not in the row.
    llLive.x = p.x; llLive.y = y; llLive.d = gRef.current.metrics.me; llLive.v = held ? 0 : p.v;
    const r = refs.current, hit = r.hit, body = r.body, disc = r.disc, hint = r.hint;
    // Written only when it changes (S0401 B4): setting `hidden` to the value it already has still rewrites the
    // attribute and recalcs the ring's style, once per placement, i.e. every frame of the journey's streamer.
    const ring = r.dragRing, ringHidden = !drag.held || drag.special === 'well';
    if (ring && ring.hidden !== ringHidden) ring.hidden = ringHidden;
    if (disc) {
      const tr = held ? held.transition : '';
      if (disc.style.transition !== tr) disc.style.transition = tr;
      // The journey's pose is in multiples of the 40 px editing button (contract ButtonPose; Organic's 36 px = .9).
      const k = held ? held.scale : drag.scale(t), d = pose ? 40 : DISC.d, sx = pose ? pose.sx : k, sy = pose ? pose.sy : k;
      disc.style.transform = `translate(${(c.x - DISC.box / 2).toFixed(2)}px,${(c.y - DISC.box / 2).toFixed(2)}px)`
        + (pose?.rot ? ` rotate(${pose.rot.toFixed(2)}deg)` : '') + ` scale(${(d / DISC.box * sx).toFixed(4)},${(d / DISC.box * sy).toFixed(4)})`;
      const op = pose ? pose.opacity.toFixed(3) : '';
      if (disc.style.opacity !== op) disc.style.opacity = op;
    }
    const v = drag.held || held || pose || gesture.current ? 1 : p.v;
    if (hit) {
      hit.style.left = `${(c.x - 24).toFixed(2)}px`; hit.style.top = `${(c.y - 24).toFixed(2)}px`;
      hit.style.pointerEvents = v < 0.5 && !drag.pressed ? 'none' : '';
    }
    if (hint) { hint.style.left = `${(c.x - DISC.d / 2).toFixed(2)}px`; hint.style.top = `${(c.y - HINT_ABOVE).toFixed(2)}px`; }
    if (body) {
      // Out of sight like a crossing Dock planet: fades and shrinks a little round its centre.
      const f = CROSS.scale + (1 - CROSS.scale) * v;
      body.style.opacity = v >= 0.999 ? '' : v.toFixed(3);
      body.style.transformOrigin = v >= 0.999 ? '' : `${c.x.toFixed(1)}px ${c.y.toFixed(1)}px`;
      body.style.transform = v >= 0.999 ? '' : `scale(${f.toFixed(4)})`;
    }
    hidden.current = v < 0.5;
    // The island rides the button (the Dock's rise); carried by the Pin or the journey it has none.
    const was = islandAnchor.visible;
    islandAnchor.x = c.x; islandAnchor.y = c.y; islandAnchor.visible = v >= 0.999 && !held && !pose; islandAnchor.pinned = false;
    if (was !== islandAnchor.visible) island.kick(); else island.paint();
    if (drag.held) {
      const G = gRef.current, d = G.metrics.me;
      drag.showCue({ x: p.x - d / 2, y: y - d / 2, w: d, h: d }, { x: G.metrics.inset, y: y - d / 2, w: d, h: d });
      // The floating Drawer's layers follow the button as drawn (pulled), and light what it is over.
      setFloatDrag({ dragging: true, bx: c.x, by: c.y, hv: hoverNow() });
    }
    if ((p.busy || drag.moving(t) || slotY.moving) && !placeRaf.current) {
      placeRaf.current = requestAnimationFrame(frame => {
        placeRaf.current = 0;
        // Only this callback advances the rail spring. A stalled first paint or a long frame mid-gesture
        // cannot consume the spring between paints, even when a column or Dock-rise callback also places LL.
        if (slotY.moving) {
          const last = lastRailFrame.current;
          const dt = last === null ? 1 / 60 : Math.min((frame - last) / 1000, 1 / 30);
          lastRailFrame.current = slotY.step(dt) ? frame : null;
        }
        applyPlaceRef.current();
      });
    }
  }, [drag, place, slotY]);
  const applyPlaceRef = useRef(applyPlace); applyPlaceRef.current = applyPlace;

  /** What the carried button is over (board targetAt): the well, the trash, a bubble (a Split half too) or a planet. */
  function hoverNow(): FloatHover | null {
    if (drag.special === 'well' || drag.special === 'trash') return { kind: drag.special };
    const z = drag.currentZone;
    if (z?.kind === 'target') return { kind: z.orb ? 'orb' : 'bubble', id: z.conv };
    if (z?.kind === 'half') return { kind: 'bubble', id: z.conv };
    return null;
  }

  const endCarry = useCallback(() => {
    setFloatDrag({ dragging: false, hv: null });
    setBusy(false);
    const s = oc();
    if (s.llCarry) s.setLLCarry(false);
  }, []);
  /** Esc, a lost pointer, the window losing focus: the button goes home, the drawer stays. */
  const cancelDrag = useCallback(() => {
    drag.cancel(homeRef.current, now(), drag.held ? drawn.current : undefined);
    if (gesture.current) { gesture.current = null; pinCancel(); }
    endCarry();
    applyPlaceRef.current();
  }, [drag, endCarry]);
  useEffect(() => {
    const off = columnMotion.onFrame(() => applyPlaceRef.current());
    return () => { off(); cancelAnimationFrame(placeRaf.current); placeRaf.current = 0; };
  }, []);

  // Keep the inputs current and repaint at once.
  useLayoutEffect(() => {
    const prev = previousRail.current;
    previousRail.current = { lifted: railLifted, hasDraft };
    // New Chat can lift the rail out of the input row in one layout update. LL uses the Dock's slot spring.
    if (prev.lifted !== railLifted && (hasDraft || prev.hasDraft) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      slotY.setTarget(g.ll.cy);
    } else if (slotY.target !== g.ll.cy) {
      slotY.snap(g.ll.cy);
      lastRailFrame.current = null;
    }
    applyPlace();
  });

  useEffect(() => {
    const trace = startLLInputTrace(() => refs.current.hit, id => drag.ownsPointer(id));
    // Track the owning pointer through the window even if the button loses element capture mid-gesture.
    const move = (e: PointerEvent) => {
      if (scenePress.current === e.pointerId) { editDrag()?.move({ x: e.clientX, y: e.clientY }); applyPlaceRef.current(); return; }
      if (!drag.ownsPointer(e.pointerId)) { if (drag.pressed) trace?.note(e, 'different-pointer'); return; }
      if (oc().editingDraft) { setBusy(false); cancelDrag(); return; }
      const step = drag.move(e, now());
      trace?.note(e, step === 'began' ? 'picked-up' : step === 'move' ? 'carried' : 'below-threshold');
      if (!step) return;
      if (step === 'began') {
        // Picked up (6 px): the menu goes, a Peek from a drawer row goes back to its drawer; the floating drawer stays.
        const s = oc();
        if (s.overlay.kind === 'peek' && s.overlay.from === 'drawer') closePeek();
        else if (s.overlay.kind !== 'none' && s.overlay.kind !== 'drawer') s.closeOverlay();
        s.setDragging(true);
        s.setLLCarry(true);
        setBusy(true);
      }
      const raw = drag.centreFor({ x: e.clientX, y: e.clientY });
      drag.special = specialAt(raw, pinState().phase === 'hand');
      drag.updateTarget();
      applyPlaceRef.current();
      pinFollow(drawn.current, drag.special === 'well');
    };
    const up = (e: PointerEvent) => {
      if (scenePress.current === e.pointerId) {
        scenePress.current = null;
        editDrag()?.up({ x: e.clientX, y: e.clientY });
        applyPlaceRef.current();
        return;
      }
      if (!drag.ownsPointer(e.pointerId)) return;
      const p = { x: e.clientX, y: e.clientY };
      const g = gesture.current;
      gesture.current = null;
      const carried = drag.held;
      if (!carried) {
        // A short press (no 6 px, however long it was held): the drawer it summoned stays floating; one that was
        // already floating closes; a press that only closed a drawer row's Peek leaves the drawer up.
        drag.up(p, homeRef.current, now());
        trace?.note(e, 'released-press');
        setBusy(false);
        pinCancel();
        if (g?.wasFloating && !g.peek && drawerFloating(oc().overlay)) oc().closeOverlay();
        applyPlaceRef.current();
        return;
      }
      drag.special = specialAt(drag.centreFor(p), pinState().phase === 'hand');
      const at = drawn.current;
      if (drag.special === 'well') {
        // Let go in the well: it drops in (r3/contract dropIntoWellNow; lane D4b's journey places it from here on, else
        // it springs home from where it was let go).
        const r = pinDrop(at, drag.centreFor(p) ?? p);
        drag.cancel(homeRef.current, now(), at);
        trace?.note(e, `released-well-${r ?? 'none'}`);
        endCarry();
        applyPlaceRef.current();
        return;
      }
      const before = oc().layout;
      const released = drag.up(p, homeRef.current, now(), at);
      trace?.note(e, `released-${released ?? 'press'}`);
      pinCancel();
      endCarry();
      // The trash: leave Organic, no confirmation (the long way there was it). Through L5's mode switch, which flies
      // (never setMode directly).
      if (released === 'trash') leaveOrganicSoftly();
      // A drop that took effect (Focused, back to Auto, a Split half): the drawer has done its job and closes.
      else if (CLOSE_DRAWER_AFTER_DROP && oc().layout !== before && drawerFloating(oc().overlay)) oc().closeOverlay();
      applyPlaceRef.current();
    };
    const cancel = (e: PointerEvent) => {
      if (scenePress.current === e.pointerId) { scenePress.current = null; editDrag()?.cancel(); return; }
      if (!drag.ownsPointer(e.pointerId)) return;
      trace?.note(e, 'cancelled');
      setBusy(false);
      cancelDrag();
    };
    const out = (e: PointerEvent) => {
      if (e.relatedTarget) return;
      const hit = refs.current.hit;
      if (drag.ownsPointer(e.pointerId) && !hit?.hasPointerCapture(e.pointerId)) {
        trace?.note(e, 'left-without-capture');
        setBusy(false);
        cancelDrag();
      }
    };
    const blur = (e: FocusEvent) => {
      if (scenePress.current !== null) { scenePress.current = null; editDrag()?.cancel(); }
      if (drag.pressed) trace?.note(e, 'window-blur');
      setHover(false); setBusy(false);
      cancelDrag();
    };
    const down = (e: PointerEvent) => {
      const hit = refs.current.hit;
      // A fresh down for this pointer ends a stale gesture whose up never reached the window.
      if (drag.ownsPointer(e.pointerId)) {
        trace?.note(e, 'stale-press');
        cancelDrag();
      }
      // While the editing scene is up the button's drags are the journey's (r3/contract editDrag: drag into the wormhole
      // to save, away to escape; lane D4b).
      if (hit && e.target === hit && e.button === 0 && e.isPrimary && inScene(journey().j)) {
        const h = editDrag();
        if (!h) return;
        e.preventDefault(); e.stopPropagation();
        scenePress.current = e.pointerId;
        try { hit.setPointerCapture(e.pointerId); } catch { /* window listeners still track this pointer */ }
        h.down({ x: e.clientX, y: e.clientY });
        return;
      }
      if (!hit || e.target !== hit || oc().editingDraft) return;
      if (e.button !== 0 || !e.isPrimary) { trace?.note(e, 'non-primary-press'); return; }
      const s = oc(), o = s.overlay;
      // Rule 7: with another overlay open (the button's menu, a Dock Peek, orb detail…), a press anywhere (the button
      // too) only closes it. The floating drawer, and a Peek from one of its rows, are the button's own.
      if (o.kind !== 'none' && !drawerFloating(o)) { trace?.note(e, 'overlay-open'); return; }
      if (s.mode !== 'organic') return;
      if (s.dragging) { trace?.note(e, 'drag-already-active'); return; }
      // The menu's Pin is carrying it into the well: the press waits.
      if (pinBusy()) { trace?.note(e, 'pin-busy'); return; }
      claimPress(e); // the press summons the drawer and can become a drag; it never says "nope" (S3001-01)
      if (!drag.down(e.pointerId, { x: e.clientX, y: e.clientY }, drawn.current)) {
        trace?.note(e, 'different-pointer');
        return;
      }
      setBusy(true);
      try { hit.setPointerCapture(e.pointerId); } catch { /* window listeners still track this pointer */ }
      trace?.note(e, hit.hasPointerCapture(e.pointerId) ? 'armed' : 'armed-without-capture');
      // The gold standard: the press summons the floating drawer (and its well) at once; the button is in the hand.
      const wasFloating = drawerFloating(o);
      gesture.current = { wasFloating, peek: o.kind === 'peek' };
      if (!wasFloating) s.openOverlay({ kind: 'drawer' });
      pinPress(drawn.current);
      applyPlaceRef.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (drag.pressed || gesture.current) {
        // Esc takes the button back and nothing else: the floating drawer stays.
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        trace?.note(e, 'escape');
        setBusy(false);
        cancelDrag();
      }
    };
    window.addEventListener('pointermove', move, { capture: true, passive: true });
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    document.addEventListener('pointerout', out);
    window.addEventListener('blur', blur);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    const offReset = onReset(() => { cancelDrag(); });
    try {
      window.__oc?.register('ll', () => ({
        mode: drag.held ? 'drag' : drag.pressed ? 'press' : 'idle',
        hint: !!refs.current.hint?.classList.contains('on'),
        hintOpacity: refs.current.hint ? +getComputedStyle(refs.current.hint).opacity : 0,
        menu: oc().overlay.kind === 'llMenu', pinned: oc().drawerPinned, carried: oc().llCarry, pin: pinState().phase,
        special: drag.special,
        island: island.state(), drawn: { x: drawn.current.x, y: drawn.current.y },
        raw: drag.held ? drag.centreFor(drag.pointerNow) : null,
      }));
    } catch { /* debug only */ }
    return () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      document.removeEventListener('pointerout', out);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      offReset();
      trace?.stop();
      drag.cancel(homeRef.current, now());
      gesture.current = null;
      if (oc().llCarry) oc().setLLCarry(false);
    };
  }, [cancelDrag, drag, endCarry]);

  // LL rises with the Dock row (L1's dockRise: bars, planets and LL together).
  useLayoutEffect(() => bindDockRise(() => applyPlaceRef.current()), []);
  // While the editing scene is up the journey (lane D4b) tells each frame its pose changes, and once when it stops:
  // the button is placed then and only then (no frame loop of its own; nothing at rest).
  useEffect(() => onButtonPose(() => applyPlaceRef.current()), []);
  // Organic's real home for the journey (r3/contract buttonHome): lane D4b starts the fall from it and ends the hand-back
  // on it, so nothing jumps (Organic keeps its shipped geometry, not the board's 52).
  useEffect(() => { registerButtonHome(() => ({ ...homeRef.current })); return () => registerButtonHome(null); }, []);
  // The Pin took the button or let it go, or the journey moved on: place it now.
  useEffect(() => { applyPlaceRef.current(); }, [pinPhase, journeyNow]);

  const menuAnchor = drawn.current;
  const hintOn = hover && !busy && overlayKind === 'none' && !island.want && !editing && !inScene(journeyNow);
  const ui = (
    <>
      {/* Under the button: its island (the button is in the hand, above it). */}
      <LLIsland geo={g.llIsland} />
      <div className="oc-ll-body" ref={set('body')}>
        <div className="oc-ll-disc" ref={set('disc')} aria-hidden>
          <span className="oc-ll-drag-ring" ref={set('dragRing')} hidden
            style={{ borderColor: `rgb(${LANDING.ACCENT} / ${LANDING.RING_A})` }} />
          <span className="oc-ll-t">{initials}</span>
        </div>
        <button type="button" className="oc-ll-hit" ref={set('hit')} data-oc-ll-hit=""
          aria-label={accountName
            ? tt('{account}: action button. Click for the {drawer}, right-click for its menu', { account: accountName, drawer: tt('Drawer') })
            : tt('Action button. Click for the {drawer}, right-click for its menu', { drawer: tt('Drawer') })}
          aria-haspopup="menu" aria-expanded={overlayKind === 'llMenu'}
          onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
          onClick={e => {
            // A pointer's press and release are the gesture (the window's pointer listeners above); only a click from
            // the keyboard (Enter / Space, detail 0) toggles the drawer here.
            if (e.detail > 0) { drag.swallowClick = false; return; }
            const s = oc();
            if (s.editingDraft || s.drawerPinned || pinBusy()) return;
            if (s.overlay.kind === 'drawer') s.closeOverlay(); else s.openOverlay({ kind: 'drawer' });
          }}
          onContextMenu={e => {
            e.preventDefault();
            const s = oc();
            if (s.editingDraft || pinBusy()) return;
            if (s.overlay.kind === 'llMenu') { s.closeOverlay(); return; }
            // The menu takes the help ask's place (board Flow llRight).
            island.dismiss('help');
            s.openOverlay({ kind: 'llMenu' });
          }} />
      </div>
      <div className={`oc-ll-hint${hintOn ? ' on' : ''}`} ref={set('hint')} aria-hidden>{tt('click · right-click · drag')}</div>
      <LLMenu anchor={menuAnchor} />
    </>
  );
  return root ? createPortal(<div className="oc-ll" ref={set('root')}>{ui}</div>, root) : null;
}
