'use strict';
// Piano Rain: screens and tabs, the song list, the song sheet, and the microphone test.

let curTab = 'home';
const TABS = ['home', 'pianoTab', 'fusionTab', 'soundsTab'];
function showScreen(id){
  for(const s of [...TABS, 'play', 'mic']) $(s).classList.toggle('hidden', s !== id);
  $('tabs').classList.toggle('hidden', !TABS.includes(id));
}
function showTab(t){
  if(curTab === 'pianoTab' && t !== 'pianoTab') Studio.hide();
  if(curTab === 'soundsTab' && t !== 'soundsTab') Sounds.hide();
  curTab = t;
  showScreen(t);
  for(const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === t);
  if(t === 'pianoTab') Studio.show();
  else if(t === 'fusionTab') Fusion.show();
  else if(t === 'soundsTab') Sounds.show();
  else renderLists();
  if(t !== 'pianoTab') window.scrollTo(0, 0);
}
$('tabs').onclick = e => { const b = e.target.closest('button'); if(b && b.dataset.tab !== curTab) showTab(b.dataset.tab); };
function setSeg(id, val){ for(const b of $(id).children) b.classList.toggle('on', b.dataset.v === String(val)); }
const findSong = id => BUILTIN.find(x => x.id === id) || USER.find(x => x.id === id) || (Fusion.tmp && Fusion.tmp.id === id ? Fusion.tmp : null);

// ------------------------------------------------------------ song list
let shown = 150;
const stars = n => n ? '★'.repeat(n) + '☆'.repeat(3 - n) : '';
function bestStars(id){ let b = 0; for(const md of ['wait', 'play']){ const r = BEST[id + ':' + md]; if(r) b = Math.max(b, r.stars); } return b; }
const melCount = s => (s.kind === 'made' || s.kind === 'fusion') && s.tracks && s.tracks[0] ? s.tracks[0].n : s.notes;
function songRow(s){
  const first = s.builtin ? BUILTIN_NOTES[s.id][0].m : null;
  const L = first !== null ? letter(first) : (s.title.match(/[A-Ga-g]/) || ['C'])[0].toUpperCase();
  const tag = s.kind === 'made' ? 'made by you · ' : s.kind === 'fusion' ? 'fusion · ' : '';
  const sub = s.builtin ? `${esc(s.by)} · built-in` : `${tag}${melCount(s)} notes · ${fmtTime(s.dur)}`;
  return `<button class="song" data-id="${esc(s.id)}"><span class="dot" style="color:${COL[L]}">${L}</span><span class="meta"><b>${esc(s.title)}</b><small>${sub}</small></span><span class="stars">${stars(bestStars(s.id))}</span></button>`;
}
function renderLists(){
  const q = $('search').value.trim().toLowerCase();
  const f = s => !q || s.title.toLowerCase().includes(q) || (s.by || '').toLowerCase().includes(q);
  const made = USER.filter(s => (s.kind === 'made' || s.kind === 'fusion') && f(s)).sort((a, b) => b.added - a.added);
  const mine = USER.filter(s => s.kind !== 'made' && s.kind !== 'fusion');
  const u = mine.filter(f), b = BUILTIN.filter(f);
  let h = '';
  if(made.length) h += `<div class="sect"><span>Made by you</span><span>${made.length}</span></div><div class="list">${made.map(songRow).join('')}</div>`;
  h += `<div class="sect"><span>My songs</span><span>${mine.length}</span></div>`;
  if(u.length) h += `<div class="list">${u.slice(0, shown).map(songRow).join('')}</div>` + (u.length > shown ? `<button class="more" id="moreBtn">Show more (${u.length - shown} left)</button>` : '');
  else h += `<p class="empty">${mine.length ? 'No match.' : 'No songs added yet. Tap Add songs to load MIDI files or a .zip of them.'}</p>`;
  if(q) h += `<a class="big find" href="https://www.google.com/search?q=${encodeURIComponent($('search').value.trim() + ' midi file')}" target="_blank" rel="noopener">Find “${esc($('search').value.trim())}” MIDI files online</a><p class="empty">Download the .mid file, then tap Add songs and pick it.</p>`;
  h += `<div class="sect"><span>Built-in songs</span><span>${BUILTIN.length}</span></div>`;
  h += b.length ? `<div class="list">${b.map(songRow).join('')}</div>` : '<p class="empty">No match.</p>';
  $('lists').innerHTML = h;
  const mb = $('moreBtn'); if(mb) mb.onclick = () => { shown += 300; renderLists(); };
}

