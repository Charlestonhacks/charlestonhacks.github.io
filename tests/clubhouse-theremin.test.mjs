// Synthetic audio/DOM fixtures: no actual sound, network, or production data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame } from '../clubhouse/engine.js';
import { BEAT_STYLES, DEFAULT_BEAT, GROOVES, validBeat, beatHits, grooveHits, grooveStepTime, stepSeconds, createBeatPlayer } from '../clubhouse/theremin-beats.js';
import { STYLE_VOICE, VOICES, CLASSIC, midiHz, pitchMidi, resolveSynth, createVoice, soundtrackChoice, soundtrackNotes, createSoundtrack } from '../clubhouse/sound-lab.js';
import { createTheremin, createThereminAudio, frequency, parseTake, parseRecording, MAX_FRAMES, FRAME_MS, TAKE_PREFIX } from '../clubhouse/theremin.js';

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
  game.run('play sound lab'); assert.equal(opened.length, 3);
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
  const nodes = new Map(), timers = new Map(), storage = new Map(), sound = [], opened = [], configured = [], soundtrack = [], plays = [];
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
    makeAudio: () => ({ configure: value => configured.push(value), start: () => { sound.push(['start']); return start(); }, set: (...args) => sound.push(['set', ...args]), play: (frames, beat, full, modern) => { plays.push({full, modern}); sound.push(beat ? ['play', frames, beat] : ['play', frames]); return 0; }, startBeat: beat => { sound.push(['beat', { ...beat }]); return true; }, beatVolume: vol => sound.push(['beat volume', vol]), stopBeat: () => sound.push(['beat stop']), silence: () => sound.push(['silence']), close: () => sound.push(['close']) }),
    onOpenChange: flag => opened.push(flag), onSoundtrack: choice => soundtrack.push(choice),
  });
  const advance = ms => { t += ms; for (const f of [...timers.values()]) f(); };
  const click = (key, e = { detail: 0 }) => el(key).fire('click', e);
  const pointer = (type, x = 50, y = 25, pointerId = 1) => el('thereminPad').fire(type, { pointerId, pointerType: 'touch', clientX: x, clientY: y });
  return { doc, win, ui, el, click, pointer, advance, storage, sound, opened, configured, soundtrack, plays, timers, opener, setOwner: x => { owner = x; } };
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

