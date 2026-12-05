// Transcript rows: user bubble, the shell and diff panels a work member opens, notes, the error card.
// Information display follows the official Codex app (U22, U24, U25), not macOS 0.8.
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useOC } from '../store';
import { tr as trText, useLang, useT, type Lang, type Msg } from '../i18n';
import { useSummaryCache } from '../summary/cache';
import { retryErrorTranslation, translateError } from '../core/errorTranslation';
import { GENERIC_ERROR, readableError } from '../core/readableError';
import { CARD_WORDS, codeTokens, hanScript, markCode, offlineKind, rawTitle } from './errorText';
import type { ConvId, TranscriptItem } from '../store/types';
import type { DiffLine } from '../mock/seed';
import { hanText } from './han';
import { DirectiveExtras } from './Directives';
import { projectDirectives } from './directiveSyntax';
import type { ResponseAnnotation } from '../core/messageText';
import { CopyButton } from './CodeBlock';
import { CompactIcon, Spinner, StopIcon, TerminalIcon } from './icons';
import type { ImageRef } from '../core/normalize';
import type { ContextChip, QuestionReply } from '../core/userContent';
import { AppShotStrip, BubbleImage, ContextChips, type AppShot } from './attachments';
import { Shimmer } from './Shimmer';
import { itemText } from './activity';

