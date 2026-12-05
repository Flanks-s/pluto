// Night 12-05 (lane pack): the two Pluto 0.8 editions (design/release-08/NIGHT-261205-DECISIONS.md), shared by the
// pack entry (tools/pack/pack.mjs), electron-builder.config.cjs and build/after-pack.cjs. vite.config.ts reads the
// same variable for the renderer (src/edition.ts).
//   self  the user's own build, the default: the data folders of every build before it.
//   dist  for friends: onboarding, no mock data, no personal data, its own data folder (<appData>/Pluto).
'use strict';
const path = require('node:path');

const EDITIONS = ['self', 'dist'];

/** PLUTO_EDITION: self (also when unset or empty) or dist. Anything else stops the build. */
function requestedEdition(env = process.env) {
  const value = String(env.PLUTO_EDITION ?? '').trim() || 'self';
  if (!EDITIONS.includes(value)) throw new Error(`PLUTO_EDITION must be self or dist, not ${JSON.stringify(value)}`);
  return value;
}

/** The pinned Python the app ships (npm run pack:python), used at build time too, the same on both build hosts. */
function vendorPython(root) {
  return process.platform === 'win32'
    ? path.join(root, 'vendor', 'python', 'win32-x64', 'python', 'python.exe')
    : path.join(root, 'vendor', 'python', `${process.platform}-${process.arch}`, 'python', 'bin', 'python3');
}

/** Where electron-builder writes an edition's packages (`.noindex`: out of Spotlight, H08-01). */
function outputDir(edition) {
  return `out/pack.noindex/${edition}`;
}

/** The friends' install guide: scanned with the dist app (afterPack) and copied next to the dist packages. */
const FRIENDS_GUIDE = 'packaging/INSTALL-FRIENDS.md';

module.exports = { EDITIONS, requestedEdition, vendorPython, outputDir, FRIENDS_GUIDE };
