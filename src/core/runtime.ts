import { accountWindows } from './accountLimits';
import type { ComposerDefaults } from '../settings/coreSettings';
import { CoreClient, CoreRequestError, type CoreConnection } from './client';
import { CoreHistory, type AnchoredHistory, type HistoryDirection } from './history';
import { configPermissionMode, threadPermissionMode, type ResolvedPermissionMode } from './permissionMode';
import { acceptedTurn, failedReceipt, type CoreReceipt } from './receipts';
import { approvalChoices, coreQuestions, questionAnswer, requestThread } from './requests';
import { coreArtifacts, coreBackground, coreQuotes } from './resources';
import { CoreTimeline, terminal } from './timeline';
import { array, epochMs, isChild, minutesAgo, num, pendingFor, recency, record, runOf, str, titleOf } from './normalize';
import type { CoreApproval, CoreEvent, CoreRolloutUsage, CoreSession, CoreThread } from './wire';
import { oc, useOC, type OCState } from '../store';
import type { LiveAccount, LiveTranscriptRange, LiveWriteState } from '../store/slices/live';
import { IDENTITIES } from '../store/slices/newchat';
import type { Conversation, OrganicLayout, TranscriptItem } from '../store/types';
import { applySettings, baseOf, restoreCorePicker, settingsOf, usePicker } from '../organic/composer/pickerStore';
import { bindPermissionMode, permissionDirectory, permissionModeOf, threadPermissions, turnPermissions } from '../organic/composer/permissions';
import { coreModelChoice, modelDef, newCoreModelChoice, setCoreModels, useCoreModels } from '../organic/composer/models';
import { orbSwapStart } from '../organic/flight/orbSwap';
import { requestRecords } from '../store/requestRecords';
import { eligibleIn, restoreMembers } from '../organic/auto/autoStore';
import { AUTO_MAX, fillAutomatic, organicIds } from '../organic/auto/members';
import { readAutoCols, restoreOrganicLayout } from '../organic/drawer/persistence';
import { placeOrganicArrival, unallocatedPicks } from '../celestial/planetStore';
import { CONVERSATION_BODIES } from '../celestial/bodies';

const INDEX_PAGE = 50;
const ORGANIC_RECENT = 6;
const ORGANIC_CAP = CONVERSATION_BODIES.length;
const timelineEvents = new Set([
  'turn/started', 'turn/completed', 'thread/status/changed', 'thread/readState/changed',
  'thread/tokenUsage/updated', 'turn/plan/updated', 'thread/compacted', 'item/started',
  'item/completed', 'item/agentMessage/delta', 'item/commandExecution/outputDelta', 'item/reasoning/summaryTextDelta', 'error',
]);
const emptyLayout: OrganicLayout = { arrangement: 'auto', columns: [], full: null, dock: [] };

interface ThreadState {
  timeline: CoreTimeline;
  history: CoreHistory;
  busy?: boolean;
  first?: boolean;
  replayed?: boolean;
  details: Map<string, { again: boolean }>;
  childrenRead: Set<string>;
  childIndexRead?: boolean;
  activeRefresh?: { turnId: string; itemId: string };
  refreshTimer?: number;
  permissionRevision?: number;
  range?: { pager: AnchoredHistory; timeline: CoreTimeline; owner: AbortSignal };
}

interface Submission {
  clientId: string;
  text?: string;
  since: number;
  expected?: string;
  queued?: boolean;
  receipt: CoreReceipt;
}

interface FollowUp {
  clientId: string;
  text: string;
  after?: string;
  blocked?: boolean;
}

function localValue<T>(key: string): T | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined; } catch { return undefined; }
}

function saveLocal(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Local preferences are optional. */ }
}

const arrayAnswer = (value: unknown) => array(record(value).answers);
const directoryTime = (thread: CoreThread) => epochMs(thread.updatedAt) ?? recency(thread);

export function connectLiveCore() {
  if (!window.ocCore) {
    useOC.setState({ core: { status: 'reconnecting', error: 'Core IPC is unavailable.' } });
    return;
  }
  const controller = new AbortController();
  const runtime = new LiveRuntime(new CoreClient(window.ocCore), controller.signal);
  window.addEventListener('pagehide', () => controller.abort(), { once: true });
  void runtime.connect();
}

class LiveRuntime {
  private threads = new Map<string, ThreadState>();
  private index = new Map<string, CoreThread>();
  private scope?: string;
  private generation = 0;
  private indexLoaded = false;
  private readonly started = Date.now();
  private startupEvents: CoreEvent[] = [];
  private activeCursor?: string;
  private archiveCursor?: string;
  private archiveLoaded = false;
  private indexBusy = false;
  private sessions: CoreSession[] = [];
  private state?: CoreConnection;
  private resourceReads = new Set<string>();
  private accountEvent = 0;
  private limitsEvent = 0;
  private submissions = new Map<string, Submission>();
  private followUps = new Map<string, FollowUp[]>();
  private followUpHome?: string;
  private defaultsRevision = 0;
  private directoryReads = new Set<string>();
  private creating = false;
  private creatingEvents: CoreEvent[] = [];
  private finishedResponses = new Set<string>();
  private pendingOrder = new Map<string, string[]>();
  private responseLocks = new Map<string, string>();
  private recoveryReads = new Set<string>();
  private restarted = false;

  constructor(private client: CoreClient, private signal: AbortSignal) {}

  async connect() {
    useOC.setState({
      core: { status: 'connecting' }, loadCoreHistory: (id, older) => { void this.open(id, older); },
      rememberCoreTurns: (id, cursor, page) => this.thread(id).history.rememberTurns(cursor, page),
      openCoreTranscript: (id, item, owner, request) => this.openTranscript(id, item, owner, request),
      pageCoreTranscript: (id, direction, retry) => { void this.pageTranscript(id, direction, retry); },
      closeCoreTranscript: (id, owner) => this.closeTranscript(id, owner),
      loadCoreOutput: (id, itemId) => {
        const state = oc();
        const transcript = state.coreTranscript[id];
        const range = this.threads.get(id)?.range;
        const item = state.conversations[id]?.items.find(row => row.id === itemId);
        if ((!transcript || !transcript.newer.more) && item) {
          if (item.meta?.outputDeferred) void this.detail(id, item.turnId, itemId, true);
          return;
        }
        const historical = transcript?.items.find(row => row.id === itemId && row.meta?.outputDeferred);
        if (range && historical) void this.transcriptOutput(id, range, historical.turnId, itemId);
      },
      loadCoreAnnotations: (id, artifactId) => { void this.readAnnotations(id, artifactId); },
      loadCoreIndex: archived => { void this.list(!!archived); },
      coreActions: {
        send: (id, text) => { void this.send(id, text); },
        stop: id => { void this.stop(id); },
        respond: (id, approvalId, answer) => { void this.respond(id, approvalId, answer); },
        rename: (id, title) => { void this.rename(id, title); },
        reconcile: id => { void this.reconcile(id); },
        archive: (id, archived) => this.archive(id, archived),
        readState: (id, unread) => this.changeReadState(id, unread),
        retryQueued: id => {
          const queue = this.followUps.get(id);
          if (!this.writable(id) || !queue?.[0].blocked) return;
          this.setFollowUps(id, [{ ...queue[0], blocked: false }, ...queue.slice(1)]);
          this.drain(id);
        },
      },
    });
    const unsubscribe = useOC.subscribe((s, prev) => {
      if (s.conversations !== prev.conversations && this.scope) for (const [id, c] of Object.entries(s.conversations)) {
        const p = prev.conversations[id];
        if (p && (c.body !== p.body || c.color !== p.color || c.notify !== p.notify)) {
          saveLocal(`${this.scope}:orb:${id}`, { body: c.body, color: c.color, notify: c.notify });
        }
      }
      // S3001-06: Auto's member list is kept beside the layout (null = never edited: the key goes).
      if (this.scope && this.indexLoaded && s.autoMembers !== prev.autoMembers) {
        if (s.autoMembers) saveLocal(`${this.scope}:autoMembers`, s.autoMembers);
        else try { localStorage.removeItem(`${this.scope}:autoMembers`); } catch { /* optional */ }
      }
      if (this.scope && this.indexLoaded && s.autoColsOverride !== prev.autoColsOverride) {
        if (s.autoColsOverride !== null) saveLocal(`${this.scope}:autoCols`, s.autoColsOverride);
        else try { localStorage.removeItem(`${this.scope}:autoCols`); } catch { /* optional */ }
      }
      if (s.layout === prev.layout && s.mode === prev.mode && s.overlay === prev.overlay &&
          s.settings.projectlessDir === prev.settings.projectlessDir) return;
      if (this.scope && this.indexLoaded && s.layout !== prev.layout) saveLocal(`${this.scope}:layout`, s.layout);
      if (s.layout.full && s.layout.full !== prev.layout.full) {
        this.threads.get(s.layout.full)?.timeline.markRead();
        const c = s.conversations[s.layout.full];
        if (c?.unread) {
          const id = s.layout.full;
          if (prev.editingDraft && !s.editingDraft) queueMicrotask(() => this.publish(id, false));
          else this.publish(id, false);
        }
      }
      queueMicrotask(() => this.openVisible());
    });
    const settings = window.ocCoreSettingsUpdates;
    const reloadDefaults = () => { void this.loadDefaults(); };
    const unlisten = settings?.onChange(change => {
      if (change.scope !== this.state?.health?.instanceId) return;
      if (change.defaults) {
        this.defaultsRevision++;
        this.setDefaults(change.defaults);
        if (str(this.state?.health?.workRoot)) void this.loadDefaults();
        else this.refreshDirectoryPermissions();
      }
      if (change.archived) {
        for (const id of change.archived.ids) {
          if (change.archived.action === 'delete') this.removeDeleted(id);
          else if (change.archived.action === 'archive') this.setArchived(id, true);
          else this.revealUnarchived(id);
        }
      }
    });
    window.addEventListener('focus', reloadDefaults);
    try {
      const event = (event: CoreEvent) => this.onEvent(event);
      await this.client.watch(this.signal, state => this.onConnection(state), event, event);
    } finally {
      unsubscribe();
      unlisten?.();
      window.removeEventListener('focus', reloadDefaults);
      this.resetThreads();
    }
  }

