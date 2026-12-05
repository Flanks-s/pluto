// Shared data contract for every lane. Change it only through the director (see docs/ARCHITECTURE.md).

export type ConvId = string;

/** What a conversation's agent is doing right now. `waiting` = needs the user (approval or question). */
export type RunState = 'idle' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled';

/** Solar bodies (textures in public/tex). Earth is reserved for the browser orb, as on macOS. */
export type PlanetBody =
  | 'mercury' | 'venus' | 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune'
  | 'pluto' | 'ceres' | 'haumea' | 'eris' | 'moon';

export interface PlanStep { id: string; title: string; done: boolean; current?: boolean }

export type ItemKind =
  | 'user'        // the user's message bubble
  | 'assistant'   // assistant markdown
  | 'thought'     // "Thought for 14s"
  | 'command'     // "Ran <cmd>" (+ optional output, exit code)
  | 'edit'        // "Edited <file> +1 -1"
  | 'error'       // failure card (stream disconnected, command failed, ...)
  | 'note';       // small centred note, e.g. "Worked for 14s", date separators

export interface TranscriptItem {
  id: string;
  turnId: string;
  kind: ItemKind;
  /** Markdown for `assistant`/`user`; the command line for `command`; the file for `edit`; the message for `error`. */
  text: string;
  /** Free-form status for rows that have one, e.g. 'running' | 'ok' | 'failed'. */
  status?: string;
  /** Extra fields per kind (command output, exit code, duration, +/- counts, error title...). */
  meta?: Record<string, unknown>;
}

export interface Approval {
  id: string;
  title: string;        // "Run this command?"
  command: string;
  reason?: string;
}

export interface Question {
  id: string;
  prompt: string;
  options: { label: string; detail?: string }[];
  /** Short label over the prompt, e.g. "Direction" (Codex request_user_input `header`). L3, 11-27. */
  header?: string;
  /** Place in a run of questions asked one at a time ("1 of 2"). L3, 11-27. */
  of?: { index: number; total: number };
}

export type PendingRequest = { approval: Approval; question?: never } | { question: Question; approval?: never };

export interface PendingRequests {
  approval?: Approval;
  question?: Question;
  /** Only the head is exposed as approval or question when requests overlap. */
  queue?: { requests: PendingRequest[]; index: number; total: number };
}

export interface SubAgent {
  id: string;
  title: string;
  run: RunState;
  /** W17: its brief, oldest first (the latest is what it is doing now). Mock fills it. L3, 11-27. */
  lines?: string[];
  /** W17: when it started (ms since epoch), for its elapsed time. L3, 11-27. */
  startedAt?: number;
}

/** W17: a conversation's own notification level (with Settings > Notifications, the stricter one wins). */
export type NotifyLevel = 'all' | 'important' | 'off';

export interface ModelChoice { name: string; effort: string; id?: string; wireModel?: string; wireEffort?: string }

export interface SidechatAnchor { itemId: string; quote: string }

export interface Conversation {
  id: ConvId;
  title: string;
  project?: string;
  projectKey?: string;
  coreCwd?: string;
  archived?: boolean;
  body: PlanetBody;
  /** Identity colour (hex), used by planet tint, glow and accents. */
  color: string;
  /** Context window used, 0..1. Lit side of the planet = used (user 11-27, M01). */
  contextUsed: number;
  contextKnown?: boolean;
  /** Advances when an authoritative read fills in history without announcing old activity. */
  historyRevision?: number;
  run: RunState;
  plan?: PlanStep[];
  /** Counts every change of `plan` (a step done, a new plan): the signal that the plan was updated, for the Pulse to
   *  show it then and only then (user 11-27, M01 answer 2). Missing = never changed since the seed (Reset brings that
   *  back, so compare with the last value seen, and start over on Reset). Written by the mock engine. L3, 11-27. */
  planRev?: number;
  items: TranscriptItem[];
  /** A turn summary can carry the input before the reader has paged back to it. */
  coreBriefItems?: TranscriptItem[];
  corePreview?: string;
  runStartedAt?: number;
  /** Id of the item currently streaming, if any. */
  streamingItemId?: string;
  pending?: PendingRequests;
  subAgents: SubAgent[];
  model: ModelChoice;
  coreDaybreak?: boolean;
  /** Composer text (kept per conversation, survives column moves). */
  draft: string;
  /** Messages queued while the agent is running (shown as a count, never as a hamburger icon: U23). */
  queued: string[];
  unread: number;
  /** Minutes since last update, for "5m ago" labels. */
  updatedMinutesAgo: number;
  coreUpdatedAt?: number;
  /** W16: a sidechat's parent conversation. Sidechats are never in the layout (no column, no Dock slot). L3, 11-27. */
  parentId?: ConvId;
  /** W16: the parent's text a sidechat was asked about from the margin. L3, 11-27. */
  anchor?: SidechatAnchor;
  /** Later margin quotes that belong to this session too. */
  sidechatAnchors?: SidechatAnchor[];
  sidechatDraftAnchor?: SidechatAnchor;
  /** Mirrors the queued messages when a queued sidechat message carries a quote. */
  queuedSidechatAnchors?: (SidechatAnchor | null)[];
  /** W17: this conversation's notifications (Customize). Missing = 'all'. L3, 11-27. */
  notify?: NotifyLevel;
}

export type Mode = 'organic' | 'normie';
export type Arrangement = 'auto' | 'focused' | 'split';

/**
 * Organic layout. Invariants (enforced by the layout slice):
 * - `columns` holds the conversations shown as columns, left to right (Auto: up to 5, default 3).
 * - `full` is one of `columns` (Auto: the full column; the others are brief).
 * - `dock` holds every other Organic conversation, in Dock order. A conversation is never in both.
 */
export interface OrganicLayout {
  arrangement: Arrangement;
  columns: ConvId[];
  full: ConvId | null;
  dock: ConvId[];
  /** L1 (macOS scheme.parked): Dock members parked right of LL in their own rail, in order (New Chat's squeezed-out
   *  briefs). Optional; each is also in `dock`. */
  parked?: ConvId[];
  /** L1 (macOS BrowserHostLayout): the browser Earth is in the Dock, in a 58 px rail at its right end (Auto only).
   *  Absent / false: the geometry is exactly as without a browser. Set with `setBrowserOpen`. */
  browserOpen?: boolean;
  /** The current slot added one orb to the right bank via New Chat; its neighboring reply bar can yield a pitch. */
  newChatFull?: ConvId;
}
