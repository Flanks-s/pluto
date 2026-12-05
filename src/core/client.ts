import type {
  CoreApproval, CoreBridge, CoreEvent, CoreFailure, CoreHealth, CoreInfo,
  CoreCheckpoint, CoreReads, CoreReply, CoreRpc, CoreSession, CoreStreamMessage, CoreWriteRequest, CoreWriteRpc,
} from './wire';

const approvalMethods = new Set(['core/approvalRequested', 'core/approvalResponded', 'core/approvalExpired', 'serverRequest/resolved']);
const isApprovalEvent = (event: CoreEvent) => approvalMethods.has(event.method);

export class CoreCursor {
  #position: CoreCheckpoint | undefined;
  #approvalWatermark = 0;
  #pending = new Map<string, CoreApproval>();
  #closed = new Set<string>();

  constructor(saved?: CoreCheckpoint) {
    this.#position = saved;
  }

  get checkpoint() { return this.#position; }
  get id() { return this.#position?.id ?? 0; }
  get pendingApprovals() { return [...this.#pending.values()]; }

  reconcile(health: CoreHealth, checkpoint: CoreCheckpoint, reset: boolean) {
    if (reset) this.#closed.clear();
    this.#position = checkpoint;
    this.#approvalWatermark = health.lastEventId;
    this.#pending.clear();
    for (const approval of health.pendingApprovals ?? []) {
      if (!this.#closed.has(approval.approvalId)) this.#pending.set(approval.approvalId, approval);
    }
  }

  accept(event: CoreEvent, digest?: string) {
    if (!this.#position || !Number.isSafeInteger(event.id) || event.id <= this.id) return false;
    this.#position = { instanceId: this.#position.instanceId, id: event.id, digest };
    if (!isApprovalEvent(event)) return true;
    const approval = event.params as CoreApproval | null;
    // Health owns pending requests during replay. Settled events can still update their transcript record.
    if (event.id <= this.#approvalWatermark) return typeof approval?.approvalId === 'string' &&
      (event.method === 'core/approvalResponded' || event.method === 'core/approvalExpired') &&
      !this.#pending.has(approval.approvalId);
    if (event.method === 'serverRequest/resolved') {
      const params = event.params as { requestId?: unknown; threadId?: string } | null;
      if (!params || params.requestId == null) return false;
      for (const [id, pending] of this.#pending) {
        if (pending.threadId !== params.threadId) continue;
        if ((pending.request as { id?: unknown } | null)?.id === params.requestId) {
          this.#pending.delete(id);
          this.#closed.add(id);
        }
      }
      return true;
    }
    if (typeof approval?.approvalId !== 'string') return false;
    if (event.method === 'core/approvalRequested') {
      if (this.#closed.has(approval.approvalId)) return false;
      this.#pending.set(approval.approvalId, approval);
    } else {
      this.#pending.delete(approval.approvalId);
      this.#closed.add(approval.approvalId);
    }
    return true;
  }
}

export class CoreRequestError extends Error {
  readonly detail: CoreFailure;

  constructor(detail: CoreFailure) {
    super(detail.message);
    this.detail = detail;
  }
}

function unwrap<T>(reply: CoreReply<T>): T {
  if (!reply.ok) throw new CoreRequestError(reply.error);
  return reply.value;
}

export interface CoreConnection {
  status: 'connecting' | 'connected' | 'reconnecting';
  info?: CoreInfo;
  health?: CoreHealth;
  sessions?: CoreSession[];
  lastEventId?: number;
  schedulerEventId?: number;
  pendingApprovals?: CoreApproval[];
  approvalEvent?: string;
  historyReset?: boolean;
  error?: string;
}

export class CoreClient {
  readonly #bridge: CoreBridge;

  constructor(bridge: CoreBridge) { this.#bridge = bridge; }

  async get<P extends keyof CoreReads>(path: P, query?: URLSearchParams): Promise<CoreReads[P]> {
    return unwrap(await this.#bridge.request({ method: 'GET', path: query ? `${path}?${query}` : path })) as CoreReads[P];
  }

  async rpc<M extends keyof CoreRpc>(method: M, params: CoreRpc[M]['params']): Promise<CoreRpc[M]['result']> {
    return unwrap(await this.#bridge.request({ method: 'POST', path: '/rpc', body: { method, params } })) as CoreRpc[M]['result'];
  }

  listThreads({ archived, cursor, limit }: { archived: boolean; cursor?: string; limit: number }) {
    // The official App Server directory includes persisted rollouts. /sessions only supplies runtime metadata.
    return this.rpc('thread/list', { archived, cursor, limit, sortKey: 'updated_at' });
  }

  async write<M extends keyof CoreWriteRpc>(method: M, params: CoreWriteRpc[M]['params'],
    signal?: M extends 'index/summarize' ? AbortSignal : never): Promise<CoreWriteRpc[M]['result']> {
    return this.mutate({ method: 'POST', path: '/rpc', body: { method, params } }, signal) as Promise<CoreWriteRpc[M]['result']>;
  }

  async respond(threadId: string, approvalId: string, body: object) {
    return this.mutate({ method: 'POST', path: `/approvals/${encodeURIComponent(approvalId)}`, threadId, body });
  }

  private async mutate(input: CoreWriteRequest, signal?: AbortSignal) {
    if (!this.#bridge.write) throw new CoreRequestError({ message: 'Core writes are unavailable.', requestSent: false });
    if (signal?.aborted) throw new CoreRequestError({ message: 'The index request was cancelled.', requestSent: false });
    const id = signal && this.#bridge.cancelWrite ? crypto.randomUUID() : undefined;
    const cancel = () => { if (id) void this.#bridge.cancelWrite?.(id).catch(() => {}); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      return unwrap(await this.#bridge.write(input, id));
    } catch (error) {
      if (error instanceof CoreRequestError) throw error;
      throw new CoreRequestError({ message: error instanceof Error ? error.message : String(error), requestSent: null });
    } finally { signal?.removeEventListener('abort', cancel); }
  }

  async eventPage({ since, threadId, limit = 100 }: { since: number; threadId?: string; limit?: number }) {
    const query = new URLSearchParams({ since: String(since), limit: String(limit) });
    if (threadId) query.set('threadId', threadId);
    const events = unwrap(await this.#bridge.request({ method: 'GET', path: `/events.json?${query}` })) as CoreEvent[];
    return { events: events.filter(event => !isApprovalEvent(event)), cursor: events.at(-1)?.id ?? since,
      hasMore: events.length === limit };
  }

  async watch(signal: AbortSignal, onState: (state: CoreConnection) => void, onEvent?: (event: CoreEvent) => void,
    onHistoricalRequest?: (event: CoreEvent) => void) {
    let state: CoreConnection = { status: 'connecting' };
    const update = (changes: Partial<CoreConnection>) => {
      if (signal.aborted) return;
      state = { ...state, ...changes };
      onState(state);
    };
    const reconnecting = (error: string) => update({ status: 'reconnecting', pendingApprovals: [], approvalEvent: undefined,
      error: `Core disconnected. Reconnecting… ${error}` });
    try {
      const info = unwrap(await this.#bridge.info());
      const storageKey = `oc-core-cursor:${info.port}`;
      const cursor = new CoreCursor(loadCheckpoint(storageKey));
      update({ info });
      await this.stream(cursor.checkpoint, signal, message => {
        if (message.type === 'snapshot') {
          const { health, sessions, checkpoint, reset, info } = message;
          cursor.reconcile(health, checkpoint, reset);
          saveCheckpoint(storageKey, cursor.checkpoint);
          update({ health, sessions, info, historyReset: reset, lastEventId: cursor.id,
            pendingApprovals: cursor.pendingApprovals, approvalEvent: undefined });
        } else if (message.type === 'open') {
          update({ status: 'connected', error: undefined });
        } else if (message.type === 'reconnecting') {
          reconnecting(message.error);
        } else if (message.type === 'event') {
          const { event, digest } = message;
          const previous = cursor.id;
          const accepted = cursor.accept(event, digest);
          if (previous === cursor.id) return;
          update({
            lastEventId: cursor.id,
            ...(event.method.startsWith('scheduler/') || (event.method === 'core/notification' &&
              Boolean((event.params as { jobId?: string } | null)?.jobId)) ? { schedulerEventId: cursor.id } : {}),
            ...(accepted && isApprovalEvent(event) ? { pendingApprovals: cursor.pendingApprovals, approvalEvent: event.method }
              : { approvalEvent: undefined }),
          });
          // Historical requests can order transcript records. They never enter the pending cursor.
          if (accepted) onEvent?.(event);
          else if (event.method === 'core/approvalRequested' && event.id <= (state.health?.lastEventId ?? 0)) onHistoricalRequest?.(event);
          saveCheckpoint(storageKey, cursor.checkpoint);
        }
      });
    } catch (error) {
      reconnecting(error instanceof Error ? error.message : String(error));
    }
  }

  private stream(checkpoint: CoreCheckpoint | undefined, signal: AbortSignal, receive: (message: Exclude<CoreStreamMessage, { type: 'close' }>) => void) {
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    let cleanup = () => {};
    return new Promise<void>((resolve, reject) => {
      const removeListener = this.#bridge.onEvents((source, message) => {
        if (source !== id) return;
        try {
          if (message.type === 'close') {
            if (message.error) reject(new Error(message.error));
            else resolve();
          } else receive(message);
        } catch (error) {
          reject(error);
        }
      });
      const abort = () => resolve();
      signal.addEventListener('abort', abort, { once: true });
      this.#bridge.openEvents(id, checkpoint).then(unwrap).catch(reject);
      // Clean up for every exit, including renderer abort before the stream opens.
      cleanup = () => {
        removeListener();
        signal.removeEventListener('abort', abort);
        void this.#bridge.closeEvents(id).catch(() => {});
      };
    }).finally(() => cleanup());
  }
}

function loadCheckpoint(key: string): CoreCheckpoint | undefined {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

function saveCheckpoint(key: string, checkpoint: CoreCheckpoint | undefined) {
  try {
    if (checkpoint) localStorage.setItem(key, JSON.stringify(checkpoint));
  } catch { /* Keep resuming in memory if storage is unavailable. */ }
}
