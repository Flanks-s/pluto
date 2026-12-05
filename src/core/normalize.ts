import type { Conversation, PendingRequest, RunState, SubAgent, TranscriptItem } from '../store/types';
import { readUserText } from './messageText.ts';
import { appshotParts, projectUserText } from './userContent.ts';
import { displayCommand } from './commandText.ts';
import type { CoreApproval, CoreItemRow, CoreThread } from './wire.ts';

export const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const str = (value: unknown) => typeof value === 'string' ? value : undefined;
export const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
export const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const strings = (value: unknown) => array(value).filter((v): v is string => typeof v === 'string');
export const textParts = (value: unknown) => array(value).map(v => str(v) ?? str(record(v).text) ?? '');
export const epochMs = (n: number | undefined) => n === undefined ? undefined : n < 1e12 ? n * 1000 : n;
export const recency = (t: CoreThread) => epochMs(t.recencyAt ?? t.updatedAt ?? num(t.createdAt)) ?? 0;
export const isChild = (t: CoreThread) => !!(t.parentThreadId || t.attachedToThreadId || t.ephemeral || record(t.source).subAgent);
export const titleOf = (t: CoreThread) => (t.name?.trim() || readUserText(t.preview ?? '').text.trim().split(/\r?\n/)[0]?.slice(0, 100) || t.id);
export const minutesAgo = (at: number) => at ? Math.max(0, Math.floor((Date.now() - at) / 60_000)) : 0;

export function runOf(status: unknown): RunState {
  switch (status) {
    case 'active': case 'running': case 'inProgress': case 'pendingInit': return 'running';
    case 'completed': return 'done';
    case 'waiting': case 'waitingOnApproval': case 'waitingOnUserInput': return 'waiting';
    case 'failed': case 'errored': case 'systemError': return 'failed';
    case 'interrupted': case 'shutdown': case 'cancelled': return 'cancelled';
    default: return 'idle';
  }
}

function fileDiff(value: unknown) {
  const change = record(value);
  const path = str(change.path) ?? '';
  const kind = record(change.kind);
  const moved = str(kind.move_path) ?? str(kind.movePath);
  const raw = str(change.diff) ?? '';
  const lines = raw.split('\n');
  if (!lines.at(-1)) lines.pop();
  const unified = lines.some(line => line.startsWith('@@'));
  let inHunk = !unified;
  const diff: { k: '+' | '-' | ' '; t: string }[] = [];
  for (const line of lines) {
    if (line.startsWith('@@')) { inHunk = true; continue; }
    if (!inHunk || line.startsWith('\\ No newline')) continue;
    if (!unified && /^(--- |\+\+\+ |diff --git |index )/.test(line) && kind.type === 'update') continue;
    const mark = line[0];
    if (!unified && kind.type === 'add') diff.push({ k: '+', t: line });
    else if (!unified && kind.type === 'delete') diff.push({ k: '-', t: line });
    else diff.push(mark === '+' || mark === '-' || mark === ' ' ? { k: mark, t: line.slice(1) } : { k: ' ', t: line });
  }
  return { file: moved ? `${path} → ${moved}` : path, path, kind: kind.type, moved, diff,
    added: diff.filter(l => l.k === '+').length, removed: diff.filter(l => l.k === '-').length };
}

/** Inline image bytes the transcript accepts (S0102-08: the same type and size checks as the main-process read of a
 *  local file, electron/core-attachments.cjs): PNG, JPEG, GIF or WebP, at most 20 MiB. */
