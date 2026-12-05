// Organic geometry: pure functions from (layout, viewport) to every rect on screen. Owner: L1.
//
// Sources (1 CSS px = 1 macOS pt):
// - Auto layout: macOS Organic/ProductMath.swift `AutoLayout.init(size:count:fullIndex:)` and
//   `AutoLayout.Metrics.tuned(for:)` with the Tuning defaults (ProductMath.swift:23). For the 1296 x 859 window this
//   gives inset 30, gap 12, bar 48, me 36, orb 32, orb gap 24, bottom 32, dock gap 28, columns 52..751,
//   full 575 / brief 309 / last brief 328 (it holds the orbs under it).
// - Header: macOS Island/IslandGeometry.swift `HeaderIslandVariant.metrics(band: 44)` and Organic/Look.swift
//   (planet 56/44, planet top 52/56, capsule top 104/96, capsule height 32/28, title 13/12, content top 156/144).
// - Content areas: macOS Organic/ColumnNativePresentation.swift `restLayout`: the full transcript spans
//   contentTop - 18 .. bottom + 22 with a 16 pt top and 28 pt bottom fade; the brief clip starts at the brief
//   content top - 18, 20 pt in, 40 pt narrower than the column, its lines bottom-aligned at bottom - 22.
//   The full column's reading inset (28) is the Playground02 board's (AUTO cols: x 58 for a column at 30).
// - Separators: macOS Organic/ColumnNode.swift `place`: 1 px at the gap's middle (column maxX + 6), over the whole
//   window height (the carrier is full bleed), white 0.1, fading over the top 12 % and the bottom 20 %.
// - Focused: macOS Organic/FocusLayout.swift (one segment, reading width up to 768, LL embedded in the capsule), with
//   the Dock planets balanced on both sides (Playground02 board; M52). Split (R19, W2-28): columns aligned with one
//   fused capsule (macOS FocusLayout(segments:), the user's wireframe), LL in its left end, planets on both sides.
//
// Everything that belongs to a column (header, body, brief, Goal, Dock bar) is placed from the same column rect and
// form, so it moves together (docs/ARCHITECTURE.md rule 2). `columnAt` is the one place that derives them; the motion
// engine (columnMotion.ts) calls it every frame with the column's live rect and form.
import { oc } from '../../store';
import type { Arrangement, ConvId, OrganicLayout } from '../../store/types';
import { fitSplit } from '../../store/slices/layout';
import { currentPaneSpec, type PaneSpec } from './sidechat';
import { maxCols, positionGeometry } from '../drawer/positionGeometry';
import { draftCounts } from '../drawer/editing/stageLayout';

export interface Rect { x: number; y: number; w: number; h: number }

export interface ColumnGeometry {
  id: ConvId;
  /** Target role in Auto. While moving, `form` (0 brief .. 1 full) says how far it is. */
  full: boolean;
  form: number;
  /** Slot index, left to right. */
  slot: number;
  /** The column's logical area, header top (52) to just above the Dock row. */
  frame: Rect;
  /** Header planet centre and diameter. */
  orb: { cx: number; cy: number; d: number };
  /** Title capsule: top, height and the widest it may get, centred on the column. The view sizes it to its title. */
  title: Rect;
  /** Title font size in px (13 full, 12 brief). */
  titleFont: number;
  /** The reading area of the current form (`fullBody` when full, `briefBody` when brief). */
  body: Rect;
  /** Full transcript area: reading width, from contentTop - 18 to the bottom + 22 (fades included). */
  fullBody: Rect;
  /** Brief layer: full bleed, the column's width and the window's height from y 0 (S0102-D2; lyrics placed by BRIEF). */
  briefBody: Rect;
  /** This column's composer bar in the Dock row. */
  bar: Rect;
  /** Separator right of this column (null for the last column). */
  separator: { x: number; y0: number; y1: number } | null;
}

export interface OrganicGeometry {
  viewport: { w: number; h: number };
  metrics: OrganicMetrics;
  /** The arrangement shown (a Split too narrow for the window shows Focused). */
  arrangement: Arrangement;
  columns: ColumnGeometry[];
  /** Vertical separators between columns (x positions, from y0 to y1). */
  separators: { x: number; y0: number; y1: number }[];
  dockRow: Rect;
  /** Top of the raised rail at full magnification, including the planets' badges and satellites. */
  dockRailTop?: number;
  /** LL (the action button, "sun") centre and diameter. In Focused and Split it sits inside the capsule's left end. */
  ll: { cx: number; cy: number; d: number };
  /** Dock planet slots: Auto, columns that did not fit then `layout.dock`, at the right end; Focused, half on each side
   *  of the capsule (sizes may close up to 0.6 in a narrow window); Split, half on each side of its fused capsule. */
  dockOrbs: { id: ConvId; cx: number; cy: number; d: number }[];
  /** Ids shown as columns, left to right (may be fewer than `layout.columns` in a narrow window). */
  columnIds: ConvId[];
  /** L4: a Dock planet open as a Tide in the row: its capsule, from its planet's left edge, `w` wide. */
  dockTide?: { id: ConvId; x: number; w: number };
  /** S3001-04: the action button's island (LL widened in place). See LLIslandGeometry. */
  llIsland?: LLIslandGeometry;
  /** The browser Earth's Dock slot when it is in the Dock (layout.browserOpen, Auto, room for it); else undefined. */
  browserOrb?: { cx: number; cy: number; d: number };
  /** The sidechat pane beside its parent (W16 make-way), with its Dock bar; content is L3's. */
  sidechat?: {
    parent: ConvId; side: ConvId; pane: Rect; bar: Rect;
    /** False: too narrow to make room, the pane overlaps the parent's column (ExpandPaneLayout fallback). */
    carved: boolean;
    /** Not carved: the column the pane stands over (it steps back while the pane is open), if any. */
    covers: ConvId | null;
  };
}

/** L4: a Dock slot widened for a Tide capsule (IslandTide02: the row reflows, nothing overlaps). `w` is the capsule
 *  (the planets beside it move with it); `room` is what the bar beside it gives up, set first so the bar leads. */
export interface DockTideSlot { conv: ConvId; w: number; room?: number }
/** L4: the narrowest a bar may get while a Tide takes room from it (IslandTide02 q.minC: the board's brief bubble). */
export const TIDE_MIN_BAR = 84;

/** S3001-04: the action button's island. `room`: how far the leftmost bar's left end (and anything between it and the
 *  button) gives way; the island's spring sets it every frame (store llTide), so bar and capsule move as one. */
export interface LLTideSlot { room: number }
/** The island as laid out: its capsule starts at `x` (the button's centre - 22), `y` is its top; it is `room + base`
 *  wide, never under 44 (`base`: the width it has when the bar gave nothing, from the button's place in the row: Auto
 *  40, Focused / Split -14, so in a capsule the bar's end first clears the button, then the island widens). `cap`: the
 *  most room the bar can give (down to its floor). */
export interface LLIslandGeometry { x: number; y: number; room: number; base: number; cap: number }
/** Board Flow: the island is 44 high, the button's own size when closed (islandW 44); the leftmost bubble keeps 84
 *  (TIDE_MIN_BAR, the same floor a planet Tide leaves the last bar), a full input its 220 (SPLIT_MIN_INPUT). */
export const LL_ISLAND = { h: 44 } as const;
/** The narrowest input a full column keeps in Split, beside a sidechat pane included, or under a Tide (macOS
 *  SplitPresentationLayout.minimumInput 220; canReserveSidechat refuses a Split without separate inputs). */
export const SPLIT_MIN_INPUT = 220;

/** AutoLayout.Metrics after `tuned(for:)` (ProductMath.swift:565). */
export interface OrganicMetrics {
  inset: number;
  gap: number;
  me: number;
  orb: number;
  orbMagnified: number;
  magnifyReach: number;
  hoverRise: number;
  barHeight: number;
  bottomInset: number;
  topInset: number;
  fullMin: number;
  fullShare: number;
  briefMin: number;
  briefMax: number;
  briefComfort: number;
  briefShare: number;
  lastBarMin: number;
  /** The full column's input beside LL and the planets narrower than this lifts them into a rail (FULL_BAR_MIN). */
  fullBarMin: number;
  orbGap: number;
  dockGap: number;
}

