import { useEffect, useState } from 'react';
import { CoreClient, type CoreConnection } from '../core/client';
import { readScheduledJobs, type ScheduledJob } from '../core/scheduler';
import { mockCodexHome, mockScheduledJobs } from '../mock/scheduledJobs';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const outcomes: Readonly<Record<string, string>> = {
  completed: 'Completed', failed: 'Failed', interrupted: 'Interrupted', inProgress: 'Running',
  preparingThread: 'Preparing thread', submitting: 'Submitting', submissionFailed: 'Submission failed',
  submissionUnknown: 'Submission unknown', submissionUnconfirmed: 'Submission unconfirmed', notSubmitted: 'Not submitted',
};

function JobTime({ value }: { value: string | number }) {
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isFinite(date.getTime()) ? <time dateTime={date.toISOString()}>{dateTime.format(date)}</time> : String(value);
}

function intervalLabel(seconds: number) {
  const [divisor, unit] = (seconds % 3600 === 0 ? [3600, 'hour'] : seconds % 60 === 0 ? [60, 'minute'] : [1, 'second']) as [number, string];
  const value = seconds / divisor;
  return `Every ${value} ${unit}${value === 1 ? '' : 's'}`;
}

function Schedule({ job }: { job: ScheduledJob }) {
  if (job.rule) return <>{job.rule}{job.timezone && <><br />{job.timezone}</>}{job.start && <><br />Starts {job.start}</>}</>;
  if (job.interval && job.interval > 0) return intervalLabel(job.interval);
  return job.at == null ? 'Once' : <>Once · <JobTime value={job.at} /></>;
}

function JobRows({ jobs, sessions }: { jobs: ScheduledJob[]; sessions?: CoreConnection['sessions'] }) {
  if (!jobs.length) return <p className="ocd-jobs-state">No scheduled jobs.</p>;
  return <ul className="ocd-jobs-list">
    {jobs.map(job => {
      const { lastRun } = job;
      const project = (job.threadId && sessions?.find(session => session.id === job.threadId)?.cwd) || job.project;
      return <li className="ocd-job" key={job.id}>
        <div className="ocd-job-name">{job.name}</div>
        <dl>
          <div><dt>Schedule</dt><dd><Schedule job={job} /></dd></div>
          <div><dt>Next run</dt><dd>{!job.enabled ? 'Not scheduled' : job.nextRun == null ? 'Not reported' : <JobTime value={job.nextRun} />}</dd></div>
          <div><dt>Last result</dt><dd>{lastRun ? <>
            {outcomes[lastRun.status] ?? lastRun.status}{lastRun.time != null && <><br /><JobTime value={lastRun.time} /></>}
          </> : 'Never run'}</dd></div>
          <div><dt>Thread</dt><dd>{job.threadId || 'New thread'}</dd></div>
          <div><dt>Project</dt><dd>{project || 'Not reported'}</dd></div>
        </dl>
      </li>;
    })}
  </ul>;
}

function LiveJobs({ connection }: { connection: CoreConnection }) {
  const [result, setResult] = useState<ScheduledJob[] | 'error'>();
  const revision = connection.schedulerEventId;
  useEffect(() => {
    const bridge = window.ocCore;
    if (!bridge) { setResult('error'); return; }
    let current = true;
    readScheduledJobs(new CoreClient(bridge)).then(jobs => {
      if (current) setResult(jobs);
    }, () => { if (current) setResult('error'); });
    return () => { current = false; };
  }, [revision]);

  if (!result || result === 'error') return <p className="ocd-jobs-state" role="status">
    {result === 'error' ? 'Could not load scheduled jobs.' : 'Loading scheduled jobs…'}
  </p>;
  return <JobRows jobs={result} sessions={connection.sessions} />;
}

export function ScheduledJobs({ connection }: { connection?: CoreConnection }) {
  const [open, setOpen] = useState(false);
  const connected = connection?.status === 'connected';
  const home = connection ? (connected ? connection.info?.codexHome ?? 'Not reported by Core' : 'Waiting for Core') : mockCodexHome;
  const emptyMock = new URLSearchParams(location.search).get('scenario') === 'scheduled-jobs-empty';
  return <details className="ocd-jobs" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Scheduled jobs</summary>
    {open && <>
      <dl className="ocd-jobs-home">
        <dt>{connection ? 'Effective CODEX_HOME' : 'Sample CODEX_HOME'}</dt>
        <dd><code>{home}</code></dd>
      </dl>
      {connection ? (connected ? <LiveJobs key={connection.health?.instanceId} connection={connection} /> :
        <p className="ocd-jobs-state" role="status">Connect to Core to view scheduled jobs.</p>) :
        <JobRows jobs={emptyMock ? [] : mockScheduledJobs} />}
    </>}
  </details>;
}
