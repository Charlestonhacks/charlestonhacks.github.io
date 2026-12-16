import json
import subprocess
import unittest
from unittest.mock import patch

import lab
import preflight

EXAMPLE = json.loads((lab.HERE / 'example.json').read_text())
BASE = EXAMPLE['base']


def snapshot(pulls=None, files=None):
    return {
        'branches/main': {'commit': {'sha': BASE}},
        'rules/branches/main': [{'type': 'pull_request',
                                 'parameters': {'required_approving_review_count': 1}}],
        'pulls?state=open&per_page=25': pulls or [],
        'pulls/1/files?per_page=100': files or []
    }.__getitem__


class LabTests(unittest.TestCase):
    def test_no_change(self):
        abstain = lab.parse(json.dumps(dict(base=BASE, decision='abstain')).encode(), BASE)
        with patch.object(lab, 'git') as git:
            self.assertIsNone(lab.rehearse(BASE, abstain))
            git.assert_not_called()

    def test_invalid_input(self):
        for fields in [dict(base='a'*40), dict(path='clubhouse/account.js'),
                       dict(after='a'*161), dict(after='x\n'), dict(category='moderation'),
                       dict(category='identity'), dict(command='git push')]:
            with self.assertRaises(ValueError):
                lab.parse(json.dumps({**EXAMPLE, **fields}).encode(), BASE)
        for raw in [b'{"decision":1,"decision":2}', b' '*2049]:
            with self.assertRaises(ValueError):
                lab.parse(raw, BASE)

    def test_untrusted_html(self):
        # Run the independent reviewer in its own interpreter without changing files.
        result = subprocess.run([lab.sys.executable, '-B', '-c',
            'import review,sys; review.approve("sound",sys.argv[1].encode(),sys.argv[2].encode())',
            EXAMPLE['before'], EXAMPLE['after']+'<script/>'],
            cwd=lab.HERE.parent, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b'outside standing authority', result.stderr)

    def test_active_work(self):
        pulls = [{'number': n} for n in [604, 605]]
        self.assertEqual(len(preflight.blockers(BASE, snapshot(pulls))), 2)

    def test_rename_and_incomplete_results(self):
        prs = [{'number': 1, 'head': {'ref': 'feature'}}]
        rename = dict(filename='elsewhere', previous_filename='clubhouse/index.html')
        self.assertTrue(preflight.blockers(BASE, snapshot(prs, [rename])))
        for pulls, files in [(prs*25, []), (prs, [rename]*100), (prs, [])]:
            with self.assertRaises(ValueError):
                preflight.blockers(BASE, snapshot(pulls, files))

    def test_stale_base_and_missing_review(self):
        def get(path):
            return [] if path == 'rules/branches/main' else snapshot()(path)
        self.assertIn('main moved', preflight.blockers('a'*40, get))
        self.assertIn('independent human approval not enforced', preflight.blockers(BASE, get))

    def test_api_failure(self):
        with self.assertRaises(TimeoutError):
            preflight.blockers(BASE, lambda _: self.fail_closed())

    def fail_closed(self):
        raise TimeoutError()


if __name__ == '__main__':
    unittest.main()
