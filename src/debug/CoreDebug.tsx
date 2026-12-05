import type { CoreConnection } from '../core/client';
import { useOC } from '../store';

export function CoreDebug({ connection }: { connection: CoreConnection }) {
  const caps = useOC(s => s.coreCapabilities);
  const { status, info, health, sessions, lastEventId, error } = connection;
  const rows = [
    ['Status', status], ['Access', info && (info.readOnly ? 'Read only' : info.writeMode === 'allowlist' ? 'Test threads' : 'Read and write')],
    ['Process', info && (info.owned ? (health ? 'Owned' : 'Local launch') : 'Attached')],
    ['PID', health?.pid], ['Port', info?.port], ['Version', health?.version],
    ['Sessions', sessions?.length], ['Last event ID', lastEventId],
  ];
  return (
    <section aria-label="Live Core" data-core-status={status}>
      <div className="ocd-sec">Live Core</div>
      <dl className="ocd-core-info">
        {rows.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>
        ))}
      </dl>
      {info?.readOnly && <div className="ocd-log">Read-only mode. Approvals and questions wait for a response in a write-enabled client.</div>}
      <div className="ocd-log">{pendingCount(connection)} pending</div>
      <ul>
        {['sidechat', 'browser', 'voice', 'captureScreen', 'captureHotkey'].map(key => (
          <li key={key}>{key} · {caps?.features[key]?.available ? 'Unavailable in WebUI' :
            caps?.features[key]?.reason ?? 'Availability unknown'}</li>
        ))}
      </ul>
      {error && <div className="ocd-log">{error}</div>}
      {sessions && <details className="ocd-core-sessions">
        <summary>Raw sessions</summary>
        <pre>{JSON.stringify(sessions, null, 2)}</pre>
      </details>}
    </section>
  );
}

function pendingCount(connection: CoreConnection) { return connection.pendingApprovals?.length ?? 0; }
