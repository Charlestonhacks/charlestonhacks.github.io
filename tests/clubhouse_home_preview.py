#!/usr/bin/env python3
"""The Clubhouse's deck of cards in Chromium: phone and desktop, guest and member, with synthetic data.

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
            facing = lambda page: page.evaluate("document.querySelector('#deckDots [aria-current]').dataset.go")
            centred = lambda page, name: page.evaluate(f"(() => {{ const r = document.querySelector('[data-card={name}]').getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 3 }})()")
            def turn(page, name):
                page.evaluate(f"location.hash = '#{name}'")
                for _ in range(40):
                    page.wait_for_timeout(80)
                    if centred(page, name): break
                page.wait_for_timeout(250)
            # Painting squares, colors and dots are smaller than a fingertip by design; the arrows and a drag do the same.
            tall = lambda page: page.evaluate("[...document.querySelectorAll('#home a, #home button')].filter(e => e.getClientRects().length && !e.closest('p, .grid, .pots, #loungeStrip')).filter(e => e.offsetHeight < 44).map(e => e.id || e.textContent)")
            fits = lambda page: page.evaluate("[...document.querySelectorAll('.in')].filter(e => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1).map(e => e.parentNode.id)")
            full = lambda page, name: page.evaluate(f"(() => {{ const r = document.querySelector('#{name}Card .in').getBoundingClientRect(); return r.top >= 0 && r.top < 12 && r.bottom <= innerHeight && r.bottom > innerHeight - 12 && r.left >= 0 && r.right <= innerWidth && r.width > Math.min(innerWidth - 20, 640) }})()")
            CARDS = ['home', 'lounge', 'paint', 'tune', 'next', 'people', 'help', 'news', 'adventure']
            ctx, page, errors = visit()
            page.locator('#homeAccountText', has_text='Sign in').wait_for(timeout=8000); page.locator('#homeEvent').wait_for()
            shot(page, 'guest'); steps = page.evaluate('history.length')
            check(facing(page) == 'home' and centred(page, 'home') and page.locator('#deckNext').is_visible() and page.evaluate("document.getElementById('home').scrollWidth <= innerWidth"), f'{at}: an ordinary visit opens on the cover')
            check(page.evaluate("document.getElementById('deckNext').getBoundingClientRect().bottom <= innerHeight && document.querySelector('.cover').getBoundingClientRect().top >= 0"), f'{at}: the whole card and the arrows fit the screen')
            page.locator('.cover').click(); page.wait_for_timeout(900)
            seen = [facing(page)]
            for _ in CARDS[2:]:
                page.locator('#deckNext').click(); page.wait_for_timeout(700); seen.append(facing(page)); shot(page, 'guest-' + seen[-1])
                check(centred(page, seen[-1]) and page.evaluate("document.activeElement.closest('[data-card]')?.dataset.card") == seen[-1], f'{at}: the arrow deals {seen[-1]}')
            check(seen == CARDS[1:] and page.locator('#deckNext').is_disabled() and page.url.endswith('#adventure') and page.evaluate('history.length') == steps, f'{at}: the cover opens the deck, and dealing through it adds nothing to Back ({seen})')
            check(not tall(page), f'{at}: everything to press is at least 44px tall ({tall(page)})'); check(not fits(page), f'{at}: nothing runs off a card ({fits(page)})')
            page.keyboard.press('ArrowLeft'); page.wait_for_timeout(700); check(facing(page) == 'news', f'{at}: so do the arrow keys')
            if mobile:
                finger = ctx.new_cdp_session(page); y = page.locator('#deck').bounding_box()['y'] + 330
                def swipe(start, end):
                    touch = lambda kind, x=None: finger.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [] if x is None else [{'x': x, 'y': y}]})
                    touch('touchStart', start)
                    for k in range(1, 11): touch('touchMove', start + (end - start) * k / 10); page.wait_for_timeout(16)
                    touch('touchEnd'); page.wait_for_timeout(1000)
                swipe(100, 320); back = facing(page); swipe(320, 100)
                check(back == 'help' and facing(page) == 'news' and centred(page, 'news') and page.url.endswith('#news') and page.evaluate('history.length') == steps, f'{at}: and a swipe, both ways ({back}, {facing(page)})')
            page.locator('#deckDots [data-go="next"]').click(); page.wait_for_timeout(1200)
            check(centred(page, 'next') and page.inner_text('#nextTitle').endswith('Show & Tell') and page.locator('#homeEvent').get_attribute('href') == 'https://www.meetup.com/charlestonhacks/events/111/' and page.locator('#homeEvent').get_attribute('target') == '_blank', f'{at}: a dot goes straight to the next CharlestonHacks event, with its own RSVP link')
            check('Synthetic need' in page.inner_text('#helpTitle') and page.locator('#helpGo').get_attribute('href') == NEED['action_url'], f'{at}: Lend a hand shows a real published need')
            turn(page, 'news'); page.locator('#newsRead').wait_for(); title = page.inner_text('#newsTitle'); page.locator('#newsRead').click(); page.wait_for_timeout(300); shot(page, 'news-read')
            check(full(page, 'news'), f'{at}: a newsletter fills the screen')
            page.keyboard.press('ArrowRight'); page.mouse.wheel(600, 0); page.wait_for_timeout(500)
            check(facing(page) == 'news' and full(page, 'news') and page.evaluate("document.querySelector('.deck-nav').inert && document.querySelector('.home-head').inert"), f'{at}: and the deck waits behind it')
            check(title and len(page.inner_text('#newsText')) > 400 and page.locator('dialog[open]').count() == 0 and not fits(page), f'{at}: a newsletter is read on its card')
            page.locator('#newsNext').click(); older = page.inner_text('#newsTitle'); page.locator('#newsRead').click()
            check(older != title and not page.locator('#newsText').is_visible() and centred(page, 'news') and not page.evaluate("document.querySelector('.deck-nav').inert"), f'{at}: older ones too, and it goes back into the deck')
            check('bbs_messages' not in page.evaluate('window.__tables') and 'connections' not in page.evaluate('window.__tables'), f'{at}: a guest reads nothing members left, and nobody\'s people')
            turn(page, 'lounge'); page.locator('#loungeCard a', has_text='Sign in').click(); page.wait_for_timeout(200); shot(page, 'account')
            check(page.url.endswith('#account') and page.locator('#homeSignin').is_visible() and not page.locator('#deck').is_visible(), f'{at}: the Lounge leads a guest to sign in')
            page.go_back(); page.wait_for_timeout(300); check(facing(page) == 'lounge' and centred(page, 'lounge'), f'{at}: and Back returns to the same card')
            turn(page, 'adventure'); page.locator('#adventureCard .go').click(); page.wait_for_timeout(300); shot(page, 'adventure')
            check(page.locator('#cmd').is_visible() and not page.locator('#home').is_visible(), f'{at}: the adventure opens from its card')
            page.locator('#homeBtn').click(); page.wait_for_timeout(300)
            check(page.locator('#deck').is_visible() and facing(page) == 'home' and centred(page, 'home'), f'{at}: and Home leads back to the deck')
            page.goto(URL + '#porch'); page.wait_for_timeout(1500); check(facing(page) == 'next' and centred(page, 'next'), f'{at}: an old address opens the card that took its place')
            check(not errors, f'{at}: no errors ({errors[:4]})')
            ctx.close()

            # A member: what people left, and a note of their own.
            ctx, page, errors = visit(MEMBER, URL + '#lounge')
            page.locator('#loungeStrip .scrap').first.wait_for(); shot(page, 'member'); check(not fits(page), f'{at}: a member\'s cards fit too ({fits(page)})')
            page.locator('#loungeAll').click(); page.wait_for_timeout(300); notes = page.locator('#loungeNotes li').all_inner_texts(); shot(page, 'all'); check(full(page, 'lounge'), f'{at}: See all fills the screen')
            check('Hello from Ada' in notes[0] and 'You,' in notes[0] and 'name not checked' in notes[2] and page.locator('#loungeNotes i, #loungeNotes b').count() == 0, f'{at}: See all shows notes newest first, as plain text')
            check(not page.locator('#loungeMore').is_visible(), f'{at}: buttons with nothing to do are put away')
            page.locator('#loungeWrite').click(); page.fill('#loungeText', 'x' * 505)
            check(page.locator('#loungePost').is_disabled() and '5 characters too long' in page.inner_text('#loungeLeft') and not fits(page), f'{at}: the length limit is clear before posting')
            page.keyboard.press('Escape'); page.wait_for_timeout(50); put = not page.locator('#loungeText').is_visible(); page.locator('#loungeWrite').click(); page.wait_for_timeout(300); check(put and page.input_value('#loungeText') == 'x' * 505 and full(page, 'lounge'), f'{at}: Escape puts the note down without losing it')
            page.fill('#loungeText', 'Written in the Lounge'); shot(page, 'writing'); page.keyboard.press('ArrowRight'); page.wait_for_timeout(200)
            check(facing(page) == 'lounge', f'{at}: arrow keys in the box move the cursor, not the deck')
            page.locator('#loungePost').click(); page.wait_for_timeout(300)
            check(gp.writes(page) == [{'table': 'bbs_messages', 'row': {'user_id': gp.USER, 'username': 'Ada Test', 'text': 'Written in the Lounge'}}] and 'Written in the Lounge' in page.locator('#loungeStrip .scrap').first.inner_text() and 'Posted' in page.inner_text('#loungeStatus') and not fits(page), f'{at}: a note is posted once, and is under the frame ({fits(page)})')
            turn(page, 'people'); page.locator('#peopleMap .yarn').first.wait_for(); people = page.locator('#peopleList').text_content(); shot(page, 'people')
            check('Grace' in people and 'Linus' in people and 'Hidden Person' not in people and page.locator('#peopleMap .pin').count() == 3, f'{at}: your people are on the map, not hidden ones')
            page.locator('#peopleMap .pin').first.click(); check('Grace' in page.inner_text('#peopleSaid'), f'{at}: pressing a face says who it is')
            page.goto(URL + '#account'); page.wait_for_timeout(200); press(page, 'Help write the newsletter'); page.wait_for_timeout(200)
            check(page.locator('.newsletter-desk').is_visible(), f'{at}: members can open the newsletter desk')
            page.keyboard.press('Escape')

            # Paint: one finger, one step of Undo; hang it; it is in the Lounge as a picture, and can be added to.
            page.goto(URL + '#paint'); page.wait_for_timeout(500)
            cell = lambda i: page.locator('#paintGrid .cell').nth(i).bounding_box(); values = lambda kind: page.evaluate(f"[...document.querySelectorAll('#{kind}Grid .cell')].map(b => +b.dataset.v)")
            a, z = cell(24), cell(35); page.mouse.move(a['x'] + 9, a['y'] + 9); page.mouse.down(); page.mouse.move(z['x'] + 9, z['y'] + 9, steps=24); page.mouse.up()
            check(sum(v == 3 for v in values('paint')) == 12, f'{at}: dragging paints a row')
            page.locator('.pot[aria-label="sky"]').click(); page.locator('#paintGrid .cell').nth(60).click(); page.locator('#paintUndo').click()
            check(values('paint')[60] == 0 and sum(values('paint')) == 36, f'{at}: Undo takes back one press')
            page.locator('#paintGrid .cell').nth(60).focus(); page.keyboard.press('ArrowRight'); page.keyboard.press('Enter'); drawn = values('paint')
            check(drawn[61] == 7, f'{at}: the keyboard paints too'); page.evaluate("document.querySelectorAll('#paintGrid .cell')[100].click()"); once = values('paint')[100]; page.locator('#paintUndo').click()
            check(once == 7 and values('paint') == drawn, f'{at}: so does a plain click, as a screen reader sends'); shot(page, 'paint')
            page.reload(); page.wait_for_timeout(700); check(values('paint') == drawn, f'{at}: a reload keeps the picture')
            page.evaluate("document.getElementById('paintHang').click(); document.getElementById('paintClear').click()"); page.wait_for_timeout(1400)  # cleared while it was being hung
            row = gp.writes(page)[-1]['row']['text']; sent = row.split('#paint=')[1]
            check(facing(page) == 'lounge' and centred(page, 'lounge') and "It's up" in page.inner_text('#homeCaption') and page.locator('#homeFrameArt rect').count() == 13, f'{at}: hanging a picture goes to the Lounge, where it is in the frame'); shot(page, 'hung')
            check(row.startswith('I painted this in the Clubhouse: https://charlestonhacks.com/clubhouse/#paint='), f'{at}: as an ordinary note')
            page.locator('#loungeAll').click(); first = page.locator('#loungeNotes li').first
            check(first.locator('svg.piece rect').count() == 13 and 'https:' not in first.inner_text(), f'{at}: and among what people left, as a picture, not a link'); page.locator('#loungeAll').click()
            page.locator('#homeFrame').click(); page.wait_for_timeout(900)
            check(values('paint') == drawn and sent == page.evaluate("sessionStorage.getItem('ch:clubhouse:making:paint')") and page.url.endswith('#paint'), f'{at}: pressing the frame starts from that picture, as it was when Hang was pressed')
            turn(page, 'lounge'); page.wait_for_timeout(300); check('You painted this' in page.inner_text('#homeCaption'), f'{at}: the frame says who painted it')
            page.evaluate("window.__fake.ws.bbs_messages = window.__fake.ws.bbs_messages.filter(m => !m.text.includes('#paint='))")
            turn(page, 'paint'); turn(page, 'lounge'); page.wait_for_timeout(500)
            check(page.locator('#loungeNotes svg.piece').count() == 0 and page.locator('#homeFrame').get_attribute('href') == '#paint', f'{at}: a picture a moderator took down leaves the frame and the list on the next visit')

            # A tune: squares on, play, follow along, stop; leaving the room stops it.
            page.goto(URL + '#tune'); page.wait_for_timeout(900)
            for i in (0, 10, 20, 30, 56, 60): page.locator('#tuneGrid .cell').nth(i).click()
            check(sum(values('tune')) == 6, f'{at}: six squares make a tune'); page.locator('#tunePlay').click(); page.wait_for_timeout(500); shot(page, 'tune')
            check(page.inner_text('#tunePlay') == 'Stop' and page.locator('#tuneGrid .now').count() == 8, f'{at}: it plays and shows where it is')
            page.locator('#tuneClear').click(); page.wait_for_timeout(200); emptied = page.inner_text('#tunePlay'); page.locator('#tuneUndo').click()
            check(emptied == 'Play' and page.locator('#tunePlay').is_enabled() and page.locator('#tuneGrid .now').count() == 0, f'{at}: emptying a playing tune stops it'); page.locator('#tunePlay').click()
            page.locator('#tuneHang').click(); page.wait_for_timeout(1400)
            if 'few seconds' in page.inner_text('#tuneStatus'): page.wait_for_timeout(11000); page.locator('#tuneHang').click(); page.wait_for_timeout(1400)  # the board's own pause between posts
            check('tune is up' in page.inner_text('#homeCaption') and page.locator('#tunePlay').text_content() == 'Play' and page.locator('#tuneGrid .now').count() == 0, f'{at}: hanging a tune stops it and goes to the Lounge')
            tune = page.locator('#loungeStrip .canvas').first; tune.click(); page.wait_for_timeout(300); shot(page, 'hung-tune'); on = tune.get_attribute('aria-label'); tune.click(); page.wait_for_timeout(100)
            check(on == 'Stop the tune by you' and tune.get_attribute('aria-label') == 'Play the tune by you', f'{at}: a tune plays where it hangs, and stops')
            ctx.close(); ctx, page, errors = visit(MEMBER, URL + '#lounge')

            # Someone else signs in while a draft and notes are open.
            page.locator('#loungeStrip .scrap').first.wait_for()
            page.locator('#loungeWrite').click(); page.fill('#loungeText', 'Only Ada\'s')
            page.evaluate("window.__fake.ws.delay = { bbs_messages: 60000 }; window.__fake.tables.community = { id: '77777777-7777-4777-8777-777777777777', name: 'Ben Test', is_disabled: false }; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
            page.wait_for_timeout(600)
            check(page.input_value('#loungeText') == '' and page.locator('#loungeNotes li').count() == 0, f'{at}: an account change leaves none of the first person\'s notes or draft')
            check(not errors, f'{at}: no errors as a member ({errors[:4]})')
            ctx.close()

            # The notes can't be read: it says so, and Try again works.
            ctx, page, errors = visit(MEMBER, URL + '#paint')
            page.evaluate('window.__fake.fail = true'); turn(page, 'lounge'); page.wait_for_timeout(300); shot(page, 'down')
            check("couldn't be read" in page.inner_text('#loungeStatus') and 'Nothing here yet' not in page.inner_text('#home'), f'{at}: a failed read is never shown as an empty Lounge')
            page.evaluate('window.__fake.fail = false'); page.locator('#loungeStatus button').click(); page.wait_for_timeout(300)
            check(page.locator('#loungeNotes li').count() == 3, f'{at}: Try again brings the notes')
            ctx.close()

            ctx, page, errors = visit(MEMBER)
            page.locator('#homeAccountText', has_text='Ada Test').wait_for()
            page.locator('#homeAccount').click(); press(page, 'Sign out'); page.wait_for_timeout(300)
            check(page.locator('#homeSignin').is_visible() and 'Signed out' in page.inner_text('#homeAuthNote'), f'{at}: signing out works')
            ctx.close()

            for start, lands in (('#account', 'home'), ('', 'home'), ('#paint', 'paint'), ('#lounge', 'lounge'), ('#play', '#app')):
                ctx, page, errors = visit({**MEMBER, 'session': None}, URL + start)
                ctx.route('https://provider.test/**', lambda r: r.fulfill(status=302, headers={'location': URL + '?code=ok-code'}))
                if start == '#play' and mobile: page.locator('#panelBtn').click()
                if start not in ('#account', '#play'): page.locator('#homeAccount').click()
                page.locator('[data-auth="google"]:visible').click()
                page.wait_for_timeout(1200)
                check((page.locator(lands).is_visible() if lands[0] == '#' else facing(page) == lands and centred(page, lands)) and page.locator('#homeAccountText').text_content() == 'Ada Test' and 'code=' not in page.url, f'{at}: signing in from {start or "home"} comes back to {lands}')
                ctx.close()

            for address, what in (('#event=5b36eeb2-2d37-4d0e-b357-bdb7d0752144', '#eventReturnCard'), ('?coop=1', '#cmd'), ('#desk', '#deck'), ('#porch', '#homeEvent')):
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
            page.evaluate("location.hash = '#news'"); page.locator('#newsRead').click(); page.evaluate("location.hash = '#adventure'"); page.locator('#adventureCard .go').click(); page.wait_for_timeout(300)
            names = [h['en'] for h in sent]
            if not consent:
                check(not sent, f'no counts without a yes ({names})')
                page.goto('https://charlestonhacks.com/clubhouse/#home'); page.locator('#homeAsk button', has_text='No thanks').click()
                check(not page.locator('#homeAsk').is_visible() and page.evaluate("localStorage.getItem('ch:clubhouse:analytics:v1')") == 'denied', 'the Clubhouse asks once, quietly, and takes no for an answer')
                page.evaluate("location.hash = '#account'"); page.wait_for_timeout(100)
                check('counts are off' in page.inner_text('#usageText') and page.locator('#home [data-usage="yes"]:visible').inner_text() == 'Turn on' and not sent, 'and Settings can change it later')
            else:
                check([n for n in names if n.startswith(('home_', 'play_'))] == ['home_news', 'play_adventure'], f'after a yes, each press is counted once ({names})')
                check(all(h['dl'] == 'https://charlestonhacks.com/clubhouse/' and not [k for h_ in [h] for k in h_ if k.startswith('ep.')] for h in sent if h['en'].startswith(('home_', 'play_'))), 'and nothing travels with it')
            ctx.close()

        # Someone sent a link: a visitor opens it, adds to it, and can send it on, but not hang it.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS, mobile=True)
        page.goto('about:blank'); page.goto(URL + '#tune=' + 'gAAAAAAAAAA'); page.wait_for_timeout(700)
        check(page.locator('#tuneGrid .cell').first.get_attribute('data-v') == '1' and 'Someone made this' in page.inner_text('#tuneStatus') and page.locator('#tuneSend').is_enabled(), 'a tune sent by a friend opens for a visitor')
        page.locator('#tuneHang').click(); page.wait_for_timeout(200)
        check(page.locator('#homeSignin').is_visible() and page.evaluate("sessionStorage.getItem('ch:clubhouse:making:tune')") == 'gAAAAAAAAAA', 'hanging it asks them to sign in, and keeps it meanwhile')
        ctx.close()

        # A visitor sees the newest art, without names; where the database can't offer it yet, the heart.
        face = 'A' * 20 + 'kkkk' + 'A' * 48
        ctx, page, errors, _ = cp.page_for(b, {**VISITOR, 'art': [{'kind': 'paint', 'code': face}, {'kind': 'tune', 'code': 'gAAAAAAAAAA'}, {'kind': 'paint', 'code': 'nonsense'}]}, events=EVENTS, mobile=True)
        page.goto('about:blank'); page.goto(URL + '#lounge'); page.locator('#artStrip .canvas').wait_for(); page.wait_for_timeout(300)
        if shots: page.screenshot(path=f'{shots}/visitor-art.png')
        check(page.inner_text('#homeCaption') == 'A member painted this.' and not fits(page) and page.locator('#artStrip .canvas').bounding_box()['width'] < 60 and page.locator('#artStrip .canvas').count() == 1 and page.locator('#homeFrame').get_attribute('href') == '#paint=' + face and 'bbs_messages' not in page.evaluate('window.__tables'), 'a visitor sees the newest art in the Lounge, and no notes')
        page.locator('#homeFrame').click(); page.wait_for_timeout(900)
        check(page.url.endswith('#paint') and page.locator('#paintHang').is_enabled() and 'without your name' in page.inner_text('#paintIdea'), 'can add to it, and is told who would see it')
        ctx.close()

        # Signed in, but without a member profile: hanging says what is missing instead of asking to sign in again.
        ctx, page, errors, _ = cp.page_for(b, {**MEMBER, 'tables': {**MEMBER['tables'], 'community': None}}, events=EVENTS, mobile=True)
        page.goto('about:blank'); page.goto(URL + '#paint'); page.wait_for_timeout(900)
        page.locator('#paintGrid .cell').nth(5).click(); page.locator('#paintHang').click(); page.wait_for_timeout(200)
        check(page.url.endswith('#paint') and page.locator('#paintStatus a', has_text='finish your profile').is_visible() and not gp.writes(page), 'someone without a profile is led to finish it')
        ctx.close()

        # The smallest phones: nothing sideways, on home or in the adventure's status bar with its Home button.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS, mobile=True)
        page.set_viewport_size({'width': 320, 'height': 568})
        for hash_ in ('', '#lounge', '#paint', '#tune', '#next', '#people', '#help', '#news', '#account', '#play'):
            page.goto('about:blank'); page.goto(URL + hash_); page.wait_for_timeout(500)
            wide = page.evaluate("['home', 'status'].map(i => document.getElementById(i)).filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map(e => e.id)")
            hidden = page.evaluate("[...document.querySelectorAll('#status button, #status a')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth).length")
            off = page.evaluate("[...document.querySelectorAll('.in')].filter(e => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1).map(e => e.parentNode.id)")
            check(not wide and not hidden and not off, f'320px {off} {hash_ or "home"}: nothing runs off the side {wide}')
            if shots:
                page.screenshot(path=f'{shots}/small-{hash_[1:] or "home"}.png')
        ctx.close()

        # The script fails to load: the screen says so, and its link still leads somewhere.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS)
        ctx.route('**/clubhouse/engine.js*', lambda r: r.abort())
        page.goto('about:blank'); page.goto(URL + '#paint'); page.wait_for_timeout(700)
        check("couldn't start" in page.inner_text('#home'), 'a failed start is explained on Paint')
        check(page.locator('#homeProblem').is_visible() and page.locator('#deckNext').is_enabled(), 'and above the deck, which still deals')
        page.locator('#homeProblem a').click(); page.wait_for_url('**/bbs.html*')
        check(True, 'whose link still works')
        b.close()
    print(f'{len(cp.FAILS)} failed')
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
