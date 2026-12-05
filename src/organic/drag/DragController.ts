// Drag (W09), owner L4. One controller per window: press, lift, carry, react, drop, land, trash, Undo.
// Numbers come from the boards DragMakeWay02 (K, KR) and OrbTrash, and from macOS AutoSceneInteractions / DockNode
// (pick-up 8 pt or 0.25 s; bar words out 0.10 s, planet in 0.12 s; glass and words back in 0.16 s).
// W2-30 moves the Dock orb and Tide threshold to 6 pt.
//
// R13 (WM16, WM17): the drop cue is the v1 LandingLine (landing.ts), not DragMakeWay02's white outlines, and every drop
// is telegraphed: after a short rest on a target (PV_DWELL) the store rehearses the would-be layout (a swap too), so
// columns, bars and Dock planets move on their own springs to where a drop puts them, and the drop only commits.
//
// How it hands off (ARCHITECTURE rule 3): the part being carried is taken over (takeover.ts) in the same task that
// the carrier appears at the part's live rect; on landing the carrier disappears in the same task that the part is
// released. Rehearsals go through the store (`dragPreview`), so every view moves to the would-be layout and the commit
// changes nothing on screen.
import { claimPress, nope } from '../intent/nope';
import { cubicBezier } from 'motion';
import { oc } from '../../store';
import type { ConvId, OrganicLayout } from '../../store/types';
import { splitCapacity, type OrganicGeometry, type Rect } from '../layout/geometry';
import { refuseSplit } from '../composer/splitRefusal';
import { Spr, Loop, clamp, lerp, sm, blurFade, phase, place, show, type Tune } from './kit';
import { take, release, releaseAll, partEl, type Part } from './takeover';
import * as plans from './plans';
import { geo, seatIn, partSeat, partRect, barIn, liveRect, titleIn, viewport, type Seat } from './seats';
import { copyOf, applyMaterial, type Copy } from './clone';
import { draggedColumn, setDraggedColumn } from './dragged';
import { dockLive, noteDockYield } from '../dock/overlay';
import { liveColumn } from '../layout/columnMotion';
import { anyModifier } from '../../shell/keys';
import { landing, type LandingTarget } from './landing';
// S3001-06: editing drags while the drawer is visible (edit.ts: zones, outcomes, plans; editView.ts: tag, outlines).
import {
  areaRect, columnCard, drawerRow, drawerRowPlanet, drawerVisible, editKey, editPlan, editPreviewParts, editTarget,
  rehearsed, trayRect, type EditPlan, type EditTarget,
} from './edit';
import { editDom, editView } from './editView';
import { editedMembers } from '../auto/autoStore';
import { t, titleText } from '../../i18n';

/** R13 and W2-35: blue landing lines also mark input-bubble drops. Off: a carried bar keeps DragMakeWay02's slot
 *  outline. Debug: l4.barLanding(false). */
export const barLanding = { on: true };

const OWNER = 'drag';

export const K = {
  // Pick-up: movement or a 0.25 s hold (macOS pointerDown: tearDragThreshold, tearLongPress).
  MOVE: 8, DOCK_MOVE: 6, LONG: 0.25,
  // Carry: the board's full follow [.07, 1]; every planet is carried at 38 (LIFT_D); home on BACK.
  DRAG: [0.07, 1] as Tune, BACK: [0.34, 0.78] as Tune, LAND: [0.4, 0.86] as Tune, SIZE: [0.16, 0.9] as Tune,
  LIFT_D: 38, PLANET: 56,
  // Bar drag: inside 44 px of the Dock row it reorders (REORDER_BAND); out of it the bar is carried as its planet.
  BAND: 44,
  // Bar pick-up (U30): words out first, then the shape closes to a circle, then the planet comes in.
  WORDS_OUT: 0.1, SHAPE: [0.3, 0.86] as Tune, SHAPE_AT: 0.06, FACE_IN: 0.12, FACE_ROUND: 1.6,
  // Bar landing (U31): the shape opens and the words come in while it opens, crossfading with the planet. Critically
  // damped, so the opening bar never overshoots into its neighbours.
  WORDS_SPAN: 1.6, FACE_START: 2.6,
  FACE_OUT: 0.08, WORDS_IN: 0.16, WORDS_AT: 0.08, WORDS_BLUR: 6, OPEN: [0.32, 1] as Tune, LAND_BAR: [0.34, 1] as Tune,
  // Drop targets: the Dock row band (board ROW_T / ROW_B around the 48 px row), bubble hit slack HIT_X.
  ROW_ABOVE: 28, ROW_BELOW: 24, HIT_X: 6,
  // Make way (KR): a seat is the target within r + SW_IN and stays one until r + SW_OUT. The carried planet leans
  // SW_PULL toward it (at most SW_PULL_MAX). The target floats on one spring per axis, response FLOAT_R by distance.
  SW_IN: 8, SW_OUT: 20, SW_PULL: 0.25, SW_PULL_MAX: 10, HOV: [0.26, 0.82] as Tune,
  FLOAT_R: [0.42, 0.7], FLOAT_FAR: 900, FLOAT_Z: 0.86, FLOAT_NEAR: 3,
  // The wait: rotation ±2.2° at 1.5 Hz and a 1 px lift at 0.75 Hz; in over 0.4 s once arrived, out over 0.16 s.
  J_DEG: 2.2, J_HZ: 1.5, J_Y: 1, J_BREATH: 0.5, J_IN: 0.4, J_OUT: 0.16,
  // Rehearsal after resting PV_DWELL on one target. Indicators come in over IN, out over OUT, with a 6 px blur.
  PV_DWELL: 0.14, IN: 0.12, OUT: 0.08, BLUR: 6,
  // R13: a swap is rehearsed after PV_SWAP on its target (it changes a whole column).
  PV_SWAP: 0.2,
  // Trash (OrbTrash): 44 circle over the Dock's last slot, 68 above its row centre; glides in from past the right edge.
  TRASH_D: 44, TRASH_ABOVE: 68, TRASH_OFF: 44, TRASH_IN: [0.5, 0.82] as Tune, TRASH_OUT: [0.34, 1] as Tune, TRASH_HOLD: 0.25,
  ARM_R: 60, ARM_OUT: 74, ARM_BAND: 30, ARM: [0.24, 0.86] as Tune, ARM_D: 30, MAGNET: 0.22, LEAN: 6,
  LID_DEG: 24, LID_OPEN: [0.2, 0.9] as Tune, LID_SHUT: [0.3, 0.5] as Tune, LID_MIN: -6,
  HALO_REST: 0.2, HALO_ARM: 0.5, HALO_S: 1.16, TINT_ARM: 0.16,
  SINK: [0.2, 0.92] as Tune, SINK_D: [0.22, 1] as Tune, SINK_DONE: 3, SWALLOW: [0.3, 0.6] as Tune, SWALLOW_V: 7, SWALLOW_D: 6,
  // OrbTrashState: Undo follows a 0.58 s arc, with the glyph growing out of the can.
  EMERGE_D: 6, EMERGE_T: 0.58, EMERGE_GLYPH: [0.14, 1] as Tune,
  // Remove from the menu: the planet flies to the trash and sinks once within TOSS_NEAR (or after TOSS_MAX s).
  TOSS_NEAR: 18, TOSS_MAX: 0.9,
  // Bubble (first-time tip): grows out of the trash, top first, then the bottom lifts off, then it widens.
  BUB_RIGHT: 12, BUB_W: 288, BUB_H: 114, BUB_ABOVE: 46, BUB_RAD: 18, BUB_S0: 20, TAIL_W: 30, TAIL_H: 26, TAIL_IN: 8, TAIL_GAP: 12,
  BUB_SHOW: 6, BUB_HOLD: 0.05, MORPH_H: [0.44, 0.84] as Tune, MORPH_B: [0.5, 0.9] as Tune, MORPH_W: [0.5, 0.84] as Tune,
  MORPH_OUT: [0.3, 1] as Tune, DELAY_B: 0.03, DELAY_W: 0.05, BC_STAG: 0.16, BC_BLUR: 6, BC_RISE: 4,
  // OrganicRemoveJournal: 6 s for education, 5 s for the regular Undo, paused on hover or keyboard focus.
  UNDO_T: 5,
  // A landing that never settles (an owner animating forever) hands off anyway.
  LAND_MAX: 1.6,
  // No room for Split (noSplit): the carried planet dims to NO_DIM, like a disabled menu row, in NO_IN / out NO_OUT.
  NO_DIM: 0.4, NO_IN: 0.12, NO_OUT: 0.16,
  // A landing carrier crossing another input or a Dock planet: out of sight in X_OUT, back in X_IN once past it.
  X_OUT: 0.06, X_IN: 0.12,
  // A landing bar aims at its slot in the committed layout until its (hidden) live bar is within SLOT_NEAR px of it,
  // then at the live bar. Its copy is taken again once the live bar rests at another width; RECOPY_LATE s at most.
  SLOT_NEAR: 24, RECOPY_LATE: 0.5,
};

// IslandBirth's BIRTH adapted to a horizontal bud in the trash glass. Same spring spread and recoil,
// then the title and action arrive in sequence. On return the content leaves and the glass contracts.
const ISLAND = {
  minWidth: 220, maxWidth: 380, controlsWidth: 106, height: 36,
  over: 12, budAt: 0.12, drop: 0.34, riseAt: 0.30, recoil: [0.36, 0.78] as Tune,
  spreadAt: 0.24, spreadW: [0.34, 0.72] as Tune, spreadH: [0.40, 0.80] as Tune,
  titleAt: 0.40, undoAt: 0.50, partIn: 0.12, partOut: 0.09,
  closeW: 0.04, closeH: 0.06, fold: [0.27, 1] as Tune,
};
/** S3001-06, board EditDrag: a refused drop shakes where it was dropped (nope, 380 ms) and waits a beat, 560 ms in all
 *  before it flies; the flight takes 460 ms on cubic-bezier(.3,.7,.2,1) (the board's .fly). The carried planet and its
 *  tag stand above the drawer (overlay root z 50). The tag sits 28 right and 10 up of the pointer. */
const EDIT = { NOPE_HOLD: 0.56, FLY: 0.46, Z: '52', TAG_X: 28, TAG_Y: -10, GREY_FACE: 0.45 };
const flyEase = cubicBezier(0.3, 0.7, 0.2, 1);
const budEase = cubicBezier(0.35, 0, 0.25, 1);
const emergeEase = cubicBezier(0.32, 0, 0.2, 1);
const TRASH_EDUCATION_KEY = 'oc.remove.suppressEducation.v1';

/** `drawer`: a row of the drawer's list (S3001-06), while the drawer is visible. */
type Src = 'dock' | 'header' | 'bar' | 'drawer';

export type Intent =
  | { kind: 'swap'; t: ConvId }
  | { kind: 'split'; recv: ConvId; index?: number }
  /** Over a bubble where the window has no room for another segment: no rehearsal, the carried planet dims, a drop
   *  goes home (M11.38 Q5: the existing dim refusal, and back). */
  | { kind: 'noSplit'; recv: ConvId }
  | { kind: 'dock'; index: number }
  | { kind: 'reorder'; index: number }
  | { kind: 'trash' }
  /** S3001-06: an editing outcome while the drawer is visible (edit.ts). */
  | { kind: 'edit'; t: EditTarget }
  | null;

interface Press { conv: ConvId; src: Src; tidePlanet?: HTMLElement | null; x0: number; y0: number; t0: number; id: number; timer: number }

interface Carrier {
  conv: ConvId; src: Src; srcPart: Part; bar: boolean;
  x: Spr; y: Spr; w: Spr; h: Spr; gx: Spr; gy: Spr;
  face: number; words: number; t: number;
  /** toss: Remove from Organic without a drag (menu): the planet flies to the trash, then sinks as a drop would.
   *  nope (S3001-06): a refused editing drop shakes where it was dropped, then flies on. */
  phase: 'carry' | 'land' | 'back' | 'sink' | 'emerge' | 'toss' | 'nope';
  destPart: Part | null; destBar: boolean; landT: number;
  copy: Copy | null; recopy: boolean;
  free: boolean; armed: boolean; sinkBlur: number;
  emergence?: { x: number; y: number; face: Spr };
  centerGrab?: boolean;
  /** A bar landing (or going home): its slot, so it opens inside it and never over a neighbour (nothing overlaps). */
  slot?: Rect | null;
  /** Landing / going home: 0..1 in sight. While its way to the destination (or its slot, still taken by inputs that
   *  have yet to move out of it) passes over another input or a Dock planet it is out of sight (as L1's planets
   *  crossing a bar), never over them in sight. What the pointer left it on at the drop is allowed by as much as it was
   *  over it then (px across), never more, and that allowance only shrinks. `hold`: it fades out where it was dropped
   *  before it sets off, so it is gone before it reaches the first one. */
  xv?: number; startOn?: Map<string, number>; hold?: boolean;
  /** Landing as a bar: the live bar's width last frame (its copy is taken again when it rests at another width). */
  liveW?: number;
  /** A carried bar: the narrowest width, centred on its copy, that still shows one of its glyphs (glyphWindow). */
  glyphW?: number;
  /** Landing as a bar: its live bar has reached its slot, so it follows the live bar from now on (barDest). */
  onLive?: boolean;
  /** S3001-06: an editing carry (the drawer was visible when it lifted). */
  edit?: boolean;
  /** Where it goes with no part to land in: its drawer row (a row carried back, a planet leaving Organic). */
  home?: () => Rect | null;
  /** Its face when it gets there (a grey row's planet shows at .45). */
  homeFace?: number;
  /** The drawer row hidden while this carrier stands for its planet. */
  row?: ConvId;
  /** A timed flight (board .fly) from where it was, instead of the landing springs. */
  tween?: { x0: number; y0: number; d0: number; f0: number; t: number; dur: number };
  /** A refused drop: what happens after the nope (into the Dock as a waiting member, or null: back to the drawer). */
  refuse?: { plan: EditPlan | null };
}

