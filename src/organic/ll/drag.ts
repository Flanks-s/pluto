import { oc, useOC } from '../../store';
import { landing, type LandingTarget } from '../drag/landing';
import { geo, liveRect } from '../drag/seats';
import type { ConvId, OrganicLayout } from '../../store/types';
import { Motion, spring } from '../dock/motion';
import { setLLFocusTarget } from './focusTarget';

export const DRAG = {
  start: 6,
  held: 1.1,
  grow: spring(0.3, 0.8),
  home: spring(0.28, 0.84),
  bar: { dx: 6, dy: 10 },
  orb: { dx: 10, dy: 10 },
  exit: 44,
};

export type Rect = { x: number; y: number; w: number; h: number };
type Pt = { x: number; y: number };
/** `rect`: on screen when the button was picked up (window px). */
type DockItem = { conv: ConvId; rect: Rect; orb: boolean };
type Capsule = { layout: OrganicLayout; rect: Rect; bars: { conv: ConvId; rect: Rect }[] };
/** The button's own drop places: the trash leaves Organic (S3001-03); the floating drawer's gravity well takes it into
 *  editing mode (Drawer r3, ../drawer/pin.ts; every press can reach it). */
export type Special = 'trash' | 'well' | null;
/** Where LL would go if let go now. */
export type Zone =
  | { kind: 'target'; conv: ConvId; rect: Rect; orb: boolean } // Auto: Focused on this conversation
  | { kind: 'home' } // nothing happens: back to its place
  | { kind: 'auto' } // Focused / Split: out of the capsule, back to Auto
  | { kind: 'half'; conv: ConvId; rect: Rect }; // Split: onto the other half's bar, it becomes current

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};
const grow = (r: Rect, dx: number, dy: number): Rect =>
  ({ x: r.x - dx, y: r.y - dy, w: r.w + 2 * dx, h: r.h + 2 * dy });
const inside = (r: Rect, p: { x: number; y: number }) =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const shown = (el: Element) => {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.5) return false;
  }
  return true;
};

/** The Dock's bars (one per column, `[data-bar]`) and planets (`[data-dock-orb]`, not the browser Earth), as on
 *  screen. */
function dockItems(): DockItem[] {
  const out: DockItem[] = [];
  const stage = document.querySelector('.oc-stage-organic') ?? document;
  for (const el of stage.querySelectorAll<HTMLElement>('[data-bar]')) {
    const id = el.dataset.bar, r = rectOf(el);
    if (id && shown(el)) out.push({ conv: id, rect: r, orb: false });
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-dock-orb]')) {
    const id = el.dataset.dockOrb, r = rectOf(el);
    if (id && id !== 'browser' && shown(el)) out.push({ conv: id, rect: r, orb: true });
  }
  return out;
}

const hitsItem = (it: { rect: Rect; orb: boolean }, p: Pt) => {
  const m = it.orb ? DRAG.orb : DRAG.bar;
  return inside(grow(it.rect, m.dx, m.dy), p);
};

function readCapsule(layout: OrganicLayout): Capsule | null {
  // Sample the source capsule at pickup, including live composer height. The drop band belongs to this layout
  // for the whole gesture, even if a Tide folds or an orb is still landing. macOS uses the union of its base bars.
  const bars = geo(layout).columns.map(c => ({ conv: c.id, rect: liveRect(c.id, 'bar') ?? c.bar }));
  if (!bars.length) return null;
  const x = Math.min(...bars.map(b => b.rect.x)), right = Math.max(...bars.map(b => b.rect.x + b.rect.w));
  const y = Math.min(...bars.map(b => b.rect.y)), bottom = Math.max(...bars.map(b => b.rect.y + b.rect.h));
  return { layout, bars, rect: { x, y, w: right - x, h: bottom - y } };
}

export class LLDrag {
  private press: { pointerId: number; start: Pt; origin: Pt } | null = null;
  private began = false;
  /** True from the drag's start until the click that follows its pointerup has been swallowed. */
  swallowClick = false;
  private pointer = { x: 0, y: 0 };
  private zone: Zone | null = null;
  private auto: { layout: OrganicLayout; targets: DockItem[] } | null = null;
  private capsule: Capsule | null = null;
  private preview: OrganicLayout | null = null;
  /** The Auto layout the targets were read in (a drop commits only into that same layout). */
  private autoLayout: OrganicLayout | null = null;
  private readonly offX = new Motion(0);
  private readonly offY = new Motion(0);
  private readonly size = new Motion(0);
  /** S3001-03: the button is over one of its own places (set by LLButton from its zones before each update). */
  special: Special = null;

