// What is on the Clubhouse's cards (clubhouse/rooms.js), and the two things to make, with a tiny stand-in page and made-up data.
// How they look and feel is exercised in a browser by clubhouse_home_preview.py. Run: node --test tests/clubhouse-rooms.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRooms, eventCard, needAction, copyText } from '../clubhouse/rooms.js';
import { KINDS, COLORS, SIZE, blank, encode, decode, linkTo, noteFor, pieceIn, pieceAt, ideaFor, createPlayer, mood, isLate, STEPS, BAND, SOUNDS } from '../clubhouse/making.js';

import { places, ON_MAP } from '../clubhouse/yarn-map.js';

class Node {
  constructor(tag = 'div') { this.tag = tag; this.kids = []; this.on = {}; this.hidden = false; this.value = ''; this.own = ''; this.dataset = {}; this.classList = { toggle() {} }; }
  append(...k) { this.kids.push(...k); } replaceChildren(...k) { this.kids = k; this.own = ''; }
  set textContent(v) { this.own = v; this.kids = []; } get textContent() { return this.own + this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(' '); }
  addEventListener(t, f) { this.on[t] = f; } setAttribute(k, v) { this[k] = v; } focus() {} remove() {}
  find(tag) { return this.kids.flatMap((k) => (typeof k === 'string' ? [] : [...(k.tag === tag ? [k] : []), ...k.find(tag)])); }
  querySelectorAll(tag) { return this.find(tag); }
  querySelector(tag) { return this.find(tag)[0] || null; }
  press(type = 'click') { return this.on[type]({ preventDefault() {} }); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const later = () => { let yes, no; const p = new Promise((a, b) => { yes = a; no = b; }); return { p, yes, no }; };
const note = (id, text, extra = {}) => ({ id, ts: `2026-12-${10 + id}`, at: id * 1000, name: 'Grace', text, verified: true, mine: false, ...extra });
const ADA = { state: 'member', userId: 'u1', name: 'Ada' };

function setup({ identity = ADA, notes = {}, events, needs, people, pages } = {}) {
  const byId = {}; const counts = []; const page = { id: identity, asked: 0, home: 0, framed: null, said: '' };
  const doc = { createElement: (t) => new Node(t), createElementNS: (_n, t) => new Node(t), getElementById: (id) => (byId[id] ||= new Node()), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} };
  const calls = { latest: 0, post: [] };
  const data = { latest: async () => ({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First'), note(2, 'Second')], more: false }), older: async () => null, art: async () => [], reset() {}, post: async (t) => ({ ok: true, entry: note(9, t, { mine: true }) }), ...notes };
  const rooms = createRooms({
    doc, identity: () => page.id, events: () => events || { status: 'loading' }, ...(needs ? { needs: () => needs } : {}), people: people || (async () => null), fetchPage: pages || (async () => { throw new Error('no network'); }), getClient: async () => { throw new Error('no network'); }, onSignIn: () => { page.asked += 1; },
    onEvent: (...a) => counts.push(a), notes: { ...data, latest: (...a) => { calls.latest += 1; return data.latest(...a); }, post: (...a) => { calls.post.push(a); return data.post(...a); } },
    making: { hanging: (text) => { const p = pieceIn(text); return p && Object.assign(new Node('figure'), { own: `[${p.kind}]` }); }, tile: (text) => { const p = pieceIn(text); return p && Object.assign(new Node('button'), { own: `<${p.kind}>` }); }, frame: (newest, said) => { page.framed = newest.map((n) => n.text); page.said = said; return newest.find((n) => pieceIn(n.text)?.kind === 'paint') || null; }, enter() {}, forget() {} },
  });
  const $ = doc.getElementById;
  const become = (id) => { page.id = id; rooms.identityChanged(); };
  const write = async (t) => { $('loungeText').value = t; $('loungeForm').press('submit'); await tick(); };
  return { rooms, $, page, counts, calls, become, write };
}

test('the Lounge shows notes newest first, and reads nothing for a visitor', async () => {
  const a = setup(); a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  assert.match(a.$('loungeNotes').textContent, /Second.*First/);
  assert.deepEqual(a.counts, [['guestbook_open', { via: 'panel' }]]);
  const v = setup({ identity: { state: 'visitor' } }); v.rooms.identityChanged(); v.rooms.enter('lounge'); await tick();
  assert.equal(v.calls.latest, 0); assert.deepEqual(v.counts, []);
});

test('posting adds the note once and clears the box; an unclear answer keeps the words', async () => {
  const a = setup(); a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  await a.write('Hello all');
  assert.match(a.$('loungeNotes').textContent, /^You|Hello all.*Second/); assert.equal(a.$('loungeText').value, '');
  assert.deepEqual(a.calls.post, [['Hello all', { userId: 'u1', name: 'Ada' }]]);
  assert.deepEqual(a.counts.at(-1), ['guestbook_post'], 'nothing about the note is counted');
  const b = setup({ notes: { post: async () => ({ ok: false, why: 'unknown' }) } }); b.rooms.identityChanged(); b.rooms.enter('lounge'); await tick();
  await b.write('Maybe'); assert.equal(b.$('loungeText').value, 'Maybe'); assert.match(b.$('loungeStatus').textContent, /may or may not/);
});

test('a note can be written before the list arrives, or after it failed; an unconfirmed writer is told', async () => {
  const say = async (me) => { const a = setup({ notes: { latest: async () => { throw new Error('down'); }, me } }); a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick(); await a.write('Hello'); await tick(); return a; };
  const a = await say(async () => ({ userId: 'u1', name: 'Ada' })); assert.deepEqual(a.calls.post, [['Hello', { userId: 'u1', name: 'Ada' }]]); assert.match(a.$('loungeNotes').textContent, /Hello/);
  for (const [me, says] of [[async () => null, /Sign in/], [async () => { throw new Error('down'); }, /nothing was posted/]]) { const b = await say(me); assert.equal(b.calls.post.length, 0); assert.match(b.$('loungeStatus').textContent, says); assert.equal(b.$('loungeText').value, 'Hello'); }
});

test('a note posted while the list was being read again is not lost from it', async () => {
  const slow = later(); let n = 0;
  const a = setup({ notes: { latest: () => (n++ ? slow.p : Promise.resolve({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false })) } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  a.rooms.enter('paint'); a.rooms.enter('lounge'); await a.write('During');
  slow.yes({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false }); await tick();
  assert.match(a.$('loungeNotes').textContent, /During.*First/);
});

test('coming back to an opened-up list drops a note that was removed, however old', async () => {
  const a = setup({ notes: { latest: async () => ({ who: { userId: 'u1', name: 'Ada' }, entries: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => note(n, 'Note ' + n)), more: false }), span: async (from) => { assert.equal(from.id, 1); return { who: { userId: 'u1', name: 'Ada' }, entries: [2, 3, 4, 5, 6, 7, 8, 9].map((n) => note(n, 'Note ' + n)), complete: true }; } } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  assert.doesNotMatch(a.$('loungeNotes').textContent, /Note 1/, 'the newest eight first'); a.$('loungeMore').press(); assert.match(a.$('loungeNotes').textContent, /Note 1/);
  a.rooms.enter('paint'); a.rooms.enter('lounge'); await tick();
  assert.match(a.$('loungeNotes').textContent, /Note 2/); assert.doesNotMatch(a.$('loungeNotes').textContent, /Note 1/);
});

test('older notes that arrive while the list is being read again stay in it', async () => {
  const slow = later(); const who = { userId: 'u1', name: 'Ada' };
  const a = setup({ notes: { latest: async () => ({ who, entries: [3, 4].map((n) => note(n, 'Note ' + n)), more: true }), older: async () => ({ who, entries: [1, 2].map((n) => note(n, 'Note ' + n)), more: false }), span: () => slow.p } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick(); a.$('loungeMore').press();
  a.rooms.enter('paint'); a.rooms.enter('lounge'); a.$('loungeMore').press(); await tick();
  slow.yes({ who, entries: [note(4, 'Note 4')], complete: true }); await tick();
  const shown = a.$('loungeNotes').textContent; assert.match(shown, /Note 4.*Note 2.*Note 1/); assert.doesNotMatch(shown, /Note 3/, 'and the removed one still goes');
});

test('a failed read says so and keeps what was there; it is never "no notes"', async () => {
  let down = true;
  const a = setup({ notes: { latest: async () => { if (down) throw new Error('down'); return { who: { userId: 'u1', name: 'Ada' }, entries: [], more: false }; } } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  assert.match(a.$('loungeStatus').textContent, /couldn't be read.*Try again/);
  down = false; a.$('loungeStatus').find('button')[0].press(); await tick();
  assert.match(a.$('loungeStatus').textContent, /Nothing here yet/);
});

test('a sign-in check that fails for a moment does not throw the draft away', async () => {
  const a = setup(); a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  a.$('loungeText').value = 'Half a thought';
  a.become({ state: 'checking' }); a.become({ state: 'unknown' }); a.become(ADA); await tick();
  assert.equal(a.$('loungeText').value, 'Half a thought');
});

test('a picture or a tune survives the trip through a link and a note, exactly', () => {
  for (const kind of ['paint', 'tune']) {
    const squares = blank(kind).map((_, i) => (i * 5) % (kind === 'paint' ? COLORS.length : 2)); const code = encode(kind, squares);
    assert.equal(code.length, KINDS[kind].length); assert.deepEqual(decode(kind, code), squares);
    const note = noteFor(kind, squares); assert.ok(note.length <= 500, 'fits the Guestbook'); assert.deepEqual(pieceIn(note), { kind, squares, code, words: '' });
    assert.equal(pieceIn(`For Ada ${linkTo(kind, squares)} enjoy`).words, 'For Ada  enjoy');
    assert.deepEqual(pieceAt(`#${kind}=${code}`), { kind, squares });
    for (const bad of [code.slice(1), code + 'A', code.slice(0, -1) + '!', '']) assert.equal(decode(kind, bad), null, bad);
    assert.equal(pieceIn(linkTo(kind, blank(kind))), null, 'an empty one is just a link');
  }
  assert.equal(decode('tune', 'AAAAAAAAAAB'), null, 'leftover bits make it a different code for the same tune');
  assert.equal(pieceIn('see https://example.org/clubhouse/#paint=' + 'B'.repeat(72)), null, 'only this site\'s links'); assert.equal(pieceAt('#paint'), null);
  assert.equal(SIZE * SIZE, KINDS.paint.squares);
  const monday = Date.parse('2027-01-04T12:00:00Z'); assert.equal(ideaFor('paint', monday), ideaFor('paint', monday + 6 * 86400000)); assert.notEqual(ideaFor('paint', monday), ideaFor('paint', monday + 7 * 86400000));
});

test('the band plays only the squares\' own notes, so no square can clash with its chords', () => {
  const name = (hz) => ((Math.round(12 * Math.log2(hz / 261.63)) % 12) + 12) % 12; const ours = new Set(SOUNDS.filter((s) => s.hz).map((s) => name(s.hz)));
  assert.equal(BAND.length, 4); for (const b of BAND) { for (const hz of b.chord) assert.ok(ours.has(name(hz)), `${hz}`); for (const n of ours) assert.ok(![1, 6].includes((n - name(b.bass) + 12) % 12), `${n} over ${b.bass}`); }
});

test('the band grows with the squares, steps away for two bars in sixteen, and eases off at night', () => {
  const grid = (n) => blank('tune').map((_, i) => (i < n ? 1 : 0)); const drums = (n) => Array.from({ length: 16 }, (_, bar) => mood(grid(n), bar * STEPS).drums);
  assert.ok(drums(3).every((d) => !d)); assert.deepEqual(drums(4).map((d, i) => (d ? null : i)).filter((i) => i !== null), [12, 13]);
  assert.equal(mood(grid(8), 0).full, false); assert.equal(mood(grid(9), 0).full, true); assert.equal(mood(grid(9), 13 * STEPS + 7).roll, true);
  assert.deepEqual([21, 22, 3, 5, 12].map(isLate), [false, true, true, false, false]);
});

test('a tune left on works further ahead when out of sight, and never rushes to catch up', async () => {
  const param = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} }; let starts = 0;
  const node = () => ({ gain: param, frequency: param, connect() {}, disconnect() {}, start() { starts += 1; }, stop() {} }); let ctx; let tick; const later = [];
  class Ctx { constructor() { ctx = this; this.currentTime = 0; this.state = 'running'; this.sampleRate = 100; } createGain() { return node(); } createOscillator() { return node(); } createBufferSource() { return node(); } createBiquadFilter() { return node(); } createBuffer() { return { getChannelData: () => [] }; } async resume() { if (this.wakes) this.state = 'running'; } }
  const win = { document: { hidden: false }, AudioContext: Ctx, setInterval: (f) => { tick = f; return 1; }, clearInterval() {}, setTimeout: (f) => { later.push(f); return later.length; }, clearTimeout() {} };
  const p = createPlayer({ win, hour: () => 12 }); const squares = blank('tune').fill(1); const count = () => { const was = starts; tick(); return starts - was; };
  p.play(() => squares); const near = count(); win.document.hidden = true; const far = count(); assert.ok(far > near * 8, `${near} then ${far}`);
  win.document.hidden = false; ctx.currentTime = 600; assert.ok(count() <= near * 2, 'ten minutes asleep is not ten minutes of notes at once');
  ctx.state = 'interrupted'; ctx.wakes = true; await p.wake(); assert.equal(p.playing(), true); ctx.state = 'interrupted'; ctx.wakes = false; await p.wake(); assert.equal(p.playing(), false, 'if it cannot start again, Play says so');
});

test('a tune is heard on a phone set to silent, and only while it plays', () => {
  const param = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime(v) { faded.push(v); } }; const faded = []; let cut = 0; const node = () => ({ gain: param, frequency: param, connect() {}, disconnect() { cut += 1; }, start() {}, stop() {} });
  const audioSession = { type: 'auto' }; const at = [];
  class Ctx { constructor() { at.push(audioSession.type); this.currentTime = 0; this.state = 'running'; } createGain() { return node(); } createOscillator() { return node(); } }
  const win = { navigator: { audioSession }, AudioContext: Ctx, setInterval: () => 1, clearInterval() {}, setTimeout: (f) => { later.push(f); return later.length; }, clearTimeout: (n) => { later[n - 1] = null; } }; const later = []; const wait = () => later.splice(0).forEach((f) => f?.());
  const p = createPlayer({ win }); assert.equal(audioSession.type, 'auto', 'nothing changes until someone presses');
  assert.equal(p.play(() => blank('tune')), true); assert.deepEqual(at, ['playback'], 'said before sound starts'); assert.equal(audioSession.type, 'playback');
  p.play(() => blank('tune')); assert.equal(audioSession.type, 'playback', 'still, when another starts'); p.stop(); assert.equal(audioSession.type, 'auto');
  p.touch(0); assert.equal(audioSession.type, 'playback'); p.stop(); assert.equal(audioSession.type, 'auto', 'leaving the room gives it back');
  assert.deepEqual(faded, [0, 0], 'each tune is faded when it stops or another starts'); wait(); assert.equal(cut, 2, 'and then let go');
  p.touch(0); wait(); assert.equal(audioSession.type, 'auto', 'one square gives it back by itself');
  p.touch(0); p.play(() => blank('tune')); wait(); assert.equal(audioSession.type, 'playback', 'but not from under a tune'); p.stop();
  delete win.navigator.audioSession; assert.equal(createPlayer({ win }).play(() => blank('tune')), true, 'browsers without it still play');
});

test('the Lounge shows a hung picture as itself, other notes as words, and hands the newest to the frame', async () => {
  const squares = blank('paint'); squares[5] = 3;
  const a = setup({ notes: { latest: async () => ({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'Plain words'), note(2, noteFor('paint', squares))], more: false }) } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  assert.match(a.$('loungeNotes').textContent, /\[paint\].*Plain words/); assert.doesNotMatch(a.$('loungeNotes').textContent, /https:/);
  assert.deepEqual(a.page.framed, [noteFor('paint', squares), 'Plain words']);
  const card = a.$('loungeNotes').kids[0]; a.rooms.enter('tune'); a.rooms.enter('lounge'); await tick();
  assert.equal(a.$('loungeNotes').kids[0], card, 'a card is not rebuilt, so a playing tune keeps its Stop');
});

test('a visitor sees the newest art without names, a failed read leaves the heart, and it is gone once they sign in', async () => {
  const squares = blank('paint'); squares[5] = 3; const tune = blank('tune'); tune[0] = 1; const art = [{ id: 't', text: linkTo('tune', tune), name: 'A member' }, { id: 'p', text: linkTo('paint', squares), name: 'A member' }, { id: 'x', text: 'not a piece', name: 'A member' }];
  const v = setup({ identity: { state: 'visitor' }, notes: { art: async () => art } }); v.rooms.identityChanged(); v.rooms.enter('home'); await tick();
  assert.deepEqual(v.page.framed, art.slice(0, 2).map((n) => n.text)); assert.equal(v.$('artStrip').textContent, '<tune>'); assert.equal(v.calls.latest, 0, 'and no notes are asked for');
  v.become(ADA); await tick(); assert.doesNotMatch(v.page.framed.join(' '), /#paint/);
  let down = true; const d = setup({ identity: { state: 'visitor' }, notes: { art: async () => { if (down) throw new Error('not installed'); return art; } } }); d.rooms.identityChanged(); d.rooms.enter('home'); await tick(); assert.deepEqual(d.page.framed, []);
  down = false; d.rooms.enter('lounge'); await tick(); assert.equal(d.page.framed.length, 2, 'asked again on the next card');
  art.unshift({ id: 'new', text: linkTo('tune', tune.map(() => 1)), name: 'A member' }); d.rooms.enter('paint'); d.rooms.enter('lounge'); await tick(); assert.equal(d.page.framed.length, 3, 'and on every later visit');
  let asked = 0; const m = setup({ notes: { art: async () => { asked += 1; return art; } } }); m.rooms.identityChanged(); m.rooms.enter('home'); await tick(); assert.equal(asked, 0, 'a member has the Lounge itself');
});

test('leaving a turned card turns it back, and keeps the draft', async () => {
  const a = setup(); a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick(); a.$('loungeWrite').press(); a.$('loungeText').value = 'Half a thought';
  a.rooms.enter('paint'); assert.equal(a.$('loungeCard').dataset.side, ''); assert.equal(a.$('loungeText').value, 'Half a thought');
});

test('changing account empties the Lounge and its frame, drops the draft, and ignores the old answer', async () => {
  const slow = later(); let n = 0;
  const a = setup({ notes: { latest: () => (n++ ? slow.p : Promise.resolve({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false })) } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick(); a.$('loungeText').value = 'Ada\'s draft';
  a.rooms.enter('paint'); a.rooms.enter('lounge'); a.become({ state: 'visitor' });
  slow.yes({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false }); await tick();
  assert.equal(a.$('loungeText').value, ''); assert.equal(a.$('loungeNotes').kids.length, 0); assert.deepEqual(a.page.framed, []);
});

test('Write a note opens the box for a member, leads a visitor to sign in, and waits while that is being checked', () => {
  const a = setup(); a.rooms.enter('lounge'); a.$('loungeWrite').press(); assert.equal(a.$('loungeCard').dataset.side, 'write'); assert.equal(a.page.asked, 0);
  const v = setup({ identity: { state: 'visitor' } }); v.rooms.enter('lounge'); v.$('loungeWrite').press(); assert.equal(v.page.asked, 1);
  const w = setup({ identity: { state: 'checking' } }); w.rooms.enter('lounge'); w.$('loungeWrite').press(); assert.equal(w.page.asked, 0);
  w.become(ADA); assert.equal(w.$('loungeCard').dataset.side, 'write'); assert.equal(w.page.asked, 0);
});

const e = (title, extra = {}) => ({ title, when: 'Fri, Jan 8', location: 'Library', link: 'https://example.org/' + title, linkLabel: 'RSVP', ...extra });
test('the one event is the next CharlestonHacks one, never a past one', () => {
  assert.deepEqual(eventCard({ status: 'partial', all: [e('Coffee'), e('Past', { recent: true }), e('Hack', { isCharlestonHacks: true, when: 'Mon, Jan 18 · 5:00 PM EST' })] }), { title: 'Hack', above: 'Monday, January', day: '18', below: '5:00 PM EST', about: 'Library', href: 'https://example.org/Hack', label: 'RSVP' });
  assert.equal(eventCard({ status: 'ok', all: [e('Camp', { when: 'All weekend' })] }).below, 'All weekend', 'a date it cannot take apart is shown as it is');
  const on = { nearifyUrl: 'https://nearify.org/x', nearifyLabel: 'Check in' };
  const now = eventCard({ status: 'ok', all: [e('Hack', { ...on, phase: 'during' })] }); assert.equal(now.href, on.nearifyUrl, 'check-in while it is on'); assert.match(now.about, /Happening now/);
  assert.equal(eventCard({ status: 'ok', all: [e('Hack', { ...on, phase: 'before' })] }).label, 'RSVP', 'RSVP before');
  assert.match(eventCard({ status: 'ok', all: [e('Past', { recent: true })] }).about, /Nothing is planned/); assert.equal(eventCard({ status: 'loading' }), null);
  assert.match(eventCard({ status: 'ok', all: [e('Hack', { link: '', linkLabel: '' })] }).href, /meetup\.com/, 'an event with no page of its own is still shown');
  const down = eventCard({ status: 'unavailable' }); assert.match(down.about, /couldn't be reached/); assert.match(down.href, /meetup\.com/);
  const a = setup({ events: { status: 'ok', all: [e('Hack')] } }); a.rooms.render(); assert.equal(a.$('nextTitle').textContent, 'Hack'); assert.match(a.$('homeEvent').textContent, /RSVP/); assert.equal(a.$('homeEvent').hidden, false);
});

test('the row under the frame has the newest few, without the picture that is in it, and a note there opens the list', async () => {
  const squares = blank('paint'); squares[5] = 3; const tune = blank('tune'); tune[0] = 1;
  const a = setup({ notes: { latest: async () => ({ who: { userId: 'u1', name: 'Ada' }, entries: [1, 2, 3].map((n) => note(n, 'Note ' + n)).concat(note(4, noteFor('tune', tune)), note(5, noteFor('paint', squares)), note(6, 'Newest')), more: false }) } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  assert.match(a.$('loungeStrip').textContent, /^Newest <tune> Note 3 Note 2$/); a.$('loungeStrip').kids[0].press(); assert.equal(a.$('loungeCard').dataset.side, 'list');
  a.$('loungeAll').press(); assert.equal(a.$('loungeCard').dataset.side, '');
});

test('Your people are on the map for a member, and leave it with them', async () => {
  const slow = later(); let n = 0; const list = [{ id: '1', name: 'Grace Hopper', connected: true, teammate: true }, { id: '2', name: 'Linus', teammate: true }];
  const a = setup({ people: () => (n++ ? slow.p : Promise.resolve({ me: { userId: 'u1' }, projectsOk: false, people: list })) });
  a.rooms.identityChanged(); a.rooms.enter('people'); await tick();
  assert.match(a.$('peopleList').textContent, /Grace Hopper: connected, on a project together.*Linus: on a project together/); assert.match(a.$('peopleMap').textContent, /GH/); assert.match(a.$('peopleStatus').textContent, /couldn't be checked/);
  for (const state of ['checking', 'unknown']) { a.become({ state }); assert.doesNotMatch(a.$('peopleMap').textContent + a.$('peopleList').textContent, /GH|Grace/, `out of sight while ${state}`); }
  a.become(ADA); assert.match(a.$('peopleMap').textContent, /GH/, 'and back at once when it is still her'); await tick();
  a.rooms.enter('help'); a.rooms.enter('people'); a.become({ state: 'member', userId: 'u2', name: 'Ben' });
  slow.yes({ me: { userId: 'u1' }, people: list }); await tick();
  assert.doesNotMatch(a.$('peopleMap').textContent + a.$('peopleList').textContent, /GH|Grace/);
  let read = 0; const v = setup({ identity: { state: 'visitor' }, people: async () => { read += 1; return null; } }); v.rooms.identityChanged(); v.rooms.enter('people'); await tick(); assert.equal(read, 0); assert.match(v.$('peopleMap').textContent, /You/);
});

test('Lend a hand shows one need at a time, and says when it could not ask', () => {
  const need = (title) => ({ title, summary: 'Why', organization: 'Org', capabilities: ['web'], actionLabel: 'Help', actionUrl: 'https://example.org/' });
  const a = setup({ needs: { status: 'ok', items: [need('One'), need('Two')] } }); a.rooms.render();
  assert.equal(a.$('helpTitle').textContent, 'One'); a.$('helpNext').press(); assert.equal(a.$('helpTitle').textContent, 'Two'); a.$('helpNext').press(); assert.equal(a.$('helpTitle').textContent, 'One', 'and round again');
  const none = setup({ needs: { status: 'ok', items: [] } }); none.rooms.render(); assert.match(none.$('helpTitle').textContent, /Nobody has asked/); assert.equal(none.$('helpGo').hidden, true);
  const down = setup({ needs: { status: 'unavailable', items: [] } }); down.rooms.render(); assert.match(down.$('helpTitle').textContent, /couldn't be reached/);
});

test('a need that only links to our front page becomes an email about that need', () => {
  const n = (actionUrl) => needAction({ title: 'More & better', actionLabel: 'Learn more', actionUrl });
  for (const u of ['https://charlestonhacks.com/', 'https://www.charlestonhacks.com/index.html']) assert.deepEqual(n(u), { label: 'I can help', href: 'mailto:hello@charlestonhacks.com?subject=I%20can%20help%3A%20More%20%26%20better' });
  for (const u of ['https://charlestonhacks.com/news.html', 'https://charlestonhacks.com/#join', 'https://example.org/']) assert.deepEqual(n(u), { label: 'Learn more', href: u, outside: true });
});

test('a newsletter is copied as plain text, headings and safe links only', () => {
  const t = (v) => ({ nodeType: 3, textContent: v }); const n = (tagName, kids = [], href) => ({ nodeType: 1, tagName, childNodes: kids, getAttribute: () => href || null });
  const doc = { createElement: (x) => new Node(x) };
  const out = copyText(doc, [n('P', [t('Read '), n('A', [t('this')], 'https://example.org/'), n('A', [t('not')], 'javascript:alert(1)')]), n('SCRIPT', [t('bad()')]), n('SECTION', [n('H3', [t('Next')])])]);
  assert.deepEqual(out.map((x) => x.tag), ['p', 'h3']); assert.match(out[0].textContent, /Read\s+this\s+not/); assert.equal(out[0].find('a').length, 1); assert.equal(out[0].find('a')[0].href, 'https://example.org/');
});

test('newsletters that cannot be reached say so and can be tried again', async () => {
  let n = 0; const a = setup({ pages: async () => { n += 1; throw new Error('down'); } });
  a.rooms.enter('news'); await tick(); assert.match(a.$('newsStatus').textContent, /couldn't be reached/); a.$('newsStatus').find('button')[0].press(); await tick(); assert.equal(n, 2);
});

test('the map keeps everyone on the board, apart from each other', () => {
  for (const n of [1, 2, 10, 11, 24, 200]) {
    const at = places(n); assert.equal(at.length, Math.min(n, ON_MAP)); const r = at.length > 10 ? 13 : 20;
    for (const p of at) assert.ok(p.x >= r && p.x <= 300 - r && p.y >= r && p.y <= 330 - r, `${n} people: on the board`);
    at.forEach((p, i) => at.slice(i + 1).forEach((q) => assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > r * 2, `${n} people: not on top of each other`)));
  }
});
