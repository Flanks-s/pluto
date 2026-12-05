import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CONTENT_GAUSSIAN } from '../organic/flight/contentGaussian';
import { AUTO_SPRING } from '../organic/layout/geometry';
import { Spring } from '../organic/layout/spring';
import { hanText } from '../transcript/han';
import type { SummaryPart } from './options';

const GAUSS_MS = CONTENT_GAUSSIAN.duration * 1000;
const STAGGER_MS = 35;
const OVERLAP_MS = 50;
const REDUCED_MS = 150;

/** A smart reply mixes line heights (its lead, paragraph and points), so the brief's one-line-height rounding cannot
 *  keep a line whole while the row grows. The reveal steps from line bottom to line bottom of the arriving content
 *  instead (S3002-02, measured before its animations start). */
function lineMask(el: HTMLElement) {
  const top = el.getBoundingClientRect().top;
  const bottoms = new Set<number>();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.height > 0) bottoms.add(Math.ceil(r.bottom - top));
  }
  const lines = [...bottoms].sort((a, b) => a - b);
  const height = el.offsetHeight;
  return (room: number) => {
    const shown = lines.filter(b => b <= room + 0.5).at(-1) ?? 0;
    const cut = room >= height ? height : shown;
    return { clipPath: `inset(0 -4px ${Math.max(0, height - cut)}px -4px)`, easing: 'steps(1, end)' };
  };
}

function animateLyric(host: HTMLDivElement, from: HTMLDivElement, to: HTMLDivElement, order: number, reduce: boolean) {
  const oldHeight = from.offsetHeight;
  const newHeight = to.offsetHeight;
  const smartLines = !reduce && to.querySelector('.oc-smart') ? lineMask(to) : null;
  const oldDelay = reduce ? 0 : STAGGER_MS * order;
  const newDelay = reduce ? 0 : oldDelay + GAUSS_MS - OVERLAP_MS;
  // Hermite smoothstep, as in ContentGaussianTransition. Scale each lyric from its leading edge.
  const visible = { opacity: 1, filter: 'none', transform: 'scale(1)' };
  const hidden = { opacity: 0, filter: `blur(${CONTENT_GAUSSIAN.radius}px)`,
    transform: `scale(${CONTENT_GAUSSIAN.spotlightScale})` };
  const kf = reduce ? [{ opacity: 1 }, { opacity: 0 }] : [visible, hidden];
  const timing = { duration: reduce ? REDUCED_MS : GAUSS_MS, fill: 'both',
    easing: reduce ? 'ease-in-out' : 'cubic-bezier(.333333, 0, .666667, 1)' } as const;
  const animations = [
    from.animate(kf, { ...timing, delay: oldDelay }),
    to.animate([...kf].reverse(), { ...timing, delay: newDelay }),
  ];
  const heights = [oldHeight];
  const step = 1 / 120;
  if (oldHeight !== newHeight && !reduce) {
    const height = new Spring(oldHeight, AUTO_SPRING.response, AUTO_SPRING.damping, 0.1);
    height.setTarget(newHeight);
    while (height.step(step)) heights.push(Math.max(0, height.value));
    heights.push(newHeight);
    animations.push(host.animate(heights.map(value => ({ height: `${value}px` })),
      { duration: (heights.length - 1) * step * 1000, delay: oldDelay, fill: 'both' }));
    if (smartLines) {
      animations.push(to.animate(heights.map(value => smartLines(value)),
        { duration: (heights.length - 1) * step * 1000, delay: oldDelay, fill: 'both' }));
    }
  }
  return animations;
}

export function SummaryText({ rule, smart, text, order, width, reduce }: {
  rule: ReactNode; smart?: string; text?: ReactNode; order: number; width: number; reduce: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const from = useRef<HTMLDivElement>(null);
  const to = useRef<HTMLDivElement>(null);
  // A cached result can take part in the existing column flight immediately.
  const [settled, setSettled] = useState(smart);
  const ready = smart !== undefined && settled === smart;

  useLayoutEffect(() => {
    if (!smart) { setSettled(undefined); return; }
    if (ready || !host.current || !from.current || !to.current) return;
    const animations = animateLyric(host.current, from.current, to.current, order, reduce);
    void Promise.all(animations.map(animation => animation.finished)).then(() => setSettled(smart), () => {});
    return () => animations.forEach(animation => animation.cancel());
  }, [smart, ready, order, width, reduce]);

  return (
    <div ref={host} className={`oc-summary-text${smart && !ready ? ' oc-summary-swapping' : ''}${reduce ? ' oc-summary-reduced' : ''}`}
      data-summary-text={ready ? 'smart' : smart ? 'swap' : 'rule'}>
      {!ready && <div ref={from} className="oc-summary-lyric" data-summary-old aria-hidden={smart ? true : undefined}>{rule}</div>}
      {smart && <div className="oc-summary-to">
        <div ref={to} className={`oc-summary-lyric${ready ? '' : ' oc-summary-arriving'}`} data-summary-new>{text}</div>
      </div>}
    </div>
  );
}

export function SmartReply({ part, rich, fit }: { part: SummaryPart; rich: boolean; fit: (text: string) => ReactNode }) {
  const points = rich ? part.points?.filter(p => p.label && p.text) ?? [] : [];
  return (
    <div className={`oc-smart${rich ? ' rich' : ''}`} data-smart-reply={rich ? 'rich' : 'lead'}>
      <div className="oc-smart-lead">{fit(part.lead)}</div>
      {rich && part.body && <div className="oc-smart-body">{hanText(part.body)}</div>}
      {points.length > 0 && (
        <div className="oc-smart-points">
          {points.map((p, i) => (
            <Fragment key={i}><span className="oc-smart-k">{hanText(p.label)}</span><span className="oc-smart-v">{hanText(p.text)}</span></Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
