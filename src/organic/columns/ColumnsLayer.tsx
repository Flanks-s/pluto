// Organic Auto columns (W03): header island per column (planet, title capsule, status), the full column's transcript,
// brief columns' lines, separators. Owner: L1.
//
// Every part of a column is written by one applier per element group, all fed by columnMotion in the same frame from
// the same live geometry (docs/ARCHITECTURE.md rule 2). React only decides what is mounted; motion never re-renders.
// Leaving content keeps the width it had and is clipped by the column, never reflowed to the target (U07, U08);
// a form that is gone is unmounted once its column settles, so nothing stays behind (U03, U06, U09, U10, M33).
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useOC } from '../../store';
import type { ConvId, Conversation } from '../../store/types';
import { Planet } from '../../celestial/Planet';
import { TranscriptView, BriefView } from '../../transcript';
import { bindColumn, columnMotion, useColumnViews, type ColumnLive, type ColumnView } from '../layout/columnMotion';
import { headAlpha, headScale, shownPresence } from '../layout/fades';
import { CONTENT, HEADER } from '../layout/geometry';
import { measureTitle } from './measure';
import { useArrangementKeys } from './arrangementKeys';
import { ColumnPrewarm } from './Prewarm';
import { OutlineLayer } from './OutlineLayer';
import { applyBodyLayer, attachFlights } from './flights';
import { holdBleed, releaseBleed } from './bleed';
import { attachOrbSwapFlights } from '../flight/orbSwap';
import { useTakenOver } from '../drag/takeover';
import { headerPlanetClick, headerPlanetMenu } from '../dock/orbRoutes';
import { headerCapsuleClick, switchTo } from './columnClicks';
import { SeedOrb } from '../newchat/SeedOrb';
import { useShownActivity } from '../notify/activity';
import { ActivityRing, CountRoll, countText } from '../notify/ActivityMarks';
import { dropSmear, smearOf } from '../motion/smear';
import { useGoal } from '../../transcript/goalIsland';
import { GoalLine, TargetMark, useTitleIsland } from './titleIsland';
import { titleText, tr, useT } from '../../i18n';
import './columns.css';


const FULL_TOP = HEADER.full.contentTop - CONTENT.above;
/** S0201-13: a New Chat's first rows rise over 420 ms (transcript/rise.ts RISE_TIMING) after the transcript mounts. */
const NEW_CHAT_SETTLE_MS = 450;

/**
 * S0201-02 (W7-01): a brief column the pointer rests on lays out its full form ahead (columnMotion.prepare), after a
 * short dwell so a pointer passing over the columns mounts nothing; leaving drops it after a while (a pointer that goes
 * to the column's own header or bar and comes back keeps it).
 */
const PREPARE = { dwell: 60, keep: 700 } as const;
let prepareTimer = 0;
function prepareSwitch(id: ConvId | null) {
  window.clearTimeout(prepareTimer);
  prepareTimer = window.setTimeout(() => columnMotion.prepare(id), id ? PREPARE.dwell : PREPARE.keep);
}

