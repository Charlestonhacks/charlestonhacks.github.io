"""Fail closed if effective main rules or ownership cannot be established."""
import json
import subprocess
from pathlib import Path

OWNER = '@deckerd451'
PATHS = ['/.github/', '/_evolution/', '/tests/', '/scripts/']


def protected(rules, owners, errors):
    types = {r['type'] for r in rules}
    review = [r['parameters'] for r in rules if r['type'] == 'pull_request']
    return (not errors and owners.splitlines() == [p+' '+OWNER for p in PATHS]
            and {'deletion', 'non_fast_forward'} <= types
            and any(r.get('require_code_owner_review') is True
                    and r.get('dismiss_stale_reviews_on_push') is True
                    and r.get('required_approving_review_count', 0) >= 1
                    and r.get('require_last_push_approval') is True for r in review))


def query(endpoint):
    return json.loads(subprocess.check_output(['gh', 'api', 'repos/{owner}/{repo}/'+endpoint]))


if __name__ == '__main__':
    if not protected(query('rules/branches/main'), Path('.github/CODEOWNERS').read_text(),
                     query('codeowners/errors?ref=main')['errors']):
        raise SystemExit('Missing main rules or invalid owner controls. Publication denied.')
