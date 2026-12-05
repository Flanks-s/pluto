// Conversations and their content. Owner: L3 (the mock engine writes through these actions).
// Actions here are plain state changes. Anything that makes a conversation *move* afterwards (the agent answering,
// a command running after Run) belongs to the runtime: the mock engine today, Core later. The runtime plugs in
// through setConversationRuntime(); every action works without one (Cancel still cancels, Deny still denies).
import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { Conversation, ConvId, PendingRequests, SidechatAnchor, TranscriptItem } from '../types';
import { coreMode } from '../../shell/coreMode';
import { shortNameState, type ShortNameState } from '../../core/shortNames';
import { seedConversations } from '../../mock/seed';
import { recordRequestResult } from '../requestRecords';
import { reportProblem } from '../../organic/ll/problems';

export type ApprovalDecision = 'run' | 'deny' | 'cancel';

/** What a runtime (mock engine, later Core) hears about after the store has applied the user's action. */
export interface ConversationRuntime {
  /** The user's message is already in the transcript; the agent should answer it. */
  sent?: (id: ConvId, text: string) => void;
  /** A message sent while the agent works, with Settings > General > "While Codex is working" = Steer. */
  steered?: (id: ConvId, text: string) => void;
  approval?: (id: ConvId, approvalId: string, decision: ApprovalDecision) => void;
  /** `answer` null = skipped. */
  answered?: (id: ConvId, questionId: string, answer: string | null) => void;
  stopped?: (id: ConvId) => void;
}

let runtime: ConversationRuntime = {};
export function setConversationRuntime(r: ConversationRuntime) { runtime = r; }

function notify<K extends keyof ConversationRuntime>(k: K, ...args: Parameters<NonNullable<ConversationRuntime[K]>>) {
  try {
    (runtime[k] as ((...a: unknown[]) => void) | undefined)?.(...args);
  } catch (err) {
    console.warn(`[runtime.${k}] ignored error`, err);
  }
}

function afterQuestion(pending: PendingRequests): PendingRequests | undefined {
  if (!pending.queue) return pending.approval ? { approval: pending.approval } : undefined;
  const [_, ...requests] = pending.queue.requests;
  return requests.length ? { ...requests[0], queue: { ...pending.queue, requests, index: pending.queue.index + 1 } } : undefined;
}

export interface DataSlice extends ShortNameState {
  conversations: Record<ConvId, Conversation>;
  /** Replace everything with the seed (Reset that really resets: M-RESET). */
  resetData: () => void;
  patchConversation: (id: ConvId, patch: Partial<Conversation>) => void;
  appendItem: (id: ConvId, item: TranscriptItem) => void;
  /** Append text to an item (streaming). */
  appendText: (id: ConvId, itemId: string, text: string) => void;
  /** Patch one item; `meta` is merged, not replaced. */
  updateItem: (id: ConvId, itemId: string, patch: Partial<Omit<TranscriptItem, 'id'>>) => void;
  setDraft: (id: ConvId, text: string) => void;
  /** Composer send: Enter sends (U21, M02). While the agent runs: queued, or steered into the turn (Settings). */
  send: (id: ConvId, text: string, queuedAnchor?: SidechatAnchor | null) => void;
  /** Approval card buttons: Run / Deny / Cancel (M04: all three must work). */
  respondApproval: (id: ConvId, decision: ApprovalDecision) => void;
  /** Question card: an option's label or the user's own words. */
  answerQuestion: (id: ConvId, answer: string) => void;
  /** Question card: Skip (the free-text row is empty). */
  skipQuestion: (id: ConvId) => void;
  /** Stop the running turn (composer stop button, Cancel on an approval). */
  stopRun: (id: ConvId) => void;
  /** A conversation arrives (mock "New Conversation Arrives"); it joins the end of the Dock, or (`organic` false:
   *  Organic is full, W5-28 Q12) only the Organic Drawer's list. */
  addConversation: (c: Conversation, organic?: boolean) => void;

