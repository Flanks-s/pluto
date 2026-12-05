import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type WheelEvent } from 'react';
import { createPortal } from 'react-dom';
import { oc, useOC } from '../../store';
import type { ConvId } from '../../store/types';
import {
  DAYBREAK_FALLBACK, LYRIC_ORDER, composerModel, catalogOf, effortFor, effortText, generationOf, modelDef, speedText, splitName, useCoreModels, worksWithDaybreak,
  type ModelDef, type Speed,
} from './models';
import { applySettings, confirmSwitch, usePicker, watchSends, type PickerSettings } from './pickerStore';
import { Bolt } from './marks';
import { t as translate, useT } from '../../i18n';
import './picker.css';
import '../overlayBackdrop.css';

watchSends();

// Canopy constants (Prototype.dc.html:791-792, 1122; bundle.css .cn-mpk 348 wide, 22 above the window's bottom).
const W = 348, SLIDER_W = 332, KNOB_HALF = 15, BOTTOM = 22;
const SPEED_X = [SLIDER_W / 6, SLIDER_W / 2, (SLIDER_W * 5) / 6];
const LH = 32, GAP = 13, FOCUS_GAP = 10, FOCUS_H = 40;
/** Under the lyrics: the caption row (2 + 30 + 12), the capsule (48), the speed (10 + 48) and its name (4 + 15). */
const CAP_TOP = 44, BELOW = CAP_TOP + 48 + 58 + 19;
const stopsX = (n: number) => Array.from({ length: n }, (_, i) =>
  KNOB_HALF + (n > 1 ? ((SLIDER_W - 2 * KNOB_HALF) * i) / (n - 1) : (SLIDER_W - 2 * KNOB_HALF) / 2));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** CSS cubic-bezier(x1, y1, x2, y2) as a function of time 0..1 (y may overshoot, as the springy curves do). */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (t: number) => ((ax * t + bx) * t + cx) * t, Y = (t: number) => ((ay * t + by) * t + cy) * t;
  const dX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = X(t) - x, d = dX(t);
      if (Math.abs(e) < 1e-6) return Y(t);
      if (Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 30; i++) { const v = X(t); if (Math.abs(v - x) < 1e-6) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return Y(t);
  };
}
// OverlayMotion.morphIn / morphOut (= the prototype's morphIn / closePicker curves).
const MORPH_IN = { ease: bezier(0.2, 1.28, 0.36, 1), ms: 460 };
const MORPH_OUT = { ease: bezier(0.5, 0, 0.8, 0.4), ms: 220 };
/** How long the picker stays mounted after it starts closing (prototype closePicker: 230 ms). */
const CLOSE_MS = 230;

// ---------- opening ----------

let pendingAnchor: HTMLElement | null = null;

/** Opens (or, if it is open for this conversation, closes) the picker for the label `el` (or the label near it). */
export function openModelPicker(id: ConvId, el: HTMLElement) {
  const s = oc();
  if (!catalogOf().length) return;
  if (s.overlay.kind === 'modelPicker' && s.overlay.conv === id) { s.closeOverlay(); return; }
  pendingAnchor = el;
  s.openOverlay({ kind: 'modelPicker', conv: id });
}

const stageOf = (e: Element | null | undefined) => e?.closest('[data-stage]') ?? null;

/** The conversation's model label on the stage of `near` (Organic's bar or Normie's composer), if it is on screen. */
function labelFor(id: ConvId, near: Element | null): HTMLElement | null {
  const sel = `[data-model-label="${CSS.escape(id)}"]`;
  if (near instanceof HTMLElement && near.isConnected && near.matches(sel)) return near;
  const stage = stageOf(near);
  return [...document.querySelectorAll<HTMLElement>(sel)]
    .find(e => (!stage || stageOf(e) === stage) && e.getBoundingClientRect().width > 0) ?? null;
}

const focusComposer = (id: ConvId) =>
  (document.querySelector(`.oc-bar-full textarea[data-composer="${CSS.escape(id)}"]`) as HTMLTextAreaElement | null)?.focus();

/** Swallows the click that belongs to a press which closed the menu, wherever the release lands (U19). */
export function swallowThisClick() {
  const swallow = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
  window.addEventListener('click', swallow, { capture: true, once: true });
  window.addEventListener('pointerup', () => {
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
  }, { capture: true, once: true });
}

interface Shown { conv: ConvId; anchor: DOMRect; n: number }
let opens = 0;

/** Mounted by Organic's Dock bars and by Normie. While the planets fly both modes are mounted: only the instance on the
 *  label's stage draws the picker. */
