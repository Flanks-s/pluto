// W14 Constellation: a conversation's own sub-agents leave its orbit and spread round its planet, each a small glass
// planet with a plate (name, what it is doing) on a hairline back to the parent. When one needs you (an approval,
// a failure) a little glass hand holds its plate from behind and waves it (user 11-03: the ones flying out are the
// conversation's own sub-agents; the hand is a small glass hand holding the sign from behind).
// Board IslandConstellation03 (numbers in N, AG, W below are its constants; positions relative to the parent's centre).
// Full column: every running sub-agent is out (up to four places). Dock: a sub-agent comes out only to ask.
// Column changes read the column's live springs. Arrivals trace the board's curve and grow a plate at the end.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { cubicBezier } from 'motion';
import { useOC } from '../store';
import type { ConvId, SubAgent } from '../store/types';
import { columnMotion, liveColumn, useColumnViews } from '../organic/layout/columnMotion';
import { headAlpha, headScale } from '../organic/layout/fades';
import { AUTO_SPRING } from '../organic/layout/geometry';
import { smoothstep } from '../organic/layout/spring';
import { dropSmear, smearOf } from '../organic/motion/smear';
import { dockLive, dockYield, subscribeDockYield, useOverlayRoot, type DockYield } from '../organic/dock/overlay';
import { Motion, now, spring } from '../organic/dock/motion';
import { rowChangeAt } from '../organic/dock/rowClock';
import { BodyCanvas } from './BodyCanvas';
import { setOut } from './constellationState';
import { register } from '../debug/api';
import { useBrowserColumn } from '../organic/dock/browser';
import { useTakenOver } from '../organic/drag/takeover';
import { activityCount, activityOf, useActivity, type ActivityTask } from '../organic/notify/activity';
import './constellation.css';
import { t as tNow, tr, useLang, useT, type Msg, type T } from '../i18n';

type V = [number, number];
/** pl: the plate [left, top, width]; ex: expanded [left, width] (IslandConstellation03 AG `ex`). */
interface Place { b: V; c: V; pl: [number, number, number]; ex: V; gp: V; grow: 'up' | 'down' }

/** Header places round a 56 pt planet: IslandConstellation03 AG[0..4] minus the planet centre (311.5, 80). */
const HEADER: Place[] = [
  { b: [-155.5, 12], c: [-71.5, 24], pl: [-235.5, -43, 160], ex: [-235.5, 200], gp: [-155.5, -7], grow: 'up' },
  { b: [164.5, 5], c: [80.5, -36], pl: [84.5, -50, 160], ex: [53.5, 200], gp: [164.5, -14], grow: 'up' },
  { b: [112.5, 46], c: [108.5, -10], pl: [131.5, 28, 122], ex: [131.5, 122], gp: [131.5, 46], grow: 'down' },
  { b: [-110.5, 48], c: [-89.5, -10], pl: [-253.5, 30, 124], ex: [-253.5, 124], gp: [-129.5, 48], grow: 'down' },
];
/** Places in use. The board's lower two (beside the island's row) collide with the header island when its Pulse
 *  expands (L4) and would need the board's island "room" logic; until then two places, extra sub-agents orbit. */
const HEADER_PLACES = 2;
/** Dock: AG[5] minus the Dock planet's centre (1122, 764). */
const DOCK: Place = { b: [0, -42], c: [-42, 8], pl: [-80, -97, 160], ex: [-100, 200], gp: [0, -61], grow: 'up' };

/** IslandConstellation03 N: flight out .66 s, home .54 s, ball 24, plate 36 tall (+30 for its buttons),
 *  done holds before it goes home, hover in/out. */
const N = {
  flyOut: 0.66, flyBack: 0.54, ball: 24, plH: 36, actH: 30, doneHold: 2.5, hoverOut: 0.14, sat: 12,
  sparkGrow: 3, ballAt: 0.78, bud: 14, plateAt: 0.08, handAt: 0.45,
  ballIn: spring(0.34, 0.62), plateOut: spring(0.40, 0.78), plateSpread: spring(0.38, 0.74),
  /** R08 (WM13): hover expands after hoverIn and collapses hoverOut after leaving; a quiet plate shows its last lines
   *  (expH, lineH 14, opacity .6 / .4 above the current one); an answer stays on the plate for statusHold. */
  hoverIn: 0.12, expH: 28, lineH: 14, statusHold: 2.6,
};

/** Answers given on a plate (Allow / Deny / Retry): the plate says so in place for statusHold (board act()), and a
 *  Dock plate stays out that long before it goes home. Keyed by sub-agent id. */
/** `line`: an English msgid (Allowed, Denied, Retrying), drawn translated. */
const answered = new Map<string, { conv: ConvId; line: Msg; at: number }>();
const answerOf = (id: string, now = performance.now()) => {
  const a = answered.get(id);
  return a && now - a.at < N.statusHold * 1000 ? a : null;
};
let answersVer = 0;
const answersWatch = new Set<() => void>();
const bumpAnswers = () => { answersVer++; for (const f of [...answersWatch]) f(); };
function answer(id: string, conv: ConvId, line: Msg) {
  answered.set(id, { conv, line, at: performance.now() });
  bumpAnswers();
  window.setTimeout(() => { if (!answerOf(id)) { answered.delete(id); bumpAnswers(); } }, N.statusHold * 1000 + 30);
}
const subscribeAnswers = (f: () => void) => { answersWatch.add(f); return () => { answersWatch.delete(f); }; };
/** The wave (W): first .7 s, a burst of damped swings (T .9 s, tau 1 s, attack .2 s) for 2.7 s, every 6 s, every
 *  12 s after five; the plate's far corner moves at most 9.2 pt; each burst lifts the plate 1.5 pt. */
const W = { first: 0.7, T: 0.9, tau: 1, attack: 0.2, burst: 2.7, every: 6, everyLate: 12, lateAfter: 5, corner: 9.2, ampMaxDeg: 9.2, lift: 1.5 };

