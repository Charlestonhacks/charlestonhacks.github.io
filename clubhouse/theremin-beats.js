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

/** Modern four-bar grooves. The original beatHits/kit remain for older takes. */
export const GROOVES = Object.freeze({
  lofi: { name: 'Dusty swing', swing: .23, kick: [126, 49, .25, .255, .068], snare: [1550, .115, 175, .12], hat: [6200, .044, .042], open: [5700, .19, .055], rim: [720, .055, .055] },
  funk: { name: 'Syncopated break', swing: .15, kick: [178, 56, .19, .27, .055], snare: [2280, .145, 215, .14], hat: [8200, .039, .047], open: [7800, .145, .062], rim: [950, .047, .065] },
  techno: { name: 'Warehouse pulse', swing: .035, kick: [192, 46, .31, .295, .047], snare: [2050, .15, 185, .1], hat: [9100, .034, .045], open: [8200, .22, .072], rim: [650, .085, .07] },
  ambient: { name: 'Deep-space shuffle', swing: .12, kick: [96, 43, .32, .19, .085], snare: [1180, .17, 135, .075], hat: [6900, .055, .028], open: [6400, .285, .038], rim: [1180, .1, .028] },
});
/** Swing the second 16th of each pair without drifting from the bar clock.
 * Both the percussion and accompaniment use precisely this time function.
 */
export function grooveStepTime(beat,index,start=0,modern=true) {
  return start + (index + (modern && index % 2 ? GROOVES[beat.style].swing : 0)) * stepSeconds(beat.bpm);
}

/** Hand-authored accents, ghost notes, open/closed hats, rim hits and bar-four fills. */
export function grooveHits(beat,index) {
  if(!validBeat(beat)||!Number.isInteger(index)||index<0)return [];
  const step=index%16, bar=Math.floor(index/16)%4, hits=[];
  const add=(kind,velocity,offset=0)=>hits.push({kind,velocity,offset});
  const on=list=>list.includes(step);
  if(beat.style==='lofi'){
    if(on([0,6,10]) || (bar===1&&step===14) || (bar===3&&step===15)) add('kick',step===0?1:.78);
    if(on([4,12])) add('snare',step===12?.93:.85,.065);
    if(on([7,11]) || (bar===3&&step===15)) add('snare',.23,.045);
    if(step%2===0) add(step===14&&bar%2===1?'open':'hat',step%4===0?.74:.48);
    if(on([3,9,15])) add('hat',.27);
    if(step===7 || (bar===3&&on([13,14]))) add('rim',bar===3?.72:.5);
  } else if(beat.style==='funk'){
    if(on([0,3,6,8,10,15]) || (bar===3&&step===13)) add('kick',on([0,8])?1:on([3,15])?.72:.87);
    if(on([4,12])) add('snare',step===12?1:.91,.035);
    if(on([2,7,11]) || (bar===3&&on([13,14,15]))) add('snare',bar===3&&step===15?.58:.28);
    if(step%2===0 || on([3,7,11,15])) add(on([6,14])?'open':'hat',step%4===0?.84:step%2===0?.56:.32);
    if(on([5,9,14]) || (bar===2&&step===1)) add('rim',step===14?.72:.5);
  } else if(beat.style==='techno'){
    if(step%4===0) add('kick',step===0?1.05:1);
    if(on([4,12])) add('clap',step===12?1:.92);
    if(on([2,6,10,14])) add('open',step===14?.91:.74);
    if(on([1,3,5,7,9,11,13,15])) add('hat',step%4===3?.64:.42);
    if(on([7,11]) && bar%2===1) add('rim',.62);
    if(bar===3&&on([13,14,15])) add('snare',.32+(step-13)*.2);
  } else {
    if(on([0,10]) || (bar===3&&step===15)) add('kick',step===0?.95:.65);
    if(step===8) add('snare',.53,.09);
    if(on([2,6,14])) add(step===14?'open':'hat',step===14?.79:.62);
    if(on([3,11]) || (bar===3&&on([12,13,15]))) add('rim',bar===3?.58:.4);
  }
  return hits;
}

/**
 * The percussion uses a swept sine kick, filtered noise snare/hat and a dedicated
 * volume bus. The loop only schedules a short audio-clock lookahead. Replay
 * schedules a bounded take once, with a hard end on the bus, independently of UI.
 */
