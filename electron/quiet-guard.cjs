'use strict';

// The quiet-machine guard at the app's own entry (sprint 261202, OC Main 12-03 01:5x): while someone measures in the
// real window (the QUIET file of tools/quiet.py names its worktree as owner), an app started from any other worktree
// exits at once, whatever script started it. The checkout named by OC_QUIET_MAIN is never
// blocked. OC_QUIET_FILE overrides the file (tests); OC_QUIET_OWNER names an owner this app may run under.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** Why this app must not start (a sentence), or null when it may. `root` is the app's checkout. */
function quietBlocks({ root, env = process.env, home = os.homedir() } = {}) {
  const appRoot = real(root);
  if (env.OC_QUIET_MAIN && appRoot === real(env.OC_QUIET_MAIN)) return null;
  const file = env.OC_QUIET_FILE || path.join(home, '.pluto-dev', 'QUIET');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const owner = /^owner=(.*)$/m.exec(text)?.[1]?.trim() || null;
  if (owner && (real(owner) === appRoot || (env.OC_QUIET_OWNER && real(env.OC_QUIET_OWNER) === real(owner)))) return null;
  return `the machine is held quiet by ${owner ?? '(a file without an owner line)'} (${file}); an app from ${appRoot} does not start`;
}

module.exports = { quietBlocks };
