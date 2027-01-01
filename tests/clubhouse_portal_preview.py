#!/usr/bin/env python3
"""Browser checks for the Clubhouse as the Member Portal: /hub.html, the Member Desk and the
Innovation Engine workspace. Synthetic fixtures only; every outside request is intercepted.
Not part of CI (the workflow lives in a protected path); run before release:

    python3 -m http.server 3000 &
    python3 tests/clubhouse_portal_preview.py [--shots DIR]
"""
import argparse
import json
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
from clubhouse_preview import BASE, NOW, EVENTS, FAKE_SUPABASE, NEED, check, FAILS, type_cmds  # noqa: E402

VISITOR = {'session': None, 'tables': {'published_community_needs': [NEED]}}
MEMBER = {'session': {'user': {'id': '00000000-0000-4000-8000-000000000001', 'email': 'synthetic@example.test'}, 'access_token': 'fake-a', 'refresh_token': 'fake-r'},
          'tables': {'community': {'name': 'Ada Test', 'is_disabled': False}, 'published_community_needs': [NEED]}}
SERVICES = ['events', 'chat', 'discord', 'nearify', 'innovation', 'sandbox', 'news', 'swag', 'game', 'newsletter', 'donations', 'ie-hackathon', 'hacker-theater']
PROMOTED = 9  # events and newsletter signup have no room-walk button; two past events are collapsed


