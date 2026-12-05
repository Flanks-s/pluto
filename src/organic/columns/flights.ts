// The column switch (R01, WM08 / WM09): when a column changes form (brief <-> full) its lines fly. Owner: L1.
//
// macOS 0.8 (AutoSceneTransition.swift:200-235): every brief line and the transcript words it came from are one piece.
// It flies between its two places on a cubic that bursts away from the group and swirls 35° (MorphFlightMath.makePlan,
// ProductMath.swift:96-124), each line a little after the one below it (0.035 of the form per line, at most 0.5), on
// the column's own form spring (a reversal retraces the same path), and pops 12 % as it lands (MorphFlightMath.pose).
// The two looks cross over in flight (FlightNode.swift:150-175): a goal's words grow from the transcript's size to the
// lyric size and cross at u .35-.65; a narration's source sentence leaves early (.02-.22) and its brief words come in
// one after another, the ones it kept from the source first (.14-.36), its own after (MorphFlightMath.segmentRange).
// A fast piece smears along its path (Exposure.swift: from 4 to 10 px a frame, equal-weight copies). The rest of each
// form comes and goes with a 100 ms content gaussian (ContentGaussianTransition .spotlight: radius 4, scale 1.07).
// The rest of each column smears or stretches by its own step (motion/smear.ts: ink smears, solids stretch).
//
// A CSS highlight hides flying words at rest; rich blocks hand over the entire panel. The flight layer draws the
// copies while the original DOM keeps its layout.
import type { ConvId } from '../../store/types';
import { oc } from '../../store';
import { deriveBrief, indexBrief, leadClause, visibleBriefLines } from '../../transcript/brief';
import { briefReadingKey, useBriefReading } from '../../transcript/briefReading';
import { columnMotion, liveColumn, type ColumnLive } from '../layout/columnMotion';
import { shownPresence } from '../layout/fades';
import { smoothstep } from '../layout/spring';
import { CONTENT_GAUSSIAN as GAUSS } from '../flight/contentGaussian';
import { ORB_SWAP_BODY, orbSwapStart } from '../flight/orbSwap';
import { exposureOf, MAX_STRETCH } from '../motion/smear';
import { bleedAlpha, bleedHides, holdBleed, releaseBleed } from './bleed';
import { CSS_EASE, outlineFlightsOff, setOutlineFlightFade } from './outline';
import { CONTENT, HEADER } from '../layout/geometry';
import { INTENT, intentMark } from '../../debug/intent';
import { ABLATE } from '../../debug/ablateFlags';
import { MOTION, motionPiece } from '../../debug/motionLog';

type P = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
type Anchor = 'leading' | 'trailing' | 'center';
/** goal: a user line (trailing, grows to the lyric size); segment: a narration (leading, words come in one by one);
 *  worked: a narration's "Worked for" note (centred, keeps its size). */
type Look = 'goal' | 'segment' | 'worked';

/** MorphFlightStyle.tuned (Tuning: morphBurst 28, morphSwirl 35, morphPop 0.12, morphStagger 0.035). */
const STYLE = { burst: 28, swirl: 35, pop: 0.12, stagger: 0.035 } as const;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- Flight math (ProductMath.swift MorphFlightMath / FlightPlan) ----

const cubic = (p0: P, c1: P, c2: P, p1: P, t: number): P => {
  const s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
  return { x: a * p0.x + b * c1.x + c * c2.x + d * p1.x, y: a * p0.y + b * c1.y + c * c2.y + d * p1.y };
};

/** The cubic sampled at 25 points evenly spaced by distance along it (FlightPlan.table). */
function table(p0: P, c1: P, c2: P, p1: P): P[] {
  const steps = 48, pts: P[] = [], len = [0];
  for (let i = 0; i <= steps; i++) pts.push(cubic(p0, c1, c2, p1, i / steps));
  for (let i = 1; i <= steps; i++) len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = len[steps];
  if (total <= 0.5) return [];
  const out: P[] = [];
  let j = 1;
  for (let k = 0; k <= 24; k++) {
    const goal = (k / 24) * total;
    while (j < steps && len[j] < goal) j++;
    const w = (goal - len[j - 1]) / Math.max(0.0001, len[j] - len[j - 1]);
    out.push({ x: pts[j - 1].x + (pts[j].x - pts[j - 1].x) * w, y: pts[j - 1].y + (pts[j].y - pts[j - 1].y) * w });
  }
  return out;
}

interface Plan {
  p0: P; c1: P; c2: P; p1: P;
  towardBrief: boolean;
  delay: number;
  travel: number;
  fromW: number;
  toW: number;
  anchor: Anchor;
  samples: P[];
  /** The path's length (px). */
  length: number;
}

const travelOf = (t: Box, b: Box) => smoothstep(4, 40, Math.hypot(b.x - t.x, b.y - t.y));
/** Where a column's content starts (the brief's clip top, the highest of the forms: geometry HEADER.brief.contentTop
 *  - CONTENT.above). Above it is the header; the flight layer fades in over 16 px from here (columns.css). */
const CONTENT_TOP = HEADER.brief.contentTop - CONTENT.above;

/** MorphFlightMath.makePlan. `t` the transcript place, `b` the brief place, column-local; `line` counts from the bottom. */
function makePlan(anchor: Anchor, t: Box, b: Box, towardBrief: boolean, line: number, span: number,
  centre: { x: number; y: number; count: number } | null): Plan {
  const dep = towardBrief ? t : b;
  const mx = dep.x + dep.w / 2, my = dep.y + dep.h / 2;
  const c = centre ?? { x: mx, y: my, count: 1 };
  const dx = mx - c.x, dy = my - c.y, length = Math.hypot(dx, dy);
  const straight = c.count < 2 || length < 1 ? { x: 0, y: -1 } : { x: dx / length, y: dy / length };
  const turn = (STYLE.swirl * Math.PI) / 180;
  const away = {
    x: straight.x * Math.cos(turn) - straight.y * Math.sin(turn),
    y: straight.x * Math.sin(turn) + straight.y * Math.cos(turn),
  };
  if (dep.x + away.x * STYLE.burst < 0 || dep.x + dep.w + away.x * STYLE.burst > span) away.x = -away.x;
  const travel = travelOf(t, b);
  const burst = STYLE.burst * travel;
  // Nor up into the header (S0102-05: a goal at the top of the transcript burst over its column's capsule, its words
  // showing either side of the glass, frames f009-f011).
  if (dep.y + away.y * burst * 2.25 < CONTENT_TOP) away.y = Math.abs(away.y);
  const handle = { x: dep.x + away.x * burst * 2.25, y: dep.y + away.y * burst * 2.25 };
  const p0 = { x: t.x, y: t.y }, p1 = { x: b.x, y: b.y };
  const [c1, c2] = towardBrief ? [handle, p1] : [p0, handle];
  const samples = table(p0, c1, c2, p1);
  return {
    p0, c1, c2, p1, towardBrief, travel,
    delay: Math.min(0.5, Math.min(line, 6) * STYLE.stagger * travel),
    fromW: t.w, toW: b.w, anchor,
    samples, length: samples.reduce((a, q, i) => (i ? a + Math.hypot(q.x - samples[i - 1].x, q.y - samples[i - 1].y) : 0), 0),
  };
}

/** Where on the form a piece is home (S0102-05): pieces land at .9 of the form spring and ride with the column for its
 *  last tenth, so the arriving form can show its own words around them while the column still settles, never under a
 *  piece still a line off (the spring's tail took the last pieces 150 ms to creep the last 40 px). */
const LAND = 0.9;

/** Progress on the piece's own clock, each line a little after the one below; past 1 is the spring's overshoot. */
function progress(p: Plan, form: number) {
  const q = p.towardBrief ? 1 - form : form;
  return q >= 1 ? q : Math.min(1, Math.max(0, (q - p.delay) / Math.max(0.001, LAND - p.delay)));
}
/** 0 at the piece's place in the transcript, 1 in the brief. */
const uOf = (p: Plan, form: number) => (p.towardBrief ? progress(p, form) : 1 - progress(p, form));

