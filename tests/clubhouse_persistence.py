#!/usr/bin/env python3
"""Saved-progress checks with REAL browser closure: each step quits the whole
browser (a persistent Chromium profile on disk) and starts it again, on
desktop and iPhone-sized emulation. Not part of CI.

Serve the repo root first:   python3 -m http.server 3000
Then run:                    python3 tests/clubhouse_persistence.py

Supabase is replaced by the same in-page fake as tests/clubhouse_preview.py;
nothing outside localhost is contacted.
"""
import json
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import clubhouse_preview as cp  # noqa: E402

BASE = cp.BASE
ADA = 'aaaaaaaa-0000-4000-8000-00000000000a'
BEN = 'bbbbbbbb-0000-4000-8000-00000000000b'
FAKE = {'session': None, 'tables': {'published_community_needs': []},
        'users': {'code-google': {'id': ADA}, 'code-github': {'id': BEN}},
        'presence': {'rooms': {}},
        'profiles': {ADA: {'name': 'Ada Test', 'is_disabled': False}, BEN: {'name': 'Ben Test', 'is_disabled': False}}}
FAILS = []


def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond:
        FAILS.append(msg)


class Browser:
    """Start, use and fully quit a browser that keeps its profile on disk."""
    def __init__(self, pw, profile, mobile):
        self.pw, self.profile, self.mobile = pw, profile, mobile

    def __enter__(self):
        opts = ({'viewport': {'width': 390, 'height': 844}, 'device_scale_factor': 3, 'is_mobile': True, 'has_touch': True,
                 'user_agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'}
                if self.mobile else {'viewport': {'width': 1280, 'height': 860}})
        self.ctx = self.pw.chromium.launch_persistent_context(str(self.profile), **opts)
        self.errors = []

        def route(r):
            url = r.request.url
            if url.startswith(BASE):
                return r.continue_()
            if url.startswith('https://esm.sh/@supabase/supabase-js'):
                return r.fulfill(status=200, content_type='application/javascript', body=cp.FAKE_SUPABASE)
            if url.startswith('https://provider.test/'):
                q = dict(x.split('=', 1) for x in url.split('?', 1)[1].split('&'))
                from urllib.parse import unquote
                return r.fulfill(status=302, headers={'Location': unquote(q['redirect_to']) + '?code=code-' + q['provider']})
            return r.abort()
        self.ctx.route('**/*', route)
        self.ctx.add_init_script('window.__fake = ' + json.dumps(FAKE))
        return self

    def open(self):
        page = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()
        page.on('pageerror', lambda e: self.errors.append(str(e)))
        page.goto(BASE + '/clubhouse/#play')
        page.wait_for_timeout(1200)
        return page

    def __exit__(self, *a):
        self.ctx.close()  # quits the browser process; only the on-disk profile remains


def cmds(page, list_):
    cp.type_cmds(page, list_)
    page.wait_for_timeout(150)


def status(page):
    return page.inner_text('#stRoom'), page.text_content('#stScore')


def inventory(page):
    cmds(page, ['inventory'])
    return page.inner_text('#out').rsplit('> inventory', 1)[1].strip().split('\n\n')[0]


def sign_in(page, provider, mobile):
    if mobile:
        page.tap('#signinTop'); page.wait_for_timeout(300)
        page.tap(f'#signinBox [data-auth="{provider}"]')
    else:
        page.click(f'#signinBox [data-auth="{provider}"]')
    page.wait_for_url('**/clubhouse/**'); page.wait_for_timeout(1500)


def sign_out(page, mobile):
    if mobile:
        page.tap('#panelBtn'); page.wait_for_timeout(300); page.tap('#signoutBtn')
    else:
        page.click('#signoutBtn')
    page.wait_for_timeout(900)


