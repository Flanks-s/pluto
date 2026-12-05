import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { HOVER, HoverIntent } from '../intent';
import { CONTENT_GAUSSIAN } from '../flight/contentGaussian';
import { BRIEF } from '../layout/geometry';
import { liveColumn, type ColumnLive } from '../layout/columnMotion';
import { setGoalIslandGrowth } from '../../transcript/goalIsland';
import type { ConvId } from '../../store/types';
import { INTENT, intentMark } from '../../debug/intent';
import { register } from '../../debug/api';

/** Board .gi: the target (two rings) before the goal's one-liner and its GOAL label. */
export function TargetMark() {
  return (
    <svg className="oc-head-target" width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <circle cx="10" cy="10" r="8" /><circle cx="10" cy="10" r="4" />
    </svg>
  );
}

export function GoalLine({ line }: { line: string }) {
  const reduce = useReducedMotion();
  const t = reduce ? { duration: 0 } : { duration: CONTENT_GAUSSIAN.duration, ease: [1 / 3, 0, 2 / 3, 1] as const };
  return (
    <span className="oc-head-goal-slot">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span key={line} className="oc-head-goal-text" data-goal-text={line} initial={{ opacity: 0, filter: `blur(${CONTENT_GAUSSIAN.radius}px)` }}
          animate={{ opacity: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, filter: `blur(${CONTENT_GAUSSIAN.radius}px)` }} transition={t}>
          {line}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

const ANIM_MS = 520;
const openWidth = (g: ColumnLive) => Math.round(Math.min(BRIEF.island.openW, g.frame.w - 2 * BRIEF.island.side));
/** Where a hover on the shared curve counts as intent (the mini peek's threshold): HOVER.wait + HOVER.creep. */
const INTENT_MS = (HOVER.wait + HOVER.creep) * 1000;
const clock = () => performance.now() / 1000;

/**
 * S0401 B5 (sprint 261204, look unchanged): while the island opens or closes, line one's title and line two's one-liner
 * keep one box size, so their layers (composited for their fades) are moved instead of laid out and re-rastered in
 * every frame of the glass's growth (S0201-17: a `RasterTask` on `.oc-head-title` and on `.oc-head-goal` in ~21 frames
 * of each open and each close). Each text is centred in its box and its box is centred where the growing box is centred
 * (the title by auto margins between the lead and the chevron, the one-liner on the capsule's centre line), so the text
 * is drawn at the same place in every frame. Only for a text that fits the narrowest box of the motion: an ellipsized
 * one shows more or less of itself as the box grows or shrinks, which needs the layout in every frame, and is left as
 * it was. Dropped with the motion's classes (ANIM_MS), and in the frame a column motion changes the capsule's form,
 * font or widths (the island folding into a full column's capsule). `__oc.actions['island.freeze'](false)` turns it off
 * for an A / B (tests/pw/s0401-island.spec.ts).
 */
const FREEZE = { on: true };
register('island.freeze', (on?: unknown) => {
  if (typeof on === 'boolean') FREEZE.on = on;
  return FREEZE.on;
});
/** The inline properties the freeze writes (title: flex, width, margin-inline; one-liner: left, right, width). */
const FROZEN_PROPS = ['flex', 'width', 'margin-inline', 'left', 'right'];
/** The used width of a laid-out box (fractional; a running CSS transition's value of the moment). */
const usedW = (el: Element) => parseFloat(getComputedStyle(el).width) || 0;
/** `.oc-head-cap`'s side padding (columns.css): the one-liner's box is the capsule's width less this on each side. */
const CAP_PAD = 12;
interface Frozen { restW: number; openW: number; k: number; font: number; els: HTMLElement[] }

/**
 * S0401 B5 (OC Main 12-04: a fix of the written motion, columns.css "moves the box and grows both on the same curve"):
 * while the island opens or closes, the capsule box's position follows its width in the same frame. Before, the box's
 * `transform` was a CSS transition of its own, run by the compositor, and the width a layout transition: the position
 * ran ahead, and the capsule's centre swung ~8 px off its line and back (S0401 B5 where pass: 1443 -> 1434.6 -> 1443 px
 * on the open, 1443 -> 1451.9 -> 1443 on the close). Now the box's translate is `a + p * width` (a translate in % of
 * the box: Blink resolves it with the width of the frame) from where the box is drawn to its resting spot, so the
 * centre goes straight from its start to its end (at most the 0.5 px of the rounded rest spots apart). The rest spots
 * are the same whole pixels as before. For that moment the box also carries `will-change: transform` (columns.css), so
 * what sits at one place in it (the open goal) is moved as the compositor's transition moved it, not re-rastered at
 * each frame's subpixel offset. The texts FREEZE holds stay where they are on screen, but the box grows around them:
 * they move inside it by a new subpixel offset in most frames and are re-rastered as before (S0401 B5 where pass).
 * `__oc.actions['island.glide'](false)`: the old transition, for an A / B (tests/pw/s0401-island.spec.ts).
 */
const GLIDE = { on: true };
register('island.glide', (on?: unknown) => {
  if (typeof on === 'boolean') GLIDE.on = on;
  return GLIDE.on;
});
/** A glide: the box's offset from its resting spot at the start (`d0`), its width then (`ws`) and at rest (`w1`);
 *  `centred` once the resting width changed under it (a column motion): then it keeps its centre on the new spot's. */
interface Glide { d0: number; ws: number; w1: number; centred: boolean }
/** Where the box's left edge is drawn at the width `w` (the last plain spot `x` for the resting width `rw`). */
const glideX = (gl: Glide, x: number, rw: number, w: number) =>
  gl.centred || gl.w1 !== rw ? x + rw / 2 - w / 2 : x + (gl.d0 * (gl.w1 - w)) / (gl.w1 - gl.ws);

export function useTitleIsland(id: ConvId, cap: RefObject<HTMLButtonElement | null>, on: boolean, held = false) {
  // `wake` / `poll`: when to read the hover intent next (a timer through the wait and the grace, then a frame or two
  // until it has turned: no frame loop while nothing changes). `focused`: opened by keyboard focus.
  // `restW`: the closed capsule's width for the current form (the last `size()`); `frozen`: the texts held at one box
  // size for this open / close (FREEZE). `glide`: the box's position following its width (GLIDE); `from`: where the box
  // is drawn when an open / close starts, until the header writes its new resting spot; `plain`: that spot and width.
  const state = useRef({ open: false, openH: BRIEF.island.openH as number, timer: 0, wake: 0, poll: 0, focused: false,
    restW: 0, frozen: null as Frozen | null, glide: null as Glide | null, from: null as { x: number; w: number } | null,
    plain: { x: 0, w: 0 } });
  const intent = useMemo(() => new HoverIntent<ConvId>(), []);
  const applier = useRef<((g: ColumnLive) => void) | null>(null);
  const onRef = useRef(on);
  onRef.current = on;
  const heldRef = useRef(held);
  heldRef.current = held;

  const api = useMemo(() => {
    const unfreeze = () => {
      const f = state.current.frozen;
      if (!f) return;
      state.current.frozen = null;
      for (const el of f.els) for (const p of FROZEN_PROPS) el.style.removeProperty(p);
    };
    /** FREEZE: measured as drawn, before the open / close changes anything (no restyle forced with the new classes). */
    const freeze = (c: HTMLElement, g: ColumnLive) => {
      unfreeze();
      const st = state.current;
      const openW = openWidth(g);
      // The narrowest the capsule gets in this motion (an "open" narrower than the closed island in a narrow column).
      const wMin = Math.min(st.restW, openW);
      if (!FREEZE.on || !(wMin > 2 * CAP_PAD)) return;
      const capW = usedW(c);
      // Only a capsule drawn at its layout size (a column coming, going or smearing scales or stretches its header).
      if (!(capW > 0) || Math.abs(c.getBoundingClientRect().width / capW - 1) > 0.002) return;
      const range = document.createRange();
      const els: HTMLElement[] = [];
      const title = c.querySelector<HTMLElement>(':scope > .oc-head-title');
      if (title && title.scrollWidth <= title.clientWidth) {
        // Its box at wMin: the insets around it (padding, lead, chevron, gaps) do not change with the width.
        const w = usedW(title) - (capW - wMin);
        range.selectNodeContents(title);
        const text = range.getBoundingClientRect().width;
        if (text > 0 && text + 1 <= w) {
          title.style.setProperty('flex', 'none');
          title.style.setProperty('width', `${w}px`);
          title.style.setProperty('margin-inline', 'auto');
          els.push(title);
        }
      }
      const goal = c.querySelector<HTMLElement>(':scope > .oc-head-goal');
      if (goal) {
        const w = wMin - 2 * CAP_PAD;
        const lines = [...goal.querySelectorAll<HTMLElement>('.oc-head-goal-text')];
        range.selectNodeContents(goal);
        const content = range.getBoundingClientRect().width;
        if (lines.length && lines.every(l => l.scrollWidth <= l.clientWidth) && content > 0 && content + 1 <= w) {
          goal.style.setProperty('left', `calc(50% - ${w / 2}px)`);
          goal.style.setProperty('right', 'auto');
          goal.style.setProperty('width', `${w}px`);
          els.push(goal);
        }
      }
      if (!els.length) return;
      st.frozen = { restW: st.restW, openW, k: Math.min(1, Math.max(0, g.form)), font: g.titleFont, els };
    };
    const boxOf = (c: HTMLElement) => (c.parentElement?.classList.contains('oc-head-capbox') ? c.parentElement : null);
    const animate = (c: HTMLElement) => {
      // S0201-13 r6: the capsule's box (its position, ColumnsLayer) moves on the same curve as the glass grows.
      const box = boxOf(c);
      c.classList.add('oc-isl-anim');
      box?.classList.add('oc-isl-anim');
      // GLIDE: no transition of the box's transform of its own (columns.css); its position follows its width.
      box?.classList.toggle('oc-isl-glide', !!state.current.from);
      window.clearTimeout(state.current.timer);
      state.current.timer = window.setTimeout(() => {
        c.classList.remove('oc-isl-anim');
        box?.classList.remove('oc-isl-anim', 'oc-isl-glide');
        unfreeze();
        const st = state.current;
        st.from = null;
        if (!st.glide) return;
        st.glide = null;
        // The box at rest: its plain whole-pixel spot again (the same place: the glide ends there).
        const g = liveColumn(id);
        if (g) applier.current?.(g);
      }, ANIM_MS);
    };
    const setOpen = (open: boolean) => {
      const c = cap.current, g = liveColumn(id);
      if (!c || !g) return;
      const want = open && onRef.current && !heldRef.current && g.form < 0.5 && !g.leaving;
      if (want === state.current.open) return;
      freeze(c, g);
      // GLIDE: where the box is drawn now (its width of the moment, mid-motion too), before anything changes.
      const st = state.current, box = boxOf(c);
      const ws = box && GLIDE.on ? usedW(box) : 0;
      st.from = ws > 0 ? { x: st.glide ? glideX(st.glide, st.plain.x, st.plain.w, ws) : st.plain.x, w: ws } : null;
      if (want) {
        const ow = openWidth(g);
        c.style.setProperty('--isl-open-w', `${ow - 32}px`);
        const full = c.querySelector<HTMLElement>('.oc-head-goalfull');
        // Board: 12 above the GOAL label, the text under it, 14 below; never less than the board's 106.
        state.current.openH = Math.max(BRIEF.island.openH, Math.ceil(12 + (full?.offsetHeight ?? 0) + 14));
      }
      state.current.open = want;
      c.classList.toggle('is-open', want);
      animate(c);
      if (INTENT.on) intentMark(c, `island: ${want ? 'open' : 'close'}`, ANIM_MS);
      applier.current?.(g);
      setGoalIslandGrowth(id, want ? state.current.openH - BRIEF.island.h : 0);
    };
    const s = state.current;
    const stopWake = () => {
      window.clearTimeout(s.wake);
      cancelAnimationFrame(s.poll);
      s.wake = 0;
      s.poll = 0;
    };
    // Open while the hover counts (on it, past the threshold, or in the grace after leaving) or focus holds it.
    // `poll`: woken by the wait's or the grace's timer; read again each frame until the intent has turned (the
    // timer can fire a hair early, and the films' virtual clock moves with frames, not timers).
    const sync = (poll = false) => {
      s.wake = 0;
      s.poll = 0;
      const f = intent.frame(clock());
      setOpen((f.live ? f.committed : f.phase === 'grace') || s.focused);
      const turning = f.key !== null && (f.live ? !f.committed : f.phase === 'grace');
      if (poll && turning) s.poll = requestAnimationFrame(() => sync(true));
    };
    return {
      /** The capsule's size for the live geometry; `rest` is the plain capsule's width for this form. */
      /** `closed`: the widest it is drawn when not hovered across the forms of this motion (the island's own width in
       *  the brief form), what the header crossings must avoid; the open island stays inside its column. */
      size(g: ColumnLive, rest: number): { w: number; h: number; r: number; closed: number } {
        const c = cap.current;
        const k = Math.min(1, Math.max(0, g.form));
        if (!onRef.current || !c) {
          unfreeze();
          state.current.restW = rest;
          if (c) { c.style.paddingBottom = ''; c.style.removeProperty('--isl'); }
          return { w: rest, h: g.title.h, r: g.title.h / 2, closed: rest };
        }
        if (state.current.open && k >= 0.5) {
          // Turning full: the island folds into the capsule with the form.
          state.current.open = false;
          c.classList.remove('is-open');
          setGoalIslandGrowth(id, 0);
        }
        const I = BRIEF.island;
        const iw = Math.min(I.w, g.title.w);
        let w = Math.round(iw + (rest - iw) * k);
        state.current.restW = w;
        // FREEZE: a column motion that changes the form, the font or the widths ends the held text boxes in its frame.
        const f = state.current.frozen;
        if (f && (f.restW !== w || f.k !== k || f.font !== g.titleFont || f.openW !== openWidth(g))) unfreeze();
        // A column turning brief grows its capsule into the island as it goes: the crossings are planned with the
        // island's width from the first frame (R1 saw one frame of 6 px when they were planned with the capsule's).
        const closed = Math.max(w, iw);
        let h = I.h + (g.title.h - I.h) * k;
        const r = I.r + (g.title.h / 2 - I.r) * k;
        // Line one keeps a 32 px band at the top (board .ln at top 9 for a 13 px line), whatever the island's height.
        const row = 32 + (g.title.h - 32) * k;
        if (state.current.open) { w = openWidth(g); h = state.current.openH; }
        c.style.paddingBottom = `${Math.max(0, h - row).toFixed(2)}px`;
        c.style.setProperty('--isl', (1 - k).toFixed(4));
        return { w, h, r, closed };
      },
      enter: () => {
        if (!onRef.current) return;
        const t = clock();
        intent.enter(id, t);
        stopWake();
        // Back within the grace of an open island: the curve carries on past the threshold, it stays open.
        if (intent.frame(t).committed) sync();
        else s.wake = window.setTimeout(() => sync(true), INTENT_MS);
      },
      /** Pointer leave and blur (ColumnsLayer wires both here). */
      leave: (e?: { type?: string }) => {
        if (e?.type === 'blur' || e?.type === 'focusout') { s.focused = false; sync(); return; }
        const t = clock();
        intent.leave(id, t);
        stopWake();
        sync();
        // Left an open island: it folds when the grace is over, unless the pointer comes back first.
        if (intent.frame(t).phase === 'grace') s.wake = window.setTimeout(() => sync(true), HOVER.grace * 1000);
      },
      focus: (e: { currentTarget: HTMLElement }) => {
        if (!e.currentTarget.matches(':focus-visible')) return;
        s.focused = true;
        sync();
      },
      /** A press on the capsule forgets a hover that had not counted yet (QPeek's dismiss on a press). */
      press: () => {
        if (intent.frame(clock()).committed) return;
        intent.reset();
        stopWake();
      },
      /** Close and forget the hover and the focus (the island goes away, or a notice takes the title). */
      drop: () => { intent.reset(); stopWake(); s.focused = false; setOpen(false); },
      stopWake,
      setOpen,
      unfreeze,
      /** The box's translate for its resting spot `x` (whole px), `y`, resting width `w` (ColumnsLayer's header): the
       *  plain spot, or while the island opens or closes the glide from where the box was drawn (GLIDE). */
      place(x: number, y: number, w: number): string {
        const st = state.current;
        if (st.from) {
          // The first write of an open / close: its resting spot is known now.
          const dw = w - st.from.w;
          st.glide = Math.abs(dw) >= 0.5 ? { d0: st.from.x - x, ws: st.from.w, w1: w, centred: false } : null;
          st.from = null;
        }
        const gl = st.glide;
        st.plain = { x, w };
        if (!gl) return `translate3d(${x}px,${y}px,0)`;
        if (gl.w1 !== w) gl.centred = true;
        // left(w) = a + p * w for the box's width w of each frame: p as a translate in % of the box.
        const p = gl.centred ? -0.5 : -gl.d0 / (gl.w1 - gl.ws);
        const a = glideX(gl, x, w, 0);
        return `translate3d(${a.toFixed(3)}px,${y}px,0) translateX(${(p * 100).toFixed(5)}%)`;
      },
    };
  }, [id, cap, intent]);

  // Losing the island (a draft) or a notice taking the title over closes it.
  useEffect(() => { if (!on || held) api.drop(); }, [on, held, api]);
  // The press listener lives here so the hover rule stays in one file (ColumnsLayer wires enter / leave / focus).
  useEffect(() => {
    const c = cap.current;
    if (!c) return;
    c.addEventListener('pointerdown', api.press);
    return () => c.removeEventListener('pointerdown', api.press);
  }, [cap, api]);
  useEffect(() => () => {
    window.clearTimeout(state.current.timer);
    api.stopWake();
    api.unfreeze();
    setGoalIslandGrowth(id, 0);
  }, [id, api]);
  return { ...api, on, applier };
}
