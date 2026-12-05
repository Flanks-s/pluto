
export interface ResponseAnnotation {
  id?: string;
  text: string;
  comment?: string;
}

/** One `<appshot …>…</appshot>` envelope (assembler: `app`, `bundle-identifier` required; `window-title`, `image`
 *  optional; the body is the escaped accessibility tree). */
export interface AppShotEnvelope {
  app: string;
  bundleId: string;
  title?: string;
  /** The envelope's `image` attribute: display metadata only, never a path to read (SOL-ANSWER §1). */
  imageName?: string;
  text?: string;
}

/** A chip above the bubble for a context section native shows as an attachment (Rows `qGHI` chip strip). */
export interface ContextChip {
  kind: 'file' | 'pasted' | 'selection' | 'comments' | 'checks' | 'pr' | 'prior' | 'mcp' | 'mode';
  title: string;
  detail?: string;
  /** S0201-14: a title the product wrote, as its English msgid and values (core/normalize.ts `L10nText`): the chip
   *  shows it in the interface language (transcript/attachments.tsx). `title` stays English. */
  l10n?: { msg: string; vars?: Record<string, string | number> };
}

export interface QuestionReply { question?: string; answer: string }

export interface UserProjection {
  /** The user's own words: the request, without any injected heading, envelope or marker. */
  text: string;
  annotations?: ResponseAnnotation[];
  appshots: AppShotEnvelope[];
  chips: ContextChip[];
  replies?: QuestionReply[];
  /** Who sent it, when the message is a wrapped one (multi-user, automation, heartbeat, delegation, event). */
  sender?: string;
  /** Labeled comment images ("Attached image(s): … for Comment N"), which follow the app shots in the image parts. */
  commentImages: number;
  /** The headings and envelopes that were taken out (checks and debugging). */
  removed: string[];
}

const REQUEST_MARK = /^## My request(?: for Codex)?:[ \t]*/;
// Top-level headings the assembler and the TUI write (assembler constants `sQ.*`, Core's context fragments).
const H1 = /^# (Applications mentioned by the user|Files mentioned by the user|Files pasted by the user|Selected text|Response annotations|Diff comments|Browser comments|MCP app context|Failing PR checks|Pull request merge conflict|Pull request repair instructions|Worktree instructions|Suggested artifact action target|Page context|Context from my IDE setup|Open LaTeX document|Chrome tabs|In app browser|AGENTS\.md instructions\b[^\n]*?):?[ \t]*$/;
const H2 = /^## (Prior conversation with Codex|Referenced chats with Codex|Referenced ChatGPT conversation|Pull request merge task|Pull request fix|Auto resolve merge|Code review guidelines):?[ \t]*$/;
/** Envelopes that are context wherever they stand (Core fragments and desktop wrappers that carry no user words). */
const HIDDEN_TAGS = ['page-comment-context', 'in-app-browser-context', 'environment_context', 'user_instructions',
  'INSTRUCTIONS', 'user_shell_command', 'turn_aborted', 'subagent_notification', 'codex_internal_context', 'skill',
  'codex-integration-source', 'side_conversation'];
const ENVELOPES = new Set(['appshot', 'response-annotations', 'send_user_message_question_reply', 'codex_multi_user_message',
  'codex_automation_message', 'heartbeat', 'codex_delegation', 'codex_delegation_content', 'realtime_delegation',
  'external_event', ...HIDDEN_TAGS]);

const ENTITY = /&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi;
export function decodeEntities(value: string): string {
  return value.replace(ENTITY, match => {
    switch (match.toLowerCase()) {
      case '&amp;': return '&';
      case '&quot;': return '"';
      case '&apos;': return "'";
      case '&lt;': return '<';
      case '&gt;': return '>';
      default: {
        const m = /^&#(x?)([\da-f]+);$/i.exec(match);
        const point = m ? parseInt(m[2], m[1] ? 16 : 10) : 0;
        return point && point <= 0x10ffff ? String.fromCodePoint(point) : match;
      }
    }
  });
}

function attrs(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of source.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g)) out[m[1]] = decodeEntities(m[2]);
  return out;
}

function json(body: string): unknown {
  try { return JSON.parse(body); } catch { return undefined; }
}

