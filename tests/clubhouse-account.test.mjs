// Run from the repo root: node --test tests/clubhouse-account.test.mjs
// Clubhouse sign-in round trip with a fake Supabase client and a fake window.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { createAccount, forwardTarget, RETURN_KEY, CALLBACK_PATH } from '../clubhouse/account.js';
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

test('sign-in uses the existing providers and the approved return address, and leaves a note', async () => {
  const { w, ls } = fakeWin();
  const c = fakeClient();
  const a = createAccount({ win: w, loadClient: async () => c, now: () => 1000 });
  assert.deepEqual(await a.signIn('google'), { ok: true });
  const [, args] = c.calls[0];
  assert.equal(args.provider, 'google');
  assert.equal(args.options.redirectTo, 'https://charlestonhacks.com/bbs.html');
  assert.equal(args.options.skipBrowserRedirect, true);
  assert.deepEqual(args.options.queryParams, { prompt: 'select_account' }, 'Google lets people choose the account');
  assert.match(w.location.assigned, /^https:\/\/mqbsjlgnsirqsmfnreqd\.supabase\.co\/auth\/v1\/authorize/);
  assert.equal(ls.get(RETURN_KEY), '1000');
  await a.signIn('github');
  assert.equal(c.calls[1][1].options.queryParams, undefined);
  assert.equal(CALLBACK_PATH, '/bbs.html');
});

test('unknown providers are refused; a failed start clears the note', async () => {
  const { w, ls } = fakeWin();
  const c = fakeClient({ startError: new Error('down') });
  const a = createAccount({ win: w, loadClient: async () => c });
  assert.deepEqual(await a.signIn('facebook'), { ok: false, reason: 'provider' });
  assert.equal(c.calls.length, 0);
  assert.deepEqual(await a.signIn('github'), { ok: false, reason: 'start' });
  assert.equal(ls.has(RETURN_KEY), false);
  assert.equal(w.location.assigned, null);
});

test('the Clubhouse finishes a forwarded sign-in and cleans the address bar', async () => {
  const { w, ls } = fakeWin('https://charlestonhacks.com/clubhouse/?code=abc123');
  ls.set(RETURN_KEY, '5');
  const c = fakeClient();
  const a = createAccount({ win: w, loadClient: async () => c });
  assert.equal(await a.completeFromUrl(), 'signed-in');
  assert.deepEqual(c.calls, [['exchange', 'abc123']]);
  assert.equal(w.history.replaced, '/clubhouse/');
  assert.equal(ls.has(RETURN_KEY), false);
});

test('failed, cancelled and ordinary loads', async () => {
  let { w } = fakeWin('https://charlestonhacks.com/clubhouse/?code=bad');
  assert.equal(await createAccount({ win: w, loadClient: async () => fakeClient({ exchangeError: new Error('invalid') }) }).completeFromUrl(), 'failed');
  ({ w } = fakeWin('https://charlestonhacks.com/clubhouse/?error=access_denied&error_description=The+user+denied'));
  const c = fakeClient();
  assert.equal(await createAccount({ win: w, loadClient: async () => c }).completeFromUrl(), 'cancelled');
  assert.equal(c.calls.length, 0);
  assert.equal(w.history.replaced, '/clubhouse/');
  const plain = fakeWin();
  plain.ls.set(RETURN_KEY, '5');
  assert.equal(await createAccount({ win: plain.w, loadClient: async () => fakeClient() }).completeFromUrl(), null);
  assert.equal(plain.w.history.replaced, null, 'an ordinary visit leaves the address alone');
  assert.equal(plain.ls.has(RETURN_KEY), false, 'a stale note is never reused');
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

test('forwarding rule: only a fresh Clubhouse sign-in with a code or error goes back', () => {
  const now = 1_000_000;
  assert.equal(forwardTarget('?code=x', String(now - 1000), now), '/clubhouse/?code=x');
  assert.equal(forwardTarget('?error=access_denied', String(now - 1000), now), '/clubhouse/?error=access_denied');
  assert.equal(forwardTarget('?code=x', null, now), null, 'BBS and portal sign-ins are untouched');
  assert.equal(forwardTarget('?code=x', String(now - 11 * 60 * 1000), now), null, 'an abandoned note expires');
  assert.equal(forwardTarget('?code=x', String(now + 5000), now), null, 'a note from the future is ignored');
  assert.equal(forwardTarget('', String(now - 1000), now), null, 'a plain BBS visit is untouched');
  assert.equal(forwardTarget('?message=code=1', String(now - 1000), now), null);
});

test('bbs.html forwards exactly as the tested rule says, before anything else runs', () => {
  const html = readFileSync(new URL('../bbs.html', import.meta.url), 'utf8');
  const first = html.indexOf('<script>');
  assert.ok(first > 0 && first < html.indexOf('<title>'), 'the forward script is the first script in <head>');
  const src = html.slice(first + 8, html.indexOf('</script>', first));
  const run = (search, note, nowMs) => {
    const ls = new Map(note == null ? [] : [['ch:clubhouse-return', note]]);
    const ctx = { location: { search, replaced: null, replace(u) { this.replaced = u; } }, localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), removeItem: (k) => ls.delete(k) }, Date: { now: () => nowMs }, Number };
    vm.runInNewContext(src, ctx);
    return { to: ctx.location.replaced, kept: ls.has('ch:clubhouse-return') };
  };
  const now = 2_000_000;
  for (const [search, note] of [['?code=x', String(now - 1000)], ['?error=access_denied', String(now - 1000)], ['?code=x', null], ['?code=x', String(now - 11 * 60 * 1000)], ['', String(now - 1000)], ['?code=x', String(now + 5000)]]) {
    const r = run(search, note, now);
    assert.equal(r.to, forwardTarget(search, note, now), `${search} ${note}`);
    if (r.to) assert.equal(r.kept, false, 'the note is used once');
  }
  // The rest of bbs.html is unchanged apart from this block.
  assert.equal((html.match(/ch:clubhouse-return/g) || []).length, 1);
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
