/**
 * คาราOK — Google Apps Script
 * - รายชื่อเพลงจาก Google Sheet "SONG.DBF" (แผ่นงาน SONG)
 * - เปิดไฟล์วิดีโอจาก Google Drive ทีละส่วน (VCD .DAT / MPG) หรือผ่านตัวเล่นของ Drive (AVI / WMV)
 * - เพลงจาก YouTube (ค้นหาหรือวางลิงก์) ต่อเข้าคิวเดียวกัน
 * - คิวเพลงกลาง: แขกสแกน QR จองเพลง / ผู้ควบคุม (หลายจอพร้อมกันได้) เลื่อนคิว ข้ามเพลง หยุดชั่วคราว
 * - ไม่ต้องสร้างชีตฐานข้อมูลเพิ่ม: คิวเก็บใน Script Properties + Cache, รายชื่อเพลงอ่านจากชีต SONG.DBF
 *
 * ต้องเปิดบริการ YouTube Data API v3 (ตัวแก้ไข > บริการ + > YouTube Data API v3) — มีใน appsscript.json แล้ว
 *
 * ติดตั้งในบัญชีไหนก็ได้ที่เปิดชีตและโฟลเดอร์วิดีโอได้ (ไม่ต้องคัดลอกวิดีโอ เล่นจากโฟลเดอร์เดิมโดยตรง)
 * ระบบไม่แก้ไขชีตต้นฉบับ: ผลการจับคู่ไฟล์เก็บในไฟล์ "คาราโอเกะ_filemap.json" ใน Drive ของบัญชีที่ติดตั้ง
 *
 * Deploy: Deploy > New deployment > Web app
 *   Execute as: Me   |   Who has access: Anyone
 * แล้วรันฟังก์ชัน showLinks() เพื่อดูลิงก์สำหรับจอหลัก (มีรหัสผู้ดูแล) และลิงก์สำหรับโทรศัพท์
 * แก้โค้ดแล้วต้อง Deploy > Manage deployments > แก้ไข > New version ทุกครั้ง
 */

const SHEET_ID = '163DH2Lmo8ukhqSREwQ3LkB2dMbBhtzGawf1EL1WL2rg';
const SHEET_NAME = 'SONG';
const DEFAULT_FOLDER = 'https://drive.google.com/drive/folders/1aDi-CeE8Jwl9POCwt8ScRtTArVPaZCJn';
const PROPS = PropertiesService.getScriptProperties();
const VIDEO_EXT = ['dat', 'mpg', 'mpeg', 'vob', 'avi', 'wmv', 'mp4', 'mkv', 'mov', 'flv', '3gp', 'webm'];

// ---------------- หน้าเว็บ ----------------
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.terms !== undefined) return termsPage_();
  if (p.shop !== undefined) return shopPage_(p.shop);
  const page = p.admin !== undefined ? 'admin' : (p.room || p.ctl || p.pair) ? 'remote' : 'index';
  return HtmlService.createTemplateFromFile(page).evaluate()
    .setTitle(page === 'admin' ? 'คาราโอเกะ · หน้าแอดมิน' : p.room ? 'จองเพลงคาราโอเกะ' : 'คาราOK')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** ลิงก์จริงที่ลูกค้าเปิด (Deploy ตัวเดียวกันทุกครั้งที่อัปเดต) ใช้เมื่อ Google คืนลิงก์ทดสอบ /dev มาให้ ซึ่งเปิดได้เฉพาะเจ้าของ */
const LIVE_URL = 'https://script.google.com/macros/s/AKfycbx26zjOh5wE0w87snn8EhJuvmM3jPlmL8XBN4qNJNMwnucfWXuu1TJWW4ftKZEaTZog/exec';
/** ลิงก์ของแอปสำหรับส่งต่อ: ต้องเป็น /exec เสมอ และตัดชื่อโดเมนของบัญชีองค์กรออก (/a/macros/โรงเรียน/s/… หรือ /a/โรงเรียน/macros/s/…) ให้เหลือลิงก์กลางที่ทุกคนเปิดได้ */
function appUrl_() {
  const u = String(ScriptApp.getService().getUrl() || '').replace(/^(https:\/\/script\.google\.com)\/a\/(?:macros\/[^\/]+|[^\/]+\/macros)\/s\//, '$1/macros/s/');
  return /\/exec$/.test(u) ? u : LIVE_URL;
}

/** ใช้ในหน้า index: <?!= include('core') ?> */
function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/** รันในตัวแก้ไขสคริปต์ (หลัง Deploy แล้ว) เพื่อดูลิงก์ */
function showLinks() {
  const url = appUrl_();
  Logger.log('ลิงก์สำหรับจอหลัก (เก็บไว้เป็นความลับ):\n' + url + '?key=' + adminKey_());
  Logger.log('หน้าแอดมิน (สร้างลิงก์ขาย ต้องตั้งรหัสผ่านในหน้าตั้งค่าของจอหลักก่อน):\n' + url + '?admin');
  Logger.log('รหัสห้องปัจจุบัน: ' + roomPin_());
  Logger.log('ลิงก์สำหรับโทรศัพท์จะขึ้นเป็น QR Code ในหน้าจอหลัก (ปุ่ม "QR จองเพลง")');
}

// ---------------- ค่าตั้งค่า (อ่านผ่าน Cache เพื่อไม่ให้เกินโควตา Properties วันละ 50,000 ครั้ง) ----------------
function getProp_(k) {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('P_' + k);
  if (hit !== null) return hit === '\u0000' ? null : hit;
  const v = PROPS.getProperty(k);
  cache.put('P_' + k, v === null ? '\u0000' : v, 21600);
  return v;
}
function setProp_(k, v) {
  PROPS.setProperty(k, v);
  CacheService.getScriptCache().put('P_' + k, v, 21600);
}
function delProp_(k) {
  PROPS.deleteProperty(k);
  CacheService.getScriptCache().remove('P_' + k);
}

// ---------------- สิทธิ์ ----------------
function adminKey_() {
  let k = getProp_('ADMIN_KEY');
  if (!k) { k = Utilities.getUuid().replace(/-/g, ''); setProp_('ADMIN_KEY', k); }
  return k;
}
function roomPin_() {
  let p = getProp_('ROOM_PIN');
  if (!p) { p = String(Math.floor(1000 + Math.random() * 9000)); setProp_('ROOM_PIN', p); }
  return p;
}
/** เฉพาะเจ้าของ (ลิงก์จาก showLinks) */
function requireAdmin_(key) {
  if (key && key === adminKey_()) return;
  if (key && String(key).indexOf('S:') === 0 && CacheService.getScriptCache().get('ADM_' + key)) return;
  throw new Error('รหัสผู้ดูแลไม่ถูกต้องหรือหมดเวลา เข้าระบบใหม่อีกครั้ง');
}
// ---------- หน้าแอดมิน (?admin): เข้าด้วยรหัสผ่าน สร้าง/ปิด/ลบลิงก์ขายได้โดยไม่ต้องเปิด Apps Script ----------
function pwHash_(pw, salt) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + pw, Utilities.Charset.UTF_8));
}
/** ตั้งหรือเปลี่ยนรหัสผ่านหน้าแอดมิน (ทำได้จากจอหลักที่เปิดด้วยลิงก์เจ้าของเท่านั้น) */
function setAdminPassword(key, pw) {
  if (!key || key !== adminKey_()) throw new Error('ตั้งรหัสผ่านได้จากจอหลักของเจ้าของเท่านั้น');
  pw = String(pw || '');
  if (pw.length < 6) throw new Error('รหัสผ่านต้องยาวอย่างน้อย 6 ตัว');
  const salt = Utilities.getUuid();
  setProp_('ADMIN_PW', salt + '$' + pwHash_(pw, salt));
  return { link: appUrl_() + '?admin' };
}
function adminInfo(key) {
  requireAdmin_(key);
  return { link: appUrl_() + '?admin', hasPw: !!getProp_('ADMIN_PW') };
}
/** เข้าระบบหน้าแอดมิน → รหัสชั่วคราว (6 ชั่วโมง) ผิดเกิน 5 ครั้งล็อก 15 นาที */
function adminLogin(pw) {
  const cache = CacheService.getScriptCache();
  const bad = +(cache.get('ADM_BAD') || 0);
  if (bad >= 5) throw new Error('ใส่รหัสผิดหลายครั้ง รอ 15 นาทีแล้วลองใหม่');
  const stored = getProp_('ADMIN_PW');
  if (!stored) throw new Error('ยังไม่ได้ตั้งรหัสผ่าน ตั้งได้ที่จอหลักของเจ้าของ: ตั้งค่า > หน้าแอดมิน');
  const i = stored.indexOf('$');
  if (pwHash_(String(pw || ''), stored.slice(0, i)) !== stored.slice(i + 1)) {
    cache.put('ADM_BAD', String(bad + 1), 900);
    throw new Error('รหัสผ่านไม่ถูกต้อง');
  }
  cache.remove('ADM_BAD');
  const tok = 'S:' + Utilities.getUuid().replace(/-/g, '');
  cache.put('ADM_' + tok, '1', 21600);
  return { token: tok, owner: appUrl_() + '?key=' + adminKey_() };
}
function adminLogout(tok) { if (tok) CacheService.getScriptCache().remove('ADM_' + tok); return true; }
// ---------- ลิงก์เพื่อน: แต่ละคนได้ "ห้อง" ของตัวเอง (คิว รหัสห้อง QR แยกกัน) เล่นเพลงจากคลังเดียวกัน ----------
// เพื่อนไม่ได้สิทธิ์เข้า Drive ของเจ้าของ: อ่านได้เฉพาะไฟล์เพลงที่จับคู่ไว้ และอ่านผ่าน Apps Script เท่านั้น
function friends_() { try { return JSON.parse(getProp_('FRIENDS') || '{}'); } catch (e) { return {}; } }
function saveFriends_(f) { setProp_('FRIENDS', JSON.stringify(f)); }
// ---------- ลิงก์ขาย (มีวันหมดอายุ): หมดอายุแล้วลบตัวเอง ไม่มีปุ่มค้นหา YouTube (วางลิงก์/เพลย์ลิสต์แทน ไม่ใช้โควตา) ----------
const MEMBER_DAYS = 30;          // อายุลิงก์สมาชิก (วัน)
// ลิงก์ทดลอง: tr = 1 ยังไม่เคยเปิด (เก็บไว้ให้เปิดได้ TRIAL_WAIT วัน), 2 = เริ่มนับเวลาแล้ว · ใช้ได้เหมือนลิงก์ขายทุกอย่าง
const TRIAL_HOURS = 1, TRIAL_WAIT = 7;
/** เปิดลิงก์ทดลองครั้งแรก = เริ่มนับ TRIAL_HOURS ชั่วโมงตั้งแต่ตอนนี้ */
function trialStart_(id) {
  return withLock_(function () {
    const f = friends_(), x = f[id];
    if (!x) return 0;
    if (x.tr === 1) { x.tr = 2; x.exp = Date.now() + TRIAL_HOURS * 3600000; saveFriends_(f); }
    return x.exp || 0;
  });
}
/** ลิงก์นี้เปิดคลังเพลงใน Drive ได้ไหม (ลิงก์เก่า: เพื่อน = ได้, สมาชิก = ไม่ได้) */
function midiOf_(x) { return x.midi !== false; } // ใช้เพลง MIDI ในเครื่องตัวเองได้ไหม (ลิงก์เก่า = ได้)
function libOf_(x) { return x.lib !== undefined ? !!x.lib : !x.paid; }
function mlibOf_(x) { return !!x.mlib && !!midiLib_().x; } // เปิดคลัง MIDI ใน Drive ของเจ้าของ (ต้องติ๊กเอง ลิงก์เก่า = ไม่ได้)
function alive_(x) { return x.on !== false && !(x.exp && Date.now() >= x.exp); }
/** ถึงเวลาลบทิ้งหรือยัง: ลิงก์ที่หมดเวลาเปิดไม่ได้ แต่เก็บไว้อีก 3 วัน (ทดลอง) หรือ 7 วัน (ลิงก์ขาย) ให้เจ้าของต่ออายุลิงก์เดิมได้ */
function expired_(x) { return !!(x.exp && Date.now() >= x.exp + (x.tr === 2 ? 3 : x.tr ? 0 : 7) * 86400000); }
/** ลบลิงก์ที่หมดอายุ พร้อมคิวของห้องนั้น (ทำลายตัวเอง) */
function purgeExpired_(now) { // now = ลบทันทีไม่รอช่วงต่ออายุ (ใช้ตอนลิงก์เต็ม)
  const gone = function (x) { return expired_(x) || !!(now && x.exp && Date.now() >= x.exp); };
  const f = friends_(); const dead = Object.keys(f).filter(function (id) { return gone(f[id]); });
  if (!dead.length) return;
  const hold = {}; orders_().forEach(function (o) { if (o.st === 'wait' && o.room) hold[o.room] = 1; }); // แจ้งโอนแล้วรออนุมัติ อย่าเพิ่งลบห้อง
  withLock_(function () {
    const g = friends_();
    dead.forEach(function (id) {
      if (!g[id] || !gone(g[id]) || hold[id]) return;
      delete g[id];
      try { PROPS.deleteProperty('KQ_' + id); CacheService.getScriptCache().remove('KQ_' + id); delProp_(lockKey_(id)); delProp_('TV_' + id); } catch (e) { }
    });
    saveFriends_(g);
    // ลบเพลย์ลิสต์ของห้องที่หมดอายุ
    try {
      if (getProp_('LOG_SHEET')) {
        const sh = logTab_('pl'), v = sh.getDataRange().getValues();
        for (let i = v.length - 1; i >= 1; i--) if (dead.indexOf(String(v[i][2])) >= 0 && !hold[String(v[i][2])]) sh.deleteRow(i + 1);
      }
    } catch (e) { }
  });
}
// ---------- ลิงก์ทดลองสาธารณะ (…/exec?try=1): ฝากในเพจได้ ไม่หมดอายุ เปิดพร้อมกันกี่คนก็ได้ ----------
// คิวอยู่ในเครื่องของคนเปิดเอง ไม่ใช้เซิร์ฟเวอร์ · กดปุ่ม QR เมื่อไรจึงเปิดห้องชั่วคราวใน Cache ให้มือถือจองได้
// ห้องชั่วคราวไม่ยุ่งกับลิงก์ลูกค้า (ไม่นับใน 30 ลิงก์ ไม่เขียนชีต ไม่ใช้ล็อกร่วมกัน) ไม่มีเพลงเปลี่ยนเกิน DEMO_IDLE วินาทีก็ปิดเอง
const DEMO_MAX = 10, DEMO_IDLE = 1200; // ห้องที่เปิดจองจากมือถือพร้อมกันได้, วินาทีที่ไม่มีการใช้งานแล้วปิด
function demoMidi_() { const c = demoCfg_(); return c.midi || !!demoPackInfo_(c); } // ใช้เพลง MIDI ได้ (ของตัวเอง หรือชุดตัวอย่าง)
function isDemo_(room) { return /^t[0-9a-f]{16}$/.test(room || ''); }
/** รหัสเครื่อง (T + 32 ตัว) → ชื่อห้อง ซึ่งใช้เป็นรหัสใน QR ของแขกด้วย (ย้อนกลับไปหารหัสเครื่องไม่ได้) */
function demoRoom_(key) {
  if (!/^T[0-9a-f]{32}$/.test(key || '')) return '';
  return 't' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(key)).slice(0, 8).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
