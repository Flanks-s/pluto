// The orb menu: right-click on a planet. It opens at the pointer and always stays inside the window (M40/M41: the
// menu is drawn and hit-tested at the same place, it is one element with no anchor trickery). Rows from OrbSwitch02 /
// Playground02 MENU_ROWS; 13 pt rows 24 tall on glass (orbs02.css .ob2-menu). Glass fades and scales from the
// pointer corner. Closing (outside press, Esc, a chosen row) fades it out like a macOS menu: 0.12 s, no scale, nothing
// under it is blocked meanwhile (L4 EXPLORE-L4: it used to vanish in one frame). Owner: L2.
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useOC } from '../../store';
import type { ConvId } from '../../store/types';
import { Planet } from '../../celestial/Planet';
import { useEscape, useOutsidePress, useOverlayRoot } from './overlay';
import { EarthOrb } from '../../celestial/EarthOrb';
import { canRemoveFromOrganic, removeFromOrganic } from '../drag/remove';
import { BROWSER_ID, browser, browserColumn } from './browser';
import { openCustomize } from '../../customize';
import { useViewport } from '../layout/useGeometry';
import { keys } from '../../shell/keys';
import { titleText, tr, useT, type Msg } from '../../i18n';

type Row = { id: string; label: Msg; hint?: string; disabled?: boolean } | 'sep';

const ROWS: Row[] = [
  { id: 'swap', label: 'Swap into Column', hint: keys('Alt+Click', '⌥-Click') },
  { id: 'focused', label: 'Open in Focused' },
  { id: 'split', label: 'Open in Split' },
  { id: 'auto', label: 'Back to Auto' },
  { id: 'peek', label: 'Peek' },
  'sep',
  { id: 'rename', label: 'Rename…' },
  { id: 'customize', label: 'Customize…' },
  'sep',
  { id: 'sidechat', label: 'New Sidechat' },
  { id: 'fork', label: 'Fork' },
  'sep',
  { id: 'archive', label: 'Archive' },
  { id: 'remove', label: 'Remove from Organic' },
];
const MARGIN = 8;
/** How long a closed menu stays mounted for its fade (CSS .oc-menu.out is 0.12 s). */
const FADE_MS = 140;
/** The browser Earth's menu (W15). */
const BROWSER_ROWS: Row[] = [
  { id: 'b-open', label: 'Open in Column', hint: keys('Alt+Click', '⌥-Click') },
  { id: 'peek', label: 'Peek' },
  'sep',
  { id: 'b-new', label: 'New Tab' },
  { id: 'b-close', label: 'Close Tab' },
  'sep',
  { id: 'b-hide', label: 'Close Browser' },
];

/** What each row does. Rows with no action yet just close (Rename, Customize, Fork, Archive; Remove waits for a
 *  public remove-with-Undo from L4; see CANDIDATES). */
function run(id: string, conv: ConvId) {
  const s = useOC.getState();
  const inDock = s.layout.dock.includes(conv), full = s.layout.full;
  s.closeOverlay();
  if (conv === BROWSER_ID) {
    if (id === 'b-open') browserColumn.set(true);
    else if (id === 'peek') s.openOverlay({ kind: 'peek', conv });
    else if (id === 'b-new') browser.switchTo(browser.addTab('n'));
    else if (id === 'b-close') browser.closeTab(browser.get().current);
    else if (id === 'b-hide') { browserColumn.set(false); s.setBrowserOpen(false); }
    return;
  }
  switch (id) {
    case 'swap':
      if (inDock && full) s.swapIntoColumn(conv, full);
      else if (!inDock) s.focusColumn(conv);
      break;
    case 'focused':
      s.openFocused(conv);
      break;
    case 'split': s.requestSplit(conv, true); break;
    case 'auto':
      s.openAuto();
      break;
    case 'rename': openCustomize(conv, { rename: true }); break; // L3 W17
    case 'customize': openCustomize(conv); break; // L3 W17
    case 'sidechat':
      s.newSidechat(conv);
      break;
    case 'remove':
      if (canRemoveFromOrganic(conv)) removeFromOrganic(conv);
      break;
    case 'peek':
      if (inDock) s.openOverlay({ kind: 'peek', conv });
      break;
    default:
      break;
  }
}

