// The folded sidechat lives on its parent's planet. The pane borrows this moon during the flight.
// S0102-10 (W6-17): the orbit is a transform animation the compositor runs. It was `offset-distance` along
// `offset-path`, which Chromium animates on the main thread: a style recalc and paint every display frame for as long
// as a sidechat existed, at rest (60 main-thread frames a second in headless, the display rate in the window). The
// keyframes are points of the same path (moonOrbit), taken from Chromium's own path geometry at equal lengths, so the
// moon runs the same ellipse at the same speed; between two of the 96 points it moves on a chord (< 0.01 px off).
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { oc, useOC } from '../store';
import { useShallow } from 'zustand/react/shallow';
import type { ConvId } from '../store/types';
import { MOON_D, moonOrbit } from '../transcript/sidechat/moon';
import { titleText, useT } from '../i18n';

/** One lap (s) and where on the path a lap starts (the old keyframes: offset-distance 9% -> 109%). */
const LAP_S = 14, START = 0.09, POINTS = 96;
const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const lapCache = new Map<number, Keyframe[]>();
/** The lap as keyframes: the moon's centre on the path (path origin = the planet's centre, as offset-path placed it). */
function lapFrames(size: number): Keyframe[] {
  const hit = lapCache.get(size);
  if (hit) return hit;
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', /^path\("(.*)"\)$/.exec(moonOrbit(size))?.[1] ?? '');
  const total = path.getTotalLength();
  const frames: Keyframe[] = [];
  for (let i = 0; i <= POINTS; i++) {
    const p = path.getPointAtLength(total * ((START + i / POINTS) % 1));
    frames.push({ transform: `translate(-50%, -50%) translate(${p.x.toFixed(3)}px, ${p.y.toFixed(3)}px)` });
  }
  lapCache.set(size, frames);
  return frames;
}

export function SidechatMoons({ conv, size }: { conv: ConvId; size: number; dir: number }) {
  const t = useT();
  const ids = useOC(s => Object.values(s.conversations).filter(c => c.parentId === conv).map(c => c.id).join(','));
  const list = ids ? ids.split(',') : [];
  const create = () => { if (oc().overlay.kind === 'none') oc().newSidechat(conv); };
  return (
    <>
      {list.map((id, i) => <OrbitMoon key={id} id={id} index={i} count={list.length} parent={conv} size={size} />)}
      <span className="oc-sc-new-moon" role="button" tabIndex={0} aria-label={t('New sidechat')}
        title={t('New sidechat')}
        onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); create(); }}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); create(); }
        }}>
        <span aria-hidden="true">+</span>
      </span>
    </>
  );
}

function OrbitMoon({ id, parent, index, count, size }: {
  id: ConvId; parent: ConvId; index: number; count: number; size: number;
}) {
  const t = useT();
  // S0102-10 (W6-17): what the moon shows (colour, title, run, whether anything was said), not the sidechat itself (a
  // new object on every token it streams).
  const c = useOC(useShallow(s => {
    const x = s.conversations[id];
    return x ? { color: x.color, title: x.title, run: x.run, said: x.items.length > 0 } : undefined;
  }));
  const element = useRef<HTMLDivElement>(null);
  const orbit = useRef<Animation | null>(null);
  const phase = useRef(index / count);
  const running = c?.run === 'running';
  const exists = !!c;
  // The lap: built for this planet size (a new size keeps the moon where it is on the lap).
  useLayoutEffect(() => {
    const el = element.current;
    if (!el || typeof el.animate !== 'function') return;
    const frames = lapFrames(size);
    if (reduced()) { el.style.transform = String(frames[0].transform); return; }
    const was = orbit.current, at = was?.currentTime;
    was?.cancel();
    const a = el.animate(frames, { duration: LAP_S * 1000, iterations: Infinity, easing: 'linear', delay: -LAP_S * 1000 * phase.current, id: 'oc-sc-orbit' });
    if (was && at != null) { a.currentTime = at; if (was.playState === 'paused') a.pause(); }
    a.updatePlaybackRate(was?.playbackRate ?? 1);
    orbit.current = a;
  }, [size, exists]);
  useEffect(() => () => { orbit.current?.cancel(); orbit.current = null; }, []);
  useLayoutEffect(() => {
    orbit.current?.updatePlaybackRate(running ? 14 / 6 : 1);
  }, [running]);
  // Hovered or keyboard-focused, the moon holds still (the old :hover / :focus-visible pause).
  const hold = (on: boolean) => { const a = orbit.current; if (!a) return; if (on) a.pause(); else if (a.playState === 'paused') a.play(); };
  if (!c) return null;
  const angle = 2 * Math.PI * (phase.current + .09);
  const dx = (size / 2 + 10) * Math.cos(angle);
  const dy = 16 * Math.sin(angle);
  const stop = (e: PointerEvent | MouseEvent) => e.stopPropagation();
  const open = () => {
    const s = oc();
    if (s.layout.full !== parent) {
      if (s.layout.arrangement === 'focused') s.openFocused(parent);
      else if (s.layout.columns.includes(parent)) s.focusColumn(parent);
      else if (s.layout.full) s.swapIntoColumn(parent, s.layout.full);
    }
    oc().openSidechat(parent, id);
  };
  const style = {
    '--oc-sc-color': c.color, '--oc-sc-birth-from': `${-dx * .55}px ${-dy * .55}px`,
    '--oc-sc-birth-out': `${dx * .14}px ${dy * .14}px`, width: MOON_D, height: MOON_D,
  } as CSSProperties;
  return (
    <div ref={element} className="oc-side-moon oc-sc-orbit" data-side-id={id} style={style}
      tabIndex={0} role="button" aria-label={t('Open sidechat: {title}', { title: titleText(c.title, t) })}
      title={titleText(c.title, t)}
      onPointerEnter={() => hold(true)} onPointerLeave={() => hold(false)}
      onFocus={e => { if (e.currentTarget.matches(':focus-visible')) hold(true); }} onBlur={() => hold(false)}
      onPointerDown={stop} onClick={e => { stop(e); open(); }}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); open(); }
      }}>
      <span className="oc-sc-moon-ball" style={{ '--oc-sc-tide': c.said ? '85%' : '31%' } as CSSProperties} />
    </div>
  );
}
