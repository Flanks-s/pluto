// Dock rise: one shared value for everything in the Dock row, so bars (L1), Dock planets and LL (L2) rise together.
// Owner: L1.
//
// USAGE (any lane):
//   import { bindDockRise, dockRise } from '../layout/dockRise';
//   // In a layout effect; the callback runs at once and on every frame while the rise moves:
//   useLayoutEffect(() => bindDockRise(r => { el.style.translate = `0 ${-r.px}px`; }), []);
//   dockRise.get()   // { lift, px, hover, pointerX } right now, e.g. inside your own per-frame code
//   Mark any editor that lives in the Dock row (a Peek reply field, ...) with the attribute `data-dock-editor`:
//   while it has the keyboard the Dock stays up (the composer textareas already carry it).
//   The returned function unbinds. Values are plain numbers; apply them as a transform (never top/left).
//
// INTERFACE
//   bindDockRise(fn: (r: DockRiseState) => void): () => void   called now and every frame while the rise moves
//   dockRise.get(): DockRiseState                              { lift 0..1, px (= lift * 12), hover 0..1, pointerX }
//   DOCK_RISE_PX = 12
//   Who should use it: every Dock-row part (bars: L1; Dock planets, LL, Peek anchors: L2) moves up by px; planets
//   magnify by hover and pointerX (AutoLayout.magnified / FocusLayout.magnified, L2).
//
// WHAT IT DOES (macOS Organic/DockNode.swift pointer(_:now:), retargetLift, AutoLayout.raised):
// - lift 0..1 is up while the pointer is over the Dock row or a Dock editor has the keyboard. The row is entered 24 px
//   above the bars' resting top and left 36 px above it (hysteresis); leaving waits 80 ms before the Dock comes down.
// - lift springs up with response 0.26 / damping 0.86 and down with 0.30 / 0.90; px = lift * 12 (hoverRise 12, Tuning
//   dockHoverRise). Every bar, planet and LL moves up by px; sizes stay; the columns stay where they are.
// - hover 0..1 is the pointer part alone (same zone and springs, without the editor), with pointerX: what the planets'
//   magnification follows (AutoLayout.magnified).
// - While any overlay is open (model picker, Peek, LL hover, orb menu) the rise holds where it was and ignores the
//   pointer, so the Dock never reacts underneath a menu (M14); when the overlay closes, the latest pointer counts again.
// - Focused and Split: the Dock is still (no rise, no magnification), as macOS DockNode.still.
// - S3001-02 round 2 (director, PLAN-S3001 §A "hover has no instant effect"): the pointer alone lifts the row only with
//   "Magnify Dock on hover" on (settings.magnifyDock, default off). A Dock editor with the keyboard still lifts it, and
//   `hover` (what magnification follows) is unchanged.
// - While something is carried (store `dragging`, L4) the rise holds where it is and nothing magnifies (macOS
//   DockNode.hoverFrame: holding a node, amount = 0).
// Nothing runs at rest: the loop stops once both springs have arrived (docs/ARCHITECTURE.md rule 8).
import { useOC } from '../../store';
import { shownLayout } from '../../store/slices/drag';
import { tunedMetrics } from './geometry';
import { Spring } from './spring';

export const DOCK_RISE_PX = 12;
const ENTER_ABOVE = 24, LEAVE_ABOVE = 36, LEAVE_DELAY_MS = 80;
const UP = { response: 0.26, damping: 0.86 }, DOWN = { response: 0.3, damping: 0.9 };

export interface DockRiseState {
  /** 0 resting .. 1 risen. */
  lift: number;
  /** How far the Dock row is up, in px (lift * 12). Move things by translateY(-px). */
  px: number;
  /** 0..1, the pointer over the Dock row (for magnification). */
  hover: number;
  /** The pointer's x while it is over the Dock row (kept after it leaves, as macOS keeps pointerX). */
  pointerX: number | null;
}

type Listener = (r: DockRiseState) => void;

