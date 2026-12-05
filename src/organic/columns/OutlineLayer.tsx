import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { columnMotion, liveColumn, type ColumnLive } from '../layout/columnMotion';
import { HEADER, BRIEF } from '../layout/geometry';
import { onOutline, outlineCols, outlineMounted, setOutlineView } from './outline';
import { toLocal } from './flights';
import './outline.css';

const INSET = 6, CORNER = 18, EDGE = INSET + CORNER, DASH = 12;
const BAND_TOP = 20, BAND_BOT = 16;
const INK = {
  full: 0.08, worked: 0.05, bubble: 0.09, block: 0.045, image: 0.06,
  old: 0.075, current: 0.14, me: 0.06, note: 0.05, card: 0.08, state: 0.1,
  word: 0.12, goal: 0.08, plus: 0.1, ph: 0.08, chip: 0.08, send: 0.07,
} as const;
const GREEN = 'rgba(74, 230, 114, .28)';
const ink = (a: number) => `rgba(var(--oc-ink-rgb), ${a})`;
const END = { isl: 22, cap: 16 } as const;
const BLOCKS = '.oc-user-bubble, .oc-code, .oc-md-table, .oc-card, .oc-request-record, .oc-err, .oc-diff, .oc-shell, '
  + '.oc-note-hook-text, .oc-chead.full .oc-cw';
const IMAGES = 'img, video, canvas, .oc-chead.mini .oc-cw';
/** Text not drawn as bars: inside an image, decorative copies, icons. */
const SKIP = `${IMAGES}, [aria-hidden="true"], svg, .oc-sb, .oc-scroll-edge`;

const r1 = (v: number) => Math.round(v * 10) / 10;
const px = (v: number) => `${r1(v)}px`;
const smooth = (x: number) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };

type Form = 'full' | 'brief';
interface Sil { html: string; rest: number }
const silCache = new Map<string, Partial<Record<Form, Sil>>>();

interface Std { root: HTMLElement; l: HTMLElement; r: HTMLElement; clip: HTMLElement; strip: HTMLElement; e: number }
interface Built {
  id: string;
  anchor: 'left' | 'right';
  root: HTMLDivElement;
  s: HTMLElement; f: HTMLElement;
  sideL: HTMLElement; sideR: HTMLElement; hclip: HTMLElement; hstrip: HTMLElement;
  bclip: HTMLElement; bars: HTMLElement; forms: Record<Form, HTMLElement>; has: Record<Form, boolean>;
  rest: Record<Form, number>;
  cap: Std; isl: Std; comp: Std & { h: number };
  words: HTMLElement; rowC: HTMLElement; rowR: HTMLElement; row2: HTMLElement;
  /** The window width / height the pieces are laid out for (a clip window spans the window). */
  W: number; vh: number;
}
const built = new Map<string, Built>();
let layer: HTMLDivElement | null = null;
let offFrame: (() => void) | null = null;

// ---- Measuring (once, at the click; reads only) ----

