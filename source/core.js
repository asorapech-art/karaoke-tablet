// ===== Karaoke core: ZIP reader, DBF reader, MIDI tempo map, NCN lyrics/cursor =====
const TH = new TextDecoder('windows-874');
const U8 = new TextDecoder('utf-8');

// ---------- Sources: local Blob/File or Google Drive (via Apps Script) ----------
class BlobSource {
  constructor(blob, name) { this.blob = blob; this.size = blob.size; this.name = name || blob.name || ''; this.kind = 'local'; }
  async read(start, len) { return new Uint8Array(await this.blob.slice(start, start + len).arrayBuffer()); }
}
function gsRun(fn, ...args) {
  return new Promise((res, rej) => google.script.run.withSuccessHandler(res).withFailureHandler(rej)[fn](...args));
}
function b64ToU8(b64) { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
class DriveSource {
  constructor(id, size, name, key) { this.id = id; this.size = size; this.name = name || ''; this.key = key || ''; this.kind = 'drive'; }
  async read(start, len) {
    len = Math.max(0, Math.min(len, this.size - start));
    if (!len) return new Uint8Array(0);
    const pk = this.id + ':' + start + ':' + len;
    if (PREFETCH.has(pk)) { const v = PREFETCH.get(pk); PREFETCH.delete(pk); return v; }
    const PART = 4 * 1048576;
    if (len <= PART) return b64ToU8(await gsRun('readRange', this.id, start, len, this.key));
    const parts = [];
    for (let o = 0; o < len; o += PART) parts.push(this.read(start + o, Math.min(PART, len - o)));
    const bufs = await Promise.all(parts);
    const out = new Uint8Array(len); let p = 0; for (const b of bufs) { out.set(b, p); p += b.length; }
    return out;
  }
}
const PREFETCH = new Map(); // "id:start:len" -> Promise<Uint8Array> (next song warm-up)
function prefetch(src, start, len) {
  len = Math.max(0, Math.min(len, src.size - start));
  const pk = src.id + ':' + start + ':' + len;
  if (!PREFETCH.has(pk)) { const p = src.read(start, len); p.catch(() => PREFETCH.delete(pk)); PREFETCH.set(pk, p); }
  while (PREFETCH.size > 4) PREFETCH.delete(PREFETCH.keys().next().value);
}
function asSource(x) { return (x && typeof x.read === 'function') ? x : new BlobSource(x); }

// ---------- ZIP (random access, supports ZIP64) ----------
function dv(u8) { return new DataView(u8.buffer, u8.byteOffset, u8.byteLength); }
function u64(d, o) { return d.getUint32(o, true) + d.getUint32(o + 4, true) * 4294967296; }

async function openZip(srcIn) {
  const src = asSource(srcIn);
  const size = src.size;
  const tailLen = Math.min(size, 65557 + 20);
  const tail = await src.read(size - tailLen, tailLen);
  const td = dv(tail);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (td.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ไม่ใช่ไฟล์ ZIP หรือไฟล์เสีย');
  let total = td.getUint16(eocd + 10, true);
  let cdSize = td.getUint32(eocd + 12, true);
  let cdOff = td.getUint32(eocd + 16, true);
  if (total === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
    const loc = eocd - 20;
    if (loc >= 0 && td.getUint32(loc, true) === 0x07064b50) {
      const z64off = u64(td, loc + 8);
      const z = dv(await src.read(z64off, 56));
      if (z.getUint32(0, true) !== 0x06064b50) throw new Error('ZIP64 เสีย');
      total = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48);
    }
  }
  const cd = await src.read(cdOff, cdSize);
  const d = dv(cd);
  const entries = [];
  let p = 0;
  for (let n = 0; n < total && p + 46 <= cd.length; n++) {
    if (d.getUint32(p, true) !== 0x02014b50) break;
    const flags = d.getUint16(p + 8, true);
    const method = d.getUint16(p + 10, true);
    let comp = d.getUint32(p + 20, true);
    let usize = d.getUint32(p + 24, true);
    const nl = d.getUint16(p + 28, true), el = d.getUint16(p + 30, true), cl = d.getUint16(p + 32, true);
    let off = d.getUint32(p + 42, true);
    const nameBytes = cd.subarray(p + 46, p + 46 + nl);
    const name = ((flags & 0x800) ? U8 : TH).decode(nameBytes).replace(/\\/g, '/');
    let e = p + 46 + nl; const eEnd = e + el;
    while (e + 4 <= eEnd) {
      const id = d.getUint16(e, true), sz = d.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (usize === 0xffffffff) { usize = u64(d, q); q += 8; }
        if (comp === 0xffffffff) { comp = u64(d, q); q += 8; }
        if (off === 0xffffffff) { off = u64(d, q); q += 8; }
      }
      e += 4 + sz;
    }
    if (!name.endsWith('/')) entries.push({ name, method, comp, size: usize, off, nl, el, enc: !!(flags & 1) });
    p += 46 + nl + el + cl;
  }
  return { src, entries };
}