/** Header variants (IslandGeometry.swift HeaderIslandVariant, band 44) and their content tops. */
export const HEADER = {
  full: { planet: 56, planetTop: 52, capsuleTop: 104, capsuleHeight: 32, font: 13, contentTop: 156, titleOpacity: 1 },
  brief: { planet: 44, planetTop: 56, capsuleTop: 96, capsuleHeight: 28, font: 12, contentTop: 144, titleOpacity: 0.82 },
  /** Split halves (IslandGeometry .split(focused:)): the unfocused half's title at 0.82. */
  split: { planet: 48, planetTop: 54, capsuleTop: 98, capsuleHeight: 30, font: 12.5, contentTop: 148, titleOpacity: 0.82 },
} as const;

export const BRIEF = {
  island: { w: 276, h: 50, r: 20, openW: 408, openH: 106, side: 6 },
  switchBelow: 18, switchH: 20, topBelow: 60, edgeBelow: 94, aboveBar: 62, pillAboveBar: 14, pillH: 26,
  /** The lyric track's inset each side (CONTENT.briefPad, macOS restLayout). */
  pad: 20,
} as const;

/** Where the brief's parts sit in its layer (window coordinates: the layer is the column's full height from y 0) for a
 *  window `vh` high: the island's lower edge, the view lines, the composer's top and the column frame (its hit area). */
export function briefFrame(vh: number) {
  const m = tunedMetrics(0, vh);
  const islandBottom = HEADER.brief.capsuleTop + BRIEF.island.h;
  const barTop = vh - m.bottomInset - m.barHeight;
  return {
    islandBottom,
    switchTop: islandBottom + BRIEF.switchBelow,
    top: islandBottom + BRIEF.topBelow,
    edge: islandBottom + BRIEF.edgeBelow,
    bottom: barTop - BRIEF.aboveBar,
    barTop,
    pillTop: barTop - BRIEF.pillAboveBar - BRIEF.pillH,
    hitTop: m.topInset,
    hitBottom: barTop - m.dockGap,
  };
}

/** Content insets (see the header comment). */
export const CONTENT = {
  /** Full column reading inset, each side (Playground02 AUTO: x 58 for a column at 30). */
  fullPad: 28,
  /** Brief clip inset, left; the clip is 40 narrower than the column (ColumnNativePresentation.restLayout). */
  briefPad: 20,
  /** The transcript starts 18 above contentTop and runs 22 past the column bottom, under its fades. */
  above: 18,
  below: 22,
  /** Transcript fades (ColumnNode.shapeFade): 16 at the top, 28 at the bottom. */
  fadeTop: 16,
  fadeBottom: 28,
} as const;

/** Auto spring (Look.swift Motion: response 0.42, damping 0.86 = Tuning autoResponse / autoDamping). */
export const AUTO_SPRING = { response: 0.42, damping: 0.86 } as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = Math.round;

/** `AutoLayout.Metrics.tuned(for:)` with the Tuning defaults. */
export function tunedMetrics(vw: number, vh: number): OrganicMetrics {
  const h = round(clamp(vh * 0.071, 40, 48));
  return {
    barHeight: h,
    me: round(h * 0.75),
    hoverRise: 12,
    orb: round(h * 0.67),
    orbMagnified: round(h * 1.0),
    magnifyReach: 2.4,
    bottomInset: 32,
    gap: Math.max(10, round(h * 0.24)),
    inset: round(clamp(vw * 0.0235, 16, 36)),
    // 24 for a 32 orb. Live macOS metrics come from tuned(for:) (AutoScene.swift:253, 299), which sets
    // orbGap = round(orb x dockOrbGap) with the Tuning and DebugTuning default dockOrbGap 0.75 (ProductMath.swift:23,
    // 580; Debug/DebugTuning.swift:165). The struct's 30 (ProductMath.swift:295, "satellites do not run into each other")
    // is only the untuned default and is never used live; nothing widens the gap for satellites. Boards agree: Main's
    // Dock planets sit at 1106 / 1162 / 1218 (pitch 56 = 32 + 24).
    orbGap: round(round(h * 0.67) * 0.75),
    fullMin: 480,
    fullShare: 0.4,
    briefMin: 220,
    briefMax: 420,
    briefShare: 0.25,
    briefComfort: 300,
    lastBarMin: 160,
    fullBarMin: FULL_BAR_MIN,
    dockGap: round(clamp(vh * 0.033, 14, 36)),
    topInset: 52,
  };
}

const fullFloor = (m: OrganicMetrics, content: number) => Math.max(m.fullMin, content * m.fullShare);
const orbsWidth = (n: number, m: OrganicMetrics) => (n > 0 ? n * m.orb + (n - 1) * m.orbGap : 0);
/** Width comparisons in the Auto fit allow this much float rounding (px; far below a device pixel). W7-06. */
const FIT_EPS = 1e-6;

function capacity(width: number, m: OrganicMetrics): number {
  const content = width - 2 * m.inset;
  return Math.max(1, 1 + Math.floor((content - fullFloor(m, content) + m.gap) / (m.briefComfort + m.gap) + FIT_EPS));
}

/**
 * S0201-03 (W7-06): widths for `n` columns the user saved, when the plain fit would drop one. The briefs take the
 * largest width up to the usual brief (AutoLayout.fit's) that leaves the full column its floor, down to briefMin; if
 * even briefMin leaves the full column under its floor (40 % of the content), the briefs stay at briefMin and the full
 * column takes the rest, down to fullMin (480, macOS Metrics). The last column keeps the planets' room under its bar
 * as before. null: `n` does not fit.
 */
function heldWidths(n: number, fullAt: number, content: number, orbCount: number, m: OrganicMetrics): number[] | null {
  const pref = Math.min(m.briefMax, Math.max(m.briefMin, content * m.briefShare));
  const room = orbCount > 0 && fullAt !== n - 1 ? orbsWidth(orbCount, m) + m.orbGap + m.lastBarMin : 0;
  const lay = (b: number) => {
    const w = Array.from({ length: n }, (_, i) => (i === fullAt ? 0 : b));
    if (room) w[n - 1] = Math.max(b, room);
    w[fullAt] = content - w.reduce((a, x) => a + x, 0) - (n - 1) * m.gap;
    return w;
  };
  const floor = fullFloor(m, content);
  const narrow = lay(m.briefMin);
  if (narrow[fullAt] >= floor - FIT_EPS) {
    // The full column's width falls as the briefs grow: the widest brief that keeps it at its floor.
    let lo = m.briefMin, hi = pref;
    if (lay(hi)[fullAt] >= floor - FIT_EPS) lo = hi;
    else for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (lay(mid)[fullAt] >= floor - FIT_EPS) lo = mid; else hi = mid; }
    return lay(lo);
  }
  // The reading column keeps everything the briefs (at their minimum) leave, down to fullMin.
  return narrow[fullAt] >= m.fullMin - FIT_EPS ? narrow : null;
}

/** AutoLayout.fit: how many columns fit in `width`, and the brief width. */
function fit(width: number, count: number, m: OrganicMetrics): { n: number; brief: number } {
  let n = Math.max(1, count);
  let brief = Math.min(m.briefMax, Math.max(m.briefMin, width * m.briefShare));
  const floor = fullFloor(m, width);
  while (n > 1) {
    if (width - (n - 1) * (brief + m.gap) >= floor - FIT_EPS) break;
    const squeezed = (width - floor) / (n - 1) - m.gap;
    if (squeezed >= m.briefMin - FIT_EPS) { brief = squeezed; break; }
    n -= 1;
  }
  return { n: Math.min(n, count), brief };
}

export interface AutoRects {
  columns: Rect[];
  bars: Rect[];
  me: Rect;
  /** Dock planets: the parked ones first (in their rail right of LL), then the bank at the right end. */
  orbs: Rect[];
  fullColumn: number;
  /** Row centre of the Dock. */
  rowY: number;
  /** Where the first bar starts (after LL and the parked rail; the window inset when lifted). */
  barsLeft: number;
  /** Where the bank of planets starts (the last bar stops orbGap before it). */
  orbsLeft: number;
  /** The last bar's right end when it is limited (planets under it, or the window inset when lifted). */
  lastBarRight?: number;
  /** LL and every planet went up into a row above the input (a full last column too narrow beside them). */
  lifted: boolean;
}

