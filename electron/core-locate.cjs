'use strict';
// S0402-06/07 (LANES-S0402 contract 3): where the app finds the Core runtime, the Python that runs it and the
// official codex CLI. core-service.cjs launches with these; core-summary.cjs uses the same CLI. The Core's own
// runtime_paths.py has the same codex order for standalone use; the app passes what it found here
// (ORGANIC_CORE_CLI, ORGANIC_CORE_RESOURCES) so both always agree.

const { execFile } = require('node:child_process');
const { statSync } = require('node:fs');
const { stat } = require('node:fs/promises');
const path = require('node:path');

const REPO_CORE = path.join(__dirname, '..', 'core');
const MAC_RESOURCES = ['/Applications/ChatGPT.app/Contents/Resources', '/Applications/Codex.app/Contents/Resources'];
const STORE_PACKAGES = 'HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion' +
  '\\AppModel\\Repository\\Packages';

const tilde = (value, home) => value.replace(/^~(?=$|[/\\])/, () => home);
const isFileSync = file => { try { return statSync(file).isFile(); } catch { return false; } };
const isFile = async file => (await stat(file).catch(() => undefined))?.isFile() === true;

/** The Core runtime folder (holds core.py): OC_CORE_RUNTIME, then the packaged <resources>/core, then the repo's
 *  core/. The S0401 tools pass their patched copy through OC_CORE_RUNTIME. */
function coreRuntime({ env = process.env, home, resourcesPath = process.resourcesPath } = {}) {
  if (env.OC_CORE_RUNTIME) return { dir: path.resolve(tilde(env.OC_CORE_RUNTIME, home)), source: 'env' };
  const packaged = resourcesPath ? path.join(resourcesPath, 'core') : undefined;
  if (packaged && isFileSync(path.join(packaged, 'core.py'))) return { dir: packaged, source: 'packaged' };
  return { dir: REPO_CORE, source: 'repo' };
}

/** The Python that runs the Core: OC_PYTHON, then the packaged python-build-standalone (<resources>/python), then
 *  python3 (macOS) / python (Windows) on PATH. */
function corePython({ env = process.env, home, platform = process.platform, resourcesPath = process.resourcesPath } = {}) {
  if (env.OC_PYTHON) return { command: path.resolve(tilde(env.OC_PYTHON, home)), source: 'env' };
  if (resourcesPath) {
    const packaged = platform === 'win32' ? path.join(resourcesPath, 'python', 'python.exe') :
      path.join(resourcesPath, 'python', 'bin', 'python3');
    if (isFileSync(packaged)) return { command: packaged, source: 'packaged' };
  }
  return { command: platform === 'win32' ? 'python' : 'python3', source: 'path' };
}

function cliNames(platform) {
  return platform === 'win32' ? ['codex-cli/bin/codex.exe', 'codex.exe', 'bin/codex.exe'] : ['codex-cli/bin/codex'];
}

function storeVersion(name) {
  return (name.split('_')[1] ?? '').split('.').map(part => Number(part) || 0);
}

/** Install folders of the official Codex Store app (OpenAI.Codex), newest first, from the per-user package
 *  repository (reg.exe: fast, no PowerShell, no admin). */
async function storeCodexRoots({ env = process.env, signal } = {}) {
  const reg = path.join(env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows', 'System32', 'reg.exe');
  const query = args => new Promise(resolve => execFile(reg, ['query', ...args],
    { windowsHide: true, timeout: 5000, signal }, (error, stdout) => resolve(error ? '' : stdout)));
  const keys = (await query([STORE_PACKAGES, '/f', 'OpenAI.Codex_', '/k'])).split(/\r?\n/)
    .map(line => line.trim()).filter(line => /\\OpenAI\.Codex_[^\\]+$/.test(line));
  const roots = await Promise.all(keys.map(async key => {
    const value = /PackageRootFolder\s+REG_SZ\s+(.+)/.exec(await query([key, '/v', 'PackageRootFolder']))?.[1]?.trim();
    return value ? { version: storeVersion(key.split('\\').at(-1)), root: value } : undefined;
  }));
  const newer = (a, b) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (b[i] ?? 0) - (a[i] ?? 0);
    return 0;
  };
  return roots.filter(Boolean).sort((a, b) => newer(a.version, b.version)).map(item => item.root);
}

/** (resources, cli) places an official app keeps its codex CLI, in the order the app tries them.
 *  macOS: ChatGPT.app, then Codex.app. /Applications/OpenCodex.app is a different client (com.opencodex.desktop) and
 *  has no codex CLI: never searched. Windows: the Codex Store app (<package>\app\resources\codex.exe), then the
 *  standalone CLI installer (%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe). The Store app first: it is the
 *  official app the user signs in with, and its codex is the version that runs against the user's CODEX_HOME. */
async function codexCandidates({ env = process.env, home, platform = process.platform, signal } = {}) {
  if (platform !== 'win32') return MAC_RESOURCES.map(root => ({ resources: root, cli: path.join(root, 'codex-cli', 'bin', 'codex'),
    source: path.basename(path.dirname(path.dirname(root))) }));
  const store = (await storeCodexRoots({ env, signal })).map(root => ({
    resources: path.join(root, 'app', 'resources'), cli: path.join(root, 'app', 'resources', 'codex.exe'), source: 'store',
  }));
  const local = path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'OpenAI', 'Codex');
  return [...store, { resources: local, cli: path.join(local, 'bin', 'codex.exe'), source: 'standalone' }];
}

/** The official codex CLI, or undefined when no official app has one (status `codex-missing`).
 *  Overrides: ORGANIC_CORE_CLI (the executable), ORGANIC_CORE_RESOURCES (an official Resources folder). */
async function findCodex({ env = process.env, home, platform = process.platform, signal } = {}) {
  const resourcesOverride = env.ORGANIC_CORE_RESOURCES ? path.resolve(tilde(env.ORGANIC_CORE_RESOURCES, home)) : undefined;
  if (env.ORGANIC_CORE_CLI) {
    const cli = path.resolve(tilde(env.ORGANIC_CORE_CLI, home));
    return await isFile(cli) ? { cli, resources: resourcesOverride ?? path.dirname(cli), source: 'env' } : undefined;
  }
  if (resourcesOverride) {
    for (const name of cliNames(platform)) {
      const cli = path.join(resourcesOverride, ...name.split('/'));
      if (await isFile(cli)) return { cli, resources: resourcesOverride, source: 'env' };
    }
    return undefined;
  }
  for (const candidate of await codexCandidates({ env, home, platform, signal })) {
    if (await isFile(candidate.cli)) return candidate;
  }
  return undefined;
}

module.exports = { coreRuntime, corePython, findCodex, codexCandidates, storeCodexRoots, REPO_CORE };
