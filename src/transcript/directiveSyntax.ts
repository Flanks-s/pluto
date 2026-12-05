import { Marked, type Token, type TokenizerExtension } from 'marked';

export interface Directive extends TokenLike {
  name: string;
  attrs: Record<string, string>;
  label?: string;
}

interface TokenLike {
  type: 'codex-directive';
  raw: string;
}

const name = '[A-Za-z][A-Za-z0-9_-]*';
const head = new RegExp(String.raw`^(:+)?(${name})(?:\[((?:\\.|[^\]\\\r\n])*)\])?`);
const attr = /[ \t]*(?:([#.])([\w-]+)|([A-Za-z_][\w:.-]*)(?:[ \t]*=[ \t]*(?:"((?:\\.|[^"\\\r\n])*)"|'((?:\\.|[^'\\\r\n])*)'|([^\s{}"'=]+)))?)/y;
const legacyFile = /^【([^】\r\n]+)†L(\d+(?:-L\d+)?)】/;
const blockStart = /(?:^|\n)(?= {0,3}(?:::[A-Za-z:]|[A-Za-z][\w-]*\{))/g;
const supportedBare = new Set(['browser-complete', 'codex-annotation', 'codex-file-citation', 'inbox-item', 'code-comment']);
const streamingNames = [...supportedBare, 'codex-inline-vis', 'codex-live-vis'];
const entity = /&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi;

function decode(value: string): string {
  return value.replace(/\\([\\'"])/g, '$1').replace(entity, match => {
    switch (match) {
      case '&amp;': return '&';
      case '&quot;': return '"';
      case '&apos;': return "'";
      case '&lt;': return '<';
      case '&gt;': return '>';
      default: {
        const m = /^&#(x?)([\da-f]+);$/i.exec(match);
        const point = m && parseInt(m[2], m[1] ? 16 : 10);
        return point && point <= 0x10ffff ? String.fromCodePoint(point) : match;
      }
    }
  });
}

function attributes(src: string, start: number) {
  const values: Record<string, string> = Object.create(null);
  let pos = start + 1;
  while (pos < src.length) {
    const end = /^[ \t]*\}/.exec(src.slice(pos));
    if (end) return { values, end: pos + end[0].length };
    attr.lastIndex = pos;
    const m = attr.exec(src);
    if (!m || (pos !== start + 1 && !/^[ \t]/.test(m[0]))) return;
    pos = attr.lastIndex;
    if (m[1] === '#') values.id = m[2];
    else if (m[1] === '.') values.class = [values.class, m[2]].filter(Boolean).join(' ');
    else values[m[3]] = decode(m[4] ?? m[5] ?? m[6] ?? '');
  }
}

function directive(raw: string, name: string, attrs: Record<string, string> = {}, label?: string): Directive {
  return { type: 'codex-directive', raw, name, attrs, label };
}

function read(src: string, block: boolean): Directive | undefined {
  if (!block) {
    const file = legacyFile.exec(src);
    if (file) return directive(file[0], 'codex-file-citation', { path: file[1], range: `L${file[2]}` });
  }
  const start = block ? /^ {0,3}/.exec(src)![0].length : 0;
  const m = head.exec(src.slice(start));
  if (!m) return;
  const [, prefix = '', key, label] = m;
  if (block ? prefix.length === 1 : prefix.length < 1 || prefix.length > 2) return;
  const at = start + m[0].length;
  const brace = src[at] === '{';
  const parsed = brace ? attributes(src, at) : undefined;
  if (brace && !parsed) return;
  if (!prefix && (!parsed || (!key.includes('-') && !supportedBare.has(key)))) return;
  if (!parsed && label == null && prefix.length < 2) return;
  let end = parsed?.end ?? at;
  if (block) {
    const line = /^[ \t]*(?:\r?\n|$)/.exec(src.slice(end));
    if (!line) return;
    end += line[0].length;
    if (prefix.length >= 3) {
      const close = new RegExp(`^ {0,3}:${`{${prefix.length},}`}[ \\t]*(?:\\r?\\n|$)`, 'm').exec(src.slice(end));
      // An unclosed container is left as prose on a completed message to preserve the rest of the answer.
      if (!close) return;
      end += close.index + close[0].length;
    }
  }
  return directive(src.slice(0, end), key, parsed?.values, label);
}

/** Keep a colon container intact when the transcript is split into virtual rows. */
export function containerLength(src: string): number {
  if (!/^ {0,3}:::[A-Za-z:]/.test(src)) return 0;
  return read(src, true)?.raw.length ?? 0;
}

function pending(src: string, block: boolean): boolean {
  if (/\r|\n/.test(src)) return false;
  const line = block ? src.replace(/^ {0,3}/, '') : src;
  if (line.length < 2 || (!block && !line.startsWith(':'))) return false;
  const m = head.exec(line);
  if (m && line[m[0].length] === '{' && (m[1] || (block && m[2].includes('-')))) {
    return !attributes(line, m[0].length);
  }
  if (!line.startsWith(':')) return block && streamingNames.some(key => line === key);
  const suffix = line.replace(/^:+/, '');
  return suffix.length > 0 && streamingNames.some(key => key.startsWith(suffix));
}

function extension(level: 'block' | 'inline', streaming: boolean): TokenizerExtension {
  const block = level === 'block';
  return {
    name: block ? 'codex-directive-block' : 'codex-directive',
    level,
    start(src) {
      const candidates = block ? src.matchAll(blockStart) : src.matchAll(/(?<![:\\])[:【]/g);
      for (const m of candidates) {
        const at = m.index + (block ? m[0].length : 0);
        const tail = src.slice(at);
        if (read(tail, block) || (streaming && pending(tail, block))) return at;
      }
    },
    tokenizer(src) {
      if (streaming && pending(src, block)) return directive(src, '');
      return read(src, block);
    },
  };
}

const complete = new Marked({ gfm: true, breaks: true }).use({ extensions: [extension('block', false), extension('inline', false)] });
const streaming = new Marked({ gfm: true, breaks: true }).use({ extensions: [extension('block', true), extension('inline', true)] });
export const lexDirectives = (src: string, live: boolean): Token[] => (live ? streaming : complete).lexer(src);

interface Projection { text: string; directives: Directive[] }
const projections = new Map<string, Projection>();

/** Compact surfaces use the same tokens, without changing their existing prose formatting and truncation. */
export function projectDirectives(source: string, live = false): Projection {
  const plain = { text: source, directives: [] };
  if (!live && !/::[A-Za-z:]|:[A-Za-z][\w-]*[\[{]|^ {0,3}[A-Za-z][\w-]*\{|【[^】\n]*†L/m.test(source)) return plain;
  const cacheKey = live ? `s${source}` : `c${source}`;
  const cached = projections.get(cacheKey);
  if (cached) return cached;
  const src = source.replace(/\r\n?/g, '\n');
  const result: Projection = { text: '', directives: [] };
  let cursor = 0;
  let start = 0;
  const lexer = live ? streaming : complete;
  lexer.walkTokens(lexer.lexer(src), token => {
    if (token.type === 'code' || token.type === 'codespan' || token.type === 'escape' || token.type === 'html') {
      const at = src.indexOf(token.raw, cursor);
      if (at >= 0) cursor = at + token.raw.length;
      return;
    }
    if (token.type !== 'codex-directive') return;
    const hit = token as Directive;
    const at = src.indexOf(hit.raw, cursor);
    if (at < 0) return;
    result.text += src.slice(start, at);
    start = cursor = at + hit.raw.length;
    if (hit.name) result.directives.push(hit);
  });
  if (start > 0) result.text = (result.text + src.slice(start)).trim();
  else result.text = source;
  if (projections.size >= 800) projections.clear();
  projections.set(cacheKey, result);
  return result;
}
