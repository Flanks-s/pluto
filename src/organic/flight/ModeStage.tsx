// The mode switch with its flight (D 0.3). Owner: L5. Mounted by src/App.tsx in place of the bare mode switch.
//
// At rest only the current mode's view is mounted. When `mode` changes, both views are mounted for the flight:
// Organic underneath, Normie above it (its main pane is opaque), the flying copies in a top layer.
// - Every conversation's planet flies (M15): every id in layout.columns + layout.dock gets a copy.
// - Hand-offs are atomic (ARCHITECTURE rule 3): a source hides in the same frame its copy appears, a destination
//   shows in the same frame its copy goes. Visibility is switched by one <style> rule set per frame, so React
//   re-renders of either view cannot bring a hidden planet back mid-flight.
// - The rest of each mode cross-fades: Normie's sidebar slides out (in), its main pane fades, Organic fades in (out)
//   with a short blur and a 3% scale (board Main.dc.html input3()).
//
// DOM contract with the other lanes (read only, by attribute; see PLANET_SEL / BAR_SEL / LL_SEL):
//   Organic planets: L1's header planet button [data-head-planet=<id>], L2's Dock orb [data-dock-orb=<id>], or any
//     wrapper marked [data-oc-orb=<id>]. Hidden while its copy flies; its live rect is blended in over the last
//     140 ms (macOS ModeFlight.trackedOwnerRect). Every other `.oc-planet[data-conv=<id>]` in Organic (a stand-in,
//     such as L4's Tide planet) is hidden with it (STANDIN_SEL).
//   Dock bars: L1's [data-bar=<id>] (or [data-oc-bar=<id>]): the full column's bar is hidden until the composer
//     glass reaches it.
//   LL: [data-oc-ll], or L2's LL root .oc-ll (hidden) and its disc .oc-ll-disc (measured).
//   Anything missing still flies from geometry.ts; only the hiding of that one element is lost.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { oc, useOC } from '../../store';
import type { ConvId, Mode } from '../../store/types';
import { OrganicView } from '../OrganicView';
import { NormieView } from '../../normie/NormieView';
import { Planet } from '../../celestial/Planet';
import { computeGeometry } from '../layout/geometry';
import { N } from '../../normie/layout';
import { Clock, Plan, avatarAt, bezier, smooth, type Rect } from './sampler';
import { flightDebug, installModeSwitch, landed } from './modeSwitch';
import { focusComposer, installNewChat } from '../../normie/newChat';
import { installDpr } from '../../shell/dpr';
import { DraftColumnLayer } from '../newchat/DraftColumn';
import { SeedOrb } from '../newchat/SeedOrb';
import { flyNewChatAfterModeSwitch } from './orbSwap';
import * as debugApi from '../../debug/api';
import { holdBleed, releaseBleed } from '../columns/bleed';
import './flight.css';

interface Mounted { organic: boolean; normie: boolean; run: number }

/** L3's reset hook (src/debug/api.ts `onReset`), read defensively so this works before and after it is merged. */
type OnReset = (fn: () => void) => (() => void) | void;
const onReset = (debugApi as unknown as { onReset?: OnReset }).onReset;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Conversations that have an Organic place, in a stable order. A New Chat draft's planet flies too (R16, user WM21:
 *  every planet flies; macOS flies LL alone while drafting, WindowShell.swift:2161, 2214, which the user turned down).
 *  In Normie it lands on the New Chat page's planet, its place there. */
function organicIds(): ConvId[] {
  const { layout, conversations } = oc();
  const seen = new Set<ConvId>();
  return [...layout.columns, ...layout.dock].filter(id => conversations[id] && !seen.has(id) && !!seen.add(id));
}

