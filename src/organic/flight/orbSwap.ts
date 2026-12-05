import { cubicBezier } from 'motion';
import { useOC } from '../../store';
import { coreNewChatBinding } from '../../store/slices/newchat';
import type { ConvId, OrganicLayout } from '../../store/types';
import { onReset } from '../../debug/api';
import { Motion, mix, now, smooth, spring } from '../dock/motion';
import { rowClock } from '../dock/rowClock';
import { isTaken, partEl, release, take, type Part } from '../drag/takeover';
import { dockRise } from '../layout/dockRise';
import { computeGeometry, type OrganicGeometry } from '../layout/geometry';
import { currentPaneSpec } from '../layout/sidechat';
import { dropSmear, smearOf } from '../motion/smear';
import { holdBleed, releaseBleed } from '../columns/bleed';
import './flight.css';

// SunHover02's recorded New Chat uses the same travel clock and followers as macOS OrbSwitchFlight.
const DURATION = 0.58, OUT_DELAY = 0.035;
export const ORB_SWAP_BODY = { out: 0.09, inDelay: 0.05, in: 0.12 } as const;
// SunHover02's New Chat flight handles, projected onto each route's horizontal and vertical travel.
// The seed's first handle is at its launch x: the reference's few pixels of sideways anticipation disappear
// into the action button. Do not turn them into a run back toward the window edge on a Dock swap.
const ARRIVE = [[0, 0.34], [0.43, 0.71]] as const;
const LEAVE = [[0.50, -0.07], [0.79, 0.49]] as const;
const ease = cubicBezier(0.32, 0, 0.2, 1);
const positionSpring = spring(0.09, 0.9), sizeSpring = spring(0.16, 0.9);
const OWNER = 'orb-swap';
const PARTS = ['header-orb', 'dock-orb'] as const;
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

type Point = { x: number; y: number };
type Pose = Point & { d: number };
type OrbPart = Extract<Part, 'header-orb' | 'dock-orb'>;
type Destination = OrbPart | 'll';
type Source = { pose: Pose; orb: HTMLElement | null };
type Trip = 'swap' | 'new-chat' | 'return';
const tracks = (handles: typeof ARRIVE | typeof LEAVE, reverse: boolean) =>
  reverse ? [...handles].reverse().map(([x, y]) => [1 - x, 1 - y] as const) : handles;
interface Flight {
  id: ConvId;
  el: HTMLDivElement;
  /** Frames drawn (motion/smear.ts: one step a frame). */
  frames: number;
  glass: HTMLDivElement;
  landingInk: HTMLCanvasElement | null;
  part: Destination;
  target: Pose;
  delay: number;
  start: Pose;
  first: Point;
  secondOffset: Point;
  x: Motion;
  y: Motion;
  d: Motion;
  began: number;
  last: number;
  hiddenSources: HTMLElement[];
}

const flights = new Map<ConvId, Flight>();
let peekOrigin: HTMLElement | null = null;
let newChatOrigin: Pose | null = null;
let playModeArrival: ((draft: ConvId, displaced: ConvId | null, from: HTMLElement | null, launch: Pose) => void) | null = null;

/** Measure the clicked satellite before it folds. The shortcut uses LL's disc. */
export function withNewChatOrbOrigin(origin: Element | null, open: () => ConvId | null) {
  newChatOrigin = origin ? poseOf(origin.getBoundingClientRect()) : null;
  try { return open(); } finally { newChatOrigin = null; }
}

export function flyNewChatAfterModeSwitch(draft: ConvId, displaced: ConvId | null, from: HTMLElement | null, launch: Pose) {
  playModeArrival?.(draft, displaced, from, launch);
}

/** Peek opens orb detail through the same synchronous swap as the Dock. Preserve the clicked planet's origin. */
export function withPeekOrbOrigin(planet: HTMLElement, open: () => void) {
  peekOrigin = planet;
  try { open(); } finally { peekOrigin = null; }
}

export const orbSwapStart = (id: ConvId) => flights.get(id)?.began;
export const orbSwapInFlight = () => flights.size > 0;

function exchanged(before: OrganicLayout, after: OrganicLayout) {
  if (before.arrangement !== after.arrangement || before.columns.length !== after.columns.length ||
    before.dock.length !== after.dock.length) return;
  const columns = before.columns.filter((id, i) => after.columns[i] !== id);
  const dock = before.dock.filter((id, i) => after.dock[i] !== id);
  if (columns.length !== 1 || dock.length !== 1) return;
  const [incoming] = dock, [outgoing] = columns;
  if (after.columns[before.columns.indexOf(outgoing)] === incoming && after.dock[before.dock.indexOf(incoming)] === outgoing) {
    return { incoming, outgoing };
  }
}

