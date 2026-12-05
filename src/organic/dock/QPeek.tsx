import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useOC } from '../../store';
import type { ConvId, Conversation } from '../../store/types';
import { HOVER, HoverIntent } from '../intent';
import { Planet } from '../../celestial/Planet';
import { EarthOrb } from '../../celestial/EarthOrb';
import { isTaken } from '../drag/takeover';
import { attentionOf, lyricsOf, statusOf } from './status';
import { dockLive } from './overlay';
import { BROWSER_ID, browser, hostOf, pageTitle, useBrowser } from './browser';
import { titleText, useT } from '../../i18n';
import { now } from './motion';
import { peekMorph, type QPose, type QSide } from './peekMorph';
import { HOVER_DONE } from '../intent';
import '../overlayBackdrop.css';

/** Board Main.dc.html, variant "mini" (see the header). Seconds and px. */
export const QPEEK = {
  width: 280,
  inset: 12,
  gap: 10,
  rise: 10,
  scale0: 0.45,
  scanBlur: 7,
  scanShrink: 0.07,
  /** A press, a drag or another overlay folds the hint at once, as the old tooltip's 0.09 s fade-out. */
  quickOut: 0.09,
  /** A conversation planet's "+" (new sidechat, L3 sidechat.css: 16 px at top -21 over a Dock planet) shows with the
   *  hint (S3001-02 round 2): the hint stands `gap` above the "+" instead of above the planet, so the "+" sits in the
   *  clear between them, never under the hint's glass (its feather reaches 8 px below the card). */
  plusTop: 21,
} as const;

/** Where a planet is drawn right now (DockOrbs' frame): centre x, top edge, how much of it shows. */
export interface TipAnchor {
  cx: number; top: number; v: number;
  /** The planet's drawn scale (magnification, crossing) and whether it carries the "+" (not the Earth). */
  k: number; plus: boolean;
}

/** Text fields: Space types there (the same list as intent/space.ts). */
const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeOut = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
const mix = (a: number, b: number, q: number) => a + (b - a) * q;

/** A hint leaving on its own clock: `quick` fades (a press, a drag, an overlay), `fold` shrinks back the intent's way
 *  (the pointer went straight to another planet before this hint counted). Space hands it to peekMorph.ts. */
type Out = { mode: 'quick' | 'fold'; at: number; dur: number; p: number; cx: number; top: number; bump: number; key: ConvId | null };
type PartName = 'body' | 'planet' | 'cap' | 'l1' | 'l2' | 'hint';
type Parts = Record<PartName, HTMLElement | null>;
/** The "+" comes in with the hint's newest line once the hover counts (board l2: threshold .. +.35). */
const plusOf = (q: number) => smooth(HOVER.threshold, HOVER.threshold + 0.35, q);

/** The hint's state and its frame loop (no React: DockOrbs feeds it, the view below binds its elements). It is also
 *  the Q end of the Q ⇄ full Peek transition (peekMorph.ts QSide). */
export class QPeekCtl implements QSide {
  private readonly intent = new HoverIntent<ConvId>();
  /** The planet fed to the intent as live (null: none may grow a hint now). */
  private live: ConvId | null = null;
  private enteredAt = 0;
  private out: Out | null = null;
  private raf = 0;
  private timer = 0;
  private drawnP = 0;
  private last = { cx: 0, top: 0, bump: 0, key: null as ConvId | null };
  /** The "+" opacity each planet was last given. */
  private plus = new Map<ConvId, number>();
  private reported: ConvId | null = null;
  private height = 0;
  /** Hidden under the trash or its first-use bubble last frame. */
  private covered = false;
  private rootEl: HTMLDivElement | null = null;
  private parts: Parts = { body: null, planet: null, cap: null, l1: null, l2: null, hint: null };
  /** peekMorph.ts draws the hint (the transition to or from Peek): this loop leaves it alone. */
  private held = false;
  /** Where a planet is drawn now (set by DockOrbs). */
  anchorOf: (id: ConvId) => TipAnchor | null = () => null;
  /** The content to draw (set by the view). */
  onShown: ((id: ConvId) => void) | null = null;
  /** The "+" over a planet: 0 hidden .. 1 shown (set by DockOrbs). */
  onPlus: ((id: ConvId, v: number) => void) | null = null;

