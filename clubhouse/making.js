/**
 * clubhouse/making.js
 * Two small things anyone can make and pass on: a picture (12 by 12, eight colours) and a tune
 * (eight steps, eight rows). No DOM here, so the rules are testable under Node; making-rooms.js draws them.
 *
 * A finished piece is only a short code in a link, so there is nothing new to store:
 *   https://charlestonhacks.com/clubhouse/#paint=<72 characters>   ·   #tune=<11 characters>
 * Hanging one in the Lounge posts that link as an ordinary Guestbook note, under the Guestbook's own
 * rules and moderation. The Lounge shows such a note as the picture or the tune itself.
 */
export const SIZE = 12; // a picture is SIZE by SIZE
export const COLORS = [
  { name: 'night', hex: '#1e1208' }, { name: 'cream', hex: '#ffe2a8' }, { name: 'sun', hex: '#ffd166' }, { name: 'coral', hex: '#ff8a65' },
  { name: 'red', hex: '#c0392b' }, { name: 'green', hex: '#8ef0b5' }, { name: 'teal', hex: '#2f8f86' }, { name: 'sky', hex: '#6fd3ff' },
];
export const STEPS = 8;
/** Top to bottom. The notes are a pentatonic scale, so any of them sound well together. */
export const SOUNDS = [
  { name: 'high C', hz: 523.25 }, { name: 'A', hz: 440 }, { name: 'G', hz: 392 }, { name: 'E', hz: 329.63 }, { name: 'D', hz: 293.66 }, { name: 'low C', hz: 261.63 },
  { name: 'tick', drum: 'tick' }, { name: 'boom', drum: 'boom' },
];
/** One kind of piece: how many squares, how many values each can take (as bits), and how long its code is. */
export const KINDS = {
  paint: { squares: SIZE * SIZE, bits: 3, length: 72 },
  tune: { squares: STEPS * SOUNDS.length, bits: 1, length: 11 },
};
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export const blank = (kind) => new Array(KINDS[kind].squares).fill(0);
export const isBlank = (squares) => squares.every((v) => !v);
export function encode(kind, squares) {
  const { bits } = KINDS[kind];
  const all = squares.map((v) => v.toString(2).padStart(bits, '0')).join('');
  return (all.match(/.{1,6}/g) || []).map((six) => ABC[parseInt(six.padEnd(6, '0'), 2)]).join('');
}
/** The squares a code stands for, or null for anything that isn't exactly one. */
export function decode(kind, code) {
  const k = KINDS[kind];
  if (!k || typeof code !== 'string' || code.length !== k.length || /[^\w-]/.test(code)) return null;
  const all = [...code].map((c) => ABC.indexOf(c).toString(2).padStart(6, '0')).join('');
  const squares = Array.from({ length: k.squares }, (_, i) => parseInt(all.slice(i * k.bits, (i + 1) * k.bits), 2));
  return encode(kind, squares) === code ? squares : null; // one code per piece
}

const PAGE = 'https://charlestonhacks.com/clubhouse/';
export const linkTo = (kind, squares) => `${PAGE}#${kind}=${encode(kind, squares)}`;
/** The note that hangs a piece in the Lounge. It still reads properly on the older board page. */
export const noteFor = (kind, squares) => `${kind === 'paint' ? 'I painted this in the Clubhouse:' : 'I made this tune in the Clubhouse:'} ${linkTo(kind, squares)}`;
/** The piece in a note, if it has one: { kind, squares, code, words } (words: the rest of the note). */
export function pieceIn(text) {
  const m = /https:\/\/charlestonhacks\.com\/clubhouse\/#(paint|tune)=([\w-]+)/.exec(String(text || ''));
  const squares = m && decode(m[1], m[2]);
  if (!squares || isBlank(squares)) return null;
  const words = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim();
  return { kind: m[1], squares, code: m[2], words: /^I (painted this|made this tune) in the Clubhouse:$/.test(words) ? '' : words };
}
/** The piece in the page's own address: #paint=… or #tune=… */
export function pieceAt(hash) {
  const m = /^#(paint|tune)=([\w-]+)$/.exec(String(hash || ''));
  const squares = m && decode(m[1], m[2]);
  return squares ? { kind: m[1], squares } : null;
}

