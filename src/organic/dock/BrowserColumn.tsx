import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useOC } from '../../store';
import { EarthOrb } from '../../celestial/EarthOrb';
import { browser, hostnameOf, hostOf, PAGES, pageTitle, useBrowser, type Page, type PageId, type Perm } from './browser';
import { plural, useT, type Msg } from '../../i18n';
import './browserColumn.css';

const ICON = {
  info: 'M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 1 0 0-11.5zM8 7.3v3.6M8 5.15v.01',
  lock: 'M5.4 7.2h5.2a1.4 1.4 0 0 1 1.4 1.4v3.2a1.4 1.4 0 0 1-1.4 1.4H5.4A1.4 1.4 0 0 1 4 11.8V8.6a1.4 1.4 0 0 1 1.4-1.4zM5.8 7.2V5.6a2.2 2.2 0 0 1 4.4 0v1.6',
  back: 'M9.8 3.5 5.3 8l4.5 4.5', fwd: 'M6.2 3.5 10.7 8l-4.5 4.5',
  reload: 'M12.6 7.4A4.7 4.7 0 1 1 11.2 4.2M12.8 2.6v2.9H9.9', stop: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  local: 'M3.2 3.6h9.6v6.6H3.2zM1.8 12.6h12.4',
};
const Svg = ({ d, size = 14 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden><path d={d} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/** The address: its start says where, its end says what; the path is elided in its middle (BrowserOrb address). */
function Address({ url }: { url: string }) {
  const t = useT();
  const full = useOC(s => s.settings.showFullUrl);
  if (!url) return <span className="br-addr-path">{t('Search or enter address')}</span>;
  let host = url, path = '';
  try { const u = new URL(url); host = u.host; path = u.pathname + u.search; } catch { /* plain text */ }
  if (path === '/') path = '';
  const max = 30;
  // Settings > Browser > Show full URL: the scheme and the whole path, nothing elided.
  if (full) return <><span className="br-addr-path">{url.slice(0, url.indexOf(host))}</span><b className="br-addr-host">{host}</b>
    <span className="br-addr-path">{path}</span></>;
  const shown = path.length > max ? `${path.slice(0, 14)}…${path.slice(-14)}` : path;
  return <><b className="br-addr-host">{host}</b><span className="br-addr-path">{shown}</span></>;
}

export function BrowserColumn({ x, y, w, h, orbCy }: { x: number; y: number; w: number; h: number; orbCy: number }) {
  const t = useT();
  const b = useBrowser();
  const page = browser.page();
  const [card, setCard] = useState<'site' | 'tabs' | null>(null);
  const [lobes, setLobes] = useState(false);
  const lobeT = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const moons = b.tabs.filter(t => t.id !== b.current).map(t => t.id);
  const loading = b.loading && b.loading.tab === b.current ? b.loading : null;

  // A press outside an open card closes it (and only that).
  useEffect(() => {
    if (!card) return;
    const down = (e: PointerEvent) => { if (!(e.target as Element)?.closest?.('.br-card, .br-isl, .br-earth')) setCard(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setCard(null); } };
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [card]);

  const cx = w / 2, islTop = orbCy - y + 24;
  const hover = (on: boolean) => { clearTimeout(lobeT.current); if (on) setLobes(true); else lobeT.current = window.setTimeout(() => setLobes(false), 280); };
  return (
    <div ref={root} className="br-col" style={{ left: x, top: y, width: w, height: h }}>
      <button type="button" className="br-earth" style={{ left: cx - 28, top: orbCy - y - 28 }} aria-label={t('Tabs')}
        onClick={() => setCard(c => (c === 'tabs' ? null : 'tabs'))}>
        <EarthOrb size={56} moons={moons} dir={Math.PI * 0.72} />
      </button>
      <div className="br-isl-row" style={{ top: islTop }} onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)}>
        <div className={`br-lobe br-bf${lobes ? ' on' : ''}`}>
          <button type="button" disabled={!browser.canBack()} onClick={() => browser.back()} aria-label={t('browser|Back')}><Svg d={ICON.back} /></button>
          <i />
          <button type="button" disabled={!browser.canForward()} onClick={() => browser.forward()} aria-label={t('Forward')}><Svg d={ICON.fwd} /></button>
        </div>
        <button type="button" className="br-isl" onClick={() => setCard(c => (c === 'site' ? null : 'site'))} title={page.url}>
          <span className="br-isl-ic"><Svg d={page.url.startsWith('https') ? ICON.lock : ICON.info} /></span>
          <span className="br-addr"><Address url={page.url} /></span>
          {loading && <span key={loading.started} className="br-load" style={{ animationDuration: `${loading.ms}ms` }} />}
        </button>
        <div className={`br-lobe br-rl${lobes ? ' on' : ''}`}>
          <button type="button" onClick={() => (loading ? browser.stop() : browser.reload())} aria-label={loading ? t('Stop') : t('Reload')}>
            <Svg d={loading ? ICON.stop : ICON.reload} />
          </button>
        </div>
      </div>
      {card === 'site' && <SiteCard top={islTop + 40} cx={cx} url={page.url} />}
      {card === 'tabs' && <TabsCard top={islTop + 40} cx={cx} onPick={() => setCard(null)} />}
      <div className={`br-page${loading ? ' loading' : ''}`} style={{ top: islTop + 48, height: h - (islTop + 48) }}>
        <PageView page={page} />
      </div>
    </div>
  );
}

const PERM_TEXT: Record<Perm, Msg> = { ask: 'site|Ask', allow: 'site|Allow', deny: 'Deny' };

function SiteCard({ top, cx, url }: { top: number; cx: number; url: string }) {
  const t = useT();
  const b = useBrowser();
  const host = hostnameOf(url);
  const site = b.sites[host];
  const local = /^(127\.0\.0\.1|localhost)$/.test(host);
  const row = (icon: string, label: Msg, right: ReactNode, i: number) => (
    <div className="br-row" style={{ '--i': i } as React.CSSProperties}><Svg d={icon} /><span className="br-row-l">{t(label)}</span>{right}</div>
  );
  const seg = (key: 'camera' | 'microphone' | 'location', v: Perm) => (
    <span className="br-seg">
      {(['ask', 'allow', 'deny'] as Perm[]).map(p => (
        <button key={p} type="button" className={v === p ? 'on' : ''} onClick={() => browser.setPerm(host, key, p)}>{t(PERM_TEXT[p])}</button>
      ))}
    </span>
  );
  return (
    <div className="br-card" style={{ top, left: cx - 160, width: 320 }}>
      <div className="br-card-h"><Svg d={local ? ICON.local : ICON.lock} />{local ? t('Local connection · not encrypted') : t('Connection is secure')}</div>
      {site ? (
        <>
          <div className="br-card-sub">{t('Settings for {host}', { host })}</div>
          {row('M4 4h8v8H4z', 'Cookies', <><span className="br-num">{site.cookies}</span><button type="button" className="br-btn" onClick={() => browser.clearCookies(host)}>{site.cookies ? t('Clear') : t('None')}</button></>, 1)}
          {row('M2.5 5.5h7v5h-7zM9.5 7.5l4-2v5l-4-2', 'Camera', seg('camera', site.camera), 2)}
          {row('M8 2.5a2 2 0 0 1 2 2v3a2 2 0 0 1-4 0v-3a2 2 0 0 1 2-2zM4.5 7.5a3.5 3.5 0 0 0 7 0M8 11v2.5', 'Microphone', seg('microphone', site.microphone), 3)}
          {row('M13 3 3 7.5l4.2 1.3L8.5 13z', 'Location', seg('location', site.location), 4)}
        </>
      ) : <div className="br-card-sub">{t('No site settings for a new tab')}</div>}
    </div>
  );
}

function TabsCard({ top, cx, onPick }: { top: number; cx: number; onPick: () => void }) {
  const t = useT();
  const b = useBrowser();
  return (
    <div className="br-card" style={{ top, left: cx - 150, width: 300 }}>
      <div className="br-card-sub">{plural(b.tabs.length, '1 tab', '{n} tabs')}</div>
      {b.tabs.map((t, i) => {
        const p = browser.page(t);
        return (
          <button key={t.id} type="button" className={`br-row br-tab${t.id === b.current ? ' cur' : ''}`} style={{ '--i': i + 1 } as React.CSSProperties}
            onClick={() => { browser.switchTo(t.id); onPick(); }}>
            <span className={`br-fav br-fav-${p.fav}`} /><span className="br-row-l">{pageTitle(p)}</span>
            <span className="br-host">{p.url ? hostOf(p.url) : ''}</span>
          </button>
        );
      })}
      <button type="button" className="br-row br-tab br-new" style={{ '--i': b.tabs.length + 1 } as React.CSSProperties}
        onClick={() => { browser.switchTo(browser.addTab('n')); onPick(); }}>+ {t('New Tab')}</button>
    </div>
  );
}

/** The mock pages: invented local dev sites (board PAGE). Links navigate inside the browser. The sites' own words stay
 *  as they are (they are the pages' content, S0201-14); only what the browser itself says is translated. */
export function PageView({ page }: { page: Page }) {
  const t = useT();
  const go = (p: PageId) => (e: React.MouseEvent) => { e.preventDefault(); browser.navigate(p); };
  const nav = (
    <div className="pg-top">
      <span className="pg-logo" /><b>orbit-lab</b><span className="pg-chip">dev</span>
      <span className="pg-nav"><a href="#" onClick={go('a')} className={page.id === 'a' ? 'on' : ''}>Preview</a><a href="#" onClick={go('t')} className={page.id === 't' ? 'on' : ''}>Tokens</a><a href="#" onClick={go('g')}>Gallery</a></span>
    </div>
  );
  const skeleton = (n: number) => Array.from({ length: n }, (_, i) => (
    <div key={i} className={`pg-sk${i === 1 ? ' sel' : ''}`}><i /><b style={{ width: `${46 + ((i * 37) % 40)}%` }} /></div>
  ));
  if (page.id === 'a') return (
    <div className="pg">{nav}
      <h1>Sidebar</h1><div className="pg-sub">Compact · 28 pt rows · 8 items</div>
      <div className="pg-split">
        <div className="pg-panel">{skeleton(8)}</div>
        <div className="pg-side">
          <table className="pg-t"><thead><tr><th>Token</th><th>pt</th></tr></thead>
            <tbody>{[['Row height', 28], ['Row gap', 6], ['Glyph', 16], ['Capsule clearance', 12]].map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}</tbody></table>
          <a href="#" className="pg-link" onClick={go('t')}><b>Spacing tokens ›</b><span>Every spacing value in this build</span></a>
        </div>
      </div>
      <div className="pg-foot"><i />Rebuilt in 212 ms · Hot reload connected</div>
    </div>
  );
  if (page.id === 't') return (
    <div className="pg">{nav}
      <h1>Spacing tokens</h1><div className="pg-sub">theme dark · density compact · macOS</div>
      <table className="pg-t wide"><thead><tr><th>Token</th><th>Value</th><th>Used by</th></tr></thead>
        <tbody>{[['space.row', '28', 'Sidebar rows'], ['space.gap', '6', 'Row gap'], ['space.inset', '8', 'List insets'], ['space.capsule', '12', 'Profile capsule'], ['space.glyph', '16', 'Row glyph']].map(r => <tr key={r[0]}>{r.map(c => <td key={c}>{c}</td>)}</tr>)}</tbody></table>
    </div>
  );
  if (page.id === 'g') return (
    <div className="pg">
      <div className="pg-top"><span className="pg-logo grid" /><b>Component gallery</b><span className="pg-chip">6006</span></div>
      <div className="pg-split gal">
        <div className="pg-gnav"><span>SIDEBAR</span><a className="on">Compact</a><a>Regular</a><a>Wide</a><span>PROFILE</span><a>Capsule</a><a>Avatar</a></div>
        <div><h1>Compact</h1><div className="pg-sub">Sidebar / Compact</div><div className="pg-panel">{skeleton(5)}</div></div>
      </div>
    </div>
  );
  if (page.id === 's') return (
    <div className="pg">
      <div className="pg-top"><span className="pg-logo doc" /><b>Orbit</b><span className="pg-chip">staging</span></div>
      <h1>Orbit 0.1.2</h1><div className="pg-sub">Release notes · staging.orbit.test</div>
      <ul className="pg-ul"><li><b>Sidebar</b>: Pinned, Projects and Recents, across devices</li><li><b>Model control</b>: one place for model, reasoning and speed</li><li><b>New Chat</b>: starts right in the composer</li><li><b>Context row</b>: shows where the next message runs</li></ul>
    </div>
  );
  if (page.id.startsWith('u')) return (
    <div className="pg">
      <div className="pg-top"><span className="pg-logo doc" /><b>{hostOf(page.url)}</b></div>
      <h1>{page.title}</h1><div className="pg-sub">{page.url}</div>
      <ul className="pg-ul"><li>{t('This preview browser draws only its demo pages, so the site itself was not loaded.')}</li></ul>
    </div>
  );
  return (
    <div className="pg pg-new">
      <div className="pg-new-field">{t('Search or enter address')}</div>
      <div className="pg-new-tiles">{(['a', 'g', 's'] as PageId[]).map(p => <a key={p} href="#" onClick={go(p)}><span className={`br-fav br-fav-${PAGES[p].fav}`} />{PAGES[p].title}</a>)}</div>
    </div>
  );
}
