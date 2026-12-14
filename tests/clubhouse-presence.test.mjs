// Run from the repo root: node --test tests/clubhouse-presence.test.mjs
// Presence controller on a fake clock with a fake server. No network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPresence, cleanView, cleanName, REFRESH_MS, IDLE_MS } from '../clubhouse/presence.js';

const SEC = 1000;
const MIN = 60 * SEC;

function clock() {
  let t = 0; let seq = 0; const timers = new Map();
  const flush = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
  return {
    now: () => t,
    setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + Math.max(0, ms), fn }); return id; },
    clearTimer: (id) => { timers.delete(id); },
    pending: () => timers.size,
    async advance(ms) {
      const end = t + ms;
      await flush();
      for (;;) {
        let next = null;
        for (const [id, x] of timers) if (x.at <= end && (!next || x.at < next[1].at || (x.at === next[1].at && id < next[0]))) next = [id, x];
        if (!next) break;
        timers.delete(next[0]); t = next[1].at; next[1].fn(); await flush();
      }
      t = end; await flush();
    },
  };
}

// A server that answers after `latency` ms of fake time.
function server(c, { latency = 120, reply } = {}) {
  const calls = [];
  let n = 0;
  const view = { room: 'lounge', people: ['Ada Test', 'Ben Test'], counts: { lounge: 2, roof: 1 } };
  const defaultReply = (fn, args) => {
    if (fn === 'clubhouse_presence_leave') return { data: null, error: null };
    const tag = 'a'.repeat(32);
    return args.p_known === tag ? { data: { ok: true, visible: true, tag, unchanged: true }, error: null }
      : { data: { ok: true, visible: true, tag, ...view }, error: null };
  };
  const rpc = (fn, args) => {
    calls.push({ fn, args: { ...args }, at: c.now() });
    const i = n++;
    return new Promise((resolve) => c.setTimer(() => resolve((reply || defaultReply)(fn, args, i)), latency));
  };
  return { rpc, calls, syncs: () => calls.filter((x) => x.fn === 'clubhouse_presence_sync'), leaves: () => calls.filter((x) => x.fn === 'clubhouse_presence_leave') };
}

let ids = 0;
function setup(opts = {}) {
  const c = clock();
  const srv = server(c, opts);
  const states = [];
  const p = createPresence({ rpc: srv.rpc, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, newSessionId: () => `s-${++ids}`, onChange: (x) => states.push(x) });
  return { c, srv, p, states };
}

test('off by default: nothing is sent without an explicit opt-in', async () => {
  const { c, srv, p } = setup();
  await c.advance(10 * MIN);
  p.setUser('user-a');
  await c.advance(10 * MIN);
  assert.equal(srv.calls.length, 0);
  assert.equal(p.state().status, 'off');
  const { p: q } = setup();
  assert.equal(q.optIn('lobby'), false, 'no opt-in while signed out');
});

test('opt-in syncs at once, then every 10 seconds, sending no name or identity', async () => {
  const { c, srv, p } = setup();
  p.setUser('user-a');
  p.optIn('lounge');
  await c.advance(1 * SEC);
  assert.equal(p.state().status, 'visible');
  assert.deepEqual(p.state().people.map((x) => x.name), ['Ada Test', 'Ben Test']);
  assert.equal(p.state().shown, 'lounge');
  assert.deepEqual(p.state().counts, { lounge: 2, roof: 1 });
  assert.equal(p.state().people[0].you, true);
  await c.advance(60 * SEC);
  const s = srv.syncs();
  assert.equal(s.length, 7);
  for (let i = 1; i < s.length; i += 1) assert.equal(s[i].at - s[i - 1].at, REFRESH_MS + 120, 'next sync 10 s after the previous response');
  for (const x of s) assert.deepEqual(Object.keys(x.args).sort(), ['p_known', 'p_room', 'p_session']);
  assert.equal(s[0].args.p_known, null);
  assert.equal(s[1].args.p_known, 'a'.repeat(32), 'later syncs send the tag');
  assert.equal(p.state().people.length, 2, 'unchanged responses keep the list');
});

