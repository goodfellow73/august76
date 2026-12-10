'use strict';
// Piano Rain: the Piano tab (play and record your own songs) and the Sounds tab.

function estimateBpm(notes){
  const on = [];
  for(const n of notes) if(!on.length || n.t - on[on.length - 1] > 0.08) on.push(n.t);
  const iois = [];
  for(let i = 1; i < on.length; i++){ const g = on[i] - on[i - 1]; if(g > 0.12 && g < 2) iois.push(g); }
  if(iois.length < 3) return 100;
  iois.sort((a, b) => a - b);
  let bpm = 60 / iois[iois.length >> 1];
  while(bpm < 70) bpm *= 2;
  while(bpm > 150) bpm /= 2;
  return Math.round(bpm);
}
function fillInstSelect(sel, val){
  if(!sel.options.length || sel.dataset.mine !== String(!!Sound.my)){
    sel.innerHTML = INSTS.map(i => `<option value="${i.id}">${esc(i.name)}${i.id === 'mine' && !Sound.my ? ' (record it in Sounds)' : ''}</option>`).join('');
    sel.dataset.mine = String(!!Sound.my);
  }
  sel.value = val;
}

// ------------------------------------------------------------ Piano tab: all 61 keys (C2 to C7) like the Yamaha PSR-E363
const PK_LO = 36, PK_HI = 96, PK_WHITES = whitesIn(PK_LO, PK_HI);
// white key width for each size; the keyboard scrolls sideways
const pkWidth = (z, W) => z === 'all' ? W / PK_WHITES : z === 'small' ? Math.max(28, Math.min(40, W / 18))
  : z === 'med' ? Math.max(38, Math.min(52, W / 12)) : Math.max(50, Math.min(72, W / 8));