/** Width a parked planet reserves right of LL: room to magnify to 48, and 10 to the next (AutoLayout.parkedSlot). */
export const PARKED_SLOT = 58;
/** The narrowest a full column's input gets beside LL and the planets before they move up out of its way. */
export const FULL_BAR_MIN = 280;
/** ProductMath.swift AutoLayout.magnified: Dock planets grow up from their bottom edge. */
export const DOCK_MAGNIFIED_DIAMETER = 48;
/** How far a Dock planet's own things reach past its 32 px disc: satellites ride .68 x its size out with an 8 px moon
 *  (L2 Satellites: 22 + 4 - 16), the badge sits 3 px out (dock.css). Used to keep the planets off the window's edges. */
export const ORB_REACH = 10;

export function autoRects(vw: number, vh: number, count: number, fullIndex: number, m: OrganicMetrics,
  maxColumns = count, parked = 0, hold = 0): AutoRects {
  const rail = parked * PARKED_SLOT;
  const content = Math.max(0, vw - 2 * m.inset - rail);
  const rowY = vh - m.bottomInset - m.barHeight / 2;
  const me: Rect = { x: m.inset, y: rowY - m.me / 2, w: m.me, h: m.me };
  const out: AutoRects = {
    columns: [], bars: [], me, orbs: [], fullColumn: 0, rowY,
    barsLeft: me.x + me.w + m.gap + rail, orbsLeft: vw - m.inset, lifted: false,
  };
  for (let k = 0; k < parked; k++) {
    const midX = me.x + me.w + m.gap + 24 + k * PARKED_SLOT;
    out.orbs.push({ x: midX - m.orb / 2, y: rowY - m.orb / 2, w: m.orb, h: m.orb });
  }
  if (count <= 0) return out;
  const cap = capacity(vw - rail, m);
  const most = Math.min(count, Math.max(1, maxColumns));
  let { n, brief } = fit(content, Math.min(cap, most), m);
  const held = Math.min(hold, most);
  if (held > n) n = held;
  let widths: number[] = [];
  let fullAt = 0;
  for (;;) {
    fullAt = fullIndex < n ? fullIndex : 0;
    widths = Array.from({ length: n }, (_, i) => (i === fullAt ? 0 : brief));
    const orbCount = count - n;
    if (orbCount > 0 && fullAt !== n - 1) widths[n - 1] = Math.max(brief, orbsWidth(orbCount, m) + m.orbGap + m.lastBarMin);
    widths[fullAt] = content - widths.reduce((a, b) => a + b, 0) - (n - 1) * m.gap;
    // W7-06: fit() squeezes the briefs so the full column lands exactly on its floor; the sum above can come out an
    // ulp below it (every 5 px from 1611 on with 4 columns, 1866 among them), which dropped a column.
    if (widths[fullAt] >= fullFloor(m, content) - FIT_EPS || n === 1) break;
    if (n <= held) {
      const w = heldWidths(n, fullAt, content, orbCount, m);
      if (w) { widths = w; break; }
    }
    n -= 1;
  }
  out.fullColumn = fullAt;
  const top = m.topInset, bottom = rowY - m.barHeight / 2 - m.dockGap;
  let x = m.inset + rail;
  for (const w of widths) {
    // Columns and bars at rest sit on the pixel grid (AutoScene.snapped).
    out.columns.push({ x: round(x), y: top, w: round(x + w) - round(x), h: Math.max(0, bottom - top) });
    x += w + m.gap;
  }
  const orbCount = count - n;
  const ow = orbsWidth(orbCount, m);
  let ox = vw - m.inset - ow;
  out.orbsLeft = ox;
  for (let i = 0; i < orbCount; i++) {
    out.orbs.push({ x: ox, y: rowY - m.orb / 2, w: m.orb, h: m.orb });
    ox += m.orb + m.orbGap;
  }
  if (orbCount > 0) out.lastBarRight = out.orbsLeft - m.orbGap;
  const barOf = (c: Rect, i: number) => {
    const left = i === 0 ? out.barsLeft : c.x;
    const right = i === n - 1 && out.lastBarRight !== undefined ? Math.min(c.x + c.w, out.lastBarRight) : c.x + c.w;
    return { x: left, y: rowY - m.barHeight / 2, w: Math.max(m.barHeight, right - left), h: m.barHeight };
  };
  out.bars = out.columns.map(barOf);
  const last = out.bars[out.bars.length - 1];
  if (fullAt === n - 1 && (orbCount > 0 || parked > 0) && last && last.w < m.fullBarMin) {
    // Laid out again without the parked rail (there may be room for another column then), then lifted.
    const alt = parked > 0 ? autoRects(vw, vh, count, fullIndex, m, maxColumns, 0, hold) : out;
    return liftIntoRail(alt, parked + count - alt.columns.length, vw, m);
  }
  return out;
}

/** AutoLayout.liftIntoRail: LL and every planet in one row above the input, packed closer when they do not fit; the
 *  bars lose LL's room at the left and the planets' at the right. */
function liftIntoRail(r: AutoRects, count: number, vw: number, m: OrganicMetrics): AutoRects {
  const y = r.rowY - m.barHeight / 2 - m.orbGap / 2 - m.orb / 2;
  const step = count === 0 ? 0 : Math.min(m.orb + m.orbGap, (vw - 2 * m.inset - m.me) / count);
  const me = { x: m.inset, y: y - m.me / 2, w: m.me, h: m.me };
  const orbs = Array.from({ length: count }, (_, k) => ({ x: me.x + me.w + step * (k + 1) - m.orb, y: y - m.orb / 2, w: m.orb, h: m.orb }));
  const n = r.columns.length;
  const bars = r.bars.map((b, i) => {
    const left = i === 0 ? m.inset : r.columns[i].x;
    const right = i === n - 1 ? vw - m.inset : r.columns[i].x + r.columns[i].w;
    return { ...b, x: left, w: Math.max(m.barHeight, right - left) };
  });
  return { ...r, me, orbs, bars, barsLeft: m.inset, lastBarRight: vw - m.inset, lifted: true };
}

/** What a column needs to know about its slot to derive its parts from a live rect. */
export interface SlotContext {
  slot: number;
  first: boolean;
  last: boolean;
  /** Which arrangement this slot belongs to (the header variant and the bar's rules follow it). */
  arrangement: Arrangement;
  /** The current conversation (Auto: the full one; Split: the focused half; Focused: the only one). */
  current: boolean;
  /** The bar under the column: `barLeft` (absolute) or column x + `barPadL`, to column right - `barPadR`, never past
   *  `barRight` (absolute). Auto: the first starts after LL, the last with Dock planets stops before them. */
  barLeft?: number;
  barPadL: number;
  barPadR: number;
  barRight?: number;
  /** The bar's own right end when it is not the column's (a column narrowed for a pane standing over the window keeps
   *  its input where it was: the pane's composer is above the Dock row). */
  barReach?: number;
  /** LL sits inside this bar's left end (Focused's capsule). */
  embedsLL: boolean;
  /** A sidechat pane's slot (not a conversation column: L3 draws it, bound to the engine). */
  pane?: PaneSlot;
  /** Separator offset right of the column (Auto: half the gap; Split: the halves touch). Null: none. */
  sepOffset: number | null;
  rowY: number;
  top: number;
  bottom: number;
  vh: number;
  m: OrganicMetrics;
}

const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export interface ColumnForm {
  /** 0 brief .. 1 full (Auto). Focused and Split columns are full. */
  form: number;
  /** 0 Auto / Focused header .. 1 Split header (IslandGeometry .split: planet 48, capsule 98 / 30, title 12.5). */
  split: number;
}

type HeaderKey = 'planet' | 'planetTop' | 'capsuleTop' | 'capsuleHeight' | 'font' | 'contentTop';

/**
 * Every part of one column from its live rect (x, w), form and header variant. Called by computeGeometry for the
 * resting targets and by the motion engine every frame, so header, body, bar and separator always agree.
 */