// รวมไฟล์แยก (.mid .lyr .cur .emk) เป็น ZIP แบบไม่บีบอัด เพื่อเก็บและอ่านด้วยโค้ดชุดเดียวกับคลัง .zip
function packFiles(files) {
  const enc = new TextEncoder(), parts = [], cd = []; let off = 0;
  for (const f of files) {
    const n = enc.encode(f.name), h = new Uint8Array(30 + n.length), c = new Uint8Array(46 + n.length), a = dv(h), b = dv(c);
    a.setUint32(0, 0x04034b50, true); a.setUint16(4, 20, true); a.setUint16(6, 0x800, true); a.setUint32(18, f.size, true); a.setUint32(22, f.size, true); a.setUint16(26, n.length, true); h.set(n, 30);
    b.setUint32(0, 0x02014b50, true); b.setUint16(4, 20, true); b.setUint16(6, 20, true); b.setUint16(8, 0x800, true); b.setUint32(20, f.size, true); b.setUint32(24, f.size, true); b.setUint16(28, n.length, true); b.setUint32(42, off, true); c.set(n, 46);
    parts.push(h, f); cd.push(c); off += h.length + f.size;
  }
  const e = new Uint8Array(22), d = dv(e);
  d.setUint32(0, 0x06054b50, true); d.setUint16(8, cd.length, true); d.setUint16(10, cd.length, true); d.setUint32(12, cd.reduce((s, x) => s + x.length, 0), true); d.setUint32(16, off, true);
  return new Blob([...parts, ...cd, e], { type: 'application/zip' });
}

function checkEntry(ent) {
  if (ent.enc) throw new Error('ไฟล์ใน ZIP ถูกเข้ารหัส (มีรหัสผ่าน) อ่านไม่ได้');
  if (ent.method !== 0 && ent.method !== 8) throw new Error('ไม่รองรับการบีบอัดแบบ ' + ent.method + ' (' + ent.name + ')');
}
async function entryDataStart(zip, ent) {
  const h = dv(await zip.src.read(ent.off, 30));
  if (h.getUint32(0, true) !== 0x04034b50) throw new Error('ZIP entry เสีย: ' + ent.name);
  return ent.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
}
async function inflate(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
// whole entry in (usually) one read: header + data together
async function readEntry(zip, ent) {
  checkEntry(ent);
  const guess = 30 + ent.nl + ent.el + 64;
  let buf = await zip.src.read(ent.off, guess + ent.comp);
  let h = dv(buf);
  if (h.getUint32(0, true) !== 0x04034b50) throw new Error('ZIP entry เสีย: ' + ent.name);
  const ds = 30 + h.getUint16(26, true) + h.getUint16(28, true);
  let data;
  if (ds + ent.comp <= buf.length) data = buf.subarray(ds, ds + ent.comp);
  else data = await zip.src.read(ent.off + ds, ent.comp);
  return ent.method === 0 ? data.slice() : inflate(data);
}
// stream an entry (or a whole loose file when ent is null) as decompressed chunks
async function* entryChunks(zip, ent, chunk = 1048576) {
  let start = 0, len = zip.src.size, method = 0;
  if (ent) { checkEntry(ent); start = await entryDataStart(zip, ent); len = ent.comp; method = ent.method; }
  if (method === 0) {
    for (let o = 0; o < len; o += chunk) yield await zip.src.read(start + o, Math.min(chunk, len - o));
    return;
  }
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter(), r = ds.readable.getReader();
  let err = null;
  (async () => {
    try { for (let o = 0; o < len; o += chunk) await w.write(await zip.src.read(start + o, Math.min(chunk, len - o))); await w.close(); }
    catch (e) { err = e; try { await w.abort(e); } catch {} }
  })();
  for (;;) { const { value, done } = await r.read(); if (done) break; yield value; }
  if (err) throw err;
}

// ---------- DBF (dBASE III/IV/FoxPro) ----------
function parseDBF(u8) {
  const d = dv(u8);
  const nrec = d.getUint32(4, true), hlen = d.getUint16(8, true), rlen = d.getUint16(10, true);
  const fields = [];
  let p = 32, fo = 1;
  while (p + 32 <= hlen && u8[p] !== 0x0d) {
    let nm = ''; for (let i = 0; i < 11 && u8[p + i]; i++) nm += String.fromCharCode(u8[p + i]);
    const type = String.fromCharCode(u8[p + 11]), len = u8[p + 16];
    fields.push({ name: nm.trim().toUpperCase(), type, len, off: fo });
    fo += len; p += 32;
  }
  const rows = [];
  for (let r = 0; r < nrec; r++) {
    const base = hlen + r * rlen;
    if (base + rlen > u8.length) break;
    if (u8[base] === 0x2a) continue; // deleted
    const row = {};
    for (const f of fields) {
      const raw = u8.subarray(base + f.off, base + f.off + f.len);
      row[f.name] = TH.decode(raw).replace(/\0/g, '').trim();
    }
    rows.push(row);
  }
  return { fields, rows };
}

function guessFieldMap(fields) {
  const names = fields.map(f => f.name);
  const pick = (...res) => { for (const re of res) { const n = names.find(x => re.test(x)); if (n) return n; } return null; };
  return {
    code: pick(/^CODE$/, /^ID$/, /CODE/, /^NO$/, /SONGID/),
    title: pick(/^TITLE$/, /^NAME$/, /TITLE/, /SONG/, /NAME/),
    artist: pick(/^ARTIST$/, /ARTIST/, /SINGER/),
    type: pick(/^TYPE$/, /TYPE/),
    key: pick(/^KEY$/, /KEY/),
    tempo: pick(/TEMPO/, /BPM/),
    path: pick(/PATH/, /FILE/, /DIR/, /FOLDER/),
    lyric: pick(/LYR/, /FIRST/),
  };
}

// ---------- MIDI: PPQ, total ticks, tempo map ----------
function parseMidiTiming(u8) {
  const d = dv(u8);
  let p = 0;
  // RIFF RMID wrapper
  if (d.getUint32(0) === 0x52494646) { const i = indexOfStr(u8, 'MThd'); if (i > 0) p = i; }
  if (d.getUint32(p) !== 0x4d546864) throw new Error('ไม่ใช่ไฟล์ MIDI');
  const hl = d.getUint32(p + 4), ntr = d.getUint16(p + 10), div = d.getUint16(p + 12);
  const ppq = (div & 0x8000) ? 480 : div;
  p += 8 + hl;
  const tempos = [], chNotes = new Array(16).fill(0); let maxTick = 0; // chNotes = จำนวนโน้ตต่อช่อง
  for (let t = 0; t < ntr && p + 8 <= u8.length; t++) {
    if (d.getUint32(p) !== 0x4d54726b) { break; }
    const len = d.getUint32(p + 4); let q = p + 8; const end = Math.min(u8.length, q + len);
    let tick = 0, rs = 0;
    const vl = () => { let v = 0, b; do { b = u8[q++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80 && q < end); return v; };
    while (q < end) {
      tick += vl();
      let st = u8[q];
      if (st & 0x80) { q++; if (st < 0xf0) rs = st; } else st = rs;
      if (st === 0xff) {
        const type = u8[q++]; const l = vl();
        if (type === 0x51 && l === 3) tempos.push({ tick, us: (u8[q] << 16) | (u8[q + 1] << 8) | u8[q + 2] });
        q += l; if (type === 0x2f) break;
      } else if (st === 0xf0 || st === 0xf7) { const l = vl(); q += l; } // ห้ามเขียน q += vl() เพราะ vl เลื่อน q เองด้วย
      else { const hi = st & 0xf0; if (hi === 0x90 && u8[q + 1]) chNotes[st & 15]++; q += (hi === 0xc0 || hi === 0xd0) ? 1 : 2; }
    }
    if (tick > maxTick) maxTick = tick;
    p += 8 + len;
  }
  tempos.sort((a, b) => a.tick - b.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000 });
  // cumulative seconds
  let sec = 0;
  for (let i = 0; i < tempos.length; i++) {
    if (i > 0) sec += (tempos[i].tick - tempos[i - 1].tick) * tempos[i - 1].us / 1e6 / ppq;
    tempos[i].sec = sec;
  }
  const tickToSec = (tk) => {
    let lo = 0, hi = tempos.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tempos[m].tick <= tk) lo = m; else hi = m - 1; }
    const t = tempos[lo];
    return t.sec + (tk - t.tick) * t.us / 1e6 / ppq;
  };
  return { ppq, maxTick, tempos, tickToSec, chNotes, bpm: Math.round(60e6 / tempos[0].us) || 120 };
}
function indexOfStr(u8, s) {
  outer: for (let i = 0; i < u8.length - s.length; i++) { for (let j = 0; j < s.length; j++) if (u8[i + j] !== s.charCodeAt(j)) continue outer; return i; }
  return -1;
}