export function ModeStage() {
  const mode = useOC(s => s.mode);
  const [m, setM] = useState<Mounted>(() => ({ organic: mode === 'organic', normie: mode === 'normie', run: 0 }));
  const root = useRef<HTMLDivElement>(null);
  const flight = useRef<Flight | null>(null);
  /** The mode shown at rest, i.e. the source of the next flight. */
  const rest = useRef<Mode>(mode);

  useEffect(() => installModeSwitch(), []);
  useEffect(() => installNewChat(), []);
  useEffect(() => installDpr(), []);
  useEffect(() => () => { flight.current?.cancel(); flight.current = null; }, []);

  // Reset (M-RESET): a flight in the air lands at once in the store's mode, with no copy left and no source hidden;
  // a reset at rest switches without a flight. The store resets in the same task, so land after it (microtask).
  useEffect(() => {
    if (!onReset) return undefined;
    const off = onReset(() => {
      queueMicrotask(() => {
        flight.current?.abort();
        flight.current = null;
        const now = oc().mode;
        rest.current = now;
        setM({ organic: now === 'organic', normie: now === 'normie', run: 0 });
      });
    });
    return typeof off === 'function' ? off : undefined;
  }, []);

  // `mode` changed: start a flight, or turn the one in the air around.
  useLayoutEffect(() => {
    if (flight.current) { flight.current.retarget(mode); return; }
    if (mode === rest.current) return;
    if (reducedMotion()) {
      rest.current = mode;
      setM({ organic: mode === 'organic', normie: mode === 'normie', run: 0 });
      requestAnimationFrame(() => {
        if (mode === 'organic' && oc().newChatPendingArrival) {
          oc().arriveNewChatInOrganic();
          const draft = oc().newChatDraft;
          if (draft) focusComposer(draft);
        }
        landed(mode);
      });
      return;
    }
    oc().closeOverlay();
    setM(s => ({ organic: true, normie: true, run: s.run + 1 }));
  }, [mode]);

  // Both views are mounted and laid out: measure, draw frame 0 and start, all before this frame is painted.
  useLayoutEffect(() => {
    if (!m.run || flight.current || !root.current) return;
    const forward = rest.current === 'normie';
    holdBleed('mode', 'all', forward);
    const f = new Flight(root.current, forward, end => {
      releaseBleed('mode');
      flight.current = null;
      rest.current = end;
      // Unmount the source view and the copies in this same frame (we are inside the flight's rAF callback).
      flushSync(() => setM({ organic: end === 'organic', normie: end === 'normie', run: 0 }));
      f.releaseSource();
      landed(end);
      // The store moved on while we landed (a toggle in the very last frame): fly again.
      if (oc().mode !== end) setM(s => ({ organic: true, normie: true, run: s.run + 1 }));
    });
    flight.current = f;
    f.begin();
    if (oc().mode !== f.endMode) f.retarget(oc().mode);
  }, [m.run]);

  return (
    <div className="oc-stage" ref={root}>
      <div className="oc-stage-organic" data-stage="organic">{m.organic && <><OrganicView /><DraftColumnLayer /></>}</div>
      <div className="oc-stage-normie" data-stage="normie">{m.normie && <NormieView />}</div>
      {/* Always mounted (hidden at rest), so the copies' planets are drawn before the first flight frame. */}
      <FlightLayer flying={m.run > 0} />
    </div>
  );
}

/** The flying copies: one planet per Organic conversation, and LL. Positioned per frame by Flight, not by React. */
function FlightLayer({ flying }: { flying: boolean }) {
  const layout = useOC(s => s.layout);
  const ids = useMemo(() => organicIds(), [layout]);
  const g = computeGeometry(layout, window.innerWidth, window.innerHeight);
  // Header copies at 56 like L1's header planet (drawn at 56, scaled by form), Dock copies at their slot size.
  const draft = useOC(s => s.newChatDraft);
  const sizeOf = (id: ConvId) => (id === draft || g.columns.some(c => c.id === id) ? 56 : Math.max(24, g.dockOrbs.find(o => o.id === id)?.d ?? 32));
  // The copy is drawn as its Organic self (same variant: same light from LL, same look), so the hand-off with the
  // header / Dock planet shows no change; satellites stay home (macOS: no badge, reminder or satellites in flight).
  const variantOf = (id: ConvId) => (g.columns.some(c => c.id === id) ? 'header' : 'dock') as 'header' | 'dock';
  return (
    <>
      <div className="oc-flight" aria-hidden>
        <div className="oc-fl-comp nm-vars" data-fl-comp><span className="oc-fl-comp-n" /><span className="oc-fl-comp-o oc-glass-bar" /><span className="oc-fl-comp-c" /><span className="oc-fl-comp-b" /></div>
        <div className="oc-fl-ll" data-fl-ll>
          <span className="oc-fl-ll-side" /><span className="oc-fl-ll-dock" /><span className="oc-fl-ll-t">LL</span>
          <span className="oc-fl-ll-badge" />
        </div>
        {ids.map(id => (
          <div key={id} className="oc-fl-tok" data-fl-tok={id} data-base={sizeOf(id)}>
            {id === draft ? <SeedOrb conv={id} size={sizeOf(id)} />
              : <Planet conv={id} size={sizeOf(id)} variant={variantOf(id)} satellites={false} />}
          </div>
        ))}
      </div>
      {/* Clicks during the flight land nowhere (the board's pg-flight-catch); the shortcut still turns it around. */}
      {flying && <div className="oc-flight-catch" />}
    </>
  );
}

const rectOf = (el: Element | null, origin: DOMRect): Rect | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height } : null;
};
const sq = (cx: number, cy: number, d: number): Rect => ({ x: cx - d / 2, y: cy - d / 2, w: d, h: d });
const PLANET_SEL = (id: string, scope = '') =>
  ['data-head-planet', 'data-dock-orb', 'data-oc-orb'].map(a => `${scope}[${a}="${cssId(id)}"]`).join(', ');