/** ห้องชั่วคราวที่เปิดอยู่ { ห้อง: ใช้ล่าสุด } */
function demoLive_() {
  const now = Date.now(), out = {}; let m = {};
  try { m = JSON.parse(CacheService.getScriptCache().get('DEMO') || '{}'); } catch (e) { }
  for (const k in m) if (now - m[k] < DEMO_IDLE * 1000) out[k] = m[k];
  return out;
}
// ชุดเพลงตัวอย่างในตัว (demopack.html) เพลงหมดลิขสิทธิ์ ต้นฉบับ CC0 · build.py เติมบรรทัดนี้จาก tools/sample-pack/pack.zip
const DEMO_PD = { v: 152645397, s: 263147, n: 118 };
/** ค่าตั้งของลิงก์ทดลอง { midi / vcd: ให้เพิ่มไฟล์ของตัวเองได้, pd: ใช้ชุดเพลงตัวอย่างในตัว, p: ชุดของแอดมินใน Drive ใช้แทนชุดในตัว { id, s: ขนาด, n: จำนวนเพลง, name, v } } */
function demoCfg_() {
  let c = {}; try { c = JSON.parse(getProp_('DEMO_CFG') || '{}'); } catch (e) { }
  return { midi: c.midi !== false, vcd: c.vcd !== false, pd: c.pd !== false, p: c.p || null };
}
function demoPackInfo_(c) { return c.p || (c.pd && DEMO_PD.n ? DEMO_PD : null);
}
const DEMO_PACK_MAX = 8 * 1024 * 1024;
/** แอดมิน: ดูหรือแก้ค่าตั้งของลิงก์ทดลอง v = { midi, vcd, songs: มีเพลงตัวอย่าง, pack: ลิงก์ .zip ใน Drive (ว่าง = ใช้ชุดในตัว) } */
function demoSet(key, v) {
  requireAdmin_(key);
  const c = demoCfg_();
  if (v) {
    c.midi = !!v.midi; c.vcd = !!v.vcd; c.pd = !!v.songs;
    if (!c.pd || !String(v.pack || '').trim()) c.p = null;
    else {
      const f = midiCheck(key, v.pack, 'zip');
      if (f.size > DEMO_PACK_MAX) throw new Error('ชุดตัวอย่างต้องไม่เกิน 8 MB (ไฟล์นี้ ' + (f.size / 1048576).toFixed(1) + ' MB) ไม่ต้องใส่ไฟล์ .sf2 ในชุด');
      const stem = {};
      Utilities.unzip(DriveApp.getFileById(f.id).getBlob().setContentType('application/zip')).forEach(function (b) { const m = /([^\/\\]+)\.(mid|kar|emk)$/i.exec(b.getName() || ''); if (m) stem[m[1].toLowerCase()] = 1; });
      const n = Object.keys(stem).length; if (!n) throw new Error('ไม่พบเพลง MIDI (.mid หรือ .emk) ในไฟล์นี้');
      c.p = { id: f.id, s: f.size, n: n, name: f.name.slice(0, 80), v: Date.now() };
    }
    setProp_('DEMO_CFG', JSON.stringify(c));
  }
  const i = demoPackInfo_(c);
  return { midi: c.midi, vcd: c.vcd, songs: c.pd, pack: c.p ? 'https://drive.google.com/file/d/' + c.p.id + '/view' : '', name: c.p ? c.p.name : 'ชุดในตัว', n: i ? i.n : 0 };
}
/** หน้าทดลอง: โหลดชุดเพลงตัวอย่างทั้งไฟล์ (เก็บในเครื่องผู้ลอง โหลดครั้งเดียว) ได้เฉพาะชุดในตัวหรือไฟล์ที่แอดมินเลือกไว้ */
function demoPack() {
  const c = demoCfg_(), p = c.p; if (!demoPackInfo_(c)) throw new Error('ไม่มีเพลงตัวอย่าง');
  if (!p) return include('demopack').replace(/\s+/g, '');
  return Utilities.base64Encode(DriveApp.getFileById(p.id).getBlob().getBytes());
}
/** หน้าทดลองเปิดขึ้นมา: ขอแค่จำนวนเพลงในรายการ ฉบับข้อกำหนด แพ็กเกจ และค่าตั้ง */
function demoHello() {
  const c = catMeta_(), d = demoCfg_(), p = demoPackInfo_(d);
  return { midi: d.midi, vcd: d.vcd, pack: p ? { v: p.v, s: p.s, n: p.n } : null, cat: c.n || 0, catV: c.v || 0, terms: TERMS_VER, packs: packs_().map(function (p) { return { name: p.name, price: p.price }; }) };
}
/** กดปุ่ม QR ในหน้าทดลอง: เปิดห้องชั่วคราวพร้อมคิวที่มีอยู่ในเครื่อง */
function demoOpen(key, v) {
  const room = demoRoom_(key); if (!room) throw new Error('ลิงก์ทดลองไม่ถูกต้อง');
  v = v || {};
  const seen = {}, item = function (it) {
    const x = plClean_([it || {}])[0]; if (!x || (x.src === 'drive' && !localVcd_(x.code))) return null;
    x.qid = String(it.qid || '').replace(/[^\w-]/g, '').slice(0, 12) || Utilities.getUuid().slice(0, 8); x.by = String(it.by || '').slice(0, 30);
    return x;
  };
  return withLock_(function () {
    if (!demoLive_()[room] && Object.keys(demoLive_()).length >= DEMO_MAX) throw new Error('ตอนนี้มีคนทดลองจองจากมือถือเต็มแล้ว ลองใหม่อีกสักครู่ ระหว่างนี้เพิ่มเพลงจากเครื่องนี้ได้ตามปกติ');
    const queue = (v.queue || []).slice(0, 300).map(item).filter(function (x) { return x && !seen[x.code] && (seen[x.code] = 1); });
    return publicState_(saveQ_({ room: room, pin: room, ver: Date.now() % 1000000000, queue: queue, now: v.now ? item(v.now) : null, cfg: v.cfg ? cfgClean_(v.cfg) : null }), 'admin');
  }, room);
}
/** รหัสเครื่องเล่น (ลิงก์ ?key=) → { room, owner, name } หรือ null */
function player_(key) {
  if (!key) return null;
  if (key === adminKey_()) return { room: 'main', owner: true, lib: true, midi: true, own: true, mlib: true, name: '' };
  const tv = tvRoom_(key); if (tv) { // ทีวีที่ต่อด้วยรหัส: เล่นคิวของห้องได้ แต่ไม่ได้สิทธิ์เจ้าของ (หน้าแอดมิน / ID ไฟล์ใน Drive)
    const q = player_(tv === 'main' ? adminKey_() : friends_()[tv].key); if (q) { q.tv = true; q.owner = false; } return q;
  }
  const dm = demoRoom_(key); if (dm) return { room: dm, demo: true, owner: false, name: 'ทดลองใช้', paid: true, lib: false, midi: demoMidi_(), own: false, mlib: false, exp: 0, tr: 0 };
  const f = friends_();
  for (const id in f) if (f[id].key === key && alive_(f[id])) return { room: id, owner: false, name: f[id].name, paid: !!f[id].exp, lib: libOf_(f[id]), midi: midiOf_(f[id]) || mlibOf_(f[id]), own: midiOf_(f[id]), mlib: mlibOf_(f[id]), exp: f[id].exp || 0, tr: f[id].tr || 0 };
  return null;
}
function requirePlayer_(key) {
  const p = player_(key);
  if (!p) {
    const f = friends_(), over = Object.keys(f).some(function (id) { return f[id].key === key && f[id].on !== false && f[id].tr === 2; });
    try { purgeExpired_(); } catch (e) { }
    if (over) throw new Error('หมดเวลาทดลองแล้ว ลิงก์นี้ใช้ไม่ได้แล้ว');
    throw new Error('ลิงก์นี้ใช้ไม่ได้แล้ว (หมดอายุ หรือเจ้าของปิดลิงก์) ขอลิงก์ใหม่จากเจ้าของ');
  }
  return p;
}
function roomPinOf_(room) { return isDemo_(room) ? room : room === 'main' ? roomPin_() : String((friends_()[room] || {}).pin || ''); }
/** cred = {key} (เครื่องเล่น/ผู้ควบคุม) หรือ {pin} (แขก) → { role: 'admin'|'guest', room, owner } */
function requireRoom_(cred) {
  cred = cred || {};
  if (cred.key) { const p = player_(cred.key); if (p) return { role: 'admin', room: p.room, demo: !!p.demo, owner: p.owner, paid: !!p.paid, lib: !!p.lib, midi: !!p.midi }; }
  if (cred.pin) {
    const pin = String(cred.pin);
    if (isDemo_(pin)) return { role: 'guest', room: pin, demo: true, owner: false, paid: true, lib: false, midi: demoMidi_() };
    if (pin === roomPin_()) return { role: 'guest', room: 'main', owner: false, lib: true, midi: true };
    const f = friends_();
    for (const id in f) if (alive_(f[id]) && String(f[id].pin) === pin) return { role: 'guest', room: id, owner: false, paid: !!f[id].exp, lib: libOf_(f[id]), midi: midiOf_(f[id]) || mlibOf_(f[id]) };
  }
  const g = friends_(); // ห้องที่หมดเวลา: บอกแค่ว่าหมดเวลา ไม่ส่งข้อมูลห้องออกไป
  for (const id in g) if (g[id].on !== false && !alive_(g[id]) && (cred.key ? g[id].key === cred.key : cred.pin && String(g[id].pin) === String(cred.pin))) throw new Error('ห้องนี้หมดเวลาแล้ว จองเพลงเพิ่มไม่ได้ ถามเจ้าของห้องได้เลย');
  throw new Error('รหัสห้องไม่ถูกต้องหรือถูกเปลี่ยนแล้ว ให้สแกน QR ใหม่');
}
function newFriendPin_() {
  const used = {}; const f = friends_();
  for (const id in f) used[f[id].pin] = 1;
  let p;
  do { p = String(Math.floor(100000 + Math.random() * 900000)); } while (used[p]);
  return p;
}
/** เจ้าของ: รายชื่อลิงก์เพื่อน */
function friendList(key) {
  requireAdmin_(key);
  purgeExpired_();
  return friendList_();
}
function friendList_() {
  const f = friends_(), exec = appUrl_();
  return Object.keys(f).map(function (id) {
    const x = f[id];
    return { id: id, name: x.name, on: x.on !== false, created: x.created, link: exec + '?key=' + x.key,
      paid: !!x.exp, lib: libOf_(x), midi: midiOf_(x), mlib: !!x.mlib, exp: x.exp || 0, trial: x.tr || 0, tm: x.tm && x.tm.v === TERMS_VER ? x.tm.t : 0, days: x.exp ? Math.max(0, Math.ceil((x.exp - Date.now()) / 86400000)) : 0 };
  }).sort(function (a, b) { return a.created - b.created; });
}
/**
 * opt = { days: จำนวนวัน (0 = ไม่หมดอายุ), lib: true = เปิดคลังเพลงใน Drive ได้, trial: true = ลิงก์ทดลอง TRIAL_HOURS ชั่วโมง }
 * (แบบเก่า: 'member' = 30 วัน เฉพาะ YouTube, อื่น ๆ = ไม่หมดอายุ เปิดคลังได้)
 */
function friendAdd(key, name, opt) {
  if (typeof opt !== 'object' || !opt) opt = opt === 'member' ? { days: MEMBER_DAYS, lib: false } : { days: 0, lib: true };
  const days = Math.max(0, Math.min(3650, Math.floor(+opt.days || 0)));
  requireAdmin_(key);
  name = String(name || '').trim().slice(0, 30);
  if (!name) throw new Error('ใส่ชื่อก่อน');
  purgeExpired_();
  if (Object.keys(friends_()).length >= 30) purgeExpired_(true);
  return withLock_(function () {
    const f = friends_();
    if (Object.keys(f).length >= 30) throw new Error('มีลิงก์ที่ยังใช้งานครบ 30 ลิงก์แล้ว ลบลิงก์ที่ไม่ใช้ก่อน (ลิงก์ที่หมดอายุจะถูกลบเอง)');
    const id = 'f' + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    f[id] = { name: name, key: Utilities.getUuid().replace(/-/g, ''), pin: newFriendPin_(), on: true, created: Date.now() };
    f[id].lib = !!opt.lib;
    f[id].midi = opt.midi !== false;
    if (opt.mlib) f[id].mlib = true;
    if (opt.trial) { f[id].tr = 1; f[id].exp = Date.now() + TRIAL_WAIT * 86400000; }
    else if (days) f[id].exp = Date.now() + days * 86400000;
    saveFriends_(f);
    return friendList_();
  });
}
/** เปิด/ปิดลิงก์ (ปิด = เพื่อนเข้าไม่ได้ชั่วคราว) */
function friendSet(key, id, on) {
  requireAdmin_(key);
  return withLock_(function () {
    const f = friends_(); if (!f[id]) throw new Error('ไม่พบลิงก์นี้');
    f[id].on = !!on; saveFriends_(f);
    return friendList_();
  });
}
/**
 * แก้ลิงก์ที่สร้างไปแล้ว (ลิงก์ คิว และ QR ของลูกค้าไม่เปลี่ยน) ส่งมาเฉพาะที่จะแก้
 * opt = { name, exp: เวลาหมดอายุ (มิลลิวินาที, 0 = ไม่หมดอายุ), lib: คลัง VCD ใน Drive, mlib: คลัง MIDI ใน Drive, midi: MIDI ของลูกค้าเอง, buy: เปลี่ยนลิงก์ทดลองเป็นกี่วัน }
 */
function friendOpt(key, id, opt) {
  requireAdmin_(key);
  opt = opt || {};
  return withLock_(function () {
    const f = friends_(); if (!f[id]) throw new Error('ไม่พบลิงก์นี้');
    if (opt.midi !== undefined) f[id].midi = !!opt.midi;
    if (opt.lib !== undefined) f[id].lib = !!opt.lib;
    if (opt.mlib !== undefined) { if (opt.mlib) f[id].mlib = true; else delete f[id].mlib; }
    if (opt.name !== undefined) {
      const name = String(opt.name || '').trim().slice(0, 30);
      if (!name) throw new Error('ใส่ชื่อก่อน');
      f[id].name = name;
    }
    if (opt.exp !== undefined) {
      const t = Math.floor(+opt.exp || 0);
      if (t && t <= Date.now()) throw new Error('วันหมดอายุต้องเป็นวันนี้หรือวันข้างหน้า');
      if (f[id].lib === undefined) f[id].lib = libOf_(f[id]);
      delete f[id].tr; // กำหนดวันเอง = ไม่ใช่ลิงก์ทดลองแล้ว
      if (t) f[id].exp = Math.min(t, Date.now() + 3650 * 86400000); else delete f[id].exp;
    }
    if (opt.buy && f[id].tr) { delete f[id].tr; f[id].exp = Date.now() + Math.max(1, Math.min(3650, Math.floor(+opt.buy || 0))) * 86400000; }
    saveFriends_(f);
    const st = loadQ_(id); saveQ_(st); // ให้ทุกจอของห้องเห็นการเปลี่ยนทันที
    return friendList_();
  });
}
/** ลบลิงก์ถาวร (ลิงก์เดิมใช้ไม่ได้อีก ถ้าสร้างใหม่จะได้ลิงก์ใหม่) */
function friendDel(key, id) {
  requireAdmin_(key);
  return withLock_(function () {
    const f = friends_(); delete f[id]; saveFriends_(f);
    try { PROPS.deleteProperty('KQ_' + id); CacheService.getScriptCache().remove('KQ_' + id); delProp_(lockKey_(id)); delProp_('TV_' + id); } catch (e) { }
    return friendList_();
  });
}
/** เพื่อนอ่านได้เฉพาะไฟล์เพลงที่อยู่ในคลัง */
/**
 * แปลงรหัสไฟล์ที่หน้าเว็บส่งมา → file ID จริงใน Drive
 * เจ้าของ: ใช้ file ID ตรง ๆ | ลิงก์อื่น: หน้าเว็บมีแค่ "@รหัสเพลง" ไม่เคยเห็น file ID หรือลิงก์ Drive
 */
function fileOf_(p, id) {
  id = String(id || '');
  const m = MIDI_IDS.indexOf(id) < 0 ? null : midiLib_()[id.slice(6)];
  if (m && p.mlib) return m.id;
  if (p.owner) return id;
  if (MIDI_IDS.indexOf(id) >= 0) throw new Error('ลิงก์นี้ไม่ได้เปิดคลัง MIDI');
  if (!p.lib) throw new Error('ลิงก์นี้เล่นได้เฉพาะเพลงจาก YouTube');
  if (id.charAt(0) !== '@') throw new Error('ไฟล์นี้ไม่ได้อยู่ในคลังเพลง');
  const code = id.slice(1), cache = CacheService.getScriptCache(), ck = 'FID_' + Utilities.base64EncodeWebSafe(code);
  let fid = cache.get(ck);
  if (!fid) {
    fid = (loadMap_() || {})[code] || '';
    if (!fid) songsWithFiles_().some(function (r) { if (norm_(r[0]) === code && r[5]) { fid = r[5]; return true; } return false; });
    if (!fid) throw new Error('ไฟล์นี้ไม่ได้อยู่ในคลังเพลง');
    cache.put(ck, fid, 21600);
  }
  return fid;
}