const Studio = {
  cv: $('pkCv'), cx: $('pkCv').getContext('2d'), keys: null, held: new Map(), trail: [], flash: new Map(),
  rec: null, take: [], takeBpm: 0, play: null, visible: false, listening: false, w: 0, h: 0, dpr: 1, lastTouch: 0, delArm: 0,
  scroll: 0, maxScroll: 0, total: 0, kw: 0, kh: 0, aim: null, drag: null, map: $('pkMap'), mw: 0,
  init(){
    this.keys = new Keys(this.cv, {onDown: m => this.down(m), onUp: m => this.up(m)});
    $('pkInst').onchange = e => { S.inst = e.target.value; saveS(); };
    $('pkDown').onclick = () => this.scrollTo(this.scroll - 7 * this.kw, true);
    $('pkUp').onclick = () => this.scrollTo(this.scroll + 7 * this.kw, true);
    $('pkZoom').onclick = e => { const v = e.target.closest('button')?.dataset.v; if(v){ S.pkz = v; saveS(); setSeg('pkZoom', v); this.layout(); } };
    // drag above the keys, or on the little keyboard, to move along the 61 keys
    this.cv.addEventListener('pointerdown', e => {
      const r = this.cv.getBoundingClientRect(), y = e.clientY - r.top;
      if(!this.keys.box || y >= this.keys.box.y) return;
      this.drag = {id: e.pointerId, x: e.clientX, s: this.scroll}; this.aim = null;
      try { this.cv.setPointerCapture(e.pointerId); } catch(err) {}
    });
    this.cv.addEventListener('pointermove', e => { if(this.drag && this.drag.id === e.pointerId) this.scrollTo(this.drag.s - (e.clientX - this.drag.x)); });
    const endDrag = e => { if(this.drag && this.drag.id === e.pointerId){ this.drag = null; saveS(); } };
    this.cv.addEventListener('pointerup', endDrag); this.cv.addEventListener('pointercancel', endDrag);
    const mapTo = e => { const r = this.map.getBoundingClientRect(); this.scrollTo((e.clientX - r.left) / r.width * this.total - this.w / 2); };
    this.map.addEventListener('pointerdown', e => { e.preventDefault(); this.aim = null; this.mdrag = e.pointerId; try { this.map.setPointerCapture(e.pointerId); } catch(err) {} mapTo(e); });
    this.map.addEventListener('pointermove', e => { if(this.mdrag === e.pointerId) mapTo(e); });
    const endMap = e => { if(this.mdrag === e.pointerId){ this.mdrag = null; saveS(); } };
    this.map.addEventListener('pointerup', endMap); this.map.addEventListener('pointercancel', endMap);
    $('pkMetro').onclick = () => { S.metro = !S.metro; saveS(); if(S.metro) Metro.start(); else Metro.stop(); this.ui(); };
    $('pkSlower').onclick = () => { S.metBpm = Math.max(50, S.metBpm - 5); saveS(); this.ui(); };
    $('pkFaster').onclick = () => { S.metBpm = Math.min(200, S.metBpm + 5); saveS(); this.ui(); };
    $('pkListen').onclick = () => this.setListen(!this.listening);
    $('pkRec').onclick = () => this.rec ? this.stopRec() : this.startRec();
    $('pkPlay').onclick = () => this.play ? this.stopPlay() : this.startPlay();
    $('pkClear').onclick = () => {
      if(!this.take.length) return;
      if(Date.now() - this.delArm > 3000){ this.delArm = Date.now(); $('pkClear').textContent = 'Sure?'; setTimeout(() => this.ui(), 3000); return; }
      this.stopPlay(); this.take = []; this.delArm = 0; this.ui(); toast('Recording cleared');
    };
    $('pkSave').onclick = () => this.openSave();
    $('svCancel').onclick = () => $('saveDlg').classList.add('hidden');
    $('saveDlg').onclick = e => { if(e.target.id === 'saveDlg') $('saveDlg').classList.add('hidden'); };
    $('svOk').onclick = () => this.save();
    window.addEventListener('resize', () => { if(this.visible) this.layout(); });
  },
  show(){
    this.visible = true;
    fillInstSelect($('pkInst'), S.inst);
    setSeg('pkZoom', S.pkz);
    this.layout(); this.ui();
    if(S.metro) Metro.start();
    requestAnimationFrame(t => this.frame(t));
  },
  hide(){
    this.visible = false;
    if(this.rec) this.stopRec();
    this.stopPlay(); Metro.stop(); this.setListen(false);
    this.keys.releaseAll(); for(const h of this.held.values()) h.stop(); this.held.clear();
  },
  layout(){
    const d = this.dpr = Math.min(2.5, devicePixelRatio || 1);
    const W = this.w = this.cv.clientWidth, H = this.h = this.cv.clientHeight;
    if(!W || !H) return;
    this.cv.width = Math.round(W * d); this.cv.height = Math.round(H * d);
    this.kw = Math.max(W / PK_WHITES, pkWidth(S.pkz, W));
    this.total = this.kw * PK_WHITES; this.maxScroll = Math.max(0, this.total - W);
    this.kh = Math.max(110, Math.min(H * 0.62, 320, H - 30));
    this.aim = null;
    this.scroll = this.centerX(S.pmid) - W / 2;
    this.place();
    const md = this.mapDpr = d, mw = this.mw = this.map.clientWidth, mh = this.map.clientHeight;
    if(mw){ this.map.width = Math.round(mw * md); this.map.height = Math.round(mh * md); }
  },
  centerX(m){ m = Math.max(PK_LO, Math.min(PK_HI, Math.round(m))); return (whitesIn(PK_LO, m) - (isBlack(m) ? 0 : 0.5)) * this.kw; },
  place(){
    this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll));
    this.keys.layout(PK_LO, PK_HI, -this.scroll, this.h - this.kh, this.total, this.kh);
    // remember the key in the middle, so the keyboard opens in the same place next time
    const k = this.maxScroll > 0 && this.keys.hit(this.w / 2, this.h - 4);
    if(k) S.pmid = k.m;
  },
  scrollTo(x, smooth){
    if(smooth){ this.aim = Math.max(0, Math.min(this.maxScroll, x)); return; }
    this.scroll = x; this.place();
  },
  // bring a key into view when it plays somewhere you cannot see
  reveal(m){
    const k = this.keys.key(m); if(!k || this.drag || this.mdrag != null) return;
    if(k.x < 0 || k.x + k.w > this.w) this.scrollTo(this.centerX(m) - this.w / 2, true);
  },
  drawMap(now){
    const c = this.map.getContext('2d'), W = this.mw, H = this.map.clientHeight, d = this.mapDpr || 1;
    if(!W) return;
    c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, H);
    const kw = W / PK_WHITES, kh = H - 12;
    c.fillStyle = '#0d0f13'; c.fillRect(0, 0, W, H);
    let i = 0;
    for(let m = PK_LO; m <= PK_HI; m++){
      if(isBlack(m)) continue;
      const lit = this.held.has(m) || (this.flash.get(m) || 0) > now;
      c.fillStyle = lit ? colorOf(m) : '#e9e6dc'; c.fillRect(i * kw + 0.5, 0, kw - 1, kh);
      if(pc(m) === 0){
        const t = 'C' + (m / 12 - 1);
        c.fillStyle = '#9aa1ad'; c.font = '700 10px system-ui,sans-serif'; c.textAlign = 'left'; c.textBaseline = 'bottom';
        c.fillText(t, Math.min(i * kw + 1, W - c.measureText(t).width - 1), H);
      }
      i++;
    }
    for(let m = PK_LO; m <= PK_HI; m++){
      if(!isBlack(m)) continue;
      const x = whitesIn(PK_LO, m) * kw, lit = this.held.has(m) || (this.flash.get(m) || 0) > now;
      c.fillStyle = lit ? colorOf(m) : '#15161a'; c.fillRect(x - kw * 0.32, 0, kw * 0.64, kh * 0.6);
    }
    const x0 = this.scroll / this.total * W, x1 = Math.min(this.total, this.scroll + this.w) / this.total * W;
    c.fillStyle = 'rgba(13,15,19,0.55)'; c.fillRect(0, 0, x0, kh); c.fillRect(x1, 0, W - x1, kh);
    c.strokeStyle = '#ffcf48'; c.lineWidth = 2.5; rrect(c, x0 + 1, 1, Math.max(6, x1 - x0 - 2), kh - 2, 4); c.stroke();
  },
  ui(){
    const r = !!this.rec, p = !!this.play, n = this.take.length;
    $('pkRec').classList.toggle('recording', r);
    $('pkRec').querySelector('span').textContent = r ? 'Stop' : 'Record';
    $('pkPlay').querySelector('span').textContent = p ? 'Stop' : 'Play';
    $('pkPlay').disabled = !n || r; $('pkSave').disabled = !n || r; $('pkClear').disabled = !n || r;
    $('pkClear').textContent = 'Clear';
    $('pkMetro').textContent = S.metro ? `Beat ${S.metBpm}` : 'Beat off';
    $('pkMetro').classList.toggle('on', S.metro);
    $('pkListen').classList.toggle('on', this.listening);
    $('pkListen').textContent = this.listening ? 'Hearing my keyboard' : 'Hear my keyboard';
    const dur = n ? this.take[n - 1].t + this.take[n - 1].d - this.take[0].t : 0;
    $('pkStat').textContent = r ? 'Recording… play your song, then press Stop.'
      : p ? 'Playing your song.'
      : n ? `Recorded ${n} notes (${fmtTime(dur)}). Play it, save it, or record again.`
      : 'Tap the keys to play. Slide the little keyboard above to see all 61 keys.';
  },
  down(m){
    Sound.ac();
    const o = this.held.get(m); if(o) o.stop();
    this.held.set(m, Sound.noteOn(m, {inst: S.inst}));
    const now = performance.now();
    this.lastTouch = now;
    this.trail.push({m, t0: now, t1: null});
    if(this.rec && this.rec.t0 <= now) this.rec.open.set(m, {t: (now - this.rec.t0) / 1000, m, d: 0.2});
  },
  up(m){
    const h = this.held.get(m); if(h){ h.stop(); this.held.delete(m); }
    const now = performance.now();
    this.lastTouch = now;
    for(let i = this.trail.length - 1; i >= 0; i--){ const t = this.trail[i]; if(t.m === m && t.t1 === null){ t.t1 = now; break; } }
    if(this.rec && this.rec.open.has(m)){
      const n = this.rec.open.get(m); this.rec.open.delete(m);
      n.d = Math.max(0.08, (now - this.rec.t0) / 1000 - n.t);
      this.rec.notes.push(n);
    }
  },
  // a note heard from the real keyboard (microphone or USB cable)
  heard(m){
    const now = performance.now();
    if(m > 96 || m < 24 || this.held.size || now - this.lastTouch < 600) return;
    this.trail.push({m, t0: now, t1: now + 300});
    this.flash.set(m, now + 300);
    this.reveal(m);
    if(this.rec && this.rec.t0 <= now){
      const t = (now - this.rec.t0) / 1000, prev = this.rec.lastHeard;
      if(prev && prev.t + prev.d > t) prev.d = Math.max(0.1, t - prev.t);
      const n = {t, m, d: 0.45};
      this.rec.notes.push(n); this.rec.lastHeard = n;
    }
  },
  async setListen(on){
    const fn = this.heardFn || (this.heardFn = m => this.heard(m));
    if(on){
      try { await Mic.start(); Mic.listeners.add(fn); this.listening = true; toast('Play your keyboard: the app hears it and can record it', 2600); }
      catch(e) { toast('The microphone is blocked. Allow it for this site in the browser settings.', 3500); this.listening = false; }
      try { await Midi.start(); Midi.listeners.add(fn); } catch(e) {}
    } else {
      Mic.listeners.delete(fn); Midi.listeners.delete(fn);
      if(Mic.on && !Mic.listeners.size) Mic.stop();
      this.listening = false;
    }
    this.ui();
  },
  startRec(){
    this.stopPlay();
    Sound.ac();
    const now = performance.now();
    this.rec = {t0: now + (S.metro ? 50 : 0), notes: [], open: new Map(), metro: S.metro ? S.metBpm : 0};
    if(S.metro) Metro.start();
    this.ui();
  },
  stopRec(){
    const r = this.rec; if(!r) return;
    const now = performance.now();
    for(const n of r.open.values()){ n.d = Math.max(0.08, (now - r.t0) / 1000 - n.t); r.notes.push(n); }
    this.rec = null;
    r.notes.sort((a, b) => a.t - b.t);
    if(r.notes.length){ this.take = r.notes; this.takeBpm = r.metro; }
    else toast('Nothing was recorded. Press Record, then play some keys.');
    this.ui();
  },
  startPlay(){
    if(!this.take.length) return;
    const a = Sound.ac(); if(!a) return;
    const off = this.take[0].t;
    this.play = {notes: this.take.map(n => ({t: n.t - off, d: n.d, m: n.m})), i: 0, vi: 0, start: performance.now() + 100, acStart: a.currentTime + 0.1};
    this.ui();
  },
  stopPlay(){ if(this.play){ this.play = null; this.flash.clear(); if(this.visible) this.ui(); } },
  openSave(){
    if(!this.take.length) return toast('Record something first');
    const made = USER.filter(u => u.kind === 'made').length;
    $('svName').value = 'My song ' + (made + 1);
    const n = this.take.length, dur = this.take[n - 1].t + this.take[n - 1].d - this.take[0].t;
    $('svInfo').textContent = `${n} notes · ${fmtTime(dur)} · ${instName(S.inst)}`;
    $('svBk').checked = true;
    $('saveDlg').classList.remove('hidden');
    setTimeout(() => $('svName').select(), 50);
  },
  async save(){
    const name = $('svName').value.trim() || 'My song', withBk = $('svBk').checked;
    const notes = this.take;
    const bpm = this.takeBpm || estimateBpm(notes), spb = 60 / bpm;
    const origin = this.takeBpm ? Math.floor(notes[0].t / (4 * spb) + 1e-6) * 4 * spb : notes[0].t;
    const mel = notes.map(n => ({t: n.t - origin, d: n.d, m: n.m, v: 100}));
    const tracks = [{name: 'Melody', ch: 0, prog: instProg(S.inst), notes: mel}];
    if(withBk){
      const bk = autoBacking(mel, bpm, {origin: 0, bar: 4});
      const lead = Math.min(0, ...bk.slice(0, 8).map(n => n.t));
      if(lead < 0) for(const n of mel) n.t -= lead;
      tracks.push({name: 'Bass', ch: 2, prog: 33, notes: bk.filter(n => n.inst === 'bass').map(n => ({t: n.t - lead, d: n.d, m: n.m, v: Math.round(n.v * 127)}))});
      tracks.push({name: 'Drums', ch: 9, prog: 0, notes: bk.filter(n => n.inst === 'drums').map(n => ({t: n.t - lead, d: 0.1, m: n.m, v: Math.round(Math.min(1, n.v) * 127)}))});
    }
    try {
      await saveSong(name, writeMidi(tracks, bpm), {kind: 'made', sel: [0], bk: withBk, inst: S.inst});
      $('saveDlg').classList.add('hidden');
      toast(`Saved “${name}” to My songs. Find it in Songs.`, 3000);
    } catch(e) { toast('Could not save the song'); }
  },
  frame(now){
    if(!this.visible) return;
    if(this.cv.clientWidth !== this.w || this.cv.clientHeight !== this.h || this.map.clientWidth !== this.mw) this.layout();
    if(this.aim !== null){
      const dx = this.aim - this.scroll;
      if(Math.abs(dx) < 1){ this.scroll = this.aim; this.aim = null; saveS(); } else this.scroll += dx * 0.25;
      this.place();
    }
    const c = this.cx, W = this.w, H = this.h, kb = this.keys.box;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#0d0f13'; c.fillRect(0, 0, W, H);
    if(!kb){ requestAnimationFrame(t => this.frame(t)); return; }
    // playback of the recording
    const P = this.play;
    if(P){
      const a = Sound.ctx, el = (now - P.start) / 1000;
      while(P.i < P.notes.length && P.notes[P.i].t <= el + 0.2){ const n = P.notes[P.i++]; Sound.play(n.m, n.d, {inst: S.inst, when: P.acStart + n.t}); }
      while(P.vi < P.notes.length && P.notes[P.vi].t <= el){ const n = P.notes[P.vi++]; this.trail.push({m: n.m, t0: now, t1: now + n.d * 1000}); this.flash.set(n.m, now + n.d * 1000); this.reveal(n.m); }
      const last = P.notes[P.notes.length - 1];
      if(P.vi >= P.notes.length && el > last.t + last.d + 0.3) this.stopPlay();
      if(a && a.state !== 'running') a.resume().catch(() => {});
    }
    // notes float up from the keys you play
    const top = kb.y, SP = 0.12;
    c.strokeStyle = '#1b1e26'; c.lineWidth = 1;
    for(const k of this.keys.keys) if(!k.black && pc(k.m) === 0){ c.beginPath(); c.moveTo(k.x + .5, 0); c.lineTo(k.x + .5, top); c.stroke(); }
    this.trail = this.trail.filter(t => t.t1 === null || top - Math.max(0, now - t.t1) * SP > -10);
    for(const t of this.trail){
      const k = this.keys.key(t.m); if(!k) continue;
      const yb = top - (t.t1 === null || t.t1 > now ? 0 : (now - t.t1) * SP);
      const yt = Math.max(0, top - Math.max(0, now - t.t0) * SP);
      if(yb - yt < 2) continue;
      const col = colorOf(t.m), x = k.black ? k.x + 1 : k.x + 3, w = k.black ? k.w - 2 : k.w - 6;
      c.globalAlpha = Math.max(0.15, Math.min(1, yb / (top * 0.5)));
      rrect(c, x, yt, w, yb - yt, 6);
      if(k.black){ c.fillStyle = '#121216'; c.fill(); c.lineWidth = 3; c.strokeStyle = col; c.stroke(); }
      else { c.fillStyle = col; c.fill(); }
      c.globalAlpha = 1;
    }
    c.fillStyle = this.rec ? '#ff5a5a' : '#7b1a20'; c.fillRect(0, top - 3, W, 3);
    if(this.rec){
      c.fillStyle = `rgba(255,90,90,${0.6 + 0.4 * Math.sin(now / 200)})`;
      c.beginPath(); c.arc(18, 18, 7, 0, 7); c.fill();
      c.fillStyle = '#ff9a9a'; c.font = '800 14px system-ui,sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText('REC ' + fmtTime(Math.max(0, (now - this.rec.t0) / 1000)), 32, 18);
    }
    const state = m => { const f = this.flash.get(m); return f && f > now ? 'play' : null; };
    this.keys.paint(c, now, {state, heard: this.listening && Mic.on ? Mic.heard : null});
    if(this.scroll > 2 || this.scroll < this.maxScroll - 2){
      // arrows at the edges: more keys this way
      c.fillStyle = 'rgba(255,207,72,0.8)'; c.font = '800 22px system-ui,sans-serif'; c.textBaseline = 'middle';
      if(this.scroll > 2){ c.textAlign = 'left'; c.fillText('‹', 6, kb.y - 18); }
      if(this.scroll < this.maxScroll - 2){ c.textAlign = 'right'; c.fillText('›', W - 6, kb.y - 18); }
    }
    this.drawMap(now);
    requestAnimationFrame(t => this.frame(t));
  },
};