test('one hour visible and active is about 350 requests, never overlapping', async () => {
  const { c, srv, p } = setup();
  p.setUser('user-a'); p.optIn('lobby');
  for (let m = 0; m < 60; m += 1) { await c.advance(MIN); p.activity(); }
  const n = srv.syncs().length;
  assert.ok(n >= 350 && n <= 360, `syncs ${n}`);
  assert.equal(p.stats().overlaps, 0);
});

test('a slow server never gets overlapping requests; a room change during a request runs once after it', async () => {
  const { c, srv, p } = setup({ latency: 25 * SEC });
  p.setUser('user-a'); p.optIn('lobby');
  await c.advance(5 * SEC);
  p.setRoom('roof'); p.setRoom('cellar'); p.setRoom('sandbox');
  await c.advance(2 * MIN);
  assert.equal(p.stats().overlaps, 0);
  const s = srv.syncs();
  assert.equal(s[0].args.p_room, 'lobby');
  assert.equal(s[1].args.p_room, 'sandbox', 'only the latest room is sent');
  assert.equal(s[1].at, 25 * SEC, 'follow-up starts when the first request finishes');
  for (let i = 1; i < s.length; i += 1) assert.ok(s[i].at - s[i - 1].at >= 25 * SEC);
});

test('background tabs stop polling and resume at once when shown', async () => {
  const { c, srv, p } = setup();
  p.setUser('user-a'); p.optIn('lobby');
  await c.advance(15 * SEC);
  const before = srv.syncs().length;
  p.setHidden(true);
  assert.equal(p.state().status, 'paused');
  await c.advance(4 * MIN);
  p.activity();
  assert.equal(srv.syncs().length, before, 'no requests while hidden');
  p.setHidden(false);
  await c.advance(1 * SEC);
  assert.equal(srv.syncs().length, before + 1);
  assert.equal(p.state().status, 'visible');
});

test('hiding during a request does not leave a poll running', async () => {
  const { c, srv, p } = setup({ latency: 3 * SEC });
  p.setUser('user-a'); p.optIn('lobby');
  await c.advance(1 * SEC);
  p.setHidden(true);
  await c.advance(4 * MIN);
  assert.equal(srv.syncs().length, 1);
  assert.equal(p.state().status, 'paused');
  assert.equal(c.pending() <= 1, true, 'only the idle timer remains');
});

test('offline stops polling; reconnecting syncs immediately', async () => {
  const { c, srv, p } = setup();
  p.setUser('user-a'); p.optIn('lobby');
  await c.advance(5 * SEC);
  p.setOnline(false);
  const before = srv.syncs().length;
  await c.advance(3 * MIN);
  assert.equal(srv.syncs().length, before);
  p.setOnline(true);
  await c.advance(1 * SEC);
  assert.equal(srv.syncs().length, before + 1);
  assert.equal(p.state().status, 'visible');
});

test('five minutes without interaction leaves and stops; activity resumes with a fresh session', async () => {
  const { c, srv, p } = setup();
  p.setUser('user-a'); p.optIn('lobby');
  const first = p.state().session;
  await c.advance(IDLE_MS + SEC);
  assert.equal(p.state().status, 'idle');
  assert.equal(srv.leaves().length, 1);
  assert.equal(srv.leaves()[0].args.p_session, first);
  const n = srv.syncs().length;
  assert.ok(n >= 29 && n <= 31, `about 30 syncs in 5 minutes, got ${n}`);
  await c.advance(30 * MIN);
  assert.equal(srv.syncs().length, n, 'no polling while idle');
  p.activity();
  await c.advance(1 * SEC);
  assert.equal(p.state().status, 'visible');
  assert.notEqual(p.state().session, first);
});

test('regular interaction keeps presence alive', async () => {
  const { c, p, srv } = setup();
  p.setUser('user-a'); p.optIn('lobby');
  for (let m = 0; m < 20; m += 1) { await c.advance(4 * MIN); p.activity(); }
  assert.equal(p.state().status, 'visible');
  assert.equal(srv.leaves().length, 0);
});

