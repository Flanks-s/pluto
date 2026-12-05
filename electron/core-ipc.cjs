'use strict';

const { RolloutUsageReader } = require('./rollout-usage.cjs');
const { CoreError } = require('./core-transport.cjs');
const { AttachmentRegistry, readAttachment } = require('./core-attachments.cjs');
const { generateShortNames, requireTargets, shortNameCache } = require('./core-title-short-names.cjs');

function registerCoreIpc(ipc, contents, allowedUrl, service) {
  const rollouts = new RolloutUsageReader(() => service.codexHome());
  // S0102-08: local image parts of the user messages Core itself returned; the only files the transcript may read.
  const attachments = new AttachmentRegistry();
  const writes = new Map();
  let stream;
  let shortNamesRequest;
  function cancel() {
    stream?.controller.abort();
    stream = undefined;
  }
  function cancelRenderer() {
    cancel();
    for (const controller of writes.values()) controller.abort();
    writes.clear();
    shortNamesRequest?.abort();
  }
  contents.on('did-start-loading', cancelRenderer);
  contents.on('render-process-gone', cancelRenderer);
  contents.once('destroyed', cancelRenderer);

  function handle(channel, fn) {
    ipc.handle(channel, async (event, ...args) => {
      if (event.sender !== contents || event.senderFrame !== contents.mainFrame || event.senderFrame?.url !== allowedUrl) {
        return { ok: false, error: { message: 'Core IPC is restricted to the WebUI window.', requestSent: false } };
      }
      try {
        return { ok: true, value: await fn(...args) };
      } catch (error) {
        return { ok: false, error: { ...error.details, message: error.message } };
      }
    });
  }

  handle('oc:core:info', () => service.info());
  // S0402-08 (LANES-S0402 contract 4): the first-run reason, its changes, and "Try again".
  handle('oc:core:status', () => service.status());
  handle('oc:core:retry', () => service.retry());
  // S0402 onboarding: Settings › Organic › Chat titles (tests' minimal fakes have no title jobs).
  handle('oc:core:titles', policy => service.setTitlePolicy?.(policy));
  // A service without status (tests' minimal fakes) just has nothing to push.
  const stopStatus = service.onStatus?.(status => {
    if (!contents.isDestroyed()) contents.send('oc:core:status', status);
  });
  if (stopStatus) contents.once('destroyed', stopStatus);
  handle('oc:core:request', async input => {
    const result = await service.request(input);
    attachments.scan(input?.body?.params?.threadId, result);
    const thread = result?.thread;
    if (input?.body?.method === 'thread/read' && thread && thread.id === input.body.params?.threadId) {
      rollouts.remember(thread);
    }
    return result;
  });
  handle('oc:core:rollout-usage', id => rollouts.read(id));
  handle('oc:core:attachment', ref => readAttachment(attachments, ref));
  const readNames = (rows, cache) => Promise.all(rows.map(async row => {
    const short = await cache.read(row);
    return short ? { ...row, short } : undefined;
  })).then(names => names.filter(Boolean));
  handle('oc:core:short-names:read', rows => {
    requireTargets(rows);
    return service.withSettings(false, async ({ fileHome }) =>
      readNames(rows, await shortNameCache(service.options.summary.dataDir, await fileHome())));
  });
  handle('oc:core:short-names:request', async rows => {
    requireTargets(rows);
    if (shortNamesRequest) throw new CoreError('A short-name batch is already running.', {
      code: 'SHORT_NAMES_BUSY', requestSent: false,
    });
    const controller = shortNamesRequest = new AbortController();
    try {
      return await service.withSettings(true, async ({ fileHome, admit, signal: serviceSignal }) => {
        const signal = AbortSignal.any([serviceSignal, controller.signal]);
        const home = await fileHome();
        const cache = await shortNameCache(service.options.summary.dataDir, home);
        const existing = await readNames(rows, cache);
        const missing = rows.filter(row => !existing.some(name => name.id === row.id));
        if (!missing.length) return { names: existing, cacheHit: true };
        const result = await generateShortNames(missing, {
          ...service.options.summary, signal, admit, resolveHome: async () => home, log: service.log,
        });
        await Promise.all(result.names.map(async row => {
          try { row.short = await cache.save(row, row.short); }
          catch { service.log('OC_SHORT_NAMES_CACHE_FAILED'); }
        }));
        return { ...result, names: [...existing, ...result.names] };
      });
    } catch (error) {
      // Health, mode and cache setup may refuse the batch before it reaches the worker.
      if (error instanceof CoreError && error.details?.requestSent !== undefined) throw error;
      throw new CoreError(error.message, { code: 'SHORT_NAMES_UNAVAILABLE', requestSent: false });
    } finally { shortNamesRequest = undefined; }
  });
  handle('oc:core:write', async (input, id) => {
    if (id === undefined) return service.write(input);
    if (input?.method !== 'POST' || input.path !== '/rpc' || input.body?.method !== 'index/summarize' ||
        typeof id !== 'string' || id.length !== 36 || writes.has(id)) {
      throw new CoreError('Invalid cancellable index request.', { code: 'WRITE_INPUT', requestSent: false });
    }
    const controller = new AbortController();
    writes.set(id, controller);
    try { return await service.write(input, controller.signal); }
    finally { if (writes.get(id) === controller) writes.delete(id); }
  });
  handle('oc:core:write:cancel', id => { writes.get(id)?.abort(); });
  handle('oc:core:events:open', (id, checkpoint) => {
    if (typeof id !== 'string' || id.length !== 36) throw new Error('Invalid Core subscription ID.');
    if (checkpoint && (typeof checkpoint.instanceId !== 'string' ||
        !Number.isSafeInteger(checkpoint.id) || checkpoint.id < 0 ||
        (checkpoint.digest !== undefined && !/^[a-f0-9]{64}$/.test(checkpoint.digest)))) {
      checkpoint = undefined;
    }
    cancel();
    const current = stream = { id, controller: new AbortController() };
    function send(message) {
      if (message?.type === 'event') attachments.scan(message.event?.params?.threadId, message.event?.params?.item);
      if (stream === current && !contents.isDestroyed()) {
        contents.send('oc:core:events:message', id, message);
      }
    }
    service.watch(checkpoint, { signal: current.controller.signal, send }).then(
      () => send({ type: 'close' }),
      error => send({ type: 'close', error: error.message }),
    ).finally(() => {
      if (stream === current) stream = undefined;
    });
  });
  handle('oc:core:events:close', id => {
    if (stream?.id === id) cancel();
  });
}

module.exports = { registerCoreIpc };