// ------------------------------------------------------------ Sounds tab
const INST_ICON = {
  piano: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v8M12 5v8M16 5v8" stroke-width="2.6"/>',
  guitar: '<circle cx="9" cy="15" r="5"/><path d="M12.5 11.5L20 4M17.5 3.5l3 3M8 14l2 2"/>',
  voice: '<circle cx="12" cy="12" r="8.5"/><ellipse cx="12" cy="15" rx="2.6" ry="2.4"/><path d="M8.5 9.5h1M14.5 9.5h1"/>',
  strings: '<path d="M7 20c-2-2-2-5 0-7l2-2c1-1 1-3 0-4 2-2 5-2 6 0s1 4-1 5l-1 1c-2 2-2 4 0 5"/><path d="M4 21L20 3"/>',
  organ: '<path d="M5 20V11M9 20V7M13 20V5M17 20V8M3 20h18"/>',
  musicbox: '<rect x="4" y="10" width="16" height="10" rx="2"/><path d="M12 3v4M9.5 5h5M8 14h8"/>',
  chip: '<path d="M3 16h4V8h5v8h5V8h4"/>',
  bass: '<path d="M3 12c2.2-7 4.4-7 6.6 0s4.4 7 6.6 0c1.2-3.5 2.4-5 3.8-5"/>',
  synth: '<circle cx="7" cy="9" r="3"/><circle cx="17" cy="15" r="3"/><path d="M7 12v8M7 4v2M17 4v8M17 18v2"/>',
  mine: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
};
const Sounds = {
  keys: null, cv: $('tryCv'), visible: false, w: 0, dpr: 1, held: new Map(), busy: false,
  init(){
    this.keys = new Keys(this.cv, {
      onDown: m => { const o = this.held.get(m); if(o) o.stop(); this.held.set(m, Sound.noteOn(m, {inst: S.inst})); },
      onUp: m => { const h = this.held.get(m); if(h){ h.stop(); this.held.delete(m); } },
    });
    $('instGrid').onclick = e => {
      const b = e.target.closest('.inst'); if(!b) return;
      const id = b.dataset.i;
      if(id === 'mine' && !Sound.my){ toast('Record your sound first, below'); $('mineBox').scrollIntoView({behavior: 'smooth'}); return; }
      S.inst = id; saveS(); this.render(); Sound.demo(id);
    };
    $('recMine').onclick = () => this.recordMine();
    $('playMine').onclick = () => { if(Sound.my) Sound.demo('mine'); };
    $('delMine').onclick = async () => {
      Sound.setMine(null); try { await DB.kvDel('mySound'); } catch(e) {}
      if(S.inst === 'mine'){ S.inst = 'piano'; saveS(); }
      this.render(); toast('Your sound was deleted');
    };
    $('synShape').onclick = e => { const v = e.target.closest('button')?.dataset.v; if(v){ S.syn.shape = v; saveS(); this.syncSyn(); this.trySyn(); } };
    for(const k of ['bright', 'atk', 'len', 'wob', 'echo']){
      const el = $('syn_' + k);
      el.oninput = () => { S.syn[k] = +el.value; saveS(); };
      el.onchange = () => this.trySyn();
    }
    window.addEventListener('resize', () => { if(this.visible) this.layout(); });
  },
  show(){ this.visible = true; this.render(); this.syncSyn(); this.layout(); requestAnimationFrame(t => this.frame(t)); },
  hide(){ this.visible = false; this.keys.releaseAll(); for(const h of this.held.values()) h.stop(); this.held.clear(); },
  render(){
    $('instGrid').innerHTML = INSTS.map(i => `<button class="inst${S.inst === i.id ? ' on' : ''}" data-i="${i.id}" aria-pressed="${S.inst === i.id}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${INST_ICON[i.id]}</svg><span><b>${esc(i.name)}</b><small>${esc(i.id === 'mine' && !Sound.my ? 'Record it below' : i.about)}</small></span></button>`).join('');
    const has = !!Sound.my;
    $('playMine').disabled = !has; $('delMine').disabled = !has;
    if(!this.busy) $('mineStat').textContent = has ? `Saved. It sounds like ${noteName(Sound.my.root)}${Sound.my.pitched ? '' : ' (no clear note, so it plays as C4)'}, and every key plays it higher or lower.` : 'No sound recorded yet.';
    $('curInst').textContent = instName(S.inst);
  },
  syncSyn(){
    setSeg('synShape', S.syn.shape);
    for(const k of ['bright', 'atk', 'len', 'wob', 'echo']) $('syn_' + k).value = S.syn[k];
  },
  trySyn(){ S.inst = 'synth'; saveS(); this.render(); Sound.demo('synth'); },
  async recordMine(){
    if(this.busy) return;
    this.busy = true; $('recMine').disabled = true;
    const st = $('mineStat');
    Sound.ac();
    try {
      for(const n of ['3', '2', '1']){ st.textContent = `Get ready… ${n}`; await sleep(650); }
      st.textContent = 'Recording… sing or make your sound now!';
      const rec = await recordSample(2.2, lv => { $('mineLvl').style.transform = `scaleX(${Math.min(1, lv * 8)})`; });
      $('mineLvl').style.transform = 'scaleX(0)';
      if(!rec){ st.textContent = 'I did not hear anything. Hold the phone closer and try again.'; return; }
      Sound.setMine(rec);
      try { await DB.kvSet('mySound', rec); } catch(e) {}
      S.inst = 'mine'; saveS();
      this.busy = false; this.render();
      Sound.demo('mine');
    } catch(e) {
      st.textContent = (e && e.message && !/denied|NotAllowed/i.test(e.name + e.message)) ? e.message : 'The microphone is blocked. Allow it for this site in the browser settings.';
    } finally { this.busy = false; $('recMine').disabled = false; }
  },
  layout(){
    const d = this.dpr = Math.min(2.5, devicePixelRatio || 1), W = this.w = this.cv.clientWidth, H = this.cv.clientHeight;
    if(!W) return;
    this.cv.width = Math.round(W * d); this.cv.height = Math.round(H * d);
    const whites = Math.max(8, Math.min(15, Math.round(W / 42)));
    let hi = 60, c = 1; while(c < whites){ hi++; if(!isBlack(hi)) c++; }
    this.keys.layout(60, hi, 0, 0, W, H);
  },
  frame(now){
    if(!this.visible) return;
    if(this.cv.clientWidth !== this.w) this.layout();
    const c = this.cv.getContext('2d');
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.cv.clientHeight);
    this.keys.paint(c, now, {});
    requestAnimationFrame(t => this.frame(t));
  },
};
