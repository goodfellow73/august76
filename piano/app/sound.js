'use strict';
// Piano Rain: sound engine (instruments, drums, clicks), microphone pitch listener, USB MIDI, metronome.

const NOOP = {stop(){}};
const Sound = {
  ctx: null, master: null, echoIn: null, noiseBuf: null, ksCache: new Map(), my: null, myBuf: null,
  ac(){
    if(!this.ctx){
      const C = window.AudioContext || window.webkitAudioContext;
      if(!C) return null;
      try { if(navigator.audioSession && !Mic.on) navigator.audioSession.type = 'playback'; } catch(e) {}
      let a;
      try { a = new C({latencyHint: 'interactive'}); } catch(e) { a = new C(); }
      this.ctx = a;
      const comp = a.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
      this.master = a.createGain(); this.master.gain.value = 0.9;
      this.master.connect(comp); comp.connect(a.destination);
      // echo bus for My synth
      this.echoIn = a.createGain();
      const dl = a.createDelay(1), fb = a.createGain(), wet = a.createGain(), lp = a.createBiquadFilter();
      dl.delayTime.value = 0.27; fb.gain.value = 0.38; wet.gain.value = 0.6; lp.type = 'lowpass'; lp.frequency.value = 3200;
      this.echoIn.connect(dl); dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(wet); wet.connect(this.master);
      const n = a.sampleRate * 2, nb = a.createBuffer(1, n, a.sampleRate), d = nb.getChannelData(0);
      for(let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = nb;
      setTimeout(() => PianoS.load(), 0);
    }
    if(this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') this.ctx.resume().catch(() => {});
    return this.ctx;
  },
  setMine(rec){ this.my = rec; this.myBuf = null; },
  mineBuf(){
    if(!this.my || !this.ctx) return null;
    if(!this.myBuf){
      const b = this.ctx.createBuffer(1, this.my.data.length, this.my.sr);
      b.getChannelData(0).set(this.my.data);
      this.myBuf = b;
    }
    return this.myBuf;
  },
  // start a note now (or at o.when); returns {stop(time)}
  noteOn(m, o = {}){
    const a = this.ac(); if(!a) return NOOP;
    let inst = o.inst || S.inst;
    if(inst === 'drums'){ this.drum(m, o.vel === undefined ? 0.8 : o.vel, o.when); return NOOP; }
    if(inst === 'mine' && !this.mineBuf()) inst = 'voice';
    const vel = Math.max(0.05, Math.min(1, o.vel === undefined ? 0.8 : o.vel));
    const t0 = Math.max(a.currentTime + 0.003, o.when || 0);
    const f = 440 * 2 ** ((m - 69) / 12);
    const rel = a.createGain(); rel.connect(this.master);
    const srcs = [];
    const v = (VOICES[inst] || VOICES.piano).call(this, a, f, m, t0, vel, rel, srcs);
    let done = false;
    const kill = t => { for(const s of srcs) try { s.stop(t); } catch(e) {} };
    const cap = v.max || 8;
    kill(t0 + cap);
    const gc = setTimeout(() => { try { rel.disconnect(); } catch(e) {} }, (t0 - a.currentTime + cap + 1) * 1000);
    return {
      stop: t => {
        if(done) return; done = true;
        t = Math.max(t || 0, a.currentTime, t0 + 0.02);
        rel.gain.setValueAtTime(1, t);
        rel.gain.setTargetAtTime(0, t, v.rel / 4);
        kill(t + v.rel + 0.05);
        clearTimeout(gc);
        setTimeout(() => { try { rel.disconnect(); } catch(e) {} }, (t - a.currentTime + v.rel + 0.5) * 1000);
      }
    };
  },
  play(m, dur, o = {}){
    const h = this.noteOn(m, o);
    if(this.ctx) h.stop(Math.max(o.when || 0, this.ctx.currentTime) + Math.max(0.06, dur));
    return h;
  },
  // plucked string (Karplus-Strong), rendered once per note and cached
  ks(f, T, soft, key){
    if(this.ksCache.has(key)) return this.ksCache.get(key);
    const a = this.ctx, sr = a.sampleRate;
    const N = Math.max(2, Math.round(sr / f - 0.5));
    const len = Math.floor(sr * Math.min(T, 3.5));
    const buf = a.createBuffer(1, len, sr), y = buf.getChannelData(0);
    const decay = Math.pow(0.001, 1 / (f * T));
    let lp = 0, mean = 0;
    for(let i = 0; i < N && i < len; i++){ lp += ((Math.random() * 2 - 1) - lp) * (1 - soft); y[i] = lp; mean += lp; }
    mean /= N;
    for(let i = 0; i < N && i < len; i++) y[i] -= mean;
    for(let i = N; i < len; i++) y[i] = decay * 0.5 * (y[i - N] + (i - N - 1 >= 0 ? y[i - N - 1] : 0));
    let pk = 0; for(let i = 0; i < len; i++) pk = Math.max(pk, Math.abs(y[i]));
    if(pk) for(let i = 0; i < len; i++) y[i] /= pk;
    const r = {buf, rate: f * (N + 0.5) / sr};
    this.ksCache.set(key, r);
    return r;
  },
  drum(m, v = 0.8, when = 0){
    const a = this.ac(); if(!a) return;
    const t = Math.max(a.currentTime + 0.003, when || 0);
    const out = a.createGain(); out.gain.value = v; out.connect(this.master);
    const noise = (type, freq, q, amp, dec, dt = 0) => {
      const s = a.createBufferSource(); s.buffer = this.noiseBuf;
      const fl = a.createBiquadFilter(); fl.type = type; fl.frequency.value = freq; fl.Q.value = q;
      const g = a.createGain(); g.gain.setValueAtTime(amp, t + dt); g.gain.exponentialRampToValueAtTime(0.001, t + dt + dec);
      s.connect(fl); fl.connect(g); g.connect(out); s.start(t + dt, Math.random() * 0.5); s.stop(t + dt + dec + 0.05);
    };
    const tone = (f0, f1, amp, dec, type = 'sine') => {
      const o = a.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + Math.min(dec, 0.12));
      const g = a.createGain(); g.gain.setValueAtTime(amp, t); g.gain.exponentialRampToValueAtTime(0.001, t + dec);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + dec + 0.05);
    };
    if(m === 35 || m === 36){ tone(150, 42, 1.1, 0.38); noise('lowpass', 2500, 0.7, 0.3, 0.02); }
    else if(m === 38 || m === 40){ noise('highpass', 1200, 0.7, 0.55, 0.18); tone(210, 160, 0.4, 0.09, 'triangle'); }
    else if(m === 39){ for(const dt of [0, 0.011, 0.022]) noise('bandpass', 1400, 1.2, 1.7, dt === 0.022 ? 0.16 : 0.012, dt); }
    else if(m === 42 || m === 44){ noise('highpass', 7000, 0.7, 0.32, 0.05); }
    else if(m === 46){ noise('highpass', 6500, 0.7, 0.28, 0.3); }
    else if(m === 49 || m === 57 || m === 52 || m === 55){ noise('highpass', 4500, 0.7, 0.34, 1.3); }
    else if(m === 51 || m === 59 || m === 53){ noise('bandpass', 5000, 2, 0.2, 0.5); }
    else if(m >= 41 && m <= 50){ tone(70 + (m - 41) * 14, 55 + (m - 41) * 10, 0.7, 0.28); }
    else noise('highpass', 8000, 0.7, 0.14, 0.04);
    setTimeout(() => { try { out.disconnect(); } catch(e) {} }, (t - a.currentTime + 1.6) * 1000);
  },
  click(accent, when){
    const a = this.ac(); if(!a) return;
    const t = Math.max(a.currentTime, when || 0);
    const o = a.createOscillator(), g = a.createGain();
    o.frequency.value = accent ? 2800 : 2200;
    g.gain.setValueAtTime(accent ? 0.32 : 0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.04);
  },
  demo(inst){
    const a = this.ac(); if(!a) return;
    const t = a.currentTime + 0.05;
    [60, 64, 67, 72].forEach((m, i) => this.play(m, i === 3 ? 0.9 : 0.3, {inst, when: t + i * 0.22}));
  }
};

