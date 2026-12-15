// Run from the repo root: node --test tests/clubhouse-progress.test.mjs
// Saved adventures: slots per person, migration, cross-tab safety, new game.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProgress, storedUserId, slotKey, GUEST_KEY, LEGACY_KEY, LEGACY_BACKUP_KEY, MEMBER_PREFIX } from '../clubhouse/progress.js';
import { createGame, freshState, TREASURES } from '../clubhouse/engine.js';

const A = '0b8f1c2e-1111-4a4a-8a8a-aaaaaaaaaaaa';
const B = '0b8f1c2e-2222-4b4b-8b8b-bbbbbbbbbbbb';
function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const st = (name, extra = {}) => ({ ...freshState(0), name, ...extra });
const real = (identity = { state: 'visitor', name: '' }) => ({ identity: () => identity, events: () => ({ status: 'unavailable', featured: null, others: [] }), needs: () => ({ status: 'unavailable', items: [] }) });

test('slots: guests and each account are kept apart', () => {
  const s = mem();
  const p = createProgress({ storage: s });
  assert.equal(p.available, true);
  assert.equal(p.setOwner(null), null);
  p.save(st('guest-sam'));
  p.setOwner(A); p.save(st('ada'));
  p.setOwner(B); p.save(st('ben'));
  assert.equal(p.setOwner(A).name, 'ada');
  assert.equal(p.setOwner(B).name, 'ben');
  assert.equal(p.setOwner(null).name, 'guest-sam');
  assert.equal(slotKey(A), MEMBER_PREFIX + A);
  assert.equal(slotKey('not-a-uuid'), GUEST_KEY, 'anything odd falls back to the guest slot');
});

test('signing in keeps the adventure you were playing when the account has none', () => {
  const s = mem();
  const p = createProgress({ storage: s });
  p.setOwner(null); p.save(st('sam', { room: 'lobby', pts: { lanyard: 1 } }));
  assert.equal(p.claimGuest(A), true);
  assert.equal(s.m.has(GUEST_KEY), false, 'moved, not copied');
  const mine = p.setOwner(A);
  assert.equal(mine.room, 'lobby');
  assert.deepEqual(mine.pts, { lanyard: 1 });
});

test('an account that already has an adventure keeps it; the guest one stays for signed-out play', () => {
  const s = mem();
  const p = createProgress({ storage: s });
  p.setOwner(A); p.save(st('ada', { room: 'roof' }));
  p.setOwner(null); p.save(st('visitor', { room: 'porch' }));
  assert.equal(p.claimGuest(A), false);
  assert.equal(p.setOwner(A).room, 'roof');
  assert.equal(p.setOwner(null).name, 'visitor');
  assert.equal(p.claimGuest(B), true, 'a different account with nothing saved takes the guest adventure');
});

test('one member never reaches another member\'s adventure', () => {
  const s = mem();
  const p = createProgress({ storage: s });
  p.setOwner(A); p.save(st('ada', { room: 'roof', pts: { coil: 1 } }));
  assert.equal(p.setOwner(B), null, 'B starts fresh, not with A\'s adventure');
  assert.equal(p.claimGuest(B), false, 'nothing of A\'s can be claimed');
  p.save(st('ben'));
  assert.equal(p.setOwner(A).name, 'ada');
});

test('the pre-release save is recovered into the guest slot and backed up', () => {
  const legacy = JSON.stringify(st('old-sam', { room: 'workshop', moves: 42 }));
  const s = mem({ [LEGACY_KEY]: legacy });
  const p = createProgress({ storage: s });
  assert.equal(s.m.has(LEGACY_KEY), false);
  assert.equal(s.m.get(LEGACY_BACKUP_KEY), legacy);
  const g = p.setOwner(null);
  assert.equal(g.room, 'workshop');
  assert.equal(g.moves, 42);
  // Run again: nothing happens twice.
  createProgress({ storage: s });
  assert.equal(createProgress({ storage: s }).setOwner(null).moves, 42);
  // An unreadable legacy save is backed up and ignored.
  const s2 = mem({ [LEGACY_KEY]: '{broken' });
  assert.equal(createProgress({ storage: s2 }).setOwner(null), null);
  assert.equal(s2.m.get(LEGACY_BACKUP_KEY), '{broken');
});

test('a save never overwrites a newer one from another tab', () => {
  const s = mem();
  const tab1 = createProgress({ storage: s }); tab1.setOwner(null);
  const tab2 = createProgress({ storage: s }); tab2.setOwner(null);
  assert.deepEqual(tab1.save(st('sam', { moves: 1 })), { ok: true });
  tab2.load();
  assert.deepEqual(tab2.save(st('sam', { moves: 5 })), { ok: true });
  const r = tab1.save(st('sam', { moves: 2 }));
  assert.equal(r.ok, false);
  assert.equal(r.newer.moves, 5, 'tab 1 is handed the newer adventure');
  assert.equal(tab1.load().moves, 5, 'and the newer one stays saved');
  assert.deepEqual(tab1.save(st('sam', { moves: 6 })), { ok: true }, 'after catching up, saving works again');
});

