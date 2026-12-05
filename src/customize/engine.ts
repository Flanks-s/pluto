// Orb detail (R10): the frame loop of PanelsOrbital02.dc.html (class Component), ported nearly line by line. The
// React view renders the markup; this engine owns the springs and writes every place and size into the DOM each
// frame, exactly as the board does. What changed from the board, and only that:
// - REST is where our header planet and capsule really are (measured), not the board's fixed 311.5 / 52 / 56; the
//   stage stands at our column (macOS FunctionPanelGeometry: centred on the column, inside the window).
// - The planet is our textured body (no glyph, no water: the lit side is the context, user M01); a body change swaps
//   by blur like the board's glyph, a colour change moves --id (rim, tracks, beads, satellites).
// - Sub-agents, their lines and states come from the store; Stop writes the store. Library / Background / Outputs are
//   the board's sample content (src/customize/sample.ts).
// - The left track carries the menu items the board has no place for, in one of three variants (variants.ts).
// - Scenes, scripts, Replay and the viewer strip are not ported.
// Owner: L3.
import { BLK_MAX, EDIT_PICKERS, MANAGEMENT_BEADS, beadLayout, groupedBeads,
  type BeadDef, type MenuId, type PickerId, type TrackLayout } from './variants';
import { fitRail, inRailZone, railArc, railFade, railNormal, railPoint, railSlot, railX, railZoom, type RailFit,
  type RRect } from './leftTrack';
import { wheelFeed, wheelFlush, wheelState, type WheelInput } from './railWheel';
import { T as TASKS, COV, SHELF, type BgTask } from './sample';
import { formatDuration } from './duration';
import { t as tNow, type Msg } from '../i18n';
import { captionDrop } from '../organic/layout/caption';

export interface Spr { v: number; d: number }
const S = (v: number): Spr => ({ v, d: 0 });
interface Shape { x: Spr; y: Spr; w: Spr; h: Spr; r: Spr }
interface Box { x: number; y: number; w: number; h: number; r: number }
const shape = (x: number, y: number, w: number, h: number, r: number): Shape =>
  ({ x: S(x), y: S(y), w: S(w), h: S(h), r: S(r) });

/** Tabs (board FN): label (an English msgid, translated where it is drawn), width when it swells under the pointer in
 *  the tucked row, icon. */
export const FN: readonly { id: 'overview' | 'library' | 'files' | 'background' | 'outputs'; label: Msg; w: number;
  icon: string }[] = [
  { id: 'overview', label: 'Overview', w: 108,
    icon: 'M9.8 7a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0zM1.6 9.6C3.8 10.4 10 8.4 12.4 4.4' },
  { id: 'library', label: 'Library', w: 92, icon: 'M2 3h10v8H2zM2 9.2l2.8-2.8 2.2 2.2 1.6-1.6L12 10' },
  { id: 'files', label: 'Files', w: 76, icon: 'M4 1.8h4l2.8 2.8v7.6H4zM8 1.8v2.8h2.8' },
  { id: 'background', label: 'orbtab|Background', w: 120,
    icon: 'M1.6 7a3 3 0 0 1 3-3h4.8a3 3 0 0 1 0 6H4.6a3 3 0 0 1-3-3zM4.4 7h3' },
  { id: 'outputs', label: 'Outputs', w: 92, icon: 'M7 8.5V2M4.6 4.2 7 1.8l2.4 2.4M2.2 8v3.6h9.6V8' },
];
export type OrbTabId = typeof FN[number]['id'];

export type SubRun = 'run' | 'done' | 'stop';
/** One sub-agent on the right track, as the view hands it in (from the store). */
export interface SubSlot {
  id: string;
  title: string;
  st: SubRun;
  lines: string[];
  startedAt?: number;
  frozenAt?: number
}

/** What the view hands the engine on every render. */
export interface OrbData {
  /** Selections on the fans (index into the catalogues; -1 = not one of them). */
  pl: number; col: number; nt: number; nPl: number; nCol: number;
  subs: SubSlot[];
  ctx: number;
  deckN: number;
  sampleContent: boolean;
  liveCounts?: (string | number)[];
  /** Worked seconds (live while running). */
  worked: () => number;
  variant: 'A' | 'B' | 'C';
  menu: MenuId[];
}

/** Where things are, in stage coordinates (the stage's left is the window x the view gives the stage). */
export interface StageGeo {
  rest: { cx: number; top: number; d: number; isl: number; capW: number };
  panelBottom: number; sun: { x: number; y: number }; seat: { x: number; y: number; d: number };
  w: number; h: number;
  /** The stage's left and the overlay host's top in window px: the left rail's safe edges are the window's (W5-31). */
  stageLeft: number; hostTop: number;
  /** The window's width (S0402-03: where the Windows caption buttons' corner starts, layout/caption.ts). */
  windowW: number;
}

export interface OrbState {
  mode: 'rest' | 'panel'; fn: number; hot: number; ambH: number; cf: string; cov: number; top: number;
  opt: PickerId | null; tip: string; pinned: boolean; arch: boolean; settled: boolean; subHot: number; pin: number;
  bgStop: Record<number, number>; bgRe: Record<number, number>; bgExp: number; fan: boolean; shelf: number;
  compacted: { from: number; to: number } | null; acks: Record<string, number>; ackUntil: number;
}

interface Els {
  goo: HTMLElement; real: HTMLElement; clip: HTMLElement; gi: HTMLElement; title: HTMLElement; row: HTMLElement;
  restcap: HTMLElement | null;
  name: HTMLInputElement; meas: HTMLElement; orb: HTMLElement; gl: HTMLElement[]; sep: SVGPathElement | null;
  small: HTMLElement; large: HTMLElement; pct: HTMLElement; pctl: HTMLElement; obtn: HTMLElement;
  dock: HTMLElement; tl: SVGPathElement; tlg: SVGLinearGradientElement | null; tr: SVGPathElement;
  pane: (HTMLElement | null)[]; chip: HTMLElement[]; gc: HTMLElement[]; gx: HTMLElement[]; cnt: HTMLElement[];
  cap: (HTMLElement | null)[]; capf: (HTMLElement | null)[]; capm: (HTMLElement | null)[];
  sat: ({ n: HTMLElement; disc: HTMLElement; globe: HTMLElement } | null)[]; stide: (HTMLElement | null)[];
  gb: HTMLElement[]; blk: (HTMLElement | null)[]; hist: (HTMLElement | null)[]; lines: (HTMLElement | null)[];
  bead: (HTMLElement | null)[]; bi: (HTMLElement | null)[];
  pl: (HTMLElement | null)[]; cd: (HTMLElement | null)[]; nt: (HTMLElement | null)[]; mi: (HTMLElement | null)[];
}

/** The orb detail on screen (drivers read it), and the debug speed (1 = 1x, .25 = a quarter). */
export const liveRef: { e: OrbEngine | null } = { e: null };
export const orbSpeed = { v: 1 };

// FunctionPanelView.hoverSubagent: dwell when changing rows, hold a little longer when leaving the track.
const SUB_HOVER = { enter: 0.05, leave: 0.13 };
type SubPointer = { x: number; y: number; time: number };

export function subHitIndex(target: Element | null) {
  const row = target?.closest<HTMLElement>('[data-blk], [data-sat]');
  return row ? Number(row.dataset.blk ?? row.dataset.sat) : -1;
}

export class OrbEngine {
  // Geometry, in points (board constructor). REST comes from the view (our header), OPEN is the board's.
  OPEN = { cx: 170, isl: 170, top: 40, d: 150 };
  CAP = { w: 188, h: 32, r: 16 }; ARCH_W = 150; CAP_MIN = 112; CAP_MAX = 320;
  PANEL = { x: 66, w: 491, r: 24, bottom: 728 };
  TUCK = { d: 26, gap: 8, below: 10, lab: 88 };
  GLASS = 0.74;
  RT = { cx: 170, cy: 130, rx: 140, ry: 190, top: 8, bot: 252 };
  OPT = { d: 26, colD: 18, dot: 5, dotHot: 13 };
  // The fans. Planets and colours fit the board's span: our catalogues are longer than the board's nine.
  FANP = { top: 16, pitch: 22, d: 22 };
  FANC = { top: 34, pitch: 20, d: 15 };
  FANN = { top: 82, pitch: 32, d: 24 };
  FANM = { top: 56, pitch: 30, d: 24 };
  BLK = { top: 16, h: 72, gap: 6, eTop: 8, small: 22, eGap: 5, glass: 192, pad: 8, tail: 4, left: 16, w: 284, join: 70 };
  SAT = { lap: 9, tilt: -18 * Math.PI / 180, size: 12, track: 20 };
  // Lyric stagger: [seconds after opening, seconds after closing starts]. Tabs are [first, step]; the card has one.
  G = { orb: [0, 0.2], isl: [0.03, 0.22], rt: [0.14, 0.2], lt: [0.2, 0.14],
    sat: [[0.24, 0.18], [0.31, 0.14], [0.38, 0.1]], tabs: [0.08, 0.03], card: 0.58 };
  BLKD = [460, 530, 600]; PANED = 710;
  // Springs as [response s, damping ratio]. Grown glass: opening, width leads and height follows. Closing, height
  // first.
  K = { rest: [0.34, 0.92, 0.3, 0.96], act: [0.42, 0.84, 0.46, 0.82], tuck: [0.36, 0.84, 0.3, 0.86] };
  SPR = { open: { w: [0.36, 0.8], h: [0.44, 0.82] }, close: { w: [0.4, 0.94], h: [0.3, 0.96] } };

