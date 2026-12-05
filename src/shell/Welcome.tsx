import { useEffect } from 'react';
import { Spinner } from '../normie/bits';
import { useOC } from '../store';
import { useT, type Msg, type T } from '../i18n';
import { isMac } from './keys';
import { COPY } from './FirstRun';
import { canRetry, retryCore, useFirstRun, useFirstRunShown } from './firstRunState';
import { closeWelcome, useWelcomeShown } from './welcomeState';
import './firstRun.css';

const MAIN = new URLSearchParams(location.search).get('window') !== 'settings';

/** Step 1 in each system's words (FirstRun's names for the official app). */
const SIGN_IN: Record<'mac' | 'win', Msg> = {
  mac: 'Install the ChatGPT app or the Codex app and sign in there, then come back and press Try again.',
  win: 'Install the Codex app from the Microsoft Store and sign in there, then come back and press Try again.',
};

const SUMMARIES: Msg =
  'Short summaries of what a chat did, short names for the drawer while you edit it, and Codex errors in plain words.';
const EARLIER: Msg = 'For chats started in Pluto that still have a placeholder name. Also written into Codex.';

/** A Settings path as the panes and sections are really named, in the interface language. */
const path = (t: T, ...parts: Msg[]) => [t('Settings'), ...parts.map(p => t(p))].join(' › ');

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

function Unbroken({ text, keep }: { text: string; keep: string[] }) {
  const names = ['「[^」]*」', ...keep.filter(Boolean).map(k => k.replace(REGEX_SPECIAL, '\\$&'))];
  return <>{text.split(new RegExp(`(${names.join('|')})`)).map((part, i) =>
    i % 2 ? <span key={i} className="oc-welcome-keep">{part}</span> : part)}</>;
}

/** Step 1's status line (main window only): the first-run reason, or ready once Core is connected. */
function CodexStatus() {
  const t = useT();
  const shown = useFirstRunShown();
  const live = useOC(s => s.source === 'live-core');
  const retrying = useFirstRun(f => f.retrying);
  if (!shown) {
    return live ? <p className="oc-welcome-status" data-status="ok"><i />{t('Codex is ready.')}</p> : null;
  }
  if (shown === 'starting') {
    return <p className="oc-welcome-status" data-status="starting"><Spinner size={12} />{t('Checking Codex…')}</p>;
  }
  return (
    <p className="oc-welcome-status" data-status={shown}><i />{t(COPY[shown].title)}
      {canRetry() &&
        <button type="button" disabled={retrying} onClick={() => void retryCore()}>{t('Try again')}</button>}
    </p>
  );
}

function Request({ title, detail, on, where }: { title: string; detail: string; on: boolean; where: string }) {
  const t = useT();
  return (
    <li>
      <div className="oc-welcome-req"><b>{title}</b><span data-on={on}>{on ? t('On') : t('Off')}</span></div>
      <p>{detail}</p>
      {/* The hint follows the live state: an Off row says where to turn it on. */}
      <p className="oc-welcome-where" data-turn={on ? 'off' : 'on'}>
        <Unbroken text={t(on ? 'Turn off in {path}' : 'Turn on in {path}', { path: where })} keep={[where]} />
      </p>
    </li>
  );
}

export function Welcome() {
  const t = useT();
  const shown = useWelcomeShown();
  const { smartSummary, titleFresh, titleBackfill } = useOC(s => s.settings);
  useEffect(() => {
    if (!shown) return;
    // Capture: Esc closes this guide only, not the Settings page or a menu under it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      closeWelcome();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [shown]);
  if (!shown) return null;
  const titles = path(t, 'Organic', 'Chat titles');
  const about = path(t, 'About');
  return (
    <div className="oc-firstrun oc-welcome" data-welcome="open">
      <div className="oc-firstrun-card" role="dialog" aria-modal="true" aria-labelledby="oc-welcome-title">
        <h1 id="oc-welcome-title">{t('Welcome to Pluto')}</h1>
        {/* The body scrolls in a small window; the title and the button stay. */}
        <div className="oc-welcome-body">
          <p className="oc-welcome-lead">
            {t('Pluto is a desktop app for Codex: many chats side by side, so you can follow them all at once.')}
          </p>
          <ol className="oc-welcome-steps">
            <li>
              <h2>{t('Pluto needs the official Codex')}</h2>
              <p><Unbroken text={t(SIGN_IN[isMac ? 'mac' : 'win'])} keep={[t('Try again')]} /></p>
              {MAIN && <CodexStatus />}
            </li>
            <li>
              <h2>{t('What Pluto asks Codex on its own')}</h2>
              <p>{t('These requests count toward your Codex usage.')}</p>
              <ul className="oc-welcome-reqs">
                <Request title={t('Smart summaries and error translation')} on={smartSummary}
                  detail={t(SUMMARIES)} where={path(t, 'Organic', 'Smart summary')} />
                <Request title={t('Titles for new chats')} on={titleFresh} where={titles}
                  detail={isMac ? t('Written into Codex, so they also show in ChatGPT and the Codex app.')
                    : t('Written into Codex, so they also show in the Codex app.')} />
                <Request title={t('Titles for earlier chats')} on={titleBackfill} where={titles}
                  detail={t(EARLIER)} />
              </ul>
            </li>
          </ol>
          <p className="oc-welcome-again">
            <Unbroken text={t('You can open this guide again in {path}.', { path: about })} keep={[about]} />
          </p>
        </div>
        <button type="button" className="oc-welcome-done" data-welcome="done" autoFocus onClick={closeWelcome}>
          {t('Got it')}
        </button>
      </div>
    </div>
  );
}
