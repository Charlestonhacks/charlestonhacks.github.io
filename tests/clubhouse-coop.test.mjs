// The Lantern Hour with other members (clubhouse/coop.js): the browser side of multiplayer, against an
// in-memory stand-in for the server (the real one is tested in innovation-engine on a local Supabase stack).
// Run: node --test tests/clubhouse-coop.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCoop, canonical, COOP_ENABLED, COOP_SYNC, COOP_CALLS, memberName, ROUND_MS } from '../clubhouse/coop.js';
import { freshRoom, RULES_VERSION, PLAN_VERBS } from '../clubhouse/lantern.js';
import { createPresence } from '../clubhouse/presence.js';
import { createGame } from '../clubhouse/engine.js';

/** A small stand-in for the coop functions: one round, seats bound to (member, tab), one ordered log. */
function fakeServer({ rules = RULES_VERSION } = {}) {
  const srv = { round: null, log: [], seats: [], byClient: new Map(), fail: null, calls: [] };
  const view = (who, seq = 0, roster = null) => {
    const R = srv.round; const me = R && srv.seats.find((x) => x.who === who.id && x.tab === who.tab && !x.left);
    if (!R || !me) return R ? { id: R.id, state: 'not_member' } : null;
    const actions = srv.log.filter((a) => a[0] > (seq || 0)).slice(0, 100);
    return {
      id: R.id, state: 'member', status: R.status, rules: R.rules, seed: R.status === 'forming' ? undefined : R.seed, seat: me.seat, roster_ver: R.rv,
      ...(roster !== R.rv ? { roster: srv.seats.filter((x) => !x.left).map((x) => ({ seat: x.seat, name: x.name, you: x === me, ...(x.away ? { away: true } : {}) })) } : {}),
      ...(actions.length ? { actions } : {}), seq: Math.max(seq || 0, ...actions.map((a) => a[0])), ...(actions.length === 100 ? { more: true } : {}),
    };
  };
  const append = (seat, verb, arg, client = null) => { const a = [srv.log.length + 1, seat, verb, arg]; srv.log.push(a); if (client) srv.byClient.set(client, a); return a[0]; };
  srv.as = (who) => async (fn, args) => {
    srv.calls.push([who.id, fn, args]);
    if (srv.fail && srv.fail(fn, args)) { srv.fail = null; return { data: null, error: { message: 'Failed to fetch' } }; }
    const R = srv.round; const mine = () => srv.seats.find((x) => x.who === who.id && x.tab === args.p_session && !x.left);
    switch (fn) {
      case 'clubhouse_coop_invite':
        if (args.p_room !== 'lounge' || args.p_rules !== RULES_VERSION) return { data: null, error: { code: 'PGRST202', status: 404 } };
        srv.round = { id: 'r1', status: 'forming', rules, seed: 12345, rv: 1 };
        srv.seats.push({ who: who.id, tab: args.p_session, name: who.name, seat: 0 });
        return { data: { ok: true, round: 'r1', seat: 0 } };
      case 'clubhouse_coop_accept': {
        if (args.p_rules !== R.rules) return { data: { ok: false, reason: 'refresh' } };
        const seat = srv.seats.filter((x) => !x.left).length;
        srv.seats.push({ who: who.id, tab: args.p_session, name: who.name, seat }); R.rv += 1;
        if (R.status === 'open') append(seat, 'join', { name: who.name });
        return { data: { ok: true, round: R.id, seat } };
      }
      case 'clubhouse_coop_start':
        if (!mine()) return { data: { ok: false, reason: 'not_member' } };
        R.status = 'open'; R.rv += 1; for (const x of srv.seats.filter((y) => !y.left)) append(x.seat, 'join', { name: x.name });
        return { data: { ok: true, round: R.id } };
      case 'clubhouse_coop_act': {
        const me = mine(); if (!me) return { data: { ok: false, reason: 'not_member' } };
        const dup = srv.byClient.get(args.p_client);
        if (dup && (dup[1] !== me.seat || dup[2] !== args.p_verb || JSON.stringify(dup[3]) !== JSON.stringify(args.p_arg))) return { data: { ok: false, reason: 'client_id_conflict' } };
        const seq = dup ? dup[0] : append(me.seat, args.p_verb, args.p_arg, args.p_client);
        return { data: { ok: true, seq, round: view({ id: who.id, tab: args.p_session }, args.p_seq) } };
      }
      case 'clubhouse_coop_away': { const me = mine(); if (me && !me.away) { me.away = true; R.rv += 1; } return { data: { ok: true } }; }
      case 'clubhouse_coop_leave': { const me = mine(); if (me) { me.left = true; R.rv += 1; if (R.status === 'open') append(me.seat, 'leave', {}); } return { data: { ok: true } }; }
      case COOP_SYNC: { const me = R && mine(); if (me && me.away) { me.away = false; R.rv += 1; } }
        return { data: { ok: true, coop: { on: true, ...(srv.invite ? { invite: srv.invite } : {}), ...(args.p_round ? { round: view({ id: who.id, tab: args.p_session }, args.p_seq, args.p_roster) } : {}) } } };
      default: throw new Error('unexpected ' + fn);
    }
  };
  return srv;
}
/** A browser tab: the coop controller, its printed lines, and a sync that goes through the fake server. */
function tab(srv, id, name, { enabled = true, session = null, now = () => 0 } = {}) {
  const who = { id, name, tab: `${id}-tab` };
  const lines = [];
  const rpc = srv.as(who);
  const c = createCoop({ enabled, call: (fn, args) => rpc(fn, { ...args, p_session: who.tab }), print: (text, cls) => lines.push({ text, cls }), newId: (() => { let n = 0; return () => `${id}-c${++n}`; })(), wait: async () => {}, session, now });
  const sync = async () => { const r = await rpc(COOP_SYNC, { p_session: who.tab, ...c.args() }); c.onData(r.data); };
  if (enabled) c.onData({ coop: { on: true } }); // as after the page's first sync with multiplayer available
  return { who, c, lines, sync, text: () => lines.map((l) => l.text).join('\n') };
}
const settle = () => new Promise((r) => setImmediate(r));