// each voice builds its sound into `out` and returns {rel: release seconds, max: longest life}
// A real recorded grand piano: Salamander Grand Piano by Alexander Holm (CC BY 3.0),
// one sample every 3 keys, loaded in the background. Until a sample is in, the
// built-in synth piano plays instead.
const PianoS = {
  bufs: new Map(), started: false, failed: 0,
  load(){
    if(this.started || !Sound.ctx) return;
    this.started = true;
    const order = [];
    for(let m = 21; m <= 108; m += 3) order.push(m);
    order.sort((x, y) => Math.abs(x - 63) - Math.abs(y - 63));
    const work = async () => {
      while(order.length){
        const m = order.shift();
        try {
          const r = await fetch(`samples/piano/${m}.mp3`);
          if(!r.ok) throw new Error(r.status);
          const ab = await r.arrayBuffer();
          this.bufs.set(m, await new Promise((ok, bad) => Sound.ctx.decodeAudioData(ab, ok, bad)));
        } catch(e) { this.failed++; }
      }
    };
    for(let i = 0; i < 3; i++) work();
  },
  // the loaded sample closest to note m (null if none is close enough)
  near(m){
    let best = null, bd = 99;
    for(const k of this.bufs.keys()){ const d = Math.abs(k - m); if(d < bd){ bd = d; best = k; } }
    return bd <= 7 ? best : null;
  },
};

