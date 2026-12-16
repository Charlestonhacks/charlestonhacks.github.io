import os
import re
import subprocess
import sys
import time
from pathlib import Path
from audit import get, LIVE, PAGE, RULES, plan
from review import git, inspect, approve, original, require, TARGET


def choose():
    history = git('log', '--format=%s', '--grep=^Clubhouse undo ', '--', TARGET)
    blocked = {line.split()[-1] for line in history.splitlines()}
    ranked = plan(PAGE.read_text(), blocked)
    return ranked[0][1] if ranked else ''


def prepare(key):
    require(key == choose())
    before, after = RULES[key][4:6]
    PAGE.write_text(PAGE.read_text().replace(before, after, 1))
    print(RULES[key][-1])


def verified_release(sha):
    require(re.fullmatch('[a-f0-9]{40}', sha) and git('rev-parse', 'HEAD') == sha)
    key = git('show', '-s', '--format=%s', sha).removeprefix('Clubhouse evolve ')
    require(git('rev-list', '--parents', '-1', sha).count(' ') == 1)
    require(git('diff', '--name-only', sha+'^', sha) == TARGET)
    require(git('diff', '--raw', sha+'^', sha).startswith(':100644 100644 '))
    approve(key, original(sha+'^'), original(sha))
    return key


def commit(subject):
    git('add', '--', TARGET)
    git('-c', 'user.name=Clubhouse', '-c', 'user.email=clubhouse@users.noreply.github.com',
        'commit', '-m', subject, '--', TARGET)
    return git('rev-parse', 'HEAD')


def push(branch, expected):
    # Only fast-forward from the observed parent, or create a fresh draft.
    require(git('ls-remote', 'origin', 'refs/heads/main').split()[0] == expected)
    git('push', 'origin', 'HEAD:refs/heads/'+branch)


def monitor(expected, fetch=get, attempts=16, delay=45):
    for n in range(attempts):
        try:
            if fetch(LIVE).encode() == expected:
                return True
        except (OSError, ValueError):
            pass
        if n+1 < attempts:
            time.sleep(delay)
    return False


def undo(sha, check=monitor):
    key = verified_release(sha)
    PAGE.write_bytes(original(sha+'^'))
    commit('Clubhouse undo '+key)
    push('main', sha)
    require(check(PAGE.read_bytes()))


def publish(mode, key, digest, check=monitor):
    base = git('rev-parse', 'HEAD')
    require(mode in ('draft', 'release'))
    prepare(key)
    inspect(key)
    require(git('hash-object', TARGET) == digest)
    sha = commit('Clubhouse evolve '+key)
    verified_release(sha)
    branch = 'evolution/'+base[:12]+'-'+key
    if mode == 'draft':
        push(branch, base)
        subprocess.run(['gh', 'pr', 'create', '--draft', '--base', 'main', '--head', branch,
                        '--title', 'Clubhouse · '+key, '--body', RULES[key][-1]+' '+os.environ['RUN_URL']], check=True)
        return
    require(check(original(base), attempts=1))
    push('main', base)
    print('Released', sha, flush=True)
    if not check(original(sha)):
        undo(sha, check)
        raise RuntimeError('Pages mismatch, rollback verified')


if __name__ == '__main__':
    action, *args = sys.argv[1:]
    {'choose': lambda: print(choose()), 'prepare': prepare, 'publish': publish, 'undo': undo}[action](*args)
