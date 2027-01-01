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

/** Plays tunes, one at a time. onStep(step) follows along; onStep(-1) when it stops. */
export function createPlayer({ win = window, beat = 0.24 } = {}) {
  let ctx = null; let out = null; let timer = null; let step = 0; let at = 0; let left = 0; let read = null; let told = () => {};
  const waiting = [];
  // iPhones mute web sound when the phone is on silent, unless the page says it is playing something on
  // purpose, as a video does. Someone pressed Play or a square, so it is; afterwards that is given back.
  const session = (type) => { try { if (win.navigator?.audioSession) win.navigator.audioSession.type = type; } catch (_) { /* older phones follow the switch */ } };
  let giveBack = null;
  function ready() {
    win.clearTimeout(giveBack); session('playback');
    if (!ctx) {
      const Audio = win.AudioContext || win.webkitAudioContext;
      if (!Audio) return false;
      ctx = new Audio(); out = ctx.createGain(); out.gain.value = 0.35; out.connect(ctx.destination);
    }
    if (ctx.state !== 'running') ctx.resume?.().catch(() => {});
    return true;
  }
  function voice(s, when) {
    const gain = ctx.createGain(); gain.connect(out);
    const o = ctx.createOscillator(); o.connect(gain);
    const long = s.drum === 'tick' ? 0.05 : s.drum ? 0.25 : 0.5;
    o.type = s.drum === 'tick' ? 'square' : s.drum ? 'sine' : 'triangle';
    o.frequency.setValueAtTime(s.drum === 'tick' ? 6200 : s.drum ? 150 : s.hz, when);
    if (s.drum === 'boom') o.frequency.exponentialRampToValueAtTime(45, when + 0.18);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(s.drum === 'tick' ? 0.12 : s.drum ? 0.9 : 0.5, when + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + long);
    o.start(when); o.stop(when + long + 0.02);
  }
  function stop() {
    if (!timer) { win.clearTimeout(giveBack); if (ctx) session('auto'); return; }
    win.clearInterval(timer); timer = null; waiting.splice(0).forEach((t) => win.clearTimeout(t)); session('auto');
    const say = told; told = () => {}; say(-1);
  }
  return {
    stop,
    playing: () => !!timer,
    /** One sound, straight away: what a square does. */
    touch(row) { if (!ready()) return; voice(SOUNDS[row], ctx.currentTime); giveBack = win.setTimeout(() => { if (!timer) session('auto'); }, 900); },
    /** squares() is read at every step, so a tune can change while it plays. rounds: 0 goes on until stopped. */
    play(squares, { rounds = 0, onStep = () => {} } = {}) {
      stop();
      if (!ready()) return false;
      read = squares; told = onStep; step = 0; left = rounds ? rounds * STEPS : Infinity; at = ctx.currentTime + 0.08;
      timer = win.setInterval(() => {
        while (timer && at < ctx.currentTime + 0.12) {
          if (left <= 0) { waiting.push(win.setTimeout(stop, 250)); left = NaN; }
          if (!(left > 0)) return;
          const now = read(); const col = step % STEPS;
          SOUNDS.forEach((s, row) => { if (now[row * STEPS + col]) voice(s, at); });
          waiting.push(win.setTimeout(() => told(col), Math.max(0, (at - ctx.currentTime) * 1000)));
          if (waiting.length > 64) waiting.splice(0, 32);
          step += 1; left -= 1; at += beat;
        }
      }, 30);
      return true;
    },
  };
}
