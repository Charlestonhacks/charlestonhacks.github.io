/** Original synth voices and a shared, A-minor-pentatonic soundtrack. No audio files. */
import { DEFAULT_BEAT, validBeat, stepSeconds, grooveStepTime, createBeatPlayer } from './theremin-beats.js?v=20261221k';

export const VOICES = Object.freeze({
  harbor: { name: 'Harbor Drift', wave: 'triangle', cutoff: 1600, detune: 8, vibrato: 5, effect: 'echo' },
  circuit: { name: 'Circuit Groove', wave: 'sawtooth', cutoff: 950, detune: 0, vibrato: 8, effect: 'filter' },
  mainframe: { name: 'Mainframe', wave: 'square', cutoff: 2100, detune: 5, vibrato: 0, effect: 'bitcrusher' },
  night: { name: 'Night Signal', wave: 'sine', cutoff: 3000, detune: 12, vibrato: 10, effect: 'harmony' },
  classic: { name: 'Classic Theremin', wave: 'sine', cutoff: 0, detune: 0, vibrato: 0, effect: 'off' },
});
export const STYLE_VOICE = Object.freeze({ lofi: 'harbor', funk: 'circuit', techno: 'mainframe', ambient: 'night' });
export const MODES = Object.freeze(['free', 'scale', 'pulse']);
export const EFFECTS = Object.freeze(['preset', 'off', 'echo', 'glitch', 'bitcrusher', 'harmony', 'filter']);
export const CLASSIC = Object.freeze({ preset:'classic', mode:'free', effect:'off', bpm:84 });
export const midiHz = midi => 440 * 2 ** ((midi - 69) / 12);
const notes = Array.from({length: 37}, (_, i) => i + 48).filter(n => [0, 3, 5, 7, 10].includes((n - 45) % 12));
export function pitchMidi(p, mode = 'free') {
  const midi = 48 + 36 * Math.max(0, Math.min(1, p));
  return mode === 'free' ? midi : notes.reduce((best, n) => Math.abs(n-midi) < Math.abs(best-midi) ? n : best);
}
export function validSynth(s) {
  return !!s && typeof s.preset === 'string' && Object.hasOwn(VOICES,s.preset) && MODES.includes(s.mode) &&
    EFFECTS.includes(s.effect) && Number.isInteger(s.bpm) && s.bpm >= 60 && s.bpm <= 160;
}
export function resolveSynth(preset, mode, effect, beat = DEFAULT_BEAT) {
  const value = { preset: preset === 'auto' ? STYLE_VOICE[beat.style] : preset, mode, effect, bpm: beat.bpm };
  return validSynth(value) ? value : { ...CLASSIC };
}
export function soundtrackChoice(value) {
  return validBeat(value) ? { style: value.style, bpm: value.bpm, volume: value.volume } : { ...DEFAULT_BEAT };
}

