// Drawer r3 (sprint 26120102, 9th): the seam between the three Drawer lanes. Spec: the merged board
// design/sprint-26120102/project/Drawer.dc.html (#artboard-Drawer) and HANDOFF-drawer-merged.md; lane ownership in
// design/sprint-26120102/BRIEF-D4-S0102.md.
//   D4a (lane S0102-07): the action button's gestures, the floating Drawer (cards, header A, grooves, triangles, arc
//        leads, trash, the well's snap), the header card in both poses (A floating, B editing) with the red Leave pill
//        and the search box, the list (rows, labels, folders, sticky folder titles) in both modes, the Drawer's theme
//        tokens (--dr-*).
//   D4b (lane S0102-D4b): the journey from the drop into the well to editing and back: the well's art, the fall, the
//        thud, shards, grid, the three blur layers, the wormhole ("squeeze"), the sun, the streamer, save, can't-save,
//        escape, discard, Esc, leaving. It owns the journey state below and the button's pose while editing.
//   D4c (lane S0102-D4c): the editing layout: stage scaling and the window's minimum size, the tips band, the orbit
//        band (planets, name tags, locks, short names), the Kuiper belt, the starfield, Voyager 1, can't-save orbits.
// Only constants every lane needs live here; everything else is ported from the board by the lane that owns it.
// Nothing here animates or schedules anything.
import { useSyncExternalStore } from 'react';

// ─── Geometry (window px; the board engine runs in a 900-high frame anchored to the left and bottom edges) ───

/** The bottom row's centre line: the action button, the wormhole and the sun sit on it (board ROW = H − 56). */
export const row = (vh: number) => vh - 56;
/** The action button's home x, its radius, the sun's x. */
export const HOME_X = 52;
export const BTN_R = 20;
export const SUN_X = 262;
/** The wormhole along ROW (board WH): left mouth x0 (button side), right mouth x1 (the sun), radii, throat. */
export const WORMHOLE = { x0: 80, x1: 262, rL: 17, rR: 25, rT: 6 } as const;

/** The well's mouth while the Drawer floats (board wellW(): WELL960 moved with the window's height). The list card is
 *  tilted 1.4°, the mouth sits right above the button: x 52, y = H − 158.7 (ROW − 102.7). Snap radius and pull are
 *  GravityWell's defaults: inside r the button is pulled toward the centre by k = (1 − d/r) × pull. */
export function wellMouth(vh: number) { return { x: HOME_X, y: vh - 158.7, r: 48, pull: 0.65 }; }

/** Drag threshold for the action button (HANDOFF-W6-15): below 6 px a release is a short press. */
export const DRAG_MIN = 6;
/** Escape in editing: the button is held by gravity at home; past BREAK px it breaks free (free mode). */
export const BREAK = 110;

/** The header card. A = floating (glass card under the traffic lights); B = editing (a panel framing the lights;
 *  S0402-04 option 2: 108 high, was 102). */
export const HEAD = {
  A: { top: 44, h: 98, bottom: 142 }, B: { x: 8, top: 8, w: 276, h: 108, bottom: 116, radius: 16 },
} as const;
export const LEAVE = { x: 180, y: 25, hw: 96, hh: 16 } as const;

export const FIXED = {
  accent: 'rgb(127,176,255)', // one accent, 217°; themes override it through --dr-accent
  gold: '#ffe2a8',             // streamer ring flash, the sun's warmth (save)
  amber: '#ffb340',            // can't save
  red: '#d9463e', redHover: '#ec5850', redDown: '#b5372f', // Leave pill; #b5372f for the expanded capsule
} as const;

/** CSS variables D4a's theme tokens set on the Drawer's root for every theme × dark/light (light = light sky).
 *  D4b and D4c read them with these Canopy-dark fallbacks until D4a lands; never hard-code a theme colour. */
export const DR_VARS = {
  '--dr-space': '#0a0d12',        // editing scene sky (dark: theme bg darkened 40%; light: light sky)
  '--dr-dim': 'rgba(10,13,18,.42)', // floating scrim (space .42; light: theme ink .12)
  '--dr-ink': 'rgba(255,255,255,.92)',
  '--dr-ink-2': 'rgba(255,255,255,.62)',
  '--dr-line': 'rgba(255,255,255,.5)', // line art: well, wormhole rings, grid, orbits, leads, Voyager
  '--dr-glass': 'rgba(28,34,44,.56)',
  '--dr-accent': 'rgb(127,176,255)',
  '--dr-gold': '#ffe2a8',
  '--dr-amber': '#ffb340',
  '--dr-red': '#d9463e',
  '--dr-star': 'rgba(255,255,255,.8)',
} as const;
export type DrVar = keyof typeof DR_VARS;
export const drVar = (k: DrVar) => `var(${k}, ${DR_VARS[k]})`;

// ─── The journey (owned by D4b; read by D4a and D4c) ───

/** Where the Drawer is in its whole journey. Mirrored on <html data-dr-journey> for CSS.
 *  closed: no Drawer · float: floating (press / drag gestures, HANDOFF-W6-15) · fall: the button drops through the well
 *  and drags the card down · thud: impact (card glass gone in 110 ms, header A → B over 500 ms) · form: shards → grid,
 *  the wormhole squeezes, the sun is spat out · edit: settled editing (streamer may run) · free: escape, broke free of
 *  the grid (the Leave pill opens into "Discard changes & leave") · save: the button reached the sun (LAYOUT SAVED) ·
 *  leave: leaving editing without saving (drain) or after save; ends in float→closed per the board. */
export type Journey = 'closed' | 'float' | 'fall' | 'thud' | 'form' | 'edit' | 'free' | 'save' | 'leave';

