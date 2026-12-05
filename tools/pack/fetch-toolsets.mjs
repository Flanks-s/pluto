#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const BASE = 'https://github.com/electron-userland/electron-builder-binaries/releases/download';
const FILES = {
  darwin: [
    { release: 'dmg-builder@1.2.5', file: 'dmgbuild-bundle-arm64-75c8a6c.tar.gz', size: 22995919,
      sha256: '793404d0c96687e27d5ee40a668d498c92e36a64d6c2906df511031adb33cbeb' },
  ],
  win32: [
    { release: '7zip@1.0.0', file: '7zip-win-x64.tar.gz', size: 491982,
      sha256: 'be071f15bd6da2f78fe81c6ddef2009b0c4d8a51f36b780cb806c7e6df95e1b3' },
    { release: 'nsis-3.0.4.1', file: 'nsis-3.0.4.1.7z', size: 1287512,
      sha256: '9877df902530f96357d13a7a31ae2b9df67f48b11ffc9a1700a7c961574ec5fa' },
    { release: 'nsis-resources-3.4.1', file: 'nsis-resources-3.4.1.7z', size: 730800,
      sha256: '593a9a92ef958321293ac6a2ee61e64bf1bd543142a5bd6b3d310709cc924103' },
  ],
};

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const CACHE = process.env.ELECTRON_BUILDER_CACHE?.trim() || path.join(ROOT, 'vendor', 'electron-builder-cache');

async function sha256Of(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

async function seed({ release, file, size, sha256 }) {
  const dest = path.join(CACHE, release, file);
  if (existsSync(dest) && (await sha256Of(dest)) === sha256) {
    console.log(`cached ${release}/${file}`);
    return;
  }
  await mkdir(path.dirname(dest), { recursive: true });
  const url = `${BASE}/${encodeURIComponent(release)}/${file}`;
  const part = `${dest}.part`;
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status} for ${url}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(part));
  const got = (await stat(part)).size;
  const digest = await sha256Of(part);
  if (got !== size || digest !== sha256) {
    await rm(part, { force: true });
    throw new Error(`checksum mismatch for ${file}: ${got} bytes, sha256 ${digest}`);
  }
  await rename(part, dest);
  console.log(`fetched ${url} ${got} bytes sha256 ${digest} OK -> ${dest}`);
}

const which = process.argv[2] ?? 'host';
const platform = which === 'host' ? process.platform : which;
if (!FILES[platform]) {
  console.error(`nothing cleared for ${platform} (cleared: ${Object.keys(FILES).join(', ')})`);
  process.exit(2);
}
for (const entry of FILES[platform]) await seed(entry);
