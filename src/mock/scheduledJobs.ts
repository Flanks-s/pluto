import type { ScheduledJob } from '../core/scheduler';

export const mockCodexHome = '/Users/demo/.codex';

export const mockScheduledJobs: ScheduledJob[] = [
  {
    id: 'project-digest', name: 'Morning project digest', interval: 86400, enabled: true,
    nextRun: Date.UTC(2026, 10, 30, 1) / 1000,
    lastRun: { status: 'completed', time: Date.UTC(2026, 10, 29, 1, 2) / 1000 },
    threadId: 'digest-thread', project: '/Users/demo/Projects/Atlas',
  },
  {
    id: 'release-checklist', name: 'Release checklist', at: '2026-12-01T10:00:00Z', enabled: true,
    nextRun: Date.UTC(2026, 11, 1, 10) / 1000, project: '/Users/demo/Projects/Orbit',
  },
];