  private resetThreads() {
    for (const t of this.threads.values()) window.clearTimeout(t.refreshTimer);
    this.threads.clear();
  }

  private onConnection(state: CoreConnection) {
    const prev = this.state;
    this.state = state;
    const health = state.health;
    const snapshot = health && health !== prev?.health;
    const scope = (state.info?.local ?? state.info?.owned)
      ? `oc-core:local:${state.info?.port}` : `oc-core:attached:${state.info?.port}:${health?.dataDir ?? health?.instanceId}`;
    if (snapshot && this.scope !== scope) {
      this.generation++;
      this.scope = scope;
      this.indexLoaded = this.archiveLoaded = this.indexBusy = false;
      this.activeCursor = this.archiveCursor = undefined;
      this.accountEvent = this.limitsEvent = 0;
      this.resetThreads();
      this.index.clear();
      this.startupEvents = [];
      this.resourceReads.clear();
      this.sessions = [];
      this.submissions.clear();
      this.followUpHome = str(health.codexHome);
      this.followUps = new Map(Object.entries(localValue<Record<string, FollowUp[]>>(this.followUpKey()) ?? {})
        .filter(([, queue]) => Array.isArray(queue) && queue.length && queue.every(entry =>
          typeof entry?.clientId === 'string' && typeof entry.text === 'string' && entry.text.trim())));
      this.defaultsRevision++;
      this.directoryReads.clear();
      useCoreModels.setState({ defaults: undefined });
      this.finishedResponses.clear();
      this.pendingOrder.clear();
      this.recoveryReads.clear();
      this.restarted = false;
      this.creating = false;
      this.creatingEvents = [];
      setCoreModels([]);
      usePicker.setState({ extra: {}, base: {} });
      useOC.setState(s => ({
        ...(s.editingDraft ? { editingDraft: null, editingArrivals: new Map(), editingDepartures: [],
          drawerPinned: false, llCarry: false, dragPreview: null, overlay: { kind: 'none' as const } } : {}),
        coreIndexLoading: false, coreIndexReady: false, coreScope: scope, conversations: {}, layout: emptyLayout, autoSnapshot: null, coreHistory: {}, coreTranscript: {}, coreResources: {},
        coreCapabilities: undefined, coreAccount: undefined, corePermissionDefault: undefined,
        coreDirectoryPermissions: {}, coreThreadPermissions: {}, coreIndexMore: false, coreArchive: false, coreIndexError: undefined,
        coreWrites: {}, coreCreated: state.info?.writeThreads ?? [], newChatDraft: null, newChatPendingArrival: null, newChatHidden: [] }));
      useOC.setState({ autoMembers: null, autoColsOverride: null });
      // An app reload can lose the reply after crossing IPC. Preserve the original client ID.
      for (const [id, saved] of Object.entries(localValue<Record<string, Submission>>(this.submissionKey()) ?? {})) {
        if (!saved?.clientId) continue;
        const receipt: CoreReceipt = { state: 'unknown', requestSent: saved.receipt?.requestSent ?? null,
          message: 'The previous send has no confirmed outcome.' };
        this.submissions.set(id, { ...saved, receipt });
        this.writeState(id, { receipt });
      }
    } else if (snapshot && prev?.health) {
      this.restarted ||= prev.health.instanceId !== health.instanceId;
      if (this.restarted) this.pendingOrder.clear();
      if (state.historyReset || prev.health.instanceId !== health.instanceId) {
        this.generation++;
        for (const id of this.threads.keys()) this.recoveryReads.add(id);
        this.resetThreads();
        this.resourceReads.clear();
        this.indexBusy = false;
        this.accountEvent = this.limitsEvent = 0;
        this.startupEvents = [];
        this.finishedResponses.clear();
        this.creating = false;
        this.creatingEvents = [];
        const writes = { ...oc().coreWrites };
        for (const [id, submission] of this.submissions) {
          if (submission.receipt.state === 'sending') {
            submission.receipt = { state: 'unknown', requestSent: null, message: 'The previous send has no confirmed outcome.' };
          }
          writes[id] = { ...writes[id], receipt: submission.receipt };
        }
        for (const [id, write] of Object.entries(writes)) {
          const response = !this.restarted && write.response
            ? { ...write.response, state: 'unknown' as const } : undefined;
          writes[id] = { ...write, checking: false, renaming: false, response, stopping: undefined };
        }
        this.saveSubmissions();
        useOC.setState({ coreWrites: writes, coreHistory: {}, coreTranscript: {}, coreResources: {},
          coreThreadPermissions: {}, coreIndexLoading: false });
      }
    }
    if (snapshot && (this.restarted || !prev?.health || prev.info?.port !== state.info?.port)) {
      this.responseLocks = new Map(Object.entries(localValue<Record<string, string>>(this.responseKey()) ?? {}));
    }
    const currentSessions = state.sessions;
    const sessionsChanged = currentSessions && currentSessions !== this.sessions;
    if (sessionsChanged) this.sessions = currentSessions;
    useOC.setState({ core: state });
    if (sessionsChanged && !this.restarted) for (const session of currentSessions) {
      const t = this.threads.get(session.id);
      t?.timeline.seedStatus(session.active ? 'active' : session.lastTurn?.status, session.active ?? undefined);
      if (t) this.publish(session.id, false);
    }
    if (state.pendingApprovals !== prev?.pendingApprovals) {
      const changed = new Set([...state.pendingApprovals ?? [], ...prev?.pendingApprovals ?? []]
        .map(requestThread).filter((id): id is string => !!id));
      const quiet = state.approvalEvent !== 'core/approvalRequested' && state.approvalEvent !== 'core/approvalResponded';
      for (const id of changed) {
        if (snapshot || state.status === 'connected') this.updateRequestOrder(id);
        // The response event updates the record and advances the queue together.
        if (state.approvalEvent !== 'core/approvalResponded' && state.approvalEvent !== 'core/approvalExpired') this.publish(id, true, quiet);
      }
    }
    if (snapshot) {
      for (const [approvalId, id] of this.responseLocks) {
        if (!this.pending().some(a => a.approvalId === approvalId && requestThread(a) === id)) {
          this.unlockResponse(id, approvalId);
        } else if (oc().coreWrites[id]?.response?.id !== approvalId) {
          this.writeState(id, { response: { id: approvalId, state: 'unknown' } });
        }
      }
    }
    if (state.status === 'connected' && prev?.status !== 'connected') {
      if (this.restarted) {
        for (const [id, t] of this.threads) {
          this.retireLostTurn(id, t.timeline, health?.lastEventId ?? 0);
        }
        this.restarted = false;
      }
      if (!this.indexLoaded) void this.list();
      else void this.refreshIndex();
      const generation = this.generation;
      void this.recoverHistory(generation);
      void this.loadCatalog(this.generation);
      void this.loadDefaults();
      this.openVisible();
      for (const id of this.followUps.keys()) {
        void this.open(id);
        this.drain(id);
      }
      void this.loadAccount(this.generation);
      for (const [id, submission] of this.submissions) {
        if (submission.receipt.state === 'unknown') void this.reconcile(id);
      }
      void this.client.get('/capabilities').then(coreCapabilities => {
        if (this.state?.health === health) useOC.setState({ coreCapabilities });
      }).catch(() => {});
    }
  }

  private async recoverHistory(generation: number) {
    for (const id of this.recoveryReads) {
      if (!this.current(generation) || this.state?.status !== 'connected') break;
      await this.open(id);
    }
  }

  private retireLostTurn(id: string, timeline: CoreTimeline, through: number) {
    const active = this.sessions.find(session => session.id === id)?.active;
    if (timeline.retireLostTurn(active, through)) {
      this.writeState(id, { stopping: undefined });
      this.publish(id, false, true);
    }
  }

  private submissionKey() { return `${this.scope}:submissions`; }

  private saveSubmissions() {
    if (!this.scope) return;
    saveLocal(this.submissionKey(), Object.fromEntries([...this.submissions].filter(([id]) => this.index.has(id)).map(([id, entry]) => {
      const { text: _text, ...saved } = entry;
      return [id, saved];
    })));
  }