function pointAt(p: Plan, u: number): P {
  const s = p.samples;
  if (!(u > 0 && u < 1) || s.length < 2) return cubic(p.p0, p.c1, p.c2, p.p1, u);
  const x = u * (s.length - 1), i = Math.floor(x), f = x - i;
  const a = s[i], b = s[Math.min(i + 1, s.length - 1)];
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** MorphFlightMath.pose: the carrier's top-left (column-local), its pop scale and u. */
function pose(p: Plan, form: number) {
  const u = uOf(p, form), qi = progress(p, form);
  const o = pointAt(p, u);
  const cu = Math.min(1, Math.max(0, u));
  const x = p.anchor === 'trailing' ? o.x + (p.fromW + (p.toW - p.fromW) * cu) - p.toW : o.x;
  const pop = 1 + STYLE.pop * p.travel * Math.sin(Math.PI * Math.min(1, Math.max(0, (qi - 0.7) / 0.3)));
  return { x, y: o.y, pop, u };
}

// ---- Measuring (column-local, as laid out at rest) ----

/** What the layer appliers last wrote on a body layer: total y offset, the part of it that stays at rest, scale. */
const layerPose = new WeakMap<HTMLElement, { dy: number; rest: number; s: number; ox?: number; oy?: number }>();

/**
 * Where a body layer draws a column-local rest point right now (its slide and gaussian scale about its bottom centre):
 * the inverse of toLocal. S0102-05 (W6-07): a piece landed on its word's rest place while the layer around it still
 * stood 1.07x and 6 px off, so its neighbours sat a line away from it (a goal over "Worked for", a lead clause over
 * the link under it) until the hand-over. The pieces now land where the layer draws their words in every frame.
 */
function drawn(layer: HTMLElement | null | undefined, p: P): P & { s: number } {
  const pz = layer ? layerPose.get(layer) : undefined;
  if (!pz || pz.ox === undefined || pz.oy === undefined) return { ...p, s: 1 };
  return { x: pz.ox + (p.x - pz.ox) * pz.s, y: pz.oy + (p.y - pz.rest - pz.oy) * pz.s + pz.dy, s: pz.s };
}

/** A client rect inside a body layer, column-local and without the layer's passing scale / slide. Body layers scale
 *  about their bottom centre (columns.css `.oc-col-layer`). S0401-08: outline mode's silhouettes measure with it. */
export function toLocal(r: { left: number; top: number; width: number; height: number }, layer: HTMLElement,
  clip: DOMRect): Box {
  const pz = layerPose.get(layer) ?? { dy: 0, rest: 0, s: 1 };
  const ox = layer.offsetLeft + layer.offsetWidth / 2, oy = layer.offsetTop + layer.offsetHeight;
  return {
    x: ox + (r.left - clip.left - ox) / pz.s,
    y: oy + (r.top - clip.top - pz.dy - oy) / pz.s + pz.rest,
    w: r.width / pz.s,
    h: r.height / pz.s,
  };
}

const union = (bs: Box[]): Box => {
  const x0 = Math.min(...bs.map(b => b.x)), y0 = Math.min(...bs.map(b => b.y));
  const x1 = Math.max(...bs.map(b => b.x + b.w)), y1 = Math.max(...bs.map(b => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

const BLOCKS = '.oc-code, .oc-md-table, .oc-md-list, .oc-md-quote, .oc-card, .oc-request-record, .oc-err, .oc-diff, .oc-act-wrap';
const BRIEF_BLOCKS = '[data-brief-cover], .oc-request-record';

/** `text` in the rendered words under `roots`, whitespace ignored (markup is already gone in the DOM). */
function findText(roots: Element[], text: string): Range | null {
  const want = text.replace(/…$/, '').replace(/\s+/g, '');
  if (!want) return null;
  let s = '';
  const at: [Text, number][] = [];
  for (const root of roots) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      const d = n.data;
      for (let i = 0; i < d.length; i++) if (!/\s/.test(d[i])) { s += d[i]; at.push([n, i]); }
    }
  }
  const i = s.indexOf(want);
  if (i < 0) return null;
  const r = document.createRange();
  r.setStart(at[i][0], at[i][1]);
  r.setEnd(at[i + want.length - 1][0], at[i + want.length - 1][1] + 1);
  return r;
}

/** The transcript side of a piece: its words' range, line boxes and the block they are drawn in. A user bubble's piece
 *  also has its plate (border box and look): the bubble flies whole (S0201-12). */
interface TSide { range: Range; box: Box; lines: Box[]; block: HTMLElement; blockBox: Box; plate?: { box: Box; css: Partial<CSSStyleDeclaration> } }
/** The brief side: the line's inner box (note and words) and how dim it rests. */
interface BSide { range: Range; box: Box; line: HTMLElement; inner: HTMLElement; dim: number; text: string; hideNote: boolean;
  /** The brief is typeset Smart (W5-18): the carrier's copy must be typeset the same way (W6-07). */
  smart: boolean }

function transcriptSide(layer: HTMLElement, clip: DOMRect, roots: Element[], text: string): TSide | null {
  if (!roots.length) return null;
  const range = findText(roots, text);
  if (!range) return null;
  const lines = [...range.getClientRects()].filter(r => r.width > 0.5 && r.height > 0.5).map(r => toLocal(r, layer, clip));
  if (!lines.length) return null;
  const box = union(lines);
  // Out of the transcript's view (scrolled away): no flight; it goes with the layer.
  const scroll = layer.querySelector('.oc-tr-scroll');
  if (scroll) {
    const v = toLocal(scroll.getBoundingClientRect(), layer, clip);
    if (box.y + box.h < v.y + 4 || box.y > v.y + v.h - 4) return null;
  }
  const host = range.commonAncestorContainer;
  const el = (host.nodeType === 1 ? host : host.parentElement) as HTMLElement | null;
  // A list or card owns all of its ink while it flies, including any words that made it into the brief.
  if (el?.closest(BLOCKS)) return null;
  const block = el?.closest<HTMLElement>('.oc-user-bubble, .oc-q-prompt, .oc-md-p, .oc-md li, .oc-md > *') ?? el;
  if (!block) return null;
  const cs = getComputedStyle(block);
  const br = block.getBoundingClientRect();
  const pl = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), pt = parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
  const pr = parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth), pb = parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth);
  const blockBox = toLocal({ left: br.left + pl, top: br.top + pt, width: br.width - pl - pr, height: br.height - pt - pb }, layer, clip);
  // S0201-12 (W7-04, the user's 10-28 rule: a body's plates stretch, its words accumulate, written in the same frame
  // from the same step): a user bubble's plate goes with its words. Left in the arriving form, it stood whole and empty
  // while its words still flew to it (real window, the user's data: ~100 ms, c5 switch r2 5.26-5.36).
  const plate = block.matches('.oc-user-bubble') ? { box: toLocal(br, layer, clip), css: {
    background: cs.backgroundColor, borderRadius: cs.borderRadius, boxShadow: cs.boxShadow, border: cs.border,
  } } : undefined;
  return { range, box, lines, block, blockBox, plate };
}

/** The "Worked for" header of the work row that follows the request `ref` in the transcript (before the next request),
 *  if it is laid out (S0102-D1: the turn's work row, `[data-worked]`). */
function workedAfter(layer: HTMLElement, ref: string): HTMLElement | null {
  const user = layer.querySelector<HTMLElement>(`.oc-row[data-item="${CSS.escape(ref)}"]`);
  for (let row = user?.nextElementSibling; row; row = row.nextElementSibling) {
    if (row.classList.contains('oc-row-user')) break;
    const header = row.querySelector<HTMLElement>('[data-worked]');
    if (header) return header;
  }
  return null;
}

/** The pieces of one column: its brief lines with the transcript words each came from, and a narration's "Worked for"
 *  note with the transcript's (macOS FlightPiece.Look .worked). Keyed by the brief line's key (`#note` for its note). */
interface Pair { look: Look; line: number; t: TSide | null; b: BSide | null; key: string }