export function columnAt(id: ConvId, x: number, w: number, f: ColumnForm, full: boolean, s: SlotContext): ColumnGeometry {
  const k = clamp(f.form, 0, 1), q = clamp(f.split, 0, 1);
  const B = HEADER.brief, F = HEADER.full, S = HEADER.split;
  const h = (key: HeaderKey) => mix(mix(B[key], F[key], k), S[key], q);
  const d = h('planet');
  const planetTop = h('planetTop');
  const cx = x + w / 2;
  const maxCap = Math.max(1, Math.min(320, w - 32));
  const frame = { x, y: s.top, w, h: Math.max(0, s.bottom - s.top) };
  const fullTop = mix(F.contentTop, S.contentTop, q) - CONTENT.above;
  const fullBody = { x: x + CONTENT.fullPad, y: fullTop, w: Math.max(1, w - 2 * CONTENT.fullPad), h: s.bottom + CONTENT.below - fullTop };
  // S0102-D2 (W6-30): the brief is full bleed, its layer the column's whole width and the window's height (BRIEF).
  const briefBody = { x, y: 0, w: Math.max(60, w), h: s.vh };
  const left = s.barLeft ?? x + s.barPadL;
  const right = Math.min(s.barReach ?? x + w - s.barPadR, s.barRight ?? Infinity);
  return {
    id, full, form: f.form, slot: s.slot, frame,
    orb: { cx, cy: planetTop + d / 2, d },
    title: { x: cx - maxCap / 2, y: h('capsuleTop'), w: maxCap, h: h('capsuleHeight') },
    titleFont: h('font'),
    body: k >= 0.5 ? fullBody : briefBody,
    fullBody, briefBody,
    bar: { x: left, y: s.rowY - s.m.barHeight / 2, w: Math.max(s.m.barHeight, right - left), h: s.m.barHeight },
    separator: s.last || s.sepOffset === null ? null : { x: x + w + s.sepOffset, y0: 0, y1: s.vh },
  };
}

/** Everything the window shows for a layout: columns with their slots, LL, and the Dock planets in place. */
export interface Arranged {
  m: OrganicMetrics;
  /** The arrangement actually shown (a Split too narrow for the window shows Focused). */
  arrangement: Arrangement;
  shown: ConvId[];
  columns: Rect[];
  forms: ColumnForm[];
  fulls: boolean[];
  slots: SlotContext[];
  me: Rect;
  rowY: number;
  dock: { id: ConvId; rect: Rect }[];
  /** L4: the Tide capsule in the Dock row, if one is open. */
  tide?: { id: ConvId; x: number; w: number };
  /** S3001-04: the action button's island, if one is open. */
  llIsland?: LLIslandGeometry;
  browserOrb?: Rect;
  /** The sidechat pane's place in `shown` / `columns` / `slots`. */
  pane?: PaneSpec & { index: number; carved: boolean; covers: ConvId | null };
  /** Auto: LL and the planets went up into the rail above the bars (liftIntoRail). */
  lifted?: boolean;
}

/** Which conversations show as columns, where, and where everything in the Dock row goes, for this window (`vw` is
 *  the window width). S0101-03: in Drawer r2 editing mode the whole stage is shrunk by one CSS transform, so this stays
 *  the full window's arrangement; only the bottom row becomes the position index (withEditingRow). */
export function arrangement(layout: OrganicLayout, vw: number, vh: number, tide?: DockTideSlot | null,
  pane?: PaneSpec | null, ll?: LLTideSlot | null): Arranged {
  return withEditingRow(arrangementAt(layout, vw, vh, tide, pane, ll), vw, vh);
}

/**
 * S0101-03 (board "Drawer r2" editRow): in editing mode the stage's bottom row is the position index. The input
 * bubbles shrink sideways to the left in the same proportions (the board's F table) and give the Dock their room, so
 * each position's bubble sits right above its orbit on the band. Only the bars move here: the Dock's planets are on the
 * band meanwhile (the stage draws hollow rings where they stand) and the wrench holds the action button. The editing
 * stage turns `editingRow` on 700 ms into the entry (board bars delay) and the draft's end turns it off.
 */
function withEditingRow(a: Arranged, vw: number, vh: number): Arranged {
  let s: ReturnType<typeof oc> | null = null;
  try { s = oc(); } catch { return a; }
  if (!s || s.mode !== 'organic' || !s.editingDraft || !s.editingRow || a.arrangement !== 'auto') return a;
  const { k, d, u } = draftCounts(s.editingDraft);
  const { bubbles } = positionGeometry(vw, vh, k, d, u, false).editRow;
  return {
    ...a,
    slots: a.slots.map((sl, i) => {
      const b = bubbles[i];
      return !b || sl.pane ? sl : { ...sl, barLeft: b.x, barReach: b.x + b.w, barRight: b.x + b.w };
    }),
  };
}

function arrangementAt(layout: OrganicLayout, vw: number, vh: number, tide?: DockTideSlot | null,
  pane?: PaneSpec | null, ll?: LLTideSlot | null): Arranged {
  const m = tunedMetrics(vw, vh);
  if (layout.arrangement === 'split') layout = fitSplit(layout, splitCapacityFor(vw, vh, layout.columns.length + layout.dock.length, m));
  if (pane) {
    const a = paneArrangement(layout, vw, vh, m, pane);
    if (a) return withLLIsland(withTide(a, tide, vw), ll, vw);
  }
  return withLLIsland(withTide(plainArrangement(layout, vw, vh, m), tide, vw), ll, vw);
}

/** The store's action button island (S3001-04), for callers that do not pass one. */
export function currentLLTide(): LLTideSlot | null {
  try { return oc().llTide ?? null; } catch { return null; }
}

/**
 * S3001-04 (board Flow, LL island): the action button widens in place into a 44 px capsule and the leftmost bar gives
 * way, as a Dock planet's Tide squeezes the last bar (withTide). The first bar's left end moves right by `room`, down
 * to its floor (84 for a brief bubble, 220 for a full input, Focused's 320); Auto's parked planets between the button
 * and that bar move with it. In Focused and Split the button sits in the capsule's left end: the capsule's end first
 * clears the button (base -14: room 58 = 44 + 14 for the island's right end and the gap), then the island widens.
 * In the lifted rail (a narrow window) the planets right of the button move instead, up to the window's inset. The
 * button never moves; columns never change.
 */
function withLLIsland(a: Arranged, ll: LLTideSlot | null | undefined, vw: number): Arranged {
  const ask = ll ? Math.max(0, ll.room) : 0;
  const cx = a.me.x + a.me.w / 2, cy = a.me.y + a.me.h / 2;
  const x = cx - LL_ISLAND.h / 2, y = cy - LL_ISLAND.h / 2;
  if (a.lifted) {
    // The rail: LL and every planet in one row above the bars. The planets right of LL make room.
    const row = a.dock.filter(d => Math.abs(d.rect.y + d.rect.h / 2 - cy) < 2 && d.rect.x > cx);
    if (!row.length) return { ...a, llIsland: { x, y, room: 0, base: 0, cap: 0 } };
    const first = Math.min(...row.map(d => d.rect.x)), last = Math.max(...row.map(d => d.rect.x + d.rect.w));
    const base = first - a.m.gap - x;
    const cap = Math.max(0, vw - a.m.inset - last);
    const room = Math.min(ask, cap);
    if (room < 0.05) return { ...a, llIsland: { x, y, room: 0, base, cap } };
    const dock = a.dock.map(d => (row.includes(d) ? { id: d.id, rect: { ...d.rect, x: d.rect.x + room } } : d));
    return { ...a, dock, llIsland: { x, y, room, base, cap } };
  }
  const fi = a.slots.findIndex(s => !s.pane);
  if (fi < 0) return a;
  const s = a.slots[fi], c = a.columns[fi];
  const bar = columnAt(a.shown[fi], c.x, c.w, a.forms[fi], a.fulls[fi], s).bar;
  const floor = a.arrangement === 'focused' ? FOCUSED_MIN : a.arrangement === 'split' || a.fulls[fi] ? SPLIT_MIN_INPUT : TIDE_MIN_BAR;
  const cap = Math.max(0, bar.w - floor);
  // Auto: LL's neighbour is one gap right of it (the first bar, or the parked rail that starts there). In a capsule
  // the neighbour is the capsule's own left end, which LL sits in.
  const neighbour = s.embedsLL ? bar.x : a.me.x + a.me.w + a.m.gap;
  const base = neighbour - a.m.gap - x;
  const room = Math.min(ask, cap);
  if (room < 0.05) return { ...a, llIsland: { x, y, room: 0, base, cap } };
  const dock = a.dock.map(d => (d.rect.x > cx && d.rect.x < bar.x ? { id: d.id, rect: { ...d.rect, x: d.rect.x + room } } : d));
  const slots = a.slots.map((x2, i) => (i === fi ? { ...x2, barLeft: bar.x + room } : x2));
  return { ...a, dock, slots, llIsland: { x, y, room, base, cap } };
}

