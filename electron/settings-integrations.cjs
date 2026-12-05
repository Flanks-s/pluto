'use strict';

const { snapshots, pages } = require('./settings-snapshots.cjs');
const { configuration, versioned, editable, quoted } = require('./settings-policies.cjs');

const clean = value => typeof value === 'string' ? value.slice(0, 600) : '';
const mcpName = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const regexControl = /[\x00-\x1f]/;

function pluginView(row) {
  return {
    id: row.plugin.id, title: clean(row.plugin.interface?.displayName || row.plugin.name),
    description: clean(row.plugin.interface?.shortDescription),
    marketplace: clean(row.marketplaceName),
    installed: !!row.plugin.installed,
    enabled: !!row.plugin.enabled,
    canInstall: row.plugin.installPolicy !== 'NOT_AVAILABLE' && row.plugin.availability !== 'DISABLED_BY_ADMIN',
  };
}

async function installed(rpc) {
  const { marketplaces } = await rpc('plugin/installed', {});
  return marketplaces.flatMap(market => market.plugins.map(plugin => ({
    marketplaceName: market.name, marketplacePath: market.path, plugin,
  })));
}

function target(row) {
  return {
    pluginName: row.plugin.name, ...(row.marketplacePath ? { marketplacePath: row.marketplacePath } :
      { remoteMarketplaceName: row.marketplaceName }),
  };
}

async function skills(rpc) {
  const { data } = await rpc('skills/list', { forceReload: true });
  return [...new Map(data.flatMap(row => row.skills ?? []).map(skill => [skill.path, skill])).values()];
}

async function mcpSnapshot(context) {
  const config = await configuration(context.rpc, context.scope);
  const configured = config.config.mcp_servers ?? {};
  const existing = await pages(context.rpc, 'mcpServerStatus/list', { detail: 'toolsAndAuthOnly', limit: 50 });
  const names = [...new Set([...Object.keys(configured), ...existing.map(entry => entry.name)])];
  const servers = names.filter(mcpName).sort().map(name => {
    const own = Object.hasOwn(configured, name);
    const status = existing.find(entry => entry.name === name && entry.environmentId == null);
    const row = own ? configured[name] : {};
    return {
      name, owned: own && editable(config, `mcp_servers.${name}.enabled`), enabled: row.enabled !== false,
      transport: row.url ? 'HTTP' : row.command ? 'Stdio' : status?.httpOrigin ? 'HTTP' : undefined,
      auth: status?.authStatus === 'notLoggedIn' ? 'signIn' : status?.authStatus === 'oAuth' ? 'signedIn' : undefined,
      tools: [...new Set([...Object.keys(status?.tools ?? {}), ...(row.enabled_tools ?? []), ...(row.disabled_tools ?? [])])].map(name => ({
        name, enabled: row.enabled_tools == null && !row.disabled_tools?.includes(name) ||
          !!row.enabled_tools?.includes(name) && !row.disabled_tools?.includes(name),
      })),
    };
  });
  return { version: config.version, writable: !!(config.version && context.writable), servers };
}

async function preflight(context) {
  if (!context.settingsRoute) return;
  const state = await context.settingsRoute('POST', '/sidechat/settings', {
    instanceId: context.scope, method: 'config/mcpServer/reload', params: {},
  });
  if (state.sidechats?.some(row => row.hasContent || row.running)) throw new Error('Finish or close active sidechats before changing MCP settings.');
}

