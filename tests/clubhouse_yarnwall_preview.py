#!/usr/bin/env python3
"""The Yarn Wall and remembered presence consent in Chromium, against the
in-page fake Supabase (clubhouse_workshop_preview's recording query builder).
No network: d3 is the self-hosted bundle in clubhouse/vendor.

Serve the repo root first:   python3 -m http.server 3000
Then run:                    python3 tests/clubhouse_yarnwall_preview.py [--shots DIR]
"""
import argparse
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import clubhouse_preview as cp  # noqa: E402
import clubhouse_workshop_preview as wp  # noqa: E402  (installs the recording query builder)

check = cp.check
ME, GRACE, LINUS, HIDDEN = wp.ME, wp.GRACE, '88888888-8888-4888-8888-888888888888', '99999999-9999-4999-8999-999999999999'
STORE = 'https://mqbsjlgnsirqsmfnreqd.supabase.co/storage/v1/object/public/'
WS = {
    'connections': [{'from_user_id': ME, 'to_user_id': GRACE, 'status': 'accepted', 'created_at': '2026-03-01T00:00:00Z'},
                    {'from_user_id': LINUS, 'to_user_id': ME, 'status': 'accepted', 'created_at': '2026-05-01T00:00:00Z'},
                    {'from_user_id': ME, 'to_user_id': HIDDEN, 'status': 'accepted', 'created_at': '2026-05-01T00:00:00Z'}],
    'people': [{'id': GRACE, 'name': 'Grace <b>Hopper</b>', 'is_hidden': False, 'photo_visible': False, 'image_url': STORE + 'g.png'},
               {'id': LINUS, 'name': 'Linus', 'is_hidden': False},
               {'id': HIDDEN, 'name': 'Hidden Person', 'is_hidden': True}],
    'project_members': [{'project_id': 'p1', 'user_id': ME, 'role': 'creator'}, {'project_id': 'p1', 'user_id': GRACE, 'role': 'member'}],
    'projects': [{'id': 'p1', 'title': 'Tide Alarm', 'status': 'active'}],
}
MEMBER = {'session': {'user': {'id': '00000000-0000-4000-8000-000000000001'}},
          'tables': {'community': {'id': ME, 'name': 'Ada Test', 'skills': '', 'is_disabled': False}, 'published_community_needs': []},
          'ws': WS, 'presence': {'rooms': {'porch': ['Descartes']}}}
VISITOR = {'session': None, 'tables': {'published_community_needs': []}, 'ws': WS}


def start(page):
    # Meet at least one character (they wander, so wave until someone is here).
    cp.type_cmds(page, ['ada', 'skip', 'n'])
    for room in ['look', 'e', 'w', 'n', 's', 'w']:
        cp.type_cmds(page, ['wave'])
        t = cp.out_text(page)
        if 'You wave at' in t.replace('You wave at nobody', ''):
            break
        cp.type_cmds(page, [room])
    page.wait_for_timeout(200)


def wall_ready(page):
    page.wait_for_selector('#yarnwall:not([hidden]) .yw-node', timeout=5000)
    page.wait_for_timeout(900)


