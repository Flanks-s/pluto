// Column motion: one engine moves every column (Auto, Focused, Split) and everything that belongs to it. Owner: L1.
//
// The store says where columns should be (layout); this engine compares the previous and next targets and springs
// each column's rect (x, w), form (0 brief .. 1 full), header variant (0 Auto .. 1 Split), LL embedding in its bar
// (Focused) and presence (entering / leaving). Every frame it derives all parts of a column from those values with
// `columnAt` and hands them, in the same frame, to everything bound to that column: the header island, the transcript
// and brief layers, the separator and the column's Dock bar (docs/ARCHITECTURE.md rules 1, 2, 5). Nothing runs at
// rest: the rAF loop stops when every spring has arrived.
//
// Views:
// - `useColumnViews()` gives React the list of columns to render (current ones, then leaving ones) and which content
//   layers to mount at which width. It changes only when a transition starts or a layer comes or goes, never per frame.
// - `bindColumn(id, key, apply)` registers a DOM writer; it is called at once and then every frame while moving.
// - `liveColumn(id)` is the on-screen geometry right now (for flights in other lanes); `columnMotion.onFrame(fn)` runs
//   after every applied frame.
import { useSyncExternalStore } from 'react';
import { useOC } from '../../store';
import { shownLayout } from '../../store/slices/drag';
import { editingRowKey } from '../drawer/editing/stageLayout';
import { coreNewChatBinding } from '../../store/slices/newchat';
import type { Arrangement, ConvId, OrganicLayout } from '../../store/types';
import { arrangement, columnAt, paneBar, AUTO_SPRING, type Arranged, type ColumnGeometry, type PaneSlot, type Rect, type SlotContext } from './geometry';
import { currentPaneSpec, paneKey } from './sidechat';
import { Spring } from './spring';
import { holdBleed, releaseBleed } from '../columns/bleed';
import { OL, onWindowReleased, outlineBegin, outlineDecide, outlineDrag, outlineHas, outlineLanded, outlineMoving,
  outlineNear, outlineSetting, type OutlineMover } from '../columns/outline';
import { outlineSettingsOf } from '../../store/slices/settings';
import { CROSS, circleSpan, dockCrossing, meets, sweep, type Circle, type Span } from './crossing';
import { barPresence, headAlpha, paneBarAlpha } from './fades';
import { dockLive } from '../dock/overlay';
import { BROWSER_ID } from '../dock/browser';
import { noteRowChange } from '../dock/rowClock';
import { draggedColumn } from '../drag/dragged';
import { INTENT, intentColumn } from '../../debug/intent';
import { MOTION, motionFrame, motionNote, motionStart } from '../../debug/motionLog';
import { smearDrawn } from '../motion/smear';

export interface ColumnLive extends ColumnGeometry {
  /** 0 gone .. 1 present (entering / leaving the columns). */
  presence: number;
  leaving: boolean;
  /** Leaving, and another column is entering the same bar place (a swap): its glass hands over instead of fading. */
  replaced: boolean;
  /** Entering a bar place another column is leaving. */
  replacing: boolean;
  /** 0 Auto / Focused header .. 1 Split header. */
  split: number;
  /** 0 .. 1: LL sits inside this column's bar (Focused's capsule). */
  embed: number;
  /** The current conversation (Auto: full; Split: focused half; Focused: the one). */
  current: boolean;
  arrangement: Arrangement;
  /** A sidechat pane (W16): positioned here, drawn by L3. */
  pane: PaneSlot | null;
  /** A pane's reveal, from its parent seam (0) to its open width (1). 1 for columns. */
  reveal: number;
  moving: boolean;
  /** 0 .. 1: the header (planet and capsule) out of sight while it crosses another header (crossing.ts). */
  headVis: number;
  /** R02: 0 .. 1, how far this column's bar has turned into its Dock planet (going to the Dock, or coming out of it). */
  docked: number;
}

export { presenceAlpha } from './fades';

export type ColumnApplier = (g: ColumnLive) => void;

/** What React renders for one column. Stable between transitions. */
export interface ColumnView {
  id: ConvId;
  /** The same mounted column across a Core draft's ID change. */
  key: ConvId;
  slot: number;
  full: boolean;
  leaving: boolean;
  last: boolean;
  current: boolean;
  arrangement: Arrangement;
  /** A sidechat pane: not drawn by the column layers (L3 binds to it). */
  pane: PaneSlot | null;
  /** The full composer's left inset at its target: 11, or the bar's height when LL sits in it (Focused). */
  fullBarInset: number;
  /** Mount the full layer (transcript, full composer) at these widths; undefined = not mounted. */
  fullBodyW?: number;
  fullBodyH: number;
  fullBarW?: number;
  /** Mount the brief layer (brief lines, brief bar). */
  briefBodyW?: number;
  briefBodyH: number;
  briefBarW?: number;
  /** S0201-12: this brief column's full form is laid out ahead (`prepare`, the pointer rests on it), not leaving. */
  preparedFull?: true;
}

/** Two views with the same fields (`pane` by its fields too: a new object per sync). */
function sameView(a: ColumnView, b: ColumnView): boolean {
  const ka = Object.keys(a) as (keyof ColumnView)[], kb = Object.keys(b) as (keyof ColumnView)[];
  if (ka.length !== kb.length) return false;
  for (const k of kb) {
    const x = a[k], y = b[k];
    if (Object.is(x, y)) continue;
    if (k === 'pane' && x && y && JSON.stringify(x) === JSON.stringify(y)) continue;
    return false;
  }
  return true;
}

/** The bar's own inset (NativeComposerControls: (48 - 26) / 2) and the one with LL in it (the bar's height). */
export const BAR_INSET = 11;

interface Entry {
  id: ConvId;
  key: ConvId;
  ctx: SlotContext;
  x: Spring;
  w: Spring;
  form: Spring;
  split: Spring;
  embed: Spring;
  presence: Spring;
  /** The bar's left and right edges. Targets come from the same geometry as the column's; they spring on their own so a
   *  bar limit that changes (the Dock planets or the browser rail coming or going) moves instead of jumping. */
  barL: Spring;
  barR: Spring;
  /** The bar's offset from its row as it moves between rows (a sidechat pane's composer goes from above the Dock row,
   *  standing over the window, into it when the window makes room): springs to 0 instead of jumping. */
  barDy: Spring;
  full: boolean;
  leaving: boolean;
  replaced: boolean;
  replacing: boolean;
  widths: { fullBody?: number; briefBody?: number; fullBar?: number; briefBar?: number };
  heights: { fullBody: number; briefBody: number };
  mountFull: boolean;
  mountBrief: boolean;
  /** S0201-02 (W7-01): the form this column will take if the hovered column becomes the full one, laid out ahead
   *  (hidden) at the width it will have: `prepare`. */
  prepared: 'full' | 'brief' | null;
  live: ColumnLive;
  /** A pane's place and width while present (what `reveal` measures against). */
  paneW: number;
  /** The header's visibility while it crosses another header, and whether it waits to come back. */
  headVis: Spring;
  headBack: boolean;
  /** R02: the Dock planet this column's bar turns into (going to the Dock) or grows out of (coming out of it), and how
   *  far: `morph` 0 the bar .. 1 the planet. */
  orb: Rect | null;
  morph: Spring;
  /** S0401-08: seconds this column still waits before it moves, going into outline mode (outline.ts `waits`). */
  olHold: number;
}

/** S0401-08: the springs a column's place and shape move on (the truncated landing snaps them all). */
const placeSprings = (e: Entry) => [e.x, e.w, e.form, e.split, e.embed, e.barL, e.barR, e.barDy, e.morph];
/** Where spring `sp` will be after `dt` s, without stepping it (the truncated landing looks one step ahead). */
const ahead = (sp: Spring, dt: number) => {
  const p = Object.assign(Object.create(Spring.prototype) as Spring, sp);
  p.step(dt);
  return p.value;
};

const FORM_EPS = 0.0005;
/** H08-02: how long after the last layout outside the frame loop the columns are drawn once more at rest (settleSoon):
 *  a drag's or a Zoom's events come every 7-60 ms; a window still for longer than this is drawn sharp. */