interface JourneyView { j: Journey; since: number; canSave: boolean }
let view: JourneyView = { j: 'closed', since: 0, canSave: true };
const subs = new Set<() => void>();

export const journey = () => view;
export function useJourney(): JourneyView { return useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, journey); }
/** Only D4b's journey code (and D4a's float open/close) calls this. */
export function setJourney(j: Journey, patch?: Partial<Omit<JourneyView, 'j' | 'since'>>) {
  if (j === view.j && !patch) return;
  view = { ...view, ...patch, j, since: j === view.j ? view.since : performance.now() };
  if (typeof document !== 'undefined') document.documentElement.dataset.drJourney = j;
  subs.forEach(f => f());
}
/** Editing scene is up (stage, band, grid…): every phase from the thud to the end of leaving. */
export const inScene = (j: Journey) => j === 'thud' || j === 'form' || j === 'edit' || j === 'free' || j === 'save' || j === 'leave';

// ─── The action button while the scene is up (D4a's LLButton draws it; D4b decides where it is) ───

/** Window px; sx / sy are multiples of the 40 px editing button (Organic's 36 px = 0.9); rot in degrees (the fall spins it). */
export interface ButtonPose { x: number; y: number; sx: number; sy: number; opacity: number; rot?: number }
type PoseFn = (vw: number, vh: number, now: number) => ButtonPose | null;
type DragHandlers = { down(p: { x: number; y: number }): void; move(p: { x: number; y: number }): void; up(p: { x: number; y: number }): void; cancel(): void };
let poseFn: PoseFn | null = null;
let dragH: DragHandlers | null = null;
/** D4b registers where the button is during fall / thud / form / edit / free / save / leave (null = at home). */
export function registerButtonPose(fn: PoseFn | null) { poseFn = fn; }
export function buttonPose(vw: number, vh: number, now = performance.now()): ButtonPose | null { return poseFn ? poseFn(vw, vh, now) : null; }
/** D4b registers the button's pointer handlers for editing (drag into the wormhole to save, away to escape). LLButton
 *  forwards pointer events to them whenever inScene(journey().j). */
export function registerEditDrag(h: DragHandlers | null) { dragH = h; }
export const editDrag = () => dragH;

/** D4a calls this when the button is released inside the well's snap radius (after the snap pull). D4b registers the
 *  fall; until then it does nothing (D4a's checks register a test-only stub). */
let dropIntoWell: (at: { x: number; y: number }) => void = () => {};
export function onDropIntoWell(fn: (at: { x: number; y: number }) => void) { dropIntoWell = fn; }
export const dropIntoWellNow = (at: { x: number; y: number }) => dropIntoWell(at);

// ─── Added 12-02 02:4x (director): seams so each lane compiles without importing another lane's files ───

/** D4b calls notifyButtonPose() on every frame the pose changes and once when it stops; LLButton (D4a) subscribes with
 *  onButtonPose and re-reads buttonPose() there — no rAF loop of its own, zero work at rest. */
const poseSubs = new Set<() => void>();
export function onButtonPose(fn: () => void): () => void { poseSubs.add(fn); return () => { poseSubs.delete(fn); }; }
export function notifyButtonPose() { poseSubs.forEach(f => f()); }

/** Leave editing without saving (the red Leave pill, Esc). D4b registers its leaveEditing; D4a's pill and key handler
 *  call leaveEditingNow. Returns false when nothing is registered or the scene has not settled. */
type LeaveFn = (how?: 'esc' | 'pill') => boolean;
let leaveFn: LeaveFn | null = null;
export function registerLeave(fn: LeaveFn | null) { leaveFn = fn; }
export const leaveEditingNow = (how?: 'esc' | 'pill') => (leaveFn ? leaveFn(how) : false);

/** The button is over the "Discard changes & leave" capsule (board onTarget). D4b sets it; D4a's capsule reads it. */
let leaveHot = false;
const hotSubs = new Set<() => void>();
export function setLeaveHot(v: boolean) { if (v === leaveHot) return; leaveHot = v; hotSubs.forEach(f => f()); }
export function useLeaveHot(): boolean {
  return useSyncExternalStore(f => { hotSubs.add(f); return () => { hotSubs.delete(f); }; }, () => leaveHot);
}

/** Can't-save moments (D4b emits; D4c's orbits and tags flash amber). bad = orbit indices from arrangement check().
 *  'became' = the draft just turned unsavable (flash twice, 800 ms); 'bounce' = the button was thrown back. */
export interface CantSaveEvent { reason: 'became' | 'bounce'; bad: number[]; at: number }
const cantSubs = new Set<(e: CantSaveEvent) => void>();
export function onCantSave(fn: (e: CantSaveEvent) => void): () => void { cantSubs.add(fn); return () => { cantSubs.delete(fn); }; }
export function emitCantSave(e: CantSaveEvent) { cantSubs.forEach(f => f(e)); }

// ─── Added 12-02 03:3x (director): the button's real home in Organic ───

/** Where LLButton (D4a) draws the action button at rest in Organic, in window px. Organic's own geometry can differ
 *  from the board's (e.g. x 48 at 1296×859, the board's 52): D4b starts the fall from it and ends the hand-back on it so
 *  nothing jumps; the settled editing scene still uses the board's HOME_X / row(vh). D4a registers it. */
type HomeFn = (vw: number, vh: number) => { x: number; y: number };
let homeFn: HomeFn | null = null;
export function registerButtonHome(fn: HomeFn | null) { homeFn = fn; }
export const buttonHome = (vw: number, vh: number) => (homeFn ? homeFn(vw, vh) : { x: HOME_X, y: row(vh) });
