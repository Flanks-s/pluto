import { useLayoutEffect, useRef } from 'react';

export const RISE: Keyframe[] = [
  { opacity: 0, transform: 'translateY(8px)', filter: 'blur(6px)' },
  { opacity: 1, transform: 'none', filter: 'none' },
];
export const RISE_TIMING: KeyframeAnimationOptions = { duration: 420, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };

export function rise(el: Element | null) {
  if (!el || typeof (el as HTMLElement).animate !== 'function') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  (el as HTMLElement).animate(RISE, { ...RISE_TIMING, id: 'oc-rise' });
}

/** Rise once when the element first mounts, if `fresh`. */
export function useRise<T extends HTMLElement>(fresh: boolean) {
  const ref = useRef<T>(null);
  const done = useRef(false);
  useLayoutEffect(() => {
    if (done.current) return;
    done.current = true;
    if (fresh) rise(ref.current);
  }, [fresh]);
  return ref;
}
