"""Read-only program files, explicit official dependencies, private writable state."""
import os
import sys
from pathlib import Path

SOURCE = Path(__file__).resolve().parent
# S0402-07: Windows runs the same Core. macOS-only parts (Swift capture, Playwright browser, PTY terminal,
# the official macOS CUA) stay off there; see DEFAULT_MODULES and cua_available().
WINDOWS = sys.platform == 'win32'
if WINDOWS:
    DEFAULT_DATA = Path(os.environ.get('APPDATA') or Path.home()/'AppData/Roaming')/'Organic Codex/Core'
    DEFAULT_MODULES = ('adapters.app_server', 'adapters.scheduler.adapter', 'adapters.preview', 'adapters.workspace')
else:
    DEFAULT_DATA = Path.home() / 'Library/Application Support/Organic Codex/Core'
    DEFAULT_MODULES = ('adapters.browser.adapter', 'adapters.app_server', 'adapters.capture',
                       'adapters.scheduler.adapter', 'adapters.preview', 'adapters.workspace')
MAC_RESOURCES = (Path('/Applications/ChatGPT.app/Contents/Resources'), Path('/Applications/Codex.app/Contents/Resources'))
# The per-user package repository: PackageRootFolder of each installed Store package, readable without PowerShell.
STORE_PACKAGES = r'Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages'


def _version(name):
    """'OpenAI.Codex_26.1123.13983.0_x64__2p2nqsd0c76g0' -> (26, 1123, 13983, 0)."""
    try:
        return tuple(int(part) for part in name.split('_')[1].split('.'))
    except (IndexError, ValueError):
        return ()


def store_codex_roots():
    """Install folders of the official Codex Store app (OpenAI.Codex), newest first. Windows only."""
    try:
        import winreg
        roots = []
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, STORE_PACKAGES) as packages:
            index = 0
            while True:
                try:
                    name = winreg.EnumKey(packages, index)
                except OSError:
                    break
                index += 1
                if not name.startswith('OpenAI.Codex_'):
                    continue
                try:
                    with winreg.OpenKey(packages, name) as package:
                        roots.append((_version(name), Path(winreg.QueryValueEx(package, 'PackageRootFolder')[0])))
                except OSError:
                    continue
        return [root for _, root in sorted(roots, reverse=True)]
    except (ImportError, OSError):
        return []


def codex_candidates():
    """(resources, cli) pairs where an official app keeps its codex CLI, in the order the Core tries them.

    macOS: ChatGPT.app, then Codex.app (Contents/Resources/codex-cli/bin/codex). OpenCodex.app is a different client
    and has no codex CLI. Windows: the Codex Store app (<package>/app/resources/codex.exe), then the standalone CLI
    installer's %LOCALAPPDATA%/Programs/OpenAI/Codex/bin/codex.exe. The Store app comes first: it is the official
    app the user signs in with, and its codex is the version that already runs against the user's CODEX_HOME.
    """
    if not WINDOWS:
        return [(root, root/'codex-cli/bin/codex') for root in MAC_RESOURCES]
    found = [(root/'app/resources', root/'app/resources/codex.exe') for root in store_codex_roots()]
    local = Path(os.environ.get('LOCALAPPDATA') or Path.home()/'AppData/Local')/'Programs/OpenAI/Codex'
    found.append((local, local/'bin/codex.exe'))
    return found


def cli_in(resources):
    """The codex CLI inside an explicitly selected Resources folder (any official layout)."""
    names = ('codex-cli/bin/codex.exe', 'codex.exe', 'bin/codex.exe') if WINDOWS else ('codex-cli/bin/codex',)
    return next((resources/name for name in names if (resources/name).is_file()), resources/names[0])


class RuntimePaths:
    def __init__(self):
        self.configure()

    def configure(self, data_dir=None, work_root=None, resources=None, codex_home=None):
        self.data = Path(data_dir or os.environ.get('ORGANIC_CORE_DATA_DIR') or DEFAULT_DATA).expanduser().resolve()
        self.work = Path(work_root or os.environ.get('ORGANIC_CORE_WORK_ROOT') or Path.home()).expanduser().resolve()
        # S0402-06: CODEX_HOME for every official child. The default is ~/.codex (the original behaviour); the
        # WebUI passes its own with --respect-codex-home (from the S0401 patched runtime, now part of the Core).
        self.codex_home = str(codex_home) if codex_home else str(Path.home()/'.codex')
        override = resources or os.environ.get('ORGANIC_CORE_RESOURCES')
        cli = os.environ.get('ORGANIC_CORE_CLI')
        if override:
            self.resources = Path(override).expanduser().resolve()
            self.cli = Path(cli).expanduser().resolve() if cli else cli_in(self.resources)
        else:
            candidates = codex_candidates()
            self.resources, self.cli = next(((r, c) for r, c in candidates if c.is_file()), candidates[0])
            if cli:
                self.cli = Path(cli).expanduser().resolve()
        self.modules = self.resources/'cua_node/lib/node_modules'
        self.node = self.resources/'cua_node/bin/node'
        self.cua = self.modules/'@oai/cua-repl/bin/cua-repl.mjs'
        self.helpers = self.data/'helpers'
        self.logs = self.data/'logs'
        self.screenshots = self.data/'screenshots'
        chromium = os.environ.get('ORGANIC_CORE_CHROMIUM')
        found = [] if WINDOWS else sorted((Path.home()/'Library/Caches/ms-playwright').glob(
            'chromium-*/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'))
        self.chromium = Path(chromium).expanduser() if chromium else (found[-1] if found else None)
        return self

    def cua_available(self):
        """The official macOS CUA REPL (computer use). Off on Windows: its runtime there is a different program."""
        return not WINDOWS and self.node.is_file() and self.cua.is_file()

    def prepare(self):
        if self.data == SOURCE or SOURCE in self.data.parents:
            raise ValueError('Core data directory must be outside the installed source directory')
        for folder in (self.data, self.logs, self.screenshots, self.helpers):
            folder.mkdir(parents=True, exist_ok=True)
        self.data.chmod(0o700)
        if not self.work.is_dir():
            raise ValueError('Core work root does not exist: '+str(self.work))

    def child_environment(self):
        return {'ORGANIC_CORE_DATA_DIR': str(self.data), 'ORGANIC_CORE_WORK_ROOT': str(self.work),
                'ORGANIC_CORE_RESOURCES': str(self.resources), 'ORGANIC_CORE_CLI': str(self.cli),
                'ORGANIC_CORE_CHROMIUM': str(self.chromium) if self.chromium else ''}


paths = RuntimePaths()
