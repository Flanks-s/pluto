import { OverlayBoundary } from '../SurfaceBoundary';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useOC } from '../../store';
import type { ConvId } from '../../store/types';
import type { Overlay } from '../../store/slices/overlays';
import { DOCK_MAGNIFIED_DIAMETER, type OrganicGeometry } from '../layout/geometry';
import { useGeometry } from '../layout/useGeometry';
import { Planet } from '../../celestial/Planet';
import { bindDockRise, dockRise } from '../layout/dockRise';
import { CROSS, dockCrossing } from '../layout/crossing';
import { Motion, now, spring } from './motion';
import { rowChangeAt } from './rowClock';
import { attentionOf } from './status';
import { plural, titleText, useT } from '../../i18n';
import { dockLive, useOverlayRoot } from './overlay';
import { isTaken, subscribeTakeover } from '../drag/takeover';
import { llLive } from '../ll/place';
import { Peek } from './Peek';
import { OrbMenu } from './OrbMenu';
import { SplitPicker } from './SplitPicker';
import { QPeekCtl, QPeekTip } from './QPeek';
import { peekMorph } from './peekMorph';
import { onSpace } from '../intent';
import { Constellations } from '../../celestial/Constellation';
import { EarthOrb } from '../../celestial/EarthOrb';
import { lightAngle } from '../../celestial/render';
import { BROWSER_ID, browserColumn, useBrowser } from './browser';
import { BrowserColumnHost } from './BrowserColumnHost';
import './dock.css';
import { anyModifier, isMac } from '../../shell/keys';
import { openRequestIsland } from '../notify/requestRoute';
import { useAutoWaiting } from '../auto/autoStore'; // S3001-06: Auto members waiting for room (ring: drawer/edit.css)
import { register } from '../../debug/api';
import { useActivity, activityOf } from '../notify/activity';
import { ActivityRing } from '../notify/ActivityMarks';
import { convFacts } from '../../store/convFacts';

const MAG = { max: DOCK_MAGNIFIED_DIAMETER, reach: 2.4, rowAbove: 36 };
const PEEK_CLOSE_S = 0.4;

/** Overlays under which the Dock does not react at all (ARCHITECTURE rule 7, M14): no planet counts as hovered, so no
 *  hint, no Space handler, no magnification. The action button's right-click menu and the floating drawer (S3001-01's
 *  store contract) joined in S3001-02 round 2 (director, from S3001-03's CANDIDATES S3001-03-01). Peek and the orb
 *  menu hold the pose they opened on instead. */
const blocksDock = (kind: string) => kind === 'llHover' || kind === 'modelPicker' || kind === 'permissionPicker'
  || kind === 'splitPick' || kind === 'llMenu' || kind === 'drawer';
/** A Peek opened from a floating drawer row (W5-09) keeps the drawer up, so the Dock stays out of it too. */
const blocksDockUnder = (o: Overlay) => blocksDock(o.kind) || (o.kind === 'peek' && o.from === 'drawer');

// Self-judging steps (audit-s3001): open the two overlays whose UI is built in other lanes (S3001-03, S3001-05), so
// the Dock's suppression under them can be checked here. Never throws (register wraps it, rule 12).
register('dock.overlay', (kind: unknown) => {
  const s = useOC.getState();
  if (kind === 'llMenu' || kind === 'drawer') s.openOverlay({ kind });
  else if (kind === 'none' && s.overlay.kind !== 'none') s.closeOverlay();
  return useOC.getState().overlay.kind;
});

type Slot = OrganicGeometry['dockOrbs'][number];

/** The browser's place in the Dock (W15). The browser takes the Dock's first slot (BrowserOrb K.DOCK) and shares
 *  every Dock behaviour; the slot itself must come from the Organic geometry (L1), which reserves room for it as
 *  `browserOrb`. Without it the Earth is not shown (CANDIDATES L2-13). */
const browserSlotOf = (g: OrganicGeometry): Slot | null => (g.browserOrb ? { id: BROWSER_ID, ...g.browserOrb } : null);
/** Dock slot moves (a Tide widening its slot, arrivals, departures): macOS DockNode re-layout springs use
 *  Tuning.autoSpring, the same 0.42 / 0.86 as L1's Auto columns. Retargeting keeps velocity. */
const SLOT_SPRING = spring(0.42, 0.86);
/** A planet leaving the Dock for a column fades out where it stands (CSS .oc-dock-ghost, 0.16 s) before it goes. */
const GHOST_MS = 200;
/** Whether a planet circle meets LL while LL shows (LL leaving its free spot fades there, and Focused can put a
 *  planet on that spot). */