const VOICES = {
  piano(a, f, m, t0, vel, out, srcs){
    PianoS.load();
    const k = PianoS.near(m);
    if(k === null) return VOICES.synthPiano.call(this, a, f, m, t0, vel, out, srcs);
    const buf = PianoS.bufs.get(k), rate = 2 ** ((m - k) / 12);
    const s = a.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
    // soft notes sound darker, like a real piano
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.4;
    lp.frequency.value = Math.min(18000, 1400 + vel * vel * 16000);
    const g = a.createGain(); g.gain.value = 2.1 * vel;
    s.connect(lp); lp.connect(g); g.connect(out); s.start(t0); srcs.push(s);
    return {rel: m < 48 ? 0.55 : m < 72 ? 0.4 : 0.3, max: buf.duration / rate + 0.05};
  },
  synthPiano(a, f, m, t0, vel, out, srcs){
    const g = a.createGain(), lp = a.createBiquadFilter(); lp.type = 'lowpass';
    const dec = Math.max(0.6, 3.2 - (m - 48) * 0.035);
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.34 * vel, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.12 * vel, t0 + 0.4); g.gain.setTargetAtTime(0.0001, t0 + 0.4, dec / 3);
    lp.frequency.setValueAtTime(Math.min(10000, f * 10), t0); lp.frequency.exponentialRampToValueAtTime(Math.max(600, f * 2.5), t0 + 0.8);
    for(const [k, type, amp] of [[1, 'triangle', 1], [2, 'sine', 0.38], [3, 'sine', 0.14], [4, 'sine', 0.06]]){
      const o = a.createOscillator(), og = a.createGain();
      o.type = type; o.frequency.value = f * k; og.gain.value = amp;
      o.connect(og); og.connect(lp); o.start(t0); srcs.push(o);
    }
    lp.connect(g); g.connect(out);
    return {rel: 0.3, max: dec * 2.5};
  },
  guitar(a, f, m, t0, vel, out, srcs){
    const T = Math.max(1.2, Math.min(4, 4 - (m - 40) * 0.05));
    const b = this.ks(f, T, 0.45, 'g' + m);
    const s = a.createBufferSource(); s.buffer = b.buf; s.playbackRate.value = b.rate;
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3000 + vel * 2000;
    const g = a.createGain(); g.gain.value = 0.5 * vel;
    s.connect(lp); lp.connect(g); g.connect(out); s.start(t0); srcs.push(s);
    return {rel: 0.35, max: b.buf.duration / b.rate + 0.1};
  },
  bass(a, f, m, t0, vel, out, srcs){
    const b = this.ks(f, 2.2, 0.85, 'b' + m);
    const s = a.createBufferSource(); s.buffer = b.buf; s.playbackRate.value = b.rate;
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.min(1600, f * 6);
    const g = a.createGain(); g.gain.value = 0.42 * vel;
    s.connect(lp); lp.connect(g); g.connect(out); s.start(t0); srcs.push(s);
    const o = a.createOscillator(), og = a.createGain(); o.type = 'sine'; o.frequency.value = f;
    og.gain.setValueAtTime(0, t0); og.gain.linearRampToValueAtTime(0.32 * vel, t0 + 0.01); og.gain.setTargetAtTime(0.0001, t0 + 0.05, 0.5);
    o.connect(og); og.connect(out); o.start(t0); srcs.push(o);
    return {rel: 0.12, max: 2.4};
  },
  voice(a, f, m, t0, vel, out, srcs){
    const mix = a.createGain(); mix.gain.value = 0.5;
    const lfo = a.createOscillator(), lg = a.createGain();
    lfo.frequency.value = 5.3; lg.gain.setValueAtTime(0, t0); lg.gain.linearRampToValueAtTime(22, t0 + 0.45);
    lfo.connect(lg); lfo.start(t0); srcs.push(lfo);
    for(const dt of [-6, 6]){
      const o = a.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = dt;
      lg.connect(o.detune); o.connect(mix); o.start(t0); srcs.push(o);
    }
    const env = a.createGain();
    env.gain.setValueAtTime(0, t0); env.gain.linearRampToValueAtTime(1.5 * vel, t0 + 0.08); env.gain.setTargetAtTime(1.15 * vel, t0 + 0.08, 0.3);
    for(const [ff, q, gg] of [[800, 5, 1], [1150, 7, 0.55], [2900, 10, 0.3]]){
      const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = ff; bp.Q.value = q;
      const g = a.createGain(); g.gain.value = gg; mix.connect(bp); bp.connect(g); g.connect(env);
    }
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = f * 1.5;
    const g2 = a.createGain(); g2.gain.value = 0.3; mix.connect(lp); lp.connect(g2); g2.connect(env);
    env.connect(out);
    return {rel: 0.22, max: 8};
  },
  strings(a, f, m, t0, vel, out, srcs){
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.min(6000, f * 7); lp.Q.value = 0.7;
    const env = a.createGain(); env.gain.setValueAtTime(0, t0); env.gain.linearRampToValueAtTime(0.14 * vel, t0 + 0.15);
    const lfo = a.createOscillator(), lg = a.createGain(); lfo.frequency.value = 5; lg.gain.value = 6;
    lfo.connect(lg); lfo.start(t0); srcs.push(lfo);
    for(const dt of [-9, 0, 9]){
      const o = a.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = dt;
      lg.connect(o.detune); o.connect(lp); o.start(t0); srcs.push(o);
    }
    lp.connect(env); env.connect(out);
    return {rel: 0.4, max: 8};
  },
  organ(a, f, m, t0, vel, out, srcs){
    const env = a.createGain(); env.gain.setValueAtTime(0, t0); env.gain.linearRampToValueAtTime(0.19 * vel, t0 + 0.012);
    for(const [k, amp] of [[1, 1], [2, 0.6], [3, 0.35], [4, 0.25], [6, 0.12]]){
      if(f * k > 12000) continue;
      const o = a.createOscillator(), og = a.createGain(); o.type = 'sine'; o.frequency.value = f * k; og.gain.value = amp;
      o.connect(og); og.connect(env); o.start(t0); srcs.push(o);
    }
    env.connect(out);
    return {rel: 0.08, max: 8};
  },
  musicbox(a, f, m, t0, vel, out, srcs){
    for(const [k, amp, dec] of [[1, 1, 1.6], [2, 0.22, 0.6], [4.2, 0.12, 0.25], [6.8, 0.05, 0.12]]){
      if(f * k > 14000) continue;
      const o = a.createOscillator(), g = a.createGain(); o.type = 'sine'; o.frequency.value = f * k;
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.3 * vel * amp, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + dec);
      o.connect(g); g.connect(out); o.start(t0); srcs.push(o);
    }
    return {rel: 0.8, max: 1.8};
  },
  chip(a, f, m, t0, vel, out, srcs){
    const o = a.createOscillator(), g = a.createGain(); o.type = 'square'; o.frequency.value = f;
    const lfo = a.createOscillator(), lg = a.createGain(); lfo.frequency.value = 6; lg.gain.setValueAtTime(0, t0); lg.gain.setValueAtTime(18, t0 + 0.25);
    lfo.connect(lg); lg.connect(o.detune); lfo.start(t0); srcs.push(lfo);
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.15 * vel, t0 + 0.003);
    o.connect(g); g.connect(out); o.start(t0); srcs.push(o);
    return {rel: 0.04, max: 8};
  },
  synth(a, f, m, t0, vel, out, srcs){
    const P = S.syn, atk = 0.003 + P.atk * 0.6, rel = 0.05 + P.len * 1.4;
    const lp = a.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.value = Math.min(18000, f * (1.2 + P.bright * 14)); lp.Q.value = 1 + P.bright * 5;
    const lfo = a.createOscillator(), lg = a.createGain(); lfo.frequency.value = 5.5; lg.gain.value = P.wob * 45;
    lfo.connect(lg); lfo.start(t0); srcs.push(lfo);
    const soft = P.shape === 'sine' || P.shape === 'triangle';
    for(const dt of soft ? [0] : [-7, 7]){
      const o = a.createOscillator(); o.type = P.shape; o.frequency.value = f; o.detune.value = dt;
      lg.connect(o.detune); o.connect(lp); o.start(t0); srcs.push(o);
    }
    const env = a.createGain(), peak = (soft ? 0.45 : P.shape === 'square' ? 0.17 : 0.24) * vel;
    env.gain.setValueAtTime(0, t0); env.gain.linearRampToValueAtTime(peak, t0 + atk); env.gain.setTargetAtTime(peak * 0.8, t0 + atk, 0.2);
    lp.connect(env); env.connect(out);
    if(P.echo > 0.02){ const send = a.createGain(); send.gain.value = P.echo * 0.9; out.connect(send); send.connect(this.echoIn); }
    return {rel, max: 8};
  },
  mine(a, f, m, t0, vel, out, srcs){
    const b = this.mineBuf(), rate = 2 ** ((m - this.my.root) / 12);
    const s = a.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const g = a.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.75 * vel, t0 + 0.005);
    s.connect(g); g.connect(out); s.start(t0); srcs.push(s);
    return {rel: 0.12, max: b.duration / rate + 0.1};
  },
};

