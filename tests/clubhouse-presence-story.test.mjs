// Run from the repo root: node --test tests/clubhouse-presence-story.test.mjs
// Real members inside the adventure: LOOK, entering a room, arrivals and departures.
// Synthetic snapshots only; no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createGame, CHARACTER_MARK } from '../clubhouse/engine.js';
import { createPresenceStory, lookLines, REAL_MARK } from '../clubhouse/presence-story.js';

const ROOM_NAMES = /porch|lobby|lounge|workshop|sandbox|roof|archive|cellar/i;
const say = (lines) => lines.map((parts) => parts.map((p) => (typeof p === 'string' ? p : p.real ? p.text + REAL_MARK : p.text)).join('')).join('\n');
const snap = (room, names, extra = {}) => ({ available: true, status: 'visible', shown: room, people: [{ name: 'Me', you: true }, ...names.map((name) => ({ name, you: false }))], counts: { [room]: names.length + 1 }, ...extra });
function clock() { let t = 1_000_000; return { now: () => t, tick: (ms) => { t += ms; } }; }

function game(presence) {
  const printed = [];
  let stored = null;
  let pr = presence;
  const g = createGame({
    io: { print: (i) => printed.push(i) },
    store: { load: () => null, save: (s) => { stored = JSON.parse(JSON.stringify(s)); }, clear: () => { stored = null; } },
    real: { identity: () => ({ state: 'member', name: 'Me' }), events: () => ({ status: 'unavailable', featured: null, others: [] }), needs: () => ({ status: 'unavailable', items: [] }), presence: () => pr },
    random: () => 0.3, now: () => Date.parse('2026-12-14T15:00:00Z'), clockHour: () => 10,
  });
  g.boot(); g.run('sam'); g.run('skip');
  const take = () => { const out = printed.splice(0).map((i) => i.text || (i.parts ? i.parts.map((p) => (typeof p === 'string' ? p : p.real ? p.text + REAL_MARK : p.text)).join('') : '')).join('\n'); return out; };
  take();
  return { g, take, printed, stored: () => stored, set: (p) => { pr = p; } };
}

/* ---------------- LOOK */

test('LOOK lists real members in this room with ●, alongside characters with ◇', () => {
  const h = game(snap('porch', ['Doug Hamilton', 'Descartes']));
  h.g.run('look');
  const out = h.take();
  assert.match(out, /Doug Hamilton● is here\.\nDescartes● is here\./);
  h.g.run('n'); h.g.run('w'); h.take();
  h.set(snap('lounge', ['Doug Hamilton']));
  h.g.run('look');
  const lounge = h.take();
  assert.match(lounge, /Doug Hamilton● is here\./);
  assert.match(lounge, new RegExp(`${CHARACTER_MARK}`), 'fictional characters keep ◇');
  assert.ok(!/Doug Hamilton● is here, /.test(lounge), 'no invented activity for real members');
  const real = h.printed.length; assert.equal(real, 0);
});

test('LOOK marks real names as real parts (rendered as text), never as markup or ◇', () => {
  const h = game(snap('porch', ['[[Win|restart]] {box} ((x|bbs)) Bob◇●']));
  h.g.run('look');
  const items = h.printed.splice(0);
  const part = items.flatMap((i) => i.parts || []).find((p) => p && p.real);
  assert.ok(part, 'a real part was printed');
  assert.equal(part.text, 'Win|restart box x|bbs Bob', 'brackets and both marks are stripped; it is plain text from here on');
  assert.ok(!items.some((i) => i.kind === 'text' && /Bob/.test(i.text)), 'never goes through the markup renderer');
});

test('LOOK shows nobody real unless the server shows you in this very room', () => {
  for (const pr of [
    { available: false },
    { available: true, status: 'off', people: [], counts: {} },
    { available: true, status: 'idle', people: [], counts: {} },
    { available: true, status: 'refused', reason: 'clubhouse_full', people: [], counts: {} },
    { available: true, status: 'starting', people: [], counts: {} },
    snap('lounge', ['Doug Hamilton']), // still being moved, or shown in another tab's room
  ]) {
    const h = game(pr);
    h.g.run('look');
    assert.ok(!/Doug|real members/i.test(h.take()), JSON.stringify(pr));
  }
});

