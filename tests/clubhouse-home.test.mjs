// The Clubhouse home screen (clubhouse/home.js): which view an address opens, and what it says.
// The screen itself is exercised in a browser by clubhouse_home_preview.py. Run: node --test tests/clubhouse-home.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { viewFor, homeView } from '../clubhouse/home.js';
import { EVENTS, clean } from '../clubhouse/analytics.js';

const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');

test('an ordinary visit opens home; event returns, the pilot and #play open the adventure', () => {
  for (const hash of ['', '#', '#home', '#desk', '#nonsense']) assert.equal(viewFor({ hash }), 'home', hash);
  for (const page of ['build', 'explore', 'account', 'play']) assert.equal(viewFor({ hash: '#' + page }), page);
  assert.equal(viewFor({ hash: '#event=5b36eeb2-2d37-4d0e-b357-bdb7d0752144&slug=show-tell' }), 'play');
  assert.equal(viewFor({ search: '?coop=1' }), 'play');
  assert.equal(viewFor({ search: '?coop=1', hash: '#home' }), 'home', 'pilot members can still reach home');
});

test('it names the next real event and never an old or invented one', () => {
  const e = (title, extra = {}) => ({ title, when: 'Fri, Jan 8', ...extra });
  const says = (events) => homeView({ identity: { state: 'visitor' }, events }).event;
  assert.equal(says({ status: 'ok', all: [e('Coffee'), e('Show & Tell', { isCharlestonHacks: true })] }), 'Next: Show & Tell, Fri, Jan 8');
  assert.equal(says({ status: 'ok', all: [e('Past', { recent: true })] }), 'See dates and RSVP links');
  for (const status of ['loading', 'unavailable']) assert.equal(says({ status }), 'See dates and RSVP links');
  assert.equal(says(null), 'See dates and RSVP links');
});

test('it is honest about what needs an account', () => {
  const v = (identity) => homeView({ identity });
  assert.equal(v({ state: 'checking' }).account, '', 'says nothing until sign-in is known');
  assert.equal(v({ state: 'visitor' }).account, 'Sign in');
  assert.match(v({ state: 'visitor' }).guestbook, /sign in to write/);
  assert.equal(v({ state: 'member', name: 'Ada' }).account, 'Ada');
  assert.equal(v({ state: 'no-profile' }).account, 'Account');
  assert.equal(homeView({ returning: true }).adventure, 'Continue the adventure');
});

test('the page starts on home, and every home link works without the adventure', () => {
  assert.match(html, /<body class="at-home">/);
  const block = html.slice(html.indexOf('<div id="home">'), html.indexOf('<div id="app">'));
  const links = [...block.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)].map((m) => m[1]);
  assert.ok(links.length >= 15 && links.every((h) => /^(#(home|build|explore|account|play)|\/|https:\/\/|mailto:)/.test(h)), links.join(' '));
  assert.equal((block.match(/class="home-big"/g) || []).length, 5, 'three choices on home, one on each of build and explore');
  assert.doesNotMatch(block, / style=| on[a-z]+=/, 'the page\'s security policy blocks inline styles and handlers');
});

test('every home button is counted as its own listed event, and the insights page and report know each one', () => {
  const counted = [...html.matchAll(/data-home-count="([^"]+)"/g)].map((m) => m[1]);
  const listed = Object.keys(EVENTS).filter((e) => /^(home|play)_/.test(e));
  assert.deepEqual([...counted].sort(), [...listed].sort());
  assert.equal(new Set(counted).size, counted.length);
  for (const e of counted) { assert.deepEqual(clean(e), {}); assert.equal(clean(e, { who: 'Ada' }), null, 'nothing can travel with it'); }
  for (const f of ['../clubhouse/insights.js', '../supabase/functions/clubhouse-insights/index.ts']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    for (const e of counted) assert.ok(src.includes(e), `${f} reports ${e}`);
  }
  const report = readFileSync(new URL('../supabase/functions/clubhouse-insights/index.ts', import.meta.url), 'utf8');
  assert.match(report, /userEngagementDuration[^\n]*eventFilter\(\[\.\.\.activityNames,\.\.\.homeNames\]\)/, 'time spent on home is part of recorded engagement');
});