// ---------- NCN lyrics (.lyr TIS-620) + cursor (.cur) ----------
function parseLyr(u8) {
  const text = TH.decode(u8);
  const lines = text.split(/\r\n|\n|\r/);
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  return lines;
}

// ไฟล์ .cur บางชุดมีลายเซ็น "!" + base64 ต่อท้าย ถ้านับรวมเป็นจังหวะ เนื้อร้องจะเพี้ยนทั้งเพลง
function trimCurSignature(u8) {
  let p = u8.length;
  while (p > 0 && u8[p - 1] === 0x3d && u8.length - p < 2) p--;
  while (p > 0 && ((u8[p - 1] >= 0x30 && u8[p - 1] <= 0x39) || (u8[p - 1] >= 0x41 && u8[p - 1] <= 0x5a) || (u8[p - 1] >= 0x61 && u8[p - 1] <= 0x7a) || u8[p - 1] === 0x2b || u8[p - 1] === 0x2f)) p--;
  return p > 0 && u8[p - 1] === 0x21 && u8.length - p >= 16 ? u8.subarray(0, p - 1) : u8;
}
// ตำแหน่งในลำดับไม่ลดที่ยาวที่สุด ใช้คัดค่าจังหวะที่กระโดดผิดออก
function risingIdx(c, limit) {
  const tail = [], prev = new Int32Array(c.length).fill(-1), keep = new Uint8Array(c.length);
  for (let i = 0; i < c.length; i++) {
    if (c[i] > limit) continue;
    let lo = 0, hi = tail.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (c[tail[m]] <= c[i]) lo = m + 1; else hi = m; }
    prev[i] = lo ? tail[lo - 1] : -1; tail[lo] = i;
  }
  for (let k = tail.length ? tail[tail.length - 1] : -1; k >= 0; k = prev[k]) keep[k] = 1;
  return keep;
}
// รูปแบบ NCN มาตรฐาน: หัว 4 บรรทัด แล้วแต่ละบรรทัดมี 1 ช่องนำหน้า + 1 ช่องต่อตัวอักษร, tick = ค่า × PPQ / 24
// คืนจังหวะที่เรียงเป็น [ตัวอักษรของบรรทัด…, ช่องคั่น] หรือ null ถ้าไฟล์ไม่เข้ารูปแบบนี้
function fitNcn(lines, cur, timing) {
  if (lines.length <= 4) return null;
  const body = lines.slice(4), need = body.reduce((s, l) => s + l.length + 1, 0);
  const limit = Math.floor(timing.maxTick * 24 / timing.ppq) || Infinity;
  let best = null;
  for (const shift of [1, 2, 0, 3, -1, -2]) {
    const c = (shift < 0 ? new Array(-shift).fill(cur[0] || 0).concat(cur) : cur.slice(shift)).slice(0, need);
    const keep = risingIdx(c, limit);
    let last = 0; for (let i = 0; i < c.length; i++) if (keep[i]) { last = c[i]; break; }
    for (let i = 0; i < c.length; i++) { if (keep[i]) last = c[i]; else c[i] = last; }
    while (c.length < need) c.push(last);
    // คะแนน: ระหว่างบรรทัดควรมีช่วงพักยาวกว่าระหว่างตัวอักษร
    let at = 0, hit = 0, n = 0;
    for (const l of body) {
      const gaps = []; for (let j = 1; j < l.length; j++) gaps.push(c[at + j] - c[at + j - 1]);
      if (l.trim().length > 2) {
        n++; gaps.sort((a, b) => a - b);
        if (c[at + l.length] - c[at + l.length - 1] > Math.max(2, 1.5 * gaps[gaps.length >> 1])) hit++;
      }
      at += l.length + 1;
    }
    const score = n ? hit / n : 0;
    if (!best || score > best.score + (shift < 0 ? 0.1 : 0)) best = { cur: c, score, shift };
    if (best.score > 0.8) break;
  }
  return best.score >= 0.5 ? best : null;
}

