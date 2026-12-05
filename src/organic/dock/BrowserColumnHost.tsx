// Interim host for the browser column (W15): until the column layout carries the browser, Alt+click on the Earth
// (or "Open in Column" in its menu) shows BrowserColumn over the full column, from the column engine's live rect so
// it moves with that column. Esc, Alt+click again, or closing the browser takes it away. Owner: L2.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOC } from '../../store';
import { bindColumn } from '../layout/columnMotion';
import { BrowserColumn } from './BrowserColumn';
import { browserColumn, useBrowserColumn } from './browser';
import { useOverlayRoot } from './overlay';

export function BrowserColumnHost() {
  const open = useBrowserColumn();
  const browserOpen = useOC(s => !!s.layout.browserOpen);
  const full = useOC(s => s.layout.full);
  const root = useOverlayRoot();
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number; orbCy: number } | null>(null);
  const last = useRef('');
  useEffect(() => { if (!browserOpen && open) browserColumn.set(false); }, [browserOpen, open]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.br-card')) { e.stopPropagation(); browserColumn.set(false); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !full) return;
    return bindColumn(full, 'l2-browser-column', g => {
      const r = { x: g.frame.x, y: g.frame.y, w: g.frame.w, h: g.frame.h, orbCy: g.orb.cy };
      const k = JSON.stringify(r);
      if (k !== last.current) { last.current = k; setRect(r); }
    });
  }, [open, full]);
  if (!open || !rect || !root) return null;
  return createPortal(<BrowserColumn {...rect} />, root);
}
