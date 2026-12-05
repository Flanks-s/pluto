import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { oc, useOC } from '../../store';
import { useEscape, useOutsidePress } from '../dock/overlay';
import { requestMode, requestSearch } from '../flight/modeSwitch';
import { openSettings } from '../../settings/shortcuts';
import { leftText, limitName, percentLeft, planName } from '../../settings/format';
import { startNewChat } from '../../normie/newChat';
import { liveReadOnly } from '../../core/controls';
import { nope } from '../intent';
import { showHowIsland } from './LLIsland';
import { autoPin } from '../drawer/pin';
import { useT, type Msg } from '../../i18n';

/** `aboveCentre`: its bottom 6 px over the Dock row (the 48 px bar is centred on the button), so it never covers the
 *  input (the board's sat 4 px into its bubble). */
export const MENU = { w: 270, dx: 30, aboveCentre: 30, edge: 12, outMs: 140 } as const;

type ItemKey = 'open' | 'pin' | 'new' | 'search' | 'settings' | 'leave' | 'help';

/** Mock account (the numbers the action button showed since S3001: the slot card's MOCK_USAGE). */
const MOCK_USAGE = { windows: [{ minutes: 300, usedPercent: 62 }, { minutes: 10_080, usedPercent: 41 }], plan: 'Plus' };

/** The account's plan and quota windows (W6-35: named by their length, only the windows Core reports, the plan by its
 *  name, "% left" as in Settings and Normie). Live Core reporting neither: no block at all (W6-05, no placeholder). */
function useUsage() {
  const live = useOC(s => s.source === 'live-core');
  const account = useOC(s => s.coreAccount);
  const usage = live ? account : MOCK_USAGE;
  const plan = planName(usage?.plan), windows = usage?.windows ?? [];
  return plan || windows.length ? { plan, windows } : null;
}

