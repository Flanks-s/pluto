'use strict';
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = __dirname;
const { requestedEdition, outputDir } = require('./tools/pack/edition.cjs');
const EDITION = requestedEdition();
const STAGE = 'out/pack.noindex/stage-dist';
// The publisher text: the Windows uninstall entry's "Publisher", the exe's CompanyName and the copyright line (exe
// LegalCopyright, macOS NSHumanReadableCopyright). The user chose "Pluto" (12-04 19:4x, via OC Main); ids stay
// com.organiccodex.pluto. Change it here only.
const PUBLISHER = 'Pluto';

// getBinariesMirrorUrl (app-builder-lib util/electronGet.js) takes this before github.com; loopback http is allowed.
process.env.ELECTRON_BUILDER_BINARIES_MIRROR = 'http://127.0.0.1:9/oc-pack-no-downloads/';
// Every other variable that redirects these downloads (the same function, binDownload.js getBinFromUrl) goes.
for (const name of ['NPM_CONFIG_ELECTRON_BUILDER_BINARIES_MIRROR', 'npm_config_electron_builder_binaries_mirror',
  'npm_package_config_electron_builder_binaries_mirror', 'NPM_CONFIG_ELECTRON_BUILDER_BINARIES_CUSTOM_DIR',
  'npm_config_electron_builder_binaries_custom_dir', 'npm_package_config_electron_builder_binaries_custom_dir',
  'ELECTRON_BUILDER_BINARIES_CUSTOM_DIR', 'ELECTRON_BUILDER_BINARIES_DOWNLOAD_OVERRIDE_URL']) delete process.env[name];
if (!process.env.ELECTRON_BUILDER_CACHE?.trim()) {
  process.env.ELECTRON_BUILDER_CACHE = path.join(ROOT, 'vendor', 'electron-builder-cache');
}

function targetOf() {
  if (process.platform === 'darwin') return { platform: 'darwin', arch: 'arm64' };
  if (process.platform === 'win32') return { platform: 'win32', arch: 'x64' };
  throw new Error(`pack: no 0.8 target is built on ${process.platform}`);
}

/** The cached official Electron zip for this build, checked against the electron package's own checksums. */
function electronZip({ platform, arch }) {
  const electron = path.join(ROOT, 'node_modules', 'electron');
  const { version } = JSON.parse(fs.readFileSync(path.join(electron, 'package.json'), 'utf8'));
  const name = `electron-v${version}-${platform}-${arch}.zip`;
  const expected = JSON.parse(fs.readFileSync(path.join(electron, 'checksums.json'), 'utf8'))[name];
  if (!expected) throw new Error(`pack: node_modules/electron/checksums.json has no entry for ${name}`);
  const roots = [process.env.electron_config_cache, process.env.npm_config_electron_config_cache,
    platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Caches', 'electron')
      : path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'electron', 'Cache')]
    .filter(Boolean);
  for (const root of roots) {
    let dirs = [];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); }
    catch { continue; }
    for (const dir of ['', ...dirs]) {
      const file = path.join(root, dir, name);
      if (!fs.existsSync(file)) continue;
      const digest = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      if (digest === expected) return file;
      console.warn(`pack: ${file} does not match the electron package's sha256; skipped`);
    }
  }
  throw new Error(`pack: ${name} is not in the local Electron cache (${roots.join(', ')}). ` +
    'Set electron_config_cache to the folder that holds it; this config never downloads Electron.');
}

function checkDist() {
  const stamp = path.join(ROOT, 'dist', 'build.json');
  if (!fs.existsSync(stamp)) throw new Error('pack: dist/build.json is missing; run `npm run build` first');
  const git = args => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  const head = git(['rev-parse', 'HEAD']);
  const { commit, edition } = JSON.parse(fs.readFileSync(stamp, 'utf8'));
  if (commit !== head) {
    throw new Error(`pack: dist/ was built at ${commit}, the tree is ${head}; run \`npm run build\``);
  }
  if (edition !== EDITION) {
    throw new Error(`pack: dist/ is the ${edition ?? 'unknown'} edition, this build is ${EDITION}; ` +
      `run \`npm run pack:${process.platform === 'win32' ? 'win' : 'mac'}${EDITION === 'dist' ? ':dist' : ''}\``);
  }
  const inputs = ['src', 'public', 'index.html', 'vite.config.ts', 'tools/pack/vite-dist.mjs', 'tools/pack/dist-stubs'];
  const dirty = git(['status', '--porcelain', '--', ...inputs]);
  if (dirty) {
    throw new Error(`pack: renderer inputs differ from ${head}; commit them, then \`npm run build\`:\n${dirty}`);
  }
  const built = fs.statSync(stamp).mtimeMs;
  const newer = [];
  const walk = rel => {
    const stat = fs.statSync(path.join(ROOT, rel));
    if (stat.isDirectory()) for (const name of fs.readdirSync(path.join(ROOT, rel))) walk(path.join(rel, name));
    else if (stat.mtimeMs > built) newer.push(rel);
  };
  for (const rel of inputs) if (fs.existsSync(path.join(ROOT, rel))) walk(rel);
  if (newer.length) {
    throw new Error(`pack: ${newer.length} renderer input(s) are newer than dist/ (${newer.slice(0, 5).join(', ')}); ` +
      'run `npm run build`');
  }
  return head;
}

/** The dist edition's staged electron/ and core/ (tools/pack/stage-dist.mjs) must be from this tree and newer than
 *  every file they were made from. */