/** Continuous synth with a final output gate: mute/replay termination silences even delay tails. */
export function createVoice(ctx, config, start = ctx.currentTime) {
  const preset = VOICES[config.preset], effect = config.effect === 'preset' ? preset.effect : config.effect;
  const nodes = [], sources = [], pitches = [];
  const node = n => (nodes.push(n), n);
  const oscillator = (wave, hz, out) => {
    const o = node(ctx.createOscillator()); o.type = wave; o.frequency.value = hz; o.connect(out);
    sources.push(o); o.start(start); return o;
  };
  // Keep classic graph simple, and its original level and glide intact.
  const out = node(ctx.createGain()); out.gain.value = 0; out.connect(ctx.destination);
  let input = out;
  if (preset.cutoff || effect !== 'off' || config.mode === 'pulse') {
    if (config.mode === 'pulse' || effect === 'glitch') {
      const gate = node(ctx.createGain()); gate.gain.value = .62; gate.connect(input); input = gate;
      const depth = node(ctx.createGain()); depth.gain.value = .36; depth.connect(gate.gain);
      oscillator(effect === 'glitch' ? 'square' : 'triangle', config.bpm / 60 * (effect === 'glitch' ? 4 : 2), depth);
    }
    if (effect === 'echo' || (config.preset === 'night' && config.effect === 'preset')) {
      const mix = node(ctx.createGain()); mix.connect(input);
      const delay = node(ctx.createDelay(1)); delay.delayTime.value = 60/config.bpm * .75;
      const wet = node(ctx.createGain()); wet.gain.value = .25;
      const feedback = node(ctx.createGain()); feedback.gain.value = .28;
      mix.connect(delay); delay.connect(wet); wet.connect(input); delay.connect(feedback); feedback.connect(delay);
      input = mix;
    }
    if (effect === 'bitcrusher') {
      const shaper = node(ctx.createWaveShaper());
      shaper.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.round((i / 512 - 1) * 6) / 6);
      shaper.connect(input); input = shaper;
    }
    const f = node(ctx.createBiquadFilter()); f.type = 'lowpass';
    f.frequency.value = preset.cutoff || 2200; f.Q.value = effect === 'filter' ? 5 : .7; f.connect(input); input = f;
    if (effect === 'filter') {
      const depth = node(ctx.createGain()); depth.gain.value = 550; depth.connect(f.frequency);
      oscillator('sine', config.bpm / 60 / 2, depth);
    }
  }
  const main = oscillator(preset.wave, midiHz(66), input); pitches.push([main, 1]);
  if (preset.detune || effect === 'harmony') {
    const g = node(ctx.createGain()); g.gain.value = effect === 'harmony' ? .28 : .17; g.connect(input);
    const second = oscillator(config.preset === 'night' ? 'triangle' : preset.wave, midiHz(66), g);
    second.detune.value = preset.detune; pitches.push([second, effect === 'harmony' ? 2 : 1]);
  }
  if (preset.vibrato) {
    const depth = node(ctx.createGain()); depth.gain.value = preset.vibrato; for (const [o] of pitches) depth.connect(o.detune);
    oscillator('sine', 4.8, depth);
  }
  return {
    set(p,v,t) {
      const hz = midiHz(pitchMidi(p,config.mode));
      for (const [o,ratio] of pitches) o.frequency.setTargetAtTime(hz*ratio,t,.014);
      out.gain.setTargetAtTime((preset.cutoff ? .095 : .14) * Math.max(0, Math.min(1,v)) ** 2,t,.009);
    },
    silence(t) {
      for (const [o] of pitches) o.frequency.cancelScheduledValues(t);
      out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(0,t);
    },
    end(t) { out.gain.setValueAtTime(0,t); },
    close() {
      for (const o of sources) { try { o.stop(); } catch (_) {} }
      for (const n of nodes) { try { n.disconnect(); } catch (_) {} }
    },
  };
}

// Notes stay in A minor pentatonic. Bass, pads and arpeggios have distinct
// four-bar arrangements rather than random notes over a drum loop.
const ROOTS = [45, 43, 48, 50];
export function soundtrackNotes(style, index) {
  const step = index % 16, root = ROOTS[Math.floor(index / 16) % ROOTS.length];
  const bass = root - 12, chord = [root + 12, root + 19, root + 24];
  const n = (midi, length, wave, level, attack = .015) => ({ midi, length, wave, level, attack });
  const out = [];
  if (style === 'lofi') {
    if ([0, 6, 10].includes(step)) out.push(n(bass + (step === 10 ? 12 : 0), 3, 'sine', .22));
    if (step === 0 || step === 8) chord.forEach(m => out.push(n(m, 7.8, 'triangle', .048, .12)));
    if ([3, 11, 14].includes(step)) out.push(n(chord[step % 3]+12, 2.5, 'sine', .046));
  } else if (style === 'funk') {
    if ([0,3,6,8,10,15].includes(step)) out.push(n(bass + ([3,10,15].includes(step) ? 12 : 0), 1.4, 'triangle', .24));
    if ([2,7,10,14].includes(step)) chord.forEach(m => out.push(n(m, .8, 'sawtooth', .025)));
  } else if (style === 'techno') {
    if ([2,6,10,14].includes(step)) out.push(n(bass, 1.8, 'sawtooth', .13));
    if (step % 2 === 0) out.push(n(chord[(step / 2) % 3], 1.3, 'square', .028));
    if (step === 0) chord.forEach(m => out.push(n(m+12, 14, 'sine', .035, .3)));
  } else if (style === 'ambient') {
    if (step === 0) { out.push(n(bass, 15.8, 'sine', .15, .45)); chord.forEach(m => out.push(n(m, 15.8, 'sine', .065, .55))); }
    if ([4,10,14].includes(step)) out.push(n(chord[step % 3]+12, 5, 'triangle', .04, .15));
  }
  return out;
}