test('multiplayer is off by default; explicitly enabled visits can opt in', async () => {
  assert.equal(COOP_ENABLED, false);
  const defaults = createCoop({ call: async () => { throw new Error('default-off controller must not call multiplayer'); } });
  assert.equal(defaults.enabled(), false);
  const srv = fakeServer(); srv.invite = { round: 'r1', host: 'Ada', status: 'forming', lanterns: 1 };
  const t = tab(srv, 'b', 'Ben', { enabled: false });
  await t.sync();
  assert.equal(t.c.available(), false); assert.equal(t.c.invitation(), null); assert.equal(t.lines.length, 0);
  assert.equal(await t.c.invite(), false); assert.equal(await t.c.accept(), false);
  assert.deepEqual(COOP_CALLS, ['clubhouse_coop_invite', 'clubhouse_coop_accept', 'clubhouse_coop_start', 'clubhouse_coop_act', 'clubhouse_coop_leave', 'clubhouse_coop_away']);
});

test('typed actions become fixed, canonical actions: thing ids, seat ids, corners; free text never leaves', () => {
  const s = freshRoom([{ id: 's0', name: 'Ada Lovelace●' }, { id: 's1', name: 'Ben Franklin●' }, { id: 's2', name: 'Bea Arthur●' }], () => 0);
  assert.deepEqual(canonical(s, 's0', { verb: 'power', what: 'smoke machine' }), { verb: 'power', arg: { what: 'fog' } });
  assert.deepEqual(canonical(s, 's0', { verb: 'use', what: 'mirror ball' }), { verb: 'use', arg: { what: 'disco' } });
  assert.deepEqual(canonical(s, 's0', { verb: 'take', what: 'putty knife' }), { verb: 'take', arg: { what: 'knife' } });
  assert.deepEqual(canonical(s, 's0', { verb: 'give', what: 'scraper', to: 'ben' }), { verb: 'give', arg: { what: 'knife', to: 's1' } });
  assert.equal(canonical(s, 's0', { verb: 'give', what: 'knife', to: 'b' }), null, 'ambiguous name: not sent');
  assert.equal(canonical(s, 's0', { verb: 'give', what: 'knife', to: 'ada' }), null, 'not to yourself');
  assert.deepEqual(canonical(s, 's0', { verb: 'move', corner: 'kitchenette' }), { verb: 'move', arg: { corner: 'kitchen' } });
  assert.deepEqual(canonical(s, 's0', { verb: 'signal', what: 'your call' }), { verb: 'signal', arg: { what: 'your call' } });
  assert.equal(canonical(s, 's0', { verb: 'show', what: 'my feelings' }), null);
  assert.equal(canonical(s, 's0', { verb: 'look' }), null, 'looking is local');
  for (const v of PLAN_VERBS) assert.ok(['use', 'take', 'give', 'move', 'power', 'unplug'].includes(v));
});

