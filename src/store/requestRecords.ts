import type { Conversation, PendingRequests, TranscriptItem } from './types';

export type RequestRecord = TranscriptItem & {
  kind: 'note';
  meta: { variant: 'request'; requestKind: 'approval' | 'question'; detail?: string; result?: string };
};

export function isRequestRecord(item: TranscriptItem): item is RequestRecord {
  return item.kind === 'note' && item.meta?.variant === 'request';
}

export function pendingRequestRecords(c: Pick<Conversation, 'items' | 'pending'> | undefined): RequestRecord[] {
  if (!c?.pending) return [];
  const ids = new Set(c.items.filter(isRequestRecord).map(row => row.id));
  return requestRecords(c.pending, c.items.at(-1)?.turnId ?? 'request').filter(row => !ids.has(row.id));
}

export function requestRecords(pending: PendingRequests, turnId: string): RequestRecord[] {
  const records: RequestRecord[] = [];
  for (const { approval, question } of pending.queue?.requests ?? [pending]) {
    if (approval) records.push({
      id: `request:approval:${approval.id}`, kind: 'note', turnId, text: approval.command || approval.title,
      meta: { variant: 'request', requestKind: 'approval', detail: approval.command ? approval.reason : undefined },
    });
    if (question) records.push({
      id: `request:question:${question.id}`, kind: 'note', turnId, text: question.prompt,
      meta: { variant: 'request', requestKind: 'question' },
    });
  }
  return records;
}

export function recordRequestResult(c: Conversation, kind: RequestRecord['meta']['requestKind'], result: string): TranscriptItem[] {
  const record = pendingRequestRecords(c).find(r => r.meta.requestKind === kind);
  if (!record) return c.items;
  record.meta.result = result;
  return [...c.items, record];
}

/** Brief and Peek keep the previous answer in view when the same turn asks a follow-up. */
export function recentRequestRecords(c: Conversation | undefined): RequestRecord[] {
  if (!c) return [];
  const last = c.items.findLast(item => (isRequestRecord(item) && !!item.meta.result) || (item.kind === 'user' && !item.meta?.requestEcho));
  return [...c.items.filter((item): item is RequestRecord => isRequestRecord(item) && (item === last || !item.meta.result)),
    ...pendingRequestRecords(c)];
}
