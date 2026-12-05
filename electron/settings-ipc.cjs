'use strict';

const { createHash } = require('node:crypto');
const { config, publicConfig, composerDefaults, readThreadPermissions, writeConfig, models } = require('./settings-config.cjs');
const { editFile, openConfig } = require('./settings-files.cjs');

const { chatOperations } = require('./settings-chats.cjs');
const { storageOperations } = require('./settings-storage.cjs');
const { importOperations } = require('./settings-import.cjs');
const { integrationOperations } = require('./settings-integrations.cjs');
const { readBrowser, writeBrowser, readComputer, writeComputer } = require('./settings-policies.cjs');
const { readAppshots, changeAppshots } = require('./settings-appshots.cjs');

const destinations = require('./settings-links.json');

const writes = new Set(['writeConfig', 'changeArchived', 'resetMemory', 'saveAgents', 'saveRules', 'signOut', 'openConfig',
  'applyChats', 'applyStorage', 'startImport', 'changePlugin', 'changeMcp', 'signInMcp', 'changeSkill',
  'writeBrowser', 'writeComputer', 'changeAppshots']);
const scalar = (value, type) => typeof value === type ? value : null;
const number = value => Number.isFinite(value) ? value : null;

function publicAccount(account) {
  if (!account) return null;
  return { type: scalar(account.type, 'string'), email: scalar(account.email, 'string'), plan: scalar(account.planType, 'string') };
}

function accountVersion(account, scope) {
  return account && `${scope}:${createHash('sha256').update(JSON.stringify([account.type, account.email])).digest('hex')}`;
}

function publicLimits(result) {
  const window = value => value && {
    usedPercent: number(value.usedPercent), windowDurationMins: number(value.windowDurationMins ?? value.windowMinutes),
    resetsAt: number(value.resetsAt),
  };
  const bucket = value => value && {
    limitId: scalar(value.limitId, 'string'), limitName: scalar(value.limitName, 'string'),
    planType: scalar(value.planType, 'string'),
    primary: window(value.primary), secondary: window(value.secondary),
  };
  return { rateLimits: bucket(result.rateLimits ?? result), rateLimitsByLimitId: Object.fromEntries(
    Object.entries(result.rateLimitsByLimitId ?? {}).map(([id, value]) => [id, bucket(value)]),
  ) };
}

function publicUsage(result) {
  const summary = result.summary ?? {};
  return {
    summary: Object.fromEntries(['lifetimeTokens', 'peakDailyTokens', 'longestRunningTurnSec', 'longestStreakDays', 'currentStreakDays']
      .map(key => [key, number(summary[key])])),
    daily: Array.isArray(result.dailyUsageBuckets) ? [...new Map(result.dailyUsageBuckets
      .filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.startDate) && Number.isFinite(Date.parse(row.startDate)) &&
        Number.isFinite(row.tokens) && row.tokens >= 0)
      .map(row => [row.startDate, { date: row.startDate, tokens: row.tokens }])).values()] : null,
  };
}

async function archives(rpc) {
  const seen = new Set();
  const chats = new Map();
  let cursor;
  do {
    const page = await rpc('thread/list', { archived: true, cursor, limit: 100 });
    for (const row of page.data) {
      if (typeof row.id !== 'string') continue;
      const cwd = row.cwd?.replace(/[\\/]+$/, '');
      const project = row.projectId ?? cwd;
      chats.set(row.id, { id: row.id, title: row.name?.trim() || row.preview?.trim().split(/\r?\n/)[0]?.slice(0, 100) || 'Untitled Chat',
        project: project ? createHash('sha256').update(project).digest('hex') : null, projectName: cwd?.split(/[\\/]/).at(-1) || null,
        updatedAt: number(row.updatedAt) });
    }
    cursor = page.nextCursor;
    if (!cursor) break;
    if (seen.has(cursor)) throw new Error('Core repeated the archived chat cursor.');
    seen.add(cursor);
  } while (cursor);
  return [...chats.values()];
}

async function changeArchived(rpc, scope, input, notify) {
  if (input?.scope !== scope || !['delete', 'unarchive'].includes(input.action) ||
      !Array.isArray(input.ids) || !input.ids.length ||
      input.ids.some(id => typeof id !== 'string' || !id.length || id.length > 200) ||
      input.action === 'unarchive' && input.ids.length !== 1) {
    throw new Error('The archived chat selection changed. Reload the list.');
  }
  const targets = new Set(input.ids);
  const before = new Set((await archives(rpc)).map(chat => chat.id));
  const attempted = new Set();
  const failed = [];
  for (const id of targets) {
    if (!before.has(id)) {
      failed.push({ id, error: 'This chat is no longer archived.' });
      continue;
    }
    try {
      await rpc(`thread/${input.action}`, { threadId: id });
      attempted.add(id);
    } catch (error) {
      failed.push({ id, error: error.message });
    }
  }
  let chats;
  let changed = [];
  try {
    chats = await archives(rpc);
    const remaining = new Set(chats.map(chat => chat.id));
    changed = [...attempted].filter(id => !remaining.has(id));
    for (const id of attempted) if (remaining.has(id)) failed.push({ id, error: 'Core still lists this chat as archived.' });
  } catch (error) {
    for (const id of attempted) failed.push({ id, error: `Could not verify the result. ${error.message}` });
  }
  if (changed.length) notify({ scope, archived: { action: input.action, ids: changed } });
  return { scope, chats, changed, failed };
}

