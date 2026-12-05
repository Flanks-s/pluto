// Drawer r3 orbit band: what the band draws, in window px, from the editing layout (positionGeometry.ts: the merged
// board's engine) and the board's own constants (design/sprint-26120102/project/Drawer.dc.html v36). Pure functions
// and the Kuiper belt's detent physics (board beltTick); OrbitBand.tsx renders them.
import type { ConvId, PlanetBody } from '../../../store/types';
import { check, lastTag, type ArrangementDraft } from '../arrangement';
import { bandPos, chatCount, editGeo, tagLines, textWidth, type BandLayout, type EditGeo, type TagItem }
  from '../positionGeometry';

/** Board curves. EASE: most moves; SPRING_P: planets, names and orbits when the belt hands a planet over (r2);
 *  EASE_GW: GravityWell's (the planets' flights in and out, the stage). */
export const EASE = 'cubic-bezier(.32,.72,.24,1)';
export const SPRING = 'cubic-bezier(.3,1.35,.5,1)';
export const SPRING_P = 'cubic-bezier(.34,1.32,.5,1)';
export const EASE_GW = 'cubic-bezier(.32,.72,0,1)';
/** The stage's bottom row, planets, tags and orbits share one duration and easing so they stay aligned (board MOVE);
 *  within 900 ms of a belt crossing they take 640 ms on SPRING_P (board springUntil / MV / EZ). */
export const MOVE = 520, MOVE_SPRINGY = 640, SPRINGY_FOR = 900;

export const DETENT = 32, LIGHT = 0.12, LIGHT_MS = 420, V_SLOW = 350, REARM_MS = 280;
/** Under 4 px a press is not a drag (board elMove `dist > 4`); a torn name snaps off past 44 px. */
export const MOVED = 4, SNAP = 44;

/** The editing layout for this window (the chats in Organic, held while editing). */
export const bandGeo = (vw: number, vh: number): EditGeo => editGeo(vw, vh, chatCount());

/** The band's rest radius for the belt: the boundary between the last column and the first Dock orbit (board restR). */
export function restR(BP: BandLayout): number {
  const p = BP.pos, kb = BP.kb;
  if (kb >= 1 && kb <= BP.L && p[kb]) return (p[kb - 1].r + p[kb].r) / 2;
  if (kb >= 1 && p[kb - 1]) return p[kb - 1].r + 40;
  return (p[0]?.r ?? 80) - 30;
}

/** The orbit under a point: in the band (below its top, right of the sun's cluster), the nearest radius within 40 px
 *  (board orbitAt). */
export function orbitAt(G: EditGeo, BP: BandLayout, x: number, y: number): number {
  if (y < G.bandTop - 6 || x < G.sun.x + 16) return -1;
  const r = Math.hypot(x - G.sun.x, y - G.sun.y);
  let best = -1, bd = Infinity;
  BP.pos.forEach((p, i) => { const d = Math.abs(p.r - r); if (d < bd) { bd = d; best = i; } });
  return bd < 40 ? best : -1;
}

export function bodySpot(sun: { x: number; y: number }, p: { x: number; y: number; r: number }, j: number, d = 30) {
  if (!j) return { x: p.x, y: p.y };
  const th = Math.atan2(p.y - sun.y, p.x - sun.x) - j * Math.max(0.075, (d + 6) / Math.max(1, p.r));
  return { x: sun.x + p.r * Math.cos(th), y: sun.y + p.r * Math.sin(th) };
}

/** A name tag laid out on its line (board renderVals tags): its centre, width and whether it shares an orbit. */
export interface TagSpot { id: ConvId; orbit: number; j: number; x: number; y: number; w: number; line: 'A' | 'B' }

/** The name each tag shows: the short name when there is one, else the chat's title, never truncated. */
export type NameOf = (id: ConvId) => string;
export const TAG_PAD = 19;   // 9 px padding each side + 1 (board tw(text, 11) + 19)

/** Every tag's place: the first tag of each orbit on the two lines (tagLines), the extra ones of an overlapping orbit on
 *  the other line, 10 px lower and 14 px further right each (board). */
export function tagSpots(G: EditGeo, BP: BandLayout, dr: ArrangementDraft, nameOf: NameOf): TagSpot[] {
  const items: TagItem[] = [];
  BP.pos.forEach((p, i) => {
    const id = dr.orb[i]?.tags[0];
    if (i <= BP.L && id) items.push({ i, px: p.x, py: p.y, raised: p.raised, w: textWidth(nameOf(id)) + TAG_PAD });
  });
  const TL = new Map<number, TagItem>();
  tagLines(G, items).forEach(t => TL.set(t.i, t));
  const out: TagSpot[] = [];
  dr.orb.forEach((o, oi) => {
    const p = BP.pos[oi];
    if (!p) return;
    const sp = TL.get(oi);
    o.tags.forEach((id, j) => {
      const w = textWidth(nameOf(id)) + TAG_PAD;
      const line: 'A' | 'B' = sp?.line ?? (p.raised ? 'A' : 'B');
      let x = sp?.x ?? p.x, y = sp?.y ?? (G.ROW + (p.raised ? -36 : 30));
      if (j > 0) {
        const L2 = line === 'B' ? 'A' : 'B', y2 = G.ROW + (L2 === 'A' ? -36 : 30);
        y = y2 + (j - 1) * 10;
        x = G.sun.x + Math.sqrt(Math.max(0, p.r * p.r - (y2 - G.sun.y) ** 2)) + (j - 1) * 14;
      }
      out.push({ id, orbit: oi, j, x, y, w, line });
    });
  });
  return out;
}