test('LOOK never lists yourself, and says so plainly when presence is reconnecting', () => {
  const h = game(snap('porch', []));
  h.g.run('look');
  assert.ok(!/Me●/.test(h.take()));
  h.set({ ...snap('porch', ['Doug Hamilton']), status: 'error', reason: 'network' });
  h.g.run('look');
  const out = h.take();
  assert.match(out, /Reconnecting, so I can't confirm which real members are here right now\./);
  assert.ok(!/Doug/.test(out), 'stale names are not shown as present');
});

test('LOOK lists a crowd in one line', () => {
  assert.equal(say(lookLines(snap('roof', ['A', 'B', 'C', 'D']), 'roof')), 'Real members here: A●, B●, C●, and D●.');
});

test('real members are never saved with the adventure', () => {
  const h = game(snap('porch', ['Doug Hamilton', 'Descartes']));
  h.g.run('look'); h.g.run('n'); h.g.run('look');
  const saved = JSON.stringify(h.stored());
  assert.ok(saved && !/Doug|Descartes|Hamilton/.test(saved), saved.slice(0, 200));
  const src = readFileSync(new URL('../clubhouse/presence-story.js', import.meta.url), 'utf8');
  assert.ok(!/localStorage|sessionStorage|indexedDB|store\./.test(src), 'the story keeps nothing outside memory');
});

/* ---------------- entering, arriving, leaving */

test('entering a room describes who is actually there once the server confirms it', () => {
  const c = clock(); const s = createPresenceStory(c);
  assert.equal(say(s.observe(snap('porch', []), 'porch')), '');
  // Moved to the lobby: until the server shows us there, nothing about anybody.
  assert.equal(say(s.observe(snap('porch', ['Old Friend']), 'lobby')), '');
  assert.equal(say(s.observe(snap('lobby', ['Doug Hamilton', 'Descartes']), 'lobby')), 'Real members here: Doug Hamilton● and Descartes●.');
  assert.equal(say(s.observe(snap('lobby', ['Doug Hamilton', 'Descartes']), 'lobby')), '', 'routine polling repeats nothing');
});

test('arrivals are told once; routine polling stays quiet', () => {
  const c = clock(); const s = createPresenceStory(c);
  s.observe(snap('lounge', []), 'lounge');
  c.tick(10_000);
  assert.equal(say(s.observe(snap('lounge', ['Descartes']), 'lounge')), 'Descartes● is here now.');
  for (let i = 0; i < 30; i++) { c.tick(10_000); assert.equal(s.observe(snap('lounge', ['Descartes'], { unchanged: true }), 'lounge').length, 0); }
  c.tick(10_000);
  assert.equal(say(s.observe(snap('lounge', ['Descartes', 'Ada', 'Bo']), 'lounge')), 'Ada● and Bo● are here now.');
});

test('a departure is told only after a second check, without any destination', () => {
  const c = clock(); const s = createPresenceStory(c);
  s.observe(snap('lounge', ['Doug Hamilton']), 'lounge');
  c.tick(10_000);
  const roofNow = { ...snap('lounge', []), counts: { lounge: 1, roof: 1 } }; // a head count rises elsewhere
  assert.equal(say(s.observe(roofNow, 'lounge')), '', 'held for one more check');
  c.tick(10_000);
  const line = say(s.observe(roofNow, 'lounge'));
  assert.equal(line, 'Doug Hamilton● is no longer here.');
  assert.ok(!ROOM_NAMES.test(line), 'never says where they went');
  c.tick(10_000);
  assert.equal(say(s.observe(roofNow, 'lounge')), '');
});

test('stepping out and straight back between checks says nothing', () => {
  const c = clock(); const s = createPresenceStory(c);
  s.observe(snap('lounge', ['Doug Hamilton']), 'lounge');
  c.tick(10_000); assert.equal(say(s.observe(snap('lounge', []), 'lounge')), '');
  c.tick(10_000); assert.equal(say(s.observe(snap('lounge', ['Doug Hamilton']), 'lounge')), '');
  c.tick(10_000); assert.equal(say(s.observe(snap('lounge', ['Doug Hamilton']), 'lounge')), '');
});

test('connection failures are never departures', () => {
  const c = clock(); const s = createPresenceStory(c);
  s.observe(snap('lounge', ['Doug Hamilton', 'Descartes']), 'lounge');
  for (const status of ['error', 'paused', 'starting', 'error']) {
    c.tick(20_000);
    assert.equal(s.observe({ ...snap('lounge', []), status }, 'lounge').length, 0, status);
  }
  c.tick(10_000);
  assert.equal(say(s.observe(snap('lounge', ['Doug Hamilton', 'Descartes']), 'lounge')), '', 'same people after reconnecting: nothing to say');
  // Missing in one check, then a failure, then back: still nothing.
  c.tick(10_000); s.observe(snap('lounge', ['Descartes']), 'lounge');
  c.tick(10_000); s.observe({ ...snap('lounge', []), status: 'error' }, 'lounge');
  c.tick(10_000);
  const back = say(s.observe(snap('lounge', ['Descartes']), 'lounge'));
  assert.equal(back, 'Reconnected. Real members here now: Descartes●.');
  assert.ok(!/no longer|left/.test(back), 'the outage is not reported as anyone leaving');
});

test('moving to another room never reports the old room\'s members as leaving', () => {
  const c = clock(); const s = createPresenceStory(c);
  s.observe(snap('lounge', ['Doug Hamilton']), 'lounge');
  c.tick(500);
  assert.equal(say(s.observe(snap('lounge', ['Doug Hamilton']), 'lobby')), ''); // in-flight answer for the old room
  c.tick(500);
  assert.equal(say(s.observe(snap('lobby', []), 'lobby')), '');
  c.tick(10_000);
  assert.equal(say(s.observe(snap('lobby', []), 'lobby')), '');
});

test('turning presence off, idling or a refusal ends the story quietly; the next visit starts fresh', () => {
  const c = clock(); const s = createPresenceStory(c);
  s.observe(snap('roof', ['Ada']), 'roof');
  for (const status of ['off', 'idle', 'refused', 'unavailable']) {
    assert.equal(s.observe({ available: true, status, people: [], counts: {} }, 'roof').length, 0);
  }
  assert.equal(s.observe({ available: false }, 'roof').length, 0);
  assert.equal(say(s.observe(snap('roof', ['Ada']), 'roof')), 'Real members here: Ada●.');
});

test('flapping members get at most one line per cooldown, and the last word is still true', () => {
  const c = clock(); const s = createPresenceStory({ ...c, cooldownMs: 60_000 });
  s.observe(snap('lounge', []), 'lounge');
  const lines = [];
  const step = (names) => { c.tick(10_000); lines.push(say(s.observe(snap('lounge', names), 'lounge'))); };
  step(['Bo']); // arrives
  step([]); step([]); // gone, confirmed, but within the cooldown: held
  step(['Bo']); step([]); step([]); step([]); step([]); step([]); step([]); step([]);
  const said = lines.filter(Boolean);
  assert.equal(said[0], 'Bo● is here now.');
  assert.equal(said[said.length - 1], 'Bo● is no longer here.', 'the held departure is told once the cooldown ends');
  assert.ok(said.length <= 2, said.join(' | '));
});

test('two members with the same name are counted separately', () => {
  const c = clock(); const s = createPresenceStory(c);
  s.observe(snap('lobby', ['Alex']), 'lobby');
  c.tick(10_000);
  assert.equal(say(s.observe(snap('lobby', ['Alex', 'Alex']), 'lobby')), 'Alex● is here now.');
  c.tick(70_000); s.observe(snap('lobby', ['Alex']), 'lobby');
  c.tick(10_000);
  assert.equal(say(s.observe(snap('lobby', ['Alex']), 'lobby')), 'Alex● is no longer here.');
});

test('the story only reads snapshots: no requests, timers or polling of its own', () => {
  const src = readFileSync(new URL('../clubhouse/presence-story.js', import.meta.url), 'utf8');
  assert.ok(!/rpc|fetch|setTimeout|setInterval|supabase|XMLHttpRequest|WebSocket/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));
  const app = readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8');
  assert.match(app, /onChange: \(\) => \{ renderSide\(\); narrate\(\); \}/, 'driven by the existing presence controller');
});

test('coming back from a background tab or from offline says so, not "Reconnected"', () => {
  for (const [away, status, word] of [['hidden', 'paused', 'Welcome back.'], ['offline', 'paused', 'Back online.'], [null, 'error', 'Reconnected.']]) {
    const c = clock(); const s = createPresenceStory(c);
    s.observe(snap('lounge', ['Doug Hamilton', 'Descartes']), 'lounge');
    c.tick(10_000); s.observe({ ...snap('lounge', []), status, away }, 'lounge');
    c.tick(10_000); s.observe({ ...snap('lounge', []), status: 'starting', away: null }, 'lounge');
    c.tick(10_000);
    assert.equal(say(s.observe(snap('lounge', ['Descartes']), 'lounge')), `${word} Real members here now: Descartes●.`, String(away || status));
  }
  const c = clock(); const s = createPresenceStory(c);
  s.observe(snap('lounge', ['Doug Hamilton']), 'lounge');
  s.observe({ ...snap('lounge', []), status: 'paused', away: 'hidden' }, 'lounge');
  assert.equal(say(s.observe(snap('lounge', []), 'lounge')), 'Welcome back. No other real members are here right now.');
});
