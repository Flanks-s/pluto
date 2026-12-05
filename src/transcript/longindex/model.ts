import type { TranscriptItem } from '../../store/types';
import { leadClause } from '../brief';
import { projectDirectives } from '../directiveSyntax';
import { tr, type Lang } from '../../i18n';
import { workedDuration } from '../../core/duration';

export interface IndexTarget {
  id: string;
  turnId: string;
  kind: 'user' | 'assistant';
}

export interface IndexOutput {
  path: string;
  name: string;
  added?: number;
  removed?: number;
  unavailable?: boolean;
}

export interface Exchange {
  user: IndexTarget;
  /** What the index shows for the message: the user's own words, or "Attachment" when there are none. */
  prompt: string;
  /** The user's own words without the context the app injects (W5-20); '' for an attachment-only message. */
  request: string;
  steer: boolean;
  at?: number;
  end?: number;
  worked?: string;
  answer?: IndexTarget;
  excerpt?: string;
  /** The answer's opening text, for the stage summary request (bounded). */
  answerText?: string;
  final?: boolean;
  outputs: IndexOutput[];
}

export interface Stage {
  /** The raw title: the stage's first request in the user's words, cut at a word (W5-20). */
  title: string;
  /** W6-37 (board LongIndex 0.4+ `raw`): the stage's first sentence in the user's words, uncut. The index shows it until
   *  the summary lands (one line with an ellipsis in the stage list, three lines at 19 px in the stage column). */
  lead: string;
  first: number;
  last: number;
  /** The raw excerpt shown until the LLM summary is ready: the last answer's lead clause. */
  summary?: string;
  outputs: IndexOutput[];
  /** Distinct turns in the stage. */
  turns: number;
  /** Seconds worked in the stage's turns ("Worked for 3m 50s" notes). */
  worked: number;
  /** Set when nothing names the stage but its place (1-based): shown through stageLead in the interface language. */
  place?: number;
}