// ------------------------------------------------------------ pitch detection (YIN)
function yin(x, fs, W, fmin, fmax, d){
  const tMin = Math.max(2, Math.floor(fs / fmax)), tMax = Math.min(Math.floor(fs / fmin), x.length - W - 1);
  for(let tau = 1; tau <= tMax; tau++){ let s = 0; for(let i = 0; i < W; i++){ const q = x[i] - x[i + tau]; s += q * q; } d[tau] = s; }
  let run = 0;
  for(let tau = 1; tau <= tMax; tau++){ run += d[tau]; d[tau] = run > 0 ? d[tau] * tau / run : 1; }
  let tau = -1;
  for(let t = tMin; t <= tMax; t++){ if(d[t] < 0.15){ while(t + 1 <= tMax && d[t + 1] < d[t]) t++; tau = t; break; } }
  if(tau < 0){ let mi = tMin; for(let t = tMin; t <= tMax; t++) if(d[t] < d[mi]) mi = t; if(d[mi] < 0.3) tau = mi; else return null; }
  let bt = tau;
  if(tau > 1 && tau < tMax){ const A = d[tau - 1], C = d[tau + 1], den = A - 2 * d[tau] + C; if(den) bt = tau + 0.5 * (A - C) / den; }
  return {f: fs / bt, clar: 1 - d[tau]};
}
const setSession = type => { try { if(navigator.audioSession) navigator.audioSession.type = type; } catch(e) {} };

