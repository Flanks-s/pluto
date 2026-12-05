"""Concrete workspace Git actions and owned interactive terminals."""
import sys
from .git import GitWorkspace


async def register(core):
    git=GitWorkspace()
    routes=[
        ('GET','/workspace/git/status',git.status),('POST','/workspace/git/status',git.status),
        ('POST','/workspace/git/diff',git.diff),('POST','/workspace/git/commit',git.commit),
        ('POST','/workspace/git/revert',git.revert),
    ]
    # S0402-07: the owned terminals use a POSIX PTY (pty, fcntl, pwd). Windows registers Git only; /capabilities
    # then reports the terminal as unavailable.
    terminals=None
    if sys.platform!='win32':
        from .terminal import Terminals
        terminals=Terminals(core)
        routes+=[
            ('POST','/terminal/open',terminals.open),
            ('GET','/terminal/sessions',terminals.list),('POST','/terminal/write',terminals.write),
            ('POST','/terminal/resize',terminals.resize),('POST','/terminal/close',terminals.close_one),
            ('GET','/terminal/output',terminals.catchup),
        ]
    for verb,path,handler in routes:core.register_route(verb,path,handler)
    # HTTP-only ownership callback; no invented model tools are advertised.
    core.register_adapter('organic_workspace','Workspace terminal lifecycle',[],None,close=terminals.close if terminals else None)