/** The laid-out lines of a form's text inside [header + 20, composer - 16], and its bubbles, cards and images. */
function measureForm(clip: HTMLElement, form: Form, vh: number): Sil | null {
  const el = clip.querySelector<HTMLElement>(form === 'full' ? ':scope > .oc-col-full' : ':scope > .oc-col-brief');
  if (!el || el.style.display === 'none') return null;
  const text = el.querySelector<HTMLElement>(form === 'full' ? '.oc-tr-scroll' : '.oc-brief-sheet');
  const num = (k: string, d: number) => {
    const v = parseFloat(text?.style.getPropertyValue(k) ?? '');
    return Number.isFinite(v) ? v : d;
  };
  const top = num('--oc-bf-top', form === 'full' ? HEADER.full.capsuleTop + HEADER.full.capsuleHeight : 184) + BAND_TOP;
  const bottom = vh - num('--oc-bf-bot', 80) - BAND_BOT;
  const cr = clip.getBoundingClientRect();
  const parts: string[] = [];
  const box = (b: { x: number; y: number; w: number; h: number }, radius: string, bg: string) =>
    parts.push(`<i style="left:${px(b.x)};top:${px(b.y)};width:${px(b.w)};height:${px(b.h)};`
      + `border-radius:${radius};background:${bg}"></i>`);
  const inside = (y: number, h: number) => y >= top && y + h <= bottom;
  for (const [sel, a] of [[BLOCKS, INK.block], [IMAGES, INK.image]] as const) {
    for (const b of el.querySelectorAll<HTMLElement>(sel)) {
      const r = b.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const q = toLocal(r, el, cr);
      if (!inside(q.y, q.h)) continue;
      box(q, getComputedStyle(b).borderRadius || '0px', ink(a));
    }
  }
  // Lines: every text node's line boxes, merged per line of its block (one bar from the line's start to its end).
  const fs = new Map<Element, { size: number; bg: string } | null>();
  const style = (p: Element) => {
    let v = fs.get(p);
    if (v !== undefined) return v;
    v = p.closest(SKIP) ? null : { size: parseFloat(getComputedStyle(p).fontSize) || 14, bg: inkOf(p, form) };
    fs.set(p, v);
    return v;
  };
  const lines: { key: Element; x0: number; x1: number; cy: number; h: number; bg: string }[] = [];
  const range = document.createRange();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.nodeValue || !/\S/.test(n.nodeValue)) continue;
    const p = n.parentElement;
    const st = p ? style(p) : null;
    if (!p || !st) continue;
    const key = p.closest('p, li, h1, h2, h3, h4, h5, h6, pre, td, th, .oc-bl, .oc-user-bubble, div') ?? p;
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      const q = toLocal(r, el, cr);
      if (!inside(q.y, q.h)) continue;
      const cy = q.y + q.h / 2, h = Math.max(2, Math.round(st.size * 0.6));
      const same = lines.find(l => l.key === key && Math.abs(l.cy - cy) < 3);
      if (same) {
        same.x0 = Math.min(same.x0, q.x);
        same.x1 = Math.max(same.x1, q.x + q.w);
        same.h = Math.max(same.h, h);
      } else lines.push({ key, x0: q.x, x1: q.x + q.w, cy, h, bg: st.bg });
    }
  }
  for (const l of lines) box({ x: l.x0, y: l.cy - l.h / 2, w: Math.max(l.h, l.x1 - l.x0), h: l.h }, px(l.h / 2), l.bg);
  return { html: parts.join(''), rest: restOf(liveColumn(clip.dataset.col ?? ''), form) };
}

/** The layer's offset that stays at rest (flights.ts applyBodyLayer `rest`): the full form's header variant. */
function restOf(g: ColumnLive | undefined, form: Form): number {
  return g && form === 'full' ? g.fullBody.y - (HEADER.full.contentTop - 18) : 0;
}

function inkOf(p: Element, form: Form): string {
  if (form === 'full') {
    if (p.closest('.oc-user-bubble, .oc-user')) return ink(INK.bubble);
    if (p.closest('.oc-worked, .oc-live, .oc-note-worked, .oc-note-date, .oc-note-center')) return ink(INK.worked);
    return ink(INK.full);
  }
  const state = p.closest('.oc-bl-state');
  if (state) return state.classList.contains('green') ? GREEN : ink(INK.state);
  if (p.closest('.oc-chead')) return ink(INK.card);
  if (p.closest('.oc-bl.me')) return ink(INK.me);
  if (p.closest('.oc-bl-note')) return ink(INK.note);
  const dim = p.closest<HTMLElement>('.oc-bw')?.dataset.dim;
  if (dim === 'dim' || dim === 'out' || p.closest('[data-summary-old="true"]')) return ink(INK.old);
  return ink(INK.current);
}

/** The words of the title capsule / island as bars and circles, measured in the form it has now. Row one (the lead,
 *  the title, the chevron, the count) sits at the same height in both forms: what is left of the title keeps its
 *  place from the box's left edge, what is right of it from its right edge, the title from its centre (so they stay
 *  inside a box that narrows into the capsule or widens into the island). Row two is the island's goal (centred). */
