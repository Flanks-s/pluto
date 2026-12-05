// Reset wiring (owner L4): `__oc.reset()` also resets the drag rehearsal and both L4 controllers (debug/api onReset).
import { onReset } from '../../debug/api';

export function onDebugReset(fn: () => void): () => void {
  return onReset(() => { try { fn(); } catch (err) { console.warn('[L4 reset]', err); } });
}