export function ModelPicker() {
  const marker = useRef<HTMLSpanElement>(null);
  const overlay = useOC(s => s.overlay);
  const catalogLoaded = useCoreModels(s => s.models.length > 0);
  const layoutRev = useOC(s => s.layoutRev);
  const openConv = overlay.kind === 'modelPicker' ? overlay.conv : null;
  const [shown, setShown] = useState<Shown | null>(null);
  const [closing, setClosing] = useState(false);

  useLayoutEffect(() => {
    if (openConv) {
      const near = pendingAnchor?.isConnected ? pendingAnchor : null;
      const label = labelFor(openConv, near ?? marker.current);
      const mine = stageOf(marker.current) === (label ? stageOf(label)
        : document.querySelector(`[data-stage="${oc().mode}"]`));
      if (!mine) { setShown(null); setClosing(false); return; }
      const r = label?.getBoundingClientRect() ?? near?.getBoundingClientRect()
        ?? new DOMRect(window.innerWidth / 2 - 50, window.innerHeight - 50, 100, 26);
      setShown({ conv: openConv, anchor: r, n: ++opens });
      setClosing(false);
      return;
    }
    if (shown && !closing) {
      setClosing(true);
      const t = setTimeout(() => { setShown(null); setClosing(false); }, CLOSE_MS);
      return () => clearTimeout(t);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openConv]);

  // The columns moved under it, or the window changed size or lost focus: the anchor is stale, so it closes.
  const rev = useRef(layoutRev);
  useEffect(() => {
    if (rev.current !== layoutRev && oc().overlay.kind === 'modelPicker') oc().closeOverlay();
    rev.current = layoutRev;
  }, [layoutRev]);
  useEffect(() => {
    if (!openConv) return;
    const close = () => { if (oc().overlay.kind === 'modelPicker') oc().closeOverlay(); };
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('resize', close); window.removeEventListener('blur', close); };
  }, [openConv]);

  const host = typeof document !== 'undefined' ? document.getElementById('oc-overlays') : null;
  return (
    <>
      <span ref={marker} hidden />
      {shown && host && (oc().source === 'mock' || catalogLoaded) && createPortal(<Picker key={shown.n} shown={shown} closing={closing} host={host} />, host)}
    </>
  );
}

// ---------- the picker ----------

type Which = 'effort' | 'speed';
interface Drag { which: Which; x: number; v: number }
interface Roll { from: string; dir: 'up' | 'down'; n: number }
const ULTRA = 'Ultra';
const modelKey = (m: ModelDef) => m.id ?? m.name;

function modelTitle(model: ModelDef) {
  const caps = model.capabilities;
  if (!caps) return model.name;
  const inputs = Array.isArray(caps.inputModalities) ? caps.inputModalities.filter(v => typeof v === 'string') : [];
  const comma = translate('list|, ');
  return [model.name, inputs.length ? translate('Inputs: {inputs}', { inputs: inputs.join(comma) }) : undefined,
    caps.supportsPersonality === true ? translate('Personality supported') : undefined,
    model.daybreak ? translate('Daybreak supported') : undefined,
    model.speeds?.map(speedText).join(comma),
  ].filter(Boolean).join(' · ');
}

/** The level word as letters; Ultra's letters take the aurora's colours across the whole word (user 10-24: the
 *  gradient runs over the word, not over each letter). `label` is the level's id (its English label); the letters are
 *  the word as shown. */
function letters(label: string, cls: string, step: number) {
  const arr = Array.from(effortText(label));
  return arr.map((ch, i) => {
    const t = arr.length > 1 ? i / (arr.length - 1) : 0;
    const col = label !== ULTRA ? 'inherit' : t < 0.5
      ? `color-mix(in srgb, var(--ultra-1) ${Math.round((1 - 2 * t) * 100)}%, var(--ultra-2))`
      : `color-mix(in srgb, var(--ultra-2) ${Math.round((2 - 2 * t) * 100)}%, var(--ultra-3))`;
    return { ch: ch === ' ' ? ' ' : ch, cls, d: i * step, col };
  });
}

