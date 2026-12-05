interface TraceRow {
  type: string;
  reason?: string;
  target: 'hit' | 'll' | 'outside';
  time: number;
  trusted: boolean;
  x?: number;
  y?: number;
  button?: number;
  buttons?: number;
  movementX?: number;
  movementY?: number;
  pointerId?: number;
  pointerType?: string;
  primary?: boolean;
  pressure?: number;
  coalesced?: number;
  captured?: boolean;
  owned?: boolean;
  deltaX?: number;
  deltaY?: number;
  deltaMode?: number;
}

declare global {
  interface Window { ocLLInputTrace?: (rows: TraceRow[]) => void }
}

const rawTypes = [
  'pointerover', 'pointerout', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
  'gotpointercapture', 'lostpointercapture', 'mousedown', 'mousemove', 'mouseup',
  'click', 'contextmenu', 'dragstart', 'wheel',
];

/** Enabled only by the Electron preload. Capture raw events before LL handles them. */
export function startLLInputTrace(getHit: () => Element | null, owns: (pointerId: number) => boolean) {
  const write = window.ocLLInputTrace;
  if (!write) return;

  const listeners = new AbortController();
  let rows: TraceRow[] = [], timer = 0;
  const flush = () => {
    clearTimeout(timer); timer = 0;
    if (!rows.length) return;
    const batch = rows; rows = [];
    write(batch);
  };
  const note = (e: Event, reason?: string) => {
    const hit = getHit();
    const target = e.target === hit ? 'hit' : e.target instanceof Element && e.target.closest('.oc-ll') ? 'll' : 'outside';
    const pointer = e instanceof PointerEvent ? e : null;
    const mouse = e instanceof MouseEvent ? e : null;
    const owned = pointer ? owns(pointer.pointerId) : false;
    if (target === 'outside' && !owned && (!reason || reason === 'outside-press' || reason === 'different-pointer')) {
      if (!mouse || !hit) return;
      const r = hit.getBoundingClientRect();
      const pad = 24;
      if (mouse.clientX < r.left - pad || mouse.clientX > r.right + pad ||
          mouse.clientY < r.top - pad || mouse.clientY > r.bottom + pad) return;
    }
    const row: TraceRow = { type: e.type, reason, target, time: e.timeStamp, trusted: e.isTrusted };
    if (mouse) Object.assign(row, { x: mouse.clientX, y: mouse.clientY, button: mouse.button,
      buttons: mouse.buttons, movementX: mouse.movementX, movementY: mouse.movementY });
    if (pointer) Object.assign(row, { pointerId: pointer.pointerId, pointerType: pointer.pointerType,
      primary: pointer.isPrimary, pressure: pointer.pressure, coalesced: pointer.getCoalescedEvents?.().length ?? 0,
      captured: hit?.hasPointerCapture(pointer.pointerId) ?? false, owned });
    if (e instanceof WheelEvent) Object.assign(row, { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode });
    rows.push(row);
    if (rows.length >= 64) flush();
    else if (!timer) timer = window.setTimeout(flush, 40);
  };
  for (const type of rawTypes) {
    window.addEventListener(type, e => note(e), { capture: true, passive: true, signal: listeners.signal });
  }
  window.addEventListener('pagehide', flush, { signal: listeners.signal });
  return { note, stop() { listeners.abort(); flush(); } };
}