test('switching accounts leaves, turns consent off and rotates the session id', async () => {
  const { c, srv, p } = setup();
  p.setUser('user-a'); p.optIn('lobby');
  await c.advance(5 * SEC);
  const a = p.state().session;
  p.setUser('user-b');
  assert.equal(srv.leaves().at(-1).args.p_session, a);
  assert.equal(p.state().optedIn, false);
  assert.equal(p.state().people.length, 0, 'the previous account\'s view is cleared');
  const n = srv.syncs().length;
  await c.advance(5 * MIN);
  assert.equal(srv.syncs().length, n, 'the next account is not visible until it opts in');
  p.optIn('roof');
  await c.advance(1 * SEC);
  assert.notEqual(srv.syncs().at(-1).args.p_session, a);
});

test('a response for the previous account is dropped', async () => {
  const { c, p } = setup({ latency: 5 * SEC });
  p.setUser('user-a'); p.optIn('lobby');
  await c.advance(1 * SEC);
  p.setUser('user-b');
  await c.advance(10 * SEC);
  assert.equal(p.state().status, 'off');
  assert.equal(p.state().people.length, 0);
});

test('sign-out leaves first, then stops; opt-out leaves', async () => {
  const { c, srv, p } = setup();
  p.setUser('user-a'); p.optIn('lobby');
  await c.advance(5 * SEC);
  const out = p.beforeSignOut();
  assert.equal(srv.leaves().length, 1, 'leave is sent before the token is dropped');
  await c.advance(1 * SEC); await out;
  p.setUser(null);
  const n = srv.syncs().length;
  await c.advance(2 * MIN);
  assert.equal(srv.syncs().length, n);
  const t = setup();
  t.p.setUser('user-a'); t.p.optIn('lobby');
  await t.c.advance(5 * SEC);
  const opt = t.p.optOut();
  await t.c.advance(1 * SEC); await opt;
  assert.equal(t.srv.leaves().length, 1);
  assert.equal(t.p.state().status, 'off');
});

test('refusals stop polling: not a member, profile hidden or incomplete, too many tabs, full', async () => {
  for (const [reply, reason] of [
    [{ data: null, error: { code: '42501', message: 'An active CharlestonHacks member profile is required' } }, 'not_member'],
    [{ data: { ok: false, visible: false, reason: 'profile_hidden' }, error: null }, 'profile_hidden'],
    [{ data: { ok: false, visible: false, reason: 'profile_incomplete' }, error: null }, 'profile_incomplete'],
    [{ data: { ok: false, visible: false, reason: 'too_many_tabs' }, error: null }, 'too_many_tabs'],
    [{ data: { ok: false, visible: false, reason: 'clubhouse_full' }, error: null }, 'clubhouse_full'],
    [{ data: { ok: false, visible: false, reason: 'paused' }, error: null }, 'paused'],
  ]) {
    const { c, srv, p } = setup({ reply: () => reply });
    p.setUser('user-a'); p.optIn('lobby');
    await c.advance(10 * MIN);
    assert.equal(srv.syncs().length, 1, reason);
    assert.equal(p.state().status, 'refused');
    assert.equal(p.state().reason, reason);
  }
});

test('network failures back off to once a minute and recover', async () => {
  let fail = true;
  const { c, srv, p } = setup({ reply: (fn) => (fail && fn === 'clubhouse_presence_sync' ? { data: null, error: { message: 'Failed to fetch' } } : { data: { ok: true, visible: true, tag: 'b'.repeat(32), people: [] }, error: null }) });
  p.setUser('user-a'); p.optIn('lobby');
  for (let m = 0; m < 4; m += 1) { await c.advance(MIN); p.activity(); }
  const gaps = srv.syncs().slice(1).map((x, i) => x.at - srv.syncs()[i].at - 120);
  assert.deepEqual(gaps.slice(0, 5), [10 * SEC, 20 * SEC, 40 * SEC, 60 * SEC, 60 * SEC]);
  fail = false;
  await c.advance(70 * SEC);
  assert.equal(p.state().status, 'visible');
});