export function createBeatPlayer(ctx, { every = (fn, ms) => setInterval(fn, ms), cancel = id => clearInterval(id), destination = ctx.destination, modern = false } = {}) {
  let session = null, noise = null;
  function buffer() {
    if (noise) return noise;
    noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * (modern ? .35 : .25)), ctx.sampleRate);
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
  // Every layer gets its own bounded envelope and stops on the audio clock.
  // The style-specific kit is synthesized locally; there are no audio downloads.
  function layer(s,source,filter,at,duration,level,limit,attack=.002) {
    const end=Math.min(at+duration,limit);
    if(end<=at){try{source.disconnect();filter?.disconnect();}catch(_){}return;}
    const g=ctx.createGain(), nodes=[source,g];
    if(filter){source.connect(filter);filter.connect(g);nodes.push(filter);}else source.connect(g);
    g.gain.setValueAtTime(.0001,at);
    g.gain.linearRampToValueAtTime(Math.max(.0001,level),at+Math.min(attack,(end-at)*.5));
    g.gain.exponentialRampToValueAtTime(.0001,end);
    g.connect(s.bus);s.sources.add(source);
    source.onended=()=>{s.sources.delete(source);for(const node of nodes)try{node.disconnect();}catch(_){}};
    source.start(at);source.stop(end);
  }
  function tone(s,at,limit,{wave='sine',from,to=from,decay=.05,sweep=.04,level}) {
    if(at>=limit)return;
    const source=ctx.createOscillator();source.type=wave;
    source.frequency.setValueAtTime(from,at);
    source.frequency.exponentialRampToValueAtTime(to,Math.min(limit,at+decay,at+sweep));
    layer(s,source,null,at,decay,level,limit,.001);
  }
  function hiss(s,at,limit,{hz,decay,level,type='bandpass',q=.8,attack=.001}) {
    if(at>=limit)return;
    const source=ctx.createBufferSource();source.buffer=buffer();
    const f=ctx.createBiquadFilter();f.type=type;f.frequency.value=hz;f.Q.value=q;
    layer(s,source,f,at,decay,level,limit,attack);
  }
  function modernHit(s,style,kind,velocity,at,limit) {
    const kit=GROOVES[style], v=velocity;
    if(kind==='kick'){
      const [from,to,decay,level,sweep]=kit.kick;
      tone(s,at,limit,{from,to,decay,level:level*v,sweep});
      // A tiny upper impact and harmonic body make the kick audible on laptop speakers.
      tone(s,at,limit,{wave:'triangle',from:from*1.7,to:to*2,decay:.047,level:.035*v,sweep:.025});
      if(style!=='ambient')hiss(s,at,limit,{hz:style==='lofi'?1600:3000,decay:.019,level:.037*v,q:1.15});
    }else if(kind==='snare'||kind==='clap'){
      const [hz,decay,body,level]=kit.snare;
      const clap=kind==='clap'||(style==='funk'&&v>.8);
      hiss(s,at,limit,{hz,decay,level:level*v,q:style==='lofi'?.75:1.05});
      tone(s,at,limit,{wave:'triangle',from:body,to:body*.72,decay:.063,level:.044*v,sweep:.035});
      if(clap){
        // Three short, separated bursts followed by the longer snare tail.
        for(const offset of [.009,.022,.036])hiss(s,at+offset,limit,{hz:3100,decay:.035,level:.042*v,q:.9});
      }
    }else if(kind==='hat'||kind==='open'){
      const [hz,decay,level]=kind==='open'?kit.open:kit.hat;
      hiss(s,at,limit,{hz,decay,level:level*v,type:'highpass',q:.62,attack:kind==='open'?.003:.001});
      if(style==='techno'||style==='funk')tone(s,at,limit,{wave:'square',from:3207,to:3189,decay:Math.min(.032,decay),level:.006*v,sweep:.025});
    }else if(kind==='rim'){
      const [hz,decay,level]=kit.rim;
      tone(s,at,limit,{wave:style==='ambient'?'sine':'triangle',from:hz,to:hz*.74,decay,level:level*v,sweep:.035});
      if(style!=='ambient')hiss(s,at,limit,{hz:2100,decay:.022,level:.024*v,q:1.6});
    }
  }
  function step(s, beat, index, at, limit = Infinity) {
    if(modern){
      for(const h of grooveHits(beat,index))modernHit(s,beat.style,h.kind,h.velocity,at+h.offset*stepSeconds(beat.bpm),limit);
    } else for (const kind of beatHits(beat, index)) hit(s, kind, at, limit, beat.style === 'ambient' || (kind === 'hat' && index % 4 !== 0));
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
            const when=i=>grooveStepTime(beat,i,start,modern);
            if (when(index) < now - .04) {
              index = Math.max(index, Math.floor((now - start) / dt)-1);
              while(when(index)<now-.04)index++;
            }
            while (when(index) < now + .14) {
              step(s, beat, index, Math.max(now, when(index)));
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
        const s = make(beat), end = start + seconds;
        // No timer required: the last hit and output gain both end on the audio clock.
        for (let i = 0; grooveStepTime(beat,i,start,modern) < end; i++) step(s, beat, i, grooveStepTime(beat,i,start,modern), end);
        s.bus.gain.setValueAtTime(0, end);
        return true;
      } catch (_) { stop(); return false; }
    },
    stop,
  };
}
