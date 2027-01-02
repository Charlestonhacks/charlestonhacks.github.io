// The Clubhouse home screen (clubhouse/home.js): which view an address opens, and what it says.
// The screen itself is exercised in a browser by clubhouse_home_preview.py. Run: node --test tests/clubhouse-home.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { viewFor, homeView, CARDS } from '../clubhouse/home.js';
import { EVENTS, clean } from '../clubhouse/analytics.js';

const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');

test('an ordinary visit opens home; event returns, the pilot and #play open the adventure', () => {
  for (const hash of ['', '#', '#home', '#desk', '#nonsense', '#more', '#swag', '#constructor']) assert.equal(viewFor({ hash }), 'home', hash);
  for (const [was, now] of [['porch', 'next'], ['roof', 'people'], ['workshop', 'help'], ['build', 'help'], ['sandbox', 'paint'], ['explore', 'paint']]) assert.equal(viewFor({ hash: '#' + was }), now, 'a former room opens the card that took its place');
  assert.equal(viewFor({ hash: '#settings' }), 'account');
  assert.equal(viewFor({ hash: '#paint=' + 'B'.repeat(72) }), 'paint', 'a picture someone sent'); assert.equal(viewFor({ hash: '#tune=AAAAAAAAAAE' }), 'tune');
  for (const page of [...CARDS, 'account', 'play']) assert.equal(viewFor({ hash: '#' + page }), page);
  assert.equal(viewFor({ hash: '#event=5b36eeb2-2d37-4d0e-b357-bdb7d0752144&slug=show-tell' }), 'play');
  assert.equal(viewFor({ search: '?coop=1' }), 'play');
  assert.equal(viewFor({ search: '?coop=1', hash: '#home' }), 'home', 'pilot members can still reach home');
});

test('it is honest about what needs an account', () => {
  const v = (identity) => homeView({ identity });
  assert.equal(v({ state: 'checking' }).account, '', 'says nothing until sign-in is known');
  assert.equal(v({ state: 'visitor' }).account, 'Sign in');
  assert.equal(v({ state: 'member', name: 'Ada' }).account, 'Ada');
  assert.equal(v({ state: 'no-profile' }).account, 'Account');
});

test('the page starts on home, and every home link works without the adventure', () => {
  assert.match(html, /<body class="at-home">/);
  const block = html.slice(html.indexOf('<div id="home">'), html.indexOf('<div id="app">'));
  const links = [...block.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)].map((m) => m[1]);
  assert.ok(links.length && links.every((h) => (h.startsWith('#') ? h === '#play' || block.includes(`data-home-page="${h.slice(1)}"`) || block.includes(`data-card="${h.slice(1)}"`) : /^(\/|https:\/\/|mailto:)/.test(h))), links.join(' '));
  assert.deepEqual([...block.matchAll(/data-home-page="(\w+)"/g)].map((m) => m[1]), ['deck', 'account'], 'a deck, and an account');
  assert.deepEqual([...block.matchAll(/data-card="(\w+)"/g)].map((m) => m[1]), CARDS, 'the cards, in the order home.js deals them');
  assert.deepEqual([...block.slice(block.indexOf('id="deckDots"')).matchAll(/data-go="(\w+)"/g)].map((m) => m[1]), CARDS, 'and a dot for each');
  assert.doesNotMatch(block.replace(/<noscript>.*?<\/noscript>/gs, ''), /href="\/(?!bbs\.html|clubhouse\/)/, 'nothing leads back to the old site');
  for (const id of ['loungeStrip', 'loungeWall', 'loungeDo']) assert.match(block, new RegExp(`id="${id}"[^>]* data-room-member hidden>`), `${id} is out of sight unless membership is confirmed`);
  assert.doesNotMatch(block, / style=| on[a-z]+=/, 'the page\'s security policy blocks inline styles and handlers');
});

test('every home button is counted as its own listed event, and the insights page and report know each one', () => {
  const counted = [...html.matchAll(/data-home-(?:count|seen)="([^"]+)"/g)].map((m) => m[1]);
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

test('room map has purpose labels, secondary trophies expand on request, and mobile exposes Rooms', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8');
  assert.match(app, /roomPurpose = .*porch: 'Welcome'.*lobby: 'News & events'.*lounge: 'Connect'.*workshop: 'Build'.*sandbox: 'Experiment'.*roof: 'Discover'/);
  assert.match(html, /id="panelBtn"[^>]*>Rooms<\/button>/);
  assert.match(html, /<details class="box real" id="trophyBox">\s*<summary id="trophyTitle">/);
  assert.match(app, /\$\('#trophyBox'\)\.open = true/);
});
