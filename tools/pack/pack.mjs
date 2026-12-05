// Night 12-05 (lane pack): the one way to package Pluto 0.8, per edition (design/release-08/NIGHT-261205-DECISIONS.md).
//   npm run pack:mac | pack:win                    the self edition (the user's own build; the default)
//   npm run pack:mac:dist | pack:win:dist          the dist edition (for friends)
//   PLUTO_EDITION=dist npm run pack:mac -- --dir   the same through the environment; other arguments go to
//                                                  electron-builder (here: only the unpacked app)
// Steps: `npm run build` with VITE_PLUTO_EDITION (dist/build.json records the edition); for dist, the staged copies of
// electron/ and core/ (stage-dist.mjs); then electron-builder with electron-builder.config.cjs, which writes to
// out/pack.noindex/<edition>/. build/after-pack.cjs checks the edition inside the app and, for dist, fails the build on
// any personal data (tools/pack/scan-personal.py) before the dmg or installer is made. A dist build then puts the
// friends' install guide (packaging/INSTALL-FRIENDS.md, committed, scanned in afterPack) next to its packages.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { stageDist } from './stage-dist.mjs';

const require = createRequire(import.meta.url);
const { requestedEdition, outputDir, FRIENDS_GUIDE } = require('./edition.cjs');
const ROOT = path.resolve(import.meta.dirname, '..', '..');

function run(label, command, args, env) {
  console.log(`pack: ${label}`);
  const npmCli = command === 'npm' && process.env.npm_execpath;
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, ...args], { cwd: ROOT, env, stdio: 'inherit' })
    : spawnSync([command, ...args].join(' '), { cwd: ROOT, env, stdio: 'inherit', shell: true });
  if (result.status !== 0) {
    console.error(`pack: ${label} failed (${result.status ?? result.signal ?? result.error?.message})`);
    process.exit(result.status || 1);
  }
}

const [target, ...rest] = process.argv.slice(2);
if (target !== 'mac' && target !== 'win') {
  console.error('usage: node tools/pack/pack.mjs mac|win [--edition=self|dist] [electron-builder arguments]');
  process.exit(2);
}
let edition = process.env.PLUTO_EDITION;
const builderArgs = [];
for (const arg of rest) {
  if (arg.startsWith('--edition=')) edition = arg.slice('--edition='.length);
  else if (/^[-\w=.:,]+$/.test(arg)) builderArgs.push(arg);
  else { console.error(`pack: unexpected argument ${JSON.stringify(arg)}`); process.exit(2); }
}
edition = requestedEdition({ PLUTO_EDITION: edition });
const env = { ...process.env, PLUTO_EDITION: edition, VITE_PLUTO_EDITION: edition };
console.log(`pack: Pluto ${target}, edition ${edition}`);
let guide = null;
if (edition === 'dist') {
  const changed = spawnSync('git', ['status', '--porcelain', '--', FRIENDS_GUIDE], { cwd: ROOT, encoding: 'utf8' });
  if (changed.status !== 0 || changed.stdout.trim()) {
    console.error(`pack: commit ${FRIENDS_GUIDE} first (the dist packages carry the committed guide)`);
    process.exit(1);
  }
  guide = fs.readFileSync(path.join(ROOT, FRIENDS_GUIDE));
}
run('npm run build', 'npm', ['run', 'build'], env);
if (edition === 'dist') stageDist(ROOT);
run('electron-builder', 'electron-builder',
  [`--${target}`, '--config', 'electron-builder.config.cjs', ...builderArgs], env);
if (guide) {
  // The bytes afterPack scanned: the guide must not have changed during the build.
  if (!guide.equals(fs.readFileSync(path.join(ROOT, FRIENDS_GUIDE)))) {
    console.error(`pack: ${FRIENDS_GUIDE} changed during the build; run it again`);
    process.exit(1);
  }
  const copy = path.join(ROOT, outputDir(edition), path.basename(FRIENDS_GUIDE));
  fs.writeFileSync(copy, guide);
  console.log(`pack: ${path.relative(ROOT, copy)} (${guide.length} bytes, scanned with the app)`);
}