const overLL = (c: { cx: number; cy: number; d: number }) => {
  const reach = (c.d + llLive.d) / 2 + 2;
  return llLive.v > 0.05 && Math.abs(c.cx - llLive.x) < reach && Math.abs(c.cy - llLive.y) < reach;
};
interface Ghost { id: ConvId; key: number; cx: number; cy: number; d: number; v: number }
/** The pointer on a Tide capsule mutes the magnification (no zoom, no hint there): a short fade, not a snap. The
 *  magnification setting turning on or off blends the same way. */
const TIDE_MUTE = spring(0.2, 1);

/** macOS AutoLayout.magnify: sizes by cosine falloff, re-packed round the orb nearest the pointer. `slotted`: each
 *  grows in its own place (macOS: the parked bank; here also while a Tide widens one slot, so nothing creeps over
 *  its capsule). */
export function magnify(slots: Slot[], x: number | null, amount: number, max = MAG.max, reachSlots = MAG.reach, slotted = false) {
  const n = slots.length;
  if (!n) return [];
  const rest = slots[0].d;
  const gap = n > 1 ? slots[1].cx - slots[0].cx - rest : 24;
  if (x == null || amount < 0.001) return slots.map(s => ({ cx: s.cx, d: s.d }));
  if (slotted) {
    const reach = Math.max(1, reachSlots) * (rest + 24);
    return slots.map(o => {
      const d = Math.abs(x - o.cx) / reach, f = d < 1 ? (Math.cos(d * Math.PI) + 1) / 2 : 0;
      return { cx: o.cx, d: o.d + (Math.max(o.d, max * (o.d / 32)) - o.d) * f * amount };
    });
  }
  const reach = Math.max(1, reachSlots) * (rest + gap);
  const sizes = slots.map(o => {
    const d = Math.abs(x - o.cx) / reach;
    const f = d < 1 ? (Math.cos(d * Math.PI) + 1) / 2 : 0;
    return rest + (max - rest) * f * amount;
  });
  const lo = slots[0].cx - rest / 2 - gap / 2, hi = slots[n - 1].cx + rest / 2;
  const total = sizes.reduce((a, b) => a + b, 0);
  const mids = new Array<number>(n).fill(0);
  if (total + (n - 1) * gap <= hi - lo) {
    let k = 0;
    slots.forEach((s, i) => { if (Math.abs(s.cx - x) < Math.abs(slots[k].cx - x)) k = i; });
    mids[k] = slots[k].cx;
    for (let i = k + 1; i < n; i++) mids[i] = mids[i - 1] + sizes[i - 1] / 2 + gap + sizes[i] / 2;
    for (let i = k - 1; i >= 0; i--) mids[i] = mids[i + 1] - sizes[i + 1] / 2 - gap - sizes[i] / 2;
    const right = mids[n - 1] + sizes[n - 1] / 2, left = mids[0] - sizes[0] / 2;
    const shift = right > hi ? hi - right : left < lo ? lo - left : 0;
    for (let i = 0; i < n; i++) mids[i] += shift;
  } else {
    // Not enough room at the usual gap: the gaps close up evenly, never below 4 pt.
    const g = n > 1 ? Math.max(4, (hi - lo - total) / (n - 1)) : 0;
    let cursor = hi;
    for (let i = n - 1; i >= 0; i--) { mids[i] = cursor - sizes[i] / 2; cursor -= sizes[i] + g; }
  }
  return slots.map((_, i) => ({ cx: mids[i], d: sizes[i] }));
}

/** S0102-10 (W6-17): what a Dock planet's badge, label and focus read of its conversation; the Dock renders when one of
 *  these changes, not on every streamed token (it held the whole conversations map). */
const orbFacts = convFacts(c => {
  const a = attentionOf(c);
  return { title: c.title, pending: !!c.pending, mark: a?.mark, tone: a?.tone };
});

