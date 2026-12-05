#!/usr/bin/env python3
"""Night 12-05 (lane pack): copy Python files without their comments, for the dist edition's Core (stage-dist.mjs).

    python tools/pack/strip-py-comments.py <source dir> <target dir> <relative path>...

Each comment is cut from its line, with the spaces before it; the line itself stays (empty if it held only the
comment), so line numbers in tracebacks do not move. A shebang or coding line at the top is kept. Docstrings and
strings are untouched. Every file's syntax tree must equal the original's (ast.dump), or nothing more is written and
the exit code is 1.
"""
import ast
import io
import re
import sys
import tokenize
from pathlib import Path

CODING = re.compile(r'^[ \t\f]*#.*?coding[:=]')


def strip(data):
    encoding, _ = tokenize.detect_encoding(io.BytesIO(data).readline)
    text = data.decode(encoding)
    lines = text.splitlines(keepends=True)
    cuts = {}
    for tok in tokenize.generate_tokens(io.StringIO(text).readline):
        if tok.type != tokenize.COMMENT:
            continue
        row, col = tok.start
        if row <= 2 and (tok.string.startswith('#!') or CODING.match(lines[row - 1])):
            continue
        cuts[row] = col
    for row, col in cuts.items():
        line = lines[row - 1]
        body = line.rstrip('\r\n')
        lines[row - 1] = body[:col].rstrip(' \t') + line[len(body):]
    out = ''.join(lines)
    if ast.dump(ast.parse(text)) != ast.dump(ast.parse(out)):
        raise ValueError('the syntax tree changed')
    return out.encode(encoding), len(cuts)


def main():
    if len(sys.argv) < 3:
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    total = 0
    for rel in sys.argv[3:]:
        try:
            data, count = strip((source / rel).read_bytes())
        except (SyntaxError, ValueError, UnicodeDecodeError, tokenize.TokenError) as error:
            print(f'strip-py-comments: {rel}: {error}', file=sys.stderr)
            sys.exit(1)
        (target / rel).parent.mkdir(parents=True, exist_ok=True)
        (target / rel).write_bytes(data)
        total += count
    print(f'strip-py-comments: {len(sys.argv) - 3} files, {total} comments removed, syntax trees unchanged')


if __name__ == '__main__':
    main()
