import { CONTENT_GAUSSIAN as GAUSS } from '../organic/flight/contentGaussian';
import { INTENT, intentMark } from '../debug/intent';

/** Board SPRING { k: 210, c: 25 }, STAGGER 34 ms, GAP 14 px; a new block starts 70 px below its place. */
export const LYRIC = { k: 210, c: 25, stagger: 34, gap: 14, rise: 70, wheel: 30, quiet: 180 } as const;

interface SpringState { x: number; v: number; t: number; at: number }

/** S0201-12: sheets whose springs are moving now, and who waits for them all to rest (organic/columns/Prewarm.tsx: a
 *  brief takes older history only once nothing moves, its own lyrics included). No timer: told by the last tick. */
const moving = new Set<LyricSheet>();
const settleWaiters = new Set<() => void>();
export const lyricsMoving = () => moving.size > 0;
export function onLyricsRest(fn: () => void): () => void {
  settleWaiters.add(fn);
  return () => { settleWaiters.delete(fn); };
}
function noteMoving(sheet: LyricSheet, on: boolean) {
  if (on) { moving.add(sheet); return; }
  if (!moving.delete(sheet) || moving.size) return;
  for (const fn of [...settleWaiters]) { settleWaiters.delete(fn); fn(); }
}
export interface SheetView { page: number; newCount: number; visible: string[] }
export type Dim = 'lit' | 'dim' | 'in' | 'out';

export class LyricSheet {
  private els = new Map<string, HTMLElement>();
  private keys: string[] = [];
  private h = new Map<string, number>();
  private sp = new Map<string, SpringState>();
  private offsets = [0];
  page = 0;
  newCount = 0;
  private top = 0;
  private bottom = 0;
  private raf = 0;
  private lastT = 0;
  private lastKey = '';
  private lastOff: number | null = null;
  private refs: [string, number][] = [];
  private bright = new Set<string>();
  private wheelAcc = 0;
  private wheelLock = false;
  private wheelTimer = 0;
  private sent = '';
  private laidOut = false;
  private snapNext = false;
  private placed = new Set<string>();
  /** Where the blocks that left at the last sync were drawn (consumed by the next layout). */
  private gone: (readonly [number, number, number])[] = [];
  /** When each block's coming in (reveal0) started (ms): a block re-keyed in place mid-fade goes on fading. */
  private revealed = new Map<string, number>();
  reduce = false;

  constructor(private readonly id: string, private readonly onView: (v: SheetView) => void,
    private readonly onOldest?: () => void) {}

  /** The wrapper of block `key` (null: unmounted). */
  bind(key: string, el: HTMLElement | null) {
    if (el) { this.els.set(key, el); this.apply(key); }
    else this.els.delete(key);
  }

  /** The view: its top line and bottom line, in the sheet's own coordinates (the brief layer's). */
  setFrame(top: number, bottom: number) {
    if (top === this.top && bottom === this.bottom) return;
    this.top = top;
    this.bottom = bottom;
    this.lastKey = '';
  }

  /** After a render: the blocks in order, the ones shown at full strength on the newest page. Measures and lays out. */
  sync(keys: string[], bright: string[]) {
    const before = new Set(this.keys);
    const arrived = this.laidOut ? keys.filter(k => !before.has(k)).length : 0;
    // Only blocks after the old newest one are lyrics arriving. Blocks above or among the old ones (older history, a
    // wider window, a turn whose earlier items page in) are set in place, never flown in from below.
    // S0201-12: the old newest block can itself be re-keyed by older history (a stretch keyed `at:<answer>` until its
    // opener pages in, then `after:<opener>`): the newest old block that is still there is the anchor, and as many
    // blocks after it as old ones left after it are those old ones re-keyed in place, set in place too (the 10th flew
    // every one of them in from below as new lyrics, 60 px over the lines above: S3002-01's fixture, 12-03).
    let anchor = -1, left = 0;
    for (let i = this.keys.length - 1; i >= 0; i--) {
      const j = keys.indexOf(this.keys[i]);
      if (j >= 0) { anchor = j; break; }
      left++;
    }
    if (anchor < 0 && this.keys.length) anchor = keys.length;
    for (let i = 0; i < keys.length; i++) {
      if (before.has(keys[i])) continue;
      if (i < anchor || left-- > 0) this.placed.add(keys[i]);
    }
    // Blocks prepended by older history are not news.
    const appended = this.laidOut && this.keys.length ? keys.filter(k => !before.has(k) && !this.placed.has(k)).length : 0;
    this.keys = keys;
    // Where the blocks that leave in this render were drawn (only this render's: a layout that changes nothing returns
    // before it reads them, and a stale one would hide a later block's coming in).
    this.gone = [];
    for (const [k, s] of [...this.sp]) if (!keys.includes(k)) {
      this.gone.push([s.x, s.x + (this.h.get(k) ?? 60), this.revealed.get(k) ?? -Infinity]);
      this.sp.delete(k);
      this.revealed.delete(k);
    }
    this.bright = new Set(bright);
    // S0201-12: a block that just mounted gets its strength before anything reads the page's style (layout below
    // measures it): first styled without it, it was drawn at full strength and eased down to its dim over 0.45 s, a
    // line re-keyed in place by older history flashing white on the Photoshop brief at launch (real window 12-03 10:16).
    for (const k of keys) {
      if (before.has(k)) continue;
      const el = this.els.get(k);
      if (el && el.dataset.dim === undefined) el.dataset.dim = this.page === 0 ? (this.bright.has(k) ? 'lit' : 'dim') : 'out';
    }
    if (this.page > 0 && arrived && appended > 0) this.newCount += appended;
    this.layout(!this.laidOut, this.snapNext);
    this.snapNext = false;
    this.laidOut = true;
  }

