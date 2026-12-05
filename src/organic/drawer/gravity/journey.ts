import { useSyncExternalStore } from 'react';
import { oc, useOC } from '../../../store';
import { register, onReset } from '../../../debug/api';
import { check, type ArrangementDraft } from '../arrangement';
import {
  DR_VARS, LEAVE, buttonHome, emitCantSave, journey, onDropIntoWell, registerButtonPose, registerEditDrag, registerLeave,
  notifyButtonPose, setJourney, setLeaveHot, type ButtonPose,
} from '../r3/contract';
import { Engine, type GravityView } from './engine';
import { H9, MARK, TXT, hexOf, lum, needA, needC, parseColor, type RGB } from './frame';

// ───── the view for the DOM layers ─────
let view: GravityView;
const viewSubs = new Set<() => void>();
let saved = false;
/** The last pose LLButton was told about (poseMoved, below). */
let poseKey = '';

const engine = new Engine({
  view(v) {
    view = v;
    setLeaveHot(v.onTarget);
    viewSubs.forEach(f => { try { f(); } catch { /* a view never breaks the journey (rule 12) */ } });
  },
  pose() { try { if (poseMoved()) notifyButtonPose(); } catch (e) { console.error('[oc.gravity] pose', e); } },
  fall(px) { setFall(px); },
  moment(m) { try { onMoment(m); } catch (e) { console.error('[oc.gravity] moment', m, e); } },
});
view = engine.v;
// The hand-back ends where Organic draws the button (D4a registers its real home; the settled scene keeps the board's).
engine.homeOut = () => { const h = buttonHome(innerWidth, innerHeight); return { x: h.x, y: h.y - (innerHeight - 900) }; };

export const gravityEngine = engine;
export const gravityView = () => view;
export function useGravityView(): GravityView {
  return useSyncExternalStore(f => { viewSubs.add(f); return () => { viewSubs.delete(f); }; }, () => view);
}

// ───── the card's foot during the fall (contract: --dr-fall on [data-dr-root]) ─────
function setFall(px: number) {
  const roots = document.querySelectorAll<HTMLElement>('[data-dr-root]');
  roots.forEach(r => { if (px > 0) r.style.setProperty('--dr-fall', `${px.toFixed(1)}px`); else r.style.removeProperty('--dr-fall'); });
}

// ───── moments → the contract's journey and the store ─────
function onMoment(m: Parameters<ConstructorParameters<typeof Engine>[0]['moment']>[0]) {
  // a stamp in Chrome traces only (tools/rw: where in the journey a missed frame falls); nothing outside a trace
  console.timeStamp(`dr:${m}`);
  const s = oc();
  switch (m) {
    case 'thud':
      setJourney('thud', { canSave: true });
      if (!s.enterEditing()) { engine.hardStop(); setJourney('closed'); return; }
      syncDraft(oc().editingDraft, false);
      return;
    case 'form': setJourney('form'); return;
    case 'settled': setJourney('edit'); watchHover(true); readListWidth(); return;
    case 'free': setJourney('free'); return;
    case 'unfree': setJourney('edit'); return;
    case 'save': saved = true; watchHover(false); setJourney('save'); return;
    case 'leave': watchHover(false); setJourney('leave'); return;
    case 'fade': document.documentElement.setAttribute('data-dr-fade', ''); return;
    case 'exit':
      exiting = true;
      if (oc().editingDraft && !oc().exitEditing(saved)) oc().exitEditing(false);
      exiting = false;
      return;
    case 'closed':
      document.documentElement.removeAttribute('data-dr-fade');
      saved = false; setLeaveHot(false); watchHover(false);
      setJourney('closed');
      return;
    case 'bounce': {
      const d = oc().editingDraft;
      emitCantSave({ reason: 'bounce', bad: d ? check(d).bad : [], at: performance.now() });
      return;
    }
  }
}

