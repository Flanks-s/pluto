// Settings > Connections (S3002-09c). Per Q6 the remote pairing, Other Devices and SSH controls have no backend in
// this build (Organic Core does not let its private app-server open pairing): hidden, with the footnote saying why.
// "Keep this Mac awake" is real: it holds Electron's power-save blocker for as long as the app runs.
import { useOC } from '../../store';
import { isMac } from '../../shell/keys';
import { system } from '../../shell/system';
import { Row, Section, Toggle } from '../controls';
import { useT } from '../../i18n';

export function ConnectionsPane() {
  const t = useT();
  const keepAwake = useOC(s => s.settings.keepAwake);
  const set = useOC(s => s.setSetting);
  return (
    <Section title={t('Other settings')}
      note={isMac
        ? t('Connecting other devices, pairing and SSH hosts are not listed: Pluto talks only to the Codex Core on this Mac, which does not offer remote pairing.')
        : t('Connecting other devices, pairing and SSH hosts are not listed: Pluto talks only to the Codex Core on this device, which does not offer remote pairing.')}>
      <Row title={isMac ? t('Keep this Mac awake') : t('Keep this device awake')}
        detail={system() ? t('Stops the system sleeping while Pluto is open.') : t('Works in the desktop app.')}>
        <Toggle label={t('Keep awake')} id="keepAwake" on={keepAwake} onChange={v => set('keepAwake', v)} />
      </Row>
    </Section>
  );
}