  private writeState(id: string, patch: Partial<LiveWriteState>) {
    useOC.setState(s => ({ coreWrites: { ...s.coreWrites, [id]: { ...s.coreWrites[id], ...patch } } }));
  }

  private writable(id: string, queued = false) {
    const s = oc();
    return (queued || navigator.userActivation.isActive) && this.state?.status === 'connected' && this.state.info?.readOnly === false &&
      !!s.conversations[id] && !s.conversations[id].archived &&
      (this.state.info.writeMode !== 'allowlist' || s.coreCreated.includes(id) || s.newChatDraft === id);
  }

  private pending() {
    return (this.state?.pendingApprovals ?? []).filter(a => !this.finishedResponses.has(a.approvalId));
  }

  private updateRequestOrder(id: string) {
    const active = this.pending().filter(a => requestThread(a) === id).map(a => a.approvalId);
    const prior = this.pendingOrder.get(id) ?? [];
    if (!active.length) this.pendingOrder.delete(id);
    else if (active.some(key => prior.includes(key))) this.pendingOrder.set(id, [...new Set([...prior, ...active])]);
    else this.pendingOrder.set(id, active);
  }

  private responseKey() { return `${this.scope}:responses:${this.state?.health?.instanceId}`; }

  private unlockResponse(id: string, approvalId: string) {
    if (this.responseLocks.delete(approvalId)) saveLocal(this.responseKey(), Object.fromEntries(this.responseLocks));
    if (oc().coreWrites[id]?.response?.id === approvalId) this.writeState(id, { response: undefined, error: undefined });
  }

  private followUpKey() { return `${this.scope}:followUps:${this.followUpHome ?? 'default'}`; }

  private setFollowUps(id: string, queue: FollowUp[], draft?: string) {
    if (queue.length) this.followUps.set(id, queue);
    else this.followUps.delete(id);
    saveLocal(this.followUpKey(), Object.fromEntries(this.followUps));
    const c = oc().conversations[id];
    if (c) this.patch(id, { queued: queue.map(entry => entry.text), ...(c.draft === draft ? { draft: '' } : {}) });
  }

  private drain(id: string) {
    const entry = this.followUps.get(id)?.[0];
    const c = oc().conversations[id];
    const t = this.threads.get(id);
    if (!entry || entry.blocked || !this.writable(id, true) || !t?.first || t.timeline.activeTurnId ||
        entry.after && !t.timeline.finishedTurn(entry.after) ||
        c.run === 'running' || c.run === 'waiting' || c.pending || this.submissions.has(id) ||
        oc().coreWrites[id]?.stopping || !settingsOf(id)) return;
    void this.send(id, entry.text, entry);
  }

