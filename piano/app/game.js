'use strict';
// Piano Rain: the falling-notes game, and Training (learn a song part by part).

const cv = $('cv'), cx = cv.getContext('2d');
const G = {active: false, log: []};
const HIT_PERFECT = 0.1, HIT_GOOD = 0.24;
const held = new Map();
let micMuteUntil = 0, looping = false;
// in the game a finger stays on the key it landed on, and taps a little above the keys still count
const GK = new Keys(cv, {enabled: () => G.active, onDown: gameDown, onUp: gameUp, slide: false, reach: () => Math.min(90, (KB.kh || 120) * 0.45)});

// tapping the screen keys: you hear your sound, and it counts as playing that key
function gameDown(m){
  const old = held.get(m); if(old) old.stop();
  held.set(m, Sound.noteOn(m, {inst: G.inst || S.inst}));
  micMuteUntil = performance.now() + 600;
  onKey(m, true);
}
function gameUp(m){
  const h = held.get(m); if(h){ h.stop(); held.delete(m); }
  micMuteUntil = Math.max(micMuteUntil, performance.now() + 300);
  for(let i = G.log.length - 1; i >= 0; i--){ const e = G.log[i]; if(e.m === m && e.d === null){ e.d = Math.max(0.08, G.rt - e.t); break; } }
}
// the microphone ignores the phone's own sound while you tap
function micKey(m){ if(held.size || performance.now() < micMuteUntil) return; onKey(m, false); }
function usbKey(m){ onKey(m, false); }

function computeGroups(notes){
  let gid = -1;
  for(let i = 0; i < notes.length; i++){
    const n = notes[i], prev = notes[i - 1], next = notes[i + 1];
    const solo = (!prev || n.t - prev.t > 0.03) && (!next || next.t - n.t > 0.03);
    const pv = notes[i - 1];
    const pvSolo = pv && (!notes[i - 2] || pv.t - notes[i - 2].t > 0.03) && n.t - pv.t > 0.03;
    if(solo && pvSolo && pv.m === n.m && n.t - (pv.t + pv.d) < 1.2) n.g = pv.g;
    else n.g = ++gid;
  }
  const size = {};
  for(const n of notes) size[n.g] = (size[n.g] || 0) + 1;
  const seen = {};
  for(const n of notes){ n.gn = size[n.g]; n.gi = seen[n.g] = (seen[n.g] || 0) + 1; }
}

// the notes to play for a song, plus the other parts (or made-up drums and bass) as backing
async function songNotes(s, o = {}){
  if(s.builtin){
    const notes = BUILTIN_NOTES[s.id].map(n => ({...n}));
    return {notes, backing: s.noBk ? [] : autoBacking(notes, s.bpm, {pick: s.pick || 0, bar: s.bar || 4, origin: notes[0].t})};
  }
  const p = o.parsed || parseMidi(await getBytes(s));
  const sel = o.sel || s.sel || defaultSel(s, p.tracks);
  const mel = o.mel !== undefined ? o.mel : s.mel !== false;
  let notes = p.notes.filter(n => sel.includes(n[3])).map(n => ({t: n[0], d: n[1], m: n[2], v: n[4], tr: n[3]}));
  if(!notes.length) throw new Error('Those parts have no notes');
  let rest = [];
  if(mel){ const r = skyline(notes); notes = r.mel; rest = r.rest; }
  const insts = p.tracks.map(instFor), backing = [];
  for(const n of rest) backing.push({t: n.t, d: n.d, m: n.m, v: 0.2 + (n.v || 80) / 127 * 0.35, inst: insts[n.tr]});
  for(const n of p.notes) if(!sel.includes(n[3])){
    const dr = insts[n[3]] === 'drums';
    backing.push({t: n[0], d: n[1], m: n[2], v: dr ? 0.3 + n[4] / 127 * 0.55 : 0.2 + n[4] / 127 * 0.4, inst: insts[n[3]]});
  }
  if(!backing.length){ for(const n of autoBacking(notes, p.bpm || 120, {bar: p.bar || 4, origin: 0})) backing.push(n); }
  backing.sort((a, b) => a.t - b.t);
  return {notes: notes.map(n => ({t: n.t, d: n.d, m: n.m})), backing};
}