// ---------------- ข้อกำหนดการใช้งาน ----------------
// แก้ข้อความแล้วเปลี่ยน TERMS_VER ด้วย ลูกค้าทุกห้องจะถูกขอให้กดรับทราบใหม่ · อ่านได้โดยไม่ต้องมีลิงก์ห้องที่ …/exec?terms
const TERMS_VER = '2026-12-23 (2)';
const TERMS = [
  ['คุณจ่ายค่าอะไร', ['ค่าบริการเป็นค่าใช้ระบบจัดคิวเพลงตามจำนวนวันที่ตกลงกัน ไม่ใช่การซื้อเพลง วิดีโอ หรือสิทธิ์ในเพลง', 'ถ้าโอนเงินในหน้าสั่งซื้อ ห้องจะเปิดหลังผู้ขายตรวจพบยอดโอนแล้ว', 'ลิงก์ไม่ต่ออายุอัตโนมัติ เมื่อลิงก์หมดอายุ คิวและเพลย์ลิสต์ของห้องจะถูกลบ']],
  ['เพลงจาก YouTube', ['วิดีโอเล่นผ่านตัวเล่นของ YouTube การใช้แอปนี้ถือว่าคุณตกลงตามข้อกำหนดในการให้บริการของ YouTube ด้วย', 'อาจมีโฆษณา และบางคลิปอาจถูกเจ้าของลบหรือปิดได้ทุกเมื่อ จึงรับประกันไม่ได้ว่าจะมีทุกเพลง', 'ห้ามดาวน์โหลดหรือบันทึกคลิป และห้ามปิดกั้นโฆษณาหรือส่วนใดของตัวเล่น', 'แอปนี้ไม่ใช่บริการของ YouTube, Google หรือค่ายเพลงใด']],
  ['ลิขสิทธิ์เพลง', ['เพลง เนื้อร้อง และวิดีโอเป็นของเจ้าของลิขสิทธิ์ การใช้แอปไม่ได้ให้สิทธิ์ใด ๆ ในงานเหล่านั้น', 'ใช้ร้องส่วนตัวกับครอบครัวและเพื่อน ไม่ใช่เพื่อการค้า']],
  ['ร้านค้า งานที่เก็บเงิน หรือที่สาธารณะ', ['ข้อกำหนดของ YouTube ไม่อนุญาตให้ฉายวิดีโอต่อสาธารณะหรือใช้เชิงพาณิชย์', 'การเปิดเพลงในร้านหรือที่สาธารณะต้องได้รับอนุญาตจากเจ้าของลิขสิทธิ์ก่อน สอบถามกรมทรัพย์สินทางปัญญา สายด่วน 1368', 'ร้านที่ให้บริการคาราโอเกะอาจต้องมีใบอนุญาตประกอบกิจการ สอบถามหน่วยงานในพื้นที่', 'ค่าบริการของแอปไม่รวมค่าลิขสิทธิ์หรือใบอนุญาตเหล่านี้ ผู้ใช้ต้องขอเอง']],
  ['ไฟล์เพลงของคุณเอง', ['ถ้าเพิ่มไฟล์ MIDI เอง ใช้เฉพาะไฟล์ที่คุณมีสิทธิ์ใช้ ไฟล์อยู่ในเครื่องของคุณ ไม่ได้ส่งมาที่ระบบ']],
  ['การใช้ลิงก์', ['ลิงก์จอหลักคุมห้องของคุณได้ อย่าส่งต่อหรือขายต่อ ให้แขกใช้ QR จองเพลงแทน', 'ถ้าใช้ผิดกฎหมายหรือละเมิดสิทธิ์ผู้อื่น ผู้ขายอาจปิดลิงก์ได้']],
  ['ข้อมูลส่วนบุคคล', ['ระบบเก็บชื่อห้อง ชื่อที่แขกพิมพ์ รหัสสุ่มประจำเครื่อง คิว เพลย์ลิสต์ และประวัติการร้อง เพื่อจัดคิวและแสดงเพลงที่ร้องบ่อย เก็บในบัญชี Google ของผู้ขาย', 'เมื่อแจ้งโอน ระบบเก็บชื่อบัญชีที่โอน เวลาโอน แพ็กเกจ ยอด และรูปสลิปที่แนบ เพื่อให้ผู้ขายตรวจสอบเท่านั้น และลบหลังตรวจแล้วประมาณ 30 วัน', 'ประวัติการร้องเก็บไว้จนกว่าผู้ขายจะลบ ขอดูหรือขอลบได้โดยติดต่อผู้ขาย แขกใช้ชื่อเล่นแทนชื่อจริงได้', 'แอปใช้บริการ YouTube API และตัวเล่นของ YouTube ซึ่ง Google อาจเก็บข้อมูลตามนโยบายความเป็นส่วนตัวของ Google']],
  ['ติดต่อและแจ้งละเมิดลิขสิทธิ์', ['ติดต่อผู้ขาย: {ติดต่อ}', 'ถ้าข้อกำหนดเปลี่ยน แอปจะขอให้กดรับทราบใหม่']]
];
const TERMS_LINKS = [['ข้อกำหนดของ YouTube', 'https://www.youtube.com/t/terms'], ['นโยบายความเป็นส่วนตัวของ Google', 'https://policies.google.com/privacy']];
/** ข้อความล่าสุด (ทุกหน้าใช้ชุดเดียวกัน) */
function termsText() {
  const c = getProp_('SHOP_CONTACT') || 'ช่องทางแชตที่ส่งลิงก์นี้ให้คุณ';
  return { ver: TERMS_VER, items: TERMS.map(function (x) { return [x[0], x[1].map(function (t) { return t.replace('{ติดต่อ}', c); })]; }), links: TERMS_LINKS };
}
function htmlEsc_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function termsPage_() {
  const h = htmlEsc_;
  const t = termsText();
  return HtmlService.createHtmlOutput('<!DOCTYPE html><html lang="th"><head><base target="_blank"><style>body{margin:0;background:#0c0b1d;color:#eceaff;font:16px/1.65 system-ui,"Noto Sans Thai",sans-serif}main{max-width:640px;margin:0 auto;padding:24px 18px 48px}h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;color:#ffd23f;margin:22px 0 4px}ul{margin:0;padding-left:20px}li{margin:4px 0}a{color:#5ee0ff}small{color:#9a97c4}</style></head><body><main><h1>ข้อกำหนดการใช้งาน คาราOK</h1><small>ฉบับวันที่ ' + h(t.ver) + '</small>'
    + t.items.map(function (x) { return '<h2>' + h(x[0]) + '</h2><ul>' + x[1].map(function (l) { return '<li>' + h(l) + '</li>'; }).join('') + '</ul>'; }).join('')
    + '<p>' + t.links.map(function (l) { return '<a href="' + h(l[1]) + '" rel="noopener">' + h(l[0]) + '</a>'; }).join(' · ') + '</p></main></body></html>')
    .setTitle('ข้อกำหนดการใช้งาน คาราOK').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
/** ผู้ซื้อกดรับทราบจากจอหลัก: จำวันที่และฉบับไว้กับลิงก์ */
function termsOk(key, ver) {
  const p = requirePlayer_(key);
  if (p.demo) return true;
  if (p.owner) return true;
  if (ver !== TERMS_VER) throw new Error('ข้อกำหนดเพิ่งเปลี่ยน โหลดหน้าใหม่แล้วอ่านอีกครั้ง');
  return withLock_(function () {
    const f = friends_(); if (!f[p.room]) throw new Error('ไม่พบลิงก์นี้');
    f[p.room].tm = { v: ver, t: Date.now() }; saveFriends_(f);
    return true;
  });
}
/** แอดมิน: ข้อมูลร้านในข้อกำหนดและหน้าขาย (ไม่ส่งค่า = อ่านอย่างเดียว) v = { contact, url, packs, pp, ppName, mail } */
function shopContact(key, v) {
  requireAdmin_(key);
  if (typeof v === 'string') v = { contact: v };
  if (v) {
    const url = v.url === undefined ? undefined : String(v.url).trim().slice(0, 300);
    if (url && !/^https:\/\/[^\s"'<>]+$/.test(url)) throw new Error('ลิงก์สั่งซื้อต้องขึ้นต้นด้วย https://');
    const pp = v.pp === undefined ? undefined : String(v.pp).replace(/[\s-]/g, '');
    if (pp && !/^(0\d{9}|\d{13}|\d{15})$/.test(pp)) throw new Error('พร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก เลขผู้เสียภาษี 13 หลัก หรือ e-Wallet 15 หลัก');
    const mail = v.mail === undefined ? undefined : String(v.mail).trim().slice(0, 120);
    if (mail && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(mail)) throw new Error('อีเมลไม่ถูกต้อง');
    if (pp !== undefined) setProp_('SHOP_PP', pp);
    if (mail !== undefined) setProp_('SHOP_MAIL', mail);
    if (v.ppName !== undefined) setProp_('SHOP_PPNAME', String(v.ppName).trim().slice(0, 80));
    if (v.tv !== undefined) {
      const tv = String(v.tv).trim().slice(0, 200);
      if (tv && !/^https:\/\/[^\s"'<>]+$/.test(tv)) throw new Error('ลิงก์สั้นต้องขึ้นต้นด้วย https://');
      if (/[?&](key|ctl)=/.test(tv)) throw new Error('ลิงก์นี้มีรหัสห้อง ใช้ลิงก์ที่ลงท้ายด้วย ?tv เท่านั้น');
      setProp_('SHOP_TV', tv);
    }
    if (v.contact !== undefined) setProp_('SHOP_CONTACT', String(v.contact).trim().slice(0, 120));
    if (url !== undefined) setProp_('SHOP_URL', url);
    if (v.packs !== undefined) setProp_('SHOP_PACKS', String(v.packs).split('\n').map(function (s) { return s.trim().slice(0, 80); }).filter(String).slice(0, 8).join('\n'));
  }
  const exec = appUrl_();
  return { contact: getProp_('SHOP_CONTACT') || '', url: getProp_('SHOP_URL') || '', packs: getProp_('SHOP_PACKS') || '', pp: getProp_('SHOP_PP') || '', ppName: getProp_('SHOP_PPNAME') || '', mail: getProp_('SHOP_MAIL') || '', bad: packs_().filter(function (p) { return !p.ok; }).map(function (p) { return p.name; }), link: exec + '?terms', shop: exec + '?shop', tv: getProp_('SHOP_TV') || '', tvLink: exec + '?tv' };
}

// ---------------- หน้าขาย (ขึ้นหลังหมดเวลาทดลอง และเปิดตรง ๆ ได้ที่ …/exec?shop) ----------------
// หน้าจออยู่ใน shop.html · ลูกค้าเลือกแพ็กเกจ โอนด้วย QR พร้อมเพย์ แล้วแจ้งโอน → แอดมินเช็กเงินเข้าเอง แล้วกดอนุมัติ
const ORD_WAIT_MAX = 30, ORD_HOUR_MAX = 20, ORD_KEEP = 30, ORD_WAIT_KEEP = 14; // รออนุมัติพร้อมกัน, แจ้งโอนต่อชั่วโมง, วันที่เก็บหลังตรวจ, วันที่เก็บถ้ายังไม่ตรวจ
/** "30 วัน = 39 บาท" → { name, price, days, amt, ok } · ok = สั่งซื้อในหน้าได้ (รู้จำนวนวันและราคา) */
function packs_() {
  const num = function (s) { return s.replace(/[๐-๙]/g, function (c) { return String(c.charCodeAt(0) - 0x0E50); }).replace(/(\d),(?=\d)/g, '$1'); };
  return (getProp_('SHOP_PACKS') || '').split('\n').filter(String).map(function (s) {
    const i = s.indexOf('='), name = (i < 0 ? s : s.slice(0, i)).trim(), price = i < 0 ? '' : s.slice(i + 1).trim();
    const d = num(name).match(/(\d+)\s*(วัน|เดือน|ปี)/), a = num(price).match(/^\D*(\d+(?:\.\d{1,2})?)\D*$/);
    const days = d ? Math.min(3650, +d[1] * (d[2] === 'ปี' ? 365 : d[2] === 'เดือน' ? 30 : 1)) : 0, amt = a ? +a[1] : 0;
    return { name: name, price: price, days: days, amt: amt, ok: days > 0 && amt > 0 };
  });
}
function pack_(name, amt) {
  const p = packs_().filter(function (x) { return x.ok && x.name === name && x.amt === +amt; })[0];
  if (!p) throw new Error('แพ็กเกจหรือราคาเพิ่งเปลี่ยน โหลดหน้าใหม่แล้วเลือกอีกครั้ง');
  return p;
}
function shopInfo() {
  return { packs: packs_(), pay: !!getProp_('SHOP_PP'), payName: getProp_('SHOP_PPNAME') || '', contact: getProp_('SHOP_CONTACT') || '', url: getProp_('SHOP_URL') || '', terms: appUrl_() + '?terms' };
}
/** slip = รหัสแนบสลิป (จาก QR บนจอที่แจ้งโอนไว้แล้ว) เปิดเป็นหน้าแนบสลิปอย่างเดียว */
function shopPage_(slip) {
  const sk = /^[0-9a-f]{32}$/.test(slip || '') ? slip : '';
  return HtmlService.createHtmlOutput('<!DOCTYPE html><html lang="th"><head><base target="_blank"><style>:root{color-scheme:dark}body{margin:0;background:#0c0b1d;color:#eceaff;font:16px/1.6 system-ui,"Noto Sans Thai",sans-serif}main{max-width:440px;margin:0 auto;padding:28px 18px 48px}</style></head><body><div style="max-width:440px;margin:0 auto;padding:10px 18px 0;text-align:right"><button id="langBtn" data-noi style="font:inherit;font-size:14px;min-height:44px;padding:0 12px;color:#9a97c4;background:none;border:0;cursor:pointer">EN</button></div><main id="shop" style="padding-top:0"></main>' + include('i18n') + include('shop') + '<script>langBtn.onclick=function(){KKLang.set(KKLang.on()?"":"en");try{localStorage.setItem("kk.lang",KKLang.on()?"en":"th")}catch(e){}};try{KKLang.set(localStorage.getItem("kk.lang"))}catch(e){}KKShop.open(document.getElementById("shop"),{slip:"' + sk + '"});</script></body></html>')
    .setTitle('คาราOK').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
/** ข้อความใน QR พร้อมเพย์ (มาตรฐาน EMVCo) id = เบอร์มือถือ 10 หลัก / เลขผู้เสียภาษี 13 หลัก / e-Wallet 15 หลัก */
function ppPayload_(id, amt) {
  const f = function (t, v) { return t + ('0' + v.length).slice(-2) + v; };
  const acc = id.length === 10 ? f('01', '0066' + id.slice(1)) : id.length === 13 ? f('02', id) : f('03', id);
  const s = f('00', '01') + f('01', '12') + f('29', f('00', 'A000000677010111') + acc) + f('58', 'TH') + f('53', '764') + f('54', (+amt).toFixed(2)) + '6304';
  let c = 0xFFFF;
  for (let i = 0; i < s.length; i++) { c ^= s.charCodeAt(i) << 8; for (let k = 0; k < 8; k++) c = (c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1) & 0xFFFF; }
  return s + ('000' + c.toString(16).toUpperCase()).slice(-4);
}
function orderQr(name, amt) {
  const id = getProp_('SHOP_PP'); if (!id) throw new Error('ร้านยังไม่ได้เปิดรับโอนในหน้านี้');
  return ppPayload_(id, pack_(name, amt).amt);
}
// 1 รายการ = 1 ค่าใน Script Properties: { id, tok, t, st: wait|ok|no, name, days, amt, payer, at, room, rn: ชื่อห้อง, key: ลิงก์เดิม, done, sk: รหัสแนบสลิป, sf: ไฟล์สลิป, sh: ลายนิ้วมือรูป, sc: แนบไปกี่ครั้ง }
function orders_() {
  const now = Date.now(), out = [];
  PROPS.getKeys().forEach(function (k) {
    if (k.indexOf('ORD_') !== 0) return;
    let o = null; try { o = JSON.parse(PROPS.getProperty(k)); } catch (e) { }
    if (!o || now > (o.st === 'wait' ? o.t + ORD_WAIT_KEEP * 86400000 : o.done + ORD_KEEP * 86400000)) { PROPS.deleteProperty(k); if (o && o.sf) slipDel_(o.sf); return; }
    out.push(o);
  });
  return out.sort(function (a, b) { return a.t - b.t; });
}
function orderPut_(o) { PROPS.setProperty('ORD_' + o.id, JSON.stringify(o)); }
// สลิป: เก็บในโฟลเดอร์ส่วนตัวใน Drive ของเจ้าของ ลบถาวรพร้อมรายการแจ้งโอน
const SLIP_MAX = 1000000, SLIP_TRY = 5;
function slipBytes_(url) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/.exec(String(url || ''));
  if (!m || m[1].length > SLIP_MAX * 4 / 3 + 4) throw new Error('รูปสลิปใช้ไม่ได้ ลองใช้ภาพหน้าจอของสลิป');
  const b = Utilities.base64Decode(m[1]);
  if (b.length < 100 || (b[0] & 255) !== 255 || (b[1] & 255) !== 216) throw new Error('รูปสลิปใช้ไม่ได้ ลองใช้ภาพหน้าจอของสลิป');
  return b;
}
function slipDir_() {
  const id = getProp_('SLIP_DIR');
  if (id) try { const d = DriveApp.getFolderById(id); if (!d.isTrashed()) return d; } catch (e) { }
  const d = DriveApp.createFolder('คาราโอเกะ_สลิป'); setProp_('SLIP_DIR', d.getId()); return d;
}
function slipDel_(id) {
  try {
    const r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id), { method: 'delete', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }).getResponseCode();
    if (r >= 300 && r !== 404) DriveApp.getFileById(id).setTrashed(true);
  } catch (e) { console.warn('ลบสลิปไม่ได้: ' + e.message); }
}
function slipSave_(sk, bytes) {
  const mine = function () { const o = orders_().filter(function (x) { return x.sk === sk && x.st === 'wait'; })[0]; if (!o) throw new Error('รายการนี้ตรวจแล้วหรือหมดอายุแล้ว'); if ((o.sc || 0) >= SLIP_TRY) throw new Error('แนบสลิปหลายครั้งเกินไป ทักร้านได้เลย'); return o; };
  const o0 = mine(), sh = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  if (o0.sf && o0.sh === sh) return;
  const file = slipDir_().createFile(Utilities.newBlob(bytes, 'image/jpeg', 'slip-' + o0.id + '.jpg')).getId();
  let old = '';
  try { withLock_(function () { const o = mine(); old = o.sf || ''; o.sf = file; o.sh = sh; o.sc = (o.sc || 0) + 1; orderPut_(o); }); } catch (e) { slipDel_(file); throw e; }
  if (old) slipDel_(old);
}
/** ลูกค้าแนบสลิปเพิ่มหรือเปลี่ยนรูป (จากเครื่องเดิม หรือมือถือที่สแกน QR) */
function orderSlip(sk, url) {
  if (!/^[0-9a-f]{32}$/.test(sk || '')) throw new Error('ไม่พบรายการแจ้งโอน');
  slipSave_(sk, slipBytes_(url)); return true;
}
/** แอดมินเปิดดูสลิป */
function orderSlipGet(key, id) {
  requireAdmin_(key);
  const o = orders_().filter(function (x) { return x.id === id; })[0];
  if (!o || !o.sf) throw new Error('ยังไม่มีสลิป');
  return 'data:image/jpeg;base64,' + Utilities.base64Encode(DriveApp.getFileById(o.sf).getBlob().getBytes());
}
/** ลูกค้าแจ้งโอน (ไม่ต้องมีลิงก์ก็ได้) → รหัสลับไว้เปิดดูผล */
function orderNew(v) {
  v = v || {};
  if (!getProp_('SHOP_PP')) throw new Error('ร้านยังไม่ได้เปิดรับโอนในหน้านี้');
  const p = pack_(String(v.name || ''), v.amt), clean = function (s, n) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, n); };
  const payer = clean(v.payer, 60), at = String(v.at || ''), key = /^[0-9a-f]{32}$/.test(v.key || '') && v.key !== adminKey_() ? v.key : '';
  if (!payer) throw new Error('ใส่ชื่อบัญชีที่ใช้โอน');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw new Error('ใส่เวลาที่โอน');
  if (!v.slip && !key) throw new Error('แนบรูปสลิปก่อน'); // ซื้อจากในห้อง: แนบทีหลังจากมือถือได้
  const bytes = v.slip ? slipBytes_(v.slip) : null;
  const o = withLock_(function () {
    const cache = CacheService.getScriptCache(), hk = 'ORDH_' + Math.floor(Date.now() / 3600000), n = +(cache.get(hk) || 0), all = orders_(), f = friends_();
    const wait = all.filter(function (x) { return x.st === 'wait'; }), old = key ? wait.filter(function (x) { return x.key === key; })[0] : null;
    if (n >= ORD_HOUR_MAX || (!old && wait.length >= ORD_WAIT_MAX)) throw new Error('มีคนแจ้งโอนพร้อมกันมาก ถ้าโอนแล้วไม่ต้องโอนซ้ำ ทักร้านพร้อมสลิปได้เลย');
    cache.put(hk, String(n + 1), 3600);
    const room = key ? Object.keys(f).filter(function (id) { return f[id].key === key; })[0] || '' : '';
    const rn = room ? f[room].name : clean(v.room, 30) || (key ? payer.slice(0, 30) : '');
    if (!rn) throw new Error('ใส่ชื่อห้อง');
    const r = { id: old ? old.id : Utilities.getUuid().replace(/-/g, '').slice(0, 10), tok: old ? old.tok : Utilities.getUuid().replace(/-/g, ''), t: Date.now(), st: 'wait', name: p.name, days: p.days, amt: p.amt, payer: payer, at: at, room: room, rn: rn, key: key, sk: old && old.sk || Utilities.getUuid().replace(/-/g, '') };
    if (old && old.sf) { r.sf = old.sf; r.sh = old.sh; } if (old) r.sc = old.sc || 0;
    orderPut_(r); return r;
  });
  let slip = !!o.sf;
  if (bytes) try { slipSave_(o.sk, bytes); slip = true; } catch (e) { console.warn('เก็บสลิปไม่ได้: ' + e.message); } // แจ้งโอนสำเร็จแล้ว ให้แนบใหม่ในหน้าถัดไป
  o.sf = slip;
  try { orderMail_(o); } catch (e) { console.warn('ส่งอีเมลแจ้งโอนไม่ได้: ' + e.message); } // ผลเก็บไว้ให้แอดมินเห็น (MAIL_ST)
  return { tok: o.tok, sk: o.sk, slip: slip, up: appUrl_() + '?shop=' + o.sk };
}
function shopMail_() {
  const m = getProp_('SHOP_MAIL'); if (m) return m;
  try { return DriveApp.getFileById(ScriptApp.getScriptId()).getOwner().getEmail(); } catch (e) { return ''; } // ไม่ได้ตั้งไว้ = ส่งหาเจ้าของสคริปต์
}
function orderMail_(o) {
  const cache = CacheService.getScriptCache(), k = 'ORDM_' + o.id; if (cache.get(k)) return;
  mailSend_('คาราOK: แจ้งโอน ' + o.amt + ' บาท จาก ' + o.rn,
    'ห้อง: ' + o.rn + '\nแพ็กเกจ: ' + o.name + '\nยอด: ' + o.amt + ' บาท\nเวลาที่โอน: ' + o.at + '\nสลิป: ' + (o.sf ? 'แนบแล้ว ดูได้ในหน้าแอดมิน' : 'ยังไม่แนบ') + '\n\nเช็กเงินเข้าในแอปธนาคารก่อน แล้วกดอนุมัติในหน้าแอดมิน\n' + appUrl_() + '?admin');
  cache.put(k, '1', 300); // ส่งสำเร็จแล้ว: แก้ข้อมูลซ้ำใน 5 นาที ไม่ส่งซ้ำ
}
/** ส่งอีเมลหาแอดมิน และจำผลครั้งล่าสุดไว้แสดงในหน้าแอดมิน */
function mailSend_(subject, body) {
  const st = { t: Date.now(), to: shopMail_(), er: '' };
  try {
    if (!st.to) throw new Error('ไม่รู้ว่าจะส่งไปที่ไหน ใส่อีเมลรับแจ้งโอนก่อน');
    MailApp.sendEmail({ to: st.to, name: 'คาราOK', subject: subject, body: body });
  } catch (e) { st.er = String(e.message || e).slice(0, 300); }
  setProp_('MAIL_ST', JSON.stringify(st));
  if (st.er) throw new Error(st.er);
}
/** แอดมิน: ผลส่งอีเมลล่าสุด + ลิงก์อนุญาตสิทธิ์ถ้ายังไม่ได้ให้ */
function mailInfo_() {
  let st = null; try { st = JSON.parse(getProp_('MAIL_ST') || 'null'); } catch (e) { }
  if (st && /permission|authoriz|script\.send_mail|สิทธิ์/i.test(st.er)) {
    st.auth = 'https://script.google.com/d/' + ScriptApp.getScriptId() + '/edit';
    try { st.auth = ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL).getAuthorizationUrl() || st.auth; } catch (e) { }
  }
  return st;
}
function mailTest(key) {
  requireAdmin_(key);
  try { mailSend_('คาราOK: ทดสอบแจ้งเตือน', 'ถ้าเห็นอีเมลนี้ แปลว่าการแจ้งเตือนเมื่อมีคนแจ้งโอนใช้ได้แล้ว\n' + appUrl_() + '?admin'); } catch (e) { }
  return mailInfo_();
}
/** ลูกค้าดูผลด้วยรหัสลับของตัวเอง */
function orderCheck(tok) {
  tok = String(tok || ''); if (!/^[0-9a-f]{32}$/.test(tok)) return { st: 'none' };
  const o = orders_().filter(function (x) { return x.tok === tok; })[0];
  if (!o) return { st: 'none' };
  if (o.st !== 'ok') return { st: o.st, slip: !!o.sf };
  const x = friends_()[o.room];
  return x ? { st: 'ok', link: appUrl_() + '?key=' + x.key } : { st: 'none' };
}
/** แอดมิน: รายการรออนุมัติ และที่ตรวจแล้วล่าสุด */
function orderList(key) { requireAdmin_(key); return orderList_(); }
function orderList_() {
  const all = orders_(), dup = {}; all.forEach(function (o) { if (o.sh) dup[o.sh] = (dup[o.sh] || 0) + 1; });
  const pub = function (o) { return { slip: o.sf || '', dup: !!o.sh && dup[o.sh] > 1, id: o.id, t: o.t, st: o.st, name: o.name, days: o.days, amt: o.amt, payer: o.payer, at: o.at, rn: o.rn, old: !!o.room, done: o.done || 0 }; };
  return { mail: mailInfo_(), wait: all.filter(function (o) { return o.st === 'wait'; }).map(pub), done: all.filter(function (o) { return o.st !== 'wait'; }).sort(function (a, b) { return b.done - a.done; }).slice(0, 10).map(pub) };
}
/** แอดมินกด: yes = พบเงินแล้ว เปิดลิงก์ให้ (ลิงก์เดิมถ้ามี), ไม่ใช่ = ไม่พบยอด */
function orderSet(key, id, yes) {
  requireAdmin_(key);
  return withLock_(function () {
    const o = orders_().filter(function (x) { return x.id === id; })[0];
    if (!o) throw new Error('ไม่พบรายการนี้แล้ว');
    if (o.st !== 'wait') return { orders: orderList_(), list: friendList_() }; // กดซ้ำหรือกดจากอีกเครื่องแล้ว ไม่เพิ่มวันซ้ำ
    if (yes) {
      const f = friends_(), now = Date.now(), ms = o.days * 86400000;
      let rid = o.key ? Object.keys(f).filter(function (k) { return f[k].key === o.key; })[0] : '';
      if (rid) {
        const x = f[rid];
        if (x.tr) { delete x.tr; x.exp = now + ms; } else if (x.exp) x.exp = Math.max(now, x.exp) + ms;
        x.on = true;
      } else {
        if (Object.keys(f).length >= 30) throw new Error('มีลิงก์ที่ยังใช้งานครบ 30 ลิงก์แล้ว ลบลิงก์ที่ไม่ใช้ก่อน แล้วกดอนุมัติอีกครั้ง');
        rid = 'f' + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
        f[rid] = { name: o.rn, key: o.key || Utilities.getUuid().replace(/-/g, ''), pin: newFriendPin_(), on: true, created: now, lib: false, midi: true, exp: now + ms };
      }
      saveFriends_(f); o.room = rid; o.st = 'ok';
      const st = loadQ_(rid); saveQ_(st); // ให้ทุกจอของห้องเห็นการเปลี่ยนทันที
    } else o.st = 'no';
    o.done = Date.now(); orderPut_(o);
    return { orders: orderList_(), list: friendList_() };
  });
}

