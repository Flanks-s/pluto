import { defineConfig } from 'vite';
import { execFileSync } from 'node:child_process';
import react from '@vitejs/plugin-react';
import { distRenderer } from './tools/pack/vite-dist.mjs';

// The quiet-machine guard (tools/quiet.py, sprint 261202): no build or dev server while another worktree measures in
// the real window; it waits (every 5 s, at most 30 min) and then gives up.
function quietGuard() {
  try {
    execFileSync('python3', [`${import.meta.dirname}/tools/quiet.py`, 'wait', '--root', import.meta.dirname, '--what', 'vite'],
      { stdio: 'inherit' });
  } catch (error) {
    if ((error as { status?: number }).status === 3) throw new Error('quiet: the machine is still held quiet after 30 min');
    // python3 missing or the guard itself failing must not stop a build
  }
}

// Night 12-05 (lane pack): the edition, self (the default) or dist (design/release-08/NIGHT-261205-DECISIONS.md).
// tools/pack/pack.mjs sets VITE_PLUTO_EDITION; the renderer reads it only through src/edition.ts. dist/build.json
// records it for the pack checks. The dist build has no source maps (they carry every source file and its comments)
// and leaves the mock data out (tools/pack/vite-dist.mjs).
function edition(): 'self' | 'dist' {
  const { VITE_PLUTO_EDITION: vite, PLUTO_EDITION: pack } = process.env;
  if (vite && pack && vite !== pack) throw new Error(`VITE_PLUTO_EDITION=${vite} but PLUTO_EDITION=${pack}`);
  const value = vite || pack || 'self';
  if (value !== 'self' && value !== 'dist') throw new Error(`PLUTO_EDITION must be self or dist, not ${value}`);
  return value;
}
const EDITION = edition();

// Relative base so dist/index.html also loads from file:// inside Electron.
export default defineConfig(() => (quietGuard(), {
  base: './',
  define: { 'import.meta.env.VITE_PLUTO_EDITION': JSON.stringify(EDITION) },
  // Per-worktree cache: lanes share node_modules through a junction, so the cache must not live in it.
  cacheDir: '.vite',
  plugins: [react(), ...(EDITION === 'dist' ? [distRenderer(import.meta.dirname)] : []), {
    name: 'oc-build-commit',
    apply: 'build',
    generateBundle() {
      let commit = null;
      try {
        commit = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
          cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
      } catch { /* The checkout may be a source archive. */ }
      this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ commit, edition: EDITION }) });
    },
  }],
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  build: { outDir: 'dist', sourcemap: EDITION === 'self', target: 'chrome130' },
}));