function startGame(song, notes, opt = {}){
  const mode = opt.mode || 'wait', speed = opt.speed || 1;
  const src = {song, notes: notes.map(n => ({t: n.t, d: n.d, m: n.m})), opt: Object.assign({}, opt)};
  const ns = src.notes.map(n => ({...n})).sort((a, b) => a.t - b.t || b.m - a.m);
  if(!ns.length){ toast('There are no notes to play'); return; }
  const bk = (opt.backing || []).map(n => ({...n})).sort((a, b) => a.t - b.t);
  let off = ns[0].t; if(bk.length && bk[0].t < off) off = bk[0].t;
  let end = 0, bend = 0;
  for(const n of ns){ n.t = +(n.t - off).toFixed(4); n.d = Math.max(0.08, n.d); n.done = false; n.res = null; end = Math.max(end, n.t + n.d); }
  for(const n of bk){ n.t -= off; bend = Math.max(bend, n.t + n.d); }
  computeGroups(ns);
  for(const n of ns) n.k = n.m;
  GK.releaseAll(); for(const h of held.values()) h.stop(); held.clear();
  Object.assign(G, {active: true, song, src, notes: ns, bk, bi: 0, mi: 0, lo: 60, hi: 72, keys: opt.keys || S.gkeys, mode, speed,
    inst: opt.inst || S.inst, input: mode === 'watch' ? 'none' : S.input, train: !!opt.train, label: opt.label || song.title,
    t: Math.min(-0.6 * speed, ns[0].t - 2.4 * speed), playing: true, lastTs: 0, rt: 0, idx: 0,
    hits: 0, perfect: 0, good: 0, miss: 0, wrong: 0, score: 0, streak: 0, bestStreak: 0,
    end, bend: Math.max(end, bend), fx: [], flash: new Map(), msg: '', msgT: 0, ended: false, waiting: false, log: [], you: []});
  $('pTitle').textContent = G.label;
  $('endCard').classList.add('hidden'); $('trainCard').classList.add('hidden');
  $('pYou').innerHTML = '';
  showScreen('play');
  hudCache = {};
  resize(); setPauseIcon();
  $('pHeard').classList.toggle('hidden', G.input !== 'mic');
  Sound.ac();
  if(mode === 'watch'){ stopInputs(); setMsg(opt.watchMsg || 'Watch & listen', 1.5); }
  else startInput();
  if(!looping){ looping = true; requestAnimationFrame(frame); }
}
async function startInput(){
  stopInputs();
  try {
    if(G.input === 'mic'){ await Mic.start(); Mic.listeners.add(micKey); setMsg('Listening…', 1.4, 'Play the keys as they land'); }
    else if(G.input === 'midi'){ await Midi.start(); Midi.listeners.add(usbKey); setMsg(Midi.count ? 'Keyboard connected' : 'No USB keyboard found', 2.2, Midi.count ? '' : 'Plug it in, or tap the keys on screen'); }
    else setMsg('Tap the keys', 1.4, `You hear: ${instName(G.inst)}`);
  } catch(e) {
    G.playing = false; setPauseIcon();
    setMsg(G.input === 'mic' ? 'The microphone is blocked' : 'USB keyboard not available', 999,
      (e && e.message && !/denied|NotAllowed/i.test(e.name + e.message)) ? e.message : 'Allow the microphone for this site in the browser settings, then tap Restart.');
  }
}
function stopInputs(){ Mic.listeners.delete(micKey); Midi.listeners.delete(usbKey); if(Mic.on && !Mic.listeners.size) Mic.stop(); }
function leaveGame(){
  G.active = false; G.ended = true;
  stopInputs(); GK.releaseAll(); for(const h of held.values()) h.stop(); held.clear();
  $('endCard').classList.add('hidden'); $('trainCard').classList.add('hidden');
  TR.on = false;
  showTab(curTab);
}

function setMsg(text, secs, sub = ''){ G.msg = text; G.msgSub = sub; G.msgT = performance.now() + secs * 1000; }
function popFx(m, kind){ G.fx.push({m, kind, t0: performance.now()}); }
// n.m is the real note; n.k is the key it falls on (the same, unless Big keys moved it by octaves to fit)
const matches = (n, m) => S.oct ? pc(n.m) === pc(m) : n.m === m || n.k === m;
const dispKey = m => { if(m >= G.lo && m <= G.hi) return m; let d = m; while(d < G.lo) d += 12; while(d > G.hi) d -= 12; return d; };

