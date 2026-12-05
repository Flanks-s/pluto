'use strict';

const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { access, mkdir, mkdtemp, readFile, realpath, stat } = require('node:fs/promises');
const { createServer } = require('node:net');
const { homedir, userInfo } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { resolveCodexHome } = require('./codex-home.cjs');
const { CoreError, createTransport, readRequest } = require('./core-transport.cjs');
const { CoreWrites } = require('./core-writes.cjs');
const { generateSummary } = require('./core-summary.cjs');
const { generateIndexSummary } = require('./core-index.cjs');
const { translateError } = require('./core-error.cjs');
const { CoreTitleJobs } = require('./core-title-jobs.cjs');
const { coreRuntime, corePython, findCodex } = require('./core-locate.cjs');

const port = 18795;
const healthRequest = { method: 'GET', path: '/health' };
const digestEvent = event => createHash('sha256').update(JSON.stringify(event)).digest('hex');
// S0402-08 (LANES-S0402 contract 4): why the live Core is or is not usable, for the first-run screen.
const STATUS_REASONS = new Set(['ok', 'codex-missing', 'not-signed-in', 'core-failed', 'python-missing', 'starting']);
const structuredWrites = new Map([['summary/generate', generateSummary], ['index/summarize', generateIndexSummary],
  ['error/translate', translateError]]);

/** The app's own data folder for Core and its jobs: ~/Library/Application Support/Organic Codex WebUI on macOS,
 *  %APPDATA%\\Organic Codex WebUI on Windows (LANES-S0402 contract 6: the name stays whatever the product is called).
 *  The dist edition passes its own folder name, Pluto (electron/main.cjs APP_DATA_FOLDERS, night 12-05). */
function appDataDir(env, home, platform, folder = 'Organic Codex WebUI') {
  const base = platform === 'win32' ? env.APPDATA || path.join(home, 'AppData', 'Roaming') :
    path.join(home, 'Library', 'Application Support');
  return path.join(base, folder);
}

/** A test run: node --test (its child processes have NODE_TEST_CONTEXT), or tools/test-sandbox.mjs's flag. */
function underTest(env) {
  return Boolean(env.OC_TEST_SANDBOX || process.env.OC_TEST_SANDBOX || process.env.NODE_TEST_CONTEXT ||
    process.execArgv.includes('--test'));
}

function guardTestData(folder, env) {
  if (!underTest(env)) return;
  if (!env.OC_TEST_SANDBOX && !process.env.OC_TEST_SANDBOX) {
    throw new Error('A test reached the Core options without tools/test-sandbox.mjs: import it first.');
  }
  let profile;
  try { profile = userInfo().homedir; } catch { /* no account entry: the APPDATA check still runs */ }
  const real = [env.OC_TEST_REAL_APPDATA, process.env.OC_TEST_REAL_APPDATA,
    ...(profile ? [path.join(profile, 'Library', 'Application Support'), path.join(profile, 'AppData', 'Roaming'),
      path.join(profile, '.config')] : [])].filter(Boolean);
  const hit = real.find(root => {
    const relative = path.relative(path.resolve(root), path.resolve(folder));
    return !relative.startsWith('..') && !path.isAbsolute(relative);
  });
  if (hit) throw new Error(`Test run: refusing the app data folder ${folder}, inside the user's real ${hit}.`);
}

