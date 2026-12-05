// LL's place in the Dock row, frame by frame from L1's column motion (CANDIDATES L1-14). Owner: L2.
//
// The geometry gives LL's target only (`g.ll`): in Auto it stands at the row's left inset; in Focused and Split
// (R19's fused capsule) it sits in the capsule's left end. Taking that target at once made LL jump in one frame, and in Split -> Focused on the
// right half it landed on the left half's input before the capsule came (L1-14). Here LL follows the columns:
// - Riding: LL keeps to the live left end of the column it sits in or stands beside, at an offset that L1's `embed`
//   spring (ColumnLive.embed, 0 .. 1) takes from "beside it" (Auto) to "inside its left end" (Focused, Split). So it
//   moves with that bar, never faster than it plus that short offset. Auto <-> Focused on the column LL stands beside,
//   or a capsule handing over in place, is a slide inside its own capsule.
// - Crossing: when LL's way to its target, or where it is, meets another input (its live bar or where that bar goes,
//   the sidechat bar), LL does what a Dock planet does (L1 crossing.ts): it fades out (and shrinks a little) where it
//   stands, riding the capsule it was in; out of sight it takes its new place, riding the capsule it goes to; it comes
//   back once no other input shows over that place. Then it rides again.
import { oc } from '../../store';
import type { ConvId } from '../../store/types';
import type { OrganicGeometry, Rect } from '../layout/geometry';
import { columnMotion, liveColumn } from '../layout/columnMotion';
import { CROSS } from '../layout/crossing';
import { Motion } from '../dock/motion';

type Anchor = 'free' | ConvId;

/** LL's circle on screen now and how much of it shows (written every LL frame; the Dock reads it so a planet never
 *  lands on LL, nor LL on a planet). */
export const llLive = { x: 0, y: 0, d: 36, v: 1 };
interface Cross { phase: 'out' | 'wait' | 'in'; from: Anchor; to: Anchor }

const op = (el: Element) => {
  let a = 1;
  for (let n: Element | null = el; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.visibility === 'hidden' || cs.display === 'none') return 0;
    a *= +cs.opacity;
  }
  return a;
};
const meets = (a: { l: number; r: number; t: number; b: number }, r: Rect) =>
  a.l < r.x + r.w && r.x < a.r && a.t < r.y + r.h && r.y < a.b;

export class LLPlace {
  /** How much of LL shows (1 normally; below 1 while it crosses). */
  readonly v = new Motion(1);
  x = 0;
  private cross: Cross | null = null;
  private key = '';
  /** Where LL sat before this change (the capsule, or free): its own, not an input it crosses. */
  private sitting: Anchor = 'free';
  /** LL's centre less the left end of the first bar beside it, in Auto / Split (learnt from the geometry). */
  private freeOffset: number | null = null;

  private freeX(g: OrganicGeometry) { return g.metrics.inset + g.metrics.me / 2; }
  private capsuleX(id: ConvId, g: OrganicGeometry) {
    const lv = liveColumn(id);
    return lv && !lv.pane ? lv.bar.x + g.metrics.barHeight / 2 : null;
  }
  private anchorX(a: Anchor, g: OrganicGeometry) { return a === 'free' ? this.freeX(g) : this.capsuleX(a, g) ?? this.x; }
  private embeds() {
    return columnMotion.getViews().map(v => ({ id: v.id, lv: liveColumn(v.id) }))
      .filter(c => c.lv && !c.lv.pane && c.lv.embed > 1e-3) as { id: ConvId; lv: NonNullable<ReturnType<typeof liveColumn>> }[];
  }
  /** Riding: with the left end of the most embedded column, from beside it to inside it by its embed spring. While
   *  the island is out (S3001-04) the capsule's left end has given way by the island's room and LL stays put: that
   *  room is taken off (the bar's edge moves by exactly that room each frame, columnMotion tideOnly). */
  private rideX(g: OrganicGeometry) {
    const e = this.embeds().sort((a, b) => b.lv.embed - a.lv.embed)[0];
    if (!e) return this.freeX(g);
    const k = Math.min(1, e.lv.embed), beside = this.freeOffset ?? -(g.metrics.me / 2 + 8);
    const room = Math.min(oc().llTide?.room ?? 0, g.llIsland?.cap ?? Infinity);
    return e.lv.bar.x + beside * (1 - k) + (g.metrics.barHeight / 2 - room) * k;
  }
  /** The capsule LL sits in now (embed over half), else its free spot. */
  private current(): Anchor {
    const best = this.embeds().sort((a, b) => b.lv.embed - a.lv.embed)[0];
    return best && best.lv.embed > 0.5 ? best.id : 'free';
  }
  private target(g: OrganicGeometry): Anchor {
    // Focused, and Split's fused capsule (R19, L6: LL in its first segment's left end), carry LL inside.
    return (g.arrangement === 'focused' || g.arrangement === 'split') && g.columns[0] ? g.columns[0].id : 'free';
  }

