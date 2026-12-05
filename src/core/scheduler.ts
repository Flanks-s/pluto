import type { CoreClient } from './client';
import { num, record, str } from './normalize';

export interface ScheduledJob {
  id: string;
  name: string;
  at?: string | number;
  interval?: number;
  rule?: string;
  start?: string;
  timezone?: string;
  enabled: boolean;
  nextRun?: number;
  lastRun?: { status: string; time?: number };
  threadId?: string;
  project?: string;
}

export async function readScheduledJobs(client: CoreClient): Promise<ScheduledJob[]> {
  const jobs = await client.get('/scheduler/jobs');
  if (!jobs.length) return [];
  const runs = await client.get('/scheduler/runs');
  const latest = new Map<string, (typeof runs)[number]>();
  const runsById = new Map<string, (typeof runs)[number]>();
  for (const run of runs) {
    const job = str(run.jobId), id = str(run.id);
    if (!job) continue;
    if (id) runsById.set(id, run);
    if (!latest.has(job) || (num(run.startedAt) ?? -Infinity) >= (num(latest.get(job)?.startedAt) ?? -Infinity)) {
      latest.set(job, run);
    }
  }
  return jobs.flatMap(job => {
    const id = str(job.id);
    if (!id) return [];
    const run = runsById.get(str(job.lastRunId) ?? '');
    const last = run?.jobId === id ? run : latest.get(id);
    const status = str(last?.status);
    return [{
      id, name: str(job.name) || id,
      at: str(job.at) ?? num(job.at), interval: num(job.everySeconds),
      rule: str(job.rrule), start: str(job.dtstart), timezone: str(job.timezone),
      enabled: job.enabled !== false, nextRun: num(job.nextRun),
      lastRun: status ? { status, time: num(last?.completedAt) ?? num(last?.startedAt) } : undefined,
      threadId: str(job.threadId), project: str(record(job.threadParams).cwd),
    }];
  });
}
