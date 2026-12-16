// The Lantern Hour (clubhouse/lantern.js): solo prototype rules and engine integration.
// Run: node --test tests/clubhouse-lantern.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freshRoom, act, leave, outcome, parse, createSolo, loc, AMPS, THINGS } from '../clubhouse/lantern.js';
import { createGame, MAX_POINTS } from '../clubhouse/engine.js';
import { EVENTS, clean } from '../clubhouse/analytics.js';

function seeded(seed = 7) { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }

/** Four people, one per corner, so every thing is reachable: a=stage, b=kitchen, c=bench, d=window. */
function room(n = 4) {
  const s = freshRoom(['a', 'b', 'c', 'd'].slice(0, n).map((id) => ({ id, name: id.toUpperCase(), human: true })), () => 0);
  ['stage', 'kitchen', 'bench', 'window'].slice(0, n).forEach((c, i) => { s.seats[i].corner = c; });
  return s;
}
const text = (lines) => lines.map((l) => l.text).join('\n');
const run = (s, steps) => steps.map(([who, verb, arg]) => act(s, who, verb, arg)).flat();

test('several different, equally valid outcomes; none is "correct"', () => {
  const paths = {
    cinema: [['a', 'power', { what: 'projector' }], ['d', 'power', { what: 'fog' }]],
    dance: [['a', 'power', { what: 'disco' }], ['c', 'power', { what: 'lights' }]],
    tinker: [['c', 'power', { what: 'iron' }], ['c', 'power', { what: 'lights' }]],
    kitchen: [['b', 'power', { what: 'percolator' }], ['b', 'power', { what: 'fridge' }]],
    sky: [['c', 'take', { what: 'knife' }], ['c', 'give', { what: 'knife', to: 'd' }], ['d', 'use', { what: 'skylight' }], ['d', 'use', { what: 'telescope' }]],
    listening: [['b', 'use', { what: 'recipes' }], ['b', 'take', { what: 'keys' }], ['b', 'give', { what: 'keys', to: 'a' }], ['a', 'use', { what: 'piano' }], ['c', 'power', { what: 'radio' }]],
    quiet: [],
  };
  const got = {};
  for (const [want, steps] of Object.entries(paths)) {
    const s = room(); run(s, steps);
    got[want] = outcome(s).id;
    assert.ok(outcome(s).id.split('+')[0] === want, `${want}: got ${outcome(s).id}`);
    assert.ok(outcome(s).line.length > 20);
  }
  const s = room(); run(s, [...paths.cinema, ...paths.listening]); // 4 + 1 amps: within the panel's 5
  assert.match(outcome(s).name, /, mostly \(and a little /, 'two strong themes make a hybrid, not a winner and a loser');
});

test('ending text describes only what is really on or done, and never the people', () => {
  const s = room(); run(s, [['b', 'power', { what: 'percolator' }], ['b', 'use', { what: 'recipes' }]]);
  const o = outcome(s);
  assert.equal(o.id, 'kitchen');
  assert.ok(!/fridge/.test(o.line), 'the fridge is off, so it is not described');
  assert.ok(!/\b(you are|personality|type of person|leader|introvert|extrovert|creative one|score|points|rank|winner)\b/i.test(o.line + o.name));
});

test('the panel cannot power everything; an overload is a harmless experiment, not a failure', () => {
  const s = room();
  run(s, [['a', 'power', { what: 'projector' }], ['d', 'power', { what: 'fog' }]]);
  const t = text(act(s, 'b', 'power', { what: 'fridge' }));
  assert.match(t, /POP/); assert.match(t, /Nothing's broken/);
  assert.deepEqual(s.powered, []); assert.equal(s.done, false); assert.equal(s.flags.pops, 1);
  assert.match(text(act(s, 'b', 'power', { what: 'fridge' })), /2 of 5 amps/, 'and you can carry on straight away');
  assert.equal(AMPS, 5);
});

test('each lantern sees its own corner; others learn only when it is shown', () => {
  const s = room();
  assert.match(text(act(s, 'a', 'examine', { what: 'fog machine' })), /too dark/);
  assert.match(text(act(s, 'a', 'power', { what: 'fog' })), /Nobody knows/);
  const shown = act(s, 'd', 'show', { what: 'fog machine' });
  assert.ok(shown.every((l) => l.to === 'all'));
  assert.match(text(act(s, 'a', 'examine', { what: 'fog machine' })), /HALLOWEEN COMMITTEE/);
  assert.match(text(act(s, 'a', 'power', { what: 'fog' })), /2 of 5 amps/);
  const look = act(s, 'a', 'look');
  assert.ok(look.every((l) => l.to === 'a'), 'LOOK is private to the person looking');
});

test('things travel by hand across the dark; hidden things are found by curiosity', () => {
  const s = room();
  assert.equal(loc(s, 'keys'), 'hidden');
  act(s, 'b', 'use', { what: 'recipes' });
  assert.equal(loc(s, 'keys'), 'kitchen');
  assert.match(text(act(s, 'a', 'take', { what: 'keys' })), /isn't something you can pick up here/);
  act(s, 'b', 'take', { what: 'keys' }); act(s, 'b', 'give', { what: 'keys', to: 'a' });
  assert.equal(loc(s, 'keys'), 'a');
  assert.match(text(act(s, 'a', 'use', { what: 'piano' })), /full chord/);
  assert.match(text(act(s, 'a', 'use', { what: 'piano' })), /folded note/, 'the bench still holds a note');
  assert.match(text(act(s, 'd', 'use', { what: 'skylight' })), /putty knife/, 'a hint, not a lock-out');
});

test('READY needs everyone present; changing the plan clears it', () => {
  const s = room(3);
  act(s, 'a', 'ready'); act(s, 'b', 'ready');
  assert.equal(s.done, false);
  assert.match(text(act(s, 'c', 'power', { what: 'radio' })), /READY is cleared/);
  assert.deepEqual(s.ready, []);
  act(s, 'a', 'ready'); act(s, 'b', 'ready'); act(s, 'c', 'ready');
  assert.equal(s.done, true); assert.ok(s.result.name);
});

test('departures are graceful: carried things are set down, the rest carry on', () => {
  const s = room(3);
  act(s, 'c', 'take', { what: 'knife' });
  act(s, 'a', 'ready'); act(s, 'b', 'ready');
  const t = text(leave(s, 'c'));
  assert.match(t, /C hangs up their lantern/);
  assert.equal(loc(s, 'knife'), 'bench', 'what they carried stays where they were');
  assert.equal(s.done, true, 'the two who were ready open the room without waiting for someone who left');
  const q = room(2); leave(q, 'a'); leave(q, 'b');
  assert.equal(q.done, true); assert.equal(q.result, null, 'nobody left: it ends quietly, with no outcome');
  assert.match(text(act(q, 'a', 'look')), /open now|aren't holding/);
});

test('parser: plain words and the buttons map to actions; free text is never broadcast', () => {
  assert.deepEqual(parse('ask rosa for the putty knife'), { verb: 'ask', who: 'rosa', what: 'putty knife', want: true });
  assert.deepEqual(parse('give keys to Maya'), { verb: 'give', what: 'keys', to: 'maya' });
  assert.equal(parse('your call').verb, 'signal');
  assert.equal(parse('turn on the fog machine').verb, 'power');
  assert.equal(parse('move to the window nook').verb, 'move');
  assert.equal(parse('hello everyone, I love this'), null, 'no free text: there is nothing to say it to');
});

test('solo: companions suggest and react, but the room opens only when the player says READY', () => {
  const r = createSolo({ player: 'Sam', companions: [{ id: 'maya', name: 'Maya◇' }, { id: 'rosa', name: 'Rosa◇' }], random: seeded(3) });
  const start = r.start().map((l) => l.text).join('\n');
  assert.match(start, /no score, no timer and no wrong answer/);
  for (const c of ['your call', 'try it', 'not sure', 'ooh', 'look', 'panel', 'ask maya', 'ask rosa', 'ha', 'wait']) r.input(c);
  assert.equal(r.state.done, false, 'companions never open the room themselves');
  assert.ok(r.state.seats.filter((p) => !p.human).every((p) => !r.state.ready.includes(p.id)));
  const end = r.input('ready').lines.map((l) => l.text).join('\n');
  assert.equal(r.state.done, true);
  assert.match(end, /THE BACK ROOM became/);
  assert.ok(!/\bSam is (a|an|the)\b/.test(end), 'nothing describes what the player is like');
  assert.equal(r.input('keep postcard').end, 'postcard');
  assert.equal(r.input('quit').end, 'left');
});

function harness(saved = null) {
  const printed = []; let stored = saved; const acts = [];
  const store = { load: () => (stored ? JSON.parse(JSON.stringify(stored)) : null), save: (s) => { stored = JSON.parse(JSON.stringify(s)); }, clear: () => { stored = null; } };
  const snap = { identity: () => ({ state: 'visitor', name: '' }), events: () => ({ status: 'unavailable', featured: null, others: [] }), needs: () => ({ status: 'unavailable', items: [] }) };
  const game = createGame({ io: { print: (i) => printed.push(i), activity: (a, s) => acts.push([a, s]) }, store, real: snap, random: seeded(), now: () => Date.parse('2026-12-15T20:00:00Z'), clockHour: () => 10 });
  const take = () => { const s = printed.map((i) => i.text || '').join('\n'); printed.length = 0; return s; };
  return { game, take, run: (c) => game.run(c), stored: () => stored, acts };
}

test('engine: optional, reachable without gameplay, no score, the rest of the Clubhouse unchanged', () => {
  const h = harness();
  h.game.boot(); h.run('sam'); h.run('skip'); h.take();
  const before = h.game.snapshot();
  h.run('lantern hour');
  assert.equal(h.game.mode, 'lantern');
  assert.match(h.take(), /THE LANTERN HOUR/);
  assert.deepEqual(h.acts, [['lantern_hour_solo', 'start']]);
  h.run('panel'); h.run('your call'); h.run('ready');
  assert.match(h.take(), /THE BACK ROOM became/);
  assert.deepEqual(h.acts.at(-1), ['lantern_hour_solo', 'finish']);
  h.run('keep postcard');
  const pc = h.take();
  assert.match(pc, /saved in this browser only/);
  assert.ok(!/Sam/.test(pc.split('You keep a postcard')[1] || ''), 'no real or player names on the postcard by default (only fictional companions)');
  h.run('quit');
  assert.equal(h.game.mode, 'normal');
  const after = h.game.snapshot();
  assert.equal(after.score, before.score, 'no points, ever'); assert.equal(after.room, before.room, 'you are back where you were');
  assert.ok(MAX_POINTS > 0);
  h.run('postcards'); assert.match(h.take(), /Postcards \(kept in this browser only\)/);
  h.run('go to lounge'); h.run('look'); assert.match(h.take(), /the Back Room is open now/);
});

test('engine: leaving mid-way keeps the room as it was; the saved state is restored', () => {
  const h = harness();
  h.game.boot(); h.run('sam'); h.run('skip');
  h.run('lantern hour'); h.run('panel');
  const corner = h.game.state.backroom.seats[0].corner;
  h.run('quit');
  assert.equal(h.game.mode, 'normal');
  assert.equal(h.stored().backroom.done, false);
  const h2 = harness(h.stored());
  h2.game.boot(); h2.take();
  h2.run('lantern hour');
  assert.match(h2.take(), /Your lanterns are where you left them/);
  assert.equal(h2.game.state.backroom.seats[0].corner, corner);
  assert.deepEqual(h2.acts, [], 'resuming is not counted as a new start');
});

test('analytics: only the fixed activity id and steps', () => {
  assert.deepEqual(EVENTS.coop_activity.activity, ['lantern_hour_solo']);
  assert.deepEqual(clean('coop_activity', { activity: 'lantern_hour_solo', step: 'finish' }), { activity: 'lantern_hour_solo', step: 'finish' });
  assert.equal(clean('coop_activity', { activity: 'lantern_hour_solo', step: 'finish', outcome: 'cinema' }), null, 'no outcome, duration or group size');
  assert.ok(Object.values(THINGS).every((t) => !/\b(score|points)\b/i.test(t.see)));
});

test('engine: LANTERN HOUR at the introductory questions opens the Back Room, never becomes a name', () => {
  const h = harness();
  h.game.boot(); h.take();
  assert.equal(h.game.mode, 'name');
  h.run('lantern hour');
  assert.equal(h.game.mode, 'lantern');
  assert.equal(h.game.state.name, null, 'not taken as a name');
  assert.match(h.take(), /THE LANTERN HOUR/);
  h.run('quit');
  assert.equal(h.game.mode, 'name');
  assert.match(h.take(), /Back to the question: what should the characters call you/);
  h.run('sam');
  assert.equal(h.game.state.name, 'sam');
  assert.equal(h.game.mode, 'tags');
  h.run('the lantern hour');
  assert.equal(h.game.mode, 'lantern'); assert.deepEqual(h.game.state.tags, []);
  h.run('quit');
  assert.equal(h.game.mode, 'tags');
  assert.match(h.take(), /Back to the question: pick a few numbers/);
  h.run('skip');
  assert.equal(h.game.mode, 'normal');
  assert.ok(h.game.state.name === 'sam');
});

test('engine: the Lounge shows an obvious entrance, and the bookshelf still reveals it', () => {
  const h = harness();
  h.game.boot(); h.run('sam'); h.run('skip'); h.run('go to lounge'); h.take();
  h.run('look');
  const t = h.take();
  assert.match(t, /\[\[THE LANTERN HOUR →\|lantern hour\]\]/);
  assert.match(t, /\{bookshelf\}/);
  h.run('examine bookshelf');
  assert.match(h.take(), /BRING COMPANY[\s\S]*\[\[LIGHT A LANTERN\|lantern hour\]\]/);
});
