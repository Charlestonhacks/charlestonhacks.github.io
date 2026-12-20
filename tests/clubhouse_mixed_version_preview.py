#!/usr/bin/env python3
"""Mixed-version deployments, in Chromium with its real HTTP cache.

A test server behaves like GitHub Pages behind its CDN: the CDN caches each full URL (query included),
the origin ignores the query, and a deploy purges CDN entries one by one, not all at once. Releases:
  PROD   the Clubhouse as deployed before this change (unversioned module imports)
  NEW    this tree (every import carries ?v=<version>)
  NEW2   NEW plus a synthetic next release whose app.js needs a new export from engine.js, with the
         version bumped by scripts/clubhouse-version.mjs
  OLD/OLD2  the same two releases with module versions stripped (the old scheme), as a control
Checks: the old scheme reproduces the blank page (new app.js + cached old engine.js); with one version
across the chain an upgrade never mixes modules; upgrading from PROD works; an open page keeps working
through a deploy; a cached old page stays consistently old.

Run: python3 tests/clubhouse_mixed_version_preview.py   (needs git, node and Playwright)
"""
import http.server
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from datetime import datetime, timedelta
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
FAILS = []


def check(ok, label):
    print(('PASS ' if ok else 'FAIL ') + label)
    if not ok:
        FAILS.append(label)


def assert_location(page, status, map_label):
    """The status, visible marker and accessible map agree on exactly one current room."""
    assert page.locator('#stRoom').inner_text().split('·', 1)[0].strip() == status
    # On phones the map is intentionally hidden until the visitor opens Panel.
    # Exercise that actual interaction rather than reading hidden rendered text.
    panel = page.locator('#panelBtn')
    opened = panel.is_visible() and panel.get_attribute('aria-expanded') == 'false'
    if opened:
        panel.click()
    page.locator('#map').wait_for(state='visible')
    current = page.locator('#map .rm.here')
    assert current.count() == 1, 'Map must highlight exactly one room'
    assert current.get_attribute('aria-label').startswith(map_label + ',')
    assert 'you are here' in current.get_attribute('aria-label')
    assert page.locator('#map [aria-label*="you are here"]').count() == 1
    assert page.locator('#map .me').count() == 1, 'Map must have exactly one player marker'
    marker = current.locator('.me')
    assert marker.count() == 1 and marker.text_content() == '@', 'Player marker must be in the current room'
    assert marker.is_visible(), 'Player marker must be visible with the map open'
    assert current.evaluate('(el) => getComputedStyle(el).opacity') == '1'
    if opened:
        page.keyboard.press('Escape')
        page.locator('#map').wait_for(state='hidden')


def tree(dst, src_root=ROOT, ref=None):
    """Copies the site parts the Clubhouse needs (from the working tree, or from a git ref)."""
    dst.mkdir(parents=True)
    if ref:
        out = subprocess.run(['git', '-C', str(ROOT), 'archive', ref, 'clubhouse', 'assets/js', 'scripts'], capture_output=True, check=False)
        if out.returncode:
            out = subprocess.run(['git', '-C', str(ROOT), 'archive', ref, 'clubhouse', 'assets/js'], capture_output=True, check=True)
        subprocess.run(['tar', '-x', '-C', str(dst)], input=out.stdout, check=True)
    else:
        for part in ['clubhouse', 'assets/js', 'scripts']:
            shutil.copytree(src_root / part, dst / part)
    return dst


def next_release(d, version):
    """A next release whose app.js imports something new from engine.js, version bumped."""
    eng = d / 'clubhouse/engine.js'
    eng.write_text(eng.read_text() + "\nexport const RELEASE_PROBE = 'next';\n")
    app = d / 'clubhouse/app.js'
    src = app.read_text()
    src = re.sub(r"import \{ createGame, ", "import { RELEASE_PROBE, createGame, ", src, count=1)
    app.write_text(src + "\nwindow.__probe = RELEASE_PROBE;\n")
    if version:
        subprocess.run(['node', str(d / 'scripts/clubhouse-version.mjs'), version], check=True, capture_output=True)


def strip_versions(d, app_version):
    """The old scheme: module imports unversioned; only index.html's app.js carries a version."""
    for f in (d / 'clubhouse').rglob('*.js'):
        if 'vendor' in f.parts:
            continue
        s = f.read_text()
        f.write_text(re.sub(r"((?:from\s+|import\s*\(\s*)['\"](?:\.{1,2}/|/clubhouse/|/assets/js/)[^'\"?]+\.js)\?v=[0-9a-z]+", r"\1", s))
    idx = d / 'clubhouse/index.html'
    idx.write_text(re.sub(r'app\.js\?v=[0-9a-z]+', f'app.js?v={app_version}', idx.read_text()))