// ------------------------------------------------------------ microphone listener: hears which key is played
const Mic = {
  on: false, stream: null, an: null, buf: null, dec: null, df: null, timer: 0,
  rms: 0, env: 0, floor: 0.002, heard: null, listeners: new Set(),
  pending: null, lastEmit: null, lastOnset: 0, stable: {m: null, n: 0}, quiet: 0,
  async start(){
    if(this.on) return;
    if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser cannot use the microphone. Open the app in Chrome or Safari over https.');
    setSession('play-and-record');
    this.stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}});
    const a = Sound.ac();
    const src = a.createMediaStreamSource(this.stream);
    this.an = a.createAnalyser(); this.an.fftSize = 2048; src.connect(this.an);
    this.buf = new Float32Array(2048); this.dec = new Float32Array(1024); this.df = new Float32Array(1024);
    this.sr = a.sampleRate; this.on = true; this.env = 0; this.floor = 0.002;
    this.timer = setInterval(() => this.tick(), 15);
  },
  stop(){
    clearInterval(this.timer); this.on = false;
    if(this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = null; this.heard = null;
    setSession('playback');
  },
  detect(){
    const b = this.buf, x = this.dec;
    for(let i = 0; i < 1024; i++) x[i] = (b[2*i] + b[2*i+1]) * 0.5;
    const r = yin(x, this.sr / 2, 512, 50, 1500, this.df);
    return r ? {m: Math.round(69 + 12 * Math.log2(r.f / 440)), clar: r.clar} : null;
  },
  emit(m){ this.lastEmit = m; for(const fn of [...this.listeners]) fn(m); },
  tick(){
    const b = this.buf; this.an.getFloatTimeDomainData(b);
    let s = 0; for(let i = 1536; i < 2048; i++) s += b[i] * b[i];
    const rms = Math.sqrt(s / 512);
    if(rms < this.floor) this.floor += (rms - this.floor) * 0.3; else this.floor += (rms - this.floor) * 0.002;
    const sens = 0.35 + (1 - S.sens) * 1.6;
    const gate = Math.max(0.0025, this.floor * 3) * sens;
    this.rms = rms; this.gate = gate;
    const now = performance.now();
    const onset = rms > gate && rms > this.env * (1.18 + (1 - S.sens) * 0.3) && now - this.lastOnset > 90;
    this.env = Math.max(rms, this.env * 0.9);
    const p = rms > gate * 0.7 ? this.detect() : null;
    const good = p && p.clar > 0.78 && p.m >= 21 && p.m <= 108;
    this.heard = good ? p.m : (rms > gate ? this.heard : null);
    if(onset){ this.lastOnset = now; this.pending = {votes: [], age: 0}; }
    if(this.pending){
      const pd = this.pending; pd.age++;
      if(good && pd.age > 1) pd.votes.push(p.m);
      const v = pd.votes, L = v.length;
      if(L >= 2 && v[L - 1] === v[L - 2]){ this.emit(v[L - 1]); this.pending = null; }
      else if(pd.age > 9){ if(L){ const cnt = {}; v.forEach(m => cnt[m] = (cnt[m] || 0) + 1); this.emit(+Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0]); } this.pending = null; }
    } else if(good && p.clar > 0.86 && rms > gate){
      const st = this.stable;
      if(st.m === p.m) st.n++; else { st.m = p.m; st.n = 1; }
      if(st.n >= 4 && (this.lastEmit === null || pc(p.m) !== pc(this.lastEmit))) this.emit(p.m);
    }
    if(rms < gate){ if(++this.quiet > 3){ this.lastEmit = null; this.stable.m = null; } } else this.quiet = 0;
  }
};

