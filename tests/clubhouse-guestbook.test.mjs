// The Guestbook (clubhouse/guestbook.js): commands, entry rules and the exact BBS calls.
// Run: node --test tests/clubhouse-guestbook.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, checkEntry, shapeEntry, merge, compare, before, after, from, createGuestbookData, MAX_LENGTH, COOLDOWN_MS } from '../clubhouse/guestbook.js';
// The same module instance guestbook.js uses (imports carry the release version; see clubhouse-versioning.test.mjs).
const V = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8').match(/app\.js\?v=([0-9a-z]+)/)[1];
const { Stale } = await import(`../clubhouse/workshop.js?v=${V}`);

const UID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function fakeClient({ session = true, profile = { name: 'Ada Test', is_disabled: false }, tables = {}, insert = null, delay = 0 } = {}) {
  const calls = [];
  return {
    calls,
    auth: { getSession: async () => ({ data: { session: session ? { user: { id: UID } } : null } }) },
    from(table) {
      const call = { table, ops: [] }; calls.push(call);
      const result = () => {
        const ins = call.ops.find((o) => o[0] === 'insert');
        if (ins) { if (insert) return insert(ins[1]); return { data: { id: 900, user_id: UID, ...ins[1], created_at: '2026-12-15T19:00:00Z' }, error: null }; }
        if (call.ops.some((o) => o[0] === 'maybeSingle')) return { data: profile, error: null };
        const t = tables[table]; return typeof t === 'function' ? t(call) : t || { data: [], error: null };
      };
      const chain = new Proxy({}, { get(_, k) {
        if (k === 'then') return (res, rej) => new Promise((ok) => setTimeout(ok, delay)).then(() => { const r = result(); return r instanceof Error ? Promise.reject(r) : r; }).then(res, rej);
        return (...a) => { call.ops.push([k, ...a]); return chain; };
      } });
      return chain;
    },
  };
}
const OWNER = { userId: UID, name: 'Ada Test' };
const writes = (c) => c.calls.filter((x) => x.ops.some((o) => ['insert', 'update', 'delete', 'upsert'].includes(o[0])));

test('commands: guestbook, signing, the old pages; the account\'s SIGN IN is never ours', () => {
  assert.deepEqual(parse('guestbook'), { cmd: 'open' });
  assert.deepEqual(parse('read guestbook'), { cmd: 'open' });
  assert.deepEqual(parse('examine guestbook'), { cmd: 'open' });
  assert.deepEqual(parse('sign guestbook'), { cmd: 'compose' });
  assert.deepEqual(parse('sign guestbook hello all', 'SIGN GUESTBOOK Hello all'), { cmd: 'post', text: 'Hello all' });
  assert.deepEqual(parse('sign hello', 'sign Hello'), { cmd: 'post', text: 'Hello' });
  assert.deepEqual(parse('write in guestbook hi', 'write in the guestbook: Hi'), { cmd: 'post', text: 'Hi' });
  for (const t of ['sign in', 'sign out', 'signin', 'sign up', 'sign in with github']) assert.equal(parse(t), null, t);
  assert.deepEqual(parse('old pages'), { cmd: 'old' });
  assert.deepEqual(parse('doodle hi', 'doodle Hi'), { cmd: 'doodle', text: 'Hi' });
  assert.deepEqual(parse('post it'), { cmd: 'confirm' });
  assert.deepEqual(parse('yes', 'yes', { pending: true }), { cmd: 'confirm' });
  assert.equal(parse('yes'), null, 'YES belongs to the game unless a post waits');
  assert.equal(parse('say hello'), null, 'room talk stays room talk');
});

test('entries: the BBS limits, cleaned, legacy names marked unverified', () => {
  assert.equal(checkEntry('   ').why, 'empty');
  assert.equal(checkEntry('x'.repeat(MAX_LENGTH + 3)).over, 3);
  assert.equal(checkEntry(' hi\u0007 there ').text, 'hi there');
  assert.equal(checkEntry('x'.repeat(MAX_LENGTH)).ok, true);
  const legacy = shapeEntry({ id: '7', user_id: null, username: 'SwiftHacker12', text: 'hello', created_at: '2025-11-14T00:00:00Z' }, UID);
  assert.deepEqual([legacy.verified, legacy.mine, legacy.id], [false, false, 7]);
  const mine = shapeEntry({ id: 8, user_id: UID, username: 'Ada Test', text: 'hi', created_at: '2026-01-01T00:00:00Z' }, UID);
  assert.deepEqual([mine.verified, mine.mine], [true, true]);
  assert.equal(shapeEntry({ id: 'x', text: 'a' }), null);
  assert.equal(shapeEntry({ id: 9, username: '', text: 'a' }).name, 'Guest');
  assert.deepEqual(merge([mine], [legacy, mine]).map((e) => e.id), [7, 8]);
});