async function changeMcp(context, input) {
  const { rpc } = context;
  const name = input?.name;
  if (!mcpName(name)) throw new Error('Use letters, digits, hyphens or underscores for the server name.');
  await preflight(context);
  let rollback;
  const after = await versioned(context, input, async config => {
    const row = config.config.mcp_servers?.[name];
    const root = `mcp_servers.${name}`;
    function edit(key, value, get) {
      rollback = { key, value: get(config.user.config) ?? null, get };
      return { key, value, get };
    }
    if (input.action === 'add') {
      if (row) throw new Error('That MCP server already exists.');
      const address = typeof input.address === 'string' ? input.address.trim() : '';
      if (!address || address.length > 4096 || regexControl.test(address)) throw new Error('Enter a command or HTTP URL.');
      let value;
      if (input.transport === 'http') {
        const url = new URL(address);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) {
          throw new Error('Use an HTTP or HTTPS URL without embedded credentials.');
        }
        value = { url: url.href, enabled: true };
      } else if (input.transport === 'stdio') {
        if (!Array.isArray(input.args) || input.args.length > 64 ||
            input.args.some(value => typeof value !== 'string' || value.length > 4096 || regexControl.test(value))) {
          throw new Error('Enter the command arguments separately.');
        }
        value = { command: address, args: input.args, enabled: true };
      } else throw new Error('Choose Stdio or HTTP.');
      return edit(root, value, layer => layer?.mcp_servers?.[name]);
    }
    if (!row) throw new Error('Edit MCP servers declared in your Codex configuration.');
    if (input.action === 'enabled' && typeof input.enabled === 'boolean') {
      return edit(`${root}.enabled`, input.enabled, layer => layer?.mcp_servers?.[name]?.enabled);
    }
    if (input.action !== 'tool' || typeof input.tool !== 'string' || typeof input.enabled !== 'boolean') {
      throw new Error('Choose a discovered MCP tool.');
    }
    const discovered = (await mcpSnapshot(context)).servers.find(server => server.name === name)?.tools;
    if (!discovered?.some(tool => tool.name === input.tool)) throw new Error('That MCP tool is no longer listed.');
    const field = row.enabled_tools == null ? 'disabled_tools' : 'enabled_tools';
    if (field === 'enabled_tools' && input.enabled && row.disabled_tools?.includes(input.tool)) {
      return edit(root, {
        ...config.user.config?.mcp_servers?.[name],
        enabled_tools: [...new Set([...row.enabled_tools, input.tool])],
        disabled_tools: row.disabled_tools.filter(tool => tool !== input.tool),
      }, layer => layer?.mcp_servers?.[name]);
    }
    const next = new Set(row[field] ?? []);
    if (input.enabled === (field === 'enabled_tools')) next.add(input.tool);
    else next.delete(input.tool);
    return edit(`${root}.${field}`, [...next], layer => layer?.mcp_servers?.[name]?.[field]);
  });
  try {
    await rpc('config/mcpServer/reload', {});
  } catch (error) {
    try { await versioned(context, { version: after.version }, () => rollback); }
    catch { throw new Error(`MCP reload failed and configuration changed before rollback. Reload Settings to verify. ${error.message}`); }
    throw new Error(`MCP reload failed. The configuration edit was reverted. ${error.message}`);
  }
  const live = await mcpSnapshot(context);
  const row = live.servers.find(item => item.name === name);
  if (!row || input.action === 'enabled' && row.enabled !== input.enabled ||
      input.action === 'tool' && row.tools.find(tool => tool.name === input.tool)?.enabled !== input.enabled) {
    throw new Error('Core did not confirm the effective server configuration.');
  }
  return live;
}

