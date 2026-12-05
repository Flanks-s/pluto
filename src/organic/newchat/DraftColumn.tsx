import { useLayoutEffect, useRef } from 'react';
import { useOC } from '../../store';
import type { ConvId } from '../../store/types';
import { closeNewChatAndFocus } from '../../normie/newChat';
import { Icon } from '../../normie/bits';
import { isMac } from '../../shell/keys';
import { bindColumn } from '../layout/columnMotion';
import { DOCK_RISE_PX } from '../layout/dockRise';
import { useGeometry } from '../layout/useGeometry';
import { SeedOrb } from './SeedOrb';
import { useT } from '../../i18n';
import './newchat.css';

export function DraftColumnLayer() {
  const draft = useOC(s => s.newChatDraft);
  return <>
    <div hidden data-new-chat-flight-seed><SeedOrb size={56} /></div>
    {draft && <DraftFooter key={draft} id={draft} />}
  </>;
}

function DraftFooter({ id }: { id: ConvId }) {
  const t = useT();
  const project = useOC(s => s.conversations[id]?.project);
  const { dockRailTop } = useGeometry();
  const footer = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  // macOS DraftContextRow: flat labels and a 22 px close button at the foot of the live column.
  useLayoutEffect(() => bindColumn(id, 'draft-footer', g => {
    if (!footer.current || !row.current || !close.current) return;
    const { x, y, w, h } = g.frame;
    // Reserve the final lifted rail before its spring starts, including the rise when the editor takes focus.
    const bottom = Math.min(y + h, dockRailTop === undefined ? Infinity : dockRailTop - DOCK_RISE_PX);
    footer.current.style.visibility = g.leaving ? 'hidden' : '';
    row.current.style.transform = `translate(${x + 20}px,${bottom - 28}px)`;
    row.current.style.width = `${Math.max(0, w - 66)}px`;
    close.current.style.transform = `translate(${x + w - 42}px,${bottom - 28}px)`;
  }), [id, dockRailTop]);

  return (
    <div ref={footer} className="oc-draft" data-draft={id} data-draft-above-rail={dockRailTop !== undefined || undefined}>
      <div className="oc-draft-row" ref={row} role="group" aria-label={t('New Chat context')}>
        <span className="oc-draft-chip">
          {project ? Icon.folder : (
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" aria-hidden>
              <path d="M2 3h12v8H7l-3 2.5V11H2z" />
            </svg>
          )}
          <span>{project ?? t('No Project')}</span>
        </span>
        <span className="oc-draft-chip">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" aria-hidden>
            <rect x="2.5" y="3" width="11" height="8" rx="1" /><path d="M1 13h14" />
          </svg>
          <span>{isMac ? t('This Mac') : t('This PC')}</span>
        </span>
      </div>
      <button type="button" className="oc-draft-close oc-no-drag" ref={close} aria-label={t('Close New Chat')}
        title={t('Close New Chat (Esc)')} onClick={closeNewChatAndFocus}>
        <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
          <path d="M1.5 1.5l8 8M9.5 1.5l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