type Words = { l: string; c: string; r: string; row2: string };
function measureWords(id: string): Words {
  const out = { l: [] as string[], c: [] as string[], r: [] as string[], row2: [] as string[] };
  const cap = document.querySelector<HTMLElement>(
    `.oc-stage-organic .oc-head-capbox > [data-head-cap="${CSS.escape(id)}"]`);
  if (!cap) return { l: '', c: '', r: '', row2: '' };
  const b = cap.getBoundingClientRect(), cx = b.left + b.width / 2;
  type R = { left: number; top: number; width: number; height: number };
  const put = (row: keyof typeof out, r: R, round: boolean, a: number) => {
    if (r.width < 1 || r.height < 1) return;
    const h = round ? Math.min(r.width, r.height) : Math.max(2, Math.round(r.height * 0.55));
    const w = round ? h : r.width, x = round ? r.left + (r.width - h) / 2 : r.left, y = r.top + (r.height - h) / 2;
    const ox = row === 'l' ? b.left : row === 'r' ? b.left + b.width : cx;
    out[row].push(`<i style="left:${px(x - ox)};top:${px(y - b.top)};width:${px(w)};height:${px(h)};`
      + `border-radius:${px(h / 2)};background:${ink(a)}"></i>`);
  };
  const textRect = (el: Element | null) => {
    if (!el) return null;
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    return r.width > 0 ? r : null;
  };
  const one = (sel: string) => cap.querySelector(`:scope > ${sel}`);
  const side = (r: R) => (r.left + r.width / 2 < cx ? 'l' : 'r');
  const lead = one('.oc-head-lead');
  if (lead) put('l', lead.getBoundingClientRect(), true, INK.word);
  const title = textRect(one('.oc-head-title'));
  if (title) put('c', title, false, INK.word);
  const chev = one('.oc-head-chev');
  if (chev) {
    const r = chev.getBoundingClientRect();
    const k = { left: r.left, top: r.top + (r.height - 10) / 2, width: r.width, height: 10 };
    put(side(k), k, true, INK.word);
  }
  const act = textRect(one('.oc-head-activity'));
  if (act) put(side(act), act, false, INK.word);
  const goal = one('.oc-head-goal');
  const mark = goal?.querySelector('svg');
  if (mark) put('row2', mark.getBoundingClientRect(), true, INK.word);
  const gl = goal ? [...goal.children].filter(c => c.tagName.toLowerCase() !== 'svg') : [];
  const gr = gl.map(textRect).filter((r): r is DOMRect => !!r);
  if (gr.length) {
    const l = Math.min(...gr.map(r => r.left)), t = Math.min(...gr.map(r => r.top));
    put('row2', { left: l, top: t, width: Math.min(Math.max(...gr.map(r => r.right)) - l, b.left + b.width - l - 12),
      height: Math.max(...gr.map(r => r.bottom)) - t }, false, INK.goal);
  }
  return { l: out.l.join(''), c: out.c.join(''), r: out.r.join(''), row2: out.row2.join('') };
}

// ---- Building ----
const std = (cls: string) => `<div class="oc-ol-std ${cls}"><i class="oc-ol-end l"></i><i class="oc-ol-end r"></i>`
  + '<div class="oc-ol-dclip"><div class="oc-ol-dstrip"><i class="t"></i><i class="b"></i></div></div></div>';

