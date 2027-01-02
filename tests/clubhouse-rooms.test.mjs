// The Clubhouse's one screen (clubhouse/rooms.js) and the two things to make, with a tiny stand-in page and made-up data.
// How they look and feel is exercised in a browser by clubhouse_home_preview.py. Run: node --test tests/clubhouse-rooms.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRooms, eventCard } from '../clubhouse/rooms.js';
import { KINDS, COLORS, SIZE, blank, encode, decode, linkTo, noteFor, pieceIn, pieceAt, ideaFor, createPlayer, mood, isLate, STEPS, BAND, SOUNDS } from '../clubhouse/making.js';

class Node {
  constructor(tag = 'div') { this.tag = tag; this.kids = []; this.on = {}; this.hidden = false; this.value = ''; this.own = ''; this.classList = { toggle() {} }; }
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

function setup({ identity = ADA, notes = {}, events } = {}) {
  const byId = {}; const counts = []; const page = { id: identity, asked: 0, home: 0, framed: null, said: '' };
  const doc = { createElement: (t) => new Node(t), createElementNS: (_n, t) => new Node(t), getElementById: (id) => (byId[id] ||= new Node()), querySelectorAll: () => [] };
  const calls = { latest: 0, post: [] };
  const data = { latest: async () => ({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First'), note(2, 'Second')], more: false }), older: async () => null, reset() {}, post: async (t) => ({ ok: true, entry: note(9, t, { mine: true }) }), ...notes };
  const rooms = createRooms({
    doc, identity: () => page.id, events: () => events || { status: 'loading' }, getClient: async () => { throw new Error('no network'); }, onSignIn: () => { page.asked += 1; },
    onEvent: (...a) => counts.push(a), notes: { ...data, latest: (...a) => { calls.latest += 1; return data.latest(...a); }, post: (...a) => { calls.post.push(a); return data.post(...a); } },
    making: { hanging: (text) => { const p = pieceIn(text); return p && Object.assign(new Node('figure'), { own: `[${p.kind}]` }); }, frame: (newest, said) => { page.framed = newest.map((n) => n.text); page.said = said; }, enter() {}, forget() {} },
  });
  const $ = doc.getElementById;
  const become = (id) => { page.id = id; rooms.identityChanged(); };
  const write = async (t) => { $('loungeText').value = t; $('loungeForm').press('submit'); await tick(); };
  return { rooms, $, page, counts, calls, become, write };
}

test('the Lounge shows notes newest first, and reads nothing for a visitor', async () => {
  const a = setup(); a.rooms.identityChanged(); a.rooms.enter('home'); await tick();
  assert.match(a.$('loungeNotes').textContent, /Second.*First/);
  assert.deepEqual(a.counts, [['guestbook_open', { via: 'panel' }]]);
  const v = setup({ identity: { state: 'visitor' } }); v.rooms.identityChanged(); v.rooms.enter('home'); await tick();
  assert.equal(v.calls.latest, 0); assert.deepEqual(v.counts, []);
});

test('posting adds the note once and clears the box; an unclear answer keeps the words', async () => {
  const a = setup(); a.rooms.identityChanged(); a.rooms.enter('home'); await tick();
  await a.write('Hello all');
  assert.match(a.$('loungeNotes').textContent, /^You|Hello all.*Second/); assert.equal(a.$('loungeText').value, '');
  assert.deepEqual(a.calls.post, [['Hello all', { userId: 'u1', name: 'Ada' }]]);
  assert.deepEqual(a.counts.at(-1), ['guestbook_post'], 'nothing about the note is counted');
  const b = setup({ notes: { post: async () => ({ ok: false, why: 'unknown' }) } }); b.rooms.identityChanged(); b.rooms.enter('home'); await tick();
  await b.write('Maybe'); assert.equal(b.$('loungeText').value, 'Maybe'); assert.match(b.$('loungeStatus').textContent, /may or may not/);
});

test('a note can be written before the list arrives, or after it failed; an unconfirmed writer is told', async () => {
  const say = async (me) => { const a = setup({ notes: { latest: async () => { throw new Error('down'); }, me } }); a.rooms.identityChanged(); a.rooms.enter('home'); await tick(); await a.write('Hello'); await tick(); return a; };
  const a = await say(async () => ({ userId: 'u1', name: 'Ada' })); assert.deepEqual(a.calls.post, [['Hello', { userId: 'u1', name: 'Ada' }]]); assert.match(a.$('loungeNotes').textContent, /Hello/);
  for (const [me, says] of [[async () => null, /Sign in/], [async () => { throw new Error('down'); }, /nothing was posted/]]) { const b = await say(me); assert.equal(b.calls.post.length, 0); assert.match(b.$('loungeStatus').textContent, says); assert.equal(b.$('loungeText').value, 'Hello'); }
});

test('a note posted while the list was being read again is not lost from it', async () => {
  const slow = later(); let n = 0;
  const a = setup({ notes: { latest: () => (n++ ? slow.p : Promise.resolve({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false })) } });
  a.rooms.identityChanged(); a.rooms.enter('home'); await tick();
  a.rooms.enter('paint'); a.rooms.enter('home'); await a.write('During');
  slow.yes({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false }); await tick();
  assert.match(a.$('loungeNotes').textContent, /During.*First/);
});

test('coming back to an opened-up list drops a note that was removed, however old', async () => {
  const a = setup({ notes: { latest: async () => ({ who: { userId: 'u1', name: 'Ada' }, entries: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => note(n, 'Note ' + n)), more: false }), span: async (from) => { assert.equal(from.id, 1); return { who: { userId: 'u1', name: 'Ada' }, entries: [2, 3, 4, 5, 6, 7, 8, 9].map((n) => note(n, 'Note ' + n)), complete: true }; } } });
  a.rooms.identityChanged(); a.rooms.enter('home'); await tick();
  assert.doesNotMatch(a.$('loungeNotes').textContent, /Note 1/, 'the newest eight first'); a.$('loungeMore').press(); assert.match(a.$('loungeNotes').textContent, /Note 1/);
  a.rooms.enter('paint'); a.rooms.enter('home'); await tick();
  assert.match(a.$('loungeNotes').textContent, /Note 2/); assert.doesNotMatch(a.$('loungeNotes').textContent, /Note 1/);
});

test('older notes that arrive while the list is being read again stay in it', async () => {
  const slow = later(); const who = { userId: 'u1', name: 'Ada' };
  const a = setup({ notes: { latest: async () => ({ who, entries: [3, 4].map((n) => note(n, 'Note ' + n)), more: true }), older: async () => ({ who, entries: [1, 2].map((n) => note(n, 'Note ' + n)), more: false }), span: () => slow.p } });
  a.rooms.identityChanged(); a.rooms.enter('home'); await tick(); a.$('loungeMore').press();
  a.rooms.enter('paint'); a.rooms.enter('home'); a.$('loungeMore').press(); await tick();
  slow.yes({ who, entries: [note(4, 'Note 4')], complete: true }); await tick();
  const shown = a.$('loungeNotes').textContent; assert.match(shown, /Note 4.*Note 2.*Note 1/); assert.doesNotMatch(shown, /Note 3/, 'and the removed one still goes');
});

test('a failed read says so and keeps what was there; it is never "no notes"', async () => {
  let down = true;
  const a = setup({ notes: { latest: async () => { if (down) throw new Error('down'); return { who: { userId: 'u1', name: 'Ada' }, entries: [], more: false }; } } });
  a.rooms.identityChanged(); a.rooms.enter('home'); await tick();
  assert.match(a.$('loungeStatus').textContent, /couldn't be read.*Try again/);
  down = false; a.$('loungeStatus').find('button')[0].press(); await tick();
  assert.match(a.$('loungeStatus').textContent, /Nothing here yet/);
});

test('a sign-in check that fails for a moment does not throw the draft away', async () => {
  const a = setup(); a.rooms.identityChanged(); a.rooms.enter('home'); await tick();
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
  a.rooms.identityChanged(); a.rooms.enter('home'); await tick();
  assert.match(a.$('loungeNotes').textContent, /\[paint\].*Plain words/); assert.doesNotMatch(a.$('loungeNotes').textContent, /https:/);
  assert.deepEqual(a.page.framed, [noteFor('paint', squares), 'Plain words']);
  const card = a.$('loungeNotes').kids[0]; a.rooms.enter('tune'); a.rooms.enter('home'); await tick();
  assert.equal(a.$('loungeNotes').kids[0], card, 'a card is not rebuilt, so a playing tune keeps its Stop');
});

test('changing account empties the Lounge and its frame, drops the draft, and ignores the old answer', async () => {
  const slow = later(); let n = 0;
  const a = setup({ notes: { latest: () => (n++ ? slow.p : Promise.resolve({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false })) } });
  a.rooms.identityChanged(); a.rooms.enter('home'); await tick(); a.$('loungeText').value = 'Ada\'s draft';
  a.rooms.enter('paint'); a.rooms.enter('home'); a.become({ state: 'visitor' });
  slow.yes({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false }); await tick();
  assert.equal(a.$('loungeText').value, ''); assert.equal(a.$('loungeNotes').kids.length, 0); assert.deepEqual(a.page.framed, []);
});

test('Write a note opens the box for a member, leads a visitor to sign in, and waits while that is being checked', () => {
  const a = setup(); a.rooms.enter('home'); a.$('loungeWrite').press(); assert.equal(a.$('loungeForm').hidden, false); assert.equal(a.page.asked, 0);
  const v = setup({ identity: { state: 'visitor' } }); v.rooms.enter('home'); v.$('loungeWrite').press(); assert.equal(v.page.asked, 1);
  const w = setup({ identity: { state: 'checking' } }); w.$('loungeForm').hidden = true; w.rooms.enter('home'); w.$('loungeWrite').press(); assert.equal(w.page.asked, 0);
  w.become(ADA); assert.equal(w.$('loungeForm').hidden, false); assert.equal(w.page.asked, 0);
});

const e = (title, extra = {}) => ({ title, when: 'Fri, Jan 8', location: 'Library', link: 'https://example.org/' + title, linkLabel: 'RSVP', ...extra });
test('the one event is the next CharlestonHacks one, never a past one', () => {
  assert.deepEqual(eventCard({ status: 'partial', all: [e('Coffee'), e('Past', { recent: true }), e('Hack', { isCharlestonHacks: true })] }), { title: 'Hack', facts: 'Fri, Jan 8, Library', href: 'https://example.org/Hack', label: 'RSVP' });
  const on = { nearifyUrl: 'https://nearify.org/x', nearifyLabel: 'Check in' };
  assert.equal(eventCard({ status: 'ok', all: [e('Hack', { ...on, phase: 'during' })] }).href, on.nearifyUrl, 'check-in while it is on');
  assert.equal(eventCard({ status: 'ok', all: [e('Hack', { ...on, phase: 'before' })] }).label, 'RSVP', 'RSVP before');
  assert.equal(eventCard({ status: 'ok', all: [e('Past', { recent: true })] }), null); assert.equal(eventCard({ status: 'loading' }), null);
  assert.match(eventCard({ status: 'ok', all: [e('Hack', { link: '', linkLabel: '' })] }).href, /meetup\.com/, 'an event with no page of its own is still shown');
  assert.match(eventCard({ status: 'unavailable' }).href, /meetup\.com/, 'a calendar that is down still leads somewhere');
  const a = setup({ events: { status: 'ok', all: [e('Hack')] } }); a.rooms.render(); assert.match(a.$('homeEvent').textContent, /Meet in person.*Hack.*RSVP/); assert.equal(a.$('homeEvent').hidden, false);
});