class Pages(http.server.BaseHTTPRequestHandler):
    """Origin + CDN, like GitHub Pages behind its CDN: the CDN caches each full URL (query included)
    with the bytes of whichever release was live when it was first requested; a deploy purges
    entries, but not all at once. The origin ignores the query string."""
    origin = None
    cdn = {}
    seen = []

    def do_GET(self):
        Pages.seen.append(self.path)
        key = self.path
        if key not in Pages.cdn:
            p = self.path.split('?', 1)[0].split('#', 1)[0]
            if p.endswith('/'):
                p += 'index.html'
            f = Path(Pages.origin) / p.lstrip('/')
            if not f.is_file():
                self.send_response(404); self.end_headers(); return
            ctype = 'text/html' if f.suffix == '.html' else 'text/javascript' if f.suffix == '.js' else 'text/css' if f.suffix == '.css' else 'application/octet-stream'
            Pages.cdn[key] = (f.read_bytes(), ctype)
        body, ctype = Pages.cdn[key]
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'max-age=600')
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


def deploy(root, purge='all'):
    """Switches the origin; purge='all' empties the CDN, 'partial' purges only the page and app.js
    (the moment a deploy has reached some edge entries but not others)."""
    Pages.origin = str(root)
    if purge == 'all':
        Pages.cdn.clear()
    elif purge == 'partial':
        for k in list(Pages.cdn):
            if k in ('/clubhouse/', '/clubhouse/index.html') or k.startswith('/clubhouse/app.js'):
                del Pages.cdn[k]