// Driver / debug-panel injections (the mock engine has no sub-agent approval or failure event, CANDIDATES L2-12):
// window.__oc.actions.subAgentNeedsApproval(convId?) and subAgentFailed(convId?). Without an id: the full column.
// A running sub-agent of that conversation starts asking (run 'waiting') or fails; if none runs, one is added.
// Returns the sub-agent's id, or false. Never throws (wrapped here and by register()).
function injectSubAgent(run: 'waiting' | 'failed', convId: unknown): string | false {
  try {
    const s = useOC.getState();
    const id = typeof convId === 'string' && s.conversations[convId] ? convId : (s.layout.full ?? s.layout.columns[0]);
    const c = id ? s.conversations[id] : undefined;
    if (!id || !c) return false;
    const agents = c.subAgents.slice();
    let i = agents.findIndex(a => a.run === 'running');
    if (i < 0) {
      agents.push({ id: `${id}-s${Date.now().toString(36)}`, title: run === 'waiting' ? 'Snapshot runner' : 'Benchmark runner', run });
      i = agents.length - 1;
    } else agents[i] = { ...agents[i], run };
    s.patchConversation(id, { subAgents: agents });
    return agents[i].id;
  } catch (err) {
    console.warn('[constellation] inject failed', err);
    return false;
  }
}
register('subAgentNeedsApproval', id => injectSubAgent('waiting', id));
register('subAgentFailed', id => injectSubAgent('failed', id));

let waveCss = false;
function installWaveKeyframes() {
  if (waveCss || typeof document === 'undefined') return;
  waveCss = true;
  const frames = (period: number) => {
    const out: string[] = [];
    const n = 48;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * W.burst;
      const ease = Math.min(1, t / W.attack), e = ease * ease * (3 - 2 * ease);
      const a = e * Math.exp(-t / W.tau) * Math.sin((2 * Math.PI * t) / W.T);
      const lift = Math.sin(Math.PI * Math.min(1, t / W.burst));
      out.push(`${((t / period) * 100).toFixed(3)}% { transform: translateY(calc(var(--wl) * ${(-lift).toFixed(4)})) rotate(calc(var(--wa) * ${a.toFixed(4)})); }`);
    }
    out.push('100% { transform: none; }');
    return out.join('\n');
  };
  const st = document.createElement('style');
  st.textContent = `@keyframes oc-cn-wave6 {\n${frames(W.every)}\n}\n@keyframes oc-cn-wave12 {\n${frames(W.everyLate)}\n}`;
  document.head.appendChild(st);
}

const runOf = (a: SubAgent) => a.run;
/** A running sub-agent's line: what it is doing now, the last line of its brief (W17 `lines`), in macOS's words and
 *  rule (TranscriptPresentation.activityPhrase): one line, at most 60 characters, and with nothing yet "Working…".
 *  The plate's own ellipsis shortens it further to its width (L2-11). */
export function doingOf(a: SubAgent, t: T = tNow): string {
  const last = a.lines?.length ? a.lines[a.lines.length - 1] : '';
  const line = (last.split('\n')[0] ?? '').replace(/\s+/g, ' ').trim();
  if (!line) return t('Working…');
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}
const isOutRun = (r: string) => r === 'running' || r === 'waiting' || r === 'failed';
const alertOf = (a: SubAgent): 'ask' | 'fail' | null => (a.run === 'waiting' ? 'ask' : a.run === 'failed' ? 'fail' : null);

/** Every Constellation: the full column's, and a Dock planet's while one of its sub-agents asks. */
// S0102-10 (W6-17): memo (no props): its parent's renders (a Dock frame, a notice scene) no longer render it.
export const Constellations = memo(function Constellations() {
  const root = useOverlayRoot();
  const columns = useColumnViews();
  const full = useOC(s => s.layout.full);
  const dockAsks = useOC(s => s.layout.dock
    .filter(id => (s.conversations[id]?.subAgents ?? []).some(a => alertOf(a))).join(','));
  // A Dock plate that was just answered stays out to say so (R08), so its host stays too.
  const ansV = useSyncExternalStore(subscribeAnswers, () => answersVer);
  const dockIds = useOC(s => s.layout.dock.join(','));
  // A Dock plate gives way (fades out where it stands, fades back after): while something is carried, while the trash,
  // its sink or its first-time tip is out (they rise there; dragging is already false after a drop into the trash,
  // C-L4-5), and where a raised Tide card stands (L2-10).
  const dragging = useOC(s => s.dragging);
  const yieldTo = useSyncExternalStore(subscribeDockYield, dockYield);
  const browserCol = useBrowserColumn();
  const [dockHosts, setDockHosts] = useState<{ conv: ConvId; active: boolean }[]>([]);
  useEffect(() => { installWaveKeyframes(); }, []);
  useEffect(() => {
    const dock = new Set(dockAsks ? dockAsks.split(',') : []), inDock = new Set(dockIds.split(','));
    for (const [id, a] of answered) if (answerOf(id) && inDock.has(a.conv)) dock.add(a.conv);
    setDockHosts(prev => {
      const next = prev.map(h => ({ ...h, active: dock.has(h.conv) }));
      for (const conv of dock) if (!prev.some(h => h.conv === conv)) next.push({ conv, active: true });
      return next;
    });
  }, [dockAsks, ansV, dockIds]);
  const gone = (conv: ConvId) => setDockHosts(prev => prev.filter(h => h.conv !== conv || h.active));
  if (!root) return null;
  return createPortal(
    <>
      {columns.filter(v => !v.pane).map(v => (
        <Host key={`header:${v.id}`} conv={v.id} kind="header" active={!browserCol || v.id !== full}
          yieldTo={null} />
      ))}
      {dockHosts.map(h => (
        <Host key={`dock:${h.conv}`} conv={h.conv} kind="dock" active={h.active}
          onEmpty={() => gone(h.conv)} yieldTo={{ all: dragging || yieldTo.trashOut, card: yieldTo.tideRaised }} />
      ))}
    </>,
    root);
});

