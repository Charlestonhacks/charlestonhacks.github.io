#!/usr/bin/env python3
"""Real members inside the adventure, in Chromium, against the in-page fake
presence server from clubhouse_preview.py (real 10-second polling, no network).

Serve the repo root first:   python3 -m http.server 3000
Then run:                    python3 tests/clubhouse_presence_adventure.py
Takes about two minutes because it waits for real refresh cycles. Not run in CI.
"""
import json
import re
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import clubhouse_preview as cp  # noqa: E402

check = cp.check
ROOMS = re.compile(r'porch|lobby|lounge|workshop|sandbox|roof|archive|cellar', re.I)


def text(page):
    # inner_text puts the screen-reader-only words on their own line; paragraphs are blank-line separated
    t = re.sub(r'\n?\(real member\)\n?', '', cp.out_text(page))
    return re.sub(r'\n{2,}', '\n', t)


def set_rooms(page, rooms):
    page.evaluate(f'window.__fake.presence.rooms = {json.dumps(rooms)}')


def main():
    member = {'session': {'user': {'id': '00000000-0000-4000-8000-000000000001'}},
              'tables': {'community': {'name': 'Ada Test', 'is_disabled': False}, 'published_community_needs': []},
              'presence': {'rooms': {'porch': ['Doug Hamilton'], 'lounge': ['Descartes']}}}
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors, outside = cp.page_for(b, member)
        cp.type_cmds(page, ['sam', 'skip', 'look'])
        check('Doug' not in text(page), 'before opting in, LOOK shows no real members')

        page.click('#presenceBtn'); page.wait_for_timeout(600)
        t = text(page)
        check('Real members here: Doug Hamilton●.' in t, 'becoming visible says who is really here')
        mark = page.locator('#out .realmark').last
        check(mark.text_content() == '●' and mark.evaluate('e => getComputedStyle(e).color') == 'rgb(125, 255, 138)', 'real members carry a green ●')
        check(page.locator('#out .realname .sr').last.text_content() == ' (real member)', 'screen readers hear "real member"')
        check(page.locator('#out .realname a, #out .realname button').count() == 0, 'a real name is plain text, never a button or link')

        cp.type_cmds(page, ['look'])
        check(text(page).rstrip().endswith('Doug Hamilton● is here.\nExits: north'), 'LOOK lists the real member in the room')

        page.evaluate("document.querySelector('#out').replaceChildren()")
        cp.type_cmds(page, ['n', 'w']); page.wait_for_timeout(700)
        t = text(page)
        check('Real members here: Descartes●.' in t, 'entering the lounge describes who is actually there')
        check('no longer here' not in t and 'Doug' not in t, 'leaving a room does not report its members as leaving')
        cp.type_cmds(page, ['look'])
        t = text(page).split('> look')[-1]
        chars_here = 'characters:' in (page.locator('#map button.rm.here').get_attribute('aria-label') or '')
        check('Descartes● is here.' in t and (not chars_here or '◇' in t), f'LOOK lists real members (●) alongside any characters here (◇): {t[-260:]!r}')
        check(not re.search(r'Descartes● is here, ', t), 'no invented activity for real members')

        page.evaluate("document.querySelector('#out').replaceChildren()")
        set_rooms(page, {'lounge': ['Descartes', 'Doug Hamilton']})
        page.wait_for_timeout(10800)
        check(text(page).count('Doug Hamilton● is here now.') == 1, 'an arrival is told once')
        page.wait_for_timeout(10500)
        t = text(page)
        check(t.count('Doug Hamilton●') == 1 and 'Descartes● is here now' not in t, 'routine polling adds nothing')

        page.evaluate("document.querySelector('#out').replaceChildren()")
        set_rooms(page, {'lounge': ['Descartes'], 'roof': ['Doug Hamilton']})
        page.wait_for_timeout(10500)
        check('no longer here' not in text(page), 'a departure waits for a second check')
        page.wait_for_timeout(10500)
        t = text(page)
        line = next((l for l in t.split('\n') if 'Doug Hamilton●' in l), '')
        check(line == 'Doug Hamilton● is no longer here.', f'then it is told, plainly: {line!r}')
        check(not ROOMS.search(line), 'without saying where they went (even though the roof count went up)')

        page.evaluate("document.querySelector('#out').replaceChildren()")
        page.evaluate('window.__fake.presence.down = true')
        page.wait_for_timeout(32000)
        cp.type_cmds(page, ['look'])
        t = text(page)
        check('no longer here' not in t, 'a connection failure is not a departure')
        check("Reconnecting, so I can't confirm which real members are here right now." in t and 'Descartes●' not in t, 'LOOK says it is reconnecting instead of showing stale names')
        page.evaluate('window.__fake.presence.down = false')
        page.evaluate("window.dispatchEvent(new Event('online'))"); page.wait_for_timeout(800)
        t = text(page).split("Reconnecting, so I can't confirm")[-1]
        check('Reconnected' not in t and 'here now' not in t, 'reconnecting to the same people says nothing')
        cp.type_cmds(page, ['look'])
        check('Descartes● is here.' in text(page).split('> look')[-1], 'LOOK shows them again once reconnected')

        saved = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('ch:clubhouse')).map(k => localStorage.getItem(k)).join('|')")
        check(saved and 'Descartes' not in saved and 'Doug' not in saved, 'other members are never saved with the adventure')

        cp.type_cmds(page, ['who'])
        check(page.locator('#out .has-real').count() >= 2, 'names on screen before hiding (LOOK and WHO)')
        calls = [c for c in page.evaluate('window.__rpc') if c['fn'] == 'clubhouse_presence_sync']
        gaps = [b['at'] - a['at'] for a, b in zip(calls, calls[1:])]
        # Existing controller only: the 10 s refresh (longer while backing off), plus the immediate syncs it already
        # sends for opting in, the two room changes (N, W) and coming back online. Nothing triggered by the story.
        quick = [g for g in gaps if g < 9500]
        check(len(quick) <= 3, f'no extra polling: gaps between syncs {gaps}')
        page.click('#presenceBtn'); page.wait_for_timeout(400)
        t = text(page)
        check(page.locator('#out .has-real').count() == 0 and 'Descartes' not in t and 'Doug' not in t, 'hiding yourself clears real names already in the window')
        check("Real members' names were cleared from this window." in t, 'and says so once')
        check(page.eval_on_selector_all('#presenceHere li', 'ls => ls.length') == 0, 'the panel list is empty too')
        cp.type_cmds(page, ['look'])
        check('Descartes' not in text(page), 'after hiding yourself, LOOK shows no real members')
        check(page.locator('#map').is_visible() and page.locator('#presence').is_visible(), 'the panel and building map are still there')
        check(not errors and not outside, f'no page errors or outside requests: {errors[:2]} {outside[:2]}')
        ctx.close()

        # Signing out clears them.
        ctx, page, errors, outside = cp.page_for(b, member)
        cp.type_cmds(page, ['sam', 'skip'])
        page.click('#presenceBtn'); page.wait_for_timeout(700); cp.type_cmds(page, ['look', 'who'])
        check(page.locator('#out .has-real').count() >= 3, 'signed in and visible: names shown')
        page.click('#signoutBtn'); page.wait_for_timeout(900)
        check(page.locator('#out .has-real').count() == 0 and 'Doug' not in cp.out_text(page), 'signing out clears real names from the window')
        cp.type_cmds(page, ['look'])
        check('Doug' not in cp.out_text(page), 'and LOOK shows none afterwards')
        ctx.close()

        # Switching accounts clears them.
        other = dict(member, profiles={'00000000-0000-4000-8000-000000000001': {'name': 'Ada Test', 'is_disabled': False},
                                       '00000000-0000-4000-8000-000000000009': {'name': 'Ben Test', 'is_disabled': False}})
        ctx, page, errors, outside = cp.page_for(b, other)
        cp.type_cmds(page, ['sam', 'skip'])
        page.click('#presenceBtn'); page.wait_for_timeout(700); cp.type_cmds(page, ['look'])
        check(page.locator('#out .has-real').count() >= 2, 'Ada sees Doug')
        page.evaluate("window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })"); page.wait_for_timeout(900)
        check(page.locator('#out .has-real').count() == 0 and 'Doug' not in cp.out_text(page), 'switching accounts clears what the previous member was shown')
        check(page.get_attribute('#presenceBtn', 'aria-pressed') != 'true', 'and the new account starts hidden')
        check(not errors, f'no page errors {errors[:2]}')
        ctx.close()

        # iPhone-sized: the same lines render.
        ctx, page, errors, outside = cp.page_for(b, member, mobile=True)
        cp.type_cmds(page, ['sam', 'skip'])
        page.tap('#panelBtn'); page.wait_for_timeout(300); page.tap('#presenceBtn'); page.tap('#panelBtn'); page.wait_for_timeout(700)
        cp.type_cmds(page, ['look'])
        check('Doug Hamilton● is here.' in text(page), 'iPhone: LOOK lists the real member with ●')
        ctx.set_offline(True)
        page.wait_for_function('() => !navigator.onLine')
        set_rooms(page, {'porch': ['Cy Test']})
        ctx.set_offline(False)
        page.wait_for_function("() => document.querySelector('#out').textContent.includes('Cy Test')")
        check('Back online. Real members here now: Cy Test●' in text(page), 'iPhone: changed roster after offline says Back online')
        page.evaluate("Object.defineProperty(document, 'hidden', {configurable:true, value:true}); document.dispatchEvent(new Event('visibilitychange'))")
        set_rooms(page, {'porch': ['Bea Test']})
        page.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))")
        page.wait_for_function("() => document.querySelector('#out').textContent.includes('Bea Test')")
        check('Welcome back. Real members here now: Bea Test●' in text(page), 'iPhone: changed roster after a hidden tab says Welcome back')
        check(not errors, f'iPhone: no page errors {errors[:2]}')
        ctx.close()
        b.close()
    print(f'\n{len(cp.FAILS)} failure(s)')
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