// ------------------------------------------------------------ song sheet (options before playing)
let cur = null;
const MODE_HELP = {
  train: 'Learn it step by step: listen to it, learn it slowly, then play it in time.',
  wait: 'The music stops at each note until you play the right key. Best for learning.',
  play: 'The music keeps going. Hit each key in time to score Perfect or Good.',
  watch: 'The app plays the song for you so you can watch which keys to press.'};
const INPUT_HELP = {
  mic: 'The phone listens to your keyboard. Play one key at a time.',
  midi: 'Connect the Yamaha USB TO HOST port with a USB OTG cable. Chrome on Android only.',
  touch: 'Tap the keys on the screen. You hear the sound you pick below.'};
const KEYS_HELP = {
  big: 'Big keys that are easy to hit. If a song needs more keys, its notes move up or down an octave to fit.',
  song: 'Just the keys this song uses. Big songs get smaller keys.',
  all: 'All 61 keys, C2 to C7, like your keyboard. Best with the microphone, or turn the phone sideways.'};
function syncSheet(){
  setSeg('segMode', S.mode); setSeg('segInput', S.input); setSeg('segSpeed', S.speed); setSeg('segKeys', S.gkeys);
  $('keysHelp').textContent = KEYS_HELP[S.gkeys] || '';
  $('modeHelp').textContent = MODE_HELP[S.mode];
  $('inputHelp').textContent = S.mode === 'watch' ? 'Watch mode does not listen; it plays the music for you.' : INPUT_HELP[S.input];
  $('optOct').checked = S.oct; $('optSol').checked = S.sol;
  $('bkHelp').textContent = $('optBk').checked && S.input === 'mic' && S.mode !== 'watch' ? 'With the microphone, use headphones so it does not hear the music too.' : '';
}
async function openSheet(s){
  if(typeof s === 'string') s = findSong(s);
  if(!s) return;
  cur = {song: s, parsed: null};
  $('shTitle').textContent = s.title;
  $('shSub').textContent = s.builtin ? s.by : `${s.kind === 'made' ? 'Made by you · ' : s.kind === 'fusion' ? 'Fusion · ' : ''}${melCount(s)} notes · ${fmtTime(s.dur)}`;
  $('shDel').classList.toggle('hidden', !!s.builtin || !!s.tmp);
  $('shDel').textContent = 'Delete';
  $('shDown').classList.toggle('hidden', !!s.builtin);
  $('trackBox').classList.add('hidden');
  fillInstSelect($('shInst'), s.kind === 'made' && s.inst ? s.inst : S.inst);
  let tracks = [];
  if(!s.builtin){
    try {
      cur.parsed = parseMidi(await getBytes(s));
      tracks = cur.parsed.tracks;
      if(!s.tmp && (!s.tracks || s.tracks.length !== tracks.length)){ s.tracks = tracks; s.sel = null; DB.putMeta(s).catch(() => {}); }
    } catch(e) { toast('Could not load this song'); return; }
    const sel = s.sel || defaultSel(s, tracks);
    $('optMel').checked = s.mel !== false;
    $('trackList').innerHTML = tracks.map((t, i) => `<label class="toggle"><input type="checkbox" data-tr="${i}" ${sel.includes(i) ? 'checked' : ''}> ${esc(t.name)} <small style="color:var(--dim)">${t.n} notes${t.drums ? ', drums' : ''}</small></label>`).join('');
    $('trackPick').classList.add('hidden'); $('trackMore').textContent = 'Change';
    trackSum();
    $('trackBox').classList.remove('hidden');
  }
  const multi = tracks.length > 1;
  $('bkRow').classList.toggle('hidden', !!s.noBk);
  $('bkLabel').textContent = multi ? 'Play the other parts too (drums, bass…)' : 'Add drums and bass';
  $('optBk').checked = s.builtin ? S.bkBuilt : s.bk !== undefined ? s.bk : S.backing;
  syncSheet();
  $('sheet').classList.remove('hidden');
}
$('segMode').onclick = e => { const v = e.target.closest('button')?.dataset.v; if(v){ S.mode = v; saveS(); syncSheet(); } };
$('segInput').onclick = e => { const v = e.target.closest('button')?.dataset.v; if(v){ S.input = v; if(v === 'mic') S.oct = true; saveS(); syncSheet(); } };
$('segSpeed').onclick = e => { const v = e.target.closest('button')?.dataset.v; if(v){ S.speed = +v; saveS(); syncSheet(); } };
$('optOct').onchange = e => { S.oct = e.target.checked; saveS(); };
$('optSol').onchange = e => { S.sol = e.target.checked; saveS(); };
$('optBk').onchange = () => syncSheet();
$('segKeys').onclick = e => { const v = e.target.closest('button')?.dataset.v; if(v){ S.gkeys = v; saveS(); syncSheet(); } };
// the song is played as one piece: all its parts together (the list is only for choosing parts by hand)
function trackSum(){
  const s = cur && cur.song; if(!s || s.builtin || !cur.parsed) return;
  const tr = cur.parsed.tracks, boxes = [...$('trackList').querySelectorAll('input')];
  const sel = boxes.filter(x => x.checked).map(x => +x.dataset.tr), all = defaultSel(s, tr);
  const mel = $('optMel').checked, made = s.kind === 'made' || s.kind === 'fusion';
  let t;
  if(!sel.length) t = 'Nothing picked yet';
  else if(made && sel.length === 1 && sel[0] === 0) t = mel ? 'The melody. Bass and drums play along.' : 'The tune. Bass and drums play along.';
  else if(all.length === sel.length && all.every(i => sel.includes(i))) t = (mel ? 'The whole song as one tune (top notes).' : 'The whole song, every note.') + (tr.length > sel.length ? ' Drums play along.' : '');
  else t = `${sel.length} of ${tr.length} parts. The rest plays along.`;
  $('trackSum').textContent = t;
}
$('trackMore').onclick = () => { const h = $('trackPick').classList.toggle('hidden'); $('trackMore').textContent = h ? 'Change' : 'Done'; };
$('trackList').onchange = trackSum;
$('optMel').addEventListener('change', trackSum);
$('shInst').onchange = e => { S.inst = e.target.value; saveS(); if(e.target.value === 'mine' && !Sound.my) toast('Record your sound in the Sounds tab first'); else Sound.play(60, 0.4, {inst: e.target.value}); };
$('shBack').onclick = () => $('sheet').classList.add('hidden');
$('sheet').onclick = e => { if(e.target.id === 'sheet') $('sheet').classList.add('hidden'); };
let delArm = 0;
$('shDel').onclick = async () => {
  if(Date.now() - delArm > 3000){ delArm = Date.now(); $('shDel').textContent = 'Tap again to delete'; setTimeout(() => $('shDel').textContent = 'Delete', 3000); return; }
  await DB.del(cur.song.id).catch(() => {});
  USER = USER.filter(u => u.id !== cur.song.id);
  $('sheet').classList.add('hidden'); renderLists(); toast('Song deleted');
};
$('shDown').onclick = async () => { try { downloadMidi(cur.song.title, await getBytes(cur.song)); } catch(e) { toast('Could not load this song'); } };
$('shStart').onclick = async () => {
  const s = cur.song;
  S.inst = $('shInst').value; saveS();
  const useBk = !s.noBk && $('optBk').checked;
  if(s.builtin) S.bkBuilt = useBk; else s.bk = useBk;
  saveS();
  let sel, mel;
  if(!s.builtin){
    sel = [...$('trackList').querySelectorAll('input')].filter(x => x.checked).map(x => +x.dataset.tr);
    if(!sel.length){ toast('Pick at least one part to play'); return; }
    mel = $('optMel').checked;
    s.sel = sel; s.mel = mel;
    if(!s.tmp) DB.putMeta(s).catch(() => {});
  }
  let r;
  try { r = await songNotes(s, {sel, mel, parsed: cur.parsed}); }
  catch(e) { toast(e.message || 'Could not load this song'); return; }
  $('sheet').classList.add('hidden');
  if(S.mode === 'train') trainStart(s, r.notes, useBk ? r.backing : []);
  else startGame(s, r.notes, {mode: S.mode, speed: S.speed, backing: useBk ? r.backing : []});
};

