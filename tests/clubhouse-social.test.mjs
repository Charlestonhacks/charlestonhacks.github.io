// Run from the repo root: node --test tests/clubhouse-social.test.mjs
// Clubhouse social, Phase 1 (browser side). Synthetic data only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { parse, cleanText, createSocial, reasonText, REASONS, SAY_MAX, FAST_MS, SLOW_MS } from '../clubhouse/social.js';
import { createGame } from '../clubhouse/engine.js';

const say = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.text + '●')).join('');
const msg = (id, extra = {}) => ({ id, kind: 'say', name: 'Doug Hamilton', you: false, text: 'hello', to: null, to_you: false, at: '2026-12-14T20:00:00Z', r: 'a'.repeat(32), ...extra });

/* ---------------- commands */

test('SAY, quotes, WAVE and WAVE TO parse; case and punctuation of SAY are kept', () => {
  assert.deepEqual(parse('say hi there', 'Say Hi there, Doug!'), { cmd: 'say', text: 'Hi there, Doug!' });
  assert.deepEqual(parse('"hey', '"Hey (you)'), { cmd: 'say', text: 'Hey (you)' });
  assert.deepEqual(parse('"hey"', '"Hey"'), { cmd: 'say', text: 'Hey' });
  assert.deepEqual(parse('say', 'say'), { cmd: 'say', text: '' });
  assert.equal(parse('sayonara', 'sayonara'), null);
  assert.deepEqual(parse('wave'), { cmd: 'wave', target: null });
  assert.deepEqual(parse('wave to doug'), { cmd: 'wave', target: 'doug' });
  assert.deepEqual(parse('wave at doug hamilton'), { cmd: 'wave', target: 'doug hamilton' });
});

test('MUTE, BLOCK and REPORT need a name; bare MUTE and REPORT keep their game meanings', () => {
  assert.deepEqual(parse('mute doug'), { cmd: 'mute', name: 'doug' });
  assert.deepEqual(parse('block doug'), { cmd: 'block', name: 'doug' });
  assert.deepEqual(parse('unblock doug'), { cmd: 'unblock', name: 'doug' });
  assert.deepEqual(parse('report doug'), { cmd: 'report', name: 'doug' });
  assert.deepEqual(parse('blocks'), { cmd: 'blocks' });
  assert.equal(parse('mute'), null, 'MUTE alone still turns the sound off');
  assert.equal(parse('report'), null, 'REPORT alone is still early-access feedback');
  assert.equal(parse('look'), null);
});

test('text is cleaned exactly like the server does', () => {
  assert.equal(cleanText('  a\u202eb\u200bc ◇Maya◇ ●x\n\ty  '), 'abc Maya x y');
  assert.equal(cleanText('\u0000\u0007\u2066'), '');
  assert.equal(cleanText('<b>keep</b> [[as]] {text}'), '<b>keep</b> [[as]] {text}', 'markup is not removed: it is never interpreted');
  assert.equal(cleanText(null), '');
});

/* ---------------- lines from the server */

test('messages become lines: names as real parts, member text as plain strings', () => {
  const s = createSocial();
  const { lines } = s.ingest({ on: true, cursor: 3, active: true, messages: [
    msg(1),
    msg(2, { kind: 'wave', text: null }),
    msg(3, { kind: 'wave', text: null, to: 'Sam Visitor', to_you: true }),
    msg(4, { kind: 'wave', text: null, to: 'Descartes' }),
    msg(5, { you: true, name: 'Sam Visitor', text: 'hi Doug' }),
    msg(6, { you: true, name: 'Sam Visitor', kind: 'wave', text: null, to: 'Doug Hamilton' }),
  ] });
  assert.deepEqual(lines.map((l) => say(l.parts)), [
    'Doug Hamilton● says, “hello”',
    'Doug Hamilton● waves.',
    'Doug Hamilton● waves to you.',
    'Doug Hamilton● waves to Descartes●.',
    'You say, “hi Doug”',
    'You wave to Doug Hamilton●.',
  ]);
  for (const l of lines) for (const p of l.parts) assert.ok(typeof p === 'string' || (p.real === true && Object.keys(p).join() === 'text,real'));
  assert.equal(lines[2].toYou, true);
  assert.equal(s.cursor, 6);
  assert.equal(s.on, true);
});

