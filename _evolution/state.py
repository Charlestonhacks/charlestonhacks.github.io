"""Fail closed using the Actions run ledger. A newer owner reset starts a new epoch."""
import json
import os
import subprocess


def suspended(runs, reset):
    recent = [r for r in runs if r['run_number'] > reset and r['conclusion'] != 'skipped']
    return len(recent) >= 2 and all(r['conclusion'] != 'success' for r in recent[:2])


if __name__ == '__main__':
    rows = json.loads(subprocess.check_output([
        'gh', 'api', 'repos/{owner}/{repo}/actions/workflows/clubhouse-evolution.yml/runs?branch=main&status=completed&per_page=100'
    ]))['workflow_runs']
    reset = int(os.getenv('RESET') or 0)
    if reset >= int(os.environ['GITHUB_RUN_NUMBER']) or suspended(rows, reset):
        raise SystemExit('Suspended. Inspect last failures before resetting.')
