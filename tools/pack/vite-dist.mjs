// Night 12-05 (lane pack): what the dist edition's renderer leaves out (design/release-08/NIGHT-261205-DECISIONS.md:
// no mock or seed data and none of the user's names in the build for friends). Build time only, so src/ stays as it
// is and the self edition is unchanged (vite.config.ts adds this plugin only for dist):
// - the mock modules load as empty stand-ins from tools/pack/dist-stubs/ (same exports). The dist edition is packaged,
//   and packaged runs are live only, so mock data never shows there;
// - a few literals that only mock mode or a mock-only check shows are replaced.
// tools/pack/scan-personal.py, run by build/after-pack.cjs on every dist build, is the check that nothing is left.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const STUBS = {
  'src/mock/seed.ts': 'seed.ts',
  'src/mock/engine.ts': 'engine.ts',
  'src/mock/scheduledJobs.ts': 'scheduledJobs.ts',
};
// [file, exact text, replacement]
// The public source carries neutral names already, so there is nothing to replace.
const LITERALS = [];

/** @param {string} root the repo root */
export function distRenderer(root) {
  const rel = id => path.relative(root, id.split('?')[0]).split(path.sep).join('/');
  const unused = new Set(LITERALS.keys());
  return {
    name: 'pluto-dist-renderer',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      const stub = STUBS[rel(id)];
      return stub ? readFileSync(path.join(root, 'tools', 'pack', 'dist-stubs', stub), 'utf8') : null;
    },
    transform(code, id) {
      const file = rel(id);
      let out = code;
      LITERALS.forEach(([target, from, to], i) => {
        if (target !== file || !out.includes(from)) return;
        out = out.split(from).join(to);
        unused.delete(i);
      });
      return out === code ? null : { code: out, map: null };
    },
    buildEnd() {
      for (const i of unused) {
        this.warn(`dist: ${LITERALS[i][0]} no longer holds ${LITERALS[i][1]} (scan-personal.py checks the build)`);
      }
    },
  };
}
