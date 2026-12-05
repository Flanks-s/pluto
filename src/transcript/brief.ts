// The brief column's lines, ported from macOS Core/SummaryLog.swift (the reduction) and Core/MockBrief.swift (the
// stand-in for a summary model: the source's lead clause with a few words swapped, playful tone as on the Main board:
// "should the release notes mention the ditched New Chat sheet?").
import type { BriefAnchor } from './briefReading';
import type { SummaryStretch } from '../summary/options';
import type { Conversation, TranscriptItem } from '../store/types';
import { isRequestRecord, recentRequestRecords, type RequestRecord } from '../store/requestRecords';
import { readUserText, type ResponseAnnotation } from '../core/messageText';
import { annotationsByTurn } from './Directives';
import { projectDirectives, type Directive } from './directiveSyntax';
import { t, tr } from '../i18n';

export type BriefLine = (
  | { key: string; kind: 'goal'; text: string }
  | { key: string; kind: 'input'; text: string }
  | { key: string; kind: 'stretch'; text: string | null; note?: string; openerId?: string; answerId?: string }
) & { directives?: Directive[]; annotations?: ResponseAnnotation[] };

export type BriefState = 'running' | 'waiting' | 'asking' | 'failedRunning' | 'failedStopped' | 'done' | 'idle';

export interface Brief { lines: BriefLine[]; state: BriefState }

const PLAYFUL: Record<string, string> = {
  removed: 'ditched', clamped: 'reined in', clamps: 'reins in', added: 'slipped in', checked: 'eyeballed',
  moved: 'scooted', fixed: 'patched up', found: 'sniffed out', caching: 'hoarding', cut: 'chopped',
  build: 'cobble together', builds: 'cobbles together', issues: 'gremlins', changed: 'fiddled with',
  nothing: 'zilch', fine: 'totally fine', retry: 'do-over', failed: 'flopped', worked: 'did the trick',
  stare: 'squint', clean: 'spotless', reading: 'skimming', smallest: 'teeniest', failing: 'wonky',
  appears: 'pops up', comes: 'hails', computed: 'crunched', wraps: 'spills', needs: 'wants',
  small: 'tiny', look: 'poke around', running: 'whirring through',
};

const hasCJK = (s: string) => /[぀-ヿ㐀-鿿가-힯]/.test(s);

/** MockBrief.leadClause: the first real sentence, without markup, cut to its main clause. */
export function leadClause(source: string): string {
  const sentences: string[] = [];
  let fence: { mark: string; len: number } | null = null;
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    const run = /^(`+|~+)/.exec(line)?.[1] ?? '';
    if (fence && line[0] === fence.mark && run.length >= fence.len && line.slice(run.length).trim() === '') { fence = null; continue; }
    if (fence) continue;
    if (run.length >= 3) { fence = { mark: run[0], len: run.length }; continue; }
    if ((line.startsWith('**') && line.endsWith('**')) || line.startsWith('#') || line.startsWith('|')) continue;
    const plain = line.replace(/\[([^\[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
      .replace(/\*\*/g, '').replace(/`/g, '').replace(/^[-*+] /, '').replace(/^\d+[.)] /, '');
    // Chinese sentences end with 。！？ and have no spaces between words.
    const parts = hasCJK(plain) ? plain.split(/(?<=[。！？])/) : plain.split('. ');
    sentences.push(...parts.map(p => p.trim()).filter(Boolean));
  }
  const words = (s: string) => (hasCJK(s) ? s.length / 3 : s.split(' ').length);
  let lead = sentences.find(s => words(s) > 2) ?? sentences[0];
  if (!lead) return '';
  for (const cut of [', so ', ', and ', ' — ', '; ', ': ', ', which ', '；', '：']) {
    const i = lead.indexOf(cut);
    if (i > 0 && words(lead.slice(0, i)) > 2) lead = lead.slice(0, i);
  }
  const question = /[?？]\s*$/.test(lead);
  lead = lead.replace(/^[.:;\s]+|[.:;。\s]+$/g, '');
  if (lead.length > 72) {
    if (hasCJK(lead)) lead = lead.slice(0, 40) + '…';
    else {
      // Prefer a whole clause (up to a comma) over a cut mid-phrase: the Main board's
      // "should the release notes mention the ditched New Chat sheet?" is the question up to its comma.
      const comma = lead.lastIndexOf(', ', 70);
      if (comma > 24) lead = lead.slice(0, comma);
      else {
        let out = '';
        for (const w of lead.split(' ')) { if (out.length + w.length >= 70) break; out += (out ? ' ' : '') + w; }
        // Say that it was cut (macOS cuts silently, which reads like an unfinished thought).
        lead = `${out}…`;
      }
      if (question && !lead.endsWith('?') && !lead.endsWith('…')) lead += '?';
    }
  }
  return lead;
}