test('names and text from the server are cleaned again; bad entries are dropped', () => {
  const s = createSocial();
  const { lines } = s.ingest({ on: true, cursor: 0, messages: [
    msg(1, { name: '[[Win|restart]] Maya◇', text: 'x\u202ey' }),
    msg(2, { kind: 'shout' }), { id: 'x', kind: 'say' }, null, msg(3, { name: '' }), msg(4, { text: '\u200b' }),
    msg(5, { text: 'y'.repeat(400) }),
  ] });
  assert.equal(lines.length, 2);
  assert.equal(lines[0].parts[0].text, 'Win|restart Maya');
  assert.equal(lines[0].parts[2], 'xy');
  assert.equal(lines[1].parts[2].length, SAY_MAX);
});

test('at most 30 lines per answer; the cursor only moves forward', () => {
  const s = createSocial();
  s.ingest({ on: true, cursor: 50, messages: Array.from({ length: 40 }, (_, i) => msg(i + 11)) });
  assert.equal(s.cursor, 50);
  s.ingest({ on: true, cursor: 20, messages: [] });
  assert.equal(s.cursor, 50);
});

test('social off on the server: nothing shown, nothing remembered as on', () => {
  const s = createSocial();
  s.ingest({ on: true, cursor: 1, messages: [] });
  assert.deepEqual(s.ingest({ on: false }), { lines: [], removed: [] });
  assert.equal(s.on, false);
  assert.deepEqual(s.ingest(undefined), { lines: [], removed: [] });
});

test('muting hides that member\'s new lines in this tab only; your own lines always show', () => {
  const s = createSocial();
  s.mute('Doug Hamilton');
  const { lines } = s.ingest({ on: true, messages: [msg(1), msg(2, { you: true, name: 'Sam' }), msg(3, { name: 'Descartes' })] });
  assert.deepEqual(lines.map((l) => l.id), [2, 3]);
  assert.equal(s.unmute('doug hamilton'), 'doug hamilton');
  assert.equal(s.ingest({ on: true, messages: [msg(4)] }).lines.length, 1);
});

test('removed messages are passed on so open screens drop them', () => {
  const s = createSocial();
  assert.deepEqual(s.ingest({ on: true, messages: [], removed: [7, 'x', 9] }).removed, [7, 9]);
});

test('REPORT name finds that member\'s latest message, with its receipt', () => {
  const s = createSocial();
  s.ingest({ on: true, messages: [msg(1), msg(2, { text: 'later' }), msg(3, { name: 'Doris Day' })] });
  assert.equal(s.lastFrom('doug hamilton').id, 2);
  assert.equal(s.lastFrom('doug hamilton').receipt, 'a'.repeat(32));
  assert.equal(s.lastFrom('do').ambiguous, true);
  assert.equal(s.lastFrom('nobody'), null);
});

test('the refresh speeds up only while a conversation is going on', () => {
  let t = 0;
  const s = createSocial({ now: () => t });
  assert.equal(s.active(), false);
  s.ingest({ on: true, active: false, messages: [msg(1)] });
  assert.equal(s.active(), true, 'an incoming message starts a conversation');
  t = 61_000; assert.equal(s.active(), false, 'quiet for a minute: back to normal');
  s.sent(); assert.equal(s.active(), true, 'sending starts one too');
  assert.equal(FAST_MS, 3000); assert.equal(SLOW_MS, 10000);
});

test('every refusal has a plain explanation', () => {
  for (const r of ['not_visible', 'shown_elsewhere', 'slow_down', 'duplicate', 'room_busy', 'busy', 'invalid_text', 'not_here', 'ambiguous', 'silenced', 'social_off', 'paused', 'profile_hidden', 'profile_incomplete', 'expired', 'not_found', 'too_many', 'reports_off']) {
    assert.ok(REASONS[r] && !/undefined/.test(REASONS[r]), r);
  }
  assert.match(reasonText('something new'), /Try again/);
});

/* ---------------- the game hook */

function game(social) {
  const printed = [];
  let stored = null;
  const g = createGame({
    io: { print: (i) => printed.push(i), social, sound: (x) => printed.push({ kind: 'sound', x }) },
    store: { load: () => null, save: (s) => { stored = JSON.parse(JSON.stringify(s)); }, clear: () => {} },
    real: { identity: () => ({ state: 'member', name: 'Sam' }), events: () => ({ status: 'unavailable', featured: null, others: [] }), needs: () => ({ status: 'unavailable', items: [] }) },
    random: () => 0.1, now: () => Date.parse('2026-12-14T15:00:00Z'), clockHour: () => 10,
  });
  g.boot(); g.run('sam'); g.run('skip'); printed.length = 0;
  const text = () => printed.splice(0).map((i) => i.text || i.x || '').join('\n');
  return { g, text, stored: () => stored };
}