const SETTLE_MS = 50;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Sidechat02 PANE_A [15 rad/s, .92]. The seam and its two edges share the carve spring. */
const SIDECHAT_CARVE = { response: 2 * Math.PI / 15, damping: 0.92 };
/** Focused / Split transitions (Tuning focusResponse 0.40 / focusDamping 0.82). */
const FOCUS_SPRING = { response: 0.4, damping: 0.82 } as const;

class ColumnMotion {
  private entries = new Map<ConvId, Entry>();
  private order: ConvId[] = [];
  private appliers = new Map<ConvId, Map<string, ColumnApplier>>();
  private listeners = new Set<() => void>();
  private frameListeners = new Set<() => void>();
  private beforeListeners = new Set<() => void>();
  private formListeners = new Set<(id: ConvId, full: boolean) => void>();
  private views: ColumnView[] = [];
  private raf = 0;
  private last = 0;
  private vw = 0;
  private vh = 0;
  private shownArrangement: Arrangement = 'auto';
  private interval = 1 / 60;
  private recent: number[] = [];
  /** The springs' step of the last frame (s): what a frame's motion is, never a stall's wall-clock time. */
  step = 1 / 60;
  /** Seconds the columns still wait for something to fade out of their way (crossing.ts). */
  private holdLeft = 0;
  /** R02: the last resize event (ms), and whether an animated resize transition is running. */
  private resizeAt = -Infinity;
  private resizing = false;
  /** A resize event that retargets a resize transition under way adds no crossing hold (the first one's stands): a
   *  hold renewed by every event of a drag would keep the columns still until the drag ends. */
  private noHold = false;
  /** A sync from a window resize: the Dock planets fly to their new slots as they always have (WM10, kept), they are
   *  not taken out of sight for crossings. */
  private resizeSync = false;
  /** Frames run so far, and the frame the current hold was set in (a later change in the same task replaces it). */
  private frames = 0;
  private holdFrame = -1;
  /** H08-02: the timer of the frame at rest after the columns were laid out outside the frame loop (settleSoon). */
  private settleT = 0;
  /** S0201-02 (W7-01): the layout `lead` started (JSON), until the store reaches it; views held back meanwhile. */
  private led: string | null = null;
  private quietViews = false;
  private viewsPending = false;
  /** A prepare that came while the columns moved (undefined: none). */
  private pendingPrepare: ConvId | null | undefined = undefined;
  /** Each header capsule's drawn width (the header view reports it): crossings judge the capsule as drawn, not the
   *  widest it may get (a Focused title box spans most of the window). */
  private capW = new Map<ConvId, number>();
  noteCapsule(id: ConvId, w: number) { this.capW.set(id, w); }
  /** S0401-08: the window height the columns are laid out at (a resize changes every column's height). */
  private drawnVh = 0;
  private olDrag: { base: Map<ConvId, { x: number; w: number; f: number; s: number }>; vh: number; on: boolean;
    first: boolean; still: number } | null = null;

  constructor() {
    if (typeof window === 'undefined') return;
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.drawnVh = this.vh;
    // The shown layout: L4's drag rehearsal while one is up (store dragPreview), so rehearsal and commit are the same
    // geometry and the drop moves nothing.
    this.sync(shownLayout(useOC.getState()), false);
    dockCrossing.clear = c => this.planetClear(c);
    const ol = outlineSettingsOf(useOC.getState().settings);
    outlineSetting(ol.on, ol.min);
    useOC.subscribe((s, prev) => {
      if (s.settings !== prev.settings) { const o = outlineSettingsOf(s.settings); outlineSetting(o.on, o.min); }
      const binding = coreNewChatBinding(s, prev);
      if (binding && this.bindCoreThread(binding.draft, binding.thread)) return;
      const next = shownLayout(s);
      // L4: a Tide opening or closing in the Dock row moves the bar beside it too.
      const pane = paneKey(s) !== paneKey(prev), layoutChanged = next !== shownLayout(prev);
      // A click's switch already led by `lead` (the same layout): the columns are on their way there.
      if (layoutChanged && this.led !== null) {
        const led = this.led;
        this.led = null;
        if (JSON.stringify(next) === led && !pane && s.dockTide === prev.dockTide && (s.llTide?.room ?? 0) === (prev.llTide?.room ?? 0)) return;
      }
      // S3001-04: so does the action button's island (its room moves the leftmost bar's left end, frame by frame).
      if (layoutChanged || s.dockTide?.conv !== prev.dockTide?.conv || s.dockTide?.room !== prev.dockTide?.room || pane
        || (s.llTide?.room ?? 0) !== (prev.llTide?.room ?? 0)) {
        this.sync(next, true, !layoutChanged && !pane, pane && !layoutChanged);
      }
      // S0101-03: Drawer r2 editing mode's bottom row (the position index) comes and goes, or the draft's counts move
      // it: the bars move like any layout change.
      else if (editingRowKey(s) !== editingRowKey(prev) || s.mode !== prev.mode) this.sync(next, true);
    });
    window.addEventListener('resize', () => {
      const w = window.innerWidth, h = window.innerHeight, t = performance.now();
      // A window dragged to a new size re-lays the same columns at rest each frame (macOS restLayout). R02 (WM11,
      // WM12): one that jumps to a new size (a shortcut, maximise) or a size that sends a column to the Dock or brings
      // one out goes old -> new like any layout change (bars turn into planets and back, lines fly); resize events
      // during that keep retargeting it until it settles.
      const fresh = t - this.resizeAt > 150;
      const jump = fresh && (Math.abs(w - this.vw) >= 48 || Math.abs(h - this.vh) >= 48);
      const sized = w !== this.vw || h !== this.vh;
      this.resizeAt = t;
      this.vw = w;
      this.vh = h;
      const layout = shownLayout(useOC.getState());
      const going = this.resizing;
      const animate = this.entries.size > 0 && (jump || going || this.changesColumns(layout));
      if (animate) this.resizing = true;
      if (!animate && sized && this.entries.size > 0 && (!this.olDrag || (fresh && !this.olDrag.on))) this.dragStart();
      // H08-02 (hand test 08: after a Zoom every moved column stayed smeared until the drawer opened): each re-lay of a
      // drag (or of a Zoom, whose first events are a few px) is a frame of its own for the smear movers. They measure
      // a step from the last frame number: unchanged through a whole drag, it was everything since the last motion
      // (full smear, the bars' glass at 1.4), and sync's settleSoon draws them at rest once the events stop.
      if (!animate && !this.raf) this.frames++;
      this.noHold = going;
      this.resizeSync = true;
      this.sync(layout, animate);
      this.noHold = false;
      this.resizeSync = false;
      const d = this.olDrag;
      if (d && sized) {
        clearTimeout(d.still);
        d.still = window.setTimeout(() => this.dragEnd('still'), 200);
      }
    });
    // S0401-08: the mouse went up on the window's edge (Electron main's `resized`): the drag's outline leaves now.
    onWindowReleased(() => this.dragEnd('release'));
  }

  private dragStart() {
    if (this.olDrag) clearTimeout(this.olDrag.still);
    const base = new Map<ConvId, { x: number; w: number; f: number; s: number }>();
    for (const [id, e] of this.entries) {
      if (!e.leaving && !e.ctx.pane) base.set(id, { x: e.x.value, w: e.w.value, f: e.form.value, s: e.split.value });
    }
    this.olDrag = { base, vh: this.drawnVh, on: false, first: true, still: 0 };
    if (MOTION.on) motionNote({ k: 'o', ev: 'drag-start', at: Math.round(performance.now() * 100) / 100 });
  }

  private dragEnd(why: 'release' | 'still') {
    const d = this.olDrag;
    if (!d) return;
    clearTimeout(d.still);
    this.olDrag = null;
    if (!d.on) return;
    if (MOTION.on) motionNote({ k: 'o', ev: 'drag-leave', why, at: Math.round(performance.now() * 100) / 100 });
    outlineDrag(false);
    this.sync(shownLayout(useOC.getState()), false);
    if (!this.raf) outlineLanded();
  }