const isName = (w: string) => w.includes('.') || /[A-Z]/.test(w.slice(1));

/** MockBrief.plainSwaps: the plain tone (Settings > Organic > Summary tone). */
const PLAIN: Record<string, string> = {
  removed: 'dropped', clamped: 'capped', clamps: 'caps', added: 'wrote', checked: 'reviewed',
  moved: 'shifted', fixed: 'repaired', found: 'spotted', caching: 'keeping', cut: 'trimmed',
  build: 'assemble', builds: 'assembles', indexed: 'catalogued', skipped: 'left out', issues: 'problems',
  changed: 'touched', change: 'edit', outline: 'plan', retry: 'second try', failed: 'broke',
  worked: 'paid off', stare: 'look', fine: 'okay', clean: 'tidy', reading: 'going through',
  smallest: 'narrowest', failing: 'broken', appears: 'shows up', comes: 'derives', computed: 'worked out',
  known: 'set', wraps: 'breaks', needs: 'calls for', small: 'minor', look: 'check', running: 'executing',
};

export type Tone = 'playful' | 'plain';

/** MockBrief.paraphrase: the lead clause with a few words swapped; playful talks in lower case except names. */
export function paraphrase(source: string, tone: Tone = 'playful'): string {
  const playful = tone === 'playful';
  const lead = leadClause(source);
  // Our own words when the agent has said nothing yet, in the interface language (S0201-14: callers that memoise the
  // sheet list the language in their dependencies).
  if (!lead) return playful ? t('on it') : t('Working on it.');
  if (hasCJK(lead)) return lead;
  const swaps = playful ? PLAYFUL : PLAIN;
  const out = lead.split(' ').map((token, i) => {
    const m = /^(.*?)([,.;:!?)”"]*)$/.exec(token)!;
    const core = m[1], tail = m[2];
    const swap = swaps[core.toLowerCase()];
    let word = swap ?? core;
    if (swap && /^[A-Z]/.test(core) && !(playful && i === 0)) word = word[0].toUpperCase() + word.slice(1);
    if (!swap && playful && i === 0 && !isName(core)) word = word.toLowerCase();
    return { word: word + tail, swapped: !!swap };
  });
  // A swap can change the first sound after an article ("an outline" -> "a plan"); MockBrief left "an plan".
  for (let i = 1; i < out.length; i++) {
    if (!out[i].swapped) continue;
    const vowel = /^[aeiou]/i.test(out[i].word);
    const art = out[i - 1].word;
    if (/^an$/i.test(art) && !vowel) out[i - 1].word = art.slice(0, 1);
    else if (/^a$/i.test(art) && vowel) out[i - 1].word = `${art}n`;
  }
  return out.map(o => o.word).join(' ');
}

const firstLine = (t: string) => t.split('\n').find(l => l.trim())?.trim() ?? '';
const isActivity = (k: TranscriptItem['kind']) => k === 'thought' || k === 'command' || k === 'edit';

const briefItems = (c: Conversation) => settledItems(c)
  .filter(it => !isRequestRecord(it) && !it.meta?.requestEcho);

/**
 * S0201-12 (W7-10 class): the brief's items as they will stay while older history pages in. Core pages a turn newest
 * first, and a turn's summary (its request and final answer, d7d110e) put the request above the first page loaded; the
 * turn's earlier items then paged in between the request and what was below it, and every line above the gap moved up
 * while the lines landing in it were set in place: lines over each other for ~200 ms (real window, the user's data, at
 * launch, runs/s0201-12-launch c5 0.9-1.1 s). A summary row that stands before its turn's first loaded row is left out
 * until its own page brings it: what arrives then lands above the turn's lines, never among them.
 */
function settledItems(c: Conversation): TranscriptItem[] {
  const all = c.coreBriefItems;
  if (!all) return c.items;
  const loaded = new Set(c.items.map(it => it.id));
  const reached = new Set<string>();
  const turns = new Set(c.items.map(it => it.turnId));
  return all.filter(it => {
    if (loaded.has(it.id)) { reached.add(it.turnId); return true; }
    return reached.has(it.turnId) || !turns.has(it.turnId);
  });
}

interface BriefSection {
  anchor: BriefAnchor;
  items: TranscriptItem[];
  end: number;
  answer?: TranscriptItem;
}

/** The six rows used by both the live brief and its column flight. */
export function visibleBriefLines(lines: BriefLine[], keepInput = false): BriefLine[] {
  const visible = lines.slice(-6);
  if (!keepInput) return visible;
  const user = lines.findLast(line => line.kind !== 'stretch' && !!line.text);
  const goal = lines.find(line => line.kind === 'goal' && !!line.text);
  const required = [...new Set([goal, user])].filter((line): line is BriefLine => !!line && !visible.includes(line));
  return [...required, ...visible.slice(required.length)];
}

function userLyric(item: TranscriptItem, text: string) {
  const annotations: ResponseAnnotation[] | undefined = Array.isArray(item.meta?.annotations) ? item.meta.annotations : undefined;
  return firstLine(text.replace(/^# Applications mentioned by the user:[ \t]*$/m, '')) ||
    firstLine(annotations?.find(ref => ref.comment?.trim())?.comment ?? annotations?.[0]?.text ?? '');
}

export function indexBrief(c: Conversation | undefined) {
  const sections: BriefSection[] = [];
  const byTurn = new Map<string, Map<string, BriefSection>>();
  const sectionAt = (anchor?: BriefAnchor) => anchor && byTurn.get(anchor.turnId)?.get(anchor.id);
  if (!c) return { sections, sectionAt };
  const turns = new Map<string, TranscriptItem[]>();
  for (const item of briefItems(c)) {
    const turn = turns.get(item.turnId);
    if (turn) turn.push(item);
    else turns.set(item.turnId, [item]);
  }
  const activeTurn = c.items.at(-1)?.turnId;
  for (const [turnId, items] of turns) {
    const byRow = new Map<string, BriefSection>();
    byTurn.set(turnId, byRow);
    let start = 0;
    let last: BriefSection | undefined;
    const close = (end: number, item: TranscriptItem, answer?: TranscriptItem) => {
      const section = { anchor: { turnId, id: item.id }, items, end, answer };
      for (; start <= end; start++) byRow.set(items[start].id, section);
      sections.push(section);
      last = section;
    };
    items.forEach((item, i) => {
      if (item.kind === 'assistant' && item.id !== c.streamingItemId) close(i, item, item);
    });
    const tail = items.slice(start).find(item => item.kind === 'user' || item.kind === 'assistant' ||
      (isActivity(item.kind) && (!last || c.run === 'running' && turnId === activeTurn)));
    if (tail) close(items.length - 1, tail);
    else if (last) for (; start < items.length; start++) byRow.set(items[start].id, last);
  }
  return { sections, sectionAt };
}

/** SummaryLog(c): the goal, the user's later messages and the stretches of work of the latest turn. */
export function deriveBrief(c: Conversation | undefined, tone: Tone = 'playful', section?: BriefSection): Brief {
  if (!c) return { lines: [], state: 'idle' };
  const items = section ? section.items : briefItems(c);
  const lastUser = items.findLast(i => i.kind === 'user');
  const turnId = section?.anchor.turnId ?? (c.corePreview == null ? lastUser?.turnId ?? items.at(-1)?.turnId
    : items.findLast(i => i.kind !== 'note' || i.meta?.variant === 'worked')?.turnId);
  const turn = section ? items.slice(0, section.end + 1) : items.filter(i => i.turnId === turnId);
  const refs = turnId ? annotationsByTurn(turn).get(turnId) : undefined;
  const lines: BriefLine[] = [];
  let opener: string | null = null;
  let thought: { text: string; idx: number } | null = null;
  let started = false;
  let lastInput = -1;
  let worked: string | undefined;
  turn.forEach((it, idx) => {
    if (it.kind === 'user') {
      const body = projectDirectives(it.text);
      const goal = !lines.some(l => l.kind === 'goal');
      lines.push({ key: `${goal ? 'goal' : 'in'}:${it.id}`, kind: goal ? 'goal' : 'input', text: section ? userLyric(it, body.text) : firstLine(body.text),
        directives: body.directives, annotations: refs });
      opener ??= it.id;
      lastInput = idx;
    } else if (isActivity(it.kind)) {
      started = true;
      if (it.kind === 'thought' && it.text) thought = { text: it.text, idx };
    } else if (it.kind === 'note' && it.meta?.variant === 'worked') {
      worked = it.text;
    } else if (it.kind === 'assistant') {
      if (it.id === c.streamingItemId) return; // still being written: the stretch stays open
      const body = projectDirectives(it.text);
      // S0201-02 (W7-10): a stretch is keyed by what it follows (`after:<opener>`); one with nothing before it in its turn
      // (a live Core turn whose request is not loaded) is keyed by its own answer, `at:<answer>`. It was `after:<answer>`,
      // the very key of the stretch after it, so two lyric blocks shared one key and the second was never placed: it
      // sat pinned on the brief's top line, over the lines paging past it (user rec 01:52.8, 01a21691).
      lines.push({ key: opener ? `after:${opener}` : `at:${it.id}`, kind: 'stretch', text: body.text || !body.directives.length ? paraphrase(body.text, tone) : '',
        note: worked, openerId: opener ?? it.id, answerId: it.id, directives: body.directives, annotations: refs });
      opener = it.id; started = false; thought = null; worked = undefined;
    }
  });
  if (!lines.some(l => l.kind === 'goal') && c.corePreview?.trim()) {
    const preview = projectDirectives(readUserText(c.corePreview).text);
    lines.unshift({ key: `core-preview:${c.id}`, kind: 'goal', text: firstLine(preview.text), directives: preview.directives });
  }
  const q = !section && c.pending?.question;
  const lastError = turn.findLast(i => i.kind === 'error');
  const errorAfterAnswer = lastError && turn.indexOf(lastError) > turn.findLastIndex(i => i.kind === 'assistant');
  const state: BriefState = section ? (lastError && errorAfterAnswer ? 'failedStopped' : section.answer ? 'done' : 'idle')
    : c.pending?.approval ? 'waiting'
    : c.run === 'failed' ? 'failedStopped'
    : c.run === 'running' && errorAfterAnswer ? 'failedRunning'
    : q ? 'asking'
    : c.run === 'running' ? 'running'
    : c.run === 'done' || c.run === 'cancelled' ? 'done'
    : turn.some(i => i.kind !== 'user') ? 'done' : 'idle';
  if (!q && (started || !section && c.run === 'running')) {
    const t = thought as { text: string; idx: number } | null;
    const body = t && t.idx > lastInput ? projectDirectives(t.text) : undefined;
    const fresh = body?.text ? paraphrase(body.text, tone) : null;
    // Nothing said yet and not working on it: no line (macOS 2026-10-25 review r2).
    if (fresh || state === 'running' || state === 'failedRunning') {
      lines.push({ key: `after:${opener ?? 'start'}`, kind: 'stretch', text: fresh, openerId: opener ?? undefined, directives: body?.directives, annotations: refs });
    }
  }
  return { lines, state };
}

/**
 * W5-24 (S3002-02): the brief's body over a whole loaded history, for the Peek: per turn the user's lines and one line
 * per answer (the brief's lyric, or its smart summary), errors, and a working row while the agent goes on. No tool,
 * command, edit or thought rows (the Peek listed every `Ran /bin/zsh …`; the brief never did). Keys and kinds are the
 * brief's, so summaryStretches and the smart summary run over it unchanged.
 */
export function transcriptBrief(c: Conversation | undefined, items: TranscriptItem[], tone: Tone = 'playful'):
  (BriefLine | { key: string; kind: 'error'; text: string })[] {
  if (!c) return [];
  const out: (BriefLine | { key: string; kind: 'error'; text: string })[] = [];
  let opener: string | null = null;
  let turn: string | undefined;
  let seenUser = false;
  for (const it of items) {
    if (isRequestRecord(it) || it.meta?.requestEcho) continue;
    if (it.turnId !== turn) { turn = it.turnId; opener = null; seenUser = false; }
    if (it.kind === 'user') {
      const body = projectDirectives(it.text);
      const text = userLyric(it, body.text);
      if (!text && !body.directives.length) continue;
      out.push({ key: `${seenUser ? 'in' : 'goal'}:${it.id}`, kind: seenUser ? 'input' : 'goal', text,
        directives: body.directives });
      seenUser = true;
      opener ??= it.id;
    } else if (it.kind === 'assistant') {
      const streaming = it.id === c.streamingItemId;
      const body = projectDirectives(it.text, streaming);
      if (!body.text && !body.directives.length) continue;
      // The same key rule as deriveBrief's (S0201-02, W7-10): never the next stretch's `after:<answer>`.
      out.push({ key: opener ? `after:${opener}` : `at:${it.id}`, kind: 'stretch',
        text: body.text || !body.directives.length ? paraphrase(body.text, tone) : '',
        openerId: opener ?? it.id, answerId: streaming ? undefined : it.id, directives: body.directives });
      opener = it.id;
    } else if (it.kind === 'error') {
      out.push({ key: `err:${it.id}`, kind: 'error', text: firstLine(it.text) });
    }
  }
  if (!out.length && c.corePreview?.trim()) {
    const preview = projectDirectives(readUserText(c.corePreview).text);
    out.push({ key: `core-preview:${c.id}`, kind: 'goal', text: firstLine(preview.text), directives: preview.directives });
  }
  const last = out.at(-1);
  if (c.run === 'running' && !c.pending && (!last || last.kind !== 'stretch' || last.answerId)) {
    out.push({ key: `after:${(last && 'answerId' in last && last.answerId) || 'start'}:working`, kind: 'stretch', text: null });
  }
  return out;
}

/**
 * SummaryLog closes a stretch at an assistant answer. Send only its user context and closing words.
 * RichBriefProjection's step quotes, tool outputs, and goal/input lines keep their existing source.
 */
export function summaryStretches(c: Conversation | undefined, lines: BriefLine[]): SummaryStretch[] {
  const targets = new Map(lines.flatMap(line => line.kind === 'stretch' && line.answerId && line.text
    ? [[line.answerId, line] as const] : []));
  if (!c || !targets.size) return [];
  const summaries: SummaryStretch[] = [];
  let input = '';
  let turn: string | undefined;
  for (const item of c.coreBriefItems ?? c.items) {
    if (isRequestRecord(item) || item.meta?.requestEcho) continue;
    if (turn !== item.turnId) { input = ''; turn = item.turnId; }
    if (item.kind === 'user') {
      const body = projectDirectives(readUserText(item.text).text).text.trim();
      const text = body || userLyric(item, body);
      input = (input ? input + '\n' + text : text).slice(-600);
    }
    const line = targets.get(item.id);
    if (!line?.text || item.id === c.streamingItemId) continue;
    const body = projectDirectives(item.text).text.trim();
    // Include the conclusion even when a long answer needs a bounded excerpt.
    const answer = body.length > 2400 ? body.slice(0, 1500) + '\n…\n' + body.slice(-897) : body;
    if (answer) summaries.push({ id: item.id, turn: item.turnId, row: line.key, input, answer, rule: line.text });
  }
  return summaries;
}

/** BriefLayout.stateNote: the small line under the latest one. */
export function stateNote(state: BriefState, dots: boolean): { text: string; tone: 'dim' | 'yellow' | 'red' | 'green' } | null {
  switch (state) {
    case 'running': return dots ? null : { text: t('Working'), tone: 'dim' };
    case 'waiting': case 'asking': return null;
    case 'failedRunning': return { text: t('Error, still running'), tone: 'red' };
    case 'failedStopped': return { text: t('Stopped by an error'), tone: 'red' };
    case 'done': return { text: t('status|Done'), tone: 'green' };
    case 'idle': return null;
  }
}

/** S0102-D2 (W6-08, C 0.2): a request record in the brief, an approval or a question, told as a "for you" cover. */
export interface AskLine { key: string; kind: 'ask'; text: string; record: RequestRecord; pending: boolean; title?: string;
  /** A pending question's choices (its cover lists them; the island takes the answer). */
  options?: string[] }
export type SheetLine = BriefLine | AskLine;

export interface BriefSheet {
  /** Every block of the loaded conversation, oldest first, without the goal (the title island carries it). */
  lines: SheetLine[];
  goal?: { key: string; text: string; line: string };
  state: BriefState;
}

/**
 * S0102-D2 (W6-02 / W6-08 / W6-31, board Main.dc.html C 0.2): the brief as one sheet of lyric blocks over the whole
 * loaded conversation, paged a screen at a time. Each turn is told the way deriveBrief tells the latest one (its user
 * lines, one block per answer, the live stretch of the running turn), so the latest turn's keys are deriveBrief's and the
 * column flights still pair them. The conversation's first request is the goal (not a block); the latest answered and
 * the pending request records are "for you" blocks in their turn. `complete`: the history reaches the first turn (mock,
 * or a live thread with nothing older to page in); otherwise the goal is the thread preview.
 */
export function briefSheet(c: Conversation | undefined, tone: Tone = 'playful', complete = true): BriefSheet {
  if (!c) return { lines: [], state: 'idle' };
  const latest = deriveBrief(c, tone);
  const items = briefItems(c);
  const order: string[] = [];
  const turns = new Map<string, TranscriptItem[]>();
  for (const item of items) {
    const turn = turns.get(item.turnId);
    if (turn) turn.push(item);
    else { turns.set(item.turnId, [item]); order.push(item.turnId); }
  }
  // The turn deriveBrief tells (its own choice, repeated here): the others are told turn by turn before it.
  const lastUser = items.findLast(i => i.kind === 'user');
  const latestTurn = c.corePreview == null ? lastUser?.turnId ?? items.at(-1)?.turnId
    : items.findLast(i => i.kind !== 'note' || i.meta?.variant === 'worked')?.turnId;
  const lines: SheetLine[] = [];
  const records = new Map<string, RequestRecord[]>();
  const shown = recentRequestRecords(c);
  for (const record of shown) {
    const list = records.get(record.turnId) ?? [];
    list.push(record);
    records.set(record.turnId, list);
  }
  const asks = (turnId: string) => (records.get(turnId) ?? []).map(record => askLine(c, record));
  for (const turnId of order) {
    if (turnId === latestTurn) continue;
    const turn = turns.get(turnId)!;
    const answer = turn.findLast(item => item.kind === 'assistant' && item.id !== c.streamingItemId);
    const section: BriefSection = { anchor: { turnId, id: turn.at(-1)!.id }, items: turn, end: turn.length - 1, answer };
    // S0201-12: an older turn whose request is still paging in shows no stand-in for it (the thread's preview as a
    // goal line): it left when the request came, and the lines above it moved down (lines over each other at launch).
    lines.push(...deriveBrief(c, tone, section).lines.filter(l => !l.key.startsWith('core-preview:')), ...asks(turnId));
    records.delete(turnId);
  }
  lines.push(...latest.lines.filter(l => !l.key.startsWith('core-preview:')));
  for (const list of records.values()) lines.push(...list.map(record => askLine(c, record)));
  const goal = briefGoal(c, complete);
  const goalItem = goal && (goal.key.startsWith('goal:') ? goal.key.slice(5) : previewItem(items, goal.text));
  const kept = goalItem ? lines.filter(l => l.key !== `goal:${goalItem}` && l.key !== `in:${goalItem}`) : lines;
  // A block's key is its place on the lyric sheet (lyricSheet.ts binds and springs blocks by key): never two the same
  // (S0201-02, W7-10). Should one ever repeat, the later one takes a suffix of its own instead of sharing the place.
  const seen = new Map<string, number>();
  const blocks = kept.map(l => {
    const n = seen.get(l.key) ?? 0;
    seen.set(l.key, n + 1);
    return n ? { ...l, key: `${l.key}#${n + 1}` } : l;
  });
  return { lines: blocks, goal, state: latest.state };
}

/** The conversation's goal (W6-08): the first turn's first request when the loaded history reaches it, else the thread's
 *  preview (Core's first message); its key is the brief line the first request would have had. `line`: the local
 *  one-liner (goalLine), shown until a smart one is written. */
export function briefGoal(c: Conversation | undefined, complete = true): BriefSheet['goal'] {
  if (!c) return;
  const items = briefItems(c);
  const firstUser = complete ? items.find(item => item.kind === 'user' && item.turnId === items[0]?.turnId) : undefined;
  const source = firstUser ? firstUser.text : c.corePreview?.trim() ? c.corePreview : undefined;
  if (source === undefined) return;
  const text = projectDirectives(readUserText(source).text).text.trim();
  if (!text) return;
  return { key: firstUser ? `goal:${firstUser.id}` : `core-preview:${c.id}`, text, line: goalLine(text) };
}

/** The loaded request whose words are the thread's preview (Core's first message, which may be cut short). */
function previewItem(items: TranscriptItem[], preview: string): string | undefined {
  const norm = (t: string) => t.replace(/\s+/g, ' ').replace(/[…\s]+$/, '').trim();
  const want = norm(preview);
  if (want.length < 2) return;
  return items.find(item => {
    if (item.kind !== 'user') return false;
    const text = norm(projectDirectives(readUserText(item.text).text).text);
    return text === want || (want.length >= 8 && (text.startsWith(want) || want.startsWith(text) && text.length >= 8));
  })?.id;
}

function askLine(c: Conversation, record: RequestRecord): AskLine {
  const pending = !record.meta.result;
  const approval = c.pending?.approval && record.id === `request:approval:${c.pending.approval.id}` ? c.pending.approval : undefined;
  const question = record.meta.requestKind === 'question';
  // The lyric asks what the island asks; the cover says what is waiting and where it is handled (or how it ended).
  // Our fallback titles (core/normalize.ts) in the interface language; a title Core sends stays as it is.
  const title = approval?.title ? tr(approval.title) : undefined;
  const text = question ? leadClause(record.text) || record.text : title || t('Run this command?');
  const asked = c.pending?.question && record.id === `request:question:${c.pending.question.id}` ? c.pending.question : undefined;
  return { key: `ask:${record.id}`, kind: 'ask', text, record, pending, title,
    options: asked?.options.map(o => o.label).filter(Boolean) };
}

/** The goal's one-liner when no smart one exists yet (S0102-D2 option C, director 12-02): its lead clause, cut at the
 *  first clause break when what is before it still says something, as one line. */
export function goalLine(goal: string): string {
  const first = goal.split('\n').map(line => line.trim()).find(Boolean) ?? '';
  const plain = first.replace(/\[([^\[\]]*)\]\([^)]*\)/g, '$1').replace(/[*`#>]/g, '').trim();
  const cjk = hasCJK(plain);
  const sentence = (cjk ? plain.split(/(?<=[。！？])/) : plain.split(/(?<=[.!?])\s+/))[0]?.trim() ?? plain;
  const size = (s: string) => (cjk ? s.length : s.split(/\s+/).length);
  let line = sentence;
  for (const cut of cjk ? ['，', '；', '：', ',', '('] : [', ', '; ', ': ', ' — ', ' (', ' so ', ' and ']) {
    const at = line.indexOf(cut);
    if (at > 0 && size(line.slice(0, at)) >= (cjk ? 6 : 3)) line = line.slice(0, at);
  }
  line = line.replace(/[.:;,。，；：\s]+$/, '');
  // A long clause is cut between words here only past what the island could ever show; within that the island's own
  // ellipsis cuts it at its real width.
  const max = cjk ? 40 : 72;
  if (line.length > max) {
    if (cjk) line = line.slice(0, max - 1) + '…';
    else {
      let out = '';
      for (const w of line.split(' ')) { if (out.length + w.length + 1 > max - 1) break; out += (out ? ' ' : '') + w; }
      line = `${out}…`;
    }
  }
  return line;
}
