'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const MAX_REPORTS = 20;
const MAX_BYTES = 5_000_000;
const ID = /^\d{13}-[a-f0-9-]{36}$/;
const reasons = new Set([
  'abnormal-exit', 'killed', 'crashed', 'oom', 'launch-failed', 'integrity-failure', 'memory-eviction',
]);
const signals = new Set(['SIGABRT', 'SIGBUS', 'SIGINT', 'SIGKILL', 'SIGPIPE', 'SIGSEGV', 'SIGTERM', 'SIGTRAP', 'SIGHUP']);
const errorNames = new Set(['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'EvalError', 'AggregateError']);
const surfaces = new Set(['main', 'settings', 'stage', 'llHover', 'peek', 'orbMenu', 'splitPick', 'modelPicker',
  'permissionPicker', 'longIndex', 'islandMenu', 'customize', 'islandDetails']);
const actions = new Set(['Open orb detail', 'Open model picker', 'Open Dock orb', 'Open Settings']);
const appRoot = path.join(__dirname, '..');

function appCommit(app) {
  let commit;
  try {
    commit = app.isPackaged
      ? JSON.parse(fs.readFileSync(path.join(appRoot, 'dist', 'build.json'), 'utf8')).commit
      : execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
        cwd: appRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500,
      }).trim();
  } catch { /* The source or build metadata may be unavailable. */ }
  return typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit) ? commit : null;
}

function exitDetails({ reason, exitCode, signal }) {
  return {
    reason: reasons.has(reason) ? reason : 'unexpected-exit',
    exitCode: Number.isSafeInteger(exitCode) ? exitCode : null,
    signal: signals.has(signal) ? signal : null,
  };
}

function stackReader() {
  const mainFiles = new Set(fs.readdirSync(__dirname).filter(file => /^[a-z-]+\.cjs$/.test(file)));
  const sourceFiles = path.join(appRoot, 'src');
  const assetsDir = path.join(appRoot, 'dist', 'assets');
  const assets = new Set(fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).filter(file => /^index-[\w-]+\.js$/.test(file)) : []);
  // Copy only source locations that belong to the app. V8 messages, function names,
  // external filenames, query strings and React's component stack can carry user data.
  return (stack, pageUrl) => {
    if (typeof stack !== 'string') return [];
    const frames = [];
    for (const line of stack.slice(0, 16000).split('\n')) {
      const offset = /^\s+at (?:.*? \((.+)\)|(.+))$/.exec(line);
      const match = offset && /^(.+):(\d{1,7}):(\d{1,6})$/.exec(offset[1] ?? offset[2]);
      if (!match) continue;
      let [, source, row, col] = match;
      if (pageUrl) {
        const base = new URL(pageUrl);
        let url;
        try { url = new URL(source); } catch { continue; }
        if (url.protocol !== base.protocol || url.host !== base.host) continue;
        source = url.pathname;
        if (base.protocol === 'app:' && source.startsWith('/assets/') && assets.has(source.slice(8))) {
          source = source.slice(1);
        } else if (base.protocol === 'http:' && /^\/src\/(?:[\w-]+\/)*[\w-]+\.tsx?$/.test(source) &&
            fs.existsSync(path.join(sourceFiles, source.slice(5)))) {
          source = source.slice(1);
        } else continue;
      } else {
        const file = path.basename(source);
        if (source === path.join(__dirname, file) && mainFiles.has(file)) source = `electron/${file}`;
        else if (!/^node:internal\/(?:timers|process\/task_queues|modules\/cjs\/loader)$/.test(source)) continue;
      }
      frames.push(`${source}:${row}:${col}`);
      if (frames.length === 12) break;
    }
    return frames;
  };
}

function createCrashLog(app, directory) {
  const readStack = stackReader();
  const appInfo = { version: app.getVersion(), commit: appCommit(app) };
  const system = { platform: process.platform, version: process.getSystemVersion?.() ?? os.release() };
  let lastStamp = 0;

  function files() {
    try {
      return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const match = /^(.*?)(\.seen)?\.json$/.exec(entry.name);
        if (!entry.isFile() || !match || !ID.test(match[1])) return [];
        const file = path.join(directory, entry.name);
        return [{ id: match[1], seen: Boolean(match[2]), file, size: fs.statSync(file).size }];
      }).sort((a, b) => b.id.localeCompare(a.id));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  function prune() {
    let count = 0;
    let bytes = 0;
    for (const item of files()) {
      if (++count > MAX_REPORTS || (bytes += item.size) > MAX_BYTES) fs.unlinkSync(item.file);
    }
  }

  function find(id) {
    return typeof id === 'string' && ID.test(id) ? files().find(item => item.id === id) : undefined;
  }

  function markSeen(item) {
    if (item && !item.seen) fs.renameSync(item.file, path.join(directory, `${item.id}.seen.json`));
  }

  return {
    directory,
    record({ process: which, event, surface, errorName, stack, pageUrl, exit, core, recentActions }) {
      const time = new Date();
      lastStamp = Math.max(time.getTime(), lastStamp + 1);
      const id = `${lastStamp}-${randomUUID()}`;
      const report = {
        time: time.toISOString(),
        app: appInfo,
        os: system,
        process: which,
        event,
        ...(surfaces.has(surface) ? { surface } : {}),
        error: exit ? exitDetails(exit) : { name: errorNames.has(errorName) ? errorName : 'Error' },
        stack: readStack(stack, pageUrl),
        recentActions: recentActions.filter(action => actions.has(action)).slice(-6),
        core,
      };
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const temp = path.join(directory, `.${id}.tmp`);
      try {
        fs.writeFileSync(temp, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        fs.renameSync(temp, path.join(directory, `${id}.json`));
      } finally {
        fs.rmSync(temp, { force: true });
      }
      prune();
    },
    list() { return files().map(({ id, seen }) => ({ id, seen })); },
    view(id) {
      const item = find(id);
      if (!item) return null;
      const json = fs.readFileSync(item.file, 'utf8');
      markSeen(item);
      return json;
    },
    dismiss(id) { markSeen(find(id)); },
    delete(id) {
      const item = find(id);
      if (item) fs.unlinkSync(item.file);
    },
    deleteAll() {
      for (const item of files()) fs.unlinkSync(item.file);
    },
  };
}

module.exports = { createCrashLog, reasons, actions };