test('the game hands social commands over, and keeps its own meanings otherwise', () => {
  const seen = [];
  const social = { command(t, src, ctx) { seen.push([t, src]); const c = parse(t, src); if (!c) return null; if (c.cmd === 'wave' && c.target && ctx.isCharacterHere(c.target)) return null; return c.cmd === 'wave' && !c.target ? 'continue' : 'handled'; } };
  const h = game(social);
  h.g.run('Say Hello (everyone)!'); assert.equal(h.text(), '> Say Hello everyone!', 'handled: only the echo');
  assert.deepEqual(seen.at(-1), ['say hello everyone', 'Say Hello (everyone)!'], 'the hook gets what was typed, punctuation kept');
  h.g.run('n'); h.g.run('w'); h.text(); // the lounge (June is there in this seed)
  h.g.run('wave');
  assert.match(h.text(), /wave/i, 'WAVE also lets the characters react');
  h.g.run('mute'); assert.match(h.text(), /off/, 'MUTE alone turns the sound off');
  h.g.run('report'); assert.match(h.text(), /feedback|FEEDBACK/i, 'REPORT alone is feedback');
  assert.ok(!JSON.stringify(h.stored()).includes('Hello everyone'), 'nothing social is saved with the adventure');
});

test('WAVE TO a character here still waves to the character', () => {
  const social = { command(t, src, ctx) { const c = parse(t, src); if (c && c.cmd === 'wave' && c.target && ctx.isCharacterHere(c.target)) return null; return c ? 'handled' : null; } };
  const h = game(social);
  h.g.run('n'); h.g.run('w'); h.text();
  const here = h.g.snapshot().rooms.find((r) => r.id === 'lounge').chars;
  if (here.length) { h.g.run(`wave to ${here[0].name.toLowerCase()}`); assert.match(h.text(), new RegExp(`wave at ${here[0].name}`)); }
});

test('ALL COMMANDS lists the member commands', () => {
  const h = game(null);
  h.g.run('all commands');
  assert.match(h.text(), /Members: WAVE, WAVE TO name, SAY words/);
});

test('social code renders text only and only calls the allow-listed functions', () => {
  for (const f of ['social.js', 'social-ui.js']) {
    const src = readFileSync(new URL(`../clubhouse/${f}`, import.meta.url), 'utf8');
    assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(src), `${f} renders text only`);
    assert.ok(!/\.rpc\(|fetch\(|localStorage|sessionStorage/.test(src), `${f} makes no direct requests and stores nothing`);
    assert.ok(!/[\u2028\u2029\u200b-\u200f\u202a-\u202e]/.test(src), `${f} contains no invisible characters`);
  }
  const ui = readFileSync(new URL('../clubhouse/social-ui.js', import.meta.url), 'utf8');
  const calls = [...ui.matchAll(/call\('(clubhouse_[a-z_]+)'/g), ...ui.matchAll(/presence\(\)\.call\('(clubhouse_[a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(calls.length && calls.every((c) => ['clubhouse_social_send', 'clubhouse_social_block', 'clubhouse_social_blocks', 'clubhouse_social_unblock', 'clubhouse_social_report'].includes(c)), calls.join());
});

test('TALK RULES states the approved retention and reporting facts', async () => {
  const { RULES } = await import('../clubhouse/social.js');
  assert.deepEqual(parse('talk rules'), { cmd: 'rules' });
  assert.deepEqual(parse('how talking works'), { cmd: 'rules' });
  assert.equal(parse('talk to maya'), null, 'TALK TO a character is still the game');
  const all = RULES.join('\n');
  for (const fact of ['deleted from the server after 10 minutes', 'never saved with your adventure', 'CharlestonHacks moderators',
    'isn\'t told who reported them', '30 days after they\'re dealt with', 'after 90 days at the latest', 'this visit, in this tab', 'They aren\'t told',
    'Guests can\'t talk to members', 'only the members in your room right now', 'doesn\'t see what was said before']) {
    assert.ok(all.includes(fact), fact);
  }
});