  /** A block changed height (ResizeObserver): lay out again. */
  remeasure() { this.layout(false); }

  private baseYs(): Map<string, number> {
    const ys = new Map<string, number>();
    let y = this.bottom;
    for (let i = this.keys.length - 1; i >= 0; i--) {
      const k = this.keys[i];
      y -= this.h.get(k) ?? 60;
      ys.set(k, y);
      y -= LYRIC.gap;
    }
    return ys;
  }

  private layout(first: boolean, snap = false) {
    for (const k of this.keys) {
      const el = this.els.get(k);
      const hgt = el?.offsetHeight;
      if (hgt && Math.abs((this.h.get(k) ?? 0) - hgt) > 0.5) this.h.set(k, hgt);
    }
    let ys = this.baseYs();
    // Reading an older page: what grew, arrived or left elsewhere must not move the page being read. Hold the highest
    // block that is still there in place by moving every older page's offset with it (the first block itself can
    // leave the sheet, e.g. a request that turns out to be the goal).
    if (this.page > 0) {
      const ref = this.refs.find(([k]) => ys.has(k));
      // Every change, however small: a cover or a note easing out changes a height a little each frame.
      const d = ref ? ref[1] - ys.get(ref[0])! : 0;
      if (d !== 0) this.offsets = this.offsets.map((o, i) => (i ? o + d : o));
      // The oldest screen stops with the first block just under the top line, whatever came or went above (no gap
      // under the island, director 12-02).
      const k0 = this.keys[0];
      const stop = k0 === undefined ? 0 : this.top + 8 - ys.get(k0)!;
      if (this.offsets[this.page] > stop) this.offsets[this.page] = stop;
    }
    this.refs = this.keys.map(k => [k, ys.get(k)!] as [string, number]);
    ys = this.baseYs();
    const off = this.offsets[this.page] ?? 0;
    const sig = this.keys.map(k => `${k}:${Math.round(ys.get(k)!)}`).join('|') + `@${off}`;
    if (!first && !snap && sig === this.lastKey) { this.dim(ys, off); return; }
    const prevOff = this.lastOff ?? off;
    // Moving down (to older) the bottom block leads; moving up (newer, or a new lyric pushing up) the top one leads.
    const dir = off > prevOff ? 1 : -1;
    this.lastKey = sig;
    this.lastOff = off;
    // The blocks in play (board `vis`): near the view where they go. Ranked top to bottom, reversed going older; the
    // ones leaving past the leading edge go at once.
    const vis = this.keys.filter(k => {
      const y = ys.get(k)! + off;
      return y < this.bottom + 260 && y + (this.h.get(k) ?? 60) > this.top - 260;
    });
    const order = dir > 0 ? [...vis].reverse() : vis;
    const rank = new Map(order.map((k, n) => [k, n]));
    const now = performance.now();
    // Where what is already there ends now (the lowest bottom of the blocks on their springs): a new lyric waits below
    // that, never over a block that has not moved yet (a tall arrival at its place + 70 lay over the cover above it).
    let below = -Infinity;
    for (const [k, s] of this.sp) below = Math.max(below, s.x + (this.h.get(k) ?? 60));
    // Where blocks are drawn now (before this layout), for what lands in empty space.
    // (A block that left this render counts where it was: a line re-keyed in place is not new ink.)
    const drawn: (readonly [number, number, number])[] = [...[...this.sp].map(([k, s]) => [s.x, s.x + (this.h.get(k) ?? 60), this.revealed.get(k) ?? -Infinity] as const), ...this.gone];
    this.gone = [];
    for (const k of this.keys) {
      const target = ys.get(k)! + off;
      let s = this.sp.get(k);
      if (!s && this.placed.delete(k)) {
        this.sp.set(k, s = { x: target, v: 0, t: target, at: 0 });
        this.apply(k);
        // In sight, over space nothing was drawn in: through the content gaussian, never popping in within one frame.
        const hk = this.h.get(k) ?? 60;
        if (!first && !this.reduce && target + hk > this.top && target < this.bottom) {
          const under = drawn.filter(([y0, y1]) => target < y1 && target + hk > y0);
          // Over empty space: from nothing. Over a line re-keyed in place while it was still coming in: on from there.
          const since = under.length ? Math.max(...under.map(u => u[2])) : -Infinity;
          if (!under.length) this.reveal0(k, now);
          else if (now - since < GAUSS.duration * 1000) this.reveal0(k, since);
          else {
            // Re-keyed in place but grown by a cover older history brought (its line stays where it was): the cover
            // comes in through the gaussian, the line as it was.
            const span = Math.max(...under.map(u => u[1])) - Math.min(...under.map(u => u[0]));
            if (hk > span + 8) this.revealCovers(k);
          }
        }
        continue;
      }
      if (!s && !first && !this.reduce) {
        // A new lyric waits below its place (and below the others) and rises after the others have moved.
        const start = Math.max(target, below + LYRIC.gap) + LYRIC.rise;
        this.sp.set(k, s = { x: start, v: 0, t: target, at: now + (vis.length + 1) * LYRIC.stagger });
        below = start + (this.h.get(k) ?? 60);
        this.apply(k);
        continue;
      }
      if (!s || first || this.reduce || snap) {
        this.sp.set(k, s = { x: target, v: 0, t: target, at: 0 });
        this.apply(k);
        continue;
      }
      if (Math.abs(s.t - target) < 0.5) {
        // A sub-pixel change (a height easing a little): no new spring, but never left behind either.
        if (s.t !== target) { if (s.x === s.t && s.v === 0) s.x = target; s.t = target; this.apply(k); }
        continue;
      }
      s.t = target;
      s.at = now + (rank.get(k) ?? 0) * LYRIC.stagger;
    }
    this.dim(ys, off);
    if (!this.raf && [...this.sp.values()].some(s => s.x !== s.t || s.v !== 0)) { this.raf = requestAnimationFrame(this.tick); noteMoving(this, true); }
  }

