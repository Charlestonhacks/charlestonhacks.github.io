// Synthetic audio/DOM fixtures: no actual sound, network, or production data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame } from '../clubhouse/engine.js';
import { createTheremin, createThereminAudio, frequency, parseTake, MAX_FRAMES, FRAME_MS, TAKE_PREFIX } from '../clubhouse/theremin.js';

test('PLAY THEREMIN opens the instrument only in the Sandbox and retains its one-time award', () => {
  const opened = [], printed = [];
  const game = createGame({ io: { print: p => printed.push(p.text), theremin: { open: () => { opened.push(true); return true; } } },
    store: { load: () => ({ v: 1, name: 'Sam', room: 'lobby' }), save() {} },
    real: { identity: () => ({ state: 'visitor' }) } });
  game.run('play theremin');
  assert.deepEqual(opened, []);
  assert.match(printed.join('\n'), /theremin is in the sandbox/);
  game.run('go to sandbox');
  game.run('examine theremin');
  assert.match(printed.join('\n'), /PLAY THEREMIN/);
  game.run('play theremin');
  assert.equal(opened.length, 1);
  assert.ok(game.state.pts.theremin);
  const score = game.state.pts.theremin;
  game.run('use theramin');
  assert.equal(opened.length, 2);
  assert.equal(game.state.pts.theremin, score);
});

test('pitch spans three octaves smoothly; takes are bounded and strictly validated', () => {
  assert.ok(Math.abs(frequency(0) - 130.81) < .01);
  assert.equal(frequency(1) / frequency(0), 8);
  assert.ok(frequency(.51) > frequency(.5));
  assert.equal(frequency(-1), frequency(0));
  assert.equal(frequency(2), frequency(1));
  const clip = [[0, 0], [500, 500], [1000, 0]];
  const encode = frames => JSON.stringify({ v: 1, frames });
  assert.deepEqual(parseTake(encode(clip)), clip);
  for (const invalid of [null, 'oops', encode([[0, 0]]), encode([[0, 1001]]), encode([[0.1, 100]]), encode([[1, 100, 2]]), encode(Array(MAX_FRAMES + 1).fill([1, 1])), ' '.repeat(16001)]) assert.equal(parseTake(invalid), null);
  assert.equal(parseTake(encode(Array(MAX_FRAMES).fill([1000, 1000]))).length, MAX_FRAMES);
});

test('audio is lazy, volume capped, replay ends on the audio clock, and silence cancels scheduled notes', async () => {
  const events = [];
  let made = 0;
  const param = name => ({ value: 0, setTargetAtTime: (...args) => events.push([name, 'target', ...args]), setValueAtTime: (...args) => events.push([name, 'value', ...args]), cancelScheduledValues: t => events.push([name, 'cancel', t]) });
  const osc = { frequency: param('pitch'), connect() {}, disconnect() {}, start: () => events.push(['osc start']), stop: () => events.push(['osc stop']) };
  const gain = { gain: param('gain'), connect() {}, disconnect() {} };
  const ctx = { currentTime: 10, state: 'suspended', destination: {}, createOscillator: () => osc, createGain: () => gain,
    async resume() { this.state = 'running'; }, async close() { this.state = 'closed'; } };
  const audio = createThereminAudio(() => { made++; return ctx; });
  assert.equal(made, 0);
  assert.equal(await audio.start(), true); assert.equal(made, 1);
  assert.equal(gain.gain.value, 0, 'start silent');
  audio.set(.5, 1);
  assert.ok(events.some(e => e[0] === 'gain' && e[1] === 'target' && e[2] === .14));
  const clip = [[0, 0], [500, 500], [1000, 1000]];
  audio.play(clip);
  assert.ok(events.some(e => e[0] === 'gain' && e[1] === 'value' && e[2] === 0 && e[3] === 10 + clip.length * FRAME_MS / 1000));
  audio.silence();
  assert.deepEqual(events.slice(-3), [['pitch', 'cancel', 10], ['gain', 'cancel', 10], ['gain', 'value', 0, 10]]);
  audio.close(); assert.equal(ctx.state, 'closed'); assert.ok(events.some(e => e[0] === 'osc stop'));
  assert.equal(await createThereminAudio(() => { throw Error('not supported'); }).start(), false);
});

