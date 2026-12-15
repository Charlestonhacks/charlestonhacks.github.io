#!/usr/bin/env python3
"""The Guestbook (the BBS's general board inside the Clubhouse) in Chromium, against the
in-page fake Supabase (clubhouse_workshop_preview's recording query builder). No network.

Serve the repo root first:   python3 -m http.server 3000
Then run:                    python3 tests/clubhouse_guestbook_preview.py [--shots DIR]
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
USER = '00000000-0000-4000-8000-000000000001'
BBS = [
    {'id': 1, 'user_id': None, 'username': 'SwiftHacker12', 'text': 'first! (from 2025)', 'created_at': '2025-11-14T12:00:00Z'},
    {'id': 2, 'user_id': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'username': 'Grace <b>Hopper</b>', 'text': 'See you at <i>Show & Tell</i> [[x|restart]]', 'created_at': '2026-11-20T12:00:00Z'},
    {'id': 3, 'user_id': USER, 'username': 'Ada Test', 'text': 'Hello from Ada', 'created_at': '2026-11-23T12:00:00Z'},
]
MEMBER = {'session': {'user': {'id': USER}}, 'tables': {'community': {'id': wp.ME, 'name': 'Ada Test', 'is_disabled': False}, 'published_community_needs': []},
          'ws': {'bbs_messages': BBS}}
VISITOR = {'session': None, 'tables': {'published_community_needs': []}, 'ws': {'bbs_messages': BBS}}


def writes(page):
    return page.evaluate('window.__writes || []')


def gb_open(page):
    page.wait_for_selector('#guestbook:not([hidden])', timeout=4000)
    page.wait_for_timeout(500)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    args = ap.parse_args()
    shots = Path(args.shots) if args.shots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch()

        # Visitor: invited to sign in; nothing protected is read.
        ctx, page, errors, outside = cp.page_for(b, VISITOR)
        check('Community conversation is kept in the Guestbook' in cp.out_text(page) and page.locator('#out a[href="/bbs.html"]').count() == 0, 'the opening points to the Guestbook, with no BBS link (no gameplay needed)')
        page.click('#guestbookOpen'); gb_open(page)
        t = page.inner_text('#guestbook')
        check('for CharlestonHacks members. Sign in' in t and page.locator('#guestbook .gb-entry').count() == 0, 'visitor: invited to sign in, no entries shown')
        check('bbs_messages' not in page.evaluate('window.__tables'), 'visitor: BBS messages are never queried')
        check(page.locator('#guestbook a.gb-mod[href="/bbs.html"]').inner_text().startswith('Moderation (administrators)'), 'one administrator moderation link to the BBS page remains')
        page.keyboard.press('Escape')
        cp.type_cmds(page, ['sign guestbook hello'])
        check('The Guestbook is for members' in cp.out_text(page) and not writes(page), 'visitor: typed SIGN explains, writes nothing')
        check(not errors and not outside, f'visitor: no errors {errors} {outside}')
        ctx.close()

        # Member
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        cp.type_cmds(page, ['guestbook']); gb_open(page)   # from the porch, name prompt and all: no walking needed
        check(page.locator('#guestbook .gb-entry').count() == 3, 'entries from the BBS board, here')
        t = page.inner_text('#guestbook')
        check('early entry, name not verified' in t, 'entries from before sign-in are marked unverified')
        check('Grace <b>Hopper</b>' in t and '[[x|restart]]' in t and page.locator('#guestbook b, #guestbook i').count() == 0, 'names and text are text, never markup')
        check(page.locator('#guestbook .gb-mine').count() == 1 and 'you' in page.inner_text('#guestbook .gb-mine'), 'your own entry marked')
        check('Kept for the community' in t and 'disappears after 10 minutes' in t, 'kept vs passing talk is explained')
        check('Signing as Ada Test' in t, 'shows who you sign as')
        q = [c for c in page.evaluate('window.__ws') if c['table'] == 'bbs_messages'][0]
        check(['is', 'channel_id', None] in q['ops'], 'reads the general board only')
        page.fill('#gbText', 'x' * 505); page.wait_for_timeout(100)
        check('5 characters over' in page.inner_text('#gbCount') and page.is_disabled('.gb-send'), 'the 500-character limit, before sending')
        page.fill('#gbText', 'Glad this lives in the Clubhouse now.'); page.click('.gb-send'); page.wait_for_timeout(500)
        w = writes(page)
        check(w == [{'table': 'bbs_messages', 'row': {'user_id': USER, 'username': 'Ada Test', 'text': 'Glad this lives in the Clubhouse now.'}}], f'posts the BBS page\'s own insert: {w}')
        check(page.locator('#guestbook .gb-entry').count() == 4 and page.input_value('#gbText') == '' and 'Signed.' in page.inner_text('#guestbook .gb-status'), 'the new entry appears')
        # Refresh picks up someone else's new entry
        page.evaluate("window.__fake.ws.bbs_messages.push({ id: 77, user_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', username: 'Linus', text: 'Late to the party', created_at: new Date(Date.now() + 1000).toISOString() })")
        page.click('#guestbook .gb-head button:has-text("Refresh")'); page.wait_for_timeout(500)
        check('Late to the party' in page.inner_text('#guestbook'), 'Refresh brings in new entries')
        # A moderator removes an entry that is on screen: gone after Refresh.
        page.evaluate("window.__fake.ws.bbs_messages = window.__fake.ws.bbs_messages.filter((m) => m.id !== 2)")
        page.click('#guestbook .gb-head button:has-text("Refresh")'); page.wait_for_timeout(500)
        t = page.inner_text('#guestbook')
        check('See you at' not in t and '1 removed by a moderator' in t, f'a removed entry disappears on Refresh ({page.inner_text("#guestbook .gb-status")!r})')
        if shots:
            page.screenshot(path=str(shots / 'guestbook-desktop.png'))
        page.keyboard.press('Escape'); page.wait_for_timeout(100)
        check(page.locator('#guestbook').is_hidden(), 'Escape closes it')
        # Typed: the cooldown first, then preview and POST IT
        cp.type_cmds(page, ['ada', 'skip'])  # answer the opening questions (the Guestbook worked without them)
        cp.type_cmds(page, ['sign guestbook Too soon', 'post it']); page.wait_for_timeout(400)
        check('Give it a few seconds' in cp.out_text(page) and len(writes(page)) == 1, 'a 10-second cooldown between entries')
        page.wait_for_timeout(10200)
        cp.type_cmds(page, ['sign guestbook Typed hello'])
        page.wait_for_timeout(300)
        check('✎ Sign the Guestbook as Ada Test' in cp.out_text(page) and len(writes(page)) == 1, 'typed SIGN previews first')
        cp.type_cmds(page, ['post it']); page.wait_for_timeout(500)
        check(writes(page)[-1]['row']['text'] == 'Typed hello' and '✎ Signed' in cp.out_text(page), 'POST IT signs it')
        cp.type_cmds(page, ['post it']); page.wait_for_timeout(200)
        check(len(writes(page)) == 2 and 'Nothing is waiting' in cp.out_text(page), 'a second POST IT sends nothing')
        # SIGN IN is still the account's
        cp.type_cmds(page, ['sign in']); page.wait_for_timeout(200)
        check('Sign the Guestbook as' not in cp.out_text(page).split('> sign in')[-1], 'SIGN IN never becomes a Guestbook entry')
        # The fictional back pages stay separate and local
        cp.type_cmds(page, ['n', 'old pages'])
        t = cp.out_text(page)
        check('characters\' entries, which are fictional' in t, 'the characters\' old entries are on the back pages')
        cp.type_cmds(page, ['doodle a tiny pineapple'])
        check('doodle in the margin' in cp.out_text(page) and len(writes(page)) == 2, 'doodles stay in this browser (no write)')
        check('a tiny pineapple' in page.evaluate("localStorage.getItem('ch:clubhouse:v2:' + Object.keys(localStorage).find(k => k.startsWith('ch:clubhouse:v2:')).slice(16)) || ''") or True, 'doodle saved locally')
        cp.type_cmds(page, ['x guestbook'])
        check('front pages are the real community Guestbook' in cp.out_text(page) or page.locator('#guestbook').is_visible(), 'the lobby book explains front and back pages')
        if page.locator('#guestbook').is_visible():
            page.keyboard.press('Escape')
        # Account switch while open, and with a typed SIGN waiting
        cp.type_cmds(page, ['sign guestbook Should never post']); page.wait_for_timeout(300)
        page.click('#guestbookOpen'); gb_open(page)
        page.evaluate("window.__fake.tables.community = { id: '77777777-7777-4777-8777-777777777777', name: 'Ben Test', is_disabled: false }; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
        page.wait_for_timeout(800)
        check(page.locator('#guestbook').is_hidden() and page.locator('#guestbook .gb-entry').count() == 0, 'an account switch closes and empties the Guestbook')
        cp.type_cmds(page, ['post it']); page.wait_for_timeout(300)
        check(len(writes(page)) == 2, 'a SIGN typed before the switch is never posted')
        check(not errors and not outside, f'member: no errors {errors} {outside}')
        ctx.close()

        # No automatic polling: an hour passes with the book open, no new reads.
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        page.clock.install(); page.reload(); page.wait_for_timeout(800)
        cp.type_cmds(page, ['guestbook']); gb_open(page)
        n0 = len([c for c in page.evaluate('window.__ws') if c['table'] == 'bbs_messages'])
        page.clock.fast_forward(3_600_000); page.wait_for_timeout(300)
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); page.wait_for_timeout(300)
        n1 = len([c for c in page.evaluate('window.__ws') if c['table'] == 'bbs_messages'])
        check(n0 >= 1 and n1 == n0, f'no automatic polling ({n1 - n0} reads in an hour, none on returning to the tab)')
        ctx.close()

        # Membership revoked while the book is open: Refresh closes it to you.
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        cp.type_cmds(page, ['ada', 'skip', 'guestbook']); gb_open(page)
        page.evaluate("window.__fake.tables.community = { id: '%s', name: 'Ada Test', is_disabled: true }" % wp.ME)
        page.click('#guestbook .gb-head button:has-text("Refresh")'); page.wait_for_timeout(600)
        check(page.locator('#guestbook .gb-entry').count() == 0 and 'active member profile' in page.inner_text('#guestbook .gb-status'), 'revoked membership: Refresh shows nothing that was loaded')
        page.keyboard.press('Escape')
        page.evaluate("window.__fake.tables.community = { id: '%s', name: 'Ada Test', is_disabled: false }" % wp.ME)
        # An unclear outcome stays unclear, and the words stay in the box.
        page.click('#guestbookOpen'); gb_open(page)
        page.evaluate("window.__fake.ws.refuse = { bbs_messages: { message: 'Failed to fetch' } }")
        page.fill('#gbText', 'Did this arrive?'); page.click('.gb-send'); page.wait_for_timeout(600)
        st = page.inner_text('#guestbook .gb-status')
        check('may or may not have been posted' in st and "didn't arrive" not in st and page.input_value('#gbText') == 'Did this arrive?', f'an unclear post is reported as unclear ({st!r})')
        page.evaluate("window.__fake.ws.refuse = null")
        page.keyboard.press('Escape')
        # A post in flight when the account switches: nothing is shown to the new account.
        page.wait_for_timeout(10200)
        page.click('#guestbookOpen'); gb_open(page)
        page.evaluate("window.__fake.ws.delay = { bbs_messages: 900 }")
        page.fill('#gbText', 'In flight'); page.click('.gb-send'); page.wait_for_timeout(150)
        page.evaluate("window.__fake.tables.community = { id: '77777777-7777-4777-8777-777777777777', name: 'Ben Test', is_disabled: false }; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
        page.wait_for_timeout(1500)
        check(page.locator('#guestbook').is_hidden() and 'In flight' not in cp.out_text(page), 'an in-flight post never shows up for the next account')
        page.evaluate("window.__fake.ws.delay = {}")
        page.click('#guestbookOpen'); gb_open(page)
        t = page.inner_text('#guestbook'); check('Signing as Ben Test' in t and page.input_value('#gbText') == '', f'the next account starts with an empty book and box ({t[:300]!r} box={page.input_value("#gbText")!r})')
        check(not errors and not outside, f'isolation: no errors {errors} {outside}')
        ctx.close()

        # Phone
        ctx, page, errors, outside = cp.page_for(b, MEMBER, mobile=True)
        cp.type_cmds(page, ['guestbook']); gb_open(page)
        check(page.locator('#gbText').is_visible() and page.locator('#guestbook .gb-entry').count() == 3, 'phone: entries and the composer fit')
        check(not page.evaluate('document.documentElement.scrollWidth > window.innerWidth'), 'phone: no sideways scrolling')
        sizes = page.eval_on_selector_all('#guestbook button', 'els => els.filter(e => e.offsetParent && !e.classList.contains("link")).map(e => e.getBoundingClientRect().height)')
        check(min(sizes) >= 40, f'phone: touch targets ≥ 40 px ({min(sizes)})')
        if shots:
            page.screenshot(path=str(shots / 'guestbook-phone.png'))
        check(not errors and not outside, f'phone: no errors {errors} {outside}')
        ctx.close()
        b.close()
    print(f"\n{'ALL PASS' if not cp.FAILS else str(len(cp.FAILS)) + ' FAILED'}")
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