  /** The content is swapped under a blur (Smart <-> Original): the next layout puts every block in its place at once,
   *  on the newest page, so the column clears on the new words already set (board setMode: the swap is a cut). */
  cut() {
    this.snapNext = true;
    this.page = 0;
    this.offsets = [0];
    this.newCount = 0;
    this.lastKey = '';
  }

  /** Board renderVals: on the newest page the newest block (and the current cover) at full strength, the rest .36; on
   *  an older page the blocks in view at .82, the rest .3 (brief.css). Also says which blocks are in view. */
  private dim(ys: Map<string, number>, off: number) {
    const visible: string[] = [];
    for (const k of this.keys) {
      const y = ys.get(k)! + off, h = this.h.get(k) ?? 60;
      const inView = y + h > this.top - 8 && y < this.bottom + 8;
      if (inView) visible.push(k);
      const d: Dim = this.page === 0 ? (this.bright.has(k) ? 'lit' : 'dim') : inView ? 'in' : 'out';
      const el = this.els.get(k);
      if (el && el.dataset.dim !== d) el.dataset.dim = d;
    }
    const view = { page: this.page, newCount: this.newCount, visible };
    const sig = JSON.stringify(view);
    if (sig !== this.sent) { this.sent = sig; this.onView(view); }
  }


  /** A block landing in sight over empty space comes in through the content gaussian (opacity 0 -> 1, blur 4 -> 0,
   *  1.07 -> 1 about its own centre; 100 ms, compositor animations: nothing runs once they are done). The opacity is the
   *  wrapper's (its line keeps its dim); the blur and the scale are the line's, about its own box (the wrapper's scale
   *  would scale about its untranslated box and slide the line). */
  private reveal0(k: string, from: number) {
    const el = this.els.get(k), line = el?.firstElementChild as HTMLElement | null;
    if (!el || typeof el.animate !== 'function') return;
    const total = GAUSS.duration * 1000, done = Math.min(1, Math.max(0, (performance.now() - from) / total));
    this.revealed.set(k, from);
    const t = { duration: total * (1 - done), easing: 'ease-in-out' };
    el.animate([{ opacity: done }, { opacity: 1 }], t);
    line?.animate([{ filter: `blur(${(GAUSS.radius * (1 - done)).toFixed(2)}px)`, scale: String(1 + (GAUSS.spotlightScale - 1) * (1 - done)) },
      { filter: 'blur(0px)', scale: '1' }], t);
  }