function createSettingsOperations({ core, openExternal, openEditor, notify = () => {} }) {
  let pending = Promise.resolve();
  const operations = {
    ...chatOperations(notify), ...storageOperations(), ...importOperations(), ...integrationOperations(openExternal),
    readBrowser, writeBrowser, readComputer, writeComputer, readAppshots, changeAppshots,
  };

  async function run(operation, input) {
    if (operation === 'openWeb') {
      if (typeof input !== 'string' || !Object.hasOwn(destinations, input)) throw new Error('Unknown ChatGPT page.');
      return openExternal(destinations[input]);
    }
    const service = core();
    if (!service) throw new Error('Connect to live Core to use this setting.');
    return service.withSettings(writes.has(operation) && operation !== 'openConfig', async context => {
      const { rpc, scope, writable } = context;
      switch (operation) {
        case 'readConfig': return publicConfig(await config(rpc, scope, writable));
        case 'readDefaults': {
          if (input !== undefined && (typeof input !== 'string' || !input.length || input.includes('\0'))) {
            throw new Error('Invalid Core working directory.');
          }
          return composerDefaults(await config(rpc, scope, writable, { cwd: input, includeLayers: false }));
        }
        case 'readThreadPermissions': return readThreadPermissions(rpc, input);
        case 'writeConfig': return writeConfig(rpc, scope, input, notify);
        case 'readModels': return models(rpc);
        case 'openConfig': {
          const snapshot = await config(rpc, scope, writable);
          const home = await context.fileHome();
          await context.admit();
          return openConfig(home, snapshot, openEditor);
        }
        case 'readArchives': return { scope, chats: await archives(rpc), writable };
        case 'changeArchived': return changeArchived(rpc, scope, input, notify);
        case 'readAccount': {
          const account = publicAccount((await rpc('account/read', { refreshToken: false })).account);
          return { account, version: accountVersion(account, scope), writable };
        }
        case 'readLimits': return publicLimits(await rpc('account/rateLimits/read', {}));
        case 'readUsage': return publicUsage(await rpc('account/usage/read', {}));
        case 'signOut': {
          const before = publicAccount((await rpc('account/read', { refreshToken: false })).account);
          if (!before || accountVersion(before, scope) !== input) throw new Error('The active account changed. Reload Settings.');
          await rpc('account/logout', {});
          const account = publicAccount((await rpc('account/read', { refreshToken: false })).account);
          if (account) throw new Error('Core still reports a signed-in account.');
          return { account, version: null, writable };
        }
        case 'resetMemory': {
          if (typeof input !== 'string' || (await config(rpc, scope, writable)).version !== input) throw new Error('Memory settings changed. Reload Settings.');
          await rpc('memory/status', {});
          await rpc('memory/reset', {});
          const after = await rpc('memory/status', {});
          if (after.v2ConsolidatedThreads !== 0) throw new Error('Core still reports consolidated memories after reset.');
          return;
        }
        case 'readRules': return { ...await editFile(await context.fileHome(), scope, 'rules'), writable };
        case 'readAgents': return { ...await editFile(await context.fileHome(), scope, 'agents'), writable };
        case 'saveRules': return { ...await editFile(await context.fileHome(), scope, 'rules', input ?? null, context), writable };
        case 'saveAgents': return { ...await editFile(await context.fileHome(), scope, 'agents', input ?? null, context), writable };
        default:
          if (typeof operation === 'string' && Object.hasOwn(operations, operation)) return operations[operation](context, input);
          throw new Error('Unknown settings operation.');
      }
    });
  }

  return (operation, input) => {
    if (!writes.has(operation)) return run(operation, input);
    const result = pending.then(() => run(operation, input));
    pending = result.catch(() => {});
    return result;
  };
}

function registerSettingsIpc(ipc, { settings, main, ...options }) {
  const run = createSettingsOperations(options);
  const reply = async (event, window, operation, input) => {
    const target = window();
    if (!target || event.sender !== target.contents || event.senderFrame !== target.contents.mainFrame ||
        event.senderFrame?.url !== target.url) {
      return { ok: false, error: { message: 'Settings IPC is restricted to the WebUI window.' } };
    }
    try {
      return { ok: true, value: await run(operation, input) };
    } catch (error) {
      return { ok: false, error: { message: error.message } };
    }
  };
  ipc.handle('oc:settings:operation', (event, operation, input) =>
    reply(event, settings, operation === 'readDefaults' || operation === 'readThreadPermissions' ? undefined : operation, input));
  ipc.handle('oc:settings:defaults', (event, cwd) => reply(event, main, 'readDefaults', cwd));
  ipc.handle('oc:settings:thread-permissions', (event, id) => reply(event, main, 'readThreadPermissions', id));
  ipc.handle('oc:settings:appshot-sound', event => {
    const target = main();
    if (target && event.sender === target.contents && event.senderFrame === target.contents.mainFrame &&
        event.senderFrame?.url === target.url) options.playSound?.();
  });
}

module.exports = { registerSettingsIpc };
