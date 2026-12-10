'use strict';
// Piano Rain: an on-screen keyboard drawn on a canvas, with the sticker letters,
// multi-touch, and sliding from key to key.
// Options: enabled(), onDown(m), onUp(m), slide (default true: sliding a finger plays the next key),
// reach() (extra pixels above the keys that still count as pressing the key below).

function rrect(c, x, y, w, h, r){
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath(); c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function mixHex(hex, k, base = [255, 255, 255]){
  const n = parseInt(hex.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return `rgb(${c.map((v, i) => Math.round(v * k + base[i] * (1 - k))).join(',')})`;
}

class Keys {
  constructor(canvas, o = {}){
    this.cv = canvas; this.o = o; this.keys = []; this.map = new Map(); this.box = null;
    this.ptr = new Map(); this.down = new Map();
    const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', e => {
      if(o.enabled && !o.enabled()) return;
      const k = this.hit(...pos(e));
      if(!k) return;
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch(err) {}
      this.ptr.set(e.pointerId, k.m);
      this.press(k.m);
    });
    canvas.addEventListener('pointermove', e => {
      if(!this.ptr.has(e.pointerId) || o.slide === false) return;
      const k = this.hit(...pos(e)), old = this.ptr.get(e.pointerId), m = k ? k.m : null;
      if(m === old) return;
      if(old !== null) this.release(old);
      this.ptr.set(e.pointerId, m);
      if(m !== null) this.press(m);
    });
    const end = e => {
      if(!this.ptr.has(e.pointerId)) return;
      const m = this.ptr.get(e.pointerId); this.ptr.delete(e.pointerId);
      if(m !== null) this.release(m);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);
    canvas.addEventListener('contextmenu', e => e.preventDefault());
  }
  press(m){ this.down.set(m, (this.down.get(m) || 0) + 1); if(this.o.onDown) this.o.onDown(m); }
  release(m){
    const c = (this.down.get(m) || 1) - 1;
    if(c <= 0) this.down.delete(m); else this.down.set(m, c);
    if(this.o.onUp) this.o.onUp(m);
  }
  releaseAll(){ for(const m of this.ptr.values()) if(m !== null) this.release(m); this.ptr.clear(); this.down.clear(); }
  layout(lo, hi, x, y, w, h){
    const whites = []; for(let m = lo; m <= hi; m++) if(!isBlack(m)) whites.push(m);
    const kw = w / whites.length;
    this.keys = [];
    whites.forEach((m, i) => this.keys.push({m, x: x + i * kw, w: kw, black: false}));
    for(let m = lo; m <= hi; m++) if(isBlack(m)){
      const r = this.keys.find(k => k.m === m + 1);
      if(r){ const bw = kw * 0.62; this.keys.push({m, x: r.x - bw / 2, w: bw, black: true}); }
    }
    this.map = new Map(this.keys.map(k => [k.m, k]));
    this.box = {x, y, w, h, kw, bh: h * 0.6, lo, hi};
  }
  key(m){ return this.map.get(m); }
  hit(px, py){
    const b = this.box, reach = this.o.reach ? this.o.reach() : 0;
    if(!b || py < b.y - reach || py > b.y + b.h + 24) return null;
    for(const k of this.keys) if(k.black && py < b.y + b.bh && px >= k.x && px <= k.x + k.w) return k;
    for(const k of this.keys) if(!k.black && px >= k.x && px < k.x + k.w) return k;
    return null;
  }
  // o.state(m) -> 'ok' | 'bad' | 'press' | 'play' | null; o.targets: Set of notes to press; o.heard: note the mic hears
  paint(c, now, o = {}){
    const b = this.box; if(!b) return;
    const top = b.y, kh = b.h, bh = b.bh, kw = b.kw;
    const tg = o.targets || null;
    const pulse = 0.55 + 0.45 * Math.sin(now / 140);
    const stOf = m => (o.state && o.state(m)) || (this.down.has(m) ? 'press' : null);
    const fs = Math.max(11, Math.min(30, kw * 0.55));
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const cw = c.canvas.clientWidth || 1e9, vis = k => k.x + k.w > 0 && k.x < cw;
    for(const k of this.keys){
      if(k.black || !vis(k)) continue;
      const st = stOf(k.m), col = colorOf(k.m), isT = tg && tg.has(k.m);
      let fill = '#f7f5ee';
      if(st === 'ok') fill = '#bff0cf';
      else if(st === 'bad') fill = '#a3a8b2';
      else if(st === 'press') fill = mixHex(col, 0.42);
      else if(st === 'play') fill = mixHex(col, 0.55);
      else if(isT) fill = mixHex(col, 0.25 + 0.35 * pulse);
      rrect(c, k.x + 1, top, k.w - 2, kh - 2, 6); c.fillStyle = fill; c.fill();
      c.strokeStyle = '#555'; c.lineWidth = 1; c.stroke();
      if(st === 'bad'){ c.fillStyle = '#ff5a5a'; c.fillRect(k.x + 1, top, k.w - 2, 6); }
      else if(isT && !st){ c.fillStyle = col; c.fillRect(k.x + 1, top, k.w - 2, 6); }
      const sy = top + kh - Math.min(kh * 0.36, k.w * 1.25) - 4, sh = top + kh - 6 - sy;
      if(k.w > 16){ rrect(c, k.x + 4, sy, k.w - 8, sh, 4); c.fillStyle = '#fdfdfb'; c.fill(); c.strokeStyle = '#d4d4cc'; c.stroke(); }
      if(k.w < 13 && pc(k.m) !== 0) continue;
      c.fillStyle = col;
      const lab = S.sol ? SOL[letter(k.m)] : letter(k.m);
      c.font = `700 ${S.sol ? fs * 0.62 : fs}px Georgia,"Times New Roman",serif`;
      c.fillText(lab, k.x + k.w / 2, sy + sh * 0.5);
      if(k.m === 60){ c.lineWidth = 2; c.strokeStyle = col; c.beginPath(); c.arc(k.x + k.w / 2, sy + sh * 0.5, Math.min(k.w * 0.36, sh * 0.42), 0, 7); c.stroke(); }
    }
    for(const k of this.keys){
      if(!k.black || !vis(k)) continue;
      const st = stOf(k.m), col = colorOf(k.m), isT = tg && tg.has(k.m);
      let body = '#0b0b0d', face = '#26262b';
      if(st === 'ok'){ body = face = '#1d7a45'; }
      else if(st === 'bad'){ body = face = '#8a2020'; }
      else if(st === 'press' || st === 'play'){ body = face = mixHex(col, 0.62, [0, 0, 0]); }
      else if(isT){ face = mixHex(col, 0.45 + 0.4 * pulse, [20, 20, 24]); }
      c.fillStyle = body; c.fillRect(k.x, top, k.w, bh);
      rrect(c, k.x + 2, top, k.w - 4, bh - 6, 3); c.fillStyle = face; c.fill();
      if(isT || st){ c.fillStyle = '#fff'; c.font = `800 ${Math.max(10, k.w * 0.4)}px system-ui,sans-serif`; c.fillText(label(k.m), k.x + k.w / 2, top + bh - 14); }
    }
    if(o.heard !== null && o.heard !== undefined){
      const k = this.key(o.heard) || (o.oct ? this.keys.find(q => pc(q.m) === pc(o.heard)) : null);
      if(k){ c.fillStyle = '#3ad07a'; c.beginPath(); c.arc(k.x + k.w / 2, top + (k.black ? bh * 0.25 : kh * 0.2), Math.min(7, k.w * 0.25), 0, 7); c.fill(); }
    }
  }
}
