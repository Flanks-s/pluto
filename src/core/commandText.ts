
/** The inner script of `<shell> -lc '<script>'` / `<shell> -c "<script>"` (one shell word, POSIX quoting), else undefined. */
export function unwrapShell(command: string): string | undefined {
  const m = /^\s*(?:\S*\/)?(?:bash|zsh|sh)\s+-l?c\s+([\s\S]+?)\s*$/.exec(command);
  if (!m) return;
  const word = m[1];
  let out = '';
  let i = 0;
  while (i < word.length) {
    const ch = word[i];
    if (ch === "'") {
      const end = word.indexOf("'", i + 1);
      if (end < 0) return;
      out += word.slice(i + 1, end);
      i = end + 1;
    } else if (ch === '"') {
      let j = i + 1;
      for (; j < word.length && word[j] !== '"'; j++) {
        if (word[j] === '\\' && j + 1 < word.length && '\\"$`\n'.includes(word[j + 1])) { out += word[j + 1]; j++; }
        else out += word[j];
      }
      if (j >= word.length) return;
      i = j + 1;
    } else if (ch === '\\' && i + 1 < word.length) {
      out += word[i + 1];
      i += 2;
    } else if (/\s/.test(ch)) {
      return; // more than one word: not the three-argument form
    } else {
      out += ch;
      i++;
    }
  }
  return out.trim() || undefined;
}

/** What the row shows: the parsed command when Core sent one, else the command without its shell wrapper. */
export function displayCommand(command: string, actions?: readonly Record<string, unknown>[]): string {
  const parsed = (actions ?? []).map(a => typeof a.command === 'string' ? a.command.trim() : '').filter(Boolean);
  if (parsed.length === 1) return parsed[0];
  const inner = unwrapShell(command);
  if (parsed.length > 1) return inner ?? parsed.join(' && ');
  return inner ?? command;
}
