"""Read-only, bounded conflict and human-approval check. Never grants authority."""
import json
import re
import subprocess
import sys

REPO = 'repos/Charlestonhacks/charlestonhacks.github.io/'


def query(path):
    return json.loads(subprocess.check_output(['gh', 'api', REPO + path], timeout=15))


def blockers(base, get=query):
    if not re.fullmatch('[0-9a-f]{40}', base):
        raise ValueError('Invalid base')
    reasons = []
    if get('branches/main')['commit']['sha'] != base:
        reasons.append('main moved')
    rules = get('rules/branches/main')
    if not any(r['type'] == 'pull_request' and
               r['parameters']['required_approving_review_count'] >= 1 for r in rules):
        reasons.append('independent human approval not enforced')
    pulls = get('pulls?state=open&per_page=25')
    if not isinstance(pulls, list) or len(pulls) >= 25:
        raise ValueError('PR inventory incomplete or over budget')
    for pr in pulls:
        number = int(pr['number'])
        if number in (604, 605) or pr['head']['ref'].startswith(('stage3/', 'evolution/')):
            reasons.append(f'active work #{number}')
            continue
        files = get(f'pulls/{number}/files?per_page=100')
        if not isinstance(files, list) or not 0 < len(files) < 100:
            raise ValueError('Cannot exclude overlap')
        if any(path.startswith('clubhouse/') for f in files
               for path in (f['filename'], f.get('previous_filename', ''))):
            reasons.append(f'Clubhouse overlap #{number}')
    if get('branches/main')['commit']['sha'] != base:
        reasons.append('main changed during check')
    return reasons


if __name__ == '__main__':
    reasons = blockers(sys.argv[1])
    for reason in reasons:
        print('HOLD', reason)
    # Even a clean snapshot is insufficient without the existing stricter
    # protection.py, fresh CI, explicit owner authorization and human review.
    print('Offline only. No authorized unattended provider or publisher.')
    sys.exit(2)
