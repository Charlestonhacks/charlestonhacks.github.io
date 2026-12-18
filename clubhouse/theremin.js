/**
 * Sandbox Sound Lab. Original continuous tones and synthesized percussion.
 * Recordings contain pitch/volume control changes and optional rhythm settings, never microphone audio.
 * No network or analytics; one bounded take per local adventure slot.
 */
import { BEAT_STYLES, DEFAULT_BEAT, validBeat, createBeatPlayer } from './theremin-beats.js?v=20261220m';

export const FRAME_MS = 50;
export const MAX_FRAMES = 600;
export const TAKE_PREFIX = 'ch:theremin:v1:';
const unit = n => Math.min(1, Math.max(0, n));
export const frequency = pitch => 130.8128 * 2 ** (3 * unit(pitch)); // C3–C6, continuous
const frame = (p, v) => [Math.round(unit(p) * 1000), Math.round(unit(v) * 1000)];

/** v1 melody-only takes remain readable in their existing per-slot storage key. */
export function parseRecording(raw) {
  try {
    if (typeof raw !== 'string' || raw.length > 16000) return null;
    const t = JSON.parse(raw);
    if (![1, 2].includes(t?.v) || !Array.isArray(t.frames) || !t.frames.length || t.frames.length > MAX_FRAMES ||
        !t.frames.every(f => Array.isArray(f) && f.length === 2 && f.every(n => Number.isInteger(n) && n >= 0 && n <= 1000))) return null;
    if (t.v === 2 && t.beat !== null && !validBeat(t.beat)) return null;
    const beat = t.v === 2 && t.beat ? { style: t.beat.style, bpm: t.beat.bpm, volume: t.beat.volume } : null;
    if (!t.frames.some(f => f[1] > 0) && !(beat?.volume > 0)) return null;
    return { frames: t.frames, beat };
  } catch (_) { return null; }
}
export const parseTake = raw => parseRecording(raw)?.frames || null;

/** A single oscillator with smoothed pitch and gain, independent of ambient music. */
export function createThereminAudio(makeContext) {
  let ctx = null, osc = null, gain = null, drums = null;
  function close() {
    if (!ctx) return;
    drums?.stop(); drums = null;
    try { osc?.stop(); } catch (_) {}
    try { osc?.disconnect(); gain?.disconnect(); } catch (_) {}
    try { Promise.resolve(ctx.close()).catch(() => {}); } catch (_) {}
    ctx = osc = gain = null;
  }
  return {
    // Only called from a pointer/button gesture. The oscillator starts silently.
    async start() {
      try {
        if (!ctx) {
          ctx = makeContext();
          osc = ctx.createOscillator(); gain = ctx.createGain();
          osc.type = 'sine'; osc.frequency.value = frequency(0.5);
          gain.gain.value = 0; osc.connect(gain); gain.connect(ctx.destination); osc.start();
        }
        const current = ctx;
        if (current.state !== 'running') await current.resume();
        return ctx === current && current.state === 'running';
      } catch (_) { close(); return false; }
    },
    set(p, v) {
      if (!ctx || !gain || !osc) return;
      const t = ctx.currentTime;
      osc.frequency.setTargetAtTime(frequency(p), t, 0.014);
      gain.gain.setTargetAtTime(0.14 * unit(v) ** 2, t, 0.009);
    },
    // Schedule the whole bounded take on the audio clock, not on UI timers.
    // Even a stalled JavaScript thread cannot leave its last note playing.
    startBeat(beat) {
      if (!ctx) return false;
      drums ||= createBeatPlayer(ctx);
      return drums.start(beat);
    },
    beatVolume(value) { drums?.volume(value); },
    stopBeat() { drums?.stop(); },
    play(frames, beat = null) {
      if (!ctx || !gain || !osc) return;
      // Allow time for the browser to queue the drum voices before the synchronized start.
      const delay = beat ? .15 : 0;
      const t = ctx.currentTime + delay;
      drums?.stop();
      if (beat) {
        drums ||= createBeatPlayer(ctx);
        if (!drums.replay(beat, t, frames.length * FRAME_MS / 1000)) throw new Error('rhythm unavailable');
      }
      osc.frequency.cancelScheduledValues(t); gain.gain.cancelScheduledValues(t);
      frames.forEach(([p, v], i) => {
        const at = t + i * FRAME_MS / 1000;
        osc.frequency.setTargetAtTime(frequency(p / 1000), at, 0.014);
        gain.gain.setTargetAtTime(0.14 * (v / 1000) ** 2, at, 0.009);
      });
      gain.gain.setValueAtTime(0, t + frames.length * FRAME_MS / 1000);
      return delay * 1000;
    },
    silence() {
      if (!ctx || !gain) return;
      osc.frequency.cancelScheduledValues(ctx.currentTime);
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setValueAtTime(0, ctx.currentTime);
    },
    close,
  };
}

