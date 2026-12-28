import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { arrivalView, createArrivalUI } from '../clubhouse/arrival-ui.js';

test('welcome shortcuts are limited to the porch name prompt and normal porch/lobby play', () => {
  assert.equal(arrivalView({ room: 'porch', mode: 'name' }).exploration, 'Enter as guest');
  assert.equal(arrivalView({ room: 'porch', mode: 'normal' }).exploration, 'Enter the lobby');
  assert.equal(arrivalView({ room: 'lobby', mode: 'normal' }).showGuestbook, true);
  for (const mode of ['tags', 'sign', 'answer', 'restart', 'cabinet', 'lantern', 'lantern-shared']) {
    assert.equal(arrivalView({ room: 'porch', mode }), null);
    assert.equal(arrivalView({ room: 'lobby', mode }), null);
  }
  assert.equal(arrivalView({ room: 'lounge', mode: 'normal' }), null);
  assert.equal(arrivalView({ room: 'lobby', mode: 'normal', eventHandoff: true }), null);
});

test('lobby calendar hint uses only available upcoming public events and prefers CharlestonHacks', () => {
  const events = { status: 'ok', all: [{ title: 'Community', when: 'Tomorrow' }, { title: 'Show & Tell', when: 'Jan 18', isCharlestonHacks: true }, { title: 'Past', when: 'Dec 1', recent: true }] };
  assert.equal(arrivalView({ room: 'lobby', mode: 'normal', events }).event, 'On the calendar: Show & Tell · Jan 18');
  assert.equal(arrivalView({ room: 'porch', mode: 'name', events }).event, '');
  for (const status of ['loading', 'unavailable']) assert.equal(arrivalView({ room: 'lobby', mode: 'normal', events: { ...events, status } }).event, '');
  assert.equal(arrivalView({ room: 'lobby', mode: 'normal', events: { status: 'partial', all: [{ title: 'Past', when: 'Dec 1', recent: true }] } }).event, '');
});

test('shortcuts use existing public actions without consuming name prompt or forcing sign-in', () => {
  const nodes = new Map();
  let click;
  const root = { querySelector(s) { if (!nodes.has(s)) nodes.set(s, {}); return nodes.get(s); }, addEventListener(type, fn) { assert.equal(type, 'click'); click = fn; } };
  let state = { room: 'porch', mode: 'name' };
  const calls = [];
  const ui = createArrivalUI({ root, read: () => state, actions: {
    events: () => calls.push('events'), guide: (intent) => calls.push(intent), newsletters: () => calls.push('newsletters'),
    guestbook: () => calls.push('guestbook'), run: c => { calls.push(c); if (c === 'enter') state = { room: 'porch', mode: 'normal' }; if (c === 'n') state = { room: 'lobby', mode: 'normal' }; },
  } });
  const press = action => click({ target: { closest: () => ({ dataset: { arrivalAction: action } }) } });
  ui.render();
  assert.equal(root.hidden, false);
  for (const action of ['meet', 'build', 'events', 'newsletters', 'guestbook']) press(action);
  assert.deepEqual(calls, ['connection', 'creation', 'events', 'newsletters']);
  assert.equal(state.mode, 'name');
  press('explore');
  ui.render();
  assert.deepEqual(calls.slice(-2), ['enter', 'n']);
  assert.equal(state.room, 'lobby');
  press('guestbook'); press('explore');
  assert.deepEqual(calls.slice(-2), ['guestbook', 'exploration']);
  state = { room: 'lobby', mode: 'lantern' };
  ui.render();
  assert.equal(root.hidden, true);
  press('explore');
  assert.deepEqual(calls.slice(-2), ['guestbook', 'exploration']);
});

test('arrival rail is initially hidden, collapsible and outside the adventure log', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8');
  assert.match(html, /<details id="arrivalRail"[^>]* open hidden>[\s\S]*?<\/details>\s*<div id="out"/);
  assert.match(app, /arrivalUI\.render\(\)/);
  assert.match(app, /newsletters: \(\) => bulletinBoard\.open\(\)/);
  assert.match(html, /clubhouse\.css\?v=20261228e/);
  assert.match(html, /app\.js\?v=20261228e/);
});

test('older cached HTML without arrival rail remains usable', () => {
  const ui = createArrivalUI({ root: null, read: () => { throw Error('not needed'); }, actions: {} });
  assert.doesNotThrow(() => ui.render());
});
