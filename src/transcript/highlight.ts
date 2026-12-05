// A small syntax colourer for code blocks: comments, strings, numbers, keywords, types and calls.
// Token colours only; never a background per line (U22/U25: per-line backgrounds read as a selection).
export type HlKind = 'c' | 's' | 'n' | 'k' | 't' | 'f' | 'p' | '';
export interface HlSpan { k: HlKind; t: string }

const KW: Record<string, string> = {
  js: 'await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield async as interface type enum implements readonly private public protected declare',
  swift: 'actor as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate for func guard if import in init inout internal is let mutating nil nonisolated open operator override private protocol public repeat rethrows return self Self some static struct subscript super switch throw throws true try typealias var weak where while any',
  c: 'auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern false float for friend goto if inline int long mutable namespace new noexcept nullptr operator private protected public register return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while co_await co_return std',
  py: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self match case',
  rust: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
  go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false',
  sh: 'if then else elif fi for while do done case esac in function return export local readonly set unset echo cd exit source',
  json: 'true false null',
  sql: 'select from where and or not insert into values update set delete create table index join left right inner outer on group by order having limit as distinct null is like in',
};

const ALIAS: Record<string, string> = {
  javascript: 'js', jsx: 'js', ts: 'js', tsx: 'js', typescript: 'js', mjs: 'js', cjs: 'js',
  'c++': 'c', cpp: 'c', cc: 'c', h: 'c', hpp: 'c', cs: 'c', csharp: 'c', java: 'c', kotlin: 'c', objc: 'c',
  python: 'py', rs: 'rust', golang: 'go', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', powershell: 'sh', ps1: 'sh',
};

const sets = new Map<string, Set<string>>();
function keywords(lang: string): Set<string> | null {
  const key = ALIAS[lang] ?? lang;
  if (!KW[key]) return null;
  let set = sets.get(key);
  if (!set) { set = new Set(KW[key].split(' ')); sets.set(key, set); }
  return set;
}

function family(lang: string) { return ALIAS[lang] ?? lang; }

/** Split code into coloured spans. Unknown languages come back as one plain span. */
export function highlight(code: string, langIn: string | undefined): HlSpan[] {
  const lang = (langIn ?? '').toLowerCase().trim();
  const kw = keywords(lang);
  if (!kw || code.length > 60_000) return [{ k: '', t: code }];
  const fam = family(lang);
  const hashComment = fam === 'py' || fam === 'sh';
  const out: HlSpan[] = [];
  const push = (k: HlKind, t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && last.k === k) last.t += t; else out.push({ k, t });
  };
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    const two = code.slice(i, i + 2);
    // Comments
    if ((!hashComment && two === '//') || (hashComment && ch === '#')) {
      let j = code.indexOf('\n', i); if (j < 0) j = n;
      push('c', code.slice(i, j)); i = j; continue;
    }
    if (!hashComment && two === '/*') {
      let j = code.indexOf('*/', i + 2); j = j < 0 ? n : j + 2;
      push('c', code.slice(i, j)); i = j; continue;
    }
    // Strings (single line, or triple-quoted / template)
    if (ch === '"' || ch === "'" || ch === '`') {
      const triple = code.slice(i, i + 3) === ch.repeat(3);
      const close = triple ? ch.repeat(3) : ch;
      let j = i + close.length;
      while (j < n) {
        if (code[j] === '\\') { j += 2; continue; }
        if (code.startsWith(close, j)) { j += close.length; break; }
        if (!triple && ch !== '`' && code[j] === '\n') break;
        j++;
      }
      push('s', code.slice(i, j)); i = j; continue;
    }
    // Numbers
    if (/[0-9]/.test(ch) && !/[A-Za-z_]/.test(code[i - 1] ?? '')) {
      const m = /^(0x[0-9a-fA-F_]+|[0-9][0-9_]*(\.[0-9_]+)?([eE][+-]?[0-9]+)?)/.exec(code.slice(i, i + 40));
      if (m) { push('n', m[0]); i += m[0].length; continue; }
    }
    // Words
    if (/[A-Za-z_$@]/.test(ch)) {
      const m = /^[A-Za-z_$@][A-Za-z0-9_$]*/.exec(code.slice(i, i + 80));
      const w = m ? m[0] : ch;
      const after = code.slice(i + w.length, i + w.length + 1);
      if (kw.has(w)) push('k', w);
      else if (after === '(') push('f', w);
      else if (/^[A-Z][a-z0-9]/.test(w) && fam !== 'sh') push('t', w);
      else push('', w);
      i += w.length; continue;
    }
    push('', ch); i++;
  }
  return out;
}