export function fmtDuration(ms: unknown, lang: Lang = 'en'): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  const zh = lang === 'zh-Hans';
  const sec = (v: string | number) => (zh ? `${v} 秒` : `${v}s`);
  if (ms < 1000) return sec((ms / 1000).toFixed(1));
  const s = Math.round(ms / 1000);
  if (s < 60) return ms < 10_000 ? sec((ms / 1000).toFixed(1)) : sec(s);
  return zh ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** A date note (core/timeline.ts writes it in the system's locale when the turn is read): shown in the interface
 *  language from its time. */
function noteDate(item: TranscriptItem, lang: Lang): string {
  const at = item.meta?.at;
  if (typeof at !== 'number') return item.text;
  const system = typeof navigator === 'undefined' ? 'en' : navigator.language || 'en';
  const locale = lang === 'zh-Hans' ? 'zh-Hans' : /^en(-|$)/i.test(system) ? system : 'en-US';
  try { return new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' }); }
  catch { return item.text; }
}

// ---- User --------------------------------------------------------------------------------------------------------

/** Images of a row. S0102-08: a typed local file loads through the validated main-process read; an image without
 *  bytes is a file chip with its name, never "Image unavailable" (attachments.tsx BubbleImage). */
function Images({ item, conv }: { item: TranscriptItem; conv?: ConvId }) {
  const images = item.meta?.images as ImageRef[] | undefined;
  if (!Array.isArray(images) || !images.length) return null;
  return <div className="oc-core-images">{images.map((image, i) => <BubbleImage key={i} conv={conv ?? ''} image={image} />)}</div>;
}

/** The sender labels core/userContent.ts gives a message that names no sender of its own (an untitled automation, a
 *  heartbeat, a delegation): the product's words, said in the interface language. A named sender stays as it is. */
const SENDER: Record<string, Msg> = {
  Automation: 'sender|Automation', Heartbeat: 'sender|Heartbeat', Delegated: 'sender|Delegated',
};

export const UserBubble = memo(function UserBubble({ item, conv }: { item: TranscriptItem; conv?: ConvId }) {
  const t = useT();
  // A sidechat's first question shows the parent's words it asks about, in the moon's colour (Sidechat02 .s2-qt).
  const quote = typeof item.meta?.quote === 'string' ? item.meta.quote : null;
  const { text, directives } = projectDirectives(item.text);
  const annotations = item.meta?.annotations as ResponseAnnotation[] | undefined;
  // S0102-08 (W6-32): what the message carried besides its words, read by core/userContent.ts like the native reader.
  const appshots = item.meta?.appshots as AppShot[] | undefined;
  const chips = item.meta?.chips as ContextChip[] | undefined;
  const replies = item.meta?.replies as QuestionReply[] | undefined;
  const sender = typeof item.meta?.sender === 'string' ? item.meta.sender : null;
  const images = item.meta?.images as ImageRef[] | undefined;
  const bubble = !!text || !!directives.length || !!annotations?.length || !!replies?.length || !!images?.length;
  return (
    <div className="oc-user">
      {quote && <div className="oc-user-quote">{hanText(`“${quote}”`)}</div>}
      {!!appshots?.length && <AppShotStrip shots={appshots} conv={conv ?? ''} />}
      {!!chips?.length && <ContextChips chips={chips} />}
      {sender && bubble && <div className="oc-user-sender">{SENDER[sender] ? t(SENDER[sender]) : sender}</div>}
      {bubble && <div className="oc-user-bubble">
        {!!replies?.length && <div className="oc-user-replies">{replies.map((reply, i) => (
          <div key={i} className="oc-user-reply">
            {reply.question && <div className="oc-user-reply-q">{hanText(reply.question)}</div>}
            <div className="oc-user-reply-a">{hanText(reply.answer)}</div>
          </div>))}</div>}
        {text && (replies?.length ? <div className="oc-user-text">{hanText(text)}</div> : hanText(text))}
        <DirectiveExtras values={directives} annotations={annotations} />
        {!!annotations?.length && <details className="oc-user-annotations oc-directive-details">
          <summary data-no-switch>{annotations.length === 1 ? t('Response annotation') : t('Response annotations ({n})', { n: annotations.length })}</summary>
          <ol>{annotations.map((entry, i) => <li key={i}>{hanText(entry.text)}
            {entry.comment && <div>{hanText(entry.comment)}</div>}
          </li>)}</ol>
        </details>}
        <Images item={item} conv={conv} />
      </div>}
    </div>
  );
});

// ---- Panels a work member opens (S0102-D1: the rows themselves are work.tsx's group members) -----------------------

export function ShellPanel({ item }: { item: TranscriptItem }) {
  const t = useT();
  const lang = useLang();
  const output = typeof item.meta?.output === 'string' ? item.meta.output : '';
  const exit = item.meta?.exitCode;
  const dur = fmtDuration(item.meta?.durationMs, lang);
  const failed = typeof exit === 'number' && exit !== 0;
  return (
    <div className="oc-shell">
      <div className="oc-shell-head">
        <span className="oc-shell-title"><TerminalIcon />{t('Shell')}</span>
        <span className="oc-shell-meta">
          {typeof exit === 'number' && <span className={failed ? 'bad' : 'ok'}>{t('Exit code {code}', { code: exit })}</span>}
          {dur && <span>{dur}</span>}
          <CopyButton text={output ? `$ ${item.text}\n${output}` : `$ ${item.text}`} />
        </span>
      </div>
      <pre className="oc-shell-body"><span className="oc-shell-cmd"><span className="oc-shell-prompt">$ </span>{item.text}</span>{output ? `\n${output}` : item.status === 'running' ? '' : `\n${item.meta?.outputDeferred ? (item.meta.outputError ? t('Output unavailable. Reopen to retry.') : t('Loading output…')) : t('(no output)')}`}</pre>
    </div>
  );
}

export function DiffPanel({ file, diff }: { file: string; diff: DiffLine[] }) {
  return (
    <div className="oc-diff">
      <div className="oc-diff-head"><span className="oc-diff-file" title={file}>{file}</span></div>
      <pre className="oc-diff-body">{diff.map((l, i) => (
        <span key={i} className={`oc-diff-l ${l.k === '+' ? 'add' : l.k === '-' ? 'del' : ''}`}><span className="oc-diff-g">{l.k === ' ' ? ' ' : l.k === '-' ? '−' : '+'}</span>{l.t || ' '}</span>
      ))}</pre>
    </div>
  );
}

// ---- Notes ---------------------------------------------------------------------------------------------------------

const HookIcon = () => <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5}
  strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M10.5 3.5v6a3 3 0 0 1-6 0V8M8.5 5.5l2-2 2 2" /></svg>;

export const NoteRow = memo(function NoteRow({ item, conv }: { item: TranscriptItem; conv?: ConvId }) {
  const t = useT();
  const lang = useLang();
  const v = item.meta?.variant;
  if (v === 'hidden') return null;
  // The product's own words (Context compacted, Model changed to …, an agent's activity) in the interface language;
  // a hook's, a plan's or a tool's text as it is (activity.ts itemText).
  const text = itemText(item, lang);
  if (Array.isArray(item.meta?.images)) return <div className="oc-note-center">{text}<Images item={item} conv={conv} /></div>;
  // S0102-08 (SOL-ANSWER §5): Core items that had no row. Hook feedback stands where native puts it (a user-row
  // message under "Hook feedback"), neutral so it never reads as the user's own words; agents and model changes are
  // centred notes like "Context compacted".
  if (v === 'hook') {
    return <div className="oc-note-hook">
      <div className="oc-note-hook-label"><HookIcon />{t('Hook feedback')}</div>
      <div className="oc-note-hook-text">{hanText(item.text)}</div>
    </div>;
  }
  if (v === 'worked') {
    return <div className="oc-note-worked"><span>{text}</span><i /></div>;
  }
  if (v === 'date') return <div className="oc-note-date">{noteDate(item, lang)}</div>;
  if (v === 'compaction') return <div className="oc-note-center"><CompactIcon />{text}</div>;
  if (v === 'stopped') return <div className="oc-note-center"><StopIcon />{text}</div>;
  if (v === 'sidechat') {
    // "Send to main" (Sidechat02): a label in the moon's colour, then the line in body text.
    const color = typeof item.meta?.color === 'string' ? item.meta.color : undefined;
    return (
      <div className="oc-note-sidechat">
        <div className="oc-note-sidechat-from" style={{ color }}>{t('From sidechat · {title}', { title: String(item.meta?.title ?? '') })}</div>
        <div className="oc-note-sidechat-text">{hanText(item.text)}</div>
      </div>
    );
  }
  return <div className="oc-note-center">{text}</div>;
});


const TAIL = 8;

const WarnIcon = () => (
  <svg className="oc-err-ic" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinejoin="round" aria-hidden><path d="M8 1.8L15 14H1z" /><path d="M8 6.2v3.6M8 11.6v.4" /></svg>
);
const AmberIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <circle cx="8" cy="8" r="6.2" /><path d="M8 4.8v3.8M8 10.8v.4" /></svg>
);