function fixture({ start = () => Promise.resolve(true), storage: suppliedStorage } = {}) {
  const nodes = new Map(), timers = new Map(), storage = new Map(), sound = [], opened = [];
  let t = 0, id = 0, owner = 'guest';
  function node() {
    const events = new Map();
    return { attrs: {}, children: [], value: '', textContent: '', disabled: false,
      addEventListener(k, fn) { if (!events.has(k)) events.set(k, []); events.get(k).push(fn); },
      fire(k, e = {}) { for (const fn of events.get(k) || []) fn({ target: this, preventDefault() {}, ...e }); },
      setAttribute(k, v) { this.attrs[k] = v; }, focus() { this.focused = true; },
      setPointerCapture(p) { this.capture = p; }, releasePointerCapture() { this.capture = null; }, hasPointerCapture(p) { return p === this.capture; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
      getContext: () => null,
    };
  }
  const doc = node(), win = node(), opener = node();
  doc.activeElement = opener; doc.contains = el => el === opener;
  doc.getElementById = k => { if (!nodes.has(k)) nodes.set(k, node()); return nodes.get(k); };
  const el = doc.getElementById;
  const dialog = el('theremin');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; dialog.fire('close'); };
  const ui = createTheremin({ doc, win, slot: () => owner,
    storage: suppliedStorage || { getItem: k => storage.get(k), setItem: (k, val) => storage.set(k, val), removeItem: k => storage.delete(k) },
    now: () => t, every: fn => { timers.set(++id, fn); return id; }, cancel: k => timers.delete(k),
    makeAudio: () => ({ start: () => { sound.push(['start']); return start(); }, set: (...args) => sound.push(['set', ...args]), play: frames => sound.push(['play', frames]), silence: () => sound.push(['silence']), close: () => sound.push(['close']) }),
    onOpenChange: flag => opened.push(flag),
  });
  const advance = ms => { t += ms; for (const f of [...timers.values()]) f(); };
  const click = (key, e = { detail: 0 }) => el(key).fire('click', e);
  const pointer = (type, x = 50, y = 25, pointerId = 1) => el('thereminPad').fire(type, { pointerId, pointerType: 'touch', clientX: x, clientY: y });
  return { doc, win, ui, el, click, pointer, advance, storage, sound, opened, timers, opener, setOwner: x => { owner = x; } };
}
const micro = async () => { await Promise.resolve(); await Promise.resolve(); };
const unlock = async f => { f.click('thereminEnable'); await micro(); };

test('pointer drag, release, keyboard and blur work without enabling ambient sound', async () => {
  const f = fixture();
  assert.equal(f.ui.open(), true);
  assert.deepEqual(f.sound, [], 'opening never starts sound');
  assert.equal(f.el('thereminPad').disabled, true);
  await unlock(f);
  assert.deepEqual(f.sound, [['start']], 'explicit enable starts a silent context');
  f.pointer('pointerdown', 25, 20); await micro();
  assert.deepEqual(f.sound.at(-1), ['set', .25, .8]);
  f.pointer('pointermove', 75, 40);
  assert.deepEqual(f.sound.at(-1), ['set', .75, .6]);
  f.pointer('pointerup'); assert.deepEqual(f.sound.at(-1), ['silence']);
  f.click('thereminPad', { detail: 1, pointerType: 'touch' });
  assert.equal(f.el('thereminPad').attrs['aria-pressed'], 'false');
  f.click('thereminPad'); await micro();
  f.el('thereminPad').fire('keydown', { key: 'ArrowRight' });
  assert.deepEqual(f.sound.at(-1), ['set', .76, .6]);
  f.win.fire('blur'); assert.deepEqual(f.sound.at(-1), ['silence']);
  f.ui.close(); assert.deepEqual(f.sound.at(-1), ['close']);
  assert.deepEqual(f.opened, [true, false]); assert.equal(f.opener.focused, true);
});