class DockRise {
  private lift = new Spring(0, UP.response, UP.damping, 0.0005);
  private hover = new Spring(0, UP.response, UP.damping, 0.0005);
  private listeners = new Set<Listener>();
  private raf = 0;
  private last = -1;
  private pointer: { x: number; y: number } | null = null;
  private swapPointer: { x: number; y: number } | null = null;
  private inside = false;
  private editing = false;
  private held = false;
  private still = false;
  /** settings.magnifyDock: the pointer over the row lifts it. */
  private hoverLifts = false;
  private pointerX: number | null = null;
  private leaveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    if (typeof window === 'undefined') return;
    window.addEventListener('pointermove', e => this.onPointer(e.clientX, e.clientY), { passive: true, capture: true });
    document.documentElement.addEventListener('pointerleave', () => this.onPointer(null, null));
    window.addEventListener('blur', () => this.onPointer(null, null));
    document.addEventListener('focusin', () => this.onFocus());
    document.addEventListener('focusout', () => queueMicrotask(() => this.onFocus()));
    const s = useOC.getState();
    const heldBy = (x: typeof s) => x.overlay.kind !== 'none' || x.dragging;
    const stillIn = (x: typeof s) => shownLayout(x).arrangement !== 'auto' || x.mode !== 'organic';
    this.held = heldBy(s);
    this.still = stillIn(s);
    this.hoverLifts = !!s.settings?.magnifyDock;
    useOC.subscribe((n, p) => {
      if (n.dragging && !p.dragging) { this.aim(this.hover, 0); this.start(); }
      const held = heldBy(n);
      if (held !== this.held) { this.held = held; if (!held) this.evaluate(); }
      const still = stillIn(n);
      if (still !== this.still) { this.still = still; this.evaluate(); }
      const lifts = !!n.settings?.magnifyDock;
      if (lifts !== this.hoverLifts) { this.hoverLifts = lifts; if (!this.held) this.retarget(); }
    });
  }

  /** Whether the pointer over the row lifts it (the setting): callers that place things where the row is going. */
  liftsOnHover(): boolean { return this.hoverLifts; }

  get(): DockRiseState {
    const lift = Math.min(1, Math.max(0, this.lift.value));
    return { lift, px: lift * DOCK_RISE_PX, hover: Math.min(1, Math.max(0, this.hover.value)), pointerX: this.pointerX };
  }

  bind(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.get());
    return () => { this.listeners.delete(fn); };
  }

  /** Land the displaced orb in the resting row. Hover resumes when the pointer moves off its click position. */
  releaseForSwap(spring: { response: number; damping: number }) {
    if (this.held) return;
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = null;
    this.swapPointer = this.pointer;
    this.inside = false;
    this.retarget(spring);
  }

  private restTop(): number {
    const vw = window.innerWidth, vh = window.innerHeight;
    const m = tunedMetrics(vw, vh);
    return vh - m.bottomInset - m.barHeight;
  }

  private onPointer(x: number | null, y: number | null) {
    this.pointer = x === null || y === null ? null : { x, y };
    const p = this.pointer, swap = this.swapPointer;
    if (swap && (!p || Math.hypot(p.x - swap.x, p.y - swap.y) > 4)) this.swapPointer = null;
    if (this.held) return;
    this.evaluate();
  }

  private onFocus() {
    const a = document.activeElement as HTMLElement | null;
    const editing = !!a?.closest?.('[data-dock-editor]');
    if (editing === this.editing) return;
    this.editing = editing;
    if (!this.held) this.evaluate();
  }

  /** Recomputes the targets from the pointer, the keyboard and the mode. */
  private evaluate() {
    if (this.held) return;
    const p = this.pointer;
    const top = this.restTop();
    const inside = !this.still && !this.swapPointer && !!p && p.y > top - (this.inside ? LEAVE_ABOVE : ENTER_ABOVE);
    if (inside && p) this.pointerX = p.x;
    if (inside !== this.inside) {
      if (inside) {
        if (this.leaveTimer) { clearTimeout(this.leaveTimer); this.leaveTimer = null; }
        this.inside = true;
      } else if (!this.leaveTimer) {
        this.leaveTimer = setTimeout(() => {
          this.leaveTimer = null;
          if (this.held) return;
          this.inside = false;
          this.retarget();
        }, LEAVE_DELAY_MS);
        return;
      }
    } else if (inside && this.leaveTimer) {
      clearTimeout(this.leaveTimer);
      this.leaveTimer = null;
    }
    this.retarget();
  }

  private retarget(spring?: { response: number; damping: number }) {
    const hover = this.inside && !this.still ? 1 : 0;
    const lift = !this.still && ((this.inside && this.hoverLifts) || this.editing) ? 1 : 0;
    this.aim(this.hover, hover, spring);
    this.aim(this.lift, lift, spring);
    if (this.hover.moving || this.lift.moving) this.start();
  }

  private aim(s: Spring, target: number, spring = target > 0.5 ? UP : DOWN) {
    if (s.target === target) return;
    s.tune(spring.response, spring.damping);
    s.setTarget(target);
  }

  private start() {
    if (this.raf) return;
    this.last = -1;
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (t: number) => {
    this.raf = 0;
    const dt = this.last >= 0 ? Math.min(0.1, Math.max(0, (t - this.last) / 1000)) : 1 / 60;
    this.last = t;
    const a = this.lift.step(dt), b = this.hover.step(dt);
    const r = this.get();
    for (const fn of this.listeners) fn(r);
    if (a || b) this.raf = requestAnimationFrame(this.frame);
  };
}

export const dockRise = new DockRise();
export const bindDockRise = (fn: Listener) => dockRise.bind(fn);