export function createTheremin({
  doc = document, win = window,
  storage = (() => { try { return win.localStorage; } catch (_) { return null; } })(),
  slot = () => 'guest',
  makeAudio = () => createThereminAudio(() => new (win.AudioContext || win.webkitAudioContext)()),
  now = () => win.performance.now(),
  every = (fn, ms) => win.setInterval(fn, ms),
  cancel = id => win.clearInterval(id),
  onOpenChange = () => {},
} = {}) {
  const $ = id => doc.getElementById(id);
  const dialog = $('theremin');
  if (!dialog || typeof dialog.showModal !== 'function') return { open: () => false, close() {}, silence() {}, isOpen: () => false };
  const pad = $('thereminPad'), pitch = $('thereminPitch'), volume = $('thereminVolume');
  const recordBtn = $('thereminRecord'), replayBtn = $('thereminReplay'), deleteBtn = $('thereminDelete'), enableBtn = $('thereminEnable');
  const beatBtn = $('thereminBeat'), styleInput = $('thereminStyle'), bpmInput = $('thereminBpm'), drumInput = $('thereminDrumVolume');
  const beatReadout = $('thereminBeatReadout');
  const hasBeat = !!(beatBtn && styleInput && bpmInput && drumInput && beatReadout);
  const status = $('thereminStatus'), summary = $('thereminTake'), reading = $('thereminReading');
  const canvas = $('thereminCanvas');
  let g;
  try { g = canvas.getContext('2d'); } catch (_) {} // ranges remain usable without canvas
  const fallback = new Map();
  let active = false, opener = null, key = '', audio = null, revision = 0;
  let p = .5, v = .5, live = false, ready = false, pointer = null, enabled = false, enabling = false;
  let rec = null, play = null, take = null;
  let beat = { ...DEFAULT_BEAT }, beatOn = false;

  function display() {
    pitch.value = String(Math.round(p * 100));
    volume.value = String(Math.round(v * 100));
    reading.textContent = `${Math.round(frequency(p))} Hz · ${Math.round(v * 100)}% volume`;
    pitch.setAttribute('aria-valuetext', Math.round(frequency(p)) + ' hertz');
    volume.setAttribute('aria-valuetext', Math.round(v * 100) + ' percent');
    pad.setAttribute('aria-pressed', String(live));
    if (!g) return;
    const w = canvas.width, h = canvas.height, x = 12 + p * (w - 24), y = 12 + (1 - v) * (h - 24);
    g.clearRect(0, 0, w, h);
    g.strokeStyle = '#ffb34730'; g.lineWidth = 1;
    for (let i = 1; i < 12; i++) {
      const gx = i * w / 12; g.beginPath(); g.moveTo(gx, 0); g.lineTo(gx, h); g.stroke();
    }
    for (let i = 1; i < 5; i++) {
      const gy = i * h / 5; g.beginPath(); g.moveTo(0, gy); g.lineTo(w, gy); g.stroke();
    }
    g.strokeStyle = live || play ? '#ffb347' : '#a47743';
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    g.fillStyle = live || play ? '#ffe2a8' : '#c08a4a';
    g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill();
  }
  function controls() {
    recordBtn.textContent = rec ? 'Stop recording' : 'Record';
    recordBtn.setAttribute('aria-pressed', String(!!rec));
    replayBtn.textContent = play ? 'Stop replay' : 'Replay';
    replayBtn.disabled = !enabled || !!rec || (!take && !play);
    recordBtn.disabled = !enabled || !!play;
    deleteBtn.disabled = !take || !!rec || !!play;
    pad.disabled = pitch.disabled = volume.disabled = !enabled || !!play;
    enableBtn.textContent = enabling ? 'Enabling…' : enabled ? 'Mute instrument' : 'Enable instrument sound';
    enableBtn.setAttribute('aria-pressed', String(enabled));
    enableBtn.disabled = enabling;
    if (hasBeat) {
      beatBtn.textContent = beatOn ? 'Stop beat' : 'Start beat';
      beatBtn.setAttribute('aria-pressed', String(beatOn));
      beatBtn.disabled = !enabled || !!rec || !!play;
      styleInput.disabled = bpmInput.disabled = drumInput.disabled = !enabled || !!rec || !!play;
      const selected = play && take?.beat ? take.beat : beat;
      styleInput.value = selected.style; bpmInput.value = String(selected.bpm); drumInput.value = String(selected.volume);
      bpmInput.setAttribute('aria-valuetext', selected.bpm + ' beats per minute');
      drumInput.setAttribute('aria-valuetext', selected.volume + ' percent');
      beatReadout.textContent = `${selected.bpm} BPM · ${selected.volume}% drums`;
    }
    summary.textContent = take ? `Last take: ${(take.frames.length * FRAME_MS / 1000).toFixed(1)} seconds${take.beat ? ' · ' + BEAT_STYLES[take.beat.style].name + ' · ' + take.beat.bpm + ' BPM' : ''}` : 'No recorded take yet.';
    display();
  }
  function stopBeat() {
    if (!beatOn) return;
    beatOn = false; audio?.stopBeat();
  }
  function restartBeat() {
    if (!audio?.startBeat(beat)) {
      beatOn = false; audio?.stopBeat();
      status.textContent = 'Drums could not start. The Theremin can still play solo.';
      return false;
    }
    beatOn = true;
    return true;
  }
  function toggleBeat() {
    if (!active || !enabled || play || rec) return;
    if (beatOn) { stopBeat(); status.textContent = 'Beat stopped.'; }
    else if (restartBeat()) status.textContent = 'Beat playing. Play the Theremin over it.';
    controls();
  }
  function changeBeat(next, volumeOnly = false) {
    if (!active || !enabled || rec || play || !validBeat(next)) { controls(); return; }
    beat = next;
    if (beatOn) {
      if (volumeOnly) audio.beatVolume(beat.volume);
      else restartBeat();
    }
    controls();
  }
  function toggleSound() {
    if (!active || enabling) return;
    if (enabled) {
      silence(); enabled = false; audio?.close(); audio = makeAudio();
      status.textContent = 'Instrument muted. Enable sound to play again.';
      controls(); return;
    }
    enabling = true;
    const a = audio;
    controls();
    Promise.resolve(a.start()).then(ok => {
      if (!active || a !== audio) return;
      enabling = false; enabled = ok;
      status.textContent = ok ? 'Sound enabled. Play the field.' : 'Sound could not start. Try enabling it again.';
      controls(); enableBtn.focus();
    }).catch(() => {
      if (!active || a !== audio) return;
      enabled = enabling = false; status.textContent = 'Sound is unavailable in this browser.'; controls(); enableBtn.focus();
    });
  }
  function change(pitchValue, volumeValue) {
    p = unit(pitchValue); v = unit(volumeValue);
    if (live && ready) audio?.set(p, v);
    display();
  }
  function stopLive() {
    revision++;
    live = ready = false;
    if (pointer !== null) {
      const id = pointer; pointer = null;
      try { if (pad.hasPointerCapture(id)) pad.releasePointerCapture(id); } catch (_) {}
    }
    audio?.silence();
    display();
  }
  function startLive() {
    if (!active || !enabled || play || live) return;
    live = true; ready = false;
    const attempt = ++revision, a = audio;
    display();
    Promise.resolve(a.start()).then(ok => {
      if (attempt !== revision || !active || !live || a !== audio) return;
      if (!ok) { stopLive(); status.textContent = 'Sound could not start. Try playing again.'; return; }
      ready = true; a.set(p, v);
    }).catch(() => {
      if (attempt === revision && active) { stopLive(); status.textContent = 'Sound is unavailable in this browser.'; }
    });
  }
  function readTake() {
    if (fallback.has(key)) return fallback.get(key);
    try { return parseRecording(storage?.getItem(key)); } catch (_) { return null; }
  }
  function saveTake(value) {
    take = value;
    try {
      if (!storage) throw new Error('no storage');
      if (value) storage.setItem(key, JSON.stringify({ v: 2, frames: value.frames, beat: value.beat }));
      else storage.removeItem(key);
      fallback.delete(key);
      return true;
    } catch (_) { fallback.set(key, value); return false; }
  }
  function stopRecording() {
    if (!rec) return;
    const { frames, beat: recordedBeat } = rec;
    cancel(rec.timer); rec = null;
    if (frames.some(f => f[1] > 0) || recordedBeat?.volume > 0) {
      const saved = saveTake({ frames, beat: recordedBeat });
      status.textContent = saved ? 'Take saved in this browser.' : 'Take kept in this tab. Browser storage is unavailable.';
    } else status.textContent = 'No sound recorded. Your previous take is unchanged.';
    controls();
  }
  function startRecording() {
    if (!active || !enabled || play) return;
    if (rec) { stopRecording(); return; }
    // Reset the drum pattern to beat one at the start of a new take. Rhythm
    // controls stay locked until recording ends, so replay can reconstruct it.
    const wantedBeat = beatOn;
    const recordedBeat = wantedBeat && restartBeat() ? { ...beat } : null;
    const start = now();
    rec = { frames: [], timer: null, beat: recordedBeat };
    // Fill missed ticks to preserve elapsed time; stop at 30 seconds, even if a timer is delayed.
    function sample() {
      if (!rec) return;
      const count = Math.min(MAX_FRAMES, Math.floor(Math.max(0, now() - start) / FRAME_MS) + 1);
      while (rec.frames.length < count) rec.frames.push(frame(p, live && ready ? v : 0));
      if (count >= MAX_FRAMES) stopRecording();
    }
    sample();
    rec.timer = every(sample, FRAME_MS);
    status.textContent = recordedBeat ? 'Recording with drums from beat one. Rhythm settings are locked until you stop.' : wantedBeat ? 'Drums could not start; recording a solo take.' : 'Recording up to 30 seconds. Play the pad or use the keyboard.';
    controls();
  }
  function stopReplay(message = 'Replay stopped.') {
    if (!play) return;
    revision++;
    if (play.timer !== null) cancel(play.timer);
    p = play.p; v = play.v; play = null;
    if (take?.beat) audio?.stopBeat();
    audio?.silence();
    status.textContent = message;
    controls();
  }
  function startReplay() {
    if (!active || !enabled || rec || !take) return;
    if (play) { stopReplay(); return; }
    stopLive(); stopBeat();
    const attempt = ++revision, a = audio;
    play = { timer: null, p, v };
    status.textContent = 'Starting replay…';
    controls();
    Promise.resolve(a.start()).then(ok => {
      if (attempt !== revision || !play || !active || a !== audio) return;
      if (!ok) { stopReplay('Sound could not start. Try replay again.'); return; }
      const clip = take.frames;
      const delay = (take.beat ? a.play(clip, take.beat) : a.play(clip)) || 0;
      const start = now() + delay;
      let last = -1;
      function tick() {
        if (!play || now() < start) return;
        const index = Math.floor((now() - start) / FRAME_MS);
        if (index >= clip.length) { stopReplay('Replay finished.'); return; }
        if (index === last) return;
        last = index;
        const [fp, fv] = clip[index];
        p = fp / 1000; v = fv / 1000;
        display();
      }
      status.textContent = 'Playing your last take.';
      tick();
      if (play) play.timer = every(tick, FRAME_MS);
    }).catch(() => {
      if (attempt === revision && active) stopReplay('Sound is unavailable in this browser.');
    });
  }
  // One pointer at a time; pointer capture follows a drag off the playing surface.
  function fromPointer(e) {
    const r = pad.getBoundingClientRect();
    if (r.width && r.height) change((e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height);
  }
  pad.addEventListener('pointerdown', e => {
    if (!active || !enabled || play || pointer !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault(); pad.focus();
    stopLive(); pointer = e.pointerId;
    try { pad.setPointerCapture(pointer); } catch (_) {}
    fromPointer(e); startLive();
  });
  pad.addEventListener('pointermove', e => { if (e.pointerId === pointer) fromPointer(e); });
  const release = e => { if (e.pointerId === pointer) stopLive(); };
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(name, release);
  // If capture isn't available, leaving the hit area must not leave a note sounding.
  pad.addEventListener('pointerleave', e => { if (e.pointerId === pointer && !pad.hasPointerCapture?.(pointer)) stopLive(); });
  // Native keyboard/assistive-technology activation: start/stop a sustained note;
  // arrow keys adjust either axis. Pointer-generated clicks never latch a note.
  pad.addEventListener('click', e => { if (e.detail === 0 && !e.pointerType && pointer === null && active && enabled && !play) { if (live) stopLive(); else startLive(); } });
  pad.addEventListener('keydown', e => {
    const step = e.shiftKey ? .05 : .01;
    if (e.key === 'ArrowLeft') change(p - step, v);
    else if (e.key === 'ArrowRight') change(p + step, v);
    else if (e.key === 'ArrowDown') change(p, v - step);
    else if (e.key === 'ArrowUp') change(p, v + step);
    else return;
    e.preventDefault();
  });
  pitch.addEventListener('input', () => change(Number(pitch.value) / 100, v));
  volume.addEventListener('input', () => change(p, Number(volume.value) / 100));
  if (hasBeat) {
    beatBtn.addEventListener('click', toggleBeat);
    styleInput.addEventListener('change', () => {
      if (Object.hasOwn(BEAT_STYLES, styleInput.value)) changeBeat({ ...beat, style: styleInput.value, bpm: BEAT_STYLES[styleInput.value].bpm });
    });
    // Preview while dragging, but commit tempo on release rather than retriggering
    // the downbeat continuously for every intermediate slider value.
    bpmInput.addEventListener('input', () => {
      const next = Number(bpmInput.value);
      if (active && enabled && !rec && !play && validBeat({ ...beat, bpm: next })) {
        beatReadout.textContent = `${next} BPM · ${beat.volume}% drums`;
        bpmInput.setAttribute('aria-valuetext', next + ' beats per minute');
      }
    });
    bpmInput.addEventListener('change', () => changeBeat({ ...beat, bpm: Number(bpmInput.value) }));
    drumInput.addEventListener('input', () => changeBeat({ ...beat, volume: Number(drumInput.value) }, true));
  }
  enableBtn.addEventListener('click', toggleSound);
  recordBtn.addEventListener('click', startRecording);
  replayBtn.addEventListener('click', startReplay);
  deleteBtn.addEventListener('click', () => {
    if (!active || rec || play || !take) return;
    status.textContent = saveTake(null) ? 'Take deleted.' : 'Take removed from this tab; browser storage could not be changed.';
    controls();
  });
  function silence() { if (active) { stopLive(); stopReplay(); stopRecording(); stopBeat(); controls(); } }
  function cleanup() {
    if (!active) return;
    silence(); active = enabled = enabling = false; audio?.close(); audio = null;
    onOpenChange(false);
    if (opener && doc.contains(opener)) opener.focus();
    opener = null;
  }
  function close() {
    if (!active) return;
    if (dialog.open) dialog.close();
    cleanup();
  }
  $('thereminClose').addEventListener('click', close);
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) cleanup(); });
  dialog.addEventListener('click', e => { if (e.target === dialog) close(); });
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) silence(); });
  win.addEventListener('blur', silence);
  win.addEventListener('pagehide', close);

  return {
    open() {
      if (active) return true;
      opener = doc.activeElement;
      try { dialog.showModal(); } catch (_) { opener = null; return false; }
      active = true; key = TAKE_PREFIX + slot(); audio = makeAudio();
      p = v = .5; enabled = enabling = false; beat = { ...DEFAULT_BEAT }; beatOn = false; take = readTake(); status.textContent = 'Enable sound, then play. The Clubhouse soundtrack setting is unchanged.';
      controls();
      onOpenChange(true);
      $('thereminTitle').focus();
      return true;
    },
    close, silence, isOpen: () => active,
  };
}
