// S0402-08 (first run, sprint 26120402): what the main window says while the live Core is not ready. The user 12-04:
// when the Codex / ChatGPT app is missing, the user is not signed in, or the Core won't start, one clear sentence says
// what to do; never a white screen, never an endless spinner.
//
// The reasons are LANES contract 4: lane core reports them through window.ocCore (status() / onStatus() / retry(),
// live mode only: --live-core or packaged). Without that bridge (an older main) the window derives what it can from
// the connection: not connected yet = starting. Either way "starting" for longer than START_TIMEOUT_MS shows as
// core-failed (Core times out its own start too; this is the renderer's backstop), and a later change takes it away.
import { create } from 'zustand';
import { useOC, type OCState } from '../store';
import { register } from '../debug/api';

// Mirror of src/core/wire.ts CoreStatusReason / CoreStatus (lane core 2a82792e); the director replaces these with an
// import at integration.
export type CoreStatusReason =
  'ok' | 'codex-missing' | 'not-signed-in' | 'core-failed' | 'python-missing' | 'starting';
export interface CoreStatus { reason: CoreStatusReason; detail?: string }
type Reply<T> = { ok: true; value: T } | { ok: false; error?: unknown };
interface StatusBridge {
  status?(): Promise<Reply<CoreStatus>>;
  retry?(): Promise<Reply<CoreStatus>>;
  onStatus?(listener: (status: CoreStatus) => void): () => void;
}

/** What the window shows: every reason but ok. */
export type FirstRunShown = Exclude<CoreStatusReason, 'ok'>;
type ConnectionStatus = NonNullable<OCState['core']>['status'];

const REASONS: readonly CoreStatusReason[] =
  ['ok', 'codex-missing', 'not-signed-in', 'core-failed', 'python-missing', 'starting'];
export const isCoreStatusReason = (value: unknown): value is CoreStatusReason =>
  REASONS.includes(value as CoreStatusReason);

/** How long the window may say "Starting" before it says the Core failed. A cold Core with its App Server connects
 *  in a few seconds; 45 s leaves room for a slow first launch. The clock starts again with every new start. */
export const START_TIMEOUT_MS = 45_000;

interface FirstRun {
  /** Core's own reason (contract 4), once the bridge has said anything. */
  reported?: CoreStatusReason;
  /** Debug and screenshots only (window.__oc.actions.firstRun): shows a reason in any mode, mock data included. */
  mock?: CoreStatusReason;
  /** Without Core's reason: the live Core has been connected once in this page (later disconnects keep the
   *  existing reconnect line). */
  connected: boolean;
  /** This "starting" has lasted longer than START_TIMEOUT_MS. */
  timedOut: boolean;
  /** A retry is on its way to main. */
  retrying: boolean;
}

export const useFirstRun = create<FirstRun>()(() => ({ connected: false, timedOut: false, retrying: false }));

const bridge = (): StatusBridge | undefined => (window as unknown as { ocCore?: StatusBridge }).ocCore;

/** The reason before the timeout: null = nothing to show. */
function raw(source: OCState['source'], status: ConnectionStatus | undefined, f: FirstRun): FirstRunShown | null {
  if (f.mock) return f.mock === 'ok' ? null : f.mock;
  if (source !== 'live-core') return null;
  if (f.reported) return f.reported === 'ok' ? null : f.reported;
  if (f.connected || status === 'connected') return null;
  return 'starting';
}

/** The reason the window shows, or null (Core ready, mock data, or no live Core). */
export function firstRunShown(source: OCState['source'], status: ConnectionStatus | undefined,
  f: FirstRun): FirstRunShown | null {
  const r = raw(source, status, f);
  return r === 'starting' && f.timedOut ? 'core-failed' : r;
}

/** Reads only the source and the connection status, so Core's events do not re-render the window's root. */
export function useFirstRunShown(): FirstRunShown | null {
  const f = useFirstRun();
  const source = useOC(s => s.source);
  const status = useOC(s => s.core?.status);
  return firstRunShown(source, status, f);
}

/** "Try again" is there when main can relaunch the Core (contract 4 retry()); a debug reason shows it too (the
 *  screenshots show the live window). */
export const canRetry = () => typeof bridge()?.retry === 'function' || !!useFirstRun.getState().mock;

/** "Try again": main relaunches the Core, for not-signed-in too (the App Server sees a sign-in only when it starts,
 *  lane core ff9b99dc); the outcome arrives through onStatus. The timeout clock starts again. */
export async function retryCore() {
  if (useFirstRun.getState().mock) { useFirstRun.setState({ mock: 'starting' }); return; }
  const b = bridge(), retry = b?.retry;
  if (!b || typeof retry !== 'function' || useFirstRun.getState().retrying) return;
  stopClock();
  useFirstRun.setState({ retrying: true, timedOut: false });
  try {
    const reply = await retry.call(b);
    if (reply?.ok) report(reply.value);
  } catch { /* the status push says what happened */ } finally {
    useFirstRun.setState({ retrying: false });
    track();
  }
}

function report(status: unknown) {
  const reason = (status as CoreStatus | null)?.reason;
  if (!isCoreStatusReason(reason) || useFirstRun.getState().reported === reason) return;
  useFirstRun.setState({ reported: reason });
}

// Core's status: subscribe first, then read the current one (contract 4).
{
  const b = bridge();
  if (b?.onStatus && b.status) {
    try {
      b.onStatus(report);
      void b.status().then(reply => { if (reply?.ok) report(reply.value); }, () => {});
    } catch { /* no status: the connection decides */ }
  }
}

// The "starting" clock: runs while the raw reason is starting, stops (and forgets a timeout) when it is anything
// else. Without Core's reason, it also remembers the first connection.
let clock: ReturnType<typeof setTimeout> | undefined;
function stopClock() {
  if (clock) clearTimeout(clock);
  clock = undefined;
}
function track() {
  const s = useOC.getState();
  if (s.core?.status === 'connected' && !useFirstRun.getState().connected) useFirstRun.setState({ connected: true });
  const f = useFirstRun.getState();
  if (raw(s.source, s.core?.status, f) === 'starting') {
    if (!clock && !f.timedOut && !f.retrying) {
      clock = setTimeout(() => { clock = undefined; useFirstRun.setState({ timedOut: true }); }, START_TIMEOUT_MS);
    }
  } else {
    stopClock();
    if (f.timedOut) useFirstRun.setState({ timedOut: false });
  }
}
useOC.subscribe((s, p) => { if (s.core?.status !== p.core?.status || s.source !== p.source) track(); });
useFirstRun.subscribe((s, p) => {
  if (s.reported !== p.reported || s.mock !== p.mock || s.retrying !== p.retrying) track();
});
track();

register('firstRun', (reason?: unknown) => {
  useFirstRun.setState({ mock: isCoreStatusReason(reason) ? reason : undefined });
  const f = useFirstRun.getState(), s = useOC.getState();
  return { shown: firstRunShown(s.source, s.core?.status, f), reported: f.reported ?? null, connected: f.connected,
    timedOut: f.timedOut, canRetry: canRetry() };
});