function build(id: string, anchor: 'left' | 'right'): { s: HTMLElement; f: HTMLElement } | null {
  if (!layer) return null;
  try {
    drop(id);
    const vw = window.innerWidth, vh = window.innerHeight;
    const clip = document.querySelector<HTMLElement>(`.oc-stage-organic .oc-col-clip[data-col="${CSS.escape(id)}"]`);
    const cache = silCache.get(id) ?? {};
    const sil: Partial<Record<Form, Sil>> = {};
    for (const form of ['full', 'brief'] as const) {
      const m = clip ? measureForm(clip, form, vh) : null;
      if (m) cache[form] = m;
      if (cache[form]) sil[form] = cache[form];
    }
    silCache.set(id, cache);
    const words = measureWords(id);
    const bar = document.querySelector<HTMLElement>(`.oc-stage-organic [data-bar="${CSS.escape(id)}"]`);
    const bh = bar
      ? (bar.style.height ? parseFloat(bar.style.height) : parseFloat(bar.style.getPropertyValue('--bar-h'))) || 48
      : 48;
    const g = liveColumn(id);
    const capH = g && g.split > 0.5 ? HEADER.split.capsuleHeight : HEADER.full.capsuleHeight;
    const root = document.createElement('div');
    root.className = 'oc-ol-col';
    root.dataset.olCol = id;
    root.dataset.anchor = anchor;
    const e2 = bh / 2;
    root.innerHTML = '<div class="oc-ol-f">'
      + '<div class="oc-ol-side l"><i class="oc-ol-cn tl"></i><i class="oc-ol-cn bl"></i><i class="oc-ol-ev"></i></div>'
      + '<div class="oc-ol-side r"><i class="oc-ol-cn tr"></i><i class="oc-ol-cn br"></i><i class="oc-ol-ev"></i></div>'
      + '<div class="oc-ol-hclip"><div class="oc-ol-hstrip"><i class="t"></i><i class="b"></i></div></div></div>'
      + '<div class="oc-ol-s"><div class="oc-ol-bclip"><div class="oc-ol-bars">'
      + `<div class="oc-ol-form" data-form="full">${sil.full?.html ?? ''}</div>`
      + `<div class="oc-ol-form" data-form="brief">${sil.brief?.html ?? ''}</div></div></div>`
      + std('cap') + std('isl')
      + `<div class="oc-ol-words"><div class="oc-ol-row l">${words.l}</div><div class="oc-ol-row c">${words.c}</div>`
      + `<div class="oc-ol-row r">${words.r}</div><div class="oc-ol-row r2">${words.row2}</div></div>`
      + '<div class="oc-ol-std comp">'
      + '<div class="oc-ol-end l"><i class="arc"></i><i class="plus"></i><i class="ph"></i></div>'
      + '<div class="oc-ol-end r"><i class="arc"></i><i class="chip"></i><i class="send"></i></div>'
      + '<div class="oc-ol-dclip"><div class="oc-ol-dstrip"><i class="t"></i><i class="b"></i></div></div></div>'
      + '</div>';
    layer.appendChild(root);
    const $ = (sel: string) => root.querySelector<HTMLElement>(sel)!;
    const stdOf = (sel: string, e: number): Std => ({
      root: $(sel), l: $(`${sel} > .oc-ol-end.l`), r: $(`${sel} > .oc-ol-end.r`),
      clip: $(`${sel} > .oc-ol-dclip`), strip: $(`${sel} > .oc-ol-dclip > .oc-ol-dstrip`), e,
    });
    const b: Built = {
      id, anchor, root, s: $('.oc-ol-s'), f: $('.oc-ol-f'),
      sideL: $('.oc-ol-side.l'), sideR: $('.oc-ol-side.r'), hclip: $('.oc-ol-hclip'), hstrip: $('.oc-ol-hstrip'),
      bclip: $('.oc-ol-bclip'), bars: $('.oc-ol-bars'),
      forms: { full: $('.oc-ol-form[data-form="full"]'), brief: $('.oc-ol-form[data-form="brief"]') },
      has: { full: !!sil.full?.html, brief: !!sil.brief?.html },
      rest: { full: sil.full?.rest ?? 0, brief: 0 },
      cap: stdOf('.oc-ol-std.cap', END.cap), isl: stdOf('.oc-ol-std.isl', END.isl),
      comp: { ...stdOf('.oc-ol-std.comp', e2), h: bh },
      words: $('.oc-ol-words'), rowC: $('.oc-ol-row.c'), rowR: $('.oc-ol-row.r'), row2: $('.oc-ol-row.r2'),
      W: 0, vh: 0,
    };
    // Sizes that hold for the episode (written once): the stand-ins' heights and ends, the composer's pieces.
    const size = (s: Std, h: number, r: number) => {
      for (const el of [s.l, s.r]) { el.style.width = px(s.e); el.style.height = px(h); }
      s.l.style.borderRadius = `${px(r)} 0 0 ${px(r)}`;
      s.r.style.borderRadius = `0 ${px(r)} ${px(r)} 0`;
      s.clip.style.height = px(h);
      (s.strip.lastElementChild as HTMLElement).style.top = px(h - 1.5);
    };
    size(b.cap, capH, capH / 2);
    size(b.isl, BRIEF.island.h, BRIEF.island.r);
    size(b.comp, bh, e2);
    for (const el of b.comp.l.children as HTMLCollectionOf<HTMLElement>) {
      el.style.top = px((bh - (el.classList.contains('arc') ? bh : el.classList.contains('plus') ? 14 : 8)) / 2);
    }
    for (const el of b.comp.r.children as HTMLCollectionOf<HTMLElement>) {
      el.style.top = px((bh - (el.classList.contains('arc') ? bh : el.classList.contains('send') ? 30 : 8)) / 2);
    }
    (b.comp.l.firstElementChild as HTMLElement).style.cssText
      += `;width:${px(e2)};height:${px(bh)};border-radius:${px(e2)} 0 0 ${px(e2)}`;
    (b.comp.r.firstElementChild as HTMLElement).style.cssText
      += `;width:${px(e2)};height:${px(bh)};border-radius:0 ${px(e2)} ${px(e2)} 0`;
    built.set(id, b);
    offFrame ??= columnMotion.onFrame(placeAll);
    layout(b, vw, vh);
    place(b);
    return { s: b.s, f: b.f };
  } catch { return null; }
}

