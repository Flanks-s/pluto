// Where things sit: geometry seats for a layout, and the live rect of a part when its owner draws it (L4).
// A flight steers toward the live rect when there is one, so it lands where the owner's own transition actually is,
// not where the geometry says it will be (ARCHITECTURE rule 3: the destination shows in the frame the copy goes away).
import { computeGeometry, type OrganicGeometry, type Rect } from '../layout/geometry';
import type { ConvId, OrganicLayout } from '../../store/types';
import { oc } from '../../store';
import { partEl, type Part } from './takeover';

export interface Seat { cx: number; cy: number; d: number }

export const viewport = () => ({ w: window.innerWidth, h: window.innerHeight });
export const geo = (l: OrganicLayout): OrganicGeometry => { const v = viewport(); return computeGeometry(l, v.w, v.h, oc().dockTide); };

/** A conversation's planet seat in a geometry: header planet if it has a column, else its Dock slot. */
export function seatIn(g: OrganicGeometry, id: ConvId): (Seat & { part: Part }) | null {
  const c = g.columns.find(x => x.id === id);
  if (c) return { cx: c.orb.cx, cy: c.orb.cy, d: c.orb.d, part: 'header-orb' };
  const o = g.dockOrbs.find(x => x.id === id);
  if (o) return { cx: o.cx, cy: o.cy, d: o.d, part: 'dock-orb' };
  return null;
}

export function barIn(g: OrganicGeometry, id: ConvId): Rect | null {
  return g.columns.find(x => x.id === id)?.bar ?? null;
}

export function titleIn(g: OrganicGeometry, id: ConvId): Rect | null {
  return g.columns.find(x => x.id === id)?.title ?? null;
}

/** Live rect of a part's element, if its owner follows the takeover contract and it is laid out. */
export function liveRect(id: ConvId, part: Part): Rect | null {
  const el = partEl(id, part);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}

/** A part's seat: live when drawn, else from the geometry. */
export function partSeat(g: OrganicGeometry, id: ConvId, part: Part): Seat | null {
  const r = liveRect(id, part);
  if (r) return { cx: r.x + r.w / 2, cy: r.y + r.h / 2, d: Math.min(r.w, r.h) };
  if (part === 'bar' || part === 'title') {
    const b = part === 'bar' ? barIn(g, id) : titleIn(g, id);
    return b ? { cx: b.x + b.w / 2, cy: b.y + b.h / 2, d: Math.min(b.w, b.h) } : null;
  }
  const s = seatIn(g, id);
  return s && s.part === part ? s : null;
}

export function partRect(g: OrganicGeometry, id: ConvId, part: Part): Rect | null {
  const r = liveRect(id, part);
  if (r) return r;
  if (part === 'bar') return barIn(g, id);
  if (part === 'title') return titleIn(g, id);
  const s = seatIn(g, id);
  return s && s.part === part ? { x: s.cx - s.d / 2, y: s.cy - s.d / 2, w: s.d, h: s.d } : null;
}

export const inRect = (r: Rect, x: number, y: number, pad = 0) =>
  x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