def context(browser, fake, mobile=None, storage=None):
    vp = {'width': 1280, 'height': 860} if not mobile else {'width': mobile, 'height': 740}
    ctx = browser.new_context(viewport=vp, **({'is_mobile': True, 'has_touch': True, 'device_scale_factor': 3} if mobile else {}))
    outside = []

    def route(r):
        url = r.request.url
        if url.startswith(BASE):
            return r.continue_()
        if url.startswith('https://esm.sh/@supabase/supabase-js'):
            return r.fulfill(status=200, content_type='application/javascript', body=FAKE_SUPABASE)
        if 'charlestonhacks-events' in url:
            return r.fulfill(status=200, content_type='application/json', body=json.dumps(EVENTS))
        if url.startswith('https://deckerd451.github.io/innovation-engine/'):
            outside.append(url)
            return r.fulfill(status=200, content_type='text/html', body='<!doctype html><title>IE stand-in</title><p id="ie">Innovation Engine stand-in</p>')
        outside.append(url)
        return r.abort()

    ctx.route('**/*', route)
    init = 'window.__fake = ' + json.dumps(fake) + ';'
    if storage:
        for k, v in storage.items():
            init += f'if (!sessionStorage.getItem("__seeded_{k}")) {{ localStorage.setItem({json.dumps(k)}, {json.dumps(v)}); sessionStorage.setItem("__seeded_{k}", "1"); }}'
    ctx.add_init_script(init)
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    return ctx, page, errors, outside


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    args = ap.parse_args()
    shots = Path(args.shots) if args.shots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch()

        # 1. A bookmark to /hub.html lands in the Clubhouse with the desk closed (visitor, desktop, real CSP).
        ctx, page, errors, outside = context(b, VISITOR)
        # This scenario exercises two upcoming events, independent of today's date.
        page.clock.set_fixed_time(NOW)
        page.goto(BASE + '/hub.html')
        page.wait_for_url('**/clubhouse/')
        page.wait_for_timeout(700)
        check(page.url == BASE + '/clubhouse/', '/hub.html -> /clubhouse/')
        check(not page.locator('#desk').is_visible() and page.locator('#home').is_visible(), 'normal entrance from /hub.html: the home screen')
        page.evaluate("location.hash = 'play'")  # the rest is about the desk in the adventure
        page.wait_for_timeout(200)
        if shots:
            page.screenshot(path=str(shots / 'entrance-desktop.png'))
        page.click('#deskBtn')
        page.wait_for_timeout(200)
        check(page.locator('#desk').is_visible(), 'Desk opens immediately without a name')
        check(page.locator('#desk li[data-service]').count() == len(SERVICES), 'the desk lists all 13 services')
        check([page.locator('#desk li[data-service]').nth(i).get_attribute('data-service') for i in range(len(SERVICES))] == SERVICES, 'in the audited order')
        check(page.locator('#desk #deskWho, #desk [data-auth], #desk #deskSignout').count() == 0, 'the desk does not duplicate account controls')
        check('Visiting' in page.locator('#who').text_content(), 'the panel says you are visiting')
        check(page.locator('#signinBox [data-auth="google"]').count() == 1 and page.locator('#signinBox [data-auth="github"]').count() == 1, 'Google and GitHub sign-in belong to the panel')
        check('Show & Tell' in page.inner_text('#deskEvents') and 'Community Coffee' in page.inner_text('#deskEvents'), 'upcoming events on the desk, no walking needed')
        check(page.locator('#deskEvents button', has_text='Follow up in Innovation Engine').count() == 2, 'each event offers a follow-up in Innovation Engine')
        check(page.locator('#desk .desk-place:visible').count() == 0, 'no "find it" walks while the game still needs a name')
        check(page.title() == 'Member Portal · The Clubhouse · CharlestonHacks', 'page title presents the Member Portal')
        if shots:
            page.screenshot(path=str(shots / 'desk-desktop.png'))
        page.keyboard.press('Escape')
        page.wait_for_timeout(150)
        check(not page.evaluate('document.getElementById("desk").open'), 'Escape closes the desk')
        type_cmds(page, ['desk'])
        page.wait_for_timeout(150)
        check(page.evaluate('document.getElementById("desk").open'), 'DESK typed at the name prompt opens the desk')
        page.keyboard.press('Escape')
        type_cmds(page, ['Sam', 'skip'])
        page.click('#deskBtn')
        page.wait_for_timeout(150)
        check(page.locator('#desk .desk-place:visible').count() == PROMOTED, '"find it" buttons once playing (past events stay collapsed)')
        check(not page.locator('#desk li[data-service="ie-hackathon"]').is_visible(), 'Hackathon and Hacker Theater are not promoted: collapsed under past events')
        # Source filter, as on the card portal.
        page.click('#desk [data-source-filter="community"]')
        page.wait_for_timeout(100)
        ev = page.inner_text('#deskEvents')
        check('Show & Tell' in ev and 'Community Coffee' not in ev and page.get_attribute('#desk [data-source-filter="community"]', 'aria-pressed') == 'false', 'the source filter hides community events')
        page.click('#desk [data-source-filter="community"]')
        page.wait_for_timeout(100)
        check('Community Coffee' in page.inner_text('#deskEvents'), 'and brings them back')
        # The Guestbook is the primary discussion place, opened in place.
        page.click('#desk li[data-service="chat"] .desk-primary')
        page.wait_for_timeout(300)
        check(not page.evaluate('document.getElementById("desk").open') and page.locator('.gb').count() >= 1 and page.locator('.gb').first.is_visible(), 'Community discussion opens the Guestbook here, not another page')
        page.keyboard.press('Escape')
        page.wait_for_timeout(150)
        page.click('#deskBtn')
        page.wait_for_timeout(150)
        page.click('#desk li[data-service="innovation"] .desk-place')
        page.wait_for_timeout(250)
        t = page.inner_text('#out')
        check(not page.evaluate('document.getElementById("desk").open') and 'The Workshop' in page.inner_text('#stRoom'), '"find it" walks to the Workshop')
        check(page.locator('#out a.door[href="/clubhouse/innovation-engine.html"]').count() >= 1, 'the tube offers the signed-in workspace')
        check('Workspace' in t or 'workspace' in t, 'and says so')
        page.click('#deskBtn')
        page.click('#deskEvents button >> nth=0')
        page.wait_for_url('**/clubhouse/innovation-engine.html')
        page.wait_for_timeout(700)
        ctxv = page.evaluate('JSON.parse(localStorage.getItem("ch:portal-event-context") || "null")')
        check(ctxv and ctxv['event']['source'] in ('CharlestonHacks', 'Community') and ctxv['event']['title'], 'the event waits for Innovation Engine (visitor: kept until sign-in)')
        check(page.locator('#portal-buildspace-auth-gate').is_visible() and page.locator('[data-portal-provider="google"]').is_visible(), 'visitors see the sign-in gate on the workspace')
        check(not page.locator('#portal-buildspace-frame').is_visible(), 'and no Innovation Engine frame')
        page.click('[data-portal-provider="google"]')
        page.wait_for_timeout(500)
        page.goto(BASE + '/robots.txt')  # the fake provider page is gone; read this origin's storage from a neutral page
        oauth = page.evaluate('JSON.parse(localStorage.getItem("__fake_oauth") || "null")')
        check(oauth and oauth['options']['redirectTo'] == BASE + '/bbs.html', 'workspace sign-in returns through the allow-listed /bbs.html, as before')
        marks = page.evaluate('[localStorage.getItem("ch:portal-return-to-buildspace"), localStorage.getItem("ch:bbs-return-to-hub")]')
        check(all(marks), 'and leaves the two return markers the BBS and /hub.html use')
        check(not [e for e in errors if 'provider.test' not in e and 'ERR_' not in e], 'no page errors (visitor): ' + '; '.join(errors[:3]))
        ctx.close()

        # 2. Back from sign-in: /bbs.html sends people to /hub.html, which returns them to the workspace.
        now = str(int(time.time() * 1000))
        ctx, page, errors, outside = context(b, MEMBER, storage={'ch:portal-return-to-buildspace': now,
                                                                 'ch:portal-event-context': json.dumps({'savedAt': int(now), 'event': {'title': 'Show & Tell', 'startDate': '2026-12-17T23:00:00Z', 'link': '', 'source': 'CharlestonHacks', 'nearifyJoinUrl': ''}})})
        page.goto(BASE + '/hub.html')
        page.wait_for_url('**/clubhouse/innovation-engine.html')
        page.wait_for_timeout(900)
        check(page.url == BASE + '/clubhouse/innovation-engine.html', '/hub.html after sign-in -> the Innovation Engine workspace')
        check(page.evaluate('localStorage.getItem("ch:portal-return-to-buildspace")') is None, 'the return marker is used once')
        check(page.locator('#portal-buildspace-frame').get_attribute('src') == 'https://deckerd451.github.io/innovation-engine/', 'members get Innovation Engine in the frame')
        check(not page.locator('#portal-buildspace-auth-gate').is_visible(), 'without a sign-in gate')
        check(page.inner_text('#portal-account-name') == 'Ada Test' and page.locator('#portal-sign-out').is_visible(), 'account name and Sign out in the bar')
        check(page.locator('a.ws-back[href="/clubhouse/"]').is_visible(), 'a way back to the Clubhouse')
        check(any(u.startswith('https://deckerd451.github.io/innovation-engine/') for u in outside), 'the frame requested Innovation Engine (stand-in)')
        check(not [e for e in errors if 'ERR_' not in e], 'no page errors (member workspace): ' + '; '.join(errors[:3]))
        ctx.close()

        # 3. Saved adventures survive the move: the same browser save comes back through /hub.html.
        save = {'v': 1, 'name': 'Rowan', 'room': 'lounge', 'moves': 12}
        ctx, page, errors, outside = context(b, VISITOR, storage={'ch:clubhouse:v1': json.dumps(save)})
        page.goto(BASE + '/hub.html')
        page.wait_for_url('**/clubhouse/')
        page.wait_for_timeout(700)
        page.keyboard.press('Escape')
        t = page.inner_text('#out')
        check('Welcome back, Rowan' in t, 'the saved adventure is still there after /hub.html')
        ctx.close()

        # 4. Member, phone sizes: the Desk is in the status bar, full-screen, and nothing overflows.
        for width in (390, 320):
            ctx, page, errors, outside = context(b, MEMBER, mobile=width)
            page.goto(BASE + '/clubhouse/#play')
            page.wait_for_timeout(800)
            check(page.locator('#deskBtn').is_visible() and page.locator('#panelBtn').is_visible() and page.locator('#ea').is_visible(), f'{width}px: Desk, Early access and Panel fit in the status bar')
            check(not page.locator('#desk').is_visible(), f'{width}px: normal Clubhouse entrance')
            check(page.inner_text('#out').count('Type YES to use your first name') == 1, f'{width}px: one member name prompt')
            if shots:
                page.screenshot(path=str(shots / f'entrance-{width}.png'))
            box = page.locator('#status').bounding_box()
            check(page.evaluate('document.getElementById("status").scrollWidth <= document.getElementById("status").clientWidth + 1'), f'{width}px: the status bar does not overflow')
            page.click('#deskBtn')
            page.wait_for_timeout(200)
            d = page.locator('#desk').bounding_box()
            check(d and d['width'] >= width - 1 and d['x'] <= 1, f'{width}px: the desk fills the screen')
            check(page.evaluate('document.getElementById("desk").scrollWidth <= document.getElementById("desk").clientWidth + 1'), f'{width}px: no sideways scrolling in the desk')
            check(page.locator('#desk #deskWho, #desk [data-auth], #desk #deskSignout').count() == 0, f'{width}px: no duplicate account controls on the desk')
            small = page.evaluate('''[...document.querySelectorAll('#desk a, #desk button')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 30).map((e) => e.textContent.trim()).slice(0, 5)''')
            check(not small, f'{width}px: tap targets at least 30px tall {small}')
            if shots:
                page.screenshot(path=str(shots / f'desk-{width}.png'))
            page.click('#deskClose')
            page.wait_for_timeout(150)
            check(not page.evaluate('document.getElementById("desk").open'), f'{width}px: Close closes the desk')
            page.click('#panelBtn')
            check('Signed in as Ada Test' in page.inner_text('#who') and page.locator('#signoutBtn').is_visible(), f'{width}px: account and sign-out are accessible in the panel')
            page.keyboard.press('Escape')
            check(not [e for e in errors if 'ERR_' not in e], f'{width}px: no page errors: ' + '; '.join(errors[:3]))
            ctx.close()

        # 4b. The adventure fails to start: the desk still opens, from the button and from /hub.html, with its links.
        for broken in ('syntax', 'missing'):
            ctx, page, errors, outside = context(b, VISITOR)
            def bad(r, broken=broken):
                if '/clubhouse/engine.js' in r.request.url:
                    return r.fulfill(status=404, body='') if broken == 'missing' else r.fulfill(status=200, content_type='application/javascript', body='export const x = ;')
                return r.fallback()
            page.route('**/clubhouse/engine.js*', bad)
            page.goto(BASE + '/hub.html#desk')
            page.wait_for_url('**/clubhouse/')
            page.wait_for_timeout(1200)
            check(page.evaluate('document.getElementById("desk").open'), f'adventure broken ({broken}): /hub.html#desk still opens the desk')
            check(page.locator('#deskNote').is_visible() and 'couldn\'t start' in page.inner_text('#deskNote'), f'adventure broken ({broken}): the desk says so plainly')
            check(page.locator('#desk a[href="/clubhouse/innovation-engine.html"]').is_visible() and page.locator('#desk a[href="/news.html?returnTo=clubhouse"]').is_visible(), f'adventure broken ({broken}): its links still work')
            page.keyboard.press('Escape'); page.wait_for_timeout(100)
            page.locator('#home a:visible', has_text='Member Desk').click(); page.wait_for_timeout(150)
            check(page.evaluate('document.getElementById("desk").open'), f'adventure broken ({broken}): the Desk button still opens it')
            page.click('#desk li[data-service="chat"] .desk-primary')
            page.wait_for_url('**/bbs.html')
            check(page.url.endswith('/bbs.html'), f'adventure broken ({broken}): Community discussion falls back to the BBS board')
            ctx.close()

        # 5. Pages opened from the portal link home to the Clubhouse.
        ctx, page, errors, outside = context(b, VISITOR)
        page.goto(BASE + '/news.html?returnTo=clubhouse')
        page.wait_for_timeout(500)
        check(page.locator('a[href="/clubhouse/"]').count() >= 1 and page.locator('a[href="index.html"]').count() == 0, 'News links home to the Clubhouse')
        page.goto(BASE + '/news.html')
        page.wait_for_timeout(300)
        check(page.locator('a[href="/clubhouse/"]').count() == 0, 'News opened on its own is unchanged')
        ctx.close()
        b.close()

    print(f'\n{len(FAILS)} failure(s)')
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
