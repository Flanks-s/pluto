// S0402-05 (lane pack): electron-builder afterPack hook, before signing. `electronDist` (the cached official zip,
// electron-builder.config.cjs) skips electron-builder's own clean-up of the stock Electron files, so it is done here:
// Electron's default app (shown only when our app.asar is missing) and its bare `version` file. Then app.asar's dist/
// is checked against the local dist/ byte for byte (the config has already checked dist/ against the git tree).
// Night 12-05 (editions, design/release-08/NIGHT-261205-DECISIONS.md): the packaged package.json's plutoEdition and
// dist/build.json's edition must both be the requested one (PLUTO_EDITION), and a dist build must pass
// tools/pack/scan-personal.py, so personal data fails the build before the app is signed and the dmg or installer made.
'use strict';
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { requestedEdition, vendorPython, FRIENDS_GUIDE } = require('../tools/pack/edition.cjs');

/** One file of an @electron/asar archive, as a Buffer. */
function asarRead(archive, rel) {
  const fd = fs.openSync(archive, 'r');
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const json = Buffer.alloc(head.readUInt32LE(12));
    fs.readSync(fd, json, 0, json.length, 16);
    let node = JSON.parse(json.toString('utf8'));
    for (const part of rel.split('/')) node = node.files?.[part];
    if (!node || node.files || node.unpacked || node.size === undefined) {
      throw new Error(`afterPack: no ${rel} in app.asar`);
    }
    const bytes = Buffer.alloc(node.size);
    if (node.size) fs.readSync(fd, bytes, 0, node.size, 8 + head.readUInt32LE(4) + Number(node.offset));
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

/** Files under `dir` of an asar archive: relative path -> sha256 hex. Format: @electron/asar (Pickle header). */
function asarFiles(archive, dir) {
  const fd = fs.openSync(archive, 'r');
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const headerSize = head.readUInt32LE(4);
    const jsonSize = head.readUInt32LE(12);
    const json = Buffer.alloc(jsonSize);
    fs.readSync(fd, json, 0, jsonSize, 16);
    const base = 8 + headerSize;
    let node = JSON.parse(json.toString('utf8'));
    for (const part of dir.split('/')) node = node.files?.[part];
    if (!node?.files) throw new Error(`afterPack: app.asar has no ${dir}/`);
    const out = new Map();
    const walk = (entry, rel) => {
      if (entry.files) {
        for (const [name, child] of Object.entries(entry.files)) walk(child, rel ? `${rel}/${name}` : name);
      } else if (entry.unpacked) {
        out.set(rel, 'unpacked');
      } else if (entry.size !== undefined) {
        const bytes = Buffer.alloc(entry.size);
        if (entry.size) fs.readSync(fd, bytes, 0, entry.size, base + Number(entry.offset));
        out.set(rel, createHash('sha256').update(bytes).digest('hex'));
      }
    };
    walk(node, '');
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

/** Files under a local folder: relative path (forward slashes) -> sha256 hex. */
function localFiles(root) {
  const out = new Map();
  const walk = rel => {
    const full = path.join(root, rel);
    if (fs.statSync(full).isDirectory()) {
      for (const name of fs.readdirSync(full)) walk(rel ? `${rel}/${name}` : name);
    } else {
      out.set(rel, createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
    }
  };
  walk('');
  return out;
}

exports.default = async function afterPack(context) {
  const { appOutDir, electronPlatformName, packager } = context;
  const resources = electronPlatformName === 'darwin' || electronPlatformName === 'mas'
    ? path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(appOutDir, 'resources');
  for (const file of [path.join(resources, 'default_app.asar'), path.join(appOutDir, 'version')]) {
    fs.rmSync(file, { force: true });
  }
  const archive = path.join(resources, 'app.asar');
  if (!fs.existsSync(archive)) throw new Error(`afterPack: no app.asar in ${resources}`);

  const dist = path.join(packager.projectDir, 'dist');
  const packed = asarFiles(archive, 'dist');
  const local = localFiles(dist);
  const wrong = [];
  for (const [rel, digest] of local) {
    if (packed.get(rel) !== digest) wrong.push(`${rel} (${packed.get(rel) ?? 'missing'})`);
  }
  for (const rel of packed.keys()) if (!local.has(rel)) wrong.push(`${rel} (not in dist/)`);
  if (wrong.length) {
    throw new Error(`afterPack: app.asar's dist/ differs from dist/ in ${wrong.length} file(s): ` +
      wrong.slice(0, 5).join(', '));
  }
  const { commit } = JSON.parse(fs.readFileSync(path.join(dist, 'build.json'), 'utf8'));
  console.log(`  • afterPack: app.asar holds dist/ of ${commit} (${local.size} files, byte for byte)`);

  const edition = requestedEdition();
  const inside = {
    package: JSON.parse(asarRead(archive, 'package.json').toString('utf8')).plutoEdition,
    renderer: JSON.parse(asarRead(archive, 'dist/build.json').toString('utf8')).edition,
  };
  if (inside.package !== edition || inside.renderer !== edition) {
    throw new Error(`afterPack: the ${edition} build holds package.json ${inside.package}, dist/ ${inside.renderer}`);
  }
  console.log(`  • afterPack: edition ${edition} (package.json and dist/build.json)`);
  if (edition !== 'dist') return;
  const app = electronPlatformName === 'darwin' || electronPlatformName === 'mas'
    ? path.join(appOutDir, `${packager.appInfo.productFilename}.app`) : appOutDir;
  // The friends' install guide travels next to the dist packages (tools/pack/pack.mjs copies it), so it is scanned too.
  const guide = path.join(packager.projectDir, FRIENDS_GUIDE);
  if (!fs.existsSync(guide)) throw new Error(`afterPack: ${FRIENDS_GUIDE} is missing`);
  const scan = spawnSync(vendorPython(packager.projectDir),
    [path.join(packager.projectDir, 'tools', 'pack', 'scan-personal.py'), app, '--extra', guide], { stdio: 'inherit' });
  if (scan.status !== 0) {
    throw new Error(`afterPack: the dist build holds personal data or could not be scanned (scan-personal.py exit ` +
      `${scan.status ?? scan.error?.message}); see the lines above`);
  }
};