// ---------------- รายชื่อเพลง ----------------
function readSongs_() {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  const values = sh.getDataRange().getDisplayValues();
  const head = values[0].map(function (h) { return String(h).trim().toUpperCase(); });
  const col = function (name) { return head.indexOf(name); };
  const c = { code: col('CODE'), title: col('TITLE'), author: col('AUTHOR'), album: col('ALBUM'), sub: col('SUB_TYPE'), url: col('FILE_URL') };
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    const code = String(r[c.code] || '').trim();
    if (!code) continue;
    rows.push([code, r[c.title] || '', c.author >= 0 ? r[c.author] : '', c.album >= 0 ? r[c.album] : '',
      c.sub >= 0 ? r[c.sub] : '', c.url >= 0 ? fileId_(r[c.url]) : '']);
  }
  return { sheet: sh, head: head, values: values, c: c, rows: rows };
}
function fileId_(s) {
  s = String(s || '').trim();
  if (!s) return '';
  const m = s.match(/[-\w]{25,}/);
  return m ? m[0] : '';
}

/** จอหลัก: รายชื่อเพลงพร้อม file ID */
function getLibrary(key) {
  const p = requirePlayer_(key);
  if (p.demo) throw new Error('ลิงก์ทดลองใช้ส่วนนี้ไม่ได้');
  if (p.tr === 1) p.exp = trialStart_(p.room);
  if (p.owner) try { orders_(); } catch (e) { } // ลบรายการแจ้งโอนและสลิปที่ครบกำหนด
  let vocals = {};
  try { vocals = vocals_(); } catch (e) { /* ยังไม่มีชีตบันทึก */ }
  let songs = [];
  if (p.owner) songs = songsWithFiles_();
  else if (p.lib) songs = songsWithFiles_().map(function (r) { r = r.slice(); r[5] = r[5] ? '@' + norm_(r[0]) : ''; return r; }); // ไม่ส่ง file ID ออกไป
  return { songs: songs, folder: p.owner ? (getProp_('VIDEO_FOLDER') || DEFAULT_FOLDER) : '', mapped: !!loadMap_(), vocals: p.lib ? vocals : {},
    role: p.owner ? 'owner' : 'friend', name: p.name, paid: !!p.paid, lib: !!p.lib, midi: !!p.midi, own: !!p.own, mlib: midiPub_(p), exp: p.exp || 0, lockOn: !!getProp_(lockKey_(p.room)),
    terms: !p.owner && ((friends_()[p.room] || {}).tm || {}).v !== TERMS_VER };
}
function songsWithFiles_() {
  const map = loadMap_() || {};
  return readSongs_().rows.map(function (r) {
    if (!r[5]) r[5] = map[norm_(r[0])] || '';
    return r;
  });
}

/** โทรศัพท์: รายชื่อเพลงเฉพาะที่มีไฟล์ (ไม่ส่ง file ID ออกไป) */
function remoteSongs(cred) {
  const rr = requireRoom_(typeof cred === 'object' ? cred : { pin: cred });
  if (!rr.lib) return []; // ลิงก์ที่ไม่ได้เปิดคลังเพลง Drive
  const cache = CacheService.getScriptCache();
  const hit = getBig_(cache, 'songs_remote');
  if (hit) return hit;
  const list = songsWithFiles_().filter(function (r) { return r[5]; })
    .map(function (r) { return [r[0], r[1], r[2], r[3]]; });
  putBig_(cache, 'songs_remote', list, 600);
  return list;
}

/**
 * จับคู่ไฟล์ในโฟลเดอร์ Drive กับรหัสเพลง (ชื่อไฟล์ไม่รวมนามสกุล = CODE เช่น หนู610.DAT)
 * ค้นทุกโฟลเดอร์ย่อย แล้วเก็บผลไว้ในไฟล์ JSON ใน Drive ของบัญชีที่ติดตั้ง (ไม่แก้ไขชีตต้นฉบับ)
 */
function linkFiles(key, folderUrl) {
  requireAdmin_(key);
  return linkFiles_(folderUrl || getProp_('VIDEO_FOLDER') || DEFAULT_FOLDER);
}
/** รันในตัวแก้ไขสคริปต์ได้เลย (ใช้โฟลเดอร์ DEFAULT_FOLDER) */
function linkFilesNow() {
  const r = linkFiles_(getProp_('VIDEO_FOLDER') || DEFAULT_FOLDER);
  Logger.log('พบไฟล์วิดีโอ ' + r.files + ' ไฟล์ · จับคู่กับรหัสเพลงได้ ' + r.total + ' เพลง');
  if (r.unmatched.length) Logger.log('ตัวอย่างไฟล์ที่ไม่ตรงรหัสในชีต: ' + r.unmatched.join(', '));
}
function linkFiles_(folderUrl) {
  const fid = fileId_(folderUrl);
  if (!fid) throw new Error('ลิงก์โฟลเดอร์ไม่ถูกต้อง');
  setProp_('VIDEO_FOLDER', folderUrl);
  const map = {};
  let files = 0;
  const stack = [fid];
  while (stack.length) {
    const id = stack.pop();
    let token = '';
    do {
      const url = 'https://www.googleapis.com/drive/v3/files?pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true' +
        '&fields=' + encodeURIComponent('nextPageToken,files(id,name,mimeType)') +
        '&q=' + encodeURIComponent("'" + id + "' in parents and trashed=false") +
        (token ? '&pageToken=' + encodeURIComponent(token) : '');
      const res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
      if (res.getResponseCode() !== 200) throw new Error('อ่านโฟลเดอร์ไม่ได้ (HTTP ' + res.getResponseCode() + ') ตรวจว่าบัญชีนี้เปิดโฟลเดอร์ได้');
      const j = JSON.parse(res.getContentText());
      (j.files || []).forEach(function (f) {
        if (f.mimeType === 'application/vnd.google-apps.folder') { stack.push(f.id); return; }
        const dot = f.name.lastIndexOf('.');
        const ext = dot > 0 ? f.name.slice(dot + 1).toLowerCase() : '';
        if (VIDEO_EXT.indexOf(ext) < 0) return;
        files++;
        const stem = norm_(dot > 0 ? f.name.slice(0, dot) : f.name);
        if (!map[stem]) map[stem] = f.id;
      });
      token = j.nextPageToken || '';
    } while (token);
  }
  saveMap_(map);
  const codes = {};
  readSongs_().rows.forEach(function (r) { codes[norm_(r[0])] = true; });
  let total = 0;
  Object.keys(codes).forEach(function (c) { if (map[c]) total++; });
  const unmatched = Object.keys(map).filter(function (k) { return !codes[k]; }).slice(0, 8);
  return { files: files, matched: total, total: total, unmatched: unmatched };
}
function saveMap_(map) {
  const json = JSON.stringify(map);
  const id = getProp_('MAP_FILE');
  let done = false;
  if (id) { try { DriveApp.getFileById(id).setContent(json); done = true; } catch (e) { /* สร้างใหม่ */ } }
  if (!done) setProp_('MAP_FILE', DriveApp.createFile('คาราโอเกะ_filemap.json', json, 'application/json').getId());
  const cache = CacheService.getScriptCache();
  putBig_(cache, 'fmap', map, 21600);
  cache.remove('songs_remote_n');
}
function loadMap_() {
  const cache = CacheService.getScriptCache();
  const hit = getBig_(cache, 'fmap');
  if (hit) return hit;
  const id = getProp_('MAP_FILE');
  if (!id) return null;
  try {
    const map = JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString());
    putBig_(cache, 'fmap', map, 21600);
    return map;
  } catch (e) { return null; }
}
function norm_(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ''); }

// ---------------- ไฟล์จาก Drive ----------------
function getFileMeta(key, id) {
  id = fileOf_(requirePlayer_(key), id);
  const f = DriveApp.getFileById(id);
  return { name: f.getName(), size: f.getSize(), mime: f.getMimeType() };
}
// ---------------- คลัง MIDI และ SoundFont ใน Drive ----------------
// เจ้าของกด “นำเข้าจาก Drive” ที่จอหลักครั้งเดียว: จอหลักอ่านชื่อเพลงใน .zip ทำเป็นสารบัญ แล้วเก็บเป็นไฟล์เล็กใน Drive (คาราโอเกะ_midi.idx)
// จอหลักทุกเครื่องโหลดแค่สารบัญ แล้วดึงทีละเพลงจาก .zip ตอนเล่น · เครื่องลูกค้าเห็นแค่ชื่อแทน @midi: ไม่เห็น ID ไฟล์จริง
const MIDI_IDS = ['@midi:z', '@midi:x', '@midi:f']; // .zip, สารบัญ, SoundFont
const DEFAULT_MIDI = 'https://drive.google.com/file/d/1bNPrX74YPofhVJxq28hz1eNSxd5vadOB/view';
const DEFAULT_SF = 'https://drive.google.com/file/d/15MXjzwbZrZ1ZzAvoXcqcVOOCkVkuGAcu/view';
/** { v: รุ่น, n: จำนวนเพลง, z/x/f: { id, s: ขนาด, n: ชื่อไฟล์ } } */
function midiLib_() { try { return JSON.parse(getProp_('MIDILIB') || '{}'); } catch (e) { return {}; } }
/** ข้อมูลที่จอหลักใช้โหลดคลัง: ID และชื่อไฟล์ส่งให้เครื่องเจ้าของเท่านั้น */
function midiPub_(p) {
  const m = midiLib_(); if (!p.mlib) return null;
  const f = function (x) { return !x ? null : p.owner ? { s: x.s, n: x.n || '', i: x.id } : { s: x.s }; };
  return { v: m.v || 0, n: m.n || 0, z: f(m.z), x: f(m.x), f: f(m.f) };
}
function midiMeta(key) { return midiPub_(requirePlayer_(key)); }
/** เจ้าของ: สถานะคลังและลิงก์ที่ใช้อยู่ */
function midiInfo(key) {
  requireAdmin_(key);
  const m = midiLib_(), u = function (x, d) { return x ? 'https://drive.google.com/file/d/' + x.id + '/view' : d; };
  return { n: m.x ? m.n || 0 : 0, v: m.v || 0, zip: u(m.z, DEFAULT_MIDI), sf: u(m.f, DEFAULT_SF), zipN: m.z ? m.z.n : '', sfN: m.f ? m.f.n : '', sfS: m.f ? m.f.s : 0 };
}
/** เจ้าของ: ตรวจลิงก์ไฟล์ใน Drive ก่อนนำเข้า → { id, name, size } */
function midiCheck(key, url, kind) {
  requireAdmin_(key);
  const id = fileId_(url); if (!id) throw new Error('ลิงก์ไฟล์ไม่ถูกต้อง');
  let f; try { f = DriveApp.getFileById(id); f = { id: id, name: f.getName(), size: f.getSize() }; } catch (e) { throw new Error('เปิดไฟล์ใน Drive ไม่ได้ ตรวจว่าลิงก์เป็นของบัญชีที่ติดตั้งแอป'); }
  if (!(kind === 'sf' ? /\.(sf2|sf3|dls)$/i : /\.zip$/i).test(f.name)) throw new Error('“' + f.name + '” ไม่ใช่ไฟล์ ' + (kind === 'sf' ? '.sf2' : '.zip'));
  return f;
}
/** เจ้าของ: บันทึก SoundFont หรือคลังเพลง (b64 = สารบัญที่จอหลักทำไว้) */
function midiSave(key, o) {
  requireAdmin_(key);
  o = o || {};
  const c = o.url ? midiCheck(key, o.url, o.kind) : null;
  let x = null;
  if (o.kind === 'zip') {
    if (!c || !o.b64 || !(o.n > 0)) throw new Error('ไม่มีสารบัญเพลง');
    const bytes = Utilities.base64Decode(o.b64);
    x = { id: DriveApp.createFile(Utilities.newBlob(bytes, 'application/octet-stream', 'คาราโอเกะ_midi.idx')).getId(), s: bytes.length };
  }
  return withLock_(function () {
    const m = midiLib_(), old = m.x;
    if (o.kind === 'zip') { m.z = { id: c.id, s: c.size, n: c.name.slice(0, 80) }; m.x = x; m.n = Math.floor(o.n); m.v = Date.now(); }
    else if (o.kind === 'sf') m.f = c ? { id: c.id, s: c.size, n: c.name.slice(0, 80) } : undefined;
    setProp_('MIDILIB', JSON.stringify(m));
    if (x && old && old.id !== x.id) try { DriveApp.getFileById(old.id).setTrashed(true); } catch (e) { }
    return midiInfo(key);
  });
}
function readRange(id, start, len, key) {
  id = fileOf_(requirePlayer_(key), id);
  start = Math.max(0, Math.floor(start));
  len = Math.max(1, Math.min(Math.floor(len), 8 * 1024 * 1024));
  const res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media&supportsAllDrives=true', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + start + '-' + (start + len - 1) },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code !== 206 && code !== 200) throw new Error('อ่านไฟล์จาก Drive ไม่ได้ (HTTP ' + code + ')');
  let bytes = res.getContent();
  if (code === 200 && (start > 0 || bytes.length > len)) bytes = bytes.slice(start, start + len);
  return Utilities.base64Encode(bytes);
}
/**
 * โทเค็นชั่วคราว (อายุราว 1 ชั่วโมง) ให้จอหลักดาวน์โหลดเพลงจาก Drive ได้ตรง ๆ เร็วกว่าส่งผ่าน Apps Script หลายเท่า
 * ให้เฉพาะหน้าที่มีรหัสผู้ดูแล (ลิงก์ ?key=…) เท่านั้น
 */
function getDriveToken(key) {
  requireAdmin_(key);
  return { token: ScriptApp.getOAuthToken(), exp: Date.now() + 50 * 60 * 1000 };
}
function getUrls(key) {
  const p = requirePlayer_(key);
  const exec = appUrl_();
  return { exec: exec, guest: exec + '?room=' + roomPinOf_(p.room), ctl: exec + '?ctl=' + key, tv: getProp_('SHOP_TV') || exec + '?tv', tvs: Object.keys(tvToks_(p.room)).length };
}

