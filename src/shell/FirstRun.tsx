// S0402-08 (first run): the main window's message while the live Core is not ready (src/shell/firstRunState.ts decides
// which). "Starting" is a small capsule over the window; every other reason is a card over a dimmed window: a heading
// (what is wrong), one sentence (what to do) and Try again (main relaunches the Core; for not-signed-in too, since the
// App Server reads a sign-in only when it starts: lane core ff9b99dc). Nothing promises a change without Try again.
// The words name the official app the way each system has it: macOS ChatGPT.app / Codex.app, Windows the Codex app
// from the Microsoft Store. Without a retry on the bridge, the button quits (macOS) / closes (Windows) instead.
import { Spinner } from '../normie/bits';
import { useT, type Msg } from '../i18n';
import { isMac } from './keys';
import { canRetry, retryCore, useFirstRun, useFirstRunShown, type FirstRunShown } from './firstRunState';
import { useWelcomeShown } from './welcomeState';
import './firstRun.css';

type Copy = { title: Msg; mac: Msg; win: Msg };
/** Also the welcome guide's status line (src/shell/Welcome.tsx, dist edition). */
export const COPY: Record<Exclude<FirstRunShown, 'starting'>, Copy> = {
  'codex-missing': {
    title: 'Codex isn’t installed',
    mac: 'Install the ChatGPT app or the Codex app and sign in, then try again.',
    win: 'Install the Codex app from the Microsoft Store and sign in, then try again.',
  },
  'not-signed-in': {
    title: 'You’re not signed in to Codex',
    mac: 'Sign in to Codex in the ChatGPT app or the Codex app, then try again.',
    win: 'Sign in to Codex in the Codex app, then try again.',
  },
  'python-missing': {
    title: 'Part of Pluto is missing',
    mac: 'Download and install Pluto again.',
    win: 'Download and install Pluto again.',
  },
  'core-failed': {
    title: 'Pluto couldn’t start',
    mac: 'Try again; if it still won’t start, quit Pluto and open it again.',
    win: 'Try again; if it still won’t start, close Pluto and open it again.',
  },
};

export function FirstRun() {
  const t = useT();
  const shown = useFirstRunShown();
  const retrying = useFirstRun(f => f.retrying);
  // The dist edition's welcome guide carries the same status and Try again; this card waits until it is dismissed.
  const welcome = useWelcomeShown();
  if (!shown || welcome) return null;
  if (shown === 'starting') {
    return (
      <div className="oc-firstrun-starting" role="status" data-first-run="starting">
        <Spinner size={14} />
        <span>{t('Starting Pluto…')}</span>
      </div>
    );
  }
  const copy = COPY[shown];
  const retry = canRetry();
  return (
    <div className="oc-firstrun" data-first-run={shown}>
      <div className="oc-firstrun-card" role="alert" aria-labelledby="oc-firstrun-title">
        <h1 id="oc-firstrun-title">{t(copy.title)}</h1>
        <p>{t(isMac ? copy.mac : copy.win)}</p>
        {retry
          ? <button type="button" disabled={retrying} onClick={() => void retryCore()}>{t('Try again')}</button>
          : <button type="button" onClick={() => window.close()}>{isMac ? t('Quit Pluto') : t('Close Pluto')}</button>}
      </div>
    </div>
  );
}
