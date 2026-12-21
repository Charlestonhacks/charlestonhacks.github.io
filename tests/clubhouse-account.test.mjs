// Run from the repo root: node --test tests/clubhouse-account.test.mjs
// Clubhouse sign-in round trip with a fake Supabase client and a fake window.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createAccount, CALLBACK_PATH, rememberGuestbookReturn, takeGuestbookReturn } from '../clubhouse/account.js';
import { createGame } from '../clubhouse/engine.js';

function fakeWin(href = 'https://charlestonhacks.com/clubhouse/') {
  const ls = new Map();
  const w = {
    location: { href, origin: new URL(href).origin, assigned: null, assign(u) { this.assigned = u; } },
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    history: { state: null, replaced: null, replaceState(_s, _t, u) { this.replaced = u; w.location.href = new URL(u, w.location.href).toString(); } },
  };
  return { w, ls };
}
function fakeClient({ startError = null, exchangeError = null, signOutError = null } = {}) {
  const calls = [];
  return {
    calls,
    supabase: {
      auth: {
        signInWithOAuth: async (a) => { calls.push(['oauth', a]); return startError ? { data: null, error: startError } : { data: { url: `https://mqbsjlgnsirqsmfnreqd.supabase.co/auth/v1/authorize?provider=${a.provider}` }, error: null }; },
        exchangeCodeForSession: async (c) => { calls.push(['exchange', c]); return { data: {}, error: exchangeError }; },
        signOut: async (o) => { calls.push(['signout', o]); return { error: signOutError }; },
      },
    },
  };
}

test('sign-in uses the existing providers and returns to the Clubhouse itself', async () => {
  const { w, ls } = fakeWin();
  const c = fakeClient();
  const a = createAccount({ win: w, loadClient: async () => c });
  assert.deepEqual(await a.signIn('google'), { ok: true });
  const [, args] = c.calls[0];
  assert.equal(args.provider, 'google');
  assert.equal(args.options.redirectTo, 'https://charlestonhacks.com/clubhouse/');
  assert.equal(args.options.skipBrowserRedirect, true);
  assert.deepEqual(args.options.queryParams, { prompt: 'select_account' }, 'Google lets people choose the account');
  assert.match(w.location.assigned, /^https:\/\/mqbsjlgnsirqsmfnreqd\.supabase\.co\/auth\/v1\/authorize/);
  assert.equal(ls.size, 0, 'nothing of its own is stored; Supabase keeps the PKCE verifier');
  await a.signIn('github');
  assert.equal(c.calls[1][1].options.queryParams, undefined);
  assert.equal(CALLBACK_PATH, '/clubhouse/');
});

test('unknown providers are refused; a failed start stays on the page', async () => {
  const { w } = fakeWin();
  const c = fakeClient({ startError: new Error('down') });
  const a = createAccount({ win: w, loadClient: async () => c });
  assert.deepEqual(await a.signIn('facebook'), { ok: false, reason: 'provider' });
  assert.equal(c.calls.length, 0);
  assert.deepEqual(await a.signIn('github'), { ok: false, reason: 'start' });
  assert.equal(w.location.assigned, null);
});

test('the Clubhouse finishes a returning sign-in and cleans the address bar', async () => {
  const { w } = fakeWin('https://charlestonhacks.com/clubhouse/?code=abc123');
  const c = fakeClient();
  const a = createAccount({ win: w, loadClient: async () => c });
  assert.equal(await a.completeFromUrl(), 'signed-in');
  assert.deepEqual(c.calls, [['exchange', 'abc123']]);
  assert.equal(w.history.replaced, '/clubhouse/');
});

test('failed, cancelled and ordinary loads', async () => {
  let { w } = fakeWin('https://charlestonhacks.com/clubhouse/?code=bad');
  assert.equal(await createAccount({ win: w, loadClient: async () => fakeClient({ exchangeError: new Error('invalid') }) }).completeFromUrl(), 'failed');
  ({ w } = fakeWin('https://charlestonhacks.com/clubhouse/?error=access_denied&error_description=The+user+denied'));
  const c = fakeClient();
  assert.equal(await createAccount({ win: w, loadClient: async () => c }).completeFromUrl(), 'cancelled');
  assert.equal(c.calls.length, 0);
  assert.equal(w.history.replaced, '/clubhouse/');
  const plain = fakeWin('https://charlestonhacks.com/clubhouse/?utm=x#top');
  const pc = fakeClient();
  assert.equal(await createAccount({ win: plain.w, loadClient: async () => pc }).completeFromUrl(), null);
  assert.equal(plain.w.history.replaced, null, 'an ordinary visit leaves the address alone');
  assert.equal(pc.calls.length, 0);
  const mixed = fakeWin('https://charlestonhacks.com/clubhouse/?utm=x&code=abc#top');
  await createAccount({ win: mixed.w, loadClient: async () => fakeClient() }).completeFromUrl();
  assert.equal(mixed.w.history.replaced, '/clubhouse/?utm=x#top', 'only sign-in parameters are removed');
});