interface Shown { id: string; place: number; launch: boolean; leaving: boolean }
interface HeaderFrame { x: number; y: number; scale: number; amount: number }
type HeaderFollower = (frame: HeaderFrame) => void;
const unit = (n: number) => Math.min(1, Math.max(0, n));

/** The Dock place's footprint round its planet (plate, ball and hand), for what it gives way to. */
const DOCK_BOX = { x0: DOCK.pl[0], x1: DOCK.pl[0] + DOCK.pl[2], y0: DOCK.pl[1], y1: DOCK.b[1] + N.ball / 2 };
function dockYields(conv: ConvId, y: { all: boolean; card: DockYield['tideRaised'] } | null): boolean {
  if (!y) return false;
  if (y.all) return true;
  const o = dockLive.orbs.get(conv), c = y.card;
  if (!o || !c) return false;
  return c.x < o.cx + DOCK_BOX.x1 && c.x + c.w > o.cx + DOCK_BOX.x0
    && c.y < o.cy + DOCK_BOX.y1 && c.y + c.h > o.cy + DOCK_BOX.y0;
}

const TASK = 'task:';
/** A task plate's line, in the language of `tx` (the plate's render; default: the language now). */
function taskLine(task: ActivityTask, tx: T = tNow) {
  if (task.state === 'failed') return tx('Failed');
  if (task.state !== 'running') return task.kind === 'smart-summary' ? tx('Ready') : tx('status|Done');
  const { at, total } = activityCount(task);
  return tx('{n} of {total}', { n: at, total });
}
function useTaskAgents(conv: ConvId, kind: 'header' | 'dock') {
  const tasks = useActivity(s => s.tasks[conv]);
  const lang = useLang(); // the plates' titles and lines are words in the language now
  const plated = useRef(new Set<string>());
  const seen = useRef(new Map<string, ActivityTask>());
  return useMemo(() => {
    if (kind !== 'header' || !tasks) return { agents: [] as SubAgent[], byAgent: seen.current };
    const lead = activityOf(conv, { [conv]: tasks });
    const agents: SubAgent[] = [];
    for (const t of tasks) {
      if (plated.current.has(t.id)) seen.current.set(TASK + t.id, t);
      // The live activity's own task is in the capsule; a plate whose task became it (the earlier one ended) goes home.
      if (t.id === lead?.id) continue;
      if (t.state !== 'running' && !plated.current.has(t.id)) continue;
      plated.current.add(t.id);
      seen.current.set(TASK + t.id, t);
      agents.push({ id: TASK + t.id, title: tr(t.label), run: t.state === 'running' ? 'running' : 'done', lines: [taskLine(t)] });
    }
    return { agents, byAgent: seen.current };
  }, [conv, kind, tasks, lang]); // eslint-disable-line react-hooks/exhaustive-deps
}

