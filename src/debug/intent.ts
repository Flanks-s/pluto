import { register } from './api';

export const INTENT = { on: false };

export interface IntentRect { x: number; y: number; w: number; h: number }
/** One meant change in one frame. `p`: the element's rect in its previous record (moves: the change is p ∪ r). */
export interface IntentEntry { id: number; r: string; src: 'hook' | 'span' | 'auto' | 'scroll' | 'dom'; d: string; x: number; y: number; w: number; h: number; p?: IntentRect }
/** One frame: `tm` performance.now() when the frame's first mark came (or the intent loop's frame time), `tf` when it
 *  was read, `raf` the rAF timestamp of the frame if the loop saw it. */
export interface IntentFrame { n: number; tm: number; tf: number; raf: number; e: IntentEntry[] }

const MAX = 40000;
let buf: IntentFrame[] = [];
let seq = 0;
type Pend = { el?: Element; rect?: IntentRect; key: Element | string; r: Set<string>; src: IntentEntry['src'] };
const pend = new Map<Element | string, Pend>();
const spans = new Map<Element, { r: string; until: number }>();
const prev = new WeakMap<Element, IntentRect>();
const prevKey = new Map<string, IntentRect>();
const ids = new WeakMap<Element, number>();
let nextId = 1;
let frameT = NaN;
let rafT = NaN;
let queued = false;
let raf = 0;
let mo: MutationObserver | null = null;
const ch = typeof MessageChannel === 'function' ? new MessageChannel() : null;

const idOf = (el: Element) => { let v = ids.get(el); if (!v) { v = nextId++; ids.set(el, v); } return v; };
const r1 = (v: number) => Math.round(v * 10) / 10;
function desc(el: Element): string {
  try {
    const cls = typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    const col = el.closest<HTMLElement>('[data-col]')?.dataset.col ?? (el as HTMLElement).dataset?.ocConv ?? '';
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${col ? ' @' + col.slice(0, 8) : ''}`;
  } catch { return '?'; }
}

function begin() {
  if (Number.isNaN(frameT)) frameT = performance.now();
  if (!queued) {
    queued = true;
    if (ch) ch.port2.postMessage(0); else setTimeout(flush, 0);
  }
}
function add(key: Element | string, reason: string, src: IntentEntry['src'], el?: Element, rect?: IntentRect) {
  const p = pend.get(key);
  if (p) { p.r.add(reason); if (src === 'hook') p.src = 'hook'; if (rect) p.rect = rect; return; }
  pend.set(key, { key, el, rect, r: new Set([reason]), src });
}

/** `el` is meant to change this frame, or in every frame for the next `ms` (a compositor animation we started). */
export function intentMark(el: Element | null | undefined, reason: string, ms = 0) {
  if (!INTENT.on || !el) return;
  try {
    begin();
    add(el, reason, 'hook', el);
    if (ms > 0) {
      const until = performance.now() + ms, s = spans.get(el);
      if (!s || s.until < until) spans.set(el, { r: reason, until });
      loop();
    }
  } catch { /* never breaks the app */ }
}

/** A part of the window (CSS px) is meant to change this frame; `key` names it across frames (its previous rect). */
export function intentRect(key: string, x: number, y: number, w: number, h: number, reason: string) {
  if (!INTENT.on) return;
  try { begin(); add(key, reason, 'hook', undefined, { x, y, w, h }); } catch { /* idem */ }
}

/** Everything that belongs to column `id` moves this frame (ARCHITECTURE rule 2): its clip, separator, header planet,
 *  title capsule and Dock bar. */
export function intentColumn(id: string, reason: string) {
  if (!INTENT.on) return;
  try {
    const q = CSS.escape(id);
    for (const el of document.querySelectorAll(`.oc-stage-organic .oc-col-clip[data-col="${q}"], [data-sep="${q}"], `
      + `[data-oc-conv="${q}"][data-oc-part="bar"], [data-oc-conv="${q}"][data-oc-part="header-orb"], [data-oc-conv="${q}"][data-oc-part="title"]`)) {
      begin();
      add(el, reason, 'hook', el);
    }
  } catch { /* idem */ }
}

/** A text layer's two feather bands (bleed.ts): `top` px below its top edge and `bot` px above its bottom edge, each
 *  starting `gap` px off that edge and `band` px wide. Only the bands change when the feather changes. */
export function intentBands(el: Element, top: number, bot: number, gap: number, band: number, reason: string) {
  if (!INTENT.on) return;
  try {
    const b = el.getBoundingClientRect();
    const k = `bands#${idOf(el)}`;
    begin();
    add(`${k}:top`, `${reason} (top band)`, 'hook', undefined, { x: r1(b.x), y: r1(b.y + top + gap - 12), w: r1(b.width), h: r1(band + 12) });
    add(`${k}:bot`, `${reason} (bottom band)`, 'hook', undefined, { x: r1(b.x), y: r1(b.bottom - bot - gap - band), w: r1(b.width), h: r1(band + 12) });
  } catch { /* idem */ }
}

function rectOf(el: Element): IntentRect | null {
  if (!el.isConnected) return null;
  const b = el.getBoundingClientRect();
  if (b.width * b.height > 0 || !el.firstElementChild) return { x: r1(b.x), y: r1(b.y), w: r1(b.width), h: r1(b.height) };
  // A zero-size wrapper (a satellite's orbit, oc-sat-x / -y): what it moves is its content; take their box.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
  for (const c of el.querySelectorAll('*')) {
    const r = c.getBoundingClientRect();
    if (r.width * r.height <= 0) continue;
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
    if (++n >= 24) break;
  }
  return n ? { x: r1(x0), y: r1(y0), w: r1(x1 - x0), h: r1(y1 - y0) } : { x: r1(b.x), y: r1(b.y), w: 0, h: 0 };
}

