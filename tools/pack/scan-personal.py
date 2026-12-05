#!/usr/bin/env python3
"""S0402 (lane pack, night 12-05): no personal data in the dist edition. Scans a built, unpacked Pluto and fails on any
hit. build/after-pack.cjs runs it on every dist build (before signing and before the dmg / installer is made).

    python3 tools/pack/scan-personal.py <Pluto.app | win-unpacked dir> [--extra <file>]… [--codex-home <dir>]
                                        [--sample N] [--control]
    exit 0 clean, 1 hits, 2 usage or a refused sample

What is read:
- every file inside app.asar (path and bytes) and app.asar.unpacked/,
- every file under <resources>/core (path and bytes),
- every path under <resources>/python, and the bytes of its text files (no NUL byte in the first 8 KB),
- the bundle's Info.plist (macOS),
- every --extra file, whole (afterPack: packaging/INSTALL-FRIENDS.md, which travels next to the dist packages).

Keyword classes (bytes, ASCII case-insensitive unless noted): home folders (/Users/, X:\\Users\\), network names
(Tailscale's 100.64.0.0/10, 192.168, privaterelay, *.ts.net), your own words (your name, workspace folder, machine and
tailnet names: one `class word` per line in tools/pack/personal-words.local.txt or in the file PLUTO_PERSONAL_WORDS
names; that file stays out of git), any e-mail address (app.asar and core only: the Python standard
library names its authors) and the e-mail addresses in git config (everywhere; in memory, never printed). A hit
prints file, class, keyword and a short context.

--codex-home <dir>: also looks for real conversation titles and thread ids, sampled from <dir>/state_*.sqlite (the
newest N threads, default 300). Read only: 'file:…?mode=ro&immutable=1', so SQLite neither creates nor touches the
-wal / -shm; refused while ChatGPT, Codex or a codex app-server runs, and the folder's top level (names, sizes,
mtimes) must be the same before and after. Samples stay in memory: a hit prints file, class and the sample's number
and length, never its text, and nothing is written to disk.

--control: also a positive control, in memory only: one planted example per keyword class plus the first sample of
each sampled class (git e-mail, real id, real title) in a virtual file control/planted.txt, scanned the same way.
Every class must be caught (printed by class, never the sample's text), or the exit code is 1.

ALLOW lists the matches that are not personal (third-party text such as the Python standard library's examples). Each
entry names the file, the class and the exact matched context, so a new hit in the same file still fails.
"""
import argparse
import fnmatch
import json
import os
import re
import sqlite3
import struct
import subprocess
import sys
from pathlib import Path

I = re.IGNORECASE
WORD = rb'(?<![A-Za-z0-9_$])%s(?![A-Za-z0-9_$])'
CLASSES = [
    ('home-path', '/Users/', re.compile(rb'/Users/')),
    ('home-path', 'X:\\Users\\', re.compile(rb'[A-Za-z]:(?:\\\\|\\|/)+Users(?:\\\\|\\|/)', I)),
    ('network', 'tailscale 100.x', re.compile(
        rb'(?<![0-9.])100\.(?:6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}(?![0-9])')),
    ('network', '192.168', re.compile(rb'(?<![0-9])192\.168(?![0-9])')),
    ('network', 'privaterelay', re.compile(rb'privaterelay', I)),
    ('network', 'tailnet', re.compile(rb'\.ts\.net(?![A-Za-z0-9])', I)),
    ('email', 'address', re.compile(rb'[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z])')),
]


def personal_words():
    # Your own keywords, kept out of git: `class word` per line (text after # is ignored), from the file named by
    # PLUTO_PERSONAL_WORDS, else tools/pack/personal-words.local.txt. ASCII words match as whole words, any case.
    f = Path(os.environ.get('PLUTO_PERSONAL_WORDS') or Path(__file__).with_name('personal-words.local.txt'))
    try:
        lines = f.read_text(encoding='utf-8').splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        cls, _, word = line.split('#', 1)[0].strip().partition(' ')
        word = word.strip()
        if cls and word:
            raw = re.escape(word.encode('utf-8'))
            out.append((cls, word, re.compile(WORD % raw, I) if word.isascii() else re.compile(raw)))
    return out