function integrationOperations(openExternal) {
  const refs = snapshots(4096);
  function projectPlugins(scope, rows) {
    return rows.map(row => ({ ...pluginView(row), token: refs.save(scope, { kind: 'plugin', row }) }));
  }
  return {
    async readPlugins(context) {
      return { writable: context.writable, plugins: projectPlugins(context.scope, await installed(context.rpc)) };
    },
    async searchPlugins(context, value) {
      const term = typeof value === 'string' ? value.trim() : '';
      if (!term || term.length > 200) throw new Error('Enter a plugin name to search.');
      const { data } = await context.rpc('plugin/search', { searchTerm: term, limit: 25 });
      return { writable: context.writable, plugins: projectPlugins(context.scope, data) };
    },
    async pluginDetails(context, token) {
      const ref = refs.take(context.scope, token);
      if (ref.kind !== 'plugin') throw new Error('Choose a plugin.');
      const { plugin } = await context.rpc('plugin/read', target(ref.row));
      const row = { ...ref.row, plugin: plugin.summary };
      return { ...pluginView(row), token: refs.save(context.scope, { kind: 'plugin', row }), writable: context.writable,
        description: clean(plugin.description) || pluginView(row).description,
        skills: (plugin.skills ?? []).map(item => clean(item.name)).filter(Boolean),
        servers: (plugin.mcpServers ?? []).map(clean), apps: (plugin.apps ?? []).map(item => clean(item.name)).filter(Boolean),
      };
    },
    async changePlugin(context, input) {
      const { rpc, scope } = context;
      const ref = refs.take(scope, input?.token);
      if (ref.kind !== 'plugin') throw new Error('Choose a plugin.');
      const { plugin } = await rpc('plugin/read', target(ref.row));
      const current = plugin.summary;
      if (current.id !== ref.row.plugin.id || current.installed !== ref.row.plugin.installed) {
        throw new Error('Plugin installation changed. Refresh the list.');
      }
      if (input.action === 'install' && !current.installed && pluginView({ ...ref.row, plugin: current }).canInstall) {
        await rpc('plugin/install', target(ref.row));
      } else if (input.action === 'remove' && current.installed) {
        await rpc('plugin/uninstall', { pluginId: current.id });
      } else if (input.action === 'enabled' && current.installed && typeof input.enabled === 'boolean') {
        const before = await configuration(rpc, scope);
        await versioned(context, { version: before.version }, () => ({
          key: `plugins.${quoted(current.id)}.enabled`, value: input.enabled,
          get: layer => layer?.plugins?.[current.id]?.enabled,
        }));
      } else throw new Error('That plugin action is unavailable.');
      const rows = await installed(rpc);
      const after = rows.find(row => row.plugin.id === current.id)?.plugin;
      if (input.action === 'remove' ? after?.installed : !after?.installed ||
          input.action === 'enabled' && after.enabled !== input.enabled) throw new Error('Core did not confirm the requested plugin state.');
      return { writable: context.writable, plugins: projectPlugins(scope, rows) };
    },
    readMcp: mcpSnapshot,
    changeMcp,
    async signInMcp(context, name) {
      const status = (await mcpSnapshot(context)).servers.find(row => row.name === name);
      if (status?.auth !== 'signIn') throw new Error('This server has no pending OAuth sign-in.');
      const { authorizationUrl } = await context.rpc('mcpServer/oauth/login', { name });
      const url = new URL(authorizationUrl);
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (!(url.protocol === 'https:' || local && url.protocol === 'http:') || url.username || url.password) {
        throw new Error('The OAuth provider returned an unsupported address.');
      }
      await openExternal(url.href);
    },
    async readSkills(context) {
      const rows = await skills(context.rpc);
      return {
        writable: context.writable, skills: rows.map(row => ({
          token: refs.save(context.scope, { kind: 'skill', path: row.path, enabled: row.enabled }),
          name: clean(row.interface?.displayName || row.name), description: clean(row.shortDescription || row.description), enabled: row.enabled,
        })),
      };
    },
    async changeSkill(context, input) {
      const { rpc, scope } = context;
      const ref = refs.take(scope, input?.token);
      if (ref.kind !== 'skill' || typeof input.enabled !== 'boolean') throw new Error('Choose a skill.');
      const before = (await skills(rpc)).find(row => row.path === ref.path);
      if (!before || before.enabled !== ref.enabled) throw new Error('Skill changed. Refresh the list.');
      await rpc('skills/config/write', { path: before.path, enabled: input.enabled });
      const after = (await skills(rpc)).find(row => row.path === ref.path);
      if (after?.enabled !== input.enabled) throw new Error('Core did not confirm the requested skill state.');
    },
  };
}

module.exports = { integrationOperations };