  /** Whether LL's way from `x0` to its target meets another input, now or where that input goes. */
  private crosses(g: OrganicGeometry, x0: number, to: Anchor, rowY: number) {
    const x1 = to === 'free' ? this.freeX(g) : g.ll.cx;
    const r = g.metrics.me / 2 + CROSS.margin;
    const way = { l: Math.min(x0, x1) - r, r: Math.max(x0, x1) + r, t: rowY - r, b: rowY + r };
    const own = new Set<ConvId>([to, this.sitting, this.current()].filter((a): a is ConvId => a !== 'free'));
    const rects: Rect[] = [];
    for (const v of columnMotion.getViews()) {
      if (own.has(v.id)) continue;
      const lv = liveColumn(v.id);
      if (lv && !lv.pane) rects.push(lv.bar);
      const tg = g.columns.find(c => c.id === v.id);
      if (tg) rects.push(tg.bar);
    }
    for (const c of g.columns) if (!own.has(c.id) && !columnMotion.getViews().some(v => v.id === c.id)) rects.push(c.bar);
    if (g.sidechat) rects.push(g.sidechat.bar);
    for (const s of document.querySelectorAll('.oc-sc-bar-shape')) {
      if (op(s) < 0.1) continue;
      const b = s.getBoundingClientRect();
      rects.push({ x: b.x, y: b.y, w: b.width, h: b.height });
    }
    return rects.some(rc => meets(way, rc));
  }

  /** Whether LL at `x` shows over no input but its own capsule (what is on screen now, 0.1 or more). */
  private clear(g: OrganicGeometry, x: number, to: Anchor, y: number) {
    const r = g.metrics.me / 2 + CROSS.margin;
    const me = { l: x - r, r: x + r, t: y - r, b: y + r };
    for (const bar of document.querySelectorAll<HTMLElement>('.oc-bar')) {
      if (bar.closest('.l4-carrier') || (to !== 'free' && bar.dataset.bar === to)) continue;
      const s = bar.querySelector('.oc-bar-shape');
      if (!s || op(s) < 0.1) continue;
      const b = s.getBoundingClientRect();
      if (meets(me, { x: b.x, y: b.y, w: b.width, h: b.height })) return false;
    }
    for (const s of document.querySelectorAll('.oc-sc-bar-shape')) {
      if (op(s) < 0.1) continue;
      const b = s.getBoundingClientRect();
      if (meets(me, { x: b.x, y: b.y, w: b.width, h: b.height })) return false;
    }
    // Nor a Dock planet (or one fading out of the Dock) where LL comes back: Focused puts planets on LL's free spot.
    for (const s of document.querySelectorAll('.oc-dock-orb, .oc-dock-ghost')) {
      if (op(s) < 0.1) continue;
      const b = s.getBoundingClientRect();
      if (b.width > 4 && meets({ l: x - g.metrics.me / 2, r: x + g.metrics.me / 2, t: me.t, b: me.b }, { x: b.x, y: b.y, w: b.width, h: b.height })) return false;
    }
    return true;
  }

  /** One frame: LL's x and how much of it shows. `y` is LL's row centre on screen now (rise included). */
  step(g: OrganicGeometry, t: number, y: number): { x: number; v: number; busy: boolean } {
    const to = this.target(g);
    const size = `${g.viewport.w}x${g.viewport.h}`, key = `${size}:${to}`;
    if (to === 'free' && g.columns[0]) this.freeOffset = g.ll.cx - g.columns[0].bar.x;
    if (key !== this.key) {
      const sameWindow = this.key.startsWith(`${size}:`);
      this.key = key;
      if (!sameWindow) { this.cross = null; this.v.set(1); }
      else if (this.cross) {
        // A new change mid-crossing: go on toward the new target; out again if it is back in sight and must cross.
        const c = this.cross;
        if (c.phase === 'in' && this.crosses(g, this.x, to, y)) { c.from = c.to; c.phase = 'out'; this.v.aim(0, t, CROSS.out); }
        c.to = to;
      } else if (this.crosses(g, this.x, to, y)) {
        this.cross = { phase: 'out', from: this.sitting, to };
        this.v.aim(0, t, CROSS.out);
      }
    }
    let x: number;
    const c = this.cross;
    if (!c) x = this.rideX(g);
    else {
      if (c.phase === 'out' && this.v.value(t) < 0.01) c.phase = 'wait';
      x = this.anchorX(c.phase === 'out' ? c.from : c.to, g);
      if (c.phase === 'wait' && this.clear(g, x, c.to, y)) { c.phase = 'in'; this.v.aim(1, t, CROSS.in); }
      // Back in sight and riding again once the plain ride is where it is.
      if (c.phase === 'in' && this.v.value(t) > 0.999 && Math.abs(this.rideX(g) - x) < 0.5) this.cross = null;
    }
    this.x = x;
    if (!this.cross) this.sitting = to;
    return { x, v: Math.min(1, Math.max(0, this.v.value(t))), busy: !!this.cross || this.v.moving(t) };
  }
}
