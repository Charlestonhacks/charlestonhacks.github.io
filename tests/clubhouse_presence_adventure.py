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
        check('Descartes● is here.' in t and '◇' in t, f'LOOK lists real members (●) alongside characters (◇): {t[-260:]!r}')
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

        page.click('#presenceBtn'); page.wait_for_timeout(400)
        page.evaluate("document.querySelector('#out').replaceChildren()")
        cp.type_cmds(page, ['look'])
        check('Descartes' not in text(page), 'after hiding yourself, LOOK shows no real members')
        check(page.locator('#map').is_visible() and page.locator('#presence').is_visible(), 'the panel and building map are still there')
        check(not errors and not outside, f'no page errors or outside requests: {errors[:2]} {outside[:2]}')
        ctx.close()

        # iPhone-sized: the same lines render.
        ctx, page, errors, outside = cp.page_for(b, member, mobile=True)
        cp.type_cmds(page, ['sam', 'skip'])
        page.tap('#panelBtn'); page.wait_for_timeout(300); page.tap('#presenceBtn'); page.tap('#panelBtn'); page.wait_for_timeout(700)
        cp.type_cmds(page, ['look'])
        check('Doug Hamilton● is here.' in text(page), 'iPhone: LOOK lists the real member with ●')
        check(not errors, f'iPhone: no page errors {errors[:2]}')
        ctx.close()
        b.close()
    print(f'\n{len(cp.FAILS)} failure(s)')
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
