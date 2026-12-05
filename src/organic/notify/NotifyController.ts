// Notify motion (W10), owner L4.
// Pulse: a column's title capsule grows into an island to show what happens and shrinks back into it. At rest it
// draws nothing: the capsule is L1's. It opens from the capsule's live rect and size (never from the geometry's
// widest-capsule box). Its compact copy shares the header capsule's click action.
// Tide: a Dock planet's notice opens in the Dock row (IslandTide02): its slot widens into a capsule, the row reflows
// (geometry `dockTide`), the last bar gives way down to 84, as the capsule widens, frame by frame (WM02). With the room a 1296-wide window has, it is the board's
// pill (a word or a number); a pill that asks something rises on click into the board's raised form with its buttons:
// one row when its words and buttons fit, else macOS's narrow action card (DockTideSide two rows: the options under
// the question), every word whole, the card growing upward from where the one-row card's bottom is.
// Tides fold away while something is dragged or the trash is out, so nothing ever overlaps.
// Glow: identity-coloured, card-sized behind an open Pulse, column-wide only for a stopping failure, an approval
// leaving the sandbox, or context >= 90 % (Playground02 HALO). Gradients end inside their own box (M03).
//
// Numbers: macOS Island/HeaderPulseState.swift (dwell .28, grace .14; bloom 288 x 58 r 29, action 292 x 86 r 26;
// opening width [.28,.74], height and radius [.36,.78]; closing width [.42,.70], height and radius [.34,.88];
// content in .11 / out .07, delay .06 opening, .14 back to compact; blur 8, scale .97). IslandTide02 T_.d: pill 68,
// pill height 32, raised 300 x 48 lifted 56, open [.42,.80], close [.50,.86], text in .12 after the shape.
import { oc, useOC } from '../../store';
import { approvalChoices, coreQuestions, questionAnswer, requestThread } from '../../core/requests';
import type { Conversation, ConvId, OrganicLayout } from '../../store/types';
import { computeGeometry, type OrganicGeometry, type Rect } from '../layout/geometry';
import { Spr, Loop, clamp, lerp, sm, phase, place, type Tune } from '../drag/kit';
import { take, release, partEl } from '../drag/takeover';
import { geo, inRect, liveRect, partRect, titleIn, viewport } from '../drag/seats';
import { copyOf, applyMaterial } from '../drag/clone';
import { dragController } from '../drag/DragLayer';
import { columnMotion, liveColumn } from '../layout/columnMotion';
import { frameKey, smearOf } from '../motion/smear';
import { headAlpha, headScale } from '../layout/fades';
import { bindDockRise, dockRise, DOCK_RISE_PX } from '../layout/dockRise';
import { dockLive, noteDockYield } from '../dock/overlay';
import { CROSS } from '../layout/crossing';
import { NoticeFeed, activityNotice, pendingNotice, type Notice, type NoticeKind } from './notices';
import { ACTIVITY_KINDS, activityCount, activityOf, onActivity, type ActivityEvent } from './activity';
import { indexCapsuleState, onIndexCapsule } from '../../transcript/longindex/capsuleSeam';
import { bindRequestIsland } from './requestRoute';
import { detailsOf } from './detailsApi';
import { noticeAllowed } from '../../settings';
import { currentLang, t, tr } from '../../i18n';
import { sidechatPaneRect } from '../../transcript/sidechat/geometry';

const OWNER = 'notify';

export const N = {
  DWELL: 0.28, GRACE: 0.14,
  // A Tide's orb menu opens this far above it (px; L5-12).
  MENU_GAP: 8,
  // Plan notices (user 11-27, M01 answer 2) are steady while a running plan ticks every 1.2-9 s (L3 b14): an update
  // while one is out only changes its words and keeps PLAN_READ s to be read, never past PLAN_MAX s out in all; once
  // folded, updates within PLAN_QUIET s do not open it again (a new plan neither: a running round sets one out as
  // soon as the last is done, which reopened it as it folded).
  PLAN_READ: 1.2, PLAN_MAX: 6, PLAN_QUIET: 10,
  BLOOM: { w: 288, h: 58, r: 29 }, ACTION: { w: 292, h: 86, r: 26 }, SIDE: 24,
  // Details (L1-04, batch 16): macOS IslandGeometry .expanded, min(336, column - 24) x 116, corner 24.
  DETAILS: { w: 336, h: 116, r: 24 },
  OPEN_W: [0.28, 0.74] as Tune, OPEN_H: [0.36, 0.78] as Tune, CLOSE_W: [0.42, 0.7] as Tune, CLOSE_H: [0.34, 0.88] as Tune,
  IN: 0.11, OUT: 0.07, DELAY_OPEN: 0.06, DELAY_COMPACT: 0.14, BLUR: 8, SCALE: 0.97,
  // Tide (IslandTide02 T_.d): pill 68 min, the slot asks for PILL_W; raised 300 x 48, lifted 56; taller when its
  // words need it (measured), then corner 22 (macOS DockTideSide two rows).
  PILL_MIN: 68, PILL_W: 132, PILL_H: 32, RAISED: { w: 300, h: 48, r: 24, r2: 22, lift: 56 },
  T_OPEN: [0.42, 0.8] as Tune, T_CLOSE: [0.5, 0.86] as Tune, T_MOVE: [0.42, 0.86] as Tune, T_TEXT_AT: 0.12,
  // WM02: the capsule opens at once now (no 70 ms bar lead); its words come in 30 ms behind the shape (they did 50 ms
  // behind it after the lead; 50 left ~60 ms of bare widening glass, R-plan "steady D").
  T_TEXT_IN: 0.03,
  // Halo fade (its shape and colours are macOS's: writeGlow / placeGlow, HALO_RGB).
  HALO_FADE: [0.3, 1] as Tune,
  // Sidechat pane over a column (L3: the pane fades in 180 ms, leaves in 200 ms, the column returns 120 ms later).
  VEIL_OUT: 0.18, VEIL_FADE: [0.12, 1] as Tune, UNVEIL_AFTER: 0.32,
};

/** Halo colours by notice kind (macOS HeaderPulsePresentation 292-294), as CSS "r g b"; the rest systemYellow (dark). */
const HALO_RGB: Partial<Record<NoticeKind, string>> = { stoppedError: '255 69 59', context: '255 158 10', done: '74 230 115' };
const haloRGB = (k?: NoticeKind) => (k && HALO_RGB[k]) || '255 214 10';

/** Pulse: compact / bloom / action / details (pinned open to its details, L1-04). Tide: compact / bloom (= the pill) /
 *  action (= raised). */
export type Mode = 'compact' | 'bloom' | 'action' | 'details';
const MODES: Mode[] = ['compact', 'bloom', 'action', 'details'];
type Where = 'pulse' | 'tide';
type PulseNoticeMode = 'bloom' | 'action';
type Size = Pick<Rect, 'w' | 'h'>;

interface Layer { k: number; to: 0 | 1; delay: number }

interface Island {
  conv: ConvId;
  where: Where;
  event: Notice | null;
  remaining: number;
  /** S0102-10: when `remaining` was last brought up to date (s, performance.now): the loop may sleep between. */
  countAt?: number;
  inside: boolean; hovering: boolean; hoverAge: number;
  mode: Mode;
  shown: Notice | null;
  /** The Tide pill's word for its shown notice in its slot at full width (fitPillWord). */
  pw: string | null;
  /** fitPillWord per notice id, for the window and layout in `fitKey` (a Tide is chosen only where its pill fits). */
  fits: Map<number, string | null>;
  fitKey: string;
  open: boolean;
  /** The notice whose halo is drawn (kept while it fades out, macOS displayedHalo). */
  haloN?: Notice | null;
  /** Tide: raised by a click on a pill that asks something. */
  pinned: boolean;
  focusAction?: boolean;
  /** Pressed on: no hover re-open until the pointer has left (the press was a column switch, not a look). */
  noHover: boolean;
  /** When it last opened (ms): a click that lands on it while it is still appearing is meant for what was there. */
  openAt: number;
  /** 1 shown .. 0 veiled: a sidechat pane covers its column (it fades with the pane, then is not drawn). */
  veil: number;
  /** A Tide crossing an input out of sight: where it fades (it stays there until nearly gone), and its last alpha. */
  crossX?: number; crossA?: number;
  /** A Tide: its slot's centre in the row last frame (WM02: L2 follows the Tide's own reflow a frame after this tick). */
  slotCx?: number;
  /** Tide: going back from the raised card into its slot; it springs there instead of taking the slot at once. */
  lowering?: boolean;
  /** A Tide whose planet stand-in is hidden by L5's mode flight (its conversation's copy flies): no glass either. */
  flying?: boolean;
  /** Seconds left before a column the pane uncovered may show its island again (the pane is leaving first). */
  unveilIn: number;
  // Shape: left, top, width, height, radius.
  x: Spr; y: Spr; w: Spr; h: Spr; r: Spr;
  layers: Record<Mode, Layer>;
  compactRect: Rect | null;
  pulseLimit?: number;
  pulseSizes: Partial<Record<PulseNoticeMode, Size>>;
  glow: Spr;
  rect: Rect | null;
  lastClock: string;
  at: number;
}

export interface IslandDom {
  island: HTMLElement | null;
  compact: HTMLElement | null;
  bloom: HTMLElement | null;
  action: HTMLElement | null;
  details: HTMLElement | null;
  planet: HTMLElement | null;
  glow: HTMLElement | null;
  clock: HTMLElement | null;
}

export interface NotifyScene { islands: Record<ConvId, { notice: Notice | null; mode: Mode; where: Where; pw?: string | null }> }

/**
 * A Tide pill's words, longest first (IslandTide02's narrow-capsule rule): the pill shows the longest that fits its
 * slot, else a shorter one, else only its icon (every notice has one: the Pulse's, dots for work, a check for done,
 * '!' for failures, '?' for a question). Numbers are always shown whole. Never an ellipsis. `icon`: the icon also
 * shows beside the word (requests, failures, a sub-agent waiting).
 * S0201-14: the words are said in the current language (the fit is measured on them; pillFor's cache key has the
 * language, so a switch fits again on the next tick).
 */
