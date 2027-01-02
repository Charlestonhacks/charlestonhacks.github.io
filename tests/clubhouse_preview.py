#!/usr/bin/env python3
"""Browser checks for /clubhouse/ against synthetic fixtures. Not part of CI.

Also checks the homepage navigation (desktop and mobile menu) and the Sandbox game cabinet.

Serve the repo root first:   python3 -m http.server 3000
Then run:                    python3 tests/clubhouse_preview.py [--axe path/to/axe.min.js] [--shots DIR]

Every outside request is intercepted. Supabase is replaced by an in-page fake, so no
production data is read or written. Requires the Python Playwright package with Chromium.
"""
import argparse
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE = 'http://localhost:3000'
NOW = '2026-12-14T15:00:00Z'
EVENTS = {'events': [
    {'title': 'CharlestonHacks Presents: Show & Tell', 'link': 'https://www.meetup.com/charlestonhacks/events/111/', 'startDate': '2026-12-17T23:00:00Z', 'location': 'Synthetic Venue'},
    {'title': 'Community Coffee', 'link': 'https://www.meetup.com/techyeet/events/222/', 'startDate': '2026-12-16T14:00:00Z'},
]}
NEED = {'id': 'n1', 'need_title': 'Synthetic need', 'need_summary': 'A test record.', 'organization_name': 'Test Org',
        'capabilities': ['design', 'web'], 'action_label': 'Help out', 'action_url': 'https://example.org/need',
        'published_at': NOW, 'expires_at': '2027-01-01T00:00:00Z'}

FAKE_SUPABASE = r"""
export function createClient() {
  const F = window.__fake;
  window.__tables = [];
  const listeners = [];
  // The session survives page loads in this fake (like Supabase's own storage): '__fake_session' in localStorage.
  const current = () => { const s = localStorage.getItem('__fake_session'); return s === null ? F.session : JSON.parse(s); };
  const fire = (session) => listeners.forEach((cb) => cb(session ? 'SIGNED_IN' : 'SIGNED_OUT', session));
  window.__authFire = (session) => { F.session = session; localStorage.removeItem('__fake_session'); fire(session); };
  const result = (table, single, eq) => Promise.resolve(F.fail ? { data: null, error: new Error('down') }
    : { data: single ? ((table === 'community' && F.profiles && eq) ? (F.profiles[eq] ?? null) : (F.tables[table] ?? null)) : (F.tables[table] ?? []), error: null });
  return {
    auth: {
      getSession: async () => ({ data: { session: current() }, error: null }),
      onAuthStateChange: (cb) => { listeners.push(cb); return { data: { subscription: { unsubscribe() {} } } }; },
      // Fake provider round trip: https://provider.test/ is answered by the test with a redirect to /bbs.html.
      signInWithOAuth: async ({ provider, options }) => {
        localStorage.setItem('__fake_oauth', JSON.stringify({ provider, options }));
        return { data: { url: 'https://provider.test/authorize?provider=' + provider + '&redirect_to=' + encodeURIComponent(options.redirectTo) }, error: null };
      },
      exchangeCodeForSession: async (code) => {
        const user = (F.users || {})[code];
        if (!user) return { data: null, error: new Error('invalid code') };
        const session = { user };
        localStorage.setItem('__fake_session', JSON.stringify(session));
        localStorage.setItem('supabase.auth.token', JSON.stringify({ access_token: 'fake', user })); // where the real client keeps it
        setTimeout(() => fire(session), 0);
        return { data: { session }, error: null };
      },
      signOut: async (opts) => {
        localStorage.setItem('__fake_signout', JSON.stringify(opts || null));
        localStorage.setItem('__fake_session', 'null');
        localStorage.removeItem('supabase.auth.token');
        setTimeout(() => fire(null), 0);
        return { error: null };
      },
    },
    from(table) {
      window.__tables.push(table);
      let eqv = null;
      const q = { select: () => q, eq: (_k, v) => { eqv = v; return q; }, gt: () => q, order: () => q, limit: () => result(table, false), maybeSingle: () => result(table, true, eqv) };
      return q;
    },
    channel() { throw new Error('realtime not expected in the Clubhouse'); },
    // Fake presence server: names only for the caller's room, counts for every room.
    rpc(fn, args) {
      // What a visitor may see of the Lounge; not part of presence, so not in its log.
      if (fn === 'clubhouse_art') return Promise.resolve(F.art ? { data: F.art, error: null } : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      (window.__rpc = window.__rpc || []).push({ fn, args, at: Date.now() });
      const P = F.presence;
      if (!P) return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      if (fn === 'clubhouse_presence_leave') return Promise.resolve({ data: null, error: null });
      // Like production before the social migration: the function doesn't exist (the browser falls back).
      if (fn.startsWith('clubhouse_social_') && !P.social) return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      if (fn.startsWith('clubhouse_social_') && fn !== 'clubhouse_social_sync') return Promise.resolve(window.__socialCall ? window.__socialCall(fn, args) : { data: { ok: true }, error: null });
      if (P.down) return Promise.resolve({ data: null, error: { message: 'Failed to fetch' } });
      if (P.paused) return Promise.resolve({ data: { ok: false, visible: false, reason: 'paused' }, error: null });
      if (P.full) return Promise.resolve({ data: { ok: false, visible: false, reason: 'clubhouse_full' }, error: null });
      const room = args.p_room;
      const counts = {};
      for (const [r, list] of Object.entries(P.rooms)) if (list.length) counts[r] = list.length;
      counts[room] = (counts[room] || 0) + 1;
      const data = { ok: true, visible: true, tag: (room + 'x'.repeat(32)).replace(/[^0-9a-f]/g, 'a').slice(0, 32), room, people: ['Ada Test', ...(P.rooms[room] || [])], counts };
      if (fn === 'clubhouse_social_sync') {
        // Fake social server: room messages after the cursor (tests add them to window.__talk.msgs).
        const T = window.__talk = window.__talk || { msgs: [], next: 1, removed: [] };
        const mine = T.msgs.filter((m) => m.room === room && m.id > (args.p_after || 0)).slice(0, 30);
        data.social = { on: !P.socialOff, messages: P.socialOff ? [] : mine.map(({ room: _r, ...m }) => m), removed: T.removed,
                        cursor: Math.max(args.p_after || 0, ...mine.map((m) => m.id)), active: T.msgs.some((m) => m.room === room && Date.now() - m.t < 60000) };
      }
      return Promise.resolve({ data, error: null });
    },
  };
}
"""

