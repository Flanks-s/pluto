// Settings > About: version, runtime, and the mode this window really runs in.
import { useEffect, useState } from 'react';
import { useOC } from '../../store';
import { keys as onMac } from '../../shell/keys';
import { Row, Section, Tile } from '../controls';
import pkg from '../../../package.json';
import { APP_NAME, useT, type T } from '../../i18n';
import { isDist } from '../../edition';
import { openWelcome } from '../../shell/welcomeState';

function runtimeLine(t: T) {
  const ua = navigator.userAgent;
  const electron = /Electron\/([\d.]+)/.exec(ua)?.[1];
  const chrome = /Chrome\/([\d.]+)/.exec(ua)?.[1];
  return [electron && `Electron ${electron}`, chrome && `Chromium ${chrome}`].filter(Boolean).join(' · ') || t('Browser');
}

// The "- " lines of a credits file shipped in public/ (null until it is read, or when it cannot be read).
function useCredits(file: string) {
  const [lines, setLines] = useState<string[] | null>(null);
  useEffect(() => {
    let on = true;
    fetch(file).then(r => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then(t => { if (on) setLines(t.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2))); })
      .catch(() => { if (on) setLines(null); });
    return () => { on = false; };
  }, [file]);
  return lines;
}

// S0201-14: the credit lines (from public/*/CREDITS.md, and their fallbacks) are licence attributions and stay as
// written; everything else is translated.
export function AboutPane() {
  const t = useT();
  // S0402-01 (director 12-04): the mode line shows only with mock data; the live app (packaged, or --live-core) shows
  // none under the version.
  const live = useOC(s => s.source === 'live-core');
  // The packaged app has no debug panel (LANES-S0402 contract 5; pack's preload `packaged`), so its note leaves out
  // the Reset sentence.
  const packaged = (window as Window & { ocShell?: { packaged?: boolean } }).ocShell?.packaged === true;
  const credits = useCredits('tex/CREDITS.md');
  const fontCredits = useCredits('fonts/CREDITS.md');
  return (
    <>
      <div className="ocs-hero">
        <Tile symbol="leaf.fill" bg="linear-gradient(160deg, #78d8a6, #2b8a6a)" big />
        <b>{APP_NAME}</b>
        <p>{t('Version {version} · {os}', { version: pkg.version, os: onMac('Windows', 'macOS') })}
          {!live && <><br />{t('Mock data only, nothing is sent anywhere.')}</>}</p>
      </div>
      <Section>
        <Row title={t('Runtime')}><span className="ocs-value">{runtimeLine(t)}</span></Row>
        <Row title={t('Fonts')} detail={onMac(t('{fonts} (Windows system fonts)',
          { fonts: 'Segoe UI Variable, Microsoft YaHei UI, Cascadia Mono' }),
        t('{fonts} (macOS system fonts)', { fonts: 'SF Pro, PingFang SC, SF Mono / Menlo' }))} />
        {/* S0402 onboarding: the dist edition's welcome guide, again (src/shell/Welcome.tsx). */}
        {isDist && <Row title={t('Welcome guide')} detail={t('What Pluto needs, and what it asks Codex on its own.')}>
          <button type="button" className="ocs-btn" data-welcome="again" onClick={openWelcome}>{t('Show')}</button>
        </Row>}
      </Section>
      <Section title={t('Planet Textures')}
        note={t('Licensed under CC BY 4.0 (creativecommons.org/licenses/by/4.0).')}>
        <div className="ocs-credits">
          {(credits ?? [
            'Solar System Scope textures (solarsystemscope.com/textures), CC BY 4.0, based on NASA elevation and '
              + 'imagery data.',
            'pluto.jpg: NASA PIA11707 Pluto color map, NASA/JHUAPL/SwRI, public domain.',
          ]).map((c, i) => <p key={i}>{c}</p>)}
        </div>
      </Section>
      <Section title={t('Bundled Fonts')}
        note={t('Licensed under the SIL Open Font License 1.1 (openfontlicense.org); the license text ships with the font.')}>
        <div className="ocs-credits">
          {(fontCredits ?? [
            'Caveat (the handwritten note while you edit the layout): Copyright 2014 The Caveat Project Authors '
              + '(github.com/googlefonts/caveat), SIL Open Font License 1.1.',
          ]).map((c, i) => <p key={i}>{c}</p>)}
        </div>
      </Section>
      <p className="ocs-note">{packaged ? t('Settings are kept on this computer.')
        : t('Settings are kept on this computer. Reset in the debug panel does not change them.')}</p>
    </>
  );
}