// S0102-10 (W6-17): memo: a header Host's props stay the same when another column's view changes.
const Host = memo(function Host({ conv, kind, active, onEmpty, yieldTo }: {
  conv: ConvId; kind: 'header' | 'dock'; active: boolean; onEmpty?: () => void;
  yieldTo: { all: boolean; card: DockYield['tideRaised'] } | null;
}) {
  const subAgents = useOC(s => s.conversations[conv]?.subAgents);
  const taskAgents = useTaskAgents(conv, kind);
  const agents = useMemo(() => subAgents || taskAgents.agents.length ? [...(subAgents ?? []), ...taskAgents.agents] : undefined,
    [subAgents, taskAgents]);
  const ref = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const header = useRef({ frame: null as HeaderFrame | null, followers: new Set<HeaderFollower>() });
  const doneAt = useRef(new Map<string, number>());
  const [tick, setTick] = useState(0);
  const [shown, setShown] = useState<Shown[]>([]);

  // Who should be out now. A shown agent that finishes keeps its plate (with its check) for doneHold first.
  const shownIds = useRef(new Set<string>());
  const wanted = useMemo(() => {
    if (!active || !agents) return [] as string[];
    const now = performance.now();
    const exposed = kind === 'dock' || !!header.current.frame?.amount;
    for (const a of agents) {
      if (a.run === 'done' && exposed && shownIds.current.has(a.id) && !doneAt.current.has(a.id)) doneAt.current.set(a.id, now);
      else if (a.run !== 'done') doneAt.current.delete(a.id);
    }
    const list = agents.filter(a => {
      if (kind === 'dock') return !!alertOf(a) || !!answerOf(a.id, now);
      if (isOutRun(runOf(a))) return true;
      const t = doneAt.current.get(a.id);
      return a.run === 'done' && t != null && now - t < N.doneHold * 1000;
    });
    return list.slice(0, kind === 'dock' ? 1 : HEADER_PLACES).map(a => a.id);
    // tick re-evaluates done holds.
  }, [agents, active, kind, tick]);

  shownIds.current = new Set(shown.filter(s => !s.leaving).map(s => s.id));
  // When a done hold runs out, look again (it then goes home).
  useEffect(() => {
    if (!agents) return;
    const now = performance.now();
    let soonest = Infinity;
    for (const a of agents) {
      const t = doneAt.current.get(a.id);
      if (t != null && a.run === 'done') soonest = Math.min(soonest, t + N.doneHold * 1000 - now);
      const ans = answerOf(a.id, now);
      if (ans) soonest = Math.min(soonest, ans.at + N.statusHold * 1000 - now);
    }
    if (soonest !== Infinity && soonest > 0) { const h = window.setTimeout(() => setTick(x => x + 1), soonest + 20); return () => clearTimeout(h); }
  }, [agents, shown]);

  useLayoutEffect(() => {
    const launch = kind === 'dock' || (!first.current && (header.current.frame?.amount ?? 0) > 0);
    setShown(prev => {
      const next = prev.map(s => (wanted.includes(s.id) ? (s.leaving ? { ...s, leaving: false } : s) : (s.leaving ? s : { ...s, leaving: true })));
      const used = new Set(next.filter(s => !s.leaving).map(s => s.place));
      for (const id of wanted) {
        if (next.some(s => s.id === id)) continue;
        let place = 0;
        while (used.has(place)) place++;
        used.add(place);
        // An existing agent in a newly mounted column enters with that column's presence.
        next.push({ id, place, launch, leaving: false });
      }
      return next;
    });
    first.current = false;
  }, [wanted, kind]);

  useEffect(() => { if (!active && shown.length === 0) onEmpty?.(); }, [active, shown.length, onEmpty]);

  // Follow the parent planet in the same frame it moves (rule 2): the column engine for a column, the Dock's pose.
  useLayoutEffect(() => {
    const el = ref.current, layer = content.current;
    if (!el || !layer) return;
    if (kind === 'header') {
      const focus = new Motion(liveColumn(conv)?.current ? 1 : 0);
      let raf = 0;
      const place = () => {
        const g = liveColumn(conv);
        if (!g) return;
        const t = now(), current = g.current ? 1 : 0;
        // Split's columns both have form 1. A change of current half still uses the layout's spring and start.
        if (g.split <= 0) focus.set(current);
        else if (focus.target !== current) {
          const row = rowChangeAt(t);
          const change = row?.tideOnly ? null : row;
          focus.aim(current, change?.at ?? t, change?.spring ?? AUTO_SPRING);
        }
        const focusMoving = focus.moving(t);
        const amount = unit(g.form - unit(g.split) * (1 - unit(focusMoving ? focus.value(t) : current))) * unit(g.presence);
        const scale = (g.orb.d / 56) * headScale(g);
        const x = g.orb.cx, y = g.orb.cy + (56 * scale - g.orb.d) / 2;
        // W6-06 (motion/smear.ts): the plates and moons ride their planet: solids stretch, their words smear.
        const smear = smearOf(`${conv}:cn`);
        smear.move(x, y, columnMotion.frameNo);
        smear.apply(el);
        const previous = header.current.frame;
        if (!previous || previous.x !== x || previous.y !== y || previous.scale !== scale || previous.amount !== amount) {
          el.style.transform = `translate3d(${x}px,${y}px,0) scale(${scale})`;
          const frame = { x, y, scale, amount };
          header.current.frame = frame;
          for (const apply of header.current.followers) apply(frame);
        }
        const pa = headAlpha(g);
        layer.style.opacity = pa >= 1 ? '' : String(pa);
        el.style.visibility = pa <= 0.001 ? 'hidden' : '';
        if (focusMoving && !raf) raf = requestAnimationFrame(() => { raf = 0; place(); });
      };
      const unbind = columnMotion.onFrame(place);
      place();
      return () => { unbind(); cancelAnimationFrame(raf); dropSmear(`${conv}:cn`); };
    }
    const place = () => {
      const o = dockLive.orbs.get(conv);
      if (!o) return;
      el.style.transform = `translate3d(${o.cx}px,${o.cy}px,0)`;
      // With its planet while that is out of sight crossing an input (L1 crossing.ts): no plate on an empty seat.
      layer.style.opacity = o.v >= 0.999 ? '' : o.v.toFixed(3);
      el.dataset.x = String(o.cx); el.dataset.y = String(o.cy);
    };
    place();
    dockLive.followers.add(place);
    return () => { dockLive.followers.delete(place); };
  }, [conv, kind]);

  const byId = new Map((agents ?? []).map(a => [a.id, a]));
  // Its planet is drawn by someone else (carried, floated, standing in its Tide, arriving): no plate on an empty seat
  // (U28), faded rather than hidden in one frame (L2-13).
  const taken = useTakenOver(conv, 'dock-orb');
  const yields = kind === 'dock' && (taken || dockYields(conv, yieldTo));
  return (
    <div ref={ref} className={`oc-cn oc-cn--${kind}${yields ? ' yield' : ''}`} data-cn={conv}>
      <div ref={content} className="oc-cn-layout">
        {shown.map(s => {
          const task = s.id.startsWith(TASK) ? taskAgents.byAgent.get(s.id) : undefined;
          const a = byId.get(s.id) ?? (task ? { id: s.id, title: tr(task.label), run: task.state === 'running' ? 'running' as const : 'done' as const,
            lines: [taskLine(task)] } : undefined);
          const place = kind === 'dock' ? DOCK : HEADER[s.place % HEADER.length];
          return (
            <Agent key={s.id} conv={conv} kind={kind} agent={a ?? { id: s.id, title: '', run: 'done' }} place={place} task={task}
              launch={s.launch} leaving={s.leaving} header={kind === 'header' ? header.current : undefined}
              onGone={() => setShown(prev => prev.filter(x => x.id !== s.id || !x.leaving))} />
          );
        })}
      </div>
    </div>
  );
});

function quad(p0: V, c: V, p1: V, t: number): V {
  const u = 1 - t;
  return [u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]];
}
const flyOutEase = cubicBezier(0.2, 0.12, 0.24, 1);
const flyBackEase = cubicBezier(0.42, 0, 0.5, 1);

