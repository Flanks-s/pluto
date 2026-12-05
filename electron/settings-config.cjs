'use strict';

const { isDeepStrictEqual } = require('node:util');

const choices = {
  approval_policy: ['on-request', 'never'],
  sandbox_mode: ['read-only', 'workspace-write', 'danger-full-access'],
  web_search: ['disabled', 'cached', 'live'],
  model_verbosity: ['low', 'medium', 'high'],
  model_reasoning_summary: ['auto', 'concise', 'detailed', 'none'],
  model: 'catalog',
  model_reasoning_effort: 'catalog',
  'features.memories': 'boolean',
  'memories.use_memories': 'boolean',
  'memories.generate_memories': 'boolean',
};
const keys = Object.keys(choices);
const requirementFields = {
  approval_policy: 'allowedApprovalPolicies',
  sandbox_mode: 'allowedSandboxModes',
  web_search: 'allowedWebSearchModes',
};
const managedOrigins = {
  mdm: 'Managed by device policy.',
  enterpriseManaged: 'Managed by your organization.',
  legacyManagedConfigTomlFromFile: 'Set by managed_config.toml.',
  legacyManagedConfigTomlFromMdm: 'Set by managed device configuration.',
  sessionFlags: 'Overridden by Core launch settings.',
};
const accessDefaults = {
  read: { approval_policy: 'on-request', sandbox_mode: 'read-only' },
  auto: { approval_policy: 'on-request', sandbox_mode: 'workspace-write' },
  full: { approval_policy: 'never', sandbox_mode: 'danger-full-access' },
};

function at(object, key) {
  return key.split('.').reduce((value, part) => value?.[part], object);
}

function values(config) {
  return Object.fromEntries(keys.map(key => {
    const value = at(config, key);
    return [key, typeof value === 'string' || typeof value === 'boolean' ? value :
      key === 'approval_policy' && value?.granular ? 'granular' : null];
  }));
}

async function models(rpc) {
  const seen = new Set();
  const list = [];
  let cursor;
  do {
    const page = await rpc('model/list', { cursor, limit: 50, includeHidden: false });
    for (const row of page.data) {
      if (row.hidden || typeof row.id !== 'string') continue;
      const efforts = row.supportedReasoningEfforts?.map(entry => entry.reasoningEffort ?? entry)
        .filter(value => typeof value === 'string') ?? [];
      list.push({ id: row.id, model: row.model ?? row.id, name: row.displayName || row.id,
        efforts, defaultEffort: row.defaultReasoningEffort ?? null, isDefault: row.isDefault === true });
    }
    cursor = page.nextCursor;
    if (!cursor) break;
    if (seen.has(cursor)) throw new Error('Core repeated the model catalog cursor.');
    seen.add(cursor);
  } while (cursor);
  return list;
}

async function config(rpc, scope, writable, { cwd, includeLayers = true } = {}) {
  const [read, req] = await Promise.all([
    rpc('config/read', { includeLayers, ...(cwd && { cwd }) }),
    rpc('configRequirements/read', {}),
  ]);
  const user = read.layers?.find(layer => layer.name?.type === 'user' && !layer.name.profile);
  const requirements = req.requirements;
  const current = values(read.config);
  const limits = {};
  const locks = {};
  for (const key of keys) {
    const origin = read.origins?.[key]?.name;
    const reason = Object.hasOwn(managedOrigins, origin?.type) ? managedOrigins[origin.type] :
      origin?.type === 'user' && origin.profile ? 'Overridden by the active Codex profile.' : undefined;
    if (reason) locks[key] = reason;
    const allowed = requirements?.[requirementFields[key]];
    if (Array.isArray(allowed)) {
      limits[key] = allowed.filter(value => choices[key].includes(value));
      if (allowed.length === 1 && limits[key].length === 1) {
        current[key] = limits[key][0];
        locks[key] ??= 'Fixed by managed requirements.';
      } else if (limits[key].every(value => value === current[key])) locks[key] ??= 'Fixed by managed requirements.';
    }
  }
  const managedModel = requirements?.models?.newThread;
  for (const [key, value] of [
    ['model', managedModel?.model],
    ['model_reasoning_effort', managedModel?.modelReasoningEffort],
    ['features.memories', requirements?.featureRequirements?.memories],
  ]) {
    if (value == null) continue;
    current[key] = value;
    locks[key] = 'Fixed by managed requirements.';
  }
  const namedPermissions = typeof read.config?.default_permissions === 'string';
  if (namedPermissions) locks.sandbox_mode = 'The active permissions profile defines the sandbox.';
  return {
    version: user?.version ? `${scope}:${user.version}` : null, values: current, limits, locks,
    writable: Boolean(user?.version && writable), file: user?.name?.file, user,
    permissions: configPermissions(read.config, current, requirements, cwd),
  };
}