// ───── the editing list's width (D4c publishes --dr-cw on <html>: 290, down to 230 when space is short) ─────
// Read when the scene starts, when it settles (D4c lays the stage out on entering) and on a resize — never per frame;
// the inline value first (no style recalculation), the computed one if it lives in a stylesheet.
function readListWidth() {
  try {
    const r = document.documentElement;
    const raw = r.style.getPropertyValue('--dr-cw').trim() || getComputedStyle(r).getPropertyValue('--dr-cw').trim();
    const cw = parseFloat(raw);
    engine.setListWidth(Number.isFinite(cw) && cw > 120 ? cw : 290);
  } catch { /* keeps the last width */ }
}
if (typeof window !== 'undefined') window.addEventListener('resize', () => { if (engine.v.mode !== 'closed') readListWidth(); });

// ───── the drop (D4a calls dropIntoWellNow(at) on a release inside the well's snap radius) ─────
/** The button's size in the hand, relative to the 40 px editing button (LLButton: a 36 px disc, 1.1 × in hand). */
const IN_HAND = 36 * 1.1 / 40;
function canEnter() {
  const s = oc();
  return s.mode === 'organic' && !s.editingDraft && !s.newChatDraft && !(s.source === 'live-core' && !s.coreIndexReady);
}
export function dropIntoWell(at: { x: number; y: number }, scale = IN_HAND): boolean {
  if (engine.v.mode !== 'closed' || !canEnter()) return false;
  readTheme(); readListWidth();
  saved = false;
  engine.sizeCanvases();
  // the pose first, so whoever reacts to 'fall' already reads where the button is
  engine.fallIn({ x: at.x, y: at.y - (innerHeight - 900) }, scale);
  setJourney('fall', { canSave: true });
  poseMoved();
  notifyButtonPose();
  return true;
}
onDropIntoWell(at => { dropIntoWell(at); });

// ───── the button's pose (contract registerButtonPose; LLButton draws it) ─────
// The engine calls pose() on every frame of its loop, also while only the scene moves around a still button (the
// streamer after the landing, a hover replay): the contract asks for a notice on every frame the pose CHANGES and once
// when it stops, so a frame that leaves the pose as it was says nothing (S0401 B4: LLButton re-placed the button and
// rewrote its drag ring every frame of the streamer). The key is everything the pose below reads.
function poseMoved(): boolean {
  const b = engine.btn;
  const key = engine.poseOn ? `${b.x},${b.y},${b.s},${b.q || 0},${b.o},${b.r},${innerHeight}` : 'off';
  if (key === poseKey) return false;
  poseKey = key;
  return true;
}
registerButtonPose((_vw, vh): ButtonPose | null => {
  if (!engine.poseOn) return null;
  const b = engine.btn, q = b.q || 0;
  return { x: b.x, y: b.y + vh - 900, sx: b.s * (1 + q), sy: b.s * (1 - q), opacity: b.o, rot: b.r };
});

// ───── the button's drags while editing (LLButton forwards pointer events while inScene) ─────
const frameP = (p: { x: number; y: number }) => ({ x: p.x, y: p.y - (innerHeight - 900) });
registerEditDrag({
  down(p) { engine.down(frameP(p)); },
  move(p) { engine.move(frameP(p)); },
  up() { engine.up(); },
  cancel() { engine.up(); },
});

// ───── leave / save (the red pill and Esc call leaveEditingNow; the contract routes it here) ─────
/** Leave editing mode without saving (board leaveEdit → the drain). Only once settled; false otherwise. */
export function leaveEditing(_how?: 'esc' | 'pill'): boolean { return engine.leaveEdit(); }
registerLeave(leaveEditing);
/** Save and leave, as if the button reached the sun (debug, a future shortcut). False when it can't save or isn't settled. */
export function saveEditing(): boolean {
  const v = engine.v;
  if (v.mode !== 'edit' || !v.settled || v.saving || engine.bad) return false;
  engine.bd = null;
  return engine.save();
}

