import { useOC } from '../../store';
import type { LinkTarget } from '../../store/slices/settings';
import { APP_NAME, useT } from '../../i18n';
import { Popup, Row, Section, Toggle } from '../controls';
import { BrowserPolicies } from './BrowserPolicies';
import { isMac } from '../../shell/keys';
import { Unavailable } from '../CanopyPanes';

export function BrowserPane() {
  const t = useT();
  const s = useOC(st => st.settings);
  const live = useOC(st => st.source === 'live-core');
  const set = useOC(st => st.setSetting);
  const targets: { id: LinkTarget; label: string }[] = live ? [{ id: 'default', label: t('Default Browser') }]
    : [{ id: 'app', label: APP_NAME }, { id: 'default', label: t('Default Browser') }];
  const off = !live && !s.browserOn;
  return (
    <>
      {!live && <Section>
        <Row title={t('Built-in browser')} detail={t('The Earth in the Dock. Off takes it away and links open outside.')}>
          <Toggle label={t('Built-in browser')} id="browserOn" on={s.browserOn} onChange={v => set('browserOn', v)} />
        </Row>
      </Section>}
      <Section title={t('General')}
        note={t('Import from other browsers, browsing history and browsing data are not listed: this build keeps no browser profile to manage.')}>
        <Row title={t('Open web links in')} detail={live ? t('The built-in browser is not part of the live build.') : undefined}>
          <Popup<LinkTarget> label={t('Open web links in')} value={live || off ? 'default' : s.webLinksIn}
            onChange={v => set('webLinksIn', v)} options={targets} />
        </Row>
        <Row title={t('Open local URLs in')}>
          <Popup<LinkTarget> label={t('Open local URLs in')} value={live || off ? 'default' : s.localUrlsIn}
            onChange={v => set('localUrlsIn', v)} options={targets} />
        </Row>
        {!live && <Row title={t('Show full URL')} detail={t('The address shows the scheme and the whole path.')}>
          <Toggle label={t('Show full URL')} id="showFullUrl" on={s.showFullUrl} disabled={off}
            onChange={v => set('showFullUrl', v)} />
        </Row>}
      </Section>
      {/* S0402-07: Browser Use's site rules are for Core's browser, which the Windows Core does not have yet. */}
      {isMac ? <BrowserPolicies /> : <Unavailable>{t('Browser Use is not available on Windows yet.')}</Unavailable>}
    </>
  );
}
