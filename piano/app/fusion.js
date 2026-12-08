'use strict';
// Piano Rain: music helpers (key, chords, drums and bass) and Fusion, which mixes two songs into one.

const MAJ = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88];
const MIN = [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
const KEYNAMES = ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
const keyName = k => KEYNAMES[k.tonic] + (k.minor ? ' minor' : ' major');

function corr(a, b){
  let ma = 0, mb = 0; for(let i = 0; i < 12; i++){ ma += a[i]; mb += b[i]; } ma /= 12; mb /= 12;
  let s = 0, sa = 0, sb = 0;
  for(let i = 0; i < 12; i++){ const x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y; }
  return sa && sb ? s / Math.sqrt(sa * sb) : 0;
}
// which key a melody is in (Krumhansl-Schmuckler)
function detectKey(notes){
  const h = new Array(12).fill(0);
  for(const n of notes) h[pc(n.m)] += Math.min(n.d || 0.5, 2) + 0.05;
  let best = {tonic: 0, minor: false, r: -2};
  for(let k = 0; k < 12; k++) for(const minor of [false, true]){
    const prof = minor ? MIN : MAJ, rot = [];
    for(let i = 0; i < 12; i++) rot.push(prof[(i - k + 12) % 12]);
    const r = corr(h, rot);
    if(r > best.r) best = {tonic: k, minor, r};
  }
  return best;
}
function chordsFor(key){
  const sc = key.minor ? [0,2,3,5,7,8,10] : [0,2,4,5,7,9,11];
  const bias = key.minor ? [1, 0, 0.6, 0.75, 0.6, 0.7, 0.6] : [1, 0.4, 0.3, 0.8, 0.8, 0.6, 0];
  return sc.map((r, d) => {
    let pcs = [r, sc[(d + 2) % 7], sc[(d + 4) % 7]];
    if(key.minor && d === 4) pcs = [7, 11, 2]; // major V in minor keys
    return {deg: d, root: (key.tonic + r) % 12, pcs: pcs.map(x => (key.tonic + x) % 12), bias: bias[d]};
  });
}

// drums and bass for a melody. Everything in beats.
// o = {mel:[{b,d,m}], counter, total, bar, key, energy, secs:[{kind,from,to}]}
function buildBacking(o){
  const mel = o.mel, counter = o.counter || [], total = o.total, bar = o.bar === 3 ? 3 : 4, energy = o.energy || 'normal';
  const slot = bar === 4 ? 2 : 3;
  const chords = chordsFor(o.key).filter(c => c.bias > 0);
  const nSlots = Math.max(1, Math.ceil(total / slot));
  const w = [];
  for(let i = 0; i < nSlots; i++) w.push(new Array(12).fill(0));
  const addW = (n, k) => {
    for(let i = Math.max(0, Math.floor(n.b / slot)); i < nSlots && i * slot < n.b + n.d; i++){
      const a = i * slot, s = Math.max(a, n.b), e = Math.min(a + slot, n.b + n.d);
      if(e > s) w[i][pc(n.m)] += (e - s) * k * (Math.abs(n.b - a) < 0.01 ? 1.5 : 1);
    }
  };
  for(const n of mel) addW(n, 1);
  for(const n of counter) addW(n, 0.5);
  const roots = []; let prev = null;
  for(let i = 0; i < nSlots; i++){
    let best = chords[0], bs = -1e9;
    for(const c of chords){
      let sc = 0;
      for(let p = 0; p < 12; p++) if(w[i][p]) sc += c.pcs.includes(p) ? w[i][p] : -0.35 * w[i][p];
      sc += c.bias * 0.6 + (prev === c ? 0.25 : 0);
      if(sc > bs){ bs = sc; best = c; }
    }
    roots.push(best); prev = best;
  }
  const kindAt = b => { for(const s of o.secs) if(b >= s.from - 1e-6 && b < s.to - 1e-6) return s.kind; return 'body'; };
  const chordAt = b => roots[Math.max(0, Math.min(roots.length - 1, Math.floor(b / slot + 1e-6)))];
  const R = b => 36 + chordAt(b).root;
  const bass = [], drums = [];
  const B = (b, d, m, v) => bass.push({b, d, m, v});
  const D = (b, m, v) => drums.push({b, d: 0.1, m, v});
  const nb = Math.ceil(total / bar - 1e-6);
  let prevKind = null;
  for(let i = 0; i < nb; i++){
    const b0 = i * bar, kind = kindAt(b0), first = kind !== prevKind;
    prevKind = kind;
    if(kind === 'intro'){
      if(energy !== 'chill') B(b0, bar * 0.95, R(b0), 0.5);
      for(let k = 0; k < bar; k++) D(b0 + k, 42, 0.3 + 0.08 * k);
    } else if(kind === 'build'){
      for(let k = 0; k < bar * 2 - 1; k++){ const x = b0 + k * 0.5; B(x, 0.45, R(x), 0.45 + 0.5 * k / (bar * 2)); }
      D(b0, 36, 0.9);
      for(let x = 0; x < bar / 2; x += 1) D(b0 + x, 38, 0.45);
      for(let x = bar / 2; x < bar * 0.75; x += 0.5) D(b0 + x, 38, 0.6);
      for(let x = bar * 0.75; x < bar - 0.01; x += 0.25) D(b0 + x, 38, 0.6 + 0.35 * (x - bar * 0.75) / (bar * 0.25));
    } else if(kind === 'peak'){
      if(first || i % 4 === 0) D(b0, 49, 0.75);
      for(let k = 0; k < bar; k++){
        D(b0 + k, 36, 0.95); D(b0 + k + 0.5, 46, 0.4);
        if(k % 2 === 1){ D(b0 + k, 39, 0.7); D(b0 + k, 38, 0.5); }
      }
      for(let k = 0; k < bar * 2; k++){ const x = b0 + k * 0.5; B(x, 0.42, R(x) + (k % 2 ? 12 : 0), 0.8); }
    } else if(kind === 'outro'){
      if(first){ D(b0, 49, 0.7); D(b0, 36, 0.9); B(b0, bar * 0.95, R(b0), 0.7); }
    } else {
      if(first && i > 0) D(b0, 49, 0.55);
      if(energy === 'chill'){
        D(b0, 36, 0.6); if(bar === 4) D(b0 + 2, 38, 0.35);
        for(let k = 0; k < bar; k++) D(b0 + k, 42, 0.25);
        if(bar === 4){ B(b0, 1.9, R(b0), 0.6); B(b0 + 2, 1.9, R(b0 + 2), 0.55); }
        else B(b0, bar * 0.95, R(b0), 0.6);
      } else if(energy === 'normal'){
        if(bar === 4){ D(b0, 36, 0.8); D(b0 + 2, 36, 0.7); D(b0 + 2.5, 36, 0.45); D(b0 + 1, 38, 0.6); D(b0 + 3, 38, 0.6); }
        else { D(b0, 36, 0.8); D(b0 + 1, 38, 0.4); D(b0 + 2, 38, 0.4); }
        for(let k = 0; k < bar * 2; k++) D(b0 + k * 0.5, 42, k % 2 ? 0.22 : 0.32);
        (bar === 4 ? [0, 0, 7, 0] : [0, 7, 7]).forEach((iv, k) => B(b0 + k, 0.9, R(b0 + k) + iv, 0.7));
      } else {
        for(let k = 0; k < bar; k++){ D(b0 + k, 36, 0.9); D(b0 + k + 0.5, 46, 0.35); }
        if(bar === 4){ D(b0 + 1, 38, 0.75); D(b0 + 3, 38, 0.75); } else D(b0 + 2, 38, 0.7);
        for(let k = 0; k < bar * 2; k++) D(b0 + k * 0.5, 42, 0.28);
        for(let k = 0; k < bar * 2; k++){ const x = b0 + k * 0.5; B(x, 0.42, R(x) + (k % 4 === 2 ? 12 : 0), 0.75); }
      }
    }
  }
  return {bass: bass.filter(n => n.b < total - 1e-6), drums: drums.filter(n => n.b < total - 1e-6)};
}

// drums and bass under a song that has none. Returns notes in seconds: {t,d,m,v,inst}
function autoBacking(notes, bpm, o = {}){
  if(!notes.length) return [];
  const spb = 60 / bpm, bar = o.bar === 3 ? 3 : 4;
  const org = (o.origin || 0) + (o.pick || 0) * spb;
  let first = Infinity, last = -Infinity;
  const mel = notes.map(n => {
    const b = (n.t - org) / spb;
    first = Math.min(first, b); last = Math.max(last, b + n.d / spb);
    return {b, d: n.d / spb, m: n.m};
  });
  const b0 = Math.floor(first / bar + 1e-6) * bar;
  const pickup = first - b0 > 0.01;
  for(const n of mel) n.b -= b0;
  const body = Math.max(bar, Math.ceil((last - b0) / bar - 1e-6) * bar);
  const total = body + bar;
  const secs = [];
  if(pickup) secs.push({kind: 'intro', from: 0, to: bar});
  secs.push({kind: 'body', from: pickup ? bar : 0, to: body});
  secs.push({kind: 'outro', from: body, to: total});
  const r = buildBacking({mel, total, bar, key: detectKey(notes), energy: o.energy || 'normal', secs});
  const T = b => (b + b0) * spb + org, out = [];
  for(const n of r.bass) out.push({t: T(n.b), d: n.d * spb, m: n.m, v: n.v * 0.75, inst: 'bass'});
  for(const n of r.drums) out.push({t: T(n.b), d: 0.1, m: n.m, v: n.v * 0.8, inst: 'drums'});
  out.sort((a, b) => a.t - b.t);
  return out;
}

// ------------------------------------------------------------ Fusion
async function songMel(s){
  if(s.builtin){
    const mel = BUILTIN_NOTES[s.id].map(n => ({...n}));
    return {mel, bpm: s.bpm, pick: s.pick || 0, origin: mel[0].t, bar: s.bar || 4};
  }
  const p = parseMidi(await getBytes(s));
  const sel = s.sel || defaultSel(s, p.tracks);
  let ns = p.notes.filter(n => sel.includes(n[3]) && !p.tracks[n[3]].drums);
  if(!ns.length) ns = p.notes.filter(n => !p.tracks[n[3]].drums);
  if(!ns.length) throw new Error(`“${s.title}” has no melody to mix`);
  const {mel} = skyline(ns.map(n => ({t: n[0], d: n[1], m: n[2]})));
  return {mel, bpm: p.bpm || 120, pick: 0, origin: 0, bar: p.bar || 4};
}
// melody in beats, on a 1/4-beat grid; beat 0 = the first bar line
function toBeats(src){
  const spb = 60 / src.bpm, org = (src.origin || 0) + (src.pick || 0) * spb;
  const out = [], seen = new Map();
  for(const n of src.mel){
    const b = Math.round((n.t - org) / spb * 4) / 4, d = Math.max(0.25, Math.round(n.d / spb * 4) / 4);
    const prev = seen.get(b);
    if(prev){ if(n.m > prev.m) prev.m = n.m; continue; }
    const x = {b, d, m: n.m}; seen.set(b, x); out.push(x);
  }
  out.sort((a, b) => a.b - b.b);
  for(let i = 0; i < out.length - 1; i++) out[i].d = Math.max(0.25, Math.min(out[i].d, out[i + 1].b - out[i].b));
  return out;
}
// 8-beat phrases (2 bars of 4); a pickup before the first bar line stays with phrase 0
function cutPhrases(q){
  const P = 8, map = new Map();
  for(const n of q){
    const k = Math.max(0, Math.floor(n.b / P));
    if(!map.has(k)) map.set(k, []);
    map.get(k).push({b: n.b - k * P, d: n.d, m: n.m});
  }
  const out = [];
  for(const [k, notes] of [...map.entries()].sort((a, b) => a[0] - b[0])){
    if(notes.filter(n => n.b >= 0).length < 3) continue;
    for(const n of notes) n.d = Math.max(0.25, Math.min(n.d, P - n.b));
    out.push({k, notes});
  }
  return out;
}
function octShift(ps, target, add = 0){
  const ms = []; for(const p of ps) for(const n of p.notes) ms.push(n.m + add);
  ms.sort((a, b) => a - b);
  return Math.round((target - ms[ms.length >> 1]) / 12) * 12;
}

async function fuse(sa, sb, o = {}){
  const style = o.style || 'mashup', energy = o.energy || 'normal', vr = o.variant || 0;
  const [A, B] = await Promise.all([songMel(sa), songMel(sb)]);
  const ka = detectKey(A.mel), kb = detectKey(B.mel);
  // move song 2 into song 1's key (to the relative major/minor when they differ)
  const kbT = kb.minor === ka.minor ? kb.tonic : kb.minor ? (kb.tonic + 3) % 12 : (kb.tonic + 9) % 12;
  let sh = ((ka.tonic - kbT) % 12 + 12) % 12; if(sh > 5) sh -= 12;
  const pa = cutPhrases(toBeats(A)).slice(0, 12), pb = cutPhrases(toBeats(B)).slice(0, 12);
  if(!pa.length) throw new Error(`“${sa.title}” is too short to mix`);
  if(!pb.length) throw new Error(`“${sb.title}” is too short to mix`);
  const da = octShift(pa, 67), db = sh + octShift(pb, 67, sh);
  for(const p of pa) for(const n of p.notes) n.m += da;
  for(const p of pb) for(const n of p.notes) n.m += db;
  let bpm = energy === 'chill' ? Math.min(A.bpm, B.bpm) * 0.92 : energy === 'hype' ? Math.max(A.bpm, B.bpm) * 1.12 : (A.bpm + B.bpm) / 2;
  bpm = Math.round(Math.max(72, Math.min(160, bpm)));
  const PA = i => pa[(i + vr) % pa.length], PB = i => pb[(i + vr) % pb.length];
  const mel = [], counter = [], secs = [];
  let pos = 0;
  const sec = (kind, len, label, who) => { secs.push({kind, from: pos, to: pos + len, label, who}); pos += len; };
  const place = (arr, ph, at, dm = 0, v = 1) => {
    let minRel = 0; for(const n of ph.notes) minRel = Math.min(minRel, n.b);
    if(minRel < 0){
      const cut = at + minRel;
      for(let i = arr.length - 1; i >= 0; i--) if(arr[i].b >= cut - 1e-6) arr.splice(i, 1);
      for(const n of arr) if(n.b + n.d > cut) n.d = Math.max(0.25, cut - n.b);
    }
    for(const n of ph.notes) if(at + n.b >= 0) arr.push({b: at + n.b, d: n.d, m: n.m + dm, v});
  };
  let ton = 60 + ka.tonic; while(ton < 62) ton += 12; while(ton > 73) ton -= 12;
  const sc = ka.minor ? [0,2,3,5,7,8,10,12] : [0,2,4,5,7,9,11,12];
  const riser = () => { const r0 = ton - 12 >= 55 ? ton - 12 : ton; for(let k = 0; k < 8; k++) mel.push({b: pos + k * 0.5, d: 0.45, m: r0 + sc[k], v: 0.75 + k * 0.03}); sec('build', 4, 'Build'); };
  const phrase = (who, i) => { place(mel, who === 'A' ? PA(i) : PB(i), pos); sec('body', 8, who === 'A' ? sa.title : sb.title, who); };
  const peak = lead => {
    const L = lead === 'A' ? PA(0) : PB(0), C1 = lead === 'A' ? PB(0) : PA(0), C2 = lead === 'A' ? PB(1) : PA(1);
    place(mel, L, pos); place(counter, C1, pos, -12, 0.75);
    place(mel, L, pos + 8); place(counter, C2, pos + 8, -12, 0.75);
    sec('peak', 16, 'Peak', lead);
  };
  sec('intro', 4, 'Intro');
  if(style === 'medley'){
    ['A', 'A', 'B', 'B', 'A', 'A', 'B', 'B'].forEach((w, i) => phrase(w, Math.floor(i / 4) * 2 + i % 2));
  } else {
    phrase('A', 0); phrase('B', 0); phrase('A', 1); phrase('B', 1);
    riser(); peak('A');
    if(style === 'peak'){ phrase('B', 2); riser(); peak('B'); }
  }
  mel.push({b: pos, d: 3, m: ton, v: 1});
  sec('outro', 4, 'End');
  const total = pos;
  const bk = buildBacking({mel, counter, total, bar: 4, key: ka, energy, secs});
  const spb = 60 / bpm;
  const mk = (arr, scale, dmul = 0.95) => arr.filter(n => n.b >= 0).map(n => ({t: n.b * spb, d: Math.max(0.06, n.d * spb * dmul), m: n.m, v: Math.max(1, Math.round(Math.min(1, n.v === undefined ? 1 : n.v) * scale))}));
  const tracks = [
    {name: 'Melody', ch: 0, prog: 0, notes: mk(mel, 100)},
    {name: 'Voice', ch: 1, prog: 52, notes: mk(counter, 84)},
    {name: 'Bass', ch: 2, prog: 33, notes: mk(bk.bass, 112)},
    {name: 'Drums', ch: 9, prog: 0, notes: mk(bk.drums, 122, 1)},
  ];
  return {title: `${sa.title} × ${sb.title}`, bytes: writeMidi(tracks, bpm), bpm, key: ka, secs, total, dur: total * spb, a: sa, b: sb, shift: sh, style, energy};
}

// ------------------------------------------------------------ Fusion tab
const FSTYLE_HELP = {
  medley: 'One song, then the other, with drums and bass under both.',
  mashup: 'The songs take turns, then build up to a peak where both play at once.',
  peak: 'Like a remix: two build-ups and two peaks, each bigger than the last.',
};
const Fusion = {
  res: null, variant: 0, tmp: null,
  show(){
    const all = [...USER, ...BUILTIN], keep = [$('fA').value, $('fB').value];
    const opt = s => `<option value="${esc(s.id)}">${esc(s.title)}</option>`;
    const mine = USER.filter(u => u.kind !== 'fusion');
    const html = (mine.length ? `<optgroup label="My songs">${mine.map(opt).join('')}</optgroup>` : '') + `<optgroup label="Built-in">${BUILTIN.map(opt).join('')}</optgroup>`;
    for(const id of ['fA', 'fB']) $(id).innerHTML = html;
    const ok = id => all.some(s => s.id === id);
    $('fA').value = ok(keep[0]) ? keep[0] : 'b-erika';
    $('fB').value = ok(keep[1]) ? keep[1] : 'b-ode';
    setSeg('fStyle', S.fstyle); setSeg('fEnergy', S.fenergy);
    $('fStyleHelp').textContent = FSTYLE_HELP[S.fstyle];
  },
  random(id, other){
    const opts = [...$(id).options].map(o => o.value).filter(v => v !== $(other).value);
    $(id).value = opts[Math.floor(Math.random() * opts.length)];
  },
  async go(){
    const a = findSong($('fA').value), b = findSong($('fB').value);
    if(!a || !b) return toast('Pick two songs');
    if(a === b) return toast('Pick two different songs');
    const btn = $('fGo'); btn.disabled = true; btn.textContent = 'Mixing…';
    try {
      const r = await fuse(a, b, {style: S.fstyle, energy: S.fenergy, variant: this.variant});
      this.res = r;
      const p = parseMidi(r.bytes);
      this.tmp = {id: 'tmp-fusion', tmp: true, title: r.title, kind: 'fusion', tmpBytes: r.bytes, tracks: p.tracks, notes: p.notes.length, dur: Math.round(r.dur), sel: [0], mel: true, bk: true};
      this.render();
    } catch(e) { toast(e.message || 'Could not mix those songs', 3500); }
    finally { btn.disabled = false; btn.textContent = 'Fuse!'; }
  },
  render(){
    const r = this.res; if(!r) return;
    $('fRes').classList.remove('hidden');
    $('fTitle').textContent = r.title;
    $('fInfo').textContent = `${keyName(r.key)} · ${r.bpm} beats a minute · ${fmtTime(r.dur)}` + (r.shift ? ` · song 2 moved ${r.shift > 0 ? 'up' : 'down'} ${Math.abs(r.shift)} key${Math.abs(r.shift) === 1 ? '' : 's'} to match` : '');
    const colors = {intro: '#3a4050', build: '#f07a1c', peak: '#ffcf48', outro: '#3a4050'};
    const merged = [];
    for(const s of r.secs){
      const lab = s.kind === 'body' ? (s.who === 'A' ? 'Song 1' : 'Song 2') : s.label;
      const col = s.kind === 'body' ? (s.who === 'A' ? '#2250c8' : '#de2424') : colors[s.kind];
      const last = merged[merged.length - 1];
      if(last && last.lab === lab) last.len += s.to - s.from; else merged.push({lab, col, len: s.to - s.from, kind: s.kind});
    }
    const total = merged.reduce((s, m) => s + m.len, 0), wide = $('fMap').clientWidth || 320;
    $('fMap').innerHTML = merged.map(m => `<div style="flex:${m.len};background:${m.col};${m.kind === 'peak' ? 'color:#1b1608' : ''}" title="${esc(m.lab)}">${m.len / total * wide > 46 ? esc(m.lab) : ''}</div>`).join('');
    const seen = new Set();
    $('fLegend').innerHTML = merged.filter(m => !seen.has(m.lab) && seen.add(m.lab)).map(m => `<span><i style="background:${m.col}"></i>${esc(m.lab === 'Song 1' ? r.a.title : m.lab === 'Song 2' ? r.b.title : m.lab === 'Build' ? 'Build-up' : m.lab)}</span>`).join('');
    $('fSave').disabled = false; $('fSave').textContent = 'Save to My songs';
    $('fRes').scrollIntoView({behavior: 'smooth', block: 'nearest'});
  },
  async listen(){
    const s = this.tmp; if(!s) return;
    const r = await songNotes(s, {sel: [0], mel: true});
    startGame(s, r.notes, {mode: 'watch', speed: 1, backing: r.backing, label: s.title, watchMsg: 'Listen to your fusion'});
  },
  async save(){
    const r = this.res; if(!r || this.tmp.saved) return;
    try {
      const meta = await saveSong(r.title, r.bytes, {kind: 'fusion', sel: [0], bk: true});
      this.tmp.saved = meta;
      $('fSave').disabled = true; $('fSave').textContent = 'Saved';
      toast(`Saved “${r.title}” to My songs`);
    } catch(e) { toast('Could not save this song'); }
  },
};