test('reading: members only, the general board only, newest page first', async () => {
  assert.equal(await createGuestbookData({ getClient: async () => fakeClient({ session: false }) }).latest(), null, 'visitors: nothing is read');
  for (const profile of [null, { name: 'Off', is_disabled: true }]) {
    const c = fakeClient({ profile });
    assert.equal(await createGuestbookData({ getClient: async () => c }).latest(), null);
    assert.equal(c.calls.filter((x) => x.table === 'bbs_messages').length, 0, 'no active profile: the board is not even queried');
  }
  const c = fakeClient({ tables: { bbs_messages: { data: [{ id: 2, user_id: UID, username: 'Ada Test', text: 'b', created_at: '2026-01-02T00:00:00Z' }, { id: 1, user_id: null, username: 'G', text: 'a', created_at: '2026-01-01T00:00:00Z' }], error: null } } });
  const p = await createGuestbookData({ getClient: async () => c }).latest();
  assert.deepEqual(p.entries.map((e) => e.id), [1, 2], 'oldest first on the page');
  const q = c.calls.find((x) => x.table === 'bbs_messages');
  assert.deepEqual(q.ops.find((o) => o[0] === 'is'), ['is', 'channel_id', null], 'never project or direct-message channels');
  assert.deepEqual(q.ops.filter((o) => o[0] === 'order'), [['order', 'created_at', { ascending: false }], ['order', 'id', { ascending: false }]], 'a total order: time, then id');
  assert.deepEqual(writes(c), [], 'reading writes nothing');
});

test('a read failure is an error, not an empty book', async () => {
  const c = fakeClient({ tables: { bbs_messages: { data: null, error: { code: '42501', message: 'denied' } } } });
  await assert.rejects(createGuestbookData({ getClient: async () => c }).latest(), (e) => e.code === '42501');
});

test('signing: exactly the BBS page\'s insert, as the account that was asked', async () => {
  const c = fakeClient();
  const r = await createGuestbookData({ getClient: async () => c }).post('  Hello, Clubhouse!  ', OWNER);
  assert.equal(r.ok, true);
  const ins = c.calls.find((x) => x.ops.some((o) => o[0] === 'insert')).ops.find((o) => o[0] === 'insert')[1];
  assert.deepEqual(ins, { user_id: UID, username: 'Ada Test', text: 'Hello, Clubhouse!' }, 'no channel (general board), your id, your active name');
  for (const owner of [{ userId: 'someone-else', name: 'Ada Test' }, { userId: UID, name: 'Old Name' }, null]) {
    const c2 = fakeClient();
    assert.equal((await createGuestbookData({ getClient: async () => c2 }).post('hi', owner)).why, 'account');
    assert.deepEqual(writes(c2), []);
  }
  const v = fakeClient({ session: false });
  assert.equal((await createGuestbookData({ getClient: async () => v }).post('hi', OWNER)).why, 'signin');
  assert.equal((await createGuestbookData({ getClient: async () => fakeClient() }).post('x'.repeat(MAX_LENGTH + 1), OWNER)).why, 'long');
});

test('signing: no doubles, a cooldown, one at a time', async () => {
  let c = fakeClient({ tables: { bbs_messages: { data: [{ id: 5, user_id: UID, username: 'Ada Test', text: 'hi', created_at: '2026-12-15T19:00:00Z' }], error: null } } });
  let r = await createGuestbookData({ getClient: async () => c }).post('hi', OWNER);
  assert.equal(r.why, 'duplicate'); assert.deepEqual(writes(c), []);
  let t = 1_000_000;
  c = fakeClient();
  const d = createGuestbookData({ getClient: async () => c, now: () => t });
  assert.equal((await d.post('one', OWNER)).ok, true);
  t += COOLDOWN_MS - 1;
  assert.equal((await d.post('two', OWNER)).why, 'slow_down');
  t += 2;
  assert.equal((await d.post('two', OWNER)).ok, true);
  c = fakeClient({ delay: 20 });
  const e = createGuestbookData({ getClient: async () => c, now: () => (t += COOLDOWN_MS) });
  const [a, b] = await Promise.all([e.post('three', OWNER), e.post('four', OWNER)]);
  assert.deepEqual([a.ok, b.why], [true, 'busy']);
});