  get liveKey() { return this.live; }
  /** The hint is on screen (or folding away). */
  get showing() { return this.drawnP > 0.002 || !!this.out; }

  bind(el: HTMLDivElement | null) {
    this.rootEl = el;
    if (el) this.hide();
  }
  bindPart(name: PartName, el: HTMLElement | null) { this.parts[name] = el; }
  setHeight(h: number) { this.height = h; }

  /** The planet under the pointer that may grow a hint, or null. Leaving folds it the intent's way (grace, retract). */
  hover(id: ConvId | null) {
    if (id === this.live) return;
    // While the transition draws the hint, only remember where the pointer is (resume() reads it).
    if (this.held) { this.live = id; return; }
    const t = now();
    if (this.live !== null) this.intent.leave(this.live, t);
    this.live = id;
    if (id !== null) {
      // HoverIntent restarts from zero on a planet it will not glide to (the hint had not counted yet): the hint on
      // screen folds back on its own (140 ms, HOVER.retractEarly) instead of vanishing in one frame.
      const f = this.intent.frame(t);
      const warm = f.key !== null && f.key !== id && f.committed;
      if (!warm && f.key !== null && f.key !== id && this.drawnP > 0.002 && !this.out) {
        this.out = { mode: 'fold', at: t, dur: HOVER.retractEarly, p: this.drawnP, ...this.last };
      }
      this.intent.enter(id, t);
      this.enteredAt = t;
    }
    this.kick();
  }

  /** Fold at once (a press, a drag, an overlay), or hand over to Peek (`peek` = the planet Space was pressed on): the
   *  hint becomes the Peek from where it stands now (peekMorph.ts), grown or not. Forgets the hover. */
  dismiss(peek: ConvId | false = false) {
    if (peek) {
      const t = now(), o = this.out;
      // Where it stands now: as drawn last frame if it is this planet's hint, else a hint that had not shown yet.
      const q = this.last.key === peek && (this.drawnP > 0.002 || o)
        ? this.pose(peek, this.last.cx, this.last.top, this.drawnP, this.last.bump, o?.mode === 'quick' ? 1 - (t - o.at) / o.dur : 1)
        : this.poseFor(peek, 0);
      // The pointer is on that planet: a close back to the Q peek finds it there (resume()).
      this.live = peek;
      this.intent.reset();
      this.out = null;
      this.stopLoop();
      peekMorph.begin(peek, q);
      return;
    }
    if (this.held) return;
    this.live = null;
    this.intent.reset();
    // Already leaving on a press: let it finish. A fold (the pointer moved on) becomes this exit.
    if (this.out && this.out.mode !== 'fold') return;
    if (this.drawnP <= 0.002) { if (!this.out) { this.hide(); this.stopLoop(); } return; }
    this.out = { mode: 'quick', at: now(), dur: QPEEK.quickOut, p: this.drawnP, ...this.last };
    this.kick();
  }

  // ---------- QSide (peekMorph.ts) ----------