/** The pieces that depend on the window's size (clip windows span the window; the bottom corners and straights). */
function layout(b: Built, vw: number, vh: number) {
  const W = DASH * Math.ceil(vw / DASH) + 4 * DASH;
  b.W = W; b.vh = vh;
  for (const side of [b.sideL, b.sideR]) {
    const [, bl, ev] = side.children as HTMLCollectionOf<HTMLElement>;
    bl.style.top = px(vh - EDGE);
    ev.style.height = px(Math.max(0, vh - 2 * EDGE));
  }
  b.hclip.style.width = px(W); b.hclip.style.height = px(vh);
  b.hstrip.style.width = px(W);
  (b.hstrip.lastElementChild as HTMLElement).style.top = px(vh - INSET - 1.5);
  b.bclip.style.width = px(W); b.bclip.style.height = px(Math.max(0, vh - 2 * INSET));
  for (const s of [b.cap, b.isl, b.comp]) { s.clip.style.width = px(W); s.strip.style.width = px(W); }
}

const last = new WeakMap<HTMLElement, string>();
function put(el: HTMLElement, k: 'transform' | 'opacity', v: string) {
  const key = `${k}:${v}`;
  if (last.get(el) === key && el.style[k] === v) return;
  last.set(el, key);
  el.style[k] = v;
}
const at = (x: number, y = 0) => `translate3d(${px(x)},${px(y)},0)`;

/** A stand-in over [x, x + w] at y: its ends move, its dashes stay pinned to its left end in a window cut at its
 *  right. */
function stand(s: Std, W: number, x: number, y: number, w: number) {
  put(s.l, 'transform', at(x, y));
  put(s.r, 'transform', at(x + w - s.e, y));
  put(s.clip, 'transform', at(x + w - s.e - W, y));
  put(s.strip, 'transform', at(W + 2 * s.e - w));
}