FAILS = []


def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond:
        FAILS.append(msg)


def page_for(browser, fake, events=EVENTS, mobile=False, storage=None, axe=False, serve_base=None):
    ctx = browser.new_context(bypass_csp=axe, **({'viewport': {'width': 390, 'height': 844}, 'device_scale_factor': 3, 'is_mobile': True, 'has_touch': True,
                                  'user_agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'}
                               if mobile else {'viewport': {'width': 1280, 'height': 860}}))
    outside = []

    def route(r):
        url = r.request.url
        if url.startswith(BASE):
            if events is None and url.endswith('/assets/data/events.json'):
                return r.fulfill(status=404, body='')
            if serve_base:
                return r.fulfill(response=r.fetch(url=serve_base + url[len(BASE):], max_redirects=0))
            return r.continue_()
        if url.startswith('https://esm.sh/@supabase/supabase-js'):
            return r.fulfill(status=200, content_type='application/javascript', body=FAKE_SUPABASE)
        if 'charlestonhacks-events' in url:
            return r.fulfill(status=200, content_type='application/json', body=json.dumps(events)) if events else r.fulfill(status=503, body='')
        outside.append(url)
        return r.abort()

    ctx.route('**/*', route)
    ctx.add_init_script('window.__fake = ' + json.dumps(fake) + ';' + (f'localStorage.setItem("ch:clubhouse:v1", {json.dumps(json.dumps(storage))});' if storage else ''))
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.goto(BASE + '/clubhouse/#play')
    page.wait_for_timeout(600)
    return ctx, page, errors, outside


def type_cmds(page, cmds):
    for c in cmds:
        page.fill('#cmd', c)
        page.press('#cmd', 'Enter')
        page.wait_for_timeout(40)