  // ---- W16 sidechats: a sidechat is a Conversation with `parentId`, never in the layout ----
  /** Parent -> the sidechat its pane shows (one open per parent; the others wait, as moons will). */
  sidechatOpen: Record<ConvId, ConvId>;
  /** One-shot: the sidechat whose field takes the keyboard when its pane shows (every new sidechat). The pane clears it. */
  sidechatFocus: ConvId | null;
  /** The column the open pane stands over (static v1): its parts and its Pulse / Tide / glow must not show. */
  sidechatCovering: ConvId | null;
  setSidechatCovering: (id: ConvId | null) => void;
  /** A new moon of `parentId`. A margin ask can answer in place before its pane opens. */
  newSidechat: (parentId: ConvId, opts?: { question?: string; anchor?: SidechatAnchor; startFolded?: boolean }) => ConvId | null;
  /** Carry another margin quote into the existing session's composer. */
  quoteInSidechat: (sideId: ConvId, anchor: SidechatAnchor) => void;
  /** Show `sideId` in the parent's pane (null folds the pane; the sidechat lives on). */
  openSidechat: (parentId: ConvId, sideId: ConvId | null) => void;
  /** Close: the only ending of a sidechat (Sidechat02). Its run stops and it is gone. */
  closeSidechat: (sideId: ConvId) => void;
  /** "Send to main": the sidechat's last answer, in one line, joins the parent's transcript. */
  sendSidechatToMain: (sideId: ConvId) => void;
}

const now = () => Date.now();
let sideSerial = 0;
const sidechatBirths = new Map<ConvId, ConvId>();
const sidechatTones = new Map<ConvId, number>();

/** A moon's accent: the parent's colour moved toward white or black, one step per moon (Sidechat02 board). */
function moonColor(hex: string, n: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#c8c8c8';
  const v = parseInt(m[1], 16);
  const rgb = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  const steps = [0.34, 0.6, 0.12, -0.22];
  const k = steps[n % steps.length];
  const out = rgb.map(c => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k)));
  return `#${out.map(c => c.toString(16).padStart(2, '0')).join('')}`;
}