function checkStage(head) {
  const stamp = path.join(ROOT, STAGE, 'stage.json');
  if (!fs.existsSync(stamp)) throw new Error(`pack: ${STAGE} is missing; run \`npm run pack:…:dist\``);
  const { commit } = JSON.parse(fs.readFileSync(stamp, 'utf8'));
  if (commit !== head) throw new Error(`pack: ${STAGE} was made at ${commit}, the tree is ${head}`);
  const made = fs.statSync(stamp).mtimeMs;
  const newer = [];
  const walk = rel => {
    const stat = fs.statSync(path.join(ROOT, rel));
    if (stat.isDirectory()) for (const name of fs.readdirSync(path.join(ROOT, rel))) walk(path.join(rel, name));
    else if (stat.mtimeMs > made && !/__pycache__|\.pyc$/.test(rel)) newer.push(rel);
  };
  for (const rel of ['electron', 'core', 'tools/pack/stage-dist.mjs', 'tools/pack/strip-py-comments.py']) walk(rel);
  if (newer.length) {
    throw new Error(`pack: ${newer.length} file(s) are newer than ${STAGE} (${newer.slice(0, 5).join(', ')})`);
  }
}

const target = targetOf();
const head = checkDist();
console.log(`pack: edition ${EDITION}; dist/ is the renderer of ${head}`);
if (EDITION === 'dist') checkStage(head);
const python = path.join('vendor', 'python', `${target.platform}-${target.arch}`, 'python');
if (!fs.existsSync(path.join(ROOT, python))) {
  throw new Error(`pack: ${python} is missing; run \`npm run pack:python\` first`);
}

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.organiccodex.pluto',
  productName: 'Pluto',
  copyright: `Copyright © 2026 ${PUBLISHER}`,
  // AppInfo.companyName reads `author.name` (the exe's CompanyName, NSIS's uninstall Publisher); package.json has none.
  // plutoEdition: electron/main.cjs picks the data folders by it; the dist edition also drops the dev description.
  extraMetadata: {
    author: { name: PUBLISHER }, plutoEdition: EDITION, ...(EDITION === 'dist' ? { description: 'Pluto' } : {}),
  },
  directories: { output: outputDir(EDITION), buildResources: 'build' },
  electronDist: electronZip(target),
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  asar: true,
  // Vite has bundled the renderer into dist/; the main process needs only Node builtins and Electron.
  files: ['package.json', 'dist/**/*',
    ...(EDITION === 'dist' ? [{ from: `${STAGE}/electron`, to: 'electron', filter: ['**/*'] }] : ['electron/**/*']),
    '!node_modules/**/*'],
  extraResources: [
    // Lane core's copy of the Core (LANES contract 1); bytecode caches stay out (Core runs with
    // PYTHONDONTWRITEBYTECODE=1, so nothing is written back into the signed bundle either).
    { from: EDITION === 'dist' ? `${STAGE}/core` : 'core', to: 'core',
      filter: ['**/*', '!**/__pycache__/**', '!**/*.pyc', '!**/.DS_Store'] },
    // Python without what Core never uses (Core imports only the standard library, no Tk, pip, venv or headers):
    // Windows debug symbols alone are 86 of its 154 MB.
    { from: python, to: 'python', filter: ['**/*', '!**/*.pdb', '!include/**', '!libs/**', '!share/**', '!Scripts/**',
      '!tcl/**', '!lib/tcl*/**', '!lib/tk*/**', '!lib/itcl*/**', '!lib/thread*/**', '!**/site-packages/pip*/**',
      '!**/{idlelib,tkinter,turtledemo,ensurepip,venv,test}/**', '!**/{_tkinter,_tkinter.*}', '!DLLs/{tcl,tk}*.dll',
      '!lib/python3.*/config-3.*/**', '!bin/{idle,pip,pydoc}*'] },
  ],
  afterPack: './build/after-pack.cjs',
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
  },
  publish: null,
  mac: {
    target: [{ target: 'dmg', arch: ['arm64'] }],
    icon: 'build/icon.icns',
    category: 'public.app-category.developer-tools',
    // Ad-hoc signature (0.8 is not signed or notarized, user 12-04 18:35); arm64 refuses to run unsigned code.
    // Hardened runtime is for notarization only, and with ad-hoc signing it breaks library validation.
    identity: '-',
    hardenedRuntime: false,
    gatekeeperAssess: false,
    notarize: false,
  },
  dmg: {
    artifactName: EDITION === 'self' ? 'Pluto-${version}-self-arm64.${ext}' : 'Pluto-${version}-arm64.${ext}',
    title: 'Pluto ${version}',
    writeUpdateInfo: false,
  },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icon.ico',
    // No certificate: signing is skipped; the exe's icon and version info are still written (resedit).
    signAndEditExecutable: true,
  },
  nsis: {
    artifactName: EDITION === 'self' ? 'Pluto-Setup-${version}-self-x64.${ext}' : 'Pluto-Setup-${version}-x64.${ext}',
    oneClick: true,
    perMachine: false,
    // preInit: a new install goes to %LOCALAPPDATA%\Programs\Pluto, not ...\Programs\<package.json name>.
    include: 'build/installer.nsh',
    allowElevation: false,
    packElevateHelper: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Pluto',
    uninstallDisplayName: 'Pluto ${version}',
    runAfterFinish: true,
    deleteAppDataOnUninstall: false,
    differentialPackage: false,
  },
};