def run(pw, mobile):
    label = 'iPhone' if mobile else 'desktop'
    profile = Path(tempfile.mkdtemp(prefix='clubhouse-profile-'))

    # 1. Play as a guest, then quit the browser.
    with Browser(pw, profile, mobile) as b:
        page = b.open()
        cmds(page, ['sam', 'skip', 'look under mat', 'take lanyard', 'n', 'put lanyard in case', 'doodle hello from the test', 'e', 'take work light', 'w', 'n'])
        before = status(page)
        inv_before = inventory(page)
        check('Sandbox' in before[0] and before[1] and 'work light' in inv_before and page.locator('#case .got').count() == 1, f'played as a guest ({label}): {before} {inv_before!r}')
    # 2. Start the browser again: everything is back.
    with Browser(pw, profile, mobile) as b:
        page = b.open()
        check('Welcome back, sam' in cp.out_text(page) and status(page) == before, f'after quitting and reopening the browser, room and score are restored ({label}): {status(page)}')
        check(inventory(page) == inv_before, f'inventory restored ({label})')
        check(page.locator('#case .got').count() == 1, f'treasure in the trophy case restored ({label})')
        cmds(page, ['s', 'old pages'])
        check('hello from the test' in cp.out_text(page), f'a margin doodle in the old guestbook pages (a completed action) restored ({label})')
        cmds(page, ['n'])
        # 3. Sign in: the adventure you were playing is kept for your account.
        sign_in(page, 'google', mobile)
        check(page.text_content('#who') == 'Signed in as Ada Test' and 'Sandbox' in page.inner_text('#stRoom'), f'signing in keeps the adventure ({label})')
        cmds(page, ['u'])
        ada = status(page)
    with Browser(pw, profile, mobile) as b:
        page = b.open()
        check(page.text_content('#who') == 'Signed in as Ada Test' and status(page) == ada and 'here\'s the adventure saved' not in cp.out_text(page).lower(),
              f'after quitting and reopening, still signed in with the same adventure, without a flicker ({label}): {status(page)}')
        # 4. Sign out: the member's adventure is put away.
        sign_out(page, mobile)
        check('Roof' not in page.inner_text('#stRoom') and 'What should the characters call you' in cp.out_text(page), f'signing out hides the member\'s adventure ({label})')
    with Browser(pw, profile, mobile) as b:
        page = b.open()
        check('Roof' not in page.inner_text('#stRoom') and page.text_content('#who') == 'Visiting · not signed in', f'after reopening signed out, the member\'s adventure stays hidden ({label})')
        # 5. Another member on the same browser never sees Ada's adventure.
        cmds(page, ['guest', 'skip'])
        if not mobile:
            sign_in(page, 'github', mobile)
            check(page.text_content('#who') == 'Signed in as Ben Test' and 'Roof' not in page.inner_text('#stRoom'), 'Ben never gets Ada\'s adventure')
            keys = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('ch:clubhouse'))")
            check(f'ch:clubhouse:v2:member:{ADA}' in keys and f'ch:clubhouse:v2:member:{BEN}' in keys, f'each account has its own slot: {sorted(keys)}')
            sign_out(page, mobile)
            # 6. Ada again, after a browser restart: her adventure is back.
    with Browser(pw, profile, mobile) as b:
        page = b.open()
        sign_in(page, 'google', mobile)
        check(status(page) == ada, f'Ada\'s adventure returns when she signs in again ({label}): {status(page)}')
        # 7. New game asks first.
        if mobile:
            page.tap('#panelBtn'); page.wait_for_timeout(300); page.tap('#newGame')
        else:
            page.click('#newGame')
        page.wait_for_timeout(300)
        check('Start a new game?' in cp.out_text(page), f'New game asks for confirmation ({label})')
        cmds(page, ['no'])
        check(status(page) == ada, f'declining keeps everything ({label})')
        if mobile:
            page.tap('#panelBtn'); page.wait_for_timeout(300); page.tap('#newGame')
        else:
            page.click('#newGame')
        cmds(page, ['yes'])
        check('What should the characters call you' in cp.out_text(page), f'confirming starts over ({label})')
    with Browser(pw, profile, mobile) as b:
        page = b.open()
        check('What should the characters call you' in cp.out_text(page) and 'Welcome back' not in cp.out_text(page), f'the new game is what reopens ({label})')
        check(not b.errors, f'no page errors ({label}): {b.errors[:2]}')


def two_tabs(pw):
    profile = Path(tempfile.mkdtemp(prefix='clubhouse-profile-'))
    with Browser(pw, profile, False) as b:
        one = b.open()
        cmds(one, ['sam', 'skip'])
        two = b.ctx.new_page(); two.goto(BASE + '/clubhouse/#play'); two.wait_for_timeout(1000)
        cmds(two, ['n', 'n'])
        one.wait_for_timeout(500)
        check('moved on in another tab' in cp.out_text(one) and 'Sandbox' in one.inner_text('#stRoom'), 'an open tab catches up with progress made in another tab')
        cmds(one, ['look'])
    with Browser(pw, profile, False) as b:
        page = b.open()
        check('Sandbox' in page.inner_text('#stRoom'), 'an older tab never overwrites newer progress')