  /** Pointer down on LL at `p`; `ll` is LL's centre now. */
  down(pointerId: number, p: Pt, ll: Pt) {
    if (this.press) return false;
    this.press = { pointerId, start: { ...p }, origin: { ...ll } };
    this.began = false; this.pointer = { ...p }; this.setZone(null);
    this.swallowClick = false; this.special = null;
    return true;
  }
  /** Where LL was picked up (its centre at the press, window px). */
  get origin(): Pt | null { return this.press ? { ...this.press.origin } : null; }
  /** The pointer as last seen while pressed (window px). */
  get pointerNow(): Pt { return { ...this.pointer }; }
  /** Where LL's centre is for the pointer at `p` while held. */
  centreFor(p: Pt) { return this.press ? this.heldCentre(this.press, p) : null; }
  /** The Auto targets read at pickup (window px) and where LL would go now, for the button's labels. */
  get autoTargets(): readonly DockItem[] { return this.auto?.targets ?? []; }
  get currentZone(): Zone | null { return this.zone; }
  get capsuleBars() { return this.capsule?.bars ?? []; }
  ownsPointer(pointerId: number) { return this.press?.pointerId === pointerId; }
  get pressed() { return this.press !== null; }
  private setZone(z: Zone | null) {
    this.zone = z;
    setLLFocusTarget(z?.kind === 'target' && !z.orb ? z.conv : z?.kind === 'half' ? z.conv : null);
  }
  /** Returns 'began' the move the drag starts, 'move' while it is held, null for a press that has not moved 6 pt. */
  move(e: PointerEvent, t: number): 'began' | 'move' | null {
    const press = this.press;
    if (!press) return null;
    const p = { x: e.clientX, y: e.clientY };
    this.pointer = { ...p };
    if (!this.began) {
      const crossed = ({ clientX, clientY }: PointerEvent) =>
        Math.hypot(clientX - press.start.x, clientY - press.start.y) >= DRAG.start;
      // Recognize an excursion inside the batch, then draw only at the dispatched position.
      if (!crossed(e) && !e.getCoalescedEvents?.().some(crossed)) return null;
      this.began = true; this.swallowClick = true;
      this.size.aim(1, t, DRAG.grow);
      return 'began';
    }
    return 'move';
  }
  get held() { return !!this.press && this.began; }
  updateTarget() {
    if (!this.press || !this.began) return;
    const p = this.heldCentre(this.press, this.pointer), l = oc().layout;
    if (this.special) {
      // Over the trash or in the well's reach: it speaks for itself; no rehearsal, no landing cue.
      if (l.arrangement === 'auto' && this.auto?.layout !== l) this.auto = { layout: l, targets: dockItems().filter(it => (it.orb ? l.dock : l.columns).includes(it.conv)) };
      this.setZone({ kind: 'home' });
      if (this.preview) {
        if (oc().dragPreview === this.preview) oc().setDragPreview(null);
        this.preview = null;
      }
      return;
    }
    if (l.arrangement !== 'auto') {
      this.setZone(this.capsuleTarget(l, this.pointer));
      return;
    }
    if (this.auto?.layout !== l) {
      const targets = dockItems().filter(it => (it.orb ? l.dock : l.columns).includes(it.conv));
      this.auto = { layout: l, targets };
    }
    const target = this.auto.targets.find(it => hitsItem(it, p));
    this.setZone(target ? { kind: 'target', ...target } : { kind: 'home' });
  }
  private capsuleTarget(layout: OrganicLayout, p: Pt): Zone {
    if (this.capsule?.layout !== layout) this.capsule = readCapsule(layout);
    const capsule = this.capsule;
    if (capsule) {
      if (!inside(grow(capsule.rect, DRAG.exit, DRAG.exit), p)) return { kind: 'auto' };
      if (layout.arrangement === 'split') {
        const half = capsule.bars.find(b => b.conv !== layout.full && inside(b.rect, p));
        if (half) return { kind: 'half', ...half };
      }
    }
    return { kind: 'home' };
  }
  /** Confirm the rehearsed drop and spring to LL's seat. A plain press still becomes a click. `from`: where LL is
   *  drawn now, so it springs home from what is on screen. */
  up(p: Pt, home: Pt, t: number, from?: Pt) {
    const press = this.press;
    this.press = null;
    if (!press) return;
    if (!this.began) return;
    this.began = false;
    // Return from the last drawn pose. A fast release can arrive before its last move, so classify the physical
    // release point separately, as macOS pointerUp does.
    this.springHome(from ?? this.heldCentre(press, this.pointer), home, t);
    const special = this.special;
    this.special = null;
    if (special) {
      this.finish(null);
      return special;
    }
    const layout = oc().layout;
    const zone = layout.arrangement === 'auto' ? this.zone : this.capsuleTarget(layout, p);
    this.finish(zone);
    return zone?.kind ?? 'unset';
  }
  cancel(home: Pt, t: number, from?: Pt) {
    if (!this.press) return;
    const c = from ?? this.heldCentre(this.press, this.pointer);
    this.press = null;
    this.special = null;
    if (!this.began) return;
    this.began = false;
    this.springHome(c, home, t);
    this.finish(null);
  }
  private springHome(c: Pt, home: Pt, t: number) {
    this.offX.set(c.x - home.x); this.offY.set(c.y - home.y);
    this.offX.aim(0, t, DRAG.home); this.offY.aim(0, t, DRAG.home); this.size.aim(0, t, DRAG.home);
  }
  private finish(z: Zone | null) {
    const s = oc(), preview = this.preview;
    const commit = z?.kind === 'target' && preview && this.auto?.layout === s.layout;
    this.autoLayout = this.auto?.layout ?? null;
    this.setZone(null); this.auto = null; this.capsule = null; this.preview = null;
    landing().release(OWNER);
    if (preview && preview === s.dragPreview) {
      // Publish the very layout object the columns and Dock are already drawing. The layout springs keep running
      // from their current frame and the Auto snapshot is saved as on a normal openFocused.
      useOC.setState(commit
        ? { layout: preview, layoutRev: s.layoutRev + 1, autoSnapshot: s.layout, dragPreview: null, dragging: false }
        : { dragPreview: null, dragging: false });
    } else {
      if (z?.kind === 'target' && this.autoLayout === s.layout) s.openFocused(z.conv);
      else if (z?.kind === 'auto') s.openAuto();
      else if (z?.kind === 'half') s.focusColumn(z.conv);
      s.setDragging(false);
    }
  }