def spacing(page):
    pts = page.eval_on_selector_all('#yarnwall .yw-node', 'els => els.map(e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })')
    return min((((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5 for i, a in enumerate(pts) for b in pts[i + 1:]), default=999)


def labels(page):
    return page.eval_on_selector_all('#yarnwall .yw-node', 'els => els.map(e => e.getAttribute("aria-label"))')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    args = ap.parse_args()
    shots = Path(args.shots) if args.shots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch()

        # Visitor: fictional yarn only; no members-only tables.
        ctx, page, errors, outside = cp.page_for(b, VISITOR)
        start(page)
        cp.type_cmds(page, ['yarn'])
        wall_ready(page)
        ls = labels(page)
        check(any('fictional character' in x for x in ls) and not any('real member' in x for x in ls), f'visitor: fictional yarn only {ls}')
        page.wait_for_timeout(2500)
        check(spacing(page) >= 90, f'polaroids don\'t pile up (closest pair {spacing(page):.0f} px apart)')
        page.click('#yarnwall button[data-filter="real"]'); page.wait_for_timeout(300)
        check('Sign in to see your real connections' in page.inner_text('#ywStatus'), 'visitor: the Real filter explains sign-in')
        page.keyboard.press('Escape'); page.emulate_media(reduced_motion='reduce')
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); wall_ready(page); page.click('#yarnwall button[data-filter="all"]'); page.wait_for_timeout(500)
        check(page.locator('#yarnwall .yw-node').count() >= 2 and spacing(page) >= 90, f'with reduced motion too (closest pair {spacing(page):.0f} px apart)')
        tables = set(page.evaluate('window.__tables'))
        check(not tables & {'connections', 'project_members', 'projects'}, f'visitor reads no relationship data: {sorted(tables)}')
        check(not errors and not outside, f'visitor: no errors {errors} {outside}')
        ctx.close()

        # Member on desktop
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        start(page)
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen')
        wall_ready(page)
        page.wait_for_function('document.querySelectorAll("#yarnwall .yw-member").length >= 2', timeout=5000)
        ls = labels(page)
        check(sum('real member' in x for x in ls) == 2 and sum('fictional character' in x for x in ls) >= 1, f'real and fictional pinned: {ls}')
        check(not any('Hidden' in x for x in ls), 'a hidden member is never pinned')
        check(any(x.startswith('Grace') for x in ls) and not any('<' in x for x in ls) and page.locator('#yarnwall b').count() == 0, 'names cleaned and drawn as text, never markup')
        widths = page.eval_on_selector_all('#yarnwall path.yw-connection', 'els => [...new Set(els.map(e => e.getAttribute("stroke-width")))]')
        check(widths == ['2.6'], f'every real strand looks the same (no strength): {widths}')
        page.wait_for_timeout(2500)
        check(spacing(page) >= 90, f'member wall: polaroids spaced out (closest pair {spacing(page):.0f} px apart)')
        check(page.locator('#yarnwall .yw-member image').count() == 0, 'no portrait without photo consent (initials instead)')
        legend = page.inner_text('#ywLegend')
        check('Green yarn' in legend and 'Red yarn' in legend and 'Nothing here is scored or ranked' in legend, 'legend explains real vs fictional')
        if shots:
            page.screenshot(path=str(shots / 'yarnwall-desktop.png'))
        # Zoom and drag (d3.zoom / d3.drag)
        box = page.locator('#yarnwall .yw-board').bounding_box()
        page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        page.mouse.wheel(0, -400); page.wait_for_timeout(300)
        tf = page.get_attribute('#yarnwall .yw-zoom', 'transform') or ''
        check('scale(' in tf and 'scale(1)' not in tf, f'wheel zooms the board: {tf}')
        page.click('#yarnwall .yw-fit'); page.wait_for_timeout(400)
        node = page.locator('#yarnwall .yw-member').first
        before = node.get_attribute('transform')
        nb = node.bounding_box()
        page.mouse.move(nb['x'] + nb['width'] / 2, nb['y'] + nb['height'] / 2); page.mouse.down()
        page.mouse.move(nb['x'] + 160, nb['y'] + 120, steps=8); page.mouse.up(); page.wait_for_timeout(200)
        check(node.get_attribute('transform') != before, 'a polaroid can be dragged')
        # Select a real member: actions, projects together
        page.locator('#yarnwall .yw-member', has=page.locator('text=Grace')).first.click(); page.wait_for_timeout(300)
        d = page.inner_text('#ywDetail')
        check('A real member' in d and 'since' in d, f'real member details: {d!r}')
        page.click('#ywDetail button:has-text("Projects together")'); page.wait_for_timeout(400)
        check('Tide Alarm' in page.inner_text('#ywDetail'), 'projects together listed from real rows')
        check(page.locator('#ywDetail a.door').count() == 1, 'a link to find them on Innovation Engine')
        # Filters
        page.click('#yarnwall button[data-filter="fiction"]'); page.wait_for_timeout(400)
        ls = labels(page)
        check(not any('real member' in x for x in ls) and page.locator('#ywDetail').is_hidden(), 'Fictional filter hides real yarn (and closes a hidden selection)')
        page.click('#yarnwall button[data-filter="real"]'); page.wait_for_timeout(400)
        check(not any('fictional character' in x for x in labels(page)), 'Real filter hides fictional yarn')
        # Keyboard: Tab to a polaroid, Enter selects, Escape closes details then the wall
        page.click('#yarnwall button[data-filter="all"]'); page.wait_for_timeout(300)
        page.focus('#yarnwall .yw-character'); page.keyboard.press('Enter'); page.wait_for_timeout(200)
        d = page.inner_text('#ywDetail')
        check('A fictional character' in d, f'keyboard selects a fictional polaroid: {d!r}')
        page.keyboard.press('Escape'); page.wait_for_timeout(100)
        check(page.locator('#ywDetail').is_hidden() and page.locator('#yarnwall').is_visible(), 'Escape closes the details first')
        page.keyboard.press('Escape'); page.wait_for_timeout(100)
        check(page.locator('#yarnwall').is_hidden(), 'then the wall')
        check(page.evaluate('document.activeElement && document.activeElement.id') == 'yarnOpen', 'focus returns to the button that opened it')
        # Talk to a character from the wall runs the game command
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); wall_ready(page)
        page.locator('#yarnwall .yw-character').first.click(); page.wait_for_timeout(200)
        page.click('#ywDetail button:has-text("Talk to")'); page.wait_for_timeout(300)
        check(page.locator('#yarnwall').is_hidden() and '> talk to ' in cp.out_text(page), 'a fictional polaroid is playable (TALK TO)')
        writes = page.evaluate('window.__writes || []')
        check(not writes, f'the wall never writes: {writes}')
        check(not errors and not outside, f'member: no errors {errors} {outside}')
        ctx.close()

        # Remembered presence consent
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        page.wait_for_timeout(500)
        t = page.inner_text('#presence')
        check('How would you like to explore?' in t and page.locator('#presencePrivate').is_visible(), f'first visit asks: appear or explore privately ({t!r})')
        check(not page.is_checked('#presenceRemember'), 'remembering is not pre-ticked')
        check(not [c for c in page.evaluate('window.__rpc || []') if 'sync' in c['fn']], 'nothing is shown to anyone before a choice')
        page.check('#presenceRemember'); page.click('#presenceBtn'); page.wait_for_timeout(700)
        check('Visible as' in page.inner_text('#presence'), 'appear works')
        stored = json.loads(page.evaluate("localStorage.getItem('ch:clubhouse:presence-choice:v1')") or '{}')
        check(list(v['choice'] for v in stored.values()) == ['appear'], f'remembered for this account: {stored}')
        page.reload(); page.wait_for_timeout(1500)
        check('Visible as' in page.inner_text('#presence'), 'a remembered "appear" applies on return')
        page.click('#presenceBtn'); page.wait_for_timeout(500)  # Hide me, with Remember ticked
        page.reload(); page.wait_for_timeout(1200)
        t = page.inner_text('#presence')
        check('exploring privately (remembered in this browser)' in t, f'a remembered "private" applies on return ({t!r})')
        n = len([c for c in page.evaluate('window.__rpc || []') if 'sync' in c['fn']])
        check(n == 0, f'private means no presence calls at all ({n})')
        page.uncheck('#presenceRemember'); page.wait_for_timeout(200)
        check(page.evaluate("JSON.parse(localStorage.getItem('ch:clubhouse:presence-choice:v1') || '{}')") == {}, 'unticking forgets the choice')
        # Another account on the same device starts with no choice.
        page.evaluate("localStorage.setItem('ch:clubhouse:presence-choice:v1', JSON.stringify({'00000000-0000-4000-8000-000000000001': {choice: 'appear'}}))")
        page.evaluate("window.__fake.tables.community = { id: '77777777-7777-4777-8777-777777777777', name: 'Ben Test', is_disabled: false }; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
        page.wait_for_timeout(800)
        check('How would you like to explore?' in page.inner_text('#presence'), 'a different account on this device is asked afresh')
        check(not errors and not outside, f'consent: no errors {errors} {outside}')
        ctx.close()

        # Lifecycle: nothing real survives a close, a reopen never shows old connections, late results are dropped
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        start(page)
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); wall_ready(page)
        page.wait_for_function('document.querySelectorAll("#yarnwall .yw-member").length >= 2', timeout=5000)
        page.locator('#yarnwall .yw-member').first.click(); page.wait_for_timeout(200)
        check(page.locator('#ywDetail button:has-text("Wave")').count() == 0, 'no Wave on the wall (presence has names only, not identities)')
        page.keyboard.press('Escape'); page.keyboard.press('Escape'); page.wait_for_timeout(200)
        check(page.locator('#yarnwall .yw-node').count() == 0 and page.locator('#ywList li').count() == 0 and page.inner_text('#ywDetail') == '', 'closing clears the board, the list and the details')
        # Grace's connection ends; the next opening is slow to load. Old yarn must never show meanwhile.
        page.evaluate(f"window.__fake.ws.connections = window.__fake.ws.connections.filter((c) => c.to_user_id !== '{GRACE}'); window.__fake.ws.delay = {{ connections: 1500 }}")
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); page.wait_for_timeout(500)
        check(page.locator('#yarnwall .yw-member').count() == 0 and 'Unspooling' in page.inner_text('#ywStatus'), 'a reopened wall shows no real yarn until it is fetched again')
        page.wait_for_timeout(1800)
        ls = labels(page)
        check(not any(x.startswith('Grace') for x in ls) and any(x.startswith('Linus') for x in ls), f'fresh data only: {ls}')
        # Close while loading; the late answer is dropped.
        page.keyboard.press('Escape'); page.wait_for_timeout(100)
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); page.wait_for_timeout(200); page.keyboard.press('Escape'); page.wait_for_timeout(2000)
        check(page.locator('#yarnwall').is_hidden() and page.locator('#yarnwall .yw-node').count() == 0, 'a load that finishes after closing draws nothing')
        # Revalidate before acting: the connection ends while its details are open.
        page.evaluate("window.__fake.ws.delay = {}")
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); wall_ready(page)
        page.wait_for_function('document.querySelectorAll("#yarnwall .yw-member").length >= 1', timeout=5000)
        page.locator('#yarnwall .yw-member').first.click(); page.wait_for_timeout(200)
        page.evaluate("window.__fake.ws.connections = []; window.__tables.length = 0")
        page.click('#ywDetail button:has-text("Projects together")'); page.wait_for_timeout(600)
        check("isn't on your wall any more" in page.inner_text('#ywStatus') and page.locator('#ywDetail').is_hidden(), 'Projects together re-checks the connection first')
        check('project_members' not in page.evaluate('window.__tables'), 'nothing is looked up for an ended connection')
        check(page.locator('#yarnwall .yw-member').count() == 0, 'the board drops the ended connection')
        # Account switch while open: everything real is gone.
        page.evaluate(f"window.__fake.ws.connections = [{{ from_user_id: '{ME}', to_user_id: '{LINUS}', status: 'accepted' }}]")
        page.keyboard.press('Escape'); page.click('#yarnOpen'); wall_ready(page)
        page.wait_for_function('document.querySelectorAll("#yarnwall .yw-member").length >= 1', timeout=5000)
        page.evaluate("window.__fake.tables.community = { id: '77777777-7777-4777-8777-777777777777', name: 'Ben Test', is_disabled: false }; window.__fake.ws.connections = []; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
        page.wait_for_timeout(800)
        check(page.locator('#yarnwall').is_hidden() and page.locator('#yarnwall .yw-node').count() == 0 and page.locator('#ywList li').count() == 0, 'an account switch closes the wall and clears it')
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); wall_ready(page)
        check(not any('real member' in x for x in labels(page)), "the new account never sees the old account's yarn")
        check(not errors and not outside, f'lifecycle: no errors {errors} {outside}')
        ctx.close()

        # The d3 bundle arrives after the wall was closed: nothing is drawn, and a later opening works.
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        start(page)
        held = []
        page.route('**/clubhouse/vendor/d3-yarn.js*', lambda route: held.append(route))  # hold the request, without blocking
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); page.wait_for_timeout(400)
        page.keyboard.press('Escape'); page.wait_for_timeout(100)
        check(len(held) == 1, 'the d3 bundle was requested and is still on its way')
        for r in held:
            r.continue_()
        page.unroute('**/clubhouse/vendor/d3-yarn.js*')
        page.wait_for_timeout(1200)
        check(page.locator('#yarnwall').is_hidden() and page.locator('#yarnwall .yw-node').count() == 0, 'a late d3 bundle draws nothing on a closed wall')
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); wall_ready(page)
        check(page.locator('#yarnwall .yw-node').count() >= 1, 'and the next opening draws normally')
        check(not errors and not outside, f'late d3: no errors {errors} {outside}')
        ctx.close()

        # Consent: idle, background, refused, several tabs
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        page.wait_for_timeout(400)
        page.check('#presenceRemember'); page.click('#presenceBtn'); page.wait_for_timeout(700)
        page.clock.install(); page.reload(); page.wait_for_timeout(1500)  # the remembered "appear" re-applies under the test clock
        check('Visible as' in page.inner_text('#presence'), 'remembered "appear" re-applied')
        page.clock.fast_forward('06:00'); page.wait_for_timeout(400)
        t = page.inner_text('#presence')
        check('Hidden after 5 minutes away' in t, f'idle still hides a remembered "appear" ({t!r})')
        check(json.loads(page.evaluate("localStorage.getItem('ch:clubhouse:presence-choice:v1')")) and 'appear' in page.evaluate("localStorage.getItem('ch:clubhouse:presence-choice:v1')"), 'idle does not change the remembered choice')
        ctx.close()

        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        page.wait_for_timeout(400)
        page.check('#presenceRemember'); page.click('#presenceBtn'); page.wait_for_timeout(700)
        page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))"); page.wait_for_timeout(300)
        check('Paused while this tab is in the background' in page.inner_text('#presence'), 'a background tab pauses a remembered "appear"')
        page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange'))"); page.wait_for_timeout(900)
        check('Visible as' in page.inner_text('#presence'), 'and resumes when the tab is back')
        # Refused on return: says why, keeps the choice, doesn't hammer the server.
        page.evaluate("window.__fake.presence.full = true")
        page.reload(); page.evaluate("window.__fake.presence.full = true"); page.wait_for_timeout(3000)
        n = len([c for c in page.evaluate('window.__rpc || []') if 'sync' in c['fn']])
        t = page.inner_text('#presence')
        check('limit of 50' in t or 'Visible as' in t, f'a refusal on return is explained ({t!r})')
        check(n <= 3, f'no retry storm after a refusal ({n} calls in 3 s)')
        ctx.close()

        # Several tabs of one account: private in one hides the others, with a notice; another account is unaffected.
        ctx, a, errors, outside = cp.page_for(b, MEMBER)
        a.wait_for_timeout(400); a.click('#presenceBtn'); a.wait_for_timeout(700)
        check('Visible as' in a.inner_text('#presence'), 'tab A visible')
        bpage = ctx.new_page(); bpage.goto(cp.BASE + '/clubhouse/#play'); bpage.wait_for_timeout(700)
        check('How would you like to explore?' in bpage.inner_text('#presence'), 'tab B (no remembered choice) asks')
        bpage.evaluate("localStorage.setItem('ch:clubhouse:presence-hide:v1', JSON.stringify({ u: 'someone-else', at: Date.now() }))"); a.wait_for_timeout(300)
        check('Visible as' in a.inner_text('#presence'), "another account's choice never hides this tab")
        bpage.click('#presencePrivate'); a.wait_for_timeout(600)
        t = a.inner_text('#presence')
        check('explore privately in another tab, so this tab is hidden too' in t and a.get_attribute('#presenceBtn', 'aria-pressed') != 'true', f'private in tab B hides tab A, with a notice ({t!r})')
        check(any(c['fn'] == 'clubhouse_presence_leave' for c in a.evaluate('window.__rpc || []')), 'tab A leaves live presence')
        check('all your Clubhouse tabs in this browser' in bpage.inner_text('#presence'), 'the private choice states its scope')
        t = bpage.inner_text('#presence')
        check('administrators included' in t and 'anonym' not in t.lower(), 'wording: member-facing presence, administrators included; no absolute claims')
        check(not errors and not outside, f'tabs: no errors {errors} {outside}')
        ctx.close()

        # Phone
        ctx, page, errors, outside = cp.page_for(b, MEMBER, mobile=True)
        start(page)
        cp.type_cmds(page, ['yarn']); wall_ready(page)
        page.wait_for_function('document.querySelectorAll("#yarnwall .yw-member").length >= 2', timeout=5000)
        page.locator('#yarnwall .yw-member').first.tap(); page.wait_for_timeout(300)
        check(page.locator('#ywDetail').is_visible() and 'A real member' in page.inner_text('#ywDetail'), 'tap selects on a phone')
        overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth')
        check(not overflow, 'no sideways scrolling on a phone')
        sizes = page.eval_on_selector_all('#yarnwall button', 'els => els.filter(e => e.offsetParent).map(e => e.getBoundingClientRect().height)')
        check(min(sizes) >= 40, f'touch targets ≥ 40 px: {min(sizes)}')
        if shots:
            page.screenshot(path=str(shots / 'yarnwall-phone.png'))
        check(not errors and not outside, f'phone: no errors {errors} {outside}')
        ctx.close()
        b.close()
    print(f"\n{'ALL PASS' if not cp.FAILS else str(len(cp.FAILS)) + ' FAILED'}")
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