// Any other planet of the conversation that a lane draws in Organic (a stand-in such as L4's Tide planet, which rides
// its capsule while the Dock orb is taken over): hidden with the source, so one planet per conversation is seen (M15).
// Hiding only, never measured: the stand-ins sit on their part's live rect, which PLANET_SEL already reads.
const STANDIN_SEL = (id: string, scope = '') => `${scope}.oc-planet[data-conv="${cssId(id)}"]`;
const BAR_SEL = (id: string, scope = '') => ['data-bar', 'data-oc-bar'].map(a => `${scope}[${a}="${cssId(id)}"]`).join(', ');
// LL portals into the App-level #oc-overlays (a6940d2), outside both stage wrappers: matched window-wide.
const LL_SEL = '[data-oc-ll], #oc-overlays .oc-ll';
const LL_RECT_SEL = '[data-oc-ll], #oc-overlays .oc-ll-disc';
/** S3001-03: the action button wears no badge any more (board Flow: what needs the user shows on its island), so its
 *  copy shows none either and the hand-off matches. */
function llBadgeText(): string {
  return '';
}
/** L2's LL disc is 42 px, scaled to LL's size (LLButton P.llOpen); the copy is drawn the same way so its text and
 *  badge match L2's at the hand-off. */
const LL_BASE = 42;
/** Dock trips: the slot-side control point sits right above the slot (lead 0) and 60 px higher than the board's
 *  bow, so the planet comes down into (rises out of) its slot vertically and never crosses the end of the last bar
 *  (measured with runs/tools/paths.mjs at 1296 x 859 and 1920 x 1040: 7-13 px clear of the bar tops). */
