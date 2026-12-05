export type OfflineKind = 'gpt' | 'net';

const NET = /dns error|failed to lookup address|nodename nor servname|name or service not known|temporary failure in name resolution|getaddrinfo|\bENOTFOUND\b|\bEAI_AGAIN\b|network is unreachable|\bENETUNREACH\b|\bENETDOWN\b|no route to host|\bEHOSTUNREACH\b|could not resolve host|internet connection appears to be offline/i;
const TIMEOUT = /operation timed out|timed out|\btimeout\b|\bETIMEDOUT\b|deadline exceeded/i;
const REQUEST = /request|stream|https?:\/\/|connect|url/i;

export function offlineKind(text: string): OfflineKind | null {
  if (NET.test(text)) return 'net';
  if (TIMEOUT.test(text) && REQUEST.test(text)) return 'gpt';
  return null;
}

/** The conversation reads Chinese: the card's own words follow it (principle 5, context aware); since S0201-14 a
 *  Chinese interface shows them too (rows.tsx). */
export const hanScript = (text: string) => /\p{Script=Han}/u.test(text);

export const CARD_WORDS = {
  zh: { translating: '正在翻译…', gpt: '无法连接 GPT 服务', net: '网络不可用', gptFail: '翻译服务不可达，请检查 GPT 服务的可达性',
    netFail: '网络不可达，请检查网络连接', failed: '翻译失败' },
  en: { translating: 'Translating…', gpt: 'Can’t reach the GPT service', net: 'Network unavailable',
    gptFail: 'The translation service is unreachable. Check that the GPT service can be reached.',
    netFail: 'The network is unreachable. Check your network connection.', failed: 'Translation failed' },
} as const;

/** The HTTP status the original names, for the title "Request failed · 503" (board ERR.ok title; the words are made
 *  in the interface language at render, rows.tsx). */
export function rawTitle(text: string): { status?: string } {
  const status = /(?:unexpected status|status|HTTP)\s*:?\s*(\d{3})\b/i.exec(text)?.[1];
  return status ? { status } : {};
}

const TOKEN_PATTERNS = [
  /\bhttps?:\/\/[^\s"'<>)\]}，。]+/g,
  // A command with options: "ocx fallback local on --device <id>".
  /\b[a-z][\w.-]*(?:\s+(?!--)[\w<>.:/=@-]+)*\s+--[\w-]+(?:[ =](?!--)[\w<>.:/@-]+)*(?:\s+--[\w-]+(?:[ =](?!--)[\w<>.:/@-]+)*)*/g,
  /(?:~|\.{0,2})\/[\w.@-]+(?:\/[\w.@-]+)+/g,
  /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g,
  /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g,
  /\b[0-9a-f]{8,}(?:-[0-9a-f]{4,})*\b/gi,
  /<[\w-]+>/g,
];

/** Verbatim pieces of the original that read as code: URLs, commands, paths, snake_case codes, addresses, IDs. */
export function codeTokens(original: string): string[] {
  const found = new Set<string>();
  for (const re of TOKEN_PATTERNS) for (const m of original.matchAll(re)) {
    const t = m[0].replace(/[.,;:]+$/, '');
    if (t.length >= 3) found.add(t);
  }
  // Longest first, so a URL wins over the address inside it.
  return [...found].sort((a, b) => b.length - a.length);
}

/** The part of a token the translation kept: the token itself, else its shortest-trimmed tail that still reads as
 *  code (a command found as "… set on the Home: ocx fallback local on --device <id>" kept as "ocx fallback …"). */
function kept(text: string, token: string): string | undefined {
  if (text.includes(token)) return token;
  const words = token.split(/\s+/);
  for (let i = 1; i < words.length - 1; i++) {
    const tail = words.slice(i).join(' ');
    if (/--|\//.test(tail) && text.includes(tail)) return tail;
  }
}

/** Split `text` into plain and code pieces at the tokens it contains (no overlaps). */
export function markCode(text: string, tokens: string[]): { code: boolean; text: string }[] {
  const taken: [number, number][] = [];
  for (const token of tokens) {
    const t = kept(text, token);
    if (!t) continue;
    let from = 0;
    for (;;) {
      const at = text.indexOf(t, from);
      if (at < 0) break;
      const end = at + t.length;
      if (!taken.some(([a, b]) => at < b && end > a)) taken.push([at, end]);
      from = end;
    }
  }
  taken.sort((a, b) => a[0] - b[0]);
  const out: { code: boolean; text: string }[] = [];
  let pos = 0;
  for (const [a, b] of taken) {
    if (a > pos) out.push({ code: false, text: text.slice(pos, a) });
    out.push({ code: true, text: text.slice(a, b) });
    pos = b;
  }
  if (pos < text.length) out.push({ code: false, text: text.slice(pos) });
  return out;
}