// ---------------- เปิดจอทีวีด้วยรหัส (…/exec?tv) ----------------
// ทีวีเปิดหน้า ?tv → ได้เลข 6 หลัก → ผู้ควบคุมพิมพ์เลขหรือสแกน QR บนทีวี → ทีวีได้รหัสของตัวเอง "V:ห้อง:สุ่ม" (ไม่ใช่รหัสห้องจริง ยกเลิกได้)
const TV_WAIT = 600, TV_MAX = 5; // อายุเลข 6 หลัก (วินาที), จำนวนทีวีต่อห้อง (เกินแล้วตัดเครื่องเก่าสุด)
function tvToks_(room) { try { return JSON.parse(getProp_('TV_' + room) || '{}'); } catch (e) { return {}; } }
/** รหัสของทีวี → ชื่อห้อง หรือ '' */
function tvRoom_(key) {
  const m = /^V:(\w{1,20}):([0-9a-f]{32})$/.exec(key || ''); if (!m) return '';
  return (m[1] === 'main' || friends_()[m[1]]) && tvToks_(m[1])[m[2]] ? m[1] : '';
}
/** ทีวีขอเลขใหม่ */
function tvNew() {
  const cache = CacheService.getScriptCache(), nk = 'TVN_' + Math.floor(Date.now() / 600000), n = +(cache.get(nk) || 0);
  if (n >= 300) throw new Error('มีทีวีขอรหัสพร้อมกันมาก รอสักครู่แล้วลองใหม่');
  cache.put(nk, String(n + 1), 700);
  let code; do { code = String(Math.floor(100000 + Math.random() * 900000)); } while (cache.get('TVC_' + code));
  const id = Utilities.getUuid().replace(/-/g, '');
  cache.put('TVC_' + code, id, TV_WAIT); cache.put('TVS_' + id, '-', TV_WAIT);
  return { id: id, code: code, pair: appUrl_() + '?pair=' + code };
}
/** ทีวีถามว่ามีคนยืนยันเลขหรือยัง */
function tvWait(id) {
  const cache = CacheService.getScriptCache(), v = /^[0-9a-f]{32}$/.test(id || '') ? cache.get('TVS_' + id) : null;
  if (!v) return { st: 'gone' };
  return v === '-' ? { st: 'wait' } : { st: 'ok', key: v };
}
/** ผู้ควบคุมหรือจอหลักยืนยันเลขที่เห็นบนทีวี */
function tvPair(key, code) {
  const p = requirePlayer_(key);
  if (p.demo) throw new Error('ลิงก์ทดลองใช้ส่วนนี้ไม่ได้');
  if (p.tv) throw new Error('ต่อทีวีได้จากจอหลักหรือมือถือผู้ควบคุมเท่านั้น');
  const cache = CacheService.getScriptCache(), bk = 'TVBAD_' + p.room, bad = +(cache.get(bk) || 0);
  if (bad >= 10) throw new Error('ใส่รหัสผิดหลายครั้ง รอ 15 นาทีแล้วลองใหม่');
  code = String(code || '').replace(/\D/g, '');
  return withLock_(function () {
    const id = code.length === 6 ? cache.get('TVC_' + code) : null;
    if (!id) { cache.put(bk, String(bad + 1), 900); throw new Error('ไม่พบเลขนี้ ดูเลขบนทีวีอีกครั้ง (เลขเปลี่ยนทุก 10 นาที)'); }
    const t = tvToks_(p.room), tok = Utilities.getUuid().replace(/-/g, '');
    t[tok] = Date.now();
    Object.keys(t).sort(function (a, b) { return t[b] - t[a]; }).slice(TV_MAX).forEach(function (k) { delete t[k]; });
    setProp_('TV_' + p.room, JSON.stringify(t));
    cache.put('TVS_' + id, 'V:' + p.room + ':' + tok, 120); cache.remove('TVC_' + code); cache.remove(bk);
    const st = loadQ_(p.room); // บอกจอหลักให้หยุดเพลงแล้วเปลี่ยนเป็นจอควบคุม เพลงจะได้ไม่เล่นซ้อนกัน
    st.cmd = { id: Utilities.getUuid().slice(0, 8), c: 'tv', t: Date.now() };
    st.cmds = (st.cmds || []).filter(function (x) { return st.cmd.t - x.t < 30000; }).slice(-9).concat([st.cmd]);
    return { n: Object.keys(t).length, state: publicState_(saveQ_(st), 'admin') };
  }, p.room);
}
/** ยกเลิกทีวีทุกเครื่องของห้อง */
function tvOff(key) {
  const p = requirePlayer_(key); if (p.demo || p.tv) throw new Error('ลิงก์ทดลองใช้ส่วนนี้ไม่ได้');
  delProp_('TV_' + p.room); return true;
}