const poseOf = (r: DOMRect): Pose => ({ x: r.x + r.width / 2, y: r.y + r.height / 2, d: r.width });
const orbOf = (el: HTMLElement | null) => el?.querySelector<HTMLElement>('.oc-orb, .oc-seed') ?? null;
const currentPose = (f: Flight): Pose => ({ x: f.x.value(f.last), y: f.y.value(f.last), d: f.d.value(f.last) });
const llDisc = () => document.querySelector<HTMLElement>('#oc-overlays .oc-ll-disc');
const seed = () => document.querySelector<HTMLElement>('[data-new-chat-flight-seed] .oc-seed');
const sourceOf = (orb: HTMLElement): Source => ({ orb, pose: poseOf(orb.getBoundingClientRect()) });
function liveSource(id: ConvId, orb: HTMLElement | null): Source | null {
  const f = flights.get(id);
  return f ? { pose: currentPose(f), orb } : orb ? sourceOf(orb) : null;
}
const spot = ({ cx, cy, d }: { cx: number; cy: number; d: number }): Pose => ({ x: cx, y: cy, d });
const visible = (el: HTMLElement) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });

function overlaySources(id: ConvId) {
  const key = CSS.escape(id);
  const peek = document.querySelector<HTMLElement>(`[data-peek-planet="${key}"]`);
  // When a Tide owns the Dock seat, its own planet is the visible source for the same swap routes.
  const tide = document.querySelector(`.l4n-planet .oc-planet[data-conv="${key}"]`)?.closest<HTMLElement>('.l4n-planet');
  return { peek, tide };
}

function copyInk(orb: HTMLElement, into: HTMLElement) {
  const src = orb.querySelector('canvas');
  if (!src) return null;
  // cloneNode alone leaves a canvas blank. Carry the pixels that actually drew the source's current lighting.
  const canvas = src.cloneNode(false) as HTMLCanvasElement;
  canvas.style.width = canvas.style.height = '100%';
  canvas.getContext('2d')?.drawImage(src, 0, 0);
  into.appendChild(canvas);
  return canvas;
}

function draw(f: Flight) {
  const { x, y, d } = currentPose(f);
  // W6-06 (motion/smear.ts): a planet is a solid; in flight it stretches along its own step (the user's 10-28 rule).
  const smear = smearOf(`orb-swap:${f.id}`);
  smear.move(x, y, ++f.frames);
  f.el.style.transform = `translate3d(${x - d / 2}px,${y - d / 2}px,0) scale(${d / 56})${smear.stretch(d, d, d / 56, 28, 28)}`;
}

function start(root: HTMLElement, id: ConvId, part: Destination, source: Source, target: Pose, t: number,
  trip: Trip, hiddenSources: HTMLElement[] = []) {
  const old = flights.get(id);
  const from = old ? currentPose(old) : source.pose;
  const el = old?.el ?? document.createElement('div');
  const glass = old?.glass ?? document.createElement('div');
  el.toggleAttribute('data-new-chat-flight', trip === 'new-chat');
  if (!old) {
    el.className = 'oc-orb-swap-flight';
    el.dataset.orbSwap = id;
    el.setAttribute('aria-hidden', 'true');
    const orb = source.orb;
    if (orb?.classList.contains('oc-seed')) {
      glass.className = 'oc-orb-swap-seed';
      const paint = orb.cloneNode(true) as HTMLElement;
      paint.style.width = paint.style.height = '100%';
      glass.appendChild(paint);
    } else {
      glass.className = 'oc-orb';
      if (orb) copyInk(orb, glass);
    }
    el.appendChild(glass);
  }
  // On reversal the same sprite and position/size springs continue from the last drawn frame.
  el.style.zIndex = part === 'header-orb' ? '22' : '21';
  const dx = target.x - from.x, dy = target.y - from.y, length = Math.hypot(dx, dy);
  const toDock = part === 'dock-orb';
  const departing = toDock || part === 'll';
  const delay = departing ? OUT_DELAY : 0;
  // The reference uses opposite banks. A swap uses the same bank twice, so leave a Dock disc's width between
  // the two arcs at their handles. The outgoing disc takes the outside route.
  const clearance = trip === 'swap' && toDock && length >= 24 ? (dx > 0 ? -1 : 1) * target.d / length : 0;
  const control = ([x, y]: readonly [number, number]): Point => ({
    x: clamp(from.x + dx * x - dy * clearance, 24, window.innerWidth - 24),
    y: clamp(from.y + dy * y + dx * clearance, 40, window.innerHeight - 20),
  });
  const handles = tracks((trip === 'return' ? !departing : departing) ? LEAVE : ARRIVE, trip === 'return');
  const [first, second] = length >= 24 ? handles.map(control) : [from, target];
  const f: Flight = {
    frames: 0,
    id, el, glass, landingInk: null, part, target, delay, start: from, first,
    secondOffset: { x: second.x - target.x, y: second.y - target.y },
    x: old?.x ?? new Motion(from.x), y: old?.y ?? new Motion(from.y), d: old?.d ?? new Motion(from.d),
    began: t, last: old?.last ?? t, hiddenSources,
  };
  if (old?.landingInk) {
    // Keep the composited source look if a reversal happens during the lighting hand-off.
    const ink = glass.querySelector('canvas');
    const ctx = ink?.getContext('2d');
    if (ink && ctx) {
      ctx.globalAlpha = +old.landingInk.style.opacity;
      ctx.drawImage(old.landingInk, 0, 0, ink.width, ink.height);
      ctx.globalAlpha = 1;
    }
    old.landingInk.remove();
  }
  for (const el of old?.hiddenSources ?? []) el.style.visibility = '';
  for (const el of hiddenSources) el.style.visibility = 'hidden';
  flights.set(id, f);
  holdBleed('swap', [id]);
  draw(f);
  root.appendChild(el);
  for (const surface of PARTS) take(OWNER, id, surface);
}