test('names are plain text with the real-member mark: no markup can be smuggled in a name', () => {
  assert.equal(memberName('Ada [[SIGN OUT|sign out]] {x} ((y|z))'), 'Ada SIGN OUT|sign out x y|z●');
  assert.ok(!/[[\]{}()]/.test(memberName('[[a|b]]')));
  assert.equal(memberName(''), 'Someone●');
});

test('invite, accept, start and play: every browser prints the same shared story from one log', async () => {
  const srv = fakeServer();
  const A = tab(srv, 'a', 'Ada'); const B = tab(srv, 'b', 'Ben');
  assert.ok(await A.c.invite());
  assert.equal(A.c.phase(), 'forming'); assert.equal(A.c.interval(), ROUND_MS);
  srv.invite = { round: 'r1', host: 'Ada', status: 'forming', lanterns: 1 };
  await B.sync(); await B.sync();
  assert.equal((B.text().match(/looking for company/g) || []).length, 1, 'the invitation is mentioned once');
  assert.match(B.text(), /Ada● has lit a lantern/); assert.match(B.text(), /optional/); assert.match(B.text(), /\[\[JOIN LANTERN\|join lantern\]\]/);
  assert.ok(await B.c.accept());
  srv.invite = null;
  await A.sync();
  A.c.input('look'); assert.match(A.text(), /Ben● is here with you\. Say START/);
  A.c.input('start'); await settle();
  await A.sync(); await B.sync();
  assert.equal(A.c.phase(), 'open'); assert.equal(B.c.phase(), 'open');
  assert.match(A.text(), /Ada● lights a lantern at/); assert.match(B.text(), /Ben● lights a lantern at/);
  B.c.input('signal ha'); B.c.input('ha'); await settle(); await A.sync();
  assert.match(A.text(), /Ben●: “Ha!”/);
  assert.deepEqual(srv.log.filter((a) => a[2] === 'signal').map((a) => a[3]), [{ what: 'ha' }], '"signal ha" isn\'t a signal; "ha" is');
  // Looking is local: nothing is sent and nobody else sees it.
  const before = srv.log.length; A.c.input('look'); A.c.input('panel'); A.c.input('examine telescope');
  assert.equal(srv.log.length, before); assert.match(A.text(), /Your lantern lights/); assert.match(A.text(), /FUSE PANEL/);
  assert.doesNotMatch(B.text(), /Your lantern lights.*Ada/);
  // Everyone READY: the room opens for both, from the same log.
  A.c.input('ready'); await settle(); B.c.input('ready'); await settle(); await A.sync(); await B.sync();
  assert.match(A.text(), /THE BACK ROOM became/); assert.match(B.text(), /THE BACK ROOM became/);
  const end = (t) => t.text().split('\n').filter((l) => /THE BACK ROOM became/.test(l));
  assert.deepEqual(end(A), end(B));
  // Every line about members is marked so it is cleared with the other real-member lines.
  assert.ok(A.lines.every((l) => /has-real/.test(l.cls)));
});