interface Float {
  conv: ConvId; home: Part; x: Spr; y: Spr; d: Spr; tune: Tune;
  st: 'float' | 'unfloat' | 'land'; dest: Part | null; s: number; t: number; arrived: boolean; landT: number;
}

/** The Undo toast's words for a conversation that left Organic, in the current language. */
export function removedText(title: string): string {
  return t('Removed {title}', { title: title || t('Conversation') });
}

/** The tip bubble's title for it (the first time), in the current language. */
export function leftOrganicText(title: string): string {
  return t('{title} left Organic', { title: title || t('Conversation') });
}

export interface Scene {
  carrier: ConvId | null;
  floats: ConvId[];
  slot: { conv: ConvId; recv: ConvId | null } | null;
  /** A conversation that just left Organic (its title as it was; '' untitled): the Undo toast or, the first time, the
   *  tip bubble. DragLayer says it in the current language (S0201-14). */
  removed: { title: string; how: 'toast' | 'bubble' } | null;
}

export interface DragDom {
  shield: HTMLElement | null;
  carrier: HTMLElement | null;
  carrierWords: HTMLElement | null;
  carrierPlanet: HTMLElement | null;
  floats: Map<ConvId, HTMLElement>;
  slot: HTMLElement | null;
  slotWords: HTMLElement | null;
  trash: HTMLElement | null;
  trashGlyph: HTMLElement | null;
  trashTint: HTMLElement | null;
  trashLid: HTMLElement | null;
  halo: HTMLElement | null;
  bubble: HTMLElement | null;
  bubbleEdge: SVGPathElement | null;
  bubbleWords: HTMLElement | null;
  bubbleLines: HTMLElement[];
  toast: HTMLElement | null;
  toastUndo: HTMLElement | null;
}

const PLANET_PARTS: Part[] = ['dock-orb', 'header-orb'];

export class DragController {
  dom: DragDom = {
    shield: null, carrier: null, carrierWords: null, carrierPlanet: null, floats: new Map(), slot: null,
    slotWords: null, trash: null, trashGlyph: null, trashTint: null, trashLid: null, halo: null, bubble: null, bubbleEdge: null,
    bubbleWords: null, bubbleLines: [], toast: null, toastUndo: null,
  };
  private setScene: (s: Partial<Scene>, sync?: boolean) => void;
  private loop = new Loop(dt => this.tick(dt));
  private press: Press | null = null;
  private c: Carrier | null = null;
  private floats = new Map<ConvId, Float>();
  private px = 0; private py = 0;
  private intent: Intent = null;
  private intentKey = '';
  private dwell = 0;
  private previewKeys: string[] = [];
  private pull = { x: new Spr(0), y: new Spr(0) };
  /** 0..1: the carried planet's dimming over a target that can't take it (noSplit). */
  private noK = 0;
  private swallowUntil = 0;
  // The anchor is stored as insets so the same point can follow the window on a resize.
  private T = { x: new Spr(0), arm: new Spr(0), lid: new Spr(0), sw: new Spr(0), hold: 0, cx: 0, cy: 0, ux: 0, uy: 0,
    init: false, anchor: null as { right: number; bottom: number } | null };
  private B = { on: false, tm: 0, h: new Spr(0), b: new Spr(0), w: new Spr(0) };
  private I = { on: false, age: 0, span: ISLAND.minWidth, width: new Spr(0), height: new Spr(0), recoil: new Spr(0), bud: 0, title: 0, undo: 0 };
  private undoWindow = { remaining: 0, last: 0, hovered: false, focused: false, timer: 0 };
  private sinkConv: ConvId | null = null;

  constructor(setScene: (s: Partial<Scene>, sync?: boolean) => void) { this.setScene = setScene; }

  // ---------- Wiring ----------
  attach() {
    dockLive.tipSurfaces = [this.dom.bubble, this.dom.trash];
    try {
      if (localStorage.getItem(TRASH_EDUCATION_KEY) === '1') oc().setTrashTipSeen(true);
    } catch { /* The in-memory preference still works. */ }
    window.addEventListener('pointerdown', this.onDown, true);
    window.addEventListener('pointermove', this.onMove, true);
    window.addEventListener('pointerup', this.onUp, true);
    window.addEventListener('pointercancel', this.onCancelPointer, true);
    window.addEventListener('click', this.onClick, true);
    window.addEventListener('dragstart', this.onNativeDrag, true);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('blur', this.onBlur);
  }
  detach() {
    dockLive.tipSurfaces = [];
    dockLive.placeTip?.();
    noteDockYield({ trashOut: false });
    window.removeEventListener('pointerdown', this.onDown, true);
    window.removeEventListener('pointermove', this.onMove, true);
    window.removeEventListener('pointerup', this.onUp, true);
    window.removeEventListener('pointercancel', this.onCancelPointer, true);
    window.removeEventListener('click', this.onClick, true);
    window.removeEventListener('dragstart', this.onNativeDrag, true);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('blur', this.onBlur);
    clearTimeout(this.undoWindow.timer);
    if (this.B.on || this.I.on) oc().setLastRemoved(null);
    this.loop.stop();
    if (this.press) clearTimeout(this.press.timer);
    landing().release(OWNER);
    releaseAll(OWNER);
  }

  /** For drivers: a plain snapshot. */
  debug() {
    const c = this.c;
    return {
      press: this.press ? { conv: this.press.conv, src: this.press.src } : null,
      draggedColumn: draggedColumn(), crossWhy: this.crossWhy,
      startOn: c?.startOn ? [...c.startOn].map(([k, v]) => `${k}:${Math.round(v)}`).join(',') : '',
      carrier: c ? { conv: c.conv, phase: c.phase, x: +c.x.x.toFixed(1), y: +c.y.x.toFixed(1), w: +c.w.x.toFixed(1), h: +c.h.x.toFixed(1), face: +c.face.toFixed(2), words: +c.words.toFixed(2), armed: c.armed, free: c.free,
        copyW: c.copy ? Math.round(c.copy.w) : null, landT: +c.landT.toFixed(3), v: [c.x.v, c.y.v, c.w.v, c.h.v].map(v => +v.toFixed(2)), hY: [+c.y.x.toFixed(2), +c.h.x.toFixed(2)], slot: c.slot ? [Math.round(c.slot.x), Math.round(c.slot.x + c.slot.w)] : null } : null,
      intent: this.intent, floats: [...this.floats.values()].map(f => ({ conv: f.conv, st: f.st })),
      preview: oc().dragPreview ? { columns: oc().dragPreview!.columns, dock: oc().dragPreview!.dock, arrangement: oc().dragPreview!.arrangement, full: oc().dragPreview!.full } : null,
      trashShown: this.T.init && this.T.x.x < viewport().w + K.TRASH_OFF - 0.5, bubble: this.B.on, toast: this.I.on,
      loop: this.loop.running,
    };
  }

