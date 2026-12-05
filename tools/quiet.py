#!/usr/bin/env python3
"""The quiet-machine guard (sprint 261202, OC Main 12-02 20:3x): while someone measures in the real window, nobody
else starts an Electron app, a vite build or dev server, or a headless browser on this machine.

The QUIET file (OC_QUIET_FILE, default ~/.pluto-dev/QUIET) holds `owner=<worktree root>`.
A tool whose own worktree root is the owner goes on (the measurement itself); everyone else waits until the file is
gone: a check every 5 s, at most 30 min, then exit 3. A file without an owner line counts as someone else's.

usage:
  python3 tools/quiet.py wait       [--root R] [--what TEXT] [--timeout S] [--every S]  0 = quiet (or ours), 3 = timeout
  python3 tools/quiet.py hold       [--root R] --note TEXT [--timeout S]                 waits for others, writes ours
  python3 tools/quiet.py release    [--root R]                                          removes the file only if ours
  python3 tools/quiet.py wait-clear [--root R] [--timeout S=300] [--every S=1]         0 = clear, 3 = timeout, 2 = error
  python3 tools/quiet.py status
From Python: `import quiet; quiet.wait_or_exit(ROOT, "oc.py launch")`. From Node and vite: run this file (`wait`).
Between steps, the Node step runner (tools/steps.mjs) reads the file itself through tools/quiet.mjs.
OC_QUIET_TIMEOUT (seconds) overrides the 30 min, for tests.

wait-clear (S0201-15, OC Main 12-03 after the 11:13-11:17 overlap): a hold stops tools at their start, not runs already
going. After taking the hold, a measurement waits until no WebUI app started from another checkout is running
(offscreen ones included; the main tree counts as another checkout). An app is an Electron main process whose app path
(the first argument, after Playwright's own --inspect=0 --remote-debugging-port=0; relative ones against the process's
working directory) lies in a checkout whose package.json is named organic-codex-webui. Processes are told apart by PID
and start time (`ps -o lstart`), so a reused PID is never taken for the process that had it before. OC_QUIET_SCOPE (a
directory, for tests) counts only apps whose checkout lies under it.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT = Path.home() / ".pluto-dev" / "QUIET"


def path():
    return Path(os.environ.get("OC_QUIET_FILE") or DEFAULT)


def read():
    """None when there is no QUIET file, else {'owner': str | None, 'text': str}."""
    try:
        text = path().read_text(encoding="utf-8", errors="replace")
    except FileNotFoundError:
        return None
    owner = next((line[6:].strip() for line in text.splitlines() if line.startswith("owner=")), None)
    return {"owner": owner, "text": text}


def foreign(root=ROOT):
    q = read()
    return q is not None and q["owner"] != str(Path(root).resolve())


def wait(root=ROOT, what="this tool", timeout=1800.0, every=5.0, out=sys.stderr):
    """True once there is no foreign QUIET file; False after `timeout` seconds."""
    if not foreign(root):
        return True
    q = read() or {"text": ""}
    first = q["text"].strip().splitlines()[:3]
    print(f"[quiet] {what}: the machine is held quiet ({path()}): {' | '.join(first)}; waiting (every {every:g} s, "
          f"at most {timeout / 60:g} min)", file=out, flush=True)
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        time.sleep(every)
        if not foreign(root):
            print(f"[quiet] {what}: quiet released, going on", file=out, flush=True)
            return True
    print(f"[quiet] {what}: still held after {timeout / 60:g} min; not starting", file=out, flush=True)
    return False


def wait_or_exit(root=ROOT, what="this tool", timeout=None, every=5.0):
    timeout = float(os.environ.get("OC_QUIET_TIMEOUT") or 1800.0) if timeout is None else timeout
    if not wait(root, what, timeout, every):
        sys.exit(3)


def hold(root=ROOT, note="", timeout=1800.0, every=5.0):
    if not wait(root, "hold", timeout, every):
        return False
    p = path()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(f"Quiet machine: a real-window measurement is running. {note}\n"
                 f"While this file exists, other worktrees' tools wait (tools/quiet.py); read and write code only.\n"
                 f"owner={Path(root).resolve()}\nsince={datetime.now().strftime('%H:%M:%S')}\n", encoding="utf-8")
    return True


def release(root=ROOT):
    q = read()
    if q is not None and q["owner"] == str(Path(root).resolve()):
        path().unlink(missing_ok=True)
        return True
    return False


ELECTRON_SUFFIX = "/Electron.app/Contents/MacOS/Electron"
WEBUI_NAME = "organic-codex-webui"
# Playwright's _electron.launch puts these before the caller's arguments; the app path comes after them.
PLAYWRIGHT_ARGS = re.compile(r"^(?:(?:--inspect=0|--remote-debugging-port=0|--no-sandbox)\s+|-r\s+.*?/loader\.js\s+)*")
PS_ROW = re.compile(r"^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.*)$")
PS_ENV = {**os.environ, "LC_ALL": "C"}  # lstart in one fixed form


def ps_rows(*args, check=True):
    """[(pid, lstart, last column)] from /bin/ps; lstart with single spaces (it pads the day of the month)."""
    r = subprocess.run(["/bin/ps", *args], capture_output=True, text=True, env=PS_ENV)
    if check and (r.returncode or not r.stdout.strip()):
        raise RuntimeError(f"ps failed ({r.returncode}): {r.stderr.strip()}")  # an empty list must never read as clear
    return [(int(m[1]), " ".join(m[2].split()), m[3]) for m in map(PS_ROW.match, r.stdout.splitlines()) if m]


def ps_names(keys):
    """{(pid, lstart): executable name} for these processes; one whose PID now has another start time is left out."""
    if not keys:
        return {}
    rows = ps_rows("-ww", "-p", ",".join(str(pid) for pid, _ in keys), "-o", "pid=,lstart=,ucomm=", check=False)
    return {(pid, lstart): name.strip() for pid, lstart, name in rows if (pid, lstart) in keys}


def ps_cwd(pid):
    out = subprocess.run(["/usr/sbin/lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"], capture_output=True, text=True)
    return next((line[1:] for line in out.stdout.splitlines() if line.startswith("n")), None)


def webui_root(app):
    """The WebUI checkout an app path lies in (the nearest folder up whose package.json is ours), or None."""
    p = Path(app)
    for d in (p, *p.parents):
        try:
            if json.loads((d / "package.json").read_text(encoding="utf-8")).get("name") == WEBUI_NAME:
                return str(d.resolve())
        except (OSError, ValueError, AttributeError):
            continue
    return None


def classify(pid, command, name, cwd=ps_cwd):
    """A WebUI app's main process as {'root', 'app', 'offscreen'} (root None: a WebUI app from a checkout we cannot
    name), or None for anything else: other Electron apps, Electron helpers, shells whose arguments name the path."""
    head, sep, rest = command.partition(ELECTRON_SUFFIX)
    if not sep or rest[:1] not in ("", " "):
        return None
    if name != "Electron" and not os.path.isfile(head + ELECTRON_SUFFIX):
        return None  # a shell or a tool with the binary's path in its arguments (the binary itself is named Electron)
    rest = rest[1:]
    if "--type=" in rest:
        return None  # a renderer, GPU or utility process: it goes with its app
    m = re.match(r"(?!-)(.+?)(?=\s+--|$)", PLAYWRIGHT_ARGS.sub("", rest, count=1))
    app = m[1] if m else None
    if app and not os.path.isabs(app):
        base = cwd(pid)
        app = os.path.join(base, app) if base else None
    root = webui_root(app) if app else None
    if root is None and WEBUI_NAME not in command:
        return None
    return {"root": root, "app": app, "offscreen": "--offscreen" in rest}


def scan(rows, own, cache, names=ps_names, cwd=ps_cwd, scope=None):
    """Foreign WebUI apps among `rows` [(pid, lstart, command)]: not from the checkout `own` (resolved), and under
    `scope` when given. Each process is classified once, keyed by PID, start time and command line (`cache`): a PID the
    system gave to a new process is a new key, never the old process's verdict (nor is a process after an exec)."""
    rows = [row for row in rows if ELECTRON_SUFFIX in row[2]]
    known = names([(pid, lstart) for pid, lstart, command in rows if (pid, lstart, command) not in cache])
    apps = []
    for pid, lstart, command in rows:
        key = (pid, lstart, command)
        if key not in cache:
            if (pid, lstart) not in known:
                continue  # gone, or its PID reused, between the two ps calls: judged on the next round
            cache[key] = classify(pid, command, known[(pid, lstart)], cwd)
        app = cache[key]
        if app is None or app["root"] == own:
            continue
        if scope and not (app["root"] or "").startswith(scope.rstrip("/") + "/"):
            continue
        apps.append({"pid": pid, "lstart": lstart, **app})
    return apps