export function OrbMenu() {
  const overlay = useOC(s => s.overlay);
  const root = useOverlayRoot();
  const open = overlay.kind === 'orbMenu' ? overlay : null;
  const close = () => { if (useOC.getState().overlay.kind === 'orbMenu') useOC.getState().closeOverlay(); };
  useOutsidePress(!!open, t => !!t.closest('.oc-menu'), close);
  useEscape(!!open, close);
  // The menu on screen: the open one, or the last one while it fades out (same pattern as L1's IslandMenu).
  const [shown, setShown] = useState<{ conv: ConvId; x: number; y: number } | null>(null);
  const [closing, setClosing] = useState(false);
  useLayoutEffect(() => {
    if (open) { setShown({ conv: open.conv, x: open.x, y: open.y }); setClosing(false); return undefined; }
    if (!shown) return undefined;
    setClosing(true);
    const t = setTimeout(() => { setShown(null); setClosing(false); }, FADE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.conv, open?.x, open?.y]);
  if (!root || !shown) return null;
  return createPortal(
    <Menu key={`${shown.conv}-${shown.x}-${shown.y}`} conv={shown.conv} x={shown.x} y={shown.y}
      closing={closing && !open} />, root);
}

function Menu({ conv, x, y, closing }: { conv: ConvId; x: number; y: number; closing: boolean }) {
  const t = useT();
  const chatTitle = titleText(useOC(s => (conv === BROWSER_ID ? undefined : s.conversations[conv]?.title)), t);
  const title = conv === BROWSER_ID ? t('Browser') : chatTitle ?? t('Conversation');
  const inDock = useOC(s => s.layout.dock.includes(conv));
  const auto = useOC(s => s.layout.arrangement === 'auto');
  const live = useOC(s => s.source === 'live-core');
  const { w, h } = useViewport();
  const split = useOC(s => {
    const availability = s.splitAvailability(conv, w, h);
    return availability.on ? undefined : availability.why;
  });
  // The store's reason is an English msgid (arrangementKeys compares it); it is translated only here, for the screen.
  const detail = (r: Exclude<Row, 'sep'>) => {
    if (live && ['rename', 'archive', 'fork', 'sidechat'].includes(r.id)) return t('Unavailable in read-only mode');
    return r.id === 'split' && split ? tr(split) : undefined;
  };
  const off = (r: Exclude<Row, 'sep'>) => !!r.disabled || !!detail(r)
    || (r.id === 'peek' && !inDock && conv !== BROWSER_ID)
    || (r.id === 'b-close' && browser.get().tabs.length <= 1) || (r.id === 'remove' && !canRemoveFromOrganic(conv));
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ox: string; oy: string } | null>(null);
  const [hot, setHot] = useState(-1);
  // "Back to Auto" only exists outside Auto (Focused / Split).
  const isBrowser = conv === BROWSER_ID;
  const ROWS_HERE = isBrowser ? BROWSER_ROWS : ROWS;
  const rows = ROWS_HERE.map((r, i) => ({ r, i })).filter(({ r }) => r === 'sep' || r.id !== 'auto' || !auto);
  const items = rows.filter(({ r }) => r !== 'sep' && !off(r)).map(({ i }) => i);

  // Open down-right of the pointer when it fits, else flip; never outside the window (M41).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    const right = x + w + MARGIN <= vw, down = y + h + MARGIN <= vh;
    const left = Math.max(MARGIN, Math.min(vw - w - MARGIN, right ? x : x - w));
    const top = Math.max(MARGIN, Math.min(vh - h - MARGIN, down ? y : y - h));
    setPos({ left, top, ox: right ? '0%' : '100%', oy: down ? '0%' : '100%' });
  }, [x, y]);
  // Focus once it is placed: before that it is visibility:hidden and cannot take focus, which left the arrow keys
  // with nothing to drive (they went to the page).
  const placed = !!pos;
  useLayoutEffect(() => { if (placed) ref.current?.focus({ preventScroll: true }); }, [placed]);

  const key = (e: KeyboardEvent) => {
    if (closing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const at = items.indexOf(hot), n = items.length;
      const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      setHot(items[next]);
    } else if (e.key === 'Enter' && hot >= 0) {
      e.preventDefault();
      const r = ROWS_HERE[hot];
      if (r !== 'sep') run(r.id, conv);
    }
  };

  return (
    <div ref={ref} className={`oc-menu${pos ? ' on' : ''}${closing ? ' out' : ''}`} role="menu" tabIndex={-1}
      onKeyDown={key} inert={closing} aria-hidden={closing || undefined}
      onContextMenu={e => e.preventDefault()}
      style={pos ? { left: pos.left, top: pos.top, transformOrigin: `${pos.ox} ${pos.oy}` } : { left: x, top: y, visibility: 'hidden' }}>
      <div className="oc-menu-h">
        {conv === BROWSER_ID ? <EarthOrb size={16} moons={[]} dir={Math.PI} /> : <Planet conv={conv} size={16} variant="menu" satellites={false} />}
        <span className="oc-menu-ht">{title}</span>
      </div>
      <div className="oc-menu-sep" />
      {rows.map(({ r, i }) => r === 'sep'
        ? <div key={`s${i}`} className="oc-menu-sep" />
        : (
          <button key={r.id} type="button" role="menuitem" tabIndex={-1} disabled={off(r)}
            aria-disabled={off(r) || undefined} data-orb-item={r.id}
            className={`oc-menu-row${hot === i ? ' hot' : ''}${detail(r) ? ' two' : ''}`}
            onMouseEnter={() => !off(r) && setHot(i)} onMouseLeave={() => setHot(h => (h === i ? -1 : h))}
            onClick={() => !off(r) && run(r.id, conv)}>
            <span className="oc-menu-l">{t(r.label)}{detail(r) && <span className="oc-menu-d">{detail(r)}</span>}</span>
            {r.hint && <span className="oc-menu-k">{tr(r.hint)}</span>}
          </button>
        ))}
    </div>
  );
}
