import { useCallback, useEffect, useState } from 'react';
import { ask, system } from '../../shell/system';
import { useT } from '../../i18n';
import { isMac } from '../../shell/keys';
import { Row, Section } from '../controls';
import { LockedButton, Unavailable } from '../CanopyPanes';
import { ComputerPolicies } from './ComputerPolicies';

type Status = { supported: boolean; accessibility?: boolean; screen?: boolean } | null | undefined;

function Permission({ title, which, allowed, loaded }: {
  title: string; which: 'accessibility' | 'screen'; allowed: boolean | undefined; loaded: boolean;
}) {
  const t = useT();
  const detail = !loaded ? t('Checking…') : allowed === undefined ? t('Not available on this system')
    : allowed ? t('Allowed') : t('Not allowed');
  return (
    <Row title={title} detail={<span data-permission={which} data-allowed={String(allowed)}>{detail}</span>}>
      {allowed === undefined
        ? <LockedButton label={t('Open {name} settings', { name: title })}>{t('Open System Settings…')}</LockedButton>
        : <button type="button" className="ocs-btn" aria-label={t('Open {name} settings', { name: title })}
          onClick={() => { void ask(sys => sys.openPrivacy(which)); }}>{t('Open System Settings…')}</button>}
    </Row>
  );
}

/** S0402-07: Computer Use needs macOS (its permissions, its app policy by bundle ID, Core's CUA): on Windows the pane
 *  says so in one sentence instead of reading permissions it cannot have. */
export function ComputerPane() {
  const t = useT();
  return isMac ? <MacComputerPane /> : <Unavailable>{t('Computer Use is not available on Windows yet.')}</Unavailable>;
}

function MacComputerPane() {
  const t = useT();
  const [status, setStatus] = useState<Status>(undefined);
  const refresh = useCallback(() => { void ask(sys => sys.permissions()).then(s => setStatus(s ?? null)); }, []);
  // The user changes the switch in System Settings and comes back: look again when this window gets focus.
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  const supported = !!status?.supported;
  return (
    <>
      <Unavailable>
        {system() ? t('Permission status is read from the system each time this window is shown.')
          : t('Permissions are read by the desktop app; this page is not running inside it.')}
      </Unavailable>
      <Section title={t('macOS permissions')}
        note={t('Use while locked is not offered: this build cannot keep working with the screen locked.')}>
        <Permission title={t('Accessibility')} which="accessibility" loaded={status !== undefined}
          allowed={supported ? !!status?.accessibility : undefined} />
        <Permission title={t('Screen & System Audio Recording')} which="screen" loaded={status !== undefined}
          allowed={supported ? !!status?.screen : undefined} />
      </Section>
      <ComputerPolicies />
    </>
  );
}