test('a postcard from a shared evening carries no names', async () => {
  const srv = fakeServer();
  const A = tab(srv, 'a', 'Ada'); const B = tab(srv, 'b', 'Ben');
  await A.c.invite(); srv.invite = { round: 'r1', host: 'Ada', status: 'forming', lanterns: 1 }; await B.sync(); await B.c.accept();
  await A.c.start(); await A.sync(); await B.sync();
  A.c.input('ready'); await settle(); B.c.input('ready'); await settle(); await A.sync();
  srv.round.status = 'done'; await A.sync();
  const r = A.c.input('keep postcard');
  assert.equal(r.end, 'postcard'); assert.deepEqual(Object.keys(r.result), ['name']);
  assert.doesNotMatch(JSON.stringify(r.result), /Ada|Ben/);
});

test('a dropped connection retries once with the same action id; the server records it once', async () => {
  const srv = fakeServer();
  const A = tab(srv, 'a', 'Ada'); const B = tab(srv, 'b', 'Ben');
  await A.c.invite(); srv.invite = { round: 'r1', host: 'Ada', status: 'forming', lanterns: 1 }; await B.sync(); await B.c.accept();
  await A.c.start(); await A.sync();
  let first = true;
  srv.fail = (fn) => { if (fn !== 'clubhouse_coop_act' || !first) return false; first = false; return true; };
  A.c.input('ooh'); await settle(); await settle();
  const acts = srv.calls.filter((c) => c[1] === 'clubhouse_coop_act');
  assert.equal(acts.length, 2); assert.equal(acts[0][2].p_client, acts[1][2].p_client, 'same id on the retry');
  assert.equal(srv.log.filter((a) => a[2] === 'signal').length, 1);
});

test('when the server says you are no longer a participant, the round ends here and nothing more is shown', async () => {
  const srv = fakeServer();
  const A = tab(srv, 'a', 'Ada'); const B = tab(srv, 'b', 'Ben');
  await A.c.invite(); srv.invite = { round: 'r1', host: 'Ada', status: 'forming', lanterns: 1 }; await B.sync(); await B.c.accept();
  await A.c.start(); await B.sync();
  srv.seats.find((x) => x.who === 'b').left = true; // e.g. a block, a silence, hiding, or a lapsed lease
  await B.sync();
  assert.equal(B.c.inRound(), false); assert.match(B.text(), /no longer holding a lantern/);
  assert.deepEqual(B.c.args(), {}, 'the round is no longer asked about');
  A.c.input('ooh'); await settle(); await B.sync();
  assert.doesNotMatch(B.text(), /Ada●: “Ooh/);
});

test('QUIT steps out (bound to this tab); NOT NOW is local; a rules mismatch asks for a reload', async () => {
  const srv = fakeServer();
  const A = tab(srv, 'a', 'Ada'); const B = tab(srv, 'b', 'Ben');
  await A.c.invite();
  srv.invite = { round: 'r1', host: 'Ada', status: 'forming', lanterns: 1 };
  await B.sync(); B.c.decline();
  assert.equal(B.c.invitation(), null); await B.sync();
  assert.equal((B.text().match(/looking for company/g) || []).length, 1, 'not mentioned again after NOT NOW');
  assert.equal(srv.calls.filter((c) => c[0] === 'b' && c[1] !== COOP_SYNC).length, 0, 'declining sends nothing');
  const r = A.c.input('quit'); await settle();
  assert.equal(r.end, 'left'); assert.equal(A.c.inRound(), false);
  const leave = srv.calls.find((c) => c[1] === 'clubhouse_coop_leave');
  assert.equal(leave[2].p_session, 'a-tab'); assert.equal(leave[2].p_round, 'r1');
  const old = fakeServer({ rules: RULES_VERSION + 1 });
  const C = tab(old, 'c', 'Cy'); await tab(old, 'd', 'Di').c.invite();
  old.invite = { round: 'r1', host: 'Di', status: 'forming', lanterns: 1 }; await C.sync();
  assert.equal(await C.c.accept(), false); assert.match(C.text(), /Reload it to join/);
});