function coreOptions(argv, env = process.env, home = homedir(), offscreen = argv.includes('--offscreen'),
  platform = process.platform, appFolder = undefined) {
  const live = argv.includes('--live-core');
  const urlIndex = argv.findIndex(arg => arg === '--core-url' || arg.startsWith('--core-url='));
  if (argv.includes('--mock') && live) throw new Error('Choose either --mock or --live-core.');
  if (!live) {
    if (urlIndex >= 0) throw new Error('--core-url requires --live-core.');
    return null;
  }
  const mode = env.OC_CORE_READ_ONLY === '1' ? 'read-only' :
    env.OC_CORE_WRITE_THREADS === 'allowlist' ? 'allowlist' : offscreen ? 'read-only' : 'live';

  const resolveHome = signal => resolveCodexHome({ env, home, signal });
  const appData = appDataDir(env, home, platform, appFolder);
  guardTestData(appData, env);
  const summary = { env, home, dataDir: path.join(appData, 'Summary') };
  if (urlIndex >= 0) {
    const arg = argv[urlIndex];
    const raw = arg === '--core-url' ? argv[urlIndex + 1] : arg.slice('--core-url='.length);
    let url;
    try { url = new URL(raw); } catch { /* validated below */ }
    if (!url || url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash || !url.port) {
      throw new Error('--core-url requires an HTTP loopback origin with an explicit port.');
    }
    if (['18793', '18794'].includes(url.port)) throw new Error('Core ports 18793 and 18794 are reserved.');
    if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
    if (mode === 'allowlist') throw new Error('The write allow-list requires a WebUI-owned Core.');
    return { base: url, own: false, mode, resolveCodexHome: resolveHome, summary };
  }

  const localPort = Number(env.OC_CORE_PORT ?? port);
  if (!Number.isInteger(localPort) || localPort < 1024 || localPort > 65535 || [18793, 18794].includes(localPort)) {
    throw new Error('OC_CORE_PORT must be an unreserved loopback port.');
  }
  // S0402-06: OC_CORE_RUNTIME, then the packaged <resources>/core, then the repo's core/ (core-locate.cjs).
  const runtime = coreRuntime({ env, home });
  // S0402-06: the packaged app (its own Core in <resources>/core; packaged builds pass no OC_* variables) takes a
  // free port when 18795 is busy. Dev keeps 18795 / OC_CORE_PORT and says the port is in use.
  const portFallback = runtime.source === 'packaged' && env.OC_CORE_PORT === undefined;
  const testHomeArg = argv.find(arg => arg.startsWith('--test-home='))?.slice('--test-home='.length);
  const testTitles = mode === 'allowlist' && env.OC_CORE_TEST_TITLES === '1';
  const roundsFile = path.resolve(env.OC_CORE_ROUNDS_FILE ?? 'runs/S29-12/real-rounds.tsv');
  const titlesDir = testTitles ? path.join(path.dirname(roundsFile), 'test-titles') :
    path.join(path.dirname(summary.dataDir), 'Titles');
  return {
    base: new URL(`http://127.0.0.1:${localPort}/`), own: true, mode, portFallback,
    ...(testHomeArg ? { testHome: path.resolve(testHomeArg) } : {}),
    codexHomeFrom: env.CODEX_HOME ? 'CODEX_HOME' : platform === 'darwin' ? 'login shell or ~/.codex' : '~/.codex',
    roundsFile,
    roundsLimit: env.OC_CORE_ROUNDS_LIMIT === '3' ? 3 : undefined,
    summary,
    testTitles,
    titles: mode === 'live' || testTitles ? { ...summary, dataDir: titlesDir } : undefined,
    script: path.join(runtime.dir, 'core.py'),
    runtimeSource: runtime.source,
    python: corePython({ env, home, platform }),
    platform,
    dataDir: path.join(appData, 'Core'),
    defaultCodexHome: path.join(home, '.codex'),
    resolveCodexHome: resolveHome,
  };
}

function checkPort(base) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', error => reject(error.code === 'EADDRINUSE'
      ? new Error(`Core port ${base.port} is already in use. Choose an explicit --core-url to attach to a running Core.`)
      : error));
    probe.listen({ host: base.hostname, port: Number(base.port), exclusive: true }, () => {
      probe.close(error => error ? reject(error) : resolve());
    });
  });
}

/** A port that is free on `host` now: `wanted`, or with 0 one the OS assigns; undefined when it is taken (or
 *  excluded: Windows reserves ranges for Hyper-V, EACCES). */
function freePort(host, wanted) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', error => ['EADDRINUSE', 'EACCES'].includes(error.code) ? resolve(undefined) : reject(error));
    probe.listen({ host, port: wanted, exclusive: true }, () => {
      const { port: found } = probe.address();
      probe.close(error => error ? reject(error) : resolve(found));
    });
  });
}

const RESERVED_PORTS = new Set([18793, 18794]);

/** The real path of `file` (junctions and symlinks resolved), also when its last parts do not exist yet. */
async function realPath(file) {
  const parts = [];
  let current = path.resolve(file);
  for (;;) {
    try { return path.join(await realpath(current), ...parts); } catch { /* look one folder up */ }
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(file);
    parts.unshift(path.basename(current));
    current = parent;
  }
}