// ------------------------------------------------------------ microphone test screen
const mkb = $('mKb'), mcx = mkb.getContext('2d');
let micHist = [], micRaf = 0;
function micFrame(){
  if($('mic').classList.contains('hidden')) return;
  const h = Mic.heard, el = $('mNote');
  el.textContent = h !== null ? label(h) : '?';
  el.style.color = el.style.borderColor = h !== null ? colorOf(h) : '#444';
  el.classList.toggle('blk', h !== null && isBlack(h));
  el.style.fontSize = h !== null && label(h).length > 2 ? '48px' : '';
  $('mLvl').style.transform = `scaleX(${Math.min(1, Mic.rms / Math.max(0.02, (Mic.gate || 0.01) * 6))})`;
  const d = Math.min(2.5, devicePixelRatio || 1), W = mkb.clientWidth, H = mkb.clientHeight;
  if(mkb.width !== Math.round(W * d)){ mkb.width = Math.round(W * d); mkb.height = Math.round(H * d); }
  mcx.setTransform(d, 0, 0, d, 0, 0); mcx.clearRect(0, 0, W, H);
  const whites = []; for(let m = 48; m <= 83; m++) if(!isBlack(m)) whites.push(m);
  const kw = W / whites.length;
  mcx.textAlign = 'center';
  whites.forEach((m, i) => {
    mcx.fillStyle = h !== null && m === h ? colorOf(m) : '#f7f5ee'; mcx.fillRect(i * kw + 1, 0, kw - 2, H);
    mcx.fillStyle = colorOf(m); mcx.font = `700 ${Math.min(16, kw * 0.6)}px Georgia,serif`; mcx.fillText(letter(m), i * kw + kw / 2, H - 10);
    if(m === 60){ mcx.strokeStyle = colorOf(m); mcx.beginPath(); mcx.arc(i * kw + kw / 2, H - 15, Math.min(kw * 0.4, 11), 0, 7); mcx.stroke(); }
  });
  for(let m = 48; m <= 83; m++) if(isBlack(m)){ const i = whites.indexOf(m + 1); mcx.fillStyle = h === m ? colorOf(m) : '#111'; mcx.fillRect(i * kw - kw * 0.31, 0, kw * 0.62, H * 0.6); }
  micRaf = requestAnimationFrame(micFrame);
}
function micEvent(m){
  micHist.push(m); if(micHist.length > 12) micHist.shift();
  $('mHist').innerHTML = micHist.map(x => `<span style="color:${colorOf(x)};${isBlack(x) ? 'background:#0c0c0e;' : ''}${label(x).length > 2 ? 'font-size:12px;' : ''}">${esc(label(x))}</span>`).join('');
}
$('btnMic').onclick = async () => {
  showScreen('mic');
  $('mSens').value = S.sens; micHist = []; $('mHist').innerHTML = '';
  try { await Mic.start(); Mic.listeners.add(micEvent); $('mInfo').textContent = 'Play one key at a time on your keyboard.'; micFrame(); }
  catch(e) { $('mInfo').textContent = (e && e.message && !/denied|NotAllowed/i.test(e.name + e.message)) ? e.message : 'The microphone is blocked. Allow it for this site in the browser settings and try again.'; }
};
$('mBack').onclick = () => { Mic.listeners.delete(micEvent); if(!Mic.listeners.size) Mic.stop(); cancelAnimationFrame(micRaf); showTab('home'); };
$('mSens').oninput = e => { S.sens = +e.target.value; saveS(); };