  geo: StageGeo;
  D: OrbData;
  beads: BeadDef[] = [];
  /** The left rail: the original board's arc and stations, fitted to the name capsule when the orb detail opens and
   *  frozen while it is open (W6-11, leftTrack.ts). */
  rail!: RailFit;
  railSet: 'main' | 'manage' = 'main';
  /** How many stations the set is turned by (the wheel turns the buttons past the top end in). */
  railTurn = 0;
  /** Where each bead was drawn last frame (stage px), for the pin's flight and the checks. */
  beadAt: { x: number; y: number; d: number; on: boolean }[] = [];
  /** The wheel over the rail (W6-10, railWheel.ts) and its pending-notch timer. */
  private wheel = wheelState();
  private wheelTimer = 0;
  /** The arc's fade behind the capsule / panel, as last written (key of the occluders' rects). */
  private fadeKey = '';
  private menuKey = '';
  private groupIndex = -1;
  state: OrbState;
  root: HTMLElement | null = null;
  E: Els | null = null;
  onChange: () => void = () => {};
  /** The view: a pane's height changed what the clip needs; the stage reached rest after closing. */
  onRest: () => void = () => {};

  orb: { cx: Spr; top: Spr; d: Spr };
  readonly restDiameter: number;
  ix = S(311); iw = S(188); capW = 188; meas0 = 0;
  C: Shape[]; tg: Box[]; W: number[];
  X: (Shape & { vis: boolean })[];
  B: { y: Spr; h: Spr; gw: Spr; gh: Spr; kick: Spr }[];
  /** S0402-03: how much lower the right track's blocks start, so that none of them (nor a grown glass) reaches under
   *  the Windows caption buttons when the stage stands at the window's right. 0 on macOS and wherever it is clear. */
  readonly capDrop: number;
  se: Spr[]; bmp: Spr[];
  /** Per bead: e entry (rim -> station), v its angle on the rail, d size, z hover zoom, m in the shown set. */
  BD: { e: Spr; v: Spr; d: Spr; z: Spr; m: Spr }[] = [];
  FP: { e: Spr; y: Spr; s: Spr }[] = []; FC: { e: Spr; y: Spr; s: Spr }[] = [];
  FT: { e: Spr; y: Spr; s: Spr }[]; FM: { e: Spr; y: Spr; s: Spr }[] = [];
  trk = { l: S(0), r: S(0) };
  th = 0.6; satW = 1; clock = 0; tickT = 0; ph = 99; optT = 99; optPrev: OrbState['opt'] = null;
  prog: Record<number, number> = { 0: 0.64, 1: 0.22 }; frozen: Record<string, number> = {};
  a = S(0); q = S(0); gs: { t: number; from: number; to: number } | null = null; tilt = -1;
  hoverWant = -1; hoverT = 0; fresh: number[] = [-1, -1, -1]; lineH: number[] = [0, 0, 0];
  private subPointer: SubPointer | undefined;
  faceKey = 'ctx'; faceK = 1; faceOut = false; faceSw = ''; subP: number[] = [50, 50, 50];
  lastLines: number[] = [0, 0, 0]; lastK = -1; closing = false; restSent = false; raf = 0;
  /** S0102-10: the frame loop sleeps at rest (busy: something moved or waits on time in the last frame). */
  busy = true; private running = false; private loop: FrameRequestCallback | null = null; private last = -1;
  private skip = 2; private restClock = 0; private restAt = 0;
  /** The last value tick() wrote per element (style reads come back normalised: 64.0% reads as 64%). */
  private wrote = new WeakMap<Element, string>();
  measureRest: (() => StageGeo['rest'] | null) | null = null;

  constructor(geo: StageGeo, data: OrbData, readonly trackLayout: TrackLayout,
    initial: Partial<OrbState>) {
    this.geo = geo; this.D = data;
    const R = geo.rest;
    this.PANEL.bottom = geo.panelBottom;
    this.state = { mode: 'rest', fn: 0, hot: -1, ambH: -1, cf: 'all', cov: -1, top: 0, opt: null, tip: '', pinned: false,
      arch: false, settled: false, subHot: -1, pin: -1, bgStop: {}, bgRe: {}, bgExp: -1, fan: false, shelf: 0,
      compacted: null, acks: {}, ackUntil: 0, ...initial };
    this.orb = { cx: S(R.cx), top: S(R.top), d: S(R.d) };
    this.restDiameter = R.d;
    this.ix = S(R.isl); this.iw = S(R.capW);
    const cy = R.top + R.d - 4;
    this.C = FN.map(() => shape(R.isl - 24, cy + 6, 48, 20, 10));
    this.tg = FN.map(() => ({ x: R.isl - 24, y: cy + 6, w: 48, h: 20, r: 10 })); this.W = FN.map(() => 0);
    this.X = [0, 1, 2, 3].map(() => Object.assign(shape(R.isl, cy, 20, 10, 5), { vis: false }));
    // A block's right edge is at most the track's widest point plus the block (the glass grows from eTop). 8 px below
    // the corner (OC Main 12-04): Windows paints Close's 36 px red hover there, 8 is our usual distance from chrome.
    const T = this.RT, B0 = this.BLK;
    this.capDrop = captionDrop({ x0: geo.stageLeft, y0: geo.hostTop + B0.eTop,
      x1: geo.stageLeft + T.cx + T.rx - B0.left + B0.w, y1: geo.hostTop + T.bot }, geo.windowW, 8);
    this.B = [0, 1, 2].map(i => ({ y: S(B0.top + this.capDrop + i * (B0.h + B0.gap)), h: S(B0.h), gw: S(0),
      gh: S(0), kick: S(0) }));
    this.se = [0, 1, 2].map(() => S(0)); this.bmp = [0, 1, 2].map(() => S(0));
    this.FT = [0, 1, 2].map((_, j) => ({ e: S(0), y: S(this.FANN.top + j * this.FANN.pitch), s: S(1) }));
    this.setData(data);
    this.refit();
  }

  /** Grouped: the ≡ bead and the menu (main), or the ≡ bead, Pin and Archive (manage). Flat: every bead. */
  rankIn(i: number, set = this.railSet) {
    if (this.trackLayout !== 'grouped') return i;
    if (i === 0) return 0;
    if (i < MANAGEMENT_BEADS) return set === 'manage' ? i : -1;
    return set === 'main' ? i - MANAGEMENT_BEADS + 1 : -1;
  }
  setLength(set = this.railSet) {
    if (this.trackLayout !== 'grouped') return this.beads.length;
    return set === 'manage' ? MANAGEMENT_BEADS : this.beads.length - MANAGEMENT_BEADS + 1;
  }
  get railTurnMax() { return Math.max(0, this.setLength() - this.rail.stations.length); }
  /** A bead's station in the shown set, turned (its y on the rail; null: not in the set). Rank 0 (≡) is the lowest. */
  stationY(i: number) {
    const r = this.rankIn(i);
    return r < 0 ? null : this.rail.yLow - (r - this.railTurn) * this.rail.pitch;
  }
  /** Where a bead stands from the top of the arc, in stations (0: the top station; negative: waiting past it). The
   *  board's stagger runs top to bottom (W6-09: G.bead open .4 / .45 / ... top first, close .1 / .08 / ... top last). */
  fromTop(i: number) {
    const y = this.stationY(i);
    return y === null ? 0 : Math.round((y - this.rail.yHigh) / this.rail.pitch);
  }

  /** The name capsule where it stands open (stage px). */
  openCap(w = this.capW): RRect {
    const O = this.OPEN;
    return { x: O.isl - w / 2, y: O.top + O.d - 4, w, h: this.CAP.h, r: this.CAP.r };
  }
  /** Fit the rail (the board's, W6-11) to this opening's name capsule. Everything that happens while it is open
   *  (hover, zoom, a resize, the manage set, a new button, a rename) keeps this fit; only the arc's fade follows the
   *  capsule. */
  refit() {
    this.rail = fitRail({
      cap: this.openCap(), beadD: Math.max(...this.beads.map(b => b.d), 1), hostTop: this.geo.hostTop,
    });
    this.railSet = 'main'; this.railTurn = 0; this.wheel = wheelState();
    this.BD.forEach((b, i) => {
      const y = this.stationY(i), on = y !== null;
      if (b.e.v < 0.02) { if (on) b.v = S(y); b.m = S(on ? 1 : 0); }
    });
    if (this.E) {
      const path = this.railPath();
      if (this.E.tl.getAttribute('d') !== path) this.E.tl.setAttribute('d', path);
    }
  }
  railPath() { return railArc(this.rail); }

