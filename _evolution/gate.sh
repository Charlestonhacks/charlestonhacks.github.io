#!/usr/bin/env bash
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1 PROD_REF="${PROD_REF:-HEAD}"
node tests/homepage-events.test.mjs
node --test tests/clubhouse*.test.mjs
python3 -m unittest discover -s tests -p 'test_*.py'
python3 scripts/check_media_manifest.py
python3 scripts/check_local_assets.py --base-ref "$PROD_REF"
python3 tests/clubhouse_mixed_version_preview.py
python3 _evolution/browser.py
python3 _evolution/demo.py
