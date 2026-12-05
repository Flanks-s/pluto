import { useState } from 'react';
import { Popup, Row, Section, Segmented, Sym, Toggle } from '../controls';
import { settingsCall } from '../coreSettings';
import type { McpEdit, PluginDetails, PluginsSnapshot, Plugin } from '../coreSettingsR2';
import { useT } from '../../i18n';
import { ActionError, ConfirmSheet, EmptyState, Footnote, LoadStatus, useResource, useSettingAction } from './CoreControls';

const readPlugins = () => settingsCall(bridge => bridge.readPlugins());
const readMcp = () => settingsCall(bridge => bridge.readMcp());
const readSkills = () => settingsCall(bridge => bridge.readSkills());

type Kind = 'plugins' | 'mcp' | 'skills';

export function PluginsPane() {
  const t = useT();
  const [kind, setKind] = useState<Kind>('plugins');
  return <>
    <div className="ocs-filterbar">
      <Segmented label={t('Integration kind')} value={kind} onChange={setKind} options={[
        { id: 'plugins', label: t('Plugins') }, { id: 'mcp', label: t('MCP Servers') }, { id: 'skills', label: t('Skills') },
      ]} />
    </div>
    {kind === 'plugins' ? <PluginList /> : kind === 'mcp' ? <McpList /> : <SkillsList />}
    <Footnote>{t('Tool switches are available per configured MCP server. Core has no universal per-plugin tool switch.')}</Footnote>
  </>;
}

