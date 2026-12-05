// Canopy supplies the settings catalog, grouped forms and toolbar. macOS supplies the
// window controls and the full-bleed material. The same page also runs as a browser overlay.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useOC } from '../store';
import { PANES, isPane, isSubpane, paneInfo, paneTitle, rootPane, type PaneId } from './catalog';
import { COMMANDS, FIXED, closeSettings, sendRows, recording } from './shortcuts';
import { isMac, primary } from '../shell/keys';
import { paraphrase } from '../transcript/brief';
import { SUMMARY_EFFORTS, SUMMARY_MODELS, SUMMARY_SPEEDS, summaryFastOffered } from '../summary/options';
import { useCoreModels } from '../organic/composer/models';
import { summaryUsage, useSummaryCache } from '../summary/cache';
import { currentLang, english, plural, tr, useT, type Msg, type T } from '../i18n';
import { workedDuration } from '../core/duration';
import './summary.css';

import { Popup, Row, Section, Segmented, Stepper, Sym, Tile, ui } from './controls';
import { OUTLINE_DEFAULTS, outlineSettingsOf } from '../store/slices/settings';
import { isDist } from '../edition';
import { GeneralPane } from './panes/GeneralPane';
import { NotificationsPane } from './panes/NotificationsPane';
import { ShortcutsPane } from './panes/ShortcutsPane';
import { AboutPane } from './panes/AboutPane';
import { ComputerPane } from './panes/ComputerPane';
import { BrowserPane } from './panes/BrowserPane';
import { ConnectionsPane } from './panes/ConnectionsPane';
import { AppearancePane } from './AppearancePane';
import { AppshotsPane } from './panes/AppshotsPane';
import { DataPane } from './panes/DataPane';
import { ImportPane } from './panes/ImportPane';
import { PluginsPane } from './panes/PluginsPane';
import { CleanupPane, StoragePane, WorktreesPane } from './panes/StoragePane';
import { AccountPane } from './panes/AccountPane';
import { AgentsPane } from './panes/AgentsPane';
import { ArchivedPane } from './panes/ArchivedPane';
import { ConfigurationPane } from './panes/ConfigurationPane';
import { PersonalizationPane } from './panes/PersonalizationPane';
import { ProfilePane } from './panes/ProfilePane';
import { RulesPane } from './panes/RulesPane';
import { UsagePane } from './panes/UsagePane';

const SUBPANES = {
  'storage/cleanup': <CleanupPane />, 'storage/worktrees': <WorktreesPane />,
  'personalization/rules': <RulesPane />, 'personalization/agents': <AgentsPane />,
};

// ---- Panes ---------------------------------------------------------------------------------------------------------

const TONE_SAMPLE = 'Found one custom inset in `SidebarView.swift` and removed it. Checking the narrow window next.';

/** Summary effort labels (S0201-14: msgids; the reasoning levels as Codex's composer names them). */
const EFFORT_LABEL: Record<(typeof SUMMARY_EFFORTS)[number], Msg> = {
  low: 'effort|Low', medium: 'effort|Medium', high: 'effort|High', xhigh: 'effort|xHigh', max: 'effort|Max',
};