export function pillWords(n: Notice): { words: string[]; icon: boolean } {
  const err = n.kind === 'stoppedError' || n.kind === 'retryingError' || n.kind === 'subFailed';
  const icon = n.kind === 'approval' || n.kind === 'question' || n.kind === 'subWaiting' || err;
  const pct = (x: number | undefined) => `${Math.round((x ?? 0) * 100)}%`;
  switch (n.kind) {
    case 'approval': return { words: [t('Run?'), t('Run')], icon };
    case 'question': return { words: [t('Answer?'), t('pill|Ask')], icon };
    case 'tests': return { words: [pct(n.progress)], icon };
    case 'context': return { words: [t('{pct} context', { pct: pct(n.context) }), pct(n.context)], icon };
    case 'done': return { words: [t('Done')], icon };
    case 'stoppedError': return { words: [t('Stopped'), t('Stop')], icon };
    case 'retryingError': return { words: [t('Error')], icon };
    case 'spawn': return { words: [t('+1 agent'), '+1'], icon };
    case 'finish': return { words: [t('Agent done'), t('Done')], icon };
    case 'subFailed': return { words: [t('Failed')], icon };
    case 'subStopped': return { words: [t('Stopped'), t('Stop')], icon };
    case 'subWaiting': return { words: [t('pill|Asks')], icon };
    case 'reply': return { words: [t('Sent')], icon };
    // The ring beside the count; whole numbers only, never a step title (it never fits a Dock slot).
    case 'plan': {
      const p = n.plan;
      if (!p) return { words: [], icon: true };
      return { words: p.at > p.total ? [t('Plan done'), `${p.total}/${p.total}`]
        : [t('Step {at}/{total}', { at: p.at, total: p.total }), `${p.at}/${p.total}`], icon: true };
    }
    // S3002-02 (board 1 Tide): "Summary 2/4" beside the ring, "Summary ready" beside the check.
    case 'activity': {
      const a = n.activity;
      if (!a) return { words: [], icon: true };
      const short = tr(ACTIVITY_KINDS[a.kind].short);
      if (a.state === 'ready') return { words: [t('{short} ready', { short }), t('Ready')], icon: true };
      if (a.state === 'failed') return { words: [t('{short} failed', { short }), t('Failed')], icon: true };
      const { at, total } = activityCount(a);
      return { words: [t('{short} {at}/{total}', { short, at, total }), `${at}/${total}`], icon: true };
    }
    default: return { words: [t('Working'), t('Busy')], icon };
  }
}

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(t: string): number {
  if (!measureCtx) {
    measureCtx = document.createElement('canvas').getContext('2d');
    if (!measureCtx) return t.length * 7;
    const ref = document.querySelector('.l4n-pw') ?? document.body;
    measureCtx.font = `600 12px ${getComputedStyle(ref).fontFamily}`;
  }
  return measureCtx.measureText(t).width;
}

/** Tide pill padding: its planet in the left 38, 12 at the right end; an icon is 14 wide, 6 from the word. */
const PILL_PAD_L = 38, PILL_PAD_R = 12, PILL_ICON = 14, PILL_GAP = 6;
/** An icon-only pill is just wide enough for its planet and its icon, the icon centred in the right end cap
 *  (32 high: 9 = (32 - 14) / 2), so no empty run of glass after it (director 11-27). */
const PILL_ICON_PAD_R = 9;
export const PILL_ICON_W = PILL_PAD_L + PILL_ICON + PILL_ICON_PAD_R;
/** A raised Tide's words start here (its planet to the left; .l4n-raised padding-left). */
const RAISED_TEXT_X = 48;

/**
 * What a pill of slot width `w` shows: a word (with its icon when `pillWords` says so), '' for the icon alone, or null
 * when not even the icon fits, and then the Tide does not open: the planet stays a planet with its badge (director
 * 11-27, L1-07: a 46 px Focused slot at 900 showed a clipped "B").
 */
export function fitPillWord(n: Notice, w: number): string | null {
  const { words, icon } = pillWords(n);
  const room = w - PILL_PAD_L - PILL_PAD_R - (icon ? PILL_ICON + PILL_GAP : 0);
  for (const t of words) if (textWidth(t) <= room + 0.5) return t;
  return w >= PILL_ICON_W ? '' : null;
}

/** The width a Tide's slot asks for: N.PILL_W, or for the live activity its longest word with its icon (board 1: the
 *  pill is 150 for "Summary 2/3" and 162 for "Summary ready"; the bar before the Dock gives way that much). The
 *  geometry may still give less, and the pill then shows a shorter word (fitPillWord). */
function pillAsk(n: Notice): number {
  if (n.kind !== 'activity') return N.PILL_W;
  const word = pillWords(n).words[0];
  return word ? Math.ceil(PILL_PAD_L + PILL_ICON + PILL_GAP + textWidth(word) + PILL_PAD_R) + 2 : N.PILL_W;
}

const newLayer = (on: boolean): Layer => ({ k: on ? 1 : 0, to: on ? 1 : 0, delay: 0 });
const asks = (n: Notice | null | undefined) => !!n && (n.kind === 'approval' || n.kind === 'question');

/** S0102-10 (W6-17): a value compared by content (Core rebuilds nested objects on every event). */
const sameValue = (x: unknown, y: unknown) =>
  Object.is(x, y) || (typeof x === 'object' && typeof y === 'object' && x !== null && y !== null && JSON.stringify(x) === JSON.stringify(y));
/** Whether any conversation changed in something other than its items (what streaming changes, token by token).
 *  Nothing here reads items: notices come from the feed (its own diff) and the live activity from its events. */
function conversationsChanged(a: Record<ConvId, Conversation>, b: Record<ConvId, Conversation>): boolean {
  if (a === b) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return true;
  for (const id of kb) {
    const x = a[id], y = b[id];
    if (x === y) continue;
    if (!x || !y) return true;
    for (const f of Object.keys(y) as (keyof Conversation)[]) if (f !== 'items' && !sameValue(x[f], y[f])) return true;
    for (const f of Object.keys(x)) if (!(f in y)) return true;
  }
  return false;
}

