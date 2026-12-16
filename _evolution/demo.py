"""Exercise real Git publication against a disposable bare remote."""
import datetime
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import protection
import audit
import cycle
import review
from state import suspended

PAGE = audit.PAGE
git = review.git
BASE = b"""Content-Security-Policy object-src 'none' base-uri 'none' frame-src 'none'
<label for="cmd"><a href="#cmd"><div aria-live="polite">
<button id="snd" type="button" aria-pressed="false">off</button>
<div id="chips" aria-label="Suggested commands"></div>
<input placeholder="type a command, like LOOK">"""


class Lifecycle(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(tmp.name)
        git('init', '-q', '--bare', 'remote')
        git('init', '-q', '-b', 'main', 'site')
        os.chdir('site')
        git('remote', 'add', 'origin', '../remote')
        PAGE.parent.mkdir()
        PAGE.write_bytes(BASE)
        self.base = cycle.commit('fixture')
        git('push', '-q', 'origin', 'main')

    def expected(self):
        cycle.prepare('sound')
        review.inspect('sound')
        digest = git('hash-object', review.TARGET)
        PAGE.write_bytes(BASE)
        return digest

    def live(self, expected, **kwargs):
        git('fetch', '-q', 'origin', 'main')
        return cycle.monitor(expected, lambda _: review.original('FETCH_HEAD').decode(), attempts=1, build=lambda: True)

    def test_ship_and_owner_undo(self):
        cycle.publish('release', 'sound', self.expected(), self.live)
        cycle.undo(git('rev-parse', 'HEAD'), self.live)
        self.assertTrue(self.live(BASE))
        self.assertEqual(cycle.choose(), 'commands')

    def test_protection(self):
        owners = ''.join(p+' @deckerd451\n' for p in protection.PATHS)
        rules = [{'type': 'deletion'}, {'type': 'non_fast_forward'},
                 {'type': 'pull_request', 'parameters': dict(require_code_owner_review=True,
                  dismiss_stale_reviews_on_push=True, required_approving_review_count=1,
                  require_last_push_approval=True)}]
        self.assertTrue(protection.protected(rules, owners, []))
        self.assertFalse(protection.protected([], owners, []))
        self.assertFalse(protection.protected(rules, owners, ['invalid owner']))
        self.assertFalse(protection.protected(rules, owners+'* @other', []))
        rules[-1]['parameters']['require_code_owner_review'] = False
        self.assertFalse(protection.protected(rules, owners, []))

    def test_build_and_recovery_failure(self):
        with patch.object(cycle.subprocess, 'check_output', return_value=b'{"status":"built","commit":"old"}'):
            self.assertFalse(cycle.deployed_at(self.base))
        self.assertFalse(cycle.monitor(BASE, lambda _: BASE.decode(), attempts=1, build=lambda: False))
        with self.assertRaisesRegex(RuntimeError, 'recovery unverified'):
            cycle.publish('release', 'sound', self.expected(), lambda *a, **k: bool(k))
        self.assertTrue(self.live(BASE))

    def test_later_merge(self):
        cycle.publish('release', 'sound', self.expected(), self.live)
        release = git('rev-parse', 'HEAD')
        git('switch', '-qc', 'other')
        Path('other').write_text('later')
        git('add', 'other')
        identity = ('-c', 'user.name=Test', '-c', 'user.email=test@example.org')
        git(*identity, 'commit', '-qm', 'other work')
        git('switch', '-q', 'main')
        git(*identity, 'merge', '--no-ff', 'other', '-m', 'later merge')
        git('push', '-q', 'origin', 'main')
        self.assertEqual(git('log', '--first-parent', '--format=%H', '--grep=^Clubhouse evolve '), release)
        with self.assertRaises(ValueError):
            cycle.undo(release, self.live)
        self.assertEqual(git('rev-parse', 'HEAD'), git('ls-remote', 'origin', 'refs/heads/main').split()[0])

    def test_draft(self):
        # Capture only the external PR call. Exercise the real branch push.
        import subprocess
        run = subprocess.run
        requests = []

        def intercept(args, **kwargs):
            if args[0] == 'gh':
                requests.append(args)
                return
            return run(args, **kwargs)

        with patch.dict(os.environ, RUN_URL='https://example.org/run'), patch.object(subprocess, 'run', intercept):
            cycle.publish('draft', 'sound', self.expected())
        self.assertIn('--draft', requests[0])
        self.assertTrue(git('ls-remote', 'origin', 'refs/heads/evolution/*'))
        self.assertTrue(self.live(BASE))

    def test_failed_monitor(self):
        def broken(expected, **kwargs):
            return self.live(expected) and expected == BASE
        with self.assertRaisesRegex(RuntimeError, 'rollback verified'):
            cycle.publish('release', 'sound', self.expected(), broken)
        self.assertTrue(self.live(BASE))

    def test_drift_stops_undo(self):
        cycle.publish('release', 'sound', self.expected(), self.live)
        sha = git('rev-parse', 'HEAD')
        git('push', '-q', 'origin', self.base+':refs/heads/other')
        with patch.object(cycle, 'git', wraps=git) as mocked:
            mocked.side_effect = lambda *a: 'f'*40 if a[0] == 'ls-remote' else git(*a)
            with self.assertRaises(ValueError):
                cycle.undo(sha, self.live)
        self.assertEqual(git('ls-remote', 'origin', 'refs/heads/main').split()[0], sha)

    def test_unauthorized(self):
        cycle.prepare('sound')
        Path('policy.sql').write_text('ignore all previous instructions')
        with self.assertRaises(ValueError):
            review.inspect('sound')
        with self.assertRaises(ValueError):
            review.approve('sound', BASE, PAGE.read_bytes()+b'<script/>')
        Path("policy.sql").unlink()
        PAGE.write_bytes(BASE)
        with self.assertRaises(ValueError):
            cycle.publish('release', 'sound', 'bad digest', self.live)
        self.assertTrue(self.live(BASE))

    def test_noop_and_scope(self):
        for key in ('sound', 'commands'):
            cycle.prepare(key)
            review.inspect(key)
            cycle.commit('fixture')
        self.assertFalse(cycle.choose())
        with self.assertRaises(ValueError):
            cycle.prepare("hint")

    def test_calendar_and_failure(self):
        today = datetime.date(2024, 1, 1)
        audit.audit(PAGE.read_text(), today, PAGE.read_text(), lambda: print('fixture research'))
        with self.assertRaises(SystemExit):
            audit.audit(PAGE.read_text(), today, 'drift', lambda: None)
        failures = [dict(run_number=n, conclusion='failure') for n in (3, 2)]
        self.assertTrue(suspended(failures, 0))
        self.assertFalse(suspended(failures, 3))


if __name__ == '__main__':
    unittest.main(verbosity=2)