export const IMAGE_BYTES_MAX = 20 * 1024 * 1024;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i;
/** The bytes' own signature, as main checks a file (PNG, JPEG, GIF, WebP): a data URL that only claims a type is refused. */
function signature(url: string) {
  try {
    const head = atob(url.slice(url.indexOf(',') + 1, url.indexOf(',') + 1 + 24).replace(/\s/g, ''));
    return head.startsWith('\x89PNG\r\n\x1a\n') || head.startsWith('\xff\xd8\xff') || /^GIF8[79]a/.test(head) ||
      (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP');
  } catch { return false; }
}
const dataImage = (url: string | undefined) =>
  url && url.length <= IMAGE_BYTES_MAX * 4 / 3 + 64 && DATA_IMAGE.test(url) && signature(url) ? url : undefined;

/** An image a transcript row shows. `local`: a typed local-path part of item `itemId` at content index `part`; its
 *  bytes come only through the validated main-process read (never from a path the renderer names). */
export interface ImageRef {
  source?: string;
  label: string;
  local?: { itemId: string; part: number };
}

const IMAGE_TYPES = ['image', 'localImage', 'inputImage', 'input_image', 'outputImage'];

function imageRefs(parts: unknown[], itemId?: string): ImageRef[] {
  return parts.map(record).flatMap((p, part) => {
    if (!IMAGE_TYPES.includes(str(p.type) ?? '')) return [];
    const url = str(p.url) ?? str(p.imageUrl) ?? str(p.image_url) ?? (p.mimeType && p.data ? `data:${p.mimeType};base64,${p.data}` : undefined);
    const path = str(p.path) ?? (url?.startsWith('file://') ? decodeURIComponent(url.slice(7)) : undefined);
    const label = path?.split(/[\\/]/).at(-1) || 'Image';
    const source = dataImage(url);
    return [{ source, label, ...(!source && path && itemId ? { local: { itemId, part } } : {}) }];
  });
}

const MODEL_WORDS: Record<string, string> = { gpt: 'GPT' };
/** A model slug as people read it, when the catalog has no display name for it ("gpt-6.1-terra" → "GPT-6.1-Terra"). */
export function modelLabel(slug: string, catalog?: (id: string) => string | undefined): string {
  const named = catalog?.(slug);
  if (named) return named;
  return slug.split('-').map(w => MODEL_WORDS[w] ?? (/^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('-');
}

/** Agent names in a collaboration or sub-agent item: the nickname, else the last segment of the agent path. */
function agentName(item: Record<string, unknown>): string | undefined {
  return str(item.agentNickname) ?? str(item.receiverNickname) ?? str(item.agentPath)?.split(/[/:]/).filter(Boolean).at(-1);
}

/** S0201-14: text the product writes into a row, as its English msgid and values (src/i18n): the row's `text` stays
 *  English (search, the index, checks), the transcript shows `meta.l10n` in the interface language at render
 *  (transcript/activity.ts `itemText`). A value may itself be such a text ("an agent"). No i18n import here: node
 *  tests load this file directly. */
export interface L10nText { msg: string; vars?: Record<string, string | number | L10nText> }

const COLLAB_VERBS: Record<string, [running: string, done: string, failed: string]> = {
  // Native labels: webview `407859…js` `localConversation.multiAgentAction.header.*`.
  spawnAgent: ['Creating', 'Created', 'Failed to create'], spawn: ['Creating', 'Created', 'Failed to create'],
  sendInput: ['Messaging', 'Messaged', 'Failed to message'], resumeAgent: ['Resuming', 'Resumed', 'Failed to resume'],
  closeAgent: ['Closing', 'Closed', 'Failed to close'], interrupt: ['Interrupting', 'Interrupted', 'Failed to interrupt'],
  wait: ['Waiting for', 'Waited for', 'Failed waiting for'], list: ['Listing', 'Listed', 'Failed to list'],
};

/** Hidden: an item native does not show in the default transcript, or one with nothing to say. Never its type name. */
const hidden = (row: Omit<TranscriptItem, 'kind' | 'text'>, coreType: string): TranscriptItem =>
  ({ ...row, kind: 'note', text: '', meta: { variant: 'hidden', coreType } });

/** Display names for model slugs (the composer registers its catalog lookup; normalize has no store import). */
let modelNames: ((id: string) => string | undefined) | undefined;
export function setModelNames(lookup: (id: string) => string | undefined) { modelNames = lookup; }

export function transcriptRow(source: CoreItemRow, running = false): TranscriptItem {
  const { item, turnId } = source;
  const at = source.startedAtMs ?? num(item.startedAtMs);
  const ended = source.completedAtMs ?? num(item.completedAtMs);
  const durationMs = num(item.durationMs) ?? (at != null && ended != null ? Math.max(0, ended - at) : undefined);
  const status = runOf(item.status);
  const row = { id: item.id, turnId, status: running || status === 'running' ? 'running' : status === 'failed' ? 'failed' :
    status === 'waiting' ? 'waiting' : item.status === 'declined' ? 'declined' : status === 'cancelled' ? 'cancelled' : 'ok' };
  const meta = { at, durationMs, coreType: item.type, outputDeferred: source.outputDeferred || undefined };
  switch (item.type) {
    case 'agentMessage':
      return { ...row, kind: 'assistant', text: str(item.text) ?? '', meta: { ...meta, phase: item.phase, delivery: item.delivery, questions: item.questions } };
    case 'userMessage': {
      // S0102-08 (W6-32): the request, its app shots, context chips and images, projected from the same content.
      const parts = array(item.content);
      const view = projectUserText(parts.map(record).filter(p => p.type === 'text' || p.type === 'input_text')
        .map(p => str(p.text) ?? '').join('\n'));
      const images = imageRefs(parts, item.id);
      const shotParts = appshotParts(images.length, view.appshots.length, view.commentImages);
      const appshots = view.appshots.map((shot, i) => ({ ...shot, image: i < shotParts.length ? images[shotParts[i]] : undefined }));
      const rest = images.filter((_, i) => !shotParts.includes(i));
      return { ...row, kind: 'user', text: view.text, meta: { ...meta, clientId: item.clientId, images: rest,
        ...(appshots.length && { appshots }), ...(view.chips.length && { chips: view.chips }),
        ...(view.replies && { replies: view.replies }), ...(view.sender && { sender: view.sender }),
        annotations: view.annotations } };
    }
    case 'hookPrompt': {
      // Native: "Hook feedback" above the hook's text (webview `49792…js` case"hookPrompt", `codex.userMessage.hookFeedback`).
      const text = array(item.fragments).map(f => str(record(f).text) ?? '').join('\n').trim();
      return text ? { ...row, kind: 'note', text, meta: { ...meta, variant: 'hook' } } : hidden(row, item.type);
    }
    case 'collabAgentToolCall': {
      const verbs = COLLAB_VERBS[str(item.tool) ?? ''];
      const count = strings(item.receiverThreadIds).length;
      const name = agentName(item);
      const who = name ?? (count > 1 ? `${count} agents` : count === 1 ? 'an agent' : undefined);
      if (!verbs || !who) return hidden(row, item.type);
      const verb = row.status === 'running' ? verbs[0] : row.status === 'failed' ? verbs[2] : verbs[1];
      const l10n: L10nText = { msg: `${verb} {who}`,
        vars: { who: name ?? (count > 1 ? { msg: '{n} agents', vars: { n: count } } : { msg: 'an agent' }) } };
      return { ...row, kind: 'note', text: `${verb} ${who}`, meta: { ...meta, variant: 'agent', l10n } };
    }
    case 'subAgentActivity': {
      const named = agentName(item);
      const name = named ?? 'Agent';
      const kind = str(item.kind) ?? str(record(item.kind).type) ?? '';
      // Native: `localConversation.subagentActivity.*` ("{name} started working", "Sent message to {agent}", …).
      const target = str(item.targetNickname);
      const msg = kind === 'interacted' ? (target ? 'Sent message to {agent}' : 'Sent message to parent')
        : /start/i.test(kind) ? '{name} started working' : /complet|finish|done/i.test(kind) ? '{name} finished'
        : /fail|error/i.test(kind) ? '{name} failed' : /interrupt/i.test(kind) ? '{name} interrupted'
        : /stop|shutdown|close/i.test(kind) ? '{name} stopped' : '{name} updated';
      const text = msg.replace('{agent}', target ?? '').replace('{name}', name);
      const l10n: L10nText = { msg, vars: { agent: target ?? '', name: named ?? { msg: 'Agent' } } };
      return { ...row, kind: 'note', text, meta: { ...meta, variant: 'agent', l10n } };
    }
    case 'modelChanged': {
      const from = str(item.fromModel), to = str(item.toModel);
      if (!to) return hidden(row, item.type);
      const fromName = from ? modelLabel(from, modelNames) : '', toName = modelLabel(to, modelNames);
      return { ...row, kind: 'note', text: from ? `Model changed from ${fromName} to ${toName}.` : `Model changed to ${toName}.`,
        meta: { ...meta, variant: 'model', l10n: from ? { msg: 'Model changed from {from} to {to}.', vars: { from: fromName, to: toName } }
          : { msg: 'Model changed to {to}.', vars: { to: toName } } } };
    }
    case 'modelRerouted': {
      const to = str(item.toModel);
      return to ? { ...row, kind: 'note', text: `Your request was routed to ${modelLabel(to, modelNames)}.`,
        meta: { ...meta, variant: 'model', l10n: { msg: 'Your request was routed to {model}.', vars: { model: modelLabel(to, modelNames) } } } }
        : hidden(row, item.type);
    }
    case 'reasoning':
      return { ...row, kind: 'thought', text: textParts(item.summary).filter(Boolean).join('\n\n'),
        meta: { ...meta, seconds: durationMs == null ? undefined : Math.round(durationMs / 1000) } };
    case 'commandExecution':
      return { ...row, kind: 'command', text: displayCommand(str(item.command) ?? '', array(item.commandActions).map(record)),
        meta: { ...meta, cwd: item.cwd, exitCode: item.exitCode, rawCommand: item.command,
          output: item.aggregatedOutput, commandActions: array(item.commandActions).map(record) } };
    case 'fileChange': {
      const [first, ...more] = array(item.changes).map(fileDiff);
      return { ...row, kind: 'edit', text: first?.file || 'File changes', meta: { ...meta, ...first, more,
        ...(first?.file ? {} : { l10n: { msg: 'File changes' } }) } };
    }
    case 'plan':
      // W6-05: a plan without text is not drawn (it read "Plan").
      return str(item.text)?.trim() ? { ...row, kind: 'note', text: str(item.text)!, meta } : hidden(row, item.type);
    case 'contextCompaction':
      return { ...row, kind: 'note', text: 'Context compacted', meta: { ...meta, variant: 'compaction', l10n: { msg: 'Context compacted' } } };
    case 'webSearch': case 'dynamicToolCall': case 'mcpToolCall': {
      const content = array(item.contentItems ?? record(item.result).content).map(record);
      const name = [str(item.server ?? item.namespace), str(item.tool)].filter(Boolean).join(' · ');
      const fallback = item.type === 'webSearch' ? 'Web search' : 'Tool call';
      const named = name || str(item.query);
      return { ...row, kind: 'note', status: item.success === false ? 'failed' : row.status,
        text: named || fallback,
        meta: { ...meta, tool: true, ...(named ? {} : { l10n: { msg: fallback } }), output: content.map(p => str(p.text)).filter(Boolean).join('\n'), images: imageRefs(content),
          toolError: str(record(item.error).message),
          // S0102-D1 (W6-04): a web search's action (search / openPage / findInPage) names what its group member reads.
          ...(item.type === 'webSearch' && item.action ? { webAction: item.action } : {}) } };
    }
    case 'imageView': case 'imageGeneration':
      return { ...row, kind: 'note', text: item.type === 'imageView' ? 'Viewed image' : 'Generated image',
        meta: { ...meta, l10n: { msg: item.type === 'imageView' ? 'Viewed image' : 'Generated image' }, images: imageRefs([{ ...item, type: 'image', path: item.path ?? item.savedPath }], item.id) } };
    default:
      // S0102-08 (SOL-ANSWER §5): an item type without a row here is hidden, never shown by its type name. Native hides
      // enteredReviewMode, exitedReviewMode and sleep in the transcript too (webview `49792…js` visibility switch).
      return hidden(row, item.type);
  }
}

export function childStates(item: CoreItemRow['item'], at?: number): SubAgent[] {
  const states = record(item.agentsStates);
  const ids = item.type === 'collabAgentToolCall' ? strings(item.receiverThreadIds) :
    item.type === 'subAgentActivity' && typeof item.agentThreadId === 'string' ? [item.agentThreadId] : [];
  return ids.map(id => {
    const state = record(states[id]);
    const activity = record(item.kind);
    const message = str(state.message) ?? str(activity.message);
    return { id, title: str(item.agentNickname) ?? str(item.prompt) ?? id, run: runOf(state.status ?? activity.status ?? item.status),
      startedAt: at, lines: message ? [message] : undefined };
  });
}

export function pendingFor(approvals: CoreApproval[], threadId: string, order: string[] = []): Conversation['pending'] {
  const byId = new Map<string, PendingRequest>();
  for (const receipt of approvals) {
    const request = record(receipt.request);
    const params = record(request.params);
    if ((receipt.threadId ?? params.threadId) !== threadId || byId.has(receipt.approvalId)) continue;
    const method = str(request.method) ?? 'Approval';
    if (method === 'item/tool/requestUserInput') {
      const questions = array(params.questions).map(record);
      const q = questions[0];
      if (!q) continue;
      byId.set(receipt.approvalId, { question: {
        id: receipt.approvalId, header: str(q.header), prompt: str(q.question) ?? 'Request for input',
        options: array(q.options).map(record).flatMap(o => typeof o.label === 'string' ? [{ label: o.label, detail: str(o.description) }] : []),
        of: questions.length > 1 ? { index: 1, total: questions.length } : undefined,
      } });
    } else {
      byId.set(receipt.approvalId, { approval: { id: receipt.approvalId, title: str(receipt.title) ??
        (method.includes('fileChange') ? 'Apply these changes?' : 'Allow this request?'),
      command: str(params.command) ? displayCommand(str(params.command)!, array(params.commandActions).map(record))
        : str(params.message) ?? method, reason: str(params.reason) } });
    }
  }
  const ids = [...new Set([...order, ...byId.keys()])];
  const requests = ids.flatMap(id => byId.get(id) ?? []);
  const [head] = requests;
  if (!head) return undefined;
  const total = ids.length;
  const index = ids.findIndex(id => byId.has(id)) + 1;
  return total > 1 ? { ...head, queue: { requests, index, total } } : head;
}