function pairsOf(id: ConvId, clip: HTMLElement, side: 'full' | 'brief', prev?: Pair[]): Pair[] {
  const s = oc();
  const c = s.conversations[id];
  if (!c) return [];
  const reading = useBriefReading.getState()[briefReadingKey(id, s.coreScope)];
  const index = reading?.anchor ? indexBrief(c) : undefined;
  const anchored = index?.sectionAt(reading?.anchor);
  const section = anchored !== index?.sections.at(-1) ? anchored : undefined;
  const all = visibleBriefLines(deriveBrief(c, s.settings.briefTone, section).lines, !!reading);
  const cr = clip.getBoundingClientRect();
  const briefLayer = clip.querySelector<HTMLElement>('.oc-col-brief');
  const fullLayer = clip.querySelector<HTMLElement>('.oc-col-full');
  const els = new Map(
    [...(briefLayer?.querySelectorAll<HTMLElement>('[data-brief-line]') ?? [])].map(el => [el.dataset.briefLine, el]),
  );
  // Key by line so outgoing dots can stay mounted during their fade.
  const n = all.length;
  const top = briefLayer?.querySelector('.oc-brief-lines');
  const clipTop = top && briefLayer ? toLocal(top.getBoundingClientRect(), briefLayer, cr).y : -Infinity;
  const brief = (el: HTMLElement, look: HTMLElement, hidden: HTMLElement, hideNote: boolean, text: string): BSide | null => {
    const range = document.createRange();
    range.selectNodeContents(hidden);
    const box = toLocal(look.getBoundingClientRect(), briefLayer!, cr);
    // A long brief's first lines rest above its clip, under the top fade: they land faded (fadedAtClip).
    const seen = Math.min(1, Math.max(0, (box.y + box.h - clipTop - 8) / Math.max(1, box.h)));
    // W6-07: the line's own rest opacity, as its typesetting draws it (Smart rests every row at 1, Original dims the
    // older rows to .34); the carrier lands on exactly what the brief shows, never a brighter or dimmer copy.
    const dim = (Number(getComputedStyle(el).opacity) || 0) * seen;
    const smart = !!el.closest('.oc-brief.smart');
    return dim > 0 ? { range, box, line: el, inner: look, dim, text, hideNote, smart } : null;
  };
  const out: Pair[] = [];
  for (let i = 0; i < n; i++) {
    const l = all[i];
    if (!l || !l.text) continue;
    const line = n - 1 - i;
    const el = els.get(l.key);
    const [kind, ref] = [l.key.slice(0, l.key.indexOf(':')), l.key.slice(l.key.indexOf(':') + 1)];
    const goal = l.kind === 'goal' || l.kind === 'input';
    const lnote = l.kind === 'stretch' ? l.note : undefined;
    const parts: { key: string; look: Look }[] = [{ key: l.key, look: goal ? 'goal' : 'segment' }];
    if (lnote) parts.push({ key: `${l.key}#note`, look: 'worked' });
    for (const part of parts) {
      const old = prev?.find(p => p.key === part.key);
      const pair: Pair = { look: part.look, line, key: part.key, t: old?.t ?? null, b: old?.b ?? null };
      if (side === 'brief' && briefLayer && el) {
        const inner = el.querySelector<HTMLElement>('.oc-bl-in');
        const words = el.querySelector<HTMLElement>('.oc-bl-text');
        const note = el.querySelector<HTMLElement>('.oc-bl-note');
        pair.b = null;
        if (inner && words) {
          // A goal flies with its "Goal" kicker; a narration's words fly on their own (its note is its own piece).
          if (part.look === 'goal') pair.b = brief(el, inner, inner, false, l.text);
          else if (part.look === 'segment') {
            // File covers take their own carriers. The narration starts below them.
            pair.b = brief(el, el.classList.contains('has-file-cover') ? words : inner, words, true, l.text);
          }
          else if (note) pair.b = brief(el, note, note, false, lnote ?? '');
        }
      }
      if (side === 'full' && fullLayer) {
        let roots: Element[] = [];
        let text = '';
        if (kind === 'goal' || kind === 'in') {
          const it = c.items.find(x => x.id === ref);
          roots = [...fullLayer.querySelectorAll(`.oc-row[data-item="${CSS.escape(ref)}"] .oc-user-bubble`)];
          text = it?.kind === 'user' ? (it.text.split('\n').find(x => x.trim())?.trim() ?? '') : '';
        } else if (kind === 'after' || kind === 'at') {
          // `after:<opener>` is the stretch after its opener; `at:<answer>` one with no opener in its turn (brief.ts).
          const at = c.items.findIndex(x => x.id === ref);
          const rest = at >= 0 ? c.items.slice(kind === 'at' ? at : at + 1) : [];
          const end = rest.findIndex(x => x.kind === 'assistant');
          const it = end >= 0 ? rest[end] : undefined;
          if (it && part.look === 'segment') {
            // An answer is a row of its own; a narration before it is an entry of the turn's work row (S0102-D1,
            // W6-04: both carry the item's id as data-item). A narration folded away has no lines: it does not fly.
            roots = [...fullLayer.querySelectorAll(`.oc-row[data-item="${CSS.escape(it.id)}"], .oc-work-entry[data-item="${CSS.escape(it.id)}"]`)];
            text = leadClause(it.text);
          } else if (it && part.look === 'worked' && kind === 'after') {
            // "Worked for" is the header of the turn's work row (S0102-D1, W6-04), no row of its own: the first work row
            // after this request and before the next one. It flies with its own words (the brief may write the time
            // its own way: a hand-over, as a goal's).
            const header = workedAfter(fullLayer, ref);
            if (header) { roots = [header]; text = header.textContent?.trim() ?? ''; }
          }
        } else if (kind === 'q' && c.pending?.question && part.look === 'segment') {
          roots = [...fullLayer.querySelectorAll('.oc-q-prompt')];
          text = leadClause(c.pending.question.prompt);
        }
        pair.t = text ? transcriptSide(fullLayer, cr, roots, text) : null;
      }
      out.push(pair);
    }
  }
  return out;
}

// ---- Looks (clones drawn in the flight layer) ----

const TEXT_PROPS = ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'color',
  'text-align', 'white-space', 'overflow-wrap', 'word-break', 'text-wrap', 'font-feature-settings', 'font-variant-numeric'];

/** The block's text style, read once before any carrier is built (reads and writes never interleave: each read after
 *  a carrier went in forced a style recalc of the page, ~4 ms each, seven in the first frame of a switch). */
const textStyleOf = (block: HTMLElement) => {
  const cs = getComputedStyle(block);
  return TEXT_PROPS.map(p => [p, cs.getPropertyValue(p)] as const);
};

/** The transcript words as drawn: the block they sit in, cloned without its plate, cut to the words' own lines (or,
 *  `rest`, to everything but them: the rest of a user bubble's words, S0201-12). */
function transcriptLook(t: TSide, style: (readonly [string, string])[], rest = false): HTMLElement {
  const look = document.createElement('div');
  look.className = 'oc-fly-look';
  look.style.width = `${t.box.w}px`;
  look.style.height = `${t.box.h}px`;
  // The transcript's own classes give its words their colours (strong, code, links) and variables.
  const tr = document.createElement('div');
  tr.className = 'oc-tr oc-fly-host';
  const md = document.createElement('div');
  md.className = t.block.closest('.oc-md') ? 'oc-md oc-fly-host' : 'oc-fly-host';
  const clone = t.block.cloneNode(true) as HTMLElement;
  for (const [p, v] of style) clone.style.setProperty(p, v);
  Object.assign(clone.style, {
    position: 'absolute', left: `${t.blockBox.x - t.box.x}px`, top: `${t.blockBox.y - t.box.y}px`,
    width: `${t.blockBox.w}px`, margin: '0', padding: '0', border: '0', background: 'none', boxShadow: 'none',
    maxWidth: 'none', boxSizing: 'content-box', borderRadius: '0',
  });
  // Only the piece's own lines (a sentence shares its last line with the next one); the rest look is the block less
  // those lines (even-odd: a frame around the block with the lines cut out).
  const ox = t.blockBox.x, oy = t.blockBox.y;
  const d = t.lines.map(b => `M${(b.x - ox).toFixed(1)} ${(b.y - oy - 1).toFixed(1)}h${(b.w + 1).toFixed(1)}v${(b.h + 2).toFixed(1)}h${(-b.w - 1).toFixed(1)}Z`).join('');
  const frame = `M-40 -40h${(t.blockBox.w + 80).toFixed(1)}v${(t.blockBox.h + 80).toFixed(1)}h${(-t.blockBox.w - 80).toFixed(1)}Z`;
  clone.style.clipPath = rest ? `path(evenodd, '${frame}${d}')` : `path('${d}')`;
  md.appendChild(clone);
  tr.appendChild(md);
  look.appendChild(tr);
  return look;
}

/** The brief line as it rests (note and words), at full strength; its dim is the look's opacity. For a narration its
 *  words are split so they can come in one by one. */
