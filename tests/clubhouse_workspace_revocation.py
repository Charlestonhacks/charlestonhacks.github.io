#!/usr/bin/env python3
"""Innovation Engine workspace access: sign-out, loss of membership and account switching.

Runs the REAL Innovation Engine page and its auth.js (from a local innovation-engine checkout, served at
https://deckerd451.github.io/innovation-engine/) inside /clubhouse/innovation-engine.html with the
UNCHANGED /assets/js/portal-auth-bridge.js. Supabase is a fake in each frame: the portal's session
(charlestonhacks.com) and Innovation Engine's own stored session (its partitioned localStorage) are kept
separately, like the real client, so the test can see what Innovation Engine believes at every step.
Synthetic accounts only; every other outside request is blocked. Not part of CI.

    IE_DIR=../innovation-engine python3 tests/clubhouse_workspace_revocation.py
"""
import json
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
from clubhouse_preview import FAKE_SUPABASE, check, FAILS  # noqa: E402

# Innovation Engine only talks to https://charlestonhacks.com (its PORTAL_AUTH_ORIGIN), so this repository
# is served at that address from the local files (no server needed, nothing reaches the real site).
BASE = 'https://charlestonhacks.com'
ROOT = Path(__file__).resolve().parent.parent
TYPES = {'.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon'}


def serve(r, base, root):
    rel = r.request.url[len(base):].split('?')[0].split('#')[0]
    if rel.endswith('/') or rel == '':
        rel += 'index.html'
    f = root / rel.lstrip('/')
    if f.is_file():
        return r.fulfill(status=200, content_type=TYPES.get(f.suffix, 'application/octet-stream'), body=f.read_bytes())
    return r.fulfill(status=404, body='')

IE_DIR = Path(os.environ.get('IE_DIR', '../innovation-engine')).resolve()
IE = 'https://deckerd451.github.io/innovation-engine/'
ADA = {'id': 'aaaaaaaa-0000-4000-8000-00000000000a', 'email': 'ada@example.test'}
BEN = {'id': 'bbbbbbbb-0000-4000-8000-00000000000b', 'email': 'ben@example.test'}
sess = lambda u: {'user': u, 'access_token': 'tok:' + u['email'], 'refresh_token': 'ref:' + u['email']}

# Innovation Engine's client, faked: setSession/getSession/signOut/onAuthStateChange with the session kept in
# its own origin's localStorage (as persistSession does), INITIAL_SESSION to each new listener, and an inert
# data API. Logs every auth event as [IE-AUTH] so the test can follow it.
IE_FAKE = r"""
const KEY = 'ie_fake_session';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; } };
const listeners = [];
const fire = (ev, s) => { console.log('[IE-AUTH] ' + ev + ' ' + (s && s.user ? s.user.email : '-')); listeners.forEach((cb) => { try { cb(ev, s); } catch (e) { console.log('[IE-AUTH] listener error ' + e); } }); };
const inert = () => { const p = new Proxy(function () {}, { get: (t, k) => (k === 'then' ? (res) => res({ data: [], error: null, count: 0 }) : p), apply: () => p }); return p; };
export function createClient() {
  const auth = {
    getSession: async () => ({ data: { session: read() }, error: null }),
    getUser: async () => ({ data: { user: (read() || {}).user || null }, error: null }),
    onAuthStateChange: (cb) => { listeners.push(cb); setTimeout(() => { const s = read(); console.log('[IE-AUTH] INITIAL_SESSION ' + (s ? s.user.email : '-')); try { cb('INITIAL_SESSION', s); } catch (_) {} }, 0); return { data: { subscription: { unsubscribe() {} } } }; },
    setSession: async (t) => { const email = String(t.access_token).replace(/^tok:/, ''); const s = { user: { id: 'ie-' + email, email }, access_token: t.access_token, refresh_token: t.refresh_token }; localStorage.setItem(KEY, JSON.stringify(s)); fire('SIGNED_IN', s); return { data: { session: s }, error: null }; },
    signOut: async () => { localStorage.removeItem(KEY); fire('SIGNED_OUT', null); return { error: null }; },
    stopAutoRefresh: async () => {}, startAutoRefresh: async () => {},
    exchangeCodeForSession: async () => ({ data: null, error: new Error('not here') }),
  };
  return new Proxy({ auth }, { get: (t, k) => (k in t ? t[k] : inert()) });
}
"""


