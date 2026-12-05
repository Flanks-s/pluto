import type { OCState } from '../store';
import type { ConvId } from '../store/types';

export const liveReadOnly = (s: OCState) => s.source === 'live-core' && s.core?.info?.readOnly !== false;

export function readOnlyThread(s: OCState, id: ConvId) {
  if (s.source === 'mock') return false;
  return liveReadOnly(s) || s.conversations[id]?.archived === true ||
    (s.core?.info?.writeMode === 'allowlist' && s.newChatDraft !== id && !s.coreCreated.includes(id));
}

export function blockedSend(s: OCState, id: ConvId) {
  if (s.source === 'mock') return false;
  const write = s.coreWrites[id];
  return readOnlyThread(s, id) || s.core?.status !== 'connected' || !!(write?.stopping ||
    s.conversations[id]?.pending || write?.receipt?.state === 'sending' || write?.receipt?.state === 'unknown' ||
    (s.newChatDraft !== id && !s.coreHistory[id]?.ready));
}

export function blockedStop(s: OCState, id: ConvId) {
  return s.source === 'live-core' && (readOnlyThread(s, id) || s.core?.status !== 'connected' || !!s.coreWrites[id]?.stopping);
}
