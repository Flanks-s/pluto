import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import { oc, useOC } from '../../store';
import type { ConvId } from '../../store/types';
import { choosePermission, PERMISSION_MODES, permissionLabel, permissionLock, permissionUnavailable,
  usePermissionChoice, usePermissionMode, type PermissionMode } from './permissions';
import { PolicyShield } from './marks';
import { useT } from '../../i18n';
import './permissionPicker.css';

const modes = Object.keys(PERMISSION_MODES) as PermissionMode[];
const MENU_WIDTH = 312;

export function PermissionPicker({ id, surface, compact = false }: {
  id: ConvId; surface: 'organic' | 'normie'; compact?: boolean;
}) {
  const t = useT();
  const mode = usePermissionMode(id);
  const choice = usePermissionChoice(id);
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [anchor, setAnchor] = useState<{ left: number; bottom: number }>();
  const active = useOC(s => s.mode === surface && s.overlay.kind === 'permissionPicker' && s.overlay.conv === id);
  const lockedMsg = useOC(s => permissionLock(s, id));
  const locked = lockedMsg && t(lockedMsg);
  const live = useOC(s => s.source === 'live-core');
  const reasons = useOC(useShallow(s => modes.map(option => permissionUnavailable(s, id, option))));
  const open = active && !!anchor;
  const label = permissionLabel(mode, !live);
  const triggerLabel = permissionLabel(mode, !live, true);
  const accessibleLabel = label ? t('Permissions: {label}', { label }) : t('Permissions');
  const iconOnly = compact || !triggerLabel;
  const host = document.getElementById('oc-overlays');

  useLayoutEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus({ preventScroll: true });
    const close = () => { if (oc().overlay.kind === 'permissionPicker') oc().closeOverlay(); };
    const rev = oc().layoutRev;
    const unsub = useOC.subscribe(s => { if (s.layoutRev !== rev) close(); });
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      unsub();
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      if (returnFocus.current?.isConnected && oc().overlay.kind === 'none') {
        returnFocus.current.focus({ preventScroll: true });
      }
      setAnchor(undefined);
    };
  }, [open]);

  function toggle(e: MouseEvent<HTMLButtonElement>) {
    const s = oc();
    if (open) { s.closeOverlay(); return; }
    const trigger = e.currentTarget.getBoundingClientRect();
    const composer = e.currentTarget.closest('.nm-comp-wrap, .oc-bar')?.getBoundingClientRect() ?? trigger;
    const left = surface === 'organic' ? Math.min(trigger.left, composer.right - MENU_WIDTH) : trigger.left;
    returnFocus.current = e.detail > 0 && document.activeElement instanceof HTMLTextAreaElement ?
      document.activeElement : button.current;
    setAnchor({ left: Math.max(12, Math.min(left, window.innerWidth - MENU_WIDTH - 12)), bottom: window.innerHeight - composer.top + 8 });
    s.openOverlay({ kind: 'permissionPicker', conv: id });
  }

  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab'];
    if (!keys.includes(e.key)) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.key === 'Escape' || e.key === 'Tab') { oc().closeOverlay(); return; }
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]'));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 :
      (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  }

  return (
    <>
      <button ref={button} type="button" className={`oc-permission-trigger ${surface === 'normie' ? 'nm-access' : 'oc-access'}${iconOnly ? ' compact' : ''}${mode === 'full' ? ' full' : ''}`}
        data-permission-label={mode ?? ''} aria-label={accessibleLabel} aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? menuId : undefined} title={locked ?? accessibleLabel}
        onMouseDown={e => e.preventDefault()} onClick={toggle}>
        {/* S3002-04: board 3's shield set, one inner mark per policy, the same as the brief bars' (marks.tsx). */}
        <PolicyShield mode={mode} size={14} ink="currentColor" />
        {!iconOnly && <span>{triggerLabel}</span>}
        {!iconOnly && <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden><path d="m2.2 3.6 2.8 2.8 2.8-2.8"
          fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      </button>
      {open && host && createPortal(
        <>
          <div className="oc-permission-catch" data-overlay-catch="permissionPicker" onMouseDown={e => e.stopPropagation()}
            onClick={() => oc().closeOverlay()}
            onContextMenu={e => { e.preventDefault(); oc().closeOverlay(); }} />
          <div className={`oc-permission-popup ${surface}`} data-permission-picker={surface} onMouseDown={e => e.stopPropagation()}
            style={{ left: anchor.left, bottom: anchor.bottom, width: `min(${MENU_WIDTH}px, calc(100vw - 24px))`,
              maxHeight: `calc(100% - ${anchor.bottom + 12}px)` }}>
            <div className="oc-permission-heading" id={`${menuId}-label`}>{t('Permissions for the next turn')}</div>
            {locked && <p className="oc-permission-reason" id={`${menuId}-reason`}>{locked}</p>}
            <div ref={menu} role="menu" id={menuId} aria-labelledby={`${menuId}-label`}
              aria-describedby={locked ? `${menuId}-reason` : undefined} onKeyDown={navigate}>
              {modes.map((option, index) => {
                const unavailable = reasons[index] && t(reasons[index]);
                const entry = PERMISSION_MODES[option];
                return (
                  <button key={option} type="button" role="menuitemradio" aria-checked={option === choice}
                    aria-disabled={!!unavailable} tabIndex={-1} data-permission-mode={option}
                    className={`oc-permission-option${option === 'full' ? ' full' : ''}`}
                    onClick={event => {
                      if (unavailable || (live && !event.isTrusted)) return;
                      choosePermission(id, option);
                      oc().closeOverlay();
                    }}>
                    <span className="oc-permission-name">{live && option === 'full' ? permissionLabel(option, false) : t(entry.label)}</span>
                    <span className="oc-permission-detail">{locked ? t(entry.detail) : unavailable || t(entry.detail)}</span>
                    {option === choice && <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
                      <path d="m3 8 3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>}
                  </button>
                );
              })}
            </div>
          </div>
        </>, host)}
    </>
  );
}
