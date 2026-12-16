"""Offline accessibility observation. Only synthetic state, no live requests."""
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect


def local(route):
    url = urlsplit(route.request.url)
    path = Path(url.path.lstrip('/'))
    if (url.netloc == 'localhost' and path.parts[:1] in [('clubhouse',), ('assets',)]
            and '..' not in path.parts and path.is_file()):
        route.fulfill(path=path)
    else:
        route.abort()


def observe(browser, width):
    page = browser.new_page(viewport={'width': width, 'height': 800})
    page.set_default_timeout(5000)
    page.route('**/*', local)
    page.goto('http://localhost/clubhouse/index.html')
    expect(page.locator('#out')).not_to_be_empty()
    panel = page.locator('#panelBtn')
    if panel.is_visible():
        panel.click()
    button = page.locator('#snd')
    expect(button).to_be_visible()
    button.focus()
    names = []
    for i, state in enumerate(('false', 'true', 'false')):
        if i:
            button.press('Space')
        expect(button).to_have_attribute('aria-pressed', state)
        # Query the computed role/name rather than reading label attributes.
        matches = [name for name in ('off', 'on', 'Sound')
                   if page.get_by_role('button', name=name, exact=True)
                   .and_(button).count() == 1]
        if len(matches) != 1:
            raise ValueError('Unrecognized name. Human triage required.')
        names.append(matches[0])
    page.close()
    return names


if __name__ == '__main__':
    with sync_playwright() as engine:
        browser = engine.chromium.launch()
        result = [observe(browser, width) for width in (360, 1280)]
        browser.close()
    print(json.dumps(result))
    if result == [['Sound'] * 3] * 2:
        sys.exit(0)
    if result == [['off', 'on', 'off']] * 2:
        sys.exit(10)  # Only this reproduced finding permits a proposal.
    sys.exit(1)