// บางชุดเปลี่ยนคำว่า MThd หัวไฟล์ MIDI เป็นคำอื่น (กันเล่นในโปรแกรมอื่น) ส่วนที่เหลือปกติ คืนหัวไฟล์ให้ถูก
function fixMidi(u8) {
  const is = (o, v) => o + 4 <= u8.length && dv(u8).getUint32(o) === v;
  if (is(1, 0x4d546864) && !u8[0]) return u8.slice(1);
  if (!is(0, 0x4d546864) && !is(0, 0x52494646) && is(4, 6)) { const o = u8.slice(); o.set([0x4d, 0x54, 0x68, 0x64]); return o; }
  return u8;
}

// ---------- EMK: ไฟล์เดียวรวม ข้อมูลเพลง + MIDI + เนื้อร้อง + cursor (เข้ารหัส XOR แล้วบีบอัด zlib เป็นส่วน ๆ) ----------
const EMK_KEY = [0xaf, 0xf2, 0x4c, 0x9c, 0xe9, 0xea, 0x99, 0x43];
function emkXor(u8, from, to) { const o = new Uint8Array(Math.max(0, to - from)); for (let i = 0; i < o.length; i++) o[i] = u8[from + i] ^ EMK_KEY[(from + i) & 7]; return o; }
// คลายจนจบสตรีม (ข้อมูลที่เหลือต่อท้ายไม่มีผล)
async function unzlib(u8) {
  const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter(), r = ds.readable.getReader(), parts = [];
  w.write(u8).catch(() => {}); w.close().catch(() => {});
  try { for (;;) { const { value, done } = await r.read(); if (done) break; parts.push(value); } } catch (e) { if (!parts.length) throw e; }
  return VcdToTs.join(parts);
}
async function readEmk(u8) {
  const b = emkXor(u8, 0, u8.length), out = {};
  if (String.fromCharCode(...b.subarray(0, 5)) !== '.SFDS') throw new Error('ไฟล์ EMK แบบนี้ยังไม่รองรับ');
  const at = dv(b).getUint32(34, true);
  for (let p = at; p + 6 < b.length; p++) { // สารบัญ: "SFDS", ชื่อส่วน, ขนาด, ชนิด, ตำแหน่งเริ่ม, ตำแหน่งจบ
    if (b[p] !== 0x53 || b[p + 1] !== 0x46 || b[p + 2] !== 0x44 || b[p + 3] !== 0x53 || b[p + 4] !== 6) continue;
    const n = b[p + 5], name = String.fromCharCode(...b.subarray(p + 6, p + 6 + n)); let q = p + 6 + n; const v = [];
    for (let i = 0; i < 4; i++) { const len = b[q] === 4 ? 4 : b[q] - 1; let x = 0; for (let j = 0; j < len; j++) x += b[q + 1 + j] * 256 ** j; v.push(x); q += 1 + len; }
    if (v[3] > v[2] && v[3] <= b.length) out[name] = await unzlib(b.subarray(v[2], v[3]));
  }
  if (!out.MIDI_DATA) throw new Error('ไฟล์ EMK เสีย');
  return { mid: out.MIDI_DATA, lyr: out.LYRIC_DATA || null, cur: out.CURSOR_DATA || null };
}
// ข้อมูลเพลงอยู่ช่วงต้นไฟล์ ไม่ต้องถอดทั้งไฟล์: [ชื่อ, นักร้อง, คีย์]
async function emkHeader(u8) {
  const h = emkXor(u8, 0, Math.min(u8.length, 2048));
  if (String.fromCharCode(...h.subarray(0, 5)) !== '.SFDS') return null;
  for (let p = 110; p < 600; p++) {
    if (h[p] !== 0x78 || ((h[p] << 8) | h[p + 1]) % 31) continue;
    let t; try { t = TH.decode(await unzlib(h.subarray(p))); } catch { continue; }
    if (!/^CODE=|\nTITLE=/.test(t)) continue;
    const f = k => cleanTxt((t.match(new RegExp('(?:^|\\n)' + k + '=([^\\r\\n]*)')) || [])[1]);
    const key = f('KEY');
    return [f('TITLE').slice(0, 100), f('ARTIST').slice(0, 100), KEY_RE.test(key) ? key : ''];
  }
  return null;
}
// ไฟล์ของหนึ่งเพลง ไม่ว่าจะเป็นชุด .mid/.lyr/.cur หรือ .emk
async function loadMidiSong(zip, g, hint) {
  const midE = pickEntry(g.mid || g.kar, hint);
  if (!midE) {
    const e = pickEntry(g.emk, hint); if (!e) throw new Error('เพลงนี้ไม่มีไฟล์ MIDI');
    const r = await readEmk(await readEntry(zip, e)); return { ...r, mid: fixMidi(r.mid) };
  }
  const lyrE = pickEntry(g.lyr, hint), curE = pickEntry(g.cur, hint), both = lyrE && curE;
  const [mid, lyr, cur] = await Promise.all([readEntry(zip, midE), both ? readEntry(zip, lyrE) : null, both ? readEntry(zip, curE) : null]);
  return { mid: fixMidi(mid), lyr, cur };
}