function SmartSummarySettings() {
  const t = useT();
  const { smartSummary, summaryModel, summaryEffort, summarySpeed, summaryDailyCap } = useOC(st => st.settings);
  useCoreModels(st => st.models);
  // W5-05: Fast only where Core's catalog offers it for the model (unknown without a catalog: both stay offered).
  const noFast = summaryFastOffered(summaryModel) === 'no';
  const mock = useOC(st => st.source === 'mock');
  const set = useOC(st => st.setSetting);
  useSummaryCache(s => s.revision);
  const { count, credits } = summaryUsage(mock);
  const [draft, setDraft] = useState<string>();
  const commit = () => {
    if (draft === undefined) return;
    const value = draft.trim();
    if (!value || (/^\d+$/.test(value) && Number.isSafeInteger(Number(value)))) {
      set('summaryDailyCap', value ? Number(value) : null);
    }
    setDraft(undefined);
  };
  const note = credits === undefined ? plural(count, 'Today · 1 summary', 'Today · {n} summaries')
    : plural(count, 'Today · 1 summary · {credits} credits', 'Today · {n} summaries · {credits} credits',
      { credits: credits.toLocaleString(undefined, { maximumFractionDigits: 3 }) });
  return (
    <Section title={t('Smart summary')} note={note}>
      {/* S0402 onboarding: the dist edition names what else this switch covers (src/core/errorTranslation.ts). */}
      <Row title={t('Generate smart summaries')} detail={isDist
        ? t('When a conversation moves into briefing. Also covers short names in the drawer and Codex errors.')
        : t('When a conversation moves into briefing.')}>
        <button className="ocs-summary-switch" type="button" role="switch" aria-label={t('Smart summary')}
          aria-checked={smartSummary} onClick={() => set('smartSummary', !smartSummary)} />
      </Row>
      <Row title={t('Model')}>
        <Popup label={t('Summary model')} value={summaryModel} onChange={v => set('summaryModel', v)}
          options={SUMMARY_MODELS.map(model => ({ ...model }))} />
      </Row>
      <Row title={t('Effort')}>
        <Popup label={t('Summary effort')} value={summaryEffort} onChange={v => set('summaryEffort', v)}
          options={SUMMARY_EFFORTS.map(id => ({ id, label: t(EFFORT_LABEL[id]) }))} />
      </Row>
      <Row title={t('Speed')}
        detail={noFast ? t('Core does not offer Fast for this model; summaries run at Standard.') : undefined}>
        {/* The speed labels are src/summary/options.ts's English ("Standard", "Fast"), looked up here. */}
        <Popup label={t('Summary speed')} value={noFast ? 'standard' : summarySpeed} onChange={v => set('summarySpeed', v)}
          options={SUMMARY_SPEEDS.filter(o => !noFast || o.id === 'standard').map(o => ({ id: o.id, label: tr(o.label) }))} />
      </Row>
      <Row title={t('summary|Daily limit')}>
        <input className="ocs-field ocs-summary-limit" aria-label={t('Daily summary limit')} inputMode="numeric"
          placeholder={t('Unlimited')}
          value={draft ?? (summaryDailyCap === null ? '' : String(summaryDailyCap))}
          onChange={event => setDraft(event.target.value)} onBlur={commit}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
      </Row>
    </Section>
  );
}

const TITLES_NOTE: Record<'mac' | 'win', Msg> = {
  mac: 'Titles are saved in Codex, so ChatGPT and the Codex app show them too. Each is one short request.',
  win: 'Titles are saved in Codex, so the Codex app shows them too. Each is one short request.',
};
function ChatTitleSettings() {
  const t = useT();
  const fresh = useOC(st => st.settings.titleFresh);
  const backfill = useOC(st => st.settings.titleBackfill);
  const set = useOC(st => st.setSetting);
  return (
    <Section title={t('Chat titles')} note={t(TITLES_NOTE[isMac ? 'mac' : 'win'])}>
      <Row title={t('Name new chats automatically')} detail={t('From your first message in a chat started in Pluto.')}>
        <button className="ocs-summary-switch" type="button" role="switch"
          aria-label={t('Name new chats automatically')} data-setting="titleFresh" aria-checked={fresh}
          onClick={() => set('titleFresh', !fresh)} />
      </Row>
      <Row title={t('Name earlier chats')}
        detail={t('Chats started in Pluto that still have a placeholder name, at most 20 a day.')}>
        <button className="ocs-summary-switch" type="button" role="switch" aria-label={t('Name earlier chats')}
          data-setting="titleBackfill" aria-checked={backfill} onClick={() => set('titleBackfill', !backfill)} />
      </Row>
    </Section>
  );
}

const OUTLINE_NS = Array.from({ length: OUTLINE_DEFAULTS.maxMoving - OUTLINE_DEFAULTS.minMoving + 1 },
  (_, i) => OUTLINE_DEFAULTS.minMoving + i);
