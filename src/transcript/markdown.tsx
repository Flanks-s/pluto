// Markdown for the transcript, Codex style. Text is split into top-level blocks (paragraph, list, code fence,
// table...) so a 100k-character answer becomes ~2000 rows the virtual list can window, and streaming only re-lexes
// the last block. Tokens from `marked` are turned into React elements here: raw HTML is shown as text, never
// injected (no dangerouslySetInnerHTML anywhere).
import { openHref } from '../shell/openTarget';
import { Fragment, memo, type ReactNode } from 'react';
import { marked, type Token, type Tokens } from 'marked';
import { containerLength, lexDirectives, type Directive } from './directiveSyntax';
import { DirectiveDetails, DirectiveValue, isKnownDirective } from './Directives';
import { CodeBlock } from './CodeBlock';
import { hanQuoteMarks, hanSplit, hasQuote } from './han';

// ---- Blocks ------------------------------------------------------------------------------------------------------

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const LIST = /^ {0,3}([-*+]|\d{1,9}[.)])(\s|$)/;

/** Offsets where top-level blocks start, from `from` on. Blank lines stay with the block before them. */
function splitFrom(text: string, from: number): number[] {
  const starts = [from];
  let blockStart = from;
  let fence: { ch: string; len: number } | null = null;
  let hasContent = false;
  let i = from;
  const n = text.length;
  while (i < n) {
    let e = text.indexOf('\n', i);
    if (e < 0) e = n;
    const line = text.slice(i, e).replace(/\r$/, '');
    const next = e + 1;
    if (fence) {
      const m = FENCE.exec(line);
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len && line.trim() === m[1]) fence = null;
      i = next;
      continue;
    }
    if (/^ {0,3}:::/.test(line)) {
      const length = containerLength(text.slice(i));
      if (length) { hasContent = true; i += length; continue; }
    }
    const fm = FENCE.exec(line);
    if (fm) { fence = { ch: fm[1][0], len: fm[1].length }; hasContent = true; i = next; continue; }
    if (line.trim() === '') {
      if (hasContent) {
        // Find the next line with something on it; split there unless it continues a list.
        let j = next;
        while (j < n) {
          let k = text.indexOf('\n', j);
          if (k < 0) k = n;
          const l = text.slice(j, k).replace(/\r$/, '');
          if (l.trim() !== '') {
            if (k >= n) return starts; // the next line is still being written: decide later
            const isList = LIST.test(text.slice(blockStart, text.indexOf('\n', blockStart) < 0 ? n : text.indexOf('\n', blockStart)));
            const continues = isList && (/^\s/.test(l) || LIST.test(l));
            if (!continues) { starts.push(j); blockStart = j; hasContent = false; }
            break;
          }
          j = k + 1;
        }
        i = j > next ? j : next;
        continue;
      }
    } else hasContent = true;
    i = next;
  }
  return starts;
}

interface Split { text: string; starts: number[]; blocks: string[] }
const splits = new Map<string, Split>();

/** Blocks of one item's text. Streaming appends re-split from the last block only. */
export function blocksOf(itemId: string, text: string): string[] {
  const prev = splits.get(itemId);
  if (prev && prev.text === text) return prev.blocks;
  let starts: number[];
  const appended = !!prev && text.length >= prev.text.length && text.startsWith(prev.text);
  if (appended) {
    const last = prev.starts[prev.starts.length - 1];
    starts = prev.starts.slice(0, -1).concat(splitFrom(text, last));
  } else {
    starts = splitFrom(text, 0);
  }
  const blocks: string[] = [];
  for (let i = 0; i < starts.length; i++) {
    const end = starts[i + 1] ?? text.length;
    // Unchanged blocks keep their string object, so later comparisons are pointer checks.
    const same = appended && i + 1 < prev.starts.length && prev.starts[i] === starts[i] && prev.starts[i + 1] === end;
    blocks.push(same ? prev.blocks[i] : text.slice(starts[i], end));
  }
  if (splits.size > 4000) splits.clear();
  splits.set(itemId, { text, starts, blocks });
  return blocks;
}

// ---- Lexing --------------------------------------------------------------------------------------------------------

const lexCache = new Map<string, Token[]>();

