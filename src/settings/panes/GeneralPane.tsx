// Settings > General. Shell-side rows by S3002-09c; "Default access" and "While Codex is working" are S3002-09b's
// Core-backed rows (GeneralCoreRows).
import { useEffect, useState } from 'react';
import { oc, useOC } from '../../store';
import type { OpenFilesIn, SendKey } from '../../store/slices/settings';
import { ask, system } from '../../shell/system';
import { isMac, keyLabel, keys as onMac } from '../../shell/keys';
import { Choices, Kbd, Popup, Row, Section, Sym } from '../controls';
import { LockedButton } from '../CanopyPanes';
import { Toggle } from '../controls';
import { comboOf, comboProblem, comboProblemText, recording, type ComboProblem } from '../shortcuts';
import { DefaultAccess, FollowUpRow } from './GeneralCoreRows';
import { resolveLang, useSystemLanguages, useT, type LangSetting, type Msg } from '../../i18n';

const OPEN_IN: { id: OpenFilesIn; label: Msg }[] = [
  { id: 'default', label: 'Default App' },
  { id: 'finder', label: isMac ? 'Finder' : 'File Explorer' },
  ...(isMac ? [{ id: 'xcode' as const, label: 'Xcode' as const },
    { id: 'terminal' as const, label: 'Terminal' as const }, { id: 'textedit' as const, label: 'TextEdit' as const }] : []),
];
function LanguageRow() {
  const t = useT();
  const value = useOC(st => st.settings.appLanguage);
  const sys = useSystemLanguages(st => st.languages);
  const now = resolveLang('system', sys) === 'zh-Hans' ? '简体中文' : 'English';
  const options: { id: LangSetting; label: string }[] = [
    { id: 'system', label: t('Follow system ({lang})', { lang: now }) },
    { id: 'en', label: 'English' }, { id: 'zh-Hans', label: '简体中文' },
  ];
  return (
    <Section title={t('Language')} note={t('Chats and replies stay in the language they were written in.')}>
      <Row title={t('App language')} detail={t('Changes the interface at once, in every window.')}>
        <Popup<LangSetting> label={t('App language')} value={value} options={options}
          onChange={v => oc().setSetting('appLanguage', v)} />
      </Row>
    </Section>
  );
}

/** Record the send combo ("Custom"): Esc cancels, a combo with a modifier that nothing else owns is kept. */
function CustomSend() {
  const t = useT();
  const custom = useOC(s => s.settings.sendKeyCustom);
  const keys = useOC(s => s.settings.keys);
  const [rec, setRec] = useState(false);
  const [problem, setProblem] = useState<ComboProblem | null>(null);
  useEffect(() => {
    if (!rec) return;
    recording.active = true;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { setRec(false); return; }
      const combo = comboOf(e);
      if (!combo) return;
      const why = comboProblem('send', combo, keys);
      // The send row's own key is no clash (S0201-14: compared by the row's id, not by its shown name).
      if (why && why.usedBy?.id !== 'send') { setProblem(why); setRec(false); return; }
      oc().setSetting('sendKeyCustom', combo);
      oc().setSetting('sendKey', 'custom');
      setProblem(null);
      setRec(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => { recording.active = false; window.removeEventListener('keydown', onKey, true); };
  }, [rec, keys]);
  return (
    <span className="ocs-send-custom">
      <button type="button" className="ocs-btn" data-rec="send" onClick={() => { setProblem(null); setRec(r => !r); }}>
        {rec ? t('Type Shortcut…') : t('Custom…')}
      </button>
      {custom && !rec && <Kbd combo={custom} />}
      {problem && <span className="ocs-row-detail warn">{comboProblemText(problem, t)}</span>}
    </span>
  );
}

export function GeneralPane() {
  const t = useT();
  const s = useOC(st => st.settings);
  const set = useOC(st => st.setSetting);
  const shell = !!system();
  const sendOptions: { id: SendKey; label: string; thumb: string; mark?: string }[] = [
    { id: 'mod', label: onMac('Ctrl+Return', '⌘ Return'), thumb: 'send', mark: onMac('Ctrl+↵', '⌘↩') },
    { id: 'return', label: 'Return', thumb: 'send', mark: '↩' },
    ...(s.sendKey === 'custom' ? [{ id: 'custom' as const, label: t('Custom'), thumb: 'send',
      // W6-05: no combo recorded yet, no mark (was "—").
      mark: s.sendKeyCustom ? keyLabel(s.sendKeyCustom) : undefined }] : []),
  ];
  return (
    <>
      <Section plain>
        <div className="ocs-daybreak">
          <div className="ocs-daybreak-copy">
            <span><Sym name="sunrise.fill" />{t('Daybreak Access')}</span>
            <b>Daybreak Blue</b><p>{t('Eligibility is managed by Codex. Pluto Settings cannot check access.')}</p>
          </div>
        </div>
      </Section>
      <DefaultAccess />
      <Section title={t('Composer')}>
        <Row title={t('Send messages with')} className="choice-row"
          detail={t('{key} always adds a line.', { key: onMac('Shift+Enter', '⇧↩') })}>
          <Choices<SendKey> label={t('Send messages with')} value={s.sendKey} onChange={v => set('sendKey', v)}
            options={sendOptions} />
        </Row>
        <Row title={t('Custom send shortcut')} detail={t('Record any other combination to send with.')}>
          <CustomSend />
        </Row>
        <FollowUpRow />
        <Row title={t('Prevent sleep while running')}
          detail={shell ? t('Keeps this computer awake while any chat is working.') : t('Works in the desktop app.')}>
          <Toggle label={t('Prevent sleep while running')} id="preventSleep" on={s.preventSleep}
            onChange={v => set('preventSleep', v)} />
        </Row>
      </Section>
      <Section title={t('Files')}>
        <Row title={t('Chats without a project')} detail={s.projectlessDir || t('Codex’s own default folder')}>
          {s.projectlessDir && <button type="button" className="ocs-btn" onClick={() => set('projectlessDir', '')}>
            {t('Reset')}</button>}
          {shell ? <button type="button" className="ocs-btn" aria-label={t('Change folder for chats without a project')}
            onClick={() => { void ask(sys => sys.chooseFolder()).then(dir => { if (dir) set('projectlessDir', dir); }); }}>
            {t('Change…')}
          </button> : <LockedButton>{t('Change…')}</LockedButton>}
        </Row>
        <Row title={t('Open files in')}
          detail={shell ? t('Used when a file link in a chat opens.') : t('Works in the desktop app.')}>
          <Popup<OpenFilesIn> label={t('Open files in')} value={s.openFilesIn} onChange={v => set('openFilesIn', v)}
            options={OPEN_IN.map(o => ({ id: o.id, label: t(o.label) }))} />
        </Row>
      </Section>
      <LanguageRow />
    </>
  );
}