// A msgid is one literal (its type is the dictionary's key); this one is longer than a line.
const OUTLINE_DETAIL =
  'While columns switch or the window is resized, moving conversations briefly show only a dashed outline and text silhouettes; the text returns once they stop.' as const;
function PerformanceSettings() {
  const t = useT();
  const on = useOC(st => outlineSettingsOf(st.settings).on);
  const n = useOC(st => outlineSettingsOf(st.settings).min);
  const set = useOC(st => st.setSetting);
  return (
    <Section title={t('Performance')}
      note={t('Trades a little detail for smoother motion when many conversations move at once.')}>
      <Row title={t('Outline mode')} detail={t(OUTLINE_DETAIL)}>
        <button className="ocs-summary-switch" type="button" role="switch" aria-label={t('Outline mode')}
          data-setting="outlineSwitch" aria-checked={on} onClick={() => set('outlineSwitch', !on)} />
      </Row>
      <Row className={on ? '' : 'ocs-row-off'} title={t('Use outline mode once this many conversations start moving')}
        detail={n === 1 ? t('Outline mode is used whenever a conversation moves.')
          : t('{n} or more conversations moving together use outline mode; fewer keep the full flight animation.',
            { n })}>
        <Stepper label={t('Conversations that start moving')} values={OUTLINE_NS} value={n} unit={t('outline.unit|')}
          disabled={!on} setting="outlineMinMoving" onChange={v => set('outlineMinMoving', v)} />
      </Row>
    </Section>
  );
}

function OrganicPane() {
  const t = useT();
  const tone = useOC(st => st.settings.briefTone);
  const magnify = useOC(st => st.settings.magnifyDock);
  const indexOpen = useOC(st => st.settings.indexOpen);
  const set = useOC(st => st.setSetting);
  const line = useMemo(() => paraphrase(TONE_SAMPLE, tone), [tone]);
  return (
    <>
      {/* The sample line is a retelling of agent output (paraphrase), so it stays as written. */}
      <Section title={t('Brief')} note={t('How a brief column retells what the agent did.')}>
        <Row title={t('Summary tone')}>
          <Segmented label={t('Summary tone')} value={tone} onChange={v => set('briefTone', v)}
            options={[{ id: 'playful', label: t('tone|Playful') }, { id: 'plain', label: t('tone|Plain') }]} />
        </Row>
        <div className="ocs-row ocs-brief-sample">
          <div className="ocs-brief-note">{t('Worked for {time}', { time: workedDuration(14_000, currentLang()) })}</div>
          <div className="ocs-brief-line">{line}</div>
        </div>
      </Section>
      {/* S3001-02 (PLAN-S3001 §B, user answer 4): Dock magnification is a setting, off by default. */}
      <Section title={t('Dock')} note={t('Rest on a planet to see what it is doing; hover and press Space to Peek.')}>
        {/* S0402-07: Windows says what the switch does, without the macOS Dock comparison. */}
        <Row title={t('Magnify Dock on hover')}
          detail={isMac ? t('Planets grow under the pointer, like the macOS Dock.')
            : t('Planets grow under the pointer.')}>
          <button className="ocs-summary-switch" type="button" role="switch" aria-label={t('Magnify Dock on hover')}
            data-setting="magnifyDock" aria-checked={magnify} onClick={() => set('magnifyDock', !magnify)} />
        </Row>
      </Section>
      {/* W6-43 (S0102-D3, director 12-02): the index's two openings, A by default. */}
      <Section title={t('Long-conversation index')}
        note={t('The tick rail beside a long conversation. Click a tick to jump to that turn.')}>
        <Row title={t('Opening')} detail={indexOpen === 'hover'
          ? t('Rest on the rail and the whole index opens; a quick sweep shows only stage names.')
          : t('Hovering the rail shows a small card for the turn; Space expands it, Space again closes it.')}>
          <Segmented label={t('Long-conversation index')} value={indexOpen} onChange={v => set('indexOpen', v)}
            options={[{ id: 'hover', label: t('Open on hover') }, { id: 'mini', label: t('Mini card, Space to expand') }]} />
        </Row>
      </Section>
      <SmartSummarySettings />
      <PerformanceSettings />
      {/* Last: S0401-08's board puts Performance right after Smart summary (tests/pw/s0401-08-outline.spec.ts). */}
      <ChatTitleSettings />
    </>
  );
}