/**
 * L4: one Dock slot widens into a Tide capsule and the row reflows so nothing overlaps (IslandTide02). Auto keeps
 * its planets at the right end: the capsule and the planets left of it move left and the bar before them gives way,
 * down to TIDE_MIN_BAR. Focused and Split have their banks at the window's inset on both sides of the capsule (L6-03,
 * R19): the Tide grows toward the capsule and the capsule's end gives way. Columns never change. (`_vw`: unused since
 * L6-03, kept for the callers.)
 */
function withTide(a: Arranged, tide: DockTideSlot | null | undefined, _vw: number): Arranged {
  const j = tide ? a.dock.findIndex(d => d.id === tide.conv) : -1;
  if (!tide || j < 0) return a;
  const slot = a.dock[j].rect;
  let extra = Math.max(0, tide.w - slot.w);
  let room = Math.max(extra, (tide.room ?? tide.w) - slot.w);
  const shift = (pick: (i: number) => boolean, dx: number) =>
    a.dock.map((d, i) => (pick(i) ? { id: d.id, rect: { ...d.rect, x: d.rect.x + dx } } : d));
  // Focused and Split (L6-03, R19): the planets stand at the window's inset on both sides of the capsule. A Tide grows
  // toward the capsule: the planets between it and the capsule move with it and the capsule's end on that side gives
  // way (down to its floor), so both outer margins stay where they are (macOS FocusLayout banks; user 11-27 00:47).
  if (a.arrangement === 'focused' || a.arrangement === 'split') {
    const bars = a.slots.map((x, i) => (x.pane?.overlay ? null :
      columnAt(a.shown[i], a.columns[i].x, a.columns[i].w, a.forms[i], a.fulls[i], x).bar));
    const fi = bars.findIndex(Boolean), li = bars.map(Boolean).lastIndexOf(true);
    if (fi < 0) return a;
    const capL = bars[fi]!.x, capR = bars[li]!.x + bars[li]!.w;
    const right = slot.x > capL;
    // How much the capsule can give on this side before reaching the segment's minimum width.
    const seg = right ? bars[li]! : bars[fi]!;
    const edgeSlot = a.slots[right ? li : fi];
    const floor = edgeSlot.pane ? PANE.carve.fullBarMin : a.arrangement === 'focused' ? FOCUSED_MIN : SPLIT_MIN_INPUT;
    const most = Math.max(0, seg.w - floor);
    extra = Math.min(extra, most);
    room = Math.min(room, most);
    if (room < 1) return a;
    if (right) {
      const dock = shift(i => a.dock[i].rect.x > capL && a.dock[i].rect.x <= slot.x, -extra);
      const slots = a.slots.map((x, i) => (i === li ? { ...x, barReach: capR - room, barRight: capR - room } : x));
      return { ...a, dock, slots, tide: { id: tide.conv, x: slot.x - extra, w: slot.w + extra } };
    }
    const dock = shift(i => a.dock[i].rect.x < capL && a.dock[i].rect.x > slot.x, extra);
    const slots = a.slots.map((x, i) => (i === fi ? { ...x, barLeft: capL + room } : x));
    return { ...a, dock, slots, me: { ...a.me, x: a.me.x + room }, tide: { id: tide.conv, x: slot.x, w: slot.w + extra } };
  }
  // Auto: the bar right before the planets gives way (a sidechat pane's bar is never that one: L1 W16), a
  // brief one down to the board's 84, a full one (Split's right half, Auto's last column) only to SPLIT_MIN_INPUT:
  // its attach, words, model and buttons need the room (coordinator 11-27, L3 w17p 5-split: squeezed to ~190).
  const last = a.slots.map(x => !x.pane).lastIndexOf(true);
  if (last < 0) return a;
  const s = a.slots[last];
  const c = a.columns[last];
  const barRight = s.barRight ?? c.x + c.w;
  // From the input as drawn (Split's right half starts it 30 past the middle, not at the column's left).
  const bar = columnAt(a.shown[last], c.x, c.w, a.forms[last], a.fulls[last], s).bar;
  const most = Math.max(0, bar.w - (a.fulls[last] ? SPLIT_MIN_INPUT : TIDE_MIN_BAR));
  extra = Math.min(extra, most);
  room = Math.min(room, most);
  if (room < 1) return a;
  const dock = shift(i => a.dock[i].rect.x <= slot.x, -extra);
  const slots = a.slots.map((x, i) => (i === last ? { ...x, barRight: barRight - room } : x));
  return { ...a, dock, slots, tide: { id: tide.conv, x: slot.x - extra, w: slot.w + extra } };
}


/**
 * Sidechat make-way (W16, L3-14). Sidechat02 (user 11-03, adopted whole): the pane is a real column right beside its
 * parent (left of it when the parent is Auto's last column); the parent narrows and the columns after the pane slide
 * right and narrow, the Dock bank and the Earth with them; the parked rail stays by LL. The rules are macOS M11.41 P4's
 * (AutoSceneSidechat makeSidechatSpace / canReserveSidechat / sidechatPlacement): the arrangement is laid out in the
 * window minus a reserve (the pane plus one gap) and the pane stands in the room that leaves, but only when that keeps
 * the same columns on screen and the full column at its floor. The narrow-window fallback stays on the parent's
 * side of the seam, with its composer above the Dock.
 * While carved, Auto squeezes as the board does (the parent's reading width down to 400, briefs to 200, the last bar
 * down to a pill beside the planets). Split uses the same insertion beside the parent, with the open slot interrupting
 * the shared composer at that seam. Focused keeps its capsule in the narrower room.
 */
export const PANE = {
  w: 320,
  // While carved the full input may be narrower beside the planets before they lift (the room comes back on close).
  // Briefs give up their share first (all at 200) and the input beside the planets keeps 96, enough for "Reply…" and
  // never under or over a planet (director 11-27: an input squeezed to a 40 px blob over NC1). The board closes the
  // last input into a 32 px bubble with a tail; that form does not exist here, so the floor is a real input.
  carve: { fullMin: 400, briefMin: 200, briefShare: 0, briefComfort: 220, lastBarMin: 96, fullBarMin: 200 },
  /** Focused: the capsule's floor in the narrower room (macOS FocusLayout at zero size). */
  focusedMin: 320,
  /** Its composer (Sidechat02 MB_W 309 in a 320 pane, MB_H 40), joined to the parent's bar by a neck (NECK_H 12)
   *  across the gap between them; standing over the window, 12 above the column bottom. */
  barPad: 6, barH: 40, neckH: 12, overlayGap: 12,
} as const;

/** The parent edge the pane opens from. An overlay's composer is above the Dock row. */
export interface PaneSlot { parent: ConvId; seam: 'after' | 'before'; overlay: boolean }

/** The pane's composer for the pane's bar row: 40 high on the Dock row's centre line, a round bud (24 .. 40) while it
 *  is narrower than that (Sidechat02 MB_START 24 -> MB_H 40). */
export function paneBar(bar: Rect): Rect {
  const h = Math.min(PANE.barH, Math.max(24, bar.w));
  return { x: bar.x, y: bar.y + (bar.h - h) / 2, w: bar.w, h };
}

/** The arrangement with no pane (arrangement() without the sidechat and the Tide). */
function plainArrangement(layout: OrganicLayout, vw: number, vh: number, m: OrganicMetrics): Arranged {
  if (layout.arrangement === 'split' && layout.columns.length >= 2) {
    const a = splitArrangement(layout, vw, vh, m);
    if (a) return a;
  }
  if (layout.arrangement === 'focused' || layout.arrangement === 'split') return focusedArrangement(layout, vw, vh, m);
  return autoArrangement(layout, vw, vh, m);
}

/** The same arrangement in the window minus `reserve`, or null where macOS would not make room (canReserveSidechat). */
function carvedArrangement(plain: Arranged, layout: OrganicLayout, vw: number, vh: number, m: OrganicMetrics,
  reserve: number, parent: ConvId, carve: OrganicMetrics): Arranged | null {
  let c: Arranged | null;
  if (plain.arrangement === 'auto') {
    const room = vw - reserve;
    if (room <= 0) return null;
    c = { ...autoArrangement(layout, room, vh, carve), m };
    const full = c.columns[c.fulls.indexOf(true)];
    if (!full || full.w < PANE.carve.fullMin) return null;
    // Making room never sends LL and the planets up into the rail above the inputs.
    if (c.lifted && !plain.lifted) return null;
  } else {
    const room = vw - reserve;
    if (room <= 0) return null;
    // A Split makes room only if all segments keep their 220 inputs beside the pane (macOS canReserveSidechat: no room
    // for a Split without separate inputs); otherwise the pane stands over the window.
    if (plain.arrangement === 'split') c = splitArrangement(layout, room, vh, m);
    else {
      c = focusedArrangement(layout, room, vh, m);
      // The capsule keeps its floor and the planets beside it their size (no closing up to make room).
      if (c.columns[0].w < PANE.focusedMin || c.dock.some(d => d.rect.w < m.orb - 0.5)) return null;
    }
  }
  // The same columns stay on screen (nothing goes to the Dock to make room), the parent among them.
  if (!c || c.arrangement !== plain.arrangement || c.shown.join('\u0001') !== plain.shown.join('\u0001')) return null;
  return c.shown.includes(parent) ? c : null;
}