/** Plan and use, read only (no menu item: arrows and clicks pass it by). */
function UsageBlock({ usage }: { usage: NonNullable<ReturnType<typeof useUsage>> }) {
  const t = useT();
  const { plan, windows } = usage;
  return (
    <div className="oc-ll-use" data-ll-usage="" aria-label={t('Usage')}>
      {plan && <span className="oc-ll-use-t"><span data-usage="plan">{plan}</span></span>}
      {!!windows.length && (
        <span className="oc-ll-use-row">
          {windows.map(({ minutes, usedPercent }, index) => (
            <span key={index} className="oc-ll-use-m">
              <span className="oc-ll-use-k">{limitName(minutes)}</span>
              <b data-usage={minutes === 300 ? 'five' : minutes === 10_080 ? 'weekly' : 'window'}>{leftText(usedPercent)}</b>
              <i><i style={{ width: `${percentLeft(usedPercent)}%` }} /></i>
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

export function LLMenu({ anchor }: { anchor: { x: number; y: number } }) {
  const t = useT();
  const open = useOC(s => s.overlay.kind === 'llMenu');
  const pinned = useOC(s => s.drawerPinned);
  const newChatOff = useOC(s => liveReadOnly(s) || (s.mode === 'organic' && s.layout.arrangement === 'focused'));
  const usage = useUsage();
  // Kept on screen while it fades out (a menu never vanishes in one frame).
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) { setMounted(true); setClosing(false); return; }
    if (!mounted) return;
    setClosing(true);
    const timer = window.setTimeout(() => { setMounted(false); setClosing(false); }, MENU.outMs);
    return () => clearTimeout(timer);
  }, [open, mounted]);

  // W6-34: in a window too short for the whole menu the list scrolls; its edges fade where more is hidden (the
  // user's rule: a soft edge, never a hard cut).
  const list = useRef<HTMLDivElement>(null);
  const edges = () => {
    const l = list.current;
    if (!l) return;
    const more = l.scrollHeight - l.clientHeight > 1;
    l.toggleAttribute('data-fade-top', more && l.scrollTop > 1);
    l.toggleAttribute('data-fade-bottom', more && l.scrollTop < l.scrollHeight - l.clientHeight - 1);
  };
  useLayoutEffect(edges);

  const close = () => { if (oc().overlay.kind === 'llMenu') oc().closeOverlay(); };
  useEscape(open, close);
  // A press anywhere else only closes it (U19). A right press on the button closes it too (it toggles).
  useOutsidePress(open, target => !!el.current?.contains(target), close);

  // Keyboard: the menu takes focus while open (arrows move between items) and gives it back when it closes, unless
  // what was picked moved it on (New chat puts the caret in its composer).
  const before = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (open) { before.current = document.activeElement; el.current?.focus({ preventScroll: true }); return; }
    const was = before.current;
    before.current = null;
    const a = document.activeElement;
    if (was instanceof HTMLElement && was.isConnected && (!a || a === document.body || el.current?.contains(a))) was.focus({ preventScroll: true });
  }, [open]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(el.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
    items[next].focus();
  };

  const pick = (k: ItemKey) => {
    const s = oc();
    switch (k) {
      case 'open': close(); s.openOverlay({ kind: 'drawer' }); break;
      case 'pin': close(); if (!s.drawerPinned) autoPin(); break;
      // The new planet flies out of the button itself, as with Cmd/Ctrl+N (orbSwap: no origin = LL, at 34).
      case 'new': close(); startNewChat(null); break;
      case 'search': close(); requestSearch(); break;
      case 'settings': close(); openSettings(); break;
      case 'leave': close(); requestMode('normie'); break;
      case 'help': close(); showHowIsland(); break;
    }
  };

  if (!mounted) return null;
  const vw = innerWidth, vh = innerHeight;
  const left = Math.max(MENU.edge, Math.min(vw - MENU.w - MENU.edge, anchor.x + MENU.dx));
  const bottom = Math.max(MENU.edge, vh - (anchor.y - MENU.aboveCentre));
  // W6-34: the top never leaves the window (MENU.edge from it); what does not fit scrolls in the list below the block.
  const maxHeight = Math.max(0, vh - bottom - MENU.edge);
  const row = (k: ItemKey, title: string, line: Msg, extra?: { off?: boolean; cls?: string }) => (
    <button type="button" role="menuitem" className={`oc-ll-mi${extra?.cls ? ` ${extra.cls}` : ''}`} data-ll-item={k}
      aria-disabled={extra?.off || undefined} tabIndex={-1}
      onClick={e => (extra?.off ? nope(e.currentTarget) : pick(k))}>
      <span className="oc-ll-mi-t">{title}</span>
      <small>{t(line)}</small>
    </button>
  );
  return (
    <div className={`oc-ll-menu${closing ? ' out' : ''}`} ref={el} role="menu" aria-label={t('Action button')} tabIndex={-1}
      style={{ left, bottom, width: MENU.w, maxHeight }} onKeyDown={onKey} onContextMenu={e => e.preventDefault()}>
      {usage && <UsageBlock usage={usage} />}
      <div className="oc-ll-mlist" ref={list} onScroll={edges}>
      {usage && <span className="oc-ll-msep" />}
      <span className="oc-ll-mh">{t('menuhead|DRAWER')}</span>
      {row('open', t('Open {drawer}', { drawer: t('Drawer') }), 'Chats by folder', { off: pinned })}
      {row('pin', t('Pin {drawer}', { drawer: t('Drawer') }), 'Same as dropping the action button into the well', { off: pinned })}
      <span className="oc-ll-msep" />
      <span className="oc-ll-mh">{t('CHATS')}</span>
      {row('new', t('New chat'), 'Starts in a new column', { off: newChatOff })}
      {row('search', t('Search chats'), 'Across every folder')}
      <span className="oc-ll-msep" />
      {row('settings', t('Settings…'), 'Models, look, Auto')}
      {row('leave', t('Leave Organic'), 'Back to the classic window', { cls: 'leave' })}
      {row('help', t('What can this button do?'), 'Click, right-click, drag')}
      </div>
    </div>
  );
}
