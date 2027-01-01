#!/usr/bin/env python3
"""Mixed-version deployments, in Chromium with its real HTTP cache.

A test server behaves like GitHub Pages behind its CDN: the CDN caches each full URL (query included),
the origin ignores the query, and a deploy purges CDN entries one by one, not all at once. Releases:
  PROD   the Clubhouse as deployed before this change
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
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from datetime import datetime, timedelta
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright
from clubhouse_preview import FAKE_SUPABASE

ROOT = Path(__file__).resolve().parent.parent
FAILS = []


def check(ok, label):
    print(('PASS ' if ok else 'FAIL ') + label)
    if not ok:
        FAILS.append(label)


def wait_for_page_state(page, expression, *, arg=None, timeout=10):
    """Poll through Playwright's direct evaluation, not wait_for_function's page-side eval.

    The Clubhouse deliberately disallows unsafe-eval. Keep that policy in force
    while waiting for genuine asynchronous browser events.
    """
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if page.evaluate(expression, arg):
            return
        page.wait_for_timeout(50)
    raise AssertionError(f'Timed out waiting for page state: {expression}')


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


def stamp(d, version):
    """What the deploy does before publishing."""
    shutil.copy(ROOT / 'scripts/clubhouse-version.mjs', d / 'scripts/clubhouse-version.mjs')
    subprocess.run(['node', str(d / 'scripts/clubhouse-version.mjs'), version], check=True, capture_output=True)


def next_release(d, version):
    """A next release whose app.js imports something new from engine.js, version bumped."""
    eng = d / 'clubhouse/engine.js'
    eng.write_text(eng.read_text() + "\nexport const RELEASE_PROBE = 'next';\n")
    app = d / 'clubhouse/app.js'
    src = app.read_text()
    src = re.sub(r"import \{ createGame, ", "import { RELEASE_PROBE, createGame, ", src, count=1)
    app.write_text(src + "\nwindow.__probe = RELEASE_PROBE;\n")
    if version:
        stamp(d, version)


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
    # Each deploy stamps its own version over the committed one (deploy-site.yml), so each release here does too.
    V, V2 = '20270102dnew', '20270103dnext'
    PROD = tree(work / 'prod', ref=os.environ.get('PROD_REF', 'origin/main')); stamp(PROD, '20270101dprod')
    NEW = tree(work / 'new'); stamp(NEW, V)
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
            page.goto(base + '#play'); page.wait_for_timeout(1200)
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
                calendar_requests, archive_requests = [], []
                calendar_pattern = re.compile(r'^https://charlestonhacks-events\.dmhamilton1\.workers\.dev(?:/.*)?$')
                archive_pattern = re.compile(r'^https://unndeygygkgodmmdnlup\.supabase\.co/rest/v1/events\?')
                page.route(calendar_pattern, lambda route: calendar_requests.append(route))
                def archive_lookup(route):
                    headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, accept', 'Access-Control-Allow-Methods': 'GET, OPTIONS'}
                    if route.request.method == 'OPTIONS':
                        route.fulfill(status=204, headers=headers)
                        return
                    assert route.request.method == 'GET'
                    assert parse_qs(urlparse(route.request.url).query)['id'] == ['eq.' + recent_id]
                    archive_requests.append((route, headers))
                page.route(archive_pattern, archive_lookup)
                # Hold the two requests independently to exercise the actual
                # loading UI, not just the final hydrated transcript.
                with page.expect_request(calendar_pattern):
                    page.goto(base + '#event=' + recent_id)
                pending = page.locator('#eventReturnCard', has_text='Finding your event details')
                pending.wait_for()
                assert pending.count() == 1
                assert pending.get_by_role('button', name='Open the Guestbook').is_visible()
                assert pending.get_by_text('Your Nearify connections', exact=False).count() == 0
                with page.expect_request(lambda req: archive_pattern.search(req.url) and req.method == 'GET'):
                    calendar_requests[0].fulfill(json={'events': [event]}, headers={'Access-Control-Allow-Origin': '*'})
                assert pending.is_visible(), 'Loading must persist while archive is pending'
                assert len(archive_requests) == 1, 'Exactly one archive lookup'
                route, headers = archive_requests[0]
                route.fulfill(json=[archived], headers=headers)
            else:
                page.goto(base + '#play')
            page.wait_for_timeout(1200)
            if label == 'after':
                briefing = page.locator('#out .host-briefing')
                briefing.wait_for()
                assert briefing.count() == 1, 'HOST retains one welcoming entry point'
                assert 'Make yourself at home.' in briefing.inner_text()
                assert 'Synthetic Community Coffee' not in briefing.inner_text()
                assert 'On the calendar:' not in briefing.inner_text()
                assert 'Published community need:' not in briefing.inner_text()
                conversation = page.locator('#eventReturnCard', has_text='Synthetic Show & Tell')
                conversation.wait_for(timeout=10000)
                assert pending.count() == 0 and page.locator('#eventReturnCard').count() == 1
                assert page.locator('#out .event-conversation').count() == 0, 'Do not duplicate the event card in the transcript'
                assert conversation.get_by_text('Reconnect in Nearify', exact=False).get_attribute('href') == 'https://nearify.org/events/event.html?id=' + recent_id + '&web=1'
                assert conversation.get_by_role('heading', name='Synthetic Show & Tell', exact=True).is_visible()
                assert 'Past event' in conversation.locator('.event-return-meta').inner_text()
                assert conversation.evaluate('(el) => el.parentElement.id === "crt" && el.nextElementSibling.id === "out"'), 'Return card is pinned above the adventure log'
                assert conversation.evaluate('(el) => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1'), 'Card must fit the viewport'
                assert page.locator('#cmd').is_visible(), 'Pinned card must leave the adventure available'
                page.screenshot(path=str(captures / f'after-{"mobile" if mobile else "desktop"}-event-return.png'), full_page=True)
                conversation.get_by_role('button', name='Minimize event card').click()
                assert conversation.get_by_role('heading', name='Synthetic Show & Tell').is_visible()
                assert conversation.locator('#eventReturnBody').is_hidden()
                assert conversation.get_by_role('button', name='Expand event card').get_attribute('aria-expanded') == 'false'
                page.screenshot(path=str(captures / f'after-{"mobile" if mobile else "desktop"}-event-minimized.png'), full_page=True)
                assert page.locator('#nextEvent').count() == 0, 'The side panel must not duplicate the Member Desk calendar'
                briefing.locator('button').click()
                guide = page.locator('#deskGuide')
                guide.wait_for(state='visible')
                assert 'Synthetic Community Coffee' not in guide.inner_text()
                assert guide.locator('#hostNextEvent').is_hidden() and guide.locator('#hostNeedsText').is_hidden()
                page.screenshot(path=str(captures / f'after-{"mobile" if mobile else "desktop"}-host-guide.png'), full_page=True)
                page.locator('[data-desk-mode="events"]').click()
                assert page.locator('#deskGuide').is_hidden()
                assert page.locator('#deskDirectory').is_hidden()
                assert page.locator('#deskCalendar').is_visible()
                event_list = page.locator('#deskEvents')
                event_list.get_by_text('Synthetic Community Coffee', exact=False).wait_for(timeout=10000)
                assert event_list.get_by_text('Prepare in Nearify', exact=False).get_attribute('href') == 'https://nearify.org/events/event.html?id=' + upcoming_id + '&web=1'
                assert page.locator('#desk [data-auth], #desk #deskWho, #desk #deskSignout').count() == 0
                page.screenshot(path=str(captures / f'after-{"mobile" if mobile else "desktop"}-member-desk-calendar.png'), full_page=True)
                page.locator('[data-desk-mode="services"]').click()
                assert page.locator('#deskCalendar').is_hidden()
                directory = page.locator('#deskDirectory')
                assert directory.is_visible()
                assert directory.locator('details.desk-category[open]').count() == 0
                directory.locator('summary', has_text='Build').click()
                assert directory.get_by_role('link', name='Innovation Engine', exact=True).is_visible()
                assert directory.evaluate('(el) => el.scrollWidth <= el.clientWidth + 1')
                page.screenshot(path=str(captures / f'after-{"mobile" if mobile else "desktop"}-host-services.png'), full_page=True)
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
                conversation = page.locator('#eventReturnCard', has_text='Synthetic Show & Tell')
                conversation.wait_for(timeout=10000)
                assert conversation.count() == 1 and page.locator('#out .event-conversation').count() == 0
                assert conversation.locator('#eventReturnBody').is_hidden(), 'Moving rooms must not reset a minimized card'
                conversation.get_by_role('button', name='Expand event card').click()
                assert conversation.get_by_role('button', name='Open the Guestbook').is_visible()
                page.screenshot(path=str(captures / f'after-{"mobile" if mobile else "desktop"}-lounge-event-return.png'), full_page=True)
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

        # Ordinary visits retain the transcript, with no event ticket taking
        # up space or public archive lookups when there is no handoff.
        deploy(NEW)
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        page = ctx.new_page()
        archive_attempts = []
        def reject_archive(route):
            archive_attempts.append(route.request.url)
            route.abort()
        page.route(re.compile(r'^https://unndeygygkgodmmdnlup\.supabase\.co/rest/v1/events\?'), reject_archive)
        page.goto(base + '#play')
        page.locator('#out', has_text='THE CLUBHOUSE').wait_for()
        for command in ['Sam', 'SKIP', 'NORTH', 'WEST']:
            page.fill('#cmd', command)
            page.press('#cmd', 'Enter')
            page.wait_for_timeout(150)
        assert_location(page, 'The Lounge', 'Lounge')
        assert page.locator('#out .event-conversation').count() == 1
        assert page.locator('#eventReturnCard').count() == 0 and not archive_attempts
        print('PASS ordinary Lounge visit: existing transcript, no pinned Nearify card or archive lookup')
        # Exercise real first-action destinations without signing in or writing anything.
        page.fill('#cmd', 'EAST')
        page.press('#cmd', 'Enter')
        rail = page.locator('#arrivalRail')
        rail.wait_for(state='visible')
        assert 'Join in' in rail.locator('summary').inner_text()
        assert rail.locator('button[data-arrival-action]:visible').count() == 4
        assert rail.locator('[data-arrival-action="build"]').inner_text().find('Browse public community needs') >= 0
        rail.locator('[data-arrival-action="guestbook"]').click()
        guestbook = page.locator('#guestbook')
        guestbook.wait_for(state='visible')
        assert guestbook.locator('#gbText').is_hidden()
        guestbook.get_by_role('button', name='Close the Guestbook').click()
        rail.locator('[data-arrival-action="events"]').click()
        page.locator('#deskCalendar').wait_for(state='visible')
        page.locator('#deskClose').click()
        page.locator('body.desk-open').wait_for(state='detached')
        rail.locator('[data-arrival-action="build"]').click()
        page.locator('#out', has_text='THE PEGBOARD · real community problems looking for help').wait_for()
        assert_location(page, 'The Workshop', 'Workshop')
        print('PASS first meaningful action: guestbook access gate, calendar, and public needs from Lobby')

        ctx.close()

        # Both tabs use the same real localStorage, with genuine storage events.
        # Drive the 30-second atmosphere callback directly so idle cycles are
        # tested deterministically without waiting minutes or touching real APIs.
        deploy(NEW)
        ctx = b.new_context()
        ctx.add_init_script("""window.__fake = {session: null, tables: {published_community_needs: []}};
            const interval = window.setInterval.bind(window);
            window.setInterval = (fn, ms, ...args) => {
                if (ms === 30000) window.__clubhouseIdle = () => fn(...args);
                return interval(fn, ms, ...args);
            };
            window.__adventureEvents = 0;
            window.addEventListener('storage', e => {
                if (e.key === 'ch:clubhouse:v2:guest') window.__adventureEvents++;
            });
        """)
        def quiet_route(route):
            url = route.request.url
            if url.startswith(base.rsplit('/clubhouse/', 1)[0] + '/'):
                return route.continue_()
            if url.startswith('https://esm.sh/@supabase/supabase-js'):
                return route.fulfill(content_type='application/javascript', body=FAKE_SUPABASE,
                                     headers={'Access-Control-Allow-Origin': '*'})
            if url.startswith('https://charlestonhacks-events.dmhamilton1.workers.dev'):
                return route.fulfill(json={'events': []}, headers={'Access-Control-Allow-Origin': '*'})
            return route.abort()
        ctx.route('**/*', quiet_route)
        first, second = ctx.new_page(), ctx.new_page()
        errors = []
        for tab in (first, second):
            tab.on('pageerror', lambda e: errors.append(str(e)))
        def command(tab, word):
            tab.locator('#cmd').fill(word)
            tab.locator('#cmd').press('Enter')
        def record(tab):
            return tab.evaluate("localStorage.getItem('ch:clubhouse:v2:guest')")
        notice = 'Your adventure moved on in another tab, so this one caught up.'
        reset_notice = 'A new game was started in another tab.'
        def notices(tab, msg=notice):
            return tab.locator('#out').get_by_text(msg, exact=True).count()
        first.goto(base + '#play')
        first.locator('#who', has_text='Visiting · not signed in').wait_for()
        for word in ['Sam', 'SKIP', 'NORTH', 'WEST']:
            command(first, word)
        assert_location(first, 'The Lounge', 'Lounge')
        second.goto(base + '#play')
        second.locator('#who', has_text='Visiting · not signed in').wait_for()
        assert_location(second, 'The Lounge', 'Lounge')
        before = record(first)
        for _ in range(3):
            for tab in (first, second):
                tab.bring_to_front()
                wait_for_page_state(tab, "!document.hidden && typeof window.__clubhouseIdle === 'function'")
                tab.evaluate("""() => {
                    for (let i = 0; i < 8; i++) window.__clubhouseIdle();
                    window.dispatchEvent(new Event('pagehide'));
                    document.dispatchEvent(new Event('visibilitychange'));
                }""")
                command(tab, 'LOOK')
        assert record(first) == before, 'Idle, tab switches, read-only commands and flushes must not write'
        assert notices(first) == notices(second) == 0, 'No catch-up messages for idle tabs'
        # Simulate a still-open prior release saving exactly the same state
        # with a newer revision and timestamp, as old lifecycle flushes did.
        events = second.evaluate('window.__adventureEvents')
        first.evaluate("""() => {
            const key = 'ch:clubhouse:v2:guest';
            const r = JSON.parse(localStorage.getItem(key));
            localStorage.setItem(key, JSON.stringify({...r, rev: r.rev + 1, savedAt: r.savedAt + 1}));
        }""")
        wait_for_page_state(second, 'n => window.__adventureEvents > n', arg=events)
        assert notices(second) == 0, 'A revision-only write from an old tab is quiet'
        # A real move must still catch up exactly once on the other tab.
        command(second, 'EAST')
        first.locator('#stRoom', has_text='The Lobby').wait_for()
        assert_location(first, 'The Lobby', 'Lobby')
        assert_location(second, 'The Lobby', 'Lobby')
        assert notices(first) == 1 and notices(second) == 0
        moved = record(first)
        for tab in (first, second):
            tab.bring_to_front()
            tab.evaluate("window.dispatchEvent(new Event('pagehide'))")
            command(tab, 'LOOK')
        assert record(first) == moved and notices(first) == 1 and notices(second) == 0
        command(second, 'NEW GAME')
        command(second, 'YES')
        first.locator('#out').get_by_text(reset_notice, exact=True).wait_for()
        marker = record(first)
        assert json.loads(marker)['cleared'] is True and notices(first, reset_notice) == 1
        for tab in (first, second):
            tab.evaluate("window.dispatchEvent(new Event('pagehide'))")
        assert record(first) == marker, 'Neither empty tab can rewrite a reset'
        assert not errors, errors
        print('PASS two tabs: idle, focus, old revision-only writes and flushes stay quiet; real movement and reset synchronize once')
        ctx.close()

        # A transient calendar failure must recover in the same visit, not
        # remain cached as unavailable until the visitor reloads the site.
        deploy(NEW)
        ctx = b.new_context()
        ctx.add_init_script("""window.__fake = {session: null, tables: {published_community_needs: []}};
            const nativeTimeout = window.setTimeout.bind(window);
            window.setTimeout = (fn, ms, ...args) =>
                nativeTimeout(fn, ms >= 12000 && ms <= 18000 ? 2500 : ms, ...args);
        """)
        requests = []
        recovery_event = {'title': 'CharlestonHacks: Recovery Coffee',
                          'startDate': (datetime.utcnow() + timedelta(days=2)).isoformat() + 'Z'}
        def recover_calendar(route):
            url = route.request.url
            if url.startswith('https://charlestonhacks-events.dmhamilton1.workers.dev'):
                requests.append(url)
                if len(requests) == 1:
                    return route.fulfill(status=503, headers={'Access-Control-Allow-Origin': '*'})
                return route.fulfill(json={'events': [recovery_event]}, headers={'Access-Control-Allow-Origin': '*'})
            if '/assets/data/events.json' in url:
                return route.abort()
            if url.startswith(base.rsplit('/clubhouse/', 1)[0] + '/'):
                return route.continue_()
            if url.startswith('https://esm.sh/@supabase/supabase-js'):
                return route.fulfill(content_type='application/javascript', body=FAKE_SUPABASE,
                                     headers={'Access-Control-Allow-Origin': '*'})
            return route.abort()
        ctx.route('**/*', recover_calendar)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(base + '#play')
        page.locator('#deskBtn').click()
        page.locator('[data-desk-mode="events"]').click()
        page.locator('#deskEvents', has_text="The calendar couldn't be reached just now.").wait_for(timeout=10000)
        page.locator('#deskEvents', has_text='Recovery Coffee').wait_for(timeout=15000)
        assert len(requests) == 2, 'one bounded retry recovers the feed'
        assert page.locator('#nextEvent').count() == 0, 'Recovery must not recreate a second calendar'
        assert not errors, errors
        print('PASS calendar recovery: transient primary/fallback failure recovers automatically in the Member Desk')
        ctx.close()

        # An unavailable archive resolves cleanly (no endless loading or false event attribution).
        deploy(NEW)
        ctx = b.new_context()
        page = ctx.new_page()
        missing_id = '9b36eeb2-2d37-4d0e-b357-bdb7d0752144'
        page.route(re.compile(r'^https://charlestonhacks-events\.dmhamilton1\.workers\.dev(?:/.*)?$'),
                   lambda route: route.fulfill(json={'events': []}, headers={'Access-Control-Allow-Origin': '*'}))
        page.route(re.compile(r'^https://unndeygygkgodmmdnlup\.supabase\.co/rest/v1/events\?'),
                   lambda route: route.fulfill(json=[], headers={'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, accept', 'Access-Control-Allow-Methods': 'GET, OPTIONS'}))
        page.goto(base + '#event=' + missing_id)
        fallback = page.locator('#eventReturnCard', has_text='Event details unavailable')
        fallback.wait_for(timeout=10000)
        assert fallback.count() == 1 and fallback.get_by_role('button', name='Open the Guestbook').is_visible()
        assert fallback.get_by_text('Reconnect in Nearify', exact=False).count() == 0
        assert page.locator('#eventReturnCard').count() == 1 and page.locator('#out .event-conversation').count() == 0
        print('PASS archive not found: one explanatory fallback card with community actions')
        ctx.close()

        # The same public handoff survives a real browser navigation through
        # a synthetic OAuth provider, and enables the normal member Guestbook.
        # This context intercepts ALL external requests; no real account or post.
        ctx = b.new_context()
        user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'
        auth_id = '5b36eeb2-2d37-4d0e-b357-bdb7d0752144'
        auth_slug = 'synthetic-show-tell'
        handoff_url = base + '#event=' + auth_id + '&slug=' + auth_slug
        old_event = {'id': auth_id, 'name': 'Synthetic Show & Tell', 'slug': auth_slug,
                     'starts_at': (datetime.utcnow() - timedelta(days=45)).isoformat() + 'Z',
                     'description': 'CharlestonHacks is bringing builders together.'}
        fake = {'session': None, 'users': {'code-google': {'id': user_id}},
                'profiles': {user_id: {'name': 'Ada Test', 'is_disabled': False}},
                'tables': {'bbs_messages': [{'id': 1, 'user_id': user_id, 'username': 'Ada Test',
                                             'text': 'A synthetic community entry.', 'created_at': '2026-11-18T00:00:00Z'}],
                           'published_community_needs': []}}
        fake['tables']['bbs_messages'] += [
            {'id': i, 'user_id': user_id, 'username': 'Ada Test',
             'text': f'Synthetic page entry {i}.', 'created_at': f'2026-11-{18 + i // 25:02d}T12:{i % 25:02d}:00Z'}
            for i in range(2, 76)]
        ctx.add_init_script('window.__fake = ' + json.dumps(fake))
        # Fixture-only cursor and a single deliberately delayed read.
        mock_client = FAKE_SUPABASE.replace("window.__tables.push(table);", r"""window.__tables.push(table);
          if (table === 'bbs_messages') {
            let ascending = true, cursor = null;
            const q = { select: () => q, is: () => q,
              order: (_key, opts) => { ascending = opts.ascending; return q; },
              or: (value) => { cursor = value; return q; },
              limit: (n) => {
                let rows = F.tables.bbs_messages.slice().sort((a,b) => a.created_at.localeCompare(b.created_at) || a.id-b.id);
                if (cursor) {
                  const id = Number(cursor.match(/id\.(?:lt|gt|gte)\.(\d+)\)/)[1]);
                  const entry = F.tables.bbs_messages.find(row => row.id === id);
                  const cmp = row => row.created_at.localeCompare(entry.created_at) || row.id-id;
                  rows = rows.filter(row => cursor.includes('id.lt.') ? cmp(row)<0 : cursor.includes('id.gte.') ? cmp(row)>=0 : cmp(row)>0);
                }
                if (!ascending) rows.reverse();
                const result = { data: rows.slice(0,n), error: null };
                if (window.__holdGuestbook) {
                  window.__holdGuestbook = false;
                  return new Promise(resolve => { window.__releaseGuestbook = () => resolve(result); });
                }
                return Promise.resolve(result);
              },
            }; return q;
          }""")
        cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, accept', 'Access-Control-Allow-Methods': 'GET, OPTIONS'}
        cancel_guestbook_auth = False
        def auth_route(route):
            url = route.request.url
            if url.startswith(base.rsplit('/clubhouse/', 1)[0] + '/'):
                return route.continue_()
            if url.startswith('https://esm.sh/@supabase/supabase-js'):
                return route.fulfill(content_type='application/javascript', body=mock_client, headers=cors)
            if url == 'https://deckerd451.github.io/innovation-engine/':
                return route.fulfill(content_type='text/html', body='<h1>Fixture Innovation Engine</h1>')
            if url.startswith('https://provider.test/authorize?'):
                query = parse_qs(urlparse(url).query)
                assert query['provider'] == ['google'] and query['redirect_to'] == [base]
                return route.fulfill(status=302, headers={'Location': base + ('?error=access_denied' if cancel_guestbook_auth else '?code=code-google')})
            if url.startswith('https://charlestonhacks-events.dmhamilton1.workers.dev'):
                return route.fulfill(json={'events': []}, headers=cors)
            if url.startswith('https://unndeygygkgodmmdnlup.supabase.co/rest/v1/events?'):
                if route.request.method == 'OPTIONS':
                    return route.fulfill(status=204, headers=cors)
                assert route.request.method == 'GET' and parse_qs(urlparse(url).query)['id'] == ['eq.' + auth_id]
                return route.fulfill(json=[old_event], headers=cors)
            return route.abort()
        ctx.route('**/*', auth_route)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(handoff_url)
        page.locator('#who', has_text='Visiting · not signed in').wait_for()
        event_line = page.locator('#eventReturnCard', has_text='Synthetic Show & Tell')
        event_line.wait_for(timeout=15000)
        event_line.get_by_role('button', name='Open the Guestbook').click()
        page.get_by_text('The Guestbook is for CharlestonHacks members.', exact=False).wait_for()
        assert page.locator('#gbText').is_hidden()
        assert 'bbs_messages' not in page.evaluate('window.__tables')
        page.locator('#guestbook').get_by_role('button', name='Sign in', exact=True).click()
        page.locator('#signinBox [data-auth="google"]').click()
        page.locator('#who', has_text='Signed in as Ada Test').wait_for(timeout=15000)
        event_line.wait_for(timeout=15000)
        assert page.url == handoff_url, 'OAuth code removed and exact public event restored'
        assert event_line.count() == 1 and page.locator('#out .event-conversation').count() == 0
        assert event_line.get_by_text('Reconnect in Nearify', exact=False).get_attribute('href') == 'https://nearify.org/events/event.html?id=' + auth_id + '&web=1'
        book = page.locator('#guestbook')
        page.get_by_text('Signing as Ada Test', exact=True).wait_for()
        assert book.is_visible(), 'Guestbook reopens after successful sign-in'
        assert book.locator('.gb-entry').count() == 50
        assert book.locator('.gb-date').count() >= 2
        assert book.locator('.gb-entry').last.get_by_text('Synthetic page entry 75.', exact=True).count() == 1
        assert book.get_by_text('Introduce yourself, share what you’re making', exact=False).is_visible()
        assert page.input_value('#gbText') == ''
        refresh = book.get_by_role('button', name='Refresh', exact=True)
        refresh.focus()
        page.keyboard.press('Shift+Tab')
        assert page.evaluate("document.activeElement === document.querySelector('#guestbook .gb-mod')")
        page.keyboard.press('Tab')
        assert page.evaluate("document.activeElement === document.querySelector('#guestbook .gb-head button')")
        page.evaluate("document.querySelector('#cmd').focus()")
        assert page.evaluate("document.querySelector('#guestbook').contains(document.activeElement)")
        pane = book.locator('.gb-page')
        pane.evaluate('(p) => p.scrollTop = 0')
        book.get_by_role('button', name='Earlier pages').click()
        book.locator('.gb-entry').first.get_by_text('A synthetic community entry.', exact=True).wait_for(state='attached')
        assert book.locator('.gb-entry').count() == 75
        assert pane.evaluate('(p) => p.scrollTop > 0'), 'earlier pages preserves reading position'
        before_reads = page.evaluate("window.__tables.filter(t => t === 'bbs_messages').length")
        book.get_by_role('button', name='Latest entries').click()
        assert pane.evaluate('(p) => p.scrollHeight - p.scrollTop - p.clientHeight < 3')
        assert page.evaluate("window.__tables.filter(t => t === 'bbs_messages').length") == before_reads
        page.evaluate('window.__holdGuestbook = true')
        refresh.click()
        wait_for_page_state(page, "typeof window.__releaseGuestbook === 'function'")
        page.keyboard.press('Escape')
        assert book.is_hidden()
        event_line.get_by_role('button', name='Open the Guestbook').click()
        page.get_by_text('Signing as Ada Test', exact=True).wait_for()
        assert page.evaluate("document.activeElement.id === 'gbTitle'")
        page.evaluate("window.__releaseGuestbook()")
        refresh.click()
        book.get_by_text('Up to date.', exact=True).wait_for()
        assert book.locator('.gb-entry').count() == 50
        print('PASS Guestbook: modal focus, dates, pagination, latest jump, writing prompt and refresh recovery')
        page.locator('#gbText').fill('Fixture only — do not submit')
        assert page.get_by_role('button', name='Sign the Guestbook').is_enabled()
        page.get_by_role('button', name='Close the Guestbook').click()
        assert page.evaluate("document.activeElement.textContent === 'Open the Guestbook'")
        assert not errors, errors
        print('PASS synthetic OAuth round trip: exact archived event and member Guestbook restored, nothing posted')
        # A real signed-in portal navigation keeps the visit's event reference
        # on the wrapper and visible back link, never on the embedded IE URL.
        portal = page.locator('#side').get_by_role('link', name='Innovation Engine', exact=True)
        portal.click()
        page.locator('#portal-account-name', has_text='Ada Test').wait_for(timeout=15000)
        assert page.url == base + 'innovation-engine.html#event=' + auth_id + '&slug=' + auth_slug
        page.frame_locator('#portal-buildspace-frame').get_by_role('heading', name='Fixture Innovation Engine').wait_for()
        assert page.locator('#portal-buildspace-frame').get_attribute('src') == 'https://deckerd451.github.io/innovation-engine/'
        page.get_by_role('link', name='← Back to the Clubhouse').click()
        page.locator('#eventReturnCard', has_text='Synthetic Show & Tell').wait_for(timeout=15000)
        assert page.url == handoff_url and page.locator('#eventReturnCard').count() == 1
        assert page.locator('#guestbook:not([hidden])').count() == 0, 'ordinary navigation does not open Guestbook'
        assert not errors, errors
        print('PASS Innovation Engine workspace round trip: event preserved on wrapper and return, not sent to iframe')
        ctx.close()

        # Phone viewport: cancellation, successful return, touch and focus.
        cancel_guestbook_auth = True
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        ctx.add_init_script('window.__fake = ' + json.dumps(fake))
        ctx.route('**/*', auth_route)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(base + '#play')
        page.locator('#who', has_text='Visiting · not signed in').wait_for(state='attached')
        page.locator('#panelBtn').click()
        page.locator('#guestbookOpen').click()
        page.locator('#guestbook').get_by_role('button', name='Sign in', exact=True).click()
        page.locator('#signinBox [data-auth="google"]').click()
        page.locator('#authNote', has_text='Sign-in was cancelled.').wait_for(state='attached')
        page.locator('#who', has_text='Visiting · not signed in').wait_for(state='attached')
        assert page.locator('#guestbook:not([hidden])').count() == 0
        assert 'bbs_messages' not in page.evaluate('window.__tables')
        cancel_guestbook_auth = False
        page.locator('#panelBtn').click()
        page.locator('#guestbookOpen').click()
        page.locator('#guestbook').get_by_role('button', name='Sign in', exact=True).click()
        page.locator('#signinBox [data-auth="google"]').click()
        page.get_by_text('Signing as Ada Test', exact=True).wait_for()
        assert page.locator('#gbText').is_visible()
        assert page.locator('.gb-page').evaluate('(p) => p.clientHeight > 80')
        assert page.locator('#guestbook').evaluate('(p) => p.scrollWidth <= p.clientWidth')
        assert page.locator('#guestbook button').evaluate_all("(buttons) => buttons.filter(b => b.getClientRects().length && !b.classList.contains('link')).every(b => b.getBoundingClientRect().height >= 40)")
        page.keyboard.press('Escape')
        page.locator('#panelBtn').click()
        page.locator('#guestbookOpen').click()
        page.get_by_text('Signing as Ada Test', exact=True).wait_for()
        page.keyboard.press('Escape')
        assert page.evaluate("document.activeElement.id === 'panelBtn'")
        assert not errors, errors
        print('PASS mobile Guestbook: cancelled sign-in, explicit return, scroll area, touch targets and focus restoration')
        ctx.close()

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