def main():
    work = Path(tempfile.mkdtemp(prefix='chmix-'))
    V = re.search(r'app\.js\?v=([0-9a-z]+)', (ROOT / 'clubhouse/index.html').read_text()).group(1)
    V2 = (datetime.strptime(V[:8], '%Y%m%d') + timedelta(days=1)).strftime('%Y%m%d') + 'a' if V[8] == 'z' else V[:8] + chr(ord(V[8]) + 1)
    PROD = tree(work / 'prod', ref=os.environ.get('PROD_REF', 'origin/main'))
    NEW = tree(work / 'new')
    NEW2 = tree(work / 'new2'); next_release(NEW2, V2)
    OLD = tree(work / 'old'); strip_versions(OLD, V)
    OLD2 = tree(work / 'old2'); next_release(OLD2, None); strip_versions(OLD2, V2)
    deploy(NEW)
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 3311), Pages)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = 'http://127.0.0.1:3311/clubhouse/'

    with sync_playwright() as p:
        b = p.chromium.launch()

        def visit(label):
            """A visitor with an empty browser cache (new, or their 10 minutes are up)."""
            ctx = b.new_context(); page = ctx.new_page(); errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            Pages.seen.clear()
            page.goto(base); page.wait_for_timeout(1200)
            return ctx, page, errors

        # Actual Chromium captures of the current main experience versus this PR.
        # These are guest-flow captures against the same local Pages/CDN simulation used below.
        captures = ROOT / 'artifacts' / 'clubhouse-progressive-discovery'
        captures.mkdir(parents=True, exist_ok=True)

        def capture_discovery(root, label, width, height, mobile=False):
            deploy(root)
            ctx = b.new_context(
                viewport={'width': width, 'height': height},
                device_scale_factor=2 if mobile else 1,
                is_mobile=mobile,
                has_touch=mobile,
            )
            page = ctx.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            if label == 'after':
                # A future calendar event and an older event absent from the calendar.
                upcoming_id = '1b36eeb2-2d37-4d0e-b357-bdb7d0752144'
                recent_id = '5b36eeb2-2d37-4d0e-b357-bdb7d0752144'
                event = {'title': 'CharlestonHacks: Synthetic Community Coffee', 'startDate': (datetime.utcnow() + timedelta(days=2)).isoformat() + 'Z', 'nearifyJoinUrl': 'https://nearify.org/join/?event=' + upcoming_id}
                archived = {'id': recent_id, 'name': 'Synthetic Show & Tell', 'slug': 'show-tell', 'starts_at': (datetime.utcnow() - timedelta(days=45)).isoformat() + 'Z', 'ends_at': None, 'description': 'CharlestonHacks is bringing builders together.'}
                page.route(re.compile(r'^https://charlestonhacks-events\.dmhamilton1\.workers\.dev(?:/.*)?$'), lambda route: route.fulfill(json={'events': [event]}, headers={'Access-Control-Allow-Origin': '*'}))
                def archive_lookup(route):
                    headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, accept', 'Access-Control-Allow-Methods': 'GET, OPTIONS'}
                    if route.request.method == 'OPTIONS':
                        route.fulfill(status=204, headers=headers)
                        return
                    assert route.request.method == 'GET'
                    assert parse_qs(urlparse(route.request.url).query)['id'] == ['eq.' + recent_id]
                    route.fulfill(json=[archived], headers=headers)
                page.route(re.compile(r'^https://unndeygygkgodmmdnlup\.supabase\.co/rest/v1/events\?'), archive_lookup)
            page.goto(base + ('#event=' + recent_id if label == 'after' else '')); page.wait_for_timeout(1200)
            if label == 'after':
                briefing = page.locator('#out .host-briefing')
                briefing.wait_for()
                briefing.get_by_text('Synthetic Community Coffee', exact=False).wait_for(timeout=10000)
                assert briefing.count() == 1, 'The welcome briefing should not be repeated as feeds load'
                conversation = page.locator('#out .event-conversation', has_text='After Synthetic Show & Tell')
                conversation.wait_for(timeout=10000)
                assert conversation.get_by_text('Reconnect in Nearify', exact=False).get_attribute('href') == 'https://nearify.org/events/event.html?id=' + recent_id + '&web=1'
                assert page.locator('#nextEvent').get_by_text('Prepare in Nearify', exact=False).get_attribute('href') == 'https://nearify.org/events/event.html?id=' + upcoming_id + '&web=1'
                briefing.locator('button').click()
                page.locator('#deskGuide').wait_for()
                assert 'Synthetic Community Coffee' in page.locator('#hostNextEventText').text_content()
                page.screenshot(path=str(captures / f'after-{"mobile" if mobile else "desktop"}-host-guide.png'), full_page=True)
                page.locator('#deskClose').click()
                # The dialog's close event restores focus asynchronously. Wait for
                # that cleanup before typing a name, so Enter cannot reopen HOST.
                page.locator('#desk').wait_for(state='hidden')
                page.locator('body.desk-open').wait_for(state='detached')
            for command in ['Sam', 'SKIP']:
                page.fill('#cmd', command)
                page.press('#cmd', 'Enter')
                page.wait_for_timeout(250)
            page.screenshot(path=str(captures / f'{label}-{"mobile" if mobile else "desktop"}-porch.png'), full_page=True)
            for command in ['NORTH', 'WEST']:
                page.fill('#cmd', command)
                page.press('#cmd', 'Enter')
                page.wait_for_timeout(250)
            page.screenshot(path=str(captures / f'{label}-{"mobile" if mobile else "desktop"}-lounge.png'), full_page=True)
            if label == 'after':
                conversation = page.locator('#out .event-conversation', has_text='After Synthetic Show & Tell')
                conversation.wait_for(timeout=10000)
                assert conversation.count() == 1 and page.locator('#out .event-conversation').count() == 1
                assert conversation.get_by_role('button', name='Open the Guestbook').is_visible()
                assert page.locator('#status #stScore').count() == 0, 'Adventure score is not a status-bar metric'
                if mobile:
                    page.locator('#panelBtn').click()
                progress = page.locator('#adventureProgress')
                assert not progress.evaluate('(el) => el.open'), 'Adventure progress must be optional'
                assert not page.locator('#stScore').is_visible()
                progress.locator('summary').click()
                assert page.locator('#stScore').is_visible() and 'Moves' in page.locator('#stScore').inner_text()
                assert page.locator('#stRank').is_visible() and 'Rank:' in page.locator('#stRank').inner_text()
                page.screenshot(path=str(captures / f'after-{"mobile" if mobile else "desktop"}-adventure-progress.png'), full_page=True)
                progress.locator('summary').click()
                if mobile:
                    page.keyboard.press('Escape')
                # The progressive prototype keeps three primary actions and retains the full command set.
                assert page.locator('#chips > button').count() <= 3, 'Lounge shows more than three primary actions'
                disclosure = page.locator('#chips details.chip-more')
                assert disclosure.count() == 1, 'Lounge has no More commands disclosure'
                disclosure.locator('summary').click()
                assert page.locator('#chips button[data-c="lantern hour"]').inner_text() == 'ENTER BACK ROOM'
                available = {b.get_attribute('data-c') for b in page.locator('#chips button[data-c]').all()}
                assert {'look', 'lantern hour', 'e', 'i', 'real', 'hint', 'help'} <= available, f'Lounge commands missing: {available}'
                disclosure.locator('summary').click()
                assert not disclosure.evaluate('(el) => el.open'), 'More commands did not collapse'
                assert_location(page, 'The Lounge', 'Lounge')
                page.locator('#chips button[data-c="lantern hour"]').click()
                assert_location(page, 'The Back Room', 'Back Room')
                page.locator('#chips button[data-c="quit"]').click()
                assert_location(page, 'The Lounge', 'Lounge')
                assert page.locator('#map button[data-c="lantern hour"]').count() == 1
            print(f'CAPTURE {label} {"mobile" if mobile else "desktop"}: {len(errors)} page errors')
            ctx.close()

        for width, height, mobile in [(1280, 900, False), (390, 844, True)]:
            capture_discovery(PROD, 'before', width, height, mobile)
            capture_discovery(NEW, 'after', width, height, mobile)

        # 1. Control: the old scheme reproduces the blank page seen in production.
        deploy(OLD); c0, _, _ = visit('warm'); c0.close()          # the CDN now holds the old modules
        deploy(OLD2, purge='partial')                              # the deploy reached the page and app.js first
        ctx, page, errors = visit('after')
        check('THE CLUBHOUSE' not in page.inner_text('#out') and any('RELEASE_PROBE' in e or 'SyntaxError' in e for e in errors),
              f'control (old scheme): new page + app.js with a stale engine.js = blank page, as seen in production ({errors[:1]})')
        ctx.close()

        # 2. Versioned chain, same partial deploy: never mixed.
        deploy(NEW); c0, _, _ = visit('warm'); c0.close()
        deploy(NEW2, purge='partial')
        ctx, page, errors = visit('after')
        mods = [x for x in Pages.seen if x.startswith('/clubhouse/') and x.split('?')[0].endswith('.js')]
        check('THE CLUBHOUSE' in page.inner_text('#out') and page.evaluate('window.__probe') == 'next' and not errors,
              f'versioned: the same partial deploy boots the new release, with the new export ({errors[:1]})')
        check(mods and all(x.endswith('?v=' + V2) for x in mods), f'versioned: every module is the new version ({len(mods)} modules)')
        ctx.close()

        # 3. Upgrading from what is deployed now (unversioned) to this release, mid-propagation.
        deploy(PROD); c0, _, _ = visit('warm'); c0.close()
        deploy(NEW, purge='partial')
        ctx, page, errors = visit('after')
        mods = [x for x in Pages.seen if x.startswith('/clubhouse/') and x.split('?')[0].endswith('.js')]
        check('THE CLUBHOUSE' in page.inner_text('#out') and not errors and all(x.endswith('?v=' + V) for x in mods),
              f'upgrade from the current production release boots, all modules this version ({errors[:1]})')
        ctx.close()

        # 4. A page left open during a deploy keeps working (static imports are already loaded; lazy ones are unchanged files).
        deploy(NEW)
        ctx, page, errors = visit('open')
        for cmd in ['sam', 'skip']:
            page.fill('#cmd', cmd); page.press('#cmd', 'Enter'); page.wait_for_timeout(200)
        deploy(NEW2)
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); page.wait_for_timeout(1200); page.keyboard.press('Escape'); page.wait_for_timeout(200)
        for cmd in ['lantern hour', 'panel', 'quit', 'help', 'all commands']:
            page.fill('#cmd', cmd); page.press('#cmd', 'Enter'); page.wait_for_timeout(250)
        t = page.inner_text('#out')
        check('THE FUSE PANEL' in t and 'FIND YOUR WAY' in t and 'Moving:' in t and not errors, f'an open page keeps working through a deploy, including the Yarn Wall and the Lantern Hour ({errors[:1]})')
        ctx.close()

        # 5. A stale page at the edge (not yet purged): the whole load is the old release, never a mix.
        deploy(NEW); c0, _, _ = visit('warm'); c0.close()
        deploy(NEW2, purge='none')
        ctx, page, errors = visit('stale')
        vs = {x.split('?v=')[1] for x in Pages.seen if '?v=' in x and x.startswith('/clubhouse/')}
        check('THE CLUBHOUSE' in page.inner_text('#out') and not errors and vs == {V}, f'stale edge: consistently the old release ({sorted(vs)})')
        ctx.close()
        b.close()
    httpd.shutdown()
    shutil.rmtree(work, ignore_errors=True)
    print(f"\n{'ALL PASS' if not FAILS else str(len(FAILS)) + ' FAILED'}")
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