function flush() {
  queued = false;
  if (!INTENT.on) { pend.clear(); frameT = NaN; return; }
  try {
    const now = performance.now();
    for (const [el, s] of spans) {
      if (s.until < now || !el.isConnected) spans.delete(el);
      else if (!pend.has(el)) add(el, s.r, 'span', el);
    }
    // Running animations (ours, CSS's, Motion's): their targets change every frame they run.
    try {
      for (const a of document.getAnimations()) {
        if (a.playState !== 'running') continue;
        const t = (a.effect as KeyframeEffect | null)?.target ?? null;
        if (!t || pend.has(t)) continue;
        const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? (a.id || 'waapi');
        add(t, `anim:${name}`, 'auto', t);
      }
    } catch { /* idem */ }
    const e: IntentEntry[] = [];
    for (const p of pend.values()) {
      let r: IntentRect | null, pr: IntentRect | undefined, id: number, d: string;
      if (p.el) { r = rectOf(p.el); pr = prev.get(p.el); id = idOf(p.el); d = desc(p.el); if (r) prev.set(p.el, r); }
      else { r = p.rect ?? null; pr = prevKey.get(p.key as string); id = 0; d = String(p.key); if (r) prevKey.set(p.key as string, r); }
      if (!r) continue;
      const ent: IntentEntry = { id, r: [...p.r].join(' | '), src: p.src, d, ...r };
      if (pr && (pr.x !== r.x || pr.y !== r.y || pr.w !== r.w || pr.h !== r.h)) ent.p = pr;
      e.push(ent);
    }
    if (e.length) buf.push({ n: seq++, tm: Math.round(frameT * 100) / 100, tf: Math.round(now * 100) / 100, raf: rafT, e });
    if (buf.length > MAX) buf.splice(0, buf.length - MAX);
  } catch { /* idem */ }
  pend.clear();
  frameT = NaN;
  rafT = NaN;
}

/** While on: a frame callback every frame, so spans and running animations are read in every frame they change. */
function loop() {
  if (raf || !INTENT.on) return;
  raf = requestAnimationFrame(t => {
    raf = 0;
    if (!INTENT.on) return;
    rafT = Math.round(t * 100) / 100;
    if (Number.isNaN(frameT)) frameT = performance.now();
    begin();
    loop();
  });
}

/** CSS :hover looks are ours too: the control the pointer enters or leaves may change for its transition's length. */
function onHover(ev: Event) {
  const t = ev.target instanceof Element ? ev.target.closest('button, a, [role="button"], [data-head-cap], [data-dock-orb], [data-hover]') : null;
  if (t) intentMark(t, `hover: ${ev.type === 'pointerover' ? 'in' : 'out'}`, 320);
}

function onScroll(ev: Event) {
  const t = ev.target;
  const el = t instanceof Element ? t : document.scrollingElement;
  if (el) { begin(); add(el, `scroll`, 'scroll', el); }
}

/** Turns the recording on or off; returns whether it is on. */
export function setIntent(on: boolean): boolean {
  if (on === INTENT.on) return on;
  INTENT.on = on;
  try {
    if (on) {
      ch && (ch.port1.onmessage = flush);
      document.addEventListener('scroll', onScroll, { capture: true, passive: true });
      document.addEventListener('pointerover', onHover, { capture: true, passive: true });
      document.addEventListener('pointerout', onHover, { capture: true, passive: true });
      mo = new MutationObserver(list => {
        for (const m of list) {
          const n = m.target.nodeType === 1 ? (m.target as Element) : m.target.parentElement;
          // the nearest block: a transcript row, a paragraph, a list item, or the node itself
          const el = n?.closest('[data-row], [data-msg], p, li, pre, .oc-row, .oc-msg') ?? n;
          if (el && !el.closest('#oc-intent-ignore')) { begin(); add(el, `dom:${m.type}`, 'dom', el); }
        }
      });
      mo.observe(document.getElementById('root') ?? document.body, { subtree: true, childList: true, characterData: true });
      loop();
    } else {
      document.removeEventListener('scroll', onScroll, { capture: true });
      document.removeEventListener('pointerover', onHover, { capture: true });
      document.removeEventListener('pointerout', onHover, { capture: true });
      mo?.disconnect();
      mo = null;
      cancelAnimationFrame(raf);
      raf = 0;
      spans.clear();
    }
  } catch { /* idem */ }
  return INTENT.on;
}

/** The recorded frames since the last drain (and clears them); `meta` for the comparison. */
function drain() {
  const out = { meta: { dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, origin: performance.timeOrigin, now: performance.now() }, frames: buf };
  buf = [];
  return out;
}

declare global { interface Window { __ocIntent?: { on: (v?: boolean) => boolean; drain: typeof drain; size: () => number } } }
function expose() {
  try {
    window.__ocIntent = { on: v => (typeof v === 'boolean' ? setIntent(v) : INTENT.on), drain, size: () => buf.length };
  } catch { /* idem */ }
}
if (typeof window !== 'undefined' && typeof location !== 'undefined') {
  try {
    register('intent.on', (v?: unknown) => { expose(); return setIntent(v !== false); });
    register('intent.drain', () => drain());
    if (new URLSearchParams(location.search).get('intent') === '1') { expose(); setIntent(true); }
  } catch { /* idem */ }
}
