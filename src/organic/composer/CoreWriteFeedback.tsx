import { oc, useOC } from '../../store';
import type { ConvId } from '../../store/types';
import { tr, useT } from '../../i18n';

export function CoreWriteFeedback({ id }: { id: ConvId }) {
  const t = useT();
  const state = useOC(s => s.coreWrites[id]);
  const connected = useOC(s => s.core?.status === 'connected');
  const draft = useOC(s => s.newChatDraft === id);
  const queued = useOC(s => s.conversations[id]?.queued.length ?? 0);
  if (!state) return null;
  const { receipt, stopping, checking, error, renaming } = state;
  // `error` and a refusal's message come from Core's write path as English; tr() shows a known one in the language
  // shown and leaves any other as it came.
  const text = stopping ? (stopping.unknown ? t('Stop outcome unknown. Waiting for Core.') : t('Stopping…'))
    : (error != null ? tr(error) : undefined) ?? (renaming ? t('Renaming…') : receipt?.state === 'sending' ? t('Sending…')
      : receipt?.state === 'unknown' ? (draft ? t('Send outcome unknown. Check the conversation list.')
        : t('Send outcome unknown. Check history for the message.'))
      : receipt?.state === 'refused' ? tr(receipt.message) : undefined);
  if (!text) return null;
  return <div className="oc-core-write-feedback" role="status" data-core-receipt={receipt?.state}
    data-request-sent={receipt ? String(receipt.requestSent) : undefined} data-core-stopping={stopping ? 'true' : undefined}>
    <span>{text}</span>
    {error && receipt?.state === 'refused' && queued > 0 &&
      <button type="button" disabled={!connected} onClick={() => oc().coreActions?.retryQueued(id)}>{t('Retry queue')}</button>}
    {receipt?.state === 'unknown' && !draft &&
      <button type="button" disabled={!connected || checking} onClick={() => oc().coreActions?.reconcile(id)}>
        {checking ? t('Checking…') : t('Check history')}
      </button>}
  </div>;
}
