'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { bundledCli } = require('./core-summary.cjs');

const run = promisify(execFile);
// Bound editor IPC and file reads. Codex separately applies its project_doc_max_bytes setting at runtime.
const maxBytes = 1024 * 1024;
const files = { agents: ['AGENTS.md'], rules: ['rules', 'organic-webui.rules'] };
const decisions = ['allow', 'prompt', 'forbidden'];
const ruleLine = /^prefix_rule\(pattern = (\[.*\]), decision = "(allow|prompt|forbidden)"\)$/;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

async function stat(file) {
  return lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
}

async function target(home, parts, makeParent = false) {
  const root = await realpath(home);
  const file = path.join(root, ...parts);
  const directory = path.dirname(file);
  if (makeParent && directory !== root) await mkdir(directory, { mode: 0o700 }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  const parent = await stat(directory);
  if (parent && (!parent.isDirectory() || await realpath(directory) !== directory)) {
    throw new Error('The settings file directory is redirected.');
  }
  return { file, directory };
}

function version(content) {
  return content === null ? 'missing' : createHash('sha256').update(content).digest('hex');
}

async function read(file) {
  const entry = await stat(file);
  if (!entry) return null;
  if (!entry.isFile() || entry.size > maxBytes || await realpath(file) !== file) {
    throw new Error('The settings file must be a regular UTF-8 file within the Core home (up to 1 MiB).');
  }
  const bytes = await readFile(file);
  if (bytes.length > maxBytes) throw new Error('The settings file exceeds 1 MiB.');
  return utf8.decode(bytes);
}

function validRule(rule) {
  return decisions.includes(rule?.decision) && Array.isArray(rule.pattern) && rule.pattern.length > 0 &&
    rule.pattern.every(token => typeof token === 'string' && token.trim() && !/[\x00-\x1f]/.test(token));
}

function parseRules(content) {
  return (content ?? '').split(/\r?\n/).filter(line => line.trim() && !line.trimStart().startsWith('#')).map(line => {
    const match = ruleLine.exec(line);
    if (!match) throw new Error('Edit organic-webui.rules in a text editor to restore the supported prefix_rule format.');
    const rule = { pattern: JSON.parse(match[1]), decision: match[2] };
    if (!validRule(rule)) throw new Error('Invalid command prefix in organic-webui.rules.');
    return rule;
  });
}

function ruleText(rules) {
  if (!Array.isArray(rules) || rules.some(rule => !validRule(rule))) {
    throw new Error('Each rule needs a literal command prefix. Enter one argument per token.');
  }
  const patterns = rules.map(rule => JSON.stringify(rule.pattern));
  if (new Set(patterns).size !== patterns.length) throw new Error('Each command prefix can have only one rule.');
  if (rules.length === 0) return '';
  return '# Command prefix rules saved by Organic Codex WebUI.\n' +
    rules.map((rule, i) => `prefix_rule(pattern = ${patterns[i]}, decision = "${rule.decision}")\n`).join('');
}

async function validateRules(text, env, home, signal) {
  const cli = await bundledCli(env, home);
  const directory = await mkdtemp(path.join(env.TMPDIR || tmpdir(), 'organic-codex-rules-'));
  try {
    const file = path.join(directory, 'validate.rules');
    await writeFile(file, text, { mode: 0o600 });
    await run(cli, ['execpolicy', 'check', '--rules', file, '--', '__oc_validate_prefix_rules__'], {
      env: { ...env, CODEX_HOME: directory }, cwd: directory, signal, timeout: 10_000,
    }).catch(() => { throw new Error('The bundled Codex CLI rejected these command rules.'); });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function editFile(home, scope, kind, input, options) {
  if (!Object.hasOwn(files, kind)) throw new Error('Unknown settings file.');
  if (input !== undefined && typeof input?.version !== 'string') throw new Error('A file version is required.');
  const { file } = await target(home, files[kind], input !== undefined);
  const content = await read(file);
  if (!input) return {
    version: `${scope}:${version(content)}`,
    ...(kind === 'agents' ? { text: content ?? '' } : { rules: parseRules(content) }),
  };
  if (input.version !== `${scope}:${version(content)}`) {
    throw new Error('The file changed. Reload it before saving.');
  }
  const next = kind === 'agents' ? input.text : ruleText(input.rules);
  if (typeof next !== 'string' || Buffer.byteLength(next) > maxBytes || /\x00/.test(next) ||
      Buffer.from(next).toString('utf8') !== next) {
    throw new Error('Enter UTF-8 text without NUL characters, up to 1 MiB.');
  }
  if (kind === 'rules') await validateRules(next, options.env, options.validationHome, options.signal);
  await options.admit();
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const mode = (await stat(file))?.mode ?? 0o600;
    await writeFile(temporary, next, { flag: 'wx', mode: mode & 0o777 });
    const latest = await target(home, files[kind]);
    if (latest.file !== file || version(await read(file)) !== version(content)) {
      throw new Error('The file changed. Reload it before saving.');
    }
    await rename(temporary, file);
    if (await read(file) !== next) throw new Error('The file changed during read-back. Reload it to verify the saved contents.');
  } finally {
    await rm(temporary, { force: true });
  }
  return editFile(home, scope, kind);
}

async function openConfig(home, snapshot, open) {
  const { file } = await target(home, ['config.toml']);
  if (!snapshot.user || path.resolve(snapshot.file) !== path.join(path.resolve(home), 'config.toml')) {
    throw new Error('Core did not identify its user config.toml.');
  }
  if (await read(file) === null) {
    if (!snapshot.writable) throw new Error('There is no config.toml to open in read-only mode.');
    await writeFile(file, '', { mode: 0o600, flag: 'wx' }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    await read(file);
  }
  await open(file);
}

module.exports = { editFile, openConfig };