  /** Where a hint on `key` at progress `p` stands (the same numbers draw() uses). */
  private pose(key: ConvId, cx: number, top: number, p: number, bump = 0, k = 1): QPose {
    const W = QPEEK.width, vw = window.innerWidth;
    const left = Math.max(QPEEK.inset, Math.min(vw - QPEEK.inset - W, cx - W / 2));
    const scale = (QPEEK.scale0 + (1 - QPEEK.scale0) * p) * (1 - QPEEK.scanShrink * bump);
    return { key, left, bottom: top - QPEEK.gap, cx, ty: (1 - p) * QPEEK.rise, scale, W, H: this.height, p,
      glass: clamp01(p * 1.6) * clamp01(k), plus: plusOf(p) * clamp01(k) };
  }
  poseFor(key: ConvId, p: number): QPose | null {
    const a = this.anchorOf(key);
    if (!a || a.v < 0.5) return null;
    return this.pose(key, a.cx, a.top - (a.plus ? QPEEK.plusTop * a.k : 0), p);
  }
  root() { return this.rootEl; }
  part(name: PartName) { return this.parts[name]; }
  hold(q: QPose) {
    this.held = true;
    this.out = null;
    this.stopLoop();
    const el = this.rootEl;
    if (!el) return;
    // Its words for this planet (a hint that showed another planet last, or none): React draws them next commit.
    if (el.dataset.dockTip !== q.key) { this.reported = q.key; try { this.onShown?.(q.key); } catch { /* rule 12 */ } }
    el.style.visibility = 'visible';
    el.style.transformOrigin = `${(q.cx - q.left).toFixed(2)}px 100%`;
    el.style.transform = `translate(${q.left.toFixed(2)}px, ${q.bottom.toFixed(2)}px) translateY(-100%) `
      + `translateY(${q.ty.toFixed(2)}px) scale(${q.scale.toFixed(4)})`;
    const { body, l1, l2, hint } = this.parts, th = HOVER.threshold;
    if (body) { body.style.opacity = clamp01(q.p * 3).toFixed(3); body.style.filter = ''; }
    if (l1) l1.style.opacity = smooth(th * 0.6, th + 0.25, q.p).toFixed(3);
    if (l2) l2.style.opacity = smooth(th, th + 0.35, q.p).toFixed(3);
    if (hint) hint.style.opacity = smooth(th + 0.15, 0.95, q.p).toFixed(3);
    this.drawnP = q.p;
    this.last = { cx: q.cx, top: q.bottom + QPEEK.gap, bump: 0, key: q.key };
  }
  setPlus(key: ConvId, v: number) { this.setPlus_(new Map([[key, v]])); }
  release() {
    this.held = false;
    this.intent.reset();
    this.hide();
    this.reported = null;
  }
  resume(key: ConvId) {
    this.held = false;
    const t = now();
    this.intent.reset();
    // Grown on its planet, as a hover that has run its whole curve; folding as usual if the pointer has left.
    this.intent.enter(key, t - HOVER_DONE);
    this.reported = key;
    if (this.live !== key) this.intent.leave(key, t);
    this.live = this.live === key ? key : null;
    this.kick();
  }

  /** A planet moved (DockOrbs' frame, a takeover, the trash): re-place now unless the loop is about to. */
  place() {
    if (this.raf || this.held) return;
    if (this.draw(now())) this.kick();
  }

  stop() { this.stopLoop(); this.intent.reset(); this.live = null; this.out = null; this.held = false; }