PERSONAL = personal_words()
CLASSES += PERSONAL
APP_ONLY = {'email'}
PYTHON_TEXT_LIMIT = 16 * 1024 * 1024

# (file glob relative to <resources>, class, regex the match with 40 bytes of context on each side must match, reason)
ALLOW = [
    ('python/*encodings/*.py', 'machine', rb'ARABIC LETTER DAD', 'a Unicode character name in the codec tables'),
    ('python/*ipaddress.py', 'network', rb'100\.64\.0\.0/10', 'the standard shared address space (RFC 6598)'),
    ('python/*ipaddress.py', 'network', rb"IPv4Network\('192\.168\.0\.0/16'\)", 'the standard private range'),
    ('python/*urllib/request.py', 'network', rb'www\.example\.com;\*\.example\.net; 192\.168\.0\.1',
     'a docstring example of a proxy bypass list'),
    ('app.asar/electron/recovery.cjs', 'home-path', rb'PLANTED_CONVERSATION_S2902 /Users/report-test/',
     'the crash-report redaction test text (S2902), a made-up path'),
    ('app.asar/electron/recovery.cjs', 'email', rb'notes\.txt report-test@example\.test sk-report-test-secret',
     'the same redaction test text: a made-up address on the reserved .test domain'),
]


def fail(message):
    print('scan-personal: ' + message, file=sys.stderr)
    sys.exit(2)


def resources_of(app):
    app = Path(app)
    if app.suffix == '.app':
        return app / 'Contents' / 'Resources', [app / 'Contents' / 'Info.plist']
    return app / 'resources', []


def asar_entries(archive):
    """(path inside the archive, bytes or None for an unpacked entry) for every file of an @electron/asar archive."""
    with open(archive, 'rb') as f:
        head = f.read(16)
        header_size = struct.unpack_from('<I', head, 4)[0]
        json_size = struct.unpack_from('<I', head, 12)[0]
        header = json.loads(f.read(json_size).decode('utf-8'))
        base = 8 + header_size

        def walk(node, rel):
            for name, child in node.get('files', {}).items():
                path = f'{rel}/{name}' if rel else name
                if 'files' in child:
                    yield from walk(child, path)
                elif child.get('unpacked'):
                    yield path, None
                elif 'size' in child:
                    f.seek(base + int(child.get('offset', 0)))
                    yield path, f.read(child['size'])
        yield from walk(header, '')


def files_under(root):
    for folder, dirs, names in os.walk(root):
        dirs.sort()
        for name in sorted(names):
            yield Path(folder) / name


def allowed(rel, cls, context):
    for glob, allow_cls, pattern, _why in ALLOW:
        if allow_cls == cls and fnmatch.fnmatch(rel, glob) and re.search(pattern, context):
            return True
    return False


class Scan:
    def __init__(self, samples):
        self.samples = samples  # [(class, number, bytes)], in memory only
        self.hits = []
        self.allowed = 0
        self.files = 0
        self.bytes = 0

    def text(self, rel, data, what='content'):
        self.files += what == 'content'
        self.bytes += len(data) if what == 'content' else 0
        for cls, label, pattern in CLASSES:
            if cls in APP_ONLY and rel.startswith('python/'):
                continue
            for m in pattern.finditer(data):
                context = data[max(0, m.start() - 40):m.end() + 40]
                if allowed(rel, cls, context):
                    self.allowed += 1
                    continue
                shown = context.decode('utf-8', 'replace').replace('\n', '\\n')
                self.hits.append((rel, what, cls, label, shown))
        for cls, number, needle in self.samples:
            count = data.count(needle)
            if count:
                self.hits.append((rel, what, cls, f'sample #{number} ({len(needle)} bytes, {count}x)', None))

    def path(self, rel):
        self.text(rel, rel.encode('utf-8'), 'path')