  private bindCoreThread(draft: ConvId, thread: ConvId): boolean {
    const column = this.entries.get(draft);
    if (!column || this.entries.has(thread)) return false;
    this.entries.delete(draft);
    column.id = thread;
    this.entries.set(thread, column);
    this.order = this.order.map(id => id === draft ? thread : id);
    const width = this.capW.get(draft);
    if (width !== undefined) this.capW.set(thread, width);
    this.capW.delete(draft);
    // Publish the canonical ID with the existing springs, including the current frame of any column motion.
    this.tick(0, true);
    return true;
  }

  /** New targets from the layout. `animate` false snaps (first layout, window resize). `tideOnly`: only the Tide's
   *  room changed (L4 moves it with its own spring). */
  sync(layout: OrganicLayout, animate: boolean, tideOnly = false, sidechatCarve = false) {
    const a = arrangement(layout, this.vw, this.vh, useOC.getState().dockTide, currentPaneSpec(), useOC.getState().llTide); // L4: Tide slot; S3001-04: LL island
    // Where every input and header is on screen now, before the new targets (crossing.ts).
    const barsBefore = new Map([...this.entries].map(([id, e]) => [id, this.barSpan(e.live)] as const));
    const headsBefore = new Map([...this.entries].filter(([, e]) => !e.leaving && !e.ctx.pane)
      .map(([id, e]) => [id, e.x.value + e.w.value / 2] as const));
    const changedArrangement = a.arrangement !== this.shownArrangement;
    this.shownArrangement = a.arrangement;
    const spring = sidechatCarve ? SIDECHAT_CARVE : changedArrangement ? FOCUS_SPRING : AUTO_SPRING;
    // L2 R03: the Dock's planets take this change on the same spring from the same start (dock/rowClock.ts).
    if (animate) noteRowChange(spring, undefined, tideOnly);
    const seen = new Set<ConvId>();
    const entered = new Set<ConvId>();
    const firstLayout = this.entries.size === 0;
    // A layout change takes over whatever was laid out ahead (its widths are the change's own when it is the switch
    // that was prepared; anything else unmounts as a leaving form does once the columns settle).
    for (const e of this.entries.values()) e.prepared = null;
    let olMovers: OutlineMover[] | null = null;
    const olDrag = this.resizeSync && !animate ? this.olDrag : null;
    if (!firstLayout && !tideOnly && !document.documentElement.hasAttribute('data-oc-editing')) {
      if (animate) {
        olMovers = this.outlineMovers(a);
        if (!outlineDecide('switch', olMovers, this.raf !== 0)) olMovers = null;
      } else if (olDrag && !olDrag.on) {
        const m = this.outlineMovers(a, olDrag);
        const first = olDrag.first;
        olDrag.first = false;
        if (outlineDecide('switch', m, this.raf !== 0 || !first)) {
          olDrag.on = true;
          outlineDrag(true);
          if (MOTION.on) motionNote({ k: 'o', ev: 'drag-enter', at: Math.round(performance.now() * 100) / 100 });
          outlineBegin(m, a.shown.filter((_, i) => !a.slots[i].pane));
        }
      }
    }
    const frozen = (id: ConvId) => !!this.olDrag?.on && !animate && outlineHas(id);
    a.shown.forEach((id, i) => {
      seen.add(id);
      const ctx = a.slots[i];
      const c = a.columns[i];
      const f = a.forms[i];
      const full = a.fulls[i];
      const target = columnAt(id, c.x, c.w, f, full, ctx);
      const embed = ctx.embedsLL ? 1 : 0;
      let e = this.entries.get(id);
      if (!e) {
        const mk = (v: number, precision: number) => new Spring(v, spring.response, spring.damping, precision);
        e = {
          id, key: id, ctx, full, leaving: false, replaced: false, replacing: false,
          x: mk(c.x, 0.05), w: mk(c.w, 0.05), form: mk(f.form, FORM_EPS), split: mk(f.split, FORM_EPS),
          embed: mk(embed, FORM_EPS), presence: mk(animate && !firstLayout ? 0 : 1, 0.002),
          barL: mk(target.bar.x, 0.05), barR: mk(target.bar.x + target.bar.w, 0.05), barDy: mk(0, 0.05),
          widths: {}, heights: { fullBody: target.fullBody.h, briefBody: target.briefBody.h },
          mountFull: false, mountBrief: false, prepared: null, paneW: c.w,
          headVis: new Spring(1, CROSS.out.response, CROSS.out.damping, 0.002), headBack: false,
          orb: null, morph: mk(0, FORM_EPS), olHold: 0,
          live: {
            ...target, presence: 1, leaving: false, replaced: false, replacing: false, split: f.split, embed,
            current: ctx.current, arrangement: ctx.arrangement, pane: ctx.pane ?? null, reveal: 1, moving: false,
            headVis: 1, docked: 0,
          },
        };
        e.presence.setTarget(1);
        // A sidechat pane opens out of the seam beside its parent (Sidechat02 carve): from no width there to its place,
        // on the same spring as the parent that narrows and the columns that slide aside. Another pane of the same
        // parent on screen (its other sidechat): the new one starts where that one is and they trade in place.
        if (ctx.pane && animate && !firstLayout) {
          const p = ctx.pane;
          const prev = [...this.entries.values()].find(o => o.ctx.pane?.parent === p.parent);
          const from = (sp: Spring, v0: number, v: number) => { sp.snap(v0); sp.setTarget(v); };
          if (prev) {
            from(e.x, prev.x.value, c.x);
            from(e.w, prev.w.value, c.w);
            from(e.barL, prev.barL.value, target.bar.x);
            from(e.barR, prev.barR.value, target.bar.x + target.bar.w);
          } else {
            const sx = this.paneSeam(p, c, null);
            const bx = this.paneSeam(p, target.bar, null, true);
            from(e.x, sx, c.x);
            from(e.w, 0, c.w);
            from(e.barL, bx, target.bar.x);
            from(e.barR, bx, target.bar.x + target.bar.w);
          }
        }
        this.entries.set(id, e);
        entered.add(id);
      } else {
        for (const sp of [e.x, e.w, e.form, e.split, e.embed, e.presence, e.barL, e.barR, e.barDy, e.morph]) sp.tune(spring.response, spring.damping);
        // Coming back while it was turning into its Dock planet: it turns back into its bar.
        if (e.orb && e.leaving) e.morph.setTarget(0);
        // A bar changing rows (sp2f: the pane's composer from above the Dock row into it) moves there; it never jumps,
        // so the planets it is coming over have faded first (crossing.ts).
        if (animate) {
          const dy = e.live.bar.y - target.bar.y;
          if (Math.abs(dy) > 0.5) { e.barDy.snap(dy); e.barDy.setTarget(0); }
        } else e.barDy.snap(0);
        const set = (sp: Spring, v: number) => (animate ? sp.setTarget(v) : sp.snap(v));
        set(e.x, c.x);
        set(e.w, c.w);
        set(e.form, f.form);
        set(e.split, f.split);
        set(e.embed, embed);
        set(e.presence, 1);
        // R03 (WM02): a bar and the Dock planets beside it are one thing (macOS DockNode.swift:4-7: one node per
        // conversation, sprung with the columns from the same moment, AutoSceneTransition.swift:178-182). Its edges
        // take the column's own spring, no slower; the Dock takes the same spring and start from L2's rowClock (above).
        // A Tide's room that follows its capsule a little each frame (L4) is followed as it is: the capsule's spring
        // already moves it, a spring of that spring would trail behind the planets beside it.
        // Moved by exactly the Tide's change, whatever else it is doing: a spring still on its way from another change
        // keeps going (snapping it there put a sidechat bar 3 px over a planet in R2; L4 11-27, WM02).
        const edge = (sp: Spring, v: number) => {
          if (animate && tideOnly) { sp.value += v - sp.target; sp.target = v; } else set(sp, v);
        };
        edge(e.barL, target.bar.x);
        edge(e.barR, target.bar.x + target.bar.w);
      }
      if (ctx.pane) e.paneW = c.w;
      // R01: a present column changing form (brief <-> full): its lines fly (columns/flights.ts measures the departing
      // form now, before anything moves).
      if (animate && !entered.has(id) && e.full !== full && !e.leaving && !ctx.pane) for (const fn of this.formListeners) fn(id, full);
      e.ctx = ctx;
      e.full = full;
      e.leaving = false;
      if (frozen(id)) return;
      e.heights = { fullBody: target.fullBody.h, briefBody: target.briefBody.h };
      // The arriving form is laid out at its target width at once; the leaving form keeps the width it had (U07/U08).
      if (full) { e.widths.fullBody = target.fullBody.w; e.widths.fullBar = target.bar.w; }
      else { e.widths.briefBody = target.briefBody.w; e.widths.briefBar = target.bar.w; }
      if (!animate) {
        // At rest only the resting form exists.
        if (full) { e.widths.briefBody = undefined; e.widths.briefBar = undefined; }
        else { e.widths.fullBody = undefined; e.widths.fullBar = undefined; }
      }
    });
    for (const [id, e] of this.entries) {
      if (seen.has(id)) continue;
      e.leaving = true;
      if (animate) {
        e.presence.tune(spring.response, spring.damping);
        e.presence.setTarget(0);
        // R02 (WM11): sent to the Dock by the window getting narrower, its bar turns into its planet there (macOS
        // DockNode: one glass node per conversation, a bar under its column or an orb, that changes shape between
        // them). Only on a resize: there the planet's slot is next to the bar; an arrangement change (Auto -> Focused)
        // would send it across the other bars.
        const slot = !e.ctx.pane && this.resizeSync ? a.dock.find(d => d.id === id) : undefined;
        if (slot) { e.orb = slot.rect; e.morph.tune(spring.response, spring.damping); e.morph.setTarget(1); }
        // A closing pane folds back into its seam while the columns slide back over it; one that another pane of the
        // same parent takes over moves with that one and only fades.
        if (e.ctx.pane) {
          for (const sp of [e.x, e.w, e.barL, e.barR]) sp.tune(spring.response, spring.damping);
          const heir = a.pane && a.pane.parent === e.ctx.pane.parent ? this.entries.get(a.pane.side) : undefined;
          if (heir) {
            e.x.setTarget(heir.x.target); e.w.setTarget(heir.w.target);
            e.barL.setTarget(heir.barL.target); e.barR.setTarget(heir.barR.target);
          } else {
            const sx = this.paneSeam(e.ctx.pane, { x: e.x.target, w: e.w.target }, a);
            const bx = this.paneSeam(e.ctx.pane, { x: e.barL.target, w: e.barR.target - e.barL.target }, a, true);
            e.x.setTarget(sx); e.w.setTarget(0); e.barL.setTarget(bx); e.barR.setTarget(bx);
          }
        }
      } else this.entries.delete(id);
    }
    // Swaps: a leaving column and an entering one whose bars sit in the same place (same arrangement, same slot).
    const near = (p: { x: number; w: number }, q: { x: number; w: number }) => Math.abs(p.x - q.x) < 2 && Math.abs(p.w - q.w) < 2;
    const leavingBars = [...this.entries.values()].filter(e => e.leaving && !e.ctx.pane).map(e => ({ e, bar: e.live.bar }));
    for (const e of this.entries.values()) { e.replaced = false; e.replacing = false; }
    // R02 (WM12): brought out of the Dock by the window getting wider, its bar grows out of its planet where the
    // planet is now (only on a resize, as above).
    if (animate && !firstLayout && this.resizeSync) for (const id of entered) {
      const e = this.entries.get(id), o = dockLive.orbs.get(id);
      if (!e || e.ctx.pane || !o || o.v < 0.05) continue;
      e.orb = { x: o.cx - o.d / 2, y: o.cy - o.d / 2, w: o.d, h: o.d };
      e.morph.snap(1);
      e.morph.setTarget(0);
    }
    a.shown.forEach((id, i) => {
      const e = this.entries.get(id);
      if (!e || e.presence.value >= 1) return;
      if (e.ctx.pane) {
        // Panes trade with a leaving pane of the same parent (a crossfade in place, never a fold and an unfold).
        for (const o of this.entries.values()) {
          if (o.leaving && o.ctx.pane?.parent === e.ctx.pane.parent) { o.replaced = true; e.replacing = true; }
        }
        return;
      }
      const bar = columnAt(id, a.columns[i].x, a.columns[i].w, a.forms[i], a.fulls[i], a.slots[i]).bar;
      for (const l of leavingBars) {
        if (!changedArrangement && near(l.bar, bar)) { l.e.replaced = true; e.replacing = true; }
      }
    });
    // A swap hands its glass over in place: no planet morph for either side.
    for (const e of this.entries.values()) if (e.orb && (e.replaced || e.replacing)) { e.orb = null; e.morph.snap(0); }
    // L2-16: a column that leaves with nothing in its place takes its header out where it stands on the crossing
    // spring (0.16 s, shrinking to 0.8 as a Dock planet leaving does), never in a frame; its body still goes at once
    // (leaveAlpha). One in a swap crossfades on presence (U09); one that stays or comes back shows its header again.
    for (const e of this.entries.values()) {
      if (e.ctx.pane) continue;
      // Coming in with nothing leaving its place: its header starts out of sight and comes in once clear.
      if (entered.has(e.id) && animate && !firstLayout && !e.replacing) {
        e.headVis.snap(0);
        e.headBack = true;
        continue;
      }
      if (e.leaving && !e.replaced) {
        if (animate && e.headVis.target !== 0) {
          e.headVis.tune(CROSS.out.response, CROSS.out.damping);
          e.headVis.setTarget(0);
          e.headBack = false;
        }
      } else if (!e.headBack && e.headVis.target < 1) {
        e.headVis.tune(CROSS.in.response, CROSS.in.damping);
        e.headVis.setTarget(1);
      }
    }
    this.order = [...a.shown, ...[...this.entries.keys()].filter(id => !seen.has(id))];
    // A Tide's room only (L4 WM02, every frame while its capsule opens or closes): no crossing of its own, and the plan
    // and hold of a change still under way are kept.
    if (animate && !firstLayout && !tideOnly) {
      this.planCrossings(a, barsBefore, headsBefore);
      // R02: a planet a bar is turning into waits out of sight and comes in as the bar's glass goes (barSpan).
      for (const e of this.entries.values()) if (e.orb && e.leaving) dockCrossing.wait.add(e.id);
    }
    else if (!tideOnly) {
      dockCrossing.cross = new Set(); dockCrossing.wait = new Set(); dockCrossing.at = -1; this.holdLeft = 0;
    }
    if (animate && !firstLayout) {
      const moving: ConvId[] = [], fresh: ConvId[] = [];
      for (const e of this.entries.values()) {
        if (!e.ctx.pane && [e.x, e.w, e.form, e.split, e.presence].some(sp => sp.moving)) (entered.has(e.id) ? fresh : moving).push(e.id);
      }
      if (moving.length) holdBleed('motion', moving);
      if (fresh.length) holdBleed('motion', fresh, true);
      if (olMovers) {
        const waits = outlineBegin(olMovers, a.shown.filter((_, i) => !a.slots[i].pane));
        if (!this.olDrag?.on) {
          for (const [id, ms] of waits) {
            const e = this.entries.get(id);
            if (e) e.olHold = ms / 1000;
          }
        }
      }
    }
    this.drawnVh = this.vh;
    this.tick(0, true);
    if (animate) this.start();
    else if (!this.raf) this.settleSoon();
  }

