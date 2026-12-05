'use strict';

const { execFile } = require('node:child_process');
const { homedir, userInfo } = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);
const marker = '\0OC_CODEX_HOME\0';

async function shellCodexHome({ env, home, signal }) {
  const shell = env.SHELL || userInfo().shell;
  if (!shell) return undefined;
  // Finder inherits the GUI environment. Use the login shell's exported value,
  // with a frame to ignore greetings and other text printed by startup files.
  const command = "printf '\\000OC_CODEX_HOME\\000'; /usr/bin/printenv CODEX_HOME; printf '\\000'";
  try {
    const { stdout } = await run(shell, ['-ilc', command], { cwd: home, env, signal, timeout: 5000, killSignal: 'SIGKILL' });
    const start = stdout.lastIndexOf(marker);
    const end = start < 0 ? -1 : stdout.indexOf('\0', start + marker.length);
    if (end < 0) throw new Error('Missing shell response');
    return stdout.slice(start + marker.length, end).replace(/\n$/, '');
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error('Could not read CODEX_HOME from the login shell. Check the shell startup files or launch with CODEX_HOME set.', { cause: error });
  }
}

async function resolveCodexHome({ env = process.env, home = homedir(), cwd = process.cwd(), platform = process.platform, signal } = {}) {
  let value = env.CODEX_HOME;
  let base = cwd;
  if (!value && platform === 'darwin') {
    value = await shellCodexHome({ env, home, signal });
    base = home;
  }
  if (!value) return path.join(home, '.codex');
  if (value === '~') return home;
  if (value.startsWith('~/') || (path.sep === '\\' && value.startsWith('~\\'))) return path.resolve(home, value.slice(2));
  return path.isAbsolute(value) ? value : path.resolve(base, value);
}

module.exports = { resolveCodexHome };