test('signing: a lost answer is checked before anything is claimed', async () => {
  const lost = () => ({ data: null, error: { message: 'Failed to fetch' } });
  let landed = false;
  let c = fakeClient({ insert: () => { landed = true; return lost(); }, tables: { bbs_messages: () => ({ data: landed ? [{ id: 9, user_id: UID, username: 'Ada Test', text: 'hi', created_at: '2026-12-15T19:00:00Z' }] : [], error: null }) } });
  let r = await createGuestbookData({ getClient: async () => c }).post('hi', OWNER);
  assert.deepEqual([r.ok, r.reconciled, r.entry.id], [true, true, 9]);
  c = fakeClient({ insert: lost });
  assert.equal((await createGuestbookData({ getClient: async () => c }).post('hi', OWNER)).why, 'unknown', 'not found yet is not "not sent": it may still land');
  c = fakeClient({ insert: lost, tables: { bbs_messages: (call) => (call.ops.some((o) => o[0] === 'gte') && landed === 'never' ? null : { data: null, error: { message: 'Failed to fetch' } }) } });
  r = await createGuestbookData({ getClient: async () => c }).post('hi', OWNER);
  assert.equal(r.why, 'unreachable', 'the pre-check could not run, so nothing was sent');
  c = fakeClient({ insert: () => ({ data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }) });
  r = await createGuestbookData({ getClient: async () => c }).post('hi', OWNER);
  assert.deepEqual([r.ok, r.why], [false, 'refused']);
});

test('an account switch mid-request drops the result', async () => {
  const c = fakeClient({ delay: 30, tables: { bbs_messages: { data: [], error: null } } });
  const d = createGuestbookData({ getClient: async () => c });
  const p = d.latest(); d.reset();
  await assert.rejects(p, (error) => error?.name === 'Stale');
});