  private async send(id: string, draft: string, queued?: FollowUp) {
    const text = draft.trim();
    if (!text || !this.writable(id, !!queued) || this.submissions.has(id) || oc().coreWrites[id]?.stopping) return;
    const conversation = oc().conversations[id];
    const create = oc().newChatDraft === id;
    const t = create ? undefined : this.thread(id);
    const expected = t?.timeline.activeTurnId;
    const queue = this.followUps.get(id) ?? [];
    if (!queued && ((expected && oc().settings.followUp === 'queue') || (!expected && queue.length))) {
      this.setFollowUps(id, [...queue, { clientId: crypto.randomUUID(), text, after: queue.length ? undefined : expected }], draft);
      this.drain(id);
      return;
    }
    if (conversation.pending || (create && this.creating) || (queued && expected)) return;
    if (!create && !expected && (!t?.first || conversation.run === 'running' || conversation.run === 'waiting')) {
      if (t && !t.first) void this.open(id);
      this.writeState(id, { error: 'Wait for Core to finish loading this conversation.' });
      return;
    }
    const selection = settingsOf(id);
    const model = selection && modelDef(selection.id ?? selection.name);
    if (!expected && !model?.wireModel) {
      this.writeState(id, { error: 'Choose an available Core model before sending.' });
      return;
    }
    const modelId = model?.wireModel ?? '';
    const effort = selection && model?.wireEfforts?.[selection.effort] || undefined;
    const tiers = [...array(model?.capabilities?.serviceTiers), ...array(model?.capabilities?.additionalSpeedTiers)]
      .map(tier => str(record(tier).id) ?? str(tier));
    const tier = selection?.speed === 3 ? 'ultrafast' : selection?.speed === 2 ?
      tiers.find(tier => tier === 'fast' || tier === 'priority') ?? 'default' : 'default';
    const permission = permissionModeOf(id);
    const generation = this.generation;
    const submission: Submission = { clientId: queued?.clientId ?? crypto.randomUUID(), text: draft, since: Date.now(), expected, queued: !!queued,
      receipt: { state: 'sending', requestSent: null } };
    this.submissions.set(id, submission);
    this.writeState(id, { receipt: submission.receipt, error: undefined });
    if (!create) this.saveSubmissions();
    try {
      if (create) {
        this.creating = true;
        const cwd = conversation.projectKey ? [...this.index.values()].find(t =>
          (t.projectId ?? t.cwd?.replace(/[\\/]+$/, '')) === conversation.projectKey)?.cwd
          // Settings > General > Chats without a project (S3002-09c); empty = Core's own default.
          : oc().settings.projectlessDir || undefined;
        const result = await this.client.write('thread/start', { model: modelId, cwd,
          ...threadPermissions(permission),
          config: effort ? { model_reasoning_effort: effort } : undefined });
        if (!this.current(generation)) return;
        if (!result?.thread?.id) throw new CoreRequestError({ message: 'Core did not return the new thread ID.', requestSent: true });
        // A fast receipt can arrive while R3-16 still owns the seed or while switching modes. Let that flight
        // land with the draft ID before promoting the seat and its composer to the Core ID.
        while (this.current(generation) && oc().newChatDraft === id &&
            (orbSwapStart(id) !== undefined || document.querySelector('.oc-flight-catch'))) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        }
        if (!this.current(generation)) return;
        this.submissions.delete(id);
        const draft = id, nextPermission = permissionModeOf(draft);
        id = this.bindCreatedChat(id, conversation, result.thread);
        bindPermissionMode(draft, id, nextPermission);
        if (selection) applySettings(id, selection);
        this.submissions.set(id, submission);
        this.saveSubmissions();
      }
      const input = [{ type: 'text' as const, text }];
      const params = { threadId: id, clientUserMessageId: submission.clientId, input };
      const through = this.state?.lastEventId ?? 0;
      const result = expected ? await this.client.write('turn/steer', { ...params, expectedTurnId: expected }) :
        await this.client.write('turn/start', {
          ...params, model: modelId, effort, serviceTierForTurn: tier,
          ...turnPermissions(permission, this.index.get(id)?.cwd ?? this.sessions.find(t => t.id === id)?.cwd),
          ...(selection?.daybreak && { cyberAccessProgram: 'daybreakBlue' }),
        });
      if (!this.current(generation) || this.submissions.get(id) !== submission) return;
      const turn = acceptedTurn(result, expected);
      if (!turn) throw new CoreRequestError({ message: 'Core did not confirm the expected turn ID.', requestSent: true });
      this.thread(id).timeline.acceptTurn(turn, through);
      this.acceptSubmission(id, submission, turn.id, 'reply');
      this.publish(id);
    } catch (error) {
      if (!this.current(generation) || this.submissions.get(id) !== submission) return;
      const receipt = submission.receipt = failedReceipt(error);
      if (receipt.state === 'refused') {
        this.submissions.delete(id);
        if (queued) this.setFollowUps(id, (this.followUps.get(id) ?? []).map(entry =>
          entry.clientId === queued.clientId ? { ...entry, blocked: true } : entry));
      }
      this.writeState(id, { receipt, error: queued && receipt.state === 'refused' ? `Queue paused. ${receipt.message}` : undefined });
      if (oc().newChatDraft !== id) {
        this.saveSubmissions();
        if (receipt.state === 'unknown') void this.reconcile(id);
      } else if (receipt.state === 'unknown') void this.refreshIndex();
    } finally {
      if (create && this.current(generation)) {
        this.creating = false;
        for (const event of this.creatingEvents.splice(0)) this.onEvent(event);
      }
      if (this.current(generation)) this.drain(id);
    }
  }

  private bindCreatedChat(draft: string, conversation: Conversation, thread: CoreThread) {
    const { id } = thread;
    this.index.set(id, thread);
    const cwd = thread.cwd?.replace(/[\\/]+$/, '');
    useOC.setState(s => ({ coreCreated: [...s.coreCreated, id] }));
    oc().bindCoreNewChat(draft, { ...conversation, id, title: thread.name?.trim() || conversation.title, project: cwd?.split(/[\\/]/).at(-1),
      projectKey: thread.projectId ?? cwd, coreCwd: thread.cwd, contextKnown: false, coreUpdatedAt: directoryTime(thread) || Date.now() });
    if (this.scope) saveLocal(`${this.scope}:orb:${id}`, { body: conversation.body, color: conversation.color });
    this.arrive(id);
    void this.open(id);
    return id;
  }

  private acceptSubmission(id: string, submission: Submission, turnId: string, via: 'reply' | 'event' | 'history') {
    if (submission.queued) {
      const [next, ...rest] = (this.followUps.get(id) ?? []).filter(entry => entry.clientId !== submission.clientId);
      // A write reply can precede the turn/started event. Only that turn's completion releases the next entry.
      this.setFollowUps(id, next ? [{ ...next, after: turnId }, ...rest] : []);
    }
    this.submissions.delete(id);
    this.saveSubmissions();
    this.writeState(id, { receipt: { state: 'accepted', requestSent: true, turnId, via }, error: undefined });
    const c = oc().conversations[id];
    if (!submission.queued && c && c.draft === submission.text) this.patch(id, { draft: '' });
  }

  private acknowledgeItems(id: string, turnId: string, items: unknown[], via: 'event' | 'history') {
    const submission = this.submissions.get(id);
    if (!submission || submission.expected && submission.expected !== turnId) return false;
    if (!items.some(item => {
      const p = record(item);
      return p.type === 'userMessage' && p.clientId === submission.clientId;
    })) return false;
    this.acceptSubmission(id, submission, turnId, via);
    return true;
  }

  private async reconcile(id: string) {
    const submission = this.submissions.get(id);
    const generation = this.generation;
    if (!submission || submission.receipt.state !== 'unknown' || oc().coreWrites[id]?.checking ||
        oc().newChatHidden.includes(id) || this.state?.status !== 'connected') return;
    this.writeState(id, { checking: true });
    const history = new CoreHistory(this.client, id);
    const through = this.state.lastEventId ?? 0;
    try {
      while (history.hasOlder && this.current(generation) && this.submissions.get(id) === submission) {
        const page = await history.older();
        if (!page || !this.current(generation) || this.submissions.get(id) !== submission) break;
        if (this.acknowledgeItems(id, page.turn.id, page.rows.map(row => row.item), 'history')) {
          this.thread(id).timeline.mergePage(page.turn, page.rows, through, true, page.hasOlderItems);
          this.publish(id, true, true);
          break;
        }
        const startedAt = epochMs(num(page.turn.startedAt));
        if (!submission.expected && startedAt && startedAt + 2_000 < submission.since) break;
      }
    } catch { /* A failed read leaves the original outcome unknown. */ }
    finally {
      if (this.current(generation)) {
        this.writeState(id, { checking: false });
        this.drain(id);
      }
    }
  }

  private async stop(id: string) {
    if (!this.writable(id) || oc().coreWrites[id]?.stopping) return;
    const turnId = this.threads.get(id)?.timeline.activeTurnId;
    if (!turnId) return;
    const generation = this.generation;
    this.writeState(id, { stopping: { turnId }, error: undefined });
    try {
      await this.client.write('turn/interrupt', { threadId: id, turnId });
    } catch (error) {
      if (!this.current(generation) || oc().coreWrites[id]?.stopping?.turnId !== turnId) return;
      const receipt = failedReceipt(error);
      this.writeState(id, { stopping: receipt.state === 'unknown' ? { turnId, unknown: true } : undefined, error: receipt.message });
    }
  }

  private async rename(id: string, name: string) {
    if (!name || !this.writable(id) || oc().newChatDraft === id || oc().coreWrites[id]?.renaming) return;
    const generation = this.generation;
    this.writeState(id, { renaming: true, error: undefined });
    try {
      await this.client.write('thread/name/set', { threadId: id, name });
      if (this.current(generation)) this.name(id, name);
    } catch (error) {
      if (this.current(generation)) {
        const receipt = failedReceipt(error);
        this.writeState(id, { error: receipt.state === 'unknown' ? `Rename outcome unknown. ${receipt.message}` : receipt.message });
        if (receipt.state === 'unknown') void this.refreshIndex();
      }
    } finally { if (this.current(generation)) this.writeState(id, { renaming: false }); }
  }

  private name(id: string, name: string) {
    const old = this.index.get(id);
    if (!old) return;
    this.index.set(id, { ...old, name });
    this.patch(id, { title: name });
  }

  private async respond(id: string, approvalId: string, answer: object) {
    if (!this.writable(id) || this.responseLocks.has(approvalId)) return;
    const head = oc().conversations[id]?.pending;
    if (approvalId !== (head?.approval?.id ?? head?.question?.id)) return;
    const request = this.pending().find(a => a.approvalId === approvalId && requestThread(a) === id);
    if (!request) return;
    // The renderer resolves the choice against the live request again in case the island was leaving.
    const questions = coreQuestions(request);
    const values = Object.fromEntries(Object.entries(record(record(answer).answers)).map(([key, value]) =>
      [key, str(arrayAnswer(value)[0]) ?? '']));
    const valid = questions.length ? questionAnswer(request, values) : approvalChoices(request).find(c =>
      JSON.stringify(c.answer) === JSON.stringify(answer))?.answer;
    if (!valid) return;
    const generation = this.generation;
    // Persist the lock before crossing IPC. The answer itself may contain secrets.
    this.responseLocks.set(approvalId, id);
    saveLocal(this.responseKey(), Object.fromEntries(this.responseLocks));
    this.writeState(id, { response: { id: approvalId, state: 'sending' }, error: undefined });
    try {
      await this.client.respond(id, approvalId, valid);
      if (this.current(generation) && oc().coreWrites[id]?.response?.id === approvalId) {
        // HTTP acknowledges delivery. Core reports whether the request was actually answered or expired.
        this.writeState(id, { response: { id: approvalId, state: 'delivered' } });
      }
    } catch (error) {
      if (!this.current(generation) || oc().coreWrites[id]?.response?.id !== approvalId) return;
      const receipt = failedReceipt(error);
      if (error instanceof CoreRequestError && (error.detail.code === 'APPROVAL_EXPIRED' || error.detail.code === -32003)) {
        this.expireResponse(id, approvalId);
        this.writeState(id, { error: receipt.message });
        return;
      }
      if (receipt.state !== 'unknown') this.unlockResponse(id, approvalId);
      this.writeState(id, { response: this.responseLocks.has(approvalId) ? { id: approvalId, state: 'unknown' } : undefined, error: receipt.message });
    }
  }

  private expireResponse(id: string, approvalId: string) {
    if (this.finishedResponses.has(approvalId)) return;
    this.finishedResponses.add(approvalId);
    this.updateRequestOrder(id);
    const advance = oc().conversations[id]?.pending?.queue && this.pendingOrder.has(id);
    this.thread(id).timeline.expireRequest(approvalId);
    this.unlockResponse(id, approvalId);
    this.publish(id, true, !advance);
  }

  private requestRow(id: string, request: CoreApproval) {
    const pending = pendingFor([request], id);
    const params = record(record(request.request).params);
    const turnId = request.turnId ?? str(params.turnId) ?? this.thread(id).timeline.activeTurnId;
    if (!pending || !turnId) return;
    const row = requestRecords(pending, turnId)[0];
    const followsItem = pending.approval ? str(request.callId) ?? str(params.itemId) : undefined;
    return { row, followsItem };
  }

  private recordResponse(request: CoreApproval, response: object) {
    const id = requestThread(request);
    if (!id || this.finishedResponses.has(request.approvalId)) return;
    this.finishedResponses.add(request.approvalId);
    const entry = this.requestRow(id, request);
    const timeline = this.thread(id).timeline;
    if (entry) {
      const { row, followsItem } = entry;
      const p = record(response);
      const questionText = Object.entries(record(p.answers)).flatMap(([key, value]) =>
        coreQuestions(request).find(q => q.id === key)?.secret ? ['•••'] : arrayAnswer(value).filter((text): text is string => typeof text === 'string'));
      const decision = p.decision ?? p.action;
      const result = row.meta.requestKind === 'question' ? (questionText.length ? `Answered: ${questionText.join(' · ')}` : 'Skipped') :
        decision === 'cancel' ? 'Cancelled' : decision === 'decline' || (p.permissions && !Object.keys(record(p.permissions)).length) ? 'Denied' : 'Approved';
      timeline.recordRequest({ ...row, meta: { ...row.meta, result } }, followsItem);
    }
    this.unlockResponse(id, request.approvalId);
    this.publish(id);
  }

  private thread(id: string) {
    // History cursors and event sequence numbers are discarded together when the log changes.
    let t = this.threads.get(id);
    if (!t) {
      t = { timeline: new CoreTimeline(), history: new CoreHistory(this.client, id), details: new Map(), childrenRead: new Set() };
      const session = this.sessions.find(s => s.id === id);
      t.timeline.seedStatus(session?.active ? 'active' : session?.lastTurn?.status ?? this.index.get(id)?.status?.type, session?.active ?? undefined);
      this.threads.set(id, t);
    }
    return t;
  }

  private async list(archived = false) {
    if (this.state?.status !== 'connected' || this.indexBusy ||
        (archived ? this.archiveLoaded && !this.archiveCursor : this.indexLoaded && !this.activeCursor)) return;
    const generation = this.generation;
    this.indexBusy = true;
    useOC.setState({ coreIndexLoading: true, coreIndexError: undefined });
    try {
      const cursor = archived ? this.archiveCursor : this.activeCursor;
      const page = await this.client.listThreads({ archived, cursor, limit: INDEX_PAGE });
      if (!this.current(generation)) return;
      const first = !this.indexLoaded && !archived;
      const next = page.nextCursor && page.nextCursor !== cursor ? page.nextCursor : undefined;
      // A saved r2 layout may contain old chats outside the first directory page.
      let rows = page.data;
      const missing: string[] = [];
      if (first && readAutoCols(localValue<unknown>(`${this.scope}:autoCols`)) !== null) {
        const saved = localValue<OrganicLayout>(`${this.scope}:layout`);
        if (saved && Array.isArray(saved.columns) && Array.isArray(saved.dock)) {
          missing.push(...[...new Set(organicIds(saved))]
            .filter(id => typeof id === 'string' && !rows.some(t => t.id === id)).slice(0, ORGANIC_CAP));
        }
      }
      // So may the orb-detail picks the scope's first planet allocation keeps (S0101-INT-orb-picks); at most a page.
      if (first && this.scope) {
        missing.push(...unallocatedPicks(this.scope, oc().coreCreated)
          .filter(id => !missing.includes(id) && !rows.some(t => t.id === id)).slice(0, INDEX_PAGE));
      }
      if (missing.length) {
        const found = await Promise.all(missing.map(id => this.client.rpc('thread/read', { threadId: id, includeTurns: false })
          .then(({ thread }) => thread.id === id && !thread.archived ? thread : null).catch(() => null)));
        if (!this.current(generation)) return;
        rows = [...rows, ...found.filter(t => t !== null)];
      }
      if (archived) { this.archiveLoaded = true; this.archiveCursor = next; }
      else { this.indexLoaded = true; this.activeCursor = next; }
      this.mergeIndex(rows, archived, first);
      if (first) {
        for (const event of this.startupEvents.splice(0)) this.onEvent(event);
        for (const [id, queue] of this.followUps) {
          if (queue[0]?.blocked && !this.submissions.has(id)) this.writeState(id, {
            receipt: { state: 'refused', requestSent: false, message: 'Queue paused.' }, error: 'Queue paused.',
          });
          void this.open(id);
        }
      }
      useOC.setState({ coreIndexReady: this.indexLoaded, coreIndexMore: !!this.activeCursor, coreArchive: !this.archiveLoaded || !!this.archiveCursor });
    } catch (error) {
      if (this.current(generation)) useOC.setState({ coreIndexError: message(error) });
    } finally {
      if (this.current(generation)) {
        this.indexBusy = false;
        useOC.setState({ coreIndexLoading: false });
      }
    }
  }

  private async refreshIndex() {
    const generation = this.generation;
    try {
      const page = await this.client.listThreads({ archived: false, limit: INDEX_PAGE });
      if (!this.current(generation)) return;
      const existing = new Set(this.index.keys());
      this.mergeIndex(page.data, false);
      for (const t of page.data) if (!existing.has(t.id) && !isChild(t) && (epochMs(num(t.createdAt)) ?? 0) > this.started) this.arrive(t.id);
    } catch { /* The current sidebar remains available during a failed refresh. */ }
  }

  private mergeIndex(rows: CoreThread[], archived: boolean, initial = false) {
    const all = { ...oc().conversations };
    const children = rows.filter(t => isChild(t) && all[t.id]).map(t => t.id);
    for (const id of children) { delete all[id]; this.index.delete(id); }
    const active = rows.filter(t => !isChild(t)).sort((a, b) => directoryTime(b) - directoryTime(a));
    for (const t of active) {
      this.index.set(t.id, t);
      const prev = all[t.id];
      const session = this.sessions.find(s => s.id === t.id);
      const identity = IDENTITIES[hash(`${this.scope}:${t.id}`) % IDENTITIES.length];
      const appearance = localValue<Pick<Conversation, 'body' | 'color' | 'notify'>>(`${this.scope}:orb:${t.id}`);
      const pending = pendingFor(this.pending(), t.id, this.pendingOrder.get(t.id));
      const c: Conversation = prev ?? { id: t.id, ...identity, ...appearance, title: titleOf(t), contextUsed: 0,
        items: [], subAgents: [], model: coreModelChoice(t.model ?? session?.model, t.reasoningEffort), run: 'idle',
        draft: '', queued: this.followUps.get(t.id)?.map(entry => entry.text) ?? [], unread: 0, updatedMinutesAgo: 0, contextKnown: false };
      const cwd = t.cwd?.replace(/[\\/]+$/, '') ?? session?.cwd;
      const updatedAt = directoryTime(t);
      all[t.id] = { ...c, corePreview: t.preview ?? prev?.corePreview, coreDaybreak: typeof t.daybreakEnabled === 'boolean' ? t.daybreakEnabled : prev?.coreDaybreak,
        title: titleOf(t), updatedMinutesAgo: minutesAgo(updatedAt), coreUpdatedAt: updatedAt, archived: archived || t.archived === true,
        project: cwd?.split(/[\\/]/).at(-1), projectKey: t.projectId ?? cwd, coreCwd: t.cwd ?? session?.cwd ?? prev?.coreCwd,
        pending, run: pending ? 'waiting' : prev?.run ?? runOf(session?.active ? 'active' : session?.lastTurn?.status ?? t.status?.type),
      };
    }
    let layout = oc().layout;
    let members: Partial<Pick<OCState, 'autoMembers' | 'autoColsOverride'>> = {};
    if (initial) {
      const defaults = active.slice(0, ORGANIC_RECENT).map(t => t.id);
      const stored = restoreOrganicLayout(localValue<unknown>(`${this.scope}:layout`), all);
      if (stored) layout = stored;
      else if (!layout.columns.length && !layout.dock.length) {
        const columns = defaults.slice(0, AUTO_MAX).reverse();
        layout = { ...emptyLayout, columns, full: defaults[0] ?? null, dock: defaults.slice(AUTO_MAX) };
      }
      const st = oc();
      const scope = { conversations: all, newChatDraft: st.newChatDraft, newChatHidden: st.newChatHidden };
      const autoColsOverride = readAutoCols(localValue<unknown>(`${this.scope}:autoCols`));
      const max = autoColsOverride ?? AUTO_MAX;
      const restored = restoreMembers(layout, localValue<unknown>(`${this.scope}:autoMembers`), scope, max);
      layout = restored.members || layout.arrangement !== 'auto' ? restored.layout
        : fillAutomatic(layout, all, eligibleIn(scope), max);
      members = { autoMembers: restored.members, autoColsOverride };
    }
    useOC.setState(s => ({
      conversations: all, ...members, ...(layout !== s.layout ? { layout, layoutRev: s.layoutRev + 1 } : {}),
    }));
    if (children.length) this.dropOrganic(children);
    for (const t of active) restoreCorePicker(t.id);
    this.openVisible();
  }

  private arrive(id: string) {
    const s = oc();
    const scope = s.coreScope;
    if (s.deferOrganicArrival(id, () => {
      if (!this.signal.aborted && oc().coreScope === scope) this.arrive(id);
    })) return;
    // W5-28: on replay the saved (or restored) arrangement sets the 11-planet and Dock room limits.
    placeOrganicArrival(id, true);
  }

  private openVisible() {
    if (this.signal.aborted || !this.indexLoaded || this.state?.status !== 'connected') return;
    const { mode, layout, overlay } = oc();
    this.openDirectoryPermissions();
    if (layout.full) void this.open(layout.full);
    if (mode === 'organic') for (const id of layout.columns) void this.open(id);
    if (overlay.kind === 'peek' && oc().conversations[overlay.conv]) void this.open(overlay.conv);
    if (overlay.kind === 'customize' && oc().conversations[overlay.conv]) {
      void this.open(overlay.conv);
      if (!oc().coreResources[overlay.conv]) void this.readResources(overlay.conv);
    }
  }

  private async open(id: string, older = false) {
    const c = oc().conversations[id];
    if (!c || this.signal.aborted || this.state?.status !== 'connected' || oc().newChatHidden.includes(id)) return;
    const t = this.thread(id);
    if (t.busy || (t.first && (!older || !t.history.hasOlder))) return;
    t.busy = true;
    const start = performance.now();
    const generation = this.generation;
    const through = this.state?.lastEventId ?? 0;
    const previous = oc().coreHistory[id];
    this.historyState(id, { ...previous, loading: true, error: undefined });
    try {
      let snapshotStatus;
      if (!t.first) {
        const snapshot = await t.history.read();
        if (!this.current(generation)) return;
        snapshotStatus = snapshot.thread.status?.type;
        t.timeline.seedStatus(snapshotStatus, undefined, through);
        t.timeline.seedReadState(snapshot.readState?.firstUnread, through);
        t.timeline.seedContext(snapshot.thread.tokenUsage, snapshot.thread.turns?.at(-1)?.tokenUsage);
        if (oc().layout.full === id) t.timeline.markRead();
        if (t.timeline.contextKnown) this.publish(id, false, true);
        else void this.readRolloutUsage(id, t, generation);
        if (snapshot.thread.path && (snapshotStatus === 'idle' || snapshotStatus === 'active')) {
          void this.loadThreadPermissions(id, t, generation);
        }
        const meta = { ...this.index.get(id), ...snapshot.thread };
        this.index.set(id, meta);
        const choice = coreModelChoice(meta.model, meta.reasoningEffort);
        const existing = oc().conversations[id];
        this.patch(id, { corePreview: meta.preview, coreDaybreak: meta.daybreakEnabled === true, coreCwd: meta.cwd ?? existing?.coreCwd,
          ...(existing && !baseOf(id) ? { model: choice } : {}) });
        this.openDirectoryPermissions();
      }
      const page = await t.history.older();
      if (!this.current(generation)) return;
      if (page) {
        t.timeline.mergePage(page.turn, page.rows, through, !t.first, page.hasOlderItems);
        this.acknowledgeItems(id, page.turn.id, page.rows.map(row => row.item), 'history');
      }
      if (snapshotStatus === 'notLoaded' && !this.sessions.some(s => s.id === id && s.active)) {
        t.timeline.retireLostTurn(undefined, through);
      }
      const firstPageMs = previous?.firstPageMs ?? Math.round(performance.now() - start);
      const [queued, ...rest] = this.followUps.get(id) ?? [];
      if (queued?.after && !t.timeline.activeTurnId && !this.submissions.has(id) &&
          (snapshotStatus === 'idle' || snapshotStatus === 'notLoaded') &&
          (!page || terminal(page.turn.status))) {
        // A fresh history snapshot can confirm idle after a reconnect skipped the completion event.
        this.setFollowUps(id, [{ ...queued, after: undefined }, ...rest]);
      }
      t.first = true;
      this.recoveryReads.delete(id);
      this.publish(id, true, true);
      this.historyState(id, { loading: false, ready: true, hasOlder: t.history.hasOlder, firstPageMs });
      if (!t.replayed) {
        t.replayed = true;
        void this.readQuotes(id, t, generation);
        void this.replay(id, t, generation, this.state?.health?.lastEventId ?? 0);
      }
      void this.loadKnownChildren(id, t, generation);
      this.drain(id);
    } catch (error) {
      if (this.current(generation)) this.historyState(id, { ...previous, loading: false, error: message(error) });
    } finally {
      t.busy = false;
    }
  }

  private setTranscript(id: string, range: LiveTranscriptRange | undefined) {
    useOC.setState(s => ({ coreTranscript: { ...s.coreTranscript, [id]: range } }));
  }

  private async openTranscript(id: string, item: { turnId: string; id: string }, owner: AbortSignal, request: AbortSignal) {
    if (this.state?.status !== 'connected' || !oc().conversations[id]) return false;
    const generation = this.generation;
    const current = () => this.current(generation) && !owner.aborted && !request.aborted;
    const t = this.thread(id);
    try {
      const seed = await t.history.anchor(item, current);
      if (!seed || !current()) return false;
      const timeline = new CoreTimeline();
      timeline.mergePage(seed.turn, seed.rows, 0, false, seed.hasOlderItems, 'older', seed.hasNewerItems);
      t.range = { owner, timeline, pager: seed.range };
      this.setTranscript(id, {
        items: timeline.projection().items, older: { more: true }, newer: { more: true },
      });
      return true;
    } catch { return false; }
  }

  private closeTranscript(id: string, owner: AbortSignal) {
    const t = this.threads.get(id);
    if (!t || t.range?.owner !== owner) return;
    t.range = undefined;
    this.setTranscript(id, undefined);
  }

  private async pageTranscript(id: string, direction: HistoryDirection, retry = false) {
    const range = this.threads.get(id)?.range;
    const state = oc().coreTranscript[id];
    if (!range || !state || range.owner.aborted || this.state?.status !== 'connected') return;
    const edge = state[direction];
    if (edge.loading || !edge.more || (edge.error && !retry)) return;
    const generation = this.generation;
    const current = () => this.current(generation) && !range.owner.aborted && this.threads.get(id)?.range === range;
    this.setTranscript(id, { ...state, [direction]: { more: true, loading: true } });
    try {
      const page = await range.pager.page(direction, current);
      if (!current()) return;
      if (page) range.timeline.mergePage(page.turn, page.rows, 0, false, page.hasOlderItems, direction, page.hasNewerItems);
      this.setTranscript(id, {
        ...oc().coreTranscript[id]!, items: page ? range.timeline.projection().items : oc().coreTranscript[id]!.items,
        [direction]: { more: range.pager.has(direction) },
      });
    } catch (error) {
      if (current()) this.setTranscript(id, { ...oc().coreTranscript[id]!, [direction]: { more: true, error: message(error) } });
    }
  }

  private async transcriptOutput(id: string, range: NonNullable<ThreadState['range']>, turnId: string, itemId: string) {
    const t = this.threads.get(id)!;
    const generation = this.generation;
    const update = (apply: (s: LiveTranscriptRange) => TranscriptItem[]) => {
      const state = oc().coreTranscript[id];
      if (state && this.current(generation) && !range.owner.aborted && t.range === range) {
        this.setTranscript(id, { ...state, items: apply(state) });
      }
    };
    try {
      const row = await t.history.detail(turnId, itemId);
      if (!row) throw new Error('Core did not return this item.');
      update(() => {
        range.timeline.readDetail(row, 0, true);
        return range.timeline.projection().items;
      });
    } catch (error) {
      update(state => state.items.map(item => item.turnId === turnId && item.id === itemId
        ? { ...item, meta: { ...item.meta, outputError: message(error) } } : item));
    }
  }

  private async replay(id: string, t: ThreadState, generation: number, cutoff: number) {
    let since = 0;
    try {
      while (since < cutoff && this.current(generation)) {
        const page = await this.client.eventPage({ threadId: id, since, limit: 100 });
        if (!this.current(generation)) return;
        for (const e of page.events) if (e.id <= cutoff) t.timeline.metadata(e);
        if (!page.hasMore || page.cursor <= since) break;
        since = page.cursor;
      }
      this.publish(id, true, true);
    } catch { t.replayed = false; }
  }

  private async readRolloutUsage(id: string, t: ThreadState, generation: number) {
    const bridge = window.ocCore;
    if (!bridge?.rolloutUsage || t.timeline.contextKnown) return;
    let result: CoreRolloutUsage = { status: 'unreadable' };
    try {
      const reply = await bridge.rolloutUsage(id);
      if (reply.ok) result = reply.value;
    } catch { /* The IPC connection can close while a rollout is being read. */ }
    if (!this.current(generation) || t.timeline.contextKnown) return;
    t.timeline.seedRolloutUsage(result);
    this.publish(id, false);
  }

  private historyState(id: string, state: NonNullable<ReturnType<typeof oc>['coreHistory'][string]>) {
    useOC.setState(s => ({ coreHistory: { ...s.coreHistory, [id]: state } }));
  }

  private async detail(id: string, turnId: string, itemId: string, output: boolean) {
    const t = this.threads.get(id);
    if (!t) return;
    const key = JSON.stringify([turnId, itemId, output]);
    const current = t.details.get(key);
    if (current) { current.again = !output; return; }
    const job = { again: false };
    t.details.set(key, job);
    const generation = this.generation;
    try {
      do {
        job.again = false;
        const through = this.state?.lastEventId ?? 0;
        const row = await t.history.detail(turnId, itemId);
        if (!this.current(generation)) return;
        if (row) {
          t.timeline.readDetail(row, through, output);
          this.publish(id, true, output);
        } else if (output) throw new Error('Core did not return this item.');
      } while (job.again);
    } catch (error) {
      if (output && this.current(generation)) {
        const c = oc().conversations[id];
        this.patch(id, { items: c?.items.map(i => i.id === itemId ? { ...i, meta: { ...i.meta, outputError: message(error) } } : i) });
      }
    } finally { t.details.delete(key); }
  }

  private onEvent(event: CoreEvent) {
    const p = record(event.params);
    if (event.method === 'core/captureReady') {
      if (p.success === true && p.threadId && !p.clientRequestId && oc().settings.appshotSound) {
        void window.ocCoreSettingsUpdates?.playAppshotSound().catch(() => {});
      }
      return;
    }
    if (event.method === 'account/updated') {
      this.accountEvent = event.id;
      this.limitsEvent = event.id;
      const plan = str(p.planType);
      useOC.setState({ coreAccount: plan ? { plan, windows: [] } : undefined });
      void this.loadAccount(this.generation);
      void this.loadCatalog(this.generation);
      return;
    }
    if (event.method === 'account/rateLimits/updated') {
      this.limitsEvent = event.id;
      this.limits(p);
      return;
    }
    if (!this.indexLoaded) {
      if (this.startupEvents.length < 2000) this.startupEvents.push(event);
      return;
    }
    const incoming = record(p.thread) as CoreThread;
    const id = str(p.threadId) ?? str(incoming.id) ?? requestThread(p as unknown as CoreApproval);
    if (!id) return;
    if (this.creating && event.method === 'thread/started' && !this.index.has(id)) {
      this.creatingEvents.push(event);
      return;
    }
    if (event.method.startsWith('preview/') || event.method.startsWith('scheduler/') || event.method === 'core/notification') {
      if (oc().coreResources[id]) void this.readResources(id);
    }
    if (event.method === 'thread/attachment/updated') {
      const t = this.threads.get(id);
      if (t?.first) void this.readQuotes(id, t, this.generation);
    }
    if (incoming.id && ['thread/started', 'thread/restored'].includes(event.method)) {
      if (isChild(incoming)) {
        if (oc().conversations[id]) this.mergeIndex([incoming], false);
      } else if (!this.index.has(id)) {
        this.mergeIndex([incoming], false);
        if (this.indexLoaded && event.id > (this.state?.health?.lastEventId ?? 0)) this.arrive(id);
      }
    }
    const rank = num(event.emittedAtMs) ?? epochMs(event.time) ?? 0;
    const status = event.method === 'turn/started' ? 'running' : event.method === 'turn/completed' ? runOf(record(p.turn).status) :
      event.method === 'thread/status/changed' ? runOf(record(p.status).type) : undefined;
    if (status) for (const [parent, state] of this.threads) {
      if (state.timeline.updateChildRun(id, status, rank)) this.publish(parent, false);
    }
    if (event.method === 'thread/unarchived' && !oc().conversations[id]) this.revealUnarchived(id);
    if (!oc().conversations[id]) return;
    if (event.method === 'thread/settings/updated') {
      const mode = threadPermissionMode(p.threadSettings);
      if (mode) this.setThreadPermissions(id, mode);
    }
    if (event.method === 'thread/status/changed' && record(p.status).type === 'notLoaded') {
      this.setThreadPermissions(id, undefined);
    }
    if (event.method === 'core/approvalRequested' && typeof p.approvalId === 'string') {
      const entry = this.requestRow(id, p as unknown as CoreApproval);
      if (entry) {
        this.thread(id).timeline.recordRequest(entry.row, entry.followsItem, event.id);
        this.publish(id);
      }
    }
    if (event.method === 'core/approvalResponded' && typeof p.approvalId === 'string') {
      this.recordResponse(p as unknown as CoreApproval, record(p.response));
    }
    if (event.method === 'core/approvalExpired' && typeof p.approvalId === 'string') {
      this.expireResponse(id, p.approvalId);
    }
    if (event.method === 'thread/deleted') {
      this.removeDeleted(id);
      return;
    }
    if (event.method === 'thread/archived' || event.method === 'thread/unarchived') this.setArchived(id, event.method === 'thread/archived');
    if (event.method === 'thread/name/updated') {
      const name = str(p.threadName) ?? str(p.name);
      if (name != null) this.name(id, name || titleOf(this.index.get(id) ?? { id }));
    }
    if (!timelineEvents.has(event.method)) return;
    const t = this.thread(id);
    const refresh = t.timeline.apply(event, oc().layout.full === id);
    const turn = record(p.turn);
    const turnId = str(p.turnId) ?? str(turn.id);
    if (turnId && (event.method === 'item/started' || event.method === 'item/completed')) {
      this.acknowledgeItems(id, turnId, [p.item], 'event');
    }
    if (turnId && event.method === 'turn/completed') {
      this.acknowledgeItems(id, turnId, array(turn.items), 'event');
      if (terminal(str(turn.status) ?? 'completed') && oc().coreWrites[id]?.stopping?.turnId === turnId) {
        this.writeState(id, { stopping: undefined, error: undefined });
      }
    }
    if (refresh) {
      t.activeRefresh = refresh;
      t.refreshTimer ??= window.setTimeout(() => {
        t.refreshTimer = undefined;
        const item = t.activeRefresh;
        if (item && !this.signal.aborted) void this.detail(id, item.turnId, item.itemId, false);
      }, 80);
    }
    this.publish(id);
    this.drain(id);
    if (event.method === 'item/completed') void this.loadKnownChildren(id, t, this.generation);
  }

  private async readQuotes(id: string, state: ThreadState, generation: number) {
    try {
      const quotes = await coreQuotes(this.client, id);
      if (!this.current(generation)) return;
      state.timeline.seedQuotes(quotes);
      this.publish(id, true, true);
    } catch { /* Down-level Core may not expose historical attachments. */ }
  }

  private async readResources(id: string) {
    if (this.resourceReads.has(id)) return;
    this.resourceReads.add(id);
    const generation = this.generation;
    try {
      const [artifacts, background] = await Promise.allSettled([coreArtifacts(this.client, id), coreBackground(this.client, id)]);
      if (!this.current(generation)) return;
      useOC.setState(s => ({ coreResources: { ...s.coreResources, [id]: {
        artifacts: artifacts.status === 'fulfilled' ? artifacts.value : undefined,
        background: background.status === 'fulfilled' ? background.value : undefined,
      } } }));
    } finally { if (this.current(generation)) this.resourceReads.delete(id); }
  }

  private async readAnnotations(id: string, artifactId: string) {
    const artifact = oc().coreResources[id]?.artifacts?.find(a => a.id === artifactId);
    if (!artifact || artifact.annotations) return;
    const generation = this.generation;
    try {
      const rows = await this.client.get('/preview/annotations', new URLSearchParams({ artifactId }));
      if (!this.current(generation)) return;
      const annotations = rows.filter(a => a.artifactId === artifactId && a.threadId === id)
        .flatMap(a => typeof a.text === 'string' ? [a.text] : []);
      useOC.setState(s => {
        const resources = s.coreResources[id];
        if (!resources?.artifacts) return s;
        const artifacts = resources.artifacts.map(a => a.id === artifactId ? { ...a, annotations } : a);
        return { coreResources: { ...s.coreResources, [id]: { ...resources, artifacts } } };
      });
    } catch { /* The artifact's metadata remains visible. */ }
  }

  private async loadKnownChildren(id: string, t: ThreadState, generation: number) {
    if (!t.childIndexRead) {
      t.childIndexRead = true;
      try {
        const page = await this.client.rpc('thread/list', { parentThreadId: id, useStateDbOnly: true, limit: 50 });
        if (!this.current(generation)) return;
        for (const child of page.data) {
          if (child.parentThreadId !== id) continue;
          t.timeline.updateChild({ id: child.id, title: titleOf(child), run: runOf(child.status?.type),
            startedAt: epochMs(num(child.createdAt)) }, recency(child));
        }
        if (t.timeline.subAgents.length) this.publish(id, true, true);
      } catch { /* Archived child threads still surface from collaboration history when present. */ }
    }
    const children = t.timeline.subAgents;
    for (const child of children) {
      if (t.childrenRead.has(child.id) || !this.current(generation)) continue;
      t.childrenRead.add(child.id);
      try {
        const history = new CoreHistory(this.client, child.id);
        const [snapshot, page] = await Promise.all([history.read(), history.older()]);
        if (!this.current(generation)) return;
        const status = page?.turn.status ?? snapshot.thread.status?.type;
        const lines = page?.rows.flatMap(row => row.item.type === 'agentMessage' && typeof row.item.text === 'string' ? [row.item.text] : []).slice(-3);
        // A child index read enriches a parent event without overriding a newer lifecycle status.
        const current = t.timeline.subAgents.find(a => a.id === child.id);
        if (current) {
          t.timeline.enrichChild({ ...current, title: snapshot.thread.name || str(snapshot.thread.agentNickname) || current.title,
            run: current.run === 'idle' ? runOf(status) : current.run, lines: lines?.length ? lines : current.lines });
          this.publish(id, true, true);
        }
      } catch { /* Some historical child threads are no longer readable. */ }
    }
  }

  private publish(id: string, withRows = true, quiet = false) {
    const c = oc().conversations[id];
    if (!c) return;
    const active = this.pending().filter(a => requestThread(a) === id);
    const pending = pendingFor(active, id, this.pendingOrder.get(id));
    const t = this.threads.get(id) ?? (c.pending || pending ? this.thread(id) : undefined);
    if (!t) return;
    const recordIds = new Set<string>();
    for (const request of active) {
      const entry = this.requestRow(id, request);
      if (!entry) continue;
      t.timeline.recordRequest(entry.row, entry.followsItem);
      recordIds.add(entry.row.id);
    }
    const projection = t.timeline.projection(recordIds);
    this.patch(id, { ...projection, pending, run: pending ? 'waiting' : projection.run,
      contextUsed: projection.contextUsed ?? 0, contextKnown: projection.contextUsed !== undefined,
      ...(quiet ? { historyRevision: (c.historyRevision ?? 0) + 1 } : {}),
      ...(!withRows ? { items: c.items } : {}),
    });
  }

  private patch(id: string, patch: Partial<Conversation>) {
    useOC.setState(s => s.conversations[id] ? { conversations: { ...s.conversations, [id]: { ...s.conversations[id], ...patch } } } : s);
  }

  private setArchived(id: string, archived: boolean) {
    this.patch(id, { archived });
    if (archived) this.dropOrganic([id]);
  }

  private dropOrganic(ids: readonly string[]) {
    const s = oc();
    if (s.editingDraft) return; // The store has already removed the tags. Their seats settle on exit.
    const { layout } = s;
    const columns = layout.columns.filter(id => !ids.includes(id));
    const dock = layout.dock.filter(id => !ids.includes(id));
    if (columns.length !== layout.columns.length || dock.length !== layout.dock.length) {
      s.applyLayout({ ...layout, columns, dock, full: columns.includes(layout.full ?? '') ? layout.full : columns[0] ?? null });
    }
  }

  private chatChanges = new Set<string>();

  private async archive(id: string, archived: boolean) {
    const conversation = oc().conversations[id];
    const info = this.state?.info;
    if (!navigator.userActivation.isActive || !conversation || this.state?.status !== 'connected' || info?.readOnly ||
        info?.writeMode === 'allowlist' && !oc().coreCreated.includes(id) || this.chatChanges.has(id)) return false;
    const generation = this.generation;
    this.chatChanges.add(id);
    try {
      const { thread } = await this.client.rpc('thread/read', { threadId: id, includeTurns: false });
      if (!this.current(generation) || thread.id !== id || archived && runOf(thread.status?.type) === 'running') return false;
      await this.client.write(archived ? 'thread/archive' : 'thread/unarchive', { threadId: id });
      if (!this.current(generation)) return false;
      this.setArchived(id, archived);
      return true;
    } catch (error) {
      if (this.current(generation)) this.writeState(id, { error: message(error) });
      return false;
    } finally { this.chatChanges.delete(id); }
  }

  private async changeReadState(id: string, unread: boolean) {
    if (!this.writable(id) || this.chatChanges.has(id)) return false;
    const generation = this.generation;
    this.chatChanges.add(id);
    try {
      const before = await this.client.rpc('thread/read', { threadId: id, includeTurns: false });
      const revision = before.readState?.revision;
      if (!this.current(generation) || !revision || before.thread.id !== id) return false;
      const result = await this.client.write('thread/readState/update', { threadId: id, expectedRevision: revision,
        operation: { type: unread ? 'unread' : 'read' } });
      if (!this.current(generation) || !result.readState?.revision) return false;
      this.thread(id).timeline.seedReadState(result.readState.firstUnread, this.state?.lastEventId ?? 0);
      this.publish(id, false);
      return Boolean(result.readState.firstUnread) === unread;
    } catch (error) {
      if (this.current(generation)) this.writeState(id, { error: message(error) });
      return false;
    } finally { this.chatChanges.delete(id); }
  }

  private removeDeleted(id: string) {
    this.index.delete(id);
    this.submissions.delete(id);
    if (this.followUps.has(id)) this.setFollowUps(id, []);
    this.saveSubmissions();
    const thread = this.threads.get(id);
    window.clearTimeout(thread?.refreshTimer);
    this.threads.delete(id);
    const s = oc();
    if (!s.conversations[id]) return;
    const { [id]: deleted, ...conversations } = s.conversations;
    const { [id]: permission, ...coreThreadPermissions } = s.coreThreadPermissions;
    useOC.setState({ conversations, coreThreadPermissions });
    this.dropOrganic([id]);
  }

  private revealUnarchived(id: string) {
    if (oc().conversations[id]) {
      this.patch(id, { archived: false });
      return;
    }
    const generation = this.generation;
    void this.client.rpc('thread/read', { threadId: id, includeTurns: false }).then(({ thread }) => {
      if (this.current(generation) && thread.id === id) this.mergeIndex([thread], false);
    }).catch(() => {});
  }

  private setDefaults(defaults: ComposerDefaults) {
    useCoreModels.setState({ defaults });
    useOC.setState({ corePermissionDefault: configPermissionMode(defaults) });
    const draft = oc().newChatDraft;
    if (draft && this.state?.info?.writeMode !== 'allowlist' && !baseOf(draft) &&
        (defaults.model || defaults.model_reasoning_effort)) {
      this.patch(draft, { model: newCoreModelChoice() });
    }
  }

  private async loadDefaults() {
    if (this.state?.status !== 'connected') return;
    this.refreshDirectoryPermissions();
    const generation = this.generation;
    const revision = ++this.defaultsRevision;
    try {
      const reply = await window.ocCoreSettingsUpdates?.readDefaults(str(this.state.health?.workRoot));
      if (reply?.ok && this.current(generation) && revision === this.defaultsRevision) this.setDefaults(reply.value);
    } catch { /* Core can still send using its catalog. */ }
  }

  private refreshDirectoryPermissions() {
    this.directoryReads = new Set();
    this.openDirectoryPermissions();
  }

  private openDirectoryPermissions() {
    const bridge = window.ocCoreSettingsUpdates;
    if (!bridge || this.state?.status !== 'connected' || this.state.info?.writeMode === 'allowlist') return;
    const s = oc();
    const { mode, layout } = s;
    const visible = mode === 'organic' ? layout.columns : [layout.full];
    const reads = this.directoryReads;
    const generation = this.generation;
    for (const id of visible) {
      const cwd = id && permissionDirectory(s, id);
      if (!cwd || reads.has(cwd)) continue;
      reads.add(cwd);
      void bridge.readDefaults(cwd).then(reply => {
        if (!this.current(generation) || reads !== this.directoryReads) return;
        if (!reply.ok) { reads.delete(cwd); return; }
        const permissions = configPermissionMode(reply.value);
        useOC.setState(s => ({ coreDirectoryPermissions: { ...s.coreDirectoryPermissions, [cwd]: permissions } }));
      }).catch(() => reads.delete(cwd));
    }
  }

  private async loadThreadPermissions(id: string, thread: ThreadState, generation: number) {
    const bridge = window.ocCoreSettingsUpdates;
    if (!bridge?.readThreadPermissions || this.state?.info?.writeMode === 'allowlist') return;
    if (oc().coreThreadPermissions[id]) return;
    const revision = thread.permissionRevision;
    try {
      const reply = await bridge.readThreadPermissions(id);
      if (!reply.ok || !this.current(generation) || this.threads.get(id) !== thread ||
          thread.permissionRevision !== revision) return;
      const mode = threadPermissionMode(reply.value);
      if (mode) this.setThreadPermissions(id, mode);
    } catch { /* Older Core may not expose resident thread settings. */ }
  }

  private setThreadPermissions(id: string, mode: ResolvedPermissionMode | undefined) {
    const thread = this.threads.get(id);
    if (thread) thread.permissionRevision = (thread.permissionRevision ?? 0) + 1;
    if (oc().coreThreadPermissions[id] === mode) return;
    useOC.setState(s => ({ coreThreadPermissions: { ...s.coreThreadPermissions, [id]: mode } }));
  }

  private async loadCatalog(generation: number) {
    try {
      let cursor: string | undefined;
      const models = [];
      do {
        const page = await this.client.rpc('model/list', { cursor, limit: 50, includeHidden: false });
        if (!this.current(generation)) return;
        models.push(...page.data);
        const next = page.nextCursor;
        if (!next || next === cursor) break;
        cursor = next;
      } while (cursor);
      setCoreModels(models);
      useOC.setState(s => ({ conversations: Object.fromEntries(Object.entries(s.conversations).map(([id, c]) => {
        const t = this.index.get(id);
        const choice = id !== s.newChatDraft ? coreModelChoice(t?.model, t?.reasoningEffort) :
          s.core?.info?.writeMode === 'allowlist' ? coreModelChoice('gpt-6.1-terra', 'max') :
            newCoreModelChoice(modelDef(c.model.id ?? c.model.name) && c.model);
        return [id, baseOf(id) ? c : { ...c, model: choice }];
      })) }));
      for (const id of Object.keys(oc().conversations)) restoreCorePicker(id);
      for (const id of this.followUps.keys()) this.drain(id);
    } catch { /* The model picker stays unavailable without a catalog. */ }
  }

  private async loadAccount(generation: number) {
    const accountAt = this.accountEvent;
    const limitsAt = this.limitsEvent;
    await Promise.allSettled([
      this.client.rpc('account/read', { refreshToken: false }).then(res => {
        if (this.current(generation) && this.accountEvent === accountAt) this.account(res.account);
      }),
      this.client.rpc('account/rateLimits/read', {}).then(res => {
        if (this.current(generation) && this.limitsEvent === limitsAt) this.limits(res);
      }),
    ]);
  }

  private account(value: unknown) {
    const a = record(value);
    const email = str(a.email);
    const name = email ?? (a.type === 'chatgpt' ? 'ChatGPT' : a.type === 'apiKey' ? 'API key' : undefined);
    const plan = str(a.planType);
    this.accountPatch({ name, ...(plan && { plan }), initials: name?.slice(0, 2).toUpperCase() });
  }

  private limits(value: unknown) {
    const { windows, plan } = accountWindows(value);
    this.accountPatch({ windows, ...(plan && { plan }) });
  }

  private accountPatch(patch: Partial<LiveAccount>) {
    useOC.setState(s => ({ coreAccount: { windows: [], ...s.coreAccount, ...patch } }));
  }

  private current(generation: number) { return !this.signal.aborted && this.generation === generation; }
}

function message(error: unknown) { return error instanceof Error ? error.message : String(error); }

function hash(value: string) {
  let n = 0;
  for (const ch of value) n = (Math.imul(n, 31) + ch.charCodeAt(0)) >>> 0;
  return n;
}