/** Something to make this week, the same for everyone. */
const IDEAS = {
  paint: ['something you can see from the harbor', 'your favorite lunch', 'an animal that could run for mayor', 'the inside of your head on Monday', 'a boat with a job', 'a house on Rainbow Row', 'the weather right now', 'a robot who needs a hug', 'something that glows', 'a very small monster', 'your neighborhood from above', 'the best thing in your fridge'],
  tune: ['a rainy Tuesday', 'riding a bike over the bridge', 'a robot falling asleep', 'the last day of school', 'high tide', 'finding a parking spot downtown', 'a pelican with somewhere to be', 'the first cup of coffee', 'a bug you finally fixed', 'the ice cream truck', 'walking home late', 'winning at cards'],
};
export function ideaFor(kind, now = Date.now()) {
  const week = Math.floor((now / 86400000 + 3) / 7); // weeks begin on Monday
  return IDEAS[kind][week % IDEAS[kind].length];
}

/* ---- sound. Every function takes the audio context, where to play, and when (the context's own clock). */
function pluck(ctx, out, { type = 'triangle', from, to = from, drop = 0.18, level, attack = 0.008, long, when }) {
  const gain = ctx.createGain(); gain.connect(out);
  const o = ctx.createOscillator(); o.connect(gain); o.type = type;
  o.frequency.setValueAtTime(from, when); if (to !== from) o.frequency.exponentialRampToValueAtTime(to, when + drop);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(level, when + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + long);
  o.start(when); o.stop(when + long + 0.02);
}
/** One of the squares' sounds. */
function voice(ctx, out, s, when, loud = 1) {
  if (s.drum === 'tick') pluck(ctx, out, { type: 'square', from: 6200, level: 0.12 * loud, long: 0.05, when });
  else if (s.drum) pluck(ctx, out, { type: 'sine', from: 150, to: 45, level: 0.9 * loud, long: 0.25, when });
  else {
    // Ambient: two soft tones a hair apart, so they shimmer, and a faint bell an octave up. It swells in and takes its time to go.
    pluck(ctx, out, { type: 'sine', from: s.hz * 0.9985, level: 0.2 * loud, attack: 0.045, long: 1.9, when });
    pluck(ctx, out, { type: 'triangle', from: s.hz * 1.0015, level: 0.13 * loud, attack: 0.06, long: 1.5, when });
    pluck(ctx, out, { type: 'sine', from: s.hz * 2, level: 0.05 * loud, attack: 0.012, long: 0.9, when });
  }
}
const hiss = new WeakMap();
function noise(ctx, out, { freq, level, long, when }) {
  let b = hiss.get(ctx);
  if (!b) { b = ctx.createBuffer(1, Math.floor(ctx.sampleRate / 4), ctx.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i += 1) d[i] = Math.random() * 2 - 1; hiss.set(ctx, b); }
  const n = ctx.createBufferSource(); n.buffer = b; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = freq; const gain = ctx.createGain();
  gain.gain.setValueAtTime(level, when); gain.gain.exponentialRampToValueAtTime(0.0001, when + long);
  n.connect(f); f.connect(gain); gain.connect(out); n.start(when); n.stop(when + long + 0.02);
}
/**
 * The band behind every tune: four bars round and round, one chord to a bar. The chords (A minor 7,
 * F major 9, C 6, G sus 4) are made only of the squares' own five notes, so nothing anyone presses can clash.
 */
export const BAND = [
  { bass: 110, chord: [220, 261.63, 329.63, 392] },
  { bass: 87.31, chord: [196, 220, 261.63, 329.63] },
  { bass: 130.81, chord: [196, 220, 261.63, 329.63] },
  { bass: 98, chord: [196, 261.63, 293.66, 392] },
];
/**
 * How the band plays just now, from what's on the grid and how long it has been going. A few squares:
 * soft chords. More: it joins in, then plays out. Every sixteen bars the drums step away for two bars
 * and roll back in, so it can be left on. Nobody has to know any of this.
 */