function Agent({ conv, kind, agent, place, launch, leaving, onGone, header, task }: {
  conv: ConvId; kind: 'header' | 'dock'; agent: SubAgent; place: Place; launch: boolean; leaving: boolean; onGone: () => void;
  header?: { frame: HeaderFrame | null; followers: Set<HeaderFollower> };
  /** S3002-03: a live activity task out on a plate (its ball carries the ring, not a moon). */
  task?: ActivityTask;
}) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const travel = useRef<HTMLDivElement>(null);
  const flight = useRef<HTMLDivElement>(null);
  const line = useRef<SVGPathElement>(null);
  const plate = useRef<HTMLDivElement>(null);
  const wave = useRef<HTMLDivElement>(null);
  // R08 (IslandConstellation03 pIn / pOut / pClick, stepPlate): hovering expands the plate after hoverIn and it
  // collapses hoverOut after leaving; a click pins it (on an alert the click is also "noticed"); a click elsewhere
  // unpins. Hovering long enough is noticing too: the hand lets go and does not come back for this alert.
  const [held, setHeld] = useState(false);
  const [pin, setPin] = useState(false);
  const [noticed, setNoticed] = useState(false);
  const [launching, setLaunching] = useState(false);
  const hoverT = useRef(0);
  const alert = alertOf(agent);
  const done = agent.run === 'done';
  const hand = !!alert && !noticed && !leaving;
  // A new alert (or none) starts fresh: not noticed, not pinned.
  useEffect(() => { setNoticed(false); setPin(false); }, [alert]);
  useEffect(() => { if (alert && held) setNoticed(true); }, [alert, held]);
  useEffect(() => () => clearTimeout(hoverT.current), []);
  useEffect(() => {
    if (!pin) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setPin(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [pin]);
  // An answer given on this plate shows for statusHold, then the plate says what the sub-agent is doing again.
  const [, setAnsTick] = useState(0);
  const said = answerOf(agent.id);
  useEffect(() => {
    if (!said) return;
    const h = window.setTimeout(() => setAnsTick(x => x + 1), said.at + N.statusHold * 1000 - performance.now() + 20);
    return () => clearTimeout(h);
  }, [said?.at]);

  // Geometry in the agent's frame (origin at its ball). Plates stay inside the window and below the title bar.
  const geo = useMemo(() => {
    const parentR = kind === 'dock' ? 16 : 28;
    const cl = Math.hypot(place.c[0], place.c[1]) || 1;
    const S: V = [(place.c[0] / cl) * (parentR + 1), (place.c[1] / cl) * (parentR + 1)];
    return { S, c: place.c, b: place.b };
  }, [place, kind]);
  const [shift, setShift] = useState<[number, number, number]>([0, 0, 0]);
  useLayoutEffect(() => {
    if (header) return;
    const host = root.current?.closest<HTMLElement>('.oc-cn');
    if (!host) return;
    const x0 = Number(host.dataset.x ?? 0), y0 = Number(host.dataset.y ?? 0), vw = window.innerWidth;
    const left = x0 + place.pl[0], right = left + place.pl[2], top = y0 + place.pl[1];
    const dx = left < 8 ? 8 - left : right > vw - 8 ? vw - 8 - right : 0;
    const dy = top < 40 ? 40 - top : 0;
    // The expanded plate keeps to the window on its own (the ball does not move when the plate widens).
    const el = x0 + place.ex[0] + dx, er = el + place.ex[1];
    const ex = el < 8 ? 8 - el : er > vw - 8 ? vw - 8 - er : 0;
    if (dx !== shift[0] || dy !== shift[1] || ex !== shift[2]) setShift([dx, dy, ex]);
  });
  const bx = place.b[0] + shift[0], by = place.b[1] + shift[1];
  const rel = (p: V): V => [p[0] - bx, p[1] - by];
  const pathD = (to: V) => {
    const s = rel(geo.S), c = rel(geo.c);
    return `M${s[0].toFixed(1)} ${s[1].toFixed(1)} Q${c[0].toFixed(1)} ${c[1].toFixed(1)} ${to[0].toFixed(1)} ${to[1].toFixed(1)}`;
  };
  // The line ends at the ball, or under the hand's cuff while the hand is up (board lineY 10.5 from the grip).
  const grip = rel([place.gp[0] + shift[0], place.gp[1] + shift[1]]);
  const gl = Math.hypot(grip[0], grip[1]) || 1;
  const cuff: V = [grip[0] * (1 - 10.5 / gl), grip[1] * (1 - 10.5 / gl)];
  const lineEnd: V = hand ? cuff : [0, 0];

  // A new sub-agent leaves its orbit, and the plate opens from a bud when it lands (IslandConstellation03).
  useLayoutEffect(() => {
    const el = flight.current, ln = line.current, pl = plate.current, node = root.current;
    const from = launch ? satelliteAt(conv, kind, agent.id) : null;
    if (kind === 'dock') setOut(conv, agent.id, true);
    if (!launch || !el || !ln || !pl || !node || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setLaunching(true);
    const hf = header?.frame;
    const [dx, dy] = hf ? edgeShift(place, hf) : [0, 0];
    const o = node.getBoundingClientRect(), scale = hf?.scale ?? 1;
    const origin: V = hf ? [hf.x + (bx + dx) * scale, hf.y + (by + dy) * scale] : [o.left, o.top];
    const start: V = from ? [(from.point[0] - origin[0]) / scale, (from.point[1] - origin[1]) / scale]
      : [geo.S[0] - bx - dx, geo.S[1] - by - dy];
    const c: V = [geo.c[0] - bx - dx, geo.c[1] - by - dy], frames: Keyframe[] = [];
    const grow = new Motion(N.sat);
    grow.aim(N.ball, N.flyOut * N.ballAt, N.ballIn);
    const duration = N.flyOut + N.ballIn.response;
    for (let i = 0; i <= 60; i++) {
      const offset = i / 60, age = offset * duration, k = unit(age / N.flyOut);
      const p = quad(start, c, [0, 0], flyOutEase(k));
      const size = Math.max(N.sat + N.sparkGrow * Math.sin(Math.PI * unit(k / N.ballAt)), grow.value(age));
      frames.push({ offset, transform: `translate(${p[0]}px,${p[1]}px) scale(${i === 60 ? 1 : size / N.ball})`,
        opacity: from && !from.fresh ? 1 : unit(age / 0.07) });
    }
    const outbound = el.animate(frames, { duration: duration * 1000, fill: 'backwards' });
    const len = ln.getTotalLength();
    const thread = ln.animate([{ strokeDasharray: `${len} ${len}`, strokeDashoffset: `${len}` }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: '0' }],
      { duration: N.flyOut * 1000, easing: 'cubic-bezier(.2,.12,.24,1)', fill: 'backwards' });
    const width = new Motion(0), height = new Motion(0);
    width.aim(1, N.plateAt, N.plateSpread);
    height.aim(1, 0.04, N.plateOut);
    const [left, top, w] = place.pl, h = N.plH;
    const budX = place.b[0] - left - w / 2, budY = place.b[1] - top - h / 2;
    const bloom = pl.animate(Array.from({ length: 37 }, (_, i) => {
      const offset = i / 36, x = i === 36 ? 1 : width.value(offset * 0.6), y = i === 36 ? 1 : height.value(offset * 0.6);
      return {
        offset, opacity: smoothstep(0, 0.9, Math.max(x, y)), visibility: i === 0 ? 'hidden' : 'visible',
        transform: `translate(${budX * (1 - x)}px,${budY * (1 - y)}px) scale(${N.bud / w + (1 - N.bud / w) * x},${N.bud / h + (1 - N.bud / h) * y})`,
      };
    }), { duration: 600, delay: N.flyOut * 1000, fill: 'backwards' });
    const handTimer = window.setTimeout(() => setLaunching(false), (N.flyOut + N.handAt) * 1000);
    return () => { clearTimeout(handTimer); outbound.cancel(); thread.cancel(); bloom.cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (!header || !root.current || !travel.current || !line.current) return;
    const node = root.current, el = travel.current, thread = line.current;
    const selector = `[data-head-planet="${CSS.escape(conv)}"]`;
    const planet = document.querySelector(`${selector} .oc-planet`);
    let moons: NodeListOf<HTMLElement> | undefined;
    const apply = (f: HeaderFrame) => {
      if (!moons?.[0]?.isConnected) moons = planet?.querySelectorAll<HTMLElement>(`[data-sat="${CSS.escape(agent.id)}"] .oc-sat-moon`);
      const p = f.amount, [dx, dy, ex] = edgeShift(place, f);
      const blend = smoothstep(0, 0.26, p);
      let start = geo.S, size = N.sat;
      if (p > 0 && p < 1 && moons?.[0] && planet) {
        // Both depth copies stay on their composited orbit. Sample its pose only during the hand-off.
        const m = moons[0].getBoundingClientRect(), o = planet.getBoundingClientRect();
        start = [(m.left + m.width / 2 - o.left - o.width / 2) / f.scale, (m.top + m.height / 2 - o.top - o.height / 2) / f.scale];
        size = m.width / f.scale;
      }
      for (const moon of moons ?? []) moon.style.opacity = String(1 - blend);
      const [x, y] = quad(start, geo.c, [place.b[0] + dx, place.b[1] + dy], p);
      const ballX = x - place.b[0] - dx, ballY = y - place.b[1] - dy;
      node.style.transform = `translate(${place.b[0] + dx}px,${place.b[1] + dy}px)`;
      node.style.setProperty('--cn-edge', `${ex}px`);
      node.style.setProperty('--cn-plate-alpha', String(smoothstep(0.04, 0.96, p)));
      node.style.setProperty('--cn-plate-scale', String(0.28 + 0.72 * p));
      node.style.setProperty('--cn-plate-travel', `${ballX}px ${ballY}px`);
      node.style.setProperty('--cn-hand-alpha', String(smoothstep(0.58, 1, p)));
      node.style.setProperty('--cn-thread-alpha', String(p));
      if (p > 0 && p < 1 && !node.matches('.at-orbit, .morphing') && wave.current) relax(wave.current);
      node.classList.toggle('at-orbit', p === 0);
      node.classList.toggle('morphing', p > 0 && p < 1);
      el.style.opacity = String(blend);
      el.style.transform = p === 1 ? '' : `translate(${ballX}px,${ballY}px) scale(${size / N.ball + (1 - size / N.ball) * p})`;
      const rx = place.b[0] + dx, ry = place.b[1] + dy, endX = ballX + p * lineEnd[0], endY = ballY + p * lineEnd[1];
      const cx = geo.S[0] + (geo.c[0] - geo.S[0]) * p - rx, cy = geo.S[1] + (geo.c[1] - geo.S[1]) * p - ry;
      thread.setAttribute('d', `M${geo.S[0] - rx} ${geo.S[1] - ry} Q${cx} ${cy} ${endX} ${endY}`);
    };
    header.followers.add(apply);
    if (header.frame) apply(header.frame);
    return () => {
      header.followers.delete(apply);
      for (const moon of moons ?? []) moon.style.opacity = '';
    };
  });

  // Going home: the plate folds into its planet, then the planet flies back along its line into the parent.
  useEffect(() => {
    if (!leaving) return;
    const el = flight.current, ln = line.current, pl = plate.current, wv = wave.current;
    if (!el || !ln || !pl) { if (kind === 'dock') setOut(conv, agent.id, false); onGone(); return; }
    const fromFlight = getComputedStyle(el);
    const startTransform = fromFlight.transform, startOpacity = fromFlight.opacity;
    const plateStyle = getComputedStyle(pl), startPlateOpacity = plateStyle.opacity, startPlateTransform = plateStyle.transform;
    for (const e of [el, ln, pl]) e.getAnimations().filter(a => !(a instanceof CSSTransition)).forEach(a => a.cancel());
    setLaunching(false);
    if (wv) relax(wv);
    const fold = pl.animate([{ opacity: startPlateOpacity, transform: startPlateTransform }, { opacity: 0, transform: 'scale(.3)' }],
      { duration: 200, easing: 'ease-in', fill: 'forwards' });
    const s = rel(geo.S), c = rel(geo.c), frames: Keyframe[] = [];
    for (let i = 0; i <= 24; i++) {
      const k = i / 24, t = 1 - flyBackEase(k), p = quad(s, c, [0, 0], t), sc = N.sat / N.ball + (1 - N.sat / N.ball) * Math.min(1, t / N.ballAt);
      frames.push({ offset: k, transform: `translate(${p[0].toFixed(2)}px,${p[1].toFixed(2)}px) scale(${sc.toFixed(3)})`, opacity: k > 0.92 ? 0 : 1 });
    }
    const len = ln.getTotalLength();
    frames[0] = { offset: 0, transform: startTransform, opacity: startOpacity };
    const fly = el.animate(frames, { duration: N.flyBack * 1000, delay: 180, fill: 'both' });
    const thread = ln.animate([{ strokeDasharray: `${len} ${len}`, strokeDashoffset: '0' }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: `${len}` }],
      { duration: N.flyBack * 1000, delay: 180, easing: 'cubic-bezier(.32,0,.2,1)', fill: 'forwards' });
    fly.finished.then(() => {
      // Back in the orbit in the frame the flight ends (or gone, if it finished).
      if (kind === 'dock') setOut(conv, agent.id, false);
      onGone();
    }).catch(() => {});
    return () => { fly.cancel(); thread.cancel(); fold.cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving]);
  useLayoutEffect(() => () => { if (kind === 'dock') setOut(conv, agent.id, false); }, [conv, kind, agent.id]);

  // The hand lets go (hover, answered): the wave settles from where it is instead of snapping.
  useLayoutEffect(() => { if (!hand && wave.current) relax(wave.current); }, [hand]);

  const later = (ms: number, f: () => void) => { clearTimeout(hoverT.current); hoverT.current = window.setTimeout(f, ms); };
  const enter = () => later(N.hoverIn * 1000, () => setHeld(true));
  const leave = () => later(N.hoverOut * 1000, () => setHeld(false));
  const click = () => { if (alert) { setNoticed(true); setPin(true); } else setPin(p => !p); };
  // English ids, shown translated.
  const actions: ('Allow' | 'Deny' | 'Retry' | 'Open')[] = alert === 'ask' ? ['Allow', 'Deny']
    : alert === 'fail' ? ['Retry', 'Open'] : [];
  const act = (name: (typeof actions)[number]) => {
    const s = useOC.getState(), c = s.conversations[conv];
    if (!c) return;
    if (name === 'Open') {
      if (s.layout.dock.includes(conv) && s.layout.full) s.swapIntoColumn(conv, s.layout.full);
      else s.focusColumn(conv);
      return;
    }
    // Allow and Deny answer in place (board act()): the sub-agent goes on, the plate says the answer for statusHold.
    // Retry starts it again the same way.
    answer(agent.id, conv, name === 'Allow' ? 'Allowed' : name === 'Deny' ? 'Denied' : 'Retrying');
    setPin(false);
    s.patchConversation(conv, { subAgents: c.subAgents.map(x => (x.id === agent.id ? { ...x, run: 'running' } : x)) });
  };

  // The quiet plate's last lines above the current one (board aimLines: opacity [1, .6, .4]).
  const hist = alert || done ? [] : (agent.lines ?? []).slice(-3, -1);
  const expanded = !leaving && !done && (pin || held);
  const add = expanded ? (alert ? N.actH : hist.length * N.lineH) : 0;
  const plH = N.plH + add;
  const pl = place.pl;
  const plateStyle: CSSProperties = {
    left: expanded && header ? `calc(${place.ex[0] - bx}px + var(--cn-edge, 0px))`
      : (expanded ? place.ex[0] + shift[2] : pl[0]) + shift[0] - bx,
    width: expanded ? place.ex[1] : pl[2],
    ...(place.grow === 'up' ? { bottom: -(pl[1] + shift[1] + N.plH - by) } : { top: pl[1] + shift[1] - by }),
    height: plH,
  };
  // Fist frame: +y from the grip toward the body (the ball); a hand pointing left is mirrored (thumb on top).
  const hA = Math.atan2(grip[0], -grip[1]);
  const mirror = hA < -0.1 ? -1 : 1;
  const far = Math.max(...[[pl[0], pl[1]], [pl[0] + pl[2], pl[1]], [pl[0], pl[1] + N.plH], [pl[0] + pl[2], pl[1] + N.plH]]
    .map(([x, y]) => Math.hypot(x + shift[0] - bx, y + shift[1] - by)));
  const amp = Math.min(W.ampMaxDeg, (W.corner / far) * (180 / Math.PI));
  const line1 = task ? taskLine(task, t) : done ? t('status|Done') : alert === 'ask' ? t('Needs approval')
    : alert === 'fail' ? t('Failed') : said ? t(said.line) : doingOf(agent, t);

  return (
    <div ref={root} className={`oc-cn-ag${hand ? ' has-hand' : ''}${launching ? ' launching' : ''}${leaving ? ' leaving' : ''}`} data-ag={agent.id}
      style={header ? undefined : { transform: `translate(${bx}px,${by}px)` }}>
      <svg className="oc-cn-line" data-smear="ink" aria-hidden><path ref={line} d={pathD(lineEnd)} /></svg>
      <div ref={wave} className={`oc-cn-wave${hand ? ' waving' : ''}`} style={{ '--wa': `${amp.toFixed(3)}deg`, '--wl': `${W.lift}px` } as CSSProperties}>
        <div ref={plate} className={`oc-cn-plate${expanded ? ' open' : ''}${pin ? ' pinned' : ''}`} data-smear="solid" style={plateStyle}
          onPointerEnter={enter} onPointerLeave={leave} onClick={click}>
          <div className="oc-cn-name" data-smear="ink">{agent.title}</div>
          <div className="oc-cn-hist" style={{ height: expanded && !alert ? hist.length * N.lineH : 0 }}>
            {hist.map((t, i) => (
              <div key={i} className="oc-cn-hl" style={{ opacity: i === hist.length - 1 ? 0.6 : 0.4 }}>{t}</div>
            ))}
          </div>
          <div className="oc-cn-l" data-smear="ink">
            {alert && <span className={`oc-mark oc-tone-${alert === 'ask' ? 'yellow' : 'red'}`}>!</span>}
            {done && (
              <svg className="oc-cn-ok" viewBox="0 0 14 14" aria-hidden><path d="M3.4 7.3 5.9 9.8 10.6 4.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>
            )}
            <RollLine text={line1} />
          </div>
          {actions.length > 0 && (
            <div className="oc-cn-acts">
              {actions.map((n, i) => (
                <button key={n} type="button" className={`oc-cn-btn${i === 0 ? ' go' : ''}`} tabIndex={expanded ? 0 : -1}
                  onClick={e => { e.stopPropagation(); act(n); }}>{t(n)}</button>
              ))}
            </div>
          )}
        </div>
        <svg className="oc-cn-hand" viewBox="-9 -5 18 19" width="18" height="19" aria-hidden onPointerEnter={enter} onPointerLeave={leave}
          style={{ transform: `translate(${grip[0]}px,${grip[1]}px) rotate(${hA}rad) scaleX(${mirror})` }}>
          <Glove />
        </svg>
      </div>
      <div ref={travel} className="oc-cn-travel">
        <div ref={flight} className="oc-cn-flight">
          <div className="oc-cn-ball" data-smear="solid" onPointerEnter={enter} onPointerLeave={leave} onClick={click}>
            {task ? <TaskRing task={task} /> : (
              <BodyCanvas body="moon" size={14} planet={1} lit={0.85} dir={Math.PI * 0.75} className="oc-cn-moon" />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Board 2 .cn-ball ring: 16 pt, r 6.25, stroke 3.5, green fill = done / total, 0.5 s (board 1 D.ring). */
function TaskRing({ task }: { task: ActivityTask }) {
  const c = 2 * Math.PI * 6.25, frac = task.state === 'ready' ? 1 : task.total ? task.done / task.total : 0;
  return (
    <svg className="oc-cn-ring" width="16" height="16" viewBox="0 0 16 16" aria-hidden data-frac={frac.toFixed(3)}>
      <circle className="t" cx="8" cy="8" r="6.25" strokeWidth="3.5" />
      <circle className="f" cx="8" cy="8" r="6.25" strokeWidth="3.5" strokeDasharray={`${(c * frac).toFixed(2)} ${c.toFixed(2)}`} />
    </svg>
  );
}

function edgeShift(place: Place, { x, y, scale }: HeaderFrame): [number, number, number] {
  const [left, top, width] = place.pl, [expanded, expandedWidth] = place.ex;
  const min = (8 - x) / scale, max = (window.innerWidth - 8 - x) / scale;
  const keepIn = (l: number, w: number) => Math.max(min, Math.min(max - w, l)) - l;
  const dx = keepIn(left, width);
  return [dx, Math.max(0, (40 - y) / scale - top), keepIn(expanded + dx, expandedWidth)];
}

/** The plate's line. A new line rolls in from below as the old one rolls up and out (IslandConstellation03
 *  rollStep: lineH 14, in .46 s, out .28 s with a 5 pt blur), never swapped in one frame. */
function RollLine({ text }: { text: string }) {
  const [rows, setRows] = useState<{ k: number; t: string; out?: boolean; in?: boolean }[]>(() => [{ k: 0, t: text }]);
  const seq = useRef(0);
  useLayoutEffect(() => {
    if (rows.some(r => !r.out && r.t === text)) return;
    const k = ++seq.current;
    setRows(prev => [...prev.filter(r => !r.out).map(r => ({ ...r, out: true, in: false })), { k, t: text, in: true }]);
    const h = window.setTimeout(() => setRows(prev => prev.filter(r => !r.out)), 480);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <span className="oc-cn-lt">
      {rows.map(r => <span key={r.k} className={`oc-cn-lr${r.out ? ' out' : r.in ? ' in' : ''}`}>{r.t}</span>)}
    </span>
  );
}

/** Where the moon is on its orbit right now (its visible copy), in window px, or null. */
function satelliteAt(conv: ConvId, kind: 'header' | 'dock', id: string): { point: V; fresh: boolean } | null {
  const host = kind === 'header' ? 'data-head-planet' : 'data-dock-orb';
  const copies = document.querySelectorAll<HTMLElement>(`[${host}="${CSS.escape(conv)}"] [data-sat="${CSS.escape(id)}"] .oc-sat-moon`);
  for (const el of copies) {
    const v = el.closest('.oc-sat-v') as HTMLElement | null;
    if (v && Number(getComputedStyle(v).opacity) > 0.5) {
      const r = el.getBoundingClientRect();
      const age = v.getAnimations()[0]?.currentTime;
      return { point: [r.left + r.width / 2, r.top + r.height / 2], fresh: typeof age !== 'number' || age <= 20 };
    }
  }
  return null;
}

/** Stop a wave where it is and ease it home in 0.2 s (no snap from a tilted plate to rest). */
function relax(el: HTMLElement) {
  const cur = getComputedStyle(el).transform;
  el.getAnimations().forEach(a => { if ((a as CSSAnimation).animationName?.startsWith('oc-cn-wave')) a.cancel(); });
  if (cur && cur !== 'none') el.animate([{ transform: cur }, { transform: 'none' }], { duration: 200, easing: 'ease-out' });
}

/** The little glass hand: a closed glove from the back gripping the plate's edge (IslandConstellation03 N.H).
 *  Origin at the grip, +y toward the body. Shapes are drawn twice: rims first, then fills, so one outline remains. */
function Glove() {
  const shapes = (
    <>
      <rect x={0.25 - 5.1} y={2.65 - 4.4} width={10.2} height={8.8} rx={3.15} />
      <circle cx={-3.52} cy={-0.97} r={1.63} /><circle cx={-0.88} cy={-1.28} r={1.63} />
      <circle cx={1.76} cy={-1.14} r={1.63} /><circle cx={4.18} cy={-0.35} r={1.45} />
      <rect x={0.18 - 3.52} y={9.33 - 2.11} width={7.04} height={4.22} rx={1.41} />
    </>
  );
  return (
    <>
      <g className="oc-glove-rim">{shapes}<line x1={-4.66} y1={2.11} x2={-4.05} y2={5.63} /></g>
      <g className="oc-glove-fill">{shapes}<line x1={-4.66} y1={2.11} x2={-4.05} y2={5.63} /></g>
      <g className="oc-glove-crease">
        <path d="M-2.29 -1.67 Q-2.29 -.79 -2.38 .18" /><path d="M.41 -1.85 Q.41 -.88 .35 .09" /><path d="M2.99 -1.5 Q2.99 -.62 2.86 .26" />
      </g>
    </>
  );
}
