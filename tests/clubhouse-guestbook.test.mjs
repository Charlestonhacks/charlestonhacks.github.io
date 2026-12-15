// The Guestbook (clubhouse/guestbook.js): commands, entry rules and the exact BBS calls.
// Run: node --test tests/clubhouse-guestbook.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, checkEntry, shapeEntry, merge, createGuestbookData, MAX_LENGTH, COOLDOWN_MS } from '../clubhouse/guestbook.js';
import { Stale } from '../clubhouse/workshop.js';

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
  assert.deepEqual(q.ops.find((o) => o[0] === 'order'), ['order', 'created_at', { ascending: false }]);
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
  assert.equal((await createGuestbookData({ getClient: async () => c }).post('hi', OWNER)).why, 'not_sent');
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
  await assert.rejects(p, Stale);
});

test('the page draws text only, never deletes, and labels kept vs passing', () => {
  const view = readFileSync(new URL('../clubhouse/guestbook-view.js', import.meta.url), 'utf8');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(view));
  assert.ok(!/\.delete\(|\.update\(|\.rpc\(|\.channel\(/.test(view));
  assert.match(view, /Kept for the community/);
  assert.match(view, /use SAY instead: it disappears after 10 minutes/);
  assert.match(view, /early entry, name not verified/);
});
