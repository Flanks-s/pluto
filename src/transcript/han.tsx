// Chinese quotes at full width (U02, CANDIDATES L3-3). Segoe UI has “ ” ‘ ’ (0.38 / 0.23 em), so per-glyph
// fallback never reaches a CJK font for them and they come out Latin-width in Chinese text. Microsoft YaHei UI draws the
// same narrow glyphs; Microsoft YaHei (not UI) has the full-width ones (1 em, set against the quoted text, as PingFang
// draws them on macOS). A font stack cannot tell a Chinese quote from an English one (a unicode-range alias would widen
// English quotes too), so this pass decides per quote: a pair that touches a Han character or CJK punctuation on any
// side, or a lone quote that does, is Chinese and goes into <span class="oc-hanq"> (transcript.css). English quotes and
// apostrophes stay as they are. Em dash (1 em and joined in Segoe UI already), ellipsis and middle dot are left alone:
// YaHei has no full-width form of them either. Text and selection are unchanged (the span holds the same character).
import type { ReactNode } from 'react';

const QUOTE = /[‘’“”]/;
/** Whether `s` has a curly quote at all (the fast path: most text has none). */
export const hasQuote = (s: string) => QUOTE.test(s);

/** Han, kana, bopomofo, CJK punctuation and full-width forms at `i` (both halves of a supplementary ideograph). */
function isHan(s: string, i: number): boolean {
  if (i < 0 || i >= s.length) return false;
  const c = s.charCodeAt(i);
  if (c >= 0xdc00 && c <= 0xdfff) { const h = s.charCodeAt(i - 1); return h >= 0xd840 && h <= 0xd87f; }
  if (c >= 0xd840 && c <= 0xd87f) return true; // CJK extensions B-F (planes 2-3)
  return (c >= 0x2e80 && c <= 0x2fdf) // radicals
    || (c >= 0x3000 && c <= 0x30ff) // CJK punctuation, kana
    || (c >= 0x3100 && c <= 0x312f) || (c >= 0x31a0 && c <= 0x31bf) // bopomofo
    || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x4e00 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff)
    || (c >= 0xfe30 && c <= 0xfe4f) // CJK compatibility forms
    || (c >= 0xff00 && c <= 0xffef); // full-width forms
}

const WORD = /[\p{L}\p{N}]/u;
const isLatinWord = (s: string, i: number) => i >= 0 && i < s.length && WORD.test(s[i]) && !isHan(s, i);

/** Offsets of the quotes in `s` that belong to Chinese text, or null when there are none. */
export function hanQuoteMarks(s: string): Set<number> | null {
  if (!QUOTE.test(s)) return null;
  const marks = new Set<number>();
  const touches = (i: number) => isHan(s, i - 1) || isHan(s, i + 1);
  const open: number[] = [];
  const lone: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '“' || c === '‘') { open.push(i); continue; }
    if (c !== '”' && c !== '’') continue;
    // An apostrophe inside a Latin word (it’s, don’t) is not a quote.
    if (c === '’' && isLatinWord(s, i - 1) && isLatinWord(s, i + 1)) continue;
    const want = c === '”' ? '“' : '‘';
    let k = open.length - 1;
    while (k >= 0 && s[open[k]] !== want) k--;
    if (k < 0) { lone.push(i); continue; }
    const [o, ...unclosed] = open.splice(k);
    lone.push(...unclosed);
    if (touches(o) || touches(i)) { marks.add(o); marks.add(i); }
  }
  for (const i of [...lone, ...open]) if (touches(i)) marks.add(i);
  return marks.size ? marks : null;
}

/** `text` (which starts at offset `base` of the string `marks` was taken from) with its marked quotes in spans. */
export function hanSplit(text: string, marks: Set<number> | null, base = 0): ReactNode {
  if (!marks) return text;
  let out: ReactNode[] | null = null;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    if (!marks.has(base + i)) continue;
    out ??= [];
    if (i > last) out.push(text.slice(last, i));
    out.push(<span key={i} className="oc-hanq">{text[i]}</span>);
    last = i + 1;
  }
  if (!out) return text;
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Plain text with its Chinese quotes at full width. */
export function hanText(text: string): ReactNode {
  return hanSplit(text, hanQuoteMarks(text));
}
