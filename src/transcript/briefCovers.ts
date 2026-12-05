import type { Tokens } from 'marked';
import type { Conversation, TranscriptItem } from '../store/types';
import { isRequestRecord } from '../store/requestRecords';
import type { SummaryPart } from '../summary/options';
import type { AskLine, SheetLine } from './brief';
import { lex } from './markdown';
import type { CoverFamily } from './coverPalette';
import type { L10nText } from '../core/normalize';
import { resultText } from './activity';

/** S0201-14: a cover's own words are kept as msgids and values (core/normalize.ts `L10nText`) and made in the
 *  interface language by CoverHead at render (the sheet that holds covers is memoised); words from the conversation
 *  are plain strings. */
export type CoverText = string | L10nText;

export type CoverBody =
  | { kind: 'kv'; rows: { k: string; v: string }[] }
  | { kind: 'big'; big: string; sub?: string; lines: CoverText[] }
  | { kind: 'mono'; lines: string[] }
  | { kind: 'diff'; added: number; removed: number; note: CoverText }
  | { kind: 'ask'; what: string; mono: boolean; pending: boolean };

export interface Cover {
  /** `data-brief-cover`: the block flights (flights.ts BRIEF_BLOCKS) carry it as one rich block. */
  id: string;
  family: CoverFamily;
  /** The corner tag (board .ic): an English id (`data-cover-tag`), shown through the dictionary (`tag|…`). */
  tag: string;
  /** The small line at the top (board .k). */
  title: CoverText;
  /** What the block did, one line beside its thumbnail when it is older (board .chead .s, 12/16 ink .62). */
  step: CoverText;
  body: CoverBody;
}

