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
  assert.equal(JSON.parse(s.m.get(GUEST_KEY)).cleared, true, 'moved, not copied: the guest slot is left cleared');
  assert.equal(p.setOwner(null), null);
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

/* ---- release checks for #583 ---- */
const rec = (s, k) => JSON.parse(s.m.get(k));
const v1 = (name, room) => JSON.stringify({ ...freshState(0), name, room });

test('release: an old v1 save never overwrites newer progress, even if an old tab writes it again later', () => {
  const s = mem({ [LEGACY_KEY]: v1('first', 'lobby') });
  const p = createProgress({ storage: s });          // migrated into the guest slot
  p.setOwner(null); p.save(st('first', { room: 'roof' }));
  s.m.set(LEGACY_KEY, v1('stale-old-tab', 'porch'));  // a tab still running the old release saves
  const q = createProgress({ storage: s });
  assert.equal(q.setOwner(null).room, 'roof', 'newer progress kept');
  assert.equal(s.m.has(LEGACY_KEY), false);
  assert.equal(JSON.parse(s.m.get(LEGACY_BACKUP_KEY)).name, 'first', 'the original backup is not replaced');
});

test('release: an old v1 save never brings back an adventure that was reset', () => {
  const s = mem();
  const p = createProgress({ storage: s });
  p.setOwner(null); p.save(st('sam')); p.clear();
  s.m.set(LEGACY_KEY, v1('ghost', 'porch'));
  const q = createProgress({ storage: s });
  assert.equal(q.setOwner(null), null);
});

test('release: signing into an account that has an adventure keeps the guest progress intact', () => {
  const s = mem();
  const p = createProgress({ storage: s });
  p.setOwner(A); p.save(st('ada', { room: 'roof', score: 40 }));
  p.setOwner(null); p.save(st('guest', { room: 'porch', score: 7, pts: { lanyard: 1 } }));
  const before = s.m.get(GUEST_KEY);
  assert.equal(p.claimGuest(A), false);
  assert.equal(s.m.get(GUEST_KEY), before, 'guest record untouched, byte for byte');
  assert.equal(p.setOwner(A).room, 'roof');
  assert.deepEqual(p.setOwner(null).pts, { lanyard: 1 });
});

test('release: moving the guest adventure into a reset account stays newer than that account\'s old tabs', () => {
  const s = mem();
  const stale = createProgress({ storage: s });
  stale.setOwner(A); for (let i = 0; i < 5; i++) stale.save(st('old-ada', { moves: i })); // rev 5, then left open
  const p = createProgress({ storage: s });
  p.setOwner(A); p.clear();                            // New game: rev 6 marker
  p.setOwner(null); p.save(st('guest', { room: 'lobby' }));
  assert.equal(p.claimGuest(A), true);
  assert.ok(rec(s, slotKey(A)).rev > 6);
  const r = stale.save(st('old-ada', { moves: 99 }));
  assert.equal(r.ok, false, 'the stale tab cannot overwrite');
  assert.equal(r.newer.name, 'guest');
  assert.equal(p.setOwner(A).name, 'guest');
});

test('release: stale tabs cannot overwrite newer progress', () => {
  const s = mem();
  const a = createProgress({ storage: s }); const b = createProgress({ storage: s });
  a.setOwner(null); a.save(st('sam', { room: 'porch' }));
  b.setOwner(null); b.save(st('sam', { room: 'roof' }));
  b.save(st('sam', { room: 'roof', score: 9 }));
  const r = a.save(st('sam', { room: 'porch', score: 1 }));
  assert.equal(r.ok, false); assert.equal(r.newer.room, 'roof');
  assert.equal(rec(s, GUEST_KEY).state.score, 9);
  assert.equal(a.save(st('sam', { room: 'roof', score: 10 })).ok, true, 'after catching up it saves normally');
});

test('release: stale tabs cannot resurrect an adventure that was reset', () => {
  const s = mem();
  const a = createProgress({ storage: s }); const b = createProgress({ storage: s });
  a.setOwner(null); for (let i = 0; i < 4; i++) a.save(st('sam', { moves: i }));
  b.setOwner(null); b.clear();                         // New game in tab B
  b.save(freshState(0));                               // B's name prompt is saved
  const r = a.save(st('sam', { moves: 50 }));          // tab A was asleep
  assert.equal(r.ok, false);
  assert.equal(r.newer.name, undefined, 'tab A is handed the new game, not its old one');
  assert.equal(b.load(), null);
  // Through the real game: A adopts the reset rather than reviving.
  const s2 = mem(); const pa = createProgress({ storage: s2 }); const pb = createProgress({ storage: s2 });
  pa.setOwner(null); pb.setOwner(null);
  const lines = [];
  const g = createGame({ io: { print: (t) => lines.push(t) }, store: { load: () => pa.load(), save: (x) => pa.save(x), clear: () => pa.clear() }, real: real(), now: () => 0, random: () => 0.5, clockHour: () => 10 });
  g.boot(); ['sam', 'skip', 'n'].forEach((c) => g.run(c));
  assert.equal(pa.load().name, 'sam');
  pb.load(); pb.clear();
  g.run('n');
  assert.equal(pa.load(), null, 'the reset stays reset');
  assert.ok(!g.state.name, 'the stale tab shows the new game');
});

