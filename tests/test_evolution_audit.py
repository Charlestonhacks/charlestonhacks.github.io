"""The daily audit allows the deploy's version stamp to differ from Git, and nothing else."""
import contextlib
import datetime
import importlib.util
import io
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('evolution_audit', ROOT / '_evolution/audit.py')
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
HTML = (ROOT / 'clubhouse/index.html').read_text()
TUESDAY = datetime.date(2027, 1, 5)


class AuditTest(unittest.TestCase):
    def run_audit(self, live):
        with contextlib.redirect_stdout(io.StringIO()):
            audit.audit(HTML, TUESDAY, live)

    def test_same_page_and_stamped_page_pass(self):
        self.run_audit(HTML)
        self.run_audit(re.sub(r'(/clubhouse/[^"?]+\?v=)[0-9a-z]+', r'\g<1>20270105d4631c34abc', HTML))

    def test_any_other_difference_fails(self):
        for live in (HTML.replace('</body>', '<p>changed</p></body>'),
                     HTML.replace('/clubhouse/app.js', '/clubhouse/other.js'),
                     re.sub(r'(app\.js\?v=)[0-9a-z]+', r'\g<1>20270105dmixed', HTML)):
            self.assertNotEqual(live, HTML)
            with self.assertRaises(SystemExit):
                self.run_audit(live)


if __name__ == '__main__':
    unittest.main()
