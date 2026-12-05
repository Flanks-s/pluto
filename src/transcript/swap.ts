// Swapping a conversation's whole content at runtime (the debug panel's "Long conversation (100k)"): every view of
// it (full transcript, brief, Normie) fades out, the data changes while nothing of it is visible, then the views
// fade back in. With `follow` the transcript lands at the bottom and follows what streams in. Owner: L3.
import { useEffect, useRef, useState } from 'react';
import type { ConvId } from '../store/types';

export type SwapPhase = 'out' | 'in';
type Listener = (conv: ConvId, phase: SwapPhase, follow: boolean) => void;
const listeners = new Set<Listener>();

export const SWAP_OUT_MS = 150;

export function onSwap(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emit(conv: ConvId, phase: SwapPhase, follow: boolean) {
  for (const l of [...listeners]) {
    try { l(conv, phase, follow); } catch (err) { console.warn('[swap] listener', err); }
  }
}

/** Fade `conv`'s views out, run `apply` (the data change), fade them back in. */
export function swapContent(conv: ConvId, apply: () => void, opts: { follow?: boolean } = {}): Promise<void> {
  emit(conv, 'out', !!opts.follow);
  return new Promise(resolve => {
    window.setTimeout(() => {
      try { apply(); } catch (err) { console.warn('[swap] apply', err); }
      // One frame for the new content to render under the faded views, then in.
      requestAnimationFrame(() => { emit(conv, 'in', !!opts.follow); resolve(); });
    }, SWAP_OUT_MS);
  });
}

/**
 * React: the class a view of `conv` wears while its content is swapped ('' at rest), and a callback when the new
 * content comes in (the transcript uses it to land at the bottom).
 */
export function useSwapClass(conv: ConvId, onIn?: (follow: boolean) => void, onOut?: () => void): string {
  const [phase, setPhase] = useState<'' | SwapPhase>('');
  const cbs = useRef({ onIn, onOut });
  cbs.current = { onIn, onOut };
  useEffect(() => onSwap((c, p, follow) => {
    if (c !== conv) return;
    if (p === 'out') { cbs.current.onOut?.(); setPhase('out'); return; }
    cbs.current.onIn?.(follow);
    setPhase('in');
    window.setTimeout(() => setPhase(cur => (cur === 'in' ? '' : cur)), 320);
  }), [conv]);
  return phase === 'out' ? ' oc-swap-out' : phase === 'in' ? ' oc-swap-in' : '';
}