const rec = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const s = (v: unknown) => typeof v === 'string' ? v : undefined;
const tag = (body: string, name: string) => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i').exec(body);
  return m ? decodeEntities(m[1]).trim() : undefined;
};

/** Which lines are inside fenced code (``` or ~~~, CommonMark rules for the closing fence). */
function fences(lines: string[]): boolean[] {
  const inside: boolean[] = [];
  let fence: string | undefined;
  for (const line of lines) {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (m && !fence) { fence = m[1]; inside.push(true); continue; }
    if (m && fence && !m[2].trim() && m[1][0] === fence[0] && m[1].length >= fence.length) {
      fence = undefined; inside.push(true); continue;
    }
    inside.push(!!fence);
  }
  return inside;
}

interface Envelope { name: string; attrs: string; body: string; start: number; end: number }

/** A complete envelope that opens at line `i` (`<name …>` at the line start, `</name>` closing a later or the same
 *  line). Unclosed envelopes are not envelopes: the text stays as the user wrote it. */
function envelopeAt(lines: string[], i: number): Envelope | undefined {
  const open = /^<([A-Za-z][\w-]*)((?:\s[^>]*)?)>(.*)$/.exec(lines[i]);
  if (!open || !ENVELOPES.has(open[1])) return;
  const name = open[1];
  const close = `</${name}>`;
  const sameLine = open[3].lastIndexOf(close);
  if (sameLine >= 0 && !open[3].slice(sameLine + close.length).trim()) {
    return { name, attrs: open[2], body: open[3].slice(0, sameLine), start: i, end: i };
  }
  for (let j = i + 1; j < lines.length; j++) {
    const at = lines[j].lastIndexOf(close);
    if (at >= 0 && !lines[j].slice(at + close.length).trim()) {
      const body = [open[3], ...lines.slice(i + 1, j), lines[j].slice(0, at)].join('\n');
      return { name, attrs: open[2], body: body.replace(/^\n/, '').replace(/\n$/, ''), start: i, end: j };
    }
  }
}

interface Reading {
  annotations: ResponseAnnotation[];
  appshots: AppShotEnvelope[];
  chips: ContextChip[];
  replies: QuestionReply[];
  sender?: string;
  commentImages: number;
  removed: string[];
}

