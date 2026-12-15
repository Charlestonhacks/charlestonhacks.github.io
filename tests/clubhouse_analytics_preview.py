#!/usr/bin/env python3
"""Usage counts (clubhouse/analytics.js) in Chromium: consent first, private exploration
respected, fixed events only. Google's script is stubbed; every outside request is recorded.

Serve the repo root first:   python3 -m http.server 3000
Then run:                    python3 tests/clubhouse_analytics_preview.py
"""
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import clubhouse_preview as cp  # noqa: E402
import clubhouse_guestbook_preview as gp  # noqa: E402

check = cp.check


def ga(page, google):
    """Stub Google's tag; record every request to Google."""
    def handle(route):
        google.append(route.request.url)
        route.fulfill(status=200, content_type='application/javascript', body='window.__gaScript = true;')
    page.context.route('https://www.googletagmanager.com/**', handle)
    page.context.route('https://*.google-analytics.com/**', lambda r: (google.append(r.request.url), r.fulfill(status=204, body=''))[1])


def events(page):
    return [x for x in (page.evaluate('(window.dataLayer || []).map((a) => Array.from(a))') or []) if x and x[0] == 'event']


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # Default: asked, nothing sent.
        ctx, page, errors, outside = cp.page_for(b, gp.MEMBER)
        google = []; ga(page, google)
        page.goto(cp.BASE + '/clubhouse/?code=SECRETCODE'); page.wait_for_timeout(800)
        cp.type_cmds(page, ['ada', 'skip', 'n', 'guestbook']); page.wait_for_timeout(500); page.keyboard.press('Escape')
        t = page.inner_text('#usageBox')
        check('Help us see which parts' in t and page.locator('#usageYes').is_visible(), 'asks first, in plain words')
        check(not google and not page.evaluate('window.dataLayer'), 'nothing loaded or sent before a yes')
        # Yes
        page.click('#usageYes'); page.wait_for_timeout(400)
        check(any('googletagmanager.com/gtag/js?id=G-6NDKG07DY6' in u for u in google), 'after yes: the site\'s own property loads')
        names = [e[1] for e in events(page)]
        check(names[:2] == ['clubhouse_visit', 'clubhouse_room'], f'visit and the current room counted: {names}')
        page.click('#guestbookOpen'); gp.gb_open(page)
        page.fill('#gbText', 'A private-ish thought'); page.click('.gb-send'); page.wait_for_timeout(500); page.keyboard.press('Escape')
        page.click('#yarnOpen'); page.wait_for_timeout(800); page.keyboard.press('Escape')
        cp.type_cmds(page, ['e', 'e', 'projects']); page.wait_for_timeout(500)
        ev = events(page)
        got = [(e[1], e[2]) for e in ev]
        for want in [('guestbook_open', {'via': 'panel'}), ('guestbook_post', {}), ('yarn_wall_open', {'via': 'panel'}), ('workshop_action', {'action': 'projects'}), ('clubhouse_room', {'room': 'lobby'})]:
            check(want in got, f'counted: {want}')
        blob = json.dumps(page.evaluate('(window.dataLayer || []).map((a) => Array.from(a))'), default=str)
        for secret in ['Ada Test', 'A private-ish thought', 'SECRETCODE', '00000000-0000-4000-8000-000000000001', wp_me()]:
            check(secret not in blob, f'never sent: {secret[:24]}')
        config = [x for x in page.evaluate('(window.dataLayer || []).map((a) => Array.from(a))') if x[0] == 'config'][0]
        check(config[2]['page_location'] == cp.BASE + '/clubhouse/' and config[2]['allow_google_signals'] is False, f'clean address, no signals: {config[2]}')
        # Turn off
        page.click('#usageNo'); n = len(events(page))
        cp.type_cmds(page, ['w', 'guestbook']); page.wait_for_timeout(300)
        check(len(events(page)) == n, 'turning off stops further counts')
        check(not errors, f'no errors {errors}')
        ctx.close()

        # Exploring privately: nothing, even with counts on.
        ctx, page, errors, outside = cp.page_for(b, gp.MEMBER)
        google = []; ga(page, google)
        page.evaluate("localStorage.setItem('ch:clubhouse:analytics:v1', 'granted'); localStorage.setItem('ch:clubhouse:presence-choice:v1', JSON.stringify({'%s': {choice: 'private'}}))" % gp.USER)
        page.reload(); page.wait_for_timeout(1000)
        cp.type_cmds(page, ['ada', 'skip', 'n', 'guestbook']); page.wait_for_timeout(400)
        check('exploring privately' in page.inner_text('#presence') and not google and not events(page), 'exploring privately: nothing sent')
        ctx.close()

        # Global Privacy Control: not asked, nothing sent.
        ctx, page, errors, outside = cp.page_for(b, gp.VISITOR)
        google = []; ga(page, google)
        ctx.add_init_script("Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })")
        page.evaluate("localStorage.setItem('ch:clubhouse:analytics:v1', 'granted')")
        page.reload(); page.wait_for_timeout(800)
        cp.type_cmds(page, ['sam', 'skip', 'n'])
        check('asks sites not to track' in page.inner_text('#usageBox') and page.locator('#usageYes').is_hidden(), 'GPC: told, not asked')
        check(not google and not events(page), 'GPC: nothing sent, even after an earlier yes')
        ctx.close()
        b.close()
    print(f"\n{'ALL PASS' if not cp.FAILS else str(len(cp.FAILS)) + ' FAILED'}")
    sys.exit(1 if cp.FAILS else 0)


def wp_me():
    import clubhouse_workshop_preview as wp
    return wp.ME


if __name__ == '__main__':
    main()