test('other tabs are told when the adventure changes, but not about other slots', () => {
  const s = mem();
  const handlers = [];
  const win = { addEventListener: (_t, f) => handlers.push(f), removeEventListener() {} };
  const tab1 = createProgress({ storage: s }); tab1.setOwner(A);
  const seen = [];
  tab1.watch(win, (x) => seen.push(x && x.moves));
  const tab2 = createProgress({ storage: s }); tab2.setOwner(A);
  tab2.save(st('ada', { moves: 9 }));
  handlers.forEach((f) => f({ key: slotKey(A), storageArea: s }));
  handlers.forEach((f) => f({ key: GUEST_KEY, storageArea: s }));
  tab2.clear();
  handlers.forEach((f) => f({ key: slotKey(A), storageArea: s }));
  assert.deepEqual(seen, [9, null]);
});

test('blocked storage is detected instead of failing silently', () => {
  const broken = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem() {} };
  const p = createProgress({ storage: broken });
  assert.equal(p.available, false);
  assert.deepEqual(p.save(st('sam')), { ok: false, failed: true });
});

test('storedUserId reads the session Supabase keeps, and nothing else', () => {
  assert.equal(storedUserId(mem({ 'supabase.auth.token': JSON.stringify({ access_token: 'x', user: { id: A } }) })), A);
  assert.equal(storedUserId(mem({ 'supabase.auth.token': '{"user":{"id":"nope"}}' })), null);
  assert.equal(storedUserId(mem()), null);
  assert.equal(storedUserId(mem({ 'supabase.auth.token': 'garbage' })), null);
});

function play(store, identity) {
  const printed = [];
  const g = createGame({ io: { print: (i) => printed.push(i) }, store, real: real(identity), random: () => 0.99, now: () => 0, clockHour: () => 10 });
  return { g, printed, text: () => printed.map((i) => i.text || '').join('\n') };
}

test('room, score, inventory, treasures and puzzles survive a restart of the page', () => {
  const s = mem();
  const p = createProgress({ storage: s }); p.setOwner(null);
  const store = { load: () => p.load(), save: (x) => p.save(x), clear: () => p.clear() };
  const one = play(store);
  one.g.boot();
  for (const c of ['sam', 'skip', 'take doormat', 'n', 'sign guestbook hello', 'n', 'take duck']) one.g.run(c);
  const before = JSON.parse(JSON.stringify(one.g.state));
  // "Close the browser": a fresh page with a fresh progress object over the same storage.
  const p2 = createProgress({ storage: s }); p2.setOwner(null);
  const two = play({ load: () => p2.load(), save: (x) => p2.save(x), clear: () => p2.clear() });
  two.g.boot();
  const after = two.g.state;
  for (const k of ['room', 'moves', 'pts', 'loc', 'flags', 'guest', 'yarn', 'name', 'tags']) assert.deepEqual(after[k], before[k], k);
  assert.match(two.text(), /Welcome back, sam/);
  assert.ok(TREASURES.length > 0);
});

test('New game asks first, from any mode, and clears only this adventure', () => {
  const s = mem();
  const p = createProgress({ storage: s }); p.setOwner(A);
  p.save(st('ada', { room: 'roof' }));
  const other = createProgress({ storage: s }); other.setOwner(B); other.save(st('ben', { room: 'lobby' }));
  p.setOwner(A);
  const one = play({ load: () => p.load(), save: (x) => p.save(x), clear: () => p.clear() });
  one.g.boot();
  one.g.meta('new game');
  assert.match(one.text(), /Start a new game\? .*can't be undone/s);
  one.g.run('look');
  assert.match(one.text(), /Carry on, then\. Nothing was changed\./);
  assert.equal(one.g.state.room, 'roof');
  one.g.meta('new game'); one.g.run('yes');
  assert.equal(one.g.state.name, null);
  assert.equal(one.g.mode, 'name');
  assert.equal((p.setOwner(A) || {}).name || null, null, 'this account starts over');
  assert.equal(p.setOwner(B).name, 'ben', 'another account\'s adventure is untouched');
  // During onboarding too
  const two = play({ load: () => null, save: () => ({ ok: true }), clear() {} });
  two.g.boot(); two.g.run('sam');
  two.g.meta('new game');
  assert.match(two.text(), /Start a new game\?/);
  two.g.run('no');
  assert.equal(two.g.mode, 'tags', 'declining returns to where you were');
});

test('a damaged save never breaks the game', () => {
  const g = play({ load: () => ({ v: 1, name: 'x', room: 'mars', npc: 'nope', pts: [], mural: 3, moves: 'many' }), save: () => ({ ok: true }), clear() {} });
  g.g.boot();
  assert.equal(g.g.state.room, 'porch');
  assert.equal(g.g.state.moves, 0);
  g.g.run('look'); g.g.run('n');
  assert.equal(g.g.state.room, 'lobby');
});

test('load() swaps in another adventure (account switch or another tab)', () => {
  const g = play({ load: () => null, save: () => ({ ok: true }), clear() {} });
  g.g.boot(); g.g.run('sam'); g.g.run('skip');
  g.g.load(st('ada', { room: 'roof' }), 'Switched accounts.');
  assert.equal(g.g.state.room, 'roof');
  assert.match(g.text(), /Switched accounts\.[\s\S]*Welcome back, ada/);
  g.g.load(null, 'Signed out.');
  assert.equal(g.g.mode, 'name');
});