const DOCK_LEAD = 0, DOCK_LIFT = 60;
/** How much taller than one line (48 px) the tallest Dock bar is: L1's --bar-h is the height it is growing to. */
function barRise(organic: HTMLElement): number {
  let rise = 0;
  for (const el of organic.querySelectorAll<HTMLElement>('[data-bar]')) {
    const h = parseFloat(el.style.getPropertyValue('--bar-h'));
    if (h > 48) rise = Math.max(rise, h - 48);
  }
  return rise;
}
const cssId = (id: string) => id.replace(/["\\]/g, '\\$&');

interface Tok { id: ConvId; plan: Plan; el: HTMLElement; base: number; liveSel: string; stagesNewChat: boolean }

class Flight {
  readonly forward: boolean;
  private clock = new Clock(0);
  private started = 0;
  private raf = 0;
  private toks: Tok[] = [];
  private hideEl: HTMLStyleElement;
  private hideCss = '';
  private L!: {
    organic: HTMLElement; normie: HTMLElement; side: HTMLElement | null; main: HTMLElement | null;
    content: HTMLElement | null; ll: HTMLElement | null; llSide: HTMLElement | null; llDock: HTMLElement | null;
    llText: HTMLElement | null; llBadge: HTMLElement | null;
  };
  private badgeText: string | null = null;
  private newChat: { draft: ConvId; displaced: ConvId | null; launch: Rect } | null = null;
  /** Extra Dock bow height for bars taller than one line (forward). */
  private lift = 0;
  /** Normie composer (going back it waits for the Dock planets to pass over it) and until when it waits (s). */
  private nComp: HTMLElement | null = null;
  private compHold = 0;
  /** Organic Dock bars going back, and how fast they fade (s). */
  private bars: HTMLElement[] = [];
  private barFade = 0.24;
  /** Header capsules waiting for their planet (flightDebug.capsuleWaits). */
  private caps = new Map<ConvId, { el: HTMLElement | null; shown: boolean }>();
  /** Composer glass going to Organic (macOS ModeFlight composerTrip): Normie composer -> the full column's Dock bar. */
  private comp: {
    el: HTMLElement; copy: HTMLElement; glass: HTMLElement | null; bar: HTMLElement | null;
    from: Rect; to: Rect; leave: number; id: ConvId;
  } | null = null;
  private avatar!: { from: Rect; to: Rect };

  constructor(private root: HTMLElement, forward: boolean, private onEnd: (end: Mode) => void) {
    this.forward = forward;
    this.hideEl = document.createElement('style');
    this.hideEl.dataset.ocFlight = 'hide';
    document.head.appendChild(this.hideEl);
  }

  /** Mode we land in if the clock runs out in its current direction. */
  get endMode(): Mode { return (this.forward === this.clock.rate > 0) ? 'organic' : 'normie'; }

  begin() {
    const root = this.root, o = root.getBoundingClientRect();
    const q = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);
    const organic = q('.oc-stage-organic')!, normie = q('.oc-stage-normie')!;
    this.L = {
      organic, normie,
      side: normie.querySelector('[data-normie-layer="side"]'),
      main: normie.querySelector('[data-normie-layer="main"]'),
      content: normie.querySelector('[data-normie-layer="content"]'),
      ll: q('[data-fl-ll]'), llSide: q('.oc-fl-ll-side'), llDock: q('.oc-fl-ll-dock'),
      llText: q('.oc-fl-ll-t'), llBadge: q('.oc-fl-ll-badge'),
    };
    this.badgeText = null;
    organic.style.visibility = normie.style.visibility = '';

    // Endpoints. Organic from the geometry (its views may still be settling on their first frame) unless it is the
    // source and already at rest; Normie rows from the DOM, measured before the sidebar is moved.
    const vw = window.innerWidth, vh = window.innerHeight;
    const g = computeGeometry(oc().layout, vw, vh);
    const ids = organicIds();
    const pending = this.forward && oc().newChatPendingArrival;
    const draft = oc().newChatDraft;
    const prior = pending ? computeGeometry(pending, vw, vh, oc().dockTide) : null;
    const displaced = pending && pending.full ? prior?.columns.find(c => c.id === pending.full) : undefined;
    this.newChat = pending && draft && g.columns.some(c => c.id === draft)
      ? { draft, displaced: displaced?.id ?? null, launch: sq(g.ll.cx, g.ll.cy, 34) } : null;
    const organicRect = (id: ConvId): Rect => {
      if (this.newChat && id === this.newChat.draft) return this.newChat.launch;
      if (this.newChat && displaced && id === displaced.id) return sq(displaced.orb.cx, displaced.orb.cy, displaced.orb.d);
      const live = this.forward ? null : rectOf(organic.querySelector(PLANET_SEL(id)), o);
      if (live) return live;
      const col = g.columns.find(c => c.id === id);
      if (col) return sq(col.orb.cx, col.orb.cy, col.orb.d);
      const d = g.dockOrbs.find(x => x.id === id);
      if (d) return sq(d.cx, d.cy, d.d);
      return sq(g.ll.cx, g.ll.cy, 16);
    };
    const avatarN = rectOf(normie.querySelector('[data-normie-avatar]'), o) ?? { x: N.avatarLeft, y: vh - N.avatarFromBottom, w: N.avatar, h: N.avatar };
    const llO = (!this.forward && rectOf(document.querySelector(LL_RECT_SEL), o)) || sq(g.ll.cx, g.ll.cy, g.ll.d);
    const list = rectOf(normie.querySelector('[data-normie-list]'), o);
    const rowRect = (id: ConvId): Rect => {
      // A New Chat draft has no row: its place is the New Chat page's seed orb.
      const page = rectOf(normie.querySelector(`[data-normie-empty="${cssId(id)}"] [data-seed-conv]`), o);
      if (page) return page;
      const r = rectOf(normie.querySelector(`[data-normie-planet="${cssId(id)}"]`), o);
      // A row inside a closed group leaves from (lands on) its group's chevron; no row at all: from LL.
      const grp = r ? null : normie.querySelector(`[data-normie-group~="${cssId(id)}"]`);
      const gr = grp ? rectOf(grp, o) : null;
      let rr = r ?? (gr ? { x: gr.x + 18, y: gr.y + gr.h / 2 - 8, w: 16, h: 16 } : { ...avatarN });
      if (list && (r || gr)) rr = { ...rr, y: Math.min(Math.max(rr.y, list.y), list.y + list.h - rr.h) }; // scrolled out
      return rr;
    };

    // Composer trip (forward only; macOS has none going back): leaves at 0.12 + 0.04 * slot, 0.30 s, radius 20 -> h/2.
    const carrier = q('[data-fl-comp]'), compEl = normie.querySelector<HTMLElement>('[data-normie-composer] .nm-comp');
    const full = oc().layout.full, slot = g.columns.findIndex(c => c.id === full);
    const compFrom = rectOf(compEl, o);
    if (this.forward && carrier && compEl && compFrom && full && slot >= 0) {
      const b = g.columns[slot].bar;
      const to = rectOf(organic.querySelector(BAR_SEL(full)), o) ?? { x: b.x, y: b.y, w: b.w, h: b.h };
      // The copy is the composer as it is (text, controls), keeping its own width, clipped by the travelling shape
      // and faded out before the shape leaves (ARCHITECTURE rule 4; board gtx 'c': 0.1 s).
      const copy = compEl.cloneNode(true) as HTMLElement;
      copy.setAttribute('aria-hidden', 'true');
      copy.style.cssText = `position:absolute;left:0;top:0;width:${compFrom.w}px;height:${compFrom.h}px;background:transparent;box-shadow:none;`;
      const srcTa = compEl.querySelector('textarea'), copyTa = copy.querySelector('textarea');
      if (srcTa && copyTa) { copyTa.value = srcTa.value; copyTa.tabIndex = -1; copyTa.readOnly = true; copyTa.scrollTop = srcTa.scrollTop; }
      const holder = carrier.querySelector<HTMLElement>('.oc-fl-comp-c'), glassO = carrier.querySelector<HTMLElement>('.oc-fl-comp-o');
      holder?.replaceChildren(copy);
      // The bar's own words and controls ride in the travelling shape and fade in with its glass, so the bar never
      // shows as an empty glass strip first (L1 W05: content and container in step; director 11-27 run s3-modes-b2).
      // A copy of L1's full form at the bar's size, on the shape's bottom edge like the bar's own controls.
      const bar = carrier.querySelector<HTMLElement>('.oc-fl-comp-b');
      const barRoot = organic.querySelector<HTMLElement>(BAR_SEL(full));
      if (bar) {
        bar.replaceChildren();
        bar.style.width = `${to.w}px`;
        bar.style.height = `${to.h}px`;
        bar.style.opacity = '0';
        const parts = barRoot ? [...barRoot.querySelectorAll<HTMLElement>('.oc-bar-full, .oc-send-shared')] : [];
        for (const part of parts) {
          const clone = part.cloneNode(true) as HTMLElement;
          clone.setAttribute('aria-hidden', 'true');
          // Presence fades L1 writes on its first frames are not the rest look the copy stands for.
          for (const el of [clone, ...clone.querySelectorAll<HTMLElement>('*')]) {
            el.style.opacity = ''; el.style.filter = ''; el.style.visibility = '';
          }
          const ta = part.querySelector('textarea'), cta = clone.querySelector('textarea');
          if (ta && cta) { cta.value = ta.value; cta.tabIndex = -1; cta.readOnly = true; }
          for (const b of clone.querySelectorAll<HTMLElement>('button, textarea')) b.tabIndex = -1;
          bar.appendChild(clone);
        }
      }
      this.comp = { el: carrier, copy, glass: glassO, bar, from: compFrom, to, leave: 0.12 + 0.04 * Math.min(slot, 4), id: full };
    }

    // Bars grown by a long draft stand taller than the geometry's row: bow higher by that much (forward). Read again
    // on the first frames (apply): L1 sets a bar's height a render after mounting it (audit M49, three-line draft).
    const barLift = this.forward ? barRise(organic) : 0;
    this.lift = barLift;

    const ends = ids.map(id => ({ id, row: rowRect(id), real: organicRect(id) }));
    const order = [...ends].sort((a, b) => a.real.x - b.real.x || a.real.y - b.real.y).map(e => e.id);
    this.avatar = this.forward ? { from: avatarN, to: llO } : { from: llO, to: avatarN };
    const lastRank = Math.max(0, ids.length - 1);
    // LL's ring must not reach over the first Dock bar (Auto / Split: the bars start right of LL; Focused: LL sits in
    // the capsule, nothing to keep clear). 12 = the largest planet's radius on the ring (20 x 1.18 / 2, rounded up).
    const firstBar = Math.min(...g.columns.map(c => c.bar.x));
    const ringRight = this.forward && firstBar > g.ll.cx ? Math.max(16, Math.min(36, firstBar - 2 - 12 - g.ll.cx)) : undefined;
    this.toks = ends.map(e => {
      const stagesNewChat = e.id === this.newChat?.draft || e.id === this.newChat?.displaced;
      const plan = new Plan({ forward: this.forward, row: e.row, real: e.real, rank: order.indexOf(e.id), lastRank,
        avatarFrom: this.avatar.from, avatarTo: this.avatar.to, dock: !stagesNewChat && !g.columns.some(c => c.id === e.id),
        dockLead: DOCK_LEAD, dockLift: DOCK_LIFT, dockRise: barLift, ringRight });
      const el = q(`[data-fl-tok="${cssId(e.id)}"]`)!;
      return { id: e.id, plan, el, base: Number(el?.dataset.base) || 32,
        liveSel: PLANET_SEL(e.id), stagesNewChat };
    }).filter(t => !!t.el);
    // Going back, Dock planets cross the bottom of the window where Normie's composer fades in: it waits until the last
    // of them has passed over it (director 11-27, M49 class: no planet slides over input glass), then fades in 0.15 s.
    this.nComp = normie.querySelector<HTMLElement>('[data-normie-composer]');
    this.compHold = 0;
    const nr = !this.forward ? rectOf(this.nComp?.querySelector('.nm-comp') ?? null, o) : null;
    if (nr) {
      for (const k of this.toks) {
        if (!k.plan.dock) continue;
        for (let t = k.plan.departure; t < k.plan.exit; t += 1 / 240) {
          const r = k.plan.pose(t).rect;
          if (r.x < nr.x + nr.w + 6 && r.x + r.w > nr.x - 6 && r.y < nr.y + nr.h + 6 && r.y + r.h > nr.y - 6) this.compHold = Math.max(this.compHold, t);
        }
      }
    }

    // ... and the Organic Dock bars they leave over are gone before the first of them reaches one (they would
    // otherwise still be half visible under the first planet out: the Organic layer fades over 0.24 s).
    this.bars = [];
    this.barFade = 0.24;
    if (!this.forward) {
      const bars = [...organic.querySelectorAll<HTMLElement>('[data-bar], [data-oc-bar]')];
      const rects = bars.map(b => rectOf(b.querySelector('.oc-bar-shape') ?? b, o)).filter((r): r is Rect => !!r);
      let first = Infinity;
      for (const k of this.toks) {
        if (!k.plan.dock) continue;
        for (let t = k.plan.departure; t < k.plan.exit && t < first; t += 1 / 240) {
          const r = k.plan.pose(t).rect;
          if (rects.some(b => r.x < b.x + b.w + 4 && r.x + r.w > b.x - 4 && r.y < b.y + b.h + 4 && r.y + r.h > b.y - 4)) first = t;
        }
      }
      this.bars = bars;
      this.barFade = Math.min(0.24, Math.max(0.05, first - 0.01));
    }

    this.caps.clear();
    if (this.forward && flightDebug.capsuleWaits) {
      for (const c of g.columns) this.caps.set(c.id, { el: organic.querySelector<HTMLElement>(`[data-head-cap="${cssId(c.id)}"]`), shown: false });
    }
    const duration = this.toks.length ? this.toks[0].plan.duration : 0.9;
    this.clock = new Clock(duration);
    this.started = performance.now();
    flightDebug.last = { forward: this.forward, startedAt: this.started, frames: [],
      composerHold: +this.compHold.toFixed(3), barFade: +this.barFade.toFixed(3) };
    this.lastFrame = this.started;

    this.apply(0);
    this.raf = requestAnimationFrame(this.tick);
  }

  retarget(mode: Mode) {
    if (mode === this.endMode) return;
    const now = performance.now();
    this.clock.reverse(this.elapsed(now));
    this.started = now;
  }

  cancel() {
    cancelAnimationFrame(this.raf);
    this.hideEl.remove();
  }

  private elapsed(now: number) { return ((now - this.started) / 1000) * flightDebug.speed; }

  private lastFrame = 0;
  private tick = (now: number) => {
    flightDebug.last?.frames.push(Math.round((now - this.lastFrame) * 10) / 10);
    this.lastFrame = now;
    const e = this.elapsed(now);
    if (this.clock.done(e)) { this.finish(); return; }
    this.apply(this.clock.time(e));
    this.raf = requestAnimationFrame(this.tick);
  };

  /** Sidebar offset at t (board: forward starts at 0.14 s over 0.46 s, back over 0.42 s, both bezier(.3,0,.15,1)). */
  private sideX(t: number) {
    const k = this.forward ? bezier(0.3, 0, 0.15, 1, (t - 0.14) / 0.46) : bezier(0.3, 0, 0.15, 1, t / 0.42);
    return -N.sideTravel * (this.forward ? k : 1 - k);
  }

  private apply(t: number) {
    const L = this.L, fwd = this.forward, rest = t <= 0, T = this.clock.duration, done = t >= T;
    if (fwd && t < 0.6) {
      // Dock planets leave the ring at 0.9 s or later: until then their bow can still be raised for taller bars.
      const rise = barRise(L.organic);
      if (rise > this.lift + 0.5) {
        this.lift = rise;
        for (const k of this.toks) k.plan.dockRise = rise;
      }
    }

    // Cross-fades (board Main.dc.html apply() / input3(): one blur layer, fade and a slight scale).
    const fb = (el: HTMLElement | null, k: number, radius: number, s0: number) => {
      if (!el) return;
      el.style.opacity = String(k);
      el.style.filter = k >= 1 || k <= 0 || !flightDebug.blur ? '' : `blur(${((1 - k) * radius).toFixed(2)}px)`;
      el.style.transform = k >= 1 ? '' : `scale(${(s0 + (1 - s0) * k).toFixed(4)})`;
    };
    if (L.side) L.side.style.transform = `translateX(${this.sideX(t).toFixed(1)}px)`;
    const fade = smooth(t / 0.22);
    if (L.main) L.main.style.opacity = String(fwd ? 1 - fade : fade);
    fb(L.content, fwd ? 1 - smooth(t / 0.24) : smooth((t - 0.06) / 0.3), 10, 1.03);
    fb(L.organic, fwd ? smooth((t - 0.1) / 0.3) : 1 - smooth(t / 0.24), 12, 0.97);
    if (!fwd) for (const b of this.bars) b.style.opacity = String(1 - smooth(t / this.barFade));
    if (!fwd && this.nComp && this.compHold > 0) {
      const k = smooth((t - this.compHold) / 0.15);
      this.nComp.style.opacity = k >= 1 ? '' : String(k);
    }

    // Live destinations for the last 140 ms (read everything before writing anything).
    const live = new Map<ConvId, Rect>();
    if (fwd && !rest) {
      const o = this.root.getBoundingClientRect();
      for (const k of this.toks) {
        const remaining = k.plan.arrival - t;
        if (!k.stagesNewChat && remaining >= 0 && remaining < 0.14) {
          const r = rectOf(L.organic.querySelector(k.liveSel), o);
          if (r) live.set(k.id, r);
        }
      }
    }

    const hide: string[] = [];
    if (this.newChat) {
      const id = cssId(this.newChat.draft);
      hide.push(`.oc-stage-organic [data-head-cap="${id}"]`, `.oc-stage-organic [data-col="${id}"]`,
        `.oc-stage-organic [data-draft="${id}"]`);
    }
    for (const k of this.toks) {
      // Rows keep their rest position while the sidebar slides (board Main.dc.html: tokens wait where their row was).
      const pose = rest ? null : k.plan.pose(t);
      const id = cssId(k.id);
      // Sources and destinations. Forward: the row hides when its copy appears (t > 0), the Organic planet shows
      // when its copy lands. Back: the Organic planet hides when its copy appears, the row shows when it lands.
      const rowShown = fwd ? rest : !!pose?.landed;
      const realShown = fwd ? !!pose?.landed && !k.stagesNewChat : rest;
      if (!rowShown) {
        hide.push(`.oc-stage-normie [data-normie-planet="${id}"]`, `.oc-stage-normie [data-normie-empty="${id}"] [data-seed-conv]`);
      }
      if (!realShown) hide.push(PLANET_SEL(k.id, '.oc-stage-organic '), STANDIN_SEL(k.id, '.oc-stage-organic '));
      const cap = this.caps.get(k.id);
      if (cap) {
        // Option (director to choose; macOS shows the capsule with its column): the capsule waits for its planet,
        // then grows out from under it (opacity + individual scale/translate, composing with L1's transform).
        if (!realShown) hide.push(`.oc-stage-organic [data-head-cap="${id}"]`);
        else if (!cap.shown && cap.el) {
          const box = cap.el.parentElement?.classList.contains('oc-head-capbox') ? cap.el.parentElement : null;
          const t = { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'backwards' as const };
          (box ?? cap.el).animate([{ scale: '0.55', translate: '0 -16px' }, { scale: '1', translate: '0 0' }], t);
          for (const el of [cap.el, cap.el.nextElementSibling as HTMLElement | null]) {
            if (el && (el === cap.el || el.classList.contains('oc-head-capshadow'))) el.animate([{ opacity: 0 }, { opacity: 1 }], t);
          }
        }
        cap.shown = realShown;
      }
      if (!pose || (!pose.visible && !k.stagesNewChat)) { k.el.style.visibility = 'hidden'; continue; }
      let r = pose.rect;
      const lr = live.get(k.id);
      if (lr) {
        const w = 1 - smooth((k.plan.arrival - t) / 0.14), b = k.plan.real;
        r = { x: r.x + (lr.x - b.x) * w, y: r.y + (lr.y - b.y) * w, w: r.w + (lr.w - b.w) * w, h: r.h + (lr.h - b.h) * w };
      }
      k.el.style.visibility = 'visible';
      k.el.style.zIndex = String(k.stagesNewChat && pose.landed && k.id === this.newChat?.draft ? 7 : pose.depth);
      k.el.style.transform = `translate(${r.x.toFixed(2)}px,${r.y.toFixed(2)}px) scale(${(r.w / k.base).toFixed(4)})`;
    }

    // LL: one flying copy from start to end, so planets can pass behind it (D 0.2); both real ones hidden meanwhile.
    const llMoving = !rest && !done;
    if (!(fwd ? done : rest)) hide.push(LL_SEL);
    // Everything else in the App-level overlay root (Dock tip, Peek, menus) does not fade with Organic: hidden in flight.
    if (llMoving) hide.push('#oc-overlays > *');
    if (!(fwd ? rest : done)) hide.push('.oc-stage-normie [data-normie-avatar]');
    if (L.ll) {
      if (!llMoving) { L.ll.style.visibility = 'hidden'; }
      else {
        const a = avatarAt(t, fwd, this.avatar.from, this.avatar.to);
        const span = this.avatar.to.w - this.avatar.from.w;
        const p = span ? Math.min(1, Math.max(0, (a.w - this.avatar.from.w) / span)) : 1;
        const glass = fwd ? p : 1 - p; // 0 = sidebar avatar look, 1 = Dock LL look (macOS AvatarFlight glassness)
        L.ll.style.visibility = 'visible';
        // macOS AvatarFlight: text size x (0.40 - 0.08 g); ends at L2's disc text (14 px on 42 = 0.333).
        if (L.llText) L.llText.style.fontSize = `${(LL_BASE * (0.40 - 0.067 * glass)).toFixed(2)}px`;
        L.ll.style.transform = `translate(${a.x.toFixed(2)}px,${a.y.toFixed(2)}px) scale(${(a.w / LL_BASE).toFixed(4)})`;
        if (L.llSide) L.llSide.style.opacity = String(1 - glass);
        if (L.llDock) L.llDock.style.opacity = String(glass);
        if (L.llBadge) {
          // LL's attention badge rides on the copy, fading with the Dock look (it never pops in one frame). Counted the
          // way L2's LLButton counts it (Organic members whose attention is red or yellow), every frame, so it matches
          // the real LL at the hand-off even if the mock engine changes it mid-flight.
          const text = llBadgeText();
          if (text !== this.badgeText) {
            this.badgeText = text;
            L.llBadge.textContent = text;
            L.llBadge.style.display = text ? '' : 'none';
          }
          L.llBadge.style.opacity = String(glass);
        }
      }
    }

    // Composer glass: the Normie composer hides when its copy appears; the full bar shows when the glass reaches it.
    const c = this.comp;
    if (c) {
      const reveal = c.leave + 0.30;
      const on = !rest && t < reveal;
      if (!rest) hide.push('.oc-stage-normie [data-normie-composer]');
      if (t < reveal) hide.push(BAR_SEL(c.id, '.oc-stage-organic '));
      if (!on) c.el.style.visibility = 'hidden';
      else {
        const e = bezier(0.22, 0.80, 0.25, 1, (t - c.leave) / 0.30), f = c.from, to = c.to;
        const x = f.x + (to.x - f.x) * e, y = f.y + (to.y - f.y) * e, w = f.w + (to.w - f.w) * e, h = f.h + (to.h - f.h) * e;
        c.el.style.visibility = 'visible';
        c.el.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)`;
        c.el.style.width = `${w.toFixed(2)}px`;
        c.el.style.height = `${h.toFixed(2)}px`;
        c.el.style.borderRadius = `${(20 + (to.h / 2 - 20) * e).toFixed(2)}px`;
        // Words cross over, never an empty shape: the Normie composer's fade out as the shape starts to move
        // (leave - 0.04 .. leave + 0.08), the bar's fade in with the bar's glass (leave .. leave + 0.16).
        c.copy.style.opacity = String(1 - smooth((t - c.leave + 0.04) / 0.12));
        // Material: the Normie composer's at the start, the Dock bar's glass (L1 .oc-glass-bar) on arrival (U32).
        if (c.glass) c.glass.style.opacity = String(e);
        // On arrival the real bar takes over with the same pixels.
        if (c.bar) c.bar.style.opacity = String(smooth((t - c.leave) / 0.16));
      }
    }

    // Opacity as well as visibility: a child that sets its own `visibility: visible` (L2's LL text and rim do)
    // escapes a hidden parent, but never a transparent one. !important also beats the lanes' inline per-frame styles.
    const css = hide.length ? `${hide.join(',\n')} { visibility: hidden !important; opacity: 0 !important; }` : '';
    if (css !== this.hideCss) { this.hideCss = css; this.hideEl.textContent = css; }
  }

  /** Reset in the air: stop now, leave nothing behind (no copy shown, no source or destination hidden). */
  abort() {
    cancelAnimationFrame(this.raf);
    this.clearStyles();
    this.hideEl.remove();
    if (flightDebug.last) { flightDebug.last.endedAt = performance.now(); flightDebug.last.end = oc().mode; }
  }

  private clearStyles() {
    const L = this.L;
    if (!L) return;
    for (const el of [L.side, L.main, L.content, L.organic]) {
      if (!el) continue;
      el.style.opacity = ''; el.style.filter = ''; el.style.transform = '';
    }
    L.organic.style.visibility = ''; L.normie.style.visibility = '';
    if (this.nComp) this.nComp.style.opacity = '';
    for (const b of this.bars) b.style.opacity = '';
    for (const k of this.toks) k.el.style.visibility = 'hidden';
    if (L.ll) L.ll.style.visibility = 'hidden';
    if (this.comp) this.comp.el.style.visibility = 'hidden';
  }

  private finish() {
    const end = this.endMode;
    const L = this.L;
    // Land: draw the end state, keep the source mode's wrapper invisible until React unmounts it, clear the rest.
    this.apply(end === (this.forward ? 'organic' : 'normie') ? this.clock.duration : 0);
    const source = end === 'organic' ? L.normie : L.organic;
    source.style.visibility = 'hidden';
    for (const el of [L.side, L.main, L.content, L.organic]) {
      if (!el) continue;
      el.style.opacity = ''; el.style.filter = ''; el.style.transform = '';
    }
    for (const k of this.toks) k.el.style.visibility = 'hidden';
    if (L.ll) L.ll.style.visibility = 'hidden';
    if (this.comp) this.comp.el.style.visibility = 'hidden';
    if (this.nComp) this.nComp.style.opacity = '';
    for (const b of this.bars) b.style.opacity = '';
    if (end === 'organic' && this.newChat && oc().newChatDraft === this.newChat.draft) {
      const { draft, displaced, launch } = this.newChat;
      const from = this.toks.find(k => k.id === displaced)?.el.querySelector<HTMLElement>('.oc-orb') ?? null;
      flyNewChatAfterModeSwitch(draft, displaced, from, { x: launch.x + launch.w / 2, y: launch.y + launch.h / 2, d: launch.w });
      oc().arriveNewChatInOrganic();
      focusComposer(draft);
    }
    this.hideEl.remove();
    if (flightDebug.last) { flightDebug.last.endedAt = performance.now(); flightDebug.last.end = end; }
    this.sourceEl = source;
    this.onEnd(end);
  }

  private sourceEl: HTMLElement | null = null;
  /** After the source view has been unmounted: its (now empty) wrapper may be visible again. */
  releaseSource() { if (this.sourceEl) this.sourceEl.style.visibility = ''; }
}
