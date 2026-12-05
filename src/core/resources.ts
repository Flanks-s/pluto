import { array, num, record, str } from './normalize.ts';
import type { CoreClient } from './client';

export interface CoreArtifact {
  id: string;
  name: string;
  mimeType?: string;
  bytes?: number;
  annotations?: string[];
}

/** A scheduler job, a run or a notification of this chat (Core's /scheduler/jobs, /scheduler/runs, /notifications).
 *  `name` and `detail` are Core's own words (a job's name, a notification's title and message); the rest is said by
 *  the interface in its language (customize/OrbDetail.tsx CoreBackground): the kind when Core gives no name, Paused
 *  for a disabled job, a run's `status` (Core's enum, Runtime/Core adapters/scheduler/adapter.py). */
export interface CoreBackgroundRow {
  id: string;
  kind: 'Job' | 'Run' | 'Notification';
  name?: string;
  detail?: string;
  paused?: boolean;
  status?: string;
}
export interface CoreResources { artifacts?: CoreArtifact[]; background?: CoreBackgroundRow[] }

export interface CoreQuote { id: string; source: string; summary: string; anchorTurnId?: string; order: number }

export async function coreQuotes(client: CoreClient, threadId: string) {
  const quotes = new Map<string, CoreQuote>();
  let cursor: string | undefined;
  do {
    const page = record(await client.rpc('thread/attachment/list', { threadId, cursor, limit: 50 }));
    for (const row of array(page.data).map(record)) {
      const id = str(row.identityKey);
      const p = record(row.payload);
      const source = str(p.source);
      const summary = str(p.summary);
      const order = num(p.order);
      if (row.attachmentType !== 'organicSidechatQuote' || !id || source == null || summary == null || order == null) continue;
      quotes.set(id, { id, source, summary, order, anchorTurnId: str(p.anchorTurnId) });
    }
    const next = str(page.nextCursor);
    if (!next || next === cursor) break;
    cursor = next;
  } while (cursor);
  return [...quotes.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export async function coreArtifacts(client: CoreClient, threadId: string): Promise<CoreArtifact[]> {
  const artifacts = await client.get('/preview/artifacts', new URLSearchParams({ threadId }));
  return artifacts.flatMap(a => {
    const id = str(a.id), name = str(a.name);
    return a.threadId === threadId && id && name ? [{ id, name, mimeType: str(a.mimeType), bytes: num(a.bytes) }] : [];
  });
}

export async function coreBackground(client: CoreClient, threadId: string): Promise<CoreBackgroundRow[]> {
  const [jobs, runs, notifications] = await Promise.all([
    client.get('/scheduler/jobs'), client.get('/scheduler/runs'), client.get('/notifications'),
  ]);
  const scopedJobs = jobs.filter(j => j.threadId === threadId);
  const scopedRuns = runs.filter(r => r.threadId === threadId || scopedJobs.some(j => j.id === r.jobId));
  const scopedNotifications = notifications.filter(n => n.threadId === threadId || scopedJobs.some(j => j.id === n.jobId));
  const row = (kind: CoreBackgroundRow['kind'], value: Record<string, unknown>, name: unknown,
    more: Partial<CoreBackgroundRow> = {}): CoreBackgroundRow[] => str(value.id)
    ? [{ id: `${kind}:${value.id}`, kind, name: str(name), ...more }] : [];
  return [
    ...scopedJobs.flatMap(j => row('Job', j, j.name, { paused: j.enabled === false || undefined })),
    ...scopedRuns.flatMap(r => row('Run', r, scopedJobs.find(j => j.id === r.jobId)?.name, { status: str(r.status) })),
    ...scopedNotifications.flatMap(n => row('Notification', n, n.title, { detail: str(n.message) })),
  ];
}