export function mood(squares, step) {
  const on = squares.filter(Boolean).length; const bar = Math.floor(step / STEPS) % 16;
  const away = bar === 12 || bar === 13;
  return { drums: !away && on >= 4, full: !away && on >= 9, roll: on >= 4 && (bar === 7 || bar === 13) && step % STEPS >= 6 };
}
/** After ten at night, until five: slower and quieter. */
export const isLate = (hour) => hour >= 22 || hour < 5;

function band(ctx, out, step, when, beat, { drums, full, roll }, late) {
  const { bass, chord } = BAND[Math.floor(step / STEPS) % BAND.length]; const at = step % STEPS; const hush = late ? 0.55 : 1;
  const kick = (level) => pluck(ctx, out, { type: 'sine', from: 120, to: 42, level: level * hush, long: 0.22, when });
  const hat = (level, t = when) => noise(ctx, out, { freq: 7500, level: level * hush, long: 0.045, when: t });
  const snare = (level, t = when) => noise(ctx, out, { freq: 1400, level: level * hush, long: 0.14, when: t });
  if (drums) {
    if (at === 0 || at === 3 || at === 5) kick(0.55);
    if (at === 2 || at === 6) snare(0.16);
    hat(at % 2 ? 0.07 : 0.035);
    if (full && !late) { hat(0.03, when + beat * 0.5); if (at === 7) kick(0.35); }
  } else if (at % 2) hat(0.025);
  if (roll) for (const t of [0, 0.5]) snare(at === 6 ? 0.08 : 0.15, when + beat * t);
  const low = drums ? (full ? [0, 3, 5, 6] : [0, 3, 6]) : [0];
  if (low.includes(at)) {
    const hz = at === 6 ? bass * 1.5 : bass; const long = beat * (drums ? 2 : 6);
    pluck(ctx, out, { from: hz, level: 0.28, attack: 0.015, long, when });
    pluck(ctx, out, { from: hz * 2, level: 0.14, attack: 0.015, long: long * 0.75, when }); // what a phone's small speaker can play of it
  }
  if (at === 0) for (const hz of chord) pluck(ctx, out, { type: 'sine', from: hz, level: 0.08, attack: 0.12, long: beat * STEPS, when });
  if (full && at === 4) for (const hz of chord) pluck(ctx, out, { from: hz * 2, level: 0.025, attack: 0.01, long: beat * 1.5, when });
}
/** Everything heard at one step: the band, and whichever squares are on, each with a soft echo. Off-beats lean back a little. */
export function playStep(ctx, out, squares, step, at, beat, late = false) {
  const when = at + (step % 2 ? beat * 0.14 : 0); const col = step % STEPS;
  band(ctx, out, step, when, beat, mood(squares, step), late);
  SOUNDS.forEach((s, row) => {
    if (!squares[row * STEPS + col]) return;
    voice(ctx, out, s, when);
    if (s.hz) for (const [later, level] of [[1.5, 0.085], [3, 0.05], [4.5, 0.025]]) pluck(ctx, out, { type: 'sine', from: s.hz, level, attack: 0.07, long: 1.4, when: when + beat * later }); // drifting off
  });
}

/**
 * Clubhouse Radio's running order: each tune for eight bars, then the next, round and round. fresh() is
 * asked for the list at the start of every lap, so a tune hung meanwhile joins in and a removed one goes.
 */
export const SONG = STEPS * 8;
export function createStation(fresh) {
  let list = []; let from = 0; const aired = new Map();
  return {
    /** The tune at a step. Steps only go forward. */
    at(step) {
      const n = Math.floor(step / SONG);
      if (!list.length || n - from >= list.length) { list = fresh(); from = n; }
      const song = list[n - from];
      aired.set(n, song); aired.delete(n - 3);
      return song;
    },
    /** What was chosen for a step already asked for: sound is scheduled a little before it is heard. */
    was: (step) => aired.get(Math.floor(step / SONG)),
  };
}