function configPermissions(raw, current, requirements, cwd) {
  if (!raw) return;
  const profile = typeof raw.default_permissions === 'string' ? raw.default_permissions : null;
  const builtIn = { ':read-only': 'read-only', ':workspace': 'workspace-write', ':danger-full-access': 'danger-full-access' };
  let sandbox = profile ? (Object.hasOwn(builtIn, profile) ? builtIn[profile] : null) : current.sandbox_mode;
  let approval = current.approval_policy;
  if (!sandbox && !profile && Object.hasOwn(raw, 'sandbox_mode')) {
    // App Server leaves the implicit mode null in config/read. An explicitly trusted project uses workspace-write.
    const normalize = value => {
      const clean = value.replace(/\\/g, '/').replace(/\/+$/, '');
      return /^[a-z]:/i.test(clean) ? clean.toLowerCase() : clean;
    };
    const directory = cwd && normalize(cwd);
    const project = directory && Object.keys(raw.projects ?? {}).sort((a, b) => b.length - a.length).find(root => {
      const base = normalize(root);
      return directory === base || directory.startsWith(base + '/');
    });
    sandbox = project && raw.projects[project]?.trust_level === 'trusted' ? 'workspace-write' : 'read-only';
  }
  if (!approval && Object.hasOwn(raw, 'approval_policy')) approval = 'on-request';
  if (sandbox && requirements?.allowedSandboxModes && !requirements.allowedSandboxModes.includes(sandbox)) sandbox = null;
  if (approval && requirements?.allowedApprovalPolicies &&
      !requirements.allowedApprovalPolicies.some(value => isDeepStrictEqual(value,
        approval === 'granular' ? raw.approval_policy : approval))) approval = null;
  const reviewers = requirements?.allowedApprovalsReviewers;
  const reviewer = reviewers?.length === 1 ? reviewers[0] : raw.approvals_reviewer;
  const workspace = raw.sandbox_workspace_write;
  const granular = raw.approval_policy?.granular;
  const shownApproval = approval === 'granular' ? { granular: Object.fromEntries(
    ['sandbox_approval', 'rules', 'skill_approval', 'request_permissions', 'mcp_elicitations']
      .filter(key => typeof granular?.[key] === 'boolean').map(key => [key, granular[key]]),
  ) } : approval;
  return { sandbox_mode: sandbox, approval_policy: shownApproval,
    approvals_reviewer: typeof reviewer === 'string' ? reviewer : null,
    custom_sandbox: !!(profile && !Object.hasOwn(builtIn, profile) || sandbox === 'workspace-write' &&
      (workspace?.network_access || workspace?.writable_roots?.length || workspace?.exclude_slash_tmp ||
        workspace?.exclude_tmpdir_env_var)),
  };
}

function publicConfig({ version, values, limits, locks, writable, permissions }) {
  return { version, values, limits, locks, writable, permissions };
}

function composerDefaults({ values, permissions }) {
  const { model, model_reasoning_effort } = values;
  return { model, model_reasoning_effort, ...permissions };
}

