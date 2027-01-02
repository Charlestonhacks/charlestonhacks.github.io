#!/usr/bin/env python3
"""The Clubhouse's one screen, and the two things to make, in Chromium: phone and desktop, guest and member, with synthetic data.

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
import clubhouse_guestbook_preview as gp  # noqa: E402  (its notes, and the recording fake database)
import clubhouse_yarnwall_preview as yp  # noqa: E402  (its people)
from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PORT = 3312
cp.BASE = f'http://localhost:{PORT}'
URL = cp.BASE + '/clubhouse/'
check = cp.check
soon = (datetime.now(timezone.utc) + timedelta(days=3)).strftime('%Y-%m-%dT%H:%M:%SZ')
EVENTS = {'events': [{'title': 'Synthetic Coffee', 'link': 'https://www.meetup.com/synthetic/events/222/', 'startDate': soon, 'location': 'Synthetic Cafe'},
                     {'title': 'CharlestonHacks Presents: Show & Tell', 'link': 'https://www.meetup.com/charlestonhacks/events/111/', 'startDate': soon, 'location': 'Synthetic Venue'}]}
NEED = {**cp.NEED, 'expires_at': '2999-01-01T00:00:00Z'}
VISITOR = {'session': None, 'users': {'ok-code': {'id': '00000000-0000-4000-8000-000000000001'}}, 'tables': {'published_community_needs': [NEED], 'community': {'name': 'Ada Test', 'is_disabled': False}}}
MEMBER = {**VISITOR, 'session': {'user': {'id': gp.USER}}, 'tables': {**VISITOR['tables'], 'community': {'id': yp.ME, 'name': 'Ada Test', 'is_disabled': False}}, 'ws': {**yp.WS, 'bbs_messages': gp.BBS}}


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
                # Faults on the page under test. Two are expected: outside requests are blocked on purpose, and
                # older Chromium reports the News page's own inline styles when the adventure reads it for its stories.
                faults = []
                page.on('pageerror', lambda e: faults.append(str(e)))
                page.on('console', lambda m: faults.append(f"{m.text[:160]} at {m.location.get('url')}:{m.location.get('lineNumber')}") if m.type == 'error' and 'ERR_FAILED' not in m.text and not ('inline style' in m.text and '/clubhouse/real.js' in m.location.get('url', '')) else None)
                page.goto('about:blank'); page.goto(url); page.wait_for_timeout(700)
                return ctx, page, faults
            press = lambda page, name: page.locator('#home a:visible, #home button:visible').filter(has_text=name).first.click()
            shot = lambda page, name: page.screenshot(path=f'{shots}/{at}-{name}.png') if shots else None
            out = lambda page: page.locator('#out').inner_text()

            tall = lambda page: page.evaluate("[...document.querySelectorAll('#home a, #home button')].filter(e => e.getClientRects().length && !e.closest('p, .grid')).every(e => e.getBoundingClientRect().height >= 44)")
            above = lambda page, sel: page.locator(sel).bounding_box()['y'] + page.locator(sel).bounding_box()['height'] <= page.evaluate('innerHeight')
            ctx, page, errors = visit()
            page.locator('#homeAccountText', has_text='Sign in').wait_for(timeout=8000); page.locator('#homeEvent').wait_for()
            shot(page, 'guest')
            choices = [c for c in page.locator('#home main:visible a:visible, #home main:visible button:visible').evaluate_all("els => els.filter(e => !e.closest('#homeAsk')).map(e => e.id || e.textContent.trim())")]
            check(choices == ['homeAccount', 'homeFrame', 'Paint', 'Make a tune', 'loungeWrite', 'homeEvent', 'Sign in to see what people left'], f'{at}: one screen, three things ({choices})')
            check(above(page, '#homeEvent'), f'{at}: the picture, what to make and the next event are all in view before scrolling')
            check(tall(page), f'{at}: everything to press is at least 44px tall')
            check('Show & Tell' in page.inner_text('#homeEvent') and page.locator('#homeEvent').get_attribute('href') == 'https://www.meetup.com/charlestonhacks/events/111/' and page.locator('#homeEvent').get_attribute('target') == '_blank', f'{at}: the next CharlestonHacks event, with its own RSVP link')
            check('bbs_messages' not in page.evaluate('window.__tables') and 'connections' not in page.evaluate('window.__tables'), f'{at}: a guest reads nothing members left')
            for name in ('Paint', 'Make a tune'):
                press(page, name); page.wait_for_timeout(200); shot(page, 'guest-' + name.split()[-1])
                check(page.locator('#home h1:visible').inner_text() == name and page.evaluate('document.activeElement.tagName') == 'H1' and tall(page), f'{at}: {name} opens')
                press(page, 'Clubhouse'); page.wait_for_timeout(100)
            check(page.locator('#homeFrame').is_visible() and page.locator('dialog[open]').count() == 0, f'{at}: and leads back')
            press(page, 'Write a note'); page.wait_for_timeout(100)
            check(page.url.endswith('#account') and page.locator('#homeSignin').is_visible(), f'{at}: a guest who wants to write is led to sign in'); shot(page, 'account')
            page.go_back(); page.wait_for_timeout(80); page.goto(URL + '#play'); page.wait_for_timeout(300)
            check(page.locator('#cmd').is_visible() and not page.locator('#home').is_visible(), f'{at}: the text adventure is still at its own address')
            page.locator('#homeBtn').click(); page.wait_for_timeout(100)
            check(page.locator('#homeFrame').is_visible() and page.url.endswith('#home'), f'{at}: and Home leads back from it')
            check(not errors, f'{at}: no errors ({errors[:4]})')
            ctx.close()

            # A member: what people left, and a note of their own.
            ctx, page, errors = visit(MEMBER)
            page.locator('#loungeNotes li').first.wait_for(); shot(page, 'member')
            notes = page.locator('#loungeNotes li').all_inner_texts()
            check('Hello from Ada' in notes[0] and 'You,' in notes[0] and 'name not checked' in notes[2] and page.locator('#loungeNotes i, #loungeNotes b').count() == 0, f'{at}: notes are newest first, as plain text')
            press(page, 'Write a note'); page.fill('#loungeText', 'x' * 505)
            check(page.locator('#loungePost').is_disabled() and '5 characters too long' in page.inner_text('#loungeLeft'), f'{at}: the length limit is clear before posting')
            check(not page.locator('#loungeWrite').is_visible() and not page.locator('#loungeMore').is_visible(), f'{at}: buttons with nothing to do are put away')
            page.fill('#loungeText', 'Written in the Lounge'); shot(page, 'writing'); press(page, 'Post it'); page.wait_for_timeout(300)
            check(gp.writes(page) == [{'table': 'bbs_messages', 'row': {'user_id': gp.USER, 'username': 'Ada Test', 'text': 'Written in the Lounge'}}] and 'Written in the Lounge' in page.locator('#loungeNotes li').first.inner_text() and page.locator('dialog[open]').count() == 0, f'{at}: a note is posted once, in place')
            page.goto(URL + '#account'); page.wait_for_timeout(200); press(page, 'Help write the newsletter'); page.wait_for_timeout(200)
            check(page.locator('.newsletter-desk').is_visible(), f'{at}: members can open the newsletter desk')
            page.keyboard.press('Escape')

            # Paint: one finger, one step of Undo; hang it; it is in the Lounge as a picture, and can be added to.
            page.goto(URL + '#paint'); page.wait_for_timeout(300)
            cell = lambda i: page.locator('#paintGrid .cell').nth(i).bounding_box(); values = lambda kind: page.evaluate(f"[...document.querySelectorAll('#{kind}Grid .cell')].map(b => +b.dataset.v)")
            a, z = cell(24), cell(35); page.mouse.move(a['x'] + 9, a['y'] + 9); page.mouse.down(); page.mouse.move(z['x'] + 9, z['y'] + 9, steps=24); page.mouse.up()
            check(sum(v == 3 for v in values('paint')) == 12, f'{at}: dragging paints a row')
            page.locator('.pot[aria-label="sky"]').click(); page.locator('#paintGrid .cell').nth(60).click(); page.locator('#paintUndo').click()
            check(values('paint')[60] == 0 and sum(values('paint')) == 36, f'{at}: Undo takes back one press')
            page.locator('#paintGrid .cell').nth(60).focus(); page.keyboard.press('ArrowRight'); page.keyboard.press('Enter'); drawn = values('paint')
            check(drawn[61] == 7, f'{at}: the keyboard paints too'); page.evaluate("document.querySelectorAll('#paintGrid .cell')[100].click()"); once = values('paint')[100]; page.locator('#paintUndo').click()
            check(once == 7 and values('paint') == drawn, f'{at}: so does a plain click, as a screen reader sends'); shot(page, 'paint')
            page.reload(); page.wait_for_timeout(700); check(values('paint') == drawn, f'{at}: a reload keeps the picture')
            page.evaluate("document.getElementById('paintHang').click(); document.getElementById('paintClear').click()"); page.wait_for_timeout(700)  # cleared while it was being hung
            row = gp.writes(page)[-1]['row']['text']; sent = row.split('#paint=')[1]
            check(page.locator('#homeFrame').is_visible() and "It's up" in page.inner_text('#homeCaption') and page.locator('#homeFrameArt rect').count() == 13, f'{at}: hanging a picture goes to the Lounge, where it is in the frame'); shot(page, 'hung')
            check(row.startswith('I painted this in the Clubhouse: https://charlestonhacks.com/clubhouse/#paint='), f'{at}: as an ordinary note')
            first = page.locator('#loungeNotes li').first
            check(first.locator('svg.piece rect').count() == 13 and 'https:' not in first.inner_text() and tall(page), f'{at}: and among what people left, as a picture, not a link')
            page.locator('#homeFrame').click(); page.wait_for_timeout(300)
            check(values('paint') == drawn and sent == page.evaluate("sessionStorage.getItem('ch:clubhouse:making:paint')") and page.url.endswith('#paint'), f'{at}: pressing the frame starts from that picture, as it was when Hang was pressed')
            press(page, 'Clubhouse'); page.wait_for_timeout(300); check('You painted this' in page.inner_text('#homeCaption'), f'{at}: the frame says who painted it')
            page.evaluate("window.__fake.ws.bbs_messages = window.__fake.ws.bbs_messages.filter(m => !m.text.includes('#paint='))")
            press(page, 'Paint'); page.wait_for_timeout(200); press(page, 'Clubhouse'); page.wait_for_timeout(500)
            check(page.locator('#loungeNotes svg.piece').count() == 0 and page.locator('#homeFrame').get_attribute('href') == '#paint', f'{at}: a picture a moderator took down leaves the frame and the list on the next visit')

            # A tune: squares on, play, follow along, stop; leaving the room stops it.
            page.goto(URL + '#tune'); page.wait_for_timeout(300)
            for i in (0, 10, 20, 30, 56, 60): page.locator('#tuneGrid .cell').nth(i).click()
            check(sum(values('tune')) == 6, f'{at}: six squares make a tune'); page.locator('#tunePlay').click(); page.wait_for_timeout(500); shot(page, 'tune')
            check(page.inner_text('#tunePlay') == 'Stop' and page.locator('#tuneGrid .now').count() == 8, f'{at}: it plays and shows where it is')
            page.locator('#tuneClear').click(); page.wait_for_timeout(200); emptied = page.inner_text('#tunePlay'); page.locator('#tuneUndo').click()
            check(emptied == 'Play' and page.locator('#tunePlay').is_enabled() and page.locator('#tuneGrid .now').count() == 0, f'{at}: emptying a playing tune stops it'); page.locator('#tunePlay').click()
            page.locator('#tuneHang').click(); page.wait_for_timeout(700)
            if 'few seconds' in page.inner_text('#tuneStatus'): page.wait_for_timeout(11000); page.locator('#tuneHang').click(); page.wait_for_timeout(700)  # the board's own pause between posts
            check('tune is up' in page.inner_text('#homeCaption') and page.locator('#tunePlay').text_content() == 'Play' and page.locator('#tuneGrid .now').count() == 0, f'{at}: hanging a tune stops it and goes to the Lounge')
            tune = page.locator('#loungeNotes li').first.locator('.canvas'); tune.click(); page.wait_for_timeout(300); shot(page, 'hung-tune'); on = tune.get_attribute('aria-label'); tune.click(); page.wait_for_timeout(100)
            check(on == 'Stop the tune by you' and tune.get_attribute('aria-label') == 'Play the tune by you', f'{at}: a tune plays where it hangs, and stops')
            ctx.close(); ctx, page, errors = visit(MEMBER)

            # Someone else signs in while a draft and notes are open.
            page.locator('#loungeNotes li').first.wait_for()
            press(page, 'Write a note'); page.fill('#loungeText', 'Only Ada\'s')
            page.evaluate("window.__fake.ws.delay = { bbs_messages: 60000 }; window.__fake.tables.community = { id: '77777777-7777-4777-8777-777777777777', name: 'Ben Test', is_disabled: false }; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
            page.wait_for_timeout(600)
            check(page.input_value('#loungeText') == '' and page.locator('#loungeNotes li').count() == 0, f'{at}: an account change leaves none of the first person\'s notes or draft')
            check(not errors, f'{at}: no errors as a member ({errors[:4]})')
            ctx.close()

            # The notes can't be read: it says so, and Try again works.
            ctx, page, errors = visit(MEMBER, URL + '#paint')
            page.evaluate('window.__fake.fail = true'); press(page, 'Clubhouse'); page.wait_for_timeout(300); shot(page, 'down')
            check("couldn't be read" in page.inner_text('#loungeStatus') and 'Nothing here yet' not in page.inner_text('#home'), f'{at}: a failed read is never shown as an empty Lounge')
            page.evaluate('window.__fake.fail = false'); press(page, 'Try again'); page.wait_for_timeout(300)
            check(page.locator('#loungeNotes li').count() == 3, f'{at}: Try again brings the notes')
            ctx.close()

            ctx, page, errors = visit(MEMBER)
            page.locator('#homeAccountText', has_text='Ada Test').wait_for()
            press(page, 'Ada Test'); press(page, 'Sign out'); page.wait_for_timeout(300)
            check(page.locator('#homeSignin').is_visible() and 'Signed out' in page.inner_text('#homeAuthNote'), f'{at}: signing out works')
            ctx.close()

            for start, lands in (('#account', '#home'), ('', '#loungeNotes'), ('#paint', '#paintGrid'), ('#play', '#app')):
                ctx, page, errors = visit({**MEMBER, 'session': None}, URL + start)
                ctx.route('https://provider.test/**', lambda r: r.fulfill(status=302, headers={'location': URL + '?code=ok-code'}))
                if start == '#play' and mobile: page.locator('#panelBtn').click()
                if start in ('', '#paint'): press(page, 'Sign in')
                page.locator('[data-auth="google"]:visible').click()
                page.wait_for_timeout(1200)
                check(page.locator(lands).is_visible() and page.locator('#homeAccountText').text_content() == 'Ada Test' and 'code=' not in page.url, f'{at}: signing in from {start or "home"} comes back to {lands}')
                ctx.close()

            for address, what in (('#event=5b36eeb2-2d37-4d0e-b357-bdb7d0752144', '#eventReturnCard'), ('?coop=1', '#cmd'), ('#desk', '#homeFrame'), ('#porch', '#homeFrame')):
                ctx, page, errors = visit(url=URL + address)
                check(page.locator(what).is_visible() and page.locator('#home').is_visible() == (address in ('#desk', '#porch')), f'{at}: {address} still opens what it did')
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
            page.locator('.home-make a', has_text='Paint').click(); page.go_back(); page.wait_for_timeout(80)
            page.locator('#loungeWrite').click(); page.wait_for_timeout(200)
            names = [h['en'] for h in sent]
            if not consent:
                check(not sent, f'no counts without a yes ({names})')
                page.goto('https://charlestonhacks.com/clubhouse/#home'); page.locator('#homeAsk button', has_text='No thanks').click()
                check(not page.locator('#homeAsk').is_visible() and page.evaluate("localStorage.getItem('ch:clubhouse:analytics:v1')") == 'denied', 'the Clubhouse asks once, quietly, and takes no for an answer')
                page.evaluate("location.hash = '#account'"); page.wait_for_timeout(100)
                check('counts are off' in page.inner_text('#usageText') and page.locator('#home [data-usage="yes"]:visible').inner_text() == 'Turn on' and not sent, 'and Settings can change it later')
            else:
                check([n for n in names if n.startswith(('home_', 'play_'))] == ['play_mural', 'home_guestbook'], f'after a yes, each press is counted once ({names})')
                check(all(h['dl'] == 'https://charlestonhacks.com/clubhouse/' and not [k for h_ in [h] for k in h_ if k.startswith('ep.')] for h in sent if h['en'].startswith(('home_', 'play_'))), 'and nothing travels with it')
            ctx.close()

        # Someone sent a link: a visitor opens it, adds to it, and can send it on, but not hang it.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS, mobile=True)
        page.goto('about:blank'); page.goto(URL + '#tune=' + 'gAAAAAAAAAA'); page.wait_for_timeout(700)
        check(page.locator('#tuneGrid .cell').first.get_attribute('data-v') == '1' and 'Someone made this' in page.inner_text('#tuneStatus') and page.locator('#tuneSend').is_enabled() and not page.locator('#tuneHang').is_visible() and page.locator('#home a:visible', has_text='Sign in to hang it').count() == 1, 'a tune sent by a friend opens for a visitor')
        ctx.close()

        # The smallest phones: nothing sideways, on home or in the adventure's status bar with its Home button.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS, mobile=True)
        page.set_viewport_size({'width': 320, 'height': 568})
        for hash_ in ('', '#paint', '#tune', '#account', '#play'):
            page.goto('about:blank'); page.goto(URL + hash_); page.wait_for_timeout(500)
            wide = page.evaluate("['home', 'status'].map(i => document.getElementById(i)).filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map(e => e.id)")
            hidden = page.evaluate("[...document.querySelectorAll('#status button, #status a')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth).length")
            check(not wide and not hidden, f'320px {hash_ or "home"}: nothing runs off the side {wide}')
            if shots:
                page.screenshot(path=f'{shots}/small-{hash_[1:] or "home"}.png')
        ctx.close()

        # The script fails to load: the screen says so, and its link still leads somewhere.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS)
        ctx.route('**/clubhouse/engine.js*', lambda r: r.abort())
        page.goto('about:blank'); page.goto(URL + '#paint'); page.wait_for_timeout(700)
        check("couldn't start" in page.inner_text('#home'), 'a failed start is explained on Paint')
        page.locator('#home a:visible', has_text='Clubhouse').click(); check(page.locator('#homeProblem').is_visible(), 'and on home')
        page.locator('#homeProblem a').click(); page.wait_for_url('**/bbs.html*')
        check(True, 'whose link still works')
        b.close()
    print(f'{len(cp.FAILS)} failed')
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
