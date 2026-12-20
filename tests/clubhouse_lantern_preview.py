#!/usr/bin/env python3
"""The Lantern Hour (solo prototype) in Chromium: optional, reachable without gameplay, no score,
no network writes, chips and buttons work, phone layout.

Serve the repo root first:   python3 -m http.server 3000
Then run:                    python3 tests/clubhouse_lantern_preview.py
"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import clubhouse_preview as cp  # noqa: E402
import clubhouse_guestbook_preview as gp  # noqa: E402

check = cp.check


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()
        for mobile in (False, True):
            ctx, page, errors, outside = cp.page_for(b, gp.VISITOR, mobile=mobile)
            tag = 'phone' if mobile else 'desktop'
            cp.type_cmds(page, ['sam', 'skip'])
            score0 = page.locator('#stScore').text_content()
            check('BRING COMPANY' not in cp.out_text(page) and 'dark' not in page.inner_text('#stRoom').lower(), f'{tag}: nothing changes in the Clubhouse until someone chooses it')
            cp.type_cmds(page, ['lantern hour'])
            t = cp.out_text(page)
            check('THE LANTERN HOUR' in t and 'no score, no timer and no wrong answer' in t, f'{tag}: starts from anywhere, says it is optional and unscored')
            chips = [c.inner_text() for c in page.locator('#chips button').all()]
            check(chips[:3] == ['LOOK', 'PANEL', 'OOH'] and 'QUIT' in chips, f'{tag}: Back Room chips: {chips}')
            page.locator('#out button.k[data-c="your call"]').last.click(); page.wait_for_timeout(200)
            page.locator('#chips button', has_text='PANEL').click(); page.wait_for_timeout(200)
            check('THE FUSE PANEL' in cp.out_text(page), f'{tag}: buttons work')
            on = page.locator('#out button.k[data-c^="power "]')
            if on.count():
                on.first.click(); page.wait_for_timeout(200)
                check('amps in use' in cp.out_text(page), f'{tag}: the panel switch works from a button')
            page.locator('#chips button', has_text='READY').click(); page.wait_for_timeout(300)
            check('THE BACK ROOM became' in cp.out_text(page), f'{tag}: READY opens the room')
            page.locator('#out button.k[data-c="keep postcard"]').last.click(); page.wait_for_timeout(200)
            page.locator('#chips button', has_text='QUIT').click(); page.wait_for_timeout(300)
            check(page.locator('#stScore').text_content() == score0, f'{tag}: no points ({score0})')
            check(page.locator('#chips button', has_text='LOOK').count() == 1 and 'PANEL' not in [c.inner_text() for c in page.locator('#chips button').all()], f'{tag}: back to the ordinary Clubhouse')
            writes = [x for x in page.evaluate('window.__writes || []')] if page.evaluate('typeof window.__writes') != 'undefined' else []
            check(not writes and not outside, f'{tag}: no writes or outside requests: {writes} {outside[:2]}')
            saved = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('ch:clubhouse:v2:')).map(k => localStorage.getItem(k)).join('')")
            check('"postcards":[{' in saved and 'Back Room' not in saved.split('"postcards"')[1][:20], f'{tag}: the postcard is in the local adventure only')
            if mobile:
                w = page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
                check(w, 'phone: no sideways scrolling')
            check(not errors, f'{tag}: no console errors {errors[:2]}')
            ctx.close()
        b.close()
    print(f"\n{'ALL PASS' if not cp.FAILS else str(len(cp.FAILS)) + ' FAILED'}")
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