function buildKaraoke(lines, curU8, timing, opts = {}) {
  curU8 = trimCurSignature(curU8);
  const cur = [];
  for (let i = 0; i + 1 < curU8.length; i += 2) cur.push(curU8[i] | (curU8[i + 1] << 8));
  const fit = opts.header == null && opts.nl == null && !opts.scale ? fitNcn(lines, cur, timing) : null;
  if (fit) { cur.length = 0; for (const v of fit.cur) cur.push(v); opts = { ...opts, header: 4, nl: 1, scale: timing.ppq / 24 }; }
  const N = cur.length;
  // auto-detect header lines (title/artist/key/...) and how many cursor slots each newline uses
  let best = null;
  for (const h of [4, 3, 5, 2]) {
    if (lines.length <= h) continue;
    const body = lines.slice(h);
    const chars = body.reduce((s, l) => s + l.length, 0);
    for (const nl of [2, 1, 0]) {
      const need = chars + nl * body.length;
      const diff = Math.abs(need - N);
      if (!best || diff < best.diff) best = { h, nl, diff };
    }
  }
  if (!best && opts.header == null) return { header: lines, lines: [], debug: { N, header: lines.length } }; // ไม่มีเนื้อร้อง
  const h = opts.header ?? best.h, nl = opts.nl ?? best.nl;
  const body = lines.slice(h);
  // cursor -> tick scale
  const maxCur = cur.reduce((m, v) => Math.max(m, v), 0) || 1;
  let scale = opts.scale;
  if (!scale) {
    const cands = [timing.ppq / 24, timing.ppq / 48, timing.ppq / 96, 1, timing.ppq / 12];
    scale = cands[0];
    const ok = (s) => { const r = maxCur * s / (timing.maxTick || 1); return r > 0.3 && r < 1.08; };
    if (!ok(scale)) { const f = cands.find(ok); if (f) scale = f; }
  }
  const seg = (typeof Intl !== 'undefined' && Intl.Segmenter) ? new Intl.Segmenter('th', { granularity: 'grapheme' }) : null;
  let k = 0;
  const out = [];
  for (const line of body) {
    const times = [];
    for (let j = 0; j < line.length; j++) {
      const v = k < N ? cur[k] : (cur[N - 1] || 0); k++;
      times.push(timing.tickToSec(v * scale));
    }
    k += nl;
    // grapheme clusters (Thai vowels/tone marks stick to their base)
    const clusters = [];
    if (seg) { for (const s of seg.segment(line)) clusters.push({ t: s.segment, s: times[s.index] ?? 0 }); }
    else { for (let j = 0; j < line.length; j++) clusters.push({ t: line[j], s: times[j] }); }
    // enforce monotonic times inside line
    for (let j = 1; j < clusters.length; j++) if (clusters[j].s < clusters[j - 1].s) clusters[j].s = clusters[j - 1].s;
    const nonSpace = clusters.filter(c => c.t.trim());
    out.push({ text: line, clusters, start: nonSpace.length ? nonSpace[0].s : (clusters[0]?.s ?? 0), end: clusters.length ? clusters[clusters.length - 1].s : 0 });
  }
  // fix lines that start before the previous one (bad cursor data)
  for (let i = 1; i < out.length; i++) if (out[i].start < out[i - 1].start) out[i].start = out[i - 1].start;
  return { header: lines.slice(0, h), lines: out, debug: { N, header: h, nl, scale, maxCur, maxTick: timing.maxTick, diff: best ? best.diff : null } };
}