  /** H08-02: SETTLE_MS after the last layout outside the frame loop (a window drag's or a Zoom's re-lay, a snap) or a
   *  landing, with nothing moving: one more frame at rest (a new frame number, every spring where it is) when a smear
   *  is still drawn, so each mover measures a step of 0 and leaves its element as it was (smear.ts). Smear movers only
   *  clear in a frame; after a re-lay outside the loop no frame came, and the last smear stayed. */
  private settleSoon() {
    clearTimeout(this.settleT);
    this.settleT = window.setTimeout(() => {
      this.settleT = 0;
      if (this.raf || !smearDrawn()) return;
      this.frames++;
      this.tick(0, false);
    }, SETTLE_MS);
  }

  /** R02: whether this window size changes which columns show (one goes to the Dock or comes out) or how. */
  private changesColumns(layout: OrganicLayout): boolean {
    const a = arrangement(layout, this.vw, this.vh, useOC.getState().dockTide, currentPaneSpec(), useOC.getState().llTide);
    if (a.arrangement !== this.shownArrangement) return true;
    const now = [...this.entries.values()].filter(e => !e.leaving && !e.ctx.pane).map(e => e.id);
    const next = a.shown.filter((_, i) => !a.slots[i].pane);
    return now.length !== next.length || next.some(id => !now.includes(id))
      || next.some(id => this.entries.get(id)?.full !== a.fulls[a.shown.indexOf(id)]);
  }