function flyNewChat(root: HTMLElement, draft: ConvId, displaced: ConvId | null, from: Source | null, launch: Pose,
  g: OrganicGeometry, t: number) {
  const header = g.columns.find(c => c.id === draft)?.orb;
  if (!header) return;
  start(root, draft, 'header-orb', { pose: launch, orb: seed() }, spot(header), t, 'new-chat');
  const dock = g.dockOrbs.find(o => o.id === displaced);
  if (displaced && dock && from) start(root, displaced, 'dock-orb', from, spot(dock), t, 'new-chat');
}

function finish(f: Flight) {
  dropSmear(`orb-swap:${f.id}`);
  f.el.remove();
  for (const el of f.hiddenSources) el.style.visibility = '';
  for (const surface of PARTS) release(OWNER, f.id, surface);
  flights.delete(f.id);
  if (!flights.size) releaseBleed('swap');
}

/** Both real surfaces are laid out below their carriers, so the handoff can use the actual magnified Dock and header. */
export function attachOrbSwapFlights() {
  const root = document.getElementById('oc-overlays');
  if (!root) return;
  let raf = 0;
  const clear = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    for (const f of flights.values()) finish(f);
  };
  const frame = (timestamp: number) => {
    raf = 0;
    for (const f of flights.values()) {
      const t = Math.max(f.last, timestamp / 1000);
      const intoLL = f.part === 'll';
      const el = f.part === 'll' ? llDisc() : partEl(f.id, f.part);
      const orb = intoLL ? el : orbOf(el);
      const target = orb ? poseOf(orb.getBoundingClientRect()) : f.target;
      if (intoLL) target.d = 34;
      const q = clamp((t - f.began - f.delay) / DURATION, 0, 1);
      const u = ease(q), n = 1 - u;
      const cubic = (axis: 'x' | 'y') => n ** 3 * f.start[axis] + 3 * n * n * u * f.first[axis]
        + 3 * n * u * u * (target[axis] + f.secondOffset[axis]) + u ** 3 * target[axis];
      f.x.aim(cubic('x'), f.last, positionSpring);
      f.y.aim(cubic('y'), f.last, positionSpring);
      f.d.aim(mix(f.start.d, target.d, smooth(u)), f.last, sizeSpring);
      f.last = t;
      draw(f);
      // The destination's sprite uses the light angle at its seat. Blend to it under the same glass.
      if (intoLL) f.el.style.opacity = String(1 - smooth((q - 0.8) / 0.2));
      if (!intoLL && orb && q >= 0.6) {
        f.landingInk ??= copyInk(orb, f.glass);
        if (f.landingInk) f.landingInk.style.opacity = String(smooth((q - 0.6) / 0.4));
      }
      const p = currentPose(f);
      const landed = q >= 1 && Math.hypot(p.x - target.x, p.y - target.y) < 0.1 && Math.abs(p.d - target.d) < 0.1;
      // Takeover overrides opacity. The owner still writes its own crossing fade inline while hidden.
      const seatReady = el && el.style.visibility !== 'hidden' && +(el.style.opacity || 1) >= 0.99;
      if ((landed && (seatReady || intoLL)) || (q === 1 && !orb)) finish(f);
    }
    if (flights.size) raf = requestAnimationFrame(frame);
  };
  const queueFrame = () => { if (flights.size && !raf) raf = requestAnimationFrame(frame); };
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const geometry = (state: ReturnType<typeof useOC.getState>) =>
    computeGeometry(state.layout, innerWidth, innerHeight, state.dockTide, currentPaneSpec());

  playModeArrival = (draft, displaced, from, launch) => {
    if (!reduce()) {
      flyNewChat(root, draft, displaced, from ? sourceOf(from) : null, launch, geometry(useOC.getState()), now());
      queueFrame();
    }
  };

  const off = useOC.subscribe((state, prev) => {
    if (state.mode !== 'organic' || state.dragging) { if (flights.size) clear(); return; }
    if (state.layout === prev.layout) return;
    // A server ID replaces the draft in its existing seat. Empty-draft dismissal still takes the return trip.
    if (coreNewChatBinding(state, prev)) return;
    if (reduce() || prev.dragging) { if (flights.size) clear(); return; }

    const before = prev.layout, after = state.layout;
    const draft = state.newChatDraft;
    if (draft && after.columns.includes(draft) && !before.columns.includes(draft) && !state.newChatPendingArrival) {
      const g = geometry(state);
      const disc = llDisc();
      const ll = disc ? poseOf(disc.getBoundingClientRect()) : spot(g.ll);
      const launch = newChatOrigin ?? { ...ll, d: 34 };
      const displaced = before.columns[after.columns.indexOf(draft)] ?? null;
      const from = displaced ? orbOf(partEl(displaced, 'header-orb')) : null;
      flyNewChat(root, draft, displaced, from ? sourceOf(from) : null, launch, g, now());
      queueFrame();
      return;
    }

    const swap = exchanged(before, after);
    const leaving = swap && swap.outgoing === draft ? draft : null;
    const closing = leaving ?? prev.newChatHidden.find(id => id !== draft && !after.columns.includes(id)
      && (before.columns.includes(id) || before.dock.includes(id)));
    if (closing) {
      if (flights.get(closing)?.part === 'll') return;
      const g = geometry(state), ll = { ...spot(g.ll), d: 34 }, t = now();
      const returning = after.columns[before.columns.indexOf(closing)];
      if (returning && before.dock.includes(returning)) {
        const { peek, tide } = overlaySources(returning);
        const dock = peekOrigin ?? (tide && visible(tide) ? tide : partEl(returning, 'dock-orb'));
        const from = liveSource(returning, orbOf(dock));
        const header = g.columns.find(c => c.id === returning)?.orb;
        const standIns = [peek, tide].filter((el): el is HTMLElement => !!el);
        if (header && from) start(root, returning, 'header-orb', from, spot(header), t, 'return', standIns);
      }
      const from = liveSource(closing, orbOf(partEl(closing, 'header-orb')));
      if (from) start(root, closing, 'll', from, ll, t, 'return');
      queueFrame();
      return;
    }

    // A focus change retires the draft just after this notification. The next layout supplies its return seats.
    if (draft && (after.full !== draft || before.arrangement !== after.arrangement)) return;

    if (!swap) {
      // An unrelated layout change can remove an in-flight destination while the React view is still mounted.
      if (flights.size) clear();
      return;
    }
    const { incoming, outgoing } = swap;
    const { peek, tide } = overlaySources(incoming);
    const dockSource = peekOrigin ?? (tide && visible(tide) ? tide : partEl(incoming, 'dock-orb'));
    const fromDock = orbOf(dockSource);
    const fromHeader = orbOf(partEl(outgoing, 'header-orb'));
    if (!fromDock || !fromHeader) return;
    if (!flights.has(incoming) && !visible(fromDock)) return;
    if (!flights.has(outgoing) && (isTaken(outgoing, 'header-orb') || !visible(fromHeader))) return;
    const g = geometry(state);
    const header = g.columns.find(c => c.id === incoming)?.orb, dock = g.dockOrbs.find(o => o.id === outgoing);
    if (!header || !dock) return;
    const t = Number.isFinite(rowClock.at) ? rowClock.at : now();
    const standIns = [peek, tide].filter((el): el is HTMLElement => !!el);
    start(root, incoming, 'header-orb', sourceOf(fromDock), spot(header), t, 'swap', standIns);
    start(root, outgoing, 'dock-orb', sourceOf(fromHeader), spot(dock), t, 'swap');
    // The click can close its overlay on either side of the layout action. Start a pending Dock release in this task.
    const dockSpring = rowClock.spring;
    queueMicrotask(() => { if (flights.size) dockRise.releaseForSwap(dockSpring); });
    queueFrame();
  });
  const offReset = onReset(clear);
  return () => { playModeArrival = null; off(); offReset(); clear(); };
}
