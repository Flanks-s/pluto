import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent,
  type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { hexOfHsv, hsvOf, isHex } from '../theme/canopy';
import { ui } from './controls';
import { useT } from '../i18n';
import './colorPicker.css';

/** Canopy openColorPicker: PW = 252, PH = 318 (the flip test), 12 px from the well, 8 px from the window's edges, the
 *  tail at least 28 px from either end. NOTE_H: W6-44's readability note can add two 14 px lines while dragging, so
 *  the flip test keeps room for them: 309 px measured + 10 gap + 28 = 347 ≤ 318 + 30 (Canopy has no note). */
const PW = 252, PH = 318, NOTE_H = 30, GAP = 12, EDGE = 8, TAIL_END = 28;
/** Canopy cpClose: the bubble shrinks for 190 ms (bundle.css cn-bubble-out 0.19s), then goes. It goes when its shrink
 *  has ended (animationend), so a late first frame never cuts it off half way; this is the fallback. */
export const PICKER_OUT_MS = 190;
export const PICKER_OUT_FALLBACK_MS = PICKER_OUT_MS + 120;

export interface PickerPlace { x: number; top?: number; bottom?: number; up: boolean; arrow: number }

/** Where the bubble goes for a well (Canopy openColorPicker, in the settings page's own coordinates): centred under it,
 *  above it when the window has no room below. The up bubble hangs from its bottom edge, so a note that appears while
 *  dragging grows it upward and the tail stays on the well. */
export function placeFor(anchor: Element, page: Element): PickerPlace {
  const b = anchor.getBoundingClientRect(), w = page.getBoundingClientRect();
  const bx = b.left - w.left, by = b.top - w.top, W = w.width, H = w.height;
  let up = by + b.height + GAP + PH + NOTE_H > H - EDGE;
  // Neither side has room (a very short window): the side with more of it.
  if (up && by - GAP - PH - NOTE_H < EDGE && H - (by + b.height) > by) up = false;
  const x = Math.round(Math.max(EDGE, Math.min(W - PW - EDGE, bx + b.width / 2 - PW / 2)));
  const arrow = Math.round(Math.max(TAIL_END, Math.min(PW - TAIL_END, bx + b.width / 2 - x)));
  return up ? { x, bottom: Math.round(H - by + GAP), up, arrow }
    : { x, top: Math.round(by + b.height + GAP), up, arrow };
}