  /** ≡: switch between the main buttons and the manage set on the same arc (the arc does not move). */
  toggleRailSet() {
    if (this.trackLayout !== 'grouped') return;
    this.railSet = this.railSet === 'main' ? 'manage' : 'main';
    this.railTurn = 0; this.wheel = wheelState();
    this.setState({ tip: this.state.tip === 'b0' ? 'b0' : '' });
  }
  /** Turn the set by whole stations (board ↑ / ↓ and the wheel). */
  turnRail(by: number) {
    const next = this.clamp(this.railTurn + by, 0, this.railTurnMax);
    if (next === this.railTurn) return false;
    this.railTurn = next;
    if (this.state.tip.startsWith('b')) this.setState({ tip: '' }); else this.onChange();
    return true;
  }
  /** Is this point (stage px) over the rail while it takes the wheel? The view stops the page's own scroll there. */
  overRail(x: number, y: number) {
    return this.state.mode === 'panel' && !this.state.opt && inRailZone(this.rail, x, y);
  }
  /** The wheel over the rail (W6-10, railWheel.ts): a mouse notch turns exactly one station, a trackpad's stream
   *  adds up and its momentum never flings. Returns whether the event was the rail's. */
  wheelRail(x: number, y: number, e: WheelInput, page = 300) {
    if (!this.overRail(x, y)) return false;
    const r = wheelFeed(this.wheel, e, page);
    if (r.steps) this.turnRail(r.steps);
    if (r.wait) {
      clearTimeout(this.wheelTimer);
      const at = e.t + r.wait;
      this.wheelTimer = window.setTimeout(() => {
        const n = wheelFlush(this.wheel, Math.max(at, performance.now()));
        if (n && this.state.mode === 'panel') this.turnRail(n);
      }, r.wait + 1);
    }
    return true;
  }
  /** Keyboard focus on a bead past an end turns it onto the arc. */
  revealBead(i: number) {
    const r = this.rankIn(i);
    if (r < 0) return;
    if (r < this.railTurn) this.turnRail(r - this.railTurn);
    else {
      const top = this.railTurn + this.rail.stations.length - 1;
      if (r > top) this.turnRail(r - top);
    }
  }

  private setMenu(d: OrbData) {
    const key = d.menu.join(',');
    if (this.beads.length && key === this.menuKey) return;
    this.menuKey = key;
    const grouped = this.trackLayout === 'grouped';
    const beads = grouped ? groupedBeads(d.menu) : beadLayout(d.variant, d.menu);
    this.groupIndex = !grouped && d.variant === 'A' && d.menu.length ? beads.length - d.menu.length : -1;
    const old = new Map(this.beads.map((b, i) => [b.id, this.BD[i]]));
    const live = this.state.mode === 'panel' && this.ph > 0.6;
    this.beads = beads;
    this.BD = this.beads.map((b, i) => old.get(b.id) ?? {
      e: S(live ? 1 : 0), v: S(this.rail ? this.stationY(i) ?? this.rail.yLow : 0), d: S(b.d), z: S(1), m: S(0),
    });
    if (!grouped && d.variant === 'C') {
      this.FM = d.menu.map((_, i) => ({ e: S(0), y: S(this.FANM.top + i * this.FANM.pitch), s: S(1) }));
    }
    if (this.state.tip.startsWith('b') || this.state.tip.startsWith('m')) this.state = { ...this.state, tip: '' };
  }

  /** New data from the store (every render). Fans are sized to the catalogues; new sub-agent lines lift the others. */
  setData(d: OrbData) {
    this.D = d;
    this.setMenu(d);
    if (this.FP.length !== d.nPl) {
      const span = 176, pitch = Math.min(22, span / Math.max(1, d.nPl - 1));
      this.FANP = { top: 16, pitch, d: Math.min(22, pitch) };
      this.FP = Array.from({ length: d.nPl }, (_, j) => ({ e: S(0), y: S(this.FANP.top + j * pitch), s: S(1) }));
    }
    if (this.FC.length !== d.nCol) {
      const span = 160, pitch = Math.min(20, span / Math.max(1, d.nCol - 1));
      this.FANC = { top: 34, pitch, d: Math.min(15, pitch - 1.5) };
      this.FC = Array.from({ length: d.nCol }, (_, j) => ({ e: S(0), y: S(this.FANC.top + j * pitch), s: S(1) }));
    }
    d.subs.forEach((u, i) => {
      const n = u.lines.length;
      if (this.lastLines[i] && n > this.lastLines[i]) { this.fresh[i] = n - 1; this.bmp[i].d += 2.4; }
      this.lastLines[i] = n;
    });
  }

  setState(p: Partial<OrbState>) { this.state = { ...this.state, ...p }; this.onChange(); }