  private stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.timer) clearTimeout(this.timer);
    this.raf = 0; this.timer = 0;
  }

  private kick() {
    if (this.timer) { clearTimeout(this.timer); this.timer = 0; }
    if (!this.raf) this.raf = requestAnimationFrame(this.loop);
  }

  private loop = () => {
    this.raf = 0;
    if (this.held) return;
    const t = now();
    if (!this.draw(t)) return;
    const waiting = !this.out && this.live !== null && t - this.enteredAt < HOVER.wait && this.drawnP <= 0.002;
    if (waiting) {
      // Nothing at all changes while the hover waits: a timer, not a frame loop (rule 8).
      const ms = Math.max(0, (this.enteredAt + HOVER.wait - t) * 1000);
      this.timer = window.setTimeout(() => { this.timer = 0; this.kick(); }, ms);
      return;
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  /** Give each planet's "+" its opacity; planets not named go back to hidden. */
  private setPlus_(next: Map<ConvId, number>) {
    for (const [id, v] of this.plus) if (!next.has(id) && v > 0) { try { this.onPlus?.(id, 0); } catch { /* rule 12 */ } }
    for (const [id, v] of next) {
      if (Math.abs((this.plus.get(id) ?? 0) - v) < 0.001) continue;
      try { this.onPlus?.(id, v); } catch { /* rule 12 */ }
    }
    this.plus = next;
  }

  private hide() {
    this.drawnP = 0;
    if (this.plus.size) this.setPlus_(new Map());
    peekMorph.drawQ(null);
    const el = this.rootEl;
    if (!el) return;
    el.style.visibility = 'hidden';
    const { body } = this.parts;
    if (body) { body.style.opacity = '0'; body.style.filter = ''; }
  }

  /** Draw the hint for time `t`; returns whether it still moves. */
  private draw(t: number): boolean {
    const el = this.rootEl;
    if (!el || this.held) return false;
    let p: number, cx: number, top: number, bump = 0, k = 1;
    let moving: boolean;
    const th = HOVER.threshold;
    const plus = new Map<ConvId, number>();
    // Where the hint stands on a planet: above its "+" when it has one.
    const topOf = (a: TipAnchor) => a.top - (a.plus ? QPEEK.plusTop * a.k : 0);
    let key: ConvId | null = null;
    if (this.out) {
      const o = this.out, age = t - o.at, q = clamp01(age / o.dur);
      if (age >= o.dur) { this.out = null; this.hide(); return this.intent.busy(t); }
      const e = easeOut(q);
      p = o.p; cx = o.cx; top = o.top; bump = o.bump * (1 - e);
      if (o.mode === 'fold') p = o.p * (1 - e);
      else k = 1 - e;
      key = o.key;
      if (key !== null) plus.set(key, plusOf(p) * k);
      moving = true;
    } else {
      const f = this.intent.frame(t);
      moving = this.intent.busy(t);
      key = f.scan ? f.scan.to : f.key;
      if (key === null || f.p <= 0.002) { this.hide(); return moving; }
      const b = this.anchorOf(key);
      // A planet that hardly shows (crossing an input, L1 crossing.ts) or that someone else draws now (a drag, a Tide
      // taking it over: L4) has no hint, as the old tooltip (placeTip).
      if (!b || b.v < 0.5 || isTaken(key, 'dock-orb')) { this.hide(); return moving; }
      const a = f.scan ? this.anchorOf(f.scan.from) : null;
      if (f.scan && a) {
        cx = mix(a.cx, b.cx, f.scan.u); top = mix(topOf(a), topOf(b), f.scan.u); bump = f.scan.bump;
        // The "+" hands over from planet to planet as the hint glides.
        if (a.plus) plus.set(f.scan.from, plusOf(f.p) * (1 - f.scan.u));
        if (b.plus) plus.set(key, plusOf(f.p) * f.scan.u);
      } else {
        cx = b.cx; top = topOf(b);
        if (b.plus) plus.set(key, plusOf(f.p));
      }
      p = f.p;
      if (f.shown !== null && f.shown !== this.reported) { this.reported = f.shown; this.onShown?.(f.shown); }
    }
    const q = this.pose(key ?? '', cx, top, p, bump, k);
    const { left, bottom, scale, ty, W } = q;
    // The trash and its first-use bubble win over the hint (L4 sets dockLive.tipSurfaces; old placeTip rule).
    const H = this.height * scale, ax = cx, ay = bottom + ty;
    const box = { l: ax + (left - ax) * scale, r: ax + (left + W - ax) * scale, t: ay - H, b: ay };
    const covered = dockLive.tipSurfaces.some(surface => {
      if (!surface || surface.style.visibility !== 'visible') return false;
      const r = surface.getBoundingClientRect(), gap = 6;
      return box.l < r.right + gap && box.r > r.left - gap && box.b > r.top - gap && box.t < r.bottom + gap;
    });
    if (covered) {
      // Gone at once under the trash (old placeTip rule: the trash comes in front, R3-05 counts overlap frames).
      this.covered = true;
      this.hide();
      return moving;
    }
    if (this.covered) {
      // The trash has gone: the hint grows again along the curve instead of reappearing whole in one frame.
      this.covered = false;
      this.hide();
      this.out = null;
      if (this.live !== null) { this.intent.reset(); this.intent.enter(this.live, t); this.enteredAt = t; }
      return true;
    }
    el.style.visibility = 'visible';
    el.style.transformOrigin = `${(cx - left).toFixed(2)}px 100%`;
    el.style.transform = `translate(${left.toFixed(2)}px, ${bottom.toFixed(2)}px) translateY(-100%) translateY(${ty.toFixed(2)}px) scale(${scale.toFixed(4)})`;
    // The root only moves and scales; the content fades and takes the scan's blur. The glass is peekMorph's, around
    // the card as drawn (a transform is no backdrop root, and the glass is not inside the card anyway: rule 6).
    const { body, l1, l2, hint } = this.parts;
    if (body) {
      body.style.opacity = (clamp01(p * 3) * k).toFixed(3);
      body.style.filter = bump > 0.002 ? `blur(${(QPEEK.scanBlur * bump).toFixed(2)}px)` : '';
    }
    peekMorph.drawQ(q);
    if (l1) l1.style.opacity = smooth(th * 0.6, th + 0.25, p).toFixed(3);
    if (l2) l2.style.opacity = smooth(th, th + 0.35, p).toFixed(3);
    if (hint) hint.style.opacity = smooth(th + 0.15, 0.95, p).toFixed(3);
    this.drawnP = p * k;
    this.last = { cx, top, bump, key };
    this.setPlus_(plus);
    return moving;
  }
}

/** The two lines a hint shows: the older one dim, the newest bright. A conversation whose newest line is the user's
 *  own message (no answer yet) shows that message dim and its status bright. */
function linesOf(c: Conversation): { l1: string; l2: string; err: boolean } {
  const all = lyricsOf(c, 10);
  const words = all.filter(l => l.kind !== 'note' && l.text);
  const pick = words.length ? words : all.filter(l => l.text);
  const newest = pick.at(-1);
  if (!newest || newest.kind === 'user') return { l1: newest?.text ?? '', l2: statusOf(c).text, err: false };
  return { l1: pick.at(-2)?.text ?? '', l2: newest.text, err: newest.kind === 'error' };
}

/** The hint's view: one portal into #oc-overlays whose elements stay the same while its content changes. */
export function QPeekTip({ ctl, root }: { ctl: QPeekCtl; root: HTMLElement | null }) {
  const [id, setId] = useState<ConvId | null>(null);
  // While a text field has the keyboard, Space types there (intent/space.ts rule 1): the hint drops its key line
  // (director, S3001-02 round 2); the rest of it stays.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const read = () => {
      const a = document.activeElement;
      setTyping(!!a && a !== document.body && !!a.closest?.(EDITABLE));
    };
    const out = () => queueMicrotask(read);
    read();
    document.addEventListener('focusin', read);
    document.addEventListener('focusout', out);
    return () => { document.removeEventListener('focusin', read); document.removeEventListener('focusout', out); };
  }, []);
  useLayoutEffect(() => {
    ctl.onShown = setId;
    peekMorph.q = ctl;
    return () => { ctl.onShown = null; if (peekMorph.q === ctl) peekMorph.q = null; };
  }, [ctl]);
  const bindRoot = useCallback((el: HTMLDivElement | null) => {
    ctl.bind(el);
    if (!el || typeof ResizeObserver === 'undefined') return;
    // offsetHeight ignores the transform: the card's own height, for the trash overlap test.
    const ro = new ResizeObserver(() => ctl.setHeight(el.offsetHeight));
    ro.observe(el);
    ctl.setHeight(el.offsetHeight);
    return () => { ro.disconnect(); ctl.bind(null); };
  }, [ctl]);
  if (!root) return null;
  return createPortal(<>
    {/* The one glass of the Q peek and the full Peek (W5-26, peekMorph.ts): before both cards, under them. */}
    <div className="oc-peek-glass oc-overlay-backdrop" aria-hidden ref={bindGlass} />
    <div ref={bindRoot} className="oc-qpeek" data-dock-tip={id ?? ''} aria-hidden>
      <div className="oc-qpeek-body" ref={el => ctl.bindPart('body', el)}>
        {id === BROWSER_ID ? <EarthLines ctl={ctl} typing={typing} /> : id ? <ConvLines ctl={ctl} id={id} typing={typing} />
          : <Lines ctl={ctl} typing={typing} />}
      </div>
    </div>
  </>, root);
}