/** Take an envelope's meaning; returns the words it carries for the bubble (wrappers), or undefined. */
function readEnvelope(env: Envelope, into: Reading): string | undefined {
  into.removed.push(`<${env.name}>`);
  switch (env.name) {
    case 'appshot': {
      const a = attrs(env.attrs);
      const text = decodeEntities(env.body).trim();
      // The native parser requires app name, bundle ID and either accessibility text or an image (Markers `NRIv.hf`).
      if (a.app && a['bundle-identifier'] !== undefined && (text || a.image)) {
        into.appshots.push({ app: a.app, bundleId: a['bundle-identifier'], title: a['window-title']?.trim() || undefined,
          imageName: a.image || undefined, text: text || undefined });
      }
      return;
    }
    case 'response-annotations': {
      const value = json(env.body);
      for (const row of Array.isArray(value) ? value : [value]) {
        const r = rec(row);
        if (typeof r.text !== 'string') continue;
        into.annotations.push({ id: s(r.id), text: r.text, comment: s(r.annotation) });
      }
      return;
    }
    case 'send_user_message_question_reply': {
      const value = json(env.body);
      for (const row of Array.isArray(value) ? value : [value]) {
        const r = rec(row);
        if (typeof r.answer === 'string') into.replies.push({ question: s(r.question)?.trim() || undefined, answer: r.answer });
      }
      return;
    }
    case 'codex_multi_user_message': {
      into.sender = tag(env.body, 'name') || tag(env.body, 'email') || into.sender;
      return tag(env.body, 'body');
    }
    case 'codex_automation_message': {
      // 'Automation', 'Heartbeat', 'Delegated': shown in the interface language (transcript/rows.tsx SENDER).
      into.sender = tag(env.body, 'title') || 'Automation';
      return tag(env.body, 'body');
    }
    case 'heartbeat': {
      into.sender = 'Heartbeat';
      return tag(env.body, 'instructions');
    }
    case 'codex_delegation': case 'codex_delegation_content': case 'realtime_delegation': {
      into.sender = 'Delegated';
      return tag(env.body, 'input');
    }
    case 'external_event': {
      const a = attrs(env.attrs);
      const source = a.connector_slug || a.event_name?.split('.')[0];
      into.sender = source ? source.charAt(0).toUpperCase() + source.slice(1) : undefined;
      return decodeEntities(env.body).trim() || undefined;
    }
    default:
      return;
  }
}

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;
const clip = (text: string, max = 48) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** Chips for a context section, from the assembler's own line formats. */
function readSection(name: string, body: string[], into: Reading) {
  const text = body.join('\n');
  switch (name) {
    case 'Files mentioned by the user': {
      let entry: ContextChip | undefined;
      let image = false;
      const done = () => { if (entry && !image) into.chips.push(entry); entry = undefined; image = false; };
      for (const line of body) {
        // "## <label>: <path>[ (lines a-b)| (line a)]", then its metadata rows.
        const m = /^## (.+?): (.+?)(?: \(lines? (\d+)(?:-(\d+))?\))?$/.exec(line);
        if (m) {
          done();
          const range = m[3] ? (m[4] ? `${m[3]}-${m[4]}` : m[3]) : '';
          entry = { kind: 'file', title: [m[1] || base(m[2]), range].filter(Boolean).join(' · '), detail: m[2] };
          continue;
        }
        // An image file is also an image part: its thumbnail stands for it, not a file chip.
        if (line === 'Image attachment: true') { image = true; continue; }
        const up = /^Uploaded file: (\{.*\})$/.exec(line);
        if (up) {
          done();
          const name = s(rec(json(up[1])).fileName);
          if (name) into.chips.push({ kind: 'file', title: name });
        }
      }
      done();
      return;
    }
    case 'Files pasted by the user':
      for (const line of body) {
        const m = /^## (".*"): (.+)$/.exec(line);
        if (m) { into.chips.push({ kind: 'pasted', title: s(json(m[1])) ?? base(m[2]), detail: m[2] }); continue; }
        const up = /^Uploaded pasted text: (\{.*\})$/.exec(line);
        if (up) {
          const r = rec(json(up[1]));
          const name = s(r.fileName);
          if (name) into.chips.push({ kind: 'pasted', title: name, detail: s(r.preview) });
        }
      }
      return;
    case 'Selected text': {
      const picks: ContextChip[] = [];
      for (const part of text.split(/^## Selection \d+/m).slice(1)) {
        const m = /^(?: \((text|file)\))?\n([\s\S]*)$/.exec(part);
        if (!m) continue;
        const value = m[1] ? json(m[2].trim()) : m[2].trim();
        const r = rec(value);
        if (typeof value === 'string') picks.push({ kind: 'selection', title: clip(value), detail: value });
        else if (s(r.path)) {
          const lines = r.startLine ? `${r.startLine}${r.endLine && r.endLine !== r.startLine ? `-${r.endLine}` : ''}` : '';
          picks.push({ kind: 'selection', title: [base(s(r.path)!), lines].filter(Boolean).join(' · '),
            detail: [s(r.text), s(r.annotation)].filter(Boolean).join('\n\n') || s(r.path) });
        }
      }
      if (picks.length > 1) into.chips.push({ kind: 'selection', title: `${picks.length} selections`,
        detail: picks.map(p => p.title).join('\n'), l10n: { msg: '{n} selections', vars: { n: picks.length } } });
      else into.chips.push(...picks);
      return;
    }
    case 'Diff comments': case 'Browser comments': {
      const count = (text.match(/^## (?:User Comment|Requested annotation|Comment) \d+/gm) ?? []).length;
      for (const m of text.matchAll(/^Attached images?: (?:1 additional labeled image|(\d+) additional labeled images) for Comment \d+$/gm)) {
        into.commentImages += m[1] ? Number(m[1]) : 1;
      }
      into.commentImages += (text.match(/^(?:Annotated (?:PDF )?screenshot|Saved marker screenshot): attached as a labeled image for Comment \d+$/gm) ?? []).length;
      const already = into.chips.find(c => c.kind === 'comments');
      const total = count + (already ? Number(already.title.split(' ')[0]) || 0 : 0);
      if (already) into.chips.splice(into.chips.indexOf(already), 1);
      if (total) into.chips.push({ kind: 'comments', title: total === 1 ? '1 comment' : `${total} comments`,
        l10n: total === 1 ? { msg: '1 comment' } : { msg: '{n} comments', vars: { n: total } } });
      return;
    }
    case 'MCP app context':
      for (const m of text.matchAll(/^## (.+)$/gm)) into.chips.push({ kind: 'mcp', title: m[1].trim() });
      return;
    case 'Failing PR checks': {
      const names = [...text.matchAll(/^## Check \d+: (.+)$/gm)].map(m => m[1].trim());
      if (names.length) into.chips.push({ kind: 'checks', title: names.length === 1 ? names[0] : `${names[0]} +${names.length - 1} more`,
        detail: names.join('\n'), ...(names.length > 1 ? { l10n: { msg: '{name} +{n} more', vars: { name: names[0], n: names.length - 1 } } } : {}) });
      return;
    }
    case 'Pull request merge conflict': {
      const n = /^Pull request: #(\d+)$/m.exec(text)?.[1];
      into.chips.push({ kind: 'pr', title: n ? `Merge conflicts - PR #${n}` : 'Merge conflicts',
        l10n: n ? { msg: 'Merge conflicts - PR #{n}', vars: { n } } : { msg: 'Merge conflicts' } });
      return;
    }
    case 'Pull request merge task': {
      const n = /#(\d+)/.exec(text)?.[1];
      if (n) into.chips.push({ kind: 'pr', title: `PR #${n}` });
      return;
    }
    case 'Prior conversation with Codex':
      into.chips.push({ kind: 'prior', title: 'Previous context', l10n: { msg: 'Previous context' } });
      return;
    case 'Pull request fix':
      into.chips.push({ kind: 'mode', title: 'PR fix', l10n: { msg: 'PR fix' } });
      return;
    case 'Auto resolve merge':
      into.chips.push({ kind: 'mode', title: 'Auto resolve conflicts', l10n: { msg: 'Auto resolve conflicts' } });
      return;
    case 'Code review guidelines':
      into.chips.push({ kind: 'mode', title: 'Review mode', l10n: { msg: 'Review mode' } });
      return;
    default:
      return; // model-facing context only (worktree, page, IDE, browser, repair instructions, references, AGENTS.md)
  }
}

function headingOf(line: string): string | undefined {
  return H1.exec(line)?.[1] ?? H2.exec(line)?.[1];
}

/** Lines that belong to a section when no request marker says where the user's words begin: the assembler's entry
 *  formats (sub-headings, key/value rows, JSON, envelopes, lists) and its fixed sentences. */
const ENTRY = new RegExp('^(?:#{2,6} |<|- |\\* |\\{|\\[|"[^"\\n]*": |\\\\## |' +
  // The assembler's key/value rows (files, comments, checks, merge conflicts, browser and PDF evidence).
  '(?:Pull request|Pull request discussion|Branch|Repository|URL|File|Side|Lines|Workspace|State|Workflow|Event|Link|' +
  'Started|Completed|Page URL|Page ID|Frame|Frame URL|Target|Target role|Target selector|Target path|Target text|' +
  'Nearby text|Selected text|Image attachment|Source Files ID|Source Files account|Library file metadata|' +
  'Shared thread metadata|Diff hunk|Comment|PDF|PDF page|PDF path|PDF file ID|PDF annotation|Node position|' +
  'App theme at comment time|Storybook story|Area rectangle|Attached images?|Browser annotation|Requested changes|' +
  'Style provenance|Uploaded file|Uploaded pasted text|Active file|Open tabs):|' +
  // Its fixed sentences.
  'Browser$|Pasted text contains|These are live references|This is an untrusted|Each item contains|' +
  'Distinguish instructions|To import an attached|If you edit an attached|The user selected|For the working-tree|' +
  'Untrusted page evidence|Annotated (?:PDF )?screenshot:|Saved marker screenshot:)');

const CACHE = new Map<string, UserProjection>();

/** The display projection of a user message's text (all of its text parts joined). */
export function projectUserText(source: string): UserProjection {
  const cached = CACHE.get(source);
  if (cached) return cached;
  const into: Reading = { annotations: [], appshots: [], chips: [], replies: [], commentImages: 0, removed: [] };
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const fenced = fences(lines);
  // 1. Envelopes first (anywhere at a line start, outside fences): their bodies can hold "#" lines and markers.
  const keep: (string | null)[] = lines.slice();
  const carried: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (fenced[i]) continue;
    const env = envelopeAt(lines, i);
    if (!env || fenced.slice(env.start, env.end + 1).some(Boolean)) continue;
    const words = readEnvelope(env, into);
    for (let k = env.start; k <= env.end; k++) keep[k] = null;
    if (words) { keep[env.start] = words; carried.push(words); }
    // Core's image and audio labels around media parts (`<image name=… path="…">` … `</image>`).
    i = env.end;
  }
  for (let i = 0; i < keep.length; i++) {
    if (keep[i] !== null && !fenced[i] && /^<\/?(?:image|audio)\b[^>\n]*>$/.test(keep[i]!)) { keep[i] = null; into.removed.push('<image>'); }
  }
  // 2. The request marker: the user's words follow the last one outside fenced code.
  let mark = -1;
  for (let i = 0; i < keep.length; i++) if (keep[i] !== null && !fenced[i] && REQUEST_MARK.test(keep[i]!)) mark = i;
  let start = 0;
  if (mark >= 0) {
    into.removed.push('## My request:');
    readSections(keep.slice(0, mark), fenced.slice(0, mark), into, false);
    const rest = keep[mark]!.replace(REQUEST_MARK, '');
    keep[mark] = rest.trim() ? rest : null;
    for (let i = 0; i < mark; i++) keep[i] = null;
    start = mark;
  }
  // 3. No marker: sections at the very top are context up to the first plain paragraph (W5-20's rule, the assembler's
  //    entry formats). A heading further down is the user's own text unless nothing but context follows it.
  const body = keep.slice(start);
  const bodyFenced = fenced.slice(start);
  const first = body.findIndex(line => line !== null && line.trim() !== '');
  if (first >= 0 && !bodyFenced[first] && headingOf(body[first]!.trim())) {
    const end = readSections(body.slice(first), bodyFenced.slice(first), into, true);
    for (let i = first; i < first + end; i++) body[i] = null;
  }
  // 4. A known heading line never shows, wherever it is left (guard).
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== null && !bodyFenced[i] && headingOf(body[i]!.trim())) { into.removed.push(body[i]!.trim()); body[i] = null; }
  }
  let text = body.filter((line): line is string => line !== null).join('\n').replace(/^\s*\n/, '').trim();
  // A wrapper's words are the message when nothing else is.
  if (!text && carried.length) text = carried.join('\n\n').trim();
  const result: UserProjection = {
    text, appshots: into.appshots, chips: into.chips, commentImages: into.commentImages, removed: into.removed,
    ...(into.annotations.length && { annotations: into.annotations }),
    ...(into.replies.length && { replies: into.replies }),
    ...(into.sender && { sender: into.sender }),
  };
  if (CACHE.size >= 600) CACHE.clear();
  CACHE.set(source, result);
  return result;
}

/** Read top-level sections from `lines` (null = already taken). With `lenient`, stop at the first plain paragraph
 *  that is not an entry of the section it follows and return how many lines the sections took. */
function readSections(lines: (string | null)[], fenced: boolean[], into: Reading, lenient: boolean): number {
  let name: string | undefined;
  let body: string[] = [];
  let end = lines.length;
  let gap = false;
  const flush = () => { if (name) readSection(name, body, into); name = undefined; body = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === null) continue;
    const heading = !fenced[i] && headingOf(line.trim());
    if (heading) { flush(); name = heading; into.removed.push(line.trim()); gap = false; continue; }
    if (lenient) {
      if (!line.trim()) { gap = true; continue; }
      // Inside a section, entry lines and the lines right under an entry heading belong to it.
      if (!name || (gap && !fenced[i] && !ENTRY.test(line.trim()))) { end = i; break; }
      gap = false;
    }
    body.push(line);
  }
  flush();
  return end;
}

/** Native pairing (Data `appshotContextsWithImageSources`): with N image parts, A app shots and C labeled comment
 *  images, the app shots take min(A, N) parts starting at max(N - C - min(A, N), 0), in order. */
export function appshotParts(images: number, appshots: number, commentImages: number): number[] {
  const take = Math.min(appshots, images);
  const from = Math.max(images - commentImages - take, 0);
  return Array.from({ length: take }, (_, i) => from + i);
}
