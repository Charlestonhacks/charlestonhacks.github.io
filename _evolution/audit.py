"""Read-only observations. No external text enters the change planner."""
import datetime
import hashlib
import json
import re
import urllib.request
from pathlib import Path

PAGE = Path('clubhouse/index.html')
LIVE = 'https://charlestonhacks.com/clubhouse/'
# Evidence, benefit, effort, risk. One exact edit per cycle.
RULES = {
    'sound': (3, 3, 1, 1, 'id="snd" type="button"', 'id="snd" aria-label="Sound" type="button"',
              'Give the off/on toggle a stable accessible name (WCAG 4.1.2).'),
    'commands': (2, 2, 1, 1, 'id="chips" aria-label=', 'id="chips" role="group" aria-label=',
                 'Expose suggested commands as a named group for navigation.'),
    'hint': (2, 1, 1, 1, 'placeholder="type a command, like LOOK"',
             'placeholder="Try LOOK or HELP"', 'Shorten the mobile example and reveal optional help.')
}


def plan(html, blocked=()):
    ranked = []
    for key, (e, b, cost, risk, before, after, reason) in RULES.items():
        if key not in blocked and html.count(before) == 1 and after not in html:
            ranked.append((e*b-cost-risk, key, reason))
    return sorted((x for x in ranked if x[0] > 0), reverse=True)


def get(url):
    with urllib.request.urlopen(url, timeout=10) as response:
        data = response.read(1000001)
        if response.url != url or len(data) > 1000000:
            raise ValueError(f"unexpected final URL {response.url} or oversized response")
        return data.decode()


def research():
    sources = {
        'Browser compatibility': 'https://api.github.com/repos/mdn/browser-compat-data/releases/latest',
        'Cooperation and belonging': 'https://api.crossref.org/works?query.title=online%20cooperation%20belonging&sort=published&rows=3&select=DOI'
    }
    for topic, url in sources.items():
        try:
            data = json.loads(get(url))
            if 'tag_name' in data:
                tag = data['tag_name']
                if re.fullmatch(r'v?[0-9.]{1,25}', tag):
                    print(topic, 'https://github.com/mdn/browser-compat-data/releases/tag/'+tag)
                    continue
                raise ValueError()
            ids = [i['DOI'] for i in data['message']['items']]
            if not ids or not all(re.fullmatch(r'10\.\d{4,9}/[a-zA-Z0-9./_-]{1,120}', i) for i in ids):
                raise ValueError()
            print(topic, *('https://doi.org/'+i for i in ids))
        except Exception:
            print(topic, 'feed unavailable', url)


def unstamped(html):
    """The deploy stamps ?v= on Clubhouse files, so only that may differ from Git."""
    return re.sub(r'("/clubhouse/[^"?]+\.(?:js|css)\?v=)[0-9a-z]+(?=")', r'\1', html)


def audit(html, today, live, lookup=research):
    errors = []
    for token in ["object-src 'none'", "base-uri 'none'", "frame-src 'none'",
                  'Content-Security-Policy', 'for="cmd"', 'aria-live="polite"', 'href="#cmd"']:
        if token not in html:
            errors.append(token)
    if re.search(r'\son\w+=|javascript:|unsafe-eval|unsafe-inline', html, re.I):
        errors.append('active content')
    print("SHA256 source", hashlib.sha256(html.encode()).hexdigest(), "live", hashlib.sha256(live.encode()).hexdigest())
    if unstamped(live) != unstamped(html):
        errors.append('Pages HTML drift')
    if len(set(re.findall(r'"/clubhouse/[^"?]+\.(?:js|css)\?v=([0-9a-z]+)"', live))) > 1:
        errors.append('mixed Clubhouse versions')
    print('Daily security and Pages', errors or 'OK')
    if today.weekday() == 0:
        size = sum(p.stat().st_size for p in Path('clubhouse').glob('*.js'))
        print('Weekly JS source bytes', size, 'review lazy loading' if size > 500000 else 'within budget')
        print('Keyboard, mobile and save checks in browser gate. Ranked accessibility and usability findings', plan(html))
    if today.day == 1:
        lookup()
        print('Monthly voluntary participation cues', {s: s in html for s in ['Explore privately', 'No thanks', 'events on Meetup']})
        print('Review evidence before inferring any social benefit. Consider an optional shared discovery outside the site.')
        if today.month in (1, 4, 7, 10):
            print('Quarterly charter review. Check for status pressure, exclusion and dependency.')
            print('Potential pressure terms', re.findall(r'\b(?:leaderboard|streak|ranking|daily reward)\b', html.lower()))
            print('Seek counterexamples to the hypothesis that shared exploration supports belonging. Policy decisions require owner review.')
    if errors:
        raise SystemExit(1)


if __name__ == '__main__':
    audit(PAGE.read_text(), datetime.datetime.now(datetime.timezone.utc).date(), get(LIVE))