  /** Read the receiving bar in the frame that draws it during the Focused rehearsal. */
  /** D4a (the merged Drawer board): the bubble or planet under the button lights in the Drawer's own float layers
   *  (drawer/float/FloatLayers.tsx) and the button's home keeps a dashed ring there, so R06's landing line is drawn
   *  only for the one drop the board does not show: out of a Focused / Split capsule, back to Auto. */
  showCue(_home: Rect, autoSlot: Rect) {
    const z = this.zone;
    if (!z || this.special || z.kind !== 'auto') { landing().release(OWNER); return; }
    const t: LandingTarget = { kind: 'orb', rect: autoSlot, label: 'Auto', key: 'll:auto' };
    landing().set(t, OWNER);
  }
  private heldCentre(press: { start: Pt; origin: Pt }, p: Pt) {
    return { x: press.origin.x + p.x - press.start.x, y: press.origin.y + p.y - press.start.y };
  }
  /** Where LL is drawn: in hand, where the pointer took it; else its place plus the release offset. */
  centre(home: { x: number; y: number }, t: number) {
    if (this.press && this.began) return this.heldCentre(this.press, this.pointer);
    return { x: home.x + this.offX.value(t), y: home.y + this.offY.value(t) };
  }
  /** A new home while LL springs to it (the journey let it go): it keeps where it is on screen. */
  rehome(from: Pt, to: Pt, t: number) {
    if (this.press && this.began) return;
    const dx = from.x - to.x, dy = from.y - to.y;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
    this.offX.set(this.offX.value(t) + dx); this.offY.set(this.offY.value(t) + dy);
    this.offX.aim(0, t, DRAG.home); this.offY.aim(0, t, DRAG.home);
  }
  /** LL's size factor: 1.1 in hand. */
  scale(t: number) { return 1 + (DRAG.held - 1) * Math.max(0, this.size.value(t)); }
  moving(t: number) { return this.held || this.offX.moving(t) || this.offY.moving(t) || this.size.moving(t); }
}

const OWNER = 'll-drag';
