import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isMac, keyLabel } from '../shell/keys';
import { SYMBOLS } from './symbols';
import { useT } from '../i18n';

/** A pop-up menu (or W6-44's colour picker) is open: Esc closes it, not the page. */
export const ui = { menuOpen: false, sheetOpen: false, pickerOpen: false };

// ---- Symbols and small controls (Canopy: .cn-i, .cn-tile, .cn-btn, .cn-seg, .cn-pop, .cn-kbd …) ----------------
// S0201-14: titles, labels and option labels arrive translated from the panes; the only words these controls add
// themselves (the stepper's Increase / Decrease, the pop-up button's "label: value") are translated here.

export function Sym({ name, className = '' }: { name: string; className?: string }) {
  return <svg className={`ocs-i ${className}`} viewBox="0 0 16 16" aria-hidden
    dangerouslySetInnerHTML={{ __html: SYMBOLS[name] ?? '' }} />;
}

export function Tile({ symbol, bg, big }: { symbol: string; bg: string; big?: boolean }) {
  return <span className={`ocs-tile${big ? ' t48' : ''}`} style={{ background: bg }}><Sym name={symbol} /></span>;
}

export function Section({ title, sub, note, warn, children, plain, actions }: {
  title?: string; sub?: ReactNode; note?: ReactNode; warn?: boolean; children: ReactNode; plain?: boolean;
  actions?: ReactNode;
}) {
  return (
    <section className="ocs-sec">
      {title && (
        <div className="ocs-sec-head">
          <div><h2 className="ocs-sec-title">{title}</h2>{sub && <span>{sub}</span>}</div>
          {actions && <div className="ocs-head-actions">{actions}</div>}
        </div>
      )}
      {plain ? children : <div className="ocs-group" role="group" aria-label={title}>{children}</div>}
      {note && <p className={`ocs-note${warn ? ' warn' : ''}`}>{note}</p>}
    </section>
  );
}

export function Row({ title, detail, warn, children, className = '' }: {
  title: ReactNode; detail?: ReactNode; warn?: boolean; children?: ReactNode; className?: string;
}) {
  return (
    <div className={`ocs-row ${className}`}>
      <div className="ocs-row-text">
        <span className="ocs-row-title">{title}</span>
        {detail && <span className={`ocs-row-detail${warn ? ' warn' : ''}`}>{detail}</span>}
      </div>
      {children && <div className="ocs-row-ctl">{children}</div>}
    </div>
  );
}

/** Canopy's segmented control in a row's trailing edge (.cn-set-trail .cn-seg): a radio group. */
export function Segmented<T extends string | number>({ value, options, onChange, label }: {
  value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (i: number) => {
    const n = options.length, j = (i + n) % n;
    onChange(options[j].id);
    refs.current[j]?.focus();
  };
  return (
    <div className="ocs-seg" role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button key={String(o.id)} ref={el => { refs.current[i] = el; }} type="button" role="radio"
          aria-checked={o.id === value} tabIndex={o.id === value ? 0 : -1} onClick={() => onChange(o.id)}
          onKeyDown={e => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(i + 1); }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(i - 1); }
          }}>{o.label}</button>
      ))}
    </div>
  );
}