// record ~2 seconds from the microphone for "My sound"; returns {data, sr, root, pitched} or null if silent
async function recordSample(secs, onLevel){
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser cannot use the microphone.');
  if(Mic.on) Mic.stop();
  setSession('play-and-record');
  const st = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}});
  const a = Sound.ac(), src = a.createMediaStreamSource(st);
  const proc = a.createScriptProcessor(4096, 1, 1), chunks = [];
  proc.onaudioprocess = e => {
    const d = e.inputBuffer.getChannelData(0); chunks.push(new Float32Array(d));
    if(onLevel){ let s = 0; for(let i = 0; i < d.length; i += 4) s += d[i] * d[i]; onLevel(Math.sqrt(s / (d.length / 4))); }
  };
  const mute = a.createGain(); mute.gain.value = 0;
  src.connect(proc); proc.connect(mute); mute.connect(a.destination);
  await sleep(secs * 1000);
  proc.onaudioprocess = null;
  try { src.disconnect(); proc.disconnect(); mute.disconnect(); } catch(e) {}
  st.getTracks().forEach(t => t.stop());
  setSession('playback');
  let n = 0; for(const c of chunks) n += c.length;
  const x = new Float32Array(n); let o = 0; for(const c of chunks){ x.set(c, o); o += c.length; }
  const sr = a.sampleRate;
  let pk = 0; for(let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(x[i]));
  if(pk < 0.01) return null;
  const th = pk * 0.08;
  let s0 = 0; while(s0 < n && Math.abs(x[s0]) < th) s0++;
  let s1 = n - 1; while(s1 > s0 && Math.abs(x[s1]) < th) s1--;
  s0 = Math.max(0, s0 - Math.round(sr * 0.01));
  s1 = Math.min(n, s1 + Math.round(sr * 0.05), s0 + sr * 2);
  const y = x.slice(s0, s1), L = y.length;
  if(L < sr * 0.05) return null;
  const fo = Math.min(L, Math.round(sr * 0.15)); for(let i = 0; i < fo; i++) y[L - 1 - i] *= i / fo;
  const fi = Math.min(L, Math.round(sr * 0.005)); for(let i = 0; i < fi; i++) y[i] *= i / fi;
  const g = 0.9 / pk; for(let i = 0; i < L; i++) y[i] *= g;
  // find the pitch so the sound plays in tune on every key
  let best = null; const dec = new Float32Array(2048), dd = new Float32Array(2048);
  for(let at = Math.round(sr * 0.06); at + 4096 <= L; at += 2048){
    for(let i = 0; i < 2048; i++) dec[i] = (y[at + 2*i] + y[at + 2*i + 1]) * 0.5;
    const r = yin(dec, sr / 2, 1024, 60, 1200, dd);
    if(r && (!best || r.clar > best.clar)) best = r;
  }
  const pitched = !!(best && best.clar > 0.8);
  const root = pitched ? Math.max(36, Math.min(96, Math.round(69 + 12 * Math.log2(best.f / 440)))) : 60;
  return {data: y, sr, root, pitched};
}