function briefLook(b: BSide, look: Look, sourceWords: Set<string>, towardBrief: boolean): { el: HTMLElement; groups: { el: HTMLElement; lo: number; hi: number }[] } {
  const el = document.createElement('div');
  el.className = 'oc-fly-look';
  el.style.width = `${b.box.w}px`;
  const host = document.createElement('div');
  // W6-07: typeset as the brief it lands in. Without `smart` the copy took the Original lyric size (20 px bold) over
  // a Smart brief's 13 px rows: two layers of the same words, a size apart, until the hand-over (user rec 00:03.17).
  host.className = b.smart ? 'oc-brief smart oc-fly-host' : 'oc-brief oc-fly-host';
  const line = document.createElement('div');
  line.className = [...b.line.classList].filter(c => c !== 'fresh' && !/^d\d$/.test(c)).concat('d0').join(' ');
  line.classList.add('oc-fly-host');
  const clone = b.inner.cloneNode(true) as HTMLElement;
  clone.style.overflow = 'visible';
  // A status swap can still have its outgoing dots mounted when the line takes flight.
  clone.querySelector('.oc-bl-dots')?.remove();
  const wordsLook = clone.querySelector<HTMLElement>('.oc-bl-text > div');
  if (wordsLook) { wordsLook.style.opacity = ''; wordsLook.style.filter = ''; }
  const note = b.hideNote ? clone.querySelector<HTMLElement>('.oc-bl-note') : null;
  if (note) note.style.visibility = 'hidden';
  line.appendChild(clone);
  host.appendChild(line);
  el.appendChild(host);
  const groups: { el: HTMLElement; lo: number; hi: number }[] = [];
  // A Smart reply typeset whole (W5-18: lead, paragraph, points) comes in whole: one by one, its kept words came first
  // and stood alone over the column ("passed" from "4 passed", S0102-05 frames f005-f010).
  if (look === 'segment' && !clone.querySelector('.oc-smart.rich')) {
    const words = clone.matches('.oc-bl-text') ? clone : clone.querySelector('.oc-bl-text');
    if (words) {
      const texts: Text[] = [];
      const walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) texts.push(n as Text);
      let own = 0;
      for (const t of texts) {
        const frag = document.createDocumentFragment();
        for (const tok of t.data.split(/(\s+)/)) {
          if (!tok) continue;
          if (/^\s+$/.test(tok)) { frag.appendChild(document.createTextNode(tok)); continue; }
          const span = document.createElement('span');
          span.textContent = tok;
          const kept = sourceWords.has(norm(tok));
          // Kept words come in early; its own words later, one after another (segmentRange, ordinal capped at 10).
          // Kept words take over at the hand-over; its own words come in after them, one after another.
          // Toward the brief, its own words come in after the kept ones; leaving it (toward the transcript, u falling)
          // they go before them, all by the hand-over near the brief end.
          const at = cutOf('segment', towardBrief), n = 1 + Math.min(own++, 10);
          const lo = kept ? at - CROSS.edge : towardBrief ? Math.min(0.77, at + 0.03 * n) : Math.min(0.94, at + 0.012 * n);
          groups.push({ el: span, lo, hi: kept ? at + CROSS.edge : towardBrief ? lo + 0.15 : Math.min(1, lo + 0.04) });
          frag.appendChild(span);
        }
        t.replaceWith(frag);
      }
    }
  }
  return { el, groups };
}

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * W6-07 (ARCHITECTURE rule 4): a piece's two looks never show at once, and it is never without one. They hand over at
 * one point of the flight, while the piece is at speed and smeared (u: 0 in the transcript, 1 in the brief): a goal at
 * .38, a narration at .2 (its kept words take over there; its own words follow one after another). macOS crossed them
 * (FlightNode .35-.65; a narration's source .02-.22 under its kept words .14-.36): two copies of the same words a wrap
 * apart, each at half strength, for a third of the flight. A gap between the two (S0102-05's first try: out .12-.38,
 * in .38-.64) left a column with nothing but empty air for two frames (3 % of its ink, director 12-02).
 */
const CROSS = { goal: 0.38, segment: 0.2, edge: 0.0005 } as const;
const handOver = (at: number, u: number) => smoothstep(at - CROSS.edge, at + CROSS.edge, u);
/** Where on the flight a piece hands over, counted from where it leaves (rule 4: the look it leaves goes first): toward
 *  the brief at u = cut, toward the transcript at u = 1 - cut. Counted the one way only, a reply leaving a Smart brief
 *  kept its brief look (its points) for four fifths of the flight, over the list arriving in the transcript ("4
 *  passed" twice, S0102-05 f007-f008). */
const cutOf = (look: 'goal' | 'segment', towardBrief: boolean) => {
  const c = look === 'segment' ? CROSS.segment : CROSS.goal;
  return towardBrief ? c : 1 - c;
};

// ---- Flights ----

/** A carrier: `root` moves and pops; `smear` turns to the direction of travel and blurs along it; `still` turns back. */
interface Carrier {
  root: HTMLDivElement; smear: HTMLDivElement; still: HTMLDivElement; blur: SVGFEGaussianBlurElement; filter: string;
}
interface Piece {
  look: Look;
  key: string;
  /** Lines below it in the brief (the stagger). */
  line: number;
  plan: Plan;
  t: TSide;
  b: BSide;
  k: number;
  lo: number[];
  hi: number[];
  c: Carrier & { src: HTMLElement; dst: HTMLElement; groups: HTMLElement[] };
  prev: P | null;
  /** A user bubble's plate in flight (S0201-12): `wrap` scales and fades with the transcript look, `el` stretches along
   *  the step; the bubble where it rests is hidden while it flies. */
  plate?: { wrap: HTMLDivElement; el: HTMLDivElement; rest: HTMLElement; w: number; h: number; bubble: HTMLElement };
}
interface BlockPiece {
  el: HTMLElement;
  look: HTMLElement;
  carrier: Carrier;
  plan: Plan;
  visible: number;
  prev: P | null;
}
interface BlockFlight {
  viewport: HTMLElement;
  box: Box;
  body: HTMLElement;
  fullForm: boolean;
  rest: number;
  scroll: HTMLElement;
  scrollTop: number;
  /** The scroller's scrollTop now, kept by its scroll events (a read in every frame forced a layout each frame). */
  scrollNow: number;
  unlisten: () => void;
  pieces: BlockPiece[];
  time: number;
}
interface Flight {
  id: ConvId;
  towardBrief: boolean;
  phase: 'wait' | 'fly';
  /** Frames waited for the arriving form to be laid out. */
  waited: number;
  /** Frames left to re-measure the arriving side (a transcript settles its scroll after it mounts). */
  settle: number;
  pairs: Pair[];
  pieces: Piece[];
  blocks?: BlockFlight | null;
  covers?: BlockFlight | null;
  /** Where the departing pieces are on average (the burst points away from it). */
  centre: { x: number; y: number; count: number } | null;
  /** The form last frame: the flights end once the form has come to rest (the column may still slide a little). */
  form: number;
  /** The two body layers (the transcript and the brief), for where they draw their words (drawn). */
  layers?: { full: HTMLElement | null; brief: HTMLElement | null };
  /** How far (px) the farthest piece still is from where it lands, last frame: the arriving form shows its other
   *  words as the pieces come home, never under a piece still a line off (S0102-05 frames f12-f16: "The copy linter is
   *  ready to run" crossed the link under it at full strength while the spring's tail brought it in). */
  far?: number;
  /** Every piece has handed over to the look it lands as (CROSS), last frame: the arriving form's words may show. */
  handed?: boolean;
  /** Stops watching the arriving transcript (its scroll and its rows' sizes). */
  unwatch?: () => void;
  /** The arriving form was already laid out when the switch began (prepared). */
  ready?: boolean;
  /** The departing form has been measured (beforeFrame). */
  measured?: boolean;
  /** Motion frames seen (beforeFrame). */
  frames?: number;
  fading?: boolean;

}

const flights = new Map<ConvId, Flight>();
let layer: HTMLElement | null = null;
const highlight = typeof Highlight === 'function' && typeof CSS !== 'undefined' && 'highlights' in CSS ? new Highlight() : null;
if (highlight) CSS.highlights.set('oc-fly', highlight);

const clipOf = (id: ConvId) => document.querySelector<HTMLElement>(`.oc-col-clip[data-col="${CSS.escape(id)}"]`);

/** A present column's form target changed (columnMotion.sync, animated). The departing form is measured now. */
function begin(id: ConvId, full: boolean) {
  const cur = flights.get(id);
  // A reversal keeps its plans: the words retrace the same path on the same form spring.
  if (cur) return;
  if (reduced() || !layer || outlineFlightsOff(id) || ABLATE.flights) return;
  const clip = clipOf(id);
  if (!clip) return;
  const towardBrief = !full;
  // The departing form is measured at the start of the next frame (beforeFrame), with everything else the flight
  // reads: the switch's own task (a click) reads nothing (S0201-02). The columns have not moved by then (the change's
  // first, structural tick steps nothing).
  // The arriving form already laid out (columnMotion.prepare, the pointer rested on the column): it has settled, so it
  // is measured again only when it moves (plan's watchers), not blindly for its first frames.
  const ready = !!clip.querySelector(towardBrief ? '.oc-col-brief' : '.oc-col-full');
  flights.set(id, { id, towardBrief, phase: 'wait', waited: 0, settle: 0, ready, pairs: [], measured: false, frames: 0, pieces: [], centre: null, form: NaN });
  holdBleed(`flight:${id}`, [id]);
}

/** The arriving form is laid out: measure it and plan every piece found at both ends. */
function plan(f: Flight, g: ColumnLive) {
  const clip = clipOf(f.id);
  const arriving = clip?.querySelector(f.towardBrief ? '.oc-col-brief' : '.oc-col-full');
  if (!clip || !arriving) {
    if (++f.waited > 6) f.phase = 'fly';
    return;
  }
  f.layers = { full: clip.querySelector<HTMLElement>('.oc-col-full'), brief: clip.querySelector<HTMLElement>('.oc-col-brief') };
  // The brief's DOM lines are only known once the brief is mounted: pair from its side when it arrives.
  const both = pairsOf(f.id, clip, f.towardBrief ? 'brief' : 'full', f.pairs);
  f.pairs = both;
  const found = (both.filter(p => p.t && p.b) as (Pair & { t: TSide; b: BSide })[])
    .filter(p => !(bleedHides(f.id, 'full', p.t.box.y, p.t.box.h) && bleedHides(f.id, 'brief', p.b.box.y, p.b.box.h)));
  if (!found.length && ++f.waited <= 3) return;
  const centre = found.length
    ? {
        x: found.reduce((a, p) => a + (f.towardBrief ? p.t.box.x + p.t.box.w / 2 : p.b.box.x + p.b.box.w / 2), 0) / found.length,
        y: found.reduce((a, p) => a + (f.towardBrief ? p.t.box.y + p.t.box.h / 2 : p.b.box.y + p.b.box.h / 2), 0) / found.length,
        count: found.length,
      }
    : null;
  f.centre = centre;
  const span = g.frame.w;
  // Every read first (sizes, text styles, the words), then every carrier in one go: a read after a carrier went in
  // forced a style recalc of the whole page, once per piece (S0102-05 trace: 7 x 4.4 ms in the switch's 40 ms frame).
  const reads = found.map(p => {
    const srcSize = parseFloat(getComputedStyle(p.t.block).fontSize) || 14;
    const dstText = p.b.line.querySelector('.oc-bl-text');
    const dstSize = dstText ? parseFloat(getComputedStyle(dstText).fontSize) || 20 : srcSize;
    return { srcSize, dstSize, style: textStyleOf(p.t.block), words: p.t.range.toString() };
  });
  found.forEach((p, i) => {
    const { srcSize, dstSize, style, words } = reads[i];
    const anchor = p.look === 'segment' ? 'leading' : p.look === 'goal' ? 'trailing' : 'center';
    const plan = makePlan(anchor, p.t.box, p.b.box, f.towardBrief, p.line, span, centre);
    const sourceWords = new Set(words.split(/\s+/).map(norm).filter(Boolean));
    const src = transcriptLook(p.t, style);
    const dst = briefLook(p.b, p.look, sourceWords, f.towardBrief);
    src.classList.add('src');
    dst.el.classList.add('dst');
    // A user bubble's other words (all but the piece's lines) go with it too, shown as its plate is (S0201-12).
    const rest = p.t.plate ? transcriptLook(p.t, style, true) : null;
    const c = carrier(anchor, p.b.box.w, Math.max(p.b.box.h, p.t.box.h), ...(rest ? [rest] : []), src, dst.el);
    const plate = p.t.plate && rest ? plateOf(c, anchor, p.b.box.w, p.t.box, p.t.plate, p.t.block, rest) : undefined;
    layer!.appendChild(c.root);
    f.pieces.push({
      look: p.look, key: p.key, line: p.line, plan, t: p.t, b: p.b, k: dstSize / srcSize,
      lo: dst.groups.map(x => x.lo), hi: dst.groups.map(x => x.hi),
      c: { ...c, src, dst: dst.el, groups: dst.groups.map(x => x.el) }, prev: null, plate,
    });
  });
  for (const p of found) { highlight?.add(p.t.range); highlight?.add(p.b.range); }
  f.phase = 'fly';
  f.settle = f.ready ? 0 : 4;
  // S0201-02 (W7-04): an arriving transcript can still move after the pieces were planned: it restores its reading
  // place, or its list measures rows it had only estimated. The pieces then landed where the words were planned, not
  // where they are: the user's bubble text a line under its plate, a lead clause beside its paragraph, for the rest of
  // the flight (160 ms, user rec 00:05.06-00:05.24), then one jump at the hand-over. Any scroll or row resize of the
  // arriving transcript while the pieces fly measures their homes again (remeasure), as many times as it moves.
  if (!f.towardBrief && found.length) {
    const sc = arriving.querySelector<HTMLElement>('.oc-tr-scroll');
    const content = sc?.querySelector<HTMLElement>('.oc-tr-content') ?? sc?.firstElementChild ?? null;
    if (sc) {
      const moved = () => { f.settle = Math.max(f.settle, 2); };
      sc.addEventListener('scroll', moved, { passive: true });
      // A ResizeObserver reports once as it starts: that one is the size the pieces were planned with.
      let first = true;
      const ro = typeof ResizeObserver === 'function' && content
        ? new ResizeObserver(() => { if (first) first = false; else moved(); }) : null;
      if (ro && content) ro.observe(content);
      f.unwatch = () => { sc.removeEventListener('scroll', moved); ro?.disconnect(); };
    }
  }
}

/** The arriving side may still move as it settles (a transcript restores its scroll): follow it (updateDestination). */
function remeasure(f: Flight) {
  const clip = clipOf(f.id);
  const layer = f.towardBrief ? f.layers?.brief : f.layers?.full;
  if (!clip || !layer?.isConnected) return;
  // S0201-02: the pieces' own words, re-read where they are (one layout read for all of them), not paired all over
  // again (deriveBrief, the transcript's text walked once per piece: 7 ms a frame on a long conversation).
  const cr = clip.getBoundingClientRect();
  for (const piece of f.pieces) {
    let now: Box | undefined;
    if (f.towardBrief) {
      if (piece.b.inner.isConnected) now = toLocal(piece.b.inner.getBoundingClientRect(), layer, cr);
    } else {
      const rs = [...piece.t.range.getClientRects()].filter(r => r.width > 0.5 && r.height > 0.5);
      if (rs.length) now = union(rs.map(r => toLocal(r, layer, cr)));
    }
    const was = f.towardBrief ? piece.b.box : piece.t.box;
    if (!now || (Math.abs(now.x - was.x) < 0.5 && Math.abs(now.y - was.y) < 0.5)) continue;
    const dx = now.x - was.x, dy = now.y - was.y;
    const move = (b: Box) => ({ ...b, x: b.x + dx, y: b.y + dy });
    const form = Number.isFinite(f.form) ? f.form : liveColumn(f.id)?.form;
    const from = form === undefined ? null : pose(piece.plan, form);
    if (f.towardBrief) piece.b = { ...piece.b, box: now };
    else piece.t = { ...piece.t, box: move(piece.t.box), blockBox: move(piece.t.blockBox), lines: piece.t.lines.map(move) };
    piece.plan = makePlan(piece.plan.anchor, piece.t.box, piece.b.box, f.towardBrief, piece.line,
      liveColumn(f.id)?.frame.w ?? 0, f.centre);
    // S0201-12: where the words moved to is a layout change, not motion: the carrier goes with them without a streak
    // (its last place moves as its pose did), and only its travel along the path smears (the 10th drew the jump of a
    // late history page, ~700 px in one frame, as a vertical smear for ten frames).
    if (from && piece.prev && form !== undefined) {
      const to = pose(piece.plan, form);
      piece.prev = { x: piece.prev.x + to.x - from.x, y: piece.prev.y + to.y - from.y };
    }
  }
}

let filters = 0;
const SVGNS = 'http://www.w3.org/2000/svg';

/** One carrier in the flight layer, with its own blur along the path (an SVG gaussian, wide enough for any step). */
function carrier(anchor: Anchor, w: number, h: number, ...looks: HTMLElement[]): Carrier {
  // Its own prefix: motion/smear.ts numbers its filters `oc-smear-N` too, and two elements with one id made a
  // `url(#…)` resolve to whichever came first (S0201-02).
  const id = `oc-fly-smear-${++filters}`;
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'oc-fly-svg');
  const filter = document.createElementNS(SVGNS, 'filter');
  filter.id = id;
  for (const [k, v] of [['x', '-150%'], ['y', '-150%'], ['width', '400%'], ['height', '400%'], ['color-interpolation-filters', 'sRGB']]) filter.setAttribute(k, v);
  const blur = document.createElementNS(SVGNS, 'feGaussianBlur');
  blur.setAttribute('stdDeviation', '0 0');
  filter.appendChild(blur);
  svg.appendChild(filter);
  const root = document.createElement('div');
  root.className = `oc-fly ${anchor}`;
  root.style.width = `${w}px`;
  root.style.height = `${h}px`;
  const smear = document.createElement('div');
  smear.className = 'oc-fly-smear';
  const still = document.createElement('div');
  still.className = 'oc-fly-smear';
  still.append(...looks);
  smear.appendChild(still);
  root.append(svg, smear);
  return { root, smear, still, blur, filter: `url(#${id})` };
}

