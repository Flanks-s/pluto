// The work inside a "Worked for …" disclosure, the native way (S0102-D1, W6-04; SOL-ANSWER-S0102 §3 "Groups").
// Native builds contiguous groups from eligible tool rows (commands, patches, web searches, tool calls, resolved
// approvals) and flushes them on a standalone row (narration, errors, notes). A group reads as its localized activity
// categories joined: "Read files, ran commands", "Searched the web", "Edited a file" (ChatGPT.app webview
// `407859…js` `localConversation.agentActivity.summary.*`, leading form capitalised). Its icon comes from a
// representative item of the leading category: read / list / search glyphs for exploration, the command glyph for
// execution. Opening a group shows its typed member rows ("Read {path}", "Ran {command}", … `toolSummaryForCmd.*`).
import { isRequestRecord } from '../store/requestRecords';
import type { TranscriptItem } from '../store/types';
import type { L10nText } from '../core/normalize';
import { plural, tr, type Lang, type Msg } from '../i18n';

const basename = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;

export function isApprovalRecord(item: TranscriptItem) {
  return isRequestRecord(item) && item.meta.requestKind === 'approval' && !!item.meta.result;
}

/** A tool row native puts in a group: commands, edits, tool calls (web search, MCP, dynamic), running, done or failed
 *  (a failed command is a member that says so; one followed by its error is a failure card). A request record (what
 *  the user decided on the island: "Denied", "Answered") stands on its own row, so the decision reads without opening
 *  a group (R-W04: the island's Deny is recorded where the reader looks). */
export function isGroupable(item: TranscriptItem) {
  return item.kind === 'command' || item.kind === 'edit' || (item.kind === 'note' && !!item.meta?.tool && !isRequestRecord(item));
}

interface Action { type: string; path?: string; name?: string; query?: string; command?: string }

/** Core's parsed exploration actions of a command (read / search / listFiles), when every action is one of those. */
export function exploration(item: TranscriptItem): Action[] {
  const actions = item.meta?.commandActions as Action[] | undefined;
  // Mixed shell pipelines stay commands. Use the App Server's parsed actions for reads, searches and listings.
  return Array.isArray(actions) && actions.length > 0 && actions.every(a => a.type === 'read' || a.type === 'search' || a.type === 'listFiles')
    ? actions : [];
}

const isWeb = (item: TranscriptItem) => item.meta?.coreType === 'webSearch';
const webPages = (item: TranscriptItem) => {
  const action = item.meta?.webAction as { type?: string } | undefined;
  return action?.type === 'openPage' ? 1 : 0;
};

export type GroupIcon = 'read' | 'list' | 'search' | 'web' | 'command' | 'edit' | 'tool';
type Category = 'read' | 'web' | 'command' | 'edit' | 'tool';

/** One category of a group's label and its count (S0201-14: words at render, groupLabel). */
export interface GroupPart { c: Category; n: number }

/** The label and icon of a group (native order: categories as they first occur). */
export function groupSummary(items: TranscriptItem[]): { label: GroupPart[]; icon: GroupIcon } {
  const order: Category[] = [];
  const add = (c: Category) => { if (!order.includes(c)) order.push(c); };
  let commands = 0, edits = 0, tools = 0, pages = 0;
  let icon: GroupIcon | undefined;
  const lead = (i: GroupIcon, c: Category) => { if (!order.length || order[0] === c) icon ??= i; };
  for (const item of items) {
    if (item.kind === 'command') {
      const actions = exploration(item);
      if (actions.length) {
        const first = actions[0].type;
        lead(first === 'listFiles' ? 'list' : first === 'search' ? 'search' : 'read', 'read');
        add('read');
      } else {
        lead('command', 'command');
        add('command');
        commands++;
      }
    } else if (item.kind === 'edit') {
      lead('edit', 'edit');
      add('edit');
      edits += 1 + (Array.isArray(item.meta?.more) ? item.meta.more.length : 0);
    } else if (isWeb(item)) {
      lead('web', 'web');
      add('web');
      pages += webPages(item);
    } else if (!isApprovalRecord(item)) {
      lead('tool', 'tool');
      add('tool');
      tools++;
    }
  }
  const counts: Record<Category, number> = { read: 0, web: pages, command: commands, edit: edits, tool: tools };
  return { label: order.map(c => ({ c, n: counts[c] })), icon: icon ?? 'command' };
}