function targets(){
  const ns = G.notes; let i = G.idx;
  while(i < ns.length && ns[i].done) i++;
  if(i >= ns.length) return [];
  const t0 = ns[i].t, out = [];
  for(let j = i; j < ns.length && ns[j].t - t0 < 0.035; j++) if(!ns[j].done) out.push(ns[j]);
  return out;
}
function credit(n, grade){
  n.done = true; n.res = grade;
  G.hits++; G.streak++; G.bestStreak = Math.max(G.bestStreak, G.streak);
  if(grade === 'perfect') G.perfect++; else G.good++;
  G.score += (grade === 'perfect' ? 100 : 60) + Math.min(G.streak, 50) * 2;
  popFx(n.k, grade);
}
// show the last keys you pressed: green = right, red = wrong
function addYou(m, ok){
  G.you.push({m, ok}); if(G.you.length > 8) G.you.shift();
  $('pYou').innerHTML = '<b>You</b>' + G.you.map(y => `<span class="${y.ok === true ? 'ok' : y.ok === false ? 'bad' : ''}${isBlack(y.m) ? ' blk' : ''}" style="color:${colorOf(y.m)}${label(y.m).length > 2 ? ';font-size:11px' : ''}">${esc(label(y.m))}</span>`).join('');
}
function onKey(m, touch){
  if(!G.active) return;
  const f = {t: performance.now(), ok: null};
  G.flash.set(touch ? m : dispKey(m), f);
  G.log.push({t: G.rt, m, d: touch ? null : undefined});
  if(!G.playing || G.ended || G.mode === 'watch'){ addYou(m, null); return; }
  if(G.mode === 'wait'){
    const tg = targets();
    if(!tg.length){ addYou(m, null); return; }
    if(G.t < tg[0].t - 0.9 * G.speed) f.ok = false;
    else {
      const n = tg.find(x => matches(x, m));
      if(n){ credit(n, 'perfect'); f.ok = true; }
      else { G.wrong++; G.streak = 0; f.ok = false; }
    }
    addYou(m, f.ok);
    return;
  }
  let best = null, bd = 1e9;
  const win = HIT_GOOD * G.speed;
  for(let i = G.idx; i < G.notes.length; i++){
    const n = G.notes[i];
    if(n.t > G.t + win) break;
    if(n.done || !matches(n, m)) continue;
    const dd = Math.abs(n.t - G.t);
    if(dd <= win && dd < bd){ bd = dd; best = n; }
  }
  if(best){ credit(best, bd <= HIT_PERFECT * G.speed ? 'perfect' : 'good'); f.ok = true; }
  else { G.wrong++; G.streak = 0; f.ok = false; }
  addYou(m, f.ok);
}

// sounds are scheduled a little ahead so they land on time
function schedule(nt){
  const a = Sound.ctx; if(!a) return;
  const LA = 0.12 * G.speed, now = a.currentTime;
  const at = t => now + Math.max(0, (t - G.t) / G.speed);
  if(G.mode === 'watch'){
    while(G.mi < G.notes.length && G.notes[G.mi].t <= nt + LA){
      const n = G.notes[G.mi++];
      if(n.t >= G.t - 0.05) Sound.play(n.m, n.d / G.speed, {inst: G.inst, when: at(n.t), vel: 0.8});
    }
  }
  while(G.bi < G.bk.length && G.bk[G.bi].t <= nt + LA){
    const n = G.bk[G.bi++];
    if(n.t < G.t - 0.05) continue;
    if(n.inst === 'drums') Sound.drum(n.m, n.v, at(n.t));
    else Sound.play(n.m, n.d / G.speed, {inst: n.inst, vel: n.v, when: at(n.t)});
  }
}
function step(dt){
  const ns = G.notes;
  let nt = G.t + dt * G.speed;
  if(G.mode === 'wait'){
    const tg = targets();
    G.waiting = !!tg.length && nt >= tg[0].t;
    if(G.waiting) nt = tg[0].t;
  } else if(G.mode === 'watch'){
    for(let i = G.idx; i < ns.length && ns[i].t <= nt; i++){
      const n = ns[i];
      if(!n.done){ n.done = true; n.res = 'auto'; if(n.t > G.t - 0.05) G.flash.set(n.k, {t: performance.now(), ok: true, auto: true, dur: n.d / G.speed}); }
    }
  } else {
    const win = HIT_GOOD * G.speed;
    for(let i = G.idx; i < ns.length && ns[i].t < nt - win; i++){
      const n = ns[i];
      if(!n.done){ n.done = true; n.res = 'miss'; G.miss++; G.streak = 0; popFx(n.k, 'miss'); }
    }
  }
  schedule(nt);
  G.t = nt;
  while(G.idx < ns.length && ns[G.idx].done) G.idx++;
  if(!G.ended && G.idx >= ns.length && G.t > G.bend + 0.6) finish();
}

