// Night 12-05 (lane pack): the dist edition's copies of electron/ and core/
// (design/release-08/NIGHT-261205-DECISIONS.md: no personal data in the build for friends).
// electron-builder.config.cjs packs these instead of the tree's folders when PLUTO_EDITION=dist; the self edition
// packs the tree as before. Comments go, code stays:
//   - electron/*.cjs and core/**/*.{mjs,js}: printed back from their syntax tree without comments (oxc, through
//     rolldown/utils, which Vite already brings; no compression, no renaming). quiet-guard.cjs stays out: only an
//     unpackaged run requires it (electron/main.cjs), and it names the user's workspace folder.
//   - core/**/*.py: tools/pack/strip-py-comments.py (tokenize; each file's syntax tree must stay equal).
//   - Core's docs (*.md, ORIGIN-MANIFEST.json) stay out: nothing reads them at run time. Bytecode caches stay out.
// Writes out/pack.noindex/stage-dist/{electron,core} and stage.json ({ commit }), from scratch each time.
//   node tools/pack/stage-dist.mjs          (tools/pack/pack.mjs runs it for dist builds)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { minifySync } from 'rolldown/utils';

const require = createRequire(import.meta.url);
const { vendorPython } = require('./edition.cjs');

export const STAGE = path.join('out', 'pack.noindex', 'stage-dist');
const LEAVE_OUT = [/(^|\/)__pycache__\//, /\.pyc$/, /(^|\/)\.DS_Store$/, /\.md$/i, /^ORIGIN-MANIFEST\.json$/];

function filesUnder(dir, rel = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...filesUnder(dir, child));
    else out.push(child);
  }
  return out.sort();
}

function stripJs(file, source, module) {
  const result = minifySync(path.basename(file), source, {
    module, compress: false, mangle: false, codegen: { removeWhitespace: false, legalComments: 'none' },
  });
  if (result.errors.length) throw new Error(`stage-dist: ${file}: ${result.errors[0].message}`);
  return result.code;
}

export function stageDist(root) {
  const stage = path.join(root, STAGE);
  fs.rmSync(stage, { recursive: true, force: true });
  const counts = { electron: 0, js: 0, py: 0, copied: 0, left: 0 };

  for (const rel of filesUnder(path.join(root, 'electron'))) {
    if (rel === 'quiet-guard.cjs') { counts.left++; continue; }
    const from = path.join(root, 'electron', rel), to = path.join(stage, 'electron', rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (rel.endsWith('.cjs')) {
      fs.writeFileSync(to, stripJs(`electron/${rel}`, fs.readFileSync(from, 'utf8'), false));
      counts.electron++;
    } else {
      fs.copyFileSync(from, to);
      counts.copied++;
    }
  }

  const python = [];
  for (const rel of filesUnder(path.join(root, 'core'))) {
    if (LEAVE_OUT.some(re => re.test(rel))) { counts.left++; continue; }
    const from = path.join(root, 'core', rel), to = path.join(stage, 'core', rel);
    if (rel.endsWith('.py')) { python.push(rel); continue; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (/\.(mjs|js)$/.test(rel)) {
      fs.writeFileSync(to, stripJs(`core/${rel}`, fs.readFileSync(from, 'utf8'), true));
      counts.js++;
    } else {
      fs.copyFileSync(from, to);
      fs.chmodSync(to, fs.statSync(from).mode);
      counts.copied++;
    }
  }
  execFileSync(vendorPython(root), [path.join(root, 'tools', 'pack', 'strip-py-comments.py'), path.join(root, 'core'),
    path.join(stage, 'core'), ...python], { stdio: 'inherit' });
  counts.py = python.length;

  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(stage, 'stage.json'), JSON.stringify({ commit }));
  console.log(`stage-dist: ${STAGE} from ${commit}: electron ${counts.electron} stripped, core ${counts.py} .py + ` +
    `${counts.js} .mjs/.js stripped, ${counts.copied} copied, ${counts.left} left out`);
  return stage;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  stageDist(path.resolve(import.meta.dirname, '..', '..'));
}