/** Canopy's choice thumbnails (.cn-choices / .cn-thumb): a miniature of the app showing what differs. */
export function Choices<T extends string>({ value, options, onChange, label }: {
  value?: T; options: { id: T; label: string; thumb: string; mark?: string; symbol?: string; disabled?: boolean }[];
  onChange?: (v: T) => void; label: string;
}) {
  return (
    <div className="ocs-choices" role="radiogroup" aria-label={label}>
      {options.map(o => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} className="ocs-choice"
          disabled={!onChange || o.disabled} onClick={onChange && (() => onChange(o.id))}>
          <span className={`ocs-thumb th-${o.thumb}`} aria-hidden>
            <i className="t-side" /><i className="t-l1" /><i className="t-l2" /><i className="t-l3" />
            <i className="t-dock" />
            {o.mark && <span className="t-mark">{o.mark}</span>}
            {o.symbol && <span className="t-mark"><Sym name={o.symbol} /></span>}
          </span>
          <span className="ocs-choice-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Canopy's text-size slider (.cn-slider, 180 px, snapping to ticks; the track thickens while pressed). */
export function StepSlider({ label, index, count, text, onChange }: {
  label: string; index: number; count: number; text: string; onChange: (i: number) => void;
}) {
  const W = 180, HALF = 15;
  const x = (i: number) => HALF + (count > 1 ? i / (count - 1) : 0) * (W - 2 * HALF);
  const [active, setActive] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const pick = (clientX: number) => {
    const r = el.current?.getBoundingClientRect();
    if (!r) return;
    const t = Math.min(1, Math.max(0, (clientX - r.left - HALF) / (W - 2 * HALF)));
    const i = Math.round(t * (count - 1));
    if (i !== index) onChange(i);
  };
  const step = (d: number) => { const i = Math.min(count - 1, Math.max(0, index + d)); if (i !== index) onChange(i); };
  return (
    <div className="ocs-tslider">
      <span className="ocs-tslider-a small" aria-hidden>A</span>
      <div ref={el} className={`ocs-slider${active ? ' active' : ''}`} style={{ width: W }} tabIndex={0} role="slider"
        aria-label={label} aria-valuemin={0} aria-valuemax={count - 1} aria-valuenow={index} aria-valuetext={text}
        title={text}
        onPointerDown={e => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setActive(true);
          pick(e.clientX);
        }}
        onPointerMove={e => { if (active) pick(e.clientX); }}
        onPointerUp={() => setActive(false)} onPointerCancel={() => setActive(false)}
        onKeyDown={e => {
          const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -count, End: count }[e.key];
          if (d) { e.preventDefault(); step(d); }
        }}>
        <span className="ocs-slider-track" />
        <span className="ocs-slider-fill" style={{ width: x(index) }} />
        {Array.from({ length: count }, (_, i) => (
          <span key={i} className={`ocs-slider-tick${i <= index ? ' on' : ''}`} style={{ left: x(i) }} />
        ))}
        <span className="ocs-slider-knob" style={{ left: x(index) }} />
      </div>
      <span className="ocs-tslider-a big" aria-hidden>A</span>
    </div>
  );
}

/** Canopy's stepper (.cn-stepper): a field with up / down; steps through the allowed values only. A typed value takes
 *  the nearest allowed one (on Enter or blur); one that is not a number goes back. `disabled` (S0401-08): the field and
 *  both arrows (the value is kept). `setting`: the store key, as `data-setting` on the stepper. */
export function Stepper({ label, values, value, unit, onChange, disabled = false, setting }: {
  label: string; values: number[]; value: number; unit: string; onChange: (v: number) => void;
  disabled?: boolean; setting?: string;
}) {
  const t = useT();
  const at = Math.max(0, values.indexOf(value));
  const [draft, setDraft] = useState<string | null>(null);
  const go = (i: number) => {
    const j = Math.min(values.length - 1, Math.max(0, i));
    if (values[j] !== value) onChange(values[j]);
  };
  const commit = () => {
    if (draft == null) return;
    const n = parseFloat(draft);
    setDraft(null);
    if (!Number.isFinite(n)) return;
    // The nearest size there is.
    let best = 0;
    values.forEach((v, i) => { if (Math.abs(v - n) < Math.abs(values[best] - n)) best = i; });
    go(best);
  };
  return (
    <span className="ocs-stepper" data-setting={setting}>
      <input className="ocs-field" value={draft ?? String(value)} aria-label={label} role="spinbutton"
        disabled={disabled} aria-valuemin={values[0]} aria-valuemax={values[values.length - 1]} aria-valuenow={value}
        inputMode="decimal"
        onChange={e => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); commit(); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setDraft(null); go(at + 1); }
          if (e.key === 'ArrowDown') { e.preventDefault(); setDraft(null); go(at - 1); }
        }} />
      <span className="ocs-step-btns">
        <button type="button" aria-label={t('Increase {label}', { label })}
          disabled={disabled || at >= values.length - 1} onClick={() => go(at + 1)}><Sym name="chevron.up" /></button>
        <button type="button" aria-label={t('Decrease {label}', { label })} disabled={disabled || at <= 0}
          onClick={() => go(at - 1)}><Sym name="chevron.down" /></button>
      </span>
      <span className="ocs-unit">{unit}</span>
    </span>
  );
}

