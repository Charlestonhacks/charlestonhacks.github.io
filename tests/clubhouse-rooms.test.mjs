// The rooms of the Clubhouse's building (clubhouse/rooms.js), with a tiny stand-in page and made-up data.
// How they look and feel is exercised in a browser by clubhouse_home_preview.py. Run: node --test tests/clubhouse-rooms.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRooms, needAction, copyText } from '../clubhouse/rooms.js';
import { KINDS, COLORS, SIZE, blank, encode, decode, linkTo, noteFor, pieceIn, pieceAt, ideaFor, createPlayer, mood, isLate, STEPS, BAND, SOUNDS } from '../clubhouse/making.js';
import { places, ON_MAP } from '../clubhouse/yarn-map.js';
import { SWAG } from '../clubhouse/swag.js';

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

function setup({ identity = ADA, notes = {}, people, board, events, needs, news, client, pages } = {}) {
  const byId = {}; const counts = []; const page = { id: identity };
  const doc = { createElement: (t) => new Node(t), createElementNS: (_n, t) => new Node(t), getElementById: (id) => (byId[id] ||= new Node()), querySelectorAll: () => [] };
  const calls = { latest: 0, post: [] };
  const data = { latest: async () => ({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First'), note(2, 'Second')], more: false }), older: async () => null, reset() {}, post: async (t) => ({ ok: true, entry: note(9, t, { mine: true }) }), ...notes };
  const rooms = createRooms({
    ...(client ? { getClient: async () => client } : {}), ...(pages ? { fetchPage: pages } : {}),
    doc, identity: () => page.id, events: () => events || { status: 'loading' }, needs: () => needs || { status: 'loading', items: [] }, news: () => news || { status: 'loading', items: [] }, ...(client ? {} : { getClient: async () => { throw new Error('no network'); } }),
    onEvent: (...a) => counts.push(a), notes: { ...data, latest: (...a) => { calls.latest += 1; return data.latest(...a); }, post: (...a) => { calls.post.push(a); return data.post(...a); } },
    making: { hung: (text) => { const p = pieceIn(text); return p && Object.assign(new Node('figure'), { own: `[${p.kind}]` }); }, enter() {}, identityChanged() {}, forget() {} },
    board: board || { loadBoard: async () => null, reset() {} }, people: people || (async () => null),
  });
  const $ = doc.getElementById;
  const become = (id) => { page.id = id; rooms.identityChanged(); };
  const write = async (t) => { $('loungeText').value = t; $('loungeForm').press('submit'); await tick(); };
  return { rooms, $, counts, calls, become, write };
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

test('a note posted while the list was being read again is not lost from it', async () => {
  const slow = later(); let n = 0;
  const a = setup({ notes: { latest: () => (n++ ? slow.p : Promise.resolve({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false })) } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  a.rooms.enter('porch'); a.rooms.enter('lounge'); await a.write('During');
  slow.yes({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'First')], more: false }); await tick();
  assert.match(a.$('loungeNotes').textContent, /During.*First/);
});

test('coming back to an opened-up list drops a note that was removed, however old', async () => {
  const a = setup({ notes: { latest: async () => ({ who: { userId: 'u1', name: 'Ada' }, entries: [1, 2, 3, 4].map((n) => note(n, 'Note ' + n)), more: false }), span: async (from) => { assert.equal(from.id, 1); return { who: { userId: 'u1', name: 'Ada' }, entries: [2, 3, 4].map((n) => note(n, 'Note ' + n)), complete: true }; } } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  assert.doesNotMatch(a.$('loungeNotes').textContent, /Note 1/, 'the newest three first'); a.$('loungeMore').press(); assert.match(a.$('loungeNotes').textContent, /Note 1/);
  a.rooms.enter('porch'); a.rooms.enter('lounge'); await tick();
  assert.match(a.$('loungeNotes').textContent, /Note 2/); assert.doesNotMatch(a.$('loungeNotes').textContent, /Note 1/);
});

test('older notes that arrive while the list is being read again stay in it', async () => {
  const slow = later(); const who = { userId: 'u1', name: 'Ada' };
  const a = setup({ notes: { latest: async () => ({ who, entries: [3, 4].map((n) => note(n, 'Note ' + n)), more: true }), older: async () => ({ who, entries: [1, 2].map((n) => note(n, 'Note ' + n)), more: false }), span: () => slow.p } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick(); a.$('loungeMore').press();
  a.rooms.enter('porch'); a.rooms.enter('lounge'); a.$('loungeMore').press(); await tick();
  slow.yes({ who, entries: [note(4, 'Note 4')], complete: true }); await tick();
  const shown = a.$('loungeNotes').textContent; assert.match(shown, /Note 4.*Note 2.*Note 1/); assert.doesNotMatch(shown, /Note 3/, 'and the removed one still goes');
});

test('a failed read says so and keeps what was there; it is never "no notes"', async () => {
  let down = true;
  const a = setup({ notes: { latest: async () => { if (down) throw new Error('down'); return { who: { userId: 'u1', name: 'Ada' }, entries: [], more: false }; } } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  assert.match(a.$('loungeStatus').textContent, /couldn't be read.*Try again/);
  down = false; a.$('loungeStatus').find('button')[0].press(); await tick();
  assert.match(a.$('loungeStatus').textContent, /No notes yet/);
});

test('changing account empties every private room, drops the draft, and ignores the old answer', async () => {
  const slow = later();
  const a = setup({ people: () => slow.p }); a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  a.$('loungeText').value = 'Ada\'s draft'; a.rooms.enter('roof');
  a.become({ state: 'member', userId: 'u2', name: 'Ben' });
  slow.yes({ me: { userId: 'u1' }, people: [{ id: '1', name: 'Ada\'s friend', connected: true }] }); await tick();
  assert.equal(a.$('loungeText').value, ''); assert.equal(a.$('loungeNotes').kids.length, 0);
  assert.doesNotMatch(a.$('roofPeople').textContent, /friend/);
});

test('a sign-in check that fails for a moment does not throw the draft away', async () => {
  const a = setup(); a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  a.$('loungeText').value = 'Half a thought';
  a.become({ state: 'checking' }); a.become({ state: 'unknown' }); a.become(ADA); await tick();
  assert.equal(a.$('loungeText').value, 'Half a thought');
});

test('press stories are listed with where and when, and a failed read leaves them out', () => {
  const a = setup({ news: { status: 'ok', items: [{ title: 'AI guru', publisher: 'City Paper', date: 'July 9, 2026', url: 'https://example.org/a' }] } });
  a.rooms.render(); const link = a.$('newsList').find('a')[0];
  assert.equal(link.href, 'https://example.org/a'); assert.match(link.textContent, /AI guru ↗ City Paper, July 9, 2026/);
  const down = setup({ news: { status: 'unavailable', items: [] } }); down.rooms.render(); assert.equal(down.$('newsPress').hidden, true);
});

const votesDb = (rows, { fail = false } = {}) => { const log = []; return { log, from: () => ({
  select: () => ({ then: (ok) => ok({ data: rows, error: null }), eq: (_k, v) => ({ maybeSingle: async () => ({ data: rows.find((r) => r.swag === v) || null, error: null }) }) }),
  update: (x) => ({ eq: async (_k, v) => { log.push(['update', v, x.votes]); return { error: fail ? new Error('no') : null }; } }), insert: async (x) => { log.push(['insert', x[0].swag, x[0].votes]); return { error: null }; } }) }; };

test('the Swag Shop shows one thing at a time and counts one vote for it', async () => {
  const db = votesDb([{ swag: 'T-Shirt', votes: 4 }]); const a = setup({ client: db });
  a.rooms.enter('swag'); await tick(); assert.match(a.$('swagItem').textContent, /T-shirt.*4 votes/);
  a.$('swagVote').press(); a.$('swagVote').press(); await tick(); await tick();
  assert.deepEqual(db.log, [['update', 'T-Shirt', 5]], 'a double press is one vote'); assert.match(a.$('swagItem').textContent, /5 votes/); assert.equal(a.$('swagVote').disabled, true);
  a.$('swagNext').press(); assert.match(a.$('swagItem').textContent, /Sticker.*0 votes/); a.$('swagVote').press(); await tick(); await tick();
  assert.deepEqual(db.log.at(-1), ['insert', 'Sticker', 1]);
  const down = setup({ client: votesDb([{ swag: 'T-Shirt', votes: 4 }], { fail: true }) }); down.rooms.enter('swag'); await tick(); down.$('swagVote').press(); await tick(); await tick();
  assert.match(down.$('swagStatus').textContent, /may not have been counted/); assert.match(down.$('swagItem').textContent, /4 votes/); assert.equal(down.$('swagVote').disabled, false);
  const old = readFileSync(new URL('../swag.html', import.meta.url), 'utf8'); for (const i of SWAG) assert.ok(old.includes(`{ name: "${i.key}", img: "${i.image.slice(1)}" }`), i.key);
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

test('the Lounge shows a hung picture as itself, and other notes as words', async () => {
  const squares = blank('paint'); squares[5] = 3;
  const a = setup({ notes: { latest: async () => ({ who: { userId: 'u1', name: 'Ada' }, entries: [note(1, 'Plain words'), note(2, noteFor('paint', squares))], more: false }) } });
  a.rooms.identityChanged(); a.rooms.enter('lounge'); await tick();
  assert.match(a.$('loungeNotes').textContent, /\[paint\].*Plain words/); assert.doesNotMatch(a.$('loungeNotes').textContent, /https:/);
});

test('the map keeps everyone on the board, apart from each other', () => {
  for (const n of [1, 2, 10, 11, 24, 200]) {
    const at = places(n); assert.equal(at.length, Math.min(n, ON_MAP)); const r = at.length > 10 ? 15 : 20;
    for (const p of at) assert.ok(p.x >= r && p.x <= 360 - r && p.y >= r && p.y <= 300 - r, `${n} people: on the board`);
    at.forEach((p, i) => at.slice(i + 1).forEach((q) => assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > r * 2, `${n} people: not on top of each other`)));
  }
});

test('the Roof lists people without ranking, and says when teammates could not be checked', async () => {
  const a = setup({ people: async () => ({ me: { userId: 'u1' }, projectsOk: false, people: [{ id: '1', name: 'Grace Hopper', connected: true, teammate: true, photo: null }, { id: '2', name: 'Linus', connected: false, teammate: true }] }) });
  a.rooms.identityChanged(); a.rooms.enter('roof'); await tick();
  assert.match(a.$('roofPeople').textContent, /GH.*Grace Hopper.*Connected, on a project together.*Linus.*On a project together/);
  assert.match(a.$('roofStatus').textContent, /couldn't be checked/);
});

test('the Workshop shows one card at a time: needs, then only projects you are not on', async () => {
  const need = (title) => ({ title, summary: 'Why', organization: 'Org', capabilities: ['web'], actionLabel: 'Help', actionUrl: 'https://example.org' });
  const p = (title, extra = {}) => ({ id: title, title, skills: ['React'], creator: 'Ada', ...extra });
  const a = setup({ needs: { status: 'ok', items: [need('One'), need('Two')] }, board: { reset() {}, loadBoard: async () => ({ projects: [p('Mine', { yours: true }), p('Joined', { member: true }), p('Open'), p('Asked', { requested: true })] }) } });
  a.rooms.identityChanged(); a.rooms.render(); a.rooms.enter('workshop'); await tick();
  assert.match(a.$('workshopNeed').textContent, /One/); a.$('workshopNext').press(); assert.match(a.$('workshopNeed').textContent, /Two/);
  const next = () => { a.$('workshopNext').press(); return a.$('workshopNeed').textContent; };
  assert.match(next(), /A project you could join.*Open.*Looking for: React.*Ask to join/); assert.match(next(), /Asked.*asked to join/); assert.match(next(), /One/, 'and round again, without Mine or Joined');
  a.become({ state: 'unknown' }); for (let i = 0; i < 4; i += 1) assert.doesNotMatch(next(), /project/, 'not while sign-in is unconfirmed');
});

test('a need that only links to our front page becomes an email about that need', () => {
  const n = (actionUrl) => needAction({ title: 'More & better', actionLabel: 'Learn more', actionUrl });
  for (const u of ['https://charlestonhacks.com/', 'https://www.charlestonhacks.com/index.html']) assert.deepEqual(n(u), { label: 'I can help', href: 'mailto:hello@charlestonhacks.com?subject=I%20can%20help%3A%20More%20%26%20better' });
  for (const u of ['https://charlestonhacks.com/news.html', 'https://charlestonhacks.com/#join', 'https://example.org/']) assert.deepEqual(n(u), { label: 'Learn more', href: u, outside: true });
});

test('projects that arrive after sign-in came into doubt are not shown', async () => {
  const slow = later(); const a = setup({ board: { reset() {}, loadBoard: () => slow.p } });
  a.rooms.identityChanged(); a.rooms.enter('workshop'); a.become({ state: 'unknown' });
  slow.yes({ me: { id: 'c1', userId: 'u1' }, projects: [{ id: 'p1', title: 'Porch Radio', skills: [] }] }); await tick(); a.rooms.render();
  assert.doesNotMatch(a.$('workshopNeed').textContent, /Porch Radio/);
});

test('asking to join takes two presses, is sent once as you, and an unclear answer is not called sent', async () => {
  const sent = []; let answer = { ok: true };
  const project = { id: 'p1', title: 'Porch Radio', description: 'Radio', skills: [], creator: 'Grace' };
  const a = setup({ board: { reset() {}, loadBoard: async () => ({ me: { id: 'c1', userId: 'u1' }, projects: [project] }), askToJoin: async (...x) => { sent.push(x); return answer; } } });
  a.rooms.identityChanged(); a.rooms.enter('workshop'); await tick();
  const press = (i = 0) => a.$('workshopNeed').find('button')[i].press();
  press(); assert.equal(sent.length, 0); press(1); assert.equal(sent.length, 0, 'Not now sends nothing');
  answer = { ok: false, why: 'unknown' }; press(); press(); await tick();
  assert.match(a.$('workshopNeed').textContent, /may or may not/); assert.deepEqual(a.counts, []);
  answer = { ok: true }; press(); press(); await tick();
  assert.deepEqual(sent.at(-1), [{ id: 'p1' }, { communityId: 'c1', userId: 'u1' }]); assert.equal(sent.length, 2);
  assert.match(a.$('workshopNeed').textContent, /You've asked to join/); assert.deepEqual(a.counts, [['workshop_action', { action: 'join_request' }]]);
});

test('a project that closed, or could not be checked, is never sent a request', async () => {
  for (const [live, says] of [[async () => ({ projects: [] }), /isn't open any more/], [async () => { throw new Error('down'); }, /couldn't be reached/], [async () => ({ projects: [{ id: 'p1', requested: true }] }), /already had your request/]]) {
    let sent = 0;
    const a = setup({ board: { reset() {}, loadBoard: (force) => (force ? live() : Promise.resolve({ me: { id: 'c1', userId: 'u1' }, projects: [{ id: 'p1', title: 'Porch Radio', skills: [] }] })), askToJoin: async () => { sent += 1; return { ok: true }; } } });
    a.rooms.identityChanged(); a.rooms.enter('workshop'); await tick();
    for (let i = 0; i < 2; i += 1) a.$('workshopNeed').find('button')[0].press();
    await tick(); assert.equal(sent, 0); assert.match(a.$('workshopNeed').textContent, says);
  }
});

test('the Front Porch leads with the next CharlestonHacks event and never offers a past one', () => {
  const e = (title, extra = {}) => ({ title, when: 'Fri, Jan 8', location: 'Library', link: 'https://example.org/' + title, linkLabel: 'RSVP', ...extra });
  const a = setup({ events: { status: 'partial', all: [e('Coffee'), e('Past', { recent: true }), e('Hack', { isCharlestonHacks: true })] } });
  a.rooms.render(); assert.match(a.$('porchNext').textContent, /Hack.*Fri, Jan 8, Library.*RSVP/); assert.match(a.$('porchStatus').textContent, /may be incomplete/);
  a.$('porchAll').press(); assert.match(a.$('porchList').textContent, /Coffee/); assert.doesNotMatch(a.$('porchList').textContent, /Past|Hack/);
  const down = setup({ events: { status: 'unavailable' } }); down.rooms.render(); assert.match(down.$('porchNext').textContent, /couldn't be reached/);
});