/** The shared glass and the Q side of the transition, for as long as the Dock is there. */
function bindGlass(el: HTMLDivElement | null) {
  peekMorph.glass = el;
  if (el) el.style.visibility = 'hidden';
}

function ConvLines({ ctl, id, typing }: { ctl: QPeekCtl; id: ConvId; typing: boolean }) {
  const t = useT(); // statusOf / lyricsOf words follow the language
  const c = useOC(s => s.conversations[id]);
  if (!c) return <Lines ctl={ctl} typing={typing} />;
  const st = statusOf(c), att = attentionOf(c), lines = linesOf(c);
  // The capsule's glyph as Peek's island shows it (Peek.tsx), so the hand-off to Peek reads as the same capsule.
  const glyph = st.dots ? <span className="oc-dots">···</span>
    : att && att.tone !== 'blue' ? <span className={`oc-mark oc-tone-${att.tone}`}>{att.mark}</span> : null;
  return <Lines ctl={ctl} typing={typing} planet={<Planet conv={id} size={30} variant="menu" satellites={false} />}
    glyph={glyph} title={titleText(c.title, t)} l1={lines.l1} l2={lines.l2} err={lines.err} />;
}

function EarthLines({ ctl, typing }: { ctl: QPeekCtl; typing: boolean }) {
  const t = useT();
  const b = useBrowser();
  const page = browser.page();
  const host = page.url ? hostOf(page.url) : t('browser|New Tab');
  return <Lines ctl={ctl} typing={typing} planet={<EarthOrb size={30} moons={[]} dir={Math.PI} />} title={pageTitle(page)}
    l1={b.tabs.length > 1 ? t('{n} tabs', { n: b.tabs.length }) : ''} l2={host} />;
}