// S0102-10 (W6-17): body, separator and header are memo: a view keeps its object while it is unchanged
// (columnMotion publish), so a Tide's frame or a token elsewhere no longer renders every column part.
const ColumnBody = memo(function ColumnBody({ v }: { v: ColumnView }) {
  const t = useT();
  const draft = useOC(s => s.newChatHidden.includes(v.id));
  const wasDraft = useRef(draft);
  if (wasDraft.current && !draft) holdBleed(`newchat:${v.id}`, [v.id], true);
  wasDraft.current = draft;
  useEffect(() => {
    if (draft) return undefined;
    const t = window.setTimeout(() => releaseBleed(`newchat:${v.id}`), NEW_CHAT_SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [draft, v.id]);
  const clip = useRef<HTMLDivElement>(null);
  const hit = useRef<HTMLDivElement>(null);
  const full = useRef<HTMLDivElement>(null);
  const brief = useRef<HTMLDivElement>(null);
  // W6-06 (motion/smear.ts): the body's ink (transcript, brief lines, Done) smears by the column's own step; its
  // solids (Smart / Original, file covers) stretch (the user's 10-28 rule: glyphs accumulate, solids stretch).
  // S0201-05: back to the engine's own rule after OC Design withdrew S0201-02's one-layer smear (DESIGN-ANSWER-S0201-02,
  // 12-03 00:4x). Each smearing ink element and each stretching solid is a compositor layer while it smears
  // (motion/smear.css), so a frame changes only filter lengths and transforms, all written here in the same frame from
  // the same step (W7-04: the plate and its words never a frame apart), and nothing is painted again.
  useLayoutEffect(() => () => dropSmear(`${v.id}:body`), [v.id]);
  useLayoutEffect(() => bindColumn(v.id, 'body', (g: ColumnLive) => {
    const c = clip.current;
    if (!c) return;
    c.style.transform = `translate3d(${g.frame.x}px,0,0)`;
    c.style.width = `${g.frame.w}px`;
    const smear = smearOf(`${v.id}:body`);
    smear.move(g.frame.x, 0, columnMotion.frameNo);
    smear.apply(c);
    const h = hit.current;
    if (h) {
      h.style.top = `${g.frame.y}px`;
      h.style.height = `${g.frame.h}px`;
      h.style.width = `${g.frame.w}px`;
      h.style.display = g.full || g.leaving ? 'none' : '';
    }
    // The transcript starts at the header variant's content top (Split's is 8 higher), moved, not re-laid.
    // R01: each form's own content shows by the form and a 100 ms content gaussian; its lines fly (flights.ts).
    applyBodyLayer(full.current, v.id, 'full', g, g.fullBody.y - FULL_TOP);
    applyBodyLayer(brief.current, v.id, 'brief', g);
    // Rebinding when a layer mounts applies the live state before that layer is ever painted (no one-frame flash).
  }), [v.id, v.fullBodyW !== undefined, v.briefBodyW !== undefined]);

  return (
    <div ref={clip} className="oc-col-clip" data-col={v.id} data-form={v.full ? 'full' : 'brief'}
      data-prepared={v.preparedFull ? 'full' : undefined}
      onClick={e => switchTo(v.id, e)}
      onPointerEnter={() => { if (!v.full && !v.leaving) prepareSwitch(v.id); }}
      onPointerLeave={() => prepareSwitch(null)}>
      <div ref={hit} className="oc-col-hit" />
      {v.briefBodyW !== undefined && (
        <div ref={brief} className="oc-col-layer oc-col-brief"
          style={{ left: 0, top: 0, width: v.briefBodyW, height: v.briefBodyH }}>
          <BriefView conv={v.id} width={v.briefBodyW} height={v.briefBodyH} />
        </div>
      )}
      {v.fullBodyW !== undefined && (
        <div ref={full} className="oc-col-layer oc-col-full"
          style={{ left: CONTENT.fullPad, top: FULL_TOP, width: v.fullBodyW, height: v.fullBodyH }}>
          {draft ? <div className="oc-draft-prompt" data-smear="ink">{t('What should we work on?')}</div>
            : <TranscriptView conv={v.id} width={v.fullBodyW} height={v.fullBodyH} bleed />}
        </div>
      )}
    </div>
  );
});

const ColumnSeparator = memo(function ColumnSeparator({ v }: { v: ColumnView }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => () => dropSmear(`${v.id}:sep`), [v.id]);
  useLayoutEffect(() => bindColumn(v.id, 'separator', (g: ColumnLive) => {
    const s = el.current;
    if (!s) return;
    // In a swap the entering column's separator stands where the leaving one's was, from the first frame: one line,
    // never two fading against each other (M46).
    // H08-02: hidden at rest, its last smear taken off too (a Windows shrink to fewer columns left the class on it).
    if (!g.separator || g.replaced) {
      s.style.display = 'none';
      const m = smearOf(`${v.id}:sep`);
      m.reset();
      m.apply(s);
      return;
    }
    s.style.display = '';
    s.style.transform = `translate3d(${g.separator.x - 0.5}px,0,0)`;
    // A hairline is line art: it smears like ink (W6-06; stretching a 1 px line would draw a bright bar).
    const smear = smearOf(`${v.id}:sep`);
    smear.move(g.separator.x, 0, columnMotion.frameNo);
    smear.apply(s);
    // A sidechat pane's separator opens out of its parent's and folds back into it: seen as the pane has width
    // (Sidechat02 SEP_1 starts on SEP_A), never two lines on one place.
    const a = g.pane ? Math.min(1, Math.max(0, g.frame.w / 24)) : g.replacing ? 1 : shownPresence(g);
    s.style.opacity = a >= 1 ? '' : String(a);
  }), [v.id]);
  return <div ref={el} className="oc-col-sep" data-sep={v.id} data-smear="ink" />;
});

type Lead = { kind: 'dots' } | { kind: 'mark'; text: string; red?: boolean } | { kind: 'ok' } | null;

/** What leadOf reads, as one value: the run state and whether a waiting chat asks a question. */
function leadKeyOf(c: Conversation | undefined): string {
  return c ? `${c.run}|${c.pending?.question && !c.pending?.approval ? '?' : '1'}` : '';
}

function leadOf(key: string): Lead {
  if (!key) return null;
  const [run, mark] = key.split('|');
  switch (run) {
    case 'running': return { kind: 'dots' };
    case 'waiting': return { kind: 'mark', text: mark };
    case 'failed': return { kind: 'mark', text: '!', red: true };
    case 'done': return { kind: 'ok' };
    default: return null;
  }
}

const ColumnHeader = memo(function ColumnHeader({ v }: { v: ColumnView }) {
  const t = useT();
  // S0102-10 (W6-17): the run state, its mark and the title, not the conversation (a new object on every token).
  const leadKey = useOC(s => leadKeyOf(s.conversations[v.id]));
  const name = titleText(useOC(s => s.conversations[v.id]?.title ?? ''), t);
  const draft = useOC(s => s.newChatHidden.includes(v.id));
  const titleTaken = useTakenOver(v.id, 'title');
  const planetTaken = useTakenOver(v.id, 'header-orb');
  const planet = useRef<HTMLButtonElement>(null);
  const cap = useRef<HTMLButtonElement>(null);
  const capShadow = useRef<HTMLSpanElement>(null);
  const capBox = useRef<HTMLSpanElement>(null);
  const title = useRef<HTMLSpanElement>(null);
  const lead = useMemo(() => leadOf(leadKey), [leadKey]);
  const splitOption = useOC(s => s.overlay.kind === 'splitPick' && s.overlay.candidates.includes(v.id));
  // S3002-02 (board 1): while the conversation's live activity runs (a smart summary), its ring takes the lead's place
  // (a mark that asks the user keeps it; the ring then stands before the count) and its count follows the title.
  const activity = useShownActivity(v.id);
  const ring = !!activity && !draft;
  const ringLeads = ring && lead?.kind !== 'mark';
  // Measured once per title at 13 px; the capsule scales it with the font (IslandGeometry compact width).
  const metrics = useRef({ name: '', mark: false, count: false });
  metrics.current = { name, mark: lead !== null || ringLeads, count: ring };
  const goal = useGoal(v.id);
  // A notice taking the title over (a Pulse, the index capsule) grows from the island as it is and hands back to it:
  // the island keeps its shape and only stays closed meanwhile.
  const island = useTitleIsland(v.id, cap, !!goal && !draft, titleTaken);

  useLayoutEffect(() => () => { dropSmear(`${v.id}:planet`); dropSmear(`${v.id}:cap`); }, [v.id]);
  useLayoutEffect(() => bindColumn(v.id, 'header', island.applier.current = (g: ColumnLive) => {
    const p = planet.current, c = cap.current;
    if (!p || !c) return;
    const k = Math.min(1, Math.max(0, g.form));
    const d = g.orb.d;
    // Coming or going with nothing in its place (L2-16): in / out where it stands, 0.8 <-> 1, like a Dock planet.
    const sk = headScale(g);
    // W6-06 (motion/smear.ts, the user's 10-28 rule): the planet and the capsule's glass are solids, they stretch
    // along their own step; the capsule's words and marks are ink, they smear.
    const fno = columnMotion.frameNo;
    const ps = smearOf(`${v.id}:planet`);
    ps.move(g.orb.cx, g.orb.cy, fno);
    const pk = (d / 56) * sk;
    p.style.transform = `translate3d(${g.orb.cx - 28}px,${g.orb.cy - d / 2}px,0) scale(${pk.toFixed(4)})${ps.stretch(d * sk, d * sk, pk)}`;
    const font = g.titleFont;
    const { name: text, mark, count } = metrics.current;
    // +4: a title at a fractional size renders a little wider than its 13 px width scaled (no transient "…").
    // The count (board 1 .la-count 20 + its 8 margin) and, beside a mark, its ring (14 + 6) add their room.
    const want = (measureTitle(text) * font) / 13 + 44 + (mark ? 20 : 0) + (count ? 28 + (lead?.kind === 'mark' ? 20 : 0) : 0);
    const rest = Math.round(Math.min(Math.max(112, want), g.title.w));
    // The island's size for this form (the plain capsule when there is no goal, or in the full form); the crossings
    // (columnMotion headAt) avoid the width it is drawn at.
    const { w, h, r, closed } = island.size(g, rest);
    columnMotion.noteCapsule(v.id, closed);
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    c.style.borderRadius = `${r}px`;
    c.style.fontSize = `${font}px`;
    const cs = smearOf(`${v.id}:cap`);
    cs.move(g.orb.cx, g.title.y, fno);
    cs.apply(c);
    const at = island.place(Math.round(g.orb.cx - w / 2), g.title.y, w);
    const tf = `${at}${sk < 1 ? ` scale(${sk.toFixed(4)})` : ''}${cs.stretch(w * sk, h * sk, sk)}`;
    const box = capBox.current;
    if (box) { box.style.transform = tf; box.style.width = `${w}px`; box.style.height = `${h}px`; } else c.style.transform = tf;
    const t = title.current;
    // Auto: brief titles at .82; Split: the half that is not current at .82 (IslandGeometry titleOpacity).
    const auto = HEADER.brief.titleOpacity + (1 - HEADER.brief.titleOpacity) * k;
    const split = g.current ? 1 : HEADER.split.titleOpacity;
    if (t) t.style.opacity = String(auto + (split - auto) * Math.min(1, Math.max(0, g.split)));
    // Out of sight while it crosses another header (crossing.ts, L1-06), or coming / going alone (headVis only).
    const pa = headAlpha(g);
    const o = pa >= 1 ? '' : String(pa);
    p.style.opacity = o;
    c.style.opacity = o;
    c.style.visibility = pa <= 0.001 ? 'hidden' : '';
    p.style.pointerEvents = g.leaving ? 'none' : '';
    c.style.pointerEvents = g.leaving ? 'none' : '';
    // S0201-13 r6: the capsule's drop shadow is drawn by its sibling in the same box (no backdrop-filter): the same size,
    // ends and presence, written in the same frame.
    const sh = capShadow.current;
    if (sh) {
      sh.style.width = c.style.width; sh.style.height = c.style.height; sh.style.borderRadius = c.style.borderRadius;
      sh.style.opacity = c.style.opacity; sh.style.visibility = c.style.visibility;
    }
  }), [v.id, name, lead?.kind, ring, ringLeads, island.on]);

  return (
    <>
      <button ref={planet} type="button" className="oc-head-planet" data-head-planet={v.id} data-smear="solid" data-smear-own
        data-oc-conv={v.id} data-oc-part="header-orb" data-orb-away={planetTaken || undefined}
        aria-label={name} disabled={draft}
        // L2 R09 (WM07): click and right-click on a header planet open its orb detail; no menu (L2's orbRoutes.ts).
        data-split-option={splitOption || undefined}
        onClick={e => { if (!headerPlanetClick(v.id, e)) switchTo(v.id, e); }}
        onContextMenu={e => headerPlanetMenu(v.id, e)}>
        {draft ? <SeedOrb conv={v.id} size={56} /> : <Planet conv={v.id} size={56} variant="header" />}
      </button>
      <span ref={capBox} className="oc-head-capbox">
      <button ref={cap} type="button" className={v.current ? 'oc-head-cap is-current' : 'oc-head-cap'}
        data-head-cap={v.id} data-smear="solid" data-smear-own data-oc-conv={v.id} data-oc-part="title" inert={titleTaken} disabled={draft}
        aria-label={draft ? name : v.current ? t('Open orb detail for {title}', { title: name }) : t('Switch to {title}', { title: name })}
        aria-description={goal && island.on ? t('Goal: {goal}', { goal: goal.text }) : undefined}
        data-title-island={island.on || undefined}
        onPointerEnter={island.enter} onPointerLeave={island.leave} onFocus={island.focus} onBlur={island.leave}
        onClick={e => headerCapsuleClick(v.id, e)}>
        {ringLeads ? (
          <span className="oc-head-lead" data-smear="ink" aria-hidden><ActivityRing frac={activity.done / activity.total} /></span>
        ) : lead && (
          <span className="oc-head-lead" data-smear="ink" aria-hidden>
            {lead.kind === 'dots' && <span className="oc-head-dots"><i /><i /><i /></span>}
            {lead.kind === 'mark' && <span className={`oc-head-mark${lead.red ? ' red' : ''}`}>{lead.text}</span>}
            {lead.kind === 'ok' && (
              <svg className="oc-head-ok" viewBox="0 0 14 14"><path d="M3 7.4 5.9 10.2 11 4.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>
            )}
          </span>
        )}
        <span ref={title} className="oc-head-title" data-smear="ink">{name}</span>
        {!draft && <span className="oc-head-chev" data-island-chevron={v.id} data-smear="ink" aria-hidden />}
        {ring && (
          <span className="oc-head-activity" data-head-activity={activity.kind} data-smear="ink" aria-label={`${tr(activity.label)} ${countText(activity)}`}>
            {!ringLeads && <ActivityRing frac={activity.done / activity.total} />}
            <CountRoll text={countText(activity)} />
          </span>
        )}
        {island.on && goal && <>
          <span className="oc-head-goal" data-smear="ink" data-goal-line={goal.smart ? 'smart' : 'local'} aria-hidden>
            <TargetMark />
            <GoalLine line={goal.line} />
          </span>
          <span className="oc-head-goalfull" aria-hidden>
            <span className="oc-head-goal-eye"><TargetMark />{t('GOAL')}</span>
            <span className="oc-head-goal-full">{goal.text}</span>
          </span>
        </>}
      </button>
      {/* After the glass (its outer shadow is drawn outside its box only, so the order shows the same): a lookup of
          [data-head-cap] finds the button first, and every rule that hides a capsule by it hides its shadow too. */}
      <span ref={capShadow} className="oc-head-capshadow" data-head-cap={v.id} data-head-capshadow={v.id} aria-hidden />
      </span>
    </>
  );
});

export function ColumnsLayer() {
  const views = useColumnViews();
  useArrangementKeys();
  const flights = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => attachFlights(flights.current), []);
  useLayoutEffect(attachOrbSwapFlights, []);
  return (
    <div className="oc-cols">
      <div className="oc-cols-layer" data-l="bodies">{views.filter(v => !v.pane).map(v => <ColumnBody key={v.key} v={v} />)}</div>
      <div className="oc-cols-layer" data-l="separators">{views.map(v => <ColumnSeparator key={v.key} v={v} />)}</div>
      {/* R01: lines flying between a column's forms (flights.ts), over the bodies, under the headers and bars. */}
      <div ref={flights} className="oc-cols-layer oc-flights" data-l="flights" aria-hidden />
      {/* S0201-16: outline mode's flat shapes, over the bodies, under the header planets (only while a switch is on). */}
      <OutlineLayer />
      <div className="oc-cols-layer" data-l="headers">{views.filter(v => !v.pane).map(v => <ColumnHeader key={v.key} v={v} />)}</div>
      <ColumnPrewarm />
    </div>
  );
}