def describe(app):
    main = str(Path(os.environ["OC_QUIET_MAIN"]).resolve()) if os.environ.get("OC_QUIET_MAIN") else ""
    where = app["root"] or f"a checkout not named (app path {app['app'] or '?'})"
    return (f"PID {app['pid']} (started {app['lstart']}) from {where}"
            + (" [the main tree: the user's own checkout]" if app["root"] == main else "")
            + (", offscreen" if app["offscreen"] else ""))


def foreign_apps(root=ROOT, cache=None):
    scope = os.environ.get("OC_QUIET_SCOPE")
    return scan(ps_rows("-axww", "-o", "pid=,lstart=,command="), str(Path(root).resolve()),
                {} if cache is None else cache, scope=str(Path(scope).resolve()) if scope else None)


def wait_clear(root=ROOT, timeout=300.0, every=1.0, out=sys.stderr):
    """True once no WebUI app from another checkout is running; False after `timeout` seconds (it lists them)."""
    say = lambda text: print(f"[quiet] wait-clear: {text}", file=out, flush=True)  # noqa: E731
    cache, seen = {}, {}
    t0 = time.monotonic()
    while True:
        now = {(a["pid"], a["lstart"]): a for a in foreign_apps(root, cache)}
        for key in seen.keys() - now.keys():
            say(f"gone: {describe(seen[key])}")
        for key in now.keys() - seen.keys():
            say(f"waiting for {describe(now[key])}")
        seen = now
        waited = time.monotonic() - t0
        if not now:
            say("no WebUI app from another checkout is running"
                + (f" (waited {waited:.0f} s)" if waited >= 0.5 else ""))
            return True
        if waited >= timeout:
            span = f"{timeout / 60:g} min" if timeout >= 60 else f"{timeout:g} s"
            say(f"still running after {span}, not clear: "
                + "; ".join(describe(a) for a in now.values()))
            return False
        time.sleep(every)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("cmd", choices=["wait", "hold", "release", "status", "wait-clear"])
    ap.add_argument("--root", default=str(ROOT))
    ap.add_argument("--what", default="this tool")
    ap.add_argument("--note", default="")
    ap.add_argument("--timeout", type=float, help="seconds (wait-clear: 300; else OC_QUIET_TIMEOUT or 1800)")
    ap.add_argument("--every", type=float, help="seconds between checks (wait-clear: 1; else 5)")
    a = ap.parse_args()
    if a.cmd == "wait-clear":
        if sys.platform != "darwin":
            print("[quiet] wait-clear reads macOS process lists only", file=sys.stderr)
            return 2
        try:
            return 0 if wait_clear(a.root, a.timeout or 300.0, a.every or 1.0) else 3
        except (RuntimeError, OSError) as err:
            print(f"[quiet] wait-clear: cannot list processes ({err}); not clear", file=sys.stderr)
            return 2
    a.timeout = a.timeout if a.timeout is not None else float(os.environ.get("OC_QUIET_TIMEOUT") or 1800.0)
    a.every = a.every or 5.0
    if a.cmd == "wait":
        return 0 if wait(a.root, a.what, a.timeout, a.every) else 3
    if a.cmd == "hold":
        return 0 if hold(a.root, a.note, a.timeout, a.every) else 3
    if a.cmd == "release":
        return 0 if release(a.root) else 1
    q = read()
    print("quiet: none" if q is None else f"quiet: held by {q['owner'] or '(no owner line)'}\n{q['text']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