/** While a block streams, close an unfinished `**` or `` ` `` so the text does not jump when the closer arrives. */
function repairStreaming(src: string): string {
  if (FENCE.test(src.trimStart())) return src;
  // A lone trailing '*' may be the first half of '**': hold it back for a tick.
  let out = src.replace(/(^|[^*])\*$/, '$1');
  // An opening backtick with nothing after it yet is held back; one with text after it is closed.
  const ticks = (out.match(/`/g) ?? []).length;
  if (ticks % 2 === 1) out = out.endsWith('`') ? out.slice(0, -1) : `${out}\``;
  const noCode = out.replace(/`[^`]*`/g, '');
  const stars = (noCode.match(/\*\*/g) ?? []).length;
  if (stars % 2 === 1) out = out.endsWith('**') ? out.slice(0, -2) : `${out}**`;
  return out;
}

export function lex(src: string, streaming: boolean): Token[] {
  const key = streaming ? repairStreaming(src) : src;
  const cacheKey = streaming ? `s${key}` : `c${key}`;
  let t = lexCache.get(cacheKey);
  if (!t) {
    try {
      t = lexDirectives(key, streaming);
    } catch {
      t = [{ type: 'paragraph', raw: key, text: key, tokens: [{ type: 'text', raw: key, text: key }] } as Tokens.Paragraph];
    }
    if (lexCache.size > 6000) lexCache.clear();
    lexCache.set(cacheKey, t);
  }
  return t;
}

/** The exact source of the first fenced block (Copy keeps CRLF, tabs and trailing spaces: m1 oracle copyContract). */
function fencedSource(src: string): string | null {
  const lines = src.split('\n');
  let open: { ch: string; len: number } | null = null;
  const body: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (!open) {
      const m = FENCE.exec(line);
      if (m) open = { ch: m[1][0], len: m[1].length };
      continue;
    }
    const m = FENCE.exec(line);
    if (m && m[1][0] === open.ch && m[1].length >= open.len && line.trim() === m[1]) {
      const joined = body.join('\n');
      return joined.endsWith('\r') ? joined.slice(0, -1) : joined;
    }
    body.push(raw);
  }
  return open ? body.join('\n') : null;
}

// ---- Rendering -----------------------------------------------------------------------------------------------------

interface Han { marks: Set<number> | null; pos: number; inLink?: boolean }

/** The text an inline token shows, in render order (must match `inline` below piece for piece). */
function flat(tokens: Token[] | undefined, out: string[]): void {
  for (const t of tokens ?? []) {
    switch (t.type) {
      case 'text': { const tt = t as Tokens.Text; if (tt.tokens) flat(tt.tokens, out); else out.push(tt.text); break; }
      case 'strong': case 'em': case 'del': case 'link': flat((t as { tokens?: Token[] }).tokens, out); break;
      case 'br': out.push('\n'); break;
      default: out.push(leafText(t));
    }
  }
}
function leafText(t: Token): string {
  switch (t.type) {
    case 'codex-directive': return '';
    case 'escape': return (t as Tokens.Escape).text;
    case 'codespan': return (t as Tokens.Codespan).text;
    case 'image': { const im = t as Tokens.Image; return im.text || im.href; }
    case 'html': return (t as Tokens.HTML).text;
    default: return 'raw' in t ? (t as { raw: string }).raw : '';
  }
}

function hanOf(tokens: Token[] | undefined, raw: string): Han {
  if (!hasQuote(raw)) return { marks: null, pos: 0 };
  const parts: string[] = [];
  flat(tokens, parts);
  return { marks: hanQuoteMarks(parts.join('')), pos: 0 };
}

/** A piece of plain text at the cursor. */
function piece(text: string, h: Han): ReactNode {
  const at = h.pos;
  h.pos += text.length;
  return hanSplit(text, h.marks, at);
}

function Inline({ tokens, raw }: { tokens?: Token[]; raw: string }): ReactNode {
  return inlines(tokens, hanOf(tokens, raw));
}

function inlines(tokens: Token[] | undefined, h: Han): ReactNode {
  if (!tokens) return null;
  return tokens.map((t, i) => <Fragment key={i}>{inline(t, h)}</Fragment>);
}

function inline(t: Token, h: Han): ReactNode {
  switch (t.type) {
    case 'text': {
      const tt = t as Tokens.Text;
      return tt.tokens ? inlines(tt.tokens, h) : piece(tt.text, h);
    }
    case 'codex-directive': return <DirectiveValue value={t as Directive} inLink={h.inLink} />;
    case 'escape': return piece((t as Tokens.Escape).text, h);
    case 'strong': return <strong>{inlines((t as Tokens.Strong).tokens, h)}</strong>;
    case 'em': return <em>{inlines((t as Tokens.Em).tokens, h)}</em>;
    case 'del': return <del>{inlines((t as Tokens.Del).tokens, h)}</del>;
    case 'codespan': { const c = (t as Tokens.Codespan).text; h.pos += c.length; return <code className="oc-md-ic">{c}</code>; }
    case 'br': h.pos += 1; return <br />;
    case 'link': {
      const l = t as Tokens.Link;
      // Links never navigate the app window; they open outside as Settings > General / Browser say (shell/openTarget).
      const context = { ...h, inLink: true };
      const children = inlines(l.tokens, context);
      h.pos = context.pos;
      return <a className="oc-md-a" href={l.href} title={l.title ?? l.href} onClick={e => { e.preventDefault(); openHref(l.href); }}>{children}</a>;
    }
    case 'image': return <span className="oc-md-img">{piece(leafText(t), h)}</span>;
    case 'html': return piece((t as Tokens.HTML).text, h); // shown as text, never as markup
    default: return 'raw' in t ? piece((t as { raw: string }).raw, h) : null;
  }
}

function Block({ t, src }: { t: Token; src: string }): ReactNode {
  switch (t.type) {
    case 'space': case 'def': return null;
    case 'codex-directive': {
      const value = t as Directive;
      return isKnownDirective(value) ? <div className="oc-md-directive"><DirectiveValue value={value} /></div> : null;
    }
    case 'paragraph': return <p className="oc-md-p"><Inline tokens={(t as Tokens.Paragraph).tokens} raw={t.raw} /></p>;
    case 'text': {
      const tt = t as Tokens.Text;
      return <p className="oc-md-p">{tt.tokens ? <Inline tokens={tt.tokens} raw={tt.raw} /> : hanSplit(tt.text, hanQuoteMarks(tt.text))}</p>;
    }
    case 'heading': {
      const h = t as Tokens.Heading;
      return <div className={`oc-md-h oc-md-h${Math.min(h.depth, 4)}`} role="heading" aria-level={h.depth}><Inline tokens={h.tokens} raw={h.raw} /></div>;
    }
    case 'code': {
      const c = t as Tokens.Code;
      const exact = fencedSource(src);
      return <CodeBlock lang={c.lang?.split(/\s/)[0]} code={c.text} copyText={exact ?? c.text} />;
    }
    case 'list': {
      const l = t as Tokens.List;
      const items = l.items.map((it, i) => (
        <li key={i} className={it.task ? 'oc-md-task' : undefined}>
          {it.task && <span className={`oc-md-check${it.checked ? ' on' : ''}`} aria-hidden />}
          {it.tokens.map((x, j) => <Block key={j} t={x} src={src} />)}
        </li>
      ));
      return l.ordered
        ? <ol className={`oc-md-list${l.loose ? ' loose' : ''}`} start={typeof l.start === 'number' && l.start !== 1 ? l.start : undefined}>{items}</ol>
        : <ul className={`oc-md-list${l.loose ? ' loose' : ''}`}>{items}</ul>;
    }
    case 'blockquote':
      return <blockquote className="oc-md-quote">{(t as Tokens.Blockquote).tokens.map((x, i) => <Block key={i} t={x} src={src} />)}</blockquote>;
    case 'hr': return <hr className="oc-md-hr" />;
    case 'table': {
      const tb = t as Tokens.Table;
      const al = (a: string | null) => (a ? { textAlign: a as 'left' | 'right' | 'center' } : undefined);
      return (
        <div className="oc-md-table">
          <table>
            <thead><tr>{tb.header.map((h, i) => <th key={i} style={al(tb.align[i])}><Inline tokens={h.tokens} raw={h.text} /></th>)}</tr></thead>
            <tbody>{tb.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={al(tb.align[j])}><Inline tokens={c.tokens} raw={c.text} /></td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
    case 'html': return <p className="oc-md-p oc-md-raw">{hanSplit((t as Tokens.HTML).text, hanQuoteMarks((t as Tokens.HTML).text))}</p>;
    default: return 'raw' in t ? <p className="oc-md-p">{(t as { raw: string }).raw}</p> : null;
  }
}

function MarkdownContent({ src, streaming }: { src: string; streaming: boolean }) {
  const tokens = lex(src, streaming);
  const values: Directive[] = [];
  marked.walkTokens(tokens, token => {
    if (token.type === 'codex-directive') values.push(token as Directive);
  });
  return <div className="oc-md">
    {tokens.map((t, i) => <Block key={i} t={t} src={src} />)}
    <DirectiveDetails values={values} />
  </div>;
}

/** One top-level block of an answer. */
export const MarkdownBlock = memo(MarkdownContent);

/** Small markdown (reasoning text): same renderer, no block split. */
export const Markdown = memo(function Markdown({ src }: { src: string }) {
  return <MarkdownContent src={src} streaming={false} />;
});
