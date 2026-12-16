"""Independent acceptance specification. No generator or research imports."""
from pathlib import Path
import subprocess

TARGET = 'clubhouse/index.html'
APPROVED = {
    'sound': ('<button id="snd" type="button" aria-pressed="false">off</button>', ' aria-label="Sound"'),
    'commands': ('<div id="chips" aria-label="Suggested commands"></div>', ' role="group"'),
    'hint': ('placeholder="type a command, like LOOK"', 'placeholder="Try LOOK or HELP"')
}


def git(*args):
    return subprocess.check_output(['git', *args]).decode().strip()


def require(condition):
    if not condition:
        raise ValueError('outside standing authority')


def original(ref):
    return subprocess.check_output(['git', 'show', ref+':'+TARGET])


def approve(key, base, candidate):
    token, delta = APPROVED[key]
    replacement = delta if key == 'hint' else token.replace('" ', '"'+delta+' ', 1)
    require(base.count(token.encode()) == 1)
    require(candidate == base.replace(token.encode(), replacement.encode()))
    require(len(candidate) < 50000 and candidate != base)


def inspect(key):
    require(git('status', '--porcelain', '--untracked-files=all') == 'M '+TARGET)
    require(git('diff', 'HEAD', '--raw').startswith(':100644 100644 '))
    approve(key, original('HEAD'), Path(TARGET).read_bytes())


if __name__ == '__main__':
    import sys
    inspect(sys.argv[1])
