import { useLayoutEffect, useRef } from 'react';
import { useMotionValueEvent, type MotionValue } from 'motion/react';

export const RAIL_WIDTH = 70;
export const TICK_X = 22;
export const RAIL_PAD = 26;

export function railStops(stageFor: number[], top: number, bottom: number, center: number) {
  let y = 0;
  const one = stageFor.at(-1) === 0;
  const rows = stageFor.map((s, i) => {
    if (i) y += one ? 9 : s === stageFor[i - 1] ? 6 : 16;
    return y;
  });
  const room = Math.max(1, Math.min(center - top, bottom - center) - 58) * 2;
  const scale = Math.min(1, room / Math.max(1, y));
  return rows.map(v => center + (v - y / 2) * scale);
}

export function zoomed(y: number, center: number, zoom: number) {
  return y + 30 * Math.tanh((y - center) / 40 * 1.1) * zoom;
}

export function nearestTick(stops: number[], y: number, center: number, zoom: number) {
  let lo = 0, hi = stops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (zoomed((stops[mid] + stops[mid + 1]) / 2, center, zoom) < y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function RailInk({ stops, offset, height, center, zoom, selected, stageFor, stage, pre = -1, visible, color, maxTick = 28 }: {
  stops: number[];
  offset: number;
  height: number;
  center: MotionValue<number>;
  zoom: MotionValue<number>;
  selected: number;
  stageFor: number[];
  stage: number;
  /** Board `pre`: the stage the wheel leans into at a stage's end (its ticks +.3). */
  pre?: number;
  visible: boolean[];
  color: string;
  /** The widest a tick may be drawn (LongIndex geometry: the gutter left of the reading text). */
  maxTick?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const frame = useRef(0);
  const draw = () => {
    const canvas = ref.current, c = canvas?.getContext('2d');
    if (!canvas || !c) return;
    const z = zoom.get(), mid = center.get();
    c.clearRect(0, 0, RAIL_WIDTH, height);

    const tick = (y: number, strength: number, alpha: number, on: boolean) => {
      c.globalAlpha = alpha;
      c.fillStyle = on ? color : '#fff';
      c.beginPath();
      c.roundRect(TICK_X, y - offset - 1, Math.min(maxTick, 8 + 16 * strength + (on ? 4 : 0)), 2 + .8 * strength, 1);
      c.fill();
    };
    // Dense histories share physical rows of ink. The hit test still uses every logical stop.
    let pixel = -Infinity, alpha = 0, strength = 0;
    for (let i = 0; i < stops.length; i++) {
      const y = Math.round(zoomed(stops[i], mid, z));
      if (y !== pixel && alpha) {
        tick(pixel, strength, alpha, false);
        alpha = 0;
      }
      const d = (stops[i] - mid) / 40;
      const g = Math.exp(-d * d) * z;
      strength = y === pixel ? Math.max(g, strength) : g;
      alpha = Math.max(alpha, .2 + (visible[i] ? .3 : 0) + .45 * g + (stage >= 0 && stageFor[i] === stage ? .15 : 0) +
        (pre >= 0 && stageFor[i] === pre ? .3 : 0));
      pixel = y;
    }
    if (alpha) tick(pixel, strength, alpha, false);
    if (selected >= 0) {
      const d = (stops[selected] - mid) / 40;
      tick(zoomed(stops[selected], mid, z), Math.exp(-d * d) * z, 1, true);
    }
  };
  const schedule = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => { frame.current = 0; draw(); });
  };
  useMotionValueEvent(center, 'change', schedule);
  useMotionValueEvent(zoom, 'change', schedule);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const scale = devicePixelRatio || 1;
    if (canvas.width !== Math.ceil(RAIL_WIDTH * scale) || canvas.height !== Math.ceil(height * scale)) {
      canvas.width = Math.ceil(RAIL_WIDTH * scale);
      canvas.height = Math.ceil(height * scale);
    }
    canvas.getContext('2d')!.setTransform(scale, 0, 0, scale, 0, 0);
    draw();
    return () => { cancelAnimationFrame(frame.current); frame.current = 0; };
  });
  return <canvas ref={ref} aria-hidden style={{ width: RAIL_WIDTH, height }} />;
}