/** Canopy's pop-up button (.cn-pop) and its menu (.cn-menu-panel, Liquid Glass pass). */
export function Popup<T extends string>({ label, value, options, onChange, disabled, checked, summary }: {
  label: string; value?: T; options: { id: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void;
  disabled?: boolean; checked?: T[]; summary?: string;
}) {
  const t = useT();
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; w: number } | null>(null);
  const close = useCallback((refocus: boolean) => {
    setAt(null);
    if (refocus) btn.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!at) return;
    ui.menuOpen = true;
    const items = () => Array.from(menu.current?.querySelectorAll<HTMLElement>('.ocs-mi:not(:disabled)') ?? []);
    (items().find(item => item.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(true); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = items(), i = list.indexOf(document.activeElement as HTMLElement);
        const j = e.key === 'ArrowDown' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1);
        list[j]?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !btn.current?.contains(t)) close(false);
    };
    const onAway = (event: Event) => { if (event.target !== menu.current) close(false); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onAway);
    window.addEventListener('blur', onAway);
    document.addEventListener('scroll', onAway, true);
    return () => {
      ui.menuOpen = false;
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onAway);
      window.removeEventListener('blur', onAway);
      document.removeEventListener('scroll', onAway, true);
    };
  }, [at, close]);
  const open = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    // Under the button, inside the window (a web page cannot draw past it, unlike NSMenu).
    const h = Math.min(window.innerHeight - 16, options.length * 24 + 12), w = Math.max(200, r.width + 12);
    const x = Math.min(window.innerWidth - w - 8, Math.max(8, r.left - 6));
    const y = r.bottom + 4 + h > window.innerHeight - 8 ? Math.max(8, r.top - 4 - h) : r.bottom + 4;
    setAt({ x, y, w });
  };
  const caption = summary ?? options.find(o => o.id === value)?.label ?? '';
  const isChecked = (id: T) => checked ? checked.includes(id) : id === value;
  return (
    <>
      <button ref={btn} type="button" className="ocs-pop" aria-haspopup="menu" aria-expanded={!!at}
        disabled={disabled} aria-label={t('{label}: {value}', { label, value: caption })} onClick={() => (at ? close(false) : open())}>
        <span>{caption}</span><Sym name="chevron.up.chevron.down" className="ocs-pop-chev" />
      </button>
      {at && createPortal(
        <div ref={menu} className="ocs-menu" role="menu" aria-label={label}
          style={{ left: at.x, top: at.y, minWidth: at.w, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}>
          {options.map(o => (
            <button key={o.id} type="button" role={checked ? 'menuitemcheckbox' : 'menuitemradio'}
              aria-checked={isChecked(o.id)} disabled={o.disabled} className="ocs-mi"
              onClick={() => { onChange(o.id); if (!checked) close(true); }}>
              <span className="ocs-mi-check">{isChecked(o.id) && <Sym name="checkmark" />}</span>
              <span>{o.label}</span>
            </button>
          ))}
        </div>,
        btn.current?.closest('.ocs-page') ?? document.body,
      )}
    </>
  );
}

/** A shortcut as one keycap (Canopy .cn-kbd): the menu form on Mac ("⇧⌘N"), the written one on Windows. */
export function Kbd({ combo }: { combo: string }) {
  return <span className="ocs-kbd">{isMac ? keyLabel(combo) : combo}</span>;
}

export function IconButton({ symbol, label, onClick, hidden, disabled, rec }: {
  symbol: string; label: string; onClick?: () => void; hidden?: boolean; disabled?: boolean; rec?: string;
}) {
  return (
    <button type="button" className={`ocs-ibtn${hidden ? ' hide' : ''}`} aria-label={label} title={label}
      disabled={disabled} tabIndex={hidden ? -1 : undefined} aria-hidden={hidden || undefined} onClick={onClick}
      data-rec={rec}>
      <Sym name={symbol} />
    </button>
  );
}

/** Canopy's on/off switch (.cn-toggle): the real, enabled one (LockedSwitch is its disabled twin). */
export function Toggle({ label, on, onChange, disabled, id }: {
  label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; id?: string;
}) {
  return <button type="button" className="ocs-summary-switch" role="switch" aria-label={label} aria-checked={on}
    data-setting={id} disabled={disabled} style={disabled ? { opacity: 0.5 } : undefined} onClick={() => onChange(!on)} />;
}