def blocked(pw):
    profile = Path(tempfile.mkdtemp(prefix='clubhouse-profile-'))
    with Browser(pw, profile, False) as b:
        b.ctx.add_init_script("Storage.prototype.setItem = function () { throw new DOMException('blocked', 'SecurityError'); };")
        page = b.open()
        check("isn't letting the Clubhouse save" in page.text_content('#saveNote'), 'blocked site data is explained instead of failing silently')
        cmds(page, ['sam', 'skip', 'n'])
        check('Lobby' in page.inner_text('#stRoom'), 'the game still plays when it cannot save')


DEAF = "window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true);"  # a tab that misses events (asleep, frozen)


def release_checks(pw):
    # Stale tab after New game: even if it missed every event, it can't bring the old adventure back.
    profile = Path(tempfile.mkdtemp(prefix='clubhouse-profile-'))
    with Browser(pw, profile, False) as b:
        stale = b.open()
        stale.add_init_script(DEAF)  # runs before the app's own listeners on the next load
        stale.reload(); stale.wait_for_timeout(1000)
        cmds(stale, ['sam', 'skip', 'look under mat', 'take lanyard', 'n'])
        other = b.ctx.new_page(); other.goto(BASE + '/clubhouse/#play'); other.wait_for_timeout(1000)
        cmds(other, ['new game', 'yes'])
        check('What should the characters call you' in cp.out_text(other), 'New game in one tab')
        cmds(stale, ['put lanyard in case'])
        stale.wait_for_timeout(300)
        check('new game was started in another tab' in cp.out_text(stale).lower() and 'That move was not made' in cp.out_text(stale), 'the stale tab is told, follows the new game and drops the old move')
        stored = json.loads(stale.evaluate("localStorage.getItem('ch:clubhouse:v2:guest')"))
        check(not stored['state'].get('name') and stored['state'].get('moves', 0) == 0, f"nothing from the old adventure was written: {stored['state'].get('name')!r}")
        stale.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        stale.close(run_before_unload=True)  # its pagehide flush runs too
    with Browser(pw, profile, False) as b:
        page = b.open()
        check('Welcome back' not in cp.out_text(page) and 'What should the characters call you' in cp.out_text(page), 'after reopening, the reset adventure stays reset')

    # Another tab switches accounts: this tab changes slot at once.
    profile = Path(tempfile.mkdtemp(prefix='clubhouse-profile-'))
    with Browser(pw, profile, False) as b:
        one = b.open()
        cmds(one, ['ada', 'skip'])
        sign_in(one, 'google', False)
        cmds(one, ['n', 'n', 'u'])
        check('Roof' in one.inner_text('#stRoom'), 'Ada on the roof in tab one')
        two = b.ctx.new_page(); two.goto(BASE + '/clubhouse/#play'); two.wait_for_timeout(1200)
        sign_out(two, False)
        one.wait_for_timeout(500)
        check('Roof' not in one.inner_text('#stRoom'), 'signing out in another tab puts Ada\'s adventure away here too')
        sign_in(two, 'github', False)
        one.wait_for_timeout(500)
        check('Roof' not in one.inner_text('#stRoom'), 'Ben signing in in another tab never shows Ada\'s adventure here')
        cmds(one, ['look'])
        ada = json.loads(one.evaluate(f"localStorage.getItem('ch:clubhouse:v2:member:{ADA}')"))
        check(ada['state']['room'] == 'roof', 'Ada\'s saved adventure is untouched by the other account')

    # Presence stays off after reopening, even if it was on before.
    profile = Path(tempfile.mkdtemp(prefix='clubhouse-profile-'))
    with Browser(pw, profile, False) as b:
        page = b.open()
        cmds(page, ['ada', 'skip'])
        sign_in(page, 'google', False)
        page.wait_for_timeout(500)
        page.click('#presenceBtn'); page.wait_for_timeout(500)
        check(page.get_attribute('#presenceBtn', 'aria-pressed') == 'true', 'presence turned on for this visit')
    with Browser(pw, profile, False) as b:
        page = b.open()
        page.wait_for_timeout(800)
        check(page.text_content('#who') == 'Signed in as Ada Test', 'still signed in after reopening')
        check(page.get_attribute('#presenceBtn', 'aria-pressed') == 'false' and page.inner_text('#presenceBtn') == 'Appear to members here', 'presence is off again after reopening')
        check(page.evaluate('window.__rpc') is None, 'nothing is sent to presence after reopening')


def main():
    with sync_playwright() as pw:
        run(pw, mobile=False)
        run(pw, mobile=True)
        two_tabs(pw)
        blocked(pw)
        release_checks(pw)
    print(f'\n{len(FAILS)} failure(s)')
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