export function createSoundtrack(ctx, { destination = ctx.destination, level = .8, every = (fn,ms) => setInterval(fn,ms), cancel = id => clearInterval(id) } = {}) {
  let session = null;
  function stop() {
    if (!session) return;
    const s = session; session = null;
    if (s.timer !== null) cancel(s.timer);
    s.drums?.stop(); s.bus.gain.setValueAtTime(0,ctx.currentTime); s.bus.disconnect();
    for (const o of s.sources) { try { o.stop(); } catch (_) {} }
    s.sources.clear();
  }
  function schedule(s,style,index,at,dt,limit=Infinity) {
    for (const note of soundtrackNotes(style,index)) {
      const end=Math.min(limit,at+note.length*dt);
      if (end<=at) continue;
      const o=ctx.createOscillator(), g=ctx.createGain();
      o.type=note.wave; o.frequency.value=midiHz(note.midi);
      g.gain.setValueAtTime(.0001,at); g.gain.linearRampToValueAtTime(note.level,at+Math.min(note.attack,(end-at)/2));
      g.gain.exponentialRampToValueAtTime(.0001,end);
      o.connect(g); g.connect(s.bus); s.sources.add(o);
      o.onended=()=>{s.sources.delete(o); o.disconnect(); g.disconnect();};
      o.start(at); o.stop(end);
    }
  }
  function make(choice, modern) {
    stop();
    const bus=ctx.createGain(); bus.gain.value=level*choice.volume/100; bus.connect(destination);
    return session={bus,drums:createBeatPlayer(ctx,{destination:bus,every,cancel,modern}),sources:new Set(),timer:null};
  }
  function start(choice,begin=ctx.currentTime+.06,modern=true) {
    stop();
    if (!validBeat(choice) || ctx.state !== 'running') return false;
    try {
      const s=make(choice,modern), dt=stepSeconds(choice.bpm);
      if (!s.drums.start({...choice,volume:100},begin)) { stop(); return false; }
      let index=0;
      function tick() {
        if (session!==s) return;
        try {
          const now=ctx.currentTime;
          const when=i=>grooveStepTime(choice,i,begin,modern);
          if (when(index)<now-.04) {
            index=Math.max(index,Math.floor((now-begin)/dt)-1);
            while(when(index)<now-.04)index++;
          }
          while (when(index)<now+.14) {
            schedule(s,choice.style,index,Math.max(now,when(index)),dt);
            index++;
          }
        } catch (_) { stop(); }
      }
      tick(); if (session!==s) return false;
      s.timer=every(tick,25); return true;
    } catch (_) { stop(); return false; }
  }
  function replay(choice,begin,seconds,modern=true) {
    stop();
    if (!validBeat(choice) || !Number.isFinite(seconds) || seconds<=0 || seconds>30) return false;
    try {
      const s=make(choice,modern), dt=stepSeconds(choice.bpm), end=begin+seconds;
      if (!s.drums.replay({...choice,volume:100},begin,seconds)) { stop(); return false; }
      for(let i=0;grooveStepTime(choice,i,begin,modern)<end;i++) schedule(s,choice.style,i,grooveStepTime(choice,i,begin,modern),dt,end);
      s.bus.gain.setValueAtTime(0,end);
      return true;
    } catch (_) { stop(); return false; }
  }
  function volume(value) {
    if (session && Number.isInteger(value) && value>=0 && value<=100) session.bus.gain.setTargetAtTime(level*value/100,ctx.currentTime,.015);
  }
  return { start, replay, volume, stop };
}