// ------------------------------------------------------------ Fusion tab wiring
$('fRA').onclick = () => Fusion.random('fA', 'fB');
$('fRB').onclick = () => Fusion.random('fB', 'fA');
$('fRand').onclick = () => { Fusion.random('fA', 'fB'); Fusion.random('fB', 'fA'); Fusion.variant = 0; Fusion.go(); };
$('fGo').onclick = () => { Fusion.variant = 0; Fusion.go(); };
$('fAgain').onclick = () => { Fusion.variant++; Fusion.go(); };
$('fStyle').onclick = e => { const v = e.target.closest('button')?.dataset.v; if(v){ S.fstyle = v; saveS(); setSeg('fStyle', v); $('fStyleHelp').textContent = FSTYLE_HELP[v]; } };
$('fEnergy').onclick = e => { const v = e.target.closest('button')?.dataset.v; if(v){ S.fenergy = v; saveS(); setSeg('fEnergy', v); } };
$('fListen').onclick = () => Fusion.listen().catch(e => toast(e.message || 'Could not play it'));
$('fPlay').onclick = () => openSheet(Fusion.tmp && Fusion.tmp.saved ? Fusion.tmp.saved : Fusion.tmp);
$('fSave').onclick = () => Fusion.save();
$('fDown').onclick = () => { if(Fusion.res) downloadMidi(Fusion.res.title, Fusion.res.bytes); };

// ------------------------------------------------------------ start up
$('search').oninput = () => { shown = 150; renderLists(); };
$('lists').onclick = e => { const b = e.target.closest('.song'); if(b) openSheet(b.dataset.id); };
$('fileIn').onchange = e => { const f = e.target.files; importFiles(f).finally(() => { e.target.value = ''; }); };
$('btnAdd').onkeydown = e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); $('fileIn').click(); } };
// phones only allow sound after a tap
for(const ev of ['pointerup', 'touchend', 'click', 'keydown']) document.addEventListener(ev, () => Sound.ac(), {passive: true});
Studio.init();
Sounds.init();
renderLists();
loadUser().then(renderLists);
DB.kvGet('mySound').then(r => { if(r && r.data) Sound.setMine(r); }).catch(() => {});
if('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
window.PR = {G, TR, Mic, Midi, Sound, S, Studio, Sounds, Fusion, parseMidi, writeMidi, unzipMidis, fuse, songNotes, autoBacking, detectKey, startGame, showTab, openSheet, findSong, USER: () => USER};
