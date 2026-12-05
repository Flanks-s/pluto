import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import { useOC } from '../../../store';
import type { ConvId } from '../../../store/types';
import { useGeometryPick } from '../../layout/useGeometry';
import type { OrganicGeometry } from '../../layout/geometry';
import { useDrawerLook } from '../drawerTheme';
import { TRASH } from '../../ll/trash';
import { llLive } from '../../ll/place';
import { HOME_X, row } from '../r3/contract';
import { floatDrag, onFloatDrag, useFloatKey, type FloatDrag } from './floatDrag';
import { titleText, useT } from '../../../i18n';
import './float.css';

/** Board numbers (Drawer.dc.html). */
const SPRING = 'cubic-bezier(.3,1.35,.5,1)';
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
type Pt = [number, number];

/** The drop line (board arcFor, user's sketch 12-01 20:4x): from under the button a hook round it, one high arc into
 *  the farthest groove; ROW-relative (the arc's top 168 above ROW, the triangles' tips 37 above). Verbatim. */
function arcFor(last: number, R: number) {
  const cub = (a: Pt, b: Pt, c: Pt, d: Pt, t: number): Pt => {
    const u = 1 - t;
    return [u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0],
      u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1]];
  };
  const ax = 96 + (last - 96) * 0.6, ay = R - 168, yT = R - 37;
  const segs: [Pt, Pt, Pt, Pt][] = [[[38, R + 16], [50, R + 32], [84, R + 28], [97, R + 1]],
    [[97, R + 1], [128, R - 68], [ax - (ax - 97) * 0.55, ay], [ax, ay]],
    [[ax, ay], [ax + (last - ax) * 0.55, ay], [last, ay + 50], [last, yT]]];
  const pts: Pt[] = [];
  segs.forEach((g, i) => { for (let j = i ? 1 : 0; j <= 60; j++) pts.push(cub(g[0], g[1], g[2], g[3], j / 60)); });
  const d = 'M ' + segs[0][0].join(' ') + segs.map(g => ` C ${g[1].join(' ')} ${g[2].join(' ')} ${g[3].join(' ')}`).join('');
  return {
    d, pts, x0: 97,
    at: (x: number) => { let k = 61; while (k < pts.length - 1 && pts[k][0] < x) k++; return k; },
    tan: (k: number): Pt => {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    },
  };
}

