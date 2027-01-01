"""Serve local assets through interception only. No member or network access."""
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect


def serve(route):
    url = urlparse(route.request.url)
    path = Path(url.path.lstrip('/') or '.')
    if url.hostname != 'localhost' or '..' in path.parts or not path.is_file():
        route.abort()
    else:
        route.fulfill(path=path)


with sync_playwright() as p:
    browser = p.chromium.launch()
    for width in (360, 1280):
        page = browser.new_page(viewport={'width': width, 'height': 800}, reduced_motion='reduce')
        page.route('**/*', serve)
        page.goto('http://localhost/clubhouse/index.html#play')
        cmd = page.get_by_role('textbox', name='Command', exact=True)
        expect(cmd).to_be_visible()
        expect(page.locator('#out')).not_to_be_empty()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if page.locator('#snd').get_attribute('aria-label'):
            if page.locator("#panelBtn").is_visible():
                page.locator("#panelBtn").click()
            expect(page.locator('#snd')).to_have_accessible_name('Sound')
            page.keyboard.press("Escape")
        page.evaluate("localStorage.setItem('ch:clubhouse:v2:member:fixture','keep')")
        cmd.fill('look')
        cmd.press('Enter')
        page.wait_for_function("localStorage.getItem('ch:clubhouse:v2:guest')", timeout=5000)
        saved = page.evaluate("JSON.parse(localStorage.getItem('ch:clubhouse:v2:guest')).state")
        page.reload()
        expect(page.locator('#out')).not_to_be_empty()
        assert page.evaluate("localStorage.getItem('ch:clubhouse:v2:member:fixture')") == 'keep'
        assert page.evaluate("JSON.parse(localStorage.getItem('ch:clubhouse:v2:guest')).state") == saved
        print('PASS keyboard, accessible command, viewport and saves', width)
        page.close()
    browser.close()