test('release: newer() lets a tab that comes back into view catch up before its next move', () => {
  const s = mem();
  const a = createProgress({ storage: s }); const b = createProgress({ storage: s });
  a.setOwner(null); a.save(st('sam', { room: 'porch' }));
  assert.equal(a.newer(), null);
  b.setOwner(null); b.save(st('sam', { room: 'roof' }));
  assert.equal(a.newer().state.room, 'roof');
  assert.equal(a.newer(), null);
  b.clear();
  assert.deepEqual(a.newer(), { state: null });
});

test('release: accounts stay isolated through claims, resets and switches', () => {
  const s = mem();
  const p = createProgress({ storage: s });
  p.setOwner(A); p.save(st('ada', { room: 'roof' }));
  p.setOwner(B); assert.equal(p.load(), null, 'Ben sees nothing of Ada');
  p.setOwner(null); p.save(st('guest'));
  assert.equal(p.claimGuest(B), true);
  assert.equal(p.setOwner(B).name, 'guest');
  p.clear();
  assert.equal(p.setOwner(A).room, 'roof', 'Ben\'s reset leaves Ada alone');
  assert.equal(p.claimGuest('not-a-uuid'), false);
  const keys = [...s.m.keys()].filter((k) => k.startsWith('ch:clubhouse'));
  assert.deepEqual(keys.sort(), [GUEST_KEY, slotKey(A), slotKey(B)].sort());
});

test('unchanged saves and empty lifecycle flushes never advance a revision or rewrite a reset', () => {
  const s = mem();
  let now = 0;
  const a = createProgress({ storage: s, now: () => ++now });
  a.setOwner(null);
  assert.deepEqual(a.save(freshState(0)), { ok: true });
  assert.equal(s.getItem(GUEST_KEY), null, 'an untouched name prompt has no save');
  const state = st('sam', { flags: { a: 1, b: 2 } });
  a.save(state);
  const before = s.getItem(GUEST_KEY);
  a.save({ ...state, flags: { b: 2, a: 1 } });
  assert.equal(s.getItem(GUEST_KEY), before, 'identical content is unchanged byte for byte');
  a.clear();
  const reset = s.getItem(GUEST_KEY);
  a.save(freshState(10)); a.save(freshState(20));
  assert.equal(s.getItem(GUEST_KEY), reset, 'the cleared marker is preserved');
});

test('revision-only writes from an older tab are acknowledged without a notification or rejected move', () => {
  const s = mem();
  const a = createProgress({ storage: s });
  a.setOwner(null); a.save(st('sam'));
  const handlers = [];
  const win = { addEventListener: (_t, f) => handlers.push(f), removeEventListener() {} };
  const seen = [];
  a.watch(win, state => seen.push(state));
  const bump = () => {
    const r = rec(s, GUEST_KEY);
    s.setItem(GUEST_KEY, JSON.stringify({ ...r, rev: r.rev + 1, savedAt: r.savedAt + 1 }));
  };
  bump(); handlers[0]({ key: GUEST_KEY, storageArea: s });
  assert.deepEqual(seen, []);
  bump(); assert.equal(a.newer(), null, 'focus catch-up is also quiet');
  bump(); assert.deepEqual(a.save(st('sam', { room: 'lobby' })), { ok: true });
  assert.equal(rec(s, GUEST_KEY).state.room, 'lobby');
  const b = createProgress({ storage: s }); b.setOwner(null);
  b.save(st('sam', { room: 'roof' }));
  handlers[0]({ key: GUEST_KEY, storageArea: s });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].room, 'roof');
  bump(); handlers[0]({ key: GUEST_KEY, storageArea: s });
  assert.equal(seen.length, 1, 'same latest adventure is not announced twice');
  b.clear(); handlers[0]({ key: GUEST_KEY, storageArea: s });
  assert.deepEqual(seen.map(state => state && state.room), ['roof', null]);
});

test('two running adventures keep idle atmosphere and lifecycle saves quiet but synchronize real moves and resets', () => {
  const s = mem();
  const a = createProgress({ storage: s }), b = createProgress({ storage: s });
  const game = (p, random) => createGame({
    io: { print() {} }, store: { load: () => p.load(), save: x => p.save(x), clear: () => p.clear() },
    real: real(), now: () => 200000, clockHour: () => 10, random,
  });
  const one = game(a, () => 0.99);
  one.run('sam'); one.run('skip'); one.run('n');
  let ix = 0;
  const two = game(b, () => [0.9, 0.1, 0.1, 0.1, 0.3, 0.99][ix++ % 6]);
  two.boot();
  const start = s.getItem(GUEST_KEY);
  const local = JSON.stringify(two.state);
  for (let i = 0; i < 20; i++) {
    one.ambient(); two.ambient();
    one.flush(); two.flush();
    assert.equal(a.newer(), null);
    assert.equal(b.newer(), null);
  }
  assert.equal(JSON.stringify(two.state), local, 'idle ambience does not alter game state');
  assert.equal(s.getItem(GUEST_KEY), start, 'no background save churn');
  one.run('w');
  const update = b.newer();
  assert.equal(update.state.room, 'lounge');
  two.load(update.state, 'Caught up.');
  two.run('look'); two.flush();
  assert.equal(a.newer(), null, 'adopting and looking around do not echo a save');
  two.meta('new game'); two.run('yes');
  assert.deepEqual(a.newer(), { state: null });
  one.load(null, 'A new game was started in another tab.');
  const reset = s.getItem(GUEST_KEY);
  one.flush(); two.flush();
  assert.equal(s.getItem(GUEST_KEY), reset);
  assert.equal(one.mode, 'name');
  assert.equal(two.mode, 'name');
});