def main():
    if not (IE_DIR / 'auth.js').exists():
        print(f'SKIP: no innovation-engine checkout at {IE_DIR} (set IE_DIR)')
        return
    with sync_playwright() as p:
        b = p.chromium.launch()

        def run(name, steps, seed_ie=None):
            ctx = b.new_context(viewport={'width': 1280, 'height': 860}, service_workers='block')
            logs = []

            def route(r):
                url = r.request.url
                if url.startswith(BASE + '/'):
                    return serve(r, BASE, ROOT)
                if url.startswith('https://esm.sh/@supabase/supabase-js'):
                    origin = r.request.frame.url if r.request.frame else ''
                    return r.fulfill(status=200, content_type='application/javascript', body=IE_FAKE if origin.startswith('https://deckerd451.github.io') else FAKE_SUPABASE)
                if url.startswith(IE):
                    return serve(r, IE.rstrip('/'), IE_DIR)
                return r.abort()

            ctx.route('**/*', route)
            fake = {'session': sess(ADA), 'tables': {'community': {'name': 'Ada Test', 'is_disabled': False}},
                    'profiles': {ADA['id']: {'name': 'Ada Test', 'is_disabled': False}, BEN['id']: {'name': 'Ben Test', 'is_disabled': False}}}
            init = 'if (location.origin === "https://charlestonhacks.com") window.__fake = ' + json.dumps(fake) + ';'
            # Innovation Engine silences console.log unless DEBUG=1 (index.html); the test reads its auth log.
            init += 'if (location.origin === "https://deckerd451.github.io") localStorage.setItem("DEBUG", "1");'
            if seed_ie:
                init += 'if (location.origin === "https://deckerd451.github.io" && !sessionStorage.getItem("seeded")) { localStorage.setItem("ie_fake_session", ' + json.dumps(json.dumps(seed_ie)) + '); sessionStorage.setItem("seeded", "1"); }'
            ctx.add_init_script(init)
            page = ctx.new_page()
            page.on('console', lambda m: logs.append(m.text) if '[IE-AUTH]' in m.text or 'bootstrap starting for' in m.text or 'User signed out' in m.text else None)
            page.goto(BASE + '/clubhouse/innovation-engine.html')
            page.wait_for_timeout(2500)
            steps(page, logs)
            ctx.close()

        def ie_frame(page):
            return next((f for f in page.frames if f.url.startswith(IE)), None)

        def ie_session(page):
            f = ie_frame(page)
            return f.evaluate('JSON.parse(localStorage.getItem("ie_fake_session") || "null")') if f else 'unloaded'

        # 1. Sign-out: Innovation Engine is told AUTH_REQUIRED and signs out, THEN the frame is unloaded.
        def signout(page, logs):
            s = ie_session(page)
            check(s and s['user']['email'] == ADA['email'], 'member Ada: the frame gets Ada\'s session through the bridge')
            check(any('bootstrap starting for: ada@example.test' in l for l in logs), 'Innovation Engine (real auth.js) starts for Ada')
            page.click('#portal-sign-out')
            page.wait_for_timeout(400)
            check(not page.locator('#portal-buildspace-frame').is_visible() and page.locator('#portal-buildspace-frame').get_attribute('inert') is not None, 'sign-out: the frame is hidden and inert at once')
            check(ie_session(page) is None, 'sign-out: Innovation Engine cleared its own stored session (AUTH_REQUIRED delivered before unloading)')
            check(any('SIGNED_OUT' in l for l in logs), 'sign-out: Innovation Engine signed out')
            page.wait_for_timeout(1600)
            check(page.locator('#portal-buildspace-frame').get_attribute('src') == 'about:blank' and ie_frame(page) is None, 'sign-out: then the frame is unloaded (about:blank)')
            check(page.locator('#portal-buildspace-auth-gate').is_visible(), 'sign-out: the sign-in gate is shown')
        run('signout', signout)

        # 2. Loss of membership (profile disabled) while signed in.
        def membership(page, logs):
            page.evaluate('window.__fake.profiles["%s"] = { name: "Ada Test", is_disabled: true }; window.__fake.tables.community = { name: "Ada Test", is_disabled: true }; window.__authFire(window.__fake.session)' % ADA['id'])
            page.wait_for_timeout(400)
            check(ie_session(page) is None, 'membership lost: Innovation Engine cleared its stored session')
            page.wait_for_timeout(1600)
            check(ie_frame(page) is None and page.locator('#portal-buildspace-frame').get_attribute('data-unloaded') == 'membership', 'membership lost: the frame is unloaded')
            check(page.locator('#wsNoProfile').is_visible() and not page.locator('#portal-buildspace-frame').is_visible(), 'membership lost: no workspace, an explanation instead')
        run('membership', membership)

        # 3. Account switch (Ben signs in, e.g. in another tab): Ada's frame is replaced, Ben never sees Ada.
        def switch(page, logs):
            page.evaluate('window.__authFire(%s)' % json.dumps(sess(BEN)))
            page.wait_for_timeout(300)
            check(not page.locator('#portal-buildspace-frame').is_visible(), 'switch: hidden at once')
            page.wait_for_timeout(2600)
            check(page.locator('#portal-buildspace-frame').get_attribute('src') == IE and ie_frame(page) is not None, 'switch: a fresh frame is loaded for Ben')
            s = ie_session(page)
            check(s and s['user']['email'] == BEN['email'], 'switch: Innovation Engine holds Ben\'s session, not Ada\'s')
            starts = [l for l in logs if 'bootstrap starting for' in l]
            check(starts and 'ben@example.test' in starts[-1], 'switch: the last start is Ben ' + str(starts[-2:]))
            i = max(i for i, l in enumerate(logs) if '[IE-AUTH] INITIAL_SESSION' in l)
            check(not any('ada@example.test' in l for l in logs[i:]), 'switch: the reloaded frame never starts with Ada')
            check(page.inner_text('#portal-account-name') == 'Ben Test', 'switch: the bar names Ben')
        run('switch', switch)

        # 4. Stale session in Innovation Engine's storage from an earlier member (signed out elsewhere, with
        #    the workspace closed), then a different member opens the workspace.
        def stale(page, logs):
            starts = [l for l in logs if 'bootstrap starting for' in l]
            check(starts and all('ada@example.test' in l for l in starts), 'stale: Innovation Engine never starts as the earlier account (Ben) left in its storage; first start: ' + (starts[0][-20:] if starts else 'none'))
            check(ie_session(page)['user']['email'] == ADA['email'], 'stale: the portal hands over the current member\'s session (Ada)')
        run('stale', stale, seed_ie=sess(BEN))
        b.close()
    print(f'\n{len(FAILS)} failure(s)')
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