test('before it is available (visitor, not visible, not installed, switched off) nothing is sent and the reason is plain', async () => {
  const calls = [];
  const lines = [];
  const c = createCoop({ enabled: true, call: async (fn, a) => { calls.push(fn); return { data: null, error: { code: 'PGRST202', status: 404 } }; }, print: (t) => lines.push(t) });
  assert.equal(await c.invite(), false); assert.equal(await c.accept(), false);
  assert.deepEqual(calls, [], 'no multiplayer call before the server says it is on');
  assert.match(lines.join('\n'), /for signed-in members who are visible in this room/); assert.doesNotMatch(lines.join('\n'), /connection/);
  c.onData({ coop: { on: false, reason: 'paused' } });
  await c.invite(); assert.match(lines.at(-1), /switched off right now/); assert.deepEqual(calls, []);
  c.onData({ coop: { on: true } });
  await c.invite();
  assert.deepEqual(calls, ['clubhouse_coop_invite']); assert.match(lines.at(-1), /isn't available yet/, 'a missing function is "not available yet", never a connection problem');
});

test('presence steps down coop → social → presence when the database lacks them, without multiplayer arguments', async () => {
  const seen = [];
  const rpc = async (fn, args) => {
    seen.push([fn, Object.keys(args).sort().join(',')]);
    if (fn === 'clubhouse_coop_sync' || fn === 'clubhouse_social_sync') return { data: null, error: { code: 'PGRST202' } };
    return { data: { ok: true, people: [], counts: {}, room: 'lounge' } };
  };
  const p = createPresence({ rpc, setTimer: () => 1, clearTimer: () => {}, syncFn: COOP_SYNC, fallbackFn: ['clubhouse_social_sync', 'clubhouse_presence_sync'],
    syncArgs: (fn) => ({ p_after: 0, ...(fn === COOP_SYNC ? { p_round: 'r1', p_seq: 3, p_roster: 1 } : {}) }) });
  p.setUser('u1'); p.optIn('lounge'); await settle(); await settle();
  assert.deepEqual(seen.map((x) => x[0]), ['clubhouse_coop_sync', 'clubhouse_social_sync', 'clubhouse_presence_sync']);
  assert.match(seen[0][1], /p_round/); assert.doesNotMatch(seen[1][1], /p_round/);
  assert.equal(p.usingFn(), 'clubhouse_presence_sync'); assert.equal(p.state().status, 'visible');
});

test('the game: shared commands exist only when enabled; QUIT from a shared round returns to the Clubhouse', async () => {
  const printed = [];
  const io = { print: (x) => printed.push(x.text || ''), sound() {}, effect() {} };
  const store = { load: () => null, save() {}, clear() {} };
  const real = { identity: () => ({ state: 'visitor', name: '' }), events: () => ({ status: 'unavailable', featured: null, others: [] }), needs: () => ({ status: 'unavailable', items: [] }) };
  const g = createGame({ io, store, real });
  g.run('Ada'); g.run('skip');
  g.run('lantern hour with others');
  assert.doesNotMatch(printed.join('\n'), /light a lantern by the bookshelf/, 'no multiplayer without io.coop');
  const srv = fakeServer(); const T = tab(srv, 'a', 'Ada');
  const lines = [];
  const g2 = createGame({ io: { ...io, print: (x) => lines.push(x.text || ''), coop: T.c }, store, real });
  g2.run('Ada'); g2.run('skip');
  g2.state.room = 'lounge';
  g2.run('lantern hour with others'); await settle(); await settle();
  assert.equal(T.c.inRound(), true); assert.equal(g2.mode, 'lantern-shared');
  g2.run('quit'); await settle();
  assert.equal(T.c.inRound(), false); assert.equal(g2.mode, 'normal');
});


/* ---------------- pilot findings (Workstream A): background tabs, NOT NOW, help, endings */
import { AWAY_NOTICE_MS, DECLINED_KEY } from '../clubhouse/coop.js';
import { leave as lanternLeave, outcome } from '../clubhouse/lantern.js';

async function openRound(srv, A, B) {
  await A.c.invite(); srv.invite = { round: 'r1', host: 'Ada', status: 'forming', lanterns: 1 };
  await B.sync(); await B.c.accept(); srv.invite = null;
  A.c.input('start'); await settle(); await A.sync(); await B.sync();
}

test('a background tab says once that it stepped away; nothing more is sent while hidden', async () => {
  let t = 0; const srv = fakeServer();
  const A = tab(srv, 'a', 'Ada'); const B = tab(srv, 'b', 'Ben', { now: () => t });
  B.c.background(true); // not in a round: nothing to say
  assert.equal(srv.calls.filter((c) => c[1] === 'clubhouse_coop_away').length, 0);
  B.c.background(false);
  await openRound(srv, A, B);
  B.c.background(true); B.c.background(true); await settle();
  assert.equal(srv.calls.filter((c) => c[1] === 'clubhouse_coop_away').length, 1, 'one call, however often the browser says hidden');
  const n = srv.calls.length;
  t += 4 * 60_000; await settle();
  assert.equal(srv.calls.length, n, 'no polling while hidden');
  await A.sync();
  assert.match(A.text(), /Ben● has stepped away for a moment\. Their lantern stays lit for a few minutes/);
  B.c.background(false); await B.sync(); await A.sync();
  assert.match(B.text(), /Welcome back\. Your lantern stayed lit while you were away\./);
  assert.match(A.text(), /Ben● is back\./);
  // A quick tab switch says nothing.
  const before = B.lines.length;
  B.c.background(true); t += AWAY_NOTICE_MS - 1; B.c.background(false); await B.sync();
  assert.ok(!B.lines.slice(before).some((l) => /Welcome back/.test(l.text)));
});

test('a seat that lapsed while away says so, gently, to everyone', async () => {
  let t = 0; const srv = fakeServer();
  const A = tab(srv, 'a', 'Ada'); const B = tab(srv, 'b', 'Ben', { now: () => t });
  await openRound(srv, A, B);
  B.c.background(true); t += 6 * 60_000; await settle();
  // The server's grace ran out: it steps the seat out and logs a leave marked as away.
  const me = srv.seats.find((x) => x.who === 'b'); me.left = true; srv.round.rv += 1; srv.log.push([srv.log.length + 1, me.seat, 'leave', { why: 'away' }]);
  await A.sync();
  assert.match(A.text(), /Ben●'s lantern burns low and goes out while they're away\./);
  assert.doesNotMatch(A.text(), /Ben● hangs up their lantern/);
  B.c.background(false); await B.sync();
  assert.match(B.text(), /Your lantern went out while this tab was in the background/);
  assert.equal(B.c.inRound(), false);
});

test('deliberate departures still leave at once: QUIT sends leave, and is never an away', async () => {
  const srv = fakeServer();
  const A = tab(srv, 'a', 'Ada'); const B = tab(srv, 'b', 'Ben');
  await openRound(srv, A, B);
  B.c.input('quit'); await settle();
  assert.deepEqual(srv.calls.filter((c) => c[0] === 'b' && /away|leave/.test(c[1])).map((c) => c[1]), ['clubhouse_coop_leave']);
  await A.sync();
  assert.match(A.text(), /Ben● hangs up their lantern and steps out/);
});

test('NOT NOW lasts for that invitation for the rest of the visit, reloads included, and is never sent', async () => {
  const store = new Map(); const session = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const srv = fakeServer(); srv.invite = { round: 'r1', host: 'Ada', status: 'forming', lanterns: 1 };
  const B = tab(srv, 'b', 'Ben', { session });
  await B.sync(); B.c.decline();
  assert.deepEqual(JSON.parse(store.get(DECLINED_KEY)), ['r1']);
  const reload = tab(srv, 'b', 'Ben', { session });
  await reload.sync();
  assert.equal(reload.c.invitation(), null);
  assert.doesNotMatch(reload.text(), /looking for company/, 'not mentioned again after a reload');
  srv.invite = { round: 'r2', host: 'Ada', status: 'forming', lanterns: 1 };
  await reload.sync();
  assert.match(reload.text(), /looking for company/, 'a new invitation is still offered');
  assert.equal(srv.calls.filter((c) => c[1] !== COOP_SYNC).length, 0, 'declining sends nothing');
  const junk = tab(srv, 'c', 'Cy', { session: { getItem: () => '{"x":1}', setItem: () => { throw new Error('full'); } } });
  assert.doesNotThrow(() => junk.c.decline());
});

test('HELP explains the panels and deciding together; the ending offers one postcard line', async () => {
  const srv = fakeServer();
  const A = tab(srv, 'a', 'Ada'); const B = tab(srv, 'b', 'Ben');
  await openRound(srv, A, B);
  A.c.input('help');
  assert.match(A.text(), /Your PANEL lists only the things you've seen/);
  assert.match(A.text(), /YOUR CALL hands the choice over, TRY IT agrees/);
  A.c.input('ready'); await settle(); B.c.input('ready'); await settle(); await A.sync();
  assert.equal((A.text().match(/KEEP A POSTCARD/g) || []).length, 1, 'one postcard prompt, not two');
});

test('the ending describes only what happened (no beanbags nobody touched)', () => {
  const s = freshRoom([{ id: 's0', name: 'Ada●' }], () => 0);
  s.flags.skylight = true; s.flags.looked = true;
  assert.doesNotMatch(outcome(s).line, /beanbag/);
  assert.match(outcome(s).line, /skylight scraped clear and the telescope on Orion/);
  s.flags.beanbags = true;
  assert.match(outcome(s).line, /beanbag/);
  const r = freshRoom([{ id: 's0', name: 'Ada●' }, { id: 's1', name: 'Ben●' }], () => 0);
  assert.match(lanternLeave(r, 's1', 'away')[0].text, /burns low and goes out while they're away/);
});

test('a delayed host or join reply cannot restore a seat after a switch or withdrawal', async () => {
  for (const action of ['invite', 'accept']) for (const cancel of ['drop', 'leave']) {
    let reply;
    const lines = [];
    const c = createCoop({ enabled: true, call: () => new Promise(resolve => { reply = resolve; }),
      print: text => lines.push(text), syncNow: () => assert.fail('stale sync') });
    c.onData({ coop: { on: true, invite: { round: 'r1', host: 'Ada', status: 'forming' } } });
    const pending = c[action]();
    await c[cancel]();
    lines.length = 0;
    reply({ data: { ok: true, round: 'r1', seat: 1 } });
    assert.equal(await pending, false);
    assert.equal(c.inRound(), false);
    assert.deepEqual(lines, []);
  }
});

test('NOT NOW is scoped to the signed-in member across reloads in a shared tab', async () => {
  const store = new Map();
  const session = { getItem: k => store.get(k), setItem: (k,v) => store.set(k,v) };
  const srv = fakeServer(); srv.invite = { round: 'r1', host: 'Ada', status: 'forming', lanterns: 1 };
  const t = tab(srv, 'b', 'Ben', { session });
  t.c.drop('b'); await t.sync(); t.c.decline();
  t.c.drop('c'); await t.sync(); assert.equal(t.c.invitation()?.round, 'r1');
  const reload = tab(srv, 'b', 'Ben', { session });
  reload.c.drop('b'); await reload.sync(); assert.equal(reload.c.invitation(), null);
});
