import type { StateCreator } from 'zustand';
import type { CoreConnection } from '../../core/client';
import type { RateLimitWindow } from '../../core/accountLimits';
import type { CoreReceipt } from '../../core/receipts';
import type { CoreResources } from '../../core/resources';
import type { HistoryDirection } from '../../core/history';
import type { ResolvedPermissionMode } from '../../core/permissionMode';
import type { CoreCapabilities, CoreRpc } from '../../core/wire';
import { coreMode } from '../../shell/coreMode';
import type { OCState } from '../index';
import type { ConvId, TranscriptItem } from '../types';

export interface LiveAccount {
  name?: string;
  initials?: string;
  plan?: string;
  windows: RateLimitWindow[];
}

export interface LiveHistoryState {
  loading: boolean;
  ready?: boolean;
  hasOlder?: boolean;
  error?: string;
  firstPageMs?: number;
}

export interface TranscriptEdge {
  more: boolean;
  loading?: boolean;
  error?: string;
}

export interface LiveTranscriptRange {
  items: TranscriptItem[];
  older: TranscriptEdge;
  newer: TranscriptEdge;
}

export interface LiveWriteState {
  receipt?: CoreReceipt;
  stopping?: { turnId: string; unknown?: boolean };
  response?: { id: string; state: 'sending' | 'delivered' | 'unknown' };
  renaming?: boolean;
  error?: string;
  checking?: boolean;
}

export interface LiveActions {
  send: (id: ConvId, text: string) => void;
  stop: (id: ConvId) => void;
  respond: (id: ConvId, approvalId: string, answer: object) => void;
  rename: (id: ConvId, title: string) => void;
  reconcile: (id: ConvId) => void;
  archive: (id: ConvId, archived: boolean) => Promise<boolean>;
  readState: (id: ConvId, unread: boolean) => Promise<boolean>;
  retryQueued: (id: ConvId) => void;
}

export interface LiveSlice {
  source: 'mock' | 'live-core';
  core?: CoreConnection;
  coreScope?: string;
  coreCapabilities?: CoreCapabilities;
  coreAccount?: LiveAccount;
  corePermissionDefault?: ResolvedPermissionMode;
  coreDirectoryPermissions: Partial<Record<string, ResolvedPermissionMode>>;
  coreThreadPermissions: Partial<Record<ConvId, ResolvedPermissionMode>>;
  coreIndexLoading?: boolean;
  coreIndexReady?: boolean;
  coreIndexError?: string;
  coreIndexMore?: boolean;
  coreArchive?: boolean;
  coreHistory: Record<ConvId, LiveHistoryState>;
  coreTranscript: Partial<Record<ConvId, LiveTranscriptRange>>;
  coreResources: Record<ConvId, CoreResources>;
  coreWrites: Record<ConvId, LiveWriteState>;
  coreCreated: string[];
  coreActions?: LiveActions;
  loadCoreAnnotations?: (id: ConvId, artifactId: string) => void;
  loadCoreHistory?: (id: ConvId, older?: boolean) => void;
  rememberCoreTurns?: (id: ConvId, cursor: string | undefined, page: CoreRpc['thread/turns/list']['result']) => void;
  openCoreTranscript?: (id: ConvId, item: { turnId: string; id: string }, owner: AbortSignal, request: AbortSignal) => Promise<boolean>;
  pageCoreTranscript?: (id: ConvId, direction: HistoryDirection, retry?: boolean) => void;
  closeCoreTranscript?: (id: ConvId, owner: AbortSignal) => void;
  loadCoreOutput?: (id: ConvId, itemId: string) => void;
  loadCoreIndex?: (archived?: boolean) => void;
}

export const createLiveSlice: StateCreator<OCState, [], [], LiveSlice> = () => ({
  source: coreMode,
  coreDirectoryPermissions: {},
  coreThreadPermissions: {},
  coreHistory: {},
  coreTranscript: {},
  coreResources: {},
  coreWrites: {},
  coreCreated: [],
});
