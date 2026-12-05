'use strict';

const { isDeepStrictEqual } = require('node:util');

const rules = ['access', 'downloads', 'uploads'];
const policyValues = ['allow', 'deny'];
const policyValue = value => policyValues.includes(value) ? value : null;
const quoted = value => JSON.stringify(value);

async function configuration(rpc, scope) {
  const data = await rpc('config/read', { includeLayers: true });
  const user = data.layers?.find(row => row.name?.type === 'user' && !row.name.profile);
  return { ...data, user, version: user?.version ? `${scope}:${user.version}` : null };
}

function editable(config, key) {
  let prefix = '';
  for (const part of key.split('.')) {
    prefix += prefix ? `.${part}` : part;
    const origin = config.origins?.[prefix]?.name;
    if (origin && (origin.type === 'user' && origin.profile ||
        ['mdm', 'enterpriseManaged', 'sessionFlags', 'legacyManagedConfigTomlFromFile', 'legacyManagedConfigTomlFromMdm'].includes(origin.type))) {
      return false;
    }
  }
  return true;
}

async function versioned(context, input, edit) {
  const { rpc, scope } = context;
  const before = await configuration(rpc, scope);
  if (!before.version || before.version !== input?.version) throw new Error('Configuration changed. Reload Settings and try again.');
  const { key, value, get } = await edit(before);
  if (!editable(before, key)) throw new Error('An active Codex configuration layer manages this setting.');
  const response = await rpc('config/value/write', {
    keyPath: key, value, expectedVersion: before.user.version, mergeStrategy: 'replace',
  });
  const after = await configuration(rpc, scope);
  // Removing the last child may prune its empty parent tables after the write receipt is calculated.
  if (response.status !== 'ok' || typeof response.version !== 'string' ||
      value !== null && response.version !== after.user?.version || response.filePath !== after.user?.name.file ||
      !isDeepStrictEqual(get(after.user?.config) ?? null, value)) {
    throw new Error('Core returned a different value on read-back. Reload Settings to verify the file.');
  }
  return after;
}

function originOf(input) {
  let url;
  try { url = new URL(input); } catch { /* report the policy's supported input below */ }
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw new Error('Enter an HTTP or HTTPS origin, such as https://example.com.');
  return url.origin;
}

function browserProjection(config, requirements, writable) {
  const browser = config.config.browser_use ?? {};
  const managed = requirements?.browserUse;
  const blocked = requirements?.allowBrowserAndComputerUse === false;
  const entries = new Set([...Object.keys(browser.origins ?? {}), ...Object.keys(managed?.origins ?? {})]);
  function entry(origin) {
    const root = origin ? `browser_use.origins.${quoted(origin)}` : 'browser_use.default_origin_policy';
    const current = origin ? browser.origins?.[origin] : browser.default_origin_policy;
    const fixed = origin ? managed?.origins?.[origin] : managed?.defaultOriginPolicy;
    return {
      origin,
      values: Object.fromEntries(rules.map(key => [key, policyValue(fixed?.[key]) ?? policyValue(current?.[key])])),
      locks: rules.filter(key => blocked || policyValue(fixed?.[key]) || !editable(config, `${root}.${key}`)),
      owned: origin ? Object.hasOwn(config.user?.config?.browser_use?.origins ?? {}, origin) : false,
    };
  }
  return { version: config.version, writable: Boolean(writable && config.version && !blocked),
    defaultPolicy: entry(null), sites: [...entries].sort().map(entry) };
}