  sm(x: number) { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); }
  clamp(x: number, a: number, b: number) { return Math.min(b, Math.max(a, x)); }
  sp(s: Spr, t: number, resp: number, zeta: number, dt: number) {
    const w = 2 * Math.PI / resp, n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
    for (let i = 0; i < n; i++) { s.d += (w * w * (t - s.v) - 2 * zeta * w * s.d) * h; s.v += s.d * h; }
    if (Math.abs(t - s.v) < 0.01 && Math.abs(s.d) < 0.05) { s.v = t; s.d = 0; }
    if (s.v !== t || s.d !== 0) this.busy = true;
  }
  fb(el: HTMLElement | null, k: number, R: number, s0: number) {
    if (!el) return;
    el.style.opacity = String(k);
    el.style.filter = k >= 1 || k <= 0 ? 'none' : 'blur(' + ((1 - k) * R).toFixed(2) + 'px)';
    el.style.transform = k >= 1 ? 'none' : 'scale(' + (s0 + (1 - s0) * k).toFixed(4) + ')';
  }
  get infoTop() { return this.OPEN.top + this.OPEN.d - 4 + this.CAP.h + this.TUCK.d + 2 * this.TUCK.below; }
  ltX(y: number) { return railX(this.rail, y); }
  rtX(y: number) { const T = this.RT, k = (y - T.cy) / T.ry; return T.cx + T.rx * Math.sqrt(Math.max(0, 1 - k * k)); }
  /** The right track's arc (the left rail draws itself: railPath()). */
  arc(y0: number, y1: number) {
    const T = this.RT, f = (y: number) => this.rtX(y).toFixed(2);
    return 'M' + f(y0) + ' ' + y0 + 'A' + T.rx + ' ' + T.ry + ' 0 0 ' + (y1 > y0 ? 1 : 0) + ' ' + f(y1) + ' ' + y1.toFixed(2);
  }

  /** Find the elements the loop drives (after every commit: lists follow the store). */
  els() {
    const root = this.root; if (!root) return;
    const q = <T extends Element = HTMLElement>(a: string) => root.querySelector<T>(a) as T;
    const qa = (a: string) => root.querySelector<HTMLElement>(a);
    const tasks = this.sampleTasks;
    const E = {
      goo: q('[data-goo]'), real: q('[data-real]'), clip: q('[data-clip]'), gi: q('[data-gs="isl"]'),
      title: q('[data-title]'), row: q('[data-row]'), restcap: qa('[data-restcap]'),
      name: q<HTMLInputElement>('[data-name]'), meas: q('[data-meas]'), orb: q('[data-orb]'),
      gl: [q('[data-gl="0"]'), q('[data-gl="1"]')], sep: root.querySelector<SVGPathElement>('[data-sep]'),
      small: q('[data-small]'), large: q('[data-large]'),
      pct: q('[data-pct]'), pctl: q('[data-pctl]'), obtn: q('[data-obtn]'), dock: q('[data-dock]'),
      tl: q<SVGPathElement>('[data-tl]'), tlg: root.querySelector<SVGLinearGradientElement>('[data-tlg]'),
      tr: q<SVGPathElement>('[data-tr]'),
      pane: FN.map((_, i) => qa('[data-pane="' + i + '"]')),
      chip: FN.map((_, i) => q('[data-chip="' + i + '"]')), gc: FN.map((_, i) => q('[data-gs="c' + i + '"]')),
      cnt: FN.map((_, i) => q('[data-cnt="' + i + '"]')), gx: this.X.map((_, j) => q('[data-gs="x' + j + '"]')),
      cap: tasks.map((_, j) => qa('[data-capel="' + j + '"]')),
      capf: tasks.map((_, j) => qa('[data-capfill="' + j + '"]')),
      capm: tasks.map((_, j) => qa('[data-capm="' + j + '"]')),
      sat: [0, 1, 2].map(i => {
        const n = qa('[data-sat="' + i + '"]');
        return n ? { n, disc: n.children[0] as HTMLElement, globe: n.children[1] as HTMLElement } : null;
      }),
      stide: [0, 1, 2].map(i => qa('[data-stide="' + i + '"]')), gb: [0, 1, 2].map(i => q('[data-gs="b' + i + '"]')),
      blk: [0, 1, 2].map(i => qa('[data-blk="' + i + '"]')), hist: [0, 1, 2].map(i => qa('[data-hist="' + i + '"]')),
      lines: [0, 1, 2].map(i => qa('[data-lines="' + i + '"]')),
      bead: this.beads.map((_, i) => qa('[data-bead="' + i + '"]')),
        bi: this.beads.map((_, i) => qa('[data-bi="' + i + '"]')),
      pl: this.FP.map((_, j) => qa('[data-pl="' + j + '"]')), cd: this.FC.map((_, j) => qa('[data-cd="' + j + '"]')),
      nt: this.FT.map((_, j) => qa('[data-nt="' + j + '"]')), mi: this.FM.map((_, j) => qa('[data-mi="' + j + '"]')),
    } as Els;
    const first = !this.E;
    this.E = E;
    this.observe([...E.pane, ...E.lines]);
    if (first) {
      E.gl[1].style.opacity = '0';
      E.tl.setAttribute('pathLength', '1'); E.tr?.setAttribute('pathLength', '1');
      this.meas0 = this.measureText('Sidebar density pass');
      this.measure(E.name.value);
      this.iw = S(this.geo.rest.capW);
    }
  }
  /** Text width on a canvas in the capsule's font (ours: the board reads a hidden span's offsetWidth, a forced
   *  layout of our whole window each time). */
  measureText(t: string) {
    if (!this.ctx2d) {
      this.ctx2d = document.createElement('canvas').getContext('2d');
      const fam = this.root ? getComputedStyle(this.root).fontFamily : 'system-ui';
      if (this.ctx2d) this.ctx2d.font = '600 13px ' + fam;
    }
    return this.ctx2d ? Math.ceil(this.ctx2d.measureText(t || ' ').width) : 8 * (t || ' ').length;
  }
  ctx2d: CanvasRenderingContext2D | null = null;
  /** Heights the loop needs, kept by a ResizeObserver (ours: the board reads offsetHeight every frame). */
  paneH: number[] = [0, 0, 0, 0, 0];
  ro: ResizeObserver | null = null;
  seen = new WeakSet<Element>();
  observe(els: (Element | null)[]) {
    if (typeof ResizeObserver === 'undefined') return;
    if (!this.ro) {
      this.ro = new ResizeObserver(list => {
        for (const e of list) {
          const el = e.target as HTMLElement, h = e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height;
          if (el.dataset.pane !== undefined) this.paneH[Number(el.dataset.pane)] = h;
          else if (el.dataset.lines !== undefined) {
            // A new line lifts the lines above it.
            const i = Number(el.dataset.lines);
            if (this.lineH[i] && h > this.lineH[i]) this.B[i].kick.v += h - this.lineH[i];
            this.lineH[i] = h;
          }
        }
        this.wake();
      });
    }
    for (const el of els) if (el && !this.seen.has(el)) { this.seen.add(el); this.ro.observe(el); }
  }
  /** Capsule width follows the title, within the spec's limits: the board's measure(), CAP.w + w - meas0, so its own
   *  title gets 188 px and the chrome is the board's 55 px (188 - 133). W6-11 (main 12-01): a floor of our own row's
   *  width (a 24 px pencil button beside the name, 72 + 2 px of chrome) made capsules 19 px wider than the board's and
   *  the left rail met them; the row is the board's again (orbdetail.css .ic-rename in the chevron's slot). */
  measure(text: string) {
    const E = this.E!, w = this.measureText(text);
    this.capW = this.clamp(this.CAP.w + w - this.meas0, this.CAP_MIN, this.CAP_MAX);
    // The name box is the board's (w + 2) unless the capsule is at its limit; then it ends in an ellipsis.
    E.name.style.width = Math.min(w + 2, this.capW - (this.CAP.w - this.meas0) + 2) + 'px';
  }
  /** Identity: the body swaps by blur, as the board's glyph (the incoming body is in layer `to`). */
  bodySwap(from: number, to: number) { this.gs = { t: 0, from, to }; }
  setOpt(v: OrbState['opt']) {
    this.optPrev = this.state.opt;
    this.optT = 0;
    this.setState({ opt: v, tip: '' });
  }
  hotK(s: OrbState) { return s.subHot >= 0 ? s.subHot : s.pin; }
  hoverSub(i: number, point?: SubPointer) {
    const previous = this.subPointer, active = this.state.subHot;
    this.subPointer = point;
    if (i === this.hoverWant) return;
    // A spring can slide a different row over the last pointer position mid-sweep.
    // Transfer on an actual crossing, a new movement after a pause, or departure from the track.
    if (i >= 0 && active >= 0 && active !== i && point && previous &&
      point.time - previous.time <= SUB_HOVER.leave * 1000 &&
      subHitIndex(document.elementFromPoint(previous.x, previous.y)) === i) i = active;
    if (i === this.hoverWant) return;
    this.hoverWant = i;
    this.hoverT = i < 0 ? SUB_HOVER.leave : SUB_HOVER.enter;
    this.wake();
  }
  private subHitInsets(i: number, expanded: number) {
    const b = this.B[i], before = this.B[i - 1], after = i + 1 < this.D.subs.length ? this.B[i + 1] : null;
    const pad = expanded === i ? -this.BLK.pad : 0;
    return {
      top: Math.min(0, before ? (before.y.v + before.h.v - b.y.v) / 2 : pad),
      bottom: Math.min(0, after ? (b.y.v + b.h.v - after.y.v) / 2 : expanded === i ? -this.BLK.tail : 0),
    };
  }
  /** Where the blocks stand: all the same height, or one grown (k) and the others small. With capDrop (S0402-03) they
   *  start lower but still end where three blocks end today (the info card is below): only when there are too many
   *  for the room left do the blocks, or the grown glass, get shorter by what is missing. */
  blockLayout(k: number) {
    const B = this.BLK, L: { y: number; h: number }[] = [], n = Math.min(BLK_MAX, this.D.subs.length),
      d = this.capDrop;
    if (k < 0) {
      const bh = n ? B.h - Math.max(0, d - (BLK_MAX - n) * (B.h + B.gap)) / n : B.h;
      for (let i = 0; i < n; i++) L[i] = { y: B.top + d + i * (bh + B.gap), h: bh };
      return L;
    }
    let p = B.eTop + d;
    const glass = B.glass - Math.max(0, d - (BLK_MAX - n) * (B.small + B.eGap));
    for (let i = 0; i < n; i++) {
      if (i === k) {
        const h = Math.min(this.lineH[i] + 20, glass - B.pad - B.tail);
        L[i] = { y: p + B.pad, h };
        p += h + B.pad + B.tail + B.eGap;
      }
      else { L[i] = { y: p, h: B.small }; p += B.small + B.eGap; }
    }
    return L;
  }
  /** While a picker is open its fan has the rail: every bead steps out (it shrinks away where it stands); a flat
   *  layout's own bead slides to its choice on the fan as it goes. The old dots at the ends (board DOTS) would stand
   *  past the frozen rail's ends now (W5-31), so they go too. Heights on the rail; null: the bead's station. */
  beadPlan(s: OrbState) {
    const a: (number | null)[] = this.beads.map(() => null), d = this.beads.map(b => (s.opt ? 0 : b.d)), D = this.D;
    const selected = this.beads.findIndex(b => b.id === s.opt);
    const fanY = s.opt === 'planet' ? this.FANP.top + Math.max(0, D.pl) * this.FANP.pitch
      : s.opt === 'colour' ? this.FANC.top + Math.max(0, D.col) * this.FANC.pitch
        : s.opt === 'notify' ? this.FANN.top + D.nt * this.FANN.pitch : null;
    if (selected >= 0 && fanY !== null) a[selected] = fanY;
    return { a, d };
  }
  taskRun(t: BgTask, s: OrbState) { return s.bgRe[t.id] ? !s.bgStop[t.id] : (t.run && !s.bgStop[t.id]); }
  private get sampleTasks(): readonly BgTask[] {
    return !this.D.liveCounts && this.D.sampleContent ? TASKS : [];
  }
  /** Where every Background capsule goes. Running ones stack from the top; the rest pile into one until fanned out. */
  capLayout(s: OrbState) {
    const run: BgTask[] = [], fin: BgTask[] = [], R: Partial<Record<number, Box>> = {}, x = 76, w = 471;
    this.sampleTasks.forEach(t => (this.taskRun(t, s) ? run : fin).push(t));
    let y = 264;
    run.forEach(t => {
      const h = s.bgExp === t.id ? 128 : 64; R[t.id] = { x, y, w, h, r: h > 64 ? 28 : 32 }; y += h + 10;
    });
    const noteY = y + 6; y = noteY + 20; const stackY = y;
    fin.forEach((t, k) => {
      if (s.fan || k === 0) { R[t.id] = { x, y, w, h: 48, r: 24 }; if (s.fan) y += 58; }
      else R[t.id] = { x: x + 12, y: stackY + 6, w: w - 24, h: 36, r: 18 };
    });
    return { R, noteY, stackY, run, fin };
  }
  /** Modes: rest, or panel (the stage is out and one chip has swollen below it, the others are a row). */
  setMode(mode: 'rest' | 'panel', fn: number, extra?: Partial<OrbState>) {
    const s = this.state, prev = s.mode, W = this.W, n = FN.length, others: number[] = [], G = this.G;
    FN.forEach((_, j) => { if (j !== fn) others.push(j); });
    if (mode !== prev) this.ph = 0;
    // Each opening fits the rail once (board open()); it stays as it is until the next one.
    if (mode === 'panel' && prev === 'rest') this.refit();
    if (mode === 'panel' && prev === 'rest') {
      others.forEach((j, k) => { W[j] = G.tabs[0] + G.tabs[1] * k; });
      W[fn] = G.card;
    }
    else if (mode === 'panel') { for (let i = 0; i < n; i++) W[i] = 0; }
    else { for (let i = 0; i < n; i++) W[i] = i === s.fn ? 0 : 0.12 + 0.02 * (n - 1 - i); }
    if (this.root) {
      const pd = mode === 'panel' && prev === 'rest' ? this.PANED + 'ms' : mode === 'panel' ? '70ms' : '130ms';
      this.root.style.setProperty('--pane-d', pd);
    }
    const base: Partial<OrbState> = { mode, hot: -1, ambH: -1 };
    if (mode !== prev) base.settled = false;
    if (mode === 'panel') base.fn = fn;
    else {
      Object.assign(base, { opt: null, tip: '', pin: -1, subHot: -1 }); this.hoverWant = -1; this.hoverT = 0;
      this.subPointer = undefined;
      this.fresh = [-1, -1, -1];
    }
    const next = { ...base, ...extra };
    if ('opt' in next && s.opt !== next.opt) { this.optPrev = s.opt; this.optT = 0; }
    this.setState(next);
  }
  /** A chip's target for the current mode. Row and panel hang under the capsule. */
  chipTarget(i: number, s: OrbState, L: ReturnType<OrbEngine['capLayout']>): Box {
    const T = this.TUCK;
    if (s.mode === 'rest') {
      const y = this.orb.top.v + this.orb.d.v - 4;
      return { x: this.ix.v - 24, y: y + 6, w: 48, h: 20, r: 10 };
    }
    const O = this.OPEN, panelY = this.infoTop, rowY = panelY - T.d - T.below;
    if (i === s.fn) {
      const task = i === 3 && !this.D.liveCounts ? L.R[0] : undefined;
      if (task) return task;
      const n = this.E!.pane[i]; if (n && !this.paneH[i]) this.paneH[i] = n.offsetHeight;
      const H = Math.min(this.PANEL.bottom - panelY, n ? this.paneH[i] : 300);
      return { x: this.PANEL.x, y: panelY, w: this.PANEL.w, h: H, r: this.PANEL.r };
    }
    const others: number[] = []; FN.forEach((_, j) => { if (j !== s.fn) others.push(j); });
    const widths = others.map(j => (j === 0 ? T.lab : s.hot === j ? FN[j].w : T.d));
    const total = widths.reduce((a, b) => a + b, 0) + T.gap * (others.length - 1);
    let x = O.isl - total / 2;
    for (let k = 0; k < others.length; k++) { if (others[k] === i) break; x += widths[k] + T.gap; }
    return { x, y: rowY, w: widths[others.indexOf(i)], h: T.d, r: T.d / 2 };
  }
  put(n: HTMLElement | null, x: number, y: number, w: number, h: number, r: number) {
    if (!n) return;
    n.style.left = x + 'px'; n.style.top = y + 'px'; n.style.width = Math.max(0, w) + 'px';
    n.style.height = Math.max(0, h) + 'px';
    n.style.borderRadius = Math.min(r, h / 2, w / 2) + 'px';
  }
  subElapsed(u: SubSlot) {
    if (!u.startedAt) return 0;
    return Math.max(0, ((u.st === 'run' ? Date.now() : (u.frozenAt ?? Date.now())) - u.startedAt) / 1000);
  }
  /** Text the frame loop owns: elapsed times, capsule progress, counts on the chips, satellite tides. Returns whether
   *  anything on screen changed (S0102-10: the resting clock stops once nothing does). Its words are in the language
   *  of the moment (t at write time); OrbDetail.tsx calls tick(0) when the language changes. */
  tick(dt: number): boolean {
    const E = this.E; if (!E) return false;
    const s = this.state, D = this.D;
    let changed = false;
    const tasks = this.sampleTasks;
    tasks.forEach(t => {
      if (!this.taskRun(t, s)) return;
      const p = this.prog[t.id] === undefined ? 0 : this.prog[t.id];
      this.prog[t.id] = Math.min(0.97, p + (t.rate || 0.002) * dt);
    });
    this.root!.querySelectorAll<HTMLElement>('[data-el]').forEach(n => {
      const k = n.getAttribute('data-el')!,
        v = k === 'w' ? D.worked() : D.subs[Number(k)] ? this.subElapsed(D.subs[Number(k)]) : 0;
      const tx = formatDuration(v);
      if (n.textContent !== tx) {
        n.textContent = tx;
        if (k !== 'w') n.title = tx;
        changed = true;
      }
    });
    tasks.forEach((t, j) => {
      const run = this.taskRun(t, s), p = this.prog[t.id] || 0, re = s.bgRe[t.id]; let m;
      if (run) m = Math.round(p * 100) + '% · ' + formatDuration((re ? 0 : t.base) + this.clock - (re || 0));
      else m = (s.bgStop[t.id] || t.restart ? tNow('Stopped by you') : tNow('Finished')) + ' · '
        + formatDuration(this.frozen['b' + t.id] ?? t.base);
      if (E.capm[j] && E.capm[j].textContent !== m) { E.capm[j].textContent = m; changed = true; }
      const fw = run ? (p * 100).toFixed(1) + '%' : '0%';
      if (E.capf[j] && this.wrote.get(E.capf[j]) !== fw) { E.capf[j].style.width = fw; this.wrote.set(E.capf[j], fw); changed = true; }
    });
    D.subs.forEach((u, i) => {
      // No progress in our store: a running sub-agent's tide rises with its time, never full until it finishes.
      if (u.st === 'run') this.subP[i] = this.clamp(100 * (1 - Math.exp(-this.subElapsed(u) / 240)), 8, 97);
      if (u.st === 'done') this.subP[i] = 100;
      // S0102-10 (W6-17): the tide scales on the compositor (orbdetail.css) in whole percent of a 20 px globe (0.2 px).
      // It was a height in 0.1 % steps four times a second: a height transition (a layout every display frame) that
      // never ended while a sub-agent ran, for 0.02 px a step.
      const n = E.stide[i], th = 'scaleY(' + (Math.round(this.subP[i]) / 100).toFixed(2) + ')';
      if (n && this.wrote.get(n) !== th) { n.style.transform = th; this.wrote.set(n, th); changed = true; }
    });
    const bg = tasks.filter(t => this.taskRun(t, s)).length;
    const counts = D.liveCounts ?? [Math.round(D.ctx) + '%', D.sampleContent ? COV.length : 0,
      D.deckN, bg, D.sampleContent ? SHELF.length : 0];
    counts.forEach((v, i) => {
      const t = String(v), n = E.cnt[i];
      if (!n) return;
      if (n.textContent !== t) { n.textContent = t; changed = true; }
      if (n.hidden !== !t) { n.hidden = !t; changed = true; } // S0102-04 W6-05: an unknown count is not drawn (no "—"), nor its gap
    });
    return changed;
  }
  /** The planet's face: context by default, or the option under the pointer. Words swap by blur. */
  faceWant: (s: OrbState) => { key: string; big: string; small: string; word: boolean; sw?: string } = () =>
    ({ key: 'ctx', big: Math.round(this.D.ctx) + '%', small: tNow('Context'), word: false });

  frame(dt: number, real: number) {
    // S0102-10 (W6-17): whether anything still moves or waits on time this frame; sp() sets it for every spring.
    this.busy = true;
    const E = this.E; if (!E) return;
    this.busy = false;
    if (this.hoverT > 0) { this.hoverT -= real; if (this.hoverT <= 0 && this.hoverWant !== this.state.subHot) this.setState({ subHot: this.hoverWant }); }
    const s = this.state, D = this.D, open = s.mode === 'panel', bg = open && s.fn === 3 && !D.liveCounts && D.sampleContent, G = this.G;
    const gate = (g: number[]) => (open ? this.ph >= g[0] : this.ph < g[1]);
    this.clock += dt; this.ph += dt; this.optT += dt;
    this.tickT -= dt; if (this.tickT <= 0) { this.tick(0.25); this.tickT = 0.25; }
    if (open && !s.settled && this.ph > 1.7) this.setState({ settled: true });
    // While closing, rest follows our header wherever it is now (a layout change may move it).
    if (this.closing && this.measureRest) { const r = this.measureRest(); if (r) this.geo.rest = r; }
    const REST = this.geo.rest;
    // Orb, and the capsule attached under it. The orb leads, the island follows a beat behind.
    const Ro = gate(G.orb) ? this.OPEN : REST, Ri = gate(G.isl) ? this.OPEN : REST;
    // FunctionPanelMotion's 0.5 / 0.84 spring, with a vector target so the home position can move mid-flight.
    this.sp(this.orb.cx, Ro.cx, 0.5, 0.84, dt);
    this.sp(this.orb.top, Ro.top, 0.5, 0.84, dt);
    this.sp(this.orb.d, Ro.d, 0.5, 0.84, dt);
    this.sp(this.ix, Ri.isl, 0.54, 0.86, dt);
    const top = this.orb.top.v, d = this.orb.d.v, cx = this.orb.cx.v,
      o = this.clamp((d - this.restDiameter) / (this.OPEN.d - this.restDiameter), 0, 1);
    const cy = top + d / 2, islY = top + d - 4;
    // Archive: the planet sets into the sun (LL). Undo brings it back.
    this.sp(this.a, s.arch ? 1 : 0, 0.66, 0.92, dt);
    const e = this.clamp(this.a.v, 0, 1), m0 = 1 - e, c0 = m0 * m0 * m0, c1 = 3 * m0 * m0 * e, c2 = 3 * m0 * e * e,
      c3 = e * e * e;
    const SUN = this.geo.sun;
    const ox = c0 * cx + c1 * (cx + 100) + c2 * (SUN.x + 42) + c3 * SUN.x;
    const oy = c0 * cy + c1 * 340 + c2 * (SUN.y - 34) + c3 * SUN.y, od = d + (18 - d) * e;
    // Glass, rim and both textures inherit this transform. A changing header diameter only retargets the spring.
    const transform = `translate(${(ox - od / 2).toFixed(2)}px,${(oy - od / 2).toFixed(2)}px) scale(${(od / this.OPEN.d).toFixed(5)})`;
    E.orb.style.transform = E.obtn.style.transform = transform;
    E.orb.style.opacity = String(1 - this.sm((e - 0.84) / 0.16));
    const hiRes = this.sm(o / 0.35);
    E.small.style.opacity = String(1 - hiRes);
    E.large.style.opacity = String(hiRes);
    // Island: its width follows the title; the glass is in the goo layer, the row above it.
    this.sp(this.iw, s.arch ? this.ARCH_W : gate(G.isl) ? this.capW : REST.capW, 0.4, 0.94, dt);
    const iw = this.iw.v, il = this.ix.v - iw / 2;
    this.put(E.gi, il, islY, iw, this.CAP.h, this.CAP.r); this.put(E.real, il, islY, iw, this.CAP.h, this.CAP.r);
    E.title.style.transform = 'translate(' + il.toFixed(2) + 'px,' + islY.toFixed(2) + 'px)';
    E.title.style.width = iw + 'px';
    E.row.style.width = iw + 'px';
    // Swap the two title layouts at 25% ink, with matching opacity on both sides of the swap. The compact rim
    // follows its own fade so it is already showing when the compact title takes over.
    const mix = this.sm(o / 0.3);
    let panelInk = mix;
    if (E.restcap?.firstElementChild) {
      const panelOwnsTitle = mix > 0.75;
      panelInk = panelOwnsTitle ? 0.25 + 0.75 * this.sm((mix - 0.75) * 4) : 0;
      E.restcap.toggleAttribute('data-ink-hidden', panelOwnsTitle);
    }
    E.row.style.setProperty('--ro', panelInk.toFixed(3));
    if (E.restcap) E.restcap.style.opacity = s.arch ? '0' : (1 - mix).toFixed(3);
    // Body: out, in, 70-120 ms each.
    if (this.gs) {
      const g = this.gs; g.t += dt;
      this.fb(E.gl[g.from], 1 - this.sm(g.t / 0.09), 8, 0.92);
      this.fb(E.gl[g.to], this.sm((g.t - 0.04) / 0.11), 8, 0.92);
      if (g.t >= 0.15) { this.fb(E.gl[g.to], 1, 8, 0.92); E.gl[g.from].style.opacity = '0'; this.gs = null; }
    }
    if (this.tilt >= 0) {
      this.tilt += dt;
      const t = this.tilt;
      const an = t < 0.06 ? -4 * t / 0.06 : t < 0.12 ? -4 + 6 * (t - 0.06) / 0.06
        : t < 0.18 ? 2 - 2 * (t - 0.12) / 0.06 : 0;
      E.large.style.transform = t < 0.18 ? 'rotate(' + an.toFixed(2) + 'deg)' : '';
      if (t >= 0.18) this.tilt = -1;
    }
    const want = this.faceWant(s);
    if (want.key !== this.faceKey) this.faceOut = true;
    if (this.faceOut) {
      this.faceK -= dt / 0.07;
      if (this.faceK <= 0) { this.faceK = 0; this.faceOut = false; this.faceKey = want.key; }
    }
    else if (this.faceK < 1) this.faceK = Math.min(1, this.faceK + dt / 0.09);
    if (!this.faceOut) {
      if (E.pct.textContent !== want.big) E.pct.textContent = want.big;
      if (E.pctl.textContent !== want.small) E.pctl.textContent = want.small;
      const fs = want.word ? '19px' : '30px'; if (E.pct.style.fontSize !== fs) E.pct.style.fontSize = fs;
      const sw = want.sw || '';
      if (this.faceSw !== sw) {
        this.faceSw = sw;
        E.pct.style.setProperty('--sw', sw || 'transparent');
        E.pct.style.setProperty('--swd', sw ? '10px' : '0px');
      }
    }
    const fk = this.sm(this.faceK); this.fb(E.pct, this.sm((o - 0.55) / 0.45) * fk, 8, 0.96);
    this.fb(E.pctl, this.sm((o - 0.6) / 0.4) * fk, 6, 0.96);
    // Chips.
    const L = this.capLayout(s);
    let still = Math.abs(top - Ro.top) < 0.3 && Math.abs(d - Ro.d) < 0.3 && Math.abs(cx - Ro.cx) < 0.3
      && Math.abs(this.ix.v - Ri.isl) < 0.3;
    FN.forEach((_, i) => {
      const c = this.C[i];
      if (this.W[i] > 0) { this.W[i] -= dt; still = false; } else this.tg[i] = this.chipTarget(i, s, L);
      const t = this.tg[i], kind = s.mode === 'rest' ? 'rest' : i === s.fn ? 'act' : 'tuck', K = this.K[kind];
      this.sp(c.x, t.x, K[0], K[1], dt); this.sp(c.y, t.y, K[0], K[1], dt); this.sp(c.w, t.w, K[2], K[3], dt);
      this.sp(c.h, t.h, K[2], K[3], dt);
      this.sp(c.r, t.r, 0.4, 1, dt);
      if (Math.abs(c.x.v - t.x) > 0.5 || Math.abs(c.y.v - t.y) > 0.5 || Math.abs(c.w.v - t.w) > 0.5
        || Math.abs(c.h.v - t.h) > 0.5) still = false;
      this.put(E.gc[i], c.x.v, c.y.v, c.w.v, c.h.v, c.r.v);
      const b = E.chip[i];
      b.style.transform = 'translate(' + c.x.v.toFixed(2) + 'px,' + c.y.v.toFixed(2) + 'px)';
      b.style.width = Math.max(0, c.w.v) + 'px';
      b.style.height = Math.max(0, c.h.v) + 'px';
    });
    // Goo while anything moves or has left the capsule; the plain capsule at rest.
    const gooOn = s.mode !== 'rest' || !still || Math.abs(this.iw.v - (s.arch ? this.ARCH_W : REST.capW)) > 0.5;
    E.goo.style.opacity = String(gooOn ? this.GLASS : 0); E.real.style.opacity = gooOn ? '0' : '1';
    // The clip for whatever pane is showing follows the active chip's glass.
    const a = this.C[s.fn], cL = a.x.v, cT = a.y.v, W = this.geo.w, H = this.geo.h;
    E.clip.style.clipPath = 'inset(' + cT.toFixed(1) + 'px ' + (W - cL - a.w.v).toFixed(1) + 'px '
      + (H - cT - a.h.v).toFixed(1) + 'px '
      + cL.toFixed(1) + 'px round ' + Math.min(a.r.v, a.h.v / 2).toFixed(1) + 'px)';
    // Background capsules: chip 3 becomes capsule 0, the others pinch out of it through a neck.
    const c3b = this.C[3];
    this.X.forEach((x, j) => {
      const n = E.gx[j], inner = { x: c3b.x.v + c3b.w.v / 2 - 10, y: c3b.y.v + c3b.h.v / 2 - 5, w: 20, h: 10, r: 5 };
      const task = bg ? L.R[j + 1] : undefined;
      if (!task && !x.vis) {
        x.x = S(inner.x);
        x.y = S(inner.y);
        x.w = S(20);
        x.h = S(10);
        x.r = S(5);
        n.style.display = 'none';
        return;
      }
      const t = task ?? inner;
      x.vis = true; const K = task ? [0.46, 0.82] : [0.3, 0.96];
      this.sp(x.x, t.x, K[0], K[1], dt); this.sp(x.y, t.y, K[0], K[1], dt); this.sp(x.w, t.w, K[0], K[1], dt);
      this.sp(x.h, t.h, K[0], K[1], dt);
      this.sp(x.r, t.r, 0.4, 1, dt);
      if (!task && Math.abs(x.x.v - t.x) < 6 && Math.abs(x.y.v - t.y) < 6) x.vis = false;
      n.style.display = 'block'; this.put(n, x.x.v, x.y.v, x.w.v, x.h.v, x.r.v);
    });
    E.cap.forEach((n, j) => {
      if (!n) return;
      const sh = j === 0 ? c3b : this.X[j - 1], R = Math.min(sh.r.v, sh.h.v / 2);
      n.style.transform = 'translate(' + sh.x.v.toFixed(2) + 'px,' + sh.y.v.toFixed(2) + 'px)';
      n.style.width = Math.max(0, sh.w.v) + 'px';
      n.style.height = Math.max(0, sh.h.v) + 'px'; n.style.borderRadius = R + 'px';
    });
    // The tracks draw themselves, top to bottom.
    this.sp(this.trk.r, gate(G.rt) ? 1 : 0, 0.7, 0.98, dt); this.sp(this.trk.l, gate(G.lt) ? 1 : 0, 0.7, 0.98, dt);
    const draw = (n: SVGPathElement | null, v: number) => {
      if (!n) return; const k = this.clamp(v, 0, 1); n.style.strokeDashoffset = (1 - k).toFixed(4);
      n.style.opacity = k < 0.004 ? '0' : '1';
    };
    draw(E.tr, this.trk.r.v); draw(E.tl, this.trk.l.v);
    // Right track: blocks make room on a spring, each satellite rides at its block's middle, grown glass pinches out.
    const k = open ? this.hotK(s) : -1, BL = this.blockLayout(k), B0 = this.BLK;
    this.satW += (1 - this.satW) * Math.min(1, dt * 5);
    this.th += this.satW * dt * 2 * Math.PI / this.SAT.lap;
    const ct = Math.cos(this.SAT.tilt), st = Math.sin(this.SAT.tilt), rx = d / 2 + 10, ry = 16 + (d - REST.d) * 0.12;
    BL.forEach((T, i) => {
      this.sp(this.B[i].y, T.y, 0.42, 0.84, dt);
      this.sp(this.B[i].h, T.h, 0.42, 0.84, dt);
    });
    BL.forEach((_, i) => {
      const b = this.B[i];
      this.sp(this.bmp[i], 0, 0.3, 0.6, dt);
      const mid = b.y.v + b.h.v / 2, sx = this.rtX(mid);
      // Satellite: leaves the orbit, joins the track, slides along it to its place.
      this.sp(this.se[i], gate(G.sat[i]) ? 1 : 0, 0.56, 0.82, dt);
      const en = this.se[i].v, e1 = this.clamp(en, 0, 1), th = this.th + i * Math.PI, x0 = rx * Math.cos(th),
        y0 = ry * Math.sin(th), z = Math.sin(th);
      const ox0 = cx + x0 * ct - y0 * st, oy0 = cy + x0 * st + y0 * ct, q = this.sm(en / 0.5);
      const yy = B0.join + (mid - B0.join) * Math.max(0, (en - 0.25) / 0.75), tx = this.rtX(yy),
        px = ox0 + (tx - ox0) * q, py = oy0 + (yy - oy0) * q;
      const size = (this.SAT.size * (1 + 0.18 * z * (1 - e1)) + (this.SAT.track - this.SAT.size) * e1)
        * (1 + this.bmp[i].v);
      const m = E.sat[i];
      if (m) {
        m.n.style.width = size + 'px'; m.n.style.height = size + 'px';
        m.n.style.transform = 'translate(' + (px - size / 2).toFixed(2) + 'px,' + (py - size / 2).toFixed(2) + 'px)';
        m.n.style.zIndex = String(en < 0.03 ? (z > 0 ? 17 : 14) : 15);
        m.disc.style.opacity = String(1 - this.sm((en - 0.1) / 0.4));
        m.globe.style.opacity = String(this.sm((en - 0.1) / 0.4));
        // At rest our header's own satellites stand here (L2): these fade in only as they leave the orbit.
        m.n.style.opacity = String(Math.min(1, en * 3) * (1 - this.sm(e / 0.25)));
      }
      // Its brief: the left edge follows the curve, the width never changes, so text never reflows.
      const nb = E.blk[i];
      if (nb) {
        nb.style.transform = 'translate(' + (sx - B0.left).toFixed(2) + 'px,' + b.y.v.toFixed(2) + 'px)';
        nb.style.height = b.h.v.toFixed(2) + 'px';
        // Split the visual space between the rows at its midpoint, using their current spring positions.
        const { top, bottom } = this.subHitInsets(i, k);
        nb.style.setProperty('--hit-top', top.toFixed(2) + 'px');
        nb.style.setProperty('--hit-bottom', bottom.toFixed(2) + 'px');
      }
      const hi = E.hist[i]; if (hi) hi.style.height = Math.max(0, b.h.v - 20).toFixed(2) + 'px';
      // Glass: from the satellite's own size to the block.
      const gon = open && k === i, K = gon ? this.SPR.open : this.SPR.close;
      this.sp(b.gw, gon ? 1 : 0, K.w[0], K.w[1], dt); this.sp(b.gh, gon ? 1 : 0, K.h[0], K.h[1], dt);
      const g1 = this.clamp(b.gw.v, 0, 1.08), g2 = this.clamp(b.gh.v, 0, 1), ns = E.gb[i];
      if (g1 < 0.004 && g2 < 0.004) ns.style.display = 'none';
      else {
        ns.style.display = 'block'; const sl = sx - 10, sy = mid - 10;
        this.put(ns, sl + (sx - B0.left - sl) * g1, sy + (b.y.v - B0.pad - sy) * g2, 20 + (B0.w - 20) * g1,
          20 + (b.h.v + B0.pad + B0.tail - 20) * g2,
          10 + 10 * Math.min(g1, g2));
      }
      // A new line lifts the lines above it.
      const ln = E.lines[i];
      if (ln) {
        this.sp(b.kick, 0, 0.46, 0.86, dt);
        ln.style.transform = Math.abs(b.kick.v) > 0.05 ? 'translateY(' + b.kick.v.toFixed(2) + 'px)' : 'none';
      }
    });
    for (let i = D.subs.length; i < BLK_MAX; i++) if (E.gb[i]) E.gb[i].style.display = 'none';
    // A block that shrinks goes back to its latest line (written once, never read: a read is a layout every frame).
    if (k !== this.lastK) {
      const h = this.lastK >= 0 ? E.hist[this.lastK] : null;
      if (h) h.scrollTop = 0;
      this.lastK = k;
    }
    // Left rail (W6-11): the original board's arc, drawn top to bottom (W6-09), frozen while open (refit()). Every
    // bead has a height on it, its station turned by the wheel, sprung so a turn or a set switch slides along the arc;
    // railSlot() says where that height is drawn and how faded. A hovered bead zooms in place (1.3x); nothing else
    // moves for it. Beads rise from behind the planet to their stations on opening, top one first (PanelsOrbital02
    // G.bead), and sink back bottom one first on closing.
    const plan = this.beadPlan(s), F = this.rail, grouped = this.trackLayout === 'grouped';
    const hovered = open && !s.opt && s.tip[0] === 'b' ? Number(s.tip.slice(1)) : -1;
    if (E.tl.getAttribute('d') === null) E.tl.setAttribute('d', this.railPath());
    // The capsule and the panel are glass in front of the arc (z-order); where the arc would meet one it fades out
    // over the 8 px before its edge and its lower end is gone (railFade). Follows them as they move.
    if (E.tlg) {
      const fn = this.C[s.fn], occ: RRect[] = [{ x: il, y: islY, w: iw, h: this.CAP.h, r: this.CAP.r }];
      if (open && fn) occ.push({ x: fn.x.v, y: fn.y.v, w: fn.w.v, h: fn.h.v, r: fn.r.v });
      const key = occ.map(o => [o.x, o.y, o.w, o.h].map(v => v.toFixed(1)).join(',')).join(';');
      if (key !== this.fadeKey) {
        this.fadeKey = key;
        const f = railFade(F, occ), y1 = f ? f.y0 : 1000, y2 = f ? f.y1 : 1001;
        E.tlg.setAttribute('y1', y1.toFixed(2)); E.tlg.setAttribute('y2', y2.toFixed(2));
      }
    }
    if (grouped) {
      const trigger = E.bead[0], expanded = String(this.railSet === 'manage');
      if (trigger?.getAttribute('aria-expanded') !== expanded) trigger?.setAttribute('aria-expanded', expanded);
    }
    const dpr = window.devicePixelRatio || 1;
    const snap = (v: number) => Math.round(v * dpr) / dpr;
    // Give Chromium the actual SVG viewport at each zoom step, on device-pixel boundaries.
    const placeBead = (n: HTMLElement, x: number, y: number, d: number, icon: number) => {
      const size = snap(d), glyph = snap(icon);
      n.style.left = snap(x - size / 2) + 'px';
      n.style.top = snap(y - size / 2) + 'px';
      n.style.width = n.style.height = size + 'px';
      n.style.setProperty('--bead-icon', glyph + 'px');
      n.style.setProperty('--bead-icon-offset', snap((size - glyph) / 2) + 'px');
      return size;
    };
    this.BD.forEach((b, i) => {
      const station = this.stationY(i), inSet = station !== null, ft = this.fromTop(i);
      this.sp(b.e, gate([0.4 + 0.05 * ft, 0.1 - 0.02 * ft]) ? 1 : 0, 0.5, 0.8, dt);
      // Board .bead: left/top 420 ms cubic-bezier(.2,.9,.25,1) along the arc; a set switch fades and unblurs in place
      // (railIn, 300 ms ease-out); the zoom 180 ms with a little overshoot (cubic-bezier(.2,.9,.3,1.2)).
      const want = plan.a[i] ?? station;
      if (want !== null) this.sp(b.v, want, 0.42, 0.9, dt);
      this.sp(b.m, inSet ? 1 : 0, 0.3, 1, dt);
      this.sp(b.d, plan.d[i], 0.3, 0.84, dt);
      const slot = railSlot(F, b.v.v), onArc = slot.k === 0 && inSet;
      this.sp(b.z, i === hovered && onArc ? railZoom(F, slot.y, this.beads[i].d) : 1, 0.2, 0.62, dt);
      const p = railPoint(F, slot.y), en = this.clamp(b.e.v, 0, 1.1), dx = p.x - cx, dy = p.y - cy,
        len = Math.hypot(dx, dy) || 1;
      const rr = Math.max(0, d / 2 - 8), rimX = cx + dx / len * rr, rimY = cy + dy / len * rr;
      const px = rimX + (p.x - rimX) * en, py = rimY + (p.y - rimY) * en, m = this.clamp(b.m.v, 0, 1),
        sz = Math.max(0, b.d.v) * (0.45 + 0.55 * Math.min(1, en)), n = E.bead[i];
      const shown = this.sm(en / 0.18) * slot.op * m;
      this.beadAt[i] = { x: px, y: py, d: sz * b.z.v, on: onArc && shown > 0.5 };
      if (!n) return;
      // Only beads standing on the arc take the pointer (board: pointer-events while opacity > .5); the faded ones
      // past the ends and the other set's do not. Keyboard focus may still reach the faded ones: it turns them in.
      const inert = !open || !!s.opt || !inSet || en < 0.55;
      if (n.inert !== inert) n.inert = inert;
      const pe = onArc && shown > 0.5 ? '' : 'none';
      if (n.style.pointerEvents !== pe) n.style.pointerEvents = pe;
      // A bead that takes clicks takes them in the title strip too (the board's top station is 46 px down); one that
      // does not leaves the strip to drag the window (W6-11, main 12-01).
      const region = pe ? 'none' : 'no-drag';
      if (n.style.getPropertyValue('-webkit-app-region') !== region) n.style.setProperty('-webkit-app-region', region);
      if (en < 0.004 || sz < 0.5 || shown < 0.004) { n.style.display = 'none'; return; }
      n.style.display = 'block';
      const zoom = b.z.v, base = this.beads[i].d;
      const size = placeBead(n, px, py, sz * zoom, (base === 16 ? 11 : 13) * zoom);
      n.style.setProperty('--bs', (size / 26).toFixed(4));
      n.style.opacity = shown.toFixed(3);
      const blur = slot.blur + (1 - m) * 10;
      n.style.filter = blur > 0.05 ? 'blur(' + blur.toFixed(2) + 'px)' : '';
      n.style.zIndex = slot.k > 0 ? '15' : '';
      const iconOpacity = this.sm((en - 0.45) / 0.4) * this.sm((b.d.v - 9) / Math.min(9, base - 9));
      const icon = E.bi[i];
      if (icon) icon.style.opacity = String(iconOpacity);
    });
    // Variant A (flat): a tick across the rail between the board's five and the group, where that gap stands now.
    if (E.sep && this.groupIndex > 0) {
      const group = this.BD[this.groupIndex];
      const at = (this.BD[this.groupIndex - 1].v.v + group.v.v) / 2;
      const inner = railNormal(F, at, -6), outer = railNormal(F, at, 6);
      E.sep.setAttribute('d', `M${inner.x.toFixed(2)} ${inner.y.toFixed(2)}L${outer.x.toFixed(2)} ${outer.y.toFixed(2)}`);
      const inside = at >= F.yHigh && at <= F.yLow ? 1 : 0;
      E.sep.style.opacity = String(inside * this.sm(group.e.v / 0.18) * this.sm(group.d.v / 16));
    }
    // Planets, colours, notification levels (and the More items) open along the track, from their bead, nearest first.
    const idxOf = (id: string) => this.beads.findIndex(b => b.id === id);
    const fan = (list: { e: Spr; y: Spr; s: Spr }[], els: (HTMLElement | null)[],
      F: { top: number; pitch: number; d: number },
      sel: number, hot: number, id: PickerId) => {
      const from = this.beadAt[idxOf(id)]?.y ?? EDIT_PICKERS.find(picker => picker.id === id)?.y;
      if (from === undefined) return;
      list.forEach((f, j) => {
        const far = Math.abs(j - sel),
          wantOn = s.opt === id ? this.optT >= 0.016 * far : (this.optPrev === id && this.optT < 0.1 - 0.008 * far);
        this.sp(f.e, wantOn ? 1 : 0, 0.4, 0.82, dt);
        let push = 0; [sel, hot].forEach(h => { if (h >= 0) push += j < h ? -2.5 : j > h ? 2.5 : 0; });
        this.sp(f.y, F.top + j * F.pitch + push, 0.28, 0.86, dt);
        this.sp(f.s, j === hot ? 1.22 : j === sel ? 1.16 : 1, 0.28, 0.7, dt);
        const en = this.clamp(f.e.v, 0, 1.1), n = els[j];
        if (!n) return;
        if (en < 0.004) { n.style.display = 'none'; return; }
        const y = from + (f.y.v - from) * en, r = F.d / 2;
        n.style.display = 'block'; n.style.opacity = String(this.sm(en / 0.2));
        const scale = f.s.v * (0.55 + 0.45 * Math.min(1, en));
        if (els === E.nt || els === E.mi) placeBead(n, this.ltX(y), y, F.d * scale, 13 * scale);
        else n.style.transform = 'translate(' + (this.ltX(y) - r).toFixed(2) + 'px,' + (y - r).toFixed(2) + 'px) scale('
          + scale.toFixed(3) + ')';
      });
    };
    const tipJ = (c: string) => (s.tip[0] === c ? Number(s.tip.slice(1)) : -1);
    fan(this.FP, E.pl, this.FANP, D.pl, tipJ('p'), 'planet');
    fan(this.FC, E.cd, this.FANC, D.col, tipJ('c'), 'colour');
    fan(this.FT, E.nt, this.FANN, D.nt, tipJ('n'), 'notify');
    fan(this.FM, E.mi, this.FANM, -1, tipJ('m'), 'more');
    // Pin: a small orb flies to its seat in the Dock.
    this.sp(this.q, s.pinned ? 1 : 0, 0.72, 0.86, dt);
    const u0 = this.q.v, pinI = idxOf('pin');
    if (u0 < 0.004 || pinI < 0) E.dock.style.display = 'none';
    else {
      const SEAT = this.geo.seat;
      const k2 = this.clamp(u0, 0, 1.2), n2 = 1 - k2, a0 = n2 * n2 * n2, a1 = 3 * n2 * n2 * k2, a2 = 3 * n2 * k2 * k2,
        a3 = k2 * k2 * k2;
      const at = this.beadAt[pinI] ?? { x: this.ltX(this.rail.yLow), y: this.rail.yLow };
      const dd = 26 + (SEAT.d - 26) * k2, sy = at.y, sxp = at.x;
      const X = a0 * sxp + a1 * (sxp + (SEAT.x - sxp) * 0.54) + a2 * (SEAT.x + 24) + a3 * SEAT.x;
      const Y = a0 * sy + a1 * 16 + a2 * (sy + (SEAT.y - sy) * 0.43) + a3 * SEAT.y;
      E.dock.style.display = 'block'; E.dock.style.left = (X - dd / 2) + 'px'; E.dock.style.top = (Y - dd / 2) + 'px';
      E.dock.style.width = dd + 'px'; E.dock.style.height = dd + 'px';
      E.dock.style.setProperty('--bs', (dd / 32).toFixed(4));
    }
    if (s.ackUntil && this.clock > s.ackUntil) this.setState({ acks: {}, ackUntil: 0 });
    // Timed things that are not springs: the hover dwell, the body swap, the tilt, the face words, the chips' stagger,
    // the opening gates (the latest at 0.58 s; `settled` at 1.7 s), a picker's fan stagger, an acknowledgement.
    if (this.hoverT > 0 || this.gs || this.tilt >= 0 || this.faceOut || this.faceK < 1 || this.W.some(w => w > 0)
      || this.ph < 2 || this.optT < 0.5 || this.closing || this.state.ackUntil) this.busy = true;
    // Closed: everything is home and still (and the column behind has had its 130 + 240 ms to come back).
    if (this.closing && !s.arch && !this.restSent && s.mode === 'rest' && this.ph > 0.4 && still && this.a.v < 0.004
      && this.se.every(x => x.v < 0.004) && this.BD.every(b => b.e.v < 0.004) && this.trk.l.v < 0.004) {
      this.restSent = true; this.onRest();
    }
  }
  ack(key: string) { this.setState({ acks: { ...this.state.acks, [key]: 1 }, ackUntil: this.clock + 1.4 }); }
  start(onError: (error: unknown) => void) {
    this.tick(0); this.frame(0, 0);
    // The clock starts at the first frame after the stage went in, with the CSS transitions it set off (ours: a mount
    // that takes a few frames would otherwise run the springs ahead of the content fades).
    this.last = -1; this.skip = 2; this.running = true;
    const step = (now: number) => {
      // The first two frames are the stage going in (its first paint is the long one): the CSS fades start after it.
      if (this.skip > 0) { this.skip--; this.last = now; }
      // Never negative: a frame that began before a long mount task is stamped earlier than `last` (ours, not the
      // board's).
      const real = Math.max(0, Math.min(0.05, (now - this.last) / 1000)); this.last = Math.max(this.last, now);
      // onRest may unmount the overlay synchronously, so stop() must see the next frame.
      this.raf = requestAnimationFrame(step);
      try {
        this.frame(real * orbSpeed.v, real);
      } catch (error) {
        this.stop();
        onError(error);
        return;
      }
      // S0102-10 (W6-17, ARCHITECTURE rule 8): nothing moves and nothing waits on time, so no next frame (it ran
      // every display frame for as long as the detail was open). A commit (every state change goes through one),
      // a hover on the track or a line that grew wakes it; the elapsed-time text keeps its own slow clock.
      if (!this.busy && this.running && this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; this.rest(); }
    };
    this.loop = step;
    this.raf = requestAnimationFrame(step);
  }
  /** Run the frames again after rest (no-op while they run). */
  wake() {
    if (!this.running || this.raf || !this.loop) return;
    this.stopClock();
    // The stage clock (sample background tasks' elapsed times) keeps wall time across the rest.
    if (this.restAt) { this.clock += (performance.now() - this.restAt) / 1000 * orbSpeed.v; this.restAt = 0; }
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }
  /** At rest: the elapsed times and running progress still change once a second; tick them on a 250 ms timer (the
   *  frame loop's own text cadence) until two seconds pass with nothing to change. */
  private rest() {
    this.stopClock();
    let quiet = 0;
    this.restAt = performance.now();
    this.restClock = window.setInterval(() => {
      if (!this.running) { this.stopClock(); return; }
      const now = performance.now(), dt = (now - this.restAt) / 1000 * orbSpeed.v;
      this.clock += dt; this.restAt = now;
      if (this.tick(dt)) quiet = 0;
      else if (++quiet >= 8) this.stopClock();
    }, 250);
  }
  private stopClock() { if (this.restClock) { window.clearInterval(this.restClock); this.restClock = 0; } }
  stop() {
    this.running = false; cancelAnimationFrame(this.raf); this.raf = 0; this.stopClock(); clearTimeout(this.wheelTimer);
    this.ro?.disconnect(); this.ro = null; this.seen = new WeakSet();
  }
}