  private outlineMovers(a: Arranged, drag?: { base: Map<ConvId, { x: number; w: number; f: number; s: number }>;
    vh: number }): OutlineMover[] {
    const out: OutlineMover[] = [];
    const shown = new Set<ConvId>();
    const dh = Math.abs((drag ? drag.vh : this.drawnVh) - this.vh) > 0.5;
    a.shown.forEach((id, i) => {
      if (a.slots[i].pane) return;
      shown.add(id);
      const e = this.entries.get(id), c = a.columns[i], f = a.forms[i];
      const was = drag ? drag.base.get(id) : e && !e.leaving
        ? { x: e.x.value, w: e.w.value, f: e.form.value, s: e.split.value } : undefined;
      if (!e || e.leaving || !was) out.push({ id, x0: c.x, w0: c.w, x1: c.x, w1: c.w, kind: 'enter' });
      else out.push({ id, x0: was.x, w0: was.w, x1: c.x, w1: c.w, f0: was.f, f1: f.form, s0: was.s, s1: f.split, dh });
    });
    for (const [id, e] of this.entries) {
      if (shown.has(id) || e.leaving || e.ctx.pane) continue;
      out.push({ id, x0: e.x.value, w0: e.w.value, x1: e.x.value, w1: e.w.value, kind: 'leave' });
    }
    return out;
  }

  /** An input's glass as drawn (a pane's composer is narrower) and how strongly it shows, as the Dock row has it. */
  private barSpan(g: ColumnLive): (Span & { a: number }) | null {
    const bar: Rect = g.pane ? paneBar(g.bar) : g.bar;
    const a = g.pane ? paneBarAlpha(g).glass : g.replacing || g.replaced ? 1 : barPresence(g);
    if (bar.w <= 0.5) return null;
    return { l: bar.x, r: bar.x + bar.w, y0: bar.y, y1: bar.y + bar.h, a };
  }

  /** Where each input goes in this change (its target), with where it is now: the stretch of the row it sweeps. */
  private barSweeps(before: Map<ConvId, (Span & { a: number }) | null>): Span[] {
    const out: Span[] = [];
    for (const [id, e] of this.entries) {
      const now = before.get(id) ?? null;
      const g = columnAt(id, e.x.target, e.w.target, { form: e.form.target, split: e.split.target }, e.full, e.ctx);
      const tb: Rect = { ...g.bar, x: e.barL.target, w: Math.max(0, e.barR.target - e.barL.target) };
      const t = e.ctx.pane ? paneBar(tb) : tb;
      const to: Span | null = e.leaving || t.w <= 0.5 ? null : { l: t.x, r: t.x + t.w, y0: t.y, y1: t.y + t.h };
      const from = now && now.a >= 0.1 ? now : null;
      if (from && to) out.push(sweep(from, to));
      else if (from) out.push(from);
      else if (to) out.push(to);
    }
    return out;
  }

