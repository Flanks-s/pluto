import type { SummaryInput, SummaryResult } from '../summary/options';
import type { IndexSummaryInput, IndexSummaryResult } from '../transcript/longindex/indexWire';
import type { ErrorTranslationInput, ErrorTranslationResult } from './errorWire';

export interface CoreEvent {
  id: number;
  time: number;
  method: string;
  params: unknown;
  [field: string]: unknown;
}

export interface CoreApproval {
  approvalId: string;
  request: unknown;
  threadId?: string;
  turnId?: string;
  [field: string]: unknown;
}

export interface CoreSession {
  id: string;
  loaded: boolean;
  cwd?: string;
  model?: string | null;
  active?: string | null;
  name?: string | null;
  autoName?: boolean;
  lastTurn?: { id: string; status: string; [field: string]: unknown };
  [field: string]: unknown;
}

export interface CoreHealth {
  name: 'Organic Codex Core';
  pid: number;
  backendPid: number;
  version: string;
  instanceId: string;
  backendConnected: boolean;
  dataDir?: string;
  lastEventId: number;
  pendingApprovals: CoreApproval[];
  [field: string]: unknown;
}

export interface CoreCapabilities {
  version: string;
  features: Record<string, { available: boolean; status: string; reason?: string }>;
  paths: Record<string, unknown>;
  routes: string[];
}

export interface CoreThread {
  id: string;
  name?: string | null;
  preview?: string;
  cwd?: string;
  projectId?: string | null;
  updatedAt?: number;
  recencyAt?: number | null;
  status?: { type: string; activeFlags?: string[] };
  turns?: CoreTurn[];
  [field: string]: unknown;
}

export interface CoreTurn {
  id: string;
  status: string;
  startedAt?: number | null;
  completedAt?: number | null;
  durationMs?: number | null;
  tokenUsage?: unknown;
  error?: unknown;
  items?: CoreItem[];
}

export interface CoreItem extends Record<string, unknown> { id: string; type: string }
export interface CoreItemRow {
  turnId: string;
  item: CoreItem;
  startedAtMs?: number | null;
  completedAtMs?: number | null;
  outputDeferred?: boolean;
}

interface CorePage<T> {
  data: T[];
  nextCursor?: string | null;
  backwardsCursor?: string | null;
}

export interface CoreReadState {
  revision?: string;
  firstUnread?: { type: string; turnId?: string } | null;
}

export interface CoreRpc {
  'thread/read': {
    params: { threadId: string; includeTurns?: boolean };
    result: { thread: CoreThread; readState?: CoreReadState };
  };
  'thread/list': {
    params: { cursor?: string; limit?: number; archived?: boolean; useStateDbOnly?: boolean; parentThreadId?: string; sortKey?: 'updated_at' };
    result: CorePage<CoreThread>;
  };
  'thread/turns/list': {
    params: { threadId: string; cursor?: string; limit: number; sortDirection: 'desc'; itemsView: 'summary' | 'notLoaded' };
    result: CorePage<CoreTurn>;
  };
  'thread/items/list': {
    params: { threadId: string; turnId: string; cursor?: string | { type: 'item'; itemId: string }; limit: number; sortDirection: 'desc' | 'asc';
      deferOutput: { commandExecution: true; mcpToolCall: true } };
    result: CorePage<CoreItemRow>;
  };
  'thread/items/read': {
    params: { threadId: string; turnId: string; itemIds: string[] };
    result: CorePage<CoreItemRow>;
  };
  'account/read': { params: { refreshToken: false }; result: { account?: unknown } };
  'account/rateLimits/read': { params: Record<string, never>; result: { rateLimits?: unknown; rateLimitsByLimitId?: unknown } };
  'thread/loaded/list': {
    params: { cursor?: string; limit?: number };
    result: CorePage<string>;
  };
  'thread/attachment/list': {
    params: { threadId: string; cursor?: string; limit?: number };
    result: unknown;
  };
  'model/list': {
    params: { cursor?: string; limit?: number; includeHidden?: boolean };
    result: CorePage<{ id: string; model: string; [field: string]: unknown }>;
  };
}

