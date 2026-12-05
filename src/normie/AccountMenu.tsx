import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { liveReadOnly } from '../core/controls';
import { useEscape, useOutsidePress, useOverlayRoot } from '../organic/dock/overlay';
import { requestMode, requestSearch } from '../organic/flight/modeSwitch';
import { openSettings } from '../settings/shortcuts';
import { leftText, limitName, planName } from '../settings/format';
import { useOC } from '../store';
import type { ConvId } from '../store/types';
import { Daybreak } from './bits';
import { startNewChat } from './newChat';
import { useShallow } from 'zustand/react/shallow';
import { useT } from '../i18n';

// Share the LL overlay slot. The object identity distinguishes the sidebar menu from Organic's during a mode flight.
const ACCOUNT = { kind: 'llHover', panel: 'account' } as const;
const mockWindows = [{ minutes: 300, usedPercent: 62 }, { minutes: 10_080, usedPercent: 41 }]; // Same prototype quota as Organic LL.

function closeAccountMenu() {
  const { overlay, closeOverlay } = useOC.getState();
  if (overlay === ACCOUNT) closeOverlay();
}

/** The account symbol in the avatar when Core reports no account (a symbol, not a stand-in name). */
const PersonGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
    <circle cx="8" cy="5.5" r="2.75" /><path d="M2.75 13.5c.9-2.4 2.9-3.75 5.25-3.75s4.35 1.35 5.25 3.75" />
  </svg>
);

export function AccountMenu({ selected }: { selected: ConvId | null }) {
  // Also re-renders the quota rows (settings/format.ts limitName / leftText) in the language of the moment.
  const t = useT();
  const normie = useOC(s => s.mode === 'normie');
  const overlay = useOC(s => s.overlay);
  const live = useOC(s => s.source === 'live-core');
  const readOnly = useOC(liveReadOnly);
  const account = useOC(s => s.coreAccount);
  // S0102-10 (W6-17): the two facts read below, not the chat (a new object on every streamed token).
  const conversation = useOC(useShallow(s => {
    const c = selected ? s.conversations[selected] : undefined;
    return c ? { coreDaybreak: c.coreDaybreak, contextKnown: c.contextKnown, contextUsed: c.contextUsed } : undefined;
  }));
  const root = useOverlayRoot();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const open = normie && overlay === ACCOUNT;
  // W6-05 (S0102-08): an account Core does not report has no name drawn (no "Core account", no "·" initials).
  const name = live ? account?.name : '';
  const initials = live ? account?.initials : '';
  const plan = planName(live ? account?.plan : 'Plus');
  const daybreak = !live || conversation?.coreDaybreak;
  const windows = live ? account?.windows : mockWindows;
  const context = conversation?.contextKnown === false ? undefined : conversation?.contextUsed ?? (live ? undefined : 0);

  function dismiss() {
    closeAccountMenu();
    trigger.current?.focus({ preventScroll: true });
  }

  function activate(action: () => void) {
    dismiss();
    action();
  }

  function toggle() {
    if (open) { dismiss(); return; }
    setUsageOpen(false);
    useOC.getState().openOverlay(ACCOUNT);
  }

  useOutsidePress(open, target => !!(trigger.current?.contains(target) || panel.current?.contains(target)), dismiss);
  useEscape(open, dismiss);
  useEffect(() => {
    if (!open) return;
    window.addEventListener('blur', closeAccountMenu);
    return () => window.removeEventListener('blur', closeAccountMenu);
  }, [open]);
  useLayoutEffect(() => { if (!normie) closeAccountMenu(); }, [normie]);
  useLayoutEffect(() => {
    if (open) panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [open, root, usageOpen]);

  function onPanelKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Tab') { dismiss(); return; }
    if (usageOpen || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const last = buttons.length - 1;
    let next = current;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = last;
    if (e.key === 'ArrowDown') next = current === last ? 0 : current + 1;
    if (e.key === 'ArrowUp') next = current <= 0 ? last : current - 1;
    e.preventDefault();
    buttons[next]?.focus();
  }

  return (
    <>
      <button type="button" className="nm-account" ref={trigger}
        aria-label={[name, plan, t('Account and actions')].filter(Boolean).join(t('sep|, '))}
        aria-haspopup={open && usageOpen ? 'dialog' : 'menu'} aria-expanded={open} aria-controls={id} onClick={toggle}>
        <span className="nm-avatar" data-normie-avatar>{initials ?? <PersonGlyph />}</span>
        {name && <span className="nm-account-name">{name}</span>}
        {daybreak && <Daybreak />}
      </button>
      {root && createPortal(
        <div className="nm-account-menu" id={id} ref={panel} data-open={open} inert={!open}
          role={usageOpen ? 'dialog' : 'menu'} aria-label={usageOpen ? t('Usage') : t('Account and actions')}
          onKeyDown={onPanelKey}>
          {usageOpen ? <div className="nm-account-usage">
            <div className="nm-account-heading">
              <b>{t('Usage')}</b>
              <button type="button" onClick={() => setUsageOpen(false)}>{t('Back')}</button>
            </div>
            <dl>
              {/* W6-35: the windows Core reports, named by length, "% left" as in the action button's menu and
                  Settings; W6-05: a context Core does not report is not drawn (no "Unavailable"). */}
              {windows?.map(({ minutes, usedPercent }, index) => (
                <div key={index}>
                  <dt>{limitName(minutes)}</dt>
                  <dd>{leftText(usedPercent)}</dd>
                </div>
              ))}
              {context != null && <div>
                <dt>{t('Context, this conversation')}</dt>
                <dd>{`${Math.round(context * 100)}%`}</dd>
              </div>}
            </dl>
          </div> : <>
            {(name || plan) && <div className="nm-account-heading" aria-hidden>
              {name && <b>{name}</b>}{plan && <span>{plan}</span>}
            </div>}
            <button type="button" role="menuitem" disabled={readOnly}
              onClick={() => activate(() => startNewChat())}>{t('New Chat')}</button>
            <button type="button" role="menuitem" onClick={() => activate(requestSearch)}>{t('Search Chats')}</button>
            <button type="button" role="menuitem"
              onClick={() => activate(() => requestMode('organic'))}>{t('Hide Sidebar')}</button>
            <hr role="separator" />
            {(!!windows?.length || context != null) &&
              <button type="button" role="menuitem" onClick={() => setUsageOpen(true)}>{t('Usage')}</button>}
            <button type="button" role="menuitem"
              onClick={() => activate(() => openSettings())}>{t('Settings…')}</button>
            <button type="button" role="menuitem"
              onClick={() => activate(() => openSettings('shortcuts'))}>{t('Keyboard Shortcuts')}</button>
          </>}
        </div>, root)}
    </>
  );
}