// ------------------------------------------------------------ USB MIDI input
const Midi = {
  access: null, listeners: new Set(), count: 0,
  async start(){
    if(!navigator.requestMIDIAccess) throw new Error('This browser cannot use a USB keyboard. Use Chrome on Android, or pick Microphone.');
    if(!this.access){
      this.access = await navigator.requestMIDIAccess();
      this.access.onstatechange = () => this.bind();
    }
    this.bind();
  },
  bind(){
    let n = 0;
    for(const inp of this.access.inputs.values()){
      n++;
      inp.onmidimessage = e => {
        const [st, d1, d2] = e.data;
        if((st & 0xF0) === 0x90 && d2 > 0) for(const fn of [...this.listeners]) fn(d1);
      };
    }
    this.count = n;
  }
};

// ------------------------------------------------------------ metronome
const Metro = {
  timer: 0, next: 0, n: 0,
  start(){
    this.stop();
    const a = Sound.ac(); if(!a) return;
    this.next = a.currentTime + 0.05; this.n = 0;
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
  },
  tick(){
    const a = Sound.ctx, spb = 60 / S.metBpm;
    while(this.next < a.currentTime + 0.12){ Sound.click(this.n % 4 === 0, this.next); this.next += spb; this.n++; }
  },
  stop(){ clearInterval(this.timer); this.timer = 0; },
  get on(){ return !!this.timer; }
};
