// Normie composer (board .pg-comp, official Codex layout): draft on top, controls row below.
// Enter sends, Shift+Enter inserts a newline (ARCHITECTURE rule 10; M16 was macOS Normie not sending on Enter).
// The draft lives in the store per conversation (setDraft / send), so it survives mode switches.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useOC } from '../store';
import type { ConvId } from '../store/types';
import { measureText } from '../organic/columns/measure';
import { openModelPicker } from '../organic/composer/ModelPicker';
import { PermissionPicker } from '../organic/composer/PermissionPicker';
import { ModelChip, modelChipWidths } from '../organic/composer/ModelChip';
import { permissionLabel, usePermissionMode } from '../organic/composer/permissions';
import { undoSwitch, useModelMarks, useModelUndo } from '../organic/composer/pickerStore';
import { effortText } from '../organic/composer/models';
import { Countdown } from '../organic/ll/LLIsland';
import { Icon } from './bits';
import { N } from './layout';
import { keys } from '../shell/keys';
import { blockedSend, blockedStop, readOnlyThread } from '../core/controls';
import { CoreWriteFeedback } from '../organic/composer/CoreWriteFeedback';
import { isSendKey } from '../settings/sendKey';
import { useShallow } from 'zustand/react/shallow';
import { useT } from '../i18n';

const TA_MIN = 58; // board: textarea 58 px = three 19 px lines; here 20 px lines (Segoe UI) with 9 px to spare
const CHROME = 62; // .nm-comp padding 14 top + 8 gap + 28 controls row + 12 bottom (board empty composer: 120)