type Layer = 'orig' | 'tr' | 'read';

export const ErrorCard = memo(function ErrorCard({ item, command, running, conv }: {
  item: TranscriptItem; command?: TranscriptItem; running: boolean; conv?: ConvId;
}) {
  const t = useT();
  const lang = useLang();
  const text = item.text;
  const zh = useOC(s => hanScript(conv ? s.conversations[conv]?.items.findLast(i => i.kind === 'user')?.text ?? '' : '') || hanScript(text));
  // The card's own words follow a Chinese conversation (principle 5) and a Chinese interface (S0201-14).
  const words = zh || lang === 'zh-Hans' ? CARD_WORDS.zh : CARD_WORDS.en;
  const offline = offlineKind(text);
  const revision = useSummaryCache(s => s.revision);
  const [attempt, setAttempt] = useState(0);
  // translateError starts the request when it is admitted and answers from its cache afterwards (lane 02).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tr = useMemo(() => (conv ? translateError(conv, text) : null), [conv, text, revision, attempt]);
  const state = tr?.state ?? 'failed';
  const tried = useRef(false);
  if (state === 'pending') tried.current = true;
  const [pick, setPick] = useState<'tr' | 'orig'>('tr');
  const readable = useMemo(() => readableError(text), [text]);
  // Our own fallbacks (GENERIC_ERROR, core/timeline.ts 'Core error') in the interface language; Core's words stay.
  const readableShown = readable === GENERIC_ERROR ? t('The request could not be completed.') : trText(readable);
  const layer: Layer = state === 'ready' ? (pick === 'tr' ? 'tr' : 'orig')
    : state === 'pending' || offline ? 'orig' : 'read';
  const right: 'live' | 'seg' | 'fail' | null = state === 'pending' ? 'live' : state === 'ready' ? 'seg'
    : offline || tried.current ? 'fail' : null;
  const failText = offline === 'net' ? words.netFail : offline === 'gpt' ? words.gptFail : words.failed;
  const metaTitle = typeof item.meta?.title === 'string' ? item.meta.title : undefined;
  // Our own fallback titles in the interface language; a translation's title stays as the model wrote it.
  const raw = rawTitle(text);
  const plainTitle = offline ? words[offline] : metaTitle ?? (layer === 'read' ? (tr?.title ? trText(tr.title) : t('Request failed'))
    : raw.status ? t('Request failed · {status}', { status: raw.status }) : t('Request failed'));
  // The translation's title and body mount hidden and are shown a style pass later, so they come in through the
  // blur too (mounted visible they popped in over the fading original: two texts at once).
  const trTitle = useRef<HTMLSpanElement>(null);
  // A card that mounts with its translation already there (cached, or scrolled back into view) shows it at once.
  const [armed, setArmed] = useState(() => state === 'ready');
  useLayoutEffect(() => {
    if (state !== 'ready' || armed) return;
    void layers.current.tr?.offsetHeight;
    void trTitle.current?.offsetHeight;
    setArmed(true);
  }, [state, armed]);
  const showTr = layer === 'tr' && armed;
  const retry = () => {
    if (!conv) return;
    retryErrorTranslation(conv, text);
    setAttempt(n => n + 1);
  };
  const tokens = useMemo(() => codeTokens(text), [text]);
  const marked = (s: string) => markCode(s, tokens).map((p, i) => (p.code ? <code key={i} className="oc-err-code">{p.text}</code> : <span key={i}>{hanText(p.text)}</span>));

  // The body's height follows the layer shown (420 ms); the first measure takes it at once.
  const bd = useRef<HTMLDivElement>(null);
  const layers = useRef<Partial<Record<Layer, HTMLDivElement | null>>>({});
  const measured = useRef(false);
  useLayoutEffect(() => {
    const box = bd.current;
    const el = layers.current[layer];
    if (!box || !el) return;
    const fit = () => {
      const h = el.offsetHeight;
      if (!measured.current) { box.style.transition = 'none'; box.style.height = `${h}px`; void box.offsetHeight; box.style.transition = ''; measured.current = true; }
      else box.style.height = `${h}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layer, state]);

  const still = item.meta?.stillRunning === true;
  const output = typeof command?.meta?.output === 'string' ? command.meta.output : '';
  const lines = output ? output.split('\n') : [];
  const tail = lines.slice(-TAIL);
  const hidden = lines.length - tail.length;
  const exit = command?.meta?.exitCode;
  const dur = fmtDuration(command?.meta?.durationMs, lang);
  return (
    <div className={`oc-err ${still ? 'still' : 'stopped'}`} role="alert" data-error-card={layer}
      data-error-offline={offline ?? undefined}>
      <div className="oc-err-head">
        <WarnIcon />
        <div className="oc-err-ttl">
          <span className={showTr ? 'hid' : ''} data-err-title="plain">{plainTitle}</span>
          {state === 'ready' && <span ref={trTitle} className={showTr ? '' : 'hid'} data-err-title="tr">{tr?.title}</span>}
        </div>
        {command && (
          <span className="oc-err-meta">
            {typeof exit === 'number' && <span>{t('Exit code {code}', { code: exit })}</span>}
            {dur && <span>{dur}</span>}
          </span>
        )}
        {right && <div className="oc-err-act">
          <span className={right === 'live' ? '' : 'hid'} aria-hidden={right !== 'live'}>
            <span className="oc-err-live" data-err-live><span className="oc-err-spin" />{right === 'live' && <Shimmer text={words.translating} />}</span>
          </span>
          <span className={right === 'fail' ? '' : 'hid'} aria-hidden={right !== 'fail'}>
            <span className="oc-err-fail" data-err-fail title={failText}><AmberIcon /><span className="oc-err-fail-t">{failText}</span>
              <button type="button" onClick={retry} tabIndex={right === 'fail' ? 0 : -1}>{t('Retry')}</button></span>
          </span>
          <span className={right === 'seg' ? '' : 'hid'} aria-hidden={right !== 'seg'}>
            <span className="oc-err-seg" role="group" aria-label={t('Error text')} data-err-seg>
              <button type="button" className={pick === 'orig' ? 'on' : ''} aria-pressed={pick === 'orig'} tabIndex={right === 'seg' ? 0 : -1}
                onClick={() => setPick('orig')}>{t('Original')}</button>
              <span className="bar">｜</span>
              <button type="button" className={pick === 'tr' ? 'on' : ''} aria-pressed={pick === 'tr'} tabIndex={right === 'seg' ? 0 : -1}
                onClick={() => setPick('tr')}>{t('Translated')}</button>
            </span>
          </span>
        </div>}
      </div>
      {command && (
        <div className="oc-err-shell">
          <div className="oc-shell-head">
            <span className="oc-shell-title"><TerminalIcon />{hidden > 0 ? t('Shell · last {n} of {total} lines', { n: tail.length, total: lines.length }) : t('Shell')}</span>
            <CopyButton text={`$ ${command.text}\n${output}`} />
          </div>
          <pre className="oc-shell-body"><span className="oc-shell-cmd"><span className="oc-shell-prompt">$ </span>{command.text}</span>{tail.length ? `\n${tail.join('\n')}` : ''}</pre>
        </div>
      )}
      <div ref={bd} className="oc-err-bd">
        <div ref={el => { layers.current.orig = el; }} className={`oc-err-raw${layer === 'orig' || (layer === 'tr' && !armed) ? '' : ' hid'}`} data-err-layer="orig">{text}</div>
        {state === 'ready' && tr && <div ref={el => { layers.current.tr = el; }} className={`oc-err-tx oc-err-msg${showTr ? '' : ' hid'}`} data-err-layer="tr">
          <p>{marked(tr.message)}</p>{tr.action && <p>{marked(tr.action)}</p>}
        </div>}
        {layer === 'read' && <div ref={el => { layers.current.read = el; }} className="oc-err-tx oc-err-msg" data-err-layer="read">{hanText(readableShown)}</div>}
      </div>
      <div className="oc-err-status">
        {still && running ? <><Spinner /><span>{t('Still working: Codex is trying another way.')}</span></>
          : still ? <span>{t('Codex kept going after this error.')}</span>
          : <span>{t('The run stopped. Send a message to try again.')}</span>}
      </div>
    </div>
  );
});