test('Guestbook return is explicit, one-time, short-lived and only after successful OAuth', () => {
  const { w, ls } = fakeWin();
  const storage = w.localStorage;
  const now = 1_000_000;
  assert.equal(takeGuestbookReturn(storage, 'signed-in', now), false);
  rememberGuestbookReturn(storage, true, now);
  assert.deepEqual([...ls.values()], [String(now)], 'only a time is stored');
  assert.equal(takeGuestbookReturn(storage, 'signed-in', now + 100), true);
  assert.equal(takeGuestbookReturn(storage, 'signed-in', now + 200), false);
  for (const result of ['cancelled', 'failed', null]) {
    rememberGuestbookReturn(storage, true, now);
    assert.equal(takeGuestbookReturn(storage, result, now + 100), false);
    assert.equal(ls.size, 0);
  }
  rememberGuestbookReturn(storage, true, now);
  assert.equal(takeGuestbookReturn(storage, 'signed-in', now + 15 * 60_000 + 1), false);
  rememberGuestbookReturn(storage, true, now);
  rememberGuestbookReturn(storage, false, now);
  assert.equal(takeGuestbookReturn(storage, 'signed-in', now), false);
  assert.equal(takeGuestbookReturn({ getItem() { throw new Error('storage blocked'); } }, 'signed-in', now), false);
});

test('sign-out lets presence leave first, then ends only this browser session', async () => {
  const { w } = fakeWin();
  const c = fakeClient();
  const order = [];
  const a = createAccount({ win: w, loadClient: async () => c });
  const r = await a.signOut(async () => { order.push('leave'); });
  order.push(...c.calls.map((x) => x[0]));
  assert.equal(r, 'signed-out');
  assert.deepEqual(order, ['leave', 'signout']);
  assert.deepEqual(c.calls[0][1], { scope: 'local' });
  assert.equal(await createAccount({ win: w, loadClient: async () => fakeClient({ signOutError: new Error('x') }) }).signOut(), 'failed');
});

test('the BBS and member portal sign-in flows are untouched', () => {
  const bbs = readFileSync(new URL('../bbs.html', import.meta.url), 'utf8');
  assert.ok(!/clubhouse/i.test(bbs.slice(0, bbs.indexOf('<title>'))), 'no Clubhouse code in the BBS head');
  assert.ok(!bbs.includes('ch:clubhouse-return'));
  const bbsJs = readFileSync(new URL('../assets/js/bbs.js', import.meta.url), 'utf8');
  assert.match(bbsJs, /redirectTo: window\.location\.origin \+ "\/bbs\.html"/);
  const portal = readFileSync(new URL('../assets/js/portal-auth-bridge.js', import.meta.url), 'utf8');
  assert.match(portal, /redirectTo: new URL\("\/bbs\.html", window\.location\.origin\)\.toString\(\)/);
});

function game(identity, io = {}) {
  const printed = [];
  const g = createGame({
    io: { print: (i) => printed.push(i), ...io },
    store: { load: () => null, save() {}, clear() {} },
    real: { identity: () => identity, events: () => ({ status: 'unavailable', featured: null, others: [] }), needs: () => ({ status: 'unavailable', items: [] }) },
    random: () => 0.5, now: () => 0, clockHour: () => 10,
  });
  g.boot(); g.run('sam'); g.run('skip');
  printed.length = 0;
  return { g, printed, text: () => printed.map((i) => i.text || '').join('\n') };
}

test('SIGN IN offers the two providers in the game; SIGN IN GOOGLE / SIGN OUT reach the account controls', () => {
  const asked = [];
  const v = game({ state: 'visitor', name: '' }, { account: (...a) => asked.push(a) });
  v.g.run('sign in');
  assert.match(v.text(), /\[\[GOOGLE\|sign in google\]\] · \[\[GITHUB\|sign in github\]\]/);
  assert.match(v.text(), /nothing new to register/);
  v.g.run('sign in github'); v.g.run('log in with google'); v.g.run('sign out');
  assert.deepEqual(asked, [['signin', 'github'], ['signin', 'google']], 'visitors are not signed out');
  assert.match(v.text(), /You're not signed in/);
  const m = game({ state: 'member', name: 'Ada' }, { account: (...a) => asked.push(a) });
  m.g.run('sign out');
  assert.deepEqual(asked.at(-1), ['signout']);
  m.g.run('sign in');
  assert.match(m.text(), /signed in to CharlestonHacks as Ada.*\[\[SIGN OUT\|sign out\]\]/s);
});

test('the game state (room, progress) is untouched by account actions', () => {
  const saved = [];
  const printed = [];
  const g = createGame({
    io: { print: (i) => printed.push(i), account: () => {} },
    store: { load: () => null, save: (s) => saved.push(JSON.stringify(s)), clear() {} },
    real: { identity: () => ({ state: 'visitor', name: '' }), events: () => ({ status: 'unavailable', featured: null, others: [] }), needs: () => ({ status: 'unavailable', items: [] }) },
    random: () => 0.5, now: () => 0, clockHour: () => 10,
  });
  g.boot(); g.run('sam'); g.run('skip'); g.run('n');
  const before = g.state.room;
  g.run('sign in google');
  assert.equal(g.state.room, before);
  assert.ok(saved.length > 0 && JSON.parse(saved.at(-1)).room === before, 'progress is saved in this browser before leaving');
});
