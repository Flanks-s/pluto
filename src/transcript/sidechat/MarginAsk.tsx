// Sidechat02: a margin offer opens into a capsule. Its first answer stays at the quote until Open takes it to the pane.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { oc, useOC } from '../../store';
import { useT } from '../../i18n';
import type { ConvId } from '../../store/types';
import { setAsking } from './anchors';
import { liftMarginGlass } from './marginFlight';

export interface AskState {
  itemId: string;
  quote: string;
  range: Range;
  x: number;
  y: number;
  below: boolean;
}

const W = 340;

export function placeAsk(sel: DOMRect, column: DOMRect): { x: number; y: number; below: boolean } {
  const vw = window.innerWidth;
  const width = Math.min(W, vw - 16);
  const edge = column.right + 7;
  const beside = edge + width - 17 <= vw - 8;
  const x = beside ? edge - 17 : Math.max(8, Math.min(sel.left, vw - width - 8));
  const y = beside ? sel.top + sel.height / 2 - 17 : sel.bottom + 8;
  return { x: Math.round(x), y: Math.round(y), below: !beside };
}

export function MarginAsk({ parent, ask, onClose }: { parent: ConvId; ask: AskState; onClose: () => void }) {
  const tx = useT();
  const [expanded, setExpanded] = useState(false);
  const [choice, setChoice] = useState<ConvId | null>(null);
  const [text, setText] = useState('');
  const [side, setSide] = useState<ConvId | null>(null);
  const c = useOC(s => side ? s.conversations[side] : undefined);
  const parentColor = useOC(s => s.conversations[parent]?.color);
  const target = useOC(s => choice ? s.conversations[choice] : undefined);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const glass = useRef<HTMLDivElement>(null);
  const host = document.getElementById('oc-overlays');

  useEffect(() => {
    setAsking(ask.range);
    return () => setAsking(null);
  }, [ask.range]);

  useLayoutEffect(() => {
    if (!expanded) return;
    const field = choice ? root.current?.querySelector<HTMLElement>('.oc-ask-choice button') : input.current;
    field?.focus({ preventScroll: true });
  }, [expanded, choice]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [onClose]);

  const answer = c?.items.findLast(i => i.kind === 'assistant');
  const question = c?.items.findLast(i => i.kind === 'user');
  const running = c?.run === 'running';
  const submit = () => {
    const q = text.trim();
    const s = oc();
    if (!q) {
      if (side && running) s.stopRun(side);
      return;
    }
    if (side) s.send(side, q);
    else {
      const id = s.newSidechat(parent, { question: q, anchor: { itemId: ask.itemId, quote: ask.quote }, startFolded: true });
      if (!id) return;
      setSide(id);
    }
    window.getSelection()?.removeAllRanges();
    setText('');
  };
  const open = () => {
    if (side) {
      if (glass.current) liftMarginGlass(side, glass.current);
      oc().openSidechat(parent, side);
    }
    onClose();
  };
  const anchor = { itemId: ask.itemId, quote: ask.quote };
  const offer = () => {
    if (expanded) { input.current?.focus(); return; }
    setChoice(oc().sidechatOpen[parent] ?? null);
    setExpanded(true);
  };
  const choose = (sideId?: ConvId) => {
    if (sideId) oc().quoteInSidechat(sideId, anchor);
    else oc().newSidechat(parent, { anchor });
    window.getSelection()?.removeAllRanges();
    onClose();
  };

  if (!host) return null;
  const shiftUp = side ? 236 : 34;
  const top = Math.max(8, Math.min(ask.y, window.innerHeight - shiftUp - 8));
  return createPortal(
    <div ref={root} className={`oc-ask-root${ask.below ? ' below' : ''}`}
      style={{ left: ask.x, top, width: Math.min(W, window.innerWidth - 16), '--oc-sc-color': c?.color ?? parentColor } as CSSProperties}
      onKeyDown={e => {
        if (e.key !== 'Escape') return;
        e.preventDefault(); e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        onClose();
      }}>
      <div ref={glass} className={`oc-ask${expanded ? ' expanded' : ''}${target ? ' choosing' : ''}`}
        role="dialog" aria-label={tx('Ask a sidechat about the selected words')}>
        <button className="oc-ask-ball" type="button" tabIndex={expanded ? -1 : 0} aria-label={tx('Ask in sidechat')}
          title={tx('Ask in sidechat')} onClick={offer}>
          {expanded ? <span className="oc-sc-moon-ball" /> : <span aria-hidden>+</span>}
        </button>
        {expanded && (target ? (
          <div className="oc-ask-choice">
            <button type="button" onClick={() => choose(target.id)} style={{ color: target.color }} title={target.title}>
              <span className="oc-ask-choice-dot" aria-hidden /><span className="oc-ask-choice-title">{target.title}</span>
            </button>
            <button type="button" onClick={() => choose()}>{tx('sidechat|New')}</button>
          </div>
        ) : <>
          <span className="oc-ask-chip" title={ask.quote}>{ask.quote}</span>
          <input ref={input} className="oc-ask-input" value={text} aria-label={tx('Sidechat question')}
            placeholder={side ? tx('Ask a follow-up…') : tx('Ask in sidechat…')}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim()) submit(); }
            }} />
          {(text.trim() || running) && <button type="button" className="oc-ask-send"
            aria-label={text.trim() ? tx('Send question') : tx('Stop sidechat')} onClick={submit}>
            {text.trim()
              ? <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8 13V3M3.8 7.2 8 3l4.2 4.2" /></svg>
              : <span className="oc-sc-stop" aria-hidden />}
          </button>}
        </>)}
      </div>
      {side && c && (
        <div className="oc-ask-preview">
          <div className="oc-ask-exchange">
            <div className="oc-ask-question">{question?.text}</div>
            <div className="oc-ask-answer">{answer?.text || (running ? tx('Thinking…') : '')}</div>
          </div>
          <div className="oc-ask-actions">
            <button type="button" className="oc-ask-open" onClick={open}>{tx('Open')}</button>
            {answer && !running && (answer.meta?.sentToMain
              ? <span className="oc-sc-sent">{tx('Sent')}</span>
              : <button type="button" className="oc-sc-tomain" onClick={() => oc().sendSidechatToMain(side)}>{tx('Send to main')}</button>)}
          </div>
        </div>
      )}
    </div>,
    host,
  );
}