function Picker({ shown, closing, host }: { shown: Shown; closing: boolean; host: HTMLElement }) {
  const t = useT();
  const { conv } = shown;
  const cModel = useOC(s => s.conversations[conv]?.model);
  const extra = usePicker(p => p.extra[conv]);
  const coreDaybreak = useOC(s => s.conversations[conv]?.coreDaybreak);
  const base = usePicker(p => p.base[conv]);
  const live = useOC(s => s.source === 'live-core');
  const liveModels = useCoreModels(s => s.models);
  const preferredEfforts = useOC(s => s.settings.composerEfforts);
  const lyricOrder = live ? liveModels : LYRIC_ORDER;
  const selected = modelDef(cModel?.id ?? cModel?.name ?? '') ?? lyricOrder.find(m => m.isDefault) ?? catalogOf()[0];
  // The chat's settings for its next message (what is applied), and a proposed switch waiting for "Switch to …".
  const chatModel: ModelDef = composerModel(selected, preferredEfforts, cModel?.effort);
  const chatKey = modelKey(chatModel);
  const chatSpeeds = chatModel.speeds ?? [1, 2, 3] as Speed[];
  const chat: PickerSettings = {
    name: chatModel.name, id: chatModel.id, effort: effortFor(chatModel, cModel?.effort ?? ''),
    speed: chatSpeeds.includes(extra?.speed ?? 1) ? extra?.speed ?? 1 : 1,
    daybreak: (extra?.daybreak ?? coreDaybreak ?? false) && worksWithDaybreak(chatKey) };
  const [pend, setPend] = useState<PickerSettings | null>(null);
  const pendRef = useRef(pend);
  pendRef.current = pend;
  const next = pend ?? chat;
  const model: ModelDef = pend
    ? composerModel(modelDef(pend.id ?? pend.name) ?? selected, preferredEfforts, pend.effort) : chatModel;
  const key = modelKey(model);
  const speeds = model.speeds ?? [1, 2, 3] as Speed[];
  const speedStops = speeds.map(v => SPEED_X[v - 1]);
  const canDaybreak = lyricOrder.some(m => worksWithDaybreak(modelKey(m)));
  const effort = effortFor(model, next.effort);
  const speed: Speed = speeds.includes(next.speed) ? next.speed : 1;
  const daybreak = next.daybreak && worksWithDaybreak(key);
  const memory = extra?.memory ?? {};
  const cur: PickerSettings = { name: model.name, id: model.id, effort, speed, daybreak };
  const override = !pend && !!base && (base.id !== chat.id || base.name !== chat.name || base.effort !== chat.effort
    || base.speed !== chat.speed || base.daybreak !== chat.daybreak);

  const [scroll, setScroll] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** "Daybreak · switched from …": the model it switched from (the words are made at render, in the language shown). */
  const [note, setNote] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const capsule = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const blur = useRef<HTMLDivElement>(null);
  const wheel = useRef({ acc: 0, lastNotch: -Infinity, idle: 0 as number | ReturnType<typeof setTimeout> });

  // ----- geometry (fixed while open: Canopy fourth pass, "it no longer follows the button's changing width") -----
  // S0102-04 W6-12: the lines above the focus line take a different height for each model in focus (a wider gap marks
  // a new generation, and taking a model out of the list can join or split generations: in the user's catalog only
  // "GPT-6.1 Terra" carries a generation, so any other focus adds two gaps, 26 px). The block was laid out from the top,
  // so a proposed switch pushed the focus line and the "Switch to … / Cancel" row 26 px down into the reasoning capsule
  // (shot 08). Now the lyrics take the tallest of those heights once, at open, and the lines are laid out from the
  // focus line up: the focus line, the row, the capsule and the speed never move while the picker is open.
  const major = (m: ModelDef) => generationOf(m.name);
  const othersOf = (k: string) => lyricOrder.filter(m => modelKey(m) !== k);
  const othersH = (list: ModelDef[]) =>
    list.reduce((h, m, i) => h + LH + (i && major(list[i - 1]) !== major(m) ? GAP : 0), 0);
  const lyHRef = useRef(0);
  if (!lyHRef.current) {
    lyHRef.current = Math.max(othersH(othersOf(key)), ...lyricOrder.map(m => othersH(othersOf(modelKey(m)))))
      + FOCUS_GAP + FOCUS_H;
  }
  const others = othersOf(key);
  const ys: Record<string, number> = {};
  let y = Math.max(0, lyHRef.current - FOCUS_H - FOCUS_GAP - othersH(others));
  others.forEach((m, k) => { if (k && major(others[k - 1]) !== major(m)) y += GAP; ys[modelKey(m)] = y; y += LH; });
  const focusY = y + FOCUS_GAP, lyH = focusY + FOCUS_H, height = lyH + BELOW;
  const hostR = host.getBoundingClientRect();
  const geo = useRef<{ left: number; top: number } | null>(null);
  if (!geo.current) {
    const cx = shown.anchor.left - hostR.left + shown.anchor.width / 2;
    geo.current = {
      left: Math.round(clamp(cx - W / 2, 12, Math.max(12, hostR.width - 12 - W))),
      top: Math.round(hostR.height - BOTTOM - height),
    };
  }
  const { left, top } = geo.current;
  const slot = useRef<HTMLDivElement>(null);
  /** The capsule's place at rest: its slot in the column, read live (W6-12: it used to be computed once, at open). */
  const capRest = () => ({ x: 0, y: slot.current?.offsetTop ?? lyH + CAP_TOP, w: W, h: 48 });
  /** A dropped or confirmed switch, kept for the 0.2 s its row fades out with its own words (W6-12). */
  const [fading, setFading] = useState<{ name: string; effort: string } | null>(null);
  const lastPend = useRef<{ name: string; effort: string } | null>(null);

  // ----- settings -----
  /** Another model waits for "Switch to …"; the chat's own model again drops a waiting switch; anything else that
   *  keeps the chat's model applies at once (W5-17: only a model switch is confirmed). */
  const apply = (next: PickerSettings) => {
    if (modelKey({ id: next.id, name: next.name } as ModelDef) !== chatKey) { setPend(next); return; }
    if (pendRef.current) { setPend(null); return; }
    applySettings(conv, next);
  };
  const confirm = () => {
    const next = pendRef.current;
    if (!next || closing) return;
    setPend(null);
    confirmSwitch(conv, next);
    oc().closeOverlay();
    focusComposer(conv);
  };
  const pickModel = (id: string) => {
    if (id === key || (daybreak && !worksWithDaybreak(id))) return;
    const m = modelDef(id);
    if (!m) return;
    setNote('');
    apply({ ...cur, id: m.id, name: m.name, effort: effortFor(composerModel(m, preferredEfforts), memory[id] ?? ''),
      speed: m.speeds && !m.speeds.includes(speed) ? 1 : speed });
  };
  const okModels = () => lyricOrder.filter(m => !daybreak || worksWithDaybreak(modelKey(m)));
  const stepModel = (d: number) => {
    const ok = okModels(), i = ok.findIndex(m => modelKey(m) === key);
    const j = clamp(i + d, 0, ok.length - 1);
    if (ok[j]) pickModel(modelKey(ok[j]));
  };
  const toggleDaybreak = () => {
    if (!daybreak && !worksWithDaybreak(key)) {
      const to = live ? lyricOrder.find(m => m.daybreak) : modelDef(DAYBREAK_FALLBACK);
      if (!to) return;
      setNote(model.name || ' ');
      apply({ ...cur, daybreak: true, id: to.id, name: to.name, effort: effortFor(composerModel(to, preferredEfforts), memory[to.id ?? to.name] ?? ''), speed: to.speeds && !to.speeds.includes(speed) ? 1 : speed });
      return;
    }
    setNote('');
    apply({ ...cur, daybreak: !daybreak });
  };
  const reset = () => { if (base) { setNote(''); setPend(null); applySettings(conv, base); } };

  const stopsFor = (which: Which) => (which === 'speed' ? speedStops : stopsX(model.efforts.length));
  /** Sets the level at stop `i`; true if it changed. */
  const commit = (which: Which, i: number) => {
    if (which === 'speed') {
      const s = speeds[i];
      if (!s || s === speed) return false;
      apply({ ...latest(), speed: s });
      return true;
    }
    const id = model.efforts[i];
    if (!id || id === effort) return false;
    apply({ ...latest(), effort: id });
    return true;
  };
  // During a drag the closure is from the press; read the live settings for every commit.
  const latest = (): PickerSettings => {
    if (pendRef.current) return pendRef.current;
    const c = oc().conversations[conv]?.model, x = usePicker.getState().extra[conv];
    const m = modelDef(c?.id ?? c?.name ?? '') ?? model;
    return { name: m.name, id: m.id, effort: effortFor(m, c?.effort ?? ''), speed: x?.speed ?? 1, daybreak: x?.daybreak ?? coreDaybreak ?? false };
  };
  const nearest = (xs: number[], x: number) => xs.reduce((b, v, i) => (Math.abs(v - x) < Math.abs(xs[b] - x) ? i : b), 0);

  const dragEndedAt = useRef(0);
  const startDrag = (which: Which, e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || stopsFor(which).length <= 1) return;
    e.preventDefault();
    const el = e.currentTarget, r0 = el.getBoundingClientRect();
    el.focus({ preventScroll: true });
    const xs = stopsFor(which), lo = xs[0], hi = xs[xs.length - 1];
    const xOf = (cx: number) => {
      const r = el.isConnected ? el.getBoundingClientRect() : r0;
      return clamp((cx - r.left) / (r.width / SLIDER_W || 1), lo, hi);
    };
    let last = { x: xOf(e.clientX), t: performance.now() }, vel = 0;
    let still: ReturnType<typeof setTimeout> | undefined;
    const to = (x: number, v: number) => { commit(which, nearest(stopsFor(which), x)); setDrag({ which, x, v }); };
    to(last.x, 0);
    const move = (ev: globalThis.PointerEvent) => {
      const x = xOf(ev.clientX), t = performance.now();
      vel = vel * 0.5 + ((x - last.x) / Math.max(8, t - last.t)) * 500;
      last = { x, t };
      to(x, vel);
      clearTimeout(still);
      still = setTimeout(() => { vel = 0; setDrag(d => (d ? { ...d, v: 0 } : d)); }, 80);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      clearTimeout(still);
      dragEndedAt.current = performance.now();
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const keyStep = (which: Which, d: number | 'home' | 'end') => {
    const xs = stopsFor(which);
    const i = which === 'speed' ? speeds.indexOf(speed) : model.efforts.indexOf(effort);
    const j = d === 'home' ? 0 : d === 'end' ? xs.length - 1 : clamp(i + d, 0, xs.length - 1);
    commit(which, j);
  };

  // Wheel: the first tick turns the lyrics into a scroller (models in their fixed order, the chosen one in the focus
  // line, earlier ones above going out of focus, later ones waiting below); every notch moves one model, like a
  // teleprompter giving the next line; after a pause it settles back into the list (prototype wheelStep).
  const onWheel = (e: WheelEvent) => {
    if (closing) return;
    const d = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    if (!d) return;
    const w = wheel.current;
    if (!scroll) { setScroll(true); w.acc = 0; }
    let step = 0;
    if (Math.abs(d) >= 40) { step = d > 0 ? 1 : -1; w.acc = 0; }
    else {
      if (Math.sign(w.acc) !== Math.sign(d)) w.acc = 0;
      w.acc += d;
      if (Math.abs(w.acc) >= 60) { step = w.acc > 0 ? 1 : -1; w.acc = 0; }
    }
    if (step) {
      const now = performance.now();
      if (!(Math.abs(d) >= 40 && now - w.lastNotch < 45)) { w.lastNotch = now; stepModel(step); }
    }
    clearTimeout(w.idle);
    w.idle = setTimeout(() => setScroll(false), 1100);
  };
  useEffect(() => () => clearTimeout(wheel.current.idle), []);

  // Keys (prototype onKey, macOS handleKey): Esc and Return close; Up / Down pick a model; Left / Right move the
  // reasoning (or the speed, when it has the focus); Tab stays inside.
  const keysRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keysRef.current = (e: KeyboardEvent) => {
    if (closing || e.isComposing) return;
    const speedFocused = document.activeElement?.classList.contains('ocp-speed');
    let handled = true;
    switch (e.key) {
      case 'Enter': if (pendRef.current) { confirm(); break; } oc().closeOverlay(); focusComposer(conv); break;
      case 'Escape': oc().closeOverlay(); focusComposer(conv); break;
      case 'ArrowUp': stepModel(-1); break;
      case 'ArrowDown': stepModel(1); break;
      case 'ArrowLeft': keyStep(speedFocused ? 'speed' : 'effort', -1); break;
      case 'ArrowRight': keyStep(speedFocused ? 'speed' : 'effort', 1); break;
      case 'Home': keyStep(speedFocused ? 'speed' : 'effort', 'home'); break;
      case 'End': keyStep(speedFocused ? 'speed' : 'effort', 'end'); break;
      case 'Tab': {
        const f = [...(root.current?.querySelectorAll<HTMLElement>('.ocp-slider, .ocp-speed, .ocp-icon, .ocp-db:not(:disabled)') ?? [])]
          .filter(el => !el.closest('[inert]'));
        if (f.length) {
          const i = f.indexOf(document.activeElement as HTMLElement);
          f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus({ preventScroll: true });
        }
        break;
      }
      default: handled = false;
    }
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keysRef.current(e);
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);

  // ----- the capsule's morph: by its frame, out of the label and back into it (macOS 0.8 placeCapsule) -----
  const morph = useRef({ p: 0, op: 0.5, raf: 0 });
  const anchorRel = (r: DOMRect) => ({ x: r.left - hostR.left - left, y: r.top - hostR.top - top, w: r.width, h: r.height });
  const from = useRef(anchorRel(shown.anchor));
  const place = (p: number, op: number) => {
    const el = capsule.current, a = from.current, b = capRest();
    if (!el) return;
    morph.current.p = p; morph.current.op = op;
    const rest = p === 1;
    el.style.left = `${(a.x + (b.x - a.x) * p).toFixed(2)}px`;
    el.style.top = `${(a.y + (b.y - a.y) * p).toFixed(2)}px`;
    el.style.width = `${Math.max(1, a.w + (b.w - a.w) * p).toFixed(2)}px`;
    el.style.height = `${Math.max(1, a.h + (b.h - a.h) * p).toFixed(2)}px`;
    el.style.opacity = op >= 1 ? '' : op.toFixed(3);
    el.classList.toggle('morphing', !rest);
    // The slider keeps its size, centred and cut by the glass, and comes up as the glass opens.
    if (slider.current) slider.current.style.opacity = rest ? '' : clamp((p - 0.3) / 0.5, 0, 1).toFixed(3);
  };
  const run = (to: 0 | 1) => {
    cancelAnimationFrame(morph.current.raf);
    const curve = to === 1 ? MORPH_IN : MORPH_OUT;
    const p0 = morph.current.p, op0 = morph.current.op, op1 = to === 1 ? 1 : 0, t0 = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - t0) / curve.ms), c = curve.ease(t);
      place(t >= 1 ? to : p0 + (to - p0) * c, clamp(op0 + (op1 - op0) * c, 0, 1));
      if (t < 1) morph.current.raf = requestAnimationFrame(frame);
    };
    morph.current.raf = requestAnimationFrame(frame);
  };

  useLayoutEffect(() => {
    // Open: the glass starts as the label, the blur rises from a smaller ellipse (prototype morphIn).
    place(0, 0.5);
    run(1);
    const rise = blur.current?.animate([{ opacity: 0, transform: 'scale(0.55)' }, { opacity: 1, transform: 'none' }],
      { duration: 380, easing: 'cubic-bezier(.2,1,.3,1)' });
    const f = setTimeout(() => slider.current?.focus({ preventScroll: true }), 60);
    return () => { clearTimeout(f); cancelAnimationFrame(morph.current.raf); rise?.cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (!closing) return;
    // Close: the glass shrinks back into the label where it is now; the blur fades and shrinks (prototype closePicker).
    const label = labelFor(conv, stageOf(capsule.current) ?? null);
    const lr = label?.getBoundingClientRect();
    if (lr && lr.width > 0) from.current = anchorRel(lr);
    run(0);
    const b = blur.current;
    if (b) {
      const cs = getComputedStyle(b);
      const op = cs.opacity, tf = cs.transform === 'none' ? 'none' : cs.transform;
      b.getAnimations().forEach(a => a.cancel());
      b.animate([{ opacity: op, transform: tf }, { opacity: 0, transform: 'scale(0.7)' }],
        { duration: CLOSE_MS, easing: 'ease-in', fill: 'forwards' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing]);

  // At rest the glass sits in its slot after every render, so nothing that changes the column above it (the catalog
  // arriving while open, say) can leave the capsule over the row (W6-12).
  useLayoutEffect(() => {
    if (!closing && morph.current.p === 1) place(1, morph.current.op);
  });
  useLayoutEffect(() => {
    if (pend) { setFading(null); return undefined; }
    if (!lastPend.current) return undefined;
    setFading(lastPend.current);
    lastPend.current = null;
    const t = setTimeout(() => setFading(null), 220); // .ocp-cur-set's 0.2 s fade, then the words go
    return () => clearTimeout(t);
  }, [pend]);

  // ----- roll (teleprompter word): only when the level of the same model changes -----
  const rollRef = useRef<{ model: string; effort: string; roll: Roll | null; n: number } | null>(null);
  const rk = rollRef.current ?? { model: key, effort, roll: null, n: 0 };
  let roll: Roll | null = rk.roll;
  if (rk.model === key && rk.effort !== effort) {
    roll = { from: rk.effort, dir: model.efforts.indexOf(effort) > model.efforts.indexOf(rk.effort) ? 'up' : 'down', n: rk.n + 1 };
  } else if (rk.model !== key) roll = null;
  const rollN = roll ? roll.n : rk.n;
  useLayoutEffect(() => { rollRef.current = { model: key, effort, roll, n: rollN }; });
  const ab = roll ? (roll.n % 2 ? 'a' : 'b') : '';
  const rollIn = roll ? letters(effort, `ocp-rin-${roll.dir}-${ab}`, 24) : letters(effort, 'ocp-rstatic', 0);
  const rollOut = roll ? letters(roll.from, `ocp-rout-${roll.dir}-${ab}`, 5) : [];

  // ----- lyrics (prototype lyricsVM) -----
  const c = lyricOrder.findIndex(m => modelKey(m) === key);
  const lines = lyricOrder.map((m, i) => {
    const isCur = i === c, ok = !daybreak || worksWithDaybreak(modelKey(m));
    let ly: number, o = 1, b = 0, sc = 1;
    if (isCur) ly = focusY;
    else if (!scroll) ly = ys[modelKey(m)];
    else if (i < c) {
      let gaps = 0;
      for (let k = i + 1; k <= c; k++) if (major(lyricOrder[k - 1]) !== major(lyricOrder[k])) gaps++;
      const dd = c - i;
      ly = focusY - FOCUS_GAP - dd * LH - gaps * GAP;
      o = Math.max(0, 1 - 0.17 * (dd - 1)); b = Math.min(4, 0.8 * (dd - 1)); sc = 1 - 0.015 * dd;
      if (ly < -LH * 0.6) o = 0;
    } else { const dd = i - c; ly = focusY + FOCUS_H + 8 + (dd - 1) * LH; o = 0; b = 3; }
    const rem = effortFor(m, memory[m.id ?? m.name] ?? '');
    const sn = splitName(m.name);
    return { m, i, isCur, ok, y: Math.round(ly), o, b, sc, rem, ver: sn.ver, name: sn.name };
  });

  // ----- slider and speed -----
  const dragging = (w: Which) => drag?.which === w;
  const stretch = (w: Which, k: number): [number, number] => {
    if (!drag || drag.which !== w) return [1, 1];
    const s = Math.min(Math.abs(drag.v) / 1600, 0.32);
    return [+(k * (1 + s)).toFixed(3), +(k * (1 - s * 0.45)).toFixed(3)];
  };
  const ex = stopsX(model.efforts.length), effIdx = model.efforts.indexOf(effort);
  const knobX = dragging('effort') ? drag!.x : ex[effIdx] ?? SLIDER_W / 2;
  const hasU = model.efforts.length > 1 && model.efforts[model.efforts.length - 1] === ULTRA;
  const isUltra = effort === ULTRA;
  const [esx, esy] = stretch('effort', 1.18), [lsx, lsy] = stretch('speed', 1.06);
  const lensX = dragging('speed') ? drag!.x : SPEED_X[speed - 1];
  const caption = note ? t('Daybreak · switched from {model}', { model: note.trim() })
    : live ? t('Selection saved locally') : isUltra ? t('Uses your limits faster') : '';
  if (pend) lastPend.current = { name: model.name, effort };
  const switchTo = pend ? { name: model.name, effort } : fading;

  const keep = (e: { preventDefault(): void }) => e.preventDefault(); // a press on a line or button keeps the focus
  const onCatch = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (performance.now() - dragEndedAt.current < 120) return;
    if (oc().overlay.kind !== 'none') oc().closeOverlay();
    swallowThisClick();
  };
  const v = (o: Record<string, string | number>) => o as CSSProperties;

  return (
    <div ref={root} className={`ocp-root${closing ? ' closing' : ''}`} data-model-picker={conv} onWheel={onWheel}>
      <div className="ocp-catch" data-overlay-catch="modelPicker" onPointerDown={onCatch}
        onContextMenu={e => { e.preventDefault(); onCatch(e as unknown as PointerEvent); }} />
      <div ref={blur} className="ocp-blur oc-overlay-backdrop" aria-hidden
        style={{ left: left - 210, top: top - 190, width: W + 420, height: height + 330 }} />
      <div className={`ocp-mpk${closing ? ' out' : ''}${daybreak ? ' db-on' : ''}`} role="dialog"
        aria-label={t('Model, reasoning and speed')} style={{ left, top }} onPointerDown={onCatch}>
        <div className={`ocp-lyrics${scroll ? ' scrolling' : ''}`} role="listbox" aria-label={t('Model')} style={{ height: lyH }}>
          {lines.map(l => (
            <button key={modelKey(l.m)} type="button" role="option" tabIndex={-1} data-model={l.m.name} data-model-id={l.m.id}
              className={['ocp-lyric', l.isCur && 'cur', l.isCur && pend && 'pend', !l.ok && 'no', l.o <= 0 && 'gone']
                .filter(Boolean).join(' ')}
              aria-selected={l.isCur} disabled={!l.ok && !l.isCur}
              title={l.ok ? modelTitle(l.m) : t('{model} isn’t available with Daybreak', { model: l.m.name })}
              style={v({ '--i': lyricOrder.length - 1 - l.i, '--y': `${l.y}px`, '--o': l.o.toFixed(2), '--b': `${l.b.toFixed(1)}px`, '--sc': l.sc.toFixed(3) })}
              onPointerDown={e => { e.stopPropagation(); keep(e); }} onMouseDown={keep}
              onClick={() => { setScroll(false); pickModel(modelKey(l.m)); }}>
              {l.ver && <span className="ocp-ly-ver">{l.ver}</span>}
              <span className={`ocp-ly-name${l.isCur && roll ? ` ocp-jolt-${ab}` : ''}`}>{l.name}</span>
              {!l.isCur && l.ok && <span className={`ocp-ly-rem${l.rem === ULTRA ? ' ultra' : ''}`}>{effortText(l.rem)}</span>}
              {l.isCur && (
                <span className="ocp-ly-effort ocp-roll">
                  <span className="ocp-roll-layer">
                    {rollOut.map((ch, k) => <span key={k} className={`ocp-rc ${ch.cls}`} style={v({ '--d': `${ch.d}ms`, color: ch.col })}>{ch.ch}</span>)}
                  </span>
                  <span className="ocp-roll-layer">
                    {rollIn.map((ch, k) => <span key={k} className={`ocp-rc ${ch.cls}`} style={v({ '--d': `${ch.d}ms`, color: ch.col })}>{ch.ch}</span>)}
                  </span>
                </span>
              )}
              {l.isCur && speed > 1 && <Bolt speed={speed} className="ocp-ly-bolt" height={20} />}
              {daybreak && l.ok && !l.isCur && <i className="ocp-i ocp-i-dawn ocp-dawn-sym ocp-ly-db" aria-label={t('Works with Daybreak')} />}
              {!l.ok && <span className="ocp-ly-note">{t('Not with Daybreak')}</span>}
            </button>
          ))}
        </div>
        {/* W6-12: both sets of the row stay mounted in one grid cell and cross-fade in place; the row itself plays its
            entrance once, at open (a switch used to swap its animation, so Cancel replayed the rise from 18 px lower,
            through the capsule). */}
        <div className="ocp-cur" data-row={pend ? 'confirm' : 'rest'}>
          <div className="ocp-cur-set ocp-cur-rest" inert={!!pend} aria-hidden={!!pend || undefined}>
            <span className={`ocp-caption${!note && isUltra ? ' ultra' : ''}`}>{caption}</span>
            {override && (
              <button type="button" className="ocp-icon" aria-label={t('Reset to This Chat’s Settings')} title={t('Reset to This Chat’s Settings')}
                onPointerDown={e => { e.stopPropagation(); keep(e); }} onMouseDown={keep} onClick={reset}>
                <i className="ocp-i ocp-i-reset" />
              </button>
            )}
            <button type="button" className="ocp-db" disabled={!canDaybreak} role="switch" aria-checked={daybreak} aria-label="Daybreak"
              title={live ? (canDaybreak ? t('Daybreak availability is reported by Core. Your choice is saved locally.') : t('Daybreak is unavailable for this catalog.')) : daybreak ? t('Daybreak is on for your next message. Click to turn it off.')
                : t('Daybreak: more permissive capabilities for approved security work. Works with GPT-6 Sol, GPT-6 Luna and GPT-5.6 Terra.')}
              onPointerDown={e => { e.stopPropagation(); keep(e); }} onMouseDown={keep} onClick={toggleDaybreak}>
              <i className="ocp-i ocp-i-dawn" /><span>Daybreak</span>
            </button>
          </div>
          <div className="ocp-cur-set ocp-cur-confirm" inert={!pend} aria-hidden={!pend || undefined}>
            {switchTo && (
              <>
                <button type="button" className="ocp-switch" data-switch-to={pend ? model.name : undefined} aria-keyshortcuts="Enter"
                  onPointerDown={e => { e.stopPropagation(); keep(e); }} onMouseDown={keep} onClick={confirm}>
                  <span className="ocp-switch-t">{t('Switch to {model} · {effort}', { model: switchTo.name, effort: effortText(switchTo.effort) })}</span>
                  <span className="ocp-switch-key" aria-hidden>⏎</span>
                </button>
                <button type="button" className="ocp-cancel" onPointerDown={e => { e.stopPropagation(); keep(e); }}
                  onMouseDown={keep} onClick={() => { setNote(''); setPend(null); }}>{t('Cancel')}</button>
              </>
            )}
          </div>
        </div>
        <div ref={slot} className="ocp-cap-slot" />
        <div ref={capsule} className="ocp-capsule" onPointerDown={e => e.stopPropagation()}>
          <div ref={slider} className={`ocp-slider${isUltra ? ' ultra' : ''}${dragging('effort') ? ' active' : ''}`} tabIndex={0}
            role="slider" aria-label={t('Reasoning')} aria-valuemin={0} aria-valuemax={Math.max(0, model.efforts.length - 1)} aria-valuenow={Math.max(0, effIdx)} aria-disabled={!model.efforts.length || undefined}
            aria-valuetext={effortText(effort)} title={t('Reasoning: {effort}', { effort: effortText(effort) })} onPointerDown={e => startDrag('effort', e)}>
            <span className="ocp-slider-track" style={{ width: SLIDER_W }} />
            {hasU && !isUltra && (
              <span className="ocp-ultra-hint" style={{ left: ex[ex.length - 2], width: SLIDER_W - ex[ex.length - 2] }} />
            )}
            <span className="ocp-slider-fill" style={{ width: knobX }} />
            {ex.map((x, i) => <span key={i} className={`ocp-slider-tick${x < knobX - 6 ? ' on' : ''}`} style={{ left: x }} />)}
            <span className="ocp-slider-knob" style={v({ left: knobX, '--sx': esx, '--sy': esy })} />
          </div>
        </div>
        <div className={`ocp-speed ocp-speed-${speed}${dragging('speed') ? ' active' : ''}`} tabIndex={0} role="slider"
          aria-label={t('Speed')} aria-valuemin={1} aria-valuemax={speeds.at(-1)} aria-disabled={speeds.length <= 1 || undefined} aria-valuenow={speed} aria-valuetext={speedText(speed)}
          title={t('Speed: {speed}', { speed: speedText(speed) })}
          onPointerDown={e => { e.stopPropagation(); startDrag('speed', e); }}>
          <span className="ocp-speed-lens" style={v({ left: lensX, '--sx': lsx, '--sy': lsy })} />
          {speeds.map(k => (
            <span key={k} className={`ocp-bolt ${k <= speed ? 'lit' : 'off'}`} style={{ left: SPEED_X[k - 1] }}><i /></span>
          ))}
        </div>
        <div className={`ocp-speed-name ocp-speed-${speed}`}>{speedText(speed)}</div>
      </div>
    </div>
  );
}