function gameAcc(){
  if(G.mode === 'wait') return G.hits / Math.max(1, G.hits + G.wrong);
  if(G.mode === 'play') return (G.perfect + 0.7 * G.good) / Math.max(1, G.notes.length);
  return 1;
}
function finish(){
  G.ended = true; G.playing = false; stopInputs();
  const acc = gameAcc(), total = G.notes.length;
  const st = acc >= 0.95 ? 3 : acc >= 0.8 ? 2 : acc >= 0.5 ? 1 : 0;
  if(G.mode !== 'watch' && !G.song.tmp && (!G.train || TR.whole)){
    const k = G.song.id + ':' + G.mode, old = BEST[k];
    if(!old || G.score > old.score){ BEST[k] = {score: G.score, acc: Math.round(acc * 100), stars: st}; saveBest(); }
  }
  if(G.train && TR.on){ trainAfter(acc, st); return; }
  const watch = G.mode === 'watch';
  $('eTitle').textContent = watch ? 'That is the whole song' : ['Keep practising', 'Nice!', 'Great job!', 'Perfect!'][st];
  $('eStars').textContent = watch ? '' : '★'.repeat(st) + '☆'.repeat(3 - st);
  $('eSub').textContent = G.song.title + ' · ' + Math.round(G.speed * 100) + '% speed';
  $('eAcc').textContent = watch ? '-' : Math.round(acc * 100) + '%';
  $('eHits').textContent = watch ? total : `${G.hits}/${total}`;
  $('eStreak').textContent = watch ? '-' : G.bestStreak;
  $('eMine').classList.toggle('hidden', G.log.length < 1 || G.song.id === 'tmp-mine');
  $('endCard').classList.remove('hidden');
}
// replay what you pressed, with the keys lighting up
function replayMine(){
  const log = G.log.slice();
  if(!log.length) return;
  const notes = log.map((e, i) => {
    const next = log[i + 1];
    const gap = next ? next.t - e.t : 0.45;
    const d = Math.max(typeof e.d === 'number' ? e.d : 0, Math.min(0.4, Math.max(0.12, gap - 0.03)));
    return {t: e.t, d, m: e.m};
  });
  startGame({id: 'tmp-mine', tmp: true, title: 'What you played'}, notes,
    {mode: 'watch', speed: 1, inst: G.inst, label: 'What you played: ' + G.song.title, watchMsg: 'This is what you played'});
}

function setPauseIcon(){
  $('pPause').innerHTML = G.playing ? '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5l12 7-12 7z"/></svg>';
  $('pPause').setAttribute('aria-label', G.playing ? 'Pause' : 'Play');
}