type CoreMessageInput = { threadId: string; clientUserMessageId: string; input: { type: 'text'; text: string }[] };
type ApprovalSettings = { approvalPolicy?: 'on-request' | 'never'; approvalsReviewer?: 'user' | 'guardian_subagent' };
type SandboxPolicy = { type: 'readOnly'; networkAccess: false } | { type: 'dangerFullAccess' } |
  { type: 'workspaceWrite'; writableRoots: string[]; networkAccess: false; excludeTmpdirEnvVar: false; excludeSlashTmp: false };
export interface CoreWriteRpc {
  'summary/generate': { params: SummaryInput; result: SummaryResult };
  'index/summarize': { params: IndexSummaryInput; result: IndexSummaryResult };
  'error/translate': { params: ErrorTranslationInput; result: ErrorTranslationResult };
  'thread/start': { params: ApprovalSettings & { model: string; config?: { model_reasoning_effort: string }; cwd?: string;
    sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access'; inheritPermissions?: true };
    result: { thread: CoreThread } };
  'thread/archive': { params: { threadId: string }; result: unknown };
  'thread/unarchive': { params: { threadId: string }; result: unknown };
  'thread/readState/update': { params: { threadId: string; expectedRevision: string; operation: { type: 'read' | 'unread' } };
    result: { readState: CoreReadState } };
  'thread/name/set': { params: { threadId: string; name: string }; result: unknown };
  'turn/start': { params: CoreMessageInput & ApprovalSettings & { model: string; effort?: string; serviceTierForTurn: string;
    sandboxPolicy?: SandboxPolicy;
    cyberAccessProgram?: 'daybreakBlue' }; result: { turn?: CoreTurn; turnId?: string } };
  'turn/steer': { params: CoreMessageInput & { expectedTurnId: string }; result: { turn?: CoreTurn; turnId?: string } };
  'turn/interrupt': { params: { threadId: string; turnId: string }; result: unknown };
}

export type CoreWriteRequest =
  | { method: 'POST'; path: '/rpc'; body: { method: keyof CoreWriteRpc; params: object } }
  | { method: 'POST'; path: `/approvals/${string}`; threadId: string; body: object };

export interface CoreReads {
  '/health': CoreHealth;
  '/capabilities': CoreCapabilities;
  '/sessions': CoreSession[];
  '/authorizations': Record<string, unknown>[];
  '/preview/artifacts': Record<string, unknown>[];
  '/preview/annotations': Record<string, unknown>[];
  '/scheduler/jobs': Record<string, unknown>[];
  '/scheduler/runs': Record<string, unknown>[];
  '/scheduler/official-records': unknown;
  '/notifications': Record<string, unknown>[];
  '/app-server/runtime-dependencies': Record<string, unknown>;
}

export interface CoreInfo {
  port: number;
  owned: boolean;
  local?: boolean;
  readOnly: boolean;
  writeMode?: 'read-only' | 'allowlist' | 'live';
  writeThreads?: string[];
  codexHome?: string;
}

export interface CoreFailure {
  message: string;
  code?: number | string;
  status?: number;
  data?: unknown;
  requestSent?: boolean | null;
}

export type CoreReply<T> = { ok: true; value: T } | { ok: false; error: CoreFailure };
export type MissingRolloutUsage = 'no-rollout' | 'no-token-count' | 'unreadable';
export type CoreRolloutUsage =
  | { status: 'known'; usage: { last: { totalTokens: number }; modelContextWindow: number } }
  | { status: MissingRolloutUsage };
export interface CoreContextProjection {
  contextUsed?: number;
  rolloutUsageMissing?: MissingRolloutUsage;
}
export type CoreRequest =
  | { method: 'GET'; path: keyof CoreReads | '/events.json' | `${keyof CoreReads | '/events.json'}?${string}` }
  | { method: 'POST'; path: '/rpc'; body: { method: keyof CoreRpc; params: object } };
export interface CoreCheckpoint { instanceId: string; id: number; digest?: string }

export type CoreStreamMessage =
  | { type: 'snapshot'; health: CoreHealth; sessions: CoreSession[]; checkpoint: CoreCheckpoint; reset: boolean; info: CoreInfo }
  | { type: 'open' }
  | { type: 'event'; event: CoreEvent; digest?: string }
  | { type: 'reconnecting'; error: string }
  | { type: 'close'; error?: string };

export interface CoreAttachment { dataUrl: string; width: number; height: number; bytes: number }

/** S0402-08 (LANES-S0402 contract 4, electron/core-service.cjs status()): why the live Core is or is not usable.
 *  - `starting`: Core is launching or its App Server is not connected yet, or the account is being read;
 *  - `ok`: connected and signed in (or the App Server needs no OpenAI sign-in; an attached Core, --core-url, is ok
 *    once connected: its tool owns the sign-in);
 *  - `codex-missing`: no official Codex / ChatGPT app with a codex CLI (macOS: /Applications/ChatGPT.app or
 *    Codex.app; Windows: the Codex Store app or the standalone codex CLI);
 *  - `not-signed-in`: the App Server reports no account. It reads the sign-in once at start, so after the user signs
 *    in to the official app, retry() starts a new Core (status goes `starting`, then `ok`);
 *  - `python-missing`: no Python to run the Core (the packaged one is missing, or none on PATH in dev);
 *  - `core-failed`: Core did not start (its port busy in dev included; the packaged app moves to a free port),
 *    exited, or lost its App Server.
 *  `detail` (core-failed, python-missing) is for logs and diagnostics only, never shown as the message. */
export type CoreStatusReason = 'ok' | 'codex-missing' | 'not-signed-in' | 'core-failed' | 'python-missing' | 'starting';
export interface CoreStatus { reason: CoreStatusReason; detail?: string }

export interface CoreBridge {
  info(): Promise<CoreReply<CoreInfo>>;
  /** S0402-08: the current status. */
  status?(): Promise<CoreReply<CoreStatus>>;
  /** S0402-08: "Try again": relaunch after codex-missing / python-missing / core-failed; after not-signed-in, stop
   *  and start the Core (up to ~20 s). Returns the status right after the call (usually `starting`); the outcome
   *  arrives by onStatus. */
  retry?(): Promise<CoreReply<CoreStatus>>;
  /** S0402-08: every status change (pushed by main); returns the unsubscribe function. */
  onStatus?(listener: (status: CoreStatus) => void): () => void;
  /** S0402 onboarding: Settings › Organic › Chat titles for Core's title jobs (src/core/titlePolicy.ts). */
  setTitlePolicy?(policy: { fresh: boolean; backfill: boolean }): Promise<CoreReply<undefined>>;
  request(input: CoreRequest): Promise<CoreReply<unknown>>;
  rolloutUsage?(id: string): Promise<CoreReply<CoreRolloutUsage>>;
  /** S0102-08: a local image part of a user message Core returned, read and checked in main (electron/core-attachments.cjs). */
  readAttachment?(ref: { threadId: string; itemId: string; part: number }): Promise<CoreReply<CoreAttachment>>;
  write?(input: CoreWriteRequest, id?: string): Promise<CoreReply<unknown>>;
  cancelWrite?(id: string): Promise<CoreReply<undefined>>;
  openEvents(id: string, checkpoint?: CoreCheckpoint): Promise<CoreReply<undefined>>;
  closeEvents(id: string): Promise<CoreReply<undefined>>;
  onEvents(listener: (id: string, message: CoreStreamMessage) => void): () => void;
}

declare global {
  interface Window {
    ocCore?: CoreBridge;
  }
}
