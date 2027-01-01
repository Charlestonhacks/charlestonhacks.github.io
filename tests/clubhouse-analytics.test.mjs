// Usage counts (clubhouse/analytics.js): consent first, private exploration respected,
// fixed events and fixed request fields only, no Google script.
// Run: node --test tests/clubhouse-analytics.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAnalytics, identityExcluded, TEST_KEY, clean, cleanLocation, browserSaysNo, hitUrl, EVENTS, HIT_FIELDS, CONSENT_KEY, CLIENT_KEY, ENDPOINT, MEASUREMENT_ID } from '../clubhouse/analytics.js';

function env({ consent = null, nav = {}, priv = false, who = 'visitor', internal = false, href = 'https://charlestonhacks.com/clubhouse/?code=SECRET#x', t0 = 1_800_000_000_000 } = {}) {
  const mem = new Map(consent ? [[CONSENT_KEY, consent]] : []);
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const win = { navigator: nav, location: { href } };
  const urls = [];
  const s = { priv, who, internal, t: t0 };
  const a = createAnalytics({ win, storage, isPrivate: () => s.priv, isInternal: () => s.internal, who: () => s.who, now: () => s.t, send: (u) => urls.push(u) });
  const hits = () => urls.map((u) => Object.fromEntries(new URL(u).searchParams));
  return { a, win, storage, mem, urls, hits, s };
}

test('nothing is sent or stored before the visitor says yes', () => {
  const e = env();
  assert.equal(e.a.shouldAsk(), true);
  assert.equal(e.a.track('guestbook_open', { via: 'panel' }), false);
  assert.equal(e.a.visit({ returning: true, member: true }), false);
  assert.deepEqual(e.urls, []);
  assert.equal(e.mem.has(CLIENT_KEY), false);
});

test('"no" and browser privacy signals mean nothing, without asking', () => {
  for (const nav of [{ globalPrivacyControl: true }, { doNotTrack: '1' }, { msDoNotTrack: '1' }]) {
    assert.equal(browserSaysNo(nav), true);
    const e = env({ consent: 'granted', nav });
    assert.equal(e.a.shouldAsk(), false);
    assert.equal(e.a.track('guestbook_post'), false, 'a browser signal overrides an earlier yes');
    assert.deepEqual(e.urls, []);
  }
  const d = env({ consent: 'denied' });
  assert.equal(d.a.track('guestbook_post'), false);
  assert.equal(d.a.shouldAsk(), false);
});

test('after yes: one request per event to the site property, only listed fields', () => {
  const e = env({ consent: 'granted' });
  assert.equal(e.a.track('guestbook_open', { via: 'panel' }), true);
  assert.equal(e.urls.length, 1);
  assert.ok(e.urls[0].startsWith(ENDPOINT + '?'));
  const h = e.hits()[0];
  assert.equal(h.tid, MEASUREMENT_ID); assert.equal(h.tid, 'G-6NDKG07DY6');
  assert.equal(h.en, 'guestbook_open'); assert.equal(h['ep.via'], 'panel');
  assert.equal(h.dl, 'https://charlestonhacks.com/clubhouse/'); assert.equal(h.dt, 'Clubhouse'); assert.equal(h.npa, '1');
  assert.equal(h._fv, '1'); assert.equal(h._ss, '1');
  for (const k of Object.keys(h)) assert.ok(HIT_FIELDS.includes(k) || k === 'ep.via', `unexpected field ${k}`);
  assert.ok(!e.urls[0].includes('SECRET'), 'the sign-in code in the address is never sent');
  assert.match(h.cid, /^\d+\.\d+$/, 'a random anonymous id');
});

test('hitUrl drops anything not listed', () => {
  const u = new URL(hitUrl({ v: 2, en: 'x', uid: 'user-1', dr: 'https://a/?code=1', ul: 'en', em: 'a@b.c' }, {}));
  assert.deepEqual([...u.searchParams.keys()], ['v', 'en']);
});

test('exploring privately sends nothing, whatever the analytics choice', () => {
  const e = env({ consent: 'granted', priv: true });
  assert.equal(e.a.visit({ returning: false, member: true }), false);
  assert.equal(e.a.room('lobby'), false);
  assert.equal(e.a.track('guestbook_post'), false);
  assert.deepEqual(e.urls, []);
  e.s.priv = false;
  assert.equal(e.a.track('guestbook_post'), true, 'and counts resume when the member appears again');
});

test('while the account is still being checked, nothing is sent', () => {
  const e = env({ consent: 'granted', who: null });
  assert.equal(e.a.track('guestbook_post'), false);
  assert.deepEqual(e.urls, []);
});

test('turning counts off stops sending and deletes the counting id', () => {
  const e = env({ consent: 'granted' });
  e.a.track('guestbook_post');
  assert.ok(e.mem.has(CLIENT_KEY));
  e.a.set('denied');
  assert.equal(e.mem.has(CLIENT_KEY), false);
  assert.equal(e.a.track('guestbook_post'), false);
  assert.equal(e.a.room('lobby'), false);
  assert.equal(e.urls.length, 1);
  e.a.set('granted'); e.a.track('guestbook_post');
  assert.notEqual(e.hits()[1].cid, e.hits()[0].cid, 'turning back on starts a new anonymous id');
});