/** Where every piece of column `b` goes this frame, from the column's live geometry and its glass's applier writes. */
function place(b: Built) {
  const g = liveColumn(b.id);
  if (!g) return;
  const vw = window.innerWidth, vh = window.innerHeight;
  if (vh !== b.vh || DASH * Math.ceil(vw / DASH) + 4 * DASH > b.W) layout(b, vw, vh);
  const { W } = b, x = g.frame.x, w = g.frame.w;
  // The frame: the sides move; the straights' dashes are pinned to the anchored end, cut at the other.
  put(b.sideL, 'transform', at(x));
  put(b.sideR, 'transform', at(x + w));
  if (b.anchor === 'left') {
    put(b.hclip, 'transform', at(x + w - EDGE - W));
    put(b.hstrip, 'transform', at(W + 2 * EDGE - w));
  } else {
    put(b.hclip, 'transform', at(x + EDGE));
    put(b.hstrip, 'transform', at(w - 2 * EDGE - W));
  }
  // The silhouettes: column-local, cut 6 px inside the column's right edge (and its top and bottom).
  put(b.bclip, 'transform', at(x + w - INSET - W, INSET));
  put(b.bars, 'transform', at(W + INSET - w, -INSET));
  const fs = smooth((g.form - 0.4) / 0.2);
  const full = b.has.full && b.has.brief ? fs : b.has.full ? 1 : 0;
  put(b.forms.full, 'opacity', String(Math.round(full * 1000) / 1000));
  put(b.forms.brief, 'opacity', String(Math.round((b.has.brief ? 1 - full : 0) * 1000) / 1000));
  put(b.forms.full, 'transform', at(0, restOf(g, 'full') - b.rest.full));
  // The title capsule / island where its applier put its box this frame (translate3d, then a glide's translateX %).
  const cap = document.querySelector<HTMLElement>(
    `.oc-stage-organic .oc-head-capbox > [data-head-cap="${CSS.escape(b.id)}"]`);
  const box = cap?.parentElement;
  const m = box ? /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(box.style.transform) : null;
  if (cap && box && m) {
    const bw = parseFloat(box.style.width) || cap.offsetWidth;
    const gl = /translateX\(([-\d.]+)%\)/.exec(box.style.transform);
    const bx = +m[1] + (gl ? (+gl[1] / 100) * bw : 0), by = +m[2];
    stand(b.cap, W, bx, by, bw);
    stand(b.isl, W, bx, by, bw);
    put(b.cap.root, 'opacity', String(Math.round(fs * 1000) / 1000));
    put(b.isl.root, 'opacity', String(Math.round((1 - fs) * 1000) / 1000));
    put(b.words, 'transform', at(bx, by));
    put(b.rowC, 'transform', at(bw / 2));
    put(b.rowR, 'transform', at(bw));
    put(b.row2, 'transform', at(bw / 2));
    put(b.row2, 'opacity', String(Math.round((1 - fs) * 1000) / 1000));
  }
  // The composer as DockBars placed it: its root's place and width, the glass's height growing up from its foot.
  const bar = document.querySelector<HTMLElement>(`.oc-stage-organic [data-bar="${CSS.escape(b.id)}"]`);
  const t = bar ? /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(bar.style.transform) : null;
  if (bar && t) {
    const rootH = parseFloat(bar.style.height) || b.comp.h;
    stand(b.comp, W, +t[1], +t[2] + rootH - b.comp.h, parseFloat(bar.style.width) || 0);
  }
}

function drop(id: string) {
  const b = built.get(id);
  if (!b) return;
  built.delete(id);
  b.root.remove();
  if (!built.size && offFrame) { offFrame(); offFrame = null; }
}

function placeAll() {
  if (!built.size) return;
  for (const id of outlineCols()) { const b = built.get(id); if (b) place(b); }
}

function OutlinePieces() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    layer = ref.current;
    setOutlineView({ build, drop });
    return () => {
      setOutlineView(null);
      for (const id of [...built.keys()]) drop(id);
      layer = null;
    };
  }, []);
  // React renders nothing inside: the pieces are the engine's, built at a click and dropped after the out.
  return <div ref={ref} className="oc-cols-layer oc-ol-layer" data-l="outline" aria-hidden />;
}

export function OutlineLayer() {
  const on = useSyncExternalStore(onOutline, outlineMounted);
  return on ? <OutlinePieces /> : null;
}