export function DockOrbs() {
  const t = useT();
  const g = useGeometry();
  const dockIds = useOC(s => s.layout.dock);
  const overlay = useOC(s => s.overlay);
  const dragging = useOC(s => s.dragging);
  const editing = useOC(s => s.mode === 'organic' && !!s.editingDraft);
  const titles = useOC(orbFacts);
  const activity = useActivity(s => s.tasks);
  const waiting = useAutoWaiting(g);
  const magnifyOn = useOC(s => s.settings.magnifyDock);
  const root = useOverlayRoot();
  const [zoomed, setZoomed] = useState(false);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const ghostSeq = useRef(0);
  /** Whether the Dock has placed its planets once (the first placement shows them, nothing comes in). */
  const placed = useRef(false);
  // The Q-peek hint (QPeek.tsx): its own state and frame loop; this component tells it which planet the pointer rests
  // on and where the planets are drawn.
  const tip = useMemo(() => new QPeekCtl(), []);
  useEffect(() => () => tip.stop(), [tip]);
  const els = useRef(new Map<ConvId, HTMLDivElement>());
  const drawn = useRef(new Map<ConvId, { cx: number; top: number; v: number; k: number; plus: boolean }>());
  tip.anchorOf = id => drawn.current.get(id) ?? null;
  // The planet's "+" (new sidechat, L3's SidechatMoons) comes and goes with the hint (dock.css data-plus / --qp-plus).
  tip.onPlus = (id, v) => {
    const el = els.current.get(id);
    if (!el) return;
    if (v <= 0.001) { el.removeAttribute('data-plus'); el.style.removeProperty('--qp-plus'); return; }
    el.setAttribute('data-plus', '');
    el.style.setProperty('--qp-plus', v.toFixed(3));
  };
  const bs = useBrowser();
  // Memoised: a new object every render made `slotsAll` new every render, so the layout effect below ran on every
  // render while the Earth was shown and reset the pointer's quiet state (L3-21, batch 14).
  const browserSlot = useMemo(() => browserSlotOf(g), [g]);
  // Every Dock slot, the browser's too (L1 puts it at the row's right end): one list, left to right, for
  // magnification, hit tests, the hint and the rise.
  const slotsAll = useMemo(() => (browserSlot ? [...g.dockOrbs, browserSlot].sort((a, b) => a.cx - b.cx) : g.dockOrbs), [browserSlot, g.dockOrbs]);
  // Where each planet is on screen: springs toward its slot, so a slot that moves (a Tide, an arrival) is reached
  // smoothly and can be retargeted midway.
  // L1 crossing.ts (coordinator 11-27, L1-08): `v` is how much of the planet shows (1 normally). One that would cross an
  // input fades out where it stands (`to`: the slot it goes to once out of sight), and `back` comes in again there once
  // the slot is clear; one arriving on a slot an input is still over starts out of sight.
  // `gx`/`gy` (L2): the plain slot spring, where the planet would be had it not crossed. What it shows (x/y) jumps
  // out of sight; what it reports in dockLive.orbs blends from x/y to gx/gy as it fades, so followers never jump.
  const live = useRef(new Map<string, {
    x: Motion; y: Motion; d: Motion; v: Motion; back: boolean; to: { cx: number; cy: number; d: number } | null;
    gx: Motion; gy: Motion;
  }>());
  const tideMute = useRef(new Motion(0));
  const tideMuteOn = useRef(false);
  // 1 while "Magnify Dock on hover" is on (S3001-02): the magnification amount is multiplied by it.
  const magMix = useRef(new Motion(magnifyOn ? 1 : 0));
  const slotsRef = useRef(slotsAll); slotsRef.current = slotsAll;
  const geo = useRef(g); geo.current = g;
  const ov = useRef(overlay); ov.current = overlay;
  const s = useRef({
    hovered: null as ConvId | null, inRow: false, onTide: false,
    /** The Tide under the pointer, if any: it takes Space and holds Peek like its planet. */
    tideConv: null as ConvId | null,
    closeTimer: 0, raf: 0, zoomed: false, last: null as { x: number; y: number } | null,
    /** After a press, Space or a layout change, no new hint grows until the pointer really moves (no hint of whatever
     *  just landed under a still pointer, none right after the press that acted on this one). */
    quiet: null as { x: number; y: number } | null,
    /** Unregisters the Space handler while no planet is under the pointer. */
    spaceOff: null as (() => void) | null,
  });

  /** Write the current pose to the DOM. The hover amount, the pointer's x and the rise come from L1's shared Dock
   *  rise (dockRise.ts), so bars, planets and LL move as one row; it holds while an overlay is open or something is
   *  carried and is still in Focused / Split. Called from the rise's own frames and on pointer moves. */
  const frame = useCallback(() => {
    const st = s.current;
    st.raf = 0;
    const t = now(), slots = slotsRef.current, r = dockRise.get(), tide = geo.current.dockTide;
    // Where each planet is now (its slot spring), then the magnification on top of that.
    const cur = slots.map(sl => {
      const m = live.current.get(sl.id);
      return m ? { id: sl.id, cx: m.x.value(t), cy: m.y.value(t), d: m.d.value(t) } : sl;
    });
    const shows = (id: string) => {
      const m = live.current.get(id);
      return m ? Math.min(1, Math.max(0, m.v.value(t))) : 1;
    };
    // No zoom over a Tide capsule; with a Tide in the row every planet grows in its own place and the Tide's own
    // planet (inside the capsule, L4's) does not grow at all. With the setting off nothing grows and nothing reflows.
    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
    const amount = r.hover * (1 - clamp01(tideMute.current.value(t))) * clamp01(magMix.current.value(t)), rise = r.px;
    const zoomable = tide ? cur.filter(c => c.id !== tide.id) : cur;
    const zp = magnify(zoomable, r.pointerX, amount, MAG.max, MAG.reach, !!tide);
    const poses = cur.map(c => { const i = zoomable.indexOf(c); return i >= 0 ? zp[i] : { cx: c.cx, d: c.d }; });
    // L1 crossing.ts: out of sight, a crossing planet goes to its slot; it comes back once nothing is over the slot.
    live.current.forEach(m => {
      if (!m.back) return;
      if (m.to && m.v.value(t) < 0.01) { m.x.set(m.to.cx); m.y.set(m.to.cy); m.d.set(m.to.d); m.to = null; }
      const at = { cx: m.x.value(t), cy: m.y.value(t), d: m.d.value(t) };
      if (!m.to && dockCrossing.clear(at) && !overLL(at)) {
        m.back = false; m.v.aim(1, t, CROSS.in);
      }
    });
    dockLive.orbs.clear();
    drawn.current.clear();
    slots.forEach((slot, i) => {
      const p = poses[i], c = cur[i], el = els.current.get(slot.id);
      const m = live.current.get(slot.id), v = shows(slot.id);
      // Reported circle: the shown one, drawn toward the plain slot spring as the planet goes out of sight.
      const gx = m && v < 1 ? (m.gx.value(t) - c.cx) * (1 - v) : 0;
      const gy = m && v < 1 ? (m.gy.value(t) - c.cy) * (1 - v) : 0;
      dockLive.orbs.set(slot.id, { cx: p.cx + gx, cy: c.cy + c.d / 2 - p.d / 2 - rise + gy, d: p.d, v });
      if (!el) return;
      // Shrinks a little round its centre as it fades (the orb scales from its bottom).
      const f = CROSS.scale + (1 - CROSS.scale) * v;
      const k = (p.d / slot.d) * f, dx = p.cx - slot.cx, dy = c.cy + c.d / 2 - (slot.cy + slot.d / 2) - rise - (p.d * (1 - f)) / 2;
      drawn.current.set(slot.id, { cx: p.cx, top: slot.cy + slot.d / 2 + dy - slot.d * k, v, k: (p.d / slot.d) * f, plus: slot.id !== BROWSER_ID });
      el.style.transform = Math.abs(k - 1) < 1e-4 && Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01 ? ''
        : `translate(${dx.toFixed(2)}px,${dy.toFixed(2)}px) scale(${k.toFixed(4)})`;
      el.style.opacity = v >= 0.999 ? '' : v.toFixed(3);
      el.style.visibility = v <= 0.001 ? 'hidden' : '';
    });
    let moving = tideMute.current.moving(t) || magMix.current.moving(t);
    live.current.forEach(m => {
      if (m.x.moving(t) || m.y.moving(t) || m.d.moving(t) || m.v.moving(t) || m.back) moving = true;
      if (m.gx.moving(t) || m.gy.moving(t)) moving = true;
    });
    if (moving) st.raf = requestAnimationFrame(() => frameRef.current());
    tip.place();
    dockLive.followers.forEach(f => { try { f(); } catch { /* a follower never breaks the Dock */ } });
    const wantZoom = amount > 0.005;
    if (wantZoom !== st.zoomed) { st.zoomed = wantZoom; setZoomed(wantZoom); }
  }, [tip]);
  const frameRef = useRef(frame); frameRef.current = frame;
  const kick = useCallback(() => { if (!s.current.raf) s.current.raf = requestAnimationFrame(frame); }, [frame]);

  // The setting can change from the settings window while the app runs (R11): blend, never snap.
  useEffect(() => { magMix.current.aim(magnifyOn ? 1 : 0, now(), TIDE_MUTE); kick(); }, [magnifyOn, kick]);

  useLayoutEffect(() => {
    const place = () => tip.place();
    dockLive.placeTip = place;
    const unsubscribe = subscribeTakeover(place);
    // The window's edge holds the hint inside it: re-place in the resize event itself, before the frame paints, not
    // one frame later when the geometry has re-rendered (R3-05 W2-29 saw a 42 px overhang for one frame).
    window.addEventListener('resize', place);
    return () => {
      if (dockLive.placeTip === place) dockLive.placeTip = null;
      unsubscribe();
      window.removeEventListener('resize', place);
    };
  }, [tip]);

  /** Feed the hint the planet the pointer rests on, when one may grow a hint now. While an overlay is open or something
   *  is carried the hint has already folded (the effect below) and nothing new grows (M14, M42). */
  const syncTip = useCallback(() => {
    const st = s.current, S = useOC.getState();
    if (S.overlay.kind !== 'none' || S.dragging || S.mode !== 'organic') return;
    let want = st.inRow && !st.onTide ? st.hovered : null;
    if (want !== null && st.quiet && want !== tip.liveKey) want = null;
    tip.hover(want);
  }, [tip]);

  /** The pointer is in the Dock row (for the hint only; the rise and magnification are dockRise's). */
  const setInRow = useCallback((v: boolean) => {
    const st = s.current;
    if (v === st.inRow) return;
    st.inRow = v;
    syncTip();
  }, [syncTip]);

  /** Which orb the pointer is on, by the circles on screen right now. */
  const hit = (x: number, y: number): ConvId | null => {
    let best: ConvId | null = null, bd = Infinity;
    dockLive.orbs.forEach((o, id) => {
      if (o.v < 0.5 || isTaken(id, 'dock-orb')) return;
      const d = Math.hypot(x - o.cx, y - o.cy);
      if (d <= o.d / 2 + 4 && d < bd) { bd = d; best = id; }
    });
    return best;
  };

  const onSpaceKey = useCallback((): boolean => {
    // A Tide stands in for its Dock planet (S3001-02 round 2): hover + Space over it Peeks that conversation.
    const st = s.current, id = st.hovered ?? st.tideConv, S = useOC.getState();
    if (!id || S.dragging || S.mode !== 'organic' || S.editingDraft) return false;
    if (!(S.layout.dock.includes(id) || id === BROWSER_ID)) return false;
    const o = S.overlay;
    // Space again on the planet being peeked closes it (Quick Look); Peek's own close rules are unchanged.
    // W5-26: by key, so with the pointer here it goes back to the Q peek (peekMorph.ts).
    if (o.kind === 'peek' && o.conv === id) { peekMorph.byKey = true; S.closeOverlay(); st.quiet = st.last; return true; }
    // Another overlay owns the screen (menus, pickers, orb detail): the Dock does not answer (M14, rule 7).
    if (o.kind !== 'none' && o.kind !== 'peek') return false;
    // W5-26: the hint becomes the Peek (one glass growing, peekMorph.ts), from where it stands now.
    tip.dismiss(id);
    st.quiet = st.last;
    S.openOverlay({ kind: 'peek', conv: id });
    return true;
  }, [tip]);

  const hoveredChanged = useCallback((id: ConvId | null) => {
    const st = s.current;
    // W5-26: a Peek closed while the pointer is still on its planet goes back to its Q peek (peekMorph.ts).
    peekMorph.pointerOn = id;
    // Space belongs to the Dock only while a planet is under the pointer.
    const target = id ?? st.tideConv;
    if (target && !st.spaceOff) st.spaceOff = onSpace(onSpaceKey);
    else if (!target && st.spaceOff) { st.spaceOff(); st.spaceOff = null; }
    syncTip();
  }, [syncTip, onSpaceKey]);

  /** Peek closes 0.4 s after the pointer has left every orb and Peek itself, unless it holds. */
  const trackPeek = useCallback((x: number, y: number, onOrb: boolean) => {
    const st = s.current, o = ov.current;
    // A Peek from an Organic Drawer row (W5-09) is the drawer's: it keeps its own hold (Drawer.tsx).
    if (o.kind !== 'peek' || o.from === 'drawer') { clearTimeout(st.closeTimer); st.closeTimer = 0; return; }
    const r = dockLive.peekRect;
    const inPeek = !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    if (onOrb || inPeek) { clearTimeout(st.closeTimer); st.closeTimer = 0; return; }
    if (st.closeTimer) return;
    st.closeTimer = window.setTimeout(() => {
      st.closeTimer = 0;
      const cur = useOC.getState().overlay;
      if (cur.kind === 'peek' && cur.from !== 'drawer' && !dockLive.peekHold) useOC.getState().closeOverlay();
    }, PEEK_CLOSE_S * 1000);
  }, []);

  const onPointer = useCallback((x: number, y: number, target: EventTarget | null = null) => {
    const st = s.current, o = ov.current, G = geo.current;
    st.last = { x, y };
    const wasQuiet = !!st.quiet;
    if (st.quiet && Math.hypot(x - st.quiet.x, y - st.quiet.y) > 4) st.quiet = null;
    // M14: while another overlay is open (LL, model picker) the Dock does not react. Peek and the orb menu hold
    // the pose they opened on (macOS: "While a peek shows, the dock holds its magnification").
    // M42: while something is carried (L4 sets `dragging`), no zoom, no Peek, no hint.
    // S0101-03: in Drawer r2 editing mode the Dock's planets are on the orbit band: no hover, no Q peek, no Peek.
    // S0101-02: a Peek from a floating drawer row keeps the drawer up, so the Dock stays out of it too.
    const blocked = blocksDockUnder(o) || useOC.getState().dragging || !!useOC.getState().editingDraft;
    const holding = o.kind === 'peek' || o.kind === 'orbMenu';
    // On a Tide capsule (L4, geometry.dockTide): no zoom, no hint, no planet under it counts (L4 runs/fix1).
    const tide = G.dockTide;
    const onTide = !!tide && x >= tide.x - 2 && x <= tide.x + tide.w + 2 && y >= G.dockRow.y - 8 - dockRise.get().px && y <= G.dockRow.y + G.dockRow.h + 4;
    st.onTide = onTide;
    const tideConv = tide && onTide && !blocked && o.kind !== 'orbMenu' ? tide.id : null;
    const tideChanged = tideConv !== st.tideConv;
    st.tideConv = tideConv;
    if (onTide !== (tideMuteOn.current)) { tideMuteOn.current = onTide; tideMute.current.aim(onTide ? 1 : 0, now(), TIDE_MUTE); kick(); }
    if (!holding) {
      setInRow(!blocked && slotsRef.current.length > 0 && y > G.dockRow.y - MAG.rowAbove && y < G.viewport.h);
      kick();
    }
    // The planet's "+" (shown with its hint) stands above the planet: the pointer on it still rests on that planet, so
    // the hint and the "+" stay while the pointer goes to it.
    const plus = target instanceof Element ? target.closest<HTMLElement>('.oc-sc-new-moon')?.closest<HTMLElement>('[data-dock-orb]') : null;
    const id = blocked || o.kind === 'orbMenu' || onTide ? null : hit(x, y) ?? (plus?.dataset.dockOrb || null);
    if (id !== st.hovered || tideChanged || (wasQuiet && !st.quiet)) { st.hovered = id; hoveredChanged(id); }
    // A Peek holds while the pointer is on a planet, on Peek, or on the Tide standing in for a planet.
    trackPeek(x, y, !!id || !!tideConv);
  }, [setInRow, kick, hoveredChanged, trackPeek]);

  useEffect(() => {
    const move = (e: PointerEvent) => onPointer(e.clientX, e.clientY, e.target);
    const away = () => {
      const st = s.current;
      st.last = null;
      if (ov.current.kind !== 'peek' && ov.current.kind !== 'orbMenu') setInRow(false);
      if (st.hovered) { st.hovered = null; hoveredChanged(null); }
    };
    const out = (e: PointerEvent) => { if (!e.relatedTarget) away(); };
    // A press is not a hover (PLAN-S3001 §A): any press folds the hint at once, and the planet under the pointer
    // waits for a real move before it grows another (a click swaps it away, a hold lifts it).
    const down = (e: PointerEvent) => {
      // A press on the planet's "+" keeps it on screen until its click has landed (hiding it under a held button
      // would turn the click into one on the planet); the click below folds the hint.
      if (e.target instanceof Element && e.target.closest('.oc-sc-new-moon')) return;
      tip.dismiss();
      s.current.quiet = { x: e.clientX, y: e.clientY };
    };
    const clicked = (e: globalThis.MouseEvent) => {
      if (!(e.target instanceof Element && e.target.closest('.oc-sc-new-moon'))) return;
      s.current.quiet = { x: e.clientX, y: e.clientY };
      queueMicrotask(() => tip.dismiss());
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerdown', down, { capture: true, passive: true });
    window.addEventListener('click', clicked, true);
    document.addEventListener('pointerout', out);
    window.addEventListener('blur', away);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', down, { capture: true });
      window.removeEventListener('click', clicked, true);
      document.removeEventListener('pointerout', out);
      window.removeEventListener('blur', away);
      const st = s.current;
      clearTimeout(st.closeTimer);
      st.spaceOff?.(); st.spaceOff = null;
      if (st.raf) cancelAnimationFrame(st.raf);
      st.raf = 0;
    };
  }, [onPointer, setInRow, hoveredChanged, tip]);

  // An overlay opening or closing, or a drag starting or ending, re-evaluates the pointer (a blocking one drops the
  // magnification at once). Any overlay or a drag folds the hint quickly (Space has already handed it to Peek).
  useEffect(() => {
    const st = s.current;
    if (overlay.kind !== 'none' || dragging || editing) tip.dismiss();
    if (blocksDockUnder(overlay) || dragging || editing) {
      setInRow(false);
      if (st.hovered) { st.hovered = null; hoveredChanged(null); }
    } else if (st.last) onPointer(st.last.x, st.last.y);
    else if (overlay.kind === 'none') setInRow(false);
    syncTip();
  }, [overlay, dragging, editing, onPointer, setInRow, hoveredChanged, syncTip, tip]);

  // Layout or window changes: re-place at once (slots moved), keep the hover state.
  useLayoutEffect(() => {
    const st = s.current;
    st.quiet = st.last;
    // Retarget each planet's slot spring; a planet that just came into the Dock starts at its slot (its arrival is
    // the flight's / L4's), one that left drops its spring.
    const t = now(), ids = new Set(slotsAll.map(x => x.id));
    // R03: with the columns' spring and start when they changed in this same task (one row, one spring); else the
    // Dock's own slot spring (a window resize: the columns re-lay at rest, the planets still fly, WM10).
    const row = rowChangeAt(t), sp = row ? row.spring : SLOT_SPRING, t0 = row ? Math.min(t, row.at) : t;
    // L1's plan for this change (crossing.ts): who would cross an input, who arrives under one.
    const plan = dockCrossing.take(t);
    // Someone else draws this planet now (L4's takeover: a drag landing it, Remove's toss, a swap's float, a Tide).
    const drawnElsewhere = (id: ConvId) => isTaken(id, 'dock-orb') || isTaken(id, 'header-orb') || isTaken(id, 'bar');
    for (const sl of slotsAll) {
      const m = live.current.get(sl.id);
      if (!m) {
        // Out of sight first if it arrives under an input (L1's plan) or on LL, while LL is still there. One that
        // comes in with nobody drawing it on its way (Split -> Focused sends a column's planet to a slot no input
        // passes) does too, and comes in at its slot (CROSS.in) instead of showing in one frame: the other half of
        // the ghost below (L4 11-27, R1-crossings "dkA none -> 1.00 during focused").
        const comes = placed.current && sl.id !== BROWSER_ID && !drawnElsewhere(sl.id);
        const hide = plan.wait.has(sl.id) || overLL(sl) || comes;
        live.current.set(sl.id, {
          x: new Motion(sl.cx), y: new Motion(sl.cy), d: new Motion(sl.d), v: new Motion(hide ? 0 : 1),
          back: hide, to: null, gx: new Motion(sl.cx), gy: new Motion(sl.cy),
        });
        continue;
      }
      m.gx.aim(sl.cx, t0, sp); m.gy.aim(sl.cy, t0, sp);
      if (plan.cross.has(sl.id) || (m.back && m.to)) {
        // Out of sight where it stands first (or still on its way out): the slot it goes to once it is.
        if (plan.cross.has(sl.id)) { m.v.aim(0, t, CROSS.out); m.back = true; }
        m.to = { cx: sl.cx, cy: sl.cy, d: sl.d };
        continue;
      }
      // A Tide's room that follows its capsule a little each frame (L4, WM02): moved by exactly that change, as L1's bar
      // edges; one still on its way from another change keeps going.
      if (row?.tideOnly) {
        m.x.shift(sl.cx - m.x.target); m.y.shift(sl.cy - m.y.target); m.d.shift(sl.d - m.d.target);
        m.gx.shift(sl.cx - m.gx.target); m.gy.shift(sl.cy - m.gy.target);
        continue;
      }
      m.x.aim(sl.cx, t0, sp); m.y.aim(sl.cy, t0, sp); m.d.aim(sl.d, t0, sp);
    }
    // One that left the Dock for a column (Focused -> Split, a swap, Auto) fades out where it stood instead of
    // vanishing in one frame; its header comes in at its place (L1). Not when someone else draws its planet anywhere
    // (L4's takeover: a drag landing it, Remove's toss, a swap's float, a Tide) or when it hardly showed. A ghost goes
    // at once if its planet comes back.
    const gone: Ghost[] = [];
    for (const id of [...live.current.keys()]) {
      if (ids.has(id)) continue;
      const o = dockLive.orbs.get(id);
      if (o && o.v >= 0.05 && id !== BROWSER_ID && !drawnElsewhere(id)) {
        gone.push({ id, key: ++ghostSeq.current, cx: o.cx, cy: o.cy, d: o.d, v: o.v });
      }
      live.current.delete(id);
    }
    setGhosts(prev => {
      const keep = prev.filter(gh => !ids.has(gh.id) && !gone.some(n => n.id === gh.id));
      return gone.length || keep.length !== prev.length ? [...keep, ...gone] : prev;
    });
    placed.current = true;
    if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
    frame();
  }, [g, dockIds, slotsAll, frame]);
  // The shared rise drives our frames while it moves.
  useLayoutEffect(() => bindDockRise(() => frame()), [frame]);

  const onClick = (e: MouseEvent, id: ConvId) => {
    const st = useOC.getState();
    e.stopPropagation();
    s.current.quiet = { x: e.clientX, y: e.clientY };
    tip.dismiss();
    // macOS Ctrl-click is the context-menu gesture (orbRoutes.isOrbSwapClick); Shift / Cmd clicks do nothing here.
    if (e.button !== 0 || e.shiftKey || e.metaKey || (isMac && e.ctrlKey)) return;
    if (id === BROWSER_ID) {
      // The Earth's "swap" is the browser over the full column (interim host, see BrowserColumnHost), as its
      // Alt+click before; a second click puts it back.
      if (st.overlay.kind !== 'none') st.closeOverlay();
      browserColumn.set(!browserColumn.get());
      return;
    }
    // A planet that asks the user (approval, question) opens its request island first (L4), as before.
    if (!anyModifier(e) && openRequestIsland(id)) return;
    if (st.layout.full) st.swapIntoColumn(id, st.layout.full);
    if (st.overlay.kind !== 'none') st.closeOverlay();
  };
  const onMenu = (e: MouseEvent, id: ConvId) => {
    e.preventDefault(); e.stopPropagation();
    s.current.quiet = { x: e.clientX, y: e.clientY };
    tip.dismiss();
    useOC.getState().openOverlay({ kind: 'orbMenu', conv: id, x: e.clientX, y: e.clientY });
  };
  return (
    <>
      {g.dockOrbs.map(o => {
        const c = titles[o.id];
        const att = c?.tone ? { mark: c.mark ?? '', tone: c.tone } : null;
        // S3002-02 (board 1): a live activity folded into its Dock planet waits on the planet's top-right shoulder as its
        // ring (an unread count gives way while it runs; a mark that needs the user keeps that corner and the ring takes
        // the other shoulder). With a Peek open on the conversation the Peek's capsule carries it instead.
        const task = activityOf(o.id, activity);
        const ring = task && !(overlay.kind === 'peek' && overlay.conv === o.id) ? task : null;
        const marked = !!att && att.tone !== 'blue';
        return (
          <div key={o.id} className="oc-dock-orb" data-dock-orb={o.id} data-oc-conv={o.id} data-oc-part="dock-orb"
            data-split-option={overlay.kind === 'splitPick' && overlay.candidates.includes(o.id) || undefined}
            data-auto-wait={waiting.has(o.id) || undefined}
            ref={el => { if (el) els.current.set(o.id, el); else els.current.delete(o.id); }}
            style={{ left: o.cx - o.d / 2, top: o.cy - o.d / 2, width: o.d, height: o.d }}
            onClick={e => onClick(e, o.id)} onContextMenu={e => onMenu(e, o.id)}
            role="button" tabIndex={c?.pending ? 0 : undefined}
            aria-label={titleText(c?.title, t) ?? t('Conversation')}>
            <Planet conv={o.id} size={o.d} variant="dock" pixelScale={zoomed ? MAG.max / o.d : 1} />
            {ring && (
              <span className={`oc-dock-activity${marked ? ' left' : ''}`} data-dock-activity={ring.kind}>
                <ActivityRing frac={ring.done / ring.total} />
              </span>
            )}
            {att && (!ring || marked) && <span className={`oc-dock-badge oc-tone-${att.tone}`}>{att.mark}</span>}
          </div>
        );
      })}
      {ghosts.map(gh => (
        <DockGhost key={gh.key} gh={gh} onDone={() => setGhosts(p => p.filter(x => x.key !== gh.key))} />
      ))}
      {browserSlot && (
        <div key={BROWSER_ID} className={`oc-dock-orb oc-dock-browser${g.dockTide ? ' yield' : ''}`} data-dock-orb={BROWSER_ID} data-oc-part="browser-orb"
          onClick={e => onClick(e, BROWSER_ID)} onContextMenu={e => onMenu(e, BROWSER_ID)}
          ref={el => { if (el) els.current.set(BROWSER_ID, el); else els.current.delete(BROWSER_ID); }}
          style={{ left: browserSlot.cx - browserSlot.d / 2, top: browserSlot.cy - browserSlot.d / 2, width: browserSlot.d, height: browserSlot.d }}
          role="img" aria-label={plural(bs.tabs.length, 'Browser, 1 tab', 'Browser, {n} tabs')}>
          <EarthOrb size={browserSlot.d} moons={bs.tabs.filter(t => t.id !== bs.current).map(t => t.id)}
            dir={lightAngle(browserSlot.cx, browserSlot.cy, g.ll.cx, g.ll.cy)} pixelScale={zoomed ? MAG.max / browserSlot.d : 1} />
        </div>
      )}
      {/* Mounted before Peek, so Peek's glass comes in over the hint it takes over from. */}
      <QPeekTip ctl={tip} root={root} />
      <OverlayBoundary kind="peek"><Peek /></OverlayBoundary>
      <OverlayBoundary kind="orbMenu"><OrbMenu /></OverlayBoundary>
      <OverlayBoundary kind="splitPick"><SplitPicker root={root} rowTop={g.dockRow.y} /></OverlayBoundary>
      <Constellations />
      <BrowserColumnHost />
    </>
  );
}

/** A planet that just left the Dock, fading and shrinking a little where it stood (not interactive, not a part). */
function DockGhost({ gh, onDone }: { gh: Ghost; onDone: () => void }) {
  const done = useRef(onDone); done.current = onDone;
  useEffect(() => { const t = window.setTimeout(() => done.current(), GHOST_MS); return () => clearTimeout(t); }, []);
  return (
    <div className="oc-dock-ghost" aria-hidden data-ghost={gh.id}
      style={{ left: gh.cx - gh.d / 2, top: gh.cy - gh.d / 2, width: gh.d, height: gh.d, ['--v' as string]: gh.v }}>
      <Planet conv={gh.id} size={gh.d} variant="dock" />
    </div>
  );
}