/** Plays tunes, one at a time. onStep(column, step) follows along; onStep(-1) when it stops. */
export function createPlayer({ win = window, hour = () => new Date().getHours() } = {}) {
  let ctx = null; let out = null; let timer = null; let step = 0; let at = 0; let left = 0; let read = null; let told = () => {};
  const waiting = [];
  // iPhones mute web sound when the phone is on silent, unless the page says it is playing something on
  // purpose, as a video does. Someone pressed Play or a square, so it is; afterwards that is given back.
  const session = (type) => { try { if (win.navigator?.audioSession) win.navigator.audioSession.type = type; } catch (_) { /* older phones follow the switch */ } };
  let giveBack = null;
  let bus = null; // this tune's own way out, so Stop silences notes that are still ringing
  function ready() {
    win.clearTimeout(giveBack); session('playback');
    if (!ctx) {
      const Audio = win.AudioContext || win.webkitAudioContext;
      if (!Audio) return false;
      ctx = new Audio(); out = ctx.createGain(); out.gain.value = 0.42; out.connect(ctx.destination);
    }
    if (ctx.state !== 'running') ctx.resume?.().catch(() => {});
    return true;
  }
  // On the lock screen and the keyboard's media keys, where a browser offers them: what is playing, and a way to stop it.
  const label = (on, title) => {
    try {
      const m = win.navigator?.mediaSession; if (!m) return;
      if (on && win.MediaMetadata) m.metadata = new win.MediaMetadata({ title, artist: 'CharlestonHacks' });
      m.playbackState = on ? 'playing' : 'none';
      for (const a of ['pause', 'stop']) m.setActionHandler(a, on ? stop : null);
    } catch (_) { /* it plays without them */ }
  };
  function stop() {
    if (!timer) { win.clearTimeout(giveBack); if (ctx) session('auto'); return; }
    win.clearInterval(timer); timer = null; waiting.splice(0).forEach((t) => win.clearTimeout(t)); session('auto'); label(false);
    const old = bus; bus = null; old.gain.setTargetAtTime(0, ctx.currentTime, 0.02); win.setTimeout(() => old.disconnect(), 200);
    const say = told; told = () => {}; say(-1);
  }
  return {
    stop,
    playing: () => !!timer,
    /** Back in sight: an iPhone may have paused the sound, so start it again, or say plainly that it stopped. */
    async wake() {
      if (!timer || ctx.state === 'running') return;
      await Promise.race([Promise.resolve(ctx.resume?.()).catch(() => {}), new Promise((done) => { win.setTimeout(done, 700); })]);
      if (timer && ctx.state !== 'running') stop();
    },
    /** One sound, straight away: what a square does. */
    touch(row) { if (!ready()) return; voice(ctx, out, SOUNDS[row], ctx.currentTime); giveBack = win.setTimeout(() => { if (!timer) session('auto'); }, 2100); },
    /** squares(step) is read at every step, so a tune can change while it plays. rounds: 0 goes on until stopped. */
    play(squares, { rounds = 0, title = 'A Clubhouse tune', onStep = () => {} } = {}) {
      stop();
      if (!ready()) return false;
      const late = isLate(hour()); const beat = late ? 0.32 : 0.27;
      bus = ctx.createGain(); bus.connect(out); read = squares; told = onStep; step = 0; left = rounds ? rounds * STEPS : Infinity; at = ctx.currentTime + 0.08;
      label(true, title);
      timer = win.setInterval(() => {
        // Out of sight, browsers run this only now and then, so it works further ahead.
        const ahead = ctx.currentTime + (win.document?.hidden ? 4 : 0.12);
        while (at < ctx.currentTime && left > 1) { step += 1; left -= 1; at += beat; } // held up: carry on from here, don't hurry to catch up
        while (timer && at < ahead) {
          if (left <= 0) { waiting.push(win.setTimeout(stop, Math.max(0, (at - ctx.currentTime) * 1000) + 1800)); left = NaN; }
          if (!(left > 0)) return;
          const col = step % STEPS; const now = step;
          playStep(ctx, bus, read(step), step, at, beat, late);
          waiting.push(win.setTimeout(() => told(col, now), Math.max(0, (at - ctx.currentTime) * 1000)));
          if (waiting.length > 64) waiting.splice(0, 32);
          step += 1; left -= 1; at += beat;
        }
      }, 30);
      return true;
    },
  };
}