const PANE_VIEW = {
  account: AccountPane, general: GeneralPane, notifications: NotificationsPane, import: ImportPane,
  profile: ProfilePane, appearance: AppearancePane, archived: ArchivedPane, storage: StoragePane,
  configuration: ConfigurationPane, personalization: PersonalizationPane, shortcuts: ShortcutsPane,
  usage: UsagePane, data: DataPane, plugins: PluginsPane, computer: ComputerPane, appshots: AppshotsPane,
  browser: BrowserPane, connections: ConnectionsPane, organic: OrganicPane, about: AboutPane,
};

const NATIVE_SIDEBAR = new URLSearchParams(location.search).get('material') === 'sidebar';

// ---- Page: sidebar, toolbar, history -------------------------------------------------------------------------------

interface Nav { hist: PaneId[]; pos: number }
/** Page history for this page's lifetime (macOS 0.8 SettingsSession): reopening without a pane shows the last one. */
let session: Nav | null = null;

/** The words a pane is found by: its name, its search words, its section and row titles. S0201-14: the English
 *  name and search words always, plus the name (and the Shortcuts pane's command names) in the interface language,
 *  so a Chinese search finds a pane too. */
const paneWords = (id: PaneId, t: T) => {
  const p = paneInfo(id);
  const names = id === 'shortcuts' ? [...COMMANDS, ...FIXED, ...sendRows()].map(c => c.name) : [];
  const shortcuts = names.map(n => `${english(n)} ${t(n)}`).join(' ');
  return `${p.name} ${t(p.name)} ${p.search} ${shortcuts}`.toLowerCase();
};