// ───── the draft: canSave, the m3 transition, the streamer after saveable edits ─────
let lastDraft: ArrangementDraft | null = null;
let exiting = false;
function syncDraft(d: ArrangementDraft | null, edited: boolean) {
  if (!d) return;
  const ck = check(d), was = engine.bad;
  engine.badChange(!ck.ok);
  if (journey().canSave !== ck.ok) setJourney(journey().j, { canSave: ck.ok });
  engine.setView({ bad: !ck.ok, badCount: ck.bad.length });
  if (!ck.ok && !was) emitCantSave({ reason: 'became', bad: ck.bad, at: performance.now() });
  // board edit(): an edit that leaves the draft saveable plays the streamer (after the throat has opened, flow())
  if (edited && ck.ok) window.setTimeout(() => engine.flow(true), 30 * engine.slow);
}
useOC.subscribe(s => {
  const d = s.mode === 'organic' ? s.editingDraft : null;
  if (d === lastDraft) return;
  const prev = lastDraft; lastDraft = d;
  const m = engine.v.mode;
  if (d && m !== 'closed' && m !== 'fall') { syncDraft(d, !!prev); return; }
  // The draft closed under the scene (a reset, a mode switch) without our exit: everything off at once.
  if (!d && prev && !exiting && (m === 'thud' || m === 'form' || m === 'edit' || m === 'save')) {
    engine.hardStop(); document.documentElement.removeAttribute('data-dr-fade'); watchHover(false); setLeaveHot(false); setJourney('closed');
  }
});

// A theme change while the scene is up re-reads the inks (the engine redraws once).
useOC.subscribe((s, prev) => {
  if (s.settings === prev.settings || engine.v.mode === 'closed') return;
  window.requestAnimationFrame(() => { try { readTheme(); engine.kick(); } catch { /* never breaks */ } });
});

// ───── hovering the button replays the streamer (board llEnter; once per 2.6 s) ─────
let hovering = false;
function onHoverMove(e: PointerEvent) {
  const b = engine.btn, y = e.clientY - (innerHeight - 900);
  const on = Math.hypot(e.clientX - b.x, y - b.y) <= 20 * b.s;
  if (on && !hovering && !engine.bd) engine.flow(false);
  hovering = on;
}
function watchHover(on: boolean) {
  hovering = false;
  window.removeEventListener('pointermove', onHoverMove);
  if (on) window.addEventListener('pointermove', onHoverMove, { passive: true });
}

// ───── theme: the engine's line art and the fixed gold / amber, darkened along their hue on a light sky ─────
export interface GravityInks { [k: string]: string }
let inks: GravityInks = {};
export const gravityInks = () => inks;
function readTheme() {
  const el = document.querySelector<HTMLElement>('[data-dr-root]') ?? document.documentElement;
  const cs = getComputedStyle(el), v = (k: keyof typeof DR_VARS) => cs.getPropertyValue(k).trim() || DR_VARS[k];
  const space = parseColor(v('--dr-space'), [10, 13, 18]);
  const sky = lum(space) > 0.18;   // board: lumC(bg) > .18 → a light sky
  const line = parseColor(v('--dr-line'), [255, 255, 255]);
  const ink = parseColor(v('--dr-ink'), [255, 255, 255]);
  const acc = parseColor(v('--dr-accent'), [127, 176, 255]);
  const fix = (hex: string, t: number): RGB => needC(parseColor(hex, [255, 226, 168]), space, t);
  const gold = needC(parseColor(v('--dr-gold'), [255, 226, 168]), space, MARK);
  const amber = needC(parseColor(v('--dr-amber'), [255, 179, 64]), space, MARK);
  engine.LC = line;   // board lineHex: the line colour itself (its alpha dropped); the engine applies the board's opacities
  engine.GD = gold; engine.PC = fix('#ffd696', MARK); engine.AMB = amber; engine.SCENE = space;
  const rgba = (c: RGB, a: number) => `rgba(${c.map(x => Math.round(x)).join(',')},${a})`;
  inks = {
    '--g-gold-tx': sky ? hexOf(fix('#ffe2a8', TXT)) : '#ffe2a8',
    '--g-gold-hi': sky ? hexOf(fix('#f0b040', TXT)) : '#fff3d6',
    '--g-gold-ring': sky ? hexOf(fix('#ffd48a', MARK)) : 'rgba(255,220,150,.9)',
    '--g-gold': hexOf(gold),
    '--g-note': sky ? hexOf(fix('#ffe2a8', TXT)) : 'rgba(255,226,168,.94)',
    '--g-sun-edge': sky ? `0 0 0 1.2px ${hexOf(fix('#ffb340', MARK))}` : '0 0 0 0 transparent',
    '--g-amber-tx': sky ? hexOf(fix('#ffb340', TXT)) : 'rgba(255,179,64,.92)',
    '--g-dts': rgba(ink, needA(ink, 0.52, space, TXT)),
    '--g-acc': hexOf(acc),
    '--g-acc-rgb': acc.map(x => Math.round(x)).join(','),
  };
  viewSubs.forEach(f => { try { f(); } catch { /* never breaks */ } });
}