// ------------------------------------------------------------ drawing
let DPR = 1, CW = 0, CH = 0, KB = {};
function resize(){
  DPR = Math.min(2.5, window.devicePixelRatio || 1);
  CW = cv.clientWidth; CH = cv.clientHeight;
  cv.width = Math.round(CW * DPR); cv.height = Math.round(CH * DPR);
  layoutKeys();
  $('pRot').classList.toggle('hidden', !(G.active && CH > CW && KB.kw < 34));
}
// which keys to show: Big keys (easy to hit), the song's keys, or all 61 like the Yamaha (C2 to C7)
function keyRange(){
  let slo = 127, shi = 0;
  for(const n of G.notes){ if(n.m < slo) slo = n.m; if(n.m > shi) shi = n.m; }
  let lo = slo - 1, hi = shi + 1;
  if(G.keys === 'all'){ lo = Math.min(lo, 36); hi = Math.max(hi, 96); }
  while(isBlack(lo)) lo--; while(isBlack(hi)) hi++;
  if(G.keys === 'all') return [lo, hi];
  const fit = Math.max(8, Math.floor((CW - 12) / 50)), want = G.keys === 'big' ? Math.min(10, fit) : 10;
  if(G.keys === 'song' || whitesIn(lo, hi) <= fit){
    while(whitesIn(lo, hi) < want){ lo--; while(isBlack(lo)) lo--; if(whitesIn(lo, hi) < want){ hi++; while(isBlack(hi)) hi++; } }
    return [lo, hi];
  }
  // too many keys for big ones: use the stretch of `fit` white keys that holds the most notes
  const ms = G.notes.map(n => n.m).sort((a, b) => a - b), med = ms[ms.length >> 1];
  let best = null;
  for(let a = slo - 12; a <= shi; a++){
    if(isBlack(a)) continue;
    let b = a, c = 1; while(c < fit){ b++; if(!isBlack(b)) c++; }
    let cnt = 0; for(const m of ms) if(m >= a && m <= b) cnt++;
    const score = cnt * 1000 - Math.abs((a + b) / 2 - med);
    if(!best || score > best.score) best = {a, b, score};
  }
  return [best.a, best.b];
}
function layoutKeys(){
  if(!G.active) return;
  [G.lo, G.hi] = keyRange();
  for(const n of G.notes) n.k = dispKey(n.m);
  let whites = 0; for(let m = G.lo; m <= G.hi; m++) if(!isBlack(m)) whites++;
  const kw = (CW - 12) / whites;
  const kh = Math.max(110, Math.min(260, CH * 0.36, kw * 5.2));
  const top = CH - kh;
  GK.layout(G.lo, G.hi, 6, top, CW - 12, kh);
  const hudB = document.querySelector('.hud').getBoundingClientRect().bottom;
  KB = {kw, kh, top, hitY: top, topY: Math.max(40, hudB - 6)};
  KB.pps = (KB.hitY - KB.topY) / 2.4;
}
function draw(now){
  cx.setTransform(DPR, 0, 0, DPR, 0, 0);
  cx.fillStyle = '#0d0f13'; cx.fillRect(0, 0, CW, CH);
  const {hitY, topY, pps, kw} = KB;
  for(const k of GK.keys) if(k.black){ cx.fillStyle = '#0a0b0e'; cx.fillRect(k.x, topY - 40, k.w, hitY - topY + 40); }
  cx.strokeStyle = '#1b1e26'; cx.lineWidth = 1;
  for(const k of GK.keys) if(!k.black && pc(k.m) === 0){ cx.beginPath(); cx.moveTo(k.x + .5, topY - 40); cx.lineTo(k.x + .5, hitY); cx.stroke(); }
  const tg = G.mode === 'wait' ? targets() : [];
  const tgSet = new Set(tg);
  const yOf = t => hitY - (t - G.t) / G.speed * pps;
  const fontPx = Math.max(11, Math.min(22, kw * 0.48));
  cx.textAlign = 'center'; cx.textBaseline = 'middle';
  for(let i = Math.max(0, G.idx - 40); i < G.notes.length; i++){
    const n = G.notes[i];
    if(n.t > G.t + 2.6 * G.speed) break;
    const k = GK.key(n.k); if(!k) continue;
    const gap = Math.min(0.08, n.d * 0.25);
    let y1 = yOf(n.t), y0 = yOf(n.t + n.d - gap);
    if(y1 < topY - 40 || y0 >= hitY) continue;
    y1 = Math.min(y1, hitY); y0 = Math.max(y0, topY - 40);
    if(y1 - y0 < 2) continue;
    const col = colorOf(n.m);
    const x = k.black ? k.x + 1 : k.x + 3, w = k.black ? k.w - 2 : k.w - 6;
    cx.globalAlpha = n.done && n.res !== 'auto' ? (n.res === 'miss' ? 0.28 : 0.35) : 1;
    if(k.black){ rrect(cx, x, y0, w, y1 - y0, 6); cx.fillStyle = '#121216'; cx.fill(); cx.lineWidth = 3; cx.strokeStyle = col; cx.stroke(); }
    else { rrect(cx, x, y0, w, y1 - y0, 7); cx.fillStyle = col; cx.fill(); }
    if(tgSet.has(n)){ cx.lineWidth = 3; cx.strokeStyle = '#fff'; rrect(cx, x - 2, y0 - 2, w + 4, y1 - y0 + 4, 8); cx.stroke(); }
    const h = y1 - y0;
    if(h >= fontPx + 4 && w > fontPx * 0.8){
      cx.fillStyle = k.black ? col : (letter(n.m) === 'E' ? '#2b2300' : '#fff');
      cx.font = `800 ${fontPx}px system-ui,sans-serif`;
      const lab = label(n.m);
      if(n.gn > 1 && h >= fontPx * 2.3){ cx.fillText(lab, x + w / 2, (y0 + y1) / 2 - fontPx * 0.45); cx.font = `700 ${fontPx * 0.68}px system-ui,sans-serif`; cx.fillText(n.gi + '/' + n.gn, x + w / 2, (y0 + y1) / 2 + fontPx * 0.6); }
      else if(w > cx.measureText(lab).width + 2) cx.fillText(lab, x + w / 2, (y0 + y1) / 2);
    }
    cx.globalAlpha = 1;
  }
  const gr = cx.createLinearGradient(0, topY - 10, 0, topY + 22); gr.addColorStop(0, '#0d0f13'); gr.addColorStop(1, 'rgba(13,15,19,0)');
  cx.fillStyle = gr; cx.fillRect(0, 0, CW, topY + 22);
  cx.fillStyle = G.waiting ? '#ffcf48' : '#7b1a20'; cx.fillRect(0, hitY - 4, CW, 4);
  const state = m => {
    const f = G.flash.get(m);
    if(f){ const life = f.dur ? f.dur * 1000 : 260; if(now - f.t < life) return f.auto ? 'play' : f.ok === false ? 'bad' : f.ok ? 'ok' : 'press'; }
    return null;
  };
  GK.paint(cx, now, {state, targets: new Set(tg.map(n => n.k)), heard: G.input === 'mic' && Mic.on && Mic.heard !== null ? dispKey(Mic.heard) : null, oct: S.oct});
  G.fx = G.fx.filter(f => now - f.t0 < 500);
  for(const f of G.fx){
    const k = GK.key(f.m); if(!k) continue;
    const p = (now - f.t0) / 500, x = k.x + k.w / 2;
    cx.globalAlpha = 1 - p;
    if(f.kind === 'miss'){ cx.fillStyle = '#ff5a5a'; cx.font = '800 15px system-ui,sans-serif'; cx.fillText('miss', x, hitY - 14 - p * 24); }
    else {
      cx.strokeStyle = f.kind === 'perfect' ? '#ffcf48' : '#3ad07a'; cx.lineWidth = 4 * (1 - p) + 1;
      cx.beginPath(); cx.arc(x, hitY - 2, 10 + p * kw * 0.9, Math.PI, 2 * Math.PI); cx.stroke();
      if(G.mode === 'play'){ cx.fillStyle = cx.strokeStyle; cx.font = '800 15px system-ui,sans-serif'; cx.fillText(f.kind === 'perfect' ? 'Perfect' : 'Good', x, hitY - 18 - p * 26); }
    }
    cx.globalAlpha = 1;
  }
}