  // ---------- Pointer ----------
  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 || anyModifier(e)) return;
    if (this.c || this.press || oc().editingDraft) return;
    const target = e.target instanceof Element ? e.target : null;
    // LL owns its press even where its hit area overlaps a Dock planet's grab margin.
    if (target?.closest('.oc-ll-hit, .l4-toast, .l4-bubble-words')) return;
    if (this.I.on) this.dismissPrompt();
    const s = oc();
    // S3001-06: while the drawer floats over the UI its rows are a drag source too (Drawer r2's editing mode carries
    // them on its orbit band instead, S0101-04).
    const row = target?.closest<HTMLElement>('.oc-drawer-row[data-conv]');
    const rowConv = row?.dataset.conv;
    if (row && rowConv && drawerVisible(s) && s.conversations[rowConv] && !target?.closest('button')) {
      claimPress(e);
      this.px = e.clientX; this.py = e.clientY;
      const timer = window.setTimeout(() => { if (this.press) this.lift(); }, K.LONG * 1000);
      this.press = {
        conv: rowConv, src: 'drawer', x0: e.clientX, y0: e.clientY, t0: performance.now(), id: e.pointerId, timer,
      };
      return;
    }
    // A Peek does not block a drag (it closes when the planet lifts); menus, pickers and LL hover do (U19).
    if (s.mode !== 'organic' || (s.overlay.kind !== 'none' && s.overlay.kind !== 'peek')) return;
    const tide = target?.closest<HTMLElement>('.l4n-tide[data-l4-island]');
    const conv = tide?.dataset.l4Island;
    if (tide && (!conv || !s.layout.dock.includes(conv) || target?.closest('button'))) return;
    const hit = conv ? { conv, src: 'dock' as const } : this.hitSource(e.clientX, e.clientY);
    if (!hit) return;
    claimPress(e); // a held planet or grip lifts; it never says "nope" (S3001-01)
    this.px = e.clientX; this.py = e.clientY;
    const timer = window.setTimeout(() => { if (this.press) this.lift(); }, K.LONG * 1000);
    const nose = tide?.nextElementSibling;
    const tidePlanet = nose instanceof HTMLElement && nose.classList.contains('l4n-planet') ? nose : undefined;
    this.press = { ...hit, tidePlanet, x0: e.clientX, y0: e.clientY, t0: performance.now(), id: e.pointerId, timer };
  };

  private onMove = (e: PointerEvent) => {
    this.px = e.clientX; this.py = e.clientY;
    if (this.press && !this.c) {
      const threshold = this.press.src === 'dock' ? K.DOCK_MOVE : K.MOVE;
      if (Math.hypot(e.clientX - this.press.x0, e.clientY - this.press.y0) >= threshold) this.lift();
      return;
    }
    if (this.c && this.c.phase === 'carry') { e.preventDefault(); this.loop.kick(); }
  };

  private onUp = (e: PointerEvent) => {
    if (this.press && !this.c) { clearTimeout(this.press.timer); this.press = null; return; }
    if (this.c && this.c.phase === 'carry') {
      this.px = e.clientX; this.py = e.clientY;
      e.preventDefault();
      this.drop(false);
    }
  };

  private onCancelPointer = () => {
    if (this.press && !this.c) { clearTimeout(this.press.timer); this.press = null; }
    if (this.c && this.c.phase === 'carry') this.drop(true);
  };

  private onClick = (e: MouseEvent) => {
    if (performance.now() < this.swallowUntil) { e.stopPropagation(); e.preventDefault(); this.swallowUntil = 0; }
  };

  private onNativeDrag = (e: DragEvent) => { if (this.press || this.c) e.preventDefault(); };

  private onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.isComposing) return;
    if (this.c?.phase === 'carry') { e.preventDefault(); e.stopPropagation(); this.drop(true); }
    else if (this.B.on || this.I.on) { e.preventDefault(); e.stopPropagation(); this.dismissPrompt(); }
  };

  private onBlur = () => {
    if (this.c?.phase === 'carry') this.drop(true);
    else this.dismissPrompt();
  };

  /** What a press lands on: a Dock planet, a header planet, or a composer bar's grip. */
  private hitSource(x: number, y: number): { conv: ConvId; src: Src } | null {
    const g = geo(oc().layout);
    for (const o of g.dockOrbs) {
      const r = partRect(g, o.id, 'dock-orb');
      const cx = r ? r.x + r.w / 2 : o.cx, cy = r ? r.y + r.h / 2 : o.cy, d = r ? r.w : o.d;
      if (Math.hypot(x - cx, y - cy) <= d / 2 + 4) return { conv: o.id, src: 'dock' };
    }
    for (const col of g.columns) {
      const r = partRect(g, col.id, 'header-orb');
      const cx = r ? r.x + r.w / 2 : col.orb.cx, cy = r ? r.y + r.h / 2 : col.orb.cy, d = r ? r.w : col.orb.d;
      if (Math.hypot(x - cx, y - cy) <= d / 2 + 2) return { conv: col.id, src: 'header' };
    }
    for (const col of g.columns) {
      const b = partRect(g, col.id, 'bar') ?? col.bar;
      // The grip: top centre of the bar (macOS bar grip; the board's small pill on each bubble's top edge).
      if (Math.abs(x - (b.x + b.w / 2)) <= 40 && y >= b.y - 8 && y <= b.y + 14) return { conv: col.id, src: 'bar' };
    }
    return null;
  }

  // ---------- Lift ----------
  private lift() {
    const p = this.press;
    if (!p || this.c) return;
    clearTimeout(p.timer);
    this.press = null;
    const s = oc();
    if (s.editingDraft) return;
    const g = geo(s.layout);
    const fromDrawer = p.src === 'drawer';
    // A drawer row stands for no part of the layout: its own planet (in the row) is what is carried (S3001-06).
    const srcPart: Part = p.src === 'dock' || fromDrawer ? 'dock-orb' : p.src === 'header' ? 'header-orb' : 'bar';
    const tidePlanet = p.tidePlanet?.getBoundingClientRect();
    const r = fromDrawer ? drawerRowPlanet(p.conv)
      : tidePlanet?.width ? { x: tidePlanet.x, y: tidePlanet.y, w: tidePlanet.width, h: tidePlanet.height }
      : partRect(g, p.conv, srcPart);
    if (!r) return;
    window.getSelection?.()?.removeAllRanges();
    const bar = p.src === 'bar';
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    // A press on the capsule starts at its visible orb and the orb moves under the pointer as the Tide folds. A drawer
    // row is pressed anywhere along it: its planet comes from the row's start to under the pointer the same way.
    const centerGrab = (!!p.tidePlanet || fromDrawer) && Math.hypot(p.x0 - cx, p.y0 - cy) > r.w / 2 + 4;
    const c: Carrier = {
      conv: p.conv, src: p.src, srcPart, bar,
      x: new Spr(cx), y: new Spr(cy), w: new Spr(r.w), h: new Spr(r.h),
      gx: new Spr(bar ? 0 : this.px - cx), gy: new Spr(bar ? 0 : this.py - cy),
      face: bar ? 0 : 1, words: bar ? 1 : 0, t: 0, phase: 'carry', destPart: null, destBar: false, landT: 0,
      copy: null, recopy: false, free: false, armed: false, sinkBlur: 0, centerGrab,
      // S3001-06: a row carried out of the floating drawer edits Auto / Organic (S0101-03: the pinned drawer that made
      // every planet's drag an edit is gone; r2 edits on the orbit band).
      edit: !bar && fromDrawer && drawerVisible(s),
    };
    if (fromDrawer) {
      const inOrganic = s.layout.columns.includes(p.conv) || s.layout.dock.includes(p.conv);
      c.home = () => drawerRowPlanet(p.conv);
      c.homeFace = inOrganic ? 1 : EDIT.GREY_FACE;
    }
    if (bar) {
      const el = partEl(p.conv, 'bar');
      c.copy = el ? copyOf(el) : null;
      // The grab point moves to the planet's centre as the bar closes around it.
      c.gx.set(this.px - cx); c.gy.set(this.py - cy);
    }
    this.c = c;
    if (bar) setDraggedColumn(p.conv);
    this.intent = null; this.intentKey = ''; this.dwell = 0;
    // Render the carrier's planet first, then hide the source in the same task (atomic lift).
    this.setScene({ carrier: p.conv }, true);
    this.mountCopy();
    this.writeCarrier();
    show(this.dom.carrier, true);
    if (fromDrawer) this.markRow(p.conv);
    else take(OWNER, p.conv, srcPart);
    s.setDragging(true);
    if (s.overlay.kind === 'peek') s.closeOverlay();
    // A row dragged out of the floating drawer folds the drawer away at once, so its targets show (PLAN §E).
    if (fromDrawer && s.overlay.kind === 'drawer') s.closeOverlay();
    if (c.edit) {
      this.editNow = '';
      editView.set({ carrying: true, nope: false, conv: p.conv, target: null, area: null, tray: null, trayWord: '',
        hole: null });
    }
    if (this.dom.shield) {
      this.dom.shield.style.pointerEvents = 'auto';
      try { this.dom.shield.setPointerCapture(p.id); } catch { /* the pointer may already be up */ }
    }
    this.dismissPrompt();
    this.T.anchor = null;
    this.loop.kick();
  }

  private mountCopy() {
    const c = this.c, box = this.dom.carrierWords, el = this.dom.carrier;
    if (!box || !el) return;
    box.replaceChildren();
    if (c?.bar && c.copy) {
      box.appendChild(c.copy.node);
      box.style.width = `${c.copy.w}px`;
      box.style.height = `${c.copy.h}px`;
      c.glyphW = undefined; // measured once the box is laid out (carry step): it may still be display: none here
      el.classList.remove('l4-carrier-glass');
      applyMaterial(el, c.copy.material);
    } else {
      applyMaterial(el, null);
      el.classList.toggle('l4-carrier-glass', !!c?.bar);
    }
  }

  // ---------- Hit testing during the carry ----------
  // Find new Split targets in the committed geometry so the rehearsal cannot change the receiving conversation.
  private hitIntent(): Intent {
    const c = this.c!;
    const s = oc();
    const l = s.layout;
    const base = geo(l);
    const pv = s.dragPreview ? geo(s.dragPreview) : null;
    const shown = pv ?? base;
    const { px, py } = this;
    const d = c.conv;
    const v = viewport();
    if (px < 0 || py < 0 || px > v.w || py > v.h) return null;
    // Armed trash takes it; the row stands down.
    if (c.armed) return { kind: 'trash' };
    const row = base.dockRow;
    const inRow = py >= row.y - K.ROW_ABOVE && py <= row.y + row.h + K.ROW_BELOW;
    const prev = this.intent;
    const hasSegment = l.arrangement === 'split' && l.columns.includes(d);
    const capL = base.columns[0]?.bar.x ?? 0;
    const capEnd = base.columns.at(-1)?.bar;
    const capR = capEnd ? capEnd.x + capEnd.w : 0;
    const lastRight = (g: OrganicGeometry) => {
      const bars = g.columns.filter(x => x.id !== d || (c.bar && !c.free));
      return bars.length ? Math.max(...bars.map(x => x.bar.x + x.bar.w)) : 0;
    };

    // Pull a Split segment away from the capsule to fold it into either bank. Use the committed row
    // while its removal is rehearsed, so shrinking the capsule cannot pull the target under the pointer.
    const outsideCapsule = px < capL - 8 || px > capR + 8 || py < row.y - K.BAND || py > row.y + row.h + K.BAND;
    if (hasSegment && outsideCapsule && (c.bar || inRow)) {
      const index = base.dockOrbs.filter(o => o.cx < px).length;
      return { kind: 'dock', index };
    }

    // A bar inside the band reorders along the row (macOS queue drag); out of the band it is its planet.
    if (c.bar && !c.free) {
      const others = shown.columns.filter(x => x.id !== d);
      if (px <= lastRight(shown) + 4) {
        const index = others.filter(x => x.bar.x + x.bar.w / 2 < px).length;
        return { kind: 'reorder', index };
      }
      return this.dockRowIntent(shown, d) ?? { kind: 'reorder', index: others.length };
    }

    if (inRow) {
      const onBar = (b: Rect | null) => b && px >= b.x - K.HIT_X && px <= b.x + b.w + K.HIT_X;
      if (l.arrangement !== 'auto') {
        const previewEnd = pv?.columns.at(-1)?.bar;
        const overPreview = pv && previewEnd && px >= pv.columns[0].bar.x - K.HIT_X
          && px <= previewEnd.x + previewEnd.w + K.HIT_X;
        if (l.dock.includes(d) && ((px >= capL - K.HIT_X && px <= capR + K.HIT_X) || overPreview)) {
          const recv = l.full ?? base.columns[0].id;
          // The first pair keeps Focused's conversation on the left (macOS AutoSceneLayout.graft).
          const index = l.arrangement === 'focused' ? 1
            : base.columns.filter(({ bar }) => px >= bar.x + bar.w / 2).length;
          return splitCapacity(v.w, v.h, l) > l.columns.length ? { kind: 'split', recv, index } : { kind: 'noSplit', recv };
        }
        return hasSegment ? null : this.dockRowIntent(base, d);
      }

      const col = base.columns.find(col => onBar(col.bar));
      if (col && col.id !== d && plans.splitWith(l, col.id, d)) {
        return splitCapacity(v.w, v.h, l) >= 2 ? { kind: 'split', recv: col.id } : { kind: 'noSplit', recv: col.id };
      }
      // In a gap left by the committed bars, the pointer can follow the rehearsed pair.
      if (!col && prev?.kind === 'split' && pv && (onBar(barIn(pv, prev.recv)) || onBar(barIn(pv, d)))) return prev;
      if (prev?.kind === 'dock' && px > lastRight(shown) + 4) {
        const di = this.dockRowIntent(shown, d);
        if (di) return di;
      }
      if (prev?.kind === 'swap' && l.dock.includes(prev.t)) {
        const st = seatIn(shown, prev.t);
        if (st && Math.hypot(px - st.cx, py - st.cy) < st.d / 2 + K.SW_OUT) return prev;
      }
      // Right of the bars: the Dock's planets.
      if (px > lastRight(base) + 4) return this.dockRowIntent(base, d);
      return null;
    }

    // Over a header planet: swap. The seat stays the target while its planet floats away.
    const prevT = prev?.kind === 'swap' ? prev.t : null;
    for (const col of base.columns) {
      if (col.id === d) continue;
      const r = col.orb.d / 2 + (col.id === prevT ? K.SW_OUT : K.SW_IN);
      if (Math.hypot(px - col.orb.cx, py - col.orb.cy) < r) return { kind: 'swap', t: col.id };
    }
    // Over a column (its header or its body): swap into it (M32).
    for (const col of base.columns) {
      const f = col.frame;
      if (px >= f.x && px <= f.x + f.w && py >= f.y && py <= row.y - K.ROW_ABOVE) {
        if (col.id === d) return null;
        return { kind: 'swap', t: col.id };
      }
    }
    return null;
  }

  /** Right of the bars in the Dock row. A Dock planet swaps with the one it is on (with the board's slack). A column's
   *  conversation goes into the Dock between the planets (M31) unless it is right on one (no slack: the gaps are small). */
  private dockRowIntent(g: OrganicGeometry, d: ConvId): Intent {
    const l = oc().layout;
    const fromColumn = l.columns.includes(d);
    const prevT = this.intent?.kind === 'swap' ? this.intent.t : null;
    let best: ConvId | null = null, bd = 1e9;
    for (const o of g.dockOrbs) {
      if (o.id === d) continue;
      const slack = fromColumn ? 0 : o.id === prevT ? K.SW_OUT : K.SW_IN;
      const dist = Math.hypot(this.px - o.cx, this.py - o.cy);
      if (dist < o.d / 2 + slack && dist < bd) { bd = dist; best = o.id; }
    }
    if (best) return { kind: 'swap', t: best };
    if (!fromColumn) return null;
    const index = g.dockOrbs.filter(o => o.id !== d && o.cx < this.px).length;
    return plans.moveToDock(l, d, index) ? { kind: 'dock', index } : null;
  }

  /** S3001-06: the editing target under the pointer (edit.ts). Outside the editing zones in Focused / Split, a planet
   *  of Organic keeps the controller's own targets (Split, graft, to the Dock). */
  private editIntent(): Intent {
    const c = this.c!;
    const s = oc();
    const v = viewport();
    if (this.px < 0 || this.py < 0 || this.px > v.w || this.py > v.h) return null;
    const t = editTarget(s, { g: geo(s.layout), px: this.px, py: this.py, conv: c.conv, fromDrawer: c.src === 'drawer',
      rowAbove: K.ROW_ABOVE, rowBelow: K.ROW_BELOW });
    if (t.zone === null && c.src !== 'drawer' && s.layout.arrangement !== 'auto') return this.hitIntent();
    return { kind: 'edit', t };
  }

  /** The editing view (tag, zone outlines, the place the columns open) for this frame; the tag follows the pointer. */
  private editNow = '';
  private writeEdit(i: Intent) {
    const c = this.c!;
    const t = i?.kind === 'edit' ? i.t : null;
    this.placeTag(this.px, this.py);
    const s = oc();
    const key = editKey(t);
    if (key !== this.editNow) {
      this.editNow = key;
      const g = geo(s.layout);
      const area = t && (t.outcome === 'move' || t.outcome === 'join') ? areaRect(g, K.ROW_ABOVE) : null;
      const toDock = t?.zone === 'dock' && (t.outcome === 'leaveAuto' || t.outcome === 'addOrganic');
      const tray = toDock ? trayRect(g, c.conv) : null;
      editView.set({ target: t, area, tray, trayWord: tray && t ? t.tag : '' });
    }
    // The column a join opens, where the rehearsal puts it (its rest frame; the columns spring into it).
    const pv = t?.outcome === 'join' ? s.dragPreview : null;
    const hf = pv ? geo(pv).columns.find(x => x.id === c.conv)?.frame : null;
    editView.set({ hole: hf ? columnCard(hf) : null });
  }

  /** The tag beside the pointer (board: 28 right, 10 up); on the left of it where the window's edge would cut it. */
  private placeTag(x: number, y: number) {
    const tag = editDom.tag;
    if (!tag) return;
    const w = tag.offsetWidth, vw = viewport().w;
    const tx = x + EDIT.TAG_X + w > vw - 8 ? x - EDIT.TAG_X - w : x + EDIT.TAG_X;
    tag.style.transform = `translate(${tx.toFixed(1)}px,${(y + EDIT.TAG_Y).toFixed(1)}px)`;
  }

  private markRow(conv: ConvId) {
    const c = this.c;
    if (c && c.row && c.row !== conv) drawerRow(c.row)?.removeAttribute('data-carried');
    drawerRow(conv)?.setAttribute('data-carried', '');
    if (c) c.row = conv;
  }

  /** It goes into its drawer row (a row carried back, a planet that left Organic), on the board's timed flight. */
  private toDrawer(face: number) {
    const c = this.c!;
    const conv = c.conv;
    drawerRow(conv)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    c.home = () => drawerRowPlanet(conv);
    c.homeFace = face;
    c.destPart = null; c.destBar = false; c.landT = 0;
    if (c.phase === 'carry' || c.phase === 'nope') c.phase = 'back';
    this.markRow(conv);
    this.flyFromHere();
  }

  private flyFromHere() {
    const c = this.c!;
    c.tween = { x0: c.x.x, y0: c.y.x, d0: Math.min(c.w.x, c.h.x), f0: c.face, t: 0, dur: EDIT.FLY };
    c.xv = 1; c.startOn = new Map(); c.hold = false;
  }

  private endEdit() {
    this.editNow = '';
    editView.set({ carrying: false, nope: false, target: null, area: null, tray: null, trayWord: '', hole: null });
  }

  /** S3001-06: an editing drop. Refused (columns full): nope on the spot, a beat, then into the Dock as a waiting Auto
   *  member, or back to the drawer when the Dock is full too (user answer 2; board EditDrag up()). */
  private dropEdit(t: EditTarget) {
    const c = this.c!;
    const s = oc();
    const plan = editPlan(s, t, c.conv, geo(s.layout).columnIds);
    this.intent = null; this.intentKey = '';
    if (t.outcome === 'full' || t.outcome === 'bothFull' || t.outcome === 'dockFull' || t.outcome === 'organicFull') {
      this.setPreview(null, null);
      c.phase = 'nope'; c.landT = 0;
      c.refuse = { plan: t.outcome === 'full' ? plan : null };
      nope(this.dom.carrier);
      // The tag stays through the nope (it says why); the outlines and the blur go (no hole opened).
      editView.set({ carrying: false, nope: true, area: null, tray: null, hole: null });
      this.loop.kick();
      return;
    }
    const before = s.layout;
    if (plan) {
      s.setDragPreview(null);
      // Leaving Organic: Remove from Organic's semantics (remove.ts) without the trash: Undo's record, the layout.
      if (t.outcome === 'remove') s.setLastRemoved({ conv: c.conv, before });
      s.applyLayout(plan.layout, plan.members);
      this.commitParts(before, oc().layout, null);
      if (t.outcome === 'remove') this.toDrawer(EDIT.GREY_FACE);
    } else {
      this.setPreview(null, null);
      this.goHome();
    }
    this.endEdit();
    if (!c.tween) {
      c.xv = 1; c.startOn = this.overlaps(this.drawnRect(), this.rowRects()); c.onLive = false;
      c.hold = this.wayCrosses() || (c.destBar && c.startOn.size > 0);
    }
    this.loop.kick();
  }

  /** After the nope: into the Dock (committed now, so the Dock makes room while it flies) or back to the drawer. */
  private afterNope() {
    const c = this.c!;
    const plan = c.refuse?.plan ?? null;
    c.refuse = undefined;
    this.endEdit();
    if (plan) {
      const s = oc(), before = s.layout;
      s.applyLayout(plan.layout, plan.members);
      this.commitParts(before, oc().layout, null);
      this.flyFromHere();
    } else this.goHome();
  }

  /** Back where it came from: its part, or its drawer row (timed, as the board's refused drop). */
  private goHome() {
    const c = this.c!;
    if (c.src === 'drawer') { this.toDrawer(c.homeFace ?? 1); return; }
    c.phase = 'back';
    c.destPart = c.srcPart;
    c.destBar = c.bar;
    c.landT = 0;
  }

  private planOf(i: Intent): OrganicLayout | null {
    const c = this.c;
    if (!c || !i) return null;
    const l = oc().layout;
    switch (i.kind) {
      case 'edit': return editPlan(oc(), i.t, c.conv, geo(l).columnIds)?.layout ?? null;
      case 'swap': return plans.swapSeats(l, c.conv, i.t);
      case 'split': return i.index === undefined ? plans.splitWith(l, i.recv, c.conv) : plans.graft(l, c.conv, i.index);
      case 'dock': return plans.moveToDock(l, c.conv, i.index);
      case 'reorder': return plans.moveColumn(l, c.conv, i.index);
      default: return null;
    }
  }

  /** Which of the carried conversation's parts a rehearsal keeps out of sight at its destination (the carrier stands
   *  for them and the landing line marks the place). A swap: its planet where it lands; the rest of it (a column, a bar)
   *  is rehearsed in sight, as everything else. */
  private previewParts(i: Intent, next: OrganicLayout | null): Part[] {
    if (!i) return [];
    if (i.kind === 'edit') return editPreviewParts(i.t);
    if (i.kind === 'split') return ['header-orb', 'bar'];
    if (i.kind === 'dock') return ['dock-orb'];
    if (i.kind === 'reorder') return ['bar'];
    if (i.kind === 'swap' && next) return next.columns.includes(this.c!.conv) ? ['header-orb'] : ['dock-orb'];
    return [];
  }

  private setPreview(next: OrganicLayout | null, i: Intent) {
    const s = oc();
    const c = this.c!;
    const want = next ? this.previewParts(i, next).map(p => `${c.conv}|${p}`) : [];
    // A drawer row's carrier holds no part of its own (S3001-06): whatever its rehearsal took is let go.
    for (const k of this.previewKeys) {
      if (want.includes(k)) continue;
      const [cv, pt] = k.split('|');
      if (`${cv}|${pt}` !== `${c.conv}|${c.srcPart}` || c.src === 'drawer') release(OWNER, cv, pt as Part);
    }
    for (const k of want) { const [cv, pt] = k.split('|'); take(OWNER, cv, pt as Part); }
    this.previewKeys = want;
    if (!plans.sameLayout(s.dragPreview, next)) s.setDragPreview(next);
  }

  // ---------- Drop ----------
  private drop(cancel: boolean) {
    const c = this.c;
    if (!c || c.phase !== 'carry') return;
    const s = oc();
    this.swallowUntil = performance.now() + 400;
    if (this.dom.shield) this.dom.shield.style.pointerEvents = 'none';
    s.setDragging(false);
    const v = viewport();
    const outside = this.px < 0 || this.py < 0 || this.px > v.w || this.py > v.h;

    if (!cancel && !outside && c.armed) { this.sink(); return; }

    let i: Intent = null;
    if (c.edit) {
      // S3001-06: an editing carry drops on its editing target (or, in Focused / Split, on the controller's own).
      const hit = cancel || outside ? null : this.editIntent();
      if (hit?.kind === 'edit') { this.dropEdit(hit.t); return; }
      this.endEdit();
      if (c.src === 'drawer') {
        // A drawer row has no other targets: back into its row.
        this.setPreview(null, null);
        this.intent = null; this.intentKey = '';
        this.goHome();
        this.loop.kick();
        return;
      }
      // Focused / Split outside the editing zones: the controller's own rule (below) for its own targets.
      const rested = this.intent?.kind === 'edit' ? null : this.intent;
      const split = (target: Intent) => target?.kind === 'split' || target?.kind === 'noSplit';
      i = cancel || outside ? null : split(rested) || split(hit) || s.layout.arrangement === 'split' ? hit : rested ?? hit;
    } else if (!cancel && !outside) {
      const hit = this.hitIntent();
      const split = (target: Intent) => target?.kind === 'split' || target?.kind === 'noSplit';
      i = split(this.intent) || split(hit) || s.layout.arrangement === 'split' ? hit : this.intent;
    }
    if (i?.kind === 'noSplit') refuseSplit(i.recv);
    const next = this.planOf(i);
    const before = s.layout;
    // The rehearsal ends; floats go home unless they are the swap's target.
    if (next) {
      s.setDragPreview(null);
      const leaves = i?.kind === 'dock' && before.arrangement === 'auto' && before.columns.includes(c.conv)
        && s.autoMembers !== null;
      s.applyLayout(next, leaves ? editedMembers(s, next, m => m.filter(x => x !== c.conv)) : undefined);
      this.commitParts(before, oc().layout, i);
    } else {
      this.setPreview(null, null);
      this.goHome();
    }
    this.intent = null; this.intentKey = '';
    for (const f of this.floats.values()) if (f.st === 'float' && !(next && i?.kind === 'swap' && i.t === f.conv)) f.st = 'unfloat';
    c.xv = 1; c.startOn = this.overlaps(this.drawnRect(), this.rowRects()); c.onLive = false;
    // commitParts has set it landing, or it goes home: either way it flies now. It goes out of sight where it was
    // dropped first when its way crosses another input or planet, and when it is a bar dropped on top of another input:
    // it opens wider than it moves, so any way into its slot would spread it over that input (R-land, quick reorder).
    c.hold = this.wayCrosses() || (c.destBar && c.startOn.size > 0);
    this.loop.kick();
  }

  /** Other inputs than `conv`'s, where they are now (L1's live bars). */
  private barRects(conv: ConvId): { id: string; r: Rect }[] {
    const s = oc();
    const ids = new Set([...s.layout.columns, ...(s.dragPreview?.columns ?? [])]);
    const out: { id: string; r: Rect }[] = [];
    for (const id of ids) {
      if (id === conv) continue;
      const b = liveRect(id, 'bar');
      if (b) out.push({ id: `bar:${id}`, r: b });
    }
    return out;
  }

  /** Other inputs (L1's live bars) and Dock planets (L2's live circles), where they are now. */
  private rowRects(): { id: string; r: Rect }[] {
    const c = this.c!;
    const out: { id: string; r: Rect }[] = [];
    for (const col of geo(oc().layout).columns) {
      if (col.id === c.conv) continue;
      const b = liveRect(col.id, 'bar');
      if (b) out.push({ id: `bar:${col.id}`, r: b });
    }
    for (const [id, o] of dockLive.orbs) if (id !== c.conv) out.push({ id: `orb:${id}`, r: { x: o.cx - o.d / 2, y: o.cy - o.d / 2, w: o.d, h: o.d } });
    return out;
  }

  /** Debug: what the carrier's way crossed last (l4.drag snapshot). */
  private crossWhy = '';

  /** Where the carrier flies now (see barDest for a bar). */
  private destOf(g: ReturnType<typeof geo>): Rect | null {
    const c = this.c!;
    if (!c.destPart) return c.home?.() ?? null;
    return c.destBar ? this.barDest(g, c.conv) : partRect(g, c.conv, c.destPart);
  }

  /** A bar landing or going home: its slot in the committed layout while its column is still on the way there (a
   *  quick drop, before the rehearsal has moved it: the live bar, hidden meanwhile, is still at its old place, and
   *  flying to it went the wrong way first, L1-12 dragQuick), then the live bar itself, so it hands off exactly. */
  private barDest(g: ReturnType<typeof geo>, conv: ConvId): Rect | null {
    const c = this.c!;
    const live = liveRect(conv, 'bar'), rest = restBar(g, conv);
    if (!live || !rest || c.onLive) return live ?? rest;
    const off = centreOff(live, rest);
    // Once there it stays with the live bar (a slot that changes later, e.g. a Tide opening beside it, is followed
    // as the live bar follows it, not jumped to).
    if (off <= K.SLOT_NEAR) c.onLive = true;
    return c.onLive ? live : rest;
  }

  /** Whether the carrier, from where it is to its destination, passes over another input or planet it did not start
   *  on: its drawn rect now, then its round self at 16 points of the straight way (a bar opens inside its own slot).
   *  The other inputs count where they are and where the committed layout puts them (they may be moving too). */
  private wayCrosses(): boolean {
    const c = this.c!;
    const g = geo(oc().layout);
    const dest = this.destOf(g);
    const others = this.rowRects();
    for (const col of g.columns) {
      if (col.id === c.conv) continue;
      const b = restBar(g, col.id);
      if (b) others.push({ id: `bar:${col.id}`, r: b });
    }
    const hit = (r: Rect) => {
      const k = [...this.overlaps(r, others)].filter(([id, x]) => x > (c.startOn?.get(id) ?? 0) + 2).map(([id]) => id);
      if (k.length) this.crossWhy = k.join(',');
      return k.length > 0;
    };
    this.crossWhy = '';
    if (hit(this.drawnRect())) return true;
    if (!dest) return false;
    // A bar opens into its slot: not while other inputs still stand in it (a quick drop, before they made way).
    if (c.destBar && hit(dest)) return true;
    const d = Math.min(c.w.x, c.h.x), tx = dest.x + dest.w / 2, ty = dest.y + dest.h / 2;
    for (let k = 1; k <= 16; k++) {
      const t = k / 16, x = lerp(c.x.x, tx, t), y = lerp(c.y.x, ty, t);
      if (hit({ x: x - d / 2, y: y - d / 2, w: d, h: d })) return true;
    }
    return false;
  }

  /** The carrier's rect as drawn (writeCarrier's edges). */
  private drawnRect(): Rect {
    const c = this.c!;
    let L = c.x.x - c.w.x / 2, R = c.x.x + c.w.x / 2;
    if (c.slot && (c.phase === 'land' || c.phase === 'back')) {
      const m = K.LIFT_D / 2, sl = c.slot;
      R = Math.min(R, Math.max(sl.x + sl.w, c.x.x + m));
      L = Math.max(L, Math.min(sl.x, c.x.x - m));
    }
    return { x: L, y: c.y.x - c.h.x / 2, w: Math.max(0, R - L), h: c.h.x };
  }

  /** Which of `others` the rect is over by more than a sliver, and by how much across (px; the largest per id). */
  private overlaps(r: Rect, others: { id: string; r: Rect }[]): Map<string, number> {
    const out = new Map<string, number>();
    for (const o of others) {
      const b = o.r;
      const ox = Math.min(r.x + r.w, b.x + b.w) - Math.max(r.x, b.x), oy = Math.min(r.y + r.h, b.y + b.h) - Math.max(r.y, b.y);
      if (ox > 2 && oy > 2) out.set(o.id, Math.max(out.get(o.id) ?? 0, ox));
    }
    return out;
  }

  /** After a commit: the carried and the swapped conversations land in their new parts; everything else shows. */
  private commitParts(_before: OrganicLayout, after: OrganicLayout, i: Intent) {
    const c = this.c!;
    const partIn = (l: OrganicLayout, id: ConvId, bar: boolean): Part | null =>
      l.columns.includes(id) ? (bar ? 'bar' : 'header-orb') : l.dock.includes(id) ? 'dock-orb' : null;
    const landsAsBar = c.bar && i?.kind === 'reorder';
    const dest = partIn(after, c.conv, landsAsBar);
    // The part it leaves stays taken until it has landed (handOff releases it): L1's leaving column (or L2's closing Dock
    // seat) still draws it for a while, and showed it again under the landing copy (U09 r3: C's planet twice in sight
    // for ~13 frames after a swap).
    for (const p of ['dock-orb', 'header-orb', 'bar'] as Part[]) if (p !== dest && p !== c.srcPart) release(OWNER, c.conv, p);
    if (dest) take(OWNER, c.conv, dest);
    this.previewKeys = [];
    c.phase = 'land'; c.destPart = dest; c.destBar = landsAsBar; c.landT = 0; c.recopy = landsAsBar;
    if (i?.kind === 'swap') {
      const f = this.floats.get(i.t);
      const tDest = partIn(after, i.t, false);
      if (f && tDest) {
        for (const p of PLANET_PARTS) if (p !== tDest && p !== f.home) release(OWNER, i.t, p);
        take(OWNER, i.t, tDest);
        f.st = 'land'; f.dest = tDest; f.landT = 0;
      }
    }
  }

  // ---------- Trash ----------
  private trashPos() {
    const g = geo(oc().layout);
    const last = g.dockOrbs[g.dockOrbs.length - 1];
    return { x: last ? last.cx : g.viewport.w - 40, y: g.ll.cy - K.TRASH_ABOVE };
  }

  private pinTrash(x: number, y: number) {
    const { w, h } = viewport();
    this.T.anchor = { right: w - x, bottom: h - y };
  }

  private sink() {
    const c = this.c!;
    const s = oc();
    const before = s.layout;
    const next = plans.removeFromOrganic(before, c.conv);
    if (!next) { c.phase = 'back'; c.destPart = c.srcPart; c.destBar = c.bar; this.loop.kick(); return; }
    this.setPreview(null, null);
    this.pinTrash(this.T.cx, this.T.cy);
    this.T.x.set(this.T.cx);
    s.setLastRemoved({ conv: c.conv, before });
    s.applyLayout(next);
    for (const p of ['dock-orb', 'header-orb', 'bar'] as Part[]) if (p !== c.srcPart) release(OWNER, c.conv, p);
    c.phase = 'sink';
    this.sinkConv = c.conv;
    this.intent = null;
    for (const f of this.floats.values()) if (f.st === 'float') f.st = 'unfloat';
    this.loop.kick();
  }

  /**
   * Remove from Organic without a drag (L2's menu): exactly what a drop into the trash does. The conversation's planet
   * lifts from where it is, flies to the trash (which comes out for it), sinks, and the first-time tip or the Undo
   * island follows. The layout changes when the planet lifts, as on a drop. False when it cannot leave (the last
   * column stays) or something is being carried.
   */
  remove(conv: ConvId): boolean {
    const s = oc();
    if (s.editingDraft) return false;
    // One still on its way into the trash: it is swallowed now, so a second Remove right after it is not lost.
    if (this.c && (this.c.phase === 'toss' || this.c.phase === 'sink')) this.absorbed();
    if (this.c || this.press) return false;
    const before = s.layout;
    const next = plans.removeFromOrganic(before, conv);
    if (!next) return false;
    const g = geo(before);
    const srcPart: Part | null = g.columnIds.includes(conv) ? 'header-orb' : g.dockOrbs.some(o => o.id === conv) ? 'dock-orb' : null;
    const r = srcPart ? partRect(g, conv, srcPart) : null;
    if (s.overlay.kind !== 'none') s.closeOverlay();
    this.dismissPrompt();
    this.T.anchor = null;
    s.setLastRemoved({ conv, before });
    if (!srcPart || !r) {
      // Not on screen (a column the window had no room for): it leaves at once and says so.
      const at = this.trashPos();
      this.pinTrash(at.x, at.y);
      s.applyLayout(next);
      this.announceRemoved(conv);
      return true;
    }
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    this.c = {
      conv, src: srcPart === 'header-orb' ? 'header' : 'dock', srcPart, bar: false,
      x: new Spr(cx), y: new Spr(cy), w: new Spr(r.w), h: new Spr(r.h), gx: new Spr(0), gy: new Spr(0),
      face: 1, words: 0, t: 0, phase: 'toss', destPart: null, destBar: false, landT: 0, copy: null, recopy: false,
      free: true, armed: true, sinkBlur: 0,
    };
    // Atomic lift, as a drag's: the carrier's planet is drawn in the same task its part is hidden.
    this.setScene({ carrier: conv }, true);
    this.mountCopy();
    this.writeCarrier();
    show(this.dom.carrier, true);
    take(OWNER, conv, srcPart);
    s.applyLayout(next);
    this.sinkConv = conv;
    this.loop.kick();
    return true;
  }

  private absorbed() {
    const c = this.c!;
    this.T.sw.v += K.SWALLOW_V;
    // Its part no longer exists; let go so an Undo starts clean.
    for (const p of ['dock-orb', 'header-orb', 'bar'] as Part[]) release(OWNER, c.conv, p);
    this.endCarrier();
    this.sinkConv = null;
    this.announceRemoved(c.conv);
  }

  private announceRemoved(conv: ConvId) {
    const s = oc();
    const title = titleText(s.conversations[conv]?.title ?? '');
    if (s.trashTipSeen) {
      // Measured in the language it is said in now (DragLayer says the same words: removedText).
      const text = removedText(title);
      this.setScene({ removed: { title, how: 'toast' } }, true);
      const el = this.dom.toast;
      measureCtx ??= document.createElement('canvas').getContext('2d');
      if (measureCtx && el) measureCtx.font = getComputedStyle(el).font;
      const textWidth = measureCtx?.measureText(text).width ?? text.length * 7;
      this.I.span = clamp(Math.ceil(textWidth) + ISLAND.controlsWidth, ISLAND.minWidth, ISLAND.maxWidth);
      this.I.on = true;
      this.I.age = 0;
    } else {
      this.setScene({ removed: { title, how: 'bubble' } }, true);
      this.B.on = true;
      this.B.tm = 0;
    }
    this.undoWindow = { remaining: s.trashTipSeen ? K.UNDO_T : K.BUB_SHOW, last: performance.now(), hovered: false, focused: false, timer: 0 };
    this.advanceUndoWindow();
    this.loop.kick();
  }

  private dismissPrompt() {
    if (!this.B.on && !this.I.on) return;
    clearTimeout(this.undoWindow.timer);
    if (this.B.on) { this.B.on = false; this.B.tm = 0; }
    if (this.I.on) { this.I.on = false; this.I.age = 0; }
    oc().setLastRemoved(null);
    this.loop.kick();
  }

  private advanceUndoWindow(hovered = this.undoWindow.hovered, focused = this.undoWindow.focused) {
    if (!this.B.on && !this.I.on) return;
    const clock = this.undoWindow, now = performance.now();
    if (!clock.hovered && !clock.focused) clock.remaining -= (now - clock.last) / 1000;
    clock.last = now;
    clock.hovered = hovered;
    clock.focused = focused;
    clearTimeout(clock.timer);
    if (clock.remaining <= 0) this.dismissPrompt();
    else if (!hovered && !focused) clock.timer = window.setTimeout(() => this.advanceUndoWindow(), clock.remaining * 1000);
  }

  promptHover(on: boolean) { this.advanceUndoWindow(on); }
  promptFocus(on: boolean) { this.advanceUndoWindow(this.undoWindow.hovered, on); }

  /** Don't show again: keep the preference and close the first-use tip. */
  dismissForever() {
    if (!this.B.on) return;
    oc().setTrashTipSeen(true);
    try { localStorage.setItem(TRASH_EDUCATION_KEY, '1'); } catch { /* Keep the in-memory preference. */ }
    this.dismissPrompt();
  }

  /** Undo the last removal: the planet comes back out of the trash and lands in its seat. */
  undo() {
    if (oc().editingDraft) return;
    this.advanceUndoWindow();
    if (this.c || (!this.B.on && !this.I.on)) return;
    const s = oc();
    const rec = s.lastRemoved;
    const after = rec && s.conversations[rec.conv] ? plans.restoreRemoved(s.layout, rec.before, rec.conv) : null;
    this.dismissPrompt();
    if (!rec || !after) return;
    const dest: Part = after.columns.includes(rec.conv) ? 'header-orb' : 'dock-orb';
    const { cx: x, cy: y } = this.T;
    take(OWNER, rec.conv, dest);
    this.c = {
      conv: rec.conv, src: dest === 'header-orb' ? 'header' : 'dock', srcPart: dest, bar: false,
      x: new Spr(x), y: new Spr(y), w: new Spr(K.EMERGE_D), h: new Spr(K.EMERGE_D), gx: new Spr(0), gy: new Spr(0),
      face: 0, words: 0, t: 0, phase: 'emerge', destPart: dest, destBar: false, landT: 0, copy: null, recopy: false,
      free: true, armed: false, sinkBlur: 0, emergence: { x, y, face: new Spr(0) },
    };
    this.setScene({ carrier: rec.conv }, true);
    this.mountCopy();
    this.writeCarrier();
    show(this.dom.carrier, true);
    s.applyLayout(after);
    this.loop.kick();
  }

  // ---------- Frame ----------
  private tick(dt: number): boolean {
    let m = false;
    if (this.c && this.tickCarrier(dt)) m = true;
    if (this.tickFloats(dt)) m = true;
    if (this.tickIndicator(dt)) m = true;
    if (this.tickTrash(dt)) m = true;
    dockLive.placeTip?.();
    // L2 (batch 15, C-L4-5): a Dock Constellation plate stays back while the trash or its tip is out.
    noteDockYield({ trashOut: this.trashOut() });
    return m || !!this.c;
  }

  private tickCarrier(dt: number): boolean {
    const c = this.c!;
    c.t += dt;
    const s = oc();
    this.noK = phase(this.noK, c.phase === 'carry' && this.intent?.kind === 'noSplit' ? 1 : 0, dt, K.NO_IN, K.NO_OUT);
    if (c.phase === 'carry') {
      const rowCy = geo(s.layout).ll.cy;
      if (c.bar && !c.free && Math.abs(this.py - rowCy) > K.BAND) c.free = true;
      // Trash arming (only once the planet has left the Dock row).
      // Armed within ARM_R of the trash's rest point, not before the planet is ARM_BAND above the Dock row's centre.
      // An editing carry has the drawer for leaving Organic, not the trash (S3001-06).
      const can = !c.edit && plans.canRemove(s.layout, c.conv);
      if (can) {
        const tp = this.trashPos();
        const cx = this.px - c.gx.x, cy = this.py - c.gy.x;
        const dist = Math.hypot(cx - tp.x, cy - tp.y);
        if (c.armed) { if (dist > K.ARM_OUT) c.armed = false; }
        else if (dist < K.ARM_R && cy < rowCy - K.ARM_BAND) c.armed = true;
      } else c.armed = false;
      // Intent and rehearsal.
      const i = c.edit ? this.editIntent() : this.hitIntent();
      const key = i ? JSON.stringify(i) : '';
      if (key !== this.intentKey) { this.intentKey = key; this.intent = i; this.dwell = 0; } else this.dwell += dt;
      // Telegraphing (R13): after a short rest on the target the would-be layout is rehearsed, a swap as well.
      const needsDwell = i?.kind === 'split' || i?.kind === 'dock' || i?.kind === 'swap' || i?.kind === 'edit';
      // A swap rehearses a whole column's change: it waits a little longer (PV_SWAP), so sweeping across columns on the
      // way to a target does not flip each one in turn (the line answers at once all the same).
      const rest = i?.kind === 'swap' ? K.PV_SWAP : K.PV_DWELL;
      const pv = i && (i.kind === 'split' || i.kind === 'dock' || i.kind === 'reorder' || i.kind === 'swap'
        || (i.kind === 'edit' && rehearsed(i.t))) && (!needsDwell || this.dwell >= rest) ? this.planOf(i) : null;
      this.setPreview(pv, pv ? i : null);
      if (c.edit) this.writeEdit(i);
      // Floats: the swap target floats to the carried planet's seat; others float home.
      this.updateFloats(i?.kind === 'swap' ? i.t : null);
      // Lean toward the seat it would take.
      let tx = 0, ty = 0;
      if (i?.kind === 'swap') {
        const st = seatIn(geo(s.layout), i.t);
        if (st) {
          const dx = st.cx - this.px, dy = st.cy - this.py, L = Math.hypot(dx, dy);
          const k = L > 0.01 ? Math.min(L * K.SW_PULL, K.SW_PULL_MAX) / L : 0;
          tx = dx * k; ty = dy * k;
        }
      }
      this.pull.x.step(tx, dt, K.HOV); this.pull.y.step(ty, dt, K.HOV);
      // Where the carrier goes.
      if (c.bar) { c.gx.step(0, dt, K.SHAPE); c.gy.step(0, dt, K.SHAPE); }
      else if (c.centerGrab) { c.gx.step(0, dt, K.DRAG); c.gy.step(0, dt, K.DRAG); }
      let x = this.px - c.gx.x + this.pull.x.x, y = this.py - c.gy.x + this.pull.y.x;
      if (c.bar && !c.free) y = lerp(rowCy, y, 0.35);
      const a = clamp(this.T.arm.x, 0, 1);
      x = lerp(x, this.T.cx, a * K.MAGNET); y = lerp(y, this.T.cy, a * K.MAGNET);
      c.x.step(x, dt, K.DRAG); c.y.step(y, dt, K.DRAG);
      const D = c.armed ? K.ARM_D : K.LIFT_D;
      if (c.bar) {
        // The bar's words (clipped by the closing shape) fade as it nears round, and the planet comes in while they
        // are still there: a crossfade, never a frame of empty glass (explore: ~50-70 ms of bare carrier glass).
        if (c.t >= K.SHAPE_AT) { c.w.step(D, dt, K.SHAPE); c.h.step(D, dt, K.SHAPE); }
        const byShape = clamp((c.w.x - D * K.FACE_ROUND) / (D * K.WORDS_SPAN), 0, 1);
        c.words = Math.min(c.words, Math.max(byShape, c.words - dt / K.WORDS_OUT));
        // No copy of the bar's words (it could not be taken): the planet comes in at once instead of a bare capsule.
        // The planet comes in once the closing shape nears the width below which it shows none of the words (they are
        // centred and clipped: A's bar has an empty middle between its field and its model, ~200 px, and showed ~40-90 ms
        // of bare glass between the two, r3 audit U30), and at 2.6 planets at the latest.
        const box = this.dom.carrierWords;
        if (c.glyphW === undefined && c.copy && box && box.getBoundingClientRect().width > 0) c.glyphW = glyphWindow(box, c.copy.node, c.copy.w);
        const faceAt = Math.max(D * K.FACE_START, (c.glyphW ?? 0) + D);
        if (c.w.x < faceAt || !c.copy) c.face = phase(c.face, 1, dt, K.FACE_IN, K.FACE_OUT);
      } else { c.w.step(D, dt, K.SIZE); c.h.step(D, dt, K.SIZE); }
      this.writeCarrier();
      return true;
    }

    if (c.phase === 'nope') {
      // S3001-06: shaking where it was dropped (nope() runs on the carrier), then a beat; then it flies on.
      c.landT += dt;
      c.w.step(K.LIFT_D, dt, K.SIZE); c.h.step(K.LIFT_D, dt, K.SIZE);
      this.writeCarrier();
      this.placeTag(c.x.x, c.y.x);
      if (c.landT >= EDIT.NOPE_HOLD) this.afterNope();
      return true;
    }

    if (c.phase === 'toss') {
      // To the trash's mouth at the carried size; it sinks once it is there (the trash comes out meanwhile).
      const D = K.LIFT_D;
      const a = c.x.step(this.T.cx, dt, K.LAND), b = c.y.step(this.T.cy, dt, K.LAND);
      c.w.step(D, dt, K.SIZE); c.h.step(D, dt, K.SIZE);
      this.writeCarrier();
      const near = Math.hypot(c.x.x - this.T.cx, c.y.x - this.T.cy) < K.TOSS_NEAR;
      if (near || (!a && !b) || c.t > K.TOSS_MAX) {
        this.pinTrash(this.T.cx, this.T.cy);
        this.T.x.set(this.T.cx);
        c.phase = 'sink'; c.t = 0;
      }
      return true;
    }

    if (c.phase === 'sink') {
      this.T.arm.step(1, dt, K.ARM);
      const a = c.x.step(this.T.cx, dt, K.SINK), b = c.y.step(this.T.cy, dt, K.SINK);
      c.w.step(0, dt, K.SINK_D); c.h.step(0, dt, K.SINK_D);
      c.sinkBlur = Math.min(1, c.sinkBlur + dt / 0.09);
      c.words = 0;
      this.writeCarrier();
      if (c.w.x < K.SINK_DONE) { this.absorbed(); return true; }
      return a || b || true;
    }

    // land / back / emerge: fly to the destination part's live rect (or its geometry seat; a bar: barDest).
    c.landT += dt;
    const g = geo(s.layout);
    const dest = this.destOf(g);
    if (!dest) { this.handOff(); return false; }
    if (c.emergence) return this.tickEmerge(c, c.emergence, dest, dt);
    if (c.tween) return this.tickTween(c, c.tween, dest, dt);
    // Out of sight while its way passes over another input or a Dock planet (not what the pointer left it on).
    if (c.startOn && (c.phase === 'land' || c.phase === 'back')) {
      // The drop's allowance only shrinks: gone once it has left that input or planet.
      const on = this.overlaps(this.drawnRect(), this.rowRects());
      for (const [k, v] of [...c.startOn]) {
        const now = on.get(k);
        if (now === undefined) c.startOn.delete(k); else c.startOn.set(k, Math.min(v, now));
      }
      // Held: gone first, whatever its way does meanwhile, then it sets off (out of sight until its way is clear).
      // The fade-out never waits on the way: when it did, a way that cleared before it was gone held it there for good,
      // its part taken and its copy left over (R-land, a quick reorder drop).
      c.xv = phase(c.xv ?? 1, c.hold || this.wayCrosses() ? 0 : 1, dt, K.X_IN, K.X_OUT);
      if (c.hold) {
        if (c.xv > 0.02 && c.landT <= K.LAND_MAX) { this.writeCarrier(); return true; }
        c.hold = false;
      }
    }
    const tune = c.destBar ? K.LAND_BAR : c.phase === 'back' ? K.BACK : K.LAND;
    c.slot = c.destBar ? dest : null;
    let moving = false;
    if (c.x.step(dest.x + dest.w / 2, dt, tune)) moving = true;
    if (c.y.step(dest.y + dest.h / 2, dt, tune)) moving = true;
    if (c.destBar) {
      // The copy shows the bar as laid out at its slot. It is taken (again) once the live bar, hidden meanwhile, rests
      // at another width than the copy's: after a quick drop L1 is still moving the column, so at first the bar is at
      // an in-between width (L1-12 dragQuick: a 520 px copy in a 426 px slot, cut off at both ends).
      const el = partEl(c.conv, 'bar');
      const lw = el ? el.getBoundingClientRect().width : 0;
      const stale = c.recopy || !c.copy || Math.abs(c.copy.w - lw) > 1;
      // At rest: L1's column has stopped (or the bar is at its slot's width), and not changing since last frame.
      const rest = barIn(g, c.conv);
      const settled = !liveColumn(c.conv)?.moving || (!!rest && Math.abs(lw - rest.w) <= 1);
      const rests = settled && Math.abs(lw - (c.liveW ?? -1)) < 0.5;
      // Late (it never came to rest), once only: its words must come in.
      if (el && lw > 0 && stale && c.landT > 0.02 && (rests || (c.landT > K.RECOPY_LATE && c.words <= 0))) {
        c.copy = copyOf(el); this.mountCopy(); c.recopy = false;
      }
      c.liveW = lw;
      const fits = !!c.copy && !c.recopy && Math.abs(c.copy.w - dest.w) <= 1;
      if (c.w.step(dest.w, dt, K.OPEN)) moving = true;
      if (c.h.step(dest.h, dt, K.OPEN)) moving = true;
      const open = clamp((c.w.x - K.LIFT_D) / Math.max(1, dest.w - K.LIFT_D), 0, 1);
      // Its words come in only as they will be at rest (a copy of another width would show cut off).
      if (open >= K.WORDS_AT && (fits || c.words > 0 || c.landT > K.RECOPY_LATE)) {
        c.words = phase(c.words, 1, dt, K.WORDS_IN, K.WORDS_OUT);
      }
      c.face = Math.min(c.face, 1 - c.words);
      if (c.words < 1 || c.face > 0) moving = true;
    } else {
      const d = Math.min(dest.w, dest.h);
      if (c.w.step(d, dt, K.SIZE)) moving = true;
      if (c.h.step(d, dt, K.SIZE)) moving = true;
      c.face = phase(c.face, 1, dt, K.FACE_IN, K.FACE_OUT);
      c.words = phase(c.words, 0, dt, K.WORDS_IN, K.WORDS_OUT);
      if (c.face < 1) moving = true;
    }
    this.writeCarrier();
    // A bar that is where its live bar is (within half a pixel, words in) hands off now, not when its springs' tails
    // have died out: the live bar may go on moving (a Tide opening beside it), and its copy would not follow it.
    if (c.destBar && moving && c.words >= 1 && c.face <= 0 && (c.xv ?? 1) >= 1 && c.copy
      && Math.abs(c.copy.w - dest.w) <= 1 && Math.abs(c.x.x - (dest.x + dest.w / 2)) < 0.5
      && Math.abs(c.y.x - (dest.y + dest.h / 2)) < 0.5 && Math.abs(c.w.x - dest.w) < 0.5 && Math.abs(c.h.x - dest.h) < 0.5) {
      moving = false;
    }
    // Never handed off while out of sight (its part would pop in at full): it comes back in first.
    if ((c.xv ?? 1) < 1 && c.landT <= K.LAND_MAX) moving = true;
    if (!moving || c.landT > K.LAND_MAX) { this.handOff(); return false; }
    return true;
  }

  /** S3001-06: the board's timed flight (.fly, 460 ms) to the live destination, so it lands where its owner draws
   *  it. */
  private tickTween(c: Carrier, tw: NonNullable<Carrier['tween']>, dest: Rect, dt: number): boolean {
    tw.t += dt;
    const q = clamp(tw.t / tw.dur, 0, 1), e = flyEase(q);
    const d = Math.min(dest.w, dest.h);
    c.x.set(lerp(tw.x0, dest.x + dest.w / 2, e)); c.y.set(lerp(tw.y0, dest.y + dest.h / 2, e));
    c.w.set(lerp(tw.d0, d, e)); c.h.set(lerp(tw.d0, d, e));
    c.face = lerp(tw.f0, c.destPart ? 1 : c.homeFace ?? 1, e);
    c.words = 0;
    this.writeCarrier();
    if (q >= 1) { this.handOff(); return false; }
    return true;
  }

  private tickEmerge(c: Carrier, origin: NonNullable<Carrier['emergence']>, dest: Rect, dt: number): boolean {
    // OrbTrashState: follow a cubic arc to the live destination, so it can move during the return.
    const q = clamp(c.landT / K.EMERGE_T, 0, 1);
    const p = emergeEase(q), m = 1 - p;
    const x = dest.x + dest.w / 2, y = dest.y + dest.h / 2;
    const dx = x - origin.x, dy = y - origin.y, chord = Math.hypot(dx, dy);
    const bow = Math.max(24, chord);
    const nx = chord ? dy / chord : 0, ny = chord ? -Math.abs(dx) / chord : -1;
    const along = 3 * m * p * (m * 0.10 + p * 0.58) + p ** 3;
    const lift = 3 * m * p * (m * 0.26 + p * 0.14) * bow;
    c.x.step(origin.x + dx * along + nx * lift, dt, K.DRAG);
    c.y.step(origin.y + dy * along + ny * lift, dt, K.DRAG);
    const d = Math.min(dest.w, dest.h);
    c.w.step(d, dt, K.SIZE); c.h.step(d, dt, K.SIZE);
    origin.face.step(1, dt, K.EMERGE_GLYPH);
    c.face = clamp(origin.face.x, 0, 1);
    this.writeCarrier();
    if ((q >= 1 && Math.hypot(c.x.x - x, c.y.x - y) < 1 && Math.abs(c.w.x - d) < 1) || c.landT > K.LAND_MAX) {
      this.handOff();
      return false;
    }
    return true;
  }

  /** The carrier has arrived: it disappears in the same task its part shows again. */
  private handOff() {
    const c = this.c;
    if (!c) return;
    if (c.destPart) release(OWNER, c.conv, c.destPart);
    release(OWNER, c.conv, c.srcPart);
    for (const p of ['dock-orb', 'header-orb', 'bar'] as Part[]) {
      // A part still waiting on a float or another flight keeps its other owner; ours goes.
      if (![...this.floats.values()].some(f => f.conv === c.conv)) release(OWNER, c.conv, p);
    }
    this.endCarrier();
  }

  private endCarrier() {
    this.noK = 0;
    if (this.c?.row) drawerRow(this.c.row)?.removeAttribute('data-carried');
    if (this.c?.edit) this.endEdit();
    setDraggedColumn(null);
    show(this.dom.carrier, false);
    this.dom.carrierWords?.replaceChildren();
    if (this.dom.carrier) applyMaterial(this.dom.carrier, null);
    this.c = null;
    this.setScene({ carrier: null });
  }

  private writeCarrier() {
    const c = this.c, el = this.dom.carrier;
    if (!c || !el) return;
    let L = c.x.x - c.w.x / 2, R = c.x.x + c.w.x / 2;
    // A bar opening toward its slot: its edges stay inside the slot once they reach it (it grows faster than it
    // travels, so its far edge would otherwise cross the next bar for a frame or two: U31 / U32 frames).
    if (c.slot && (c.phase === 'land' || c.phase === 'back')) {
      const m = K.LIFT_D / 2, sl = c.slot;
      R = Math.min(R, Math.max(sl.x + sl.w, c.x.x + m));
      L = Math.max(L, Math.min(sl.x, c.x.x - m));
    }
    const w = Math.max(0, R - L), h = c.h.x, r = Math.min(w, h) / 2;
    place(el, L, c.y.x - h / 2, w, h, r);
    const words = this.dom.carrierWords;
    if (words && c.copy) {
      // Content keeps its own size, centred on the carrier and clipped by it (rule 4). Landing or going home as a bar
      // it sits in its slot (the slot's live rect) and the opening carrier reveals it there: the copy is never laid out
      // over a neighbour, not even where the carrier clips it (L1-12: a 426 px copy centred on a carrier still at the
      // drop point lay over Dock planets D and E).
      const sl = c.slot && (c.phase === 'land' || c.phase === 'back') ? c.slot : null;
      const ox = sl ? sl.x + sl.w / 2 - L : w / 2, oy = sl ? sl.y + sl.h / 2 - (c.y.x - h / 2) : h / 2;
      words.style.transform = `translate(${(ox - c.copy.w / 2).toFixed(2)}px,${(oy - c.copy.h / 2).toFixed(2)}px)`;
      blurFade(words, sm(c.words), K.WORDS_BLUR);
    } else if (words) blurFade(words, 0, 0);
    const pl = this.dom.carrierPlanet;
    if (pl) {
      const d = Math.min(w, h);
      pl.style.transform = `translate(${(w / 2 - K.PLANET / 2).toFixed(2)}px,${(h / 2 - K.PLANET / 2).toFixed(2)}px) scale(${(d / K.PLANET).toFixed(4)})`;
      const no = sm(this.noK);
      const k = sm(c.face) * lerp(1, K.NO_DIM, no);
      pl.style.opacity = k.toFixed(3);
      const blur = c.phase === 'sink' ? c.sinkBlur * 6 : 0;
      const f = [blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : '', no > 0.01 ? `saturate(${lerp(1, 0.35, no).toFixed(3)})` : ''].filter(Boolean);
      pl.style.filter = f.length ? f.join(' ') : 'none';
    }
    // The bar's glass (when there is no copied material) only while it is not yet round.
    el.style.zIndex = c.edit ? EDIT.Z : c.phase === 'sink' ? '43' : '44';
    const xv = c.phase === 'land' || c.phase === 'back' ? sm(c.xv ?? 1) : 1;
    el.style.opacity = xv >= 0.999 ? '' : xv.toFixed(3);
  }

  // ---------- Floats (make way) ----------
  private updateFloats(target: ConvId | null) {
    const s = oc();
    const c = this.c!;
    if (target && !this.floats.has(target)) {
      const g = geo(s.layout);
      const home = seatIn(g, target);
      const seat = partSeat(g, c.conv, c.srcPart === 'bar' ? 'header-orb' : c.srcPart) ?? seatIn(g, c.conv);
      if (home && seat) {
        const from = partSeat(g, target, home.part) ?? home;
        const L = Math.hypot(seat.cx - from.cx, seat.cy - from.cy);
        const resp = lerp(K.FLOAT_R[0], K.FLOAT_R[1], clamp(L / K.FLOAT_FAR, 0, 1));
        this.floats.set(target, {
          conv: target, home: home.part, x: new Spr(from.cx), y: new Spr(from.cy), d: new Spr(from.d), tune: [resp, K.FLOAT_Z],
          st: 'float', dest: null, s: 0, t: 0, arrived: false, landT: 0,
        });
        this.setScene({ floats: [...this.floats.keys()] }, true);
        this.writeFloat(this.floats.get(target)!);
        take(OWNER, target, home.part);
      }
    } else if (target) {
      const f = this.floats.get(target)!;
      if (f.st === 'unfloat') { f.st = 'float'; f.arrived = false; }
    }
    for (const f of this.floats.values()) if (f.conv !== target && f.st === 'float') f.st = 'unfloat';
  }

  private tickFloats(dt: number): boolean {
    if (!this.floats.size) return false;
    const s = oc();
    const shownL = s.dragPreview ?? s.layout;
    const g = geo(shownL);
    let m = false;
    const done: ConvId[] = [];
    for (const f of this.floats.values()) {
      f.t += dt;
      // A planet going home goes to where its owner shows it now: a rehearsal or a commit can move its seat.
      if (f.st !== 'land') {
        const part: Part | null = shownL.columns.includes(f.conv) ? 'header-orb' : shownL.dock.includes(f.conv) ? 'dock-orb' : null;
        if (part && part !== f.home) { take(OWNER, f.conv, part); release(OWNER, f.conv, f.home); f.home = part; }
      }
      let to: Seat | null = null;
      if (f.st === 'float' && this.c) {
        const c = this.c;
        // Rehearsed (R13): to its own seat in the would-be layout (the carried one's old place); before that, to the
        // carried planet's seat.
        to = s.dragPreview ? partSeat(g, f.conv, f.home) ?? seatIn(g, f.conv)
          : partSeat(g, c.conv, c.srcPart === 'bar' ? 'header-orb' : c.srcPart) ?? seatIn(g, c.conv);
      } else if (f.st === 'unfloat' || (f.st === 'float' && !this.c)) to = partSeat(g, f.conv, f.home) ?? seatIn(g, f.conv);
      else if (f.st === 'land' && f.dest) { f.landT += dt; to = partSeat(g, f.conv, f.dest) ?? seatIn(g, f.conv); }
      if (!to) { done.push(f.conv); continue; }
      let moving = false;
      if (f.x.step(to.cx, dt, f.tune)) moving = true;
      if (f.y.step(to.cy, dt, f.tune)) moving = true;
      if (f.d.step(to.d, dt, K.SIZE)) moving = true;
      if (f.st === 'float' && this.c) {
        if (!f.arrived && Math.hypot(f.x.x - to.cx, f.y.x - to.cy) < K.FLOAT_NEAR) f.arrived = true;
        f.s = f.arrived ? Math.min(1, f.s + dt / K.J_IN) : f.s;
        moving = true; // it waits with the sway until the drop
      } else {
        f.s = Math.max(0, f.s - dt / K.J_OUT);
        if (f.s > 0) moving = true;
      }
      this.writeFloat(f);
      if (!moving || (f.st === 'land' && f.landT > K.LAND_MAX)) done.push(f.conv);
      else m = true;
    }
    if (done.length) {
      for (const id of done) {
        const f = this.floats.get(id);
        if (!f) continue;
        this.floats.delete(id);
        const el = this.dom.floats.get(id);
        show(el ?? null, false);
        // Hand back in the same task the copy hides.
        if (f.dest) release(OWNER, id, f.dest);
        release(OWNER, id, f.home);
      }
      this.setScene({ floats: [...this.floats.keys()] });
    }
    return m;
  }

  private writeFloat(f: Float) {
    const el = this.dom.floats.get(f.conv);
    if (!el) return;
    const d = f.d.x, s = sm(f.s);
    const ang = K.J_DEG * Math.sin(2 * Math.PI * K.J_HZ * f.t) * s;
    const lift = -K.J_Y * (1 - Math.cos(2 * Math.PI * K.J_HZ * K.J_BREATH * f.t)) / 2 * s;
    show(el, true);
    el.style.transform = `translate(${(f.x.x - K.PLANET / 2).toFixed(2)}px,${(f.y.x - K.PLANET / 2 + lift).toFixed(2)}px) rotate(${ang.toFixed(3)}deg) scale(${(d / K.PLANET).toFixed(4)})`;
  }

  // ---------- Indicator: where the carried conversation would land ----------
  // R13: the landing line (landing.ts) under the place a drop puts it, from the moment the target is armed (the layout
  // follows after PV_DWELL). Nowhere to go (or no room for Split): a dim line at its own place, where a drop takes it.
  // With barLanding off, a carried bar keeps DragMakeWay02's slot outline instead (U27-U29).
  /** `at`: where the outline stands; `vis`: 0..1 in sight (out of sight while another input stands in its place). */
  private sl = { k: 0, key: '', conv: '' as ConvId, recv: null as ConvId | null, at: null as Rect | null, vis: 0 };

  /** The landing line's place now, or null. */
  private landingTarget(): LandingTarget | null {
    const c = this.c;
    if (!c || c.phase !== 'carry') return null;
    if (c.bar && !barLanding.on) return null;
    if (c.armed) {
      if (!c.bar) return null;
      const { cx, cy } = this.T, d = K.TRASH_D;
      return { kind: 'orb', rect: { x: cx - d / 2, y: cy - d / 2, w: d, h: d }, key: 'bar:trash' };
    }
    const s = oc();
    const i = this.intent;
    const plan = i && i.kind !== 'noSplit' && i.kind !== 'trash' ? this.planOf(i) : null;
    // S3001-06: an editing target without a place to land (leaving Organic, cancel, nothing) shows its tag only.
    if (c.edit && i?.kind === 'edit' && !plan) return null;
    if (c.edit && !i) return null;
    if (i && plan) {
      const g = geo(plan);
      if (i.kind === 'split' || i.kind === 'reorder') {
        const r = restBar(g, c.conv) ?? partRect(g, c.conv, 'bar');
        if (r) return { kind: 'bar', rect: r, key: this.intentKey };
      } else {
        const part: Part | null = plan.columns.includes(c.conv) ? 'header-orb' : plan.dock.includes(c.conv) ? 'dock-orb' : null;
        const r = part ? partRect(g, c.conv, part) : null;
        if (!r && c.edit) return null;
        // A header seat: the ring round its planet, the line under its title capsule.
        if (r) {
          const header = part === 'header-orb';
          return { kind: 'orb', rect: r, under: header ? this.capsuleIn(g, c.conv) : undefined,
            inputSeat: c.bar && header ? restBar(g, c.conv) ?? undefined : undefined, key: this.intentKey };
        }
      }
    }
    // Back where it was: its own place in the committed layout (a bar in the row: its slot).
    const g = geo(s.layout);
    const home = c.srcPart === 'bar' ? restBar(g, c.conv) ?? partRect(g, c.conv, 'bar') : partRect(g, c.conv, c.srcPart);
    const under = c.srcPart === 'header-orb' ? this.capsuleIn(g, c.conv) : undefined;
    return home ? { kind: c.srcPart === 'bar' ? 'bar' : 'orb', rect: home, under, dim: true, key: `home|${c.conv}` } : null;
  }

  /** A header's title capsule in `g`: L1's live capsule once it stands there (its width is its words'), else the
   *  geometry's title box (the widest it gets). */
  private capsuleIn(g: OrganicGeometry, conv: ConvId): Rect | undefined {
    const t = titleIn(g, conv);
    if (!t) return undefined;
    const el = partEl(conv, 'title'), r = el?.getBoundingClientRect();
    if (r && r.width > 0 && Math.abs(r.x + r.width / 2 - (t.x + t.w / 2)) < 4 && Math.abs(r.y - t.y) < 4) return { x: r.x, y: r.y, w: r.width, h: r.height };
    return t;
  }

  private tickIndicator(dt: number): boolean {
    const c = this.c;
    const s = oc();
    const i = c && c.phase === 'carry' ? this.intent : null;
    const lt = this.landingTarget();
    if (lt) landing().set(lt, OWNER); else landing().release(OWNER);
    let wantSl: { conv: ConvId; recv: ConvId | null } | null = null;
    if (c && c.bar && !barLanding.on && c.phase === 'carry' && !c.armed) {
      if (i?.kind === 'split' && s.dragPreview) wantSl = { conv: c.conv, recv: i.recv };
      else if (i?.kind === 'reorder' || i?.kind === 'noSplit' || !i) wantSl = { conv: c.conv, recv: null };
    }
    let m = false;
    const S = this.sl;
    const sk = wantSl ? `${wantSl.conv}|${wantSl.recv ?? ''}` : '';
    if (sk && sk !== S.key) {
      if (S.k > 0 && S.key) { S.k = Math.max(0, S.k - dt / K.OUT); m = true; }
      else { S.key = sk; S.conv = wantSl!.conv; S.recv = wantSl!.recv; this.setScene({ slot: { conv: S.conv, recv: S.recv } }, true); }
    } else if (sk) { if (S.k < 1) { S.k = Math.min(1, S.k + dt / K.IN); m = true; } }
    else if (S.k > 0) { S.k = Math.max(0, S.k - dt / K.OUT); m = true; }
    else if (S.key) { S.key = ''; this.setScene({ slot: null }); }

    const g = geo(s.dragPreview ?? s.layout);
    const slot = this.dom.slot;
    if (S.key && slot) {
      // The rehearsed slot where it comes to rest (not the hidden live bar on its way there, which passes under the
      // other inputs: the outline slid through them). It shows only while no other input stands in it: when the
      // rehearsal moves it elsewhere it goes out where it was and comes in at the new place once that is clear.
      const want = restBar(g, S.conv) ?? partRect(g, S.conv, 'bar');
      let to: 0 | 1 = 0;
      if (want) {
        const at = S.at;
        const far = !!at && centreOff(at, want) > K.SLOT_NEAR;
        if (!at || !far || S.vis <= 0.001) S.at = want;
        const taken = [...this.overlaps(S.at!, this.barRects(S.conv)).values()].some(x => x > 2);
        to = far || taken ? 0 : 1;
      }
      const v0 = S.vis;
      S.vis = phase(S.vis, to, dt, K.X_IN, K.X_OUT);
      if (S.vis !== v0) m = true;
      const r = S.at;
      if (r) place(slot, r.x, r.y, r.w, r.h, r.h / 2);
      blurFade(slot, sm(S.k) * sm(S.vis), 0);
      blurFade(this.dom.slotWords, sm(S.k) * sm(S.vis), K.BLUR);
    } else { blurFade(slot, 0, 0); S.at = null; S.vis = 0; }
    return m || (S.k > 0 && !!c);
  }

  /** A parked trash stays parked when the window widens (it sat at the old width's park x, inside the new window, so
   *  trashOut() read it as out and every Tide stayed folded: explore seed 404 at 900 -> 1296). */
  private onResize = () => {
    const T = this.T, B = this.B;
    if (!T.init || this.c || this.sinkConv || B.on || B.w.x > 0.03 || this.I.on || this.I.width.x > 0) {
      this.loop.kick();
      return;
    }
    T.x.set(viewport().w + K.TRASH_OFF);
    T.hold = 0;
    this.loop.kick();
  };

  // ---------- Trash, education and Undo island ----------
  private tickTrash(dt: number): boolean {
    const T = this.T, B = this.B, I = this.I, c = this.c;
    const v = viewport();
    const pos = T.anchor ? { x: Math.max(K.TRASH_D / 2, v.w - T.anchor.right), y: Math.max(K.TRASH_D / 2, v.h - T.anchor.bottom) }
      : this.trashPos();
    const off = v.w + K.TRASH_OFF;
    if (!T.init) { T.x.set(off); T.init = true; }
    let m = this.tickIsland(dt);
    const carrying = !!c && c.phase === 'carry' && !c.edit && plans.canRemove(oc().layout, c.conv);
    const emerge = c?.phase === 'emerge';
    const busy = carrying || !!this.sinkConv || emerge || B.on || B.w.x > 0.03 || I.on || m;
    if (busy) T.hold = K.TRASH_HOLD; else if (T.hold > 0) { T.hold -= dt; m = true; }
    const stay = busy || T.hold > 0;
    const armed = (!!c && c.armed) || !!this.sinkConv
      || (emerge && c.landT < K.EMERGE_T && Math.hypot(c.x.x - T.cx, c.y.x - T.cy) < K.ARM_OUT * 1.5);
    if (T.x.step(stay ? pos.x : off, dt, stay ? K.TRASH_IN : K.TRASH_OUT)) m = true;
    if (T.arm.step(armed ? 1 : 0, dt, K.ARM)) m = true;
    if (T.lid.step(armed ? 1 : 0, dt, armed ? K.LID_OPEN : K.LID_SHUT)) m = true;
    if (T.sw.step(0, dt, K.SWALLOW)) m = true;
    // Lean toward the carried planet until the drop pins the can in place.
    if (c && !T.anchor) {
      const dx = c.x.x - T.x.x, dy = c.y.x - pos.y, length = Math.hypot(dx, dy);
      if (length > 0.01) { T.ux = dx / length; T.uy = dy / length; }
    }
    const a = T.anchor ? 0 : clamp(T.arm.x, 0, 1);
    T.cx = T.x.x + T.ux * K.LEAN * a; T.cy = pos.y + T.uy * K.LEAN * a;
    // Bubble shape: top first, then bottom, then width.
    const on = B.on; B.tm += dt;
    if (on || B.tm >= K.BUB_HOLD) {
      if (B.h.step(on ? 1 : 0, dt, on ? K.MORPH_H : K.MORPH_OUT)) m = true;
      if (!on || B.tm >= K.DELAY_B) { if (B.b.step(on ? 1 : 0, dt, on ? K.MORPH_B : K.MORPH_OUT)) m = true; } else m = true;
      if (!on || B.tm >= K.DELAY_W) { if (B.w.step(on ? 1 : 0, dt, on ? K.MORPH_W : K.MORPH_OUT)) m = true; } else m = true;
    } else m = true;
    this.writeTrash(pos.y);
    return m;
  }

  private tickIsland(dt: number): boolean {
    const I = this.I;
    if (!I.on && I.width.x === 0 && I.height.x === 0 && I.bud === 0 && I.title === 0 && I.undo === 0) return false;
    I.age += dt;
    if (I.on) {
      let moving = I.age < ISLAND.undoAt + ISLAND.partIn;
      if (I.age >= ISLAND.spreadAt) {
        if (I.width.step(1, dt, ISLAND.spreadW)) moving = true;
        if (I.height.step(1, dt, ISLAND.spreadH)) moving = true;
      }
      if (I.age >= ISLAND.riseAt && I.recoil.step(1, dt, ISLAND.recoil)) moving = true;
      I.bud = ISLAND.over * (budEase(clamp((I.age - ISLAND.budAt) / (ISLAND.drop - ISLAND.budAt), 0, 1)) - I.recoil.x);
      I.title = phase(I.title, I.age >= ISLAND.titleAt ? 1 : 0, dt, ISLAND.partIn, ISLAND.partOut);
      I.undo = phase(I.undo, I.age >= ISLAND.undoAt ? 1 : 0, dt, ISLAND.partIn, ISLAND.partOut);
      return moving || I.title < 1 || I.undo < 1;
    }
    const foldingW = I.age < ISLAND.closeW || I.width.step(0, dt, ISLAND.fold);
    const foldingH = I.age < ISLAND.closeH || I.height.step(0, dt, ISLAND.fold);
    I.bud *= 1 - clamp(dt / ISLAND.partOut, 0, 1);
    if (Math.abs(I.bud) < 0.05) I.bud = 0;
    I.title = phase(I.title, 0, dt, ISLAND.partIn, ISLAND.partOut);
    I.undo = phase(I.undo, 0, dt, ISLAND.partIn, ISLAND.partOut);
    if (!foldingW && !foldingH && !I.bud && !I.title && !I.undo) { I.recoil.set(0); return false; }
    return true;
  }

  private writeTrash(baseY: number) {
    const T = this.T, B = this.B, I = this.I, E = this.dom;
    const v = viewport();
    const shown = T.x.x < v.w + K.TRASH_OFF - 0.5;
    const D = K.TRASH_D + K.SWALLOW_D * T.sw.x;
    // The bud pushes out beside the original circle. The right edge stays at the drop while the island spreads
    // into the available space on the left, and the original glyph comes with the leading edge.
    const right = T.cx + D / 2;
    const available = Math.max(D, right - K.BUB_RIGHT);
    const span = Math.min(I.span, available);
    const width = Math.min(available, lerp(D, span, Math.max(0, I.width.x)) + Math.max(0, I.bud));
    const height = lerp(D, ISLAND.height, I.height.x);
    const left = right - width;
    const glyphX = lerp(T.cx, left + 20, sm(I.width.x));
    const centerY = T.cy + I.bud * 0.25;
    // Keep the shell hidden offscreen while trashOut() already makes the Dock yield to its entry.
    show(E.trash, shown && left < v.w); show(E.halo, shown);
    if (!shown) { show(E.bubble, false); show(E.bubbleWords, false); return; }
    const a = clamp(T.arm.x, 0, 1);
    place(E.trash, left, centerY - height / 2, width, height, height / 2);
    if (E.trashGlyph) E.trashGlyph.style.left = `${(glyphX - left - 11).toFixed(2)}px`;
    if (E.trashTint) E.trashTint.style.opacity = (a * K.TINT_ARM * (1 - sm(I.width.x))).toFixed(3);
    if (E.trashLid) E.trashLid.style.transform = `rotate(${Math.max(K.LID_MIN, K.LID_DEG * T.lid.x).toFixed(2)}deg)`;
    if (E.halo) {
      const enter = sm((v.w + K.TRASH_OFF - T.x.x) / K.TRASH_OFF);
      E.halo.style.opacity = (lerp(K.HALO_REST, K.HALO_ARM, a) * enter).toFixed(3);
      E.halo.style.transform = `translate(${(glyphX - 22).toFixed(2)}px,${(centerY - 22).toFixed(2)}px) scale(${lerp(1, K.HALO_S, a).toFixed(4)})`;
    }
    if (E.toast) {
      const interactive = I.on && I.undo >= 0.9 && width >= 112;
      const ink = sm(I.title) * sm((width - 74) / 38);
      E.toast.style.setProperty('--l4-undo-width', `${span.toFixed(2)}px`);
      blurFade(E.toast, ink, 0);
      blurFade(E.toastUndo, sm(I.undo), 4);
      E.toast.inert = !interactive;
      E.toast.style.pointerEvents = interactive ? 'auto' : 'none';
    }
    // Bubble: grows out of the trash (top first, then the bottom lifts off, then it widens) and shrinks back into it.
    const showB = B.on || B.h.x > 0.003 || B.b.x > 0.003 || B.w.x > 0.003;
    if (showB && E.bubble) {
      const s0 = K.BUB_S0, spread = clamp(B.w.x, 0, 1.02);
      const right = v.w - K.BUB_RIGHT, bottom = baseY - K.BUB_ABOVE;
      const width = lerp(s0, clamp(v.w - 2 * K.BUB_RIGHT, s0, K.BUB_W), spread);
      const x = lerp(T.cx + s0 / 2, right, spread) - width;
      const y = lerp(T.cy - s0 / 2, bottom - K.BUB_H, B.h.x);
      const height = Math.max(s0, lerp(T.cy + s0 / 2, bottom, B.b.x) - y);
      const radius = Math.min(lerp(s0 / 2, K.BUB_RAD, clamp(spread, 0, 1)), height / 2, width / 2);
      const tailAmount = sm((B.b.x - 0.6) / 0.4);
      // OrbTrashState: the tail grows with the bottom and stops 12 pt from the can.
      const tailHeight = Math.max(0, Math.min(K.TAIL_H * tailAmount - K.TAIL_IN, T.cy - D / 2 - K.TAIL_GAP - (y + height)));
      const tailX = clamp(T.cx - x, radius, width - radius);
      const tailHalf = Math.min(K.TAIL_W * tailAmount / 2, tailX - radius, width - radius - tailX);
      const h = tailHalf > 0.5 ? tailHeight : 0;
      const path = trashBubblePath(width, height, radius, tailX, tailHalf, h);
      place(E.bubble, x, y, width, height + h);
      E.bubble.style.clipPath = `path("${path}")`;
      E.bubbleEdge?.setAttribute('d', path);
      show(E.bubble, true);
      // Fit the complete text and controls to the live body. Opacity follows the same geometry on open and close.
      const ink = clamp((width - s0 - 7) / 62, 0, 1);
      if (E.bubbleWords) {
        const fit = Math.min(1, width / K.BUB_W, height / K.BUB_H);
        const inkX = x + (width - fit * K.BUB_W) / 2, inkY = y + (height - fit * K.BUB_H) / 2;
        E.bubbleWords.style.transform = `translate(${inkX.toFixed(2)}px,${inkY.toFixed(2)}px) scale(${fit.toFixed(4)})`;
        show(E.bubbleWords, ink > 0);
        E.bubbleWords.style.pointerEvents = B.on && fit > 0.8 ? 'auto' : 'none';
      }
      E.bubbleLines.forEach((el, i) => {
        const k = sm((ink - i * K.BC_STAG) / (1 - 2 * K.BC_STAG));
        blurFade(el, k, K.BC_BLUR);
        el.style.transform = `translateY(${((1 - k) * K.BC_RISE).toFixed(2)}px)`;
      });
    } else { show(E.bubble, false); show(E.bubbleWords, false); }
  }

  /** Everything back to rest at once (debug reset). */
  reset() {
    if (this.press) clearTimeout(this.press.timer);
    this.press = null;
    if (this.c) this.endCarrier();
    for (const id of [...this.floats.keys()]) show(this.dom.floats.get(id) ?? null, false);
    this.floats.clear();
    this.intent = null; this.intentKey = '';
    this.dismissPrompt();
    this.B.h.set(0); this.B.b.set(0); this.B.w.set(0);
    this.I.width.set(0); this.I.height.set(0); this.I.recoil.set(0);
    this.I.bud = 0; this.I.title = 0; this.I.undo = 0;
    this.sinkConv = null; this.T.anchor = null; this.T.hold = 0;
    this.T.x.set(viewport().w + K.TRASH_OFF);
    noteDockYield({ trashOut: false });
    this.sl.k = 0; this.sl.key = '';
    landing().release(OWNER);
    for (const el of [this.dom.trash, this.dom.halo, this.dom.bubble, this.dom.bubbleWords, this.dom.slot, this.dom.toast]) show(el, false);
    dockLive.placeTip?.();
    if (this.dom.shield) this.dom.shield.style.pointerEvents = 'none';
    releaseAll(OWNER);
    const s = oc();
    s.setDragPreview(null); s.setDragging(false);
    this.setScene({ carrier: null, floats: [], slot: null, removed: null });
    this.loop.kick();
  }

  /** The trash or its Undo surfaces are on screen (Tides fold away meanwhile, so nothing overlaps). */
  trashOut(): boolean {
    // Before the trash's first frame its x is still 0 (not yet put off-screen): it is not out. Without this guard a
    // fresh window, where nothing was ever pressed, counted the trash as out and folded every Tide (director 11-27).
    const shown = this.T.init && this.T.x.x < viewport().w + K.TRASH_OFF - 0.5;
    return shown || this.B.on || this.I.on || !!this.sinkConv;
  }

  /** Bar copies hold a rect: exposed for the stand-in check (rect of what the carrier draws now). */
  carrierRect(): Rect | null {
    return this.c ? this.drawnRect() : null;
  }
}

