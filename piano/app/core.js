'use strict';
// Piano Rain: shared helpers, built-in songs, settings, storage and MIDI files.

// ------------------------------------------------------------ notes, colors
const $ = id => document.getElementById(id);
const NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const SOL = {C:'Do',D:'Re',E:'Mi',F:'Fa',G:'Sol',A:'La',B:'Si'};
const COL = {C:'#de2424',D:'#f07a1c',E:'#d9b400',F:'#289e40',G:'#2250c8',A:'#16a8a8',B:'#603ca0'};
const pc = m => ((m % 12) + 12) % 12;
const isBlack = m => [1,3,6,8,10].includes(pc(m));
const whitesIn = (lo, hi) => { let c = 0; for(let m = lo; m <= hi; m++) if(!isBlack(m)) c++; return c; };
const letter = m => NAMES[pc(m)][0];
const colorOf = m => COL[letter(m)];
function label(m){
  const n = NAMES[pc(m)], L = n[0], s = n.length > 1 ? '#' : '';
  return (S.sol ? SOL[L] : L) + s;
}
const noteName = m => NAMES[pc(m)] + (Math.floor(m / 12) - 1);
function toMidi(s){
  const mm = /^([A-G])([#b]?)(-?\d)$/.exec(s);
  if(!mm) throw new Error('bad note ' + s);
  return 12 * (+mm[3] + 1) + {C:0,D:2,E:4,F:5,G:7,A:9,B:11}[mm[1]] + (mm[2] === '#' ? 1 : mm[2] === 'b' ? -1 : 0);
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

// ------------------------------------------------------------ instruments
const INSTS = [
  {id:'piano', name:'Piano', prog:0, about:'A real grand piano'},
  {id:'guitar', name:'Guitar', prog:25, about:'Plucked strings'},
  {id:'voice', name:'Voice', prog:52, about:'A singing “aah”'},
  {id:'strings', name:'Strings', prog:48, about:'Violins, smooth'},
  {id:'organ', name:'Organ', prog:16, about:'Church organ'},
  {id:'musicbox', name:'Music box', prog:10, about:'Little bells'},
  {id:'chip', name:'8-bit', prog:80, about:'Retro game sound'},
  {id:'bass', name:'Bass', prog:33, about:'Deep bass guitar'},
  {id:'synth', name:'My synth', prog:81, about:'Build it yourself'},
  {id:'mine', name:'My sound', prog:54, about:'Your own recording'},
];
const instName = id => (INSTS.find(i => i.id === id) || INSTS[0]).name;
const instProg = id => (INSTS.find(i => i.id === id) || INSTS[0]).prog;
function instForProg(p){
  if(p === null || p === undefined) return null;
  if(p < 8) return 'piano';
  if(p < 16) return 'musicbox';
  if(p < 24) return 'organ';
  if(p < 32) return 'guitar';
  if(p < 40) return 'bass';
  if(p >= 52 && p <= 54) return 'voice';
  if(p < 72) return 'strings';
  if(p < 80) return 'organ';
  if(p < 88) return 'chip';
  if(p < 96) return 'strings';
  return 'piano';
}
function instFor(tr){
  if(tr.drums) return 'drums';
  const n = (tr.name || '').toLowerCase();
  if(/bass/.test(n)) return 'bass';
  const byProg = instForProg(tr.prog);
  if(byProg) return byProg;
  if(/guit/.test(n)) return 'guitar';
  if(/voice|vocal|choir|sing/.test(n)) return 'voice';
  if(/string|violin|viola|cello/.test(n)) return 'strings';
  if(/organ/.test(n)) return 'organ';
  if(tr.avg && tr.avg < 48) return 'bass';
  return 'piano';
}

// ------------------------------------------------------------ built-in songs (public domain)
// token = note[/beats]; r = rest; default 1 beat. pick = beats before the first bar line, bar = beats per bar.
const ERIKA_A = 'B3/1.5 C4/.5 D4 D4 D4 G4 G4 B4 B4/1.5 A4/.5 G4 r r r F#4 G4 A4 r r r B4/1.5 A4/.5 G4 r ';
const ERIKA_B = 'D4/1.5 G4/.5 F#4 F#4 F#4 F#4 E4 F#4 G4 r r r F#4/1.5 G4/.5 A4 A4 A4 A4 D5/1.5 C5/.5 B4 r r r ';
const BUILTIN = [
  {id:'b-erika', title:'Erika', by:'Herms Niel, 1938', bpm:100, pick:2, bar:4, src: ERIKA_A + ERIKA_A + ERIKA_B + ERIKA_A},
  {id:'b-twinkle', title:'Twinkle Twinkle Little Star', by:'Traditional', bpm:100, bar:4, src:'C4 C4 G4 G4 A4 A4 G4/2 F4 F4 E4 E4 D4 D4 C4/2 G4 G4 F4 F4 E4 E4 D4/2 G4 G4 F4 F4 E4 E4 D4/2 C4 C4 G4 G4 A4 A4 G4/2 F4 F4 E4 E4 D4 D4 C4/2'},
  {id:'b-ode', title:'Ode to Joy', by:'Beethoven', bpm:110, bar:4, src:'E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4/1.5 D4/.5 D4/2 E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4/1.5 C4/.5 C4/2 D4 D4 E4 C4 D4 E4/.5 F4/.5 E4 C4 D4 E4/.5 F4/.5 E4 D4 C4 D4 G3/2 E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4/1.5 C4/.5 C4/2'},
  {id:'b-elise', title:'Für Elise (opening)', by:'Beethoven', bpm:70, noBk:true, src:'E5/.25 D#5/.25 E5/.25 D#5/.25 E5/.25 B4/.25 D5/.25 C5/.25 A4/.5 r/.25 C4/.25 E4/.25 A4/.25 B4/.5 r/.25 E4/.25 G#4/.25 B4/.25 C5/.5 r/.25 E4/.25 E5/.25 D#5/.25 E5/.25 D#5/.25 E5/.25 B4/.25 D5/.25 C5/.25 A4/.5 r/.25 C4/.25 E4/.25 A4/.25 B4/.5 r/.25 E4/.25 C5/.25 B4/.25 A4/1'},
  {id:'b-minuet', title:'Minuet in G', by:'Petzold', bpm:110, bar:3, src:'D5 G4/.5 A4/.5 B4/.5 C5/.5 D5 G4 G4 E5 C5/.5 D5/.5 E5/.5 F#5/.5 G5 G4 G4 C5 D5/.5 C5/.5 B4/.5 A4/.5 B4 C5/.5 B4/.5 A4/.5 G4/.5 F#4 G4/.5 A4/.5 B4/.5 G4/.5 A4/3 D5 G4/.5 A4/.5 B4/.5 C5/.5 D5 G4 G4 E5 C5/.5 D5/.5 E5/.5 F#5/.5 G5 G4 G4 C5 D5/.5 C5/.5 B4/.5 A4/.5 B4 C5/.5 B4/.5 A4/.5 G4/.5 A4 B4/.5 A4/.5 G4/.5 F#4/.5 G4/3'},
  {id:'b-canon', title:'Canon in D (theme)', by:'Pachelbel', bpm:60, bar:4, src:'F#5/2 E5/2 D5/2 C#5/2 B4/2 A4/2 B4/2 C#5/2 D5/2 C#5/2 B4/2 A4/2 G4/2 F#4/2 G4/2 E4/2 F#5/2 E5/2 D5/2 C#5/2 B4/2 A4/2 B4/2 C#5/2 D5/4'},
  {id:'b-jingle', title:'Jingle Bells', by:'James Lord Pierpont', bpm:120, bar:4, src:'E4 E4 E4/2 E4 E4 E4/2 E4 G4 C4/1.5 D4/.5 E4/4 F4 F4 F4/1.5 F4/.5 F4 E4 E4 E4/.5 E4/.5 E4 D4 D4 E4 D4/2 G4/2 E4 E4 E4/2 E4 E4 E4/2 E4 G4 C4/1.5 D4/.5 E4/4 F4 F4 F4/1.5 F4/.5 F4 E4 E4 E4/.5 E4/.5 G4 G4 F4 D4 C4/4'},
  {id:'b-merry', title:'We Wish You a Merry Christmas', by:'Traditional', bpm:120, pick:1, bar:3, src:'D4 G4 G4/.5 A4/.5 G4/.5 F#4/.5 E4 E4 E4 A4 A4/.5 B4/.5 A4/.5 G4/.5 F#4 D4 D4 B4 B4/.5 C5/.5 B4/.5 A4/.5 G4 E4 D4/.5 D4/.5 E4 A4 F#4 G4/2'},
  {id:'b-bday', title:'Happy Birthday', by:'Traditional', bpm:100, pick:1, bar:3, src:'G4/.75 G4/.25 A4 G4 C5 B4/2 G4/.75 G4/.25 A4 G4 D5 C5/2 G4/.75 G4/.25 G5 E5 C5 B4 A4/2 F5/.75 F5/.25 E5 C5 D5 C5/2'},
  {id:'b-saints', title:'When the Saints Go Marching In', by:'Traditional', bpm:120, pick:3, bar:4, src:'C4 E4 F4 G4/4 r C4 E4 F4 G4/4 r C4 E4 F4 G4/2 E4/2 C4/2 E4/2 D4/4 r E4 E4 D4 C4/3 C4 E4/2 G4/2 G4 F4/3 E4 F4 G4/2 E4/2 C4/2 D4/2 C4/4'},
  {id:'b-frere', title:'Frère Jacques', by:'Traditional', bpm:110, bar:4, src:'C4 D4 E4 C4 C4 D4 E4 C4 E4 F4 G4/2 E4 F4 G4/2 G4/.5 A4/.5 G4/.5 F4/.5 E4 C4 G4/.5 A4/.5 G4/.5 F4/.5 E4 C4 C4 G3 C4/2 C4 G3 C4/2'},
  {id:'b-mary', title:'Mary Had a Little Lamb', by:'Traditional', bpm:110, bar:4, src:'E4 D4 C4 D4 E4 E4 E4/2 D4 D4 D4/2 E4 G4 G4/2 E4 D4 C4 D4 E4 E4 E4 E4 D4 D4 E4 D4 C4/4'},
  {id:'b-london', title:'London Bridge', by:'Traditional', bpm:110, bar:4, src:'G4/1.5 A4/.5 G4 F4 E4 F4 G4/2 D4 E4 F4/2 E4 F4 G4/2 G4/1.5 A4/.5 G4 F4 E4 F4 G4/2 D4/2 G4/2 E4 C4/3'},
  {id:'b-row', title:'Row, Row, Row Your Boat', by:'Traditional', bpm:100, bar:3, src:'C4/1.5 C4/1.5 C4 D4/.5 E4/1.5 E4 D4/.5 E4 F4/.5 G4/3 C5/.5 C5/.5 C5/.5 G4/.5 G4/.5 G4/.5 E4/.5 E4/.5 E4/.5 C4/.5 C4/.5 C4/.5 G4 F4/.5 E4 D4/.5 C4/3'},
  {id:'b-macdonald', title:'Old MacDonald', by:'Traditional', bpm:120, bar:4, src:'C4 C4 C4 G3 A3 A3 G3/2 E4 E4 D4 D4 C4/3 G3 C4 C4 C4 G3 A3 A3 G3/2 E4 E4 D4 D4 C4/4'},
  {id:'b-buns', title:'Hot Cross Buns', by:'Traditional', bpm:100, bar:4, src:'E4 D4 C4/2 E4 D4 C4/2 C4/.5 C4/.5 C4/.5 C4/.5 D4/.5 D4/.5 D4/.5 D4/.5 E4 D4 C4/2'},
];
function parseSrc(src, bpm){
  const spb = 60 / bpm, out = [];
  let b = 0;
  for(const tok of src.trim().split(/\s+/)){
    const [p, d] = tok.split('/');
    const beats = d ? parseFloat(d) : 1;
    if(p !== 'r') out.push({t: b * spb, d: beats * spb, m: toMidi(p)});
    b += beats;
  }
  return out;
}
const BUILTIN_NOTES = {};
for(const s of BUILTIN){ s.builtin = true; BUILTIN_NOTES[s.id] = parseSrc(s.src, s.bpm); }

// ------------------------------------------------------------ settings
const DEF = {mode:'wait', input:'mic', speed:1, oct:true, sol:false, sens:0.5, inst:'piano', backing:false, bkBuilt:false,
  metro:false, metBpm:100, pmid:60, pkz:'big', gkeys:'big', trParts:false, fstyle:'mashup', fenergy:'normal',
  syn:{shape:'sawtooth', bright:0.5, atk:0.15, len:0.4, wob:0.3, echo:0.3}};
let S = JSON.parse(JSON.stringify(DEF));
try {
  const L = JSON.parse(localStorage.getItem('pr-settings') || '{}');
  Object.assign(S, L);
  S.syn = Object.assign({}, DEF.syn, L.syn || {});
} catch(e) {}
const saveS = () => { try { localStorage.setItem('pr-settings', JSON.stringify(S)); } catch(e) {} };
let BEST = {};
try { BEST = JSON.parse(localStorage.getItem('pr-best') || '{}'); } catch(e) {}
const saveBest = () => { try { localStorage.setItem('pr-best', JSON.stringify(BEST)); } catch(e) {} };

// ------------------------------------------------------------ storage (IndexedDB)
const DB = (() => {
  let dbp = null;
  function open(){
    if(dbp) return dbp;
    dbp = new Promise((res, rej) => {
      if(!window.indexedDB) return rej(new Error('no IndexedDB'));
      const r = indexedDB.open('piano-rain', 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        if(!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', {keyPath:'id'});
        if(!d.objectStoreNames.contains('midi')) d.createObjectStore('midi');
        if(!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  const tx = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode); const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  };
  return {
    allMeta: () => tx('meta', 'readonly', s => s.getAll()),
    put: async (meta, bytes) => { await tx('midi', 'readwrite', s => s.put(bytes, meta.id)); await tx('meta', 'readwrite', s => s.put(meta)); },
    putMeta: meta => tx('meta', 'readwrite', s => s.put(meta)),
    bytes: id => tx('midi', 'readonly', s => s.get(id)),
    del: async id => { await tx('meta', 'readwrite', s => s.delete(id)); await tx('midi', 'readwrite', s => s.delete(id)); },
    kvGet: k => tx('kv', 'readonly', s => s.get(k)),
    kvSet: (k, v) => tx('kv', 'readwrite', s => s.put(v, k)),
    kvDel: k => tx('kv', 'readwrite', s => s.delete(k)),
  };
})();

// ------------------------------------------------------------ MIDI file reading
// returns {tracks:[{name,n,drums,ch,prog,avg}], notes:[[t,d,m,track,vel]], bpm, bar}
function parseMidi(buf){
  if(ArrayBuffer.isView(buf)) buf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const v = new DataView(buf), N = buf.byteLength;
  const u8 = i => v.getUint8(i);
  const str = (p, n) => String.fromCharCode(...new Uint8Array(buf, p, Math.max(0, Math.min(n, N - p))));
  let p = 0;
  if(str(0, 4) === 'RIFF'){ const i = new Uint8Array(buf).findIndex((x, k) => x === 77 && str(k, 4) === 'MThd'); if(i > 0) return parseMidi(buf.slice(i)); }
  if(str(0, 4) !== 'MThd') throw new Error('not a MIDI file');
  const hl = v.getUint32(4), ntr = v.getUint16(10), div = v.getUint16(12);
  if(div & 0x8000) throw new Error('unsupported timing');
  p = 8 + hl;
  const tempos = [], tracks = [], progs = new Map();
  let bar = 0;
  const vlq = () => { let x = 0, b; do { b = u8(p++); x = (x * 128) + (b & 127); } while(b & 128); return x; };
  while(p + 8 <= N && tracks.length < ntr + 4){
    const id = str(p, 4), len = v.getUint32(p + 4);
    const start = p + 8, end = Math.min(start + len, N);
    p = start;
    if(id !== 'MTrk'){ p = end; continue; }
    const tr = {name:'', notes:[]};
    const on = new Map();
    let tick = 0, run = 0;
    try {
      while(p < end){
        tick += vlq();
        let st = u8(p);
        if(st & 128){ p++; if(st < 0xF0) run = st; } else { st = run; if(!st) break; }
        if(st === 0xFF){
          const type = u8(p++), l = vlq();
          if(type === 0x51 && l === 3) tempos.push([tick, (u8(p) << 16) | (u8(p+1) << 8) | u8(p+2)]);
          else if(type === 0x58 && l >= 2 && !bar){ const b = u8(p) * 4 / (2 ** u8(p + 1)); if(b >= 1 && b <= 8) bar = b; }
          else if(type === 0x03 && !tr.name) tr.name = new TextDecoder('latin1').decode(new Uint8Array(buf, p, Math.min(l, end - p))).trim();
          p += l;
          if(type === 0x2F) break;
          continue;
        }
        if(st === 0xF0 || st === 0xF7){ p += vlq(); continue; }
        const type = st & 0xF0, ch = st & 15;
        const d1 = u8(p++), d2 = (type === 0xC0 || type === 0xD0) ? 0 : u8(p++);
        if(type === 0x90 && d2 > 0){
          const k = ch * 128 + d1;
          if(!on.has(k)) on.set(k, []);
          on.get(k).push([tick, d2]);
        } else if(type === 0x80 || type === 0x90){
          const a = on.get(ch * 128 + d1);
          if(a && a.length){ const [t0, vel] = a.shift(); tr.notes.push([t0, tick, d1, ch, vel]); }
        } else if(type === 0xC0 && !progs.has(ch)) progs.set(ch, d1);
      }
    } catch(e) { /* truncated track: keep what was read */ }
    for(const [k, a] of on) for(const [t0, vel] of a) tr.notes.push([t0, tick, k % 128, (k / 128) | 0, vel]);
    tracks.push(tr);
    p = end;
  }
  tempos.sort((a, b) => a[0] - b[0]);
  if(!tempos.length || tempos[0][0] > 0) tempos.unshift([0, 500000]);
  const segs = []; let sec = 0;
  tempos.forEach(([tk, us], i) => { if(i) sec += (tk - tempos[i-1][0]) * tempos[i-1][1] / 1e6 / div; segs.push([tk, us, sec]); });
  const segAt = tk => { let lo = 0, hi = segs.length - 1; while(lo < hi){ const mid = (lo + hi + 1) >> 1; if(segs[mid][0] <= tk) lo = mid; else hi = mid - 1; } return segs[lo]; };
  const toSec = tk => { const [a, us, s] = segAt(tk); return s + (tk - a) * us / 1e6 / div; };
  const outTracks = [], notes = [];
  let firstTick = Infinity;
  for(const tr of tracks){
    if(!tr.notes.length) continue;
    const chans = [...new Set(tr.notes.map(n => n[3]))].sort((a, b) => a - b);
    for(const ch of chans){
      const ns = tr.notes.filter(n => n[3] === ch);
      const ti = outTracks.length, drums = ch === 9, prog = progs.has(ch) ? progs.get(ch) : null;
      let sum = 0; for(const n of ns){ sum += n[2]; if(n[0] < firstTick) firstTick = n[0]; }
      let name = tr.name;
      if(name && chans.length > 1) name += drums ? ' (drums)' : ` (part ${ch + 1})`;
      if(!name) name = drums ? 'Drums' : prog !== null ? `${instName(instForProg(prog))} ${ti + 1}` : `Part ${ti + 1}`;
      outTracks.push({name, n: ns.length, drums, ch, prog, avg: Math.round(sum / ns.length)});
      for(const [a, b, m, , vel] of ns){
        const t = toSec(a);
        notes.push([+t.toFixed(3), +Math.max(0.05, toSec(b) - t).toFixed(3), m, ti, vel]);
      }
    }
  }
  if(!notes.length) throw new Error('no notes');
  notes.sort((a, b) => a[0] - b[0] || b[2] - a[2]);
  const bpm = Math.round(60e6 / segAt(firstTick)[1]);
  return {tracks: outTracks, notes, bpm: bpm > 20 && bpm < 400 ? bpm : 120, bar: bar || 4};
}

// ------------------------------------------------------------ MIDI file writing
// tracks: [{name, ch, prog, notes:[{t,d,m,v}]}] with times in seconds; v is 1..127
function writeMidi(tracks, bpm){
  const TPQ = 480, spb = 60 / bpm, out = [];
  const put = a => { for(let i = 0; i < a.length; i++) out.push(a[i]); };
  const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const vlq = n => { const b = [n & 127]; n = Math.floor(n / 128); while(n > 0){ b.unshift((n & 127) | 128); n = Math.floor(n / 128); } return b; };
  const chunk = (id, data) => { put([id.charCodeAt(0), id.charCodeAt(1), id.charCodeAt(2), id.charCodeAt(3)]); put(u32(data.length)); put(data); };
  const used = tracks.filter(t => t.notes && t.notes.length);
  chunk('MThd', [0, 1, 0, used.length + 1, TPQ >> 8, TPQ & 255]);
  const us = Math.round(60e6 / bpm);
  chunk('MTrk', [0, 0xFF, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xFF, 0x58, 4, 4, 2, 24, 8, 0, 0xFF, 0x2F, 0]);
  const tk = s => Math.max(0, Math.round(s / spb * TPQ));
  for(const tr of used){
    const ch = tr.ch & 15, ev = [];
    for(const n of tr.notes){
      const a = tk(n.t), b = Math.max(a + 1, tk(n.t + n.d));
      const m = Math.max(0, Math.min(127, Math.round(n.m))), vel = Math.max(1, Math.min(127, Math.round(n.v || 96)));
      ev.push([a, 1, 0x90 | ch, m, vel]); ev.push([b, 0, 0x80 | ch, m, 0]);
    }
    ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const data = [];
    const name = new TextEncoder().encode((tr.name || 'Part').slice(0, 60));
    data.push(0, 0xFF, 0x03); for(const b of vlq(name.length)) data.push(b); for(const b of name) data.push(b);
    if(ch !== 9 && tr.prog !== null && tr.prog !== undefined) data.push(0, 0xC0 | ch, tr.prog & 127);
    let last = 0;
    for(const e of ev){ for(const b of vlq(e[0] - last)) data.push(b); last = e[0]; data.push(e[2], e[3], e[4]); }
    data.push(0, 0xFF, 0x2F, 0);
    chunk('MTrk', data);
  }
  return new Uint8Array(out).buffer;
}

// ------------------------------------------------------------ zip reading (stored or deflated entries)
async function unzipMidis(buf){
  const v = new DataView(buf), out = [];
  let e = -1;
  for(let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65600); i--) if(v.getUint32(i, true) === 0x06054b50){ e = i; break; }
  if(e < 0) throw new Error('not a zip file');
  const n = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  const dec = new TextDecoder();
  for(let k = 0; k < n; k++){
    if(v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lho = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nl));
    p += 46 + nl + xl + cl;
    if(!/\.(mid|midi|kar|rmi)$/i.test(name) || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
    const start = lho + 30 + v.getUint16(lho + 26, true) + v.getUint16(lho + 28, true);
    const comp = new Uint8Array(buf, start, csize);
    let data = null;
    if(method === 0) data = comp.slice().buffer;
    else if(method === 8 && 'DecompressionStream' in window){
      try { data = await new Response(new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(); } catch(err) {}
    }
    if(data) out.push({name: name.split('/').pop(), data});
  }
  return out;
}

// ------------------------------------------------------------ the user's songs
const niceTitle = f => f.replace(/\.(mid|midi|kar|rmi)$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
let USER = [];
const sortUser = () => USER.sort((a, b) => a.title.localeCompare(b.title));
async function loadUser(){
  try { USER = await DB.allMeta(); } catch(e) { USER = []; }
  sortUser();
}
async function getBytes(s){
  if(s.tmpBytes) return s.tmpBytes;
  const b = await DB.bytes(s.id);
  if(!b) throw new Error('Could not load this song');
  return b;
}
function defaultSel(s, tracks){
  if(s.kind === 'made' || s.kind === 'fusion') return [0];
  const sel = tracks.map((t, i) => t.drums ? -1 : i).filter(i => i >= 0);
  return sel.length ? sel : [0];
}
// keep the top note at each moment (the melody); the other notes are returned in rest
function skyline(notes){
  notes.sort((a, b) => a.t - b.t || b.m - a.m);
  const mel = [], rest = [];
  for(const n of notes){
    const last = mel[mel.length - 1];
    if(last && n.t - last.t < 0.04){ rest.push(n); continue; }
    if(last && last.t + last.d > n.t) last.d = Math.max(0.08, n.t - last.t);
    mel.push(n);
  }
  return {mel, rest};
}
async function saveSong(title, data, extra = {}){
  if(ArrayBuffer.isView(data)) data = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const song = parseMidi(data);
  let end = 0; for(const n of song.notes) end = Math.max(end, n[0] + n[1]);
  const meta = Object.assign({id: newId('u'), title, size: data.byteLength, tracks: song.tracks, notes: song.notes.length,
    dur: Math.round(end), added: Date.now(), sel: null, mel: true, kind: 'midi'}, extra);
  await DB.put(meta, data);
  USER.push(meta); sortUser();
  return meta;
}
async function importFiles(files){
  const list = [...files];
  if(!list.length) return;
  let added = 0, bad = 0, done = 0;
  const have = new Set(USER.map(u => u.title.toLowerCase() + '|' + u.size));
  const addOne = async (name, data) => {
    try {
      const title = niceTitle(name);
      const key = title.toLowerCase() + '|' + data.byteLength;
      if(have.has(key)) return;
      await saveSong(title, data);
      have.add(key); added++;
    } catch(e) { bad++; }
  };
  for(const f of list){
    toast('Adding songs… ' + added + ' added');
    let data;
    try { data = await f.arrayBuffer(); } catch(e) { bad++; continue; }
    if(/\.zip$/i.test(f.name) || (data.byteLength >= 4 && new DataView(data).getUint32(0, true) === 0x04034b50)){
      let items = [];
      try { items = await unzipMidis(data); } catch(e) { bad++; continue; }
      for(const it of items){ await addOne(it.name, it.data); done++; if(done % 20 === 0) toast('Adding songs… ' + added + ' added'); }
    } else { await addOne(f.name, data); done++; }
  }
  renderLists();
  toast(added ? `Added ${added} song${added === 1 ? '' : 's'}` + (bad ? ` (${bad} file${bad === 1 ? '' : 's'} could not be read)` : '') :
    bad ? 'Those files are not MIDI songs (.mid) or .zip files of them.' : 'Those songs are already in your list.', 4200);
}
function downloadMidi(title, data){
  const blob = new Blob([data], {type: 'audio/midi'});
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = (title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'song') + '.mid';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

let toastT = 0;
function toast(msg, ms = 1800){ const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms); }