// ---------------- ความเห็น / ขอเพลง ----------------
const FB_KIND = ['แจ้งปัญหา', 'ขอเพลง', 'ข้อเสนอแนะ'], FB_DAY = 100, FB_MAIL = 20; // รับต่อวัน, ส่งอีเมลต่อวัน (โควตาอีเมลใช้ร่วมกับแจ้งโอน)
/** ข้อความจากคนอื่นลงชีต: กันไม่ให้กลายเป็นสูตร */
function cell_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }
/** v = { k: เรื่อง, t: ข้อความ, c: ติดต่อกลับ, by: ชื่อ, dev: รหัสเครื่อง } */
function fbSend(cred, v) {
  const r = requireRoom_(cred), one = function (s, n) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, n); }; v = v || {};
  const t = String(v.t || '').replace(/[\u0000-\u0009\u000b-\u001f]+/g, ' ').trim().slice(0, 500), k = FB_KIND.indexOf(v.k) >= 0 ? v.k : FB_KIND[2];
  if (t.length < 3) throw new Error('พิมพ์ข้อความก่อน');
  const cache = CacheService.getScriptCache(), ck = 'FB_' + r.room + '_' + one(v.dev, 40), dk = 'FBD_' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd');
  const x = [new Date(), k, t, one(v.c, 80), one(v.by, 30), r.demo ? 'ลิงก์ทดลอง' : r.room === 'main' ? 'ห้องเจ้าของ' : (friends_()[r.room] || {}).name || r.room, r.role === 'admin' ? 'เจ้าของห้อง / ผู้ควบคุม' : 'แขก', 'ใหม่', Utilities.getUuid().slice(0, 8)];
  const n = withLock_(function () {
    if (cache.get(ck)) throw new Error('รอสักครู่แล้วค่อยส่งใหม่นะ');
    const n = +(cache.get(dk) || 0); if (n >= FB_DAY) throw new Error('วันนี้มีคนส่งความเห็นเต็มแล้ว ลองใหม่พรุ่งนี้');
    logTab_('fb').appendRow(x.map(function (c) { return typeof c === 'string' ? cell_(c) : c; }));
    cache.put(ck, '1', 30); cache.put(dk, String(n + 1), 21600);
    return n;
  });
  if (n < FB_MAIL) try {
    mailSend_('คาราOK: ' + k + ' จาก ' + x[5], k + '\n' + t + '\n\nชื่อ: ' + (x[4] || '-') + '\nติดต่อกลับ: ' + (x[3] || '-') + '\nห้อง: ' + x[5] + ' (' + x[6] + ')\n\nดูทั้งหมดในหน้าแอดมิน\n' + appUrl_() + '?admin');
  } catch (e) { console.warn('ส่งอีเมลความเห็นไม่ได้: ' + e.message); } // เก็บลงชีตแล้ว
  return true;
}
/** แอดมิน: ความเห็นล่าสุด 50 รายการ */
function fbList(key) {
  requireAdmin_(key);
  if (!getProp_('LOG_SHEET')) return [];
  const raw = function (s) { return String(s).replace(/^'(?=[=+\-@])/, ''); }; // เอาเครื่องหมายกันสูตรของ cell_ ออก
  const sh = logTab_('fb'), last = sh.getLastRow(), from = Math.max(2, last - 49); if (last < 2) return [];
  return sh.getRange(from, 1, last - from + 1, 9).getValues().map(function (v) {
    return { t: +new Date(v[0]) || 0, k: String(v[1]), m: raw(v[2]), c: raw(v[3]), by: raw(v[4]), rn: String(v[5]), who: String(v[6]), done: v[7] !== 'ใหม่', id: String(v[8]) };
  }).reverse();
}
function fbDone(key, id) {
  requireAdmin_(key);
  withLock_(function () {
    const sh = logTab_('fb'), v = sh.getDataRange().getValues();
    for (let i = v.length - 1; i >= 1; i--) if (String(v[i][8]) === String(id)) { sh.getRange(i + 1, 8).setValue('อ่านแล้ว'); break; }
  });
  return fbList(key);
}

// ---------------- YouTube ----------------
// โควตา YouTube Data API: 10,000 หน่วย/วัน รีเซ็ตเที่ยงคืนเวลาแปซิฟิก (= 15:00 น. เวลาไทย ช่วงหน้าหนาว / 14:00 น. ช่วงหน้าร้อน)
// ค้นหา 1 ครั้ง = 100 หน่วย (search) + 1 หน่วย (ความยาวคลิป); ค้นคำเดิมซ้ำภายใน 6 ชั่วโมงไม่เสียโควตา
const YT_LIMIT = 10000, YT_COST = 101;
function ytKey_() { return 'YTQ_' + Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyyMMdd'); }
function ytUsed_() { return +(getProp_(ytKey_()) || 0); }
function ytAdd_(n) {
  const k = ytKey_();
  setProp_(k, String(Math.min(YT_LIMIT, ytUsed_() + n)));
  const day = k.slice(4);
  PROPS.getKeys().forEach(function (x) {
    if ((x.indexOf('YTQ_') === 0 && x !== k) || (x.indexOf('YTR_') === 0 && x.slice(-8) !== day)) delProp_(x);
  });
}
function ytQuota_() {
  const used = ytUsed_();
  return { used: used, limit: YT_LIMIT, left: Math.max(0, Math.floor((YT_LIMIT - used) / YT_COST)) };
}
/** ค้นหาใน YouTube (ใช้โควตา ~100 หน่วยต่อครั้ง วันละ 10,000 หน่วย) เก็บผลซ้ำไว้ 6 ชั่วโมง */
function ytSearch(cred, q, karaoke) {
  const rr = requireRoom_(cred);
  if (rr.paid) throw new Error('ห้องนี้ใช้วิธีวางลิงก์ YouTube (คลิปหรือเพลย์ลิสต์) แทนการค้นหา');
  q = String(q || '').trim().slice(0, 100);
  if (!q) return [];
  const query = karaoke && !/karaoke|คาราโอเกะ/i.test(q) ? q + ' คาราโอเกะ' : q;
  const cache = CacheService.getScriptCache();
  const ck = 'yt_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, query, Utilities.Charset.UTF_8));
  const hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  if (ytQuota_().left <= 0) throw new Error('โควตาค้นหา YouTube ของวันนี้หมดแล้ว (รีเซ็ตประมาณ 15:00 น.) ใช้วิธีวางลิงก์แทนได้');
  let res;
  try {
    res = YouTube.Search.list('snippet', { q: query, type: 'video', maxResults: 15, videoEmbeddable: 'true', regionCode: 'TH', relevanceLanguage: 'th', safeSearch: 'moderate' });
  } catch (e) {
    if (/quota/i.test(String(e))) { ytAdd_(YT_LIMIT); throw new Error('โควตาค้นหา YouTube ของวันนี้หมดแล้ว (รีเซ็ตประมาณ 15:00 น.) ใช้วิธีวางลิงก์แทนได้'); }
    throw new Error('ค้นหา YouTube ไม่ได้: ' + e.message);
  }
  ytAdd_(YT_COST);
  const items = (res.items || []).filter(function (it) { return it.id && it.id.videoId; });
  const durs = {};
  if (items.length) {
    try {
      const v = YouTube.Videos.list('contentDetails', { id: items.map(function (it) { return it.id.videoId; }).join(',') });
      (v.items || []).forEach(function (x) { durs[x.id] = isoDur_(x.contentDetails.duration); });
    } catch (e) { /* ไม่มีความยาวก็ได้ */ }
  }
  const out = items.map(function (it) {
    const sn = it.snippet;
    return { vid: it.id.videoId, title: decodeHtml_(sn.title), artist: decodeHtml_(sn.channelTitle), thumb: (sn.thumbnails && (sn.thumbnails.medium || sn.thumbnails.default) || {}).url || '', dur: durs[it.id.videoId] || '' };
  });
  cache.put(ck, JSON.stringify(out), 21600);
  return out;
}
/** รหัสเพลย์ลิสต์จากลิงก์ (…?list=PLxxxx) */
function ytListId_(s) {
  s = String(s || '').trim();
  const m = s.match(/[?&]list=([\w-]+)/);
  if (m) return m[1];
  return /^(PL|UU|OL|FL|LL)[\w-]{10,}$/.test(s) ? s : '';
}
/**
 * ดึงรายการเพลงจากเพลย์ลิสต์ YouTube (ต้องเป็น "สาธารณะ" หรือ "ไม่เป็นสาธารณะ")
 * ใช้โควตาน้อยมาก: 1 หน่วยต่อ 50 คลิป (ค้นหา 1 ครั้งใช้ 100 หน่วย) เก็บผลซ้ำไว้ 30 นาที
 */
function ytPlaylist(cred, url) {
  requireRoom_(cred);
  const id = ytListId_(url);
  if (!id) throw new Error('ไม่พบรหัสเพลย์ลิสต์ในลิงก์ (ลิงก์ต้องมี list=…)');
  if (/^RD/.test(id)) throw new Error('เพลย์ลิสต์แบบ "มิกซ์" ที่ YouTube สร้างให้อัตโนมัติ ดึงรายการไม่ได้ ให้กดบันทึกคลิปลงเพลย์ลิสต์ของตัวเองก่อน');
  const cache = CacheService.getScriptCache(), ck = 'ypl_' + id;
  const hit = getBig_(cache, ck);
  if (hit) return hit;
  let title = '', units = 0;
  try { const pl = YouTube.Playlists.list('snippet', { id: id }); units++; if (pl.items && pl.items[0]) title = decodeHtml_(pl.items[0].snippet.title); } catch (e) { }
  const items = []; let token = '';
  try {
    do {
      const res = YouTube.PlaylistItems.list('snippet,contentDetails', { playlistId: id, maxResults: 50, pageToken: token || undefined });
      units++;
      (res.items || []).forEach(function (it) {
        const vid = it.contentDetails && it.contentDetails.videoId, sn = it.snippet || {};
        if (!vid || /^(Deleted|Private) video$/.test(sn.title || '')) return;
        items.push({ vid: vid, title: decodeHtml_(sn.title), artist: decodeHtml_(sn.videoOwnerChannelTitle || '').replace(/ - Topic$/, ''),
          thumb: (sn.thumbnails && (sn.thumbnails.medium || sn.thumbnails.default) || {}).url || '', dur: '' });
      });
      token = res.nextPageToken || '';
    } while (token && items.length < 200);
  } catch (e) {
    if (/quota/i.test(String(e))) throw new Error('โควตา YouTube ของวันนี้หมดแล้ว (รีเซ็ตประมาณ 15:00 น.)');
    throw new Error('เปิดเพลย์ลิสต์นี้ไม่ได้ ตรวจว่าตั้งค่าเป็น "สาธารณะ" หรือ "ไม่เป็นสาธารณะ" (แบบ "ส่วนตัว" ดึงไม่ได้)');
  }
  // ความยาว และคลิปที่เจ้าของไม่ให้เล่นนอก YouTube (ข้ามไปเลย)
  for (let i = 0; i < items.length; i += 50) {
    const part = items.slice(i, i + 50);
    try {
      const v = YouTube.Videos.list('contentDetails,status', { id: part.map(function (x) { return x.vid; }).join(',') });
      units++;
      const info = {};
      (v.items || []).forEach(function (x) { info[x.id] = x; });
      part.forEach(function (x) { const d = info[x.vid]; if (d) { x.dur = isoDur_(d.contentDetails.duration); if (d.status && d.status.embeddable === false) x.noEmbed = true; } });
    } catch (e) { }
  }
  ytAdd_(units);
  const out = { id: id, title: title, items: items.filter(function (x) { return !x.noEmbed; }), blocked: items.filter(function (x) { return x.noEmbed; }).length };
  try { putBig_(cache, ck, out, 1800); } catch (e) { }
  return out;
}
/** จองหลายเพลงพร้อมกัน (เพลย์ลิสต์ YouTube / เพลย์ลิสต์ในแอป) — ผู้ควบคุมได้สูงสุด 200 เพลง แขก 20 เพลงต่อครั้ง ข้ามเพลงที่อยู่ในคิวแล้ว */
/** แขกแต่ละคน (นับตามเครื่อง ถ้าไม่มีนับตามชื่อ) มีเพลงรอในคิวได้ไม่เกิน status.perGuest เพลง (0 = ไม่จำกัด) */
function guestLeft_(st, role, dev, who) {
  const lim = st.status && +st.status.perGuest || 0;
  if (role !== 'guest' || !lim) return Infinity;
  const mine = st.queue.filter(function (x) { return dev ? x.dev === dev : x.by === who; }).length;
  return Math.max(0, lim - mine);
}
function waitMsg_(st) {
  const lim = st.status.perGuest;
  return 'รอหน่อยนะ 🙏 คุณมีเพลงรอในคิวครบ ' + lim + ' เพลงแล้ว (ห้องนี้จองค้างได้คนละ ' + lim + ' เพลง) ร้องเสร็จแล้วค่อยจองเพิ่มนะ';
}
function qAddMany(cred, items, by, dev) {
  const r = requireRoom_(cred), role = r.role;
  items = (items || []).slice(0, role === 'admin' ? 200 : 20);
  return withLock_(function () {
    const st = loadQ_(r.room);
    if (role === 'guest' && st.status && st.status.noAdd) throw new Error('ตอนนี้เป็นเวลาเงียบ งดรับจองเพลงเพิ่มครับ');
    let added = 0, skipped = 0;
    const who = String(by || (role === 'admin' ? 'ผู้ควบคุม' : 'แขก')).slice(0, 30);
    dev = String(dev || '').replace(/[^\w-]/g, '').slice(0, 24);
    let left = guestLeft_(st, role, dev, who);
    if (left <= 0) throw new Error(waitMsg_(st));
    const before = st.queue.length;
    items.forEach(function (it) {
      if (st.queue.length >= 300 || left <= 0) { skipped++; return; }
      if (it.src === 'yt' || it.vid) {
        const vid = String(it.vid || '').replace(/[^\w-]/g, '').slice(0, 20);
        if (vid.length !== 11 || st.queue.some(function (x) { return x.vid === vid; })) { skipped++; return; }
        st.queue.push({ qid: Utilities.getUuid().slice(0, 8), src: 'yt', code: 'YT:' + vid, vid: vid, title: String(it.title || '').slice(0, 150),
          artist: String(it.artist || '').slice(0, 120), dur: String(it.dur || '').slice(0, 10), by: who });
        if (+it.start > 0) st.queue[st.queue.length - 1].start = Math.min(900, Math.round(+it.start));
      } else {
        const midi = it.src === 'midi'; // เพลง MIDI ใช้สิทธิ์ MIDI ไม่ใช่สิทธิ์คลัง VCD
        if (midi ? !r.midi : !r.lib && !(role === 'admin' && localVcd_(it.code))) { skipped++; return; }
        const code = String(it.code || '').slice(0, 40);
        if (!code || st.queue.some(function (x) { return !x.vid && x.code === code; })) { skipped++; return; }
        st.queue.push({ qid: Utilities.getUuid().slice(0, 8), src: midi ? 'midi' : 'drive', code: code, title: String(it.title || '').slice(0, 150), artist: String(it.artist || '').slice(0, 120), by: who });
        if (+it.start > 0) st.queue[st.queue.length - 1].start = Math.min(900, Math.round(+it.start));
      }
      added++; left--;
      if (dev) st.queue[st.queue.length - 1].dev = dev;
    });
    const out = { added: added, skipped: skipped, state: publicState_(saveQ_(st), role) };
    if (left <= 0 && skipped && role === 'guest' && st.status && st.status.perGuest) out.limit = st.status.perGuest;
    return out;
  }, r.room);
}
// ---------- รายการเพลง YouTube ให้ลูกค้าค้น ----------
// แอดมินเพิ่มช่องหรือเพลย์ลิสต์ → เก็บรายชื่อคลิปในไฟล์ "คาราโอเกะ_ytlist.json" ใน Drive ของบัญชีที่ติดตั้ง
// ทุกห้องโหลดรายชื่อไปค้นในเครื่องตัวเอง ไม่ใช้โควตาค้นหา · ตอนดึงรายชื่อใช้ 2 หน่วยต่อ 50 คลิป (1,000 คลิป ≈ 40 หน่วย จาก 10,000 ต่อวัน)
const CAT_MAX = 20000, CAT_PAGES = 6; // จำนวนเพลงสูงสุด, จำนวนหน้า (หน้าละ 50 คลิป) ที่ดึงต่อการเรียก 1 ครั้ง
function catMeta_() { try { return JSON.parse(getProp_('YTCAT') || '{}'); } catch (e) { return {}; } }
function catRead_(id) {
  if (!id) return null;
  return JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8'));
}
function catWrite_(id, name, obj) {
  const json = JSON.stringify(obj);
  if (id) { let f = null; try { f = DriveApp.getFileById(id); if (f.isTrashed()) f = null; } catch (e) { /* ถูกลบ → สร้างใหม่ */ } if (f) { f.setContent(json); return id; } }
  return DriveApp.createFile(name, json, 'application/json').getId();
}
function catLoad_() { return catRead_(catMeta_().f) || { src: [] }; }
/** รวมทุกแหล่ง ตัดคลิปซ้ำ → [[vid, ชื่อ, ช่อง, ความยาว], …] */
function catList_(cat) {
  const seen = {}, out = [];
  cat.src.forEach(function (x) { x.songs.forEach(function (r) { if (!seen[r[0]] && out.length < CAT_MAX) { seen[r[0]] = 1; out.push(r); } }); });
  return out;
}
function catSave_(cat) {
  const m = catMeta_();
  m.f = catWrite_(m.f, 'คาราโอเกะ_ytlist.json', cat);
  m.n = catList_(cat).length; m.v = Date.now();
  setProp_('YTCAT', JSON.stringify(m));
}
/** ทุกห้อง: รายชื่อเพลงทั้งหมด (หน้าเว็บโหลดครั้งเดียวแล้วค้นเอง) */
function ytCat(cred) {
  requireRoom_(cred);
  const m = catMeta_(), cache = CacheService.getScriptCache(), ck = 'ycat' + (m.v || 0);
  if (!m.n) return { v: m.v || 0, songs: [] };
  let songs = getBig_(cache, ck);
  if (!songs) { songs = catList_(catLoad_()); try { putBig_(cache, ck, songs, 21600); } catch (e) { } }
  return { v: m.v, songs: songs };
}
/** แอดมิน: แหล่งเพลงทั้งหมด + งานที่ดึงค้างไว้ */
function ytCatInfo(key) { requireAdmin_(key); return catInfo_(catLoad_()); }
function catInfo_(cat) {
  const m = catMeta_(); let job = null;
  if (m.j) { try { job = catRead_(m.j); } catch (e) { } }
  return { n: m.n || 0, max: CAT_MAX,
    src: cat.src.map(function (x) { return { id: x.id, title: x.title, kind: x.kind, n: x.songs.length, at: x.at }; }),
    job: job && job.id ? { title: job.title, seen: job.seen, total: job.total } : null };
}
/** ชื่อช่อง/เพลย์ลิสต์จากลิงก์ → { id: รหัสเพลย์ลิสต์, title, kind: 'ch'|'pl' } */
function catSource_(link) {
  link = String(link || '').trim();
  try { link = decodeURIComponent(link); } catch (e) { }
  const pid = ytListId_(link);
  if (pid) {
    if (/^RD/.test(pid)) throw new Error('เพลย์ลิสต์แบบ "มิกซ์" ที่ YouTube สร้างให้อัตโนมัติ ดึงรายการไม่ได้');
    const pl = YouTube.Playlists.list('snippet', { id: pid }); ytAdd_(1);
    if (!pl.items || !pl.items[0]) throw new Error('เปิดเพลย์ลิสต์นี้ไม่ได้ ตรวจว่าตั้งค่าเป็น "สาธารณะ" หรือ "ไม่เป็นสาธารณะ"');
    return { id: pid, title: decodeHtml_(pl.items[0].snippet.title), kind: 'pl' };
  }
  const opt = {}; let m;
  if ((m = link.match(/\/channel\/(UC[\w-]{22})/))) opt.id = m[1];
  else if ((m = link.match(/(?:^|youtube\.com\/)@([^\/?#\s]+)/))) opt.forHandle = '@' + m[1];
  else if ((m = link.match(/youtube\.com\/user\/([^\/?#\s]+)/))) opt.forUsername = m[1];
  else throw new Error('ใส่ลิงก์ช่อง (youtube.com/@ชื่อช่อง) หรือลิงก์เพลย์ลิสต์ (มี list=…)');
  const ch = YouTube.Channels.list('snippet,contentDetails', opt); ytAdd_(1);
  const c = ch.items && ch.items[0], up = c && c.contentDetails && c.contentDetails.relatedPlaylists && c.contentDetails.relatedPlaylists.uploads;
  if (!up) throw new Error('ไม่พบช่องนี้ใน YouTube ตรวจลิงก์อีกครั้ง');
  return { id: up, title: decodeHtml_(c.snippet.title), kind: 'ch' };
}
/** ตัดคำว่า คาราโอเกะ/Karaoke อีโมจิ และข้อความท้ายชื่อออก ให้เหลือชื่อเพลงกับนักร้อง */
function catTitle_(t) {
  const raw = decodeHtml_(t).replace(/[\u{10000}-\u{10FFFF}\uD800-\uDFFF\uFE0F\u200B-\u200D]/gu, '').replace(/\u0E4D([\u0E48-\u0E4B]?)\u0E32/g, '$1\u0E33').replace(/\s+/g, ' ').trim();
  const K = /karaoke|คาราโอเกะ/i, key = /คีย์|\bkey\b/i;
  let s = raw.replace(/[\[(【][^\[\]()【】]*[\])】]/g, function (g) { return K.test(g) && !key.test(g) ? ' ' : g; });
  const seg = s.split(/\s*[|｜]\s*/).filter(function (x, i) { return x && (i === 0 || !K.test(x) || key.test(x)); });
  s = seg.join(' | ').replace(/(?:\b(?:official|original|mv|midi)\s+)*(?:karaoke|คาราโอเกะ)/gi, ' ').replace(/\s+/g, ' ').replace(/([\[(【]) /g, '$1').replace(/ ([\])】])/g, '$1').replace(/^[\s\-–:|]+|[\s\-–:|]+$/g, '');
  return (s.length > 1 ? s : raw).slice(0, 120);
}
function isoSec_(d) {
  const m = String(d || '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? +(m[1] || 0) * 3600 + +(m[2] || 0) * 60 + +(m[3] || 0) : 0;
}
/** ดึง 1 หน้า (50 คลิป) เข้า job.rows ข้ามคลิปที่เล่นในแอปไม่ได้ */
function catPage_(job) {
  const res = YouTube.PlaylistItems.list('snippet,contentDetails', { playlistId: job.id, maxResults: 50, pageToken: job.token || undefined });
  const its = (res.items || []).filter(function (it) { return it.contentDetails && it.contentDetails.videoId; });
  const info = {};
  if (its.length) {
    const v = YouTube.Videos.list('contentDetails,status', { id: its.map(function (it) { return it.contentDetails.videoId; }).join(',') });
    (v.items || []).forEach(function (x) { info[x.id] = x; });
  }
  ytAdd_(its.length ? 2 : 1);
  its.forEach(function (it) {
    const vid = it.contentDetails.videoId, sn = it.snippet || {}, d = info[vid];
    if (!d || (d.status && (d.status.embeddable === false || d.status.privacyStatus === 'private'))) return; // ถูกลบ ส่วนตัว หรือไม่ให้เล่นนอก YouTube
    const cd = d.contentDetails || {}, reg = cd.regionRestriction || {}, sec = isoSec_(cd.duration);
    if ((reg.blocked && reg.blocked.indexOf('TH') >= 0) || (reg.allowed && reg.allowed.indexOf('TH') < 0)) return; // ดูในไทยไม่ได้
    if (sec < 60 || sec > 900) return; // คลิปสั้น / รวมเพลงยาว
    if (job.only && !/karaoke|คาราโอเกะ/i.test(sn.title || '')) return;
    job.rows.push([vid, catTitle_(sn.title), decodeHtml_(sn.videoOwnerChannelTitle || '').replace(/ - Topic$/, '').slice(0, 60), isoDur_(cd.duration)]);
  });
  job.seen += (res.items || []).length;
  job.total = (res.pageInfo && res.pageInfo.totalResults) || job.total;
  job.token = res.nextPageToken || '';
}
/**
 * แอดมิน: เพิ่ม/อัปเดตแหล่งเพลง ทำทีละช่วง (หน้าแอดมินเรียกซ้ำด้วย { go: true } จน done)
 * o = { link, only: เก็บเฉพาะคลิปที่ชื่อมีคำว่าคาราโอเกะ } | { src: รหัสแหล่งเดิม = อัปเดต } | { go: true } = ทำต่อ | { stop: true } = เลิกงานที่ค้าง
 * รายการเดิมไม่ถูกแตะจนกว่าจะดึงครบ ถ้าโควตาหมดกลางทาง กด "ทำต่อ" วันหลังได้
 */
function ytCatStep(key, o) {
  requireAdmin_(key);
  o = o || {};
  const cache = CacheService.getScriptCache();
  if (cache.get('YTCAT_BUSY')) throw new Error('กำลังดึงรายชื่ออยู่ในอีกหน้าหนึ่ง รอสักครู่แล้วลองใหม่');
  cache.put('YTCAT_BUSY', '1', 120);
  let job = null, err = '', dirty = false;
  const keep = function (j) { const m = catMeta_(); m.j = catWrite_(m.j, 'คาราโอเกะ_ytlist_ค้าง.json', j || {}); setProp_('YTCAT', JSON.stringify(m)); };
  try {
    if (o.stop) { keep(null); return { done: true, info: catInfo_(catLoad_()) }; }
    if (o.go) { job = catRead_(catMeta_().j); if (!job || !job.id) throw new Error('ไม่มีงานที่ค้างอยู่'); }
    else {
      let s;
      if (o.src) {
        s = catLoad_().src.filter(function (x) { return x.id === o.src; })[0];
        if (!s) throw new Error('ไม่พบแหล่งเพลงนี้');
      } else { s = catSource_(o.link); s.only = s.kind === 'ch' && o.only !== false; }
      job = { id: s.id, title: s.title, kind: s.kind, only: !!s.only, token: '', rows: [], seen: 0, total: 0 };
    }
    dirty = true;
    for (let i = 0; i < CAT_PAGES; i++) {
      catPage_(job);
      if (!job.token || job.rows.length >= CAT_MAX) {
        if (!job.rows.length) { dirty = false; keep(null); throw new Error('ไม่พบคลิปที่ใช้ได้ใน “' + job.title + '”' + (job.only ? ' ลองเอาเครื่องหมาย “เก็บเฉพาะคลิปที่ชื่อมีคำว่า คาราโอเกะ” ออก' : '')); }
        const cat = catLoad_(), old = cat.src.map(function (x) { return x.id; }).indexOf(job.id);
        const src = { id: job.id, title: job.title, kind: job.kind, only: job.only, at: Date.now(), songs: job.rows };
        if (old >= 0) cat.src[old] = src; else cat.src.push(src);
        catSave_(cat); dirty = false; keep(null);
        return { done: true, title: job.title, got: job.rows.length, seen: job.seen, info: catInfo_(cat) };
      }
    }
    keep(job); dirty = false;
    return { done: false, title: job.title, got: job.rows.length, seen: job.seen, total: job.total };
  } catch (e) {
    err = String((e && e.message) || e);
    if (/quota/i.test(err)) { ytAdd_(YT_LIMIT); err = 'โควตา YouTube ของวันนี้หมดแล้ว (รีเซ็ตประมาณ 15:00 น.)' + (job ? ' ดึงไว้แล้ว ' + job.rows.length + ' เพลง กด “ทำต่อ” ได้หลังจากนั้น' : ''); }
    if (dirty && job && job.rows.length) { try { keep(job); } catch (e2) { } }
    throw new Error(err);
  } finally { cache.remove('YTCAT_BUSY'); }
}
function ytCatDel(key, id) {
  requireAdmin_(key);
  const cat = catLoad_();
  cat.src = cat.src.filter(function (x) { return x.id !== id; });
  catSave_(cat);
  return catInfo_(cat);
}

/** ข้อมูลคลิปจากลิงก์ (ไม่ใช้โควตา) */
function ytInfo(cred, url) {
  requireRoom_(cred);
  const vid = ytId_(url);
  if (!vid) throw new Error('ไม่พบรหัสวิดีโอในลิงก์นี้');
  const r = UrlFetchApp.fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + vid), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('เปิดคลิปนี้ไม่ได้ (อาจเป็นคลิปส่วนตัวหรือถูกลบ)');
  const j = JSON.parse(r.getContentText());
  return { vid: vid, title: j.title || vid, artist: j.author_name || '', thumb: j.thumbnail_url || '', dur: '' };
}
function ytId_(s) {
  s = String(s || '').trim();
  let m = s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
  if (m) return m[1];
  m = s.match(/^[\w-]{11}$/);
  return m ? m[0] : '';
}
function isoDur_(d) {
  const m = String(d || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return '';
  const h = +(m[1] || 0), mi = +(m[2] || 0), se = +(m[3] || 0);
  const pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return h ? h + ':' + pad(mi) + ':' + pad(se) : mi + ':' + pad(se);
}
function decodeHtml_(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

// ---------------- คิวเพลง ----------------
function qk_(room) { return room && room !== 'main' ? 'KQ_' + room : 'KQ'; }
function loadQ_(room) {
  const cache = CacheService.getScriptCache(), k = qk_(room);
  const demo = isDemo_(room), raw = cache.get(k) || (demo ? null : PROPS.getProperty(k));
  if (demo && !raw) throw new Error('ห้องทดลองนี้ปิดแล้ว เพราะไม่มีการใช้งานสักพัก กดปุ่ม QR ที่จอหลักแล้วสแกนใหม่'); // หน้าเว็บจับคำว่า “ห้องทดลองนี้ปิดแล้ว”
  const st = raw ? JSON.parse(raw) : { ver: 0, queue: [], now: null };
  st.room = room || 'main';
  st.pin = roomPinOf_(st.room);
  return st;
}
function saveQ_(st) {
  st.ver = (st.ver || 0) + 1;
  const k = qk_(st.room);
  const raw = JSON.stringify({ ver: st.ver, queue: st.queue, now: st.now, cmd: st.cmd || null, cmds: st.cmds || [], status: st.status || null, cheers: st.cheers || [], cfg: st.cfg || null });
  if (isDemo_(st.room)) { // ห้องทดลอง: อยู่ใน Cache อย่างเดียว
    const live = demoLive_(); live[st.room] = Date.now();
    CacheService.getScriptCache().putAll({ [k]: raw, DEMO: JSON.stringify(live) }, DEMO_IDLE);
    return st;
  }
  CacheService.getScriptCache().put(k, raw, 21600);
  // สำรองไว้ใน Script Properties ด้วย (เก็บได้ไม่เกิน 9 KB ต่อค่า ถ้าคิวยาวกว่านั้นจะใช้ Cache อย่างเดียว)
  try { PROPS.setProperty(k, raw); } catch (e) { PROPS.deleteProperty(k); }
  return st;
}
/** room = ห้องทดลอง: ใช้ล็อกคนละตัว คนทดลองเยอะจะได้ไม่ทำให้ห้องลูกค้าต้องรอ */
function withLock_(fn, room) {
  const lock = isDemo_(room) ? LockService.getUserLock() : LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}
function publicState_(st, role) {
  const demo = isDemo_(st.room), fr = demo ? { lib: false, midi: demoMidi_() } : st.room !== 'main' ? friends_()[st.room] : null;
  const cat = catMeta_();
  const noSearch = demo || !!(fr && fr.exp), noLib = !!(fr && !libOf_(fr)), noMidi = !!(fr && !midiOf_(fr) && !mlibOf_(fr));
  const s = { ver: st.ver, queue: st.queue, now: st.now, cmd: st.cmd || null, cmds: st.cmds || [], status: st.status || null, cheers: st.cheers || [], role: role,
    yt: noSearch ? null : ytQuota_(), noSearch: noSearch, noLib: noLib, noMidi: noMidi, noOwn: !!(fr && !midiOf_(fr)), mlib: !fr || mlibOf_(fr) ? midiLib_().v || 0 : 0, cfg: st.cfg || null, cat: cat.n || 0, catV: cat.v || 0,
    demo: demo, trial: !!(fr && fr.tr), left: fr && fr.exp ? fr.exp - Date.now() : 0 };
  if (demo) s.noOwn = !demoCfg_().midi;
  if (role === 'admin') s.pin = st.pin;
  return s;
}

function getState(cred) {
  const r = requireRoom_(cred);
  const s = publicState_(loadQ_(r.room), r.role);
  if (cred.ask && r.role === 'admin' && r.midi) s.asks = asks_(r.room); // เครื่องที่มีเพลง MIDI มาถามว่ามีมือถือค้นอะไรอยู่ไหม
  const live = s.now && s.now.dev ? CacheService.getScriptCache().get('LV_' + r.room) : null;
  if (live) s.live = JSON.parse(live);
  s.t = Date.now(); // ทุกเครื่องเทียบนาฬิกากับเซิร์ฟเวอร์ เนื้อร้องบนมือถือจะได้ตรงกับทีวี
  return s;
}
// ---------- เนื้อเพลงบนมือถือคนขอ ----------
// เนื้อร้อง MIDI อยู่ในไฟล์ที่จอหลัก: จอหลักส่งขึ้น Cache (ไม่เกิน 6 ชม. ไม่เก็บถาวร) แล้วมือถือเดินเวลาเอง โดยยึดตำแหน่งที่จอหลักแจ้งใน LV_
function lyKey_(room, code) { return 'LY_' + room + '_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(code), Utilities.Charset.UTF_8)).slice(0, 20); }
/** จอหลักแจ้งว่าเพลงถึงวินาทีที่เท่าไร: { qid, pos, at (เวลาเซิร์ฟเวอร์), pl (กำลังเดิน), rate } */
function qLive(key, v) {
  const p = requirePlayer_(key), now = Date.now();
  v = v || {};
  const at = +v.at || now;
  CacheService.getScriptCache().put('LV_' + p.room, JSON.stringify({ qid: String(v.qid || '').slice(0, 12), pos: +(+v.pos || 0).toFixed(2), at: Math.abs(at - now) < 60000 ? Math.round(at) : now, pl: !!v.pl, rate: Math.max(0.5, Math.min(1.5, +v.rate || 1)) }), 10800);
  return true;
}
/** จอหลักส่งเนื้อร้อง: lines = [[วินาทีที่เริ่ม, ข้อความ], …] ว่าง = เพลงนี้ไม่มีเนื้อ */
function lyrPut(key, code, lines) {
  const p = requirePlayer_(key), cache = CacheService.getScriptCache();
  if (!p.midi) return false;
  code = String(code || '').slice(0, 40);
  const l = (lines || []).slice(0, 300).map(function (x) { return [+(+x[0] || 0).toFixed(1), String(x[1] || '').slice(0, 90)]; });
  cache.put(lyKey_(p.room, code), JSON.stringify(l), l.length ? 21600 : 60);
  if (asks_(p.room).some(function (x) { return x.ly === code; })) withLock_(function () {
    cache.put('MQ_' + p.room, JSON.stringify(asks_(p.room).filter(function (x) { return x.ly !== code; })), 60);
  }, p.room);
  return true;
}
/** มือถือขอเนื้อของเพลง MIDI ที่อยู่ในคิวหรือกำลังร้อง: { l: […] } หรือ { wait: true } = ฝากคำขอไว้ให้จอหลักแล้ว ให้ถามใหม่ */
function lyrGet(cred, code) {
  const r = requireRoom_(cred), cache = CacheService.getScriptCache();
  code = String(code || '').slice(0, 40);
  const st = loadQ_(r.room);
  if (!r.midi || !st.queue.concat(st.now ? [st.now] : []).some(function (x) { return x.src === 'midi' && x.code === code; })) throw new Error('เพลงนี้ไม่อยู่ในคิวแล้ว');
  const hit = cache.get(lyKey_(r.room, code));
  if (hit) return { l: JSON.parse(hit) };
  if (!asks_(r.room).some(function (x) { return x.ly === code; })) withLock_(function () {
    const a = asks_(r.room).filter(function (x) { return x.ly !== code; }).slice(-7);
    a.push({ id: 'L' + lyKey_('', code).slice(4, 19), q: '', ly: code, t: Date.now() });
    cache.put('MQ_' + r.room, JSON.stringify(a), 60);
  }, r.room);
  return { wait: true };
}
// ---------- มือถือค้นเพลง MIDI ในเครื่องของห้อง ----------
// ไฟล์และรายชื่อเพลงอยู่ในเครื่องเท่านั้น: มือถือฝากคำค้นไว้ใน Cache → เครื่องค้นเองแล้วส่งกลับเฉพาะผลที่เจอ (ไม่เกิน 60 เพลง เก็บ 2 นาที)
function asks_(room) {
  const raw = CacheService.getScriptCache().get('MQ_' + room);
  return raw ? JSON.parse(raw).filter(function (x) { return Date.now() - x.t < 20000; }) : [];
}
function midiFind(cred, q) {
  const r = requireRoom_(cred);
  if (!r.midi) throw new Error('ห้องนี้ไม่ได้เปิดใช้เพลง MIDI');
  q = String(q || '').trim().toLowerCase().slice(0, 60);
  if (!q) return { id: '', items: [] };
  const id = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, q, Utilities.Charset.UTF_8)).slice(0, 16);
  const cache = CacheService.getScriptCache(), hit = cache.get('MR_' + r.room + '_' + id);
  if (hit) return { id: id, items: JSON.parse(hit) };
  withLock_(function () {
    const a = asks_(r.room).filter(function (x) { return x.id !== id; }).slice(-7);
    a.push({ id: id, q: q, t: Date.now() });
    cache.put('MQ_' + r.room, JSON.stringify(a), 60);
  });
  return { id: id };
}
/** มือถือมารับผล: null = ยังไม่มีคำตอบ */
function midiGot(cred, id) {
  const r = requireRoom_(cred), hit = CacheService.getScriptCache().get('MR_' + r.room + '_' + String(id || '').slice(0, 16));
  return hit ? JSON.parse(hit) : null;
}
/** เครื่องที่มีเพลง MIDI ส่งผลค้นกลับ: list = [{ id, items: [[รหัส, ชื่อ, ศิลปิน], …] }] */
function midiAnswer(key, list) {
  const p = requirePlayer_(key), cache = CacheService.getScriptCache();
  if (!p.midi) return false;
  const done = {};
  (list || []).slice(0, 8).forEach(function (x) {
    const id = String(x.id || '').slice(0, 16);
    const items = (x.items || []).slice(0, 60).map(function (s) { return [String(s[0]).slice(0, 40), String(s[1] || '').slice(0, 100), String(s[2] || '').slice(0, 80)]; });
    cache.put('MR_' + p.room + '_' + id, JSON.stringify(items), 120);
    done[id] = 1;
  });
  withLock_(function () { cache.put('MQ_' + p.room, JSON.stringify(asks_(p.room).filter(function (x) { return !done[x.id]; })), 60); });
  return true;
}
/** วิดีโอ VCD ที่เลือกจากเครื่องของห้องเอง (L001 หรือ ZV001) ไม่ได้มาจากคลังใน Drive */
function localVcd_(code) { return /^(L|ZV)\d{3,}$/.test(String(code || '')); }
function qAdd(cred, item) {
  const r = requireRoom_(cred), role = r.role;
  item = item || {};
  const yt = item.src === 'yt';
  const vid = yt ? String(item.vid || '').replace(/[^\w-]/g, '').slice(0, 20) : '';
  if (yt && vid.length !== 11) throw new Error('ลิงก์ YouTube ไม่ถูกต้อง');
  const midi = item.src === 'midi'; // เพลง MIDI ของห้อง (ในเครื่อง หรือคลัง MIDI ใน Drive)
  if (midi && !r.midi) throw new Error('ห้องนี้ไม่ได้เปิดใช้เพลง MIDI');
  if (!yt && !midi && !r.lib && !(role === 'admin' && localVcd_(item.code))) throw new Error('ลิงก์นี้จองได้เฉพาะเพลงจาก YouTube');
  return withLock_(function () {
    const st = loadQ_(r.room);
    if (role === 'guest' && st.status && st.status.noAdd) throw new Error('ตอนนี้เป็นเวลาเงียบ งดรับจองเพลงเพิ่มครับ');
    if (st.queue.length >= 300) throw new Error('คิวเต็มแล้ว');
    const dev = String(item.dev || '').replace(/[^\w-]/g, '').slice(0, 24);
    const who = String(item.by || (role === 'admin' ? 'ผู้ควบคุม' : 'แขก')).slice(0, 30);
    if (guestLeft_(st, role, dev, who) <= 0) throw new Error(waitMsg_(st));
    const dup = st.queue.findIndex(function (x) { return yt ? x.vid === vid : (!x.vid && x.code === String(item.code)); });
    if (dup >= 0) throw new Error('เพลงนี้อยู่ในคิวแล้ว (ลำดับที่ ' + (dup + 1) + ')');
    const q = {
      qid: Utilities.getUuid().slice(0, 8),
      src: yt ? 'yt' : midi ? 'midi' : 'drive',
      code: yt ? 'YT:' + vid : String(item.code || '').slice(0, 40),
      title: String(item.title || '').slice(0, 150),
      artist: String(item.artist || '').slice(0, 120),
      by: who
    };
    if (dev) q.dev = dev;
    if (yt) { q.vid = vid; q.dur = String(item.dur || '').slice(0, 10); }
    st.queue.push(q);
    return publicState_(saveQ_(st), role);
  }, r.room);
}
/** op: up | down | top | del | shuffle (สุ่มลำดับทั้งคิว) | clear (ล้างคิว) */
function qOp(cred, qid, op) {
  const r = requireRoom_(cred), role = r.role;
  if (role !== 'admin') throw new Error('เฉพาะผู้ควบคุมที่จัดลำดับคิวได้');
  return withLock_(function () {
    const st = loadQ_(r.room);
    if (op === 'shuffle') {
      for (let k = st.queue.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); const t = st.queue[k]; st.queue[k] = st.queue[j]; st.queue[j] = t; }
      return publicState_(saveQ_(st), role);
    }
    if (op === 'clear') { st.queue = []; return publicState_(saveQ_(st), role); }
    const i = st.queue.findIndex(function (x) { return x.qid === qid; });
    if (i >= 0) {
      const x = st.queue.splice(i, 1)[0];
      if (op === 'up') st.queue.splice(Math.max(0, i - 1), 0, x);
      else if (op === 'down') st.queue.splice(Math.min(st.queue.length, i + 1), 0, x);
      else if (op === 'top') st.queue.unshift(x);
      // del: ไม่ใส่กลับ
    }
    return publicState_(saveQ_(st), role);
  }, r.room);
}
function qPlayNext(key) {
  const p = requirePlayer_(key);
  return withLock_(function () {
    const st = loadQ_(p.room);
    const item = st.queue.shift() || null;
    st.now = item;
    return { item: item, state: publicState_(saveQ_(st), 'admin') };
  }, p.room);
}
function qSetNow(key, item) {
  const p = requirePlayer_(key);
  return withLock_(function () {
    const st = loadQ_(p.room);
    st.now = item || null;
    return publicState_(saveQ_(st), 'admin');
  }, p.room);
}
/** ผู้ควบคุมสั่งจอหลัก: next | toggle | restart (เริ่มเพลงนี้ใหม่) | back10 / fwd10 | vocal (สลับเสียงร้องนำ) | voxup / voxdown (ระดับเสียงร้องที่เหลือ) | wheel (หมุนวงล้อสุ่มเพลง) | dj (เปิด/ปิด Auto-DJ) | full (เต็มจอ/ทีวี) | keyup / keydown / keyreset | volup / voldown */
/** ค่าตั้งของห้อง (ใช้ร่วมกันทุกจอของห้อง เช่น จอร้องเพลง + จอควบคุม) */
const RS_HEAD = 0; // อินโทรของคลิป RS Karaoke (วินาที) ต้องตรงกับ RS_HEAD ใน source/app.html
function cfgClean_(cfg) {
  const t = function (v, d) { return /^\d{1,2}:\d{2}$/.test(String(v)) ? String(v) : d; };
  const skip = function (v) { return Math.max(0, Math.min(60, Math.round(+v || 0))); };
  return { ann: cfg.ann !== false, quiet: !!cfg.quiet, qFrom: t(cfg.qFrom, '22:00'), qTo: t(cfg.qTo, '06:00'),
    qVol: Math.max(0.1, Math.min(1, +cfg.qVol || 0.5)), qNoAdd: !!cfg.qNoAdd, perGuest: Math.max(0, Math.min(20, Math.floor(+cfg.perGuest || 0))),
    lySize: Math.max(0.6, Math.min(2, +cfg.lySize || 1)), lyCol: Math.max(0, Math.min(5, Math.floor(+cfg.lyCol || 0))), lyOut: !!cfg.lyOut,
    dj: !!cfg.dj, djSrc: /^(hit|pl:\w{1,20})$/.test(String(cfg.djSrc)) ? String(cfg.djSrc) : '', yHead: skip(cfg.yHead), gHead: cfg.gHead === undefined ? 18 : skip(cfg.gHead), rHead: cfg.rHead === undefined ? RS_HEAD : skip(cfg.rHead), yTail: skip(cfg.yTail), skVcd: !!cfg.skVcd,
    shout: cfg.shout !== false, clap: cfg.clap !== false, lang: cfg.lang === 'en' ? 'en' : '', theme: ['velvet', 'pad', 'glass'].indexOf(cfg.theme) >= 0 ? cfg.theme : '' };
}
function qCfg(key, cfg) {
  const p = requirePlayer_(key);
  return withLock_(function () {
    const st = loadQ_(p.room);
    st.cfg = cfgClean_(cfg || {});
    return publicState_(saveQ_(st), 'admin');
  }, p.room);
}
// ---------- รหัสตั้งค่าของห้อง (กันแขกเข้าหมวดที่ล็อกในหน้าตั้งค่า) ----------
function lockKey_(room) { return 'LOCK_' + room; }
function setRoomLock(key, pin, oldPin) {
  const p = requirePlayer_(key);
  if (p.demo || p.tv) throw new Error('ลิงก์ทดลองใช้ส่วนนี้ไม่ได้');
  const cur = getProp_(lockKey_(p.room));
  if (cur && !lockOk_(cur, oldPin)) throw new Error('รหัสเดิมไม่ถูกต้อง');
  pin = String(pin || '');
  if (!pin) { delProp_(lockKey_(p.room)); return { lockOn: false }; }
  if (!/^\d{4,6}$/.test(pin)) throw new Error('รหัสต้องเป็นตัวเลข 4–6 หลัก');
  const salt = Utilities.getUuid().slice(0, 8);
  setProp_(lockKey_(p.room), salt + '$' + pwHash_(pin, salt));
  return { lockOn: true };
}
function lockOk_(stored, pin) { const i = stored.indexOf('$'); return pwHash_(String(pin || ''), stored.slice(0, i)) === stored.slice(i + 1); }
function checkRoomLock(key, pin) {
  const p = requirePlayer_(key);
  const cache = CacheService.getScriptCache(), bk = 'LKBAD_' + p.room, bad = +(cache.get(bk) || 0);
  if (bad >= 5) throw new Error('ใส่รหัสผิดหลายครั้ง รอ 15 นาทีแล้วลองใหม่');
  const cur = getProp_(lockKey_(p.room));
  if (!cur || lockOk_(cur, pin)) { cache.remove(bk); return true; }
  cache.put(bk, String(bad + 1), 900);
  throw new Error('รหัสไม่ถูกต้อง');
}
function qCmd(cred, c) {
  const r = requireRoom_(cred), role = r.role;
  if (role !== 'admin') throw new Error('เฉพาะผู้ควบคุม');
  if (['next', 'toggle', 'vocal', 'full', 'keyup', 'keydown', 'keyreset', 'restart', 'back10', 'fwd10', 'volup', 'voldown', 'voxup', 'voxdown', 'wheel', 'dj'].indexOf(c) < 0) throw new Error('คำสั่งไม่ถูกต้อง');
  return withLock_(function () {
    const st = loadQ_(r.room);
    if (c === 'dj') { // เป็นค่าตั้งของห้อง ทุกจอเห็นตรงกัน
      if (!st.cfg) throw new Error('เปิดจอหลักก่อน แล้วลองใหม่');
      st.cfg.dj = !st.cfg.dj;
      return publicState_(saveQ_(st), role);
    }
    st.cmd = { id: Utilities.getUuid().slice(0, 8), c: c, t: Date.now() };
    // เก็บคำสั่งล่าสุดไว้ 10 รายการ กดรัว ๆ จะไม่หาย
    st.cmds = (st.cmds || []).filter(function (x) { return st.cmd.t - x.t < 30000; }).slice(-9).concat([st.cmd]);
    return publicState_(saveQ_(st), role);
  }, r.room);
}
/** จอหลักแจ้งสถานะให้รีโมทเห็น: { ch: 'st'|'L'|'R', vocal: true/false (เพลงนี้สลับเสียงร้องได้ไหม), paused, full, key, keyOk, quiet, noAdd } */
function qStatus(key, status) {
  const p = requirePlayer_(key);
  status = status || {};
  return withLock_(function () {
    const st = loadQ_(p.room);
    st.status = { ch: String(status.ch || 'st').slice(0, 2), vox: Math.max(0, Math.min(100, Math.round(+status.vox || 0))), vocal: !!status.vocal, mel: status.mel === 'on' || status.mel === 'off' ? status.mel : '', midi: Math.max(0, Math.floor(+status.midi || 0)), paused: !!status.paused, full: !!status.full,
      key: Math.max(-12, Math.min(12, Math.round(+status.key || 0))), keyOk: !!status.keyOk, quiet: !!status.quiet, noAdd: !!status.noAdd,
      perGuest: Math.max(0, Math.min(20, Math.floor(+status.perGuest || 0))) };
    return publicState_(saveQ_(st), 'admin');
  }, p.room);
}
function newPin(key) {
  const p = requirePlayer_(key);
  if (p.demo || p.tv) throw new Error('ลิงก์ทดลองใช้ส่วนนี้ไม่ได้');
  if (p.owner) { delProp_('ROOM_PIN'); roomPin_(); }
  else withLock_(function () { const f = friends_(); f[p.room].pin = newFriendPin_(); saveFriends_(f); });
  return publicState_(loadQ_(p.room), 'admin');
}
/** ตั้งเวลาเริ่มเล่น (วินาที) ของเพลงในคิว — qid = '*' คือทุกเพลงในคิว, sec = 0 คือเริ่มจากต้นเพลง */
function qSetStart(cred, qid, sec) {
  const r = requireRoom_(cred);
  if (r.role !== 'admin') throw new Error('เฉพาะผู้ควบคุมที่ตั้งเวลาเริ่มได้');
  sec = Math.max(0, Math.min(900, Math.round(+sec || 0)));
  return withLock_(function () {
    const st = loadQ_(r.room);
    st.queue.forEach(function (x) { if (qid === '*' || x.qid === qid) { if (sec) x.start = sec; else delete x.start; } });
    return publicState_(saveQ_(st), r.role);
  }, r.room);
}
/** เสียงเชียร์จากโทรศัพท์: clap | party | laugh | love */
function qCheer(cred, k, by) {
  const r = requireRoom_(cred);
  k = String(k || '');
  if (STICKERS.indexOf(k) < 0) {
    const id = k.replace(/^c:/, '');
    if (k.indexOf('c:') !== 0 || !stickerList({ key: adminKey_() }).some(function (x) { return x.id === id; })) throw new Error('ไม่รู้จักสติกเกอร์นี้');
  }
  return withLock_(function () {
    const st = loadQ_(r.room);
    const now = Date.now();
    st.cheers = (st.cheers || []).filter(function (c) { return now - c.t < 20000; }).slice(-7);
    st.cheers.push({ id: Utilities.getUuid().slice(0, 8), k: k, by: String(by || '').slice(0, 20), t: now });
    return publicState_(saveQ_(st), r.role);
  }, r.room);
}

/** ข้อความแซวจากโทรศัพท์ ขึ้นกลางจอใหญ่ (เจ้าของปิดได้ในตั้งค่า) เครื่องละ 1 ข้อความต่อ 8 วินาที */
function qShout(cred, text, by, dev) {
  const r = requireRoom_(cred);
  text = String(text || '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
  text = Array.from(text).slice(0, 60).join('');
  if (!text) throw new Error('พิมพ์ข้อความก่อน');
  const cache = CacheService.getScriptCache(), ck = 'SH_' + r.room + '_' + String(dev || by || '').slice(0, 40);
  return withLock_(function () {
    const st = loadQ_(r.room), now = Date.now();
    if (r.role === 'guest' && st.cfg && st.cfg.shout === false) throw new Error('ห้องนี้ปิดรับข้อความขึ้นจอ');
    if (cache.get(ck)) throw new Error('รอสักครู่แล้วค่อยส่งใหม่นะ');
    cache.put(ck, '1', 8);
    st.cheers = (st.cheers || []).filter(function (c) { return now - c.t < 20000; }).slice(-7);
    st.cheers.push({ id: Utilities.getUuid().slice(0, 8), k: 'msg', m: text, by: String(by || '').slice(0, 20), t: now });
    return publicState_(saveQ_(st), r.role);
  }, r.room);
}

// ---------------- ชีตบันทึก "คาราโอเกะ_บันทึก" (สร้างให้อัตโนมัติใน Drive ของบัญชีที่ติดตั้ง) ----------------
// แผ่น "ช่องเสียงร้อง": จำว่าแต่ละเพลงต้องปิดเสียงร้องช่องไหน (st = เปิด, L = ใช้ช่องซ้าย, R = ใช้ช่องขวา)
// แผ่น "เพลงเสีย": รายการเพลงที่ถูกแจ้งว่าภาพแตก เสียงเสีย หรือเปิดไม่ได้ (แก้คอลัมน์ "สถานะ" เองได้)
const LOG_TABS = {
  vocal: ['ช่องเสียงร้อง', ['รหัสเพลง', 'ช่องเสียง', 'ชื่อเพลง', 'แก้ล่าสุด'], 'A:A'],
  bad: ['เพลงเสีย', ['เวลา', 'รหัสเพลง', 'ชื่อเพลง', 'อาการ', 'รายละเอียด', 'ผู้แจ้ง', 'สถานะ'], 'B:B'],
  hist: ['ประวัติการร้อง', ['เวลา', 'รหัสเพลง', 'ชื่อเพลง', 'ศิลปิน', 'ผู้จอง', 'แหล่ง', 'YouTube', 'ห้อง'], 'B:B'],
  pl: ['เพลย์ลิสต์', ['รหัสลิสต์', 'ชื่อ', 'ห้อง', 'จำนวนเพลง', 'แก้ล่าสุด', 'ข้อมูล (อย่าแก้)'], 'A:A'],
  stk: ['สติกเกอร์', ['รหัส', 'ข้อความ/อีโมจิ', 'เสียง', 'รูป (อย่าแก้)'], 'A:A'],
  fb: ['ความเห็น', ['เวลา', 'เรื่อง', 'ข้อความ', 'ติดต่อกลับ', 'ชื่อ', 'ห้อง', 'ส่งจาก', 'สถานะ', 'รหัส (อย่าแก้)'], 'C:F']
};
// ---------------- สติกเกอร์ (เสียงเชียร์) ----------------
const STICKERS = ['clap', 'party', 'laugh', 'love', 'fire', 'like', 'wow', 'cry', 'beer', 'mic', 'hundred', 'pray', 'whistle'];
const STICKER_SOUNDS = ['clap', 'party', 'laugh', 'love', 'pop', 'whoosh', 'wow', 'sad', 'clink', 'drum', 'ding', 'whistle', 'none'];
/** สติกเกอร์ที่เจ้าของเพิ่มเอง (ทุกห้องใช้ร่วมกัน) */
function stickerList(cred) {
  requireRoom_(cred);
  const cache = CacheService.getScriptCache();
  const hit = getBig_(cache, 'stk');
  if (hit) return hit;
  const out = [];
  if (getProp_('LOG_SHEET')) {
    const v = logTab_('stk').getDataRange().getValues();
    for (let i = 1; i < v.length; i++) if (v[i][0]) out.push({ id: String(v[i][0]), label: String(v[i][1]), sound: String(v[i][2] || 'pop'), img: String(v[i][3] || '') });
  }
  try { putBig_(cache, 'stk', out, 3600); } catch (e) { }
  return out;
}
/** เพิ่มสติกเกอร์: label = อีโมจิหรือข้อความสั้น, img = รูปที่ย่อแล้ว (data:image/...) ไม่บังคับ */
function stickerAdd(key, x) {
  requireAdmin_(key);
  x = x || {};
  const label = String(x.label || '').trim().slice(0, 16);
  const img = String(x.img || '');
  if (!label && !img) throw new Error('ใส่อีโมจิ ข้อความ หรือรูปอย่างใดอย่างหนึ่ง');
  if (img && (img.indexOf('data:image/') !== 0 || img.length > 45000)) throw new Error('รูปใหญ่เกินไป');
  const sound = STICKER_SOUNDS.indexOf(x.sound) >= 0 ? x.sound : 'pop';
  const safeLabel = /^[=+\-@]/.test(label) ? "'" + label : label; // กันชีตตีความเป็นสูตร
  return withLock_(function () {
    const sh = logTab_('stk');
    if (sh.getLastRow() > 40) throw new Error('เพิ่มสติกเกอร์ได้ไม่เกิน 40 อัน');
    sh.appendRow(['s' + Utilities.getUuid().replace(/-/g, '').slice(0, 8), safeLabel, sound, img]);
    CacheService.getScriptCache().remove('stk_n');
    return stickerList({ key: key });
  });
}
function stickerDel(key, id) {
  requireAdmin_(key);
  return withLock_(function () {
    const sh = logTab_('stk'), v = sh.getDataRange().getValues();
    for (let i = v.length - 1; i >= 1; i--) if (String(v[i][0]) === id) sh.deleteRow(i + 1);
    CacheService.getScriptCache().remove('stk_n');
    return stickerList({ key: key });
  });
}
function logBook_() {
  const id = getProp_('LOG_SHEET');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* ถูกลบ → สร้างใหม่ */ } }
  const ss = SpreadsheetApp.create('คาราโอเกะ_บันทึก');
  const first = ss.getSheets()[0];
  Object.keys(LOG_TABS).forEach(function (k) { logTabIn_(ss, k); });
  ss.deleteSheet(first);
  setProp_('LOG_SHEET', ss.getId());
  return ss;
}
function logTabIn_(ss, k) {
  const t = LOG_TABS[k];
  let sh = ss.getSheetByName(t[0]);
  if (!sh) {
    sh = ss.insertSheet(t[0]);
    sh.getRange(t[2]).setNumberFormat('@'); // รหัสเพลงเป็นข้อความ (กัน 0001 กลายเป็น 1)
    sh.getRange(1, 1, 1, t[1].length).setValues([t[1]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function logTab_(k) { return logTabIn_(logBook_(), k); }
function vocals_() {
  const cache = CacheService.getScriptCache();
  const hit = getBig_(cache, 'vocals');
  if (hit) return hit;
  const map = {};
  if (getProp_('LOG_SHEET')) {
    const v = logTab_('vocal').getDataRange().getDisplayValues();
    for (let i = 1; i < v.length; i++) if (v[i][0] && /^(st|L|R|C)$/.test(v[i][1])) map[v[i][0]] = v[i][1];
  }
  putBig_(cache, 'vocals', map, 21600);
  return map;
}
/** จอหลักบันทึกช่องเสียงร้องของเพลง */
function setVocal(key, code, ch, title) {
  if (requirePlayer_(key).demo) return true;
  code = String(code || '').trim().slice(0, 40);
  if (!code || ['st', 'L', 'R', 'C'].indexOf(ch) < 0) throw new Error('ข้อมูลไม่ถูกต้อง');
  return withLock_(function () {
    const sh = logTab_('vocal');
    const found = sh.getRange('A:A').createTextFinder(code).matchEntireCell(true).findNext();
    const row = [code, ch, String(title || '').slice(0, 150), new Date()];
    if (found) sh.getRange(found.getRow(), 1, 1, 4).setValues([row]);
    else sh.appendRow(row);
    CacheService.getScriptCache().remove('vocals_n');
    return true;
  });
}
/** แจ้งเพลงเสีย (จอหลัก หรือโทรศัพท์ที่สแกน QR) */
function reportSong(cred, r) {
  const who = requireRoom_(cred), role = who.role;
  if (who.demo) return { ok: true };
  r = r || {};
  const code = String(r.code || '').trim().slice(0, 40);
  if (!code) throw new Error('ไม่มีรหัสเพลง');
  const problem = String(r.problem || 'อื่น ๆ').slice(0, 40);
  const cache = CacheService.getScriptCache();
  const ck = 'rep_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, code + '|' + problem, Utilities.Charset.UTF_8));
  if (cache.get(ck)) return { ok: true, dup: true }; // แจ้งซ้ำอาการเดิมภายใน 10 นาที ไม่บันทึกซ้ำ
  withLock_(function () {
    logTab_('bad').appendRow([new Date(), code, String(r.title || '').slice(0, 150), problem, String(r.note || '').slice(0, 300),
      String(r.by || (role === 'admin' ? 'ผู้ควบคุม' : 'แขก')).slice(0, 30), 'รอตรวจ']);
  });
  cache.put(ck, '1', 600);
  return { ok: true };
}
/** จอหลักบันทึกว่าเพลงนี้ถูกร้อง (ใช้ทำ "ร้องบ่อย" / "ร้องล่าสุด") */
function logPlay(key, it) {
  const p = requirePlayer_(key);
  if (p.demo) return false;
  it = it || {};
  const code = String(it.code || '').trim().slice(0, 40);
  if (!code) return false;
  withLock_(function () {
    const sh = logTab_('hist');
    if (!sh.getRange(1, 8).getValue()) sh.getRange(1, 8).setValue('ห้อง').setFontWeight('bold'); // ชีตเก่าที่ยังไม่มีคอลัมน์ห้อง
    sh.appendRow([new Date(), code, String(it.title || '').slice(0, 150), String(it.artist || '').slice(0, 120),
      String(it.by || '').slice(0, 30), it.src === 'yt' ? 'YouTube' : it.src === 'midi' ? 'MIDI' : 'คลังเพลง', it.src === 'yt' ? String(it.vid || '').slice(0, 20) : '', p.room]);
  });
  CacheService.getScriptCache().remove('top_' + p.room);
  return true;
}
/** เพลงร้องบ่อย (นับย้อนหลัง 90 วัน) และร้องล่าสุด — แยกตามห้อง (แถวเก่าที่ไม่มีห้อง = ห้องเจ้าของ) */
function topSongs(cred) {
  const room = requireRoom_(cred).room;
  if (isDemo_(room)) return { top: [], recent: [] };
  const cache = CacheService.getScriptCache();
  const hit = cache.get('top_' + room);
  if (hit) return JSON.parse(hit);
  const out = { top: [], recent: [] };
  if (getProp_('LOG_SHEET')) {
    const sh = logTab_('hist');
    const n = sh.getLastRow() - 1;
    if (n > 0) {
      const m = Math.min(n, 20000); // อ่านเฉพาะ 20,000 แถวล่าสุด
      const v = sh.getRange(sh.getLastRow() - m + 1, 1, m, 8).getValues().filter(function (r) { return String(r[7] || 'main') === room; });
      const since = Date.now() - 90 * 864e5, count = {}, info = {}, seen = {};
      v.forEach(function (r) {
        const code = String(r[1]); if (!code) return;
        info[code] = { code: code, title: String(r[2]), artist: String(r[3]), src: histSrc_(r[5]), vid: String(r[6] || '') };
        if (r[0] instanceof Date && r[0].getTime() >= since) count[code] = (count[code] || 0) + 1;
      });
      out.top = Object.keys(count).sort(function (a, b) { return count[b] - count[a]; }).slice(0, 30)
        .map(function (c) { const x = info[c]; x.n = count[c]; return x; });
      for (let i = v.length - 1; i >= 0 && out.recent.length < 30; i--) {
        const c = String(v[i][1]); if (!c || seen[c]) continue; seen[c] = 1;
        out.recent.push({ code: c, title: String(v[i][2]), artist: String(v[i][3]), src: histSrc_(v[i][5]), vid: String(v[i][6] || '') });
      }
    }
  }
  try { cache.put('top_' + room, JSON.stringify(out), 300); } catch (e) { /* ใหญ่เกิน ไม่เก็บ */ }
  return out;
}
// ---------------- เพลย์ลิสต์ในแอป (เก็บในชีต "คาราโอเกะ_บันทึก" แผ่น "เพลย์ลิสต์" แยกตามห้อง) ----------------
function histSrc_(v) { return v === 'YouTube' ? 'yt' : v === 'MIDI' ? 'midi' : 'drive'; }
function plClean_(items) {
  return (items || []).slice(0, 300).map(function (it) {
    const x = plItem1_(it);
    if (+it.start > 0) x.start = Math.min(900, Math.round(+it.start));
    return x;
  }).filter(function (it) { return it.src === 'yt' ? it.vid.length === 11 : !!it.code; });
}
function plItem1_(it) {
    return it.src === 'yt' || it.vid
      ? { src: 'yt', vid: String(it.vid || '').replace(/[^\w-]/g, '').slice(0, 11), code: 'YT:' + String(it.vid || '').slice(0, 11), title: String(it.title || '').slice(0, 120), artist: String(it.artist || '').slice(0, 80), dur: String(it.dur || '').slice(0, 10) }
      : { src: it.src === 'midi' ? 'midi' : 'drive', code: String(it.code || '').slice(0, 40), title: String(it.title || '').slice(0, 120), artist: String(it.artist || '').slice(0, 80) };
}
function plFind_(sh, room, id) {
  const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (String(v[i][0]) === id && String(v[i][2]) === room) return { row: i + 1, v: v[i] };
  return null;
}
/** รายชื่อเพลย์ลิสต์ของห้อง (ทุกคนในห้องดูได้) */
function plList(cred) {
  const r = requireRoom_(cred);
  if (r.demo) return [];
  if (!getProp_('LOG_SHEET')) return [];
  const v = logTab_('pl').getDataRange().getValues(), out = [];
  for (let i = 1; i < v.length; i++) if (String(v[i][2]) === r.room && v[i][0])
    out.push({ id: String(v[i][0]), name: String(v[i][1]), n: +v[i][3] || 0, updated: v[i][4] instanceof Date ? v[i][4].getTime() : 0 });
  return out.sort(function (a, b) { return b.updated - a.updated; });
}
function plGet(cred, id) {
  const r = requireRoom_(cred);
  if (r.demo) throw new Error('ลิงก์ทดลองใช้ส่วนนี้ไม่ได้');
  const f = plFind_(logTab_('pl'), r.room, String(id));
  if (!f) throw new Error('ไม่พบเพลย์ลิสต์นี้ (อาจถูกลบไปแล้ว)');
  let items = []; try { items = JSON.parse(f.v[5] || '[]'); } catch (e) { }
  return { id: String(f.v[0]), name: String(f.v[1]), items: items };
}
/** สร้างใหม่ (ไม่มี id) หรือบันทึกทับ — เฉพาะเครื่องเล่น/ผู้ควบคุม */
function plSave(cred, pl) {
  const r = requireRoom_(cred);
  if (r.demo) throw new Error('ลิงก์ทดลองใช้ส่วนนี้ไม่ได้');
  if (r.role !== 'admin') throw new Error('เฉพาะผู้ควบคุมที่สร้าง/แก้เพลย์ลิสต์ได้');
  pl = pl || {};
  const name = String(pl.name || '').trim().slice(0, 60) || 'เพลย์ลิสต์ใหม่';
  const items = plClean_(pl.items);
  const json = JSON.stringify(items);
  if (json.length > 49000) throw new Error('เพลย์ลิสต์ยาวเกินไป (เก็บได้ประมาณ 250 เพลง)');
  return withLock_(function () {
    const sh = logTab_('pl');
    let id = String(pl.id || '');
    const f = id ? plFind_(sh, r.room, id) : null;
    const row = [id, name, r.room, items.length, new Date(), json];
    if (f) sh.getRange(f.row, 1, 1, 6).setValues([row]);
    else { id = 'p' + Utilities.getUuid().replace(/-/g, '').slice(0, 8); row[0] = id; sh.appendRow(row); }
    return { id: id, name: name, items: items, list: plList(cred) };
  });
}
function plDel(cred, id) {
  const r = requireRoom_(cred);
  if (r.demo) throw new Error('ลิงก์ทดลองใช้ส่วนนี้ไม่ได้');
  if (r.role !== 'admin') throw new Error('เฉพาะผู้ควบคุมที่ลบเพลย์ลิสต์ได้');
  return withLock_(function () {
    const sh = logTab_('pl'), f = plFind_(sh, r.room, String(id));
    if (f) sh.deleteRow(f.row);
    return plList(cred);
  });
}
function getLogUrl(key) {
  requireAdmin_(key);
  return logBook_().getUrl();
}

// ---------------- Cache ก้อนใหญ่ (แบ่งเป็นชิ้น) ----------------
function putBig_(cache, name, obj, ttl) {
  const s = JSON.stringify(obj);
  const n = Math.ceil(s.length / 30000); // ภาษาไทยใช้ 3 ไบต์ต่อตัวอักษร; Cache รับได้ไม่เกิน 100 KB ต่อค่า
  const m = {};
  for (let i = 0; i < n; i++) m[name + '_' + i] = s.slice(i * 30000, (i + 1) * 30000);
  m[name + '_n'] = String(n);
  cache.putAll(m, ttl);
}
function getBig_(cache, name) {
  const n = +cache.get(name + '_n');
  if (!n) return null;
  const keys = [];
  for (let i = 0; i < n; i++) keys.push(name + '_' + i);
  const got = cache.getAll(keys);
  let s = '';
  for (let i = 0; i < n; i++) { if (got[keys[i]] == null) return null; s += got[keys[i]]; }
  return JSON.parse(s);
}

/** กดรันครั้งแรกในตัวแก้ไข เพื่อให้สิทธิ์ Sheet + Drive */
function authorize() {
  SpreadsheetApp.openById(SHEET_ID).getName();
  DriveApp.getFolderById(fileId_(DEFAULT_FOLDER)).getName();
  DriveApp.getRootFolder().getName();
  UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }
  });
  adminKey_(); roomPin_();
  Logger.log('ส่งอีเมลแจ้งโอนได้อีกวันนี้: ' + MailApp.getRemainingDailyQuota());
  try { YouTube.Search.list('id', { q: 'karaoke', maxResults: 1 }); } catch (e) { Logger.log('ยังไม่ได้เปิดบริการ YouTube Data API: ' + e.message); }
  Logger.log('ให้สิทธิ์เรียบร้อย');
}