/** A short title: the quoted words, or the question's first words (the board's "Row height"). */
function sidechatTitle(question?: string, quote?: string): string {
  const src = (quote ?? question ?? '').replace(/\s+/g, ' ').trim();
  if (!src) return 'New sidechat';
  const cjk = /[㐀-鿿]/.test(src);
  let t = cjk ? src.slice(0, 12) : src.split(' ').slice(0, 4).join(' ');
  t = t.replace(/[.,;:!?。，；：！？]+$/, '');
  if ((cjk && src.length > 12) || (!cjk && src.split(' ').length > 4)) t += '…';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** The first sentence of an answer, without markup: what "Send to main" carries. */
function firstSentence(text: string): string {
  const plain = text.replace(/```[\s\S]*?```/g, '').replace(/\*\*|`/g, '').replace(/^#+\s*/gm, '').trim();
  const m = /^([\s\S]*?[.!?。！？])(\s|$)/.exec(plain);
  return (m ? m[1] : plain.split('\n')[0]).trim();
}

export const createDataSlice: StateCreator<OCState, [], [], DataSlice> = (set, get, api) => ({
  ...shortNameState(api),
  conversations: coreMode === 'mock' ? seedConversations() : {},
  resetData: () => {
    if (get().source === 'live-core') return;
    sidechatBirths.clear();
    sidechatTones.clear();
    set({ conversations: seedConversations(), sidechatOpen: {}, sidechatFocus: null });
  },
  patchConversation: (id, patch) =>
    set(s => {
      const c = s.conversations[id];
      if (!c) return s;
      if (s.source === 'live-core') {
        // UI actions may edit local presentation and the next model choice only.
        const { body, color, notify, draft, model } = patch;
        patch = { body: body ?? c.body, color: color ?? c.color, notify: notify ?? c.notify, draft: draft ?? c.draft, model: model ?? c.model };
      }
      return { conversations: { ...s.conversations, [id]: { ...c, ...patch } } };
    }),
  appendItem: (id, item) =>
    set(s => {
      const c = s.conversations[id];
      if (!c) return s;
      return { conversations: { ...s.conversations, [id]: { ...c, items: [...c.items, item] } } };
    }),
  appendText: (id, itemId, text) =>
    set(s => {
      const c = s.conversations[id];
      if (!c) return s;
      // Streaming touches the last items; search from the end so long conversations stay cheap.
      const i = c.items.findLastIndex(it => it.id === itemId);
      if (i < 0) return s;
      const items = c.items.slice();
      items[i] = { ...items[i], text: items[i].text + text };
      return { conversations: { ...s.conversations, [id]: { ...c, items } } };
    }),
  updateItem: (id, itemId, patch) =>
    set(s => {
      const c = s.conversations[id];
      if (!c) return s;
      const i = c.items.findLastIndex(it => it.id === itemId);
      if (i < 0) return s;
      const items = c.items.slice();
      const prev = items[i];
      items[i] = { ...prev, ...patch, meta: patch.meta ? { ...prev.meta, ...patch.meta } : prev.meta };
      return { conversations: { ...s.conversations, [id]: { ...c, items } } };
    }),
  setDraft: (id, text) => get().patchConversation(id, { draft: text }),
  send: (id, text, queuedAnchor) => {
    if (get().source === 'live-core') return;
    const c = get().conversations[id];
    const body = text.trim();
    if (!c || !body || c.pending?.queue) return;
    const usesDraftAnchor = !!c.parentId && queuedAnchor === undefined;
    const anchor = usesDraftAnchor ? c.sidechatDraftAnchor : queuedAnchor;
    const clearAnchor = usesDraftAnchor && anchor ? { sidechatDraftAnchor: undefined } : {};
    const quote = anchor ? { quote: anchor.quote } : {};
    if (c.run === 'running') {
      if (get().settings.followUp === 'steer') {
        // Steer: the message joins the running turn now (macOS followUpDefault "steer"); the agent takes it in.
        get().appendItem(id, { id: `s-${now()}-u`, turnId: c.items.at(-1)?.turnId ?? `t-${now()}`, kind: 'user', text: body, meta: { at: now(), steer: true, ...quote } });
        get().patchConversation(id, { draft: '', updatedMinutesAgo: 0, ...clearAnchor });
        notify('steered', id, body);
        return;
      }
      const queuedQuotes = c.queuedSidechatAnchors ?? (anchor ? c.queued.map(() => null) : undefined);
      get().patchConversation(id, {
        queued: [...c.queued, body], draft: '', ...clearAnchor,
        ...(queuedQuotes ? { queuedSidechatAnchors: [...queuedQuotes, anchor ?? null] } : {}),
      });
      return;
    }
    const turnId = `t-${now()}`;
    // A blank sidechat takes its title from its first question.
    if (c.parentId && !c.items.some(i => i.kind === 'user')) get().patchConversation(id, { title: sidechatTitle(body) });
    get().appendItem(id, { id: `${turnId}-u`, turnId, kind: 'user', text: body, meta: { at: now(), ...quote } });
    // A new message answers whatever was pending.
    get().patchConversation(id, { draft: '', run: 'running', pending: undefined, updatedMinutesAgo: 0, ...clearAnchor });
    notify('sent', id, body);
  },
  respondApproval: (id, decision) => {
    if (get().source === 'live-core') return;
    const c = get().conversations[id];
    const ap = c?.pending?.approval;
    if (!c || !ap) return;
    const toolId = c.items.findLast(it => it.kind === 'command' && it.status === 'waiting')?.id;
    get().patchConversation(id, {
      items: recordRequestResult(c, 'approval', { run: 'Approved', deny: 'Denied', cancel: 'Cancelled' }[decision]),
      pending: c.pending?.question ? { question: c.pending.question } : undefined,
      run: decision === 'cancel' ? 'cancelled' : 'running',
      updatedMinutesAgo: 0,
    });
    if (toolId) {
      get().updateItem(id, toolId, {
        status: decision === 'run' ? 'running' : decision === 'deny' ? 'declined' : 'cancelled',
        meta: decision === 'run' ? { startedAt: now() } : {},
      });
    }
    if (decision === 'cancel') {
      get().appendItem(id, { id: `${ap.id}-stop`, turnId: c.items.at(-1)?.turnId ?? 'stop', kind: 'note', text: 'You stopped this turn', meta: { variant: 'stopped', l10n: { msg: 'You stopped this turn' } } });
    }
    notify('approval', id, ap.id, decision);
  },
  answerQuestion: (id, answer) => {
    if (get().source === 'live-core') return;
    const c = get().conversations[id];
    const q = c?.pending?.question;
    const body = answer.trim();
    if (!c || !q || !body) return;
    get().patchConversation(id, {
      items: recordRequestResult(c, 'question', `Answered: ${body}`),
      pending: afterQuestion(c.pending!), updatedMinutesAgo: 0,
    });
    notify('answered', id, q.id, body);
  },
  skipQuestion: id => {
    if (get().source === 'live-core') return;
    const c = get().conversations[id];
    const q = c?.pending?.question;
    if (!c || !q) return;
    get().patchConversation(id, {
      items: recordRequestResult(c, 'question', 'Skipped'),
      pending: afterQuestion(c.pending!), updatedMinutesAgo: 0,
    });
    notify('answered', id, q.id, null);
  },
  stopRun: id => {
    if (get().source === 'live-core') return;
    const c = get().conversations[id];
    if (!c || (c.run !== 'running' && c.run !== 'waiting')) return;
    const streaming = c.streamingItemId;
    get().patchConversation(id, { run: 'cancelled', pending: undefined, streamingItemId: undefined, updatedMinutesAgo: 0 });
    if (streaming) get().updateItem(id, streaming, { status: 'ok' });
    for (const it of c.items) {
      if (it.kind === 'command' && (it.status === 'running' || it.status === 'waiting')) get().updateItem(id, it.id, { status: 'cancelled' });
      if (it.kind === 'thought' && it.status === 'running') get().updateItem(id, it.id, { status: 'ok' });
    }
    get().appendItem(id, { id: `stop-${now()}`, turnId: c.items.at(-1)?.turnId ?? 'stop', kind: 'note', text: 'You stopped this turn', meta: { variant: 'stopped', l10n: { msg: 'You stopped this turn' } } });
    notify('stopped', id);
  },
  sidechatOpen: {},
  sidechatFocus: null,
  sidechatCovering: null,
  setSidechatCovering: id => set(s => (s.sidechatCovering === id ? s : { sidechatCovering: id })),
  newSidechat: (parentId, opts = {}) => {
    if (get().editingDraft) return null;
    // W4-19 (S3001-04): the refusal says so on the action button's island instead of doing nothing.
    if (get().source === 'live-core') {
      reportProblem({ title: 'Couldn’t start a sidechat', sub: 'Not available with Core yet' });
      return null;
    }
    const parent = get().conversations[parentId];
    if (!parent || parent.parentId) return null;
    let id = `S${++sideSerial}`;
    while (get().conversations[id]) id = `S${++sideSerial}`;
    const tone = sidechatTones.get(parentId) ?? Object.values(get().conversations).filter(c => c.parentId === parentId).length;
    sidechatTones.set(parentId, tone + 1);
    const question = opts.question?.trim();
    const at = now();
    const conv: Conversation = {
      id, title: sidechatTitle(question, question ? opts.anchor?.quote : undefined), project: parent.project, parentId, anchor: opts.anchor,
      sidechatDraftAnchor: question ? undefined : opts.anchor,
      body: 'moon', color: moonColor(parent.color, tone), contextUsed: 0.02, run: question ? 'running' : 'idle',
      items: question ? [{ id: `${id}-1`, turnId: `${id}-t1`, kind: 'user', text: question, meta: { at, quote: opts.anchor?.quote } }] : [],
      subAgents: [], model: { ...parent.model }, draft: '', queued: [], unread: 0, updatedMinutesAgo: 0,
    };
    set(s => ({ conversations: { ...s.conversations, [id]: conv } }));
    if (!opts.startFolded) {
      const s = get();
      if (s.layout.full !== parentId) {
        if (s.layout.arrangement === 'focused') s.openFocused(parentId);
        else if (s.layout.columns.includes(parentId)) s.focusColumn(parentId);
        else if (s.layout.full) s.swapIntoColumn(parentId, s.layout.full);
      }
      if (question) get().openSidechat(parentId, id);
      else {
        sidechatBirths.set(parentId, id);
        // Sidechat02 AUTO_OPEN_AT: let the new moon pull away before it takes the pane.
        window.setTimeout(() => {
          if (sidechatBirths.get(parentId) !== id) return;
          sidechatBirths.delete(parentId);
          if (get().conversations[id]) get().openSidechat(parentId, id);
        }, 560);
      }
    }
    if (question) notify('sent', id, question);
    return id;
  },
  quoteInSidechat: (id, anchor) => {
    const s = get(), c = s.conversations[id];
    if (s.source === 'live-core' || !c?.parentId) return;
    const prior = [...(c.anchor ? [c.anchor] : []), ...(c.sidechatAnchors ?? [])];
    const exists = prior.some(a => a.itemId === anchor.itemId && a.quote === anchor.quote);
    s.patchConversation(id, {
      sidechatDraftAnchor: anchor,
      ...(!exists ? { sidechatAnchors: [...(c.sidechatAnchors ?? []), anchor] } : {}),
    });
    get().openSidechat(c.parentId, id);
  },
  openSidechat: (parentId, sideId) => {
    if (get().editingDraft) return;
    sidechatBirths.delete(parentId);
    set(s => {
      const next = { ...s.sidechatOpen };
      if (sideId && s.conversations[sideId]?.parentId === parentId) next[parentId] = sideId;
      else delete next[parentId];
      return { sidechatOpen: next, sidechatFocus: next[parentId] ?? null };
    });
  },
  closeSidechat: sideId => {
    const c = get().conversations[sideId];
    if (!c?.parentId) return;
    notify('stopped', sideId);
    const parentId = c.parentId;
    set(s => {
      const conversations = { ...s.conversations };
      delete conversations[sideId];
      const sidechatOpen = { ...s.sidechatOpen };
      if (sidechatOpen[parentId] === sideId) {
        // Another sidechat of the same parent, if any, takes the pane; otherwise the pane folds away.
        const other = Object.values(conversations).filter(x => x.parentId === parentId).at(-1);
        if (other) sidechatOpen[parentId] = other.id; else delete sidechatOpen[parentId];
      }
      return { conversations, sidechatOpen };
    });
  },
  sendSidechatToMain: sideId => {
    if (get().source === 'live-core') return;
    const c = get().conversations[sideId];
    const parent = c?.parentId ? get().conversations[c.parentId] : undefined;
    const answer = c?.items.findLast(i => i.kind === 'assistant' && i.id !== c.streamingItemId);
    if (!c || !parent || !answer || answer.meta?.sentToMain) return;
    get().appendItem(parent.id, {
      id: `${sideId}-to-${answer.id}`, turnId: parent.items.at(-1)?.turnId ?? `${parent.id}-t0`, kind: 'note',
      text: firstSentence(answer.text), meta: { variant: 'sidechat', title: c.title, color: c.color, from: sideId },
    });
    get().updateItem(sideId, answer.id, { meta: { sentToMain: true } });
  },
  addConversation: (conv, organic = true) =>
    set(s => {
      if (s.conversations[conv.id]) return s;
      const inLayout = s.layout.columns.includes(conv.id) || s.layout.dock.includes(conv.id);
      return {
        conversations: { ...s.conversations, [conv.id]: conv },
        // Layout invariant (layout slice): a conversation is in columns or in the Dock, never both.
        ...(inLayout || !organic ? {} : { layout: { ...s.layout, dock: [...s.layout.dock, conv.id] }, layoutRev: s.layoutRev + 1 }),
      };
    }),
});