export function firstLine(text: string, max = 96) {
  // Summary pages can contain a long pasted prompt. Only inspect the prefix.
  const line = text.slice(0, 4096).trimStart().split(/\r?\n/, 1)[0].trim().replace(/^#+\s+/, '');
  return line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line;
}

// W5-20: the native Codex app builds a message as context sections and then the user's words after a request marker
// (ChatGPT.app app.asar, 11-26 build: "# Applications mentioned by the user:", "# Files mentioned by the user:",
// "# Files pasted by the user:", "# Browser comments:", "# MCP app context:", ... then "## My request for Codex:"; its
// own reader keeps the text after the last marker). core/messageText.ts readUserText already folds annotation and
// appshot envelopes into directives and drops the marker when it saw one, so a section can also arrive without it.
const REQUEST_MARK = /## My request(?: for Codex)?:/g;
const CONTEXT_HEAD = /^#{1,2} (?:Applications|Files) (?:mentioned|pasted) by the user:|^#{1,2} (?:Browser comments|MCP app context|Selected text|Response annotations|Worktree instructions|Failing PR checks|Pull request merge conflict|Pull request fix|Pull request merge task|Auto resolve merge|Code review guidelines|Diff comments?|Prior conversation with Codex|Referenced chats with Codex)\b[^\n]*:?[ \t]*$/;
const ENTRY_LINE = /^(?:#{1,6} |::|<|- |\* |Uploaded pasted text:|Pasted text contains|These are live references|"[^"\n]*": |[^\s:]+\.app\b|\/)/;

/** The user's own words in a message, without the context sections the app injects before them. */
export function requestText(text: string) {
  const source = text.slice(0, 8192);
  const parts = source.split(REQUEST_MARK);
  let body = parts.length > 1 ? parts[parts.length - 1] : source;
  if (parts.length <= 1 && CONTEXT_HEAD.test(body.trimStart().split('\n', 1)[0] ?? '')) {
    // No marker left: skip each leading section (its heading and entry lines) up to the first plain paragraph.
    const lines = body.split('\n');
    let i = 0, inSection = false;
    for (; i < lines.length; i++) {
      const line = lines[i].trim();
      if (CONTEXT_HEAD.test(line)) { inSection = true; continue; }
      if (!line) continue;
      if (inSection && ENTRY_LINE.test(line)) continue;
      break;
    }
    body = lines.slice(i).join('\n');
  }
  body = projectDirectives(body).text;
  return body.split('\n').map(l => l.trim()).filter(l => l && !CONTEXT_HEAD.test(l)).join('\n').trim();
}

const CJK = /[⺀-꓏가-힣豈-﫿＀-￯]/;
const widthOf = (s: string) => Array.from(s).reduce((n, ch) => n + (CJK.test(ch) ? 2 : 1), 0);

/** A raw title for the index's two-line row: the first sentence, cut at a word (never inside one) to `max` width
 *  units (CJK counts 2), with an ellipsis only when something was cut. */
export function shortTitle(text: string, max = 64) {
  const line = text.split('\n', 1)[0].replace(/\s+/g, ' ').trim();
  const sentence = line.match(/^.+?(?:[。！？!?]|\.(?=\s|$))/u)?.[0] ?? line;
  const pick = widthOf(sentence) >= 8 ? sentence.replace(/[。.]$/u, '') : line;
  if (widthOf(pick) <= max) return pick;
  // Tokens: a Latin word with its trailing space, or one CJK character / punctuation mark.
  const tokens = pick.match(/[A-Za-z0-9À-ɏ'’\-_./@#]+\s*|\s+|./gu) ?? [];
  let out = '', width = 0;
  for (const token of tokens) {
    const w = widthOf(token);
    if (width + w > max - 1) break;
    out += token; width += w;
  }
  return out.replace(/[\s,，、;；:：-]+$/u, '') + '…';
}

/** The first sentence of the user's words (W6-37 "the stage's first user sentence"), on one line, uncut below 240
 *  characters; CSS clamps it where it is shown. */
export function firstSentence(text: string) {
  const line = text.split('\n').map(l => l.trim()).find(Boolean)?.replace(/\s+/g, ' ') ?? '';
  const sentence = line.match(/^.+?(?:[。！？!?]|\.(?=\s|$))/u)?.[0] ?? line;
  const pick = widthOf(sentence) >= 8 ? sentence : line;
  return pick.length > 240 ? pick.slice(0, 239).trimEnd() + '…' : pick;
}

export type OutputKind = 'doc' | 'img' | 'zip' | 'code' | 'vid';
const KINDS: [OutputKind, RegExp][] = [
  ['img', /\.(png|jpe?g|gif|webp|heic|tiff?|bmp|svg|ico)$/i],
  ['vid', /\.(mov|mp4|m4v|webm|mkv|avi)$/i],
  ['zip', /\.(zip|tar|gz|tgz|bz2|xz|7z|rar|dmg|pkg)$/i],
  ['doc', /\.(md|markdown|txt|text|log|pdf|rtf|docx?|pages|csv|tsv|xlsx?|numbers|key|pptx?)$/i],
];
/** Board LongIndex 0.4+ `kind` (one glyph per kind; never a colour, user 12-01): by the file's extension, code otherwise. */
export function outputKind(name: string): OutputKind {
  return KINDS.find(([, re]) => re.test(name))?.[0] ?? 'code';
}

export function exchangesOf(items: TranscriptItem[], turnTimes?: ReadonlyMap<string, { start?: number; end?: number }>) {
  const entries: Exchange[] = [];
  const users = new Set<string>();
  let entry: Exchange | undefined;
  for (const item of items) {
    const { id, turnId, kind, meta } = item;
    if (kind === 'user' && !meta?.requestEcho) {
      const steer = !!meta?.steer || users.has(turnId);
      users.add(turnId);
      const time = turnTimes?.get(turnId);
      const request = requestText(item.text);
      entry = { user: { id, turnId, kind }, prompt: firstLine(request, 220) || 'Attachment', request,
        at: typeof meta?.at === 'number' && meta.at > 0 ? meta.at : steer ? undefined : time?.start,
        end: time?.end, steer, outputs: [] };
      entries.push(entry);
    } else if (entry?.user.turnId === turnId) {
      if (kind === 'assistant') {
        const final = meta?.phase === 'final_answer';
        if (!entry.answer || final || !entry.final) {
          const excerpt = leadClause(item.text.slice(0, 4096));
          if (excerpt || !entry.excerpt) {
            entry.answer = { id, turnId, kind };
            entry.excerpt = excerpt;
            entry.answerText = item.text.slice(0, 1600);
            entry.final = final;
          }
        }
      } else if (kind === 'note' && meta?.variant === 'worked') {
        entry.worked = item.text;
      } else if (kind === 'edit' && (!item.status || item.status === 'ok') && meta?.coreType !== 'plan') {
        const more = Array.isArray(meta?.more) ? meta.more : [];
        for (const change of [meta, ...more]) {
          const path = change?.path ?? change?.file ?? item.text;
          if (typeof path !== 'string' || !path || path === 'File changes') continue;
          entry.outputs.push({ path, name: path.split(/[/\\]/).at(-1) || path, added: change?.added,
            removed: change?.removed, unavailable: change?.kind === 'delete' });
        }
      }
    }
  }
  return entries;
}

/** Seconds in a "Worked for 1d 2h 3m 4s" / "Worked for 3715s" note. */
export function workedSeconds(text?: string) {
  if (!text) return 0;
  let s = 0;
  for (const [, n, unit] of text.matchAll(/(\d+(?:\.\d+)?)\s*(d|h|m(?!s)|s)\b/g)) s += Number(n) * (unit === 'd' ? 86400 : unit === 'h' ? 3600 : unit === 'm' ? 60 : 1);
  return Math.round(s);
}

export function formatWorked(seconds: number, lang: Lang = 'en') {
  const zh = lang === 'zh-Hans';
  const u = (n: number, en: string, cn: string) => (zh ? `${n} ${cn}` : `${n}${en}`);
  if (seconds < 60) return u(seconds, 's', '秒');
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = seconds % 60;
  return h ? `${u(h, 'h', '小时')} ${u(m, 'm', '分')}` : `${u(m, 'm', '分')} ${u(s, 's', '秒')}`;
}

export function stageLead(stage: Pick<Stage, 'lead' | 'place'>, lang: Lang): string {
  return stage.place && stage.lead === `Stage ${stage.place}` ? tr('Stage {n}', { n: stage.place }, lang) : stage.lead;
}

export function promptText(entry: Pick<Exchange, 'prompt' | 'request'>, lang: Lang): string {
  return entry.request ? entry.prompt : tr('Attachment', undefined, lang);
}

export function workedLabel(text: string | undefined, lang: Lang): string {
  if (!text) return '';
  if (lang === 'en') return text;
  return tr('Worked for {time}', { time: workedDuration(workedSeconds(text) * 1000, lang) }, lang);
}

// M11.48 local fallback: compare adjacent known user clocks. Steers have their own entry and clock.
export function stagesOf(entries: Exchange[], title: string) {
  const stages: Stage[] = [];
  const stageFor: number[] = [];
  const files = new Map<string, IndexOutput>();
  const turns = new Set<string>();
  for (const [i, entry] of entries.entries()) {
    const previous = entries[i - 1]?.at;
    if (!i || (entry.at != null && previous != null && entry.at - previous > 20 * 60_000)) {
      stages.push({ title: '', lead: '', first: i, last: i, outputs: [], turns: 0, worked: 0 });
      files.clear();
      turns.clear();
    }
    const stage = stages[stages.length - 1];
    stage.last = i;
    stage.summary = entry.excerpt || stage.summary;
    if (!stage.title && entry.request) stage.title = shortTitle(entry.request);
    if (!stage.lead && entry.request) stage.lead = firstSentence(entry.request);
    if (!turns.has(entry.user.turnId)) { turns.add(entry.user.turnId); stage.turns++; }
    stage.worked += workedSeconds(entry.worked);
    // One card per file in a stage; its +N / −N add up over the stage's edits (board LongIndex 0.4+ `files[...].a += a`).
    for (const output of entry.outputs) {
      const seen = files.get(output.path);
      if (seen) {
        if (output.added) seen.added = (seen.added ?? 0) + output.added;
        if (output.removed) seen.removed = (seen.removed ?? 0) + output.removed;
        seen.unavailable = output.unavailable;
        continue;
      }
      const copy = { ...output };
      files.set(output.path, copy);
      stage.outputs.push(copy);
    }
    stageFor.push(stages.length - 1);
  }
  // W5-20: an injected context or an attachment never names a stage. Without any words of the user's, the stage is
  // named by what the assistant said, then by its place.
  stages.forEach((stage, i) => {
    if (!stage.title && !stage.summary) stage.place = i + 1;
    if (!stage.title) stage.title = stage.summary ? shortTitle(stage.summary) : `Stage ${i + 1}`;
    if (!stage.lead) stage.lead = stage.title;
  });
  if (stages.length === 1 && title) stages[0].title = title;
  return { stages, stageFor };
}

export function mergeExchanges(pages: Exchange[], loaded: Exchange[]) {
  // The turn summaries own historical order. Loaded rows fill in outputs and active steers.
  const turns = new Map<string, Map<string, Exchange>>();
  for (const entry of pages) {
    const { turnId, id } = entry.user;
    if (!turns.has(turnId)) turns.set(turnId, new Map());
    turns.get(turnId)!.set(id, entry);
  }
  const firstOverlap = loaded.findIndex(entry => turns.has(entry.user.turnId));
  const prefix = new Set(loaded.slice(0, Math.max(0, firstOverlap)).map(entry => entry.user.turnId));
  for (const entry of loaded) {
    const { turnId, id } = entry.user;
    if (!turns.has(turnId)) turns.set(turnId, new Map());
    const users = turns.get(turnId)!;
    const old = users.get(id);
    users.set(id, old ? { ...entry, at: entry.at ?? old.at, end: old.end, worked: entry.worked ?? old.worked,
      answer: entry.final || !old.answer ? entry.answer : old.answer,
      excerpt: entry.final || !old.answer ? entry.excerpt : old.excerpt,
      answerText: entry.final || !old.answer ? entry.answerText : old.answerText } : entry);
  }
  const ordered = [...prefix, ...[...turns.keys()].filter(id => !prefix.has(id))];
  return ordered.flatMap(id => [...turns.get(id)!.values()]);
}
