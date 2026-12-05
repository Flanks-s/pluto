#!/usr/bin/env node
// S0402-05 (lane pack): fetch the standalone Python the packaged app carries (LANES-S0402 contract 2).
//
//   node tools/pack/fetch-python.mjs [host|darwin-arm64|win32-x64|all] [--force]
//
// Source: GitHub astral-sh/python-build-standalone, `install_only` builds, pinned by release tag and sha256 (the
// digests GitHub reports for the release assets, 2026-12-04). Result: vendor/python/<platform>/python/ (git-ignored),
// the tree electron-builder copies to <resources>/python/ (macOS python/bin/python3, Windows python/python.exe).
// The archive stays in vendor/python/_archives/ so a re-extract never downloads again. Nothing is written outside
// vendor/python/.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const TAG = '20261201';
const VERSION = '3.13.18'; // the minor version Core runs on today (MBP python3 3.13.5)
const BUILDS = {
  'darwin-arm64': {
    triple: 'aarch64-apple-darwin', exe: ['bin', 'python3'], size: 25660261,
    sha256: '2b0c3a141c5af9ea19383ecfc42fd52158e9ef74cfdaf5a18050534436bf27b1',
  },
  'win32-x64': {
    triple: 'x86_64-pc-windows-msvc', exe: ['python.exe'], size: 48616498,
    sha256: 'f8d22ea1ca7274e0f48910911c0082b5b0562b1dd254d1aafa56887a2b4eee10',
  },
};

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const VENDOR = path.join(ROOT, 'vendor', 'python');

const fileName = build => `cpython-${VERSION}+${TAG}-${build.triple}-install_only.tar.gz`;
const urlOf = build => 'https://github.com/astral-sh/python-build-standalone/releases/download/' +
  `${TAG}/${encodeURIComponent(fileName(build))}`;

async function sha256Of(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** The archive, from vendor/python/_archives/ when it is already there and matches, else downloaded once. */
async function archive(build, force) {
  const dir = path.join(VENDOR, '_archives');
  const file = path.join(dir, fileName(build));
  if (!force && existsSync(file) && (await sha256Of(file)) === build.sha256) return file;
  await mkdir(dir, { recursive: true });
  const part = `${file}.part`;
  const url = urlOf(build);
  console.log(`fetch ${url} (${build.size} bytes)`);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status} for ${url}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(part));
  const { size } = await stat(part);
  const digest = await sha256Of(part);
  if (size !== build.size || digest !== build.sha256) {
    await rm(part, { force: true });
    throw new Error(`checksum mismatch for ${fileName(build)}: ${size} bytes, sha256 ${digest}`);
  }
  await rename(part, file);
  return file;
}

/** System tar: bsdtar on macOS and Windows 10+ (System32\tar.exe; Git Bash's GNU tar reads "E:" as a host). */
function untar(file, into) {
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    : '/usr/bin/tar';
  execFileSync(tar, ['-xzf', path.basename(file), '-C', path.relative(path.dirname(file), into)],
    { cwd: path.dirname(file), stdio: 'inherit' });
}

async function fetchOne(platform, force) {
  const build = BUILDS[platform];
  const dest = path.join(VENDOR, platform);
  const stamp = path.join(dest, 'SOURCE.json');
  const exe = path.join(dest, 'python', ...build.exe);
  if (!force && existsSync(exe) && existsSync(stamp)) {
    const seen = JSON.parse(await readFile(stamp, 'utf8'));
    if (seen.sha256 === build.sha256) {
      console.log(`${platform}: up to date (${path.relative(ROOT, exe)})`);
      return;
    }
  }
  const file = await archive(build, force);
  const tmp = `${dest}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  untar(file, tmp);
  if (!existsSync(path.join(tmp, 'python', ...build.exe))) {
    throw new Error(`${platform}: no python/${build.exe.join('/')}`);
  }
  await writeFile(path.join(tmp, 'SOURCE.json'), JSON.stringify({
    source: 'https://github.com/astral-sh/python-build-standalone', tag: TAG, version: VERSION,
    file: fileName(build), url: urlOf(build), sha256: build.sha256, size: build.size,
  }, null, 2) + '\n');
  await rm(dest, { recursive: true, force: true });
  await rename(tmp, dest);
  console.log(`${platform}: ${path.relative(ROOT, exe)}`);
}

const args = process.argv.slice(2);
const force = args.includes('--force');
const which = args.find(a => !a.startsWith('--')) ?? 'host';
const host = `${process.platform}-${process.arch}`;
const platforms = which === 'all' ? Object.keys(BUILDS) : [which === 'host' ? host : which];
for (const p of platforms) {
  if (!BUILDS[p]) {
    console.error(`no pinned Python for ${p} (pinned: ${Object.keys(BUILDS).join(', ')})`);
    process.exit(2);
  }
  await fetchOne(p, force);
}