  private revealCovers(k: string) {
    const t = { duration: GAUSS.duration * 1000, easing: 'ease-in-out' };
    for (const c of this.els.get(k)?.querySelectorAll<HTMLElement>('[data-brief-cover]') ?? []) {
      if (typeof c.animate === 'function') c.animate([{ opacity: 0, filter: `blur(${GAUSS.radius}px)` }, { opacity: 1, filter: 'blur(0px)' }], t);
    }
  }

  private apply(k: string) {
    const el = this.els.get(k), s = this.sp.get(k);
    if (!el || !s) return;
    el.style.transform = `translate3d(0,${(s.x - this.top).toFixed(2)}px,0)`;
    if (INTENT.on) intentMark(el, 'brief-page: line');
  }

  private tick = (now: number) => {
    this.raf = 0;
    // One step a frame, at most 1/30 s; a clock that went back (a page that changed clocks) steps a 60 Hz frame.
    const raw = (now - (this.lastT || now)) / 1000;
    const dt = raw > 0 ? Math.min(1 / 30, raw) : 1 / 60;
    this.lastT = now;
    let busy = false;
    for (const [k, s] of this.sp) {
      if (now < s.at) { busy = true; continue; }
      if (s.x === s.t && s.v === 0) continue;
      const f = -LYRIC.k * (s.x - s.t) - LYRIC.c * s.v;
      s.v += f * dt;
      s.x += s.v * dt;
      if (Math.abs(s.x - s.t) < 0.3 && Math.abs(s.v) < 4) { s.x = s.t; s.v = 0; } else busy = true;
      this.apply(k);
    }
    if (busy) this.raf = requestAnimationFrame(this.tick);
    else { this.lastT = 0; noteMoving(this, false); }
  };

  /** The next older page's offset, pushed (no layout). False at the oldest loaded page. */
  private pushOlder(): boolean {
    const ys = this.baseYs(), off = this.offsets[this.page] ?? 0;
    let cut: string | undefined;
    for (let i = this.keys.length - 1; i >= 0; i--) {
      if (ys.get(this.keys[i])! + off < this.top - 1) { cut = this.keys[i]; break; }
    }
    if (!cut) return false;
    let next = off + (this.bottom - (ys.get(cut)! + off + (this.h.get(cut) ?? 60)));
    // The oldest page stops with the first block just under the top line.
    next = Math.min(next, this.top + 8 - ys.get(this.keys[0])!);
    if (next <= off + 1) return false;
    this.offsets = [...this.offsets.slice(0, this.page + 1), next];
    this.page++;
    return true;
  }

  /** One page older. False at the oldest loaded page. */
  older(): boolean {
    if (!this.pushOlder()) { this.onOldest?.(); return false; }
    this.layout(false);
    return true;
  }

  /** Opens on the page that shows block `key` (the full transcript's reading place when the column turns brief),
   *  set in place at once: the column flight lands its lines where they are read. */
  reveal(key: string) {
    if (!this.keys.includes(key)) return;
    let moved = false;
    for (let i = 0; i < 64; i++) {
      const y = this.baseYs().get(key)! + (this.offsets[this.page] ?? 0);
      if (y >= this.top - 1 || !this.pushOlder()) break;
      moved = true;
    }
    if (moved) this.layout(false, true);
  }

  /** One page newer. False on the newest page. */
  newer(): boolean {
    if (this.page === 0) return false;
    this.page--;
    this.offsets = this.offsets.slice(0, this.page + 1);
    if (this.page === 0) this.newCount = 0;
    this.layout(false);
    return true;
  }

  toLive() {
    if (this.page === 0) return;
    this.page = 0;
    this.offsets = [0];
    this.newCount = 0;
    this.layout(false);
  }

  /** A wheel event (deltaY in px): one continuous run turns one page. */
  wheel(deltaY: number) {
    this.wheelAcc += deltaY;
    window.clearTimeout(this.wheelTimer);
    this.wheelTimer = window.setTimeout(() => { this.wheelLock = false; this.wheelAcc = 0; }, LYRIC.quiet);
    if (this.wheelLock || Math.abs(this.wheelAcc) < LYRIC.wheel) return;
    this.wheelLock = true;
    if (this.wheelAcc < 0) this.older(); else this.newer();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    noteMoving(this, false);
    window.clearTimeout(this.wheelTimer);
    this.els.clear();
  }

  /** Debug and checks: every block's spring (target, place) and the page. */
  state() {
    return { conv: this.id, page: this.page, newCount: this.newCount, offsets: [...this.offsets], top: this.top, bottom: this.bottom,
      blocks: this.keys.map(k => ({ key: k, h: this.h.get(k) ?? 0, x: this.sp.get(k)?.x ?? NaN, t: this.sp.get(k)?.t ?? NaN })) };
  }
}