/** A group's label in the interface language: "Read files, ran commands" (native `agentActivity.summary.*`). */
export function groupLabel(parts: readonly GroupPart[], lang?: Lang): string {
  const words = parts.map(({ c, n }) => {
    switch (c) {
      case 'read': return tr('read files', undefined, lang);
      case 'web': return n ? plural(n, 'searched the web, read 1 page', 'searched the web, read {n} pages', undefined, lang)
        : tr('searched the web', undefined, lang);
      case 'command': return plural(n, 'ran a command', 'ran commands', undefined, lang);
      case 'edit': return plural(n, 'edited a file', 'edited files', undefined, lang);
      case 'tool': return plural(n, 'called a tool', 'called tools', undefined, lang);
    }
  });
  const label = words.join(tr('sep|, ', undefined, lang));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export interface MemberLine { msg: Msg; vars?: Record<string, string> }

export type MemberPiece = { kind: 'v' | 'o' | 'c'; text: string; title?: string };

/** A member line's pieces in the interface language. */
export function memberPieces(line: MemberLine, lang?: Lang): MemberPiece[] {
  const template = tr(line.msg, undefined, lang);
  const out: MemberPiece[] = [];
  for (const m of template.matchAll(/<([voc])>(.*?)<\/\1>/g)) {
    const used: string[] = [];
    const text = m[2].replace(/\{(\w+)\}/g, (all, k: string) => {
      const v = line.vars?.[k];
      if (v === undefined) return all;
      used.push(v);
      return v;
    });
    out.push({ kind: m[1] as MemberPiece['kind'], text, ...(used.length ? { title: used.join(' ') } : {}) });
  }
  return out;
}

export function memberLines(item: TranscriptItem): MemberLine[] {
  if (item.kind === 'command') {
    const running = item.status === 'running';
    const actions = exploration(item);
    if (actions.length) {
      return actions.map((a): MemberLine => {
        if (a.type === 'listFiles') {
          return a.path ? { msg: running ? '<v>Listing files</v><o>in {path}</o>' : '<v>Listed files</v><o>in {path}</o>', vars: { path: a.path } }
            : { msg: running ? '<v>Listing files</v>' : '<v>Listed files</v>' };
        }
        if (a.type === 'search') {
          if (!a.query) return { msg: running ? '<v>Searching for files</v>' : '<v>Searched for files</v>' };
          return a.path ? { msg: running ? '<v>Searching for</v><c>{query}</c><o>in {path}</o>' : '<v>Searched for</v><c>{query}</c><o>in {path}</o>',
            vars: { query: a.query, path: a.path } }
            : { msg: running ? '<v>Searching for</v><c>{query}</c>' : '<v>Searched for</v><c>{query}</c>', vars: { query: a.query } };
        }
        return { msg: running ? '<v>Reading</v><o>{path}</o>' : '<v>Read</v><o>{path}</o>', vars: { path: a.path || a.name || a.command || item.text } };
      });
    }
    const msg: Msg = running ? '<v>Running</v><c>{command}</c>' : item.status === 'declined' ? '<v>Declined</v><c>{command}</c>'
      : item.status === 'cancelled' ? '<v>Stopped</v><c>{command}</c>' : '<v>Ran</v><c>{command}</c>';
    return [{ msg, vars: { command: item.text } }];
  }
  if (item.kind === 'edit') {
    const more = Array.isArray(item.meta?.more) ? item.meta.more as { file: string }[] : [];
    return [itemText(item), ...more.map(m => m.file)].map(file => ({ msg: item.status === 'running' ? '<v>Editing</v><o>{file}</o>' : '<v>Edited</v><o>{file}</o>',
      vars: { file: basename(file) } }));
  }
  if (isWeb(item)) {
    const action = item.meta?.webAction as { type?: string; url?: string } | undefined;
    if (action?.type === 'openPage' && action.url) return [{ msg: '<v>Read</v><o>{path}</o>', vars: { path: action.url } }];
    return [{ msg: item.status === 'running' ? '<v>Searching</v><c>{query}</c>' : '<v>Searched</v><c>{query}</c>', vars: { query: itemText(item) } }];
  }
  return [{ msg: item.status === 'running' ? '<v>Calling</v><o>{name}</o>' : '<v>Called</v><o>{name}</o>', vars: { name: itemText(item) } }];
}

/** The live status line's activity (board: "Reading 3 files", "Running git status", "Thinking"): the latest running
 *  item of the turn, or nothing between tools and while the answer is written. A msgid and its values: the words are
 *  made at render (liveText), so the line follows a language change. */
export interface LiveAct { msg: Msg; vars?: Record<string, string | number> }

export function liveActivity(items: TranscriptItem[]): LiveAct | null {
  const last = items.at(-1);
  if (!last || (last.status !== 'running')) return null;
  if (last.kind === 'thought') return { msg: 'Thinking' };
  if (last.kind === 'command') {
    const actions = exploration(last);
    const reads = actions.filter(a => a.type === 'read');
    if (reads.length === actions.length && reads.length > 1) return { msg: 'Reading {n} files', vars: { n: reads.length } };
    if (reads.length === 1 && actions.length === 1) {
      const file = basename(reads[0].path || reads[0].name || '');
      return file ? { msg: 'Reading {file}', vars: { file } } : { msg: 'Reading a file' };
    }
    if (actions.length && actions[0].type === 'search') return actions[0].query ? { msg: 'Searching for {query}', vars: { query: actions[0].query } } : { msg: 'Searching' };
    if (actions.length && actions[0].type === 'listFiles') return { msg: 'Listing files' };
    return { msg: 'Running {command}', vars: { command: last.text } };
  }
  if (last.kind === 'edit') return { msg: 'Editing {file}', vars: { file: basename(itemText(last)) } };
  if (isWeb(last)) return { msg: 'Searching the web' };
  if (last.kind === 'note' && last.meta?.tool) return { msg: 'Calling {tool}', vars: { tool: itemText(last) } };
  return null;
}

export const sameAct = (a: LiveAct | null, b: LiveAct | null) =>
  a === b || (!!a && !!b && a.msg === b.msg && JSON.stringify(a.vars) === JSON.stringify(b.vars));

export const liveText = (act: LiveAct | null, lang?: Lang) => (act ? tr(act.msg, act.vars, lang) : '');

/** A text the product wrote into a row (core/normalize.ts `L10nText`), in the interface language. */
export function said(text: L10nText, lang?: Lang): string {
  const vars = text.vars && Object.fromEntries(Object.entries(text.vars).map(([k, v]) => [k, typeof v === 'object' ? said(v, lang) : v]));
  return tr(text.msg, vars, lang);
}

/** A row's text as the reader sees it: the product's own words in the interface language (`meta.l10n`), anything
 *  else (the user's, the model's, a tool's) as it is. */
export function itemText(item: TranscriptItem, lang?: Lang): string {
  const l10n = item.meta?.l10n as L10nText | undefined;
  return l10n && typeof l10n.msg === 'string' ? said(l10n, lang) : item.text;
}

/** How a request ended (store/requestRecords.ts results: "Approved", "Denied", "Cancelled", "Skipped", "Expired",
 *  "Answered: …"), in the interface language. The stored value stays English (other surfaces and checks read it). */
export function requestResult(result: string, lang?: Lang): string {
  return said(resultText(result), lang);
}

export function resultText(result: string): L10nText {
  const answered = /^Answered: ([\s\S]*)$/.exec(result);
  return answered ? { msg: 'Answered: {answer}', vars: { answer: answered[1] } } : { msg: result };
}

/** An in-progress reasoning item can announce that work has started before any summary arrives. */
export function isEmptyThought(item: TranscriptItem) {
  return item.kind === 'thought' && item.status !== 'running' && !item.text.trim();
}