def scan(app, samples, extra_files=()):
    resources, extra = resources_of(app)
    archive = resources / 'app.asar'
    if not archive.is_file():
        fail(f'no app.asar in {resources}')
    s = Scan(samples)
    for path, data in asar_entries(archive):
        rel = f'app.asar/{path}'
        s.path(rel)
        if data is not None:
            s.text(rel, data)
    for root, whole in ((resources / 'app.asar.unpacked', True), (resources / 'core', True),
                        (resources / 'python', False)):
        if not root.is_dir():
            if root.name != 'app.asar.unpacked':
                fail(f'no {root.name}/ in {resources}')
            continue
        for file in files_under(root):
            rel = file.relative_to(resources).as_posix()
            s.path(rel)
            if file.is_symlink():
                s.text(rel, os.readlink(file).encode('utf-8'), 'link')
                continue
            size = file.stat().st_size
            if not whole and size > PYTHON_TEXT_LIMIT:
                continue
            with open(file, 'rb') as f:
                if not whole and b'\0' in f.read(8192):
                    continue
                f.seek(0)
                s.text(rel, f.read())
    for file in extra:
        if file.is_file():
            s.text(file.name, file.read_bytes())
    for file in map(Path, extra_files):
        if not file.is_file():
            fail(f'no {file}')
        s.path(f'extra/{file.name}')
        s.text(f'extra/{file.name}', file.read_bytes())
    return s


# The user's ChatGPT / Codex (app, CLI, app-server). The Codex Store app's sandbox service runs all the time and holds
# no Codex home open, so it does not count (as in lane pack's Windows checks).
CODEX_APPS = re.compile(r'/(ChatGPT|Codex)\.app/|codex(\.exe)?\b.*\bapp-server\b|^(ChatGPT|Codex)(\.exe)?(\s|$)', I)


def codex_running():
    if sys.platform == 'win32':
        out = subprocess.run(['powershell', '-NoProfile', '-Command',
                              'Get-CimInstance Win32_Process | ForEach-Object { $_.Name + " " + $_.CommandLine }'],
                             capture_output=True, text=True, errors='replace').stdout
    else:
        out = subprocess.run(['ps', '-axo', 'command='], capture_output=True, text=True, errors='replace').stdout
    me = str(Path(__file__).resolve())
    return [line[:120] for line in out.splitlines() if CODEX_APPS.search(line) and me not in line
            and not line.lower().startswith('codex-windows-sandbox-service.exe')]


def census(home):
    out = {}
    for entry in sorted(os.scandir(home), key=lambda e: e.name):
        st = entry.stat(follow_symlinks=False)
        out[entry.name] = (entry.is_dir(follow_symlinks=False), st.st_size, st.st_mtime_ns)
    return out


def git_emails():
    """The e-mail addresses git signs commits with here (user.email, or the one git derives from the account and
    host when none is set), as samples: in memory only."""
    found, here = set(), Path(__file__).resolve().parent
    for args in (['config', '--global', '--get-all', 'user.email'], ['config', '--get-all', 'user.email'],
                 ['var', 'GIT_AUTHOR_IDENT'], ['var', 'GIT_COMMITTER_IDENT']):
        try:
            out = subprocess.run(['git', *args], capture_output=True, text=True, cwd=here).stdout
        except OSError:
            continue
        pairs = re.findall(r'<([^<>@\s]+@[^<>\s]+)>|^(\S+@\S+)$', out, re.M)
        found.update(m.strip() for pair in pairs for m in pair if m)
    return [('user-email', number, value.encode('utf-8')) for number, value in enumerate(sorted(found), 1)]