function paneArrangement(layout: OrganicLayout, vw: number, vh: number, m: OrganicMetrics, pane: PaneSpec): Arranged | null {
  if (!layout.columns.includes(pane.parent)) return null;
  const reserve = PANE.w + m.gap;
  const plain = plainArrangement(layout, vw, vh, m);
  // Auto tries the window's own proportions first (a wide window keeps its briefs and inputs), then the squeeze.
  const carves: OrganicMetrics[] = plain.arrangement === 'auto'
    ? [{ ...m, fullMin: PANE.carve.fullMin }, { ...m, ...PANE.carve }] : [m];
  for (const carve of carves) {
    const carved = carvedArrangement(plain, layout, vw, vh, m, reserve, pane.parent, carve);
    // Made room only if every input in the row keeps its floor and clears every planet, the Earth and LL; otherwise
    // the pane stands over the window (macOS's fallback).
    if (!carved) continue;
    const a = placePane(layout, vw, m, pane, carved, true, reserve);
    if (a && dockRowClear(a) && planetsOffEdges(a, plain, vw)) return a;
  }
  return placePane(layout, vw, m, pane, plain, false, reserve);
}

/** Every input of the Dock row (the pane's too) at least PANE.carve.lastBarMin wide (a full one fullBarMin: its
 *  controls need the room) and clear of every body there. */
function dockRowClear(a: Arranged): boolean {
  const bodies: Rect[] = [a.me, ...a.dock.map(d => d.rect), ...(a.browserOrb ? [a.browserOrb] : [])];
  const margin = 4;
  return a.shown.every((id, i) => {
    const bar = columnAt(id, a.columns[i].x, a.columns[i].w, a.forms[i], a.fulls[i], a.slots[i]).bar;
    const b = a.slots[i].pane ? paneBar(bar) : bar;
    if (b.w < (a.fulls[i] ? PANE.carve.fullBarMin : PANE.carve.lastBarMin)) return false;
    // Focused carries LL inside its capsule's left end: that one is meant to be there.
    const own = a.slots[i].embedsLL ? bodies.slice(1) : bodies;
    return own.every(o => o.x >= b.x + b.w + margin || o.x + o.w <= b.x - margin || o.y >= b.y + b.h || o.y + o.h <= b.y);
  });
}

/** Making room pushes no planet (with its satellites and badge, ORB_REACH) nearer the window's edges than the inset,
 *  or nearer than it already was without the pane (Auto's bank ends at the inset itself). The Earth too. */
function planetsOffEdges(a: Arranged, plain: Arranged, vw: number): boolean {
  const room = (r: Rect) => Math.min(r.x - ORB_REACH, vw - (r.x + r.w + ORB_REACH));
  const before = new Map(plain.dock.map(d => [d.id, room(d.rect)]));
  const ok = (r: Rect, was: number | undefined) => room(r) >= Math.min(a.m.inset, was ?? a.m.inset) - 0.5;
  return a.dock.every(d => ok(d.rect, before.get(d.id)))
    && (!a.browserOrb || ok(a.browserOrb, plain.browserOrb ? room(plain.browserOrb) : undefined));
}

function placePane(layout: OrganicLayout, vw: number, m: OrganicMetrics, pane: PaneSpec, base: Arranged,
  carved: boolean, reserve: number): Arranged | null {
  const pi = base.shown.indexOf(pane.parent);
  if (pi < 0) return null;
  const n = base.shown.length;
  const beside = carved;
  const w = carved ? PANE.w : Math.min(PANE.w, vw - 2 * m.inset);
  const s0 = base.slots[0];
  // Where the pane stands and who moves for it: beside the parent in Auto (the columns after it move by the reserve),
  // else at the window's right end.
  // A lone column (Auto down to one) has the pane on its right like any other: on its left it would stand over LL.
  const parent = base.columns[pi];
  const seam = pi === n - 1 && n > 1 ? 'before' : 'after';
  let at = seam === 'after' ? pi + 1 : pi;
  let px = seam === 'after' ? parent.x + parent.w + m.gap : parent.x;
  if (beside) {
    // Focused's reading column can be narrower than its composer. Place both surfaces clear of the parent glass.
    if (base.arrangement === 'focused') px = Math.max(px, (base.slots[pi].barRight ?? 0) + m.gap);
  } else {
    // The reserved layout did not fit. Keep the pane at the parent edge and above the Dock.
    px = clamp(seam === 'after' ? parent.x + parent.w - w : parent.x, m.inset, vw - m.inset - w);
    at = pi + 1;
  }
  // The Dock bank (and the Earth) sit under the last column: they move with it when the pane comes before it, and
  // stay under the parent when the pane comes after the last one.
  const bankMoves = beside && at < n;
  const moves = (i: number) => beside && i >= at;
  let columns = base.columns.map((c, i) => (moves(i) ? { ...c, x: c.x + reserve } : c));
  let slots = base.slots.map((s, i) => (moves(i) ? {
    ...s,
    barLeft: s.barLeft !== undefined ? s.barLeft + reserve : undefined,
    barReach: s.barReach !== undefined ? s.barReach + reserve : undefined,
    barRight: s.barRight !== undefined ? s.barRight + reserve : undefined,
  } : s));
  let covers: ConvId | null = null;
  if (!carved) {
    const overlap = (c: Rect) => Math.max(0, Math.min(px + w, c.x + c.w) - Math.max(px, c.x));
    let most = 0.4;
    base.shown.forEach((id, i) => {
      const c = columns[i];
      const o = c.w > 0 ? overlap(c) / c.w : 0;
      if (id !== pane.parent && o >= most) { most = o; covers = id; }
    });
    // Leave the readable portion on the far side of the pane. At very narrow sizes the pane overlays the text.
    columns = columns.map(c => {
      if (overlap(c) <= 0) return c;
      const left = px - m.gap - c.x, right = c.x + c.w - (px + w + m.gap);
      if (Math.max(left, right) < (base.arrangement === 'split' ? SPLIT_MIN_INPUT : PANE.focusedMin)) return c;
      return left >= right ? { ...c, w: left } : { ...c, x: px + w + m.gap, w: right };
    });
    slots = slots.map((s, i) => {
      const c = base.columns[i];
      if (columns[i] === c) return s;
      // Its input stays where it was (the pane's composer is above the Dock row).
      const bar = columnAt(base.shown[i], c.x, c.w, base.forms[i], base.fulls[i], s).bar;
      return { ...s, barLeft: bar.x, barReach: bar.x + bar.w };
    });
  }
  // The bank at the right end moves back to where it was; the parked rail and a lifted rail stay by LL.
  const parked = new Set(layout.parked ?? []);
  const dock = !base.lifted && (bankMoves || (beside && base.arrangement === 'focused'))
    ? base.dock.map(d => {
      const stays = base.arrangement === 'auto' ? parked.has(d.id) : d.rect.x < (base.slots[0].barLeft ?? 0);
      return stays ? d : { id: d.id, rect: { ...d.rect, x: d.rect.x + reserve } };
    }) : base.dock;
  const browserOrb = bankMoves && base.browserOrb ? { ...base.browserOrb, x: base.browserOrb.x + reserve } : base.browserOrb;
  // Standing over the window, the pane ends above its own composer, which sits on the column bottom.
  const bottom = carved ? s0.bottom : s0.bottom - PANE.barH - PANE.overlayGap;
  const paneSlot: SlotContext = {
    ...s0, slot: at, first: false, last: at === n, arrangement: base.arrangement, current: false,
    barLeft: undefined, barPadL: PANE.barPad, barPadR: PANE.barPad, barReach: undefined, barRight: undefined, embedsLL: false,
    sepOffset: beside && at < n ? m.gap / 2 : null,
    bottom, rowY: carved ? s0.rowY : s0.bottom - PANE.barH / 2,
    pane: { parent: pane.parent, seam, overlay: !carved },
  };
  const ins = <T,>(list: T[], v: T) => [...list.slice(0, at), v, ...list.slice(at)];
  return {
    ...base,
    shown: ins(base.shown, pane.side),
    columns: ins(columns, { x: px, y: s0.top, w, h: bottom - s0.top }),
    forms: ins(base.forms, { form: 1, split: 0 }),
    fulls: ins(base.fulls, true),
    slots: ins(slots, paneSlot).map((s, i) => ({ ...s, slot: i })),
    dock,
    browserOrb,
    pane: { ...pane, index: at, carved, covers },
  };
}