test('the page draws text only, never deletes, and labels kept vs passing', () => {
  const view = readFileSync(new URL('../clubhouse/guestbook-view.js', import.meta.url), 'utf8');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(view));
  assert.ok(!/\.delete\(|\.update\(|\.rpc\(|\.channel\(/.test(view));
  assert.match(view, /Kept for the community/);
  assert.match(view, /use SAY instead: it disappears after 10 minutes/);
  assert.match(view, /early entry, name not verified/);
});

test('pagination: a deterministic (time, id) cursor, exact to the microsecond', () => {
  const e = shapeEntry({ id: 41, user_id: null, username: 'x', text: 'y', created_at: '2026-12-15T19:00:00.123456+00:00' });
  assert.equal(e.ts, '2026-12-15T19:00:00.123456+00:00', 'the database\'s own timestamp, not a rounded JS date');
  assert.equal(before(e), 'created_at.lt."2026-12-15T19:00:00.123456+00:00",and(created_at.eq."2026-12-15T19:00:00.123456+00:00",id.lt.41)');
  assert.equal(after(e), 'created_at.gt."2026-12-15T19:00:00.123456+00:00",and(created_at.eq."2026-12-15T19:00:00.123456+00:00",id.gt.41)');
  assert.equal(from(e), 'created_at.gt."2026-12-15T19:00:00.123456+00:00",and(created_at.eq."2026-12-15T19:00:00.123456+00:00",id.gte.41)');
  const same = [42, 40, 41].map((id) => shapeEntry({ id, user_id: null, username: 'x', text: 't', created_at: '2026-12-15T19:00:00.5+00:00' }));
  assert.deepEqual(same.sort(compare).map((x) => x.id), [40, 41, 42], 'same timestamp: ordered by id');
});

/** A fake that applies the cursor filters the way PostgREST does, over many same-time rows. */
function cursorClient(rows, opts = {}) {
  return fakeClient({ ...opts, tables: { bbs_messages: (call) => {
    let r = rows.slice();
    const orq = call.ops.find((o) => o[0] === 'or');
    if (orq) {
      const m = orq[1].match(/^created_at\.(lt|gt)\."([^"]+)",and\(created_at\.eq\."[^"]+",id\.(lt|gt|gte)\.(\d+)\)$/);
      const [, op, ts, iop, id] = m;
      r = r.filter((x) => (op === 'lt' ? x.created_at < ts : x.created_at > ts) || (x.created_at === ts && (iop === 'lt' ? x.id < +id : iop === 'gt' ? x.id > +id : x.id >= +id)));
    }
    const ords = call.ops.filter((o) => o[0] === 'order');
    const dir = ords.length && ords[0][2].ascending === false ? -1 : 1;
    r.sort((a, b) => dir * ((a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0) || a.id - b.id));
    const lim = call.ops.find((o) => o[0] === 'limit');
    return { data: lim ? r.slice(0, lim[1]) : r, error: null };
  } } });
}

test('pagination: earlier pages never skip or repeat entries that share a timestamp', async () => {
  // 120 entries, 60 of them at one instant, straddling page boundaries.
  const rows = Array.from({ length: 120 }, (_, i) => ({ id: i + 1, user_id: null, username: 'g', text: 't' + (i + 1), created_at: i < 30 ? `2026-01-01T00:00:${String(i).padStart(2, '0')}+00:00` : i < 90 ? '2026-06-01T00:00:00.000001+00:00' : `2026-12-01T00:00:${String(i - 90).padStart(2, '0')}+00:00` }));
  const d = createGuestbookData({ getClient: async () => cursorClient(rows) });
  let p = await d.latest(); let seen = p.entries;
  while (p.more) { p = await d.older(seen[0]); seen = merge(seen, p.entries); }
  assert.equal(seen.length, 120);
  assert.deepEqual(seen.map((e) => e.id), rows.map((r) => r.id), 'every entry once, in order');
});

test('refresh reads the loaded span again: new entries in, moderator-removed entries out', async () => {
  const rows = Array.from({ length: 70 }, (_, i) => ({ id: i + 1, user_id: null, username: 'g', text: 't', created_at: '2026-06-01T00:00:00+00:00' }));
  const d = createGuestbookData({ getClient: async () => cursorClient(rows) });
  const first = await d.latest();
  assert.equal(first.entries.length, 50);
  rows.splice(rows.findIndex((r) => r.id === 60), 1); // a moderator removes one that was on screen
  rows.push({ id: 71, user_id: null, username: 'g', text: 'new', created_at: '2026-06-01T00:00:00+00:00' }, { id: 72, user_id: null, username: 'g', text: 'newer', created_at: '2026-07-01T00:00:00+00:00' });
  const r = await d.span(first.entries[0]);
  assert.equal(r.complete, true);
  const ids = r.entries.map((e) => e.id);
  assert.ok(!ids.includes(60), 'the removed entry is gone');
  assert.ok(ids.includes(71) && ids.includes(72), 'new entries, including one at the same timestamp, are in');
  assert.equal(ids[0], first.entries[0].id, 'starts at the oldest loaded entry (inclusive)');
});

test('refresh after membership is revoked: nothing is read', async () => {
  const c = cursorClient([{ id: 1, user_id: null, username: 'g', text: 't', created_at: '2026-06-01T00:00:00+00:00' }]);
  const d = createGuestbookData({ getClient: async () => c });
  const first = await d.latest();
  const revoked = cursorClient([], { profile: { name: 'Ada Test', is_disabled: true } });
  const d2 = createGuestbookData({ getClient: async () => revoked });
  assert.equal(await d2.span(first.entries[0]), null);
  assert.equal(revoked.calls.filter((x) => x.table === 'bbs_messages').length, 0);
});

test('posting across an account switch: the result is dropped, never shown to the new account', async () => {
  const c = fakeClient({ delay: 30 });
  const d = createGuestbookData({ getClient: async () => c });
  const p = d.post('in flight', OWNER);
  await new Promise((r) => setTimeout(r, 5));
  d.reset();
  await assert.rejects(p, (error) => error?.name === 'Stale');
});
