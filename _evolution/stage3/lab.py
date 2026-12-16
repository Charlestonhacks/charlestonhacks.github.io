"""Trusted-host rehearsal only. No OS sandbox. No model invocation, remote writes or GitHub credentials."""
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TARGET = Path('clubhouse/index.html')
BRANCH = 'stage3/accessibility-sound'


def require(condition):
    if not condition:
        raise ValueError('Rejected proposal or unexpected repository state')


def unique(items):
    obj = dict(items)
    require(len(obj) == len(items))
    return obj


def parse(raw, base):
    require(len(raw) <= 2048 and re.fullmatch('[a-f0-9]{40}', base))
    obj = json.loads(raw, object_pairs_hook=unique)
    if obj == {'base': base, 'decision': 'abstain'}:
        return None
    require(type(obj) is dict and set(obj) == {'decision', 'category', 'before', 'after', 'base'})
    require(obj['base'] == base and obj['decision'] == 'propose' and obj['category'] == 'accessibility')
    for key in ['before', 'after']:
        value = obj[key]
        require(type(value) is str and 0 < len(value) <= 160 and value.isascii() and value.isprintable())
    return obj


def run(*args, capture=False, allowed=(0,), seconds=60):
    # Subprocesses only receive the test toolchain, never the host environment.
    with subprocess.Popen(args, stdout=subprocess.PIPE if capture else None,
                          text=True, start_new_session=True) as proc:
        try:
            output, _ = proc.communicate(timeout=seconds)
        except BaseException:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
            raise
        if proc.returncode not in allowed:
            raise RuntimeError(f'{args[0]} failed ({proc.returncode})')
        return output.strip() if capture else proc.returncode


def git(*args):
    return run('git', *args, capture=True, seconds=120)


def review():
    # Fresh process uses the baseline's independent whole-tree/byte checks.
    run(sys.executable, '-B', '_evolution/review.py', 'sound')


def rehearse(base, proposal):
    if proposal is None:
        print('No change requested')
        return
    git('init', '-q', '-b', BRANCH, 'site')
    os.chdir('site')
    git('fetch', '--no-tags', '--depth=1', str(ROOT), base)
    git('checkout', '-q', '-B', BRANCH, 'FETCH_HEAD')
    require(git('rev-parse', 'HEAD') == base and not git('remote'))
    probe = [sys.executable, '-B', str(HERE / 'probe.py')]
    if run(*probe, allowed=(0, 10)) == 0:
        print('No change. Barrier absent.')
        return
    require(not TARGET.is_symlink() and TARGET.is_file())
    source = TARGET.read_bytes()
    old = proposal['before'].encode()
    require(source.count(old) == 1)
    TARGET.write_bytes(source.replace(old, proposal['after'].encode()))
    review()
    digest = git('hash-object', str(TARGET))
    run(*probe)
    run('bash', '_evolution/gate.sh', seconds=900)
    review()
    require(git('hash-object', str(TARGET)) == digest)
    git('add', '--', str(TARGET))
    git('-c', 'user.name=Local rehearsal', '-c', 'user.email=lab@example.invalid',
        'commit', '-qm', 'Experimental sound naming fixture (hold)')
    require(git('diff', '--name-only', base, 'HEAD') == str(TARGET))
    require(git('rev-parse', 'HEAD:'+str(TARGET)) == digest)
    patch = git('diff', '--binary', base, 'HEAD')+'\n'
    require(len(patch) < 8192)
    git('revert', '--no-commit', 'HEAD')
    require(git('write-tree') == git('rev-parse', base+'^{tree}'))
    return patch, digest


def main():
    # Only the trusted operator chooses the input file and new output directory.
    base, source, out = sys.argv[1:]
    with open(source, 'rb') as stream:
        proposal = parse(stream.read(2049), base)
    destination = Path(out).resolve()
    with tempfile.TemporaryDirectory() as tmp:
        env = {k: os.environ[k] for k in ('PATH', 'PLAYWRIGHT_BROWSERS_PATH') if k in os.environ}
        os.environ.clear()
        os.environ.update(env, HOME=tmp, GIT_CONFIG_NOSYSTEM='1', GIT_TERMINAL_PROMPT='0',
                          PYTHONDONTWRITEBYTECODE='1', LANG='C.UTF-8')
        os.chdir(ROOT)
        require(git('rev-parse', 'refs/remotes/origin/main') == base)
        os.chdir(tmp)
        result = rehearse(base, proposal)
        os.chdir(ROOT)
        if result:
            patch, digest = result
            packet = {'draft': True, 'base': 'main', 'head': BRANCH,
                      'title': 'Experimental sound naming fixture (hold)',
                      'body': (HERE / 'sound.md').read_text()+f'\nTested base {base}, HTML blob {digest}.\n'}
            destination.mkdir(mode=0o700)
            (destination/'candidate.patch').write_text(patch)
            (destination/'draft.json').write_text(json.dumps(packet, indent=2))
            print('Local preview only', base, digest)


if __name__ == '__main__':
    main()