test('a refused session id is replaced, never retried as is', async () => {
  const { c, srv, p } = setup({ reply: (fn, args, i) => (i === 0 ? { data: null, error: { code: '22023', message: 'Invalid presence update' } } : { data: { ok: true, visible: true, tag: 'c'.repeat(32), people: [] }, error: null }) });
  p.setUser('user-a'); p.optIn('lobby');
  await c.advance(15 * SEC);
  const s = srv.syncs();
  assert.ok(s.length >= 2);
  assert.notEqual(s[0].args.p_session, s[1].args.p_session);
});

test('the server view is cleaned to plain, bounded data', () => {
  const out = cleanView({
    room: 'roof',
    people: ['  Ada  ', '<img src=x onerror=alert(1)>', '', 42, null, 'x'.repeat(200), ['Nested', 'roof']],
    counts: { roof: 3, lounge: 1, kitchen: 4, porch: -1, lobby: 1.5, cellar: '2', sandbox: 0, workshop: 999 },
  });
  assert.equal(out.room, 'roof');
  assert.deepEqual(out.people.map((p) => p.name), ['Ada', 'img src=x onerror=alert1', 'x'.repeat(60)]);
  assert.equal(out.people[0].you, true, 'the caller is first');
  assert.equal(out.people[1].you, false);
  assert.deepEqual(out.counts, { lounge: 1, roof: 3 });
  assert.deepEqual(cleanView({ room: 'kitchen', people: ['Ada'] }), { room: null, people: [], counts: {} }, 'no names without a valid room');
  assert.deepEqual(cleanView(null), { room: null, people: [], counts: {} });
});

test('a database without the presence functions turns the feature off quietly', async () => {
  const { c, srv, p } = setup({ reply: () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) });
  p.setUser('user-a');
  assert.equal(p.optIn('lobby'), true);
  await c.advance(10 * MIN);
  assert.equal(srv.syncs().length, 1);
  assert.equal(p.state().status, 'unavailable');
  assert.equal(p.optIn('lobby'), false, 'no further attempts');
});

test('a full Clubhouse leaves the visitor invisible and polling stops; trying again later works', async () => {
  let full = true;
  const { c, srv, p } = setup({ reply: (fn) => (fn === 'clubhouse_presence_leave' ? { data: null, error: null } : full ? { data: { ok: false, visible: false, reason: 'clubhouse_full' }, error: null } : { data: { ok: true, visible: true, tag: 'd'.repeat(32), room: 'lobby', people: ['Ada'], counts: { lobby: 1 } }, error: null }) });
  p.setUser('user-a'); p.optIn('lobby');
  await c.advance(3 * MIN);
  assert.equal(srv.syncs().length, 1);
  assert.equal(p.state().reason, 'clubhouse_full');
  assert.equal(p.state().people.length, 0);
  full = false;
  p.optIn('lobby');
  await c.advance(1 * SEC);
  assert.equal(p.state().status, 'visible');
});

test('names and counts are cleared when presence stops', async () => {
  const { c, p } = setup();
  p.setUser('user-a'); p.optIn('lounge');
  await c.advance(1 * SEC);
  assert.ok(p.state().people.length);
  const out = p.optOut(); await c.advance(1 * SEC); await out;
  assert.deepEqual([p.state().people, p.state().counts, p.state().shown], [[], {}, null]);
});

test('names lose game markup, brackets, control and direction characters and the fictional mark', () => {
  assert.equal(cleanName('[[Win|restart]] {box} ((x|bbs)) Bob◇'), 'Win|restart box x|bbs Bob');
  assert.equal(cleanName('‮evil​ name\u0007'), 'evil name');
  assert.equal(cleanName('  Ada   Lovelace '), 'Ada Lovelace');
  assert.equal(cleanName(42), '');
});