test('record, replay, delete and reopen a bounded take, isolated by local adventure slot', async () => {
  const f = fixture();
  f.ui.open(); await unlock(f); f.click('thereminRecord'); f.pointer('pointerdown', 30, 25); await micro();
  f.advance(50);
  f.pointer('pointermove', 70, 20); f.advance(50);
  f.pointer('pointercancel'); f.advance(50);
  f.click('thereminRecord');
  const k = TAKE_PREFIX + 'guest', clip = parseTake(f.storage.get(k));
  assert.deepEqual(clip, [[500, 0], [300, 750], [700, 800], [700, 0]]);
  f.ui.close(); f.ui.open(); await unlock(f);
  assert.equal(f.el('thereminReplay').disabled, false);
  f.click('thereminReplay'); await micro();
  assert.deepEqual(f.sound.at(-1), ['play', clip]); assert.equal(f.el('thereminPad').disabled, true);
  f.advance(clip.length * FRAME_MS);
  assert.deepEqual(f.sound.at(-1), ['silence']);
  assert.equal(f.el('thereminPad').disabled, false);
  f.ui.close(); f.setOwner('other'); f.ui.open(); await unlock(f);
  assert.equal(f.el('thereminReplay').disabled, true, 'no other account take');
  f.ui.close(); f.setOwner('guest'); f.ui.open(); await unlock(f);
  f.click('thereminDelete'); assert.equal(f.storage.has(k), false);
  assert.equal(f.el('thereminReplay').disabled, true);
});

test('30-second limit and closing/hidden state finish the recording and silence audio', async () => {
  const f = fixture();
  f.ui.open(); await unlock(f); f.click('thereminRecord'); f.pointer('pointerdown'); await micro();
  f.advance(60000);
  assert.equal(parseTake(f.storage.get(TAKE_PREFIX + 'guest')).length, MAX_FRAMES);
  assert.equal(f.timers.size, 0);
  f.click('thereminRecord'); f.advance(50);
  f.doc.hidden = true; f.doc.fire('visibilitychange');
  assert.deepEqual(f.sound.at(-1), ['silence']);
  assert.equal(f.timers.size, 0);
  assert.ok(parseTake(f.storage.get(TAKE_PREFIX + 'guest')).length <= MAX_FRAMES);
  f.ui.close();
});

test('late audio startup does not play after release/close, and blocked audio reports an error', async () => {
  let resolve, starts = 0;
  const f = fixture({ start: () => starts++ === 0 ? Promise.resolve(true) : new Promise(r => { resolve = r; }) });
  f.ui.open(); await unlock(f); f.pointer('pointerdown'); f.pointer('pointerup'); resolve(true); await micro();
  assert.ok(!f.sound.some(e => e[0] === 'set'));
  f.pointer('pointerdown'); f.ui.close(); resolve(true); await micro();
  assert.ok(!f.sound.some(e => e[0] === 'set'));
  const blocked = fixture({ start: () => Promise.resolve(false) });
  blocked.ui.open(); await unlock(blocked);
  assert.match(blocked.el('thereminStatus').textContent, /could not start/);
  assert.equal(blocked.el('thereminPad').attrs['aria-pressed'], 'false');
});

test('the actual markup exposes the playing field, two sliders, recorder, dialog and instructions', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const body = html.slice(html.indexOf('<dialog id="theremin"'), html.lastIndexOf('</dialog>'));
  for (const id of ['thereminTitle', 'thereminEnable', 'thereminPad', 'thereminPitch', 'thereminVolume', 'thereminRecord', 'thereminReplay', 'thereminDelete', 'thereminClose', 'thereminStatus']) assert.ok(body.includes('id="' + id + '"'), id);
  assert.match(body, /aria-describedby="thereminInstructions thereminKeyboard"/);
  assert.equal([...body.matchAll(/type="range"/g)].length, 2);
  assert.match(body, /role="status"/);
  assert.doesNotMatch(body, /\son\w+=|style="/);
});

test('muting closes the voice and blocked storage keeps a take only in the same tab/slot', async () => {
  const blocked = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); }, removeItem() { throw Error('blocked'); } };
  const f = fixture({ storage: blocked });
  f.ui.open(); await unlock(f);
  f.click('thereminRecord'); f.pointer('pointerdown'); await micro(); f.advance(100);
  f.click('thereminEnable');
  assert.equal(f.sound.at(-1)[0], 'close');
  assert.equal(f.el('thereminPad').disabled, true);
  assert.equal(f.timers.size, 0);
  assert.match(f.el('thereminTake').textContent, /Last take/);
  f.ui.close(); f.ui.open(); await unlock(f);
  assert.equal(f.el('thereminReplay').disabled, false);
  f.ui.close(); f.setOwner('other'); f.ui.open(); await unlock(f);
  assert.equal(f.el('thereminReplay').disabled, true);
});
