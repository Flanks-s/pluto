import { oc } from '../store';
import { currentLang } from '../i18n';
import type { ConvId } from '../store/types';
import { errorReceipts, reserveSummary, summaryUsage, useSummaryCache } from '../summary/cache';
import { summarySpeedFor } from '../summary/options';
import { requestText } from '../transcript/longindex/model';
import { CoreClient, CoreRequestError } from './client';
import type { ErrorTranslationInput, ErrorTranslationText } from './errorWire';
import { readableError } from './readableError';
import { failedReceipt } from './receipts';

export type ErrorTranslation = ErrorTranslationText & { state: 'pending' | 'ready' | 'failed' };

// Chrome can detect the language locally when its detector is already installed. The fallback handles the scripts
// used by our conversations and uses the interface language for ambiguous text (S0201-14: was the browser's).
interface LocalLanguageDetector {
  availability(): Promise<string>;
  create(): Promise<{ detect(text: string): Promise<{ detectedLanguage: string; confidence: number }[]> }>;
}

const scripts: [RegExp, string][] = [
  [/\p{Script=Hiragana}|\p{Script=Katakana}/u, 'ja'],
  [/\p{Script=Hangul}/u, 'ko'],
  [/\p{Script=Han}/u, 'zh'],
  [/\p{Script=Cyrillic}/u, 'ru'],
  [/\p{Script=Arabic}/u, 'ar'],
  [/\p{Script=Devanagari}/u, 'hi'],
  [/\p{Script=Hebrew}/u, 'he'],
  [/\p{Script=Greek}/u, 'el'],
  [/\p{Script=Thai}/u, 'th'],
];
let localDetector: ReturnType<LocalLanguageDetector['create']> | undefined;

async function conversationLanguage(text: string) {
  const detector = (globalThis as { LanguageDetector?: LocalLanguageDetector }).LanguageDetector;
  if (detector && text) {
    try {
      if (await detector.availability() === 'available') {
        localDetector ??= detector.create();
        const [match] = await (await localDetector).detect(text);
        if (match && match.confidence >= .5 && match.detectedLanguage !== 'und') {
          return new Intl.Locale(match.detectedLanguage).baseName;
        }
      }
    } catch { localDetector = undefined; }
  }
  const script = scripts.find(([pattern]) => pattern.test(text));
  return script?.[1] ?? currentLang();
}

const pending = new Set<string>();

function notify() {
  useSummaryCache.setState(s => ({ revision: s.revision + 1 }));
}

function settings() {
  const { summaryModel: model, summaryEffort: effort, summarySpeed } = oc().settings;
  return { model, effort, speed: summarySpeedFor(model, summarySpeed) };
}

function admit(conv: ConvId, scope: string | undefined, input: Omit<ErrorTranslationInput, 'language'>) {
  const s = oc();
  const { model, effort, speed } = settings();
  if (s.coreScope !== scope || !s.conversations[conv] || s.source !== 'live-core' || !window.ocCore?.write ||
      s.core?.status !== 'connected' || s.core.info?.readOnly !== false || s.core.info.writeMode === 'allowlist' ||
      !s.settings.smartSummary || model !== input.model || effort !== input.effort || speed !== input.speed) return;
  return { cap: s.settings.summaryDailyCap };
}

async function send(conv: ConvId, scope: string | undefined, key: string, input: ErrorTranslationInput) {
  const day = await reserveSummary(false, () => errorReceipts.get(key) ? undefined : admit(conv, scope, input),
    day => errorReceipts.save(key, { state: 'sending', day, counted: true }, true));
  if (!day) return;
  try {
    const { title, message, action, usage, cacheHit } = await new CoreClient(window.ocCore!).write('error/translate', input);
    errorReceipts.save(key, { state: 'ready', day, counted: !cacheHit, usage, text: { title, message, ...(action ? { action } : {}) } });
  } catch (error) {
    const receipt = failedReceipt(error);
    const known = receipt.state === 'refused' || (error instanceof CoreRequestError && error.detail.code === 'ERROR_FAILED');
    errorReceipts.save(key, { state: known ? 'failed' : 'unknown', day, counted: receipt.state !== 'refused' });
  }
}

async function resolveKey(text: string, sample: string, selection: ReturnType<typeof settings>) {
  const language = await conversationLanguage(sample);
  const { model, effort, speed } = selection;
  const bytes = new TextEncoder().encode(JSON.stringify([text, language, model, effort, speed]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const key = 'live:' + Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return { key, language };
}

type Key = Awaited<ReturnType<typeof resolveKey>>;
const keys = new Map<string, Key | null | false>();

/** Get the immediate card data and start a translation when admitted. Subscribe to useSummaryCache for updates. */
export function translateError(conv: ConvId, text: string): ErrorTranslation {
  // Our own fallback: English msgids, shown in the interface language by the card (transcript/rows.tsx).
  const fallback = { title: 'Request failed', message: readableError(text) };
  const { coreScope: scope, conversations } = oc();
  const c = conversations[conv];
  if (!c || !text.trim() || !crypto.subtle) return { ...fallback, state: 'failed' };
  const sample = requestText((c.coreBriefItems ?? c.items).findLast(item => item.kind === 'user')?.text ?? '').slice(0, 1000);
  const selection = settings();
  const input = { ...selection, text };
  const identity = JSON.stringify([text, sample, selection]);
  const admission = admit(conv, scope, input);
  const canSend = admission && (admission.cap === null || summaryUsage(false).count < admission.cap);
  const known = keys.get(identity);

  if (known === undefined) {
    keys.set(identity, null);
    void resolveKey(text, sample, selection).then(result => {
      keys.set(identity, result);
      if (canSend) start(conv, scope, result, input);
    }).catch(() => { keys.set(identity, false); }).finally(notify);
    return { ...fallback, state: canSend ? 'pending' : 'failed' };
  }
  if (!known) return { ...fallback, state: known === null && canSend ? 'pending' : 'failed' };

  const cached = errorReceipts.get(known.key);
  if (cached?.state === 'ready') return { ...cached.text, state: 'ready' };
  if (pending.has(known.key) || cached?.state === 'sending') return { ...fallback, state: 'pending' };
  if (cached || !canSend) return { ...fallback, state: 'failed' };
  start(conv, scope, known, input);
  return { ...fallback, state: 'pending' };
}

function start(conv: ConvId, scope: string | undefined, { key, language }: Key, input: Omit<ErrorTranslationInput, 'language'>) {
  if (pending.has(key) || errorReceipts.get(key)) return;
  pending.add(key);
  void send(conv, scope, key, { ...input, language }).finally(() => {
    pending.delete(key);
    notify();
  });
}

/** S0102-D1 (W6-42 Retry): forget a translation that failed and ask again. A ready or in-flight one is left alone. */
export function retryErrorTranslation(conv: ConvId, text: string): ErrorTranslation {
  const c = oc().conversations[conv];
  if (c) {
    const sample = requestText((c.coreBriefItems ?? c.items).findLast(item => item.kind === 'user')?.text ?? '').slice(0, 1000);
    const known = keys.get(JSON.stringify([text, sample, settings()]));
    if (known) {
      const receipt = errorReceipts.get(known.key);
      if (receipt && receipt.state !== 'ready' && receipt.state !== 'sending' && !pending.has(known.key)) errorReceipts.remove(known.key);
    } else if (known === false) keys.delete(JSON.stringify([text, sample, settings()]));
  }
  return translateError(conv, text);
}