export function ColorPicker({ title, value, start, presets, presetLabel, note, place, closing, onChange, onGone }: {
  title: string; value: string; start: string; presets: string[]; presetLabel: string; note?: ReactNode;
  place: PickerPlace; closing: boolean; onChange: (hex: string) => void; onGone: () => void;
}) {
  const t = useT();
  // Hue, saturation and value are the picker's own (Canopy keeps h / s / v in cpick): a grey keeps the hue it had.
  const [hsv, setHsvState] = useState(() => hsvOf(value));
  const hsvNow = useRef(hsv);
  const [drag, setDrag] = useState<'sv' | 'hue' | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const hex = hexOfHsv(hsv[0], hsv[1], hsv[2]);
  const hue = hexOfHsv(hsv[0], 1, 1);
  const colorInput = useRef<HTMLInputElement>(null);
  // A drag that outlives the bubble (Esc mid-drag) stops changing the colour.
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const set = (next: [number, number, number], out = hexOfHsv(next[0], next[1], next[2])) => {
    hsvNow.current = next;
    setHsvState(next);
    onChange(out);
  };
  const pick = (c: string) => set(hsvOf(c), c.toLowerCase());

  const dragOn = (which: 'sv' | 'hue') => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    const r = el.getBoundingClientRect();
    const at = (x: number, y: number) => {
      if (!alive.current) return;
      const fx = Math.max(0, Math.min(1, (x - r.left) / r.width));
      const fy = Math.max(0, Math.min(1, (y - r.top) / r.height));
      const cur = hsvNow.current;
      const next: [number, number, number] = which === 'sv' ? [cur[0], fx, 1 - fy] : [fx * 359.9, cur[1], cur[2]];
      if (next.some((q, i) => q !== cur[i])) set(next);
    };
    at(e.clientX, e.clientY);
    setDrag(which);
    // On the window (Canopy cpDrag): while the theme crossfade runs Chromium hit-tests the page as <html> (apply.ts).
    const move = (ev: PointerEvent) => at(ev.clientX, ev.clientY);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const commitDraft = () => {
    if (draft == null) return;
    const v = draft.trim(), h = (v[0] === '#' ? v : '#' + v).toLowerCase();
    setDraft(null);
    if (isHex(h) && h !== hex) pick(h);
  };

  const style: CSSProperties = {
    left: place.x, top: place.top ?? 'auto', bottom: place.bottom ?? 'auto',
    transformOrigin: `${place.arrow}px ${place.up ? 'calc(100% + 11px)' : '-11px'}`,
  };
  return (
    <div className={`ocs-cpick ${closing ? 'out' : 'in'}${drag ? ` dragging-${drag}` : ''}`} role="dialog"
      aria-label={title} style={style} data-up={place.up || undefined}
      onAnimationEnd={e => {
        if (closing && e.target === e.currentTarget && e.animationName === 'ocs-bubble-out') onGone();
      }}>
      <div className="ocs-cp-head">
        <b>{title}</b>
        {/* NSColorPanel on macOS (Chromium opens it for <input type=color>), the system dialog on Windows. */}
        <button type="button" className="ocs-cp-more"
          title={t('Opens the system Colors panel (eyedropper, crayons, your palettes)')}
          onClick={() => {
            const el = colorInput.current;
            if (!el) return;
            el.value = hex;
            try { if (typeof el.showPicker === 'function') el.showPicker(); else el.click(); } catch { el.click(); }
          }}>{t('Show Colors…')}</button>
        <input ref={colorInput} type="color" className="ocs-cp-native" tabIndex={-1} aria-hidden
          onInput={e => pick(e.currentTarget.value)} />
      </div>
      <div className="ocs-cp-sv" style={{ '--hue': hue } as CSSProperties} role="slider"
        aria-label={t('Saturation and brightness')} aria-valuetext={hex.toUpperCase()} onPointerDown={dragOn('sv')}>
        <span className="ocs-cp-knob" style={{ left: `${(hsv[1] * 100).toFixed(2)}%`,
          top: `${((1 - hsv[2]) * 100).toFixed(2)}%`, background: hex }} />
      </div>
      <div className="ocs-cp-hue" role="slider" aria-label={t('Hue')} aria-valuemin={0} aria-valuemax={360}
        aria-valuenow={Math.round(hsv[0])} onPointerDown={dragOn('hue')}>
        <span className="ocs-cp-hknob" style={{ left: `${(hsv[0] / 360 * 100).toFixed(2)}%`, background: hue }} />
      </div>
      <div className="ocs-cp-row">
        <span className="ocs-cp-compare" title={t('Before · After')}>
          <i style={{ background: start }} title={t('Revert to the color you started with')} onClick={() => pick(start)} />
          <i style={{ background: hex }} />
        </span>
        <input className="ocs-field ocs-cp-hex" aria-label={t('Hex color')} spellCheck={false}
          value={draft ?? hex.toUpperCase()} onChange={e => setDraft(e.target.value)} onBlur={commitDraft}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitDraft(); } }} />
      </div>
      {note && <div className="ocs-cp-note" role="status">{note}</div>}
      <div className="ocs-cp-sec">{presetLabel}</div>
      <div className="ocs-cp-presets">
        {presets.map(c => (
          <button key={c} type="button" className="ocs-cp-sw" aria-pressed={c.toLowerCase() === hex}
            aria-label={c.toUpperCase()} title={c.toUpperCase()} style={{ background: c }} onClick={() => pick(c)} />
        ))}
      </div>
      <svg className={`ocs-cp-arrow${place.up ? ' up' : ''}`} aria-hidden style={{ left: place.arrow }}
        viewBox="0 0 28 13">
        <path className="t-fill" d="M0 13 C 8 13, 10.5 1, 14 1 C 17.5 1, 20 13, 28 13 Z" />
        <path className="t-rim" d="M0.5 12.6 C 8 12.6, 10.5 0.8, 14 0.8 C 17.5 0.8, 20 12.6, 27.5 12.6" />
      </svg>
    </div>
  );
}

/** One open picker at a time, anchored to its well (`[data-cp-anchor]`); it follows the well while the pane scrolls,
 *  closes when the well scrolls out of view, on Esc (not the page: `ui.pickerOpen`) and on a press anywhere else
 *  (Canopy setClick: anything but the bubble, a well or the Custom dot), which then goes on to what it pressed. */
export function PickerLayer({ anchor, open, onClose, children }: {
  anchor: HTMLElement | null; open: boolean; onClose: () => void; children: (place: PickerPlace) => ReactNode;
}) {
  const page = anchor?.closest('.ocs-page') ?? null;
  const [place, setPlace] = useState<PickerPlace | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    if (!anchor || !page) { setPlace(null); return; }
    setPlace(placeFor(anchor, page));
    const scroller = anchor.closest('.ocs-scroll');
    let raf = 0;
    const follow = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!anchor.isConnected) return;
        const view = scroller?.getBoundingClientRect(), b = anchor.getBoundingClientRect();
        // The toolbar strip (the scroll view fades under it, 52 px) counts as out of view.
        if (view && (b.bottom < view.top + 52 || b.top > view.bottom)) { closeRef.current(); return; }
        setPlace(placeFor(anchor, page));
      });
    };
    scroller?.addEventListener('scroll', follow, { passive: true });
    window.addEventListener('resize', follow);
    return () => {
      cancelAnimationFrame(raf);
      scroller?.removeEventListener('scroll', follow);
      window.removeEventListener('resize', follow);
    };
  }, [anchor, page]);
  useEffect(() => {
    if (!open) return;
    ui.pickerOpen = true;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.('.ocs-cpick, [data-cp-anchor]')) return;
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      ui.pickerOpen = false;
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [open]);
  if (!anchor || !page || !place) return null;
  return createPortal(children(place), page);
}