const plain = (text: string) => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`_]/g, '').replace(/\s+/g, ' ').trim();
const cut = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);
const base = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
const names = (files: string[]) => (files.length > 3 ? `${files.slice(0, 2).join(', ')} +${files.length - 2}` : files.join(', '));

/** Code fence languages told as a log (their output is lines of a run, not source). */
const LOG_LANGS = new Set(['log', 'logs', 'console', 'output', 'text', 'txt', 'plaintext', 'shell-session', 'terminal']);
const SHELL: CoverText = { msg: 'lang|Shell' };
const LANG_NAMES: Record<string, CoverText> = {
  ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', py: 'Python', python: 'Python', swift: 'Swift',
  rs: 'Rust', go: 'Go', sh: SHELL, bash: SHELL, zsh: SHELL, ps1: 'PowerShell', powershell: 'PowerShell', json: 'JSON',
  yaml: 'YAML', yml: 'YAML', toml: 'TOML', css: 'CSS', html: 'HTML', sql: 'SQL', md: 'Markdown', diff: 'Diff', c: 'C',
  cpp: 'C++', cs: 'C#', java: 'Java', kotlin: 'Kotlin', rb: 'Ruby',
};

/** The brief's items and where each one is (made once per conversation version, not once per block: a long sheet
 *  would otherwise index the whole conversation for every block). */
const indexes = new WeakMap<TranscriptItem[], { items: TranscriptItem[]; at: Map<string, number> }>();
function indexOf(c: Conversation) {
  const source = c.coreBriefItems ?? c.items;
  let ix = indexes.get(source);
  if (!ix) {
    const items = source.filter(item => !isRequestRecord(item));
    ix = { items, at: new Map(items.map((item, i) => [item.id, i])) };
    indexes.set(source, ix);
  }
  return ix;
}

/** The items a stretch covers: after its opener up to its answer (an open stretch: to the end). */
function stretchItems({ items, at }: ReturnType<typeof indexOf>, line: SheetLine): TranscriptItem[] {
  if (line.kind !== 'stretch' || !line.openerId) return [];
  const opener = at.get(line.openerId);
  const end = line.answerId ? at.get(line.answerId) : items.length - 1;
  if (opener === undefined || end === undefined) return [];
  return items.slice(line.answerId === line.openerId ? opener : opener + 1, end + 1);
}

function diffCover(id: string, edits: TranscriptItem[]): Cover | undefined {
  const files: string[] = [];
  let added = 0, removed = 0;
  for (const edit of edits) {
    const parts = [{ file: edit.text, added: edit.meta?.added, removed: edit.meta?.removed },
      ...(Array.isArray(edit.meta?.more) ? edit.meta.more as { file?: string; added?: number; removed?: number }[] : [])];
    for (const p of parts) {
      if (typeof p.file === 'string' && p.file && !files.includes(base(p.file))) files.push(base(p.file));
      added += typeof p.added === 'number' ? p.added : 0;
      removed += typeof p.removed === 'number' ? p.removed : 0;
    }
  }
  if (!files.length) return;
  return { id, family: 'code', tag: 'DIFF', title: cut(files.join(' · '), 60), step: { msg: 'Edited {files}', vars: { files: names(files) } },
    body: { kind: 'diff', added, removed, note: files.length === 1 ? { msg: '1 file' } : { msg: '{n} files', vars: { n: files.length } } } };
}

function tableCover(id: string, t: Tokens.Table): Cover {
  const heads = t.header.map(h => plain(h.text)).filter(Boolean);
  const rows = t.rows.slice(0, 3).map(r => ({ k: plain(r[0]?.text ?? ''), v: plain(r.slice(1).map(c => c.text).join(' · ')) }))
    .filter(r => r.k || r.v);
  return { id, family: 'data', tag: 'TABLE', title: cut(heads.join(' · '), 60),
    step: { msg: t.rows.length === 1 ? '1 row · {heads}' : '{n} rows · {heads}', vars: { n: t.rows.length, heads: cut(heads.join(', '), 48) } },
    body: { kind: 'kv', rows } };
}

function codeCover(id: string, t: Tokens.Code): Cover | undefined {
  const lang = (t.lang ?? '').trim().split(/\s+/)[0].toLowerCase();
  const lines = t.text.split('\n').filter(l => l.trim());
  if (!lines.length) return;
  if (lang === 'diff' || lang === 'patch') {
    const added = lines.filter(l => l.startsWith('+') && !l.startsWith('+++')).length;
    const removed = lines.filter(l => l.startsWith('-') && !l.startsWith('---')).length;
    return { id, family: 'code', tag: 'DIFF', title: { msg: 'Patch' }, step: { msg: 'Patch · +{added} −{removed}', vars: { added, removed } },
      body: { kind: 'diff', added, removed, note: { msg: '{n} lines', vars: { n: lines.length } } } };
  }
  const log = LOG_LANGS.has(lang);
  const tag = log ? 'LOG' : lang === 'json' ? 'JSON' : 'CODE';
  const label: CoverText = log ? { msg: 'Output' } : LANG_NAMES[lang] ?? (lang ? lang.toUpperCase() : { msg: 'Code' });
  return { id, family: 'code', tag, title: label,
    step: { msg: lines.length === 1 ? '{label} · 1 line' : '{label} · {n} lines', vars: { label, n: lines.length } },
    body: { kind: 'mono', lines: lines.slice(0, 4) } };
}

const VERSION = /(?:from\s+|从\s*)?v?(\d+(?:\.\d+){1,3})\s*(?:→|->|to|到|更新到|升级到)\s*v?(\d+(?:\.\d+){1,3})/i;

function versionCover(id: string, text: string): Cover | undefined {
  for (const raw of text.split('\n')) {
    const line = plain(raw);
    const m = VERSION.exec(line);
    if (!m || m[1] === m[2]) continue;
    const before = line.slice(0, m.index).replace(/(?:已|已经|was|were|has been|have been|is|are|updated|upgraded)?\s*$/i, '').trim();
    const title = cut(before.split(/[，。,;；:：]/).at(-1)?.trim() ?? '', 40);
    // Sentences end at CJK marks, or at . ! ? before a space (never inside "2.100.8").
    const sentence = line.split(/(?<=[。！？])\s*|(?<=[.!?])\s+/).find(s => VERSION.test(s)) ?? line;
    const rest = line.slice(line.indexOf(sentence) + sentence.length).trim();
    return { id, family: 'data', tag: 'VERSION', title, step: { msg: 'Updated to {version}', vars: { version: m[2] } },
      body: { kind: 'big', big: m[2], sub: `← ${m[1]}`, lines: rest ? [cut(rest, 80)] : [] } };
  }
}

function pointsCover(id: string, rows: { k: string; v: string }[], tag: string, title: string): Cover | undefined {
  const kv = rows.filter(r => r.k && r.v).slice(0, 4);
  if (kv.length < 2) return;
  return { id, family: 'data', tag, title: cut(title, 60), step: cut(`${kv[0].k}: ${kv[0].v}`, 60), body: { kind: 'kv', rows: kv } };
}

/** "- **Label**: text" bullets (the mock summary reads the same shape for its points). */
function bulletRows(tokens: ReturnType<typeof lex>): { k: string; v: string }[] {
  const rows: { k: string; v: string }[] = [];
  for (const t of tokens) {
    if (t.type !== 'list') continue;
    for (const item of (t as Tokens.List).items) {
      const text = plain(item.text.split('\n')[0]);
      const at = text.search(/[:：]\s|\s[—–]\s/);
      if (at > 0 && at < 28) rows.push({ k: text.slice(0, at).trim(), v: cut(text.slice(at + 1).replace(/^[\s—–]+/, ''), 60) });
    }
  }
  return rows;
}

/** File links in the answer (projection.ts reads them the same way; native uses the link label as the step). */
const FILE_LINK = /\[([^\]]+)\]\(((?:\.{1,2}\/|\/|~\/|file:\/\/)?[^\s()]+?\.[a-z0-9]+)(?:#L(\d+)|:(\d+))?(?:[-:]\d+)?\)/i;

function fileCover(id: string, text: string): Cover | undefined {
  const m = FILE_LINK.exec(text.replace(/```[\s\S]*?```/g, ''));
  if (!m || /^(?:https?:)?\/\//i.test(m[2])) return;
  const path = m[2].replace(/^file:\/\//i, '');
  const dirs = path.split(/[/\\]/).filter(p => p && p !== '.' && p !== '..').slice(0, -1);
  const line = m[3] ?? m[4];
  const where = cut(dirs.slice(-2).join(' / '), 40);
  return { id, family: 'file', tag: 'FILE', title: where || { msg: 'File' }, step: cut(plain(m[1]), 60),
    body: { kind: 'big', big: base(path), lines: line ? [{ msg: 'Line {n}', vars: { n: line } }] : [] } };
}

/** The cover of one block (or none: a block of plain words is a lyric alone). `part`: its smart summary, if any. */
export function coverOf(c: Conversation, line: SheetLine, part?: SummaryPart): Cover | undefined {
  if (line.kind === 'ask') return askCover(line);
  if (line.kind !== 'stretch') return;
  const range = stretchItems(indexOf(c), line);
  const id = `${line.key}:cover`;
  const answer = range.findLast(item => item.kind === 'assistant' && item.id === line.answerId);
  const tokens = answer ? lex(answer.text, false) : [];
  const edits = range.filter(item => item.kind === 'edit' && item.status !== 'failed');
  return diffCover(id, edits)
    ?? tokens.filter((t): t is Tokens.Table => t.type === 'table').map(t => tableCover(id, t))[0]
    ?? tokens.filter((t): t is Tokens.Code => t.type === 'code').map(t => codeCover(id, t)).find(Boolean)
    ?? (answer ? versionCover(id, answer.text) : undefined)
    ?? pointsCover(id, bulletRows(tokens), 'POINTS', plain(tokens.find(t => t.type === 'paragraph')?.raw ?? ''))
    ?? (answer ? fileCover(id, answer.text) : undefined)
    ?? pointsCover(id, (part?.points ?? []).map(p => ({ k: p.label, v: p.text })), 'KEY POINTS', part?.lead ?? '');
}

function askCover(line: AskLine): Cover {
  const question = line.record.meta.requestKind === 'question';
  const result = line.record.meta.result;
  const status: L10nText = result ? resultText(result) : { msg: question ? 'Waiting for your answer' : 'Waiting for approval' };
  return {
    id: `${line.key}:cover`, family: 'act', tag: question ? 'QUESTION' : 'APPROVAL', title: status,
    // A question's lyric is its prompt: the cover lists the choices (or how it was answered) instead of repeating it.
    step: status, body: { kind: 'ask', what: question ? line.options?.join(' · ') || (line.record.meta.result ? '' : line.record.text) : line.record.text,
      mono: !question, pending: line.pending },
  };
}