test('the actual markup exposes the playing field, rhythm controls, recorder, dialog and instructions', () => {
  const html = readFileSync(new URL('../clubhouse/index.html', import.meta.url), 'utf8');
  const body = html.slice(html.indexOf('<dialog id="theremin"'), html.lastIndexOf('</dialog>'));
  for (const id of ['thereminTitle', 'thereminEnable', 'thereminPad', 'thereminPitch', 'thereminVolume', 'thereminBeat', 'thereminStyle', 'thereminBpm', 'thereminDrumVolume', 'thereminRecord', 'thereminReplay', 'thereminDelete', 'thereminClose', 'thereminStatus']) assert.ok(body.includes('id="' + id + '"'), id);
  assert.match(body, /aria-describedby="thereminInstructions thereminKeyboard"/);
  assert.equal([...body.matchAll(/type="range"/g)].length, 4);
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

test('four original patterns are distinct, sync to the selected BPM and validate strictly', () => {
  assert.deepEqual(Object.keys(BEAT_STYLES), ['lofi', 'funk', 'techno', 'ambient']);
  const patterns = Object.keys(BEAT_STYLES).map(style => Array.from({ length: 16 }, (_, i) => beatHits({ ...DEFAULT_BEAT, style }, i)));
  assert.equal(new Set(patterns.map(JSON.stringify)).size, 4);
  assert.deepEqual(beatHits({ ...DEFAULT_BEAT, style: 'techno' }, 4), ['kick', 'snare']);
  assert.deepEqual(beatHits(DEFAULT_BEAT, 16), beatHits(DEFAULT_BEAT, 0));
  assert.equal(stepSeconds(60), .25); assert.equal(stepSeconds(120), .125);
  for (const bad of [{ ...DEFAULT_BEAT, bpm: 59 }, { ...DEFAULT_BEAT, bpm: 161 }, { ...DEFAULT_BEAT, bpm: 80.5 }, { ...DEFAULT_BEAT, volume: 101 }, { ...DEFAULT_BEAT, style: ['lofi'] }, { ...DEFAULT_BEAT, style: 'constructor' }]) assert.equal(validBeat(bad), false);
});

test('old solo takes are compatible and v2 metadata is bounded, including drum-only recordings', () => {
  const frames = [[500, 0], [750, 500]];
  assert.deepEqual(parseRecording(JSON.stringify({ v: 1, frames })), { frames, beat: null });
  const drumOnly = { v: 2, frames: [[500, 0]], beat: DEFAULT_BEAT };
  assert.deepEqual(parseRecording(JSON.stringify(drumOnly)), { frames: drumOnly.frames, beat: DEFAULT_BEAT });
  for (const value of [{ ...drumOnly, beat: { ...DEFAULT_BEAT, bpm: 1000 } }, { ...drumOnly, beat: { ...DEFAULT_BEAT, volume: 0 } }, { ...drumOnly, beat: undefined }, { ...drumOnly, beat: null }, { ...drumOnly, v: 3 }]) assert.equal(parseRecording(JSON.stringify(value)), null);
});

test('rhythm is optional; note release leaves the beat running; tempo/style restart and volume adjusts in place', async () => {
  const f = fixture();
  f.ui.open(); await unlock(f);
  assert.equal(f.el('thereminBeat').attrs['aria-pressed'], 'false');
  assert.ok(!f.sound.some(e => e[0] === 'beat'));
  f.click('thereminBeat');
  assert.deepEqual(f.sound.at(-1), ['beat', DEFAULT_BEAT]);
  f.pointer('pointerdown'); await micro(); f.pointer('pointerup');
  assert.deepEqual(f.sound.at(-1), ['silence']);
  assert.equal(f.el('thereminBeat').attrs['aria-pressed'], 'true');
  f.el('thereminStyle').value = 'techno'; f.el('thereminStyle').fire('change');
  assert.deepEqual(f.sound.at(-1), ['beat', { style: 'techno', bpm: 128, volume: 55 }]);
  f.el('thereminBpm').value = '140'; f.el('thereminBpm').fire('change');
  assert.deepEqual(f.sound.at(-1), ['beat', { style: 'techno', bpm: 140, volume: 55 }]);
  f.el('thereminDrumVolume').value = '42'; f.el('thereminDrumVolume').fire('input');
  assert.deepEqual(f.sound.at(-1), ['beat volume', 42]);
  f.click('thereminBeat'); assert.deepEqual(f.sound.at(-1), ['beat stop']);
  f.click('thereminBeat'); f.win.fire('blur');
  assert.equal(f.el('thereminBeat').attrs['aria-pressed'], 'false');
  assert.deepEqual(f.sound.at(-1), ['beat stop']);
  f.ui.close();
});

test('recording restarts beat one, keeps settings fixed, and replays the saved rhythm after reopening', async () => {
  const f = fixture();
  f.ui.open(); await unlock(f);
  f.el('thereminStyle').value = 'funk'; f.el('thereminStyle').fire('change');
  f.el('thereminBpm').value = '115'; f.el('thereminBpm').fire('change');
  f.el('thereminDrumVolume').value = '65'; f.el('thereminDrumVolume').fire('input');
  const expected = { style: 'funk', bpm: 115, volume: 65 };
  f.click('thereminBeat'); f.click('thereminRecord');
  assert.deepEqual(f.sound.filter(e => e[0] === 'beat'), [['beat', expected], ['beat', expected]]);
  for (const id of ['thereminBeat', 'thereminStyle', 'thereminBpm', 'thereminDrumVolume']) assert.equal(f.el(id).disabled, true);
  f.el('thereminBpm').value = '60'; f.el('thereminBpm').fire('change'); // ignored even if sent programmatically
  f.pointer('pointerdown', 70, 20); await micro(); f.advance(100); f.pointer('pointerup'); f.advance(50);
  f.click('thereminRecord');
  const take = parseRecording(f.storage.get(TAKE_PREFIX + 'guest'));
  assert.deepEqual(take.beat, expected);
  assert.ok(take.frames.some(frame => frame[1] > 0));
  assert.match(f.el('thereminTake').textContent, /Funk · 115 BPM/);
  f.ui.close(); f.ui.open(); await unlock(f);
  f.click('thereminReplay'); await micro();
  assert.deepEqual(f.sound.at(-1), ['play', take.frames, expected]);
  assert.equal(f.el('thereminStyle').value, 'funk'); assert.equal(f.el('thereminBpm').value, '115');
  f.advance(take.frames.length * FRAME_MS);
  assert.deepEqual(f.sound.slice(-2), [['beat stop'], ['silence']]);
  assert.equal(f.el('thereminBeat').attrs['aria-pressed'], 'false');
  assert.equal(f.el('thereminStyle').value, 'lofi', 'prior live controls restore; the loop does not start on its own');
  f.ui.close();
});

test('a drum-only take is saved; restarting or muting stops the loop even during recording', async () => {
  const f = fixture();
  f.ui.open(); await unlock(f); f.click('thereminBeat'); f.click('thereminRecord'); f.advance(500);
  f.click('thereminEnable');
  assert.deepEqual(f.sound.slice(-2), [['beat stop'], ['close']]);
  const saved = parseRecording(f.storage.get(TAKE_PREFIX + 'guest'));
  assert.deepEqual(saved.beat, DEFAULT_BEAT);
  assert.ok(saved.frames.every(row => row[1] === 0));
  assert.equal(f.timers.size, 0);
});

test('drum scheduler uses an audio-clock lookahead, skips elapsed steps and hard-stops a replay', () => {
  const events = [], timers = new Map(), sources = [];
  let id = 0;
  const param = label => ({
    value: 0, setValueAtTime: (v,t) => events.push([label,'value',v,t]),
    setTargetAtTime: (v,t) => events.push([label,'target',v,t]),
    exponentialRampToValueAtTime: (v,t) => events.push([label,'ramp',v,t]),
    cancelScheduledValues: t => events.push([label,'cancel',t])
  });
  function source(kind) {
    const n = { frequency: param(kind + ' freq'), connect() {}, disconnect() {}, start: at => events.push([kind,'start',at]), stop: at => events.push([kind,'stop',at]) };
    sources.push(n); return n;
  }
  const ctx = { state:'running', currentTime:10, sampleRate:48000, destination:{},
    createGain: () => ({ gain:param('gain'), connect() {}, disconnect: () => events.push(['gain','disconnect']) }),
    createOscillator: () => source('osc'), createBufferSource: () => source('noise'),
    createBiquadFilter: () => ({ frequency:{}, Q:{}, connect() {}, disconnect() {} }),
    createBuffer: (ch,len) => ({ getChannelData: () => new Float32Array(len) })
  };
  const player = createBeatPlayer(ctx, { every: fn => { timers.set(++id,fn); return id; }, cancel: i => timers.delete(i) });
  assert.equal(player.start({ ...DEFAULT_BEAT, style:'techno', bpm:120 }), true);
  assert.ok(events.some(e => e[0] === 'osc' && e[1] === 'start' && e[2] === 10));
  assert.equal(timers.size,1);
  const n = events.length; ctx.currentTime = 100;
  [...timers.values()][0]();
  assert.ok(events.length - n < 50, 'does not replay thousands of stale hits');
  player.volume(25);
  assert.ok(events.some(e => e[0] === 'gain' && e[1] === 'target' && e[2] === .25));
  player.stop(); assert.equal(timers.size,0);
  assert.ok(events.some(e => e[0] === 'gain' && e[1] === 'value' && e[2] === 0 && e[3] === 100));
  events.length = 0;
  assert.equal(player.replay(DEFAULT_BEAT, 100.15, .3),true);
  assert.equal(timers.size,0);
  assert.ok(events.some(e => e[0] === 'gain' && e[1] === 'value' && e[2] === 0 && Math.abs(e[3] - 100.45) < 1e-9));
  assert.ok(events.filter(e => e[1] === 'stop').every(e => e[2] <= 100.45 + 1e-9));
  player.stop();
});

test('Theremin melody and recorded drums share the same audio-clock start and end', async () => {
  const events = [];
  let oscillatorCount = 0, gainCount = 0;
  const param = label => ({
    value:0,
    setValueAtTime:(v,t)=>events.push([label,'value',v,t]),
    setTargetAtTime:(v,t)=>events.push([label,'target',v,t]),
    exponentialRampToValueAtTime:(v,t)=>events.push([label,'ramp',v,t]),
    cancelScheduledValues:t=>events.push([label,'cancel',t]),
  });
  const ctx = {
    state:'running', currentTime:5, sampleRate:48000, destination:{},
    createOscillator() { const id = ++oscillatorCount; return { frequency:param('osc'+id), connect(){}, disconnect(){}, start:t=>events.push(['osc'+id,'start',t]), stop(){} }; },
    createGain() { const id = ++gainCount; return { gain:param('gain'+id), connect(){}, disconnect:()=>events.push(['gain'+id,'disconnect']) }; },
    createBufferSource:()=>({ connect(){}, disconnect(){}, start:t=>events.push(['noise','start',t]), stop(){} }),
    createBiquadFilter:()=>({ frequency:{}, Q:{}, connect(){}, disconnect(){} }),
    createBuffer:(ch,len)=>({ getChannelData:()=>new Float32Array(len) }),
    async close(){ this.state='closed'; },
  };
  const audio = createThereminAudio(()=>ctx);
  assert.equal(await audio.start(), true);
  const clip = [[500,500],[800,900],[800,0]];
  const lag = audio.play(clip, DEFAULT_BEAT);
  const start = 5 + lag / 1000, end = start + clip.length * FRAME_MS / 1000;
  assert.ok(events.some(e=>e[0]==='osc1' && e[1]==='target' && e[3]===start));
  assert.ok(events.some(e=>e[0]==='osc2' && e[1]==='start' && e[2]===start));
  assert.ok(events.some(e=>e[0]==='gain1' && e[1]==='value' && e[2]===0 && e[3]===end));
  assert.ok(events.some(e=>e[0]==='gain2' && e[1]==='value' && e[2]===0 && e[3]===end));
  audio.silence();
  assert.ok(!events.some(e=>e[0]==='gain2' && e[1]==='disconnect'), 'normal note silence does not cut the rhythm bus');
  audio.stopBeat();
  assert.ok(events.some(e=>e[0]==='gain2' && e[1]==='disconnect'));
  audio.close();
});

test('style auto-matches its voice, snapped pitches stay in A minor pentatonic, and all arrangements are original and distinct', () => {
  const styles = Object.keys(BEAT_STYLES);
  const tracks = styles.map(style => Array.from({length:64},(_,i)=>soundtrackNotes(style,i)));
  assert.equal(new Set(tracks.map(JSON.stringify)).size,4);
  for (const style of styles) {
    const s=resolveSynth('auto','scale','preset',{...DEFAULT_BEAT,style});
    assert.equal(s.preset,STYLE_VOICE[style]); assert.ok(VOICES[s.preset]);
  }
  const inKey = n=>[0,3,5,7,10].includes(((n-9)%12+12)%12);
  assert.ok(tracks.flat(2).every(n=>inKey(n.midi)));
  for(let p=0;p<=100;p++) {
    assert.ok(inKey(pitchMidi(p/100,'scale')));
    assert.equal(pitchMidi(p/100,'pulse'),pitchMidi(p/100,'scale'));
  }
  assert.equal(pitchMidi(.501,'free'),48+36*.501);
  assert.deepEqual(soundtrackChoice({style:'constructor',bpm:90,volume:60}),DEFAULT_BEAT);
});

test('v4 takes preserve the new groove and synth; older takes retain their original sound', async () => {
  const f=fixture(); f.ui.open();
  f.el('thereminStyle').value='techno'; f.el('thereminStyle').fire('change');
  f.el('thereminMode').value='pulse'; f.el('thereminMode').fire('change');
  f.el('thereminEffect').value='echo'; f.el('thereminEffect').fire('change');
  f.click('thereminSoundtrack');
  assert.deepEqual(f.soundtrack,[{style:'techno',bpm:128,volume:55}]);
  assert.deepEqual(f.sound,[], 'choosing a soundtrack never enables audio');
  await unlock(f);
  const expected={preset:'mainframe',mode:'pulse',effect:'echo',bpm:128};
  assert.deepEqual(f.configured.at(-1),expected);
  f.click('thereminBeat'); f.click('thereminRecord');
  assert.equal(f.el('thereminPreset').disabled,true);
  assert.equal(f.el('thereminSoundtrack').disabled,true);
  f.el('thereminPreset').value='classic'; f.el('thereminPreset').fire('change');
  f.pointer('pointerdown'); await micro(); f.advance(100); f.pointer('pointerup'); f.click('thereminRecord');
  const key=TAKE_PREFIX+'guest', raw=JSON.parse(f.storage.get(key));
  assert.equal(raw.v,4); assert.deepEqual(raw.synth,expected);
  assert.equal(parseRecording(JSON.stringify(raw)).groove,true);
  assert.equal(parseRecording(JSON.stringify({...raw,v:3})).groove,undefined);
  assert.deepEqual(parseRecording(JSON.stringify(raw)).synth,expected);
  for(const synth of [{...expected,preset:'missing'},{...expected,effect:'constructor'},{...expected,mode:'random'},{...expected,bpm:84},null]) {
    assert.equal(parseRecording(JSON.stringify({...raw,synth})),null);
  }
  f.ui.close(); f.ui.open(); await unlock(f); f.click('thereminReplay'); await micro();
  assert.deepEqual(f.configured.at(-1),expected);
  assert.deepEqual(f.plays.at(-1),{full:true,modern:true});
  f.advance(raw.frames.length*FRAME_MS); assert.equal(f.configured.at(-1).preset,'harbor');
  f.ui.close(); f.storage.set(key,JSON.stringify({...raw,v:3}));
  f.ui.open(); await unlock(f); f.click('thereminReplay'); await micro();
  assert.deepEqual(f.plays.at(-1),{full:true,modern:false});
  f.ui.close(); f.storage.set(key,JSON.stringify({v:1,frames:[[500,500]]}));
  f.ui.open(); await unlock(f); f.click('thereminReplay'); await micro();
  assert.deepEqual(f.configured.at(-1),CLASSIC);
  f.ui.close();
});

function graphFixture() {
  const events=[], nodes=[], timers=new Map(); let serial=0;
  const param=(id,key)=>({value:0,setValueAtTime:(v,t)=>events.push([id,key,'value',v,t]),
    setTargetAtTime:(v,t)=>events.push([id,key,'target',v,t]),
    exponentialRampToValueAtTime:(v,t)=>events.push([id,key,'exp',v,t]),
    linearRampToValueAtTime:(v,t)=>events.push([id,key,'linear',v,t]),
    cancelScheduledValues:t=>events.push([id,key,'cancel',t])});
  function make(kind,params=[]) {
    const id=++serial, n={id,kind,connect:to=>events.push([id,'connect',to.id]),disconnect:()=>events.push([id,'disconnect']),
      start:t=>events.push([id,'start',t]),stop:t=>events.push([id,'stop',t])};
    for(const p of params) n[p]=param(id,p); nodes.push(n); return n;
  }
  const ctx={state:'running',currentTime:10,sampleRate:48000,destination:{id:'dest'},
    createGain:()=>make('gain',['gain']),createOscillator:()=>make('osc',['frequency','detune']),
    createDelay:()=>make('delay',['delayTime']),createWaveShaper:()=>make('shaper'),
    createBiquadFilter:()=>make('filter',['frequency','Q']),createBufferSource:()=>make('noise'),
    createBuffer:(ch,len)=>({getChannelData:()=>new Float32Array(len)})};
  return {ctx,nodes,events,timers,every:fn=>{timers.set(++serial,fn);return serial;},cancel:id=>timers.delete(id)};
}

test('each synth effect produces its own graph, pulse uses BPM, and replay output gate hard-mutes',()=>{
  for(const effect of ['off','echo','glitch','bitcrusher','harmony','filter']) {
    const f=graphFixture(), voice=createVoice(f.ctx,{preset:'harbor',mode:'pulse',effect,bpm:120},10.15);
    assert.ok(f.nodes.some(n=>n.kind==='osc' && n.frequency.value===(effect==='glitch'?8:4)));
    assert.equal(f.nodes[0].gain.value,0);
    if(effect==='echo') assert.ok(f.nodes.some(n=>n.kind==='delay'&&n.delayTime.value===.375));
    if(effect==='bitcrusher') assert.ok(f.nodes.some(n=>n.kind==='shaper'&&n.curve.length===1025));
    if(effect==='filter') assert.ok(f.nodes.some(n=>n.kind==='filter'&&n.Q.value===5));
    voice.set(.7,1,10.15); voice.end(10.65);
    assert.ok(f.events.some(e=>e[0]===f.nodes[0].id&&e[1]==='gain'&&e[2]==='value'&&e[3]===0&&e[4]===10.65));
    voice.close(); assert.ok(f.nodes.every(n=>f.events.some(e=>e[0]===n.id&&e[1]==='disconnect')));
  }
});

test('backing players share drum/note clock, honor volume and stop all timers and sources; replay is finite',()=>{
  const f=graphFixture(), dest={id:'music'};
  const track=createSoundtrack(f.ctx,{destination:dest,every:f.every,cancel:f.cancel});
  assert.equal(track.start({...DEFAULT_BEAT,style:'techno',bpm:120},10.05),true);
  assert.equal(f.timers.size,2);
  assert.ok(f.events.some(e=>e[1]==='connect'&&e[2]==='music'));
  assert.ok(f.events.filter(e=>e[1]==='start'&&e[2]===10.05).length>=2);
  track.volume(25); assert.ok(f.events.some(e=>e[1]==='gain'&&e[2]==='target'&&e[3]===.2));
  f.ctx.currentTime=100; for(const fn of [...f.timers.values()]) fn();
  track.stop(); assert.equal(f.timers.size,0);
  assert.equal(track.replay(DEFAULT_BEAT,100.15,.3),true);
  assert.equal(f.timers.size,0);
  const end=100.15+.3;
  assert.ok(f.events.some(e=>e[1]==='gain'&&e[2]==='value'&&e[3]===0&&Math.abs(e[4]-end)<1e-9));
  track.stop();
});

test('modern grooves are distinct four-bar loops with controlled accents and stable swing',()=>{
  const patterns=[];
  for(const style of Object.keys(GROOVES)){
    const beat={...DEFAULT_BEAT,style,bpm:120};
    const bars=Array.from({length:64},(_,i)=>grooveHits(beat,i));
    assert.notDeepEqual(bars.slice(0,16),bars.slice(48,64),style+' has a fill');
    assert.deepEqual(bars,Array.from({length:64},(_,i)=>grooveHits(beat,i+64)));
    const hits=bars.flat();
    assert.ok(new Set(hits.map(h=>h.velocity)).size>3);
    assert.ok(hits.some(h=>h.kind==='open'));
    assert.ok(hits.some(h=>h.kind==='rim'));
    assert.ok(hits.every(h=>h.velocity>0&&h.velocity<=1.05&&h.offset>=0&&h.offset<.1));
    assert.ok(grooveStepTime(beat,1)>stepSeconds(120));
    assert.equal(grooveStepTime(beat,1,0,false),stepSeconds(120));
    assert.equal(grooveStepTime(beat,64),64*stepSeconds(120));
    for(let i=1;i<64;i++) assert.ok(grooveStepTime(beat,i)>grooveStepTime(beat,i-1));
    patterns.push(JSON.stringify(bars));
  }
  assert.equal(new Set(patterns).size,4);
  assert.deepEqual(grooveHits(null,0),[]);
  assert.deepEqual(grooveHits(DEFAULT_BEAT,-1),[]);
});

test('each modern percussion kit layers original synthesis with bounded envelopes',()=>{
  for(const style of Object.keys(GROOVES)){
    const beat={...DEFAULT_BEAT,style,bpm:120};
    const modern=graphFixture(), old=graphFixture(), start=10.1, seconds=4.17, end=start+seconds;
    for(const [f,enabled] of [[modern,true],[old,false]]){
      const player=createBeatPlayer(f.ctx,{modern:enabled,every:f.every,cancel:f.cancel});
      assert.equal(player.replay(beat,start,seconds),true);
      assert.equal(f.timers.size,0);
      const ends=f.events.filter(e=>e[1]==='stop');
      assert.ok(ends.length>0);
      assert.ok(ends.every(e=>e[2]<=end));
      assert.ok(f.events.some(e=>e[0]===f.nodes[0].id&&e[1]==='gain'&&e[2]==='value'&&e[3]===0&&e[4]===end));
      player.stop();
    }
    assert.ok(modern.nodes.filter(n=>n.kind==='osc').length>old.nodes.filter(n=>n.kind==='osc').length);
    assert.ok(modern.nodes.some(n=>n.kind==='filter'&&n.frequency.value===GROOVES[style].open[0]));
    assert.ok(modern.nodes.some(n=>n.kind==='osc'&&n.type==='triangle'));
  }
});

test('funk bass and percussion lock to the same swung step while classic replay stays straight',()=>{
  const choice={...DEFAULT_BEAT,style:'funk',bpm:120}, start=10.1;
  const bass=midiHz(soundtrackNotes('funk',3)[0].midi);
  for(const modern of [true,false]){
    const f=graphFixture(),track=createSoundtrack(f.ctx,{every:f.every,cancel:f.cancel});
    assert.equal(track.replay(choice,start,1,modern),true);
    const at=grooveStepTime(choice,3,start,modern);
    const starters=new Set(f.events.filter(e=>e[1]==='start'&&Math.abs(e[2]-at)<1e-9).map(e=>e[0]));
    assert.ok(f.nodes.some(n=>starters.has(n.id)&&n.kind==='osc'&&n.frequency.value===bass));
    assert.ok(f.events.some(e=>starters.has(e[0])&&e[1]==='frequency'&&e[2]==='value'&&e[3]===(modern?GROOVES.funk.kick[0]:145)));
    track.stop();
  }
});