/** The browser's rail at the Dock's right end (macOS BrowserHostLayout `rail`). */
export const BROWSER_RAIL = 58;

/**
 * Auto with the browser Earth in the Dock: macOS BrowserHostLayout.make lays Auto out in the window minus a 58 px rail
 * at the right and puts the 32 px Earth at the window's inset, centred on the Dock row. Only in Auto, without parked
 * planets, in a window at least 640 x 520, and only while the full column keeps 340; otherwise there is no Earth.
 */
function autoArrangement(layout: OrganicLayout, vw: number, vh: number, m: OrganicMetrics): Arranged {
  if (layout.browserOpen && !(layout.parked?.length) && vw >= 640 && vh >= 520) {
    const a = plainAutoArrangement(layout, vw - BROWSER_RAIL, vh, m);
    const fi = a.fulls.indexOf(true);
    if (fi >= 0 && a.columns[fi].w >= 340) {
      const d = 32;
      return {
        ...a,
        slots: a.slots.map(s => ({ ...s, vh })),
        browserOrb: { x: vw - m.inset - d, y: a.rowY - d / 2, w: d, h: d },
      };
    }
  }
  return plainAutoArrangement(layout, vw, vh, m);
}

export function heldColumns(layout: OrganicLayout, vw: number): number {
  if (layout.arrangement !== 'auto') return 0;
  let s: ReturnType<typeof oc> | null = null;
  try { s = oc(); } catch { return 0; }
  if (!s) return 0;
  const saved = s.editingDraft ? layout.columns.length : s.autoColsOverride;
  if (!saved) return 0;
  return Math.min(saved, layout.columns.length, maxCols(vw));
}

function plainAutoArrangement(layout: OrganicLayout, vw: number, vh: number, m: OrganicMetrics): Arranged {
  const ids = layout.columns;
  // SunHover02: the right reply bar supplies one extra seat while the existing columns hold their positions.
  if (layout.full && layout.full === layout.newChatFull) {
    m = { ...m, lastBarMin: m.lastBarMin - m.orb - m.orbGap };
  }
  // Parked planets (right of LL) are Dock members; the rest of the Dock is the bank at the right end.
  const parked = (layout.parked ?? []).filter(id => layout.dock.includes(id));
  const bank = layout.dock.filter(id => !parked.includes(id));
  const count = ids.length + bank.length;
  const fullIndex = Math.max(0, layout.full ? ids.indexOf(layout.full) : 0);
  // A narrow window keeps fewer columns (AutoLayout.capacity / fit); the full one always stays. Columns the user saved
  // (AUTO · N) stay while the window can hold them (heldColumns, W7-06).
  const hold = heldColumns(layout, vw);
  let r = autoRects(vw, vh, count, fullIndex, m, ids.length, parked.length, hold);
  let shown = ids.slice();
  if (r.columns.length < ids.length) {
    const keep = r.columns.length;
    const full = ids[fullIndex];
    shown = ids.filter(id => id !== full).slice(0, keep - 1);
    shown.splice(Math.min(fullIndex, shown.length), 0, full);
    r = autoRects(vw, vh, count, shown.indexOf(full), m, keep, parked.length, hold);
  }
  shown = shown.slice(0, r.columns.length);
  const dockIds = [...parked, ...ids.filter(id => !shown.includes(id)), ...bank];
  const n = shown.length;
  const bottom = m.topInset + (r.columns[0]?.h ?? 0);
  return {
    m, arrangement: 'auto', shown, columns: r.columns, rowY: r.rowY, me: r.me, lifted: r.lifted,
    forms: shown.map((_, i) => ({ form: i === r.fullColumn ? 1 : 0, split: 0 })),
    fulls: shown.map((_, i) => i === r.fullColumn),
    slots: shown.map((id, i) => ({
      slot: i, first: i === 0, last: i === n - 1, arrangement: 'auto' as const, current: id === shown[r.fullColumn],
      barLeft: i === 0 ? r.barsLeft : undefined, barPadL: 0, barPadR: 0,
      barRight: i === n - 1 ? r.lastBarRight : undefined,
      embedsLL: false, sepOffset: m.gap / 2, rowY: r.rowY, top: m.topInset, bottom, vh, m,
    })),
    dock: dockIds.map((id, i) => ({
      id, rect: r.orbs[i] ?? { x: r.orbsLeft + i * (m.orb + m.orbGap), y: r.rowY - m.orb / 2, w: m.orb, h: m.orb },
    })),
  };
}

function focusedArrangement(layout: OrganicLayout, vw: number, vh: number, m: OrganicMetrics): Arranged {
  const id = layout.arrangement === 'focused' ? layout.columns[0] : (layout.full ?? layout.columns[0]);
  const others = [...layout.columns, ...layout.dock].filter(x => x !== id);
  const l = Math.floor(others.length / 2), r = others.length - l;
  const rowY = vh - m.bottomInset - m.barHeight / 2;
  const embedded = Math.min(m.me, m.barHeight - 4);
  const content = Math.max(0, vw - 2 * m.inset);
  const reserve = Math.max(l, r) * (m.orb + m.orbGap) + m.orbGap;
  const available = Math.max(320, content - 2 * reserve);
  const per = Math.round(Math.max(220, Math.min(768, available)));
  const x0 = Math.round((vw - per) / 2);
  const top = m.topInset, bottom = rowY - m.barHeight / 2 - m.dockGap;
  const column = { x: x0, y: top, w: per, h: Math.max(0, bottom - top) };
  // The capsule between the banks at full size; never under its floor (FocusLayout's minimum for one segment): the
  // banks give the room back in proportion and close up.
  let barLeft = bankEnd(l, m), barRight = vw - bankEnd(r, m);
  const short = FOCUSED_MIN - (barRight - barLeft);
  if (short > 0) {
    const lw = barLeft - m.inset, rw = vw - m.inset - barRight;
    if (lw + rw > 0) { barLeft -= (short * lw) / (lw + rw); barRight += (short * rw) / (lw + rw); }
  }
  const banks = bankBeside(others, barLeft, barRight, vw, rowY, m);
  barLeft = banks.barLeft; barRight = banks.barRight;
  const me = { x: barLeft + (m.barHeight - embedded) / 2, y: rowY - embedded / 2, w: embedded, h: embedded };
  return {
    m, arrangement: 'focused', shown: [id], columns: [column], rowY, me,
    forms: [{ form: 1, split: 0 }], fulls: [true],
    slots: [{
      slot: 0, first: true, last: true, arrangement: 'focused', current: true,
      barLeft, barPadL: 0, barPadR: 0, barReach: barRight, barRight,
      embedsLL: true, sepOffset: null, rowY, top, bottom, vh, m,
    }],
    dock: banks.dock,
  };
}

/** Focused's capsule floor (macOS FocusLayout `minimum` for one segment; PANE.focusedMin is the same 320). */
const FOCUSED_MIN = 320;

/** Where a capsule's end stands beside a bank of `count` planets at full size (the outer one at the window's inset
 *  plus its badge's reach, ORB_REACH: director 11-27, s13); with no planets, at the inset itself. */
function bankEnd(count: number, m: OrganicMetrics) {
  return count ? m.inset + ORB_REACH + count * (m.orb + m.orbGap) : m.inset;
}

/**
 * L6 (R19, L6-03): the Dock planets of Focused and Split, the first half left of the capsule and the rest right of it
 * in screen order, each bank from the capsule's end out to the window's inset. Planets that would run past it close
 * up to 0.6 of their size, then overlap (macOS FocusLayout.side); both banks then take the smaller size, the capsule
 * taking the room that frees, so the two sides read alike and the outer margins stay equal.
 */
