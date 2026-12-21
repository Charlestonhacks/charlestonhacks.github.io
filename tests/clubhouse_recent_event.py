"""Run with the site served at localhost:3000. All accounts and events are synthetic."""
import json
from datetime import datetime, timezone
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright, expect
from clubhouse_portal_preview import BASE, MEMBER, VISITOR, context

KEY = 'ch:portal-event-context'
END = datetime(2026, 12, 16, 2, tzinfo=timezone.utc)
JOIN = 'https://nearify.org/join/?event=00000000-0000-4000-8000-000000000002&source=meetup'
RECENT = dict(title='Harbor Demo Night', source='CharlestonHacks',
              startDate='2026-12-15T23:00:00Z', endDate=END.isoformat(),
              link='https://www.meetup.com/charlestonhacks/events/123/', nearifyJoinUrl=JOIN)
NEXT = dict(title='Community Coffee', startDate='2026-12-17T15:00:00Z')
shots = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if shots:
    shots.mkdir(parents=True, exist_ok=True)


def run(browser, width, account):
    ctx, page, errors, outside = context(browser, account, mobile=width)
    requests = []

    def calendar(route):
        requests.append(route.request.url)
        route.fulfill(json={'events': [RECENT, NEXT]})

    page.route('**/charlestonhacks-events.**', calendar)
    page.clock.set_fixed_time(END.timestamp() - 60)
    page.goto(BASE + '/clubhouse/#desk')
    box = page.locator('#deskEvents')
    expect(box.get_by_text('Check in on Nearify')).to_have_attribute('href', JOIN + '&web=1')
    # Returning from another tab must reuse the feed even if the event just ended.
    page.clock.set_fixed_time(END.timestamp())
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    last = box.locator('li').filter(has_text='Last CharlestonHacks event')
    expect(last).to_have_count(1)
    expect(last).to_contain_text('Harbor Demo Night')
    expect(last.locator('a')).to_have_count(1)
    expect(last.locator('a')).to_have_attribute('href', RECENT['link'])
    expect(box).to_contain_text(NEXT['title'])
    assert len(requests) == 1
    assert page.evaluate("document.querySelector('#desk').scrollWidth <= document.querySelector('#desk').clientWidth")
    assert not page.evaluate('k => localStorage.getItem(k)', KEY)
    if shots:
        page.screenshot(path=shots / f'desk-{width or "desktop"}.png', scale='css')
    toggle = page.locator('[data-source-filter="charlestonhacks"]')
    toggle.click()
    expect(last).to_have_count(0)
    toggle.click()
    if account is MEMBER:
        page.click('#deskClose')
        expect(page.locator('#desk')).to_be_hidden()
        if width:
            page.click('#panelBtn')
        page.click('#signoutBtn')
        expect(page.locator('#who')).to_contain_text('Visiting')
        if width:
            page.keyboard.press('Escape')
        page.click('#deskBtn')
        expect(last).to_have_count(1)
    assert not outside and not errors, (outside, errors)
    last.get_by_role('button', name='Follow up in Innovation Engine').click()
    page.wait_for_url('**/clubhouse/innovation-engine.html')
    expect(page.locator('#portal-buildspace-auth-gate')).to_be_visible()
    expect(page.locator('#portal-buildspace-frame')).not_to_be_visible()
    event = json.loads(page.evaluate('k => localStorage.getItem(k)', KEY))['event']
    assert event == dict(title=RECENT['title'], startDate='2026-12-15T23:00:00.000Z',
                         source='CharlestonHacks', link=RECENT['link'], nearifyJoinUrl='')
    ctx.close()
    print('PASS event transition, filter, privacy, handoff and sign-in gate', width or 'desktop')


with sync_playwright() as p:
    b = p.chromium.launch()
    # Cross the cutoff without a reload, a tab switch or a second calendar request.
    ctx, page, errors, outside = context(b, VISITOR, mobile=390)
    cutoff = END.timestamp() + 7 * 86400
    page.clock.install(time=cutoff - 60)
    page.clock.pause_at(cutoff - 1)
    requests = []
    def recent_only(route):
        requests.append(route.request.url)
        route.fulfill(json={'events': [dict(RECENT, notes='PRIVATE', attendees=['PRIVATE'],
                                            location='PRIVATE', email='PRIVATE')]})
    page.route('**/charlestonhacks-events.**', recent_only)
    page.goto(BASE + '/clubhouse/#desk')
    box = page.locator('#deskEvents')
    expect(box).to_contain_text('Harbor Demo Night')
    assert 'PRIVATE' not in box.inner_html() and 'nearify.org' not in box.inner_html()
    page.clock.run_for(999)
    expect(box).to_contain_text('Harbor Demo Night')
    page.clock.run_for(1)
    expect(box).to_contain_text('No events')
    assert len(requests) == 1 and not errors and not outside
    ctx.close()
    print('PASS open Desk expires at exactly seven days without another request')
    run(b, None, VISITOR)
    run(b, 390, MEMBER)
    run(b, 320, VISITOR)
    for days, events, expected in [(7, [RECENT], 'No events'), (1, [RECENT], 'Last CharlestonHacks event'),
                                   (1, [], 'No events')]:
        ctx, page, errors, outside = context(b, VISITOR)
        page.clock.set_fixed_time(END.timestamp() + days * 86400)
        page.route('**/charlestonhacks-events.**', lambda r: r.fulfill(json={'events': events}))
        page.goto(BASE + '/clubhouse/#desk')
        expect(page.locator('#deskEvents')).to_contain_text(expected)
        assert not errors and not outside
        ctx.close()
    print('PASS seven-day cutoff, recent-only and empty calendar')
    b.close()