let hudCache = {};
function setText(id, v){ if(hudCache[id] !== v){ hudCache[id] = v; $(id).textContent = v; } }
function hud(now){
  const prog = Math.max(0, Math.min(1, G.t / G.bend));
  $('pProg').style.transform = `scaleX(${prog})`;
  setText('pScore', String(G.score));
  setText('pAcc', G.mode === 'watch' ? 'watching' : G.mode === 'wait' ? `${G.hits}/${G.notes.length} notes` : `${G.streak} streak`);
  let n = null;
  if(G.mode === 'wait') n = targets()[0];
  else { for(let i = G.idx; i < G.notes.length; i++) if(!G.notes[i].done){ n = G.notes[i]; break; } }
  const pill = $('pNow');
  if(n && G.mode !== 'watch'){
    pill.classList.remove('hidden');
    const kEl = $('pNowK'), lab = label(n.m);
    if(kEl.dataset.m !== String(n.m) || kEl.dataset.sol !== String(S.sol)){ kEl.dataset.m = n.m; kEl.dataset.sol = S.sol; kEl.textContent = lab; kEl.style.color = colorOf(n.m); kEl.classList.toggle('blk', isBlack(n.m)); kEl.style.fontSize = lab.length > 2 ? '15px' : ''; }
    setText('pNowX', n.gn > 1 ? `${lab} ×${n.gn}` : lab);
    setText('pNowS', n.gn > 1 ? `press ${n.gi} of ${n.gn}` : 'press once');
  } else pill.classList.add('hidden');
  $('pYou').classList.toggle('low', pill.classList.contains('hidden'));
  if(G.input === 'mic' && Mic.on){
    $('pLvl').style.transform = `scaleX(${Math.min(1, Mic.rms / Math.max(0.02, Mic.gate * 6))})`;
    setText('pHeardN', Mic.heard !== null ? label(Mic.heard) : '-');
  }
  const m = $('pMsg');
  let txt = '';
  if(!G.ended){
    if(now < G.msgT) txt = `${esc(G.msg)}${G.msgSub ? `<small>${esc(G.msgSub)}</small>` : ''}`;
    else if(!G.playing) txt = 'Paused<small>Tap play to continue</small>';
    else if(G.t < -0.2 && G.mode !== 'watch') txt = 'Get ready…';
  }
  if(hudCache.msg !== txt){ hudCache.msg = txt; m.innerHTML = txt; }
}
function frame(ts){
  if(!G.active){ looping = false; return; }
  const dt = G.lastTs ? Math.min(0.1, (ts - G.lastTs) / 1000) : 0;
  G.lastTs = ts;
  if(G.playing && !G.ended){ G.rt += dt; step(dt); }
  draw(ts);
  hud(ts);
  requestAnimationFrame(frame);
}
window.addEventListener('resize', () => { if(G.active) resize(); });