function Lines({ ctl, typing, planet, glyph, title, l1, l2, err }: {
  ctl: QPeekCtl; typing: boolean; planet?: ReactNode; glyph?: ReactNode; title?: string; l1?: string; l2?: string; err?: boolean;
}) {
  const t = useT();
  // One msgid with the key's place in it (Chinese puts the words around the key differently); the key stays its name.
  const [beforeKey, afterKey = ''] = t('press {key} to peek').split('{key}');
  return (
    <>
      <div className="oc-qpeek-planet" ref={el => ctl.bindPart('planet', el)}>{planet}</div>
      <div className="oc-qpeek-cap" ref={el => ctl.bindPart('cap', el)}>{glyph}<span className="oc-qpeek-cap-t">{title}</span></div>
      <div className="oc-qpeek-l1" data-empty={!l1 || undefined} ref={el => ctl.bindPart('l1', el)}>{l1}</div>
      <div className={`oc-qpeek-l2${err ? ' err' : ''}`} data-empty={!l2 || undefined} ref={el => ctl.bindPart('l2', el)}>{l2}</div>
      <div className="oc-qpeek-hint" data-empty={typing || undefined} ref={el => ctl.bindPart('hint', el)}>
        {beforeKey}<kbd className="oc-qpeek-key">space</kbd>{afterKey}
      </div>
    </>
  );
}