/** A rounded rect and a circle as evenodd sub-paths (the holes the bubbles and planets punch in layer 1). */
const rr = (x: number, y: number, w: number, h: number, r: number) => {
  const q = Math.min(r, w / 2, h / 2), f = (v: number) => v.toFixed(1);
  return `M${f(x + q)} ${f(y)}H${f(x + w - q)}A${f(q)} ${f(q)} 0 0 1 ${f(x + w)} ${f(y + q)}V${f(y + h - q)}`
    + `A${f(q)} ${f(q)} 0 0 1 ${f(x + w - q)} ${f(y + h)}H${f(x + q)}A${f(q)} ${f(q)} 0 0 1 ${f(x)} ${f(y + h - q)}`
    + `V${f(y + q)}A${f(q)} ${f(q)} 0 0 1 ${f(x + q)} ${f(y)}Z`;
};
const ci = (cx: number, cy: number, r: number) =>
  `M${(cx - r).toFixed(1)} ${cy.toFixed(1)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

interface Bubble { id: ConvId; x: number; y: number; w: number; h: number; gx: number }

/** S0102-10 (W6-17): while the Drawer is closed its layers are not drawn, so a geometry change (a Tide's spring moves
 *  the Dock row every frame) does not render them; opening takes the geometry as it is then. */
const geoSelf = (g: OrganicGeometry) => g;
const unchanged = () => true;

export function FloatLayers({ floating }: { floating: boolean }) {
  const t = useT();
  const g = useGeometryPick(geoSelf, floating ? Object.is : unchanged);
  const look = useDrawerLook(), K = look.K, fk = K.fk;
  const arrangement = useOC(s => (s.dragPreview ?? s.layout).arrangement);
  const full = useOC(s => s.layout.full);
  const fkey = useFloatKey();
  const W = g.viewport.w, H = g.viewport.h, ROW = row(H), YT = ROW - 37;

  // The drop targets the leads go to (board OL.bubbles): every bubble in Auto, the other half in Split, none in Focused.
  const bubbles: Bubble[] = useMemo(() => g.columns
    .filter(c => arrangement === 'auto' || (arrangement === 'split' && c.id !== full))
    .map(c => ({ id: c.id, x: c.bar.x, y: c.bar.y, w: c.bar.w, h: c.bar.h, gx: c.bar.x + 24 }))
    .sort((a, b) => a.gx - b.gx), [g.columns, arrangement, full]);
  const allBars = g.columns.map(c => c.bar), orbs = g.dockOrbs;
  const holes = useMemo(() => {
    let d = `M0 0H${W}V${H}H0Z`;
    for (const b of allBars) d += rr(b.x, b.y, b.w, b.h, b.h / 2);
    for (const o of orbs) d += ci(o.cx, o.cy, o.d / 2 + 2);
    return `path(evenodd, '${d}')`;
  }, [W, H, allBars.map(b => `${b.x},${b.y},${b.w},${b.h}`).join('|'), orbs.map(o => `${o.cx},${o.cy},${o.d}`).join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const lead = useMemo(() => {
    if (!bubbles.length) return null;
    const gxs = bubbles.map(b => b.gx), last = gxs[gxs.length - 1], A = arcFor(last, ROW);
    const pathOf = (pts: Pt[]) => 'M ' + pts.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(' L ');
    const branchOf = (gx: number) => {
      const kk = A.at(Math.max(A.x0 + 6, gx - 234)), p = A.pts[kk], t = A.tan(kk), L2 = Math.hypot(gx - p[0], YT - p[1]) * 0.42;
      return { k: kk, d: `M ${p[0].toFixed(1)} ${p[1].toFixed(1)} C ${(p[0] + t[0] * L2).toFixed(1)} ${(p[1] + t[1] * L2).toFixed(1)} ${gx.toFixed(1)} ${(YT - L2).toFixed(1)} ${gx.toFixed(1)} ${YT}` };
    };
    const fork = [A.d, ...gxs.slice(0, -1).map(gx => branchOf(gx).d)].join(' ');
    const lit: Record<string, string> = {};
    bubbles.forEach((b, i) => {
      let d = A.d;
      if (i < bubbles.length - 1) {
        const br = branchOf(b.gx);
        d = pathOf(A.pts.slice(0, br.k + 1)) + ' ' + br.d.replace(/^M [^C]*/, 'L ' + A.pts[br.k][0].toFixed(1) + ' ' + A.pts[br.k][1].toFixed(1) + ' ');
      }
      lit[b.id] = d;
    });
    return { trunk: A.d, fork, lit };
  }, [bubbles, ROW, YT]);

  // The red arc into the trash (board trashD): the same hook, then a higher arc whose top is 46 above the trash at 58 %
  // of the way, entering it level from its left (46 px from its centre).
  const TRX = W - TRASH.fromRight, TRY = H / 2, tx = TRX - 46, tax = 97 + (tx - 97) * 0.58;
  const trashD = `M 38 ${ROW + 16} C 50 ${ROW + 32} 84 ${ROW + 28} 97 ${ROW + 1} C 150 ${ROW - 144} ${(tax - (tax - 97) * 0.5).toFixed(1)} ${TRY - 46} ${tax.toFixed(1)} ${TRY - 46} C ${(tax + (tx - tax) * 0.5).toFixed(1)} ${TRY - 46} ${(tx - 70).toFixed(1)} ${TRY} ${tx.toFixed(1)} ${TRY}`;

  const [dragging, hvRaw] = fkey.split('|');
  const fdrag = floating && dragging === '1';
  const [hvKind, hvId] = hvRaw ? hvRaw.split(':') : ['', ''];
  const lit = (kind: string, id: string) => hvKind === kind && hvId === id;

  // Per move: the travelled part of the lead, the triangles' nearness, the trash's approach (board renderVals).
  const trav = useRef<SVGRectElement>(null), triRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const trashWrap = useRef<HTMLDivElement>(null), trashBall = useRef<HTMLDivElement>(null), lid = useRef<SVGGElement>(null);
  const trashWords = useRef<HTMLDivElement>(null), trashSolid = useRef<SVGPathElement>(null);
  const homeRing = useRef<SVGCircleElement>(null);
  const paint = useRef<(d: FloatDrag) => void>(() => {});
  paint.current = (d: FloatDrag) => {
    const on = floating && d.dragging, px = on ? d.bx : HOME_X, py = on ? d.by : ROW;
    const hr = homeRing.current;
    if (hr && on && llLive.d > 0) { hr.setAttribute('cx', llLive.x.toFixed(1)); hr.setAttribute('cy', llLive.y.toFixed(1)); }
    const r = trav.current;
    if (r) r.setAttribute('width', Math.max(0, px + 4).toFixed(1));
    for (const b of bubbles) {
      const el = triRefs.current[b.id];
      if (!el) continue;
      const isLit = d.hv?.kind === 'bubble' && d.hv.id === b.id, dist = Math.hypot(px - b.gx, py - YT);
      el.style.opacity = on ? (isLit ? 1 : clamp(1 - dist / 1300, fk.triMin, 0.95)).toFixed(3) : '0';
    }
    const overT = d.hv?.kind === 'bubble' || d.hv?.kind === 'orb', onT = d.hv?.kind === 'trash';
    const ta = on ? clamp((px - (W - 520)) / 280, 0, 1) * (overT ? 0.25 : 1) : 0, tt = clamp((px - HOME_X) / (TRX - HOME_X), 0, 1);
    const tw = trashWrap.current;
    if (tw) { tw.style.opacity = ta.toFixed(3); tw.style.transition = `opacity ${on ? 60 : 160}ms linear`; }
    const tb = trashBall.current;
    if (tb) {
      tb.style.backgroundColor = `rgba(255,110,90,${(onT ? 0.45 : 0.08 + tt * 0.2).toFixed(3)})`;
      tb.style.borderColor = `rgba(255,120,100,${(0.3 + tt * 0.6).toFixed(3)})`;
      tb.style.transform = `scale(${(onT ? 1.18 : 0.9 + tt * 0.15).toFixed(4)})`;
    }
    lid.current?.style.setProperty('transform', `rotate(${(onT ? -32 : -tt * 14).toFixed(1)}deg)`);
    if (trashWords.current) trashWords.current.style.opacity = (0.6 + tt * 0.4).toFixed(3);
    // The red arc: travelled part solid, by the x progress toward the trash (board trashDash).
    if (trashSolid.current) trashSolid.current.style.strokeDasharray = `${(tt * 100).toFixed(1)} 100`;
  };
  useEffect(() => onFloatDrag(d => paint.current(d)), []);
  // The bubbles' leads step out of the grooves' way while the grooves show (float.css, board labelCss).
  useEffect(() => {
    const root = document.documentElement;
    if (fdrag) root.setAttribute('data-dr-grooves', ''); else root.removeAttribute('data-dr-grooves');
    return () => root.removeAttribute('data-dr-grooves');
  }, [fdrag]);
  useLayoutEffect(() => { paint.current(floatDrag()); });

  const ms = (v: number) => `${v}ms`;
  const forkWrap: CSSProperties = fdrag
    ? { clipPath: 'inset(0 0 0 0)', opacity: 1, transition: `clip-path ${ms(240)} cubic-bezier(.2,.8,.3,1), opacity ${ms(90)} ease` }
    : { clipPath: 'inset(0 100% 0 0)', opacity: 0, transition: `opacity ${ms(160)} ease, clip-path 0ms linear ${ms(170)}` };
  const hvOrb = hvKind === 'orb' ? orbs.find(o => o.id === hvId) : undefined;
  const title = titleText(useOC(s => (hvOrb ? s.conversations[hvOrb.id]?.title ?? '' : '')), t);
  const tagText = hvOrb ? t('Focus · {title}', { title }) : '';
  const tagW = 26 + tagText.length * 9.2; // board: the tag's width estimate for its placement

  return (
    <div className="dr-float" data-dr-float={floating ? 'on' : undefined} aria-hidden>
      {/* 1. the scrim: the whole window dimmed, the bottom row's draggables cut out (they are above it) */}
      <div className="dr-scrim" style={{ clipPath: holes }} />
      <div className="dr-holes" style={{ clipPath: holes }}>
        {/* the drop lines, triangles (board forkWrapCss: drawn left to right in 240 ms, gone in 160 ms) */}
        <div className="dr-fork" style={forkWrap}>
          {/* The board draws the home ring whenever the button is carried (Focused has no bubbles, so no leads, but the
              ring still marks the button's seat: let go there and it goes home). It sits on the button's real home
              (place.ts llLive, written in paint): Organic's own seat, 48 in Auto, the capsule's left end in Focused. */}
          <svg className="dr-fork-svg" width={W} height={H} aria-hidden>
            <circle ref={homeRing} data-dr-home-ring="" cx={HOME_X} cy={ROW} r="19" fill="none" strokeWidth="1.2" strokeDasharray="3 4"
              stroke={fk.line} strokeOpacity={fk.home} />
          </svg>
          {lead && (
            <svg className="dr-fork-svg" width={W} height={H} aria-hidden>
              <defs>
                <radialGradient id="dr-fg" gradientUnits="userSpaceOnUse" cx={HOME_X} cy={ROW} r="1150">
                  <stop offset="0" stopColor={fk.line} stopOpacity=".95" />
                  <stop offset=".22" stopColor={fk.line} stopOpacity=".62" />
                  <stop offset=".62" stopColor={fk.line} stopOpacity={fk.mid} />
                  <stop offset="1" stopColor={fk.line} stopOpacity={fk.far} />
                </radialGradient>
                <clipPath id="dr-ftc"><rect ref={trav} x="0" y="0" width="0" height={H} /></clipPath>
              </defs>
              <path d={lead.fork} fill="none" stroke="url(#dr-fg)" strokeWidth="2" strokeDasharray="6 8" strokeLinecap="round" />
              <path d={lead.trunk} fill="none" stroke="url(#dr-fg)" strokeWidth="2.4" strokeLinecap="round" clipPath="url(#dr-ftc)" />
              {bubbles.map(b => (
                <path key={b.id} d={lead.lit[b.id]} fill="none" stroke={fk.lit} strokeWidth="2.4" strokeLinecap="round"
                  style={{ opacity: lit('bubble', b.id) ? 0.95 : 0, transition: 'opacity 140ms ease' }} />
              ))}
            </svg>
          )}
          {bubbles.map(b => {
            const on = lit('bubble', b.id), far = clamp((b.gx - 52) / 1200, 0, 1);
            return (
              <div key={b.id} className="dr-tri" ref={el => { triRefs.current[b.id] = el; }} data-dr-tri={b.id}
                style={{
                  transform: `translate(${(b.gx - 7).toFixed(1)}px,${YT - 1 + (fdrag ? 0 : -6)}px) scale(${on ? 1.25 : 1})`,
                  filter: on ? `drop-shadow(0 0 6px ${fk.glow})` : 'none',
                  transition: fdrag ? `transform 220ms ${SPRING}, opacity 160ms ease ${Math.round(240 * far)}ms` : 'opacity 140ms ease',
                }}>
                <svg width="14" height="11" viewBox="0 0 14 11" aria-hidden>
                  <path d="M1.5 1.5 L12.5 1.5 L7 9.5 Z" strokeWidth="1.6" strokeLinejoin="round" fill={fk.line} stroke={fk.line} />
                </svg>
              </div>
            );
          })}
        </div>
        {/* the trash and its red arc (board: only as the button nears the right edge; over a groove or an orb it steps
            back to 25 %) */}
        <div className="dr-trash" ref={trashWrap} style={{ opacity: 0 }} data-dr-trash="">
          <svg className="dr-fork-svg" width={W} height={H} aria-hidden>
            <path d={trashD} fill="none" strokeWidth="2" strokeDasharray="6 8" stroke="rgba(255,120,100,.58)" />
            <path ref={trashSolid} d={trashD} fill="none" stroke="rgba(255,120,100,.8)" strokeWidth="2.4" strokeLinecap="round" pathLength={100}
              style={{ strokeDasharray: '0 100' }} />
          </svg>
          <div className="dr-trash-ball" ref={trashBall} data-oc-ll-trash="" style={{ left: TRX - TRASH.r, top: TRY - TRASH.r }}>
            <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden>
              <g ref={lid} style={{ transformBox: 'view-box', transformOrigin: '6px 9px', transition: `transform 200ms ${SPRING}` }}>
                <path d="M5 9h20M12 9V6.5h6V9" fill="none" stroke="var(--trash-ink, #ffb3a6)" strokeWidth="1.8" strokeLinecap="round" />
              </g>
              <path d="M8 12l1.4 13h11.2L22 12" fill="none" stroke="var(--trash-ink, #ffb3a6)" strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
          </div>
          <div className="dr-trash-words" ref={trashWords} style={{ left: TRX - 160, top: TRY + 52 }}>
            {t('Leave Organic')}<br /><span>{t('drag all the way · no confirm')}</span>
          </div>
        </div>
      </div>
      {bubbles.map(b => {
        const on = lit('bubble', b.id);
        return (
          <div key={b.id} className="dr-groove" data-dr-groove={b.id} style={{
            left: b.x + 6, top: b.y + 6, opacity: fdrag ? 1 : 0, transform: `scale(${fdrag ? (on ? 1.06 : 1) : 0.6})`,
            boxShadow: `${K.grooveSh}, 0 0 0 ${on ? 1.6 : 1}px ${on ? fk.ring : fk.grooveRim}${on ? `, 0 0 16px ${fk.glow}` : ''}`,
            transition: `opacity 200ms ease ${fdrag ? 40 : 0}ms, transform 260ms ${SPRING}, box-shadow 140ms ease`,
          }} />
        );
      })}
      {orbs.map(o => {
        const on = lit('orb', o.id);
        return (
          <div key={o.id} className="dr-orb-ring" data-dr-orb-ring={o.id} style={{
            transform: `translate(${o.cx - 22}px,${o.cy - 22}px) scale(${on ? 1.06 : 0.8})`, opacity: on ? 1 : 0,
            boxShadow: `0 0 0 1.6px ${fk.ring}, 0 0 18px ${fk.glow}`, transition: `transform 220ms ${SPRING}, opacity 140ms ease`,
          }} />
        );
      })}
      <div className="dr-orb-tag" data-dr-orb-tag="" style={hvOrb
        ? { opacity: 1, transform: `translate(${clamp(hvOrb.cx - tagW / 2, 12, W - 12 - tagW).toFixed(1)}px,${ROW - 58}px)`, transition: 'opacity 120ms ease' }
        : { opacity: 0, transform: 'translate(-200px,-200px)' }}>{tagText}</div>
    </div>
  );
}