function PluginList() {
  const t = useT();
  const installed = useResource(readPlugins);
  const request = useSettingAction();
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<PluginsSnapshot>();
  const [detail, setDetail] = useState<PluginDetails>();
  const [remove, setRemove] = useState(false);

  const search = () => void request.run(async () => setCatalog(await settingsCall(bridge => bridge.searchPlugins(query))));
  function change(action: 'install' | 'remove' | 'enabled', plugin: Plugin, enabled?: boolean) {
    void request.run(async () => {
      try {
        const next = await settingsCall(bridge => bridge.changePlugin({ token: plugin.token, action, enabled }));
        installed.setData(next);
        setCatalog(undefined);
        const updated = next.plugins.find(row => row.id === plugin.id);
        setDetail(updated && action !== 'remove' ? await settingsCall(bridge => bridge.pluginDetails(updated.token)) : undefined);
      } finally { setRemove(false); }
    });
  }
  const show = (plugin: Plugin) => void request.run(async () =>
    setDetail(await settingsCall(bridge => bridge.pluginDetails(plugin.token))));
  if (detail) return <>
    <Section title={detail.title} sub={detail.marketplace} note={detail.description}
      actions={<button className="ocs-btn" type="button" onClick={() => setDetail(undefined)}>{t('Back to Plugins')}</button>}>
      {detail.installed ? <>
        <Row title={t('Enabled')}><Toggle label={t('Plugin enabled')} on={detail.enabled} disabled={!detail.writable || request.busy}
          onChange={enabled => change('enabled', detail, enabled)} /></Row>
        <Row title={t('Installation')}><button className="ocs-btn danger" type="button" disabled={!detail.writable || request.busy}
          onClick={() => setRemove(true)}>{t('Uninstall…')}</button></Row>
      </> : <Row title={t('Installation')}><button className="ocs-btn prominent" type="button"
        disabled={!detail.canInstall || !detail.writable || request.busy}
        onClick={() => change('install', detail)}>{t('Install Plugin')}</button></Row>}
    </Section>
    {(detail.skills.length + detail.servers.length + detail.apps.length > 0) && <Section title={t('Included')}>
      {detail.skills.map((skill, index) => <Row title={skill} detail={t('Skill')} key={`skill-${index}`} />)}
      {detail.servers.map((server, index) => <Row title={server} detail={t('MCP server')} key={`mcp-${index}`} />)}
      {detail.apps.map((app, index) => <Row title={app} detail={t('App')} key={`app-${index}`} />)}
    </Section>}
    <ActionError error={request.error} />
    {remove && <ConfirmSheet title={t('Uninstall {name}?', { name: detail.title })}
      text={t('Remove {name} from this Codex installation.', { name: detail.title })}
      label={t('Uninstall')} busy={request.busy} close={() => setRemove(false)} confirm={() => change('remove', detail)} />}
  </>;

  const rows = catalog ? catalog.plugins : (installed.data?.plugins ?? []).filter(row =>
    row.installed && row.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="ocs-filterbar">
      <label className="ocs-set-search"><Sym name="magnifyingglass" />
        <input type="search" aria-label={t('Search integrations')} placeholder={t('Search plugins')} value={query}
          onChange={e => { setQuery(e.target.value); setCatalog(undefined); }}
          onKeyDown={e => { if (e.key === 'Enter' && query.trim()) search(); }} />
      </label>
      <button className="ocs-btn" type="button" disabled={!query.trim() || request.busy}
        onClick={search}>{t('Search Directory…')}</button>
    </div>
    <LoadStatus {...installed} />
    <ActionError error={request.error} />
    <Section title={catalog ? t('Directory results') : t('Installed plugins')} plain>
      {rows.length ? <div className="ocs-group">
        {rows.map(plugin => <Row key={plugin.token} title={plugin.title} detail={plugin.description || plugin.marketplace}>
          <button className="ocs-btn" type="button" disabled={request.busy} onClick={() => show(plugin)}
            aria-label={t('Details for {name}', { name: plugin.title })}>{t('Details')}<Sym name="chevron.right" /></button>
        </Row>)}
      </div> : installed.data && <EmptyState icon="puzzlepiece.extension.fill"
        title={catalog || query ? t('No results') : t('No installed plugins')} />}
    </Section>
  </>;
}

function McpList() {
  const t = useT();
  const mcp = useResource(readMcp);
  const request = useSettingAction();
  const [add, setAdd] = useState(false);
  const [selected, select] = useState<string>();
  const [name, setName] = useState('');
  const [transport, setTransport] = useState<'stdio' | 'http'>('stdio');
  const [address, setAddress] = useState('');
  const [args, setArgs] = useState('');
  const change = (build: () => McpEdit) => void request.run(async () => {
    const version = mcp.data?.version;
    if (!version) return;
    const input = build();
    const result = await settingsCall(bridge => bridge.changeMcp({ ...input, version }));
    mcp.setData(result);
    if (input.action === 'add') { setAdd(false); select(input.name); }
  });
  const writable = mcp.data?.writable && !request.busy;
  const server = mcp.data?.servers.find(row => row.name === selected);
  return <>
    <LoadStatus {...mcp} />
    <ActionError error={request.error} reload={mcp.retry} />
    <Section title={t('MCP servers')} actions={<>
      <button className="ocs-btn" type="button" disabled={mcp.loading} onClick={mcp.retry}>{t('Refresh')}</button>
      <button className="ocs-btn" type="button" disabled={!writable} onClick={() => setAdd(value => !value)}>{t('Add MCP Server…')}</button>
    </>}>
      {add && <form className="ocs-policy-form" onSubmit={e => {
        e.preventDefault();
        change(() => ({ action: 'add', name: name.trim(), transport, address,
          args: transport === 'stdio' && args.trim() ? JSON.parse(args) : [] }));
      }}>
        <input className="ocs-field" value={name} aria-label={t('Server name')} placeholder={t('Server name')} required
          onChange={e => setName(e.target.value)} />
        <Popup label={t('MCP transport')} value={transport} onChange={setTransport}
          options={[{ id: 'stdio', label: 'Stdio' }, { id: 'http', label: 'HTTP' }]} />
        <input className="ocs-field" value={address} aria-label={transport === 'stdio' ? t('Command') : 'HTTP URL'}
          placeholder={transport === 'stdio' ? t('Command') : 'https://example.com/mcp'} required onChange={e => setAddress(e.target.value)} />
        {transport === 'stdio' && <input className="ocs-field" value={args} aria-label={t('Arguments (JSON array)')}
          placeholder={t('Arguments (JSON array)')} onChange={e => setArgs(e.target.value)} />}
        <button className="ocs-btn prominent" disabled={!writable}>{t('Add Server')}</button>
      </form>}
      {mcp.data?.servers.map(row => <Row key={row.name} title={row.name}
        detail={[row.transport, row.auth === 'signedIn' ? t('Signed in') : undefined].filter(Boolean).join(' · ')}>
        <Toggle label={t('Enable {name}', { name: row.name })} on={row.enabled} disabled={!writable || !row.owned}
          onChange={enabled => change(() => ({ action: 'enabled', name: row.name, enabled }))} />
        {row.auth === 'signIn' && <button className="ocs-btn" type="button" disabled={!writable}
          onClick={() => void request.run(() => settingsCall(bridge => bridge.signInMcp(row.name)))}>{t('Sign In…')}</button>}
        <button className="ocs-btn" type="button" aria-label={t('Tools for {name}', { name: row.name })}
          onClick={() => select(row.name)}>{t('Tools')}</button>
      </Row>)}
      {mcp.data && !mcp.data.servers.length && <Row title={t('No MCP servers configured')} />}
    </Section>
    {server && <Section title={t('Tools for {name}', { name: server.name })}>
      {server.tools.map(tool => <Row key={tool.name} title={tool.name}>
        <Toggle label={t('Enable tool {name}', { name: tool.name })} on={tool.enabled} disabled={!writable || !server.owned}
          onChange={enabled => change(() => ({ action: 'tool', name: server.name, tool: tool.name, enabled }))} />
      </Row>)}
      {!server.tools.length && <Row title={t('No tools reported')} />}
    </Section>}
  </>;
}

function SkillsList() {
  const t = useT();
  const skills = useResource(readSkills);
  const request = useSettingAction();
  return <>
    <LoadStatus {...skills} />
    <ActionError error={request.error} reload={skills.retry} />
    <Section title={t('Skills')}>
      {skills.data?.skills.map(skill => <Row key={skill.token} title={skill.name} detail={skill.description}>
        <Toggle label={t('Enable skill {name}', { name: skill.name })} on={skill.enabled} disabled={!skills.data?.writable || request.busy}
          onChange={enabled => void request.run(async () => {
            await settingsCall(bridge => bridge.changeSkill({ token: skill.token, enabled }));
            skills.setData(await readSkills());
          })} />
      </Row>)}
      {skills.data && !skills.data.skills.length && <Row title={t('No installed skills')} />}
    </Section>
  </>;
}