function bankBeside(bank: ConvId[], barLeft: number, barRight: number, vw: number, rowY: number, m: OrganicMetrics,
  edge = m.inset + ORB_REACH) {
  const l = Math.floor(bank.length / 2), r = bank.length - l;
  const step = m.orb + m.orbGap;
  const side = (count: number, room: number) => {
    const span = count * m.orb + Math.max(0, count - 1) * m.orbGap;
    if (count === 0 || span <= room) return { size: m.orb, step };
    const scale = Math.max(0, room) / span;
    if (scale >= 0.6) return { size: m.orb * scale, step: step * scale };
    const size = m.orb * 0.6;
    return { size, step: count > 1 ? Math.max(0, room - size) / (count - 1) : 0 };
  };
  let L = side(l, barLeft - m.orbGap - edge), R = side(r, vw - edge - barRight - m.orbGap);
  const span = (count: number, s: { size: number; step: number }) => (count ? s.size + (count - 1) * s.step : 0);
  if (l && r && Math.abs(L.size - R.size) > 0.01) {
    if (L.size < R.size) { R = L; barRight = vw - edge - span(r, R) - m.orbGap; }
    else { L = R; barLeft = edge + span(l, L) + m.orbGap; }
  }
  const dock: Arranged['dock'] = [];
  // Left bank in screen order: the last of them is the nearest to the capsule.
  bank.slice(0, l).forEach((oid, i) => {
    const cx = barLeft - m.orbGap - L.size / 2 - (l - 1 - i) * L.step;
    dock.push({ id: oid, rect: { x: cx - L.size / 2, y: rowY - L.size / 2, w: L.size, h: L.size } });
  });
  bank.slice(l).forEach((oid, k) => {
    const cx = barRight + m.orbGap + R.size / 2 + k * R.step;
    dock.push({ id: oid, rect: { x: cx - R.size / 2, y: rowY - R.size / 2, w: R.size, h: R.size } });
  });
  return { barLeft, barRight, dock };
}

/** macOS FocusLayout.capacity: leave room for the larger bank on both sides, at 60% orb size plus spacing. */
function splitCapacityFor(vw: number, vh: number, members: number, m: OrganicMetrics): number {
  const y = vh - m.bottomInset - m.barHeight;
  if (y <= m.topInset + m.dockGap) return 1;
  const most = Math.floor((Math.max(0, vw - 2 * m.inset) + m.gap) / (SPLIT_MIN_INPUT + m.gap));
  for (let n = Math.min(most, members); n >= 2; n--) {
    const perSide = Math.ceil((members - n) / 2);
    const side = perSide ? m.orbGap + perSide * (m.orb * 0.6 + 4) + 6 : m.inset;
    if (n * SPLIT_MIN_INPUT + (n - 1) * m.gap + 2 * side <= vw) return n;
  }
  return 1;
}

export function splitCapacity(vw: number, vh: number, layout: OrganicLayout): number {
  return splitCapacityFor(vw, vh, layout.columns.length + layout.dock.length, tunedMetrics(vw, vh));
}

/** Whether the window can open a pair. */
export function canSplit(vw: number, vh: number, layout: OrganicLayout = oc().layout): boolean {
  return splitCapacity(vw, vh, layout) >= 2;
}

/** W2-28 / R19: one fused capsule with the dividers at the column separators and LL inside its left end.
 *  Pairs keep the explicit half-window presentation (macOS SplitPresentationLayout). Three or more use the
 *  centered reading widths of FocusLayout, with equal outer margins for the orb banks. */
function splitArrangement(layout: OrganicLayout, vw: number, vh: number, m: OrganicMetrics): Arranged | null {
  const { columns: shown, dock: bank } = layout;
  const n = shown.length;
  if (n < 2 || n > splitCapacityFor(vw, vh, n + bank.length, m)) return null;
  const l = Math.floor(bank.length / 2), r = bank.length - l;
  const y = vh - m.bottomInset - m.barHeight;
  const rowY = y + m.barHeight / 2;
  const side = (vw - n * SPLIT_MIN_INPUT - (n - 1) * m.gap) / 2;
  // At the capacity limit the larger bank still fits at 60% with 4 px between orbs. Give up edge padding first.
  const bankFloor = r * (m.orb * 0.6) + Math.max(0, r - 1) * 4;
  const edge = r ? Math.min(m.inset + ORB_REACH, side - m.orbGap - bankFloor) : m.inset;
  const end = (count: number) => count ? Math.min(side, edge + count * (m.orb + m.orbGap)) : edge;
  const banks = bankBeside(bank, end(l), vw - end(r), vw, rowY, m, edge);
  const { barLeft, barRight } = banks;
  const embedded = Math.min(m.me, m.barHeight - 4);
  const gap = n === 2 ? 0 : m.gap;
  const reserve = Math.max(barLeft, vw - barRight);
  const per = n === 2 ? vw / 2 : Math.min(740, (vw - 2 * reserve - (n - 1) * gap) / n);
  const start = (vw - n * per - (n - 1) * gap) / 2;
  const top = m.topInset, bottom = y - m.dockGap;
  const columns = shown.map((_, i) => ({ x: start + i * (per + gap), y: top, w: per, h: bottom - top }));
  const current = layout.full && shown.includes(layout.full) ? layout.full : shown[0];
  return {
    m, arrangement: 'split', shown, columns, rowY,
    me: { x: barLeft + (m.barHeight - embedded) / 2, y: rowY - embedded / 2, w: embedded, h: embedded },
    forms: shown.map(() => ({ form: 1, split: 1 })), fulls: shown.map(() => true),
    slots: shown.map((id, i) => ({
      slot: i, first: i === 0, last: i === n - 1, arrangement: 'split' as const, current: id === current,
      // Segments meet at the column edges; the first starts at the capsule's left end (LL in it), the last ends at
      // its right end.
      barLeft: i === 0 ? barLeft : undefined, barPadL: -gap / 2, barPadR: -gap / 2,
      barReach: i === n - 1 ? barRight : undefined, barRight: i === n - 1 ? barRight : undefined,
      embedsLL: i === 0, sepOffset: gap / 2, rowY, top, bottom, vh, m,
    })),
    dock: banks.dock,
  };
}


/** `pane`: the sidechat pane to make room for; by default the store's (layout/sidechat.ts), so every caller agrees.
 *  `vw` is the window width. */
export function computeGeometry(layout: OrganicLayout, vw: number, vh: number, tide?: DockTideSlot | null,
  pane: PaneSpec | null = currentPaneSpec(), ll: LLTideSlot | null = currentLLTide()): OrganicGeometry {
  const a = arrangement(layout, vw, vh, tide, pane, ll);
  const { m } = a;
  const all = a.shown.map((id, i) => columnAt(id, a.columns[i].x, a.columns[i].w, a.forms[i], a.fulls[i], a.slots[i]));
  const columns = all.filter((_, i) => !a.slots[i].pane);
  const pg = a.pane ? all[a.pane.index] : null;
  return {
    viewport: { w: vw, h: vh },
    metrics: m,
    arrangement: a.arrangement,
    columns,
    separators: all.flatMap(c => (c.separator ? [c.separator] : [])),
    dockRow: { x: 0, y: a.rowY - m.barHeight / 2, w: vw, h: m.barHeight },
    ...(a.lifted ? { dockRailTop: a.me.y + (a.me.h + m.orb) / 2 - DOCK_MAGNIFIED_DIAMETER - ORB_REACH } : {}),
    ll: { cx: a.me.x + a.me.w / 2, cy: a.me.y + a.me.h / 2, d: a.me.w },
    dockOrbs: a.dock.map(o => ({ id: o.id, cx: o.rect.x + o.rect.w / 2, cy: o.rect.y + o.rect.h / 2, d: o.rect.w })),
    columnIds: a.shown.filter((_, i) => !a.slots[i].pane),
    ...(a.pane && pg ? { sidechat: {
      parent: a.pane.parent, side: a.pane.side, pane: pg.frame, bar: paneBar(pg.bar), carved: a.pane.carved,
      covers: a.pane.covers,
    } } : {}),
    ...(a.tide ? { dockTide: a.tide } : {}),
    ...(a.llIsland ? { llIsland: a.llIsland } : {}),
    ...(a.browserOrb ? { browserOrb: { cx: a.browserOrb.x + a.browserOrb.w / 2, cy: a.browserOrb.y + a.browserOrb.h / 2, d: a.browserOrb.w } } : {}),
  };
}