export function Composer({ conv, x, w, bottom, onHeight }: {
  conv: ConvId; x: number; w: number; bottom: number; onHeight: (h: number) => void;
}) {
  const t = useT();
  const live = useOC(s => s.source === 'live-core');
  const readOnly = useOC(s => readOnlyThread(s, conv));
  const sendDisabled = useOC(s => blockedSend(s, conv));
  const stopDisabled = useOC(s => blockedStop(s, conv));
  const coreActions = useOC(s => s.coreActions);
  // S0102-10 (W6-17): the facts read below, not the chat (a new object on every streamed token).
  const c = useOC(useShallow(s => {
    const x = s.conversations[conv];
    return x ? { draft: x.draft, model: x.model, contextKnown: x.contextKnown, contextUsed: x.contextUsed, run: x.run, queued: x.queued } : undefined;
  }));
  const setDraft = useOC(s => s.setDraft);
  const send = useOC(s => s.send);
  const stopRun = useOC(s => s.stopRun);
  const ta = useRef<HTMLTextAreaElement>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const [attach, setAttach] = useState<string | null>(null);
  const draft = c?.draft ?? '';
  const pickerOpen = useOC(s => s.overlay.kind === 'modelPicker' && s.overlay.conv === conv);
  const marks = useModelMarks(conv);
  // S3002-04 W5-17: Normie has no action button, so a switch confirmed here offers its 8 s Undo by the composer.
  const undo = useModelUndo(s => (s.undo?.conv === conv ? s.undo : null));
  // Translated by permissionLabel itself (the language of this render: useT above re-renders on a change).
  const permission = permissionLabel(usePermissionMode(conv), !live, true);
  const compactAccess = w < 420;
  const permissionWidth = compactAccess || !permission ? 26 : 49 + measureText(permission, '600 11.5px');
  const chip = c && modelChipWidths(c.model, marks.speed, marks.daybreak, false, marks.changed);
  // Reserve the wider chip state so hover never wraps the row. Include the optional file and context controls.
  const rowChrome = 24 + 28 + 32 + 16; // padding, Attach, Send (including margin), and four gaps
  const fileWidth = attach ? measureText(attach, '400 12px') + 56 : 0; // icons, gaps, and padding
  const contextWidth = c?.contextKnown === false ? 0 : 26;
  const twoRows = w < rowChrome + permissionWidth + fileWidth + contextWidth + (chip ? Math.max(chip.rest, chip.hover) : 0);
  const chrome = CHROME + (twoRows ? 32 : 0);

  // L1's model picker (one picker for both modes, store overlay 'modelPicker', portal into the App's #oc-overlays).
  // It opens above its anchor; the anchor is a zero-height mark on the composer's top edge over the label, so the
  // menu sits above the composer and never covers the draft. When it closes, the caret comes back here.
  const openPicker = (e: MouseEvent<HTMLButtonElement>) => {
    const a = anchor.current, wrap = a?.parentElement;
    if (!a || !wrap) return;
    const l = e.currentTarget.getBoundingClientRect(), w = wrap.getBoundingClientRect();
    a.style.left = `${l.left - w.left}px`;
    a.style.width = `${l.width}px`;
    openModelPicker(conv, a);
  };
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !pickerOpen) ta.current?.focus({ preventScroll: true });
    wasOpen.current = pickerOpen;
  }, [pickerOpen]);

  // Grow with the text up to compMaxH, then scroll inside. Height is reported so the transcript ends above us.
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = '0px';
    const h = Math.max(TA_MIN, Math.min(N.compMaxH - chrome, el.scrollHeight));
    el.style.height = `${h}px`;
    onHeight(h + chrome);
  }, [draft, w, chrome, onHeight]);

  // A new conversation gets the caret, like Codex.
  useLayoutEffect(() => { ta.current?.focus({ preventScroll: true }); }, [conv]);

  const followUp = useOC(s => s.settings.followUp);
  if (!c) return null;
  const running = c.run === 'running' || (live && c.run === 'waiting');
  const canSend = !sendDisabled && draft.trim().length > 0;
  const doSend = (trusted: boolean) => {
    if (!canSend) return;
    if (live) { if (trusted) coreActions?.send(conv, draft); }
    else send(conv, draft);
    setAttach(null);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isSendKey(e.nativeEvent) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      doSend(e.isTrusted && !e.repeat);
    }
  };
  const pct = Math.round(c.contextUsed * 100);
  const dash = `${(c.contextUsed * 100).toFixed(1)} 100`;

  return (
    <div className="nm-comp-wrap" data-normie-composer data-conv={conv} style={{ left: x, width: w, bottom }}>
      <span ref={anchor} className="nm-picker-anchor" aria-hidden />
      {c.queued.length > 0 && (
        <div className="nm-queued" aria-live="polite">{t('{n} queued', { n: c.queued.length })}</div>
      )}
      {undo && (
        <div className="nm-undo" role="status">
          <span className="nm-undo-t">{t('Model → {model}', {
            model: `${undo.next.name}${undo.next.effort ? ` ${effortText(undo.next.effort)}` : ''}` })}</span>
          <button type="button" className="nm-undo-b" data-island-action="undo" onMouseDown={e => e.preventDefault()}
            onClick={() => undoSwitch(undo.n)}>{t('Undo')} <Countdown until={undo.until} /></button>
        </div>
      )}
      <div className="nm-comp">
        <textarea ref={ta} className="nm-comp-ta" rows={1} value={draft}
          readOnly={readOnly} placeholder={readOnly ? t('Read-only mode') : running
            ? (live ? followUp === 'queue' ? t('Queue a message') : t('Steer a message')
              : t('Steer or queue a message'))
            : t('Message Codex')}
          aria-label={readOnly ? t('Read-only mode') : t('Message draft. Enter sends, Shift+Enter starts a new line.')}
          onChange={e => setDraft(conv, e.target.value)} onKeyDown={onKey} />
        <div className={`nm-comp-row${twoRows ? ' two-rows' : ''}`}>
          {/* settings/shortcuts.ts Attach Files finds this button by its label in either language (tr('Attach')). */}
          <button type="button" className="nm-round" aria-label={t('Attach')} title={t('Attach')} disabled={live}
            onClick={() => setAttach(a => (a ? null : 'screenshot.png'))}>{Icon.plus}</button>
          <PermissionPicker id={conv} surface="normie" compact={compactAccess || twoRows} />
          {attach && (
            <span className="nm-attach">{Icon.file}<span className="nm-attach-name">{attach}</span>
              <button type="button" className="nm-attach-x" aria-label={t('Remove attachment')}
                onClick={() => setAttach(null)}>{Icon.close}</button>
            </span>
          )}
          <span className="nm-fill" />
          <ModelChip id={conv} model={c.model} marks={marks} surface="normie" open={pickerOpen} compact={twoRows}
            onMouseDown={e => e.preventDefault()} onClick={openPicker} />
          {c.contextKnown !== false && <span className={`nm-ring${c.contextUsed > 0.8 ? ' warn' : ''}`} role="img"
            aria-label={t('Context {pct}% used', { pct })} title={t('Context {pct}% used', { pct })}>
            <svg viewBox="0 0 36 36" aria-hidden><circle className="nm-ring-bg" cx="18" cy="18" r="15.9155" /><circle className="nm-ring-fg" cx="18" cy="18" r="15.9155" style={{ strokeDasharray: dash }} /></svg>
          </span>}
          {running && !canSend ? (
            // Board cmp.isStop: running with an empty draft, the action is Stop (Ctrl+. does the same).
            <button type="button" className="nm-send stop" disabled={stopDisabled} aria-label={t('Stop')}
              title={t('Stop ({key})', { key: keys('Ctrl+.', '⌘.') })}
              onClick={e => {
                if (!live) stopRun(conv);
                else if (e.isTrusted) coreActions?.stop(conv);
              }}>{Icon.stop}</button>
          ) : (
            <button type="button" className="nm-send"
              aria-label={running ? (live ? t('Steer') : t('Queue message')) : t('Send')}
              title={running ? (live ? t('Steer (Enter)') : t('Queue (Enter)')) : t('Send (Enter)')}
              disabled={!canSend} onClick={e => doSend(e.isTrusted)}>
              {Icon.send}
            </button>
          )}
        </div>
      </div>
      <CoreWriteFeedback id={conv} />
    </div>
  );
}