export function SettingsPage({ host, request, initial }: {
  host: 'window' | 'overlay'; request: { pane?: string } | null; initial?: string | null;
}) {
  const t = useT();
  const [nav, setNav] = useState<Nav>(() => {
    if (session) return session;
    const want = request?.pane ?? initial;
    return { hist: [isPane(want) ? want : 'general'], pos: 0 };
  });
  useEffect(() => { session = nav; }, [nav]);
  const pane = nav.hist[nav.pos];
  const go = useCallback((id: PaneId) => setNav(n => (n.hist[n.pos] === id ? n
    : { hist: [...n.hist.slice(0, n.pos + 1), id], pos: n.pos + 1 })), []);
  const back = useCallback(() => setNav(n => (n.pos > 0 ? { ...n, pos: n.pos - 1 } : n)), []);
  const forward = useCallback(() => setNav(n => (n.pos < n.hist.length - 1 ? { ...n, pos: n.pos + 1 } : n)), []);
  // A pane asked for from outside (the account panel's "Keyboard Shortcuts", the main window asking again).
  useEffect(() => { if (request && isPane(request.pane)) go(request.pane); }, [request, go]);

  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();
  const found = q ? PANES.filter(p => paneWords(p.id, t).includes(q)) : PANES;

  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.scrollTo({ top: 0 }); }, [pane]);

  // The native sidebar's see-through html / body / #root / window (settings.css), marked on <html> in the commit that
  // mounts this page (before its first paint), in place of html:has(…) rules that cost the main window (S0401 B1).
  const sidebar = host === 'window' && NATIVE_SIDEBAR;
  useLayoutEffect(() => {
    if (!sidebar) return;
    const html = document.documentElement;
    html.dataset.ocsMaterial = 'sidebar';
    return () => { delete html.dataset.ocsMaterial; };
  }, [sidebar]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (recording.active || ui.menuOpen || ui.sheetOpen || ui.pickerOpen || e.isComposing) return;
      if (e.key === 'Escape') {
        // A search field with text clears first (its own handler); then Esc closes the page, and in the settings
        // window the director's root closes the window once the page is gone.
        const a = document.activeElement;
        if (a instanceof HTMLInputElement && a.type === 'search' && a.value) return;
        e.preventDefault();
        e.stopPropagation();
        closeSettings();
        return;
      }
      const prim = primary(e) && !e.altKey && !e.shiftKey;
      if ((prim && e.key === '[') || (!isMac && e.altKey && e.key === 'ArrowLeft')) { e.preventDefault(); back(); }
      else if ((prim && e.key === ']') || (!isMac && e.altKey && e.key === 'ArrowRight')) {
        e.preventDefault();
        forward();
      }
      // ⌘F / Ctrl+F: the sidebar search (in the main window's fallback page Ctrl+F stays the app's Search Chats).
      else if (host === 'window' && prim && e.code === 'KeyF') {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [host, back, forward]);

  const activeRoot = rootPane(pane);
  const title = paneTitle(pane);
  const View = PANE_VIEW[activeRoot];
  let lastGroup: string | null = null;
  return (
    <div className="ocs-page" data-host={host} data-material={sidebar ? 'sidebar' : undefined} role={host === 'overlay' ? 'dialog' : undefined}
      aria-modal={host === 'overlay' ? true : undefined} aria-label={t('Settings')} tabIndex={-1}>
      <div className="ocs-drag" aria-hidden />
      <nav className="ocs-side" aria-label={t('Settings sections')}>
        {host === 'overlay' && (
          <div className="ocs-lights">
            <button type="button" className="ocs-tl close oc-no-drag" aria-label={t('Close Settings (Esc)')} title={t('Close')}
              onClick={closeSettings}><Sym name="xmark" /></button>
            <span className="ocs-tl off" aria-hidden /><span className="ocs-tl off" aria-hidden />
          </div>
        )}
        <div className="ocs-side-top" aria-hidden />
        <label className="ocs-search">
          <Sym name="magnifyingglass" />
          <input ref={search} type="search" placeholder={t('Search')} aria-label={t('Search settings')} value={query}
            spellCheck={false} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && found[0]) { e.preventDefault(); go(found[0].id); }
              if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); }
            }} />
        </label>
        <div className="ocs-nav-list">
          {found.flatMap(p => {
            const out: ReactNode[] = [];
            if (p.group && p.group !== lastGroup) {
              out.push(<div key={`g-${p.group}`} className="ocs-ghead">{t(p.group)}</div>);
            }
            lastGroup = p.group;
            out.push(
              <button key={p.id} type="button" data-pane={p.id} className={`ocs-nav-item${p.id === 'account' ? ' ocs-account-nav' : ''}`}
                aria-current={p.id === activeRoot ? 'page' : undefined} onClick={() => go(p.id)}>
                {p.id === 'account'
                  ? <><span className="ocs-avatar"><Sym name={p.symbol} /></span><span><b>{t(p.name)}</b>
                    <small>{t('Codex Account')}</small></span></>
                  : <><Tile symbol={p.symbol} bg={p.tile} /><span>{t(p.name)}</span></>}
              </button>,
            );
            return out;
          })}
          {found.length === 0 && (
            <div className="ocs-side-state"><Sym name="magnifyingglass" /><b>{t('No Results')}</b>
              <p>{t('No settings match “{query}”.', { query: query.trim() })}</p></div>
          )}
        </div>
      </nav>
      <div ref={body} className="ocs-scroll">
        <div className="ocs-col" key={pane}>{isSubpane(pane) ? SUBPANES[pane] : <View go={go} />}</div>
      </div>
      <div className="ocs-tb">
        <div className="ocs-hist" role="group" aria-label={t('History')}>
          <button type="button" className="oc-no-drag" aria-label={t('Back')} title={t('Back')} disabled={nav.pos === 0}
            onClick={back}><Sym name="chevron.left" /></button>
          <i className="ocs-hist-sep" aria-hidden />
          <button type="button" className="oc-no-drag" aria-label={t('Forward')} title={t('Forward')}
            disabled={nav.pos >= nav.hist.length - 1} onClick={forward}><Sym name="chevron.right" /></button>
        </div>
        <h1 className="ocs-tb-title">{t(title)}</h1>
      </div>
    </div>
  );
}
