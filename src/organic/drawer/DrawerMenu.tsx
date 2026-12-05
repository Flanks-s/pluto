import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useOC } from '../../store';
import type { ConvId } from '../../store/types';
import { Planet } from '../../celestial/Planet';
import { titleText, useT, type Msg } from '../../i18n';

export interface DrawerMenuAt { x: number; y: number; conv: ConvId | null; reset: boolean }
type Item = { id: 'peek' | 'reset'; label: Msg; detail?: Msg; hint?: string };

const MARGIN = 8;
const FADE_MS = 140;

export function DrawerMenu({ at, onPick, onClose }: {
  at: DrawerMenuAt | null; onPick: (id: Item['id'], conv: ConvId | null) => void; onClose: () => void;
}) {
  const [shown, setShown] = useState<DrawerMenuAt | null>(at);
  const [closing, setClosing] = useState(false);
  useLayoutEffect(() => {
    if (at) { setShown(at); setClosing(false); return undefined; }
    if (!shown) return undefined;
    setClosing(true);
    const t = setTimeout(() => { setShown(null); setClosing(false); }, FADE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);
  if (!shown) return null;
  return <Menu key={`${shown.conv}-${shown.x}-${shown.y}`} at={shown} closing={closing && !at} onPick={onPick} onClose={onClose} />;
}

function Menu({ at, closing, onPick, onClose }: {
  at: DrawerMenuAt; closing: boolean; onPick: (id: Item['id'], conv: ConvId | null) => void; onClose: () => void;
}) {
  const t = useT();
  const title = titleText(useOC(s => (at.conv ? s.conversations[at.conv]?.title ?? null : '')), t);
  const items: Item[] = [];
  // Peek is Organic's own name (and Space a key name): the same in every language.
  if (at.conv) items.push({ id: 'peek', label: 'Peek', hint: 'Space' });
  if (at.reset) items.push({ id: 'reset', label: 'Reset to automatic', detail: 'Auto fills from running chats again' });
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ox: string; oy: string } | null>(null);
  const [hot, setHot] = useState(-1);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    const right = at.x + w + MARGIN <= vw, down = at.y + h + MARGIN <= vh;
    const left = Math.max(MARGIN, Math.min(vw - w - MARGIN, right ? at.x : at.x - w));
    const top = Math.max(MARGIN, Math.min(vh - h - MARGIN, down ? at.y : at.y - h));
    setPos({ left, top, ox: right ? '0%' : '100%', oy: down ? '0%' : '100%' });
  }, [at.x, at.y]);
  const placed = !!pos;
  useLayoutEffect(() => { if (placed) ref.current?.focus({ preventScroll: true }); }, [placed]);

  // Esc and a press outside close the menu only (capture: before the drawer's own Esc and outside press).
  useEffect(() => {
    if (closing) return undefined;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      onClose();
    };
    const down = (e: PointerEvent) => {
      if (e.target instanceof Element && ref.current?.contains(e.target)) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', down, true); };
  }, [closing, onClose]);

  const key = (e: KeyboardEvent) => {
    if (closing || !items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = items.length;
      setHot(h => (h < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (h + (e.key === 'ArrowDown' ? 1 : n - 1)) % n));
    } else if (e.key === 'Enter' && hot >= 0) {
      e.preventDefault();
      onPick(items[hot].id, at.conv);
    }
  };

  return (
    <div ref={ref} className={`oc-menu oc-drawer-menu${pos ? ' on' : ''}${closing ? ' out' : ''}`} role="menu" tabIndex={-1}
      onKeyDown={key} inert={closing} aria-hidden={closing || undefined} onContextMenu={e => e.preventDefault()}
      style={pos ? { position: 'fixed', left: pos.left, top: pos.top, transformOrigin: `${pos.ox} ${pos.oy}`, pointerEvents: 'auto' }
        : { position: 'fixed', left: at.x, top: at.y, visibility: 'hidden' }}>
      {at.conv && (
        <>
          <div className="oc-menu-h">
            <Planet conv={at.conv} size={16} variant="menu" satellites={false} />
            <span className="oc-menu-ht">{title ?? t('Conversation')}</span>
          </div>
          <div className="oc-menu-sep" />
        </>
      )}
      {items.map((r, i) => (
        <span key={r.id}>
          {r.id === 'reset' && at.conv && <div className="oc-menu-sep" />}
          <button type="button" role="menuitem" tabIndex={-1} data-drawer-item={r.id}
            className={`oc-menu-row${hot === i ? ' hot' : ''}${r.detail ? ' two' : ''}`}
            onMouseEnter={() => setHot(i)} onMouseLeave={() => setHot(h => (h === i ? -1 : h))}
            onClick={() => onPick(r.id, at.conv)}>
            <span className="oc-menu-l">{t(r.label)}{r.detail && <span className="oc-menu-d">{t(r.detail)}</span>}</span>
            {r.hint && <span className="oc-menu-k">{r.hint}</span>}
          </button>
        </span>
      ))}
    </div>
  );
}