def codex_samples(home, count):
    home = Path(home)
    running = codex_running()
    if running:
        fail('ChatGPT / Codex / a codex app-server runs; no sample (wait, never stop it): ' + '; '.join(running[:3]))
    before = census(home)
    dbs = sorted(name for name in before if re.fullmatch(r'state_[0-9]+\.sqlite', name))
    if not dbs:
        fail(f'no state_*.sqlite in {home}')
    uri = (home / dbs[-1]).resolve().as_uri() + '?mode=ro&immutable=1'
    con = sqlite3.connect(uri, uri=True)
    try:
        cols = [row[1] for row in con.execute('pragma table_info(threads)')]
        title = next((c for c in ('title', 'name', 'thread_name') if c in cols), None)
        order = next((c for c in ('updated_at', 'created_at') if c in cols), 'rowid')
        if 'id' not in cols or title is None:
            fail(f'{dbs[-1]}: threads has no id / title column')
        rows = con.execute(f'select id, {title} from threads order by {order} desc limit ?', (count,)).fetchall()
    finally:
        con.close()
    after = census(home)
    if after != before or codex_running():
        fail('the Codex home changed or a codex process started during the sample; samples dropped')
    samples, seen = [], set()
    for number, (thread_id, name) in enumerate(rows, 1):
        for cls, value, minimum in (('real-id', thread_id, 16), ('real-title', name, 10)):
            value = (value or '').strip()
            if len(value) >= minimum and value not in seen:
                seen.add(value)
                samples.append((cls, number, value.encode('utf-8')))
    print(f'scan-personal: {len(rows)} threads sampled from {dbs[-1]} (read only; top level unchanged): '
          f'{sum(c == "real-id" for c, _, _ in samples)} ids, {sum(c == "real-title" for c, _, _ in samples)} titles')
    return samples


# One example per keyword class for --control (made-up values; the scanner itself is never packaged).
PLANTED = [b'/Users/someone/x', b'C:\\Users\\someone', b'100.101.102.103', b'192.168.1.5', b'privaterelay',
           b'host.tail0000.ts.net', b'someone@example.org'] + [word.encode('utf-8') for _, word, _ in PERSONAL]


def control(samples):
    """In memory: plant every class and the first sample of each sampled class; return the classes missed."""
    firsts = {}
    for cls, number, needle in samples:
        firsts.setdefault(cls, (cls, number, needle))
    blob = b'\n'.join(PLANTED + [needle for _, _, needle in firsts.values()])
    c = Scan(list(firsts.values()))
    c.text('control/planted.txt', blob)
    caught = {label for _, _, _, label, _ in c.hits} | {cls for _, _, cls, _, _ in c.hits}
    wanted = [label for _, label, _ in CLASSES] + list(firsts)
    missed = [w for w in wanted if w not in caught]
    print(f'scan-personal: control (in memory, control/planted.txt): {len(wanted) - len(missed)}/{len(wanted)} '
          f'classes caught: ' + ', '.join(sorted({f'{cls} [{label}]' if shown is not None else cls
                                                   for _, _, cls, label, shown in c.hits})))
    return missed


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('app')
    parser.add_argument('--codex-home')
    parser.add_argument('--sample', type=int, default=300)
    parser.add_argument('--control', action='store_true')
    parser.add_argument('--extra', action='append', default=[])
    args = parser.parse_args()
    samples = git_emails() + (codex_samples(args.codex_home, args.sample) if args.codex_home else [])
    missed = control(samples) if args.control else []
    if missed:
        print(f'scan-personal: CONTROL FAILED, not caught: {missed}')
    s = scan(args.app, samples, args.extra)
    print(f'scan-personal: {s.files} files, {s.bytes / 1e6:.1f} MB read; {len(s.hits)} hit(s), '
          f'{s.allowed} allowed match(es)')
    for rel, what, cls, label, shown in s.hits[:200]:
        print(f'  HIT {cls} [{label}] {what} {rel}' + (f': …{shown}…' if shown is not None else ''))
    if len(s.hits) > 200:
        print(f'  … {len(s.hits) - 200} more')
    sys.exit(1 if s.hits or missed else 0)


if __name__ == '__main__':
    main()