/**
 * S0201-12: a user bubble's plate under its words in the carrier (they fly as one), at the bubble's place relative to
 * the words as the transcript look draws them (a trailing look hangs from the carrier's right edge). The bubble where it
 * rests is hidden while it flies (plate and words), so the plate is never on screen without its words.
 */
function plateOf(c: Carrier, anchor: Anchor, rootW: number, words: Box, plate: NonNullable<TSide['plate']>, bubble: HTMLElement,
  rest: HTMLElement) {
  const wrap = document.createElement('div');
  wrap.className = 'oc-fly-plates';
  wrap.style.transformOrigin = anchor === 'trailing' ? '100% 0' : '0 0';
  const el = document.createElement('div');
  el.className = 'oc-fly-plate';
  const left = (anchor === 'trailing' ? rootW - words.w : 0) + plate.box.x - words.x;
  Object.assign(el.style, plate.css, {
    left: `${left}px`, top: `${plate.box.y - words.y}px`, width: `${plate.box.w}px`, height: `${plate.box.h}px`,
  });
  wrap.appendChild(el);
  c.root.insertBefore(wrap, c.smear);
  bubble.classList.add('oc-bubble-in-flight');
  return { wrap, el, rest, w: plate.box.w, h: plate.box.h, bubble };
}

function moveCarrier(c: Carrier, at: P, prev: P | null, pop: number, seen: number, origin?: P,
  plate?: { el: HTMLElement; w: number; h: number }) {
  // Exposure.swift: the smear is centred half a step back, with the sigma of a box that long.
  // The same exposure as everything else that moves with the columns (motion/smear.ts).
  const step = prev ? Math.hypot(at.x - prev.x, at.y - prev.y) : 0;
  if (MOTION.on) motionPiece(step); // S0401-03 (test only): the motion log
  const { gate, length } = exposureOf(step);
  const x = at.x - (origin?.x ?? 0), y = at.y - (origin?.y ?? 0);
  c.root.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${pop.toFixed(4)})`;
  c.root.style.opacity = String((1 - 0.1 * gate) * seen);
  if (INTENT.on) intentMark(c.root, `flight: piece${length > 0.75 ? ' smeared' : ''}${plate ? ' + plate' : ''}`);
  // One streak along the path (OC Design 12-02, answer 5): the smear layer turns to the direction of travel and blurs
  // along its own x, half a step back; the looks inside turn back. Both are compositor layers (columns.css
  // .oc-fly-smear), so a frame changes only their transforms and the filter's length, nothing is painted again
  // (S0201-02, W7-01: the filter on a plain rotated child repainted the piece every frame).
  if (length > 0.75 && prev) {
    const deg = (Math.atan2(at.y - prev.y, at.x - prev.x) * 180) / Math.PI;
    const l = length / pop;
    c.blur.setAttribute('stdDeviation', `${(l / Math.sqrt(12)).toFixed(2)} 0`);
    if (c.smear.style.filter !== c.filter) c.smear.style.filter = c.filter;
    c.smear.style.transform = `rotate(${deg.toFixed(2)}deg) translateX(${(-l / 2).toFixed(2)}px)`;
    c.still.style.transform = `rotate(${(-deg).toFixed(2)}deg)`;
    // The plate under the words is a solid: it stretches over the same length along the same step, drawn back by
    // half of it (motion/smear.ts Smear.stretch), in the same frame as the words' smear.
    if (plate) {
      const ux = (at.x - prev.x) / step, uy = (at.y - prev.y) / step;
      const along = Math.abs(ux) * plate.w + Math.abs(uy) * plate.h;
      const s = Math.min(MAX_STRETCH, 1 + l / Math.max(1, along));
      const back = -((s - 1) * along) / 2;
      plate.el.style.transform = `translate(${(ux * back).toFixed(2)}px,${(uy * back).toFixed(2)}px) rotate(${deg.toFixed(2)}deg) scale(${s.toFixed(4)},1) rotate(${(-deg).toFixed(2)}deg)`;
    }
  } else {
    if (c.smear.style.filter) {
      c.smear.style.filter = '';
      c.smear.style.transform = '';
      c.still.style.transform = '';
    }
    if (plate?.el.style.transform) plate.el.style.transform = '';
  }
}

function draw(f: Flight, g: ColumnLive) {
  const seen = shownPresence(g);
  let far = 0, handed = true;
  for (const piece of f.pieces) {
    const pz = pose(piece.plan, g.form);
    const u = pz.u;
    // The carrier's origin (its anchor edge) where each layer draws it now, blended along the flight (drawn).
    const w = piece.plan.toW, h = Math.max(piece.b.box.h, piece.t.box.h);
    const ax = piece.plan.anchor === 'trailing' ? w : piece.plan.anchor === 'center' ? w / 2 : 0;
    const ay = piece.plan.anchor === 'center' ? h / 2 : 0;
    const o = { x: pz.x + ax, y: pz.y + ay };
    const cu = Math.min(1, Math.max(0, u));
    const ob = drawn(f.layers?.brief, o), ot = drawn(f.layers?.full, o);
    const lx = o.x + (ob.x - o.x) * cu + (ot.x - o.x) * (1 - cu), ly = o.y + (ob.y - o.y) * cu + (ot.y - o.y) * (1 - cu);
    const ls = 1 + (ob.s - 1) * cu + (ot.s - 1) * (1 - cu);
    const at = { x: g.frame.x + lx - ax, y: ly - ay };
    const segment = piece.look === 'segment';
    const cut = cutOf(segment ? 'segment' : 'goal', f.towardBrief);
    const srcA = 1 - handOver(cut, u);
    const dstA = piece.lo.length ? piece.b.dim : handOver(cut, u) * piece.b.dim;
    const grow = 1 + (piece.k - 1) * u;
    const c = piece.c;
    const yc = at.y + h / 2, fa = bleedAlpha(f.id, 'full', yc);
    const feather = fa + (bleedAlpha(f.id, 'brief', yc) - fa) * cu;
    moveCarrier(c, at, piece.prev, pz.pop * ls, seen * feather, undefined, piece.plate);
    c.src.style.opacity = String(srcA);
    c.src.style.transform = `scale(${grow.toFixed(4)})`;
    if (piece.plate) {
      // The plate goes where its words go, and shows as the transcript form it belongs to does (HANDOVER: the full
      // form's share of the crossfade, through the content gaussian when it arrives; sharp when it leaves), so the
      // bubble's look in the switch is the 9th-10th one, only never apart from its words.
      const share = smoothstep(HANDOVER.from, HANDOVER.to, g.form);
      const soft = g.full && !reduced() ? 1 - share : 0;
      const blur = soft > 0.001 && share > 0.001 ? `blur(${(GAUSS.radius * soft).toFixed(2)}px)` : '';
      for (const p of [piece.plate.wrap.style, piece.plate.rest.style]) {
        p.opacity = String(srcA * share);
        p.filter = blur;
        p.transform = `scale(${grow.toFixed(4)})`;
      }
    }
    c.dst.style.opacity = String(dstA);
    c.dst.style.transform = `scale(${(grow / piece.k).toFixed(4)})`;
    c.groups.forEach((w, j) => { w.style.opacity = String(smoothstep(piece.lo[j], piece.hi[j], u)); });
    piece.prev = at;
    const there = f.towardBrief ? cu : 1 - cu;
    // Past its hand-over toward where it lands (u rises toward the brief, falls toward the transcript).
    if (f.towardBrief ? u < cut + CROSS.edge : u > cut - CROSS.edge) handed = false;
    far = Math.max(far, (1 - there) * piece.plan.length);
  }
  f.far = far;
  f.handed = handed;
}

/** A rich block has one look. Its other endpoint sits just up the column, where the block is invisible. */
function planBlocks(f: Flight, g: ColumnLive, fullForm: boolean): BlockFlight | null | undefined {
  // On arrival, give the body its first layout before measuring its blocks.
  const arriving = fullForm !== f.towardBrief;
  if (arriving && (fullForm ? g.form : 1 - g.form) < 0.16) return;
  const clip = clipOf(f.id);
  const bodyClass = fullForm ? 'oc-col-full' : 'oc-col-brief';
  const body = clip?.querySelector<HTMLElement>(`.${bodyClass}`);
  const scroll = body?.querySelector<HTMLElement>(fullForm ? '.oc-tr-scroll' : '.oc-brief-with-requests');
  if (!clip || !body || !scroll) return;
  if (fullForm && !scroll.querySelector('.oc-row')) return;
  const cr = clip.getBoundingClientRect();
  const box = toLocal(scroll.getBoundingClientRect(), body, cr);
  const selector = fullForm ? BLOCKS : BRIEF_BLOCKS;
  const blocks = [...scroll.querySelectorAll<HTMLElement>(selector)]
    .filter(el => !fullForm || !el.parentElement?.closest(BLOCKS))
    .map(el => {
      const b = toLocal(el.getBoundingClientRect(), body, cr);
      // An arriving card can still have its own 6 px mount rise. Fly to its resting baseline.
      const transform = arriving && el.matches('.oc-card') ? getComputedStyle(el).transform : 'none';
      if (transform !== 'none') b.y -= new DOMMatrixReadOnly(transform).m42;
      return { el, box: b };
    })
    .filter(({ box: b }) => b.h > 0 && b.y < box.y + box.h && b.y + b.h > box.y);
  if (!blocks.length) return null;
  // Every read before the first copy goes in (S0201-02, W7-01): the originals' horizontal scroll and the scroller's
  // place. Read after the copies were inserted, each forced a layout of the page with them (9-16 ms in a switch).
  const scrollers = '.oc-code-body, .oc-md-table, .oc-shell-body, .oc-diff-body, .oc-card-cmd';
  const lefts = blocks.map(({ el }) => [el, ...el.querySelectorAll<HTMLElement>(scrollers)].map(e => e.scrollLeft));
  const top0 = scroll.scrollTop;

  const viewport = document.createElement('div');
  viewport.className = `oc-block-flights ${bodyClass}`;
  viewport.dataset[fullForm ? 'blockFlights' : 'briefCoverFlights'] = f.id;
  viewport.inert = true;
  layer!.appendChild(viewport);
  const count = blocks.length;
  const centre = {
    x: blocks.reduce((sum, { box: b }) => sum + b.x + b.w / 2, 0) / count,
    y: blocks.reduce((sum, { box: b }) => sum + b.y + b.h / 2, 0) / count,
    count,
  };
  const pieces = blocks.map(({ el, box: b }, i): BlockPiece => {
    const end = { ...b, y: b.y - 40 };
    const linesBelow = new Set(f.pairs.filter(p => ((fullForm ? p.t : p.b)?.box.y ?? -Infinity) > b.y)
      .map(p => p.line)).size;
    const plan = makePlan('leading', fullForm ? b : end, fullForm ? end : b,
      f.towardBrief, count - 1 - i + linesBelow, g.frame.w, centre);
    const look = document.createElement('div');
    look.className = 'oc-fly-look';
    const host = document.createElement('div');
    host.className = fullForm ? 'oc-tr oc-fly-host' : 'oc-brief oc-fly-host';
    const content = document.createElement('div');
    content.className = el.closest('.oc-md') ? 'oc-tr-content oc-md' : 'oc-tr-content';
    content.style.padding = '0';
    const clone = el.cloneNode(true) as HTMLElement;
    Object.assign(clone.style, { width: `${b.w}px`, height: `${b.h}px`, margin: '0', boxSizing: 'border-box' });
    content.appendChild(clone);
    host.appendChild(content);
    look.appendChild(host);
    const c = carrier(plan.anchor, b.w, b.h, look);
    viewport.appendChild(c.root);
    return { el, look, carrier: c, plan, visible: arriving ? 0 : 1, prev: null };
  });
  pieces.forEach(({ look }, i) => {
    if (!lefts[i].some(l => l !== 0)) return;
    const clone = look.querySelector<HTMLElement>(selector)!;
    const copies = [clone, ...clone.querySelectorAll<HTMLElement>(scrollers)];
    lefts[i].forEach((left, j) => { if (left && copies[j]) copies[j].scrollLeft = left; });
  });
  for (const { el } of pieces) el.classList.add('oc-block-in-flight');
  const flight: BlockFlight = { viewport, box, body, fullForm, rest: layerPose.get(body)?.rest ?? 0,
    scroll, scrollTop: top0, scrollNow: top0, unlisten: () => {}, pieces, time: performance.now() };
  const onScroll = () => { flight.scrollNow = scroll.scrollTop; };
  scroll.addEventListener('scroll', onScroll, { passive: true });
  flight.unlisten = () => scroll.removeEventListener('scroll', onScroll);
  return flight;
}

function drawBlocks(b: BlockFlight | null | undefined, g: ColumnLive) {
  if (!b) return;
  const now = performance.now();
  const ms = Math.min(now - b.time, columnMotion.step * 1000);
  // Blocks are content in transit, as the pieces are (W2-01: a rich block is seen to fly, R3-09 / R3-15): the
  // leaving form's fly up and go in the content gaussian (100 ms), the arriving form's fly in from the start. S0102-05
  // tried holding them until the pieces were home, then until the narrations had handed over: either left a block
  // too little visible flight (R3-09 question record 3.5 px, R3-15 open 3 frames).
  const arrivingBlocks = g.full === b.fullForm;
  b.time = now;
  const pz = layerPose.get(b.body);
  const dy = (pz?.rest ?? b.rest) - b.rest;
  const origin = { x: g.frame.x, y: b.box.y + dy };
  Object.assign(b.viewport.style, { left: `${origin.x}px`, top: `${origin.y}px`, width: `${g.frame.w}px`, height: `${b.box.h}px` });
  // The blocks are drawn as their layer draws them (its slide and gaussian scale, drawn() above): never a line off
  // the words around them while the layer comes or goes.
  if (pz?.ox !== undefined && pz.oy !== undefined && (Math.abs(pz.s - 1) > 1e-4 || Math.abs(pz.dy - pz.rest) > 0.01)) {
    b.viewport.style.transformOrigin = `${pz.ox.toFixed(2)}px ${(pz.oy - origin.y).toFixed(2)}px`;
    b.viewport.style.transform = `translate3d(0,${(pz.dy - pz.rest).toFixed(2)}px,0) scale(${pz.s.toFixed(4)})`;
  } else b.viewport.style.transform = '';
  const scrollY = b.scrollTop - b.scrollNow;
  const seen = shownPresence(g);
  for (const piece of b.pieces) {
    const p = pose(piece.plan, g.form);
    // Start fading each departure when its stagger releases it. On arrival the column opens before the ink builds.
    const u = b.fullForm ? p.u : 1 - p.u;
    const showing = arrivingBlocks ? u < 0.65 : u <= 0.001;
    piece.visible = showing ? Math.min(1, piece.visible + ms / (GAUSS.duration * 1000))
      : Math.max(0, piece.visible - ms / (GAUSS.duration * 1000));
    const vis = smoothstep(0, 1, piece.visible);
    const at = { x: g.frame.x + p.x, y: p.y + dy + scrollY };
    const feather = bleedAlpha(g.id, b.fullForm ? 'full' : 'brief', at.y + (parseFloat(piece.carrier.root.style.height) || 0) / 2);
    moveCarrier(piece.carrier, at, piece.prev, p.pop, vis * seen * feather, origin);
    piece.look.style.filter = vis > 0 && vis < 1 ? `blur(${(GAUSS.radius * (1 - vis)).toFixed(2)}px)` : '';
    piece.look.style.transform = vis < 1 ? `scale(${1 + (GAUSS.spotlightScale - 1) * (1 - vis)})` : '';
    piece.prev = at;
  }
}

function finish(f: Flight) {
  f.unwatch?.();
  for (const p of f.pieces) {
    p.c.root.remove();
    p.plate?.bubble.classList.remove('oc-bubble-in-flight');
    highlight?.delete(p.t.range);
    highlight?.delete(p.b.range);
  }
  for (const blocks of [f.blocks, f.covers]) {
    blocks?.unlisten();
    blocks?.viewport.remove();
    for (const p of blocks?.pieces ?? []) p.el.classList.remove('oc-block-in-flight');
  }
  flights.delete(f.id);
  releaseBleed(`flight:${f.id}`);
}

/**
 * S0201-02 (W7-01): everything a flight reads from the page (planning its pieces and blocks, re-measuring their homes)
 * happens at the start of a frame, before columnMotion writes the frame's styles; the frame's own pass (onFrame) only
 * writes. Read after the frame's writes, each read forced a style recalc and layout of the page: three to five of them
 * in a switch's first frames, 1-2 ms each in the real window (12-02 20:4x trace).
 */
function beforeFrame() {
  for (const f of [...flights.values()]) {
    const g = liveColumn(f.id);
    if (!g || g.leaving || f.fading) continue;
    // The switch's first frame only starts the columns moving (their first step is a fraction of a pixel): the pieces
    // are planned in the second, so the first frame goes out light (S0201-02: it was 14 ms of main-thread work).
    f.frames = (f.frames ?? 0) + 1;
    if (f.frames < 2) continue;
    if (!f.measured) {
      f.measured = true;
      const clip = clipOf(f.id);
      if (clip) f.pairs = pairsOf(f.id, clip, f.towardBrief ? 'full' : 'brief');
    }
    if (f.phase === 'wait') plan(f, g);
    if (f.blocks === undefined) f.blocks = planBlocks(f, g, true);
    if (f.covers === undefined) f.covers = planBlocks(f, g, false);
    if (f.phase === 'fly' && f.settle > 0) { f.settle--; remeasure(f); }
  }
}

function onFrame() {
  for (const f of [...flights.values()]) {
    if (f.fading) continue;
    const g = liveColumn(f.id);
    if (!g || g.leaving) { finish(f); continue; }
    drawBlocks(f.blocks, g);
    drawBlocks(f.covers, g);
    if (f.phase === 'fly') draw(f, g);
    // The form at rest (at its end, still since last frame): every piece is where its word rests, relative to the
    // column, so the hand-over is exact even while the column's own x still settles.
    const rest = (g.full ? g.form >= 1 - 1e-3 : g.form <= 1e-3) && (!g.moving || Math.abs(g.form - f.form) < 1e-4);
    f.form = g.form;
    if (rest) finish(f);
  }
}

function fadeFlights(ids: ReadonlySet<string>, ms: number) {
  for (const f of [...flights.values()]) {
    if (!ids.has(f.id) || f.fading) continue;
    f.fading = true;
    const els = [...f.pieces.map(p => p.c.root), ...[f.blocks, f.covers].flatMap(b => (b ? [b.viewport] : []))];
    for (const el of els) {
      try { el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: CSS_EASE.in, fill: 'forwards' }); }
      catch { /* gone */ }
    }
    window.setTimeout(() => { if (flights.get(f.id) === f) finish(f); }, ms);
  }
}
setOutlineFlightFade(fadeFlights);

/** The flight layer (ColumnsLayer) mounts once; flights start from columnMotion's form changes. */
export function attachFlights(el: HTMLElement | null): () => void {
  layer = el;
  const off = [columnMotion.onBeforeFrame(beforeFrame), columnMotion.onFrame(onFrame), columnMotion.onFormTarget(begin)];
  return () => {
    off.forEach(o => o());
    for (const f of [...flights.values()]) finish(f);
    layer = null;
  };
}

// ---- The forms' own content: one crossfade on the form spring, through the content gaussian ----

/** Each form layer's gaussian visibility for the orb swap (0 hidden .. 1 shown, linear; the pose is its smoothstep). */
const shown = new Map<string, { el: HTMLElement; v: number; t: number }>();

/**
 * S0201-02 (W7-02 / W7-03): where on the form spring the two forms hand over (u: 0 the form that leaves, 1 the one that
 * arrives). The leaving form shows 1 - w, the arriving one w, w = smoothstep(.3, .7, u): one crossfade, the same for
 * both and locked to the form, so at every frame the two add up to a whole column (the user's full bleed never goes
 * empty) and a reversal retraces it. The arriving form comes in through the content gaussian (radius 4, scale 1.07,
 * ContentGaussianTransition .spotlight) and the leaving one fades out sharp: one soft layer under one fading one, never
 * two blurred over each other (WM09) nor two sharp ones (W6-07).
 * The 9th ran two clocks: the leaving form went in a 50 ms gaussian as its words took off, the arriving one waited for
 * every piece to come within 48 px of home and then took 100 ms (6628dc1, 9841ec6): 60-150 ms of an empty column, text
 * gone from behind the islands and the composer and coming back blurred (user rec 00:04.20-00:04.38).
 */
export const HANDOVER = { from: 0.3, to: 0.7 } as const;

/**
 * One body layer (transcript or brief) of a column: shown by the form (HANDOVER), with the content gaussian as it comes
 * and goes. The words that fly are hidden in it while they fly (the flights' highlight). An orb swap (SunHover02)
 * keeps its own timed gaussian: the old body clears, the new one comes in after a short lead-in.
 */
export function applyBodyLayer(el: HTMLElement | null, id: ConvId, form: 'full' | 'brief', g: ColumnLive, rest = 0, smear = '') {
  if (!el) return;
  const key = `${id}:${form}`;
  const arriving = (form === 'full') === g.full;
  const swapAt = orbSwapStart(id);
  let vis: number;
  if (swapAt !== undefined) {
    const now = performance.now() / 1000;
    const incoming = !g.leaving && arriving;
    const duration = incoming ? ORB_SWAP_BODY.in : ORB_SWAP_BODY.out;
    const fadeAt = swapAt + (incoming ? ORB_SWAP_BODY.inDelay : 0);
    let st = shown.get(key);
    // A swap's layers start where the crossfade left them (no entry is kept outside a swap): the new body from 0, the
    // body that leaves from what it showed, so it fades out over ORB_SWAP_BODY.out through the gaussian. e6a8c39 started
    // every arriving form at 0, and the leaving column's transcript is its arriving form: it was cut in one frame.
    if (!st || st.el !== el) {
      st = { el, v: incoming ? 0 : smoothstep(HANDOVER.from, HANDOVER.to, form === 'full' ? g.form : 1 - g.form), t: swapAt };
      shown.set(key, st);
    }
    const target = reduced() ? 1 : Number(incoming);
    const dt = Math.min(duration, Math.max(0, now - Math.max(st.t, fadeAt)));
    st.t = now;
    if (!g.moving) st.v = target;
    else st.v = target > st.v ? Math.min(target, st.v + dt / duration) : Math.max(target, st.v - dt / duration);
    const curve = form === 'full' ? smoothstep(0.45, 0.9, g.form) : smoothstep(0.41, 0.76, 1 - g.form);
    vis = smoothstep(0, 1, st.v) * curve;
  } else {
    shown.delete(key);
    const u = form === 'full' ? g.form : 1 - g.form;
    vis = smoothstep(HANDOVER.from, HANDOVER.to, u);
  }
  const alpha = vis * (swapAt !== undefined ? 1 : shownPresence(g));
  // The gaussian is the arriving form's only (WM09, the user 11-27: never two forms blurred over each other): it comes
  // in soft and sharpens as it takes over; the leaving form fades out as it is, sharp. An orb swap blurs both ways.
  const soft = reduced() ? 0 : swapAt !== undefined || arriving ? 1 - vis : 0;
  const slide = form === 'brief' && !reduced() ? 6 * soft : 0;
  const scale = (1 + (GAUSS.spotlightScale - 1) * soft) * (swapAt !== undefined ? 1 : 0.92 + 0.08 * g.presence);
  const dy = rest + slide;
  // The layer's bottom centre (columns.css transform-origin 50% 100%), from its own inline box: no layout read.
  const ox = parseFloat(el.style.left) + parseFloat(el.style.width) / 2, oy = parseFloat(el.style.top) + parseFloat(el.style.height);
  layerPose.set(el, { dy, rest, s: scale, ...(Number.isFinite(ox) && Number.isFinite(oy) ? { ox, oy } : {}) });
  el.style.opacity = alpha >= 1 ? '' : String(alpha);
  // The column's smear along its step (ColumnsLayer, S0201-02) and the content gaussian, one filter on the layer.
  const gauss = soft > 0.001 && alpha > 0.001 ? `blur(${(GAUSS.radius * soft).toFixed(2)}px)` : '';
  el.style.filter = alpha > 0.001 ? [smear, gauss].filter(Boolean).join(' ') : '';
  const move = Math.abs(dy) > 0.01 ? `translate3d(0,${dy.toFixed(2)}px,0)` : '';
  el.style.transform = `${move}${scale === 1 ? '' : ` scale(${scale.toFixed(4)})`}`.trim();
  el.style.visibility = alpha <= 0.001 ? 'hidden' : '';

  if (el.classList.contains('is-moving') !== g.moving) el.classList.toggle('is-moving', g.moving);
}