export class NotifyController {
  feed = new NoticeFeed();
  dom = new Map<ConvId, IslandDom>();
  private islands = new Map<ConvId, Island>();
  /** A raised Tide's content height (its words wrap, its buttons may go under them), from a ResizeObserver. */
  private raisedH = new Map<ConvId, number>();
  private raisedEl = new Map<ConvId, HTMLElement>();
  /** The details card's height (its words wrap rather than being cut; 116 is macOS's). */
  private detailsH = new Map<ConvId, number>();
  private detailsEl = new Map<ConvId, HTMLElement>();
  private raisedObs = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
    for (const e of entries) {
      const el = e.target as HTMLElement, conv = el.dataset.conv;
      if (!conv) continue;
      const h = Math.ceil(e.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight);
      const content = el.dataset.pulseContent as PulseNoticeMode | undefined;
      if (content) {
        const island = this.islands.get(conv);
        const w = e.borderBoxSize?.[0]?.inlineSize ?? el.offsetWidth;
        if (island?.where === 'pulse' && w > 0 && h > 0) {
          const last = island.pulseSizes[content];
          if (last?.w !== w || last.h !== h) { island.pulseSizes[content] = { w, h }; this.loop.kick(); }
        }
        continue;
      }
      const map = el.classList.contains('l4d-card') ? this.detailsH : this.raisedH;
      if (h > 0 && h !== map.get(conv)) { map.set(conv, h); this.loop.kick(); }
    }
  });
  /** Per conversation: the plan words last shown, when that plan notice opened and when it was last out (s). */
  private plans = new Map<ConvId, { text: string; openedAt: number; lastOut: number }>();
  private loop = new Loop(dt => this.tick(dt));
  /** L2 (batch 15, L2-10): where each raised Tide card is going, for the Dock plates to give way to. */
  private raisedAt = new Map<ConvId, { x: number; y: number; w: number; h: number }>();
  private setScene: (patch: NotifyScene['islands'], sync?: boolean) => void;
  private off: (() => void) | null = null;
  private offRequest: (() => void) | null = null;
  private unsubStore: (() => void) | null = null;
  private offFrame: (() => void) | null = null;
  private offRise: (() => void) | null = null;
  private offActivity: (() => void) | null = null;
  private offIndexCapsule: (() => void) | null = null;
  /** The running task said on hover (one notice per task and step, so a hovered Pulse keeps one identity). */
  private liveNotices = new Map<ConvId, Notice>();
  private px = -1; private py = -1;
  private lastClick: unknown = null;
  /** S0102-10 (W6-17): the loop sleeps while nothing moves; time-driven changes (a notice running out, the island
   *  clock's next second) wake it with a timer. A notice's time counts wall time from when it came (`countAt`). */
  private wakeAt = Infinity;
  private wakeTimer = 0;
  private offDock: (() => void) | null = null;

  constructor(setScene: (patch: NotifyScene['islands'], sync?: boolean) => void) { this.setScene = setScene; }

  attach() {
    this.offRequest = bindRequestIsland(conv => this.openRequest(conv));
    this.feed.start();
    this.off = this.feed.on(n => this.receive(n));
    this.offActivity = onActivity(e => this.receiveActivity(e));
    // S3002-03 (board 2): the index summary's capsule lands back in the column; it says "Index summary" once now.
    this.offIndexCapsule = onIndexCapsule(e => { if (e.type === 'landed') this.indexLanded(e.conv); });
    window.addEventListener('pointermove', this.onMove, { passive: true });
    window.addEventListener('pointerdown', this.onDownAnywhere, true);
    window.addEventListener('keydown', this.onKey, true);
    document.documentElement.addEventListener('pointerleave', this.onLeave);
    // A Pulse rides its capsule in L1's own frame, after L1 has placed it (no lag, no one-frame jump).
    this.offFrame = columnMotion.onFrame(() => { this.ridePulses(); this.rideTides(); });
    // A Tide rides its Dock slot and its neighbours (L2's springs): they wake it in their own frame.
    const onDock = () => this.rideTides();
    dockLive.followers.add(onDock);
    this.offDock = () => { dockLive.followers.delete(onDock); };
    // A Tide is part of the Dock row: it rises with the bars and planets (L1's shared Dock rise).
    this.offRise = bindDockRise(() => this.rideRise());
    // Layout, answers and glow conditions change without a notice: look again (a check, not an animation).
    this.unsubStore = useOC.subscribe((st, prev) => {
      // A conversation that leaves its column (Dock, Focused, Split, a swap) takes its island along in the same task.
      if (st.layout !== prev.layout || st.dragPreview !== prev.dragPreview) this.syncWhere();
      // S0102-10 (W6-17): not on every streamed token (items only): that ran a full tick, with live rect reads, per
      // store write (20 a second per streaming chat in the mock).
      if (st.layout !== prev.layout || st.dragPreview !== prev.dragPreview || st.mode !== prev.mode
        || conversationsChanged(prev.conversations, st.conversations)
        || st.overlay !== prev.overlay || st.dragging !== prev.dragging || st.dockTide !== prev.dockTide
        || st.settings !== prev.settings || st.sidechatOpen !== prev.sidechatOpen
        // L3 clears its covering field when the pane has left (after its fade): the uncovered Pulse comes back then.
        || st.sidechatCovering !== prev.sidechatCovering) this.loop.kick();
      if (st.overlay !== prev.overlay && st.overlay.kind === 'customize') {
        const pulse = this.islands.get(st.overlay.conv);
        if (pulse?.where === 'pulse' && pulse.open) this.hideNow(pulse);
      }
    });
    this.loop.kick();
  }
  detach() {
    this.offRequest?.(); this.offRequest = null;
    this.off?.(); this.off = null;
    this.offActivity?.(); this.offActivity = null;
    this.offIndexCapsule?.(); this.offIndexCapsule = null;
    this.feed.stop();
    this.unsubStore?.(); this.unsubStore = null;
    this.offFrame?.(); this.offFrame = null;
    this.offRise?.(); this.offRise = null;
    this.offDock?.(); this.offDock = null;
    window.clearTimeout(this.wakeTimer); this.wakeTimer = 0;
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerdown', this.onDownAnywhere, true);
    window.removeEventListener('keydown', this.onKey, true);
    document.documentElement.removeEventListener('pointerleave', this.onLeave);
    this.loop.stop();
    for (const i of this.islands.values()) this.hideNow(i);
    oc().setDockTide(null);
  }

  debug() {
    const list = [...this.islands.values()].filter(i => i.open || i.event).map(i => ({
      conv: i.conv, where: i.where, mode: i.mode, open: i.open, pinned: i.pinned, event: i.event?.kind, text: i.event?.text,
      rect: i.rect && { x: Math.round(i.rect.x), y: Math.round(i.rect.y), w: Math.round(i.rect.w), h: Math.round(i.rect.h) },
      remaining: +i.remaining.toFixed(2), veil: +i.veil.toFixed(2), unveilIn: +i.unveilIn.toFixed(2), layers: Object.fromEntries(Object.entries(i.layers).map(([k, L]) => [k, +L.k.toFixed(2)])),
    }));
    return { loop: this.loop.running, dockTide: oc().dockTide, islands: list, lastClick: this.lastClick };
  }
  loopRunning() { return this.loop.running; }
  /** Conversations whose Pulse shows a column-wide halo now (debug action l4.halos). */
  columnHalos(): ConvId[] {
    return [...this.islands.values()].filter(i => i.haloN?.halo === 'column' && i.glow.x > 0.01).map(i => i.conv);
  }

  private onMove = (e: PointerEvent) => {
    this.px = e.clientX; this.py = e.clientY;
    // Hover only matters over the header band (compact capsules) or while an island is out.
    if (e.clientY < 200 || [...this.islands.values()].some(i => i.open)) this.loop.kick();
  };
  private onLeave = () => { this.px = -1; this.py = -1; this.loop.kick(); };
  /** A press outside a raised Tide lowers it (the press still reaches what it was on). */
  private onDownAnywhere = (e: PointerEvent) => {
    for (const i of this.islands.values()) {
      if (i.where === 'pulse') {
        const r = i.open ? i.rect : this.capsuleRect(i);
        if (r && e.clientX >= r.x && e.clientX <= r.x + r.w && e.clientY >= r.y && e.clientY <= r.y + r.h) { i.noHover = true; i.hovering = false; }
      }
      if (!i.pinned) continue;
      const el = this.dom.get(i.conv)?.island;
      if (el && e.target instanceof Node && el.contains(e.target)) continue;
      i.pinned = false;
      this.loop.kick();
    }
  };
  private onKey = (e: KeyboardEvent) => {
    const s = oc();
    if (s.mode !== 'organic' || s.overlay.kind !== 'none' || e.defaultPrevented || e.isComposing
      || e.repeat || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (!target || target.isContentEditable || target.closest('input, textarea, select, [data-island-answer]')) return;
    const surface = target.closest<HTMLElement>('[data-l4-island], [data-head-cap], [data-dock-orb]');
    if (!surface && target !== document.body) return;
    const pinned = [...this.islands.values()].find(i => i.pinned);
    const conv = surface?.dataset.l4Island ?? surface?.dataset.headCap ?? surface?.dataset.dockOrb ?? pinned?.conv ?? s.layout.full;
    const i = conv ? this.islands.get(conv) : undefined;
    const visible = i?.mode === 'action' && i.layers.action.k > 0.6 && this.vis(i) > 0.5;
    const n = visible ? i.shown : null;
    const option = /^[1-9]$/.test(e.key) && n?.kind === 'question' ? n.options?.[Number(e.key) - 1] : undefined;

    if (conv && option) this.act(conv, 'answer', option, n?.requestId, e.isTrusted);
    else if (conv && e.key === 'Escape' && n && surface?.dataset.l4Island) {
      this.act(conv, n.kind === 'approval' ? 'cancel' : 'skip', '', n.requestId, e.isTrusted);
    } else if (conv && e.key === 'Enter' && n?.kind === 'approval' && !target.closest('button')) {
      this.act(conv, 'run', '', n.requestId, e.isTrusted);
    } else if (conv && e.key === 'Enter' && !visible && this.openRequest(conv, true)) {
      // The island will take keyboard focus as its action layer appears.
    } else if (e.key === 'Escape' && pinned) {
      pinned.pinned = false;
      this.loop.kick();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  private island(conv: ConvId, where: Where): Island {
    let i = this.islands.get(conv);
    if (!i) {
      i = {
        conv, where, event: null, remaining: 0, inside: false, hovering: false, hoverAge: 0, mode: 'compact', shown: null, pw: null, fits: new Map(), fitKey: '',
        open: false, pinned: false, noHover: false, openAt: 0, veil: 1, unveilIn: 0, x: new Spr(0), y: new Spr(0), w: new Spr(0), h: new Spr(0), r: new Spr(0),
        layers: { compact: newLayer(true), bloom: newLayer(false), action: newLayer(false), details: newLayer(false) },
        compactRect: null, pulseSizes: {}, glow: new Spr(0), rect: null, lastClock: '', at: 0,
      };
      this.islands.set(conv, i);
    }
    return i;
  }

  receive(n: Notice) {
    // Settings > Notifications: All, Important (urgent only) or Off (L3-9).
    if (!noticeAllowed(n)) return;
    const where = this.whereOf(n.conv);
    if (!where) return;
    const i = this.island(n.conv, where);
    // A request that has just been answered is retired before its reply arrives (they come in one store write).
    if (i.event?.requestId && !this.stillPending(i.conv, i.event.requestId)) { i.event = null; i.remaining = 0; }
    // An urgent notice is not covered by an ordinary one (macOS HeaderPulseState.receive).
    if (i.event?.urgent && !n.urgent && i.remaining > 0) return;
    if (n.kind === 'plan') {
      // Plan progress never takes a request's place: while an approval or a question waits for the user (also after
      // its own notice has run out) the update does not show; the next one says the count as it is then.
      if (pendingNotice(oc().conversations[n.conv])) return;
      const now = performance.now() / 1000, ps = this.plans.get(n.conv);
      // Nothing new to say.
      if (ps && ps.text === n.text) return;
      // A plan notice already out: only its words change (no rebloom push); it stays to be read, within its time out.
      if (i.event?.kind === 'plan' && i.remaining > 0 && ps) {
        // Its time so far first (the loop may have slept since it last counted).
        if (i.countAt !== undefined) { i.remaining = Math.max(0, i.remaining - (now - i.countAt)); i.countAt = now; }
        i.event = n; i.at = performance.now();
        i.remaining = Math.max(i.remaining, Math.min(N.PLAN_READ, Math.max(0, N.PLAN_MAX - (now - ps.openedAt))));
        ps.text = n.text;
        this.loop.kick();
        return;
      }
      // Folded a moment ago: it does not open again yet.
      if (ps && now - ps.lastOut < N.PLAN_QUIET) return;
      this.plans.set(n.conv, { text: n.text, openedAt: now, lastOut: now });
    }
    i.event = n;
    i.remaining = n.hold;
    i.countAt = performance.now() / 1000;
    i.at = performance.now();
    if (i.open && i.mode !== 'compact' && i.where === 'pulse') i.w.v += 70; // rebloom: a small push in width
    this.loop.kick();
  }

  /**
   * The conversation's live activity (S3002-02, board 1). Start and end are said once (2.4 s / 3 s) by the Pulse or
   * the Tide; a step only changes the words of the one that is out (the capsule's own ring and count step anyway). A
   * cancelled task's notice goes at once.
   */
  private receiveActivity(e: ActivityEvent) {
    const t = e.task;
    this.liveNotices.delete(t.conv);
    const i = this.islands.get(t.conv);
    const mine = i?.event?.kind === 'activity' && i.event.activity?.id === t.id;
    if (e.type === 'cancel') {
      if (i && mine) { i.event = null; i.remaining = 0; this.loop.kick(); }
      return;
    }
    // Only the conversation's live activity (its earliest running task, the one the capsule shows) speaks, its end
    // included; another task's end stays on its Constellation plate (board 2, S3002-03).
    if (!e.capsule) return;
    // S3002-03 (board 2): while the index holds the capsule (docked at its header, or flying), the index shows the
    // start and the end itself; the start is said once when the capsule lands (indexLanded).
    if (t.kind === 'index-summary' && e.type !== 'step' && indexCapsuleState(t.conv)) return;
    const n = activityNotice(t);
    if (!n) return;
    // A Peek open on it says start and end in its own capsule (PeekBody.tsx); the Dock gets the ring back after.
    const o = oc().overlay;
    if (e.type !== 'step' && o.kind === 'peek' && o.conv === t.conv && this.whereOf(t.conv) === 'tide') return;
    if (e.type === 'step') {
      if (i && mine && i.remaining > 0) { i.event = n; this.loop.kick(); }
      else this.loop.kick();
      return;
    }
    this.receive(n);
  }

  /** S3002-03: the index summary's capsule landed in the column: say it once if it is the live activity. */
  private indexLanded(conv: ConvId) {
    const t = activityOf(conv);
    if (t?.kind !== 'index-summary') return;
    const n = activityNotice(t);
    if (n) this.receive(n);
  }

  /** What a hovered Pulse or Tide says while a task runs and nothing else is out: its live activity. */
  private liveNotice(conv: ConvId): Notice | null {
    const t = activityOf(conv);
    if (!t) { this.liveNotices.delete(conv); return null; }
    const kept = this.liveNotices.get(conv);
    if (kept?.activity?.id === t.id && kept.activity.done === t.done && kept.activity.total === t.total) return kept;
    const n = activityNotice(t);
    if (n) this.liveNotices.set(conv, n); else this.liveNotices.delete(conv);
    return n;
  }

  /** A Peek open on this Dock conversation carries its live activity (board 1): its Tide stays folded meanwhile. */
  private peekCarries(i: Island): boolean {
    const o = oc().overlay;
    return i.where === 'tide' && o.kind === 'peek' && o.conv === i.conv && (i.event?.kind === 'activity' || !i.event);
  }

  private stillPending(conv: ConvId, requestId: string) {
    const c = oc().conversations[conv];
    return c?.pending?.approval?.id === requestId || c?.pending?.question?.id === requestId;
  }

  // ---------- Frame ----------
  private tick(dt: number): boolean {
    const now = performance.now() / 1000;
    this.wakeAt = Infinity;
    const m = this.tickAll(dt);
    // Nothing moves: sleep, with a timer for the next time-driven change (rule 8; it ran every frame while any
    // island was open, for a countdown and a clock that change a few times a second at most).
    window.clearTimeout(this.wakeTimer); this.wakeTimer = 0;
    if (!m && this.wakeAt < Infinity) {
      this.wakeTimer = window.setTimeout(() => { this.wakeTimer = 0; this.loop.kick(); }, Math.max(0, (this.wakeAt - now) * 1000) + 4);
    }
    return m;
  }
  /** A time-driven change `s` seconds from now. */
  private needIn(s: number) { this.wakeAt = Math.min(this.wakeAt, performance.now() / 1000 + Math.max(0, s)); }
  /** An open Tide rides things that move in other loops (Dock springs, bars): when this loop is asleep, run one tick in
   *  their frame (no frame of lag) and keep running if that tick moved anything. */
  private rideTides() {
    if (this.loop.running || ![...this.islands.values()].some(i => i.where === 'tide' && i.open)) return;
    if (this.tick(1 / 60)) this.loop.kick();
  }

  private tickAll(dt: number): boolean {
    const s = oc();
    // The stage keeps the header until its return flight finishes, after the store overlay has closed.
    const orbDetail = s.overlay.kind === 'customize' ? s.overlay.conv
      : document.querySelector<HTMLElement>('style[data-oc-orb-detail]')?.dataset.ocOrbDetail;
    const shownL: OrganicLayout = s.dragPreview ?? s.layout;
    let m = false;
    const g = geo(shownL);
    for (const id of g.columnIds) this.island(id, 'pulse');
    for (const o of g.dockOrbs) this.island(o.id, 'tide');
    for (const i of [...this.islands.values()]) {
      const where = this.whereOf(i.conv, g);
      if ((where !== i.where || !where) && !this.leavingInPlace(i)) {
        this.hideNow(i);
        i.event = null; i.remaining = 0; i.pinned = false;
        if (where) i.where = where; else { this.islands.delete(i.conv); continue; }
      }
      if (this.tickCommon(i, dt, orbDetail)) m = true;
    }
    if (this.tickTideRow(dt)) m = true;
    for (const i of this.islands.values()) {
      if (i.where === 'pulse' ? this.tickPulse(i, dt, orbDetail) : this.tickTide(i, dt)) m = true;
    }
    for (const c of [...this.raisedAt.keys()]) {
      const i = this.islands.get(c);
      // Still springing down from the card counts as raised (the plate comes back once it is in its slot).
      if (!i || !i.open || i.where !== 'tide' || (i.mode !== 'action' && !i.lowering)) this.raisedAt.delete(c);
    }
    noteDockYield({ tideRaised: this.raisedAt.values().next().value ?? null });
    return m;
  }

  /**
   * The column a sidechat pane stands over (L3, W16): its Pulse and glows must not show through the pane. L3's store
   * field `sidechatCovering` when it exists, else the same rule the pane uses (the column beside the full one).
   */
  covered(): ConvId | null {
    const s = oc();
    if (s.sidechatCovering !== undefined) return s.sidechatCovering;
    if (s.mode !== 'organic') return null;
    const full = s.layout.full;
    const side = full ? s.sidechatOpen?.[full] : undefined;
    if (!full || !side || !s.conversations[side]) return null;
    try { return sidechatPaneRect(geo(s.dragPreview ?? s.layout), full)?.covers ?? null; } catch { return null; }
  }

  /** Where a conversation is shown now, by the geometry (Focused and Split show some columns as Dock planets). */
  private whereOf(conv: ConvId, g = geo(oc().dragPreview ?? oc().layout)): Where | null {
    if (g.columnIds.includes(conv)) return 'pulse';
    if (g.dockOrbs.some(o => o.id === conv)) return 'tide';
    return null;
  }

  /** Islands whose conversation changed place go away in this task (nothing left at the old place). */
  private syncWhere() {
    const s = oc();
    const g = geo(s.dragPreview ?? s.layout);
    for (const i of [...this.islands.values()]) {
      const where = this.whereOf(i.conv, g);
      if (where === i.where || this.leavingInPlace(i)) continue;
      this.hideNow(i);
      i.event = null; i.remaining = 0; i.pinned = false;
      if (where) i.where = where; else this.islands.delete(i.conv);
    }
    this.loop.kick();
  }

  /** In the Dock rise's own frame: open Tides in the row move with it (no frame behind the bars and planets). */
  private rideRise() {
    const tides = [...this.islands.values()].filter(i => i.where === 'tide' && i.open);
    if (!tides.length) return;
    const s = oc();
    const g = geo(s.dragPreview ?? s.layout);
    const rowCy = g.dockRow.y + g.dockRow.h / 2 - dockRise.get().px;
    for (const i of tides) {
      if (i.mode === 'action') continue; // the raised form springs on its own
      i.y.set(rowCy - i.h.x / 2);
      this.writeShape(i);
    }
    this.loop.kick();
  }

  /** Called by L1's column engine after it has placed every column this frame. */
  private ridePulses() {
    for (const i of this.islands.values()) {
      if (i.where !== 'pulse' || !i.open) continue;
      const cap = this.capsuleRect(i);
      if (!cap) continue;
      i.compactRect = cap;
      this.placePulse(i, cap);
      this.writeShape(i);
      const el = this.dom.get(i.conv)?.glow;
      if (el && i.rect) this.placeGlow(i, el);
      this.writeVeil(i);
    }
  }

  private placePulse(i: Island, cap: Rect) {
    const s = oc();
    // Kept inside its column where the column is now (L1's live geometry), not where it is going: against the target
    // frame a Pulse leapt ahead of its header while the columns moved (reorder, L1-10 check).
    const frame = liveColumn(i.conv)?.frame ?? geo(s.dragPreview ?? s.layout).columns.find(cc => cc.id === i.conv)?.frame;
    const margin = N.SIDE / 2, viewW = viewport().w;
    const left = Math.max(0, frame?.x ?? 0) + margin;
    const right = Math.min(viewW, frame ? frame.x + frame.w : viewW) - margin;
    i.pulseLimit = Math.max(0, right - left);
    const style = this.dom.get(i.conv)?.island?.style;
    style?.setProperty('--l4n-room', `${i.pulseLimit}px`);
    style?.setProperty('--l4n-compact-width', `${cap.w}px`);
    const w = this.islandWidth(i);
    i.x.set(clamp(cap.x + (cap.w - w) / 2, left, Math.max(left, right - w)));
    i.y.set(cap.y);
  }

  /** Hover, expiry and what each island wants to show. */
  private tickCommon(i: Island, dt: number, orbDetail?: ConvId): boolean {
    const s = oc();
    let m = false;
    if (i.event?.requestId && !this.stillPending(i.conv, i.event.requestId)) { i.event = null; i.remaining = 0; }
    if (i.event?.requestId && s.conversations[i.conv]?.pending?.queue) {
      const head = pendingNotice(s.conversations[i.conv]);
      if (head?.requestId === i.event.requestId &&
          (head.requestPosition?.index !== i.event.requestPosition?.index || head.requestPosition?.total !== i.event.requestPosition?.total)) {
        i.event = head;
      }
    }
    // The setting changed while it was out: it folds now.
    if (i.event && !noticeAllowed(i.event)) { i.event = null; i.remaining = 0; i.pinned = false; }
    if (i.pinned && !pendingNotice(s.conversations[i.conv])) i.pinned = false;
    if (!i.pinned) i.focusAction = false;
    // S0102-10 (W6-17): a closed Pulse's capsule is read from the page (a forced layout after every streamed token) only
    // when the pointer is near where the geometry puts it (60 px around); elsewhere it cannot be inside.
    const near = (): boolean => {
      if (this.px < 0) return false;
      const t = titleIn(geo(s.dragPreview ?? s.layout), i.conv);
      return !t || inRect(t, this.px, this.py, 60);
    };
    const r = i.open ? i.rect : i.where === 'pulse' && near() ? this.capsuleRect(i) : null;
    // The capsule's chevron is only a mark (R04): resting on it is resting on the capsule.
    const hidden = i.where === 'pulse' && (orbDetail === i.conv || this.covered() === i.conv);
    const inside = !!r && s.overlay.kind === 'none' && !s.dragging && !hidden
      && this.px >= r.x && this.px <= r.x + r.w && this.py >= r.y && this.py <= r.y + r.h;
    if (inside !== i.inside) { i.inside = inside; i.hoverAge = 0; if (!inside) i.noHover = false; }
    i.hoverAge += dt;
    if (i.inside && !i.noHover && !i.hovering && i.hoverAge >= N.DWELL) i.hovering = true;
    if (!i.inside && i.hovering && i.hoverAge >= N.GRACE) i.hovering = false;
    if (i.inside !== i.hovering) m = true;
    const waits = asks(i.event) && hidden;
    if (i.event && !i.inside && !i.pinned && !waits) {
      const now = performance.now() / 1000;
      i.remaining -= i.countAt === undefined ? 0 : Math.max(0, now - i.countAt);
      i.countAt = now;
      if (i.remaining <= 0) { i.event = null; i.remaining = 0; m = true; } else this.needIn(i.remaining);
    } else i.countAt = undefined;
    if (i.event?.kind === 'plan') { const ps = this.plans.get(i.conv); if (ps) ps.lastOut = performance.now() / 1000; }
    return m;
  }

  /** Content first (rendered in this task), then the shape. */
  private setMode(i: Island, want: Notice | null, mode: Mode) {
    if (mode === i.mode && (mode === 'details' || want?.id === i.shown?.id)) return;
    const opening = mode !== 'compact' && !i.open;
    const queuedChange = mode === 'action' && i.mode === 'action' && want?.requestPosition &&
      (want.requestId !== i.shown?.requestId || want.requestPosition.total !== i.shown?.requestPosition?.total);
    if (want) i.shown = want;
    if (i.where === 'tide' && i.shown) i.pw = this.pillFor(i, i.shown);
    // Folding back into its capsule: the capsule may have changed while the Pulse was out (S3002-02: the live
    // activity's ring and count came, or went at its end), so the compact copy is taken again from the capsule as it
    // is now; the Pulse then lands on exactly what shows when it hands back.
    if (mode === 'compact' && i.mode !== 'compact' && i.open && i.where === 'pulse') this.recopyCompact(i);
    this.setScene({ [i.conv]: { notice: i.shown, mode, where: i.where, pw: i.pw } }, opening || !!queuedChange);
    // Use the incoming card's size for the existing fit and spring on the very first frame.
    // The ResizeObserver updates later, after the larger prompt or buttons would already have been clipped.
    if (queuedChange) {
      const content = this.dom.get(i.conv)?.action?.firstElementChild;
      if (content instanceof HTMLElement) {
        const size = { w: content.offsetWidth, h: content.offsetHeight };
        if (i.where === 'pulse') i.pulseSizes.action = size;
        else this.raisedH.set(i.conv, size.h);
      }
    }
    if (opening) this.open(i);
    for (const k of MODES) {
      const L = i.layers[k];
      const to: 0 | 1 = k === mode ? 1 : 0;
      if (L.to !== to) {
        L.to = to;
        // Pulse follows macOS PulseContentPhase: outgoing text leaves immediately, incoming text waits.
        L.delay = i.where === 'tide' ? (to ? N.T_TEXT_IN : N.T_TEXT_AT * 0.5)
          : !to ? 0 : mode === 'compact' ? N.DELAY_COMPACT : N.DELAY_OPEN;
      }
    }
    if (i.where === 'tide' && i.mode === 'action' && mode !== 'action') i.lowering = true;
    if (mode === 'action') i.lowering = false;
    i.mode = mode;
  }

  private capsuleRect(i: Island): Rect | null {
    const s = oc();
    return partRect(geo(s.dragPreview ?? s.layout), i.conv, 'title');
  }

  private planetRect(i: Island): Rect | null {
    const s = oc();
    return partRect(geo(s.dragPreview ?? s.layout), i.conv, 'dock-orb');
  }

  /** Opening: the island takes the capsule's (or the planet's) exact place in the same task its owner hides it. */
  private open(i: Island) {
    const d = this.dom.get(i.conv);
    const r = i.where === 'pulse' ? this.capsuleRect(i) : this.planetRect(i);
    if (!r || !d?.island) return;
    i.open = true;
    i.openAt = performance.now();
    i.compactRect = r;
    i.x.set(r.x); i.y.set(r.y); i.w.set(r.w); i.h.set(r.h); i.r.set(Math.min(r.w, r.h) / 2);
    i.glow.set(0);
    for (const k of MODES) i.layers[k] = newLayer(k === 'compact' && i.where === 'pulse');
    if (d.compact) d.compact.replaceChildren();
    if (i.where === 'pulse') {
      const el = partEl(i.conv, 'title');
      if (el && d.compact) {
        const cp = copyOf(el);
        cp.node.classList.toggle('is-current', oc().layout.full === i.conv);
        d.compact.appendChild(cp.node);
        d.compact.style.width = `${cp.w}px`;
        d.compact.style.height = `${cp.h}px`;
        applyMaterial(d.island, cp.material);
      } else applyMaterial(d.island, null);
    } else applyMaterial(d.island, null);
    d.island.style.display = 'block';
    if (d.glow) d.glow.style.display = 'block';
    this.writeShape(i);
    take(OWNER, i.conv, i.where === 'pulse' ? 'title' : 'dock-orb');
  }

  private recopyCompact(i: Island) {
    const d = this.dom.get(i.conv), el = partEl(i.conv, 'title');
    if (!d?.compact || !el) return;
    const cp = copyOf(el);
    cp.node.classList.toggle('is-current', oc().layout.full === i.conv);
    d.compact.replaceChildren(cp.node);
    d.compact.style.width = `${cp.w}px`;
    d.compact.style.height = `${cp.h}px`;
  }

  /** Closed: nothing of the island is drawn at all (display none), and the owner's part shows in the same task. */
  private hideNow(i: Island) {
    i.lowering = false;
    const d = this.dom.get(i.conv);
    if (d) {
      if (d.island) { d.island.style.display = 'none'; d.island.style.opacity = ''; d.island.style.pointerEvents = ''; applyMaterial(d.island, null); }
      if (d.glow) { d.glow.style.display = 'none'; d.glow.style.opacity = '0'; }
      // A Tide's planet rides the capsule; closed, it is not drawn (the Dock's own planet is back).
      if (d.planet) d.planet.style.display = 'none';
      d.compact?.replaceChildren();
      for (const el of [d.compact, d.bloom, d.action, d.details]) if (el) { el.style.opacity = '0'; el.style.filter = 'none'; el.style.pointerEvents = 'none'; }
    }
    if (i.open) release(OWNER, i.conv, i.where === 'pulse' ? 'title' : 'dock-orb');
    i.open = false; i.shown = null; i.mode = 'compact'; i.rect = null;
    i.layers = { compact: newLayer(true), bloom: newLayer(false), action: newLayer(false), details: newLayer(false) };
    this.setScene({ [i.conv]: { notice: null, mode: 'compact', where: i.where, pw: null } });
  }

  private tickLayers(i: Island, dt: number): boolean {
    let m = false;
    const pulse = i.where === 'pulse';
    let entering: Layer | undefined;
    let leaving = false;
    for (const L of Object.values(i.layers)) {
      if (L.delay > 0) { L.delay -= dt; m = true; continue; }
      if (L.k === L.to) continue;
      if (pulse && L.to) { entering = L; continue; }
      L.k = phase(L.k, L.to, dt, N.IN, pulse ? N.OUT : N.IN);
      leaving ||= pulse && L.k > 0;
      m = true;
    }
    // An interrupted morph can reverse direction before the delay is up. Allow one visible text plane at a time.
    if (entering && !leaving) { entering.k = phase(entering.k, 1, dt, N.IN, N.OUT); m = true; }
    return m;
  }

  /** A Pulse stands in for its column's capsule, so it shows as L1's header group does (fades.ts): headAlpha (out of
   *  sight while crossing another header, in / out where it stands coming or going) and headScale (0.8 .. 1 then). */
  private head(i: Island): { a: number; s: number } {
    // A Tide shows as much as its Dock planet does (L2's dockLive `v`: below 1 while L1's crossing plan has it out of
    // sight crossing an input). It fades where it is, moves out of sight and comes back at its new place with the
    // planet, never over an input in sight (L1-15: C's Tide slid across B's input, Split -> Focused with a sidechat).
    if (i.where === 'tide') return { a: i.flying ? 0 : clamp(dockLive.orbs.get(i.conv)?.v ?? 1, 0, 1), s: 1 };
    const g = liveColumn(i.conv);
    return g ? { a: clamp(headAlpha(g), 0, 1), s: headScale(g) } : { a: 1, s: 1 };
  }

  /** An open Pulse whose column has left while its header still fades out where it stood (L1: a header that goes
   *  with nothing in its place fades in place): the Pulse stays there and fades with it, then goes. */
  private leavingInPlace(i: Island): boolean {
    if (i.where !== 'pulse' || !i.open) return false;
    const g = liveColumn(i.conv);
    return !!g && g.leaving && headAlpha(g) > 0.01;
  }

  /** How much of an island shows: its veil (a sidechat pane over its column) times its header's alpha. */
  private vis(i: Island): number {
    return i.veil * this.head(i).a;
  }

  private writeVeil(i: Island) {
    const d = this.dom.get(i.conv);
    const v = this.vis(i);
    if (d?.island) {
      d.island.style.opacity = v >= 1 ? '' : v.toFixed(3);
      // Nearly gone: not hit either (its column is mid-crossing or covered).
      d.island.style.pointerEvents = v < 0.5 ? 'none' : '';
    }
    if (d?.glow) d.glow.style.opacity = (i.glow.x * v).toFixed(3);
  }

  private writeShape(i: Island) {
    const d = this.dom.get(i.conv);
    if (!d?.island) return;
    const x = i.x.x, y = i.y.x, w = this.islandWidth(i), h = Math.max(0, i.h.x);
    // With its header it grows from / shrinks to 0.8 coming or going (about its top centre, where it hangs).
    const sk = this.head(i).s;
    // W6-06 (motion/smear.ts, the user's 10-28 rule): an island riding its header is a solid (it stretches along its
    // own step), its words are ink (they smear); still islands are untouched.
    const smear = smearOf(`l4:${i.conv}:${i.where}`);
    smear.move(x + w / 2, y, frameKey());
    place(d.island, x, y, w, h, Math.min(i.r.x, h / 2, w / 2),
      `${sk < 0.9995 ? ` scale(${sk.toFixed(4)})` : ''}${smear.stretch(w * sk, h * sk, sk)}`);
    const ink = smear.inkFilter(true);
    i.rect = { x, y, w, h };
    for (const k of MODES) {
      const el = d[k];
      if (!el) continue;
      let op = sm(i.layers[k].k);
      // A closing Tide's words are clipped by its shrinking glass instead of fading before it: they stay until the pill
      // is about its planet and icon wide, then go. Fading on time left ~110 ms of bare pill beside its planet as a
      // 132 px pill closed (R-plan at 900).
      if (i.where === 'tide' && k === 'bloom' && i.mode === 'compact' && i.layers.bloom.to === 0) {
        op = Math.max(op, sm(clamp((w - 40) / (PILL_ICON_W - 40), 0, 1)));
      }
      const size = this.layerSize(i, k);
      el.style.width = `${size.w}px`;
      el.style.height = `${size.h}px`;
      el.style.opacity = op.toFixed(3);
      el.style.filter = [ink, op > 0 && op < 1 ? `blur(${((1 - op) * N.BLUR).toFixed(2)}px)` : ''].filter(Boolean).join(' ') || 'none';
      // Pulse content hangs from the island's top centre; Tide content from its left, centred vertically.
      const lx = i.where === 'pulse' ? (w - size.w) / 2 : 0;
      const ly = i.where === 'pulse' ? 0 : (h - size.h) / 2;
      // A raised Tide's words never overflow its glass: while the card is smaller than they need (rising out of the
      // pill, going back into it) they are scaled to fit about the left edge of their text column (CSS origin) as they
      // fade. Clipped by the shrinking card they read "Speed u" over "Should I" for ~100 ms (batch 15 frames).
      // Pulse content also fits the growing glass, so no line or button is cut during the morph.
      const fit = i.where === 'tide' && k === 'action'
        ? clamp(Math.min((w - RAISED_TEXT_X) / (size.w - RAISED_TEXT_X), h / Math.max(1, size.h)), 0, 1)
        : i.where === 'pulse' && k !== 'compact' ? clamp(Math.min(w / Math.max(1, size.w), h / Math.max(1, size.h)), 0, 1) : 1;
      el.style.transform = `translate(${lx.toFixed(2)}px,${ly.toFixed(2)}px) scale(${(lerp(N.SCALE, 1, op) * fit).toFixed(4)})`;
      el.style.pointerEvents = op > 0.6 && k !== 'compact' ? 'auto' : 'none';
      if (i.focusAction && k === 'action' && i.mode === 'action' && op > 0.6 && this.vis(i) > 0.5) {
        const control = el.querySelector<HTMLButtonElement>('button');
        if (control && !el.inert) { i.focusAction = false; control.focus({ preventScroll: true }); }
      }
    }
    // Tide: its planet rides the capsule's left end (the Dock's own planet is hidden meanwhile).
    if (d.planet) {
      if (i.where === 'tide') {
        // With the capsule, as much as its Dock planet shows, shrinking a little about its centre as it goes (CROSS).
        const a = this.vis(i), k = lerp(CROSS.scale, 1, a);
        // In a raised card taller than the board's 48 it stays level with the first lines of words (title, question).
        const pd = Math.min(32, h), qd = pd * k, ph = Math.min(h, N.RAISED.h);
        const px = x + (h > 40 ? 8 : 0) + (pd - qd) / 2, py = y + (ph - qd) / 2;
        d.planet.style.display = 'block';
        d.planet.style.transform = `translate(${px.toFixed(2)}px,${py.toFixed(2)}px) scale(${(qd / 56).toFixed(4)})`;
        d.planet.style.opacity = a >= 1 ? '' : a.toFixed(3);
      } else d.planet.style.display = 'none';
    }
  }

  private islandWidth(i: Island): number {
    return clamp(i.w.x, 0, i.where === 'pulse' ? i.pulseLimit ?? Infinity : Infinity);
  }

  /** The notice lays itself out within the column's room, independent of the animated glass. */
  observePulse(el: HTMLElement) {
    this.raisedObs?.observe(el);
    return () => this.raisedObs?.unobserve(el);
  }

  /** The raised Tide's height: the board's 48, or what its whole words and buttons need. */
  private raisedHeight(conv: ConvId): number { return Math.max(N.RAISED.h, this.raisedH.get(conv) ?? 0); }

  /** IslandView hands over its raised content (null when it goes) so its height is known before it shows. */
  observeRaised(conv: ConvId, el: HTMLElement | null) {
    const old = this.raisedEl.get(conv);
    if (old === el) return;
    if (old) { this.raisedObs?.unobserve(old); this.raisedEl.delete(conv); }
    if (el) { this.raisedEl.set(conv, el); this.raisedObs?.observe(el); }
  }

  /** The details card's height: macOS's 116, or what its whole words need. */
  private detailsHeight(conv: ConvId): number { return Math.max(N.DETAILS.h, this.detailsH.get(conv) ?? 0); }

  /** IslandView hands over its details card (null when it goes). */
  observeDetails(conv: ConvId, el: HTMLElement | null) {
    const old = this.detailsEl.get(conv);
    if (old === el) return;
    if (old) { this.raisedObs?.unobserve(old); this.detailsEl.delete(conv); }
    if (el) { this.detailsEl.set(conv, el); this.raisedObs?.observe(el); }
  }

  private layerSize(i: Island, k: Mode): Size {
    if (k === 'compact') return { w: i.compactRect?.w ?? 0, h: i.compactRect?.h ?? 0 };
    if (i.where === 'tide') return k === 'bloom' ? { w: Math.max(i.pw === '' ? PILL_ICON_W : N.PILL_MIN, i.w.x), h: N.PILL_H } : { w: N.RAISED.w, h: this.raisedHeight(i.conv) };
    const size = k === 'details' ? { w: N.DETAILS.w, h: this.detailsHeight(i.conv) }
      : i.pulseSizes[k] ?? (k === 'bloom' ? N.BLOOM : N.ACTION);
    return { w: Math.min(i.pulseLimit ?? Infinity, Math.max(i.compactRect?.w ?? 0, size.w)), h: size.h };
  }

  // ---------- Pulse ----------
  private tickPulse(i: Island, dt: number, orbDetail?: ConvId): boolean {
    const s = oc();
    const c = s.conversations[i.conv];
    if (orbDetail === i.conv) return s.overlay.kind !== 'customize';
    // A sidechat pane over this column: the island fades with the pane (VEIL_OUT) and is then not drawn. When the
    // pane goes, it comes back only after the pane has mostly left, by its normal opening from the capsule.
    if (this.covered() === i.conv) {
      if (detailsOf(s) === i.conv) s.closeOverlay();
      i.unveilIn = N.UNVEIL_AFTER;
      if (!i.open) return false;
      i.veil = Math.max(0, i.veil - dt / N.VEIL_OUT);
      this.writeVeil(i);
      if (i.veil <= 0) { this.hideNow(i); i.veil = 1; i.hovering = false; i.inside = false; return false; }
      return true;
    }
    if (i.unveilIn > 0) { i.unveilIn -= dt; return true; }
    // L3's cover rule fades the capsule back in with its own !important transition; a Pulse opened before the rule is
    // gone would take over a capsule that is still fading in (both shown for ~150 ms, explore seed 303). Wait for it.
    if (!i.open && document.querySelector(`style[data-oc-sidechat-cover="${CSS.escape(i.conv)}"]`)) return true;
    const pending = i.hovering || i.pinned ? pendingNotice(c) : null;
    // Pinned open to its details (L1-04): only while it is the current column and nothing is asked; a request that
    // comes takes the island (its layers keep their priority) and the details close.
    let details = detailsOf(s) === i.conv;
    if (details && (s.layout.full !== i.conv || asks(i.event) || pendingNotice(c))) { s.closeOverlay(); details = false; }
    // S3002-02 (board 1): hovering the capsule while its live activity runs opens it again (after DWELL, 0.28 s).
    const live = i.hovering && !pending && !i.event && !details && noticeAllowed({ urgent: false, conv: i.conv })
      ? this.liveNotice(i.conv) : null;
    const want: Notice | null = asks(i.event) ? i.event : details ? null : (pending ?? i.event ?? live);
    const mode: Mode = details ? 'details' : !want ? 'compact' : asks(want) ? 'action' : 'bloom';
    this.setMode(i, want, mode);
    if (!i.open) return false;
    let m = this.tickLayers(i, dt);
    const cr = this.capsuleRect(i);
    if (cr) i.compactRect = cr;
    const cap = i.compactRect;
    if (!cap) { this.hideNow(i); return false; }
    const { w: W, h: H } = this.layerSize(i, mode);
    const R = mode === 'compact' ? cap.h / 2 : mode === 'bloom' ? N.BLOOM.r : mode === 'details' ? N.DETAILS.r : N.ACTION.r;
    const opening = mode !== 'compact' && H >= i.h.x;
    if (i.w.step(W, dt, opening ? N.OPEN_W : N.CLOSE_W)) m = true;
    if (i.h.step(H, dt, opening ? N.OPEN_H : N.CLOSE_H)) m = true;
    if (i.r.step(R, dt, opening ? N.OPEN_H : N.CLOSE_H)) m = true;
    // It rides the capsule exactly (top centre), so it moves with its column in the same frame (rule 2).
    this.placePulse(i, cap);
    this.writeShape(i);
    if (this.writeGlow(i, dt)) m = true;
    this.writeVeil(i);
    this.writeClock(i);
    if (mode === 'compact' && !m && i.layers.compact.k >= 1) { this.hideNow(i); return false; }
    if (!m) this.needClock(i);
    return m || !!i.focusAction;
  }

  // ---------- Tide ----------
  /** One Tide in the row at a time: the one that asks first, then errors, then the newest. Folded while dragging. */
  private tideChoice(): Island | null {
    const s = oc();
    const busy = s.dragging || !!dragController()?.trashOut();
    if (busy) return null;
    let best: Island | null = null, rank = -1;
    for (const i of this.islands.values()) {
      if (i.where !== 'tide' || (!i.event && !i.pinned) || (!i.pinned && this.peekCarries(i))) continue;
      // Not even its icon fits the slot this window gives: no Tide, the planet keeps its badge (L1-07).
      if (!i.pinned && i.event && this.pillFor(i, i.event) === null) continue;
      const n = i.event;
      const err = n?.kind === 'stoppedError' || n?.kind === 'retryingError' || n?.kind === 'subFailed';
      const rk = (i.pinned ? 16 : 0) + (asks(n) ? 8 : 0) + (err || n?.kind === 'subWaiting' ? 4 : 0);
      if (rk > rank || (rk === rank && best && i.at > best.at)) { best = i; rank = rk; }
    }
    return best;
  }

  /** fitPillWord for notice `n` of Tide `i` in its Dock slot opened full (the geometry with the pill's asked width), so
   *  the word never changes while the capsule grows. Cached per notice until the window, the layout or the language
   *  changes. */
  private pillFor(i: Island, n: Notice): string | null {
    const s = oc(), v = viewport(), l = s.dragPreview ?? s.layout;
    const key = `${v.w}x${v.h}|${l.arrangement}|${l.columns.join(',')}|${l.dock.join(',')}|${l.full}|${l.browserOpen ? 1 : 0}`
      + `|${currentLang()}`;
    if (key !== i.fitKey) { i.fitKey = key; i.fits.clear(); }
    let pw = i.fits.get(n.id);
    if (pw === undefined) {
      const ask = pillAsk(n);
      const full = computeGeometry(l, v.w, v.h, { conv: i.conv, w: ask, room: ask }).dockTide;
      pw = fitPillWord(n, full && full.id === i.conv ? full.w : 0);
      i.fits.set(n.id, pw);
    }
    return pw;
  }

  /** The row's elements just left and right of a Tide slot, where the geometry puts them (t) and where they are now
   *  (live: L1's bar element, L2's planet circle). */
  private rowNeighbours(g: OrganicGeometry, conv: ConvId, slot: { x: number; w: number }) {
    type N = { t: { x: number; w: number }; live: { x: number; w: number } };
    const all: N[] = [];
    for (const col of g.columns) {
      if (col.id === conv) continue;
      const lr = liveRect(col.id, 'bar');
      all.push({ t: { x: col.bar.x, w: col.bar.w }, live: lr ? { x: lr.x, w: lr.w } : { x: col.bar.x, w: col.bar.w } });
    }
    for (const o of g.dockOrbs) {
      if (o.id === conv) continue;
      const lv = dockLive.orbs.get(o.id);
      all.push({ t: { x: o.cx - o.d / 2, w: o.d }, live: lv ? { x: lv.cx - lv.d / 2, w: lv.d } : { x: o.cx - o.d / 2, w: o.d } });
    }
    let prev: N | null = null, next: N | null = null;
    for (const e of all) {
      if (e.t.x + e.t.w <= slot.x + 0.5 && (!prev || e.t.x + e.t.w > prev.t.x + prev.t.w)) prev = e;
      if (e.t.x >= slot.x + slot.w - 0.5 && (!next || e.t.x < next.t.x)) next = e;
    }
    return { prev, next };
  }

  /** The Dock row's Tide slot: which conversation, its capsule width (animated), the bar room (the same width). */
  private row = { conv: null as ConvId | null, w: new Spr(32), room: 32 };

  private tickTideRow(dt: number): boolean {
    const s = oc();
    const R = this.row;
    const pick = this.tideChoice();
    // While the trash is out a waiting Tide keeps the loop awake, so it comes back as soon as the trash goes.
    const waiting = !pick && !!dragController()?.trashOut() && [...this.islands.values()].some(i => i.where === 'tide' && i.event);
    // Another one wants the row: the current one folds first, then the slot changes hands.
    if (pick && R.conv && R.conv !== pick.conv && R.w.x <= 32.5) { R.conv = null; R.room = 32; }
    if (pick && !R.conv) { R.conv = pick.conv; R.w.set(32); }
    const open = !!pick && R.conv === pick.conv;
    // The width it asks for: the pill's own (the geometry may give less), or just its planet and icon when only the
    // icon fits, so the input beside it keeps the rest.
    const n = pick ? pick.event ?? pick.shown : null;
    const tw = open && n && !pick!.pinned && this.pillFor(pick!, n) === '' ? PILL_ICON_W : n ? pillAsk(n) : N.PILL_W;
    let m = false;
    if (R.conv && R.w.step(open ? tw : 32, dt, open ? N.T_OPEN : N.T_CLOSE)) m = true;
    // WM02 (recording 00:00.0-00:00.6): the bar's room IS the capsule's width, frame by frame, opening and closing, so the
    // input, the capsule and the Dock move as one (macOS DockNode.swift:4-7: a bar and its Dock planet are one node).
    // Before, the bar gave way first (IslandTide02 dockAfter, 70 ms ahead) and took its room back only once the capsule
    // was a planet again: a gap opened between the input and the Dock both ways (up to ~100 px at 1296).
    const w = Math.round(R.w.x * 10) / 10;
    R.room = R.conv ? w : 32;
    const want = R.conv && (open || R.w.x > 32.5) ? { conv: R.conv, w, room: w } : null;
    if (!want) R.conv = null;
    s.setDockTide(want);
    return m || waiting || (!!R.conv && !open);
  }

  private tickTide(i: Island, dt: number): boolean {
    const s = oc();
    const g = geo(s.dragPreview ?? s.layout);
    const inRow = this.row.conv === i.conv && g.dockTide && g.dockTide.id === i.conv ? g.dockTide : null;
    const c = s.conversations[i.conv];
    const rowOpen = !!inRow && this.tideChoice()?.conv === i.conv;
    if (i.shown && i.where === 'tide') {
      const pw = this.pillFor(i, i.shown);
      if (pw !== i.pw) { i.pw = pw; this.setScene({ [i.conv]: { notice: i.shown, mode: i.mode, where: i.where, pw } }); }
    }
    const want: Notice | null = i.pinned ? (asks(i.event) ? i.event : pendingNotice(c)) : rowOpen ? i.event : null;
    const mode: Mode = !want ? 'compact' : i.pinned ? 'action' : 'bloom';
    this.setMode(i, want, mode);
    if (!i.open) return false;
    // L5's mode flight hides every stand-in planet of a conversation while its copy flies (M15); the Tide's glass goes
    // with its planet, else it showed as an empty glass circle until the copy landed (explore r3, seed 1313).
    const st = this.dom.get(i.conv)?.planet?.querySelector('.oc-planet');
    i.flying = !!st && getComputedStyle(st).visibility === 'hidden';
    let m = this.tickLayers(i, dt);
    const planet = this.planetRect(i);
    if (!planet) { this.hideNow(i); return false; }
    const rowCy = g.dockRow.y + g.dockRow.h / 2 - dockRise.get().px;
    // In the row the capsule IS the geometry's slot (same numbers as the planets and the bar beside it, same frame).
    if (mode !== 'action') {
      // L2 springs the Dock's slots when the row re-lays out (a sidechat bar leaving, an arrival); the capsule rides
      // its own slot's spring, not the target, so it never jumps over a planet still moving away (seed 606).
      const lv = dockLive.orbs.get(i.conv), gs = g.dockOrbs.find(o => o.id === i.conv);
      // Its planet where its slot was last frame is not riding a spring: the Dock follows the Tide's own reflow as it is,
      // one render after this tick (WM02: riding it put the capsule a frame behind the input beside it, ~12 px).
      const behind = !!lv && i.slotCx !== undefined && Math.abs(lv.cx - i.slotCx) < 0.5;
      const lag = inRow && lv && gs && !behind && Math.abs(lv.cx - gs.cx) > 0.3 ? lv.cx - gs.cx : 0;
      i.slotCx = inRow && gs ? gs.cx : undefined;
      if (lag) m = true;
      let X = (inRow ? inRow.x : planet.x) + lag, W = inRow ? inRow.w : planet.w;
      if (inRow) {
        // Its neighbours in the row (L1's bars, L2's planets) are still moving to the places the Tide makes: the
        // capsule never reaches into them, it keeps the gap it will have at rest and grows as the room appears.
        const nb = this.rowNeighbours(g, i.conv, inRow);
        let L = X, R = X + W;
        if (nb.next) R = Math.min(R, nb.next.live.x - (nb.next.t.x - (inRow.x + inRow.w)));
        if (nb.prev) L = Math.max(L, nb.prev.live.x + nb.prev.live.w + (inRow.x - (nb.prev.t.x + nb.prev.t.w)));
        if (Math.abs(L - X) > 0.3 || Math.abs(R - X - W) > 0.3) { m = true; X = L; W = Math.max(Math.min(N.PILL_H, W), R - L); }
      }
      // Crossing an input (its Dock planet's v falling): it fades where it stands and follows only once nearly gone,
      // so it never moves over the input in sight; it comes back in at its new place as v rises (L1 crossing.ts).
      const a = this.head(i).a, fading = a < 0.999 && a < (i.crossA ?? 1) + 1e-4;
      if (fading && a > 0.05) { i.crossX ??= i.x.x; X = i.crossX; W = i.w.x; m = true; } else i.crossX = undefined;
      i.crossA = a;
      const H = inRow ? N.PILL_H : planet.h;
      if (i.lowering) {
        // Back from the raised card: it springs down into its slot (taking the slot at once was a one-frame jump of
        // the 300 px card to the pill, batch 15 frames). The slot then holds it as before.
        let busy = false;
        if (i.x.step(X, dt, N.T_CLOSE)) busy = true;
        if (i.w.step(W, dt, N.T_CLOSE)) busy = true;
        if (i.h.step(H, dt, N.T_CLOSE)) busy = true;
        if (i.y.step(rowCy - H / 2, dt, N.T_CLOSE)) busy = true;
        i.r.set(i.h.x / 2);
        if (busy) m = true;
        else i.lowering = false;
      } else {
        i.x.set(X); i.w.set(W);
        if (i.h.step(H, dt, N.T_OPEN)) m = true;
        i.y.set(rowCy - i.h.x / 2);
        i.r.set(i.h.x / 2);
      }
    } else {
      const right = (inRow ? inRow.x + inRow.w : planet.x + planet.w);
      // Its bottom stays where the board's 48 card has it; a taller card (words that need more lines, buttons under
      // them) grows upward from there.
      const W = N.RAISED.w, H = this.raisedHeight(i.conv);
      const X = clamp(right - W, 12, viewport().w - 12 - W), Y = rowCy - N.RAISED.lift + N.RAISED.h / 2 - H;
      this.raisedAt.set(i.conv, { x: X, y: Y, w: W, h: H });
      if (i.x.step(X, dt, N.T_MOVE)) m = true;
      if (i.y.step(Y, dt, N.T_MOVE)) m = true;
      if (i.w.step(W, dt, N.T_OPEN)) m = true;
      if (i.h.step(H, dt, N.T_OPEN)) m = true;
      if (i.r.step(H > N.RAISED.h + 0.5 ? N.RAISED.r2 : N.RAISED.r, dt, N.T_OPEN)) m = true;
    }
    this.writeShape(i);
    this.writeVeil(i);
    // While it is out of sight crossing, the loop keeps running so it comes back in with its planet.
    if (this.vis(i) < 1) m = true;
    this.writeClock(i);
    const home = !inRow && Math.abs(i.x.x - planet.x) < 0.5 && Math.abs(i.h.x - planet.h) < 0.5 && Math.abs(i.w.x - planet.w) < 0.5;
    if (mode === 'compact' && home && !m && i.layers.bloom.k <= 0 && i.layers.action.k <= 0) { this.hideNow(i); return false; }
    if (!m) this.needClock(i);
    return m || !!i.focusAction;
  }

  // ---------- Glow ----------
  /** The Pulse's halo, as macOS HeaderPulsePresentation (284-297): it belongs to the notice the Pulse presents (halo
   *  card or column: done, a question, an approval, a stopping error, context at 90%) and fades with it. Nothing lights
   *  a column without a notice out (batch 17: a failed brief column kept a tan light under its words for minutes). */
  private writeGlow(i: Island, dt: number) {
    const el = this.dom.get(i.conv)?.glow;
    if (!el || !i.rect) return;
    // Pinned open to its details it lights nothing (its last notice's halo is not what it shows).
    const n = i.mode === 'details' ? null : i.shown;
    const wants = !!n && n.halo !== 'none';
    if (wants) i.haloN = n;
    const openK = clamp((i.h.x - (i.compactRect?.h ?? 26)) / Math.max(1, N.BLOOM.h - (i.compactRect?.h ?? 26)), 0, 1);
    const moving = i.glow.step(wants ? openK : 0, dt, N.HALO_FADE);
    if (!wants && i.glow.x <= 0.001) i.haloN = null;
    this.placeGlow(i, el);
    el.style.opacity = (i.glow.x * this.vis(i)).toFixed(3);
    const rgb = haloRGB(i.haloN?.kind);
    if (el.style.getPropertyValue('--l4n-halo') !== rgb) el.style.setProperty('--l4n-halo', rgb);
    return moving;
  }

  /** At the header: from 8 above the Pulse, max(90, its height + 32) tall, centred on it; as wide as the Pulse (card)
   *  or its column + 12 (column: the separators stand 6 beyond each edge, ColumnHeaderPresentation noticeColumnWidth). */
  private placeGlow(i: Island, el: HTMLElement) {
    const r = i.rect;
    if (!r) return;
    let w = r.w;
    if (i.haloN?.halo === 'column') {
      const s = oc();
      const col = geo(s.dragPreview ?? s.layout).columns.find(c => c.id === i.conv);
      if (col) w = col.frame.w + 12;
    }
    const h = Math.max(90, r.h + 32), sk = this.head(i).s;
    // Scales with its header about the Pulse's top centre (8 below the halo's top).
    el.style.transformOrigin = `${(w / 2).toFixed(1)}px 8px`;
    place(el, r.x + r.w / 2 - w / 2, r.y - 8, w, h, undefined, sk < 0.9995 ? ` scale(${sk.toFixed(4)})` : '');
  }

  /** An open island with a running clock (m:ss) changes at the next whole second. */
  private needClock(i: Island) {
    const n = i.shown;
    if (!i.open || !n || i.where !== 'pulse' || !(n.kind === 'command' || n.kind === 'step' || n.kind === 'spawn'
      || n.kind === 'finish' || n.kind === 'retryingError' || n.kind === 'subStopped')) return;
    const e = this.feed.elapsed(i.conv);
    this.needIn(Math.floor(e) + 1 - e);
  }

  private writeClock(i: Island) {
    const el = this.dom.get(i.conv)?.clock;
    if (!el) return;
    const n = i.shown;
    let t = '';
    if (n?.kind === 'tests' && n.progress !== undefined) t = `${Math.round(n.progress * 100)}%`;
    else if (n?.kind === 'context' && n.context !== undefined) t = `${Math.round(n.context * 100)}%`;
    else if (n && i.where === 'pulse' && (n.kind === 'command' || n.kind === 'step' || n.kind === 'spawn' || n.kind === 'finish'
      || n.kind === 'retryingError' || n.kind === 'subStopped')) {
      const sec = Math.floor(this.feed.elapsed(i.conv));
      t = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    }
    // Against what the element shows, not what this island last wrote: the element outlives the island (Reset makes
    // new islands; React keeps the view), and a remembered '' left an old "0:03" beside a later notice with no clock
    // (real window after L5's warm-up: "Step 5 of 5 · Summarise what changed0:03").
    i.lastClock = t;
    if (el.textContent !== t) el.textContent = t;
  }

  // ---------- Input ----------
  /** A button on a card: only for the request the card asks about (`requestId`), while that one is still pending; a
   *  card that is leaving after its answer never answers the next question. */
  act(conv: ConvId, kind: 'deny' | 'run' | 'cancel' | 'answer' | 'skip', label = '', requestId?: string, trusted = false) {
    if (requestId && !this.stillPending(conv, requestId)) return;
    const s = oc();
    if (s.source === 'live-core') {
      const request = trusted && s.core?.pendingApprovals?.find(a => a.approvalId === requestId && requestThread(a) === conv);
      if (!request) return;
      const questions = coreQuestions(request);
      const answer = kind === 'answer' && questions.length === 1 ? questionAnswer(request, { [questions[0].id]: label }) :
        approvalChoices(request).find(choice => choice.shortcut === kind)?.answer;
      if (answer) s.coreActions?.respond(conv, request.approvalId, answer);
      return;
    }
    if (kind === 'answer') s.answerQuestion(conv, label);
    else if (kind === 'skip') s.skipQuestion(conv);
    else s.respondApproval(conv, kind);
    const i = this.islands.get(conv);
    if (i && !oc().conversations[conv]?.pending?.queue) { i.hovering = false; i.inside = false; i.pinned = false; }
    this.loop.kick();
  }

  /** Open from the capsule's waiting mark or the Dock orb, even after the announcement has expired. */
  openRequest(conv: ConvId, focus = false): boolean {
    const s = oc();
    const where = this.whereOf(conv);
    const peek = s.overlay.kind === 'peek' && s.overlay.conv === conv;
    if (s.mode !== 'organic' || s.dragging || (!peek && s.overlay.kind !== 'none') || !where
      || this.covered() === conv || !pendingNotice(s.conversations[conv])) return false;
    if (peek) s.closeOverlay();
    for (const i of this.islands.values()) i.pinned = false;
    const island = this.island(conv, where);
    island.pinned = true;
    island.focusAction = focus;
    this.loop.kick();
    return true;
  }

  /** Right-click on a Tide (L5-12): the conversation's orb menu, opened the way L2 opens it for a Dock planet; the Dock
   *  planet itself is taken over while its Tide is up, so it never gets the press. The Tide stays (macOS: the menu
   *  opens over a live Tide). The menu is anchored at the pointer's x just above the Tide: L2 places it down-right of
   *  that point or flipped, inside the window, so in the Dock row it opens upward, clear of the Tide. */
  menuIsland(conv: ConvId, x: number): boolean {
    const i = this.islands.get(conv);
    const el = this.dom.get(conv)?.island;
    if (!i || i.where !== 'tide' || !el) return false;
    const r = el.getBoundingClientRect();
    // Above where the Tide is once the Dock row is up (Auto: a pointer that has just come in has the row rising by up
    // to 12 px; the menu holds the rise where it is going, so a menu anchored to the low Tide ended over it).
    const s = oc();
    // (Only when the pointer lifts the row at all: "Magnify Dock on hover", S3001-02 round 2.)
    const rise = s.layout.arrangement === 'auto' && dockRise.liftsOnHover() ? DOCK_RISE_PX - dockRise.get().px : 0;
    s.openOverlay({ kind: 'orbMenu', conv, x, y: Math.round(r.top - rise - N.MENU_GAP) });
    return true;
  }

  /** Alt+click on a Tide: its Dock planet's Alt+click (L2: the conversation swaps into the full column). */
  altClickIsland(conv: ConvId): boolean {
    const i = this.islands.get(conv);
    if (!i || i.where !== 'tide') return false;
    const s = oc();
    if (s.layout.full) s.swapIntoColumn(conv, s.layout.full);
    if (s.overlay.kind !== 'none') s.closeOverlay();
    return true;
  }

  isCompactPulse(conv: ConvId): boolean {
    const i = this.islands.get(conv);
    return !!i && i.where === 'pulse' && i.layers.compact.k > 0;
  }

  /** A click on the notice surface focuses its column (Pulse).
   *  Tide pill: one that asks rises with its buttons; any other swaps its conversation into the full column, as the
   *  Dock planet's own click does (S3001-02 round 2: Peek opens only on hover + Space, which DockOrbs also takes over a
   *  Tide). */
  clickIsland(conv: ConvId, x = -1, y = -1) {
    const s = oc();
    const i = this.islands.get(conv);
    if (!i) return;
    if (i.where === 'pulse') {
      this.lastClick = { conv, x, y, age: Math.round(performance.now() - i.openAt) };
      if (i.mode === 'details') return;
      s.focusColumn(conv);
      return;
    }
    if (i.mode === 'bloom' && this.openRequest(conv)) return;
    if (i.mode !== 'bloom') return;
    if (s.layout.full) s.swapIntoColumn(conv, s.layout.full);
    if (s.overlay.kind !== 'none') s.closeOverlay();
  }

  reset() {
    for (const i of [...this.islands.values()]) this.hideNow(i);
    this.islands.clear();
    this.plans.clear();
    this.raisedAt.clear(); noteDockYield({ tideRaised: null });
    this.row.conv = null; this.row.w.set(32); this.row.room = 32;
    this.feed.rebase();
    oc().setDockTide(null);
    this.loop.kick();
  }
}

