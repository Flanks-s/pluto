// What a conversation needs from the user, in one place for Dock badges, Peek and LL's attention panel.
// Marks follow the boards (orrery.css .oy-mark, orbs.css .ob-mr/.ob-mg, SunHover02 attention rows). Owner: L2.
import type { Conversation } from '../../store/types';
import { readUserText } from '../../core/messageText';
import { projectDirectives, type Directive } from '../../transcript/directiveSyntax';
import { t, tr } from '../../i18n';

export type Tone = 'red' | 'yellow' | 'green' | 'blue' | 'grey';

export interface Attention {
  /** Badge text: '!', '1', '?', or an unread count. */
  mark: string;
  tone: Tone;
  /** One line for LL's attention panel (translated when made: callers subscribe with useT / useLang). */
  line: string;
}

/** Needs the user (red or yellow), or has unread news (blue); null when it is fine on its own. */
export function attentionOf(c: Conversation | undefined): Attention | null {
  if (!c) return null;
  if (c.run === 'failed') return { mark: '!', tone: 'red', line: t('Stopped by an error') };
  // From the end without copying the list (S0102-10: this runs for every chat on every streamed token).
  let lastError: Conversation['items'][number] | undefined;
  for (let k = c.items.length - 1; k >= 0; k--) if (c.items[k].kind === 'error') { lastError = c.items[k]; break; }
  if (c.run === 'running' && lastError && lastError.meta?.stillRunning) return { mark: '!', tone: 'red', line: t('Error, still running') };
  if (c.pending?.approval) return { mark: '1', tone: 'yellow', line: t('1 approval needs you') };
  if (c.pending?.question) return { mark: '?', tone: 'yellow', line: t('A question for you') };
  if (c.unread > 0) return { mark: String(Math.min(99, c.unread)), tone: 'blue', line: t('{n} new', { n: c.unread }) };
  return null;
}

/** The status the island shows (Peek header, menus), in the current language (callers subscribe: useT). */
export function statusOf(c: Conversation | undefined): { text: string; tone: Tone; dots?: boolean } {
  if (!c) return { text: '', tone: 'grey' };
  const a = attentionOf(c);
  if (c.run === 'failed') return { text: t('Stopped · Review error'), tone: 'red' };
  if (a?.tone === 'red') return { text: t('Error, still running'), tone: 'red' };
  if (c.pending?.approval) return { text: t('Needs approval'), tone: 'yellow' };
  if (c.pending?.question) return { text: t('Asked a question'), tone: 'yellow' };
  if (c.run === 'running') return { text: t('Running'), tone: 'green', dots: true };
  if (c.run === 'done') return { text: t('status|Done'), tone: 'grey' };
  if (c.run === 'cancelled') return { text: t('Cancelled'), tone: 'grey' };
  return { text: c.updatedMinutesAgo > 0 ? t('{n}m ago', { n: c.updatedMinutesAgo }) : t('Idle'), tone: 'grey' };
}

/** Plain text of a markdown line, for lyrics (no formatting marks). */
export function plain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/\*([^*]*)\*/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface LyricLine { id: string; kind: 'line' | 'user' | 'note' | 'error'; text: string; directives?: Directive[]; turnId?: string }

/** The latest steps of a conversation as lyric lines (brief / Peek look), oldest first. Step notes ("Ran …") are
 *  in the current language (callers subscribe: useT). */
export function lyricsOf(c: Conversation | undefined, max = 6): LyricLine[] {
  if (!c) return [];
  const out: LyricLine[] = [];
  for (const it of c.coreBriefItems ?? c.items) {
    if (it.meta?.requestEcho || (it.kind === 'command' && it.status === 'waiting' && it.text === c.pending?.approval?.command)) continue;
    if (it.kind === 'assistant') {
      const body = projectDirectives(it.text, it.id === c.streamingItemId);
      const first = plain(body.text.split(/\n\s*\n/)[0] ?? '');
      if (first || body.directives.length) out.push({ id: it.id, kind: 'line', text: first, directives: body.directives, turnId: it.turnId });
    } else if (it.kind === 'user') {
      const body = projectDirectives(it.text);
      if (body.text || body.directives.length) out.push({ id: it.id, kind: 'user', text: plain(body.text),
        directives: body.directives, turnId: it.turnId });
    } else if (it.kind === 'thought') out.push({ id: it.id, kind: 'note', text: it.meta?.coreType && typeof it.meta.seconds !== 'number' ? t('Thought')
      : t('Thought for {n}s', { n: Number(it.meta?.seconds ?? 0) || 1 }) });
    else if (it.kind === 'command') out.push({ id: it.id, kind: 'note', text: t('Ran {command}', { command: it.text }) });
    else if (it.kind === 'edit') out.push({ id: it.id, kind: 'note', text: t('Edited {file}', { file: it.text.split('/').pop() ?? '' }) });
    // Core's error words as they are; our fallback ('Core error', core/timeline.ts) in the interface language.
    else if (it.kind === 'error') out.push({ id: it.id, kind: 'error', text: plain(tr(it.text)) });
  }
  if (!out.length && c.corePreview) {
    const body = projectDirectives(readUserText(c.corePreview).text);
    out.push({ id: `core-preview:${c.id}`, kind: 'user', text: plain(body.text), directives: body.directives });
  }
  return out.slice(-max);
}