// ---------- VCD .DAT (RIFF CDXA / MPEG-1 PS) -> MPEG-TS for JSMpeg ----------
class VcdToTs {
  constructor() { this.mode = null; this.raw = new Uint8Array(0); this.ps = new Uint8Array(0); this.cc = {}; this.dataLeft = Infinity; this.vid = -1; this.aud = -1; }
  static cat(a, b) { if (!a.length) return b; const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }
  push(chunk) {
    this.raw = VcdToTs.cat(this.raw, chunk);
    if (!this.mode) {
      if (this.raw.length < 64) return new ArrayBuffer(0);
      const r = this.raw, str = (o, n) => String.fromCharCode(...r.subarray(o, o + n));
      if (str(0, 4) === 'RIFF' && str(8, 4) === 'CDXA') {
        // walk chunks to 'data'
        let p = 12; const d = dv(r);
        while (p + 8 <= r.length && str(p, 4) !== 'data') p += 8 + d.getUint32(p + 4, true) + (d.getUint32(p + 4, true) & 1);
        if (p + 8 > r.length) return new ArrayBuffer(0);
        this.dataLeft = d.getUint32(p + 4, true);
        this.raw = this.raw.subarray(p + 8); this.mode = 'sectors';
      } else if (r[0] === 0 && r[1] === 0xff && r[10] === 0xff && r[11] === 0) this.mode = 'sectors';
      else this.mode = 'ps';
    }
    if (this.mode === 'sectors') {
      // 2352-byte CD sectors: sync(12) header(4) subheader(8) data(2324 form 2 / 2048 form 1)
      const r = this.raw, lim = Math.min(r.length, this.dataLeft), parts = [];
      const isSync = (j) => r[j] === 0 && r[j + 1] === 0xff && r[j + 2] === 0xff && r[j + 9] === 0xff && r[j + 10] === 0xff && r[j + 11] === 0;
      let i = 0;
      while (i + 2352 <= lim) {
        if (!isSync(i)) { // damaged rip: bytes missing or extra, find the next sector start
          let j = i + 1; while (j + 12 <= lim && !isSync(j)) j++;
          this.resyncs = (this.resyncs || 0) + 1;
          i = j + 12 <= lim ? j : Math.max(i + 1, lim - 11);
          continue;
        }
        const mpeg = r[i + 24] === 0 && r[i + 25] === 0 && r[i + 26] === 1 && r[i + 27] === 0xba;
        const form2 = (r[i + 18] & 0x20) || mpeg;
        parts.push(r.subarray(i + 24, i + 24 + (form2 ? 2324 : 2048)));
        i += 2352;
      }
      this.raw = r.subarray(i); this.dataLeft -= i;
      let tot = 0; for (const x of parts) tot += x.length;
      const o = new Uint8Array(tot); let q = 0; for (const x of parts) { o.set(x, q); q += x.length; }
      this.ps = VcdToTs.cat(this.ps, o);
    } else { this.ps = VcdToTs.cat(this.ps, this.raw); this.raw = new Uint8Array(0); }
    return this.demux();
  }
  demux() {
    const b = this.ps, out = []; let p = 0;
    const find = (from) => { for (let i = from; i + 3 < b.length; i++) if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1 && b[i + 3] >= 0xb9) return i; return -1; };
    for (;;) {
      if (p + 6 > b.length) break;
      if (!(b[p] === 0 && b[p + 1] === 0 && b[p + 2] === 1 && b[p + 3] >= 0xb9)) { const f = find(p + 1); if (f < 0) { p = Math.max(p, b.length - 3); break; } p = f; continue; }
      const id = b[p + 3];
      if (id === 0xb9) { p += 4; continue; }
      if (id === 0xba) {
        if (p + 14 > b.length) break;
        const m2 = (b[p + 4] & 0xc0) === 0x40; if (m2) this.mpeg2 = true;
        const len = m2 ? 14 + (b[p + 13] & 7) : 12;
        p += len; continue;
      }
      const plen = (b[p + 4] << 8) | b[p + 5];
      if (p + 6 + plen > b.length) break;
      const isV = id >= 0xe0 && id <= 0xef, isA = id >= 0xc0 && id <= 0xdf;
      if (isV && this.vid < 0) this.vid = id;
      if (isA && this.aud < 0) this.aud = id;
      if ((isV && id === this.vid) || (isA && id === this.aud)) {
        const pk = b.subarray(p + 6, p + 6 + plen);
        let q = 0, pts = -1;
        if ((pk[0] & 0xc0) === 0x80) { // MPEG-2 PES
          if (pk[1] & 0x80) pts = VcdToTs.pts(pk, 3);
          q = 3 + pk[2];
        } else { // MPEG-1 PES
          while (q < pk.length && pk[q] === 0xff) q++;
          if ((pk[q] & 0xc0) === 0x40) q += 2;
          if ((pk[q] & 0xf0) === 0x20) { pts = VcdToTs.pts(pk, q); q += 5; }
          else if ((pk[q] & 0xf0) === 0x30) { pts = VcdToTs.pts(pk, q); q += 10; }
          else q += 1;
        }
        if (q < pk.length) this.add(out, isV ? 0x100 : 0x101, isV ? 0xe0 : 0xc0, pts, pk.subarray(q));
      }
      p += 6 + plen;
    }
    this.ps = b.slice(p);
    let tot = 0; for (const x of out) tot += x.length;
    const o = new Uint8Array(tot); let q = 0; for (const x of out) { o.set(x, q); q += x.length; }
    return o.buffer;
  }
  // JSMpeg records a timestamp for every PES, so packets without PTS are merged into the previous one
  add(out, pid, sid, pts, payload) {
    this.pend ||= {};
    const pd = this.pend[pid];
    if (pts < 0) { if (pd) pd.parts.push(payload.slice()); else this.pend[pid] = { sid, pts: -1, parts: [payload.slice()] }; return; }
    if (pd && pd.pts >= 0) out.push(this.emit(pid, pd));
    const parts = pd && pd.pts < 0 ? pd.parts : [];
    parts.push(payload.slice());
    this.pend[pid] = { sid, pts, parts };
  }
  emit(pid, pd) { return this.ts(pid, pd.sid, pd.pts, VcdToTs.join(pd.parts)); }
  static join(parts) { let t = 0; for (const x of parts) t += x.length; const o = new Uint8Array(t); let q = 0; for (const x of parts) { o.set(x, q); q += x.length; } return o; }
  flush() {
    const out = [];
    for (const pid in (this.pend || {})) { const pd = this.pend[pid]; if (pd.pts >= 0) out.push(this.emit(+pid, pd)); }
    this.pend = {};
    return VcdToTs.join(out).buffer;
  }
  static pts(a, o) { return ((a[o] >> 1) & 7) * 1073741824 + ((a[o + 1] << 7) | (a[o + 2] >> 1)) * 32768 + ((a[o + 3] << 7) | (a[o + 4] >> 1)); }
  ts(pid, sid, pts, payload) {
    const hl = pts >= 0 ? 5 : 0;
    const pes = new Uint8Array(9 + hl + payload.length);
    const plen = 3 + hl + payload.length;
    pes.set([0, 0, 1, sid, plen > 0xffff ? 0 : plen >> 8, plen > 0xffff ? 0 : plen & 0xff, 0x80, pts >= 0 ? 0x80 : 0, hl]);
    if (pts >= 0) {
      const hi = Math.floor(pts / 1073741824) & 7, mid = Math.floor(pts / 32768) & 0x7fff, lo = pts & 0x7fff;
      pes.set([0x21 | (hi << 1), mid >> 7, ((mid & 0x7f) << 1) | 1, lo >> 7, ((lo & 0x7f) << 1) | 1], 9);
    }
    pes.set(payload, 9 + hl);
    const n = Math.ceil(pes.length / 184), out = new Uint8Array(n * 188);
    for (let i = 0; i < n; i++) {
      const o = i * 188, chunk = pes.subarray(i * 184, i * 184 + 184);
      const cc = this.cc[pid] = ((this.cc[pid] ?? -1) + 1) & 15;
      out[o] = 0x47; out[o + 1] = (i === 0 ? 0x40 : 0) | (pid >> 8); out[o + 2] = pid & 0xff;
      if (chunk.length === 184) { out[o + 3] = 0x10 | cc; out.set(chunk, o + 4); }
      else {
        out[o + 3] = 0x30 | cc; const af = 183 - chunk.length; out[o + 4] = af;
        if (af > 0) { out[o + 5] = 0; out.fill(0xff, o + 6, o + 5 + af); }
        out.set(chunk, o + 5 + af);
      }
    }
    return out;
  }
}