/** The line art's colour on the Drawer's own glass (board uiLineHex: white on dark, the theme's ink on light), for the
 *  well's static art: D4a's --dr-line without its alpha. */
export function uiLine(): string {
  try {
    const el = document.querySelector<HTMLElement>('[data-dr-root]') ?? document.documentElement;
    return hexOf(parseColor(getComputedStyle(el).getPropertyValue('--dr-line').trim() || DR_VARS['--dr-line'], [255, 255, 255]));
  } catch { return '#ffffff'; }
}

let badBackup: ArrangementDraft | null = null;
let stubTokens: Record<string, string> | null = null;
/** Stand-in --dr-* tokens for the stub's root (debug: journey({ tokens })). */
export const gravityStubTokens = () => stubTokens;
register('journey', (arg: unknown) => {
  if (arg && typeof arg === 'object' && 'slow' in arg) engine.setView({ slow: Math.max(1, Number((arg as { slow: number }).slow) || 1) });
  else if (arg && typeof arg === 'object' && 'tokens' in arg) {
    // stand-in --dr-* tokens on the stub's root (D4a publishes the real ones) and a plain sky in their space colour;
    // the stub root applies them when it renders (the flag below re-renders it)
    const t = (arg as { tokens: Record<string, string> | null }).tokens;
    stubTokens = t ? Object.fromEntries(Object.entries(t).filter(([k]) => k.startsWith('--dr-')).map(([k, val]) => [k, String(val)])) : null;
    document.documentElement.toggleAttribute('data-dr-stub-sky', !!t);
  }
  else if (arg === 'drop') dropIntoWell({ x: H9.x, y: innerHeight - 158.7 });
  else if (arg === 'save') saveEditing();
  else if (arg === 'leave') leaveEditing('esc');
  else if (arg === 'stub') document.documentElement.setAttribute('data-dr-stub', '');
  else if (arg === 'unstub') document.documentElement.removeAttribute('data-dr-stub');
  else if (arg === 'bad' || arg === 'good') {
    const s = oc(), d = s.editingDraft;
    if (d && arg === 'bad' && !badBackup) {
      // board toggleBad: tear orbit 1's name onto another orbit (two names on one orbit, orbit 1 keeps only its planet)
      const L = d.orb.findLastIndex(o => o.tags.length > 0), id = d.orb[1]?.tags[0], to = Math.min(L, 4);
      if (id && to >= 0 && to !== 1) {
        badBackup = d;
        s.editArrangement(x => ({ ...x, orb: x.orb.map((o, i) => i === 1 ? { ...o, tags: o.tags.filter(t => t !== id) } : i === to ? { ...o, tags: [...o.tags, id] } : o) }));
      }
    } else if (d && arg === 'good' && badBackup) { const b = badBackup; badBackup = null; s.editArrangement(() => b); }
  }
  const b = engine.btn, v = engine.v;
  return { journey: journey(), mode: v.mode, settled: v.settled, free: v.free, saving: v.saving, bad: engine.bad, slow: v.slow,
    grid: engine.gm, ell: { rx: +engine.ellRx.toFixed(1), ry: +engine.ellRy.toFixed(1) }, flowN: v.flowN,
    button: { x: +b.x.toFixed(1), y: +(b.y + innerHeight - 900).toFixed(1), s: +b.s.toFixed(3), r: +b.r.toFixed(1), q: +b.q.toFixed(3) },
    looping: !!engine.raf, poseOn: engine.poseOn, leave: engine.leaveAt, leaveDefault: LEAVE, cw: v.cw };
});
onReset(() => { badBackup = null; if (engine.v.mode !== 'closed') { engine.hardStop(); setJourney('closed'); } watchHover(false); document.documentElement.removeAttribute('data-dr-fade'); });
