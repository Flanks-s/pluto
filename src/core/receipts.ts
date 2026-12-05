import { CoreRequestError } from './client.ts';
import type { CoreFailure, CoreTurn } from './wire.ts';

const rejected = new Set<number | string>([-32600, -32601, -32602, -32010, 400, 409]);

export type CoreReceipt =
  | { state: 'sending'; requestSent: null }
  | { state: 'accepted'; requestSent: true; turnId: string; via: 'reply' | 'history' | 'event' }
  | { state: 'refused' | 'unknown'; requestSent: boolean | null; message: string };

export function failedReceipt(error: unknown): Extract<CoreReceipt, { message: string }> {
  const detail: CoreFailure = error instanceof CoreRequestError ? error.detail :
    { message: error instanceof Error ? error.message : String(error) };
  return {
    state: detail.requestSent === false || rejected.has(detail.code ?? '') ? 'refused' : 'unknown',
    requestSent: typeof detail.requestSent === 'boolean' ? detail.requestSent : null, message: detail.message,
  };
}

export function acceptedTurn(response: { turn?: CoreTurn; turnId?: string } | null | undefined, expected?: string) {
  const id = response?.turn?.id ?? response?.turnId;
  if (typeof id !== 'string' || !id || (expected !== undefined && id !== expected)) return undefined;
  return { ...response?.turn, id, status: response?.turn?.status ?? 'inProgress' };
}
