#!/usr/bin/env python3
"""The Clubhouse home screen in Chromium: phone and desktop, guest and member, with synthetic data.

Serves the repository itself; every outside request is intercepted (clubhouse_preview.py's fakes).
Run: python3 tests/clubhouse_home_preview.py [--shots DIR]
"""
import argparse
import functools
import http.server
import json
import sys
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clubhouse_preview as cp  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PORT = 3312
cp.BASE = f'http://localhost:{PORT}'
URL = cp.BASE + '/clubhouse/'
check = cp.check
soon = (datetime.now(timezone.utc) + timedelta(days=3)).strftime('%Y-%m-%dT%H:%M:%SZ')
EVENTS = {'events': [{'title': 'CharlestonHacks Presents: Show & Tell', 'link': 'https://www.meetup.com/charlestonhacks/events/111/', 'startDate': soon, 'location': 'Synthetic Venue'}]}
NEED = {**cp.NEED, 'expires_at': '2999-01-01T00:00:00Z'}
VISITOR = {'session': None, 'users': {'ok-code': {'id': '00000000-0000-4000-8000-000000000001'}}, 'tables': {'published_community_needs': [NEED], 'community': {'name': 'Ada Test', 'is_disabled': False}}}
MEMBER = {**VISITOR, 'session': {'user': {'id': '00000000-0000-4000-8000-000000000001'}}}


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    shots = ap.parse_args().shots
    if shots:
        Path(shots).mkdir(parents=True, exist_ok=True)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        b = p.chromium.launch()
        for mobile in (True, False):
            at = 'phone' if mobile else 'desktop'

            def visit(fake=VISITOR, url=URL, **kw):
                ctx, page, _, _ = cp.page_for(b, fake, events=EVENTS, mobile=mobile, **kw)
                # Faults on the page under test. Two are expected: outside requests are blocked on purpose, and older
                # Chromium reports the News and newsletter pages' own inline styles when they are read for their stories.
                faults = []
                page.on('pageerror', lambda e: faults.append(str(e)))
                page.on('console', lambda m: faults.append(f"{m.text[:160]} at {m.location.get('url')}:{m.location.get('lineNumber')}")
                        if m.type == 'error' and 'ERR_FAILED' not in m.text and not ('inline style' in m.text and any(f in m.location.get('url', '') for f in ('/clubhouse/real.js', '/clubhouse/bulletinboard-view.js'))) else None)
                page.goto('about:blank'); page.goto(url); page.wait_for_timeout(700)
                return ctx, page, faults
            press = lambda page, name: page.locator('#home a:visible, #home button:visible').filter(has_text=name).first.click()
            shot = lambda page, name: page.screenshot(path=f'{shots}/{at}-{name}.png') if shots else None
            out = lambda page: page.locator('#out').inner_text()

            ctx, page, errors = visit()
            page.locator('#homeEventHint', has_text='Show & Tell').wait_for(timeout=8000)
            shot(page, 'home')
            choices = page.locator('#home a:visible, #home button:visible').all_inner_texts()
            check(page.locator('#home h1:visible').inner_text() == 'What brings you in?' and len(choices) == 8 and not page.locator('#app').is_visible(), f'{at}: an ordinary visit opens home, with 8 things to press ({len(choices)})')
            check(page.evaluate("(() => { const h = document.getElementById('home'); return h.scrollWidth <= innerWidth && h.scrollHeight <= h.clientHeight })()"), f'{at}: home fits the screen without scrolling')
            check(page.evaluate("[...document.querySelectorAll('#home a, #home button')].filter(e => e.getClientRects().length).every(e => e.getBoundingClientRect().height >= 44)"), f'{at}: everything to press is at least 44px tall')

            press(page, 'Say hello'); page.wait_for_timeout(200)
            check(page.locator('dialog#guestbook').is_visible() and not page.locator('#app').is_visible(), f'{at}: Say hello opens the Guestbook over home')
            page.keyboard.press('Escape'); page.wait_for_timeout(100)
            press(page, 'Attend an event')
            check(page.locator('#deskCalendar').is_visible() and 'Show & Tell' in page.inner_text('#deskEvents'), f'{at}: Attend an event opens the calendar')
            shot(page, 'events'); page.keyboard.press('Escape')
            press(page, 'Newsletters')
            check(page.locator('#bulletinBoardView').is_visible(), f'{at}: Newsletters opens the bulletin board')
            page.keyboard.press('Escape')
            press(page, 'Member Desk')
            check(page.locator('#deskDirectory').is_visible(), f'{at}: Member Desk opens the desk')
            page.keyboard.press('Escape')

            press(page, 'Find something to build'); page.wait_for_timeout(100); shot(page, 'build')
            check('Synthetic need' in page.inner_text('#homeNeeds') and page.locator('#homeNeeds a').get_attribute('href') == NEED['action_url'] and page.evaluate('document.activeElement.textContent') == 'Find something to build', f'{at}: Find something to build lists real published needs and moves focus to its heading')
            page.go_back(); page.wait_for_timeout(100)
            check(page.locator('#home h1:visible').inner_text() == 'What brings you in?', f'{at}: Back returns home')

            press(page, 'Explore the old clubhouse'); page.wait_for_timeout(100); shot(page, 'explore')
            press(page, 'Start the adventure'); page.wait_for_timeout(150); shot(page, 'adventure')
            check(page.locator('#cmd').is_visible() and not page.locator('#home').is_visible() and 'What should the characters call you?' in out(page), f'{at}: Start the adventure opens it at the beginning')
            page.locator('#homeBtn').click(); page.wait_for_timeout(100)
            check(page.locator('#home').is_visible() and page.url.endswith('#home'), f'{at}: Home leads back from the adventure')
            press(page, 'Explore the old clubhouse'); page.wait_for_timeout(80)
            press(page, 'Lantern Hour'); page.wait_for_timeout(150)
            check('THE LANTERN HOUR' in out(page) and page.locator('#cmd').is_visible(), f'{at}: Lantern Hour starts directly, for someone who has never played')
            page.goto(URL + '#explore'); page.wait_for_timeout(400)
            press(page, 'Sound Lab'); page.wait_for_timeout(200)
            check(page.locator('dialog#theremin').is_visible(), f'{at}: Sound Lab opens from the middle of Lantern Hour')
            check(not errors, f'{at}: no errors ({errors[:4]})')
            ctx.close()

            # Left at the question card, then a game from home: the question is put down, never answered with a command.
            ctx, page, errors = visit(url=URL + '#play')
            cp.type_cmds(page, ['enter', 'go to lounge', 'answer'])
            asked = 'Your answer? It stays in this browser.' in out(page)
            page.locator('#homeBtn').click(); press(page, 'Explore the old clubhouse'); page.wait_for_timeout(80)
            press(page, 'Sound Lab'); page.wait_for_timeout(250)
            saved = page.evaluate("JSON.parse(localStorage.getItem('ch:clubhouse:v2:guest')).state.answers")
            check(asked and page.locator('dialog#theremin').is_visible() and not saved, f'{at}: a game started from home never answers an open question ({saved})')
            ctx.close()

            for name, ok in (('Mural Studio', lambda pg: pg.locator('dialog[open]').count() == 1), ('Game cabinet', lambda pg: 'THE GAME CABINET' in out(pg)), ('Yarn Wall', lambda pg: pg.locator('#yarnwall').is_visible())):
                ctx, page, errors = visit(url=URL + '#explore')
                press(page, name); page.wait_for_timeout(300)
                check(ok(page) and not errors, f'{at}: {name} opens for a new visitor ({errors[:4]})')
                ctx.close()

            ctx, page, errors = visit(MEMBER)
            page.locator('#homeAccountText', has_text='Ada Test').wait_for(); shot(page, 'member')
            check('Sign the guestbook' in page.inner_text('#home'), f'{at}: a member sees their name and can sign the guestbook')
            press(page, 'Ada Test'); press(page, 'Sign out'); page.wait_for_timeout(300)
            check(page.locator('#homeSignin').is_visible() and 'Signed out' in page.inner_text('#homeAuthNote'), f'{at}: signing out works from home')
            ctx.close()

            for start, lands in (('#account', '#home'), ('#play', '#app')):
                ctx, page, errors = visit(url=URL + start)
                ctx.route('https://provider.test/**', lambda r: r.fulfill(status=302, headers={'location': URL + '?code=ok-code'}))
                if start == '#play' and mobile: page.locator('#panelBtn').click()
                page.locator('[data-auth="google"]:visible').click()
                page.wait_for_timeout(1200)
                check(page.locator(lands).is_visible() and page.locator('#homeAccountText').text_content() == 'Ada Test' and 'code=' not in page.url, f'{at}: signing in from {start} comes back to {lands}')
                ctx.close()

            for address, what in (('#event=5b36eeb2-2d37-4d0e-b357-bdb7d0752144', '#eventReturnCard'), ('?coop=1', '#cmd'), ('#desk', '#desk')):
                ctx, page, errors = visit(url=URL + address)
                check(page.locator(what).is_visible() and page.locator('#home').is_visible() == (address == '#desk'), f'{at}: {address} still opens what it did')
                ctx.close()

        # Counts: nothing without a yes; after one, the button's own event and nothing about the person. The collector
        # only runs on the live address, so these files answer for it here and Google is never reached.
        for consent in (None, 'granted'):
            ctx = b.new_context(); page = ctx.new_page(); sent = []
            def serve(r):
                url = urlparse(r.request.url)
                if url.hostname == 'www.google-analytics.com':
                    sent.append({k: v[0] for k, v in parse_qs(url.query).items()}); return r.fulfill(status=204, body='')
                if url.hostname == 'esm.sh': return r.fulfill(content_type='application/javascript', body=cp.FAKE_SUPABASE)
                f = ROOT / (url.path.lstrip('/') + ('index.html' if url.path.endswith('/') else ''))
                return r.fulfill(path=f) if url.hostname == 'charlestonhacks.com' and f.is_file() else r.abort()
            ctx.route('**/*', serve)
            ctx.add_init_script('window.__fake = ' + json.dumps(VISITOR) + ';' + ("localStorage.setItem('ch:clubhouse:analytics:v1','granted');" if consent else ''))
            page.goto('https://charlestonhacks.com/clubhouse/'); page.locator('#homeAccountText', has_text='Sign in').wait_for(); page.wait_for_timeout(300)
            page.locator('#home a:visible', has_text='Find something to build').click(); page.go_back(); page.wait_for_timeout(80)
            page.locator('#home a:visible', has_text='Explore the old clubhouse').click(); page.locator('#home a:visible', has_text='Lantern Hour').click(); page.wait_for_timeout(200)
            names = [h['en'] for h in sent]
            if not consent: check(not sent, f'no counts without a yes ({names})')
            else:
                check([n for n in names if n.startswith(('home_', 'play_'))] == ['home_build', 'home_explore', 'play_lantern_hour'], f'after a yes, each press is counted once ({names})')
                check(all(h['dl'] == 'https://charlestonhacks.com/clubhouse/' and not [k for h_ in [h] for k in h_ if k.startswith('ep.')] for h in sent if h['en'].startswith(('home_', 'play_'))), 'and nothing travels with it')
            ctx.close()

        # The smallest phones: nothing sideways, on home or in the adventure's status bar with its Home button.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS, mobile=True)
        page.set_viewport_size({'width': 320, 'height': 568})
        for hash_ in ('', '#build', '#explore', '#account', '#play'):
            page.goto('about:blank'); page.goto(URL + hash_); page.wait_for_timeout(500)
            wide = page.evaluate("['home', 'status'].map(i => document.getElementById(i)).filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map(e => e.id)")
            hidden = page.evaluate("[...document.querySelectorAll('#status button, #status a')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth).length")
            check(not wide and not hidden, f'320px {hash_ or "home"}: nothing runs off the side {wide}')
            if shots:
                page.screenshot(path=f'{shots}/small-{hash_[1:] or "home"}.png')
        ctx.close()

        # The adventure fails to load: home says so, and its links still lead somewhere.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS)
        ctx.route('**/clubhouse/engine.js*', lambda r: r.abort())
        page.goto('about:blank'); page.goto(URL); page.wait_for_timeout(700)
        check(page.locator('#homeProblem').is_visible(), 'a failed start is explained on home')
        page.locator('#home a:visible', has_text='Member Desk').click()
        check(page.locator('#desk').is_visible(), 'the Member Desk still opens')
        page.keyboard.press('Escape'); page.locator('#home a:visible', has_text='Say hello').click(); page.wait_for_url('**/bbs.html*')
        check(True, 'Say hello falls back to the community board')
        b.close()
    print(f'{len(cp.FAILS)} failed')
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
