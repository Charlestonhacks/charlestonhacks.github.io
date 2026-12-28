import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { arrivalView, createArrivalUI } from '../clubhouse/arrival-ui.js';

test('welcome shortcuts are limited to the porch name prompt and normal porch/lobby play', () => {
  assert.equal(arrivalView({ room: 'porch', mode: 'name' }).exploration, 'Enter as guest');
  assert.equal(arrivalView({ room: 'porch', mode: 'normal' }).exploration, 'Enter the lobby');
  assert.deepEqual(arrivalView({ room: 'porch', mode: 'name' }).visibleActions, ['explore', 'meet', 'events']);
  assert.deepEqual(arrivalView({ room: 'lobby', mode: 'normal' }).visibleActions, ['guestbook', 'build', 'events', 'newsletters']);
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
  assert.deepEqual(calls, ['connection', 'events']);
  assert.equal(nodes.get('[data-arrival-action="build"]').hidden, true);
  assert.equal(nodes.get('[data-arrival-action="newsletters"]').hidden, true);
  assert.equal(state.mode, 'name');
  press('explore');
  ui.render();
  assert.deepEqual(calls.slice(-2), ['enter', 'n']);
  assert.equal(state.room, 'lobby');
  assert.equal(nodes.get('[data-arrival-action="explore"]').hidden, true);
  assert.equal(nodes.get('[data-arrival-action="newsletters"]').hidden, false);
  press('guestbook'); press('newsletters'); press('explore'); press('meet');
  assert.deepEqual(calls.slice(-2), ['guestbook', 'newsletters']);
  state = { room: 'lobby', mode: 'lantern' };
  ui.render();
  assert.equal(root.hidden, true);
  press('explore');
  assert.deepEqual(calls.slice(-2), ['guestbook', 'newsletters']);
});

test('arrival rail is initially hidden, collapsible and outside the adventure log', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8');
  assert.match(html, /<details id="arrivalRail"[^>]* open hidden>[\s\S]*?<\/details>\s*<div id="out"/);
  assert.match(app, /arrivalUI\.render\(\)/);
  assert.match(app, /newsletters: \(\) => bulletinBoard\.open\(\)/);
  assert.match(html, /clubhouse\.css\?v=20261228h/);
  assert.match(html, /app\.js\?v=20261228h/);
});

test('older cached HTML without arrival rail remains usable', () => {
  const ui = createArrivalUI({ root: null, read: () => { throw Error('not needed'); }, actions: {} });
  assert.doesNotThrow(() => ui.render());
});

test('room map has purpose labels, secondary trophies expand on request, and mobile exposes Rooms', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8');
  assert.match(app, /roomPurpose = .*porch: 'Welcome'.*lobby: 'News & events'.*lounge: 'Connect'.*workshop: 'Build'.*sandbox: 'Experiment'.*roof: 'Discover'/);
  assert.match(html, /id="panelBtn"[^>]*>Rooms<\/button>/);
  assert.match(html, /<details class="box real" id="trophyBox">\s*<summary id="trophyTitle">/);
  assert.match(app, /\$\('#trophyBox'\)\.open = true/);
});

test('join-in choices are real, identity-aware and use existing workflows', () => {
  const visitor = arrivalView({ room: 'lobby', mode: 'normal' });
  const member = arrivalView({ room: 'lobby', mode: 'normal', member: true });
  assert.equal(visitor.title, 'HOST · Join in');
  assert.equal(visitor.labels.guestbook, 'Say hello');
  assert.equal(visitor.hints.guestbook, 'Guestbook · member sign-in');
  assert.equal(visitor.hints.build, 'Browse public community needs');
  assert.equal(member.hints.build, 'Browse real projects');
  assert.equal(member.hints.guestbook, 'Introduce yourself or ask a question');
  assert.deepEqual(visitor.visibleActions, member.visibleActions);
  const app = readFileSync(new URL('../clubhouse/app.js', import.meta.url), 'utf8');
  assert.match(app, /guestbook: \(\) => guestbook\.open\(\{ via: 'panel', compose: true \}\)/);
});

test('build starts with deliberate navigation and opens only the appropriate real list', () => {
  for (const [member, advance] of [[false, true], [true, true], [false, false]]) {
    let state = { room: 'lobby', mode: 'normal', member };
    const calls = [];
    let click;
    const root = { querySelector: () => ({}), addEventListener: (_, fn) => { click = fn; } };
    createArrivalUI({ root, read: () => state, actions: {
      run: c => { calls.push(c); if (advance && c === 'go to workshop') state = { ...state, room: 'workshop' }; },
    } });
    click({ target: { closest: () => ({ dataset: { arrivalAction: 'build' } }) } });
    assert.deepEqual(calls, advance ? ['go to workshop', member ? 'projects' : 'needs'] : ['go to workshop']);
  }
});