  /** The Dock's plan (which planets fade across an input, which arrive out of sight), the headers that fade while they
   *  cross, and whether the columns wait for the fades (crossing.ts). */
  private planCrossings(a: Arranged, barsBefore: Map<ConvId, (Span & { a: number }) | null>, headsBefore: Map<ConvId, number>) {
    const sweeps = this.barSweeps(barsBefore);
    // Several changes in one task (L4's drop: the rehearsal ends, then the layout is set) are one change: only the
    // last one's hold counts, and a header faded by an earlier one comes back at once if this one crosses nothing.
    if (this.holdFrame === this.frames) this.holdLeft = 0;
    // The column being carried (L4's draggedColumn: from pickup until its copy has landed, the drop included) never
    // fades for a crossing; the ones it passes do (macOS M1111ReorderText .yield: the held one stays readable).
    const held = draggedColumn();
    const cross = new Set<ConvId>(), wait = new Set<ConvId>();
    let hold = false;
    const slots: { id: ConvId; c: Circle }[] = a.dock.map(d => ({ id: d.id, c: { cx: d.rect.x + d.rect.w / 2, cy: d.rect.y + d.rect.h / 2, d: d.rect.w } }));
    if (a.browserOrb) slots.push({ id: BROWSER_ID, c: { cx: a.browserOrb.x + a.browserOrb.w / 2, cy: a.browserOrb.y + a.browserOrb.h / 2, d: a.browserOrb.w } });
    for (const { id, c } of this.resizeSync ? [] : slots) {
      const to = circleSpan(c);
      const now = dockLive.orbs.get(id);
      if (!now) {
        if (sweeps.some(s => meets(s, to))) wait.add(id);
        continue;
      }
      const from = circleSpan(now);
      if (sweeps.some(s => meets(s, sweep(from, to)))) {
        cross.add(id);
        // An input would come over it where it stands: the columns wait until it is out of sight.
        if (sweeps.some(s => meets(s, from))) hold = true;
      }
    }
    dockCrossing.cross = cross; dockCrossing.wait = wait; dockCrossing.at = performance.now() / 1000;
    // Headers: two that change order pass over each other; the one that moves farther fades for the crossing.
    const after = new Map(a.shown.flatMap((id, i) => (a.slots[i].pane ? [] : [[id, a.columns[i].x + a.columns[i].w / 2] as const])));
    // One coming in where another header passes over (Split -> Auto: the halves slide out across the new middle):
    // it comes in once that one is past.
    const headAt = (e: Entry, live: boolean) => {
      const g = live ? e.live : columnAt(e.id, e.x.target, e.w.target, { form: e.form.target, split: e.split.target }, e.full, e.ctx);
      const cw = Math.min(g.title.w, this.capW.get(e.id) ?? g.title.w);
      return { l: Math.min(g.orb.cx - cw / 2, g.orb.cx - g.orb.d / 2), r: Math.max(g.orb.cx + cw / 2, g.orb.cx + g.orb.d / 2), y0: 0, y1: 1 };
    };
    const headSweeps = [...this.entries.values()].filter(e => headsBefore.has(e.id) && after.has(e.id))
      .map(e => ({ id: e.id, s: sweep(headAt(e, true), headAt(e, false)) }));
    // One leaving where another header passes (Auto -> Focused on the last column: C's header slides across B's place
    // while B's goes): the columns wait until it is out of sight (it fades on CROSS.out from now).
    for (const e of this.entries.values()) {
      if (!e.leaving || e.replaced || e.ctx.pane || !headsBefore.has(e.id)) continue;
      const mine = headAt(e, true);
      if (headSweeps.some(o => o.id !== e.id && meets(o.s, { ...mine, l: mine.l - CROSS.margin, r: mine.r + CROSS.margin }))) hold = true;
    }
    for (const id of after.keys()) {
      if (headsBefore.has(id)) continue;
      const e = this.entries.get(id);
      if (!e) continue;
      const mine = headAt(e, false);
      if (headSweeps.some(o => o.id !== id && meets(o.s, { ...mine, l: mine.l - CROSS.margin, r: mine.r + CROSS.margin }))) {
        e.headVis.snap(0);
        e.headBack = true;
      }
    }
    const ids = [...after.keys()].filter(id => headsBefore.has(id));
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const p = ids[i], q = ids[j];
      const b = headsBefore.get(p)! - headsBefore.get(q)!, n = after.get(p)! - after.get(q)!;
      if (Math.abs(b) < 1 || Math.abs(n) < 1 || Math.sign(b) === Math.sign(n)) continue;
      const dp = Math.abs(after.get(p)! - headsBefore.get(p)!), dq = Math.abs(after.get(q)! - headsBefore.get(q)!);
      // The carried one stays and the one it passes fades; one already where it ends up never fades (C-L4-9); else
      // the one that moves farther (both when level).
      const fade = p === held ? [q] : q === held ? [p] : dp < 1 ? [q] : dq < 1 ? [p]
        : dp >= dq - 1 ? (dq >= dp - 1 ? [p, q] : [p]) : [q];
      for (const id of fade) {
        const e = this.entries.get(id)!;
        e.headVis.tune(CROSS.out.response, CROSS.out.damping);
        e.headVis.setTarget(0);
        e.headBack = true;
        hold = true;
      }
    }
    // A sidechat pane that columns pass under (a reorder: the pane goes from its parent's right to its left while the
    // others slide across): out of sight for the crossing, back at its new place (L1-06, the same rule).
    const centreNow = (e: Entry) => e.x.value + e.w.value / 2, centreTo = (e: Entry) => e.x.target + e.w.target / 2;
    for (const p of this.entries.values()) {
      if (!p.ctx.pane || p.leaving || !barsBefore.has(p.id) || p.presence.value < 0.5) continue;
      const crossed = [...this.entries.values()].some(q => !q.ctx.pane && !q.leaving && headsBefore.has(q.id)
        && Math.sign(centreNow(p) - centreNow(q)) !== Math.sign(centreTo(p) - centreTo(q)));
      if (!crossed) continue;
      p.headVis.tune(CROSS.out.response, CROSS.out.damping);
      p.headVis.setTarget(0);
      p.headBack = true;
      hold = true;
    }
    if (hold && !this.noHold) { this.holdLeft = Math.max(this.holdLeft, CROSS.hold); this.holdFrame = this.frames; }
  }

  /** A Dock planet at `c` is clear of every input as it is now and of the way each still has to go. */
  private planetClear(c: Circle): boolean {
    const me = circleSpan(c);
    for (const e of this.entries.values()) {
      // A bar turning into this very planet (R02): the planet comes in from 60 % of the way, as the bar's glass goes.
      if (e.orb && e.leaving && Math.abs(e.orb.x + e.orb.w / 2 - c.cx) < 3 && Math.abs(e.orb.y + e.orb.h / 2 - c.cy) < 6) {
        if (e.morph.value < 0.6) return false;
        continue;
      }
      const now = this.barSpan(e.live);
      if (!now || now.a < 0.1) continue;
      const g = columnAt(e.id, e.x.target, e.w.target, { form: e.form.target, split: e.split.target }, e.full, e.ctx);
      const tb: Rect = { ...g.bar, x: e.barL.target, w: Math.max(0, e.barR.target - e.barL.target) };
      const t = e.ctx.pane ? paneBar(tb) : tb;
      const way = e.leaving ? now : sweep(now, { l: t.x, r: t.x + t.w, y0: t.y, y1: t.y + t.h });
      if (meets(way, me)) return false;
    }
    return true;
  }

  /** A crossing header is clear: past every other header now (in its final order) and not touching one. A pane: past
   *  every column and over none. */
  private headClear(e: Entry): boolean {
    const span = (o: Entry) => {
      if (e.ctx.pane) return { l: o.x.value - CROSS.margin, r: o.x.value + o.w.value + CROSS.margin };
      const d = o.live.orb, cw = Math.min(o.live.title.w, this.capW.get(o.id) ?? o.live.title.w);
      return { l: Math.min(d.cx - cw / 2, d.cx - d.d / 2) - CROSS.margin, r: Math.max(d.cx + cw / 2, d.cx + d.d / 2) + CROSS.margin };
    };
    const me = span(e), mx = e.x.value + e.w.value / 2, tx = e.x.target + e.w.target / 2;
    for (const o of this.entries.values()) {
      if (o === e || o.ctx.pane) continue;
      const s = span(o), ox = o.x.value + o.w.value / 2, otx = o.x.target + o.w.target / 2;
      // A header still going where this one comes (a single Auto column to Focused at 900: C comes in where A goes)
      // keeps it out until it has gone.
      if (o.leaving) { if (headAlpha(o.live) >= 0.1 && me.l < s.r && s.l < me.r) return false; continue; }
      if (me.l < s.r && s.l < me.r) return false;
      if (Math.sign(mx - ox) !== Math.sign(tx - otx)) return false;
    }
    return true;
  }

  /** The parent's edge when opening, or its target edge when folding. The bar buds from its own row. */
  private paneSeam(p: PaneSlot, own: { x: number; w: number }, next: Arranged | null, bar = false): number {
    let r: { x: number; w: number } | undefined;
    if (next) {
      const i = next.shown.indexOf(p.parent);
      if (i >= 0) {
        const c = next.columns[i];
        r = bar ? columnAt(p.parent, c.x, c.w, next.forms[i], next.fulls[i], next.slots[i]).bar : c;
      }
    } else {
      const e = this.entries.get(p.parent);
      if (e) r = bar ? e.live.bar : e.live.frame;
    }
    if (!r) return own.x + own.w / 2;
    return p.seam === 'after' ? r.x + r.w : r.x;
  }

  /**
   * S0201-02 (W7-01): the pointer rests on a brief Auto column, so the click that makes it the full one may come. Its
   * transcript (and the current full column's brief) are mounted now, hidden (their form shows nothing at rest), at
   * the widths the switch will give them, so the click mounts and lays out nothing: on the user's long conversations
   * the click's first frame took 40-80 ms, most of it mounting and laying out the arriving transcript (the real-window
   * baseline, 12-02). `null` (or a column that is not one) drops what was laid out ahead. Only at rest, never during a
   * motion; nothing is drawn (the layers stay hidden) and nothing is requested (a brief asks for summaries only once it
   * is not the full column).
   */
  prepare(id: ConvId | null) {
    // During a motion it waits for the motion to end (the pointer usually comes to rest on a column while the last
    // switch still settles).
    if (this.raf) { this.pendingPrepare = id; return; }
    this.pendingPrepare = undefined;
    const s = useOC.getState();
    const layout = shownLayout(s);
    const want = new Map<ConvId, { form: 'full' | 'brief'; w: number; bar: number }>();
    const e0 = id ? this.entries.get(id) : undefined;
    if (id && e0 && !e0.leaving && !e0.ctx.pane && layout.arrangement === 'auto' && layout.full !== id
      && layout.columns.includes(id) && s.mode === 'organic') {
      const a = arrangement({ ...layout, full: id }, this.vw, this.vh, s.dockTide, currentPaneSpec(), s.llTide);
      a.shown.forEach((cid, i) => {
        const e = this.entries.get(cid);
        if (!e || e.leaving || a.slots[i].pane) return;
        const t = columnAt(cid, a.columns[i].x, a.columns[i].w, a.forms[i], a.fulls[i], a.slots[i]);
        if (a.fulls[i] && !e.full) want.set(cid, { form: 'full', w: t.fullBody.w, bar: t.bar.w });
        else if (!a.fulls[i] && e.full) want.set(cid, { form: 'brief', w: t.briefBody.w, bar: t.bar.w });
      });
    }
    let changed = false;
    for (const [cid, e] of this.entries) {
      const w = want.get(cid);
      if (w) {
        const was = w.form === 'full' ? e.widths.fullBody : e.widths.briefBody;
        if (e.prepared === w.form && was === w.w) continue;
        if (w.form === 'full') e.widths.fullBody = w.w; else e.widths.briefBody = w.w;
        e.prepared = w.form;
        changed = true;
      } else if (e.prepared) {
        // Dropped: the form laid out ahead goes (the column is at rest in its own form).
        if (e.prepared === 'full' && !e.full) { e.widths.fullBody = undefined; e.widths.fullBar = undefined; }
        if (e.prepared === 'brief' && e.full) { e.widths.briefBody = undefined; e.widths.briefBar = undefined; }
        e.prepared = null;
        changed = true;
      }
    }
    if (changed) this.tick(0, true);
  }

  /**
   * S0201-02 (W7-01): a click's column switch starts here, before the store hears of it: the springs and the flights
   * start and the first frame goes out with no React work in it. The returned commit (called once that frame is out)
   * releases the views and is followed by the store update, whose sync then finds the columns already on their way.
   * On the user's data the click's task ran 24-28 ms in the real window, half of it React rendering the new layout
   * before the first frame (12-02 20:4x trace): the first frame came 36-58 ms after the press.
   */
  lead(next: OrganicLayout): () => void {
    this.quietViews = true;
    this.sync(next, true);
    this.led = JSON.stringify(next);
    return () => {
      this.quietViews = false;
      if (this.viewsPending) { this.viewsPending = false; for (const fn of this.listeners) fn(); }
    };
  }

  /** Back to the store's layout (a lead the store did not follow). */
  resync() {
    this.led = null;
    this.sync(shownLayout(useOC.getState()), true);
  }

  private start() {
    if (this.raf) return;
    if (MOTION.on) { // S0401-03 (test only): the motion log
      let h = this.holdLeft;
      for (const e of this.entries.values()) h = Math.max(h, e.olHold);
      motionStart(this.entries, h);
    }
    motionHold('columns', true);
    this.last = -1;
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Frame timestamps only (never mixed with performance.now(), whose base can differ); the first frame of a run
   *  counts as one display interval, measured on earlier runs (60 Hz until then). */
  private frame = (t: number) => {
    this.raf = 0;
    let dt = this.interval;
    if (this.last >= 0) {
      dt = Math.min(0.1, Math.max(0, (t - this.last) / 1000));
      if (dt > 0.002 && dt < 0.05) this.interval = this.interval * 0.8 + dt * 0.2;
      // The frame time this machine keeps now: the median of the last five frames, so one long frame does not move it
      // and a busy machine's steady 40-60 ms frames do.
      if (dt > 0.002) { this.recent.push(dt); if (this.recent.length > 5) this.recent.shift(); }
    }
    this.last = t;
    // Something is fading out of the columns' way: they wait (applied, not stepped) until it is out of sight.
    this.frames++;
    // S0102-05 (W6-06): a long frame never takes the springs most of the way at once. The switch's second frame ran
    // 40-100 ms (mounting the arriving form, planning its flights) and the spring then stepped that whole time: the
    // column jumped 71-146 px in one frame (user rec 00:03.007 -> 00:03.022). At most one and a half of the frame
    // times this machine keeps now (the median of the last five; 25 ms at 60 Hz): after a stall the motion goes on
    // from where it was, a little later, never skipping ahead. A machine that is slow every frame keeps its pace (a
    // fixed 25 ms cap slowed a switch on a loaded machine past R3-09's 850 ms).
    const typical = this.recent.length >= 3 ? [...this.recent].sort((a, b) => a - b)[this.recent.length >> 1] : this.interval;
    let step = Math.min(dt, Math.max(this.interval, typical) * 1.5);
    this.step = step;
    // S0401-03 (test only, src/debug/motionLog.ts): the motion log; a jank mode may keep this frame from writing or add
    // a designed hold here.
    const dbg = MOTION.on ? motionFrame(t, dt) : null;
    if (dbg && dbg.hold > this.holdLeft) this.holdLeft = dbg.hold;
    if (this.holdLeft > 0) { this.holdLeft -= dt; step = 0; }
    // Reads first (S0201-02): what measures the page does it before this frame's writes.
    for (const fn of this.beforeListeners) fn();
    const landing = this.outlineLanding(step);
    const moving = this.tick(step, false, dt, dbg ? dbg.write : true);
    // S0401-08: columns going into outline mode wait (checked in tick, then counted down, as holdLeft).
    for (const e of this.entries.values()) if (e.olHold > 0) e.olHold = Math.max(0, e.olHold - dt);
    if (landing) outlineLanded();
    if (dbg) dbg.done(this.entries, step, this.holdLeft, moving);
    if (moving || this.holdLeft > 0) this.raf = requestAnimationFrame(this.frame);
    else {
      motionHold('columns', false);
      // Landed: every column's spring at rest (a flight still in the air holds its column on its own, flights.ts).
      releaseBleed('motion');
      outlineLanded();
      this.resizing = false;
      this.settleSoon();
      if (this.pendingPrepare !== undefined) this.prepare(this.pendingPrepare);
    }
  };

  private outlineLanding(step: number): boolean {
    const ids = outlineMoving();
    if (!ids?.size) return false;
    let far = 0;
    for (const id of ids) {
      const e = this.entries.get(id);
      if (!e) continue;
      if (e.olHold > 0) return false;
      const d = e.olHold > 0 ? 0 : step;
      far = Math.max(far, Math.abs(ahead(e.x, d) - e.x.target), Math.abs(ahead(e.w, d) - e.w.target));
    }
    if (far > OL.land) {
      if (far <= OL.near) outlineNear();
      return false;
    }
    for (const id of ids) {
      const e = this.entries.get(id);
      if (e) for (const sp of placeSprings(e)) sp.snap(sp.target);
    }
    return true;
  }

  /** Steps every spring, applies every column, updates the React views. Returns whether anything still moves.
   *  `fadeDt`: the crossing fades run even while the columns wait. `write` false (S0401-03, test only: jank=skip): the
   *  springs step but nothing is written to the page this frame (no applier, no frame listener). */
  private tick(dt: number, structural: boolean, fadeDt = dt, write = true): boolean {
    let anyMoving = false;
    let changed = structural;
    for (const id of this.order.slice()) {
      const e = this.entries.get(id);
      if (!e) continue;
      // S0401-08: a column going into outline mode stands still while it waits (its presence goes on).
      const pd = e.olHold > 0 ? 0 : dt;
      const steps = [e.x.step(pd), e.w.step(pd), e.form.step(pd), e.split.step(pd), e.embed.step(pd),
        e.presence.step(dt), e.barL.step(pd), e.barR.step(pd), e.barDy.step(pd), e.morph.step(pd)];
      const formMoving = steps[2];
      const moving = steps.some(Boolean) || (e.olHold > 0 && placeSprings(e).some(sp => sp.moving));
      anyMoving ||= moving;
      if (e.leaving && !e.presence.moving && e.presence.value <= 0) {
        this.entries.delete(id);
        this.order = this.order.filter(o => o !== id);
        changed = true;
        continue;
      }
      // A header crossing another: out of sight (headVis), back once it is past them all.
      if (e.headBack && this.headClear(e)) {
        e.headBack = false;
        e.headVis.tune(CROSS.in.response, CROSS.in.damping);
        e.headVis.setTarget(1);
      }
      // At most 1/30 s a frame: a long frame (a big commit) never takes a fade most of the way at once.
      if (e.headVis.step(Math.min(fadeDt, 1 / 30)) || e.headBack) anyMoving = true;
      const g = columnAt(id, e.x.value, e.w.value, { form: e.form.value, split: e.split.value }, e.full, e.ctx);
      // A pane's composer may be narrower than round: it buds out of its parent's bar end (Sidechat02 MB_START).
      g.bar = { ...g.bar, x: e.barL.value, y: g.bar.y + e.barDy.value, w: Math.max(e.ctx.pane ? 0 : g.bar.h, e.barR.value - e.barL.value) };
      // R02: the bar as it turns into its Dock planet (or grows out of it): the capsule narrows into the circle.
      if (e.orb) {
        const k = e.morph.value, o = e.orb, b = g.bar;
        g.bar = { x: b.x + (o.x - b.x) * k, y: b.y + (o.y - b.y) * k, w: b.w + (o.w - b.w) * k, h: b.h + (o.h - b.h) * k };
        if (!e.leaving && !e.morph.moving && k <= 0.001) e.orb = null;
      }
      e.live = {
        ...g,
        presence: e.presence.value, leaving: e.leaving, replaced: e.replaced, replacing: e.replacing,
        split: e.split.value, embed: e.embed.value, current: e.ctx.current, arrangement: e.ctx.arrangement,
        pane: e.ctx.pane ?? null, moving, headVis: clamp01(e.headVis.value), docked: e.orb ? clamp01(e.morph.value) : 0,
        reveal: !e.ctx.pane ? 1 : clamp01(e.w.value / Math.max(1, e.paneW)),
      };
      const mountFull = e.widths.fullBody !== undefined && (e.full || e.form.value > FORM_EPS || e.prepared === 'full');
      const mountBrief = e.widths.briefBody !== undefined && (!e.full || e.form.value < 1 - FORM_EPS || e.prepared === 'brief');
      if (mountFull !== e.mountFull || mountBrief !== e.mountBrief) {
        e.mountFull = mountFull;
        e.mountBrief = mountBrief;
        changed = true;
      }
      // Settled: forget the width of the form that is gone, so it remounts at a fresh width next time.
      if (!formMoving) {
        if (e.full && e.widths.briefBody !== undefined && !mountBrief) { e.widths.briefBody = undefined; e.widths.briefBar = undefined; }
        if (!e.full && e.widths.fullBody !== undefined && !mountFull) { e.widths.fullBody = undefined; e.widths.fullBar = undefined; }
      }
      const fns = this.appliers.get(id);
      if (fns && write) for (const fn of fns.values()) fn(e.live);
      if (INTENT.on && moving) intentColumn(id, `columnMotion: col ${this.order.indexOf(id)} x ${e.x.moving ? 'moves' : 'rests'} w ${e.w.moving ? 'moves' : 'rests'} form ${formMoving ? 'moves' : 'rests'}`);
    }
    if (changed) this.publish();
    if (write) for (const fn of this.frameListeners) fn();
    return anyMoving;
  }

  private publish() {
    // S0102-10 (W6-17): a view that is the same as before keeps its object, and the list is only published again when
    // one changed. Every sync (each frame of a Tide's spring, say) published new objects for every column, and every
    // header, body and bar rendered again with them.
    const before = new Map(this.views.map(v => [v.id, v] as const));
    let changed = this.views.length !== this.order.filter(id => this.entries.has(id)).length;
    const views = this.order.flatMap((id, i) => {
      const e = this.entries.get(id);
      if (!e) return [];
      const v: ColumnView = {
        id, key: e.key, slot: e.ctx.slot, full: e.full, leaving: e.leaving, last: e.ctx.last, current: e.ctx.current,
        arrangement: e.ctx.arrangement, pane: e.ctx.pane ?? null, fullBarInset: e.ctx.embedsLL ? e.ctx.m.barHeight : BAR_INSET,
        fullBodyH: e.heights.fullBody, briefBodyH: e.heights.briefBody,
        ...(e.mountFull ? { fullBodyW: e.widths.fullBody, fullBarW: e.widths.fullBar } : {}),
        ...(e.mountBrief ? { briefBodyW: e.widths.briefBody, briefBarW: e.widths.briefBar } : {}),
        ...(e.mountFull && e.prepared === 'full' && !e.full && !e.leaving ? { preparedFull: true as const } : {}),
      };
      const old = before.get(id);
      if (old && sameView(old, v)) { if (this.views[i] !== old) changed = true; return [old]; }
      changed = true;
      return [v];
    });
    if (!changed) return;
    this.views = views;
    if (this.quietViews) { this.viewsPending = true; return; }
    for (const fn of this.listeners) fn();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  getViews = () => this.views;

  bind(id: ConvId, key: string, fn: ColumnApplier): () => void {
    let fns = this.appliers.get(id);
    if (!fns) { fns = new Map(); this.appliers.set(id, fns); }
    fns.set(key, fn);
    const e = this.entries.get(id);
    if (e) fn(e.live);
    return () => {
      const cur = this.appliers.get(id);
      if (cur && cur.get(key) === fn) cur.delete(key);
    };
  }

  live(id: ConvId): ColumnLive | undefined { return this.entries.get(id)?.live; }

  /** Applies every column again without stepping (fonts loaded, a title changed size). */
  reapply() {
    for (const [id, e] of this.entries) {
      const fns = this.appliers.get(id);
      if (fns) for (const fn of fns.values()) fn(e.live);
    }
  }

  /** Called after every applied frame (also at rest when targets change). */
  onFrame(fn: () => void): () => void {
    this.frameListeners.add(fn);
    return () => { this.frameListeners.delete(fn); };
  }

  /** Called at the start of every motion frame, before any column is applied: the place to read the page. */
  onBeforeFrame(fn: () => void): () => void {
    this.beforeListeners.add(fn);
    return () => { this.beforeListeners.delete(fn); };
  }

  /** Called when a present column's form target changes in an animated layout change (before it starts to move). */
  onFormTarget(fn: (id: ConvId, full: boolean) => void): () => void {
    this.formListeners.add(fn);
    return () => { this.formListeners.delete(fn); };
  }

  get moving(): boolean { return this.raf !== 0; }

  /** The motion's frame number (motion/smear.ts: a mover's step is from one frame to the next, however often a frame
   *  applies it). */
  get frameNo(): number { return this.frames; }
}

/**
 * S0201-02 (W7-01): while anything big moves (the columns; another mover may hold it too, e.g. an editing stage that
 * scales) the small parts that slide with the columns are promoted (promoteMovers). S0201-13: it no longer rests any
 * scroll edge layer (the shedding is gone; full bleed goes off only through bleed.ts).
 */
const holds = new Set<string>();
export function motionHold(key: string, on: boolean) {
  if (typeof document === 'undefined') return;
  const was = holds.size > 0;
  if (on) holds.add(key); else holds.delete(key);
  if (was !== holds.size > 0) promoteMovers(holds.size > 0);
}

/**
 * S0201-02 (W7-01, power): the small parts that slide with the columns (each bar's sides, grip and forms, the
 * separators, the header planets) are compositor layers while anything moves. Moved by a fraction of a pixel every
 * frame, a layer without `will-change: transform` was rastered again at each new offset: in the real window ~7 of a
 * switch's ~20 re-rastered tiles a frame were these (12-02 22:2x trace; 0.89 -> 0.94 of the refreshes presented, the GPU
 * process 849 -> 778 ms/s). Only while moving: at rest they are drawn as before, on whole pixels.
 */
const MOVERS = '.oc-bar-side, .oc-bar-grip-zone, .oc-bar-form, .oc-col-sep, .oc-head-planet';
let promoted: HTMLElement[] = [];
function promoteMovers(on: boolean) {
  for (const el of promoted) el.style.removeProperty('will-change');
  promoted = [];
  if (!on) return;
  promoted = [...document.querySelectorAll<HTMLElement>(MOVERS)];
  // Bar forms keep what their own motion promotes (composer.css .oc-bar-form.is-moving: opacity, filter).
  for (const el of promoted) el.style.willChange = el.classList.contains('oc-bar-form') ? 'transform, opacity, filter' : 'transform';
}
// The editing stage (Drawer r3 journey, <html data-dr-journey>) scales the whole of Organic as it comes and goes (fall,
// thud, form; save, leave): the sliding parts are promoted meanwhile, as while columns move (0928abf). S0201-13: its edge
// shedding (55a29c6) is gone; editing turns the full bleed off through bleed.ts.
if (typeof MutationObserver === 'function' && typeof document !== 'undefined') {
  const moving = new Set(['fall', 'thud', 'form', 'save', 'leave']);
  const watch = () => motionHold('stage', moving.has(document.documentElement.dataset.drJourney ?? ''));
  new MutationObserver(watch).observe(document.documentElement, { attributes: true, attributeFilter: ['data-dr-journey'] });
}

export const columnMotion = new ColumnMotion();

export function useColumnViews(): ColumnView[] {
  return useSyncExternalStore(columnMotion.subscribe, columnMotion.getViews);
}

export const bindColumn = (id: ConvId, key: string, fn: ColumnApplier) => columnMotion.bind(id, key, fn);
export const liveColumn = (id: ConvId) => columnMotion.live(id);