async function readThreadPermissions(rpc, id) {
  if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) throw new Error('Invalid Core thread ID.');
  const { thread } = await rpc('thread/read', { threadId: id, includeTurns: false });
  // A cold resume would load the rollout and configure a new session. Only rejoin a resident thread.
  if (thread?.id !== id || !['active', 'idle'].includes(thread.status?.type) || !thread.path) return null;
  const result = await rpc('thread/resume', { threadId: id, excludeTurns: true });
  if (result.thread?.id !== id || !result.sandbox?.type || !result.approvalPolicy) return null;
  return { sandbox: result.sandbox, approvalPolicy: result.approvalPolicy,
    approvalsReviewer: result.approvalsReviewer, activePermissionProfile: result.activePermissionProfile };
}

async function editsFor(input, snapshot, rpc) {
  const { key, value } = input;
  if (key !== 'defaultAccess' && !Object.hasOwn(choices, key)) throw new Error('Unknown configuration setting.');
  if (key === 'defaultAccess' && !Object.hasOwn(accessDefaults, value)) throw new Error('Invalid default access.');
  const edits = key === 'defaultAccess' ? { ...accessDefaults[value] } : { [key]: value };
  if (key === 'model' || key === 'model_reasoning_effort') {
    const catalog = await models(rpc);
    const selected = key === 'model' ? value : snapshot.values.model;
    const model = selected ? catalog.find(row => row.model === selected || row.id === selected) :
      catalog.find(row => row.isDefault) ?? catalog[0];
    if (!model) throw new Error('The model is unavailable in Core.');
    const effort = snapshot.values.model_reasoning_effort;
    if (key === 'model') {
      edits.model = model.model;
      if (effort && !model.efforts.includes(effort)) {
        const fallback = model.efforts.includes(model.defaultEffort) ? model.defaultEffort : model.efforts[0];
        if (!fallback) throw new Error('This model has no compatible reasoning level.');
        edits.model_reasoning_effort = fallback;
      }
    } else if (!model.efforts.includes(value)) throw new Error('The model does not support that reasoning level.');
  }
  for (const [field, next] of Object.entries(edits)) {
    const option = choices[field];
    if (Array.isArray(option) && !option.includes(next) || option === 'boolean' && typeof next !== 'boolean') {
      throw new Error('Invalid configuration value.');
    }
    if (snapshot.values[field] === next) {
      delete edits[field];
      continue;
    }
    if (snapshot.locks[field]) throw new Error(snapshot.locks[field]);
    if (snapshot.limits[field] && !snapshot.limits[field].includes(next)) {
      throw new Error('Managed requirements do not allow this value.');
    }
  }
  return edits;
}

async function writeConfig(rpc, scope, input, notify) {
  const before = await config(rpc, scope, true);
  if (!before.writable || before.version !== input.version) {
    throw new Error('Configuration changed. Reload Settings and try again.');
  }
  const values = await editsFor(input, before, rpc);
  const edits = Object.entries(values).map(([keyPath, value]) => ({ keyPath, value, mergeStrategy: 'replace' }));
  if (!edits.length) return publicConfig(before);
  const expectedVersion = before.user.version;
  let receipt;
  try {
    receipt = edits.length === 1
      ? await rpc('config/value/write', { ...edits[0], expectedVersion })
      : await rpc('config/batchWrite', { edits, expectedVersion, reloadUserConfig: false });
    const after = await config(rpc, scope, true);
    if (receipt.version !== after.user?.version || receipt.filePath !== after.file || receipt.status !== 'ok' ||
        edits.some(({ keyPath, value }) => !isDeepStrictEqual(at(after.user.config, keyPath), value) ||
          !isDeepStrictEqual(after.values[keyPath], value))) {
      throw new Error('Core returned different values on read-back.');
    }
    notify({ scope, defaults: composerDefaults(after) });
    return publicConfig(after);
  } catch (error) {
    if (!receipt) throw error;
    throw new Error(`Configuration may have been saved. Reload to verify. ${error.message}`);
  }
}

module.exports = { config, publicConfig, composerDefaults, readThreadPermissions, writeConfig, models };
