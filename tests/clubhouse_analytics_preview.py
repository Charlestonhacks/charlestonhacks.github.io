#!/usr/bin/env python3
"""Usage counts (clubhouse/analytics.js) in Chromium: consent first, private exploration
respected, fixed events only. Every request to a Google host is recorded and answered locally.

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


HIT_FIELDS = {'v', 'tid', 'cid', 'sid', 'sct', 'seg', '_p', '_s', '_et', 'en', 'dl', 'dt', '_fv', '_ss', '_nsi', 'npa'}
ALLOWED = {
    'clubhouse_visit': {'ep.visit': {'first', 'returning'}, 'ep.member': {'yes', 'no'}},
    'clubhouse_room': {'ep.room': {'porch', 'lobby', 'lounge', 'workshop', 'sandbox', 'roof', 'cellar'}},
    'guestbook_open': {'ep.via': {'panel', 'command', 'object'}},
    'guestbook_post': {},
    'yarn_wall_open': {'ep.via': {'panel', 'command', 'object'}},
    'workshop_action': {'ep.action': {'projects', 'needs_help', 'opportunities', 'skills', 'collaborate', 'idea_card', 'join_request', 'interest', 'project_created'}},
}


def ga(page, google):
    """Record every request to any Google host (answered locally; nothing leaves the test)."""
    def handle(route):
        r = route.request
        google.append({'url': r.url, 'method': r.method, 'body': r.post_data, 'headers': r.headers})
        route.fulfill(status=204, body='')
    for pat in ['https://*.googletagmanager.com/**', 'https://*.google-analytics.com/**', 'https://*.analytics.google.com/**', 'https://*.doubleclick.net/**', 'https://*.google.com/**']:
        page.context.route(pat, handle)


def hits(google):
    from urllib.parse import urlsplit, parse_qsl
    out = []
    for g in google:
        u = urlsplit(g['url'])
        out.append(dict(parse_qsl(u.query, keep_blank_values=True)) | {'_host': u.netloc, '_path': u.path})
    return out


def only_allowed(google):
    """Every request: the one collection endpoint, no body, no cookies or referrer, listed fields and values only."""
    bad = []
    for g, h in zip(google, hits(google)):
        if h['_host'] != 'www.google-analytics.com' or h['_path'] != '/g/collect': bad.append(('host', g['url']))
        if g['body']: bad.append(('body', g['body']))
        if 'cookie' in g['headers'] or 'referer' in g['headers']: bad.append(('header', g['url']))
        en = h.get('en'); spec = ALLOWED.get(en)
        if spec is None: bad.append(('event', en)); continue
        for k, v in h.items():
            if k.startswith('_') and k in ('_host', '_path'): continue
            if k in HIT_FIELDS: continue
            if k in spec and v in spec[k]: continue
            bad.append((k, v))
        if h.get('tid') != 'G-6NDKG07DY6' or h.get('dl') != cp.BASE + '/clubhouse/' or h.get('dt') != 'Clubhouse': bad.append(('page', h.get('tid'), h.get('dl'), h.get('dt')))
    return bad


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # Local development must never count, even with consent.
        ctx, page, errors, outside = cp.page_for(b, gp.MEMBER)
        google = []; ga(page, google)
        page.evaluate("localStorage.setItem('ch:clubhouse:analytics:v1', 'granted')")
        page.reload(); page.wait_for_timeout(900)
        check(not google, 'localhost cannot send counts')
        ctx.close()

        # Exercise the real production-origin gate using only local fixtures. All
        # requests bearing the live origin are fulfilled by the local HTTP server.
        local_base = cp.BASE
        cp.BASE = 'https://charlestonhacks.com'
        local_page_for = cp.page_for
        cp.page_for = lambda *args, **kwargs: local_page_for(*args, serve_base=local_base, **kwargs)

        admin_fixture = json.loads(json.dumps(gp.MEMBER))
        admin_fixture['tables']['community']['user_role'] = 'admin'
        ctx, page, errors, outside = cp.page_for(b, admin_fixture)
        google = []; ga(page, google)
        page.evaluate("localStorage.setItem('ch:clubhouse:analytics:v1', 'granted')")
        page.reload(); page.wait_for_timeout(900)
        check('Admin activity is excluded' in page.inner_text('#usageBox') and not google, 'admin consent never generates counts')
        if not page.locator('#panelSettings').evaluate('(el) => el.open'):
            page.click('#panelSettings > summary')
        page.click('#usageTest')
        check('Testing mode: this browser' in page.inner_text('#usageBox'), 'explicit testing mode enabled')
        page.reload(); page.wait_for_timeout(900)
        check('Testing mode: this browser' in page.inner_text('#usageBox') and not google, 'testing mode persists on reload')
        ctx.close()

        # Default: asked, nothing sent.
        ctx, page, errors, outside = cp.page_for(b, gp.MEMBER)
        google = []; ga(page, google)
        page.goto(cp.BASE + '/clubhouse/?code=SECRETCODE'); page.wait_for_timeout(800)
        cp.type_cmds(page, ['ada', 'skip', 'n', 'guestbook']); page.wait_for_timeout(500); page.keyboard.press('Escape')
        t = page.inner_text('#usageBox')
        check('Help us see which parts' in t and page.locator('#usageYes').is_visible(), 'asks first, in plain words')
        check(not google and 'ch:clubhouse:analytics-client:v1' not in page.evaluate('Object.keys(localStorage)'), 'nothing sent or stored before a yes')
        # Yes
        if not page.locator('#panelSettings').evaluate('(el) => el.open'):
            page.click('#panelSettings > summary')
        page.click('#usageYes'); page.wait_for_timeout(400)
        names = [h['en'] for h in hits(google)]
        check(names[:2] == ['clubhouse_visit', 'clubhouse_room'], f'after yes: visit and the current room counted: {names}')
        page.click('#guestbookOpen'); gp.gb_open(page)
        page.fill('#gbText', 'A private-ish thought, ada@example.com, 843-555-0100'); page.click('.gb-send'); page.wait_for_timeout(500); page.keyboard.press('Escape')
        if not page.locator('#yarnOpen').is_visible():
            page.locator('details:has(#yarnOpen) > summary').click()
        page.click('#yarnOpen'); page.wait_for_timeout(800); page.keyboard.press('Escape')
        cp.type_cmds(page, ['e', 'e', 'projects']); page.wait_for_timeout(500)
        # Things Enhanced measurement would count if Google's script were here: scrolling, a form-like
        # field, an outbound link, a history change. None of them may produce a request.
        before = len(google)
        page.mouse.wheel(0, 3000); page.evaluate("history.pushState({}, '', '/clubhouse/?q=search-term'); history.back()"); page.wait_for_timeout(400)
        page.click('#side a[href^="https://nearify.org"]', modifiers=['ControlOrMeta']); page.wait_for_timeout(400)
        check(len(google) == before, f'scrolls, history changes and outbound links send nothing: {[h["en"] for h in hits(google)[before:]]}')
        got = [(h['en'], {k: v for k, v in h.items() if k.startswith('ep.')}) for h in hits(google)]
        for want in [('guestbook_open', {'ep.via': 'panel'}), ('guestbook_post', {}), ('yarn_wall_open', {'ep.via': 'panel'}), ('workshop_action', {'ep.action': 'projects'}), ('clubhouse_room', {'ep.room': 'lobby'})]:
            check(want in got, f'counted: {want}')
        check(not any('googletagmanager' in g['url'] for g in google) and not page.evaluate('!!window.gtag || !!window.dataLayer || !!document.querySelector("script[src*=google]")'), 'Google\'s script never loads')
        check(not only_allowed(google), f'only listed events, values and fields; one endpoint; no body, cookie or referrer: {only_allowed(google)[:3]}')
        blob = json.dumps(google)
        for secret in ['Ada', 'private-ish', 'example.com', '843-555', 'SECRETCODE', gp.USER, wp_me(), 'search-term']:
            check(secret not in blob, f'never sent: {secret[:24]}')
        cid1 = hits(google)[-1]['cid']
        check(len({h['cid'] for h in hits(google)}) == 1 and len({h['sid'] for h in hits(google)}) == 1, 'one anonymous id and one session for this person')
        # Account switch: a new, unlinked id; nothing about either account.
        page.evaluate("window.__fake.tables.community = { id: '77777777-7777-4777-8777-777777777777', name: 'Ben Test', is_disabled: false }; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
        page.wait_for_timeout(900)
        after = hits(google)[len(got):]
        check(after and after[0]['en'] == 'clubhouse_visit' and all(h['cid'] != cid1 for h in after), f'another account: counted afresh with a new id: {[(h["en"], h["cid"] == cid1) for h in after]}')
        check('Ben' not in json.dumps(google) and '000000000009' not in json.dumps(google) and not only_allowed(google), 'another account: nothing about either account sent')
        stored = page.evaluate("localStorage.getItem('ch:clubhouse:analytics-client:v1')") or ''
        check(gp.USER not in stored and '000000000009' not in stored, f'no account id stored for counting: {stored}')
        # Turn off: nothing further, the id is deleted.
        if not page.locator('#panelSettings').evaluate('(el) => el.open'):
            page.click('#panelSettings > summary')
        page.click('#usageNo'); n = len(google)
        cp.type_cmds(page, ['w', 'guestbook']); page.wait_for_timeout(300); page.keyboard.press('Escape')
        page.mouse.wheel(0, 2000); page.wait_for_timeout(300)
        check(len(google) == n, 'turning off stops everything further')
        check(page.evaluate("localStorage.getItem('ch:clubhouse:analytics-client:v1')") is None, 'turning off deletes the anonymous id')
        page.reload(); page.wait_for_timeout(900); cp.type_cmds(page, ['look'])
        check(len(google) == n, 'and stays off after a reload')
        check(not errors, f'no errors {errors}')
        ctx.close()

        # Exploring privately: nothing, even with counts on.
        ctx, page, errors, outside = cp.page_for(b, gp.MEMBER)
        google = []; ga(page, google)
        page.evaluate("localStorage.setItem('ch:clubhouse:analytics:v1', 'granted'); localStorage.setItem('ch:clubhouse:presence-choice:v1', JSON.stringify({'%s': {choice: 'private'}}))" % gp.USER)
        page.reload(); page.wait_for_timeout(1000)
        cp.type_cmds(page, ['ada', 'skip', 'n', 'guestbook']); page.wait_for_timeout(400)
        check('exploring privately' in page.inner_text('#presence') and not google, 'exploring privately: nothing sent')
        ctx.close()

        # Global Privacy Control: not asked, nothing sent.
        ctx, page, errors, outside = cp.page_for(b, gp.VISITOR)
        google = []; ga(page, google)
        ctx.add_init_script("Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })")
        page.evaluate("localStorage.setItem('ch:clubhouse:analytics:v1', 'granted')")
        page.reload(); page.wait_for_timeout(800)
        cp.type_cmds(page, ['sam', 'skip', 'n'])
        check('asks sites not to track' in page.inner_text('#usageBox') and page.locator('#usageYes').is_hidden(), 'GPC: told, not asked')
        check(not google, 'GPC: nothing sent, even after an earlier yes')
        ctx.close()
        b.close()
    print(f"\n{'ALL PASS' if not cp.FAILS else str(len(cp.FAILS)) + ' FAILED'}")
    sys.exit(1 if cp.FAILS else 0)


def wp_me():
    import clubhouse_workshop_preview as wp
    return wp.ME


if __name__ == '__main__':
    main()