/** One outline for both the glass and its edge, including the join at the tail. */
function trashBubblePath(w: number, h: number, r: number, tip: number, half: number, depth: number): string {
  const n = (v: number) => v.toFixed(2);
  const tail = depth > 0.5
    ? `H ${n(tip + half)} Q ${n(tip + half * 0.5)} ${n(h)} ${n(tip + half * 0.23)} ${n(h + depth * 0.8)}
       Q ${n(tip)} ${n(h + depth * 1.2)} ${n(tip - half * 0.23)} ${n(h + depth * 0.8)}
       Q ${n(tip - half * 0.5)} ${n(h)} ${n(tip - half)} ${n(h)}`
    : '';
  return `M ${n(r)} 0 H ${n(w - r)} Q ${n(w)} 0 ${n(w)} ${n(r)}
    V ${n(h - r)} Q ${n(w)} ${n(h)} ${n(w - r)} ${n(h)} ${tail}
    H ${n(r)} Q 0 ${n(h)} 0 ${n(h - r)} V ${n(r)} Q 0 0 ${n(r)} 0 Z`.replace(/\s+/g, ' ');
}

/** How far apart two rects' centres are (px across plus px up and down). */
const centreOff = (a: Rect, b: Rect) => Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) + Math.abs(a.y + a.h / 2 - (b.y + b.h / 2));

