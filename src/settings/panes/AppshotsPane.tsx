import { useOC } from '../../store';
import { Popup, Row, Section, Sym, Toggle } from '../controls';
import { settingsCall } from '../coreSettings';
import { useT } from '../../i18n';
import { isMac } from '../../shell/keys';
import { Unavailable } from '../CanopyPanes';
import { ActionError, Footnote, LoadStatus, useResource, useSettingAction } from './CoreControls';

const read = () => settingsCall(bridge => bridge.readAppshots());

function AppshotArt() {
  const t = useT();
  return (
    <div className="ocs-appshot-art" aria-hidden>
      <div className="ocs-appshot-window"><i /><i /><i /><em /><em /><em /></div>
      <div className="ocs-appshot-frame" />
      <span><Sym name="camera.viewfinder" /> {t('Appshot')}</span>
    </div>
  );
}

/** S0402-07: Appshots come from Core's macOS capture helper (Swift), which the Windows Core does not load: on Windows
 *  the pane says so instead of asking Core for a shortcut it does not have. */
export function AppshotsPane() {
  const t = useT();
  return isMac ? <MacAppshotsPane />
    : <><AppshotArt /><Unavailable>{t('Appshots are not available on Windows yet.')}</Unavailable></>;
}

function MacAppshotsPane() {
  const t = useT();
  const shots = useResource(read);
  const action = useSettingAction();
  const destination = useOC(s => s.settings.appshotDestination);
  const sound = useOC(s => s.settings.appshotSound);
  const set = useOC(s => s.setSetting);
  const data = shots.data;
  const bound = data?.chats.find(chat => chat.id === data.threadId)?.id;
  const saved = data?.chats.find(chat => chat.id === destination)?.id;
  const current = (data?.enabled ? bound : saved ?? bound) ?? data?.chats[0]?.id;
  const writable = data?.writable && !action.busy;
  const change = (enabled: boolean, threadId: string | null) => void action.run(async () => {
    if (!data) return;
    const previous = { enabled: data.enabled, threadId: data.threadId };
    shots.setData(await settingsCall(bridge => bridge.changeAppshots({ enabled, threadId, previous })));
    if (threadId) set('appshotDestination', threadId);
  });
  return <>
    <AppshotArt />
    <LoadStatus {...shots} />
    <ActionError error={action.error ?? data?.error ?? undefined} reload={shots.retry} />
    {data && <Section>
      <Row title={t('Hotkey')} detail={data.chats.length ? undefined : t('Open a Core chat to choose a destination.')}>
        <Popup label={t('Appshot hotkey')} value={data.enabled ? 'on' : 'off'} disabled={!writable || !current && !data.enabled}
          onChange={value => change(value === 'on', current ?? null)}
          options={[{ id: 'off', label: t('Off') }, { id: 'on', label: data.shortcut || t('Enable') }]} />
      </Row>
      <Row title={t('Send appshots to')}>
        <Popup label={t('Appshot destination')} value={current} disabled={!writable || !data.chats.length}
          options={data.chats.map(chat => ({ id: chat.id, label: chat.label }))}
          onChange={id => { if (data.enabled) change(true, id); else set('appshotDestination', id); }} />
      </Row>
      <Row title={t('Play sound')}><Toggle label={t('Play sound')} on={sound} onChange={value => set('appshotSound', value)} /></Row>
    </Section>}
    <Footnote>{t('Core’s shortcut sends the current window to the selected chat. Its native listener uses a fixed key combination.')}</Footnote>
  </>;
}