test('a different person on the page gets a new, unlinked id; the account is never sent', () => {
  const e = env({ consent: 'granted', who: 'account:feedface-0000-4000-8000-0000000000aa' });
  e.a.visit({ returning: true, member: true }); e.a.room('lobby');
  e.s.who = 'visitor'; // signed out
  e.a.visit({ returning: true, member: false }); e.a.room('lobby');
  e.s.who = 'account:feedface-0000-4000-8000-0000000000bb'; // someone else signs in
  e.a.room('lobby');
  const h = e.hits();
  assert.equal(h.length, 5, 'the visit and room count again for the new person');
  assert.equal(h[0].cid, h[1].cid);
  assert.notEqual(h[2].cid, h[0].cid); assert.notEqual(h[4].cid, h[2].cid); assert.notEqual(h[4].cid, h[0].cid);
  assert.ok(!e.urls.join(' ').includes('feedface'), 'no account id is sent');
  assert.ok(![...e.mem.values()].join(' ').includes('feedface'), 'and none is stored for counting');
});

test('sessions: 30 minutes idle starts a new one; ids persist for returning counts', () => {
  const e = env({ consent: 'granted' });
  e.a.track('guestbook_post'); e.s.t += 60_000; e.a.track('guestbook_post');
  e.s.t += 31 * 60_000; e.a.track('guestbook_post');
  const [a, b, c] = e.hits();
  assert.equal(a.sid, b.sid); assert.equal(b._ss, undefined); assert.equal(b.seg, '1');
  assert.notEqual(c.sid, a.sid); assert.equal(c._ss, '1'); assert.equal(c.sct, '2'); assert.equal(c.cid, a.cid); assert.equal(c._fv, undefined);
});

test('only listed events and values: no names, ids, messages or typed text', () => {
  assert.equal(clean('guestbook_post', { text: 'hello' }), null);
  assert.equal(clean('guestbook_open', { via: 'panel', name: 'Ada' }), null);
  assert.equal(clean('clubhouse_room', { room: 'secret-room' }), null);
  assert.equal(clean('workshop_action', { action: 'projects', title: 'Tide Alarm' }), null);
  assert.equal(clean('yarn_wall_open', { via: 'command', member_id: 'x' }), null);
  assert.equal(clean('page_view', {}), null);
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
  assert.deepEqual(e.hits().map((h) => [h.en, h['ep.visit'] || h['ep.room']]), [['clubhouse_visit', 'returning'], ['clubhouse_room', 'lobby'], ['clubhouse_room', 'lounge']]);
});

test('no Google script anywhere; features report only fixed words', () => {
  const dir = new URL('../clubhouse/', import.meta.url);
  const an = readFileSync(new URL('analytics.js', dir), 'utf8');
  const code = an.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const bad of ['googletagmanager', 'gtag', 'dataLayer', 'createElement', 'sendBeacon', "credentials: 'include'", 'document.cookie']) assert.ok(!code.includes(bad), `analytics.js uses ${bad}`);
  assert.match(code, /credentials: 'omit'/); assert.match(code, /referrerPolicy: 'no-referrer'/);
  for (const f of ['guestbook-view.js', 'workshop-ui.js', 'app.js']) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/onEvent\(([^)]*)\)|count\(([^)]*)\)/g)) {
      const args = (m[1] || m[2] || '');
      assert.ok(!/\b(text|name|title|entry|draft|payload|message|description)\b/.test(args), `${f}: ${m[0]} passes only fixed values`);
    }
  }
  const html = readFileSync(new URL('index.html', dir), 'utf8');
  assert.match(html, /data-home-page="settings"[\s\S]*<section id="usageBox">/);
  const csp = html.match(/Content-Security-Policy" content="([^"]*)"/)[1];
  assert.ok(!/googletagmanager|\*\.google-analytics|analytics\.google/.test(csp), 'the page cannot load Google scripts');
  assert.match(csp, /connect-src [^;]*https:\/\/www\.google-analytics\.com/);
});

test('admin and unresolved identities are excluded, but regular developer members are not', () => {
  for (const id of [{state:'member',isAdmin:true}, {state:'checking'}, {state:'unknown'}, {state:'no-profile'}, {state:'disabled'}]) assert.equal(identityExcluded(id),true);
  assert.equal(identityExcluded({state:'member',role:'Developer',isAdmin:false}),false);
  assert.equal(identityExcluded({state:'visitor'}),false);
  const e=env({consent:'granted',internal:true,who:'account:admin'});
  assert.equal(e.a.shouldAsk(),false);
  for(const name of Object.keys(EVENTS)) assert.equal(e.a.track(name),false);
  assert.equal(e.a.visit({returning:false,member:true}),false);
  assert.equal(e.a.room('lobby'),false);
  assert.equal(e.urls.length,0);assert.equal(e.mem.has(CLIENT_KEY),false);
  e.s.internal=false;e.s.who='account:member';assert.equal(e.a.visit({returning:false,member:true}),true);
  e.s.internal=true; e.s.who='account:admin';assert.equal(e.a.room('lounge'),false);assert.equal(e.urls.length,1);
});
test('developer preview origins cannot send counts even with consent',()=>{
  for(const href of ['http://localhost:3000/clubhouse/','https://charlestonhacks.github.io/clubhouse/','https://preview.example.org/clubhouse/']){
    const e=env({consent:'granted',href});assert.equal(e.a.track('guestbook_post'),false);assert.equal(e.urls.length,0);
  }
});
test('browser testing mode persists and does not override consent when ended',()=>{
  const e=env({consent:'granted'});e.a.visit({returning:false,member:false});
  e.a.setTesting(true);assert.equal(e.mem.get(TEST_KEY),'on');assert.equal(e.mem.has(CLIENT_KEY),false);
  const a=createAnalytics({win:e.win,storage:e.storage,send:url=>e.urls.push(url)});
  assert.equal(a.testing(),true);assert.equal(a.track('guestbook_post'),false);assert.equal(e.urls.length,1);
  a.setTesting(false);assert.equal(a.track('guestbook_post'),true);
  a.set('denied');a.setTesting(true);a.setTesting(false);assert.equal(a.track('guestbook_post'),false);
});