/** The narrowest window centred on a copy (`root`, `w` wide, in `box`) that still shows a glyph: text nodes, and the value or
 *  placeholder of its fields (measured in their own font). 0 when a glyph sits on the centre. */
let measureCtx: CanvasRenderingContext2D | null = null;
function glyphWindow(box: HTMLElement, root: HTMLElement, w: number): number {
  const cx = box.getBoundingClientRect().x + w / 2;
  // Only what shows inside the copy (L1's bar keeps its other form, brief or full, in it invisible); the carrier and
  // its words box are still hidden when the copy is mounted, so they are not asked.
  const shows = (el: Element | null) => {
    let o = 1;
    for (let e = el; e && e !== root; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      o *= parseFloat(cs.opacity);
    }
    return o >= 0.25;
  };
  let best = Infinity;
  const take = (l: number, r: number) => { if (r - l >= 1) best = Math.min(best, l > cx ? l - cx : r < cx ? cx - r : 0); };
  const tw = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!n.nodeValue?.trim() || n.parentElement?.closest('textarea') || !shows(n.parentElement)) continue;
    const g = document.createRange(); g.selectNodeContents(n);
    for (const q of g.getClientRects()) take(q.left, q.right);
  }
  for (const f of box.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input')) {
    const text = f.value || f.placeholder;
    if (!text || !shows(f)) continue;
    const cs = getComputedStyle(f), r = f.getBoundingClientRect();
    measureCtx ??= document.createElement('canvas').getContext('2d');
    if (!measureCtx) continue;
    measureCtx.font = cs.font;
    const l = r.x + parseFloat(cs.paddingLeft || '0') + parseFloat(cs.borderLeftWidth || '0');
    take(l, Math.min(r.right, l + measureCtx.measureText(text.split(/\r?\n/)[0]).width));
  }
  return Number.isFinite(best) ? 2 * best : 0;
}

/** A bar's slot where its column comes to rest in `g`: across from the geometry, up and down from the live bar (the
 *  row rises above the Dock's own height while the trash or a Tide is out, and only the live bars know by how much). */
function restBar(g: OrganicGeometry, conv: ConvId): Rect | null {
  const rest = barIn(g, conv);
  if (!rest) return null;
  const live = liveRect(conv, 'bar');
  return live ? { x: rest.x, w: rest.w, y: live.y, h: live.h } : rest;
}