$('pBack').onclick = leaveGame;
$('pPause').onclick = () => {
  if(G.ended) return;
  G.playing = !G.playing; G.lastTs = 0; setPauseIcon();
  if(G.playing && G.input === 'mic' && !Mic.on) startInput();
};
const again = (o = {}) => startGame(G.src.song, G.src.notes, Object.assign({}, G.src.opt, o));
$('pRestart').onclick = () => again();
$('eAgain').onclick = () => again();
$('eSlower').onclick = () => { const sp = Math.max(0.5, +((G.src.opt.speed || 1) - 0.25).toFixed(2)); if(!G.song.tmp){ S.speed = sp; saveS(); } again({speed: sp}); };
$('eSongs').onclick = leaveGame;
$('eMine').onclick = replayMine;
document.addEventListener('visibilitychange', () => { if(document.hidden && G.active && G.playing && !G.ended){ G.playing = false; setPauseIcon(); } });

// ------------------------------------------------------------ Training: listen, learn slowly, play in time, part by part
const TR = {on: false};
const TSTEPS = [
  {name: 'Listen', mode: 'watch', speed: 0.75},
  {name: 'Learn', mode: 'wait', speed: 0.6},
  {name: 'Play', mode: 'play', speed: 0.8},
];
let TRAINP = {};
try { TRAINP = JSON.parse(localStorage.getItem('pr-train') || '{}'); } catch(e) {}
const trainSave = () => { if(TR.song.tmp) return; TRAINP[TR.song.id] = {si: TR.whole ? TR.secs.length : TR.si, parts: TR.parts}; try { localStorage.setItem('pr-train', JSON.stringify(TRAINP)); } catch(e) {} };
function makeSections(ns){
  const N = ns.length;
  if(N <= 12) return [[0, N]];
  const gaps = [];
  for(let i = 1; i < N; i++){ const g = ns[i].t - ns[i - 1].t; if(g > 0.03) gaps.push(g); }
  gaps.sort((a, b) => a - b);
  const med = gaps[gaps.length >> 1] || 0.4, out = [];
  let s = 0;
  for(let i = 1; i < N; i++){
    const len = i - s, g = ns[i].t - ns[i - 1].t;
    if(g > 0.03 && ((len >= 6 && g > 1.6 * med) || len >= 12)){ out.push([s, i]); s = i; }
  }
  out.push([s, N]);
  if(out.length > 1 && out[out.length - 1][1] - out[out.length - 1][0] < 4){ const last = out.pop(); out[out.length - 1][1] = last[1]; }
  return out;
}
function trainStart(song, notes, backing){
  const ns = notes.map(n => ({t: n.t, d: n.d, m: n.m})).sort((a, b) => a.t - b.t || b.m - a.m);
  Object.assign(TR, {on: true, song, notes: ns, backing: backing || []});
  trainSetup();
}
// the whole song as one piece, unless "Cut it into short parts" is on
function trainSetup(){
  const parts = TR.parts = !!S.trParts;
  const secs = parts ? makeSections(TR.notes) : [[0, TR.notes.length]];
  let saved = TRAINP[TR.song.id];
  if(saved && !!saved.parts !== parts) saved = null;
  const si = saved ? Math.min(saved.si, secs.length) : 0;
  Object.assign(TR, {secs, si: Math.min(si, secs.length - 1), step: 0, whole: si >= secs.length, kind: 'start'});
  showTrain('start');
}
function trainRun(){
  $('trainCard').classList.add('hidden');
  if(TR.whole){
    startGame(TR.song, TR.notes, {mode: 'play', speed: S.speed, backing: TR.backing, train: true, label: 'Training · whole song'});
    return;
  }
  const [a, b] = TR.secs[TR.si], part = TR.notes.slice(a, b);
  let t0 = part[0].t, t1 = 0; for(const n of part) t1 = Math.max(t1, n.t + n.d);
  const bk = TR.backing.filter(n => n.t >= t0 - 0.02 && n.t < t1);
  const st = TSTEPS[TR.step];
  startGame(TR.song, part, {mode: st.mode, speed: st.speed, backing: bk, train: true,
    label: TR.secs.length > 1 ? `Part ${TR.si + 1} of ${TR.secs.length} · ${st.name}` : `Training · ${st.name}`, watchMsg: 'Listen first'});
}
function trainAdvance(){
  if(TR.whole) return;
  if(TR.step < 2) TR.step++;
  else { TR.step = 0; TR.si++; if(TR.si >= TR.secs.length){ TR.whole = true; TR.si = TR.secs.length - 1; } }
}
function trainAfter(acc, stars){
  const passed = G.mode === 'watch' || acc >= 0.75;
  TR.acc = acc; TR.stars = stars;
  if(passed){
    if(TR.whole){ showTrain('done'); return; }
    const last = TR.secs.length === 1 && TR.step === 2;
    trainAdvance(); trainSave();
    showTrain(last ? 'done' : G.mode === 'watch' ? 'listened' : 'pass');
  } else showTrain('fail');
}
function showTrain(kind){
  TR.kind = kind;
  const n = TR.secs.length, pct = Math.round((TR.acc || 0) * 100);
  $('tTitle').textContent = TR.song.title;
  $('tSteps').innerHTML = TSTEPS.map((s, i) => `<span class="stp ${TR.whole || i < TR.step ? 'done' : i === TR.step ? 'cur' : ''}">${i + 1}. ${s.name}</span>`).join('') +
    (n > 1 ? `<span class="stp ${TR.whole ? 'cur' : ''}">Whole song</span>` : '');
  $('tDots').innerHTML = n > 1 ? TR.secs.map((_, i) => `<i class="${TR.whole || i < TR.si ? 'done' : i === TR.si ? 'cur' : ''}"></i>`).join('') + `<small>part ${Math.min(TR.si + 1, n)} of ${n}</small>` : '';
  const next = TR.whole ? 'All parts learned! Now play the whole song in time.'
    : TR.step === 0 ? `Next is part ${TR.si + 1}: listen to it first.`
    : TR.step === 1 ? 'Now learn it slowly. The music waits until you press the right key.'
    : 'Now play it in time with the music.';
  let msg = '', go = 'Start', head = '';
  if(kind === 'start'){
    msg = (n === 1 ? 'Learn the whole song in 3 steps: 1. listen, 2. learn it slowly (the music waits for you), 3. play it in time.'
      : `The song is cut into ${n} short parts. For each part: 1. listen, 2. learn it slowly, 3. play it in time.`) +
      ' You need 75% right to go on.' +
      (TR.whole ? (n === 1 ? ' You already learned this song.' : ' You already learned every part.') : TR.si > 0 ? ` You stopped at part ${TR.si + 1} last time.` : '');
    go = TR.whole ? 'Play the whole song' : TR.si > 0 ? `Go on: part ${TR.si + 1}` : 'Start';
  } else if(kind === 'listened'){ head = 'Good listening.'; msg = next; go = `Next: ${TR.whole ? 'Whole song' : TSTEPS[TR.step].name}`; }
  else if(kind === 'pass'){ head = `Passed! ${pct}% right.`; msg = (TR.step === 0 && !TR.whole ? `Part ${TR.si} learned. ` : '') + next; go = `Next: ${TR.whole ? 'Whole song' : TSTEPS[TR.step].name}`; }
  else if(kind === 'fail'){ head = `${pct}% right.`; msg = 'You need 75% to go on. Try it again; it is slow and the music helps you.'; go = 'Try again'; }
  else if(kind === 'done'){ head = `You learned the whole song! ${'★'.repeat(TR.stars)}${'☆'.repeat(3 - TR.stars)}`; msg = `${pct}% right. Play it again to get 3 stars, or try a faster speed.`; go = 'Play it again'; }
  $('tHead').textContent = head; $('tHead').classList.toggle('hidden', !head);
  $('tMsg').textContent = msg;
  $('tGo').textContent = go;
  $('tSkip').textContent = kind === 'start' && (TR.si > 0 || TR.whole) ? (n > 1 ? 'From part 1' : 'Start over') : 'Skip';
  $('tPartsRow').classList.toggle('hidden', kind !== 'start');
  $('tParts').checked = TR.parts;
  $('tSkip').classList.toggle('hidden', kind === 'done' || (TR.whole && kind !== 'start'));
  $('trainCard').classList.remove('hidden');
}
$('tGo').onclick = () => trainRun();
$('tParts').onchange = e => { S.trParts = e.target.checked; saveS(); trainSetup(); };
$('tSkip').onclick = () => {
  if(TR.kind === 'start' && (TR.si > 0 || TR.whole)){ TR.si = 0; TR.step = 0; TR.whole = false; trainSave(); showTrain('start'); return; }
  trainAdvance(); trainSave(); trainRun();
};
$('tExit').onclick = () => { $('trainCard').classList.add('hidden'); if(G.active) leaveGame(); TR.on = false; };
