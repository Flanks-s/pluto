import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { oc, useOC } from '../../store';
import { titleText, useT } from '../../i18n';
import type { ConvId } from '../../store/types';
import { columnMotion, liveColumn, type ColumnLive } from '../../organic/layout/columnMotion';
import { Spring, smoothstep } from '../../organic/layout/spring';
import { MOON_D, PANE_MOON_D } from './moon';

export const MOON_Y = 80;

export function PaneMoon({ side, parent, leaving, closing }: {
  side: ConvId; parent: ConvId; leaving: boolean; closing: boolean;
}) {
  const tx = useT();
  const c = useOC(s => s.conversations[side]);
  const button = useRef<HTMLButtonElement>(null);
  const filament = useRef<SVGPathElement>(null);
  const lastPanel = useRef<ColumnLive>(null);
  const travel = useRef(new Spring(0, 2 * Math.PI / 9, 0.9, 0.003));

  useLayoutEffect(() => {
    if (!c || !button.current) return;
    const moon = button.current, path = filament.current;
    const u = travel.current;
    // Sidechat02 M_OPEN, M_BACK and M_FLY, in rad/s. Interruptions keep the position and velocity.
    u.tune(2 * Math.PI / (closing ? 7 : 9), closing ? 0.95 : leaving ? 1 : 0.9);
    const target = leaving ? 0 : 1;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) u.snap(target);
    else u.setTarget(target);
    let source: HTMLElement | null = null;
    let last = 0, raf = 0;
    const id = CSS.escape(side);
    const place = () => {
      const panel = liveColumn(side) ?? lastPanel.current, p = liveColumn(parent);
      if (!panel || !p) return;
      lastPanel.current = panel;
      const home = document.querySelector<HTMLElement>(`[data-head-planet] [data-side-id="${id}"], [data-dock-orb] [data-side-id="${id}"]`);
      // The orbit supplies the take-off and landing points. Hide its copy before painting the travelling body.
      if (home !== source) {
        source?.removeAttribute('data-sc-in-flight');
        source = home;
      }
      const k = Math.max(0, Math.min(1, u.value));
      if (!leaving || u.moving || closing) source?.setAttribute('data-sc-in-flight', '');
      else source?.removeAttribute('data-sc-in-flight');
      const origin = u.moving || k < 1 ? source?.getBoundingClientRect() : undefined;
      const ox = closing ? p.orb.cx : origin ? origin.x + origin.width / 2 : p.orb.cx;
      const oy = closing ? p.orb.cy : origin ? origin.y + origin.height / 2 : p.orb.cy;
      const x = ox + (panel.frame.x + panel.frame.w / 2 - ox) * k;
      const y = oy + (MOON_Y - oy) * k;
      const size = MOON_D + (PANE_MOON_D - MOON_D) * k;
      moon.style.transform = `translate3d(${x - PANE_MOON_D / 2}px,${y - PANE_MOON_D / 2}px,0) scale(${size / PANE_MOON_D})`;
      const alpha = closing ? smoothstep(0.015, 0.13, k) : !leaving || u.moving ? 1 : 0;
      moon.style.opacity = String(alpha);
      moon.style.visibility = alpha > 0 ? 'visible' : 'hidden';
      const dx = x - p.orb.cx, dy = y - p.orb.cy;
      const distance = Math.hypot(dx, dy) || 1;
      const r = p.orb.d / 2, mr = size / 2;
      const ax = p.orb.cx + dx * r / distance, ay = p.orb.cy + dy * r / distance;
      const bx = x - dx * mr / distance, by = y - dy * mr / distance;
      path?.setAttribute('d', `M${ax} ${ay} Q${(ax + bx) / 2} ${(ay + by) / 2 + 4 + 0.012 * distance} ${bx} ${by}`);
      path?.setAttribute('opacity', String(0.6 * alpha * smoothstep(r + mr, r + mr + 14, distance) * smoothstep(0, 0.2, k)));
    };
    const step = (t: number) => {
      // Keep a missed paint from consuming several steps of the moon's visible flight at once.
      const dt = last === 0 ? 1 / 120 : Math.min(1 / 30, (t - last) / 1000);
      const moving = u.step(dt);
      last = t;
      place();
      if (moving) raf = requestAnimationFrame(step);
    };
    place();
    if (u.moving) raf = requestAnimationFrame(step);
    const unbind = columnMotion.onFrame(place);
    return () => {
      cancelAnimationFrame(raf);
      unbind();
      source?.removeAttribute('data-sc-in-flight');
    };
  }, [side, parent, leaving, closing, !!c]);

  if (!c) return null;
  const progress = c.run === 'running' ? Math.max(22, Math.min(80, (c.items.at(-1)?.text.length ?? 0) / 6)) : 22;
  return (
    <div className="oc-sc-moon-flight" data-side-flight={side} style={{ '--oc-sc-color': c.color } as CSSProperties}>
      <svg className="oc-sc-filament" aria-hidden="true">
        <path ref={filament} fill="none" stroke="currentColor" opacity="0" />
      </svg>
      <button ref={button} type="button" className="oc-sc-flight-moon" disabled={leaving}
        aria-label={tx('Fold sidechat: {title}', { title: titleText(c.title, tx) })}
        onClick={() => oc().openSidechat(parent, null)}>
        <span className="oc-sc-moon-ball" style={{ '--oc-sc-tide': `${progress}%` } as CSSProperties} />
        <span className="oc-sc-moon-glyph" aria-hidden="true">☽︎</span>
      </button>
    </div>
  );
}
