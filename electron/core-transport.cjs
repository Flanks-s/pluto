// Direct loopback HTTP. Core has no CORS or authentication, so the renderer uses IPC.
'use strict';

const http = require('node:http');

const readRoutes = new Set([
  '/health', '/capabilities', '/sessions', '/events.json', '/authorizations',
  '/preview/artifacts', '/preview/annotations', '/scheduler/jobs', '/scheduler/runs',
  '/scheduler/official-records', '/notifications', '/app-server/runtime-dependencies',
]);
const readRpc = new Set([
  'thread/read', 'thread/list', 'thread/loaded/list', 'thread/attachment/list', 'model/list',
  'thread/turns/list', 'thread/items/list', 'thread/items/read', 'account/read', 'account/rateLimits/read',
]);

class CoreError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.details = details;
  }
}

function readRequest(input) {
  const { method, path, body } = input ?? {};
  if (method === 'GET' && typeof path === 'string' && !/[\s#]/.test(path) &&
      readRoutes.has(path.split('?')[0]) && body === undefined) {
    return { method, path };
  }
  if (method === 'POST' && path === '/rpc' && readRpc.has(body?.method) &&
      body.params && typeof body.params === 'object' && !Array.isArray(body.params) &&
      (body.method !== 'account/read' || body.params.refreshToken === false)) {
    return { method, path, body: { method: body.method, params: body.params } };
  }
  // The IPC caller cannot reach the lifecycle-only /shutdown path.
  throw new CoreError('Read-only Core: request refused. Only the supported read and list methods are allowed.',
    { code: 'READ_ONLY', requestSent: false });
}

function createTransport(base, log = console.log) {
  function open({ method, path, body }, { timeout, headers, signal, purpose = 'read' }) {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    // Log the route and RPC name without logging thread IDs, paths in queries or any payload.
    const label = `${method} ${path.split('?')[0]}${path === '/rpc' ? ` ${body.method}` : ''}`;
    log(`OC_CORE_REQUEST ${purpose} ${label}${headers?.['Last-Event-ID'] !== undefined ? ` since=${headers['Last-Event-ID']}` : ''}`);
    return new Promise((resolve, reject) => {
      const request = http.request(new URL(path, base), {
        method, signal, agent: false,
        headers: {
          Accept: 'application/json', ...headers,
          ...(payload === undefined ? {} : {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          }),
        },
      }, resolve);
      request.once('error', reject);
      request.setTimeout(timeout, () => request.destroy(new Error(`Core timed out: ${label}`)));
      request.end(payload);
    });
  }

  async function json(request, { signal, timeout = 35_000, purpose } = {}) {
    const response = await open(request, {
      timeout, purpose,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
    });
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    const status = response.statusCode;
    let envelope;
    try {
      envelope = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new CoreError(`Core returned invalid JSON (HTTP ${status}).`, { status });
    }
    if (status < 200 || status >= 300 || envelope?.error) {
      const error = envelope?.error;
      throw new CoreError(error?.message ?? `Core HTTP request failed (${status}).`, {
        status, code: error?.code, data: error?.data, requestSent: error?.requestSent,
      });
    }
    if (!envelope || !Object.hasOwn(envelope, 'result')) {
      throw new CoreError('Core response is missing result.', { status });
    }
    return envelope.result;
  }

  async function events(since, { signal, onOpen, onEvent }) {
    if (!Number.isSafeInteger(since) || since < 0) throw new CoreError('Invalid Core event cursor.');
    const response = await open({ method: 'GET', path: `/events?since=${since}` }, {
      timeout: 35_000, signal,
      headers: { Accept: 'text/event-stream', 'Last-Event-ID': String(since) },
    });
    if (response.statusCode !== 200 || !/^text\/event-stream(?:\s*;|$)/i.test(response.headers['content-type'] ?? '')) {
      response.destroy();
      throw new CoreError(`Core did not return an event stream (HTTP ${response.statusCode}).`);
    }
    const parser = new EventStreamParser(onEvent);
    try {
      onOpen();
      response.setEncoding('utf8');
      for await (const chunk of response) parser.push(chunk);
    } finally {
      response.destroy();
    }
  }

  return { json, events };
}

class EventStreamParser {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.pending = '';
    this.data = [];
    this.skipLf = false;
  }

  push(chunk) {
    // Accept CRLF, CR and LF, including CRLF split at a transport chunk boundary.
    if (this.skipLf && chunk.startsWith('\n')) chunk = chunk.slice(1);
    this.skipLf = chunk.endsWith('\r');
    const lines = (this.pending + chunk).split(/\r\n|\r|\n/);
    this.pending = lines.pop();
    for (const line of lines) this.line(line);
  }

  line(line) {
    if (line === '') {
      if (this.data.length) {
        let event;
        try { event = JSON.parse(this.data.join('\n')); } catch { /* validated below */ }
        if (!event || !Number.isSafeInteger(event.id) || event.id < 1 ||
            String(event.id) !== this.id || this.method !== event.method ||
            !Number.isFinite(event.time) || !Object.hasOwn(event, 'params')) {
          throw new CoreError('Core sent an invalid SSE event.');
        }
        this.onEvent(event);
      }
      this.data = [];
      this.id = undefined;
      this.method = undefined;
      return;
    }
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'id') this.id = value;
    if (field === 'event') this.method = value;
    if (field === 'data') this.data.push(value);
  }
}

module.exports = { CoreError, createTransport, readRequest };