function computerProjection(config, requirements, writable) {
  const computer = config.config.computer_use ?? {};
  const managed = requirements?.computerUse;
  const blocked = requirements?.allowBrowserAndComputerUse === false;
  const bundleIDs = computer.macos?.bundle_ids ?? {};
  const fixed = managed?.macos?.bundleIds ?? {};
  const apps = [...new Set([...Object.keys(bundleIDs), ...Object.keys(fixed)])].sort().flatMap(id => {
    const value = policyValue(fixed[id]) ?? policyValue(bundleIDs[id]);
    return value === 'allow' ? [{ id, locked: blocked || !!fixed[id] || !editable(config, `computer_use.macos.bundle_ids.${quoted(id)}`) ||
      !Object.hasOwn(config.user?.config?.computer_use?.macos?.bundle_ids ?? {}, id) }] : [];
  });
  return { version: config.version, writable: Boolean(writable && config.version && !blocked),
    any: policyValue(managed?.defaultAppAccess) ?? policyValue(computer.default_app_access),
    locked: blocked || !!policyValue(managed?.defaultAppAccess) || !editable(config, 'computer_use.default_app_access'),
    apps };
}

const getRequirements = async rpc => (await rpc('configRequirements/read', {})).requirements;

async function readPolicies(context, projection) {
  const { rpc, scope, writable } = context;
  const [config, requirements] = await Promise.all([configuration(rpc, scope), getRequirements(rpc)]);
  return projection(config, requirements, writable);
}

async function writeBrowser(context, input) {
  const requirements = await getRequirements(context.rpc);
  const after = await versioned(context, input, config => {
    const snapshot = browserProjection(config, requirements, context.writable);
    if (!snapshot.writable) throw new Error('Browser permissions are managed.');
    const origin = input.origin == null ? null : originOf(input.origin);
    const current = origin ? snapshot.sites.find(site => site.origin === origin) : snapshot.defaultPolicy;
    if (input.action === 'add' || input.action === 'remove') {
      if (!origin || input.action === 'add' && current ||
          input.action === 'remove' && (!current?.owned || current.locks.length)) {
        throw new Error('Choose an editable site or enter an origin that has no rule.');
      }
      // A new origin uses an empty table. Its permissions inherit the defaults until edited.
      return { key: `browser_use.origins.${quoted(origin)}`, value: input.action === 'add' ? {} : null,
        get: layer => layer?.browser_use?.origins?.[origin] };
    }
    if (input.action !== 'set' || !rules.includes(input.field) || !current || current.locks.includes(input.field) ||
        input.value !== null && !policyValues.includes(input.value)) throw new Error('This browser permission cannot be changed.');
    const field = input.field;
    const root = origin ? `browser_use.origins.${quoted(origin)}` : 'browser_use.default_origin_policy';
    return { key: `${root}.${field}`, value: input.value,
      get: layer => (origin ? layer?.browser_use?.origins?.[origin] : layer?.browser_use?.default_origin_policy)?.[field] };
  });
  return browserProjection(after, requirements, context.writable);
}

async function writeComputer(context, input) {
  const requirements = await getRequirements(context.rpc);
  const after = await versioned(context, input, config => {
    const snapshot = computerProjection(config, requirements, context.writable);
    if (!snapshot.writable) throw new Error('Computer Use permissions are managed.');
    if (input.action === 'default') {
      if (snapshot.locked || typeof input.on !== 'boolean') throw new Error('The default app policy is managed.');
      return { key: 'computer_use.default_app_access', value: input.on ? 'allow' : 'deny',
        get: layer => layer?.computer_use?.default_app_access };
    }
    const id = input.bundle?.trim();
    if (typeof id !== 'string' || !/^[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(id) || id.length > 200 ||
        !['add', 'remove'].includes(input.action) || requirements?.computerUse?.macos?.bundleIds?.[id] ||
        input.action === 'remove' && !snapshot.apps.some(app => app.id === id && !app.locked)) {
      throw new Error('Enter an editable macOS bundle ID, such as com.apple.Safari.');
    }
    return { key: `computer_use.macos.bundle_ids.${quoted(id)}`, value: input.action === 'add' ? 'allow' : null,
      get: layer => layer?.computer_use?.macos?.bundle_ids?.[id] };
  });
  return computerProjection(after, requirements, context.writable);
}

module.exports = { configuration, editable, versioned, quoted, getRequirements,
  readBrowser: context => readPolicies(context, browserProjection), writeBrowser,
  readComputer: context => readPolicies(context, computerProjection), writeComputer };
