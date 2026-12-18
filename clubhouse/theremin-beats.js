/** Original four-bar-compatible 16-step drum patterns; no samples or network. */
export const BEAT_STYLES = Object.freeze({
  lofi: { name: 'Lo-fi', bpm: 84, kick: [0, 6, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  funk: { name: 'Funk', bpm: 108, kick: [0, 3, 6, 8, 10, 15], snare: [4, 12], hat: [0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15] },
  techno: { name: 'Techno', bpm: 128, kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14] },
  ambient: { name: 'Ambient', bpm: 72, kick: [0, 10], snare: [8], hat: [2, 6, 14] },
});
export const DEFAULT_BEAT = Object.freeze({ style: 'lofi', bpm: 84, volume: 55 });
export function validBeat(beat) {
  return !!beat && typeof beat.style === 'string' && Object.hasOwn(BEAT_STYLES, beat.style) &&
    Number.isInteger(beat.bpm) && beat.bpm >= 60 && beat.bpm <= 160 &&
    Number.isInteger(beat.volume) && beat.volume >= 0 && beat.volume <= 100;
}
export const stepSeconds = bpm => 60 / bpm / 4;
export function beatHits(beat, step) {
  if (!validBeat(beat)) return [];
  const s = step % 16, pattern = BEAT_STYLES[beat.style];
  return ['kick', 'snare', 'hat'].filter(kind => pattern[kind].includes(s));
}

/**
 * The percussion uses a swept sine kick, filtered noise snare/hat and a dedicated
 * volume bus. The loop only schedules a short audio-clock lookahead. Replay
 * schedules a bounded take once, with a hard end on the bus, independently of UI.
 */
export function createBeatPlayer(ctx, { every = (fn, ms) => setInterval(fn, ms), cancel = id => clearInterval(id), destination = ctx.destination } = {}) {
  let session = null, noise = null;
  function buffer() {
    if (noise) return noise;
    noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .25), ctx.sampleRate);
    const data = noise.getChannelData(0);
    // Deterministic original noise, so each replay has the same drum timbre.
    let seed = 9187;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = seed / 2147483648 - 1;
    }
    return noise;
  }
  function stop() {
    if (!session) return;
    const s = session; session = null;
    if (s.timer !== null) cancel(s.timer);
    try { s.bus.gain.cancelScheduledValues(ctx.currentTime); s.bus.gain.setValueAtTime(0, ctx.currentTime); s.bus.disconnect(); } catch (_) {}
    for (const source of s.sources) { try { source.stop(ctx.currentTime); } catch (_) {} }
    s.sources.clear();
  }
  function make(beat) {
    stop();
    const bus = ctx.createGain(); bus.gain.value = beat.volume / 100;
    bus.connect(destination);
    return session = { bus, sources: new Set(), timer: null };
  }
  function hit(s, kind, at, limit, soft) {
    const source = kind === 'kick' ? ctx.createOscillator() : ctx.createBufferSource();
    const gain = ctx.createGain();
    const nodes = [source, gain];
    const dur = kind === 'kick' ? .24 : kind === 'snare' ? .17 : .055;
    const end = Math.min(at + dur, limit);
    if (end <= at) return;
    const level = (kind === 'kick' ? .22 : kind === 'snare' ? .14 : .055) * (soft ? .66 : 1);
    if (kind === 'kick') {
      source.type = 'sine';
      source.frequency.setValueAtTime(145, at);
      source.frequency.exponentialRampToValueAtTime(48, Math.min(end, at + .075));
      source.connect(gain);
    } else {
      source.buffer = buffer();
      const f = ctx.createBiquadFilter();
      f.type = kind === 'snare' ? 'bandpass' : 'highpass';
      f.frequency.value = kind === 'snare' ? 1800 : 7500;
      f.Q.value = kind === 'snare' ? .65 : .5;
      source.connect(f); f.connect(gain); nodes.push(f);
    }
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(.0001, end);
    gain.connect(s.bus);
    s.sources.add(source);
    source.onended = () => {
      s.sources.delete(source);
      for (const node of nodes) { try { node.disconnect(); } catch (_) {} }
    };
    source.start(at); source.stop(end);
  }
  function step(s, beat, index, at, limit = Infinity) {
    for (const kind of beatHits(beat, index)) hit(s, kind, at, limit, beat.style === 'ambient' || (kind === 'hat' && index % 4 !== 0));
  }
  return {
    start(beat, start = ctx.currentTime) {
      if (!validBeat(beat) || ctx.state !== 'running') { stop(); return false; }
      try {
        const s = make(beat), dt = stepSeconds(beat.bpm);
        let index = 0;
        function tick() {
          if (session !== s) return;
          try {
            const now = ctx.currentTime;
            // Skip elapsed beats after a delayed timer instead of flooding the output.
            if (start + index * dt < now - .04) index = Math.max(index, Math.ceil((now - start) / dt));
            while (start + index * dt < now + .14) {
              step(s, beat, index, Math.max(now, start + index * dt));
              index++;
            }
          } catch (_) { stop(); }
        }
        tick();
        if (session !== s) return false;
        s.timer = every(tick, 25);
        return true;
      } catch (_) { stop(); return false; }
    },
    volume(value) {
      if (session && Number.isInteger(value) && value >= 0 && value <= 100)
        session.bus.gain.setTargetAtTime(value / 100, ctx.currentTime, .015);
    },
    replay(beat, start, seconds) {
      if (!validBeat(beat) || !Number.isFinite(seconds) || seconds <= 0 || seconds > 30) return false;
      try {
        const s = make(beat), end = start + seconds, dt = stepSeconds(beat.bpm);
        // No timer required: the last hit and output gain both end on the audio clock.
        for (let i = 0; start + i * dt < end; i++) step(s, beat, i, start + i * dt, end);
        s.bus.gain.setValueAtTime(0, end);
        return true;
      } catch (_) { stop(); return false; }
    },
    stop,
  };
}