/** `file` is `folder` or inside it, after both are resolved to their real paths. */
async function isInside(file, folder) {
  const relative = path.relative(await realPath(folder), await realPath(file));
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

function checkHealth(health) {
  if (health?.name !== 'Organic Codex Core' || typeof health.instanceId !== 'string' ||
      !Number.isSafeInteger(health.pid) || typeof health.version !== 'string' ||
      !Number.isSafeInteger(health.lastEventId) || health.lastEventId < 0) {
    throw new CoreError('The endpoint did not identify itself as Organic Codex Core.');
  }
  return health;
}

class CoreService {
  #stop = new AbortController();
  #startup;
  #restart;
  #attachedReplacement = false;
  #child;
  #exited;
  #instance;
  #health;
  #watchSignal;
  #streamConnected = false;
  #closing;
  #dataDir;
  #codexHome;
  #codexHomeLookup;
  #workRoot;
  #writes;
  #summaries = new Set();
  #titles;
  #titleHome;
  #status = { reason: 'starting' };
  #statusListeners = new Set();
  #accountCheck;
  #wake = new AbortController();
  #retiring = false;
  #configuredPort;

  constructor(options, log = console.log, onUnexpectedExit) {
    this.options = options;
    this.log = log;
    this.onUnexpectedExit = onUnexpectedExit;
    this.transport = createTransport(options.base, log);
    this.#configuredPort = Number(options.base.port);
    this.#writes = new CoreWrites(options.mode ?? 'read-only', options.roundsFile, log, options.roundsLimit, options.testTitles);
    if (options.own && options.titles && (options.mode === 'live' || options.mode === 'allowlist' && options.testTitles)) {
      this.#titles = new CoreTitleJobs({ options: options.titles, coreDir: options.dataDir, test: options.testTitles,
        access: () => this.#titleAccess(), signal: this.#stop.signal, log });
    }
  }

  codexHome() {
    return this.#codexHomeLookup ??= this.options.resolveCodexHome(this.#stop.signal).then(home => {
      this.#codexHome = home;
      return home;
    });
  }

  /** S0402-08 (LANES-S0402 contract 4): `{ reason, detail? }`. `reason` is one of ok, codex-missing, not-signed-in,
   *  core-failed, python-missing, starting; `detail` (core-failed and python-missing only) is for logs, not for the
   *  user. */
  status() {
    return { ...this.#status };
  }

  /** Settings › Organic › Chat titles from the WebUI window: `{ fresh, backfill }` (CoreTitleJobs.policy). Without
   *  title jobs (mock, read-only) it is a no-op. */
  setTitlePolicy(policy) {
    if (!policy || typeof policy !== 'object') return;
    this.#titles?.policy({ fresh: policy.fresh !== false, backfill: policy.backfill === true });
  }

  /** Calls `listener(status)` on every change; returns the unsubscribe function. */
  onStatus(listener) {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  /** The first-run screen's "Try again": launch again after codex-missing, python-missing or core-failed (the user
   *  installed something or the Core died); after not-signed-in, stop the Core and start a new one, which reads the
   *  official app's sign-in again. */
  retry() {
    if (this.#stop.signal.aborted) return this.status();
    const { reason } = this.#status;
    if (reason === 'not-signed-in') {
      if (this.options.own && this.#alive() && !this.#retiring) {
        this.#retiring = true;
        this.#setStatus('starting');
        void this.#stopChild().catch(error => this.log(`OC_CORE_RETRY_STOP ${error.message}`)).finally(() => {
          this.#retiring = false;
          if (this.#stop.signal.aborted) return;
          this.#startup = undefined;
          this.#restart = undefined;
          this.#attachedReplacement = false;
          this.#health = undefined;
          this.#wakeWatch();
        });
        return this.status();
      }
      void this.#checkAccount();
    } else if (['codex-missing', 'python-missing', 'core-failed'].includes(reason) && this.options.own && !this.#alive()) {
      this.#startup = undefined;
      this.#restart = undefined;
      this.#attachedReplacement = false;
      this.#setStatus('starting');
    }
    this.#wakeWatch();
    return this.status();
  }

  #wakeWatch() {
    const wake = this.#wake;
    this.#wake = new AbortController();
    wake.abort();
  }

  #setStatus(reason, detail) {
    if (!STATUS_REASONS.has(reason)) reason = 'core-failed';
    const next = { reason, ...(detail && (reason === 'core-failed' || reason === 'python-missing')
      ? { detail: String(detail).slice(0, 300) } : {}) };
    if (next.reason === this.#status.reason && next.detail === this.#status.detail) return;
    this.#status = next;
    this.log(`OC_CORE_STATUS ${next.reason}${next.detail ? ` ${JSON.stringify(next.detail)}` : ''}`);
    for (const listener of this.#statusListeners) {
      try { listener(this.status()); } catch { /* A closed window's listener must not stop the others. */ }
    }
  }

  // Signed in = the App Server reports an account (account/read without a token refresh: a local read, no request
  // to OpenAI). A Core whose App Server needs no OpenAI auth (another model provider) counts as signed in.
  // An attached Core (--core-url: a dev or test tool runs it and owns its sign-in) is ok once its App Server is
  // connected, without the extra read.
  #checkAccount() {
    if (this.#accountCheck || this.#stop.signal.aborted) return this.#accountCheck;
    if (!this.options.own) {
      this.#setStatus('ok');
      return;
    }
    return this.#accountCheck = (async () => {
      try {
        await Promise.resolve();
        const reply = await this.transport.json({ method: 'POST', path: '/rpc',
          body: { method: 'account/read', params: { refreshToken: false } } },
        { signal: this.#stop.signal, timeout: 5000, purpose: 'status' });
        if (this.#stop.signal.aborted) return;
        const signedIn = Boolean(reply?.account && typeof reply.account === 'object') || reply?.requiresOpenaiAuth === false;
        this.#setStatus(signedIn ? 'ok' : 'not-signed-in');
      } catch (error) {
        // The account could not be read: the Core answers, so treat it as usable and say why in the log.
        if (!this.#stop.signal.aborted) {
          this.log(`OC_CORE_ACCOUNT_UNREADABLE ${error.message}`);
          if (this.#status.reason === 'starting') this.#setStatus('ok');
        }
      } finally { this.#accountCheck = undefined; }
    })();
  }

  info() {
    const owned = this.#health ? this.#matchesChild(this.#health) : this.options.own && (!this.#startup || this.#alive());
    const reportedHome = this.#health?.codexHome;
    const codexHome = typeof reportedHome === 'string' && reportedHome ? reportedHome : owned && this.#health?.backendConnected
      && this.#codexHome === this.options.defaultCodexHome ? this.#codexHome : undefined;
    return { port: Number(this.options.base.port), owned, local: this.options.own,
      readOnly: this.#writes.mode === 'read-only' || (this.#writes.mode === 'allowlist' && !owned), writeMode: this.#writes.mode,
      ...(codexHome ? { codexHome } : {}),
      ...(this.#writes.mode === 'allowlist' ? { writeThreads: this.#writes.created } : {}) };
  }

  crashState() {
    const exited = this.#child && !this.#alive() && !this.#attachedReplacement;
    return {
      mode: 'live-core',
      ownership: this.options.own && !this.#attachedReplacement ? 'owned' : 'attached',
      state: this.#stop.signal.aborted ? 'stopping' : exited ? 'exited' : this.#streamConnected ? 'connected' :
        this.#health?.backendConnected ? 'ready' : this.#startup ? 'connecting' : 'idle',
    };
  }

  debugCrash() {
    if (this.#alive()) this.#child.kill('SIGKILL');
  }

  stopAfterMainFault() {
    if (!this.#alive()) return;
    if (process.platform === 'win32') this.#child.kill();
    else process.kill(-this.#child.pid, 'SIGTERM');
  }

  async write(input, cancellation) {
    const health = this.#health;
    const requireWriteTarget = () => {
      if ((this.#watchSignal && !this.#streamConnected) || (health && this.#health?.instanceId !== health.instanceId) ||
          (this.#writes.mode === 'allowlist' && !this.#matchesChild(this.#health))) {
        throw new CoreError('Core is reconnecting or is no longer owned by this window.', { code: 'CORE_NOT_READY', requestSent: false });
      }
    };
    const summaryJob = structuredWrites.get(input?.body?.method);
    if (input?.method === 'POST' && input.path === '/rpc' && summaryJob) {
      if (this.#writes.mode !== 'live') {
        throw new CoreError('This background request requires writable live Core.',
          { code: this.#writes.mode === 'read-only' ? 'READ_ONLY' : 'WRITE_TARGET', requestSent: false });
      }
      const admit = () => {
        try { this.#requireReady(); requireWriteTarget(); }
        catch (error) { throw new CoreError(error.message, { code: 'CORE_NOT_READY', requestSent: false }); }
      };
      admit();
      const job = summaryJob(input.body.params, {
        ...this.options.summary, signal: cancellation ? AbortSignal.any([this.#stop.signal, cancellation]) : this.#stop.signal,
        admit, log: this.log,
        resolveHome: signal => this.#codexHome ?? this.options.resolveCodexHome(signal),
      });
      this.#summaries.add(job);
      try { return await job; }
      finally { this.#summaries.delete(job); }
    }
    if (this.#writes.mode !== 'read-only') requireWriteTarget();
    return this.#writes.run(input, {
      workRoot: this.#workRoot,
      health: async () => {
        const current = await this.request(healthRequest);
        if (health && current.instanceId !== health.instanceId) {
          throw new CoreError('Core changed while checking the approval.', { code: 'CORE_NOT_READY', requestSent: false });
        }
        return current;
      },
      json: async request => {
        const send = async () => {
          try { await this.#requireReady(); requireWriteTarget(); }
          catch (error) { throw new CoreError(error.message, { code: 'CORE_NOT_READY', requestSent: false }); }
          return this.transport.json(request, { signal: this.#stop.signal, timeout: 95_000, purpose: 'write' });
        };
        if (!this.#titles) return send();
        const { method, params } = request.body;
        if (method === 'thread/name/set') return this.#titles.rename(params.threadId, send);
        if (method === 'turn/start') return this.#titles.start(params, send);
        const reply = await send();
        if (method === 'thread/start') this.#titles.created(reply?.thread);
        return reply;
      },
    });
  }

  // Private background admission. Renderer writes cannot select this path or
  // provide a candidate, generated title, home, or expected Core instance.
  async #titleAccess() {
    const health = this.#health;
    const codexHome = this.info().codexHome;
    if (!this.#matchesChild(health) || !health.backendConnected || !codexHome) throw new Error('No owned title scope.');
    const home = await realpath(codexHome);
    this.#titleHome ??= home;
    if (home !== this.#titleHome) throw new Error('The title home no longer matches the Core launch.');
    const instance = health.instanceId;
    const check = async (signal = this.#stop.signal) => {
      const current = await this.#probe(signal);
      if (!this.#matchesChild(current) || current.instanceId !== instance || !current.backendConnected ||
          await realpath(current.codexHome ?? codexHome) !== home) throw new Error('The title Core scope changed.');
      signal.throwIfAborted();
    };
    const json = (request, signal = this.#stop.signal) => {
      this.#stop.signal.throwIfAborted();
      if (!this.#matchesChild(this.#health) || this.#health.instanceId !== instance || !this.#health.backendConnected) {
        throw new Error('The title Core scope is unavailable.');
      }
      return this.transport.json(request, { signal, timeout: 5000, purpose: 'title' });
    };
    const rpc = (method, params, signal) => json({ method: 'POST', path: '/rpc', body: { method, params } }, signal);
    return {
      home, instance, check, rpc,
      session: async (id, signal) => (await json({ method: 'GET', path: '/sessions' }, signal)).find(session => session.id === id),
      read: async (threadId, signal) => (await rpc('thread/read', { threadId, includeTurns: false }, signal)).thread,
      save: (threadId, name, signal) => {
        if (this.#writes.mode === 'allowlist' && !this.#writes.created.includes(threadId)) {
          throw new Error('Test titles require a new thread created by this process.');
        }
        return rpc('thread/name/set', { threadId, name }, signal);
      },
    };
  }

  // Host-only, called by the purpose-specific Settings IPC. Never hands the renderer an RPC or file path.
  async withSettings(write, operation) {
    const signal = this.#stop.signal;
    const initial = await this.#probe(signal);
    if (!initial.backendConnected) throw new Error('Core is waiting for its App Server.');
    const info = this.info();
    const writable = this.#writes.mode === 'live' && (!this.#watchSignal || this.#streamConnected);
    const reportedHome = initial.codexHome ?? (info.owned ? info.codexHome : undefined);
    const admit = async () => {
      const health = await this.#probe(signal);
      if (health.instanceId !== initial.instanceId || health.codexHome !== initial.codexHome || !health.backendConnected ||
          (write && this.#watchSignal && !this.#streamConnected)) {
        throw new Error('Core changed or disconnected. Reload Settings before continuing.');
      }
    };
    if (write && !writable) throw new Error('Settings writes require connected, writable live Core.');
    const rpc = async (method, params) => {
      await admit();
      return this.transport.json({ method: 'POST', path: '/rpc', body: { method, params } },
        { signal, timeout: 95_000, purpose: 'settings' });
    };
    const fileHome = async () => {
      const local = await this.codexHome();
      if (reportedHome) {
        if (path.resolve(reportedHome) === path.resolve(local)) return local;
      } else {
        // Older attached Core versions only expose the App Server home in its user config layer.
        const read = await rpc('config/read', { includeLayers: true });
        const layer = read.layers?.find(layer => layer.name?.type === 'user' && !layer.name.profile);
        if (layer && path.resolve(layer.name.file) === path.join(path.resolve(local), 'config.toml')) return local;
      }
      throw new Error('Core did not confirm the local Codex home.');
    };
    const settingsRoute = async (method, route, body) => {
      await admit();
      return this.transport.json({ method, path: route, body }, { signal, purpose: 'settings' });
    };
    const settingsEvents = since => {
      if (!Number.isSafeInteger(since) || since < 0) throw new Error('Invalid settings event cursor.');
      return settingsRoute('GET', `/events.json?since=${since}&limit=100`);
    };
    return operation({ rpc, scope: initial.instanceId, writable, admit, signal, fileHome,
      settingsRoute, settingsEvents, eventCursor: initial.lastEventId,
      sessionIDs: (initial.sessions ?? []).map(session => session.id),
      env: this.options.summary?.env ?? process.env, validationHome: this.options.summary?.home ?? homedir() });
  }

  async request(input) {
    let request;
    try {
      request = readRequest(input);
    } catch (error) {
      this.log('OC_CORE_REFUSED read-only IPC request');
      throw error;
    }
    this.#stop.signal.throwIfAborted();
    if (request.path === '/health') return this.#probe(this.#stop.signal);
    await this.#requireReady();
    return this.transport.json(request, { signal: this.#stop.signal });
  }

  async events(since, options) {
    await this.#requireReady();
    return this.transport.events(since, {
      ...options, signal: AbortSignal.any([this.#stop.signal, options.signal]),
      onEvent: event => {
        if (event.method === 'error' || event.method === 'turn/completed') this.#writes.observe(event.params);
        options.onEvent(event);
      },
    });
  }

  async watch(checkpoint, { signal: subscription, send }) {
    const signal = AbortSignal.any([this.#stop.signal, subscription]);
    this.#watchSignal = signal;
    this.#streamConnected = false;
    let cursor = checkpoint;
    let attempt = 0;
    let forceReset = false;
    try {
      while (!signal.aborted) {
        const start = Date.now();
        try {
          const health = await this.#probe(signal, true);
          if (!health.backendConnected) throw new CoreError('Core is waiting for its App Server.');
          const { lastEventId, instanceId } = health;
          const valid = !forceReset && cursor && cursor.id <= lastEventId &&
            (cursor.id === 0 || (cursor.instanceId === instanceId && !cursor.digest) ||
             (cursor.digest && cursor.digest === await this.#eventDigest(cursor.id, signal)));
          const reset = !valid;
          const id = reset ? lastEventId : cursor.id;
          const position = { instanceId, id, digest: reset ? await this.#eventDigest(id, signal) : cursor.digest };
          const sessions = await this.transport.json({ method: 'GET', path: '/sessions' }, { signal, timeout: 5000 });
          signal.throwIfAborted();
          const connected = () => {
            if (!this.#streamConnected && cursor.id >= lastEventId) {
              this.#streamConnected = true;
              send({ type: 'open' });
              this.#titles?.connected();
            }
          };
          await this.events(id, {
            signal,
            onOpen: () => {
              cursor = position;
              forceReset = false;
              send({ type: 'snapshot', health, sessions, checkpoint: cursor, reset, info: this.info() });
              connected();
            },
            onEvent: event => {
              if (event.id <= cursor.id) return;
              if (event.id !== cursor.id + 1) {
                forceReset = true;
                throw new CoreError('Core event history changed. Reloading affected chats.');
              }
              const digest = digestEvent(event);
              cursor = { instanceId, id: event.id, digest };
              send({ type: 'event', event, digest });
              this.#titles?.event(event, instanceId);
              attempt = 0;
              if (event.method === 'account/updated') void this.#checkAccount();
              if (event.method === 'core/backendDisconnected' && event.id > lastEventId) {
                this.#setStatus('core-failed', 'Core lost its App Server connection.');
                throw new CoreError('Core lost its App Server connection.');
              }
              connected();
            },
          });
          throw new CoreError('Core event stream closed.');
        } catch (error) {
          if (signal.aborted) break;
          this.#streamConnected = false;
          this.#titles?.disconnect();
          this.#health = undefined;
          send({ type: 'reconnecting', error: error.message });
        }
        // macOS CoreReconnectPolicy: 1.5 seconds, doubling up to 30. retry() (the first-run screen) wakes it early.
        if (Date.now() - start >= 30_000) attempt = 0;
        const wake = this.#wake.signal;
        try { await delay(Math.min(30_000, 1500 * 2 ** attempt++), undefined, { signal: AbortSignal.any([signal, wake]) }); }
        catch (error) { if (signal.aborted || !wake.aborted) throw error; attempt = 0; }
      }
    } finally {
      if (this.#watchSignal === signal) {
        this.#watchSignal = undefined;
        this.#streamConnected = false;
      }
    }
  }

  async #eventDigest(id, signal) {
    if (!id) return;
    const [event] = await this.transport.json({ method: 'GET', path: `/events.json?since=${id - 1}&limit=1` },
      { signal, timeout: 5000 });
    if (event?.id === id) return digestEvent(event);
  }

  async #probe(signal, recover = false) {
    if (this.options.own && !this.#startup) this.#startup = this.#launch();
    if (this.options.own) await this.#startup;
    let health;
    try {
      health = checkHealth(await this.transport.json(healthRequest, { signal, timeout: 2000 }));
    } catch (error) {
      if (!this.options.own && !signal.aborted) this.#setStatus('core-failed', error.message);
      if (!recover || !this.options.own || this.#alive() || this.#restart || this.#attachedReplacement ||
          error.code !== 'ECONNREFUSED') throw error;
      // Only relaunch a child we previously started, once, with its original event log and work root.
      if (!this.options.portFallback) await checkPort(this.options.base);
      signal.throwIfAborted();
      this.#restart = this.#launch(this.#dataDir);
      health = await this.#restart;
    }
    if (this.options.own && this.#alive() && !this.#matchesChild(health)) {
      throw new CoreError('The WebUI Core process has changed.');
    }
    signal.throwIfAborted();
    if (recover && this.options.own && !this.#matchesChild(health)) this.#attachedReplacement = true;
    if (recover || !this.#watchSignal) this.#health = health;
    if (health.backendConnected && ['starting', 'core-failed'].includes(this.#status.reason)) void this.#checkAccount();
    return health;
  }

  #requireReady() {
    this.#stop.signal.throwIfAborted();
    if (!this.#health?.backendConnected) {
      throw new CoreError('Read connected Core health before connecting.');
    }
  }

  #alive() {
    const child = this.#child;
    return Boolean(child?.pid && child.exitCode === null && child.signalCode === null);
  }

  #matchesChild(health) {
    return this.#alive() && health?.pid === this.#child.pid && health.instanceId === this.#instance && health.dataDir === this.#dataDir;
  }

  async #launch(existingDataDir) {
    try {
      return await this.#start(existingDataDir);
    } catch (error) {
      // S0402-08: the first-run reason; the message stays in the log (and in the renderer's reconnect text).
      if (!this.#stop.signal.aborted) {
        this.#setStatus(error.status ?? 'core-failed', error.message);
        this.log(`OC_CORE_LAUNCH_FAILED ${error.message}`);
      }
      throw error;
    }
  }

  /** The port the Core will listen on. Dev: the configured one, or an error when it is busy. Packaged: the first
   *  free one of the last port used (a relaunch keeps it), the configured one (18795) and the 20 after it, else one
   *  the OS assigns; `options.base` (the transport's base URL) moves to it. A process that takes the port between
   *  this check and the Core's bind still ends as core-failed (Try again picks again). */
  async #reservePort() {
    const { base } = this.options;
    if (!this.options.portFallback) return checkPort(base);
    const current = Number(base.port);
    const near = Array.from({ length: 21 }, (_, i) => this.#configuredPort + i)
      .filter(p => p !== current && p <= 65535 && !RESERVED_PORTS.has(p));
    for (const wanted of [current, ...near, 0]) {
      const found = await freePort(base.hostname, wanted);
      if (!found) continue;
      if (found !== current) {
        this.log(`OC_CORE_PORT_FALLBACK ${current} is in use; using ${found}`);
        base.port = String(found);
      }
      return;
    }
    throw new Error('No free port for the Core.');
  }

  async #start(existingDataDir) {
    const { base, script, dataDir: root } = this.options;
    const signal = this.#stop.signal;
    this.#setStatus('starting');
    await this.#reservePort();
    try { await access(script); }
    catch { throw new Error(`The Core runtime is missing: ${script}`); }
    // S0402-06: the official codex CLI before Python: without it the Core cannot start (status codex-missing).
    const codex = await findCodex({ env: process.env, home: this.options.summary?.home ?? homedir(),
      platform: this.options.platform, signal });
    if (!codex) throw Object.assign(new Error('No official Codex or ChatGPT app with a codex CLI was found.'),
      { status: 'codex-missing' });
    const python = this.options.python ?? { command: 'python3', source: 'path' };
    if (python.source !== 'path' && !(await stat(python.command).catch(() => undefined))?.isFile()) {
      throw Object.assign(new Error(`Python is missing: ${python.command}`), { status: 'python-missing' });
    }
    const codexHome = await this.codexHome();
    this.log(`OC_CORE_HOME ${codexHome} (from ${this.options.codexHomeFrom ?? 'the caller'})`);
    const { testHome } = this.options;
    if (testHome && !await isInside(codexHome, testHome)) {
      this.log(`OC_CORE_HOME_REFUSED ${codexHome} is outside the test home ${testHome}`);
      // The first-run screen shows core-failed; this message is the status detail (logs only).
      throw new Error(`codexHome outside test home: ${codexHome}`);
    }
    if (this.#titles) this.#titleHome = await realpath(codexHome).catch(() => undefined);
    const customHome = codexHome !== this.options.defaultCodexHome;
    await mkdir(root, { recursive: true, mode: 0o700 });
    // Never load scheduled jobs or retained approvals from a previous application session.
    // The real path: the Core reports its data folder resolved (/tmp -> /private/tmp, Windows junctions).
    const dataDir = this.#dataDir = existingDataDir ?? await realpath(await mkdtemp(path.join(root, `${this.#writes.mode}-`)));
    const work = this.#writes.mode === 'allowlist' ? this.#workRoot = path.join(dataDir, 'work') : undefined;
    if (work) await mkdir(work, { recursive: true });
    signal.throwIfAborted();
    this.log(`OC_CORE_LOCATE runtime=${this.options.runtimeSource ?? 'env'} python=${python.source} codex=${codex.source}`);
    // Older Core versions overwrite CODEX_HOME. They reject this flag during argument parsing,
    // before launching an App Server against the default home.
    // -X utf8: the Core writes JSON with non-ASCII text through the default encoding (cp1252 / cp936 on Windows).
    const child = this.#child = spawn(python.command, ['-X', 'utf8', script, '--port', base.port, '--data-dir', dataDir,
      ...(customHome ? ['--respect-codex-home'] : []),
      ...(work ? ['--work-root', work] : [])], {
      cwd: dataDir, env: { ...process.env, CODEX_HOME: codexHome, PYTHONDONTWRITEBYTECODE: '1',
        ORGANIC_CORE_CLI: codex.cli, ORGANIC_CORE_RESOURCES: codex.resources },
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    // The group contains only this launch and its descendants. Normal shutdown is by HTTP, then by child PID.
    let portBusy = false;
    let expectedExit = false;
    let stderrTail = '';
    let exitCode;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', data => {
      portBusy ||= /Address already in use|EADDRINUSE|WinError 10048/i.test(data);
      stderrTail = (stderrTail + data).slice(-2000);
      console.error(data.trimEnd());
    });
    this.#exited = new Promise(resolve => {
      child.once('error', resolve);
      child.once('exit', (code, sig) => {
        exitCode = code;
        this.log(`OC_CORE_EXIT pid=${child.pid} code=${code} signal=${sig}`);
        resolve();
        if (!signal.aborted && !expectedExit && !this.#retiring) {
          if (this.#instance) this.#setStatus('core-failed', `Core exited (code ${code}, signal ${sig}).`);
          this.onUnexpectedExit?.({ exitCode: code, signal: sig });
        }
      });
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', error => reject(error.code === 'ENOENT' || error.code === 'EACCES'
        ? Object.assign(new Error(`Python could not be started: ${python.command} (${error.code})`), { status: 'python-missing' })
        : error));
    });
    this.log(`OC_CORE_START pid=${child.pid} port=${base.port}`);

    const deadline = Date.now() + 45_000;
    while (this.#alive() && Date.now() < deadline) {
      let health;
      try {
        health = await this.transport.json(healthRequest, { signal, timeout: 1500, purpose: 'startup' });
      } catch {
        await delay(250, undefined, { signal });
        continue;
      }
      checkHealth(health);
      const marker = JSON.parse(await readFile(path.join(dataDir, 'runtime-instance.json'), 'utf8'));
      if (health.dataDir !== dataDir || health.pid !== child.pid || marker.pid !== child.pid || marker.instanceId !== health.instanceId) {
        throw new CoreError(`Core port ${base.port} is occupied by a different process.`);
      }
      this.#instance = marker.instanceId;
      if (health.backendConnected === true) {
        if (customHome && health.codexHome !== codexHome) {
          expectedExit = true;
          child.kill('SIGTERM');
          throw new Error('Core did not confirm the configured CODEX_HOME. Update the Core runtime.');
        }
        return health;
      }
      await delay(250, undefined, { signal });
    }
    if (portBusy) throw new Error(`Core port ${base.port} is already in use.`);
    if (!this.#alive()) await this.#waitForExit(1000);
    // Windows: the Store's python.exe alias without Python installed exits 9009 ("Python was not found").
    if (!this.#alive() && (exitCode === 9009 || /Python was not found/i.test(stderrTail))) {
      throw Object.assign(new Error(`Python is not installed (${python.command} exited ${exitCode}).`),
        { status: 'python-missing' });
    }
    if (customHome && !this.#alive()) {
      throw new Error('Core exited without confirming CODEX_HOME. The runtime must support --respect-codex-home. See the Electron log.');
    }
    const last = stderrTail.trim().split(/\r?\n/).at(-1);
    throw new Error(this.#alive() ? 'Core startup timed out waiting for backendConnected.' :
      `Core exited during startup${last ? `: ${last}` : '. See the Electron log for details.'}`);
  }

  close() {
    return this.#closing ??= this.#close();
  }

  async #close() {
    this.#stop.abort();
    await Promise.allSettled([...this.#summaries, this.#titles?.close()]);
    await this.#startup?.catch(() => {});
    await this.#restart?.catch(() => {});
    await this.#stopChild();
  }

  // Shutdown by HTTP, then by our own PID (and on macOS its process group).
  async #stopChild() {
    if (!this.#alive()) return;
    const child = this.#child;
    if (this.#instance) {
      try {
        const health = await this.transport.json(healthRequest, { timeout: 900, purpose: 'lifecycle' });
        if (this.#matchesChild(health)) {
          await this.transport.json({ method: 'POST', path: '/shutdown', body: {} }, {
            timeout: 900, purpose: 'lifecycle',
          });
          // asyncio waits for open SSE handlers when closing. An idle handler can take 15 seconds
          // to notice shutdown, even after its client socket is closed.
          if (await this.#waitForExit(20_000)) return;
        }
      } catch { /* Fall back to our own PID. */ }
    }
    if (!this.#alive()) return;
    child.kill('SIGTERM');
    if (await this.#waitForExit(5000) || !this.#alive()) return;
    if (process.platform === 'win32') child.kill('SIGKILL');
    else {
      // A wedged Core may still have an App Server. Stop only this launch's process group.
      try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
    if (!await this.#waitForExit(1000)) throw new Error(`Core PID ${child.pid} did not exit.`);
  }

  async #waitForExit(ms) {
    const timer = new AbortController();
    try {
      return await Promise.race([this.#exited.then(() => true), delay(ms, false, { signal: timer.signal })]);
    } finally {
      timer.abort();
    }
  }
}

module.exports = { CoreService, coreOptions };
