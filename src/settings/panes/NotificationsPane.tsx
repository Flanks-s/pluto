// Settings > Notifications (S3002-09c). The in-app level (Pulse / Tide) is unchanged; the system rows drive
// shellEffects.ts (Electron Notification, Dock badge, Dock bounce). Email delivery and cloud-task updates need a
// ChatGPT account service this build has no connection to (Q6): they are not listed, and the footnote says so.
import { useOC } from '../../store';
import type { NotifyLevel, SystemNotify } from '../../store/slices/settings';
import { ask, system } from '../../shell/system';
import { isMac } from '../../shell/keys';
import { Popup, Row, Section, Toggle } from '../controls';
import { LockedButton } from '../CanopyPanes';
import { useT, type Msg } from '../../i18n';

// S0201-14: msgids, translated where drawn.
const NOTIFY: { id: NotifyLevel; label: Msg; detail: Msg }[] = [
  { id: 'all', label: 'notify|All', detail: 'Every update: steps, commands, tests, sub-agents, finished runs.' },
  { id: 'important', label: 'Important Only',
    detail: 'Only when Codex needs you (approvals, questions) or a run fails.' },
  { id: 'off', label: 'Off', detail: 'Nothing pops up.' },
];
const HOW: { id: SystemNotify; label: Msg }[] = [
  { id: 'banner', label: 'Banner' }, { id: 'sound', label: 'Banner & Sound' }, { id: 'off', label: 'Off' },
];

export function NotificationsPane() {
  const t = useT();
  const s = useOC(st => st.settings);
  const set = useOC(st => st.setSetting);
  const shell = !!system();
  const cur = NOTIFY.find(n => n.id === s.notifications) ?? NOTIFY[0];
  const howOptions = HOW.map(o => ({ id: o.id, label: t(o.label) }));
  const how = (label: string, key: 'notifyDone' | 'notifyApproval' | 'notifyError', detail: string) => (
    <Row title={label} detail={detail}>
      <Popup<SystemNotify> label={label} value={s[key]} onChange={v => set(key, v)} options={howOptions} />
    </Row>
  );
  return (
    <>
      <Section title={t('In-app notifications')}
        note={t('For the header islands (Pulse) and the Dock planets (Tide). Unread counts still add up.')}>
        <Row title={t('Show notifications')} detail={t(cur.detail)}>
          <Popup<NotifyLevel> label={t('Notifications')} value={s.notifications} onChange={v => set('notifications', v)}
            options={NOTIFY.map(n => ({ id: n.id, label: t(n.label) }))} />
        </Row>
      </Section>
      <Section note={shell ? undefined : t('System banners need the desktop app; the choices below are kept for it.')}>
        <Row title={t('System notifications')} detail={t("Allow Pluto in the system's notification settings.")}>
          {shell && isMac
            ? <button type="button" className="ocs-btn" onClick={() => { void ask(sys => sys.openPrivacy('notifications')); }}>
              {t('Notification Settings…')}</button>
            : <LockedButton>{t('Notification Settings…')}</LockedButton>}
        </Row>
      </Section>
      <Section title={t('Notify me when')}>
        {how(t('A run finishes'), 'notifyDone', t('When Codex finishes a reply or a task in any chat.'))}
        {how(t('Codex needs approval'), 'notifyApproval', t('A command or file change is waiting for you.'))}
        {how(t('A run fails or Core disconnects'), 'notifyError', t('Errors and stops, and the Core connection dropping.'))}
      </Section>
      <Section title={t('Options')}
        note={t('Email delivery and cloud-task updates are not listed: this build has no account service to send them.')}>
        <Row title={t('Only when Pluto isn’t active')}>
          <Toggle label={t('Only when Pluto isn’t active')} id="notifyInactiveOnly" on={s.notifyInactiveOnly}
            onChange={v => set('notifyInactiveOnly', v)} />
        </Row>
        <Row title={isMac ? t('Show unread count on the Dock icon') : t('Show unread count on the app icon')}>
          <Toggle label={t('Show unread count on the Dock icon')} id="dockBadge" on={s.dockBadge}
            onChange={v => set('dockBadge', v)} />
        </Row>
        <Row title={t('Bounce the Dock icon for approvals')} detail={isMac ? undefined : t('Dock bounce is a macOS feature.')}>
          <Toggle label={t('Bounce the Dock icon for approvals')} id="dockBounce" on={s.dockBounce} disabled={!isMac}
            onChange={v => set('dockBounce', v)} />
        </Row>
      </Section>
    </>
  );
}
