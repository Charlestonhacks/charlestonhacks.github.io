#!/usr/bin/env python3
"""The Clubhouse building and its rooms in Chromium: phone and desktop, guest and member, with synthetic data.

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
import clubhouse_workshop_preview as wp  # noqa: E402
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

            heading = lambda page: page.locator('#home h1:visible').inner_text()
            ctx, page, errors = visit()
            page.locator('#homeAccountText', has_text='Sign in').wait_for(timeout=8000)
            shot(page, 'home')
            choices = page.locator('#home a:visible, #home button:visible').all_inner_texts()
            check('What brings you in?' in heading(page) and len(choices) == 13 and not page.locator('#app').is_visible(), f'{at}: an ordinary visit opens the first building, one swipe from the second ({len(choices)})')
            check(page.evaluate("(() => { const h = document.getElementById('home'); return h.scrollWidth <= innerWidth && h.scrollHeight <= h.clientHeight })()"), f'{at}: the building fits the screen without scrolling')
            check(page.evaluate("(() => { const s = document.getElementById('homeAccountText'); return s.scrollWidth <= s.clientWidth })()"), f'{at}: Sign in is not cut short')
            for name, room, says in (('Say hello', 'lounge', 'Sign in to read it'), ('Build something', 'workshop', 'Synthetic need'), ("See what's on", 'porch', 'Show & Tell'), ('Meet people', 'roof', 'Sign in to see'), ('Play', 'sandbox', 'Lantern Hour'), ('Say hello', 'lounge', 'Sign in')):
                press(page, name); page.wait_for_timeout(150); shot(page, 'guest-' + room)
                box = page.locator(f'[data-home-page="{room}"]')
                check(box.is_visible() and says in box.inner_text() and page.evaluate('document.activeElement.tagName') == 'H1' and page.url.endswith('#' + room), f'{at}: {name} goes into the {room}, without a window over it')
                check(page.evaluate("[...document.querySelectorAll('#home a, #home button')].filter(e => e.getClientRects().length && !e.closest('p')).every(e => e.getBoundingClientRect().height >= 44)"), f'{at}: everything to press in the {room} is at least 44px tall')
                page.go_back(); page.wait_for_timeout(80)
            check('What brings you in?' in heading(page) and page.locator('dialog[open]').count() == 0, f'{at}: Back returns to the building')
            check('bbs_messages' not in page.evaluate('window.__tables') and 'connections' not in page.evaluate('window.__tables'), f'{at}: a guest reads no notes or connections')
            check(page.evaluate("document.querySelector('[data-floor=more]').inert && !document.querySelector('[data-floor=home]').inert"), f'{at}: only the building in view can be reached with the keyboard')

            # Swipe to the second building, and back.
            floors = page.locator('#floors').bounding_box(); steps = page.evaluate('history.length')
            def swipe(start, end):
                touch = lambda kind, x=None: finger.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [] if x is None else [{'x': x, 'y': floors['y'] + 200}]})
                touch('touchStart', start)
                for k in range(1, 11): touch('touchMove', start + (end - start) * k / 10); page.wait_for_timeout(16)
                touch('touchEnd')
            if mobile:
                finger = ctx.new_cdp_session(page)
                swipe(300, 90); page.wait_for_timeout(900); swipe(90, 300); page.wait_for_timeout(900)
                check('What brings you in?' in heading(page) and page.evaluate('history.length') == steps, f'{at}: and a swipe the other way comes back')
                swipe(300, 90)
            else:
                page.locator('[data-floor-dot="more"]').click()
            page.wait_for_timeout(900); shot(page, 'second')
            second = page.locator('[data-floor="more"]')
            check('Take a look around' in heading(page) and page.url.endswith('#more') and abs(second.bounding_box()['x'] + second.bounding_box()['width'] - floors['x'] - floors['width'] + (20 if mobile else 24)) < 3, f'{at}: a swipe (or a dot) lands squarely on the second building')
            if mobile: check(page.evaluate('history.length') == steps, f'{at}: swiping adds nothing to Back')
            for name, room, says in (('Explore Charleston', 'charleston', 'Digital Corridor'), ('Catch up', 'news', 'In the press'), ('Pick a favorite', 'swag', 'T-shirt'), ('Help us grow', 'support', '501(c)(3)'), ('Stay in touch', 'follow', 'Write to us')):
                press(page, name); page.wait_for_timeout(500); shot(page, 'guest-' + room)
                box = page.locator(f'[data-home-page="{room}"]')
                check(box.is_visible() and says in box.inner_text(), f'{at}: {name} opens its own room')
                check(page.evaluate("[...document.querySelectorAll('#home a, #home button')].filter(e => e.getClientRects().length && !e.closest('p')).every(e => e.getBoundingClientRect().height >= 44)"), f'{at}: everything to press in the {room} room is at least 44px tall')
                press(page, 'Clubhouse'); page.wait_for_timeout(300)
                check('Take a look around' in heading(page), f'{at}: leaving the {room} room returns to the same building')
            press(page, 'Explore Charleston'); press(page, 'Show me another')
            check('Women in Tech' in page.inner_text('#harborPlaces') and page.locator('[data-place]:visible').count() == 1, f'{at}: one local place at a time')
            page.goto(URL + '#news'); page.locator('#newsEdition h2').wait_for(); titles = []
            for _ in range(page.evaluate("fetch('/newsletter-archive.html').then(r => r.text()).then(t => t.split('<article class=\"issue\"').length - 1)")):
                titles.append(page.inner_text('#newsEdition h2')); page.locator('#newsNext').click()
            check(len(set(titles)) == len(titles) >= 3 and page.inner_text('#newsEdition h2') == titles[0], f'{at}: every published newsletter can be reached, then the latest again ({len(titles)})')
            before = len(page.inner_text('#newsEdition'))
            press(page, 'Read it'); page.wait_for_timeout(200); shot(page, 'news-read')
            check(len(page.inner_text('#newsEdition')) > before * 3 and page.locator('#newsEdition h3').count() > 1 and page.locator('dialog[open]').count() == 0 and not page.locator('#bulletinBoardView').is_visible(), f'{at}: a newsletter is read right there, with no window to close')
            page.goto(URL + '#porch'); page.wait_for_timeout(300); press(page, 'Show me a past event'); page.wait_for_timeout(600)
            check(page.evaluate("document.querySelector('#porchPast img')?.naturalWidth > 0"), f'{at}: past events show their posters in the Front Porch')

            page.goto(URL + '#porch'); page.wait_for_timeout(300)
            go = page.locator('#porchNext .room-go')
            check(go.get_attribute('href') == 'https://www.meetup.com/charlestonhacks/events/111/' and go.get_attribute('target') == '_blank', f'{at}: the next event has its own RSVP link')
            press(page, 'See every event')
            check('Synthetic Coffee' in page.inner_text('#porchList') and 'Show & Tell' not in page.inner_text('#porchList'), f'{at}: See every event lists the rest, right there')

            page.goto(URL + '#sandbox'); page.wait_for_timeout(300)
            press(page, 'Text adventure'); page.wait_for_timeout(150); shot(page, 'adventure')
            check(page.locator('#cmd').is_visible() and not page.locator('#home').is_visible() and 'What should the characters call you?' in out(page), f'{at}: the text adventure opens at the beginning')
            page.locator('#homeBtn').click(); page.wait_for_timeout(100)
            check(page.locator('#home').is_visible() and page.url.endswith('#home'), f'{at}: Home leads back from the adventure')
            press(page, 'The Sandbox'); page.wait_for_timeout(80)
            press(page, 'Lantern Hour'); page.wait_for_timeout(150)
            check('THE LANTERN HOUR' in out(page) and page.locator('#cmd').is_visible(), f'{at}: Lantern Hour starts directly, for someone who has never played')
            page.goto(URL + '#explore'); page.wait_for_timeout(400)
            check(page.locator('[data-home-page="sandbox"]').is_visible(), f'{at}: the old #explore address still opens the Sandbox')
            check(not errors, f'{at}: no errors ({errors[:4]})')
            ctx.close()

            # A member, inside the rooms.
            ctx, page, errors = visit(MEMBER, URL + '#lounge')
            page.locator('#loungeNotes li').first.wait_for(); shot(page, 'lounge')
            notes = page.locator('#loungeNotes li').all_inner_texts()
            check('Hello from Ada' in notes[0] and 'You,' in notes[0] and 'name not checked' in notes[2] and page.locator('#loungeNotes i, #loungeNotes b').count() == 0, f'{at}: notes are read in the Lounge, newest first, as plain text')
            press(page, 'Write a note'); page.fill('#loungeText', 'x' * 505)
            check(page.locator('#loungePost').is_disabled() and '5 characters too long' in page.inner_text('#loungeLeft'), f'{at}: the length limit is clear before posting')
            check(not page.locator('#loungeWrite').is_visible() and not page.locator('#loungeMore').is_visible(), f'{at}: buttons with nothing to do are put away')
            page.fill('#loungeText', 'Written in the Lounge'); shot(page, 'lounge-write'); press(page, 'Post it'); page.wait_for_timeout(300)
            check(gp.writes(page) == [{'table': 'bbs_messages', 'row': {'user_id': gp.USER, 'username': 'Ada Test', 'text': 'Written in the Lounge'}}] and 'Written in the Lounge' in page.locator('#loungeNotes li').first.inner_text() and page.locator('dialog[open]').count() == 0, f'{at}: a note is posted once, in place')
            page.goto(URL + '#roof'); page.locator('#roofPeople li').first.wait_for(); shot(page, 'roof')
            people = page.inner_text('#roofPeople')
            check('Grace' in people and page.locator('#roofPeople li').count() == 2 and 'Linus' in people and 'Hidden Person' not in people, f'{at}: the Roof lists your people, not hidden ones')
            page.goto(URL + '#account'); page.wait_for_timeout(200); press(page, 'Help write the newsletter'); page.wait_for_timeout(200)
            check(page.locator('.newsletter-desk').is_visible(), f'{at}: members can open the newsletter desk')
            page.keyboard.press('Escape'); page.goto(URL + '#roof'); page.wait_for_timeout(200)
            check(page.locator('#roofMap .pin').count() == 3 and page.locator('#roofMap .yarn').count() == 2 and page.locator('dialog[open]').count() == 0, f'{at}: your people are on the map, in the room')
            page.locator('#roofMap .pin').first.click(); check('Grace' in page.inner_text('#roofPicked'), f'{at}: pressing a face says who it is')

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
            page.evaluate("document.getElementById('paintHang').click(); document.getElementById('paintClear').click()"); page.wait_for_timeout(500)  # cleared while it was being hung
            up = page.inner_text('#paintStatus'); sent = gp.writes(page)[-1]['row']['text'].split('#paint=')[1]; page.locator('#paintUndo').click()
            check("It's up" in up and values('paint') == drawn and sent == page.evaluate("sessionStorage.getItem('ch:clubhouse:making:paint')"), f'{at}: what is hung is what was there when Hang was pressed')
            check(gp.writes(page)[-1]['row']['text'].startswith('I painted this in the Clubhouse: https://charlestonhacks.com/clubhouse/#paint='), f'{at}: a picture is hung as an ordinary note')
            check(page.locator('#paintWall .hanging').count() == 1, f'{at}: and joins the wall'); page.goto(URL + '#lounge'); page.wait_for_timeout(500); shot(page, 'lounge-hung')
            first = page.locator('#loungeNotes li').first
            check(first.locator('svg.piece rect').count() == 13 and 'https:' not in first.inner_text(), f'{at}: the Lounge shows the picture, not its link')
            first.locator('a', has_text='Add to it').click(); page.wait_for_timeout(300)
            check(values('paint') == drawn and page.url.endswith('#paint'), f'{at}: Add to it starts from that picture')

            page.evaluate("window.__fake.ws.bbs_messages = window.__fake.ws.bbs_messages.filter(m => !m.text.includes('#paint='))")
            press(page, 'Play'); page.wait_for_timeout(200); press(page, 'Paint'); page.wait_for_timeout(500)
            check(not page.locator('#paintOthers').is_visible(), f'{at}: a picture a moderator took down leaves the wall on the next visit')

            # Clubhouse Radio: nothing to play yet; then two tunes, from room to room, until Stop.
            press(page, 'Play'); page.goto(URL + '#lounge'); page.wait_for_timeout(500)
            check(page.locator('#radioMake').is_visible() and not page.locator('#radioPlay').is_visible(), f'{at}: with no tunes, the radio asks for one')
            page.evaluate("[['gAAAAAAAAAA','Grace'],['AQAAAAAAAAA','Linus']].forEach(([c, n], i) => window.__fake.ws.bbs_messages.push({ id: 900 + i, user_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', username: n, text: 'I made this tune in the Clubhouse: https://charlestonhacks.com/clubhouse/#tune=' + c, created_at: new Date(Date.now() - 60000 + i * 1000).toISOString() }))")
            page.goto(URL + '#porch'); page.wait_for_timeout(200); page.goto(URL + '#lounge'); page.wait_for_timeout(500)
            check('2 tunes by members' in page.inner_text('#radioNow'), f'{at}: it knows how many there are'); press(page, 'Play Clubhouse Radio'); page.wait_for_timeout(700); shot(page, 'radio')
            check('Now: a tune by Linus' in page.inner_text('#radioNow') and page.inner_text('#radioPlay') == 'Stop' and not page.locator('#radioBar').is_visible(), f'{at}: it plays and says whose it is')
            press(page, 'Clubhouse'); page.wait_for_timeout(400); shot(page, 'radio-bar')
            check(page.locator('#radioBar').is_visible() and 'Linus' in page.inner_text('#radioBar'), f'{at}: it goes on outside the Lounge, with a way to stop it')
            page.locator('#radioBarStop').click(); page.wait_for_timeout(100); check(not page.locator('#radioBar').is_visible(), f'{at}: Stop stops it')
            page.goto(URL + '#lounge'); page.wait_for_timeout(400); press(page, 'Play Clubhouse Radio'); page.wait_for_timeout(300); page.goto(URL + '#tune'); page.wait_for_timeout(300)
            check(not page.locator('#radioBar').is_visible() and page.locator('#tunePlay').text_content() == 'Play', f'{at}: making a tune turns it off')

            # A tune: squares on, play, follow along, stop; leaving the room stops it.
            page.goto(URL + '#tune'); page.wait_for_timeout(300)
            for i in (0, 10, 20, 30, 56, 60): page.locator('#tuneGrid .cell').nth(i).click()
            check(sum(values('tune')) == 6, f'{at}: six squares make a tune'); page.locator('#tunePlay').click(); page.wait_for_timeout(500); shot(page, 'tune')
            check(page.inner_text('#tunePlay') == 'Stop' and page.locator('#tuneGrid .now').count() == 8, f'{at}: it plays and shows where it is')
            page.locator('#tuneClear').click(); page.wait_for_timeout(200); emptied = page.inner_text('#tunePlay'); page.locator('#tuneUndo').click()
            check(emptied == 'Play' and page.locator('#tunePlay').is_enabled() and page.locator('#tuneGrid .now').count() == 0, f'{at}: emptying a playing tune stops it'); page.locator('#tunePlay').click()
            press(page, 'Play'); page.wait_for_timeout(300); check(page.locator('#tunePlay').text_content() == 'Play' and page.locator('#tuneGrid .now').count() == 0, f'{at}: leaving the room stops it')

            page.goto('about:blank'); page.goto(URL + '#workshop'); page.wait_for_timeout(700); shot(page, 'workshop')
            check(not page.locator('#workshopNext').is_visible(), f'{at}: no Show me another when there is only one need')
            check('Synthetic need' in page.inner_text('#workshopNeed') and page.locator('#workshopNeed .room-go').get_attribute('href') == NEED['action_url'], f'{at}: the Workshop shows a real published need')

            page.goto('about:blank'); ctx.add_init_script('window.__fake.ws = ' + json.dumps(wp.WS)); page.goto(URL + '#workshop'); page.locator('#workshopProjects li').first.wait_for()
            press(page, 'Ask to join'); page.locator('#workshopProjects').scroll_into_view_if_needed(); shot(page, 'workshop-join')
            check(not gp.writes(page), f'{at}: asking to join sends nothing until it is confirmed')
            press(page, 'Yes, ask'); page.wait_for_timeout(300)
            check([w['table'] for w in gp.writes(page)] == ['project_members'] and gp.writes(page)[0]['row']['role'] == 'pending' and "You've asked to join" in page.inner_text('#workshopProjects'), f'{at}: a request to join is sent once, from the Workshop')
            ctx.close(); ctx, page, errors = visit(MEMBER)

            # Someone else signs in while a draft and notes are open.
            page.goto('about:blank'); page.goto(URL + '#lounge'); page.locator('#loungeNotes li').first.wait_for()
            press(page, 'Write a note'); page.fill('#loungeText', 'Only Ada\'s')
            page.evaluate("window.__fake.ws.delay = { bbs_messages: 60000 }; window.__fake.tables.community = { id: '77777777-7777-4777-8777-777777777777', name: 'Ben Test', is_disabled: false }; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
            page.wait_for_timeout(600)
            check(page.input_value('#loungeText') == '' and page.locator('#loungeNotes li').count() == 0, f'{at}: an account change leaves none of the first person\'s notes or draft')
            check(not errors, f'{at}: no errors as a member ({errors[:4]})')
            ctx.close()

            # The notes can't be read: it says so, and Try again works.
            ctx, page, errors = visit(MEMBER)
            page.evaluate('window.__fake.fail = true'); press(page, 'Say hello'); page.wait_for_timeout(300); shot(page, 'lounge-down')
            check("couldn't be read" in page.inner_text('#loungeStatus') and 'No notes' not in page.inner_text('#home'), f'{at}: a failed read is never shown as an empty guestbook')
            page.evaluate('window.__fake.fail = false'); press(page, 'Try again'); page.wait_for_timeout(300)
            check(page.locator('#loungeNotes li').count() == 3, f'{at}: Try again brings the notes')
            ctx.close()

            # Left at the question card, then a game from home: the question is put down, never answered with a command.
            ctx, page, errors = visit(url=URL + '#play')
            cp.type_cmds(page, ['enter', 'go to lounge', 'answer'])
            asked = 'Your answer? It stays in this browser.' in out(page)
            page.locator('#homeBtn').click(); press(page, 'The Sandbox'); page.wait_for_timeout(80)
            press(page, 'Arcade'); page.wait_for_timeout(250)
            saved = page.evaluate("JSON.parse(localStorage.getItem('ch:clubhouse:v2:guest')).state.answers")
            check(asked and 'THE GAME CABINET' in out(page) and not saved, f'{at}: a game started from home never answers an open question ({saved})')
            ctx.close()

            for name, ok in (('Arcade', lambda pg: 'THE GAME CABINET' in out(pg)),):
                ctx, page, errors = visit(url=URL + '#sandbox')
                press(page, name); page.wait_for_timeout(300)
                check(ok(page) and not errors, f'{at}: {name} opens for a new visitor ({errors[:4]})')
                ctx.close()

            ctx, page, errors = visit(MEMBER)
            page.locator('#homeAccountText', has_text='Ada Test').wait_for(); shot(page, 'member')
            press(page, 'Ada Test'); press(page, 'Sign out'); page.wait_for_timeout(300)
            check(page.locator('#homeSignin').is_visible() and 'Signed out' in page.inner_text('#homeAuthNote'), f'{at}: signing out works from the building')
            ctx.close()

            for start, lands in (('#account', '#home'), ('#lounge', '#loungeNotes'), ('#play', '#app')):
                ctx, page, errors = visit({**MEMBER, 'session': None}, URL + start)
                ctx.route('https://provider.test/**', lambda r: r.fulfill(status=302, headers={'location': URL + '?code=ok-code'}))
                if start == '#play' and mobile: page.locator('#panelBtn').click()
                if start == '#lounge':
                    press(page, 'Sign in')
                page.locator('[data-auth="google"]:visible').click()
                page.wait_for_timeout(1200)
                check(page.locator(lands).is_visible() and page.locator('#homeAccountText').text_content() == 'Ada Test' and 'code=' not in page.url, f'{at}: signing in from {start} comes back to {lands}')
                ctx.close()

            for address, what in (('#event=5b36eeb2-2d37-4d0e-b357-bdb7d0752144', '#eventReturnCard'), ('?coop=1', '#cmd'), ('#desk', '[data-floor="home"]')):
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
            page.locator('#home a:visible', has_text='Build something').click(); page.go_back(); page.wait_for_timeout(80)
            page.locator('#home a:visible', has_text='The Sandbox').click(); page.locator('#home a:visible', has_text='Lantern Hour').click(); page.wait_for_timeout(200)
            names = [h['en'] for h in sent]
            if not consent:
                check(not sent, f'no counts without a yes ({names})')
                page.goto('https://charlestonhacks.com/clubhouse/#home'); page.locator('#homeAsk button', has_text='No thanks').click()
                check(not page.locator('#homeAsk').is_visible() and page.evaluate("localStorage.getItem('ch:clubhouse:analytics:v1')") == 'denied', 'the building asks once, quietly, and takes no for an answer')
                page.evaluate("location.hash = '#account'"); page.wait_for_timeout(100)
                check('counts are off' in page.inner_text('#usageText') and page.locator('#home [data-usage="yes"]:visible').inner_text() == 'Turn on' and not sent, 'and Settings can change it later')
            else:
                check([n for n in names if n.startswith(('home_', 'play_'))] == ['home_build', 'home_explore', 'play_lantern_hour'], f'after a yes, each press is counted once ({names})')
                check(all(h['dl'] == 'https://charlestonhacks.com/clubhouse/' and not [k for h_ in [h] for k in h_ if k.startswith('ep.')] for h in sent if h['en'].startswith(('home_', 'play_'))), 'and nothing travels with it')
            ctx.close()

        # A very wide screen: the second building stays reachable.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS); page.set_viewport_size({'width': 3840, 'height': 1400})
        page.goto('about:blank'); page.goto(URL); page.wait_for_timeout(600); page.locator('[data-floor-dot="more"]').click(); page.wait_for_timeout(1200)
        check(page.url.endswith('#more') and not page.evaluate("document.querySelector('[data-floor=more]').inert"), 'the second building stays open on a very wide screen')
        ctx.close()

        # Someone sent a link: a visitor opens it, adds to it, and can send it on, but not hang it.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS, mobile=True)
        page.goto('about:blank'); page.goto(URL + '#tune=' + 'gAAAAAAAAAA'); page.wait_for_timeout(700)
        check(page.locator('#tuneGrid .cell').first.get_attribute('data-v') == '1' and 'Someone made this' in page.inner_text('#tuneStatus') and page.locator('#tuneSend').is_enabled() and not page.locator('#tuneHang').is_visible() and page.locator('#home a:visible', has_text='Sign in to hang it').count() == 1, 'a tune sent by a friend opens for a visitor')
        ctx.close()

        # The smallest phones: nothing sideways, on home or in the adventure's status bar with its Home button.
        ctx, page, errors, _ = cp.page_for(b, VISITOR, events=EVENTS, mobile=True)
        page.set_viewport_size({'width': 320, 'height': 568})
        for hash_ in ('', '#lounge', '#workshop', '#porch', '#roof', '#sandbox', '#paint', '#tune', '#more', '#news', '#swag', '#support', '#follow', '#charleston', '#account', '#play'):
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
        page.locator('#home a:visible', has_text='Say hello').click()
        check("couldn't start" in page.inner_text('#home'), 'and so does the room')
        page.locator('#home a:visible', has_text='Open the community board').click(); page.wait_for_url('**/bbs.html*')
        check(True, 'whose link still works')
        b.close()
    print(f'{len(cp.FAILS)} failed')
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