/** The whole band for a draft at a window size. */
export interface BandFrame {
  G: EditGeo;
  BP: BandLayout;
  bad: Set<number>;
  ok: boolean;
  tags: TagSpot[];
}
export function bandFrame(vw: number, vh: number, dr: ArrangementDraft, nameOf: NameOf): BandFrame {
  const G = bandGeo(vw, vh), BP = bandPos(G, dr), ck = check(dr);
  return { G, BP, bad: new Set(ck.bad), ok: ck.ok, tags: tagSpots(G, BP, dr, nameOf) };
}

// ───── the Kuiper belt (board beltBegin / beltTick / restR) ─────
export interface BeltState {
  Rptr: number; prev: number; aPtr: number; Rd: number; v: number; t: number; speed: number; slowFor: number;
  crossed: boolean; lastCross: number; crossN: number; snapUntil: number; releasing: boolean; k0: number;
}
export function beltBegin(BP: BandLayout, Rptr: number, aPtr: number, autoCols: number, now: number): BeltState {
  return { Rptr, prev: Rptr, aPtr, Rd: restR(BP), v: 0, t: now, speed: 0, slowFor: 0, crossed: false, lastCross: -1e9,
    crossN: 0, snapUntil: 0, releasing: false, k0: autoCols };
}
const beltLight = (b: BeltState, now: number) => b.crossed && (now - b.lastCross < LIGHT_MS || b.slowFor < REARM_MS);

export interface BeltStep {
  /** The column count to commit this frame, or null (no crossing). dir: +1 outward, −1 inward. */
  cols: number | null; dir: number; lightCross: boolean;
  /** The belt's drawn radius, the strain (0…1, how hard it is pulled against a detent), light detents. */
  R: number; strain: number; light: boolean;
  /** The belt has sprung back after the release and the drag ends. */
  done: boolean;
}
/** One frame of the belt (board beltTick, slow-motion 1): the detents, the crossing, the spring. */
export function beltStep(b: BeltState, G: EditGeo, draft: ArrangementDraft, now: number, reduced: boolean): BeltStep {
  const dtR = Math.min(0.05, Math.max(0.001, (now - b.t) / 1000)), dt = dtR;
  b.t = now;
  const inst = Math.abs(b.Rptr - b.prev) / dtR;
  b.prev = b.Rptr;
  b.speed += (inst - b.speed) * (1 - Math.exp(-dtR / 0.06));
  if (b.speed < V_SLOW) b.slowFor += dtR * 1000; else b.slowFor = 0;
  if (b.crossed && b.slowFor >= REARM_MS && now - b.lastCross >= LIGHT_MS) b.crossed = false;
  let dr = draft, dir = 0, lightCross = false;
  const L = lastTag(draft);
  if (!b.releasing) {
    for (let it = 0; it < 5; it++) {
      const lt = beltLight(b, now), BP = bandPos(G, dr), k = BP.kb, kmax = Math.max(1, Math.min(G.kmax, BP.L + 1));
      const T = DETENT * (lt ? LIGHT : 1);
      let nk = k;
      if (dir >= 0 && k < kmax && BP.pos[k] && b.Rptr > BP.pos[k].r + T) nk = k + 1;
      else if (dir <= 0 && k > 1 && b.Rptr < BP.pos[k - 1].r - T) nk = k - 1;
      if (nk === k) break;
      dir = nk > k ? 1 : -1;
      dr = { ...dr, autoCols: nk };
      lightCross = lt;
      b.crossed = true; b.lastCross = now; b.slowFor = 0; b.crossN++; b.snapUntil = now + 420;
    }
  }
  const light = beltLight(b, now), lam = light ? LIGHT : 1;
  const BP = bandPos(G, dr), k = BP.kb, kmax = Math.max(1, Math.min(G.kmax, L + 1)), rest = restR(BP), d = b.Rptr - rest;
  const out = d >= 0, bounded = out ? k >= kmax : k <= 1;
  const edge = out ? (BP.pos[k] ? BP.pos[k].r : rest + 40) : (BP.pos[k - 1] ? BP.pos[k - 1].r : rest - 40);
  const c = Math.max(12, Math.abs(edge - rest)), ad = Math.abs(d), damped = c * Math.tanh(ad / c);
  const mapped = Math.sign(d) * (bounded ? damped : ad * (1 - lam) + damped * lam);
  const strain = b.releasing ? 0 : Math.min(1, Math.max(0, (ad - 0.3 * c) / (0.7 * c + DETENT))) * (bounded ? 1 : lam);
  const target = b.releasing ? rest : rest + mapped;
  const snapping = now < b.snapUntil || b.releasing, w = snapping ? 24 : 70, z = snapping && !reduced ? 0.42 : 1;
  for (let i = 0; i < 4; i++) { const acc = w * w * (target - b.Rd) - 2 * z * w * b.v; b.v += acc * dt / 4; b.Rd += b.v * dt / 4; }
  const done = b.releasing && Math.abs(target - b.Rd) < 0.3 && Math.abs(b.v) < 6;
  return { cols: dir ? dr.autoCols : null, dir, lightCross, R: b.Rd, strain, light, done };
}

/** The belt's label (AUTO · N) sits on the belt, above the Dock row (board beltLX / beltLY). */
export function beltLabelAt(G: EditGeo, R: number) {
  const lDy = Math.min(96, 0.72 * R, G.ROW - (G.fit.y + G.fit.h) - 12);
  return { x: G.sun.x + Math.sqrt(Math.max(0, R * R - lDy * lDy)), y: G.ROW - lDy };
}

/** The body a tag carries when its pair is locked. */
export function pairBody(d: ArrangementDraft, id: ConvId): PlanetBody | null {
  return d.lockedBodyOf[id] ?? null;
}