// ---------- ชื่อเพลงจากไฟล์เนื้อร้อง (.lyr บรรทัด 1 = ชื่อเพลง, 2 = นักร้อง, 3 = คีย์) ----------
const KEY_RE = /^[A-G][#b]?m?$/;
const cleanTxt = s => (s || '').replace(/&(amp;)+/g, '&').replace(/[\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
function lyrHeader(u8) {
  const l = TH.decode(u8.subarray(0, 400)).split(/\r\n|\n|\r/);
  const key = cleanTxt(l[2]);
  return [cleanTxt(l[0]).slice(0, 100), cleanTxt(l[1]).slice(0, 100), KEY_RE.test(key) ? key : ''];
}
// อ่านชื่อเพลงของรายการที่ยังไม่มีชื่อ อ่านไฟล์ที่อยู่ติดกันใน ZIP เป็นก้อนเดียวเพื่อให้เร็ว
// onBatch(อ่านแล้ว, ทั้งหมด, [[song, [ชื่อ, นักร้อง, คีย์]]…]) เรียกหลังจบแต่ละก้อน
async function readLyrNames(zip, idx, songs, onBatch) {
  const todo = [];
  for (const s of songs) { const g = idx.byStem.get(s.stem); const e = g && (pickEntry(g.lyr, s.pathHint) || pickEntry(g.emk, s.pathHint)); if (e && !e.enc) todo.push({ s, e, emk: extOf(e.name) === 'emk' }); }
  todo.sort((a, b) => a.e.off - b.e.off);
  const size = e => 30 + e.nl + e.el + 64 + e.comp;
  for (let i = 0; i < todo.length;) {
    const from = todo[i].e.off; let j = i, end = from;
    while (j < todo.length && j - i < 1000 && todo[j].e.off - end < 65536 && todo[j].e.off + size(todo[j].e) - from < 4194304) { end = todo[j].e.off + size(todo[j].e); j++; }
    if (j === i) { end = from + size(todo[i].e); j = i + 1; }
    const batch = todo.slice(i, j), out = [];
    const buf = await zip.src.read(from, end - from);
    const mem = { src: { read: async (o, n) => buf.subarray(o - from, o - from + n) } };
    for (let k = 0; k < batch.length; k += 64) {
      await Promise.all(batch.slice(k, k + 64).map(async ({ s, e, emk }) => { try { const d = await readEntry(mem, e), h = emk ? await emkHeader(d) : lyrHeader(d); if (h) out.push([s, h]); } catch {} }));
    }
    i = j;
    await onBatch(i, todo.length, out);
  }
}

// ---------- Library index ----------
function stemOf(path) { const b = path.split('/').pop(); const i = b.lastIndexOf('.'); return (i > 0 ? b.slice(0, i) : b).toLowerCase(); }
function extOf(path) { const i = path.lastIndexOf('.'); return i > 0 ? path.slice(i + 1).toLowerCase() : ''; }

const VIDEO_EXT = ['dat', 'mpg', 'mpeg', 'm1v', 'vob'];
function videoTitle(path) {
  const parts = path.split('/'); const file = parts.pop(); const stem = file.replace(/\.[^.]+$/, '');
  let dir = parts.filter(x => !/^(mpegav|mpeg2|video_ts)$/i.test(x)).pop() || '';
  return dir ? dir + ' – ' + stem : stem;
}
function videoSongs(list, prefix) {
  return list.map((v, i) => ({ kind: 'vcd', ent: v.ent || null, src: v.src || null, size: v.size || 0, code: prefix + String(i + 1).padStart(3, '0'),
    title: videoTitle(v.path), artist: 'วิดีโอ VCD', key: '', type: 'VCD', tempo: '', lyric: '', stem: '', pathHint: '', has: ['vcd'] }));
}
function indexZip(zip) {
  const byStem = new Map(); let dbf = null; const sf2 = []; const videos = [];
  for (const e of zip.entries) {
    const ext = extOf(e.name);
    if (ext === 'dbf' && /song/i.test(e.name.split('/').pop())) { if (!dbf || e.size > dbf.size) dbf = e; continue; }
    if (ext === 'sf2' || ext === 'sf3' || ext === 'dls') { sf2.push(e); continue; }
    if (VIDEO_EXT.includes(ext)) { if (e.size > 512 * 1024) videos.push(e); continue; }
    if (!['mid', 'kar', 'lyr', 'cur', 'mp3', 'emk'].includes(ext)) continue;
    const s = stemOf(e.name);
    if (!byStem.has(s)) byStem.set(s, {});
    const g = byStem.get(s);
    (g[ext] ||= []).push(e);
  }
  return { byStem, dbf, sf2, videos };
}

function buildSongList(idx, dbfData) {
  const songs = [];
  if (dbfData && dbfData.rows.length) {
    const m = guessFieldMap(dbfData.fields);
    for (const r of dbfData.rows) {
      const code = m.code ? r[m.code] : '';
      const pathV = m.path ? r[m.path] : '';
      const stem = (pathV ? stemOf(pathV.replace(/\\/g, '/')) : '') || String(code).toLowerCase();
      let g = idx.byStem.get(stem) || idx.byStem.get(String(code).toLowerCase());
      if (!g && /^\d+$/.test(code)) g = idx.byStem.get(String(Number(code)));
      songs.push({
        code: code || stem, title: m.title ? r[m.title] : stem, artist: m.artist ? r[m.artist] : '',
        key: m.key ? r[m.key] : '', type: m.type ? r[m.type] : '', tempo: m.tempo ? r[m.tempo] : '',
        lyric: m.lyric ? r[m.lyric] : '', stem, pathHint: pathV.replace(/\\/g, '/').toLowerCase(),
        has: g ? Object.keys(g) : [],
      });
    }
  } else {
    for (const [stem, g] of idx.byStem) {
      if (!g.mid && !g.kar && !g.mp3 && !g.emk) continue;
      songs.push({ code: stem, title: stem, artist: '', key: '', type: '', tempo: '', lyric: '', stem, pathHint: '', has: Object.keys(g) });
    }
  }
  return songs;
}

function pickEntry(list, hint) {
  if (!list || !list.length) return null;
  if (list.length === 1 || !hint) return list[0];
  const h = hint.replace(/\.[^.\/]+$/, '');
  return list.find(e => e.name.toLowerCase().replace(/\.[^.\/]+$/, '').endsWith(h)) || list[0];
}

// ---------- สารบัญย่อของคลัง MIDI ใน Drive ----------
// บีบสารบัญ .zip กับชื่อเพลงไว้ในไฟล์เล็กไฟล์เดียว จอหลักจึงไม่ต้องอ่านสารบัญเต็ม (20+ MB) และไม่ต้องไล่อ่านชื่อเพลงเอง
// 1 บรรทัด = 1 เพลง: รหัส, ชื่อ, นักร้อง, คีย์, ตำแหน่งไฟล์ (m/l/c/e + ตำแหน่ง.ขนาด.ความยาวหัว เป็นเลขฐาน 36, s = ไม่บีบอัด)
const MIDX_HEAD = 'KKMIDI1', MIDX_KIND = { m: 'mid', l: 'lyr', c: 'cur', e: 'emk' };
async function packMidiIndex(idx, songs) {
  const out = [MIDX_HEAD], cell = x => String(x || '').replace(/[\t\r\n]+/g, ' ');
  for (const s of songs) {
    const g = idx.byStem.get(s.stem); if (!g) continue;
    const mid = pickEntry(g.mid || g.kar, s.pathHint), pos = [];
    for (const [k, e] of mid ? [['m', mid], ['l', pickEntry(g.lyr, s.pathHint)], ['c', pickEntry(g.cur, s.pathHint)]] : [['e', pickEntry(g.emk, s.pathHint)]])
      if (e && !e.enc) pos.push(k + e.off.toString(36) + '.' + e.comp.toString(36) + '.' + (e.nl + e.el).toString(36) + (e.method ? '' : 's'));
    if (!pos.length || !/^[me]/.test(pos[0])) continue;
    out.push([cell(s.stem), s.title === s.stem ? '' : cell(s.title), cell(s.artist), cell(s.key), pos.join(' ')].join('\t'));
  }
  const z = new Blob([out.join('\n')]).stream().pipeThrough(new CompressionStream('gzip'));
  return { u8: new Uint8Array(await new Response(z).arrayBuffer()), n: out.length - 1 };
}
async function openMidiIndex(u8, src) {
  const text = await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const lines = text.split('\n'); if (lines[0] !== MIDX_HEAD) throw new Error('สารบัญเพลง MIDI เสีย');
  const pos = new Map(), songs = [], EMK = ['emk'], NCN = ['mid', 'lyr', 'cur'], MID = ['mid'];
  for (let i = 1; i < lines.length; i++) {
    const [stem, title, artist, key, p] = lines[i].split('\t'); if (!p) continue;
    pos.set(stem, p);
    songs.push({ code: stem, title: title || stem, artist, key, type: '', tempo: '', lyric: '', stem, pathHint: '', has: p[0] === 'e' ? EMK : p.includes(' l') ? NCN : MID });
  }
  const get = stem => {
    const p = pos.get(stem); if (!p) return undefined;
    const g = {};
    for (const x of p.split(' ')) {
      const [o, c, h] = x.slice(1).split('.'), raw = h.endsWith('s'), k = MIDX_KIND[x[0]];
      g[k] = [{ name: stem + '.' + k, off: parseInt(o, 36), comp: parseInt(c, 36), nl: parseInt(raw ? h.slice(0, -1) : h, 36), el: 0, method: raw ? 0 : 8, enc: false }];
    }
    return g;
  };
  return { zip: { src, entries: [] }, idx: { byStem: { get, size: pos.size }, dbf: null, sf2: [], videos: [] }, songs };
}

const KaraokeCore = { b64ToU8, packMidiIndex, openMidiIndex, packFiles, prefetch, PREFETCH, videoSongs, videoTitle, VIDEO_EXT, VcdToTs, BlobSource, DriveSource, gsRun, openZip, readEntry, entryChunks, parseDBF, guessFieldMap, parseMidiTiming, parseLyr, buildKaraoke, indexZip, buildSongList, readLyrNames, loadMidiSong, pickEntry, stemOf, extOf };
if (typeof module !== 'undefined') module.exports = KaraokeCore; else globalThis.KaraokeCore = KaraokeCore;
