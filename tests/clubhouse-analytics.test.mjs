// Usage counts (clubhouse/analytics.js): consent first, private exploration respected,
// fixed events only. Run: node --test tests/clubhouse-analytics.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAnalytics, clean, cleanLocation, browserSaysNo, EVENTS, CONSENT_KEY, MEASUREMENT_ID } from '../clubhouse/analytics.js';

function env({ consent = null, nav = {}, priv = false } = {}) {
  const mem = new Map(consent ? [[CONSENT_KEY, consent]] : []);
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  const win = { navigator: nav, location: { href: 'https://charlestonhacks.com/clubhouse/?code=SECRET#x' } };
  const injected = [];
  const a = createAnalytics({ doc: {}, win, storage, isPrivate: () => priv, inject: (src) => injected.push(src) });
  const sent = () => (win.dataLayer || []).map((x) => [...x]);
  return { a, win, storage, mem, injected, sent };
}

test('nothing loads or is sent before the visitor says yes', () => {
  const e = env();
  assert.equal(e.a.shouldAsk(), true);
  assert.equal(e.a.track('guestbook_open', { via: 'panel' }), false);
  assert.equal(e.a.visit({ returning: true, member: true }), false);
  assert.deepEqual(e.injected, []);
  assert.equal(e.win.dataLayer, undefined);
});

test('"no" and browser privacy signals mean nothing, without asking', () => {
  for (const nav of [{ globalPrivacyControl: true }, { doNotTrack: '1' }, { msDoNotTrack: '1' }]) {
    assert.equal(browserSaysNo(nav), true);
    const e = env({ consent: 'granted', nav });
    assert.equal(e.a.shouldAsk(), false);
    assert.equal(e.a.track('guestbook_post'), false, 'a browser signal overrides an earlier yes');
    assert.deepEqual(e.injected, []);
  }
  const d = env({ consent: 'denied' });
  assert.equal(d.a.track('guestbook_post'), false);
  assert.equal(d.a.shouldAsk(), false);
});

test('after yes: the site property, a clean address, no ads signals', () => {
  const e = env({ consent: 'granted' });
  assert.equal(e.a.track('guestbook_open', { via: 'panel' }), true);
  assert.deepEqual(e.injected, [`https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`]);
  const config = e.sent().find((x) => x[0] === 'config');
  assert.equal(config[1], 'G-6NDKG07DY6');
  assert.deepEqual(config[2], { page_location: 'https://charlestonhacks.com/clubhouse/', page_referrer: '', page_title: 'Clubhouse', allow_google_signals: false, allow_ad_personalization_signals: false });
  assert.ok(!JSON.stringify(e.sent()).includes('SECRET'), 'the sign-in code in the address is never sent');
  assert.deepEqual(e.sent().find((x) => x[0] === 'event'), ['event', 'guestbook_open', { via: 'panel' }]);
});

test('exploring privately sends nothing, whatever the analytics choice', () => {
  const e = env({ consent: 'granted', priv: true });
  assert.equal(e.a.visit({ returning: false, member: true }), false);
  assert.equal(e.a.room('lobby'), false);
  assert.deepEqual(e.injected, []);
});

test('only listed events and values: no names, ids, messages or typed text', () => {
  assert.equal(clean('guestbook_post', { text: 'hello' }), null);
  assert.equal(clean('guestbook_open', { via: 'panel', name: 'Ada' }), null);
  assert.equal(clean('clubhouse_room', { room: 'secret-room' }), null);
  assert.equal(clean('workshop_action', { action: 'projects', title: 'Tide Alarm' }), null);
  assert.equal(clean('yarn_wall_open', { via: 'command', member_id: 'x' }), null);
  assert.equal(clean('page_view_with_name', {}), null);
  assert.equal(clean('coop_activity', { activity: 'anything' }), null, 'cooperative activities are added to the list when they ship');
  assert.deepEqual(clean('workshop_action', { action: 'project_created' }), { action: 'project_created' });
  for (const [name, spec] of Object.entries(EVENTS)) for (const [k, values] of Object.entries(spec)) {
    assert.ok(!/name|id|text|content|title|email|message|command/i.test(k), `${name}.${k} is not a personal field`);
    for (const v of values) assert.match(v, /^[a-z_]+$/, `${name}.${k}=${v} is a fixed word`);
  }
  assert.equal(cleanLocation('https://charlestonhacks.com/clubhouse/?code=abc#t'), 'https://charlestonhacks.com/clubhouse/');
});

test('a visit once per page; each room once per page', () => {
  const e = env({ consent: 'granted' });
  assert.equal(e.a.visit({ returning: true, member: false }), true);
  assert.equal(e.a.visit({ returning: true, member: false }), false);
  assert.equal(e.a.room('lobby'), true);
  assert.equal(e.a.room('lobby'), false);
  assert.equal(e.a.room('lounge'), true);
  const events = e.sent().filter((x) => x[0] === 'event').map((x) => [x[1], x[2]]);
  assert.deepEqual(events, [['clubhouse_visit', { visit: 'returning', member: 'no' }], ['clubhouse_room', { room: 'lobby' }], ['clubhouse_room', { room: 'lounge' }]]);
});

test('the choice is stored only as granted / denied', () => {
  const e = env();
  e.a.set('maybe'); assert.equal(e.mem.get(CONSENT_KEY), undefined);
  e.a.set('granted'); assert.equal(e.a.consent(), 'granted');
  e.a.set('denied'); assert.equal(e.a.consent(), 'denied');
  assert.equal(e.a.track('guestbook_post'), false, 'turning off stops anything further');
});

test('features report only fixed words; nothing else in the Clubhouse talks to Google', () => {
  const dir = new URL('../clubhouse/', import.meta.url);
  for (const f of ['guestbook-view.js', 'workshop-ui.js', 'app.js']) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/onEvent\(([^)]*)\)|count\(([^)]*)\)/g)) {
      const args = (m[1] || m[2] || '');
      assert.ok(!/\b(text|name|title|entry|draft|payload|message|description)\b/.test(args), `${f}: ${m[0]} passes only fixed values`);
    }
  }
  const html = readFileSync(new URL('index.html', dir), 'utf8');
  assert.match(html, /<section class="box" id="usageBox">/);
});