def out_text(page):
    return page.inner_text('#out')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--axe')
    ap.add_argument('--shots')
    args = ap.parse_args()
    shots = Path(args.shots) if args.shots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    visitor = {'session': None, 'tables': {'published_community_needs': [NEED]}}
    member = {'session': {'user': {'id': '00000000-0000-4000-8000-000000000001'}},
              'tables': {'community': {'name': 'Ada Test', 'is_disabled': False}, 'published_community_needs': [NEED]}}
    disabled = {'session': {'user': {'id': '00000000-0000-4000-8000-000000000002'}}, 'tables': {'community': {'name': 'Off', 'is_disabled': True}}}

    with sync_playwright() as p:
        b = p.chromium.launch()

        # Visitor on desktop
        # bypass_csp only so axe can be injected; the reload pass below runs under the real CSP.
        ctx, page, errors, outside = page_for(b, visitor, axe=bool(args.axe))
        html = page.content()
        check('<meta name="robots" content="index, follow">' in html and 'rel="canonical"' in html, 'indexable Member Portal with a canonical address')
        check(page.inner_text('#who') == 'Visiting · not signed in', 'visitor identity shown')
        type_cmds(page, ['sam', '1 4', 'n', 'read board'])
        t = out_text(page)
        check('Show & Tell' in t and 'RSVP on Meetup' in t, 'real calendar fixture appears on the board')
        check(page.locator('#out a.door[href="https://www.meetup.com/charlestonhacks/events/111/"]').count() == 1, 'event link is a real anchor')
        type_cmds(page, ['e', 'needs'])
        check('Synthetic need' in out_text(page), 'published need appears on the pegboard')
        type_cmds(page, ['who', 'bbs'])
        page.wait_for_timeout(300)
        check(page.locator('#guestbook').is_visible() and page.locator('#out a[href="/bbs.html"]').count() == 0, 'BBS (and the lounge terminal) open the Guestbook here, with no BBS link')
        page.keyboard.press('Escape'); page.wait_for_timeout(150)
        tables = page.evaluate('window.__tables')
        check(set(tables) <= {'published_community_needs'}, f'visitor reads only public needs: {sorted(set(tables))}')
        check(not outside, f'no other outside requests: {outside[:3]}')
        check(not errors, f'no console errors: {errors[:2]}')
        check(not page.locator('#presence').is_visible() and page.evaluate('window.__rpc') is None, 'visitors see no presence controls and send nothing')
        if shots:
            page.screenshot(path=str(shots / 'clubhouse-desktop.png'))
        if args.axe:
            page.add_script_tag(path=args.axe)
            res = page.evaluate("axe.run(document, {runOnly: ['wcag2a','wcag2aa','wcag21a','wcag21aa']})")
            v = [(x['id'], len(x['nodes'])) for x in res['violations']]
            check(not v, f'axe WCAG A/AA desktop: {v}')
        state = json.dumps(json.loads(page.evaluate('localStorage.getItem("ch:clubhouse:v2:guest")'))['state'])
        ctx.close()

        # Recovery of a pre-release (v1) save, in a fresh browser profile
        ctx, page, errors, _ = page_for(b, visitor, storage=json.loads(state))
        check('Welcome back, sam' in out_text(page), 'a pre-release save is recovered (CSP enforced)')
        check(page.evaluate('localStorage.getItem("ch:clubhouse:v1")') is None and page.evaluate('localStorage.getItem("ch:clubhouse:v1:backup")') is not None, 'the old save is migrated and kept as a backup')
        check(not errors, f'no CSP or console errors under the real policy: {errors[:2]}')
        saved_room = {'lounge': 'Lounge', 'workshop': 'Workshop', 'lobby': 'Lobby'}.get(json.loads(state)['room'], '?')
        check(saved_room in page.inner_text('#stRoom'), f'saved room restored ({saved_room})')
        ctx.close()

        # Member, then sign-out mid-session
        ctx, page, errors, _ = page_for(b, member)
        check(page.inner_text('#who') == 'Signed in as Ada Test', 'member identity read from the existing session')
        type_cmds(page, ['yes', 'skip', 'real'])
        check('signed in as Ada Test' in out_text(page), 'REAL reports the live sign-in')
        tables = page.evaluate('window.__tables')
        check(set(tables) <= {'community', 'published_community_needs'}, f'member reads only own profile and public needs: {sorted(set(tables))}')
        page.evaluate('window.__authFire(null)')
        page.wait_for_timeout(150)
        check(page.inner_text('#who') == 'Visiting · not signed in', 'sign-out elsewhere clears the member state')
        check('Ada Test' not in page.inner_text('#side'), 'no member name left in the panel after sign-out')
        ctx.close()

        # Disabled account
        ctx, page, errors, _ = page_for(b, disabled)
        check('member features unavailable' in page.inner_text('#who'), 'disabled account is not treated as a member')
        ctx.close()

        # Calendar and Supabase down
        ctx, page, errors, _ = page_for(b, {'session': None, 'tables': {}, 'fail': True}, events=None)
        type_cmds(page, ['sam', 'skip', 'n', 'read board'])
        t = out_text(page)
        check("couldn't be reached" in t and 'Show & Tell' not in t, 'board stays blank instead of inventing events')
        type_cmds(page, ['e', 'needs'])
        check('The tube is quiet' in out_text(page), 'needs fail closed')
        check(not [e for e in errors if 'Clubhouse' in e or 'clubhouse' in e], f'no Clubhouse errors when services are down: {errors[:2]}')
        ctx.close()

        # iPhone-sized viewport
        ctx, page, errors, _ = page_for(b, visitor, mobile=True, axe=bool(args.axe))
        type_cmds(page, ['sam', 'skip'])
        sw = page.evaluate('document.documentElement.scrollWidth')
        check(sw <= 390, f'no horizontal overflow at 390px ({sw})')
        fs = page.evaluate("parseFloat(getComputedStyle(document.querySelector('#cmd')).fontSize)")
        check(fs >= 16, f'input font >= 16px so iOS does not zoom ({fs})')
        small = page.evaluate("[...document.querySelectorAll('#chips button')].filter(b => b.getBoundingClientRect().height < 40).length")
        check(small == 0, 'suggestion buttons are at least 40px tall')
        page.tap('#panelBtn')
        page.wait_for_timeout(300)
        check(page.locator('#side').is_visible(), 'panel opens as a sheet on mobile')
        if shots:
            page.screenshot(path=str(shots / 'clubhouse-mobile-panel.png'))
        page.tap('#side button[data-c="real"]')
        page.wait_for_timeout(300)
        check("WHAT'S REAL HERE" in out_text(page) and not page.locator('#side').is_visible(), 'panel command runs and the sheet closes')
        if shots:
            page.screenshot(path=str(shots / 'clubhouse-mobile.png'))
        if args.axe:
            page.add_script_tag(path=args.axe)
            res = page.evaluate("axe.run(document, {runOnly: ['wcag2a','wcag2aa','wcag21a','wcag21aa']})")
            v = [(x['id'], len(x['nodes'])) for x in res['violations']]
            check(not v, f'axe WCAG A/AA mobile: {v}')
        ctx.close()
        # Sandbox cabinet, feedback and the early-access label (iPhone size)
        ctx, page, errors, _ = page_for(b, visitor, mobile=True)
        check(page.locator('#ea').is_visible() and page.inner_text('#ea').lower() == 'early access', 'early-access label visible on iPhone')
        check(page.locator('a[href="/bbs.html"]').count() == 0 or not page.locator('a[href="/bbs.html"]').first.is_visible(), 'no BBS link for members on arrival (iPhone)')
        check(page.locator('#out button.k[data-c="guestbook"]').first.is_visible(), 'Guestbook button visible on arrival with no gameplay (iPhone)')
        page.tap('#panelBtn'); page.wait_for_timeout(300)
        check(page.locator('#guestbookOpen').is_visible() and page.locator('#side a[href="/bbs.html"]').count() == 0, 'the panel opens the Guestbook and has no BBS link')
        page.tap('#side button[data-c="real"]'); page.wait_for_timeout(200)
        check("WHAT'S REAL HERE" in out_text(page) and 'Nice to meet you' not in out_text(page), 'panel buttons do not get taken as a name during onboarding')
        type_cmds(page, ['sam', 'skip', 'n', 'n', 'games', 'play tide lock'])
        for n in '1234':
            page.locator('#out button.k[data-c="%s"]' % n).last.tap()
            page.wait_for_timeout(60)
        check('Solved in 4 pulls' in out_text(page), 'Tide Lock is playable by tapping')
        page.locator('#chips button[data-c="quit"]').tap()
        page.wait_for_timeout(60)
        page.tap('#ea')
        page.wait_for_timeout(100)
        mail = page.locator('#out a.door[href^="mailto:hello@charlestonhacks.com"]')
        check(mail.count() == 1 and mail.get_attribute('target') is None, 'feedback email link present without a new-tab target')
        check(page.locator('#out a.door[href^="https://github.com/Charlestonhacks/charlestonhacks.github.io/issues/new"]').count() == 1, 'feedback GitHub issue link present')
        check('zork' not in out_text(page).lower(), 'no Zork promotion in the Clubhouse')
        ctx.close()

        # Presence for a signed-in member (fake server)
        pres = dict(member, presence={'rooms': {'porch': ['Bea <img src=x onerror="window.__xss=1">'], 'roof': ['Cy', 'Di']}})
        ctx, page, errors, outside = page_for(b, pres)
        type_cmds(page, ['sam', '1 2'])
        check(page.locator('#presence').is_visible() and page.inner_text('#presenceBtn') == 'Appear to members here', 'member sees the opt-in, off by default')
        check(page.evaluate('window.__rpc') is None, 'nothing is sent before opting in')
        page.click('#presenceBtn'); page.wait_for_timeout(400)
        tried = page.evaluate('window.__rpc')
        check(len(tried) == 2 and tried[0]['fn'] == 'clubhouse_social_sync' and tried[1]['fn'] == 'clubhouse_presence_sync',
              f'without the social migration, the browser falls back to the presence sync at once: {[c["fn"] for c in tried]}')
        page.evaluate('window.__rpc = window.__rpc.filter(c => c.fn !== "clubhouse_social_sync")')
        calls = page.evaluate('window.__rpc')
        check(len(calls) == 1 and calls[0]['fn'] == 'clubhouse_presence_sync' and sorted(calls[0]['args']) == ['p_known', 'p_room', 'p_session'] and calls[0]['args']['p_room'] == 'porch',
              f'opting in sends one sync with no name or identity: {calls[:1]}')
        here = page.eval_on_selector_all('#presenceHere li', 'ls => ls.map(l => l.textContent)')
        check(here == ['Bea img src=x onerror="window.__xss=1"'] and page.locator('#presence img').count() == 0 and not page.evaluate('window.__xss'), f'names in your room render as plain text: {here}')
        check('Visible as Ada Test in the Front Porch' in page.inner_text('#presenceText'), 'status names you and your room')
        roof = page.locator('#map button.rm', has_text='Roof')
        check('+2' in roof.inner_text() and '2 other members (real)' in roof.get_attribute('aria-label'), 'other rooms show head counts on the map, labelled real')
        check(page.locator('#realLegend').is_visible(), 'map legend explains the real counts')
        type_cmds(page, ['who'])
        t = out_text(page)
        check('Real members in the Front Porch (visible by choice): Bea' in t and 'The Roof: 2' in t and 'Cy' not in t, 'WHO lists names for your room only and counts elsewhere')
        n0 = len(page.evaluate('window.__rpc'))
        type_cmds(page, ['n']); page.wait_for_timeout(300)
        calls = page.evaluate('window.__rpc')
        check(len(calls) == n0 + 1 and calls[-1]['args']['p_room'] == 'lobby', 'walking to another room syncs at once')
        check(page.eval_on_selector_all('#presenceHere li', 'ls => ls.length') == 0 and 'No other members in this room' in page.inner_text('#presenceNote'), 'the list follows you to the new room')
        page.wait_for_timeout(10600)
        calls = page.evaluate('window.__rpc')
        check(len(calls) == n0 + 2 and 9500 <= calls[-1]['at'] - calls[-2]['at'] <= 11500, f'refreshes every 10 seconds ({calls[-1]["at"] - calls[-2]["at"]} ms)')
        page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))")
        n1 = len(page.evaluate('window.__rpc'))
        page.wait_for_timeout(11000)
        check(len(page.evaluate('window.__rpc')) == n1 and 'Paused' in page.inner_text('#presenceText'), 'a background tab stops polling')
        page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange'))")
        page.wait_for_timeout(300)
        check(len(page.evaluate('window.__rpc')) == n1 + 1, 'returning to the tab syncs at once')
        if shots:
            page.screenshot(path=str(shots / 'clubhouse-presence-desktop.png'))
        page.click('#presenceBtn'); page.wait_for_timeout(300)
        calls = page.evaluate('window.__rpc')
        check(calls[-1]['fn'] == 'clubhouse_presence_leave' and calls[-1]['args'].get('p_session'), 'Hide me leaves at once')
        check(page.locator('#map .real-n').count() == 0 and not page.locator('#realLegend').is_visible(), 'counts disappear when you hide')
        page.evaluate('window.__fake.presence.full = true')
        page.click('#presenceBtn'); page.wait_for_timeout(300)
        check('limit of 50' in page.inner_text('#presenceText') and page.inner_text('#presenceBtn') == 'Try again', 'a full Clubhouse says so')
        n2 = len(page.evaluate('window.__rpc'))
        type_cmds(page, ['look', 'w'])
        page.wait_for_timeout(10500)
        check(len(page.evaluate('window.__rpc')) == n2 and 'Lounge' in page.inner_text('#stRoom'), 'and the game carries on, invisibly, without polling')
        page.evaluate('window.__fake.presence.full = false; window.__fake.presence.paused = true')
        page.click('#presenceBtn'); page.wait_for_timeout(300)
        check('paused right now' in page.inner_text('#presenceText') and page.locator('#map .real-n').count() == 0, 'an operator pause shows a plain notice and no counts')
        type_cmds(page, ['look'])
        check('Lounge' in page.inner_text('#stRoom'), 'and gameplay is unaffected by the pause')
        check(not outside and not errors, f'presence: no outside requests or errors: {outside[:2]} {errors[:2]}')
        ctx.close()

        # Presence on iPhone size, panel open
        ctx, page, errors, _ = page_for(b, pres, mobile=True)
        type_cmds(page, ['sam', 'skip'])
        page.tap('#panelBtn'); page.wait_for_timeout(300)
        page.tap('#presenceBtn'); page.wait_for_timeout(400)
        check(page.locator('#presenceHere li').first.is_visible(), 'presence list visible in the iPhone panel')
        sw = page.evaluate('document.documentElement.scrollWidth')
        check(sw <= 390, f'no horizontal overflow with presence on iPhone ({sw})')
        if shots:
            page.screenshot(path=str(shots / 'clubhouse-presence-mobile.png'))
        check(not errors, f'no console errors on iPhone with presence: {errors[:2]}')
        ctx.close()

        # Account switch and sign-out in another tab: consent ends, nothing more is sent
        ctx, page, errors, _ = page_for(b, pres)
        type_cmds(page, ['sam', '1 2'])
        page.click('#presenceBtn'); page.wait_for_timeout(400)
        page.evaluate("window.__fake.tables.community = { name: 'Ben Test', is_disabled: false }; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
        page.wait_for_timeout(800)
        calls = page.evaluate('window.__rpc')
        check(calls[-1]['fn'] == 'clubhouse_presence_leave' and page.inner_text('#presenceBtn') == 'Appear to members here' and page.eval_on_selector_all('#presenceHere li', 'l => l.length') == 0,
              'switching accounts leaves, clears the list and needs a fresh opt-in')
        n3 = len(calls)
        page.wait_for_timeout(10500)
        check(len(page.evaluate('window.__rpc')) == n3, 'the next account sends nothing until it opts in')
        page.click('#presenceBtn'); page.wait_for_timeout(400)
        calls = page.evaluate('window.__rpc')
        first_session = [c for c in calls if c['fn'] == 'clubhouse_presence_sync'][0]['args']['p_session']
        check(calls[-1]['fn'] == 'clubhouse_presence_sync' and calls[-1]['args']['p_session'] != first_session, 'the next account gets a new session id')
        page.evaluate('window.__authFire(null)'); page.wait_for_timeout(800)
        n4 = len(page.evaluate('window.__rpc'))
        page.wait_for_timeout(10500)
        check(len(page.evaluate('window.__rpc')) == n4 and not page.locator('#presence').is_visible(), 'signing out elsewhere stops presence and hides the control')
        check(not errors, f'no console errors across account changes: {errors[:2]}')
        ctx.close()

        # Presence functions not installed yet: the control removes itself
        ctx, page, errors, _ = page_for(b, member)
        type_cmds(page, ['sam', '1 2'])
        page.click('#presenceBtn'); page.wait_for_timeout(400)
        tried = [c['fn'] for c in page.evaluate('window.__rpc')]
        check(not page.locator('#presence').is_visible() and tried == ['clubhouse_social_sync', 'clubhouse_presence_sync'], f'without the database functions the control disappears after one try of each: {tried}')
        type_cmds(page, ['who'])
        check("doesn't show who else is visiting" in out_text(page), 'and the game says so as before')
        check(not errors, f'no console errors without presence: {errors[:2]}')
        ctx.close()

        # Sign-in from inside the Clubhouse: provider round trip straight back to /clubhouse/
        signin_fake = {'session': None, 'tables': {'published_community_needs': [NEED]},
                       'users': {'code-google': {'id': 'aaaaaaaa-0000-4000-8000-00000000000a'}, 'code-github': {'id': 'bbbbbbbb-0000-4000-8000-00000000000b'}},
                       'profiles': {'aaaaaaaa-0000-4000-8000-00000000000a': {'name': 'Ada Test', 'is_disabled': False}, 'bbbbbbbb-0000-4000-8000-00000000000b': {'name': 'Ben Test', 'is_disabled': False}},
                       'presence': {'rooms': {'lobby': ['Bea']}}}
        for mobile in (False, True):
            label = 'iPhone' if mobile else 'desktop'
            ctx, page, errors, outside = page_for(b, signin_fake, mobile=mobile)
            def provider(r, outcome={'mode': 'ok'}):
                q = dict(x.split('=', 1) for x in r.request.url.split('?', 1)[1].split('&'))
                code = 'code-' + q['provider']
                from urllib.parse import unquote
                back = unquote(q['redirect_to']) + ('?error=access_denied&error_description=The+user+denied' if outcome['mode'] == 'cancel' else '?code=' + code)
                return r.fulfill(status=302, headers={'Location': back})
            outcome = {'mode': 'ok'}
            ctx.route('https://provider.test/**', lambda r: provider(r, outcome))
            type_cmds(page, ['sam', 'skip', 'n', 'look'])
            moves_before = page.locator('#stScore').text_content() if not mobile else None
            check(page.text_content('#who') == 'Visiting · not signed in' and page.locator('#signinTop').is_visible(), f'visitors see an obvious Sign in button ({label})')
            check('Lobby' in page.inner_text('#stRoom'), f'anonymous play works before signing in ({label})')
            if mobile:
                page.tap('#signinTop'); page.wait_for_timeout(400)
                check(page.locator('#side').is_visible() and page.evaluate("document.activeElement && document.activeElement.dataset.auth") == 'google', 'on iPhone, Sign in opens the panel on the provider buttons')
                page.tap('#signinBox [data-auth="google"]')
            else:
                check(page.locator('#signinBox [data-auth="google"]').is_visible() and page.locator('#signinBox [data-auth="github"]').is_visible(), 'Google and GitHub buttons in the panel (desktop)')
                page.click('#signinBox [data-auth="google"]')
            page.wait_for_url('**/clubhouse/**'); page.wait_for_timeout(1200)
            oauth = page.evaluate("JSON.parse(localStorage.getItem('__fake_oauth'))")
            check(oauth['provider'] == 'google' and oauth['options']['redirectTo'] == BASE + '/clubhouse/' and oauth['options']['queryParams'] == {'prompt': 'select_account'},
                  f'sign-in uses the existing provider and returns to the Clubhouse itself ({label}): {oauth}')
            check(page.url == BASE + '/clubhouse/', f'back in the Clubhouse with the code removed from the address ({label}): {page.url}')
            check(page.text_content('#who') == 'Signed in as Ada Test' and 'Signed in' in page.text_content('#authNote'), f'signed in as the existing member ({label})')
            check('Lobby' in page.inner_text('#stRoom') and (mobile or page.locator('#stScore').text_content() == moves_before), f'room and progress preserved across sign-in ({label})')
            check(page.text_content('#presenceBtn') == 'Appear to members here' and page.evaluate('window.__rpc') is None, f'presence stays off after signing in ({label})')
            check(not page.locator('#signinTop').is_visible() and page.locator('#signoutBtn').count() == 1, f'Sign in gives way to Sign out ({label})')
            page.reload(); page.wait_for_timeout(1000)
            check(page.text_content('#who') == 'Signed in as Ada Test' and 'Lobby' in page.inner_text('#stRoom'), f'session and room restored on reload ({label})')
            if mobile:
                page.tap('#panelBtn'); page.wait_for_timeout(300)
                page.tap('#signoutBtn')
            else:
                page.click('#signoutBtn')
            page.wait_for_timeout(800)
            check(page.text_content('#who') == 'Visiting · not signed in' and page.evaluate("localStorage.getItem('__fake_signout')") == '{"scope":"local"}', f'Sign out ends this browser session ({label})')
            check('Lobby' not in page.inner_text('#stRoom') and 'What should the characters call you' in out_text(page) and 'sign in to pick it up again' in out_text(page),
                  f'after sign-out the member\'s adventure is put away, not shown to the next person ({label})')
            type_cmds(page, ['guest', 'skip'])
            check('Front Porch' in page.inner_text('#stRoom'), f'signed-out play carries on as a guest ({label})')
            if not mobile:
                # Account switching: another member gets their own (fresh) adventure, never Ada's
                page.click('#signinBox [data-auth="github"]'); page.wait_for_url('**/clubhouse/**'); page.wait_for_timeout(1200)
                check(page.text_content('#who') == 'Signed in as Ben Test' and 'Lobby' not in page.inner_text('#stRoom'), 'switching to another account works and never shows the previous member\'s adventure')
                page.click('#signoutBtn'); page.wait_for_timeout(600)
                page.click('#signinBox [data-auth="google"]'); page.wait_for_url('**/clubhouse/**'); page.wait_for_timeout(1200)
                check(page.text_content('#who') == 'Signed in as Ada Test' and 'Lobby' in page.inner_text('#stRoom'), 'signing back in brings Ada\'s adventure back')
                page.click('#signoutBtn'); page.wait_for_timeout(600)
                type_cmds(page, ['look'])
                # Cancelled at the provider
                outcome['mode'] = 'cancel'
                page.click('#signinBox [data-auth="google"]'); page.wait_for_url('**/clubhouse/**'); page.wait_for_timeout(1000)
                check(page.url == BASE + '/clubhouse/' and 'cancelled' in page.text_content('#authNote') and page.text_content('#who') == 'Visiting · not signed in', 'a cancelled sign-in returns with a plain note')
                # The game's own SIGN IN command offers the same buttons
                type_cmds(page, ['sign in'])
                check(page.locator('#out button.k[data-c="sign in google"]').count() >= 1 and page.locator('#out button.k[data-c="sign in github"]').count() >= 1, 'SIGN IN in the game offers Google and GitHub')
            check(not errors, f'no console errors around sign-in ({label}): {errors[:2]}')
            check(not outside, f'no outside requests besides the sign-in provider ({label}): {outside[:2]}')
            ctx.close()

        # BBS sign-ins still land on the BBS
        ctx = b.new_context()
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(BASE) and '/assets/js/bbs' not in r.request.url else r.abort())
        page = ctx.new_page(); page.goto(BASE + '/bbs.html?code=from-bbs'); page.wait_for_timeout(500)
        check('/bbs.html' in page.url, f'BBS sign-ins are untouched: {page.url}')
        ctx.close()

        # 320px
        ctx = b.new_context(viewport={'width': 320, 'height': 640}, is_mobile=True, has_touch=True)
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(BASE) else (r.fulfill(status=200, content_type='application/javascript', body=FAKE_SUPABASE) if 'esm.sh' in r.request.url else r.abort()))
        ctx.add_init_script('window.__fake = ' + json.dumps(visitor))
        page = ctx.new_page(); page.goto(BASE + '/clubhouse/#play'); page.wait_for_timeout(500)
        type_cmds(page, ['sam', 'skip', 'n', 'look'])
        sw = page.evaluate('document.documentElement.scrollWidth')
        check(sw <= 320, f'no horizontal overflow at 320px ({sw})')
        check(page.locator('#signinTop').is_visible() and page.locator('#panelBtn').is_visible() and page.locator('#ea').is_visible(), 'status bar keeps Early access, Sign in and Panel at 320px')
        ctx.close()

        # Homepage navigation: desktop and mobile menu
        for mobile in (False, True):
            ctx = b.new_context(**({'viewport': {'width': 390, 'height': 844}, 'is_mobile': True, 'has_touch': True} if mobile else {'viewport': {'width': 1280, 'height': 860}}))
            ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(BASE) else r.abort())
            page = ctx.new_page(); page.goto(BASE + '/'); page.wait_for_timeout(400)
            labels = page.eval_on_selector_all('#primary-nav a', 'as => as.map(a => a.textContent.trim())')
            check(labels == ['Mission', 'Events', 'Innovation Engine', 'Clubhouse', 'Moments', 'About', 'Board', 'Follow', 'Support'], f'homepage nav order ({"mobile" if mobile else "desktop"}): {labels}')
            if mobile:
                page.tap('.nav-toggle'); page.wait_for_timeout(200)
                check(page.get_attribute('.nav-toggle', 'aria-expanded') == 'true', 'mobile menu opens')
            link = page.locator('#primary-nav a', has_text='Clubhouse')
            check(link.is_visible(), f'Clubhouse link visible ({"mobile menu" if mobile else "desktop"})')
            link.click() if not mobile else link.tap()
            page.wait_for_url('**/clubhouse/'); page.wait_for_timeout(300)
            check(page.locator('#cmd').count() == 1, f'Clubhouse link opens the Clubhouse ({"mobile" if mobile else "desktop"})')
            ctx.close()
        b.close()

    print(f'\n{len(FAILS)} failure(s)')
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
