/**
 * คาราโอเกะแท็บเล็ต — ตัวโหลดจาก GitHub
 * วางไฟล์นี้ครั้งเดียว ต่อไปโค้ดทั้งหมด (server.js และหน้าเว็บ) จะดึงจาก GitHub เอง
 * แก้โค้ดบน GitHub แล้วมีผลภายใน 10 นาที หรือทันทีเมื่อเปิดลิงก์ต่อท้าย &refresh=1 / รันฟังก์ชัน updateNow
 *
 * ต้องตั้งค่า (การตั้งค่าโปรเจกต์ > คุณสมบัติของสคริปต์):
 *   GITHUB_TOKEN = โทเค็น GitHub แบบ fine-grained (อ่านอย่างเดียว เฉพาะ repo นี้)
 */

const GH_REPO = 'asorapech-art/karaoke-tablet';
const GH_BRANCH = 'main';
const GH_DIR = 'app/';
const FRESH_SEC = 600;      // ใช้โค้ดที่เก็บไว้ 10 นาที แล้วค่อยดึงใหม่
const STALE_SEC = 21600;    // ถ้า GitHub ล่ม ใช้โค้ดชุดล่าสุดที่เคยดึงได้ (สูงสุด 6 ชั่วโมง)

// ---------------- หน้าเว็บ ----------------
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.refresh) clearCache_();
  const page = (p.room || p.ctl) ? 'remote' : 'index';
  let html = src_(page + '.html');
  html = html.replace(/<\?!=\s*include\('([\w-]+)'\)\s*\?>/g, function (m, name) { return src_(name + '.html'); });
  return HtmlService.createHtmlOutput(html)
    .setTitle(p.room ? 'จองเพลงคาราโอเกะ' : 'คาราโอเกะแท็บเล็ต')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** หน้าเว็บเรียกทุกคำสั่งผ่านฟังก์ชันนี้: google.script.run.api('ชื่อคำสั่ง', [อาร์กิวเมนต์]) */
function api(fn, args) {
  const lib = lib_();
  if (typeof fn !== 'string' || !Object.prototype.hasOwnProperty.call(lib, fn)) throw new Error('ไม่มีคำสั่ง ' + fn);
  return lib[fn].apply(null, args || []);
}

// ---------------- รันจากตัวแก้ไขสคริปต์ ----------------
function authorize() { lib_().authorize(); }
function linkFilesNow() { lib_().linkFilesNow(); }
function showLinks() { lib_().showLinks(); }
/** ดึงโค้ดล่าสุดจาก GitHub ทันที */
function updateNow() {
  clearCache_();
  ['server.js', 'index.html', 'core.html', 'app.html', 'remote.html'].forEach(function (f) { src_(f); });
  lib_();
  Logger.log('ดึงโค้ดล่าสุดจาก GitHub (' + GH_REPO + '@' + GH_BRANCH + ') เรียบร้อย');
}

// ---------------- ภายใน ----------------
let LIB_ = null;
function lib_() {
  if (!LIB_) LIB_ = (new Function(src_('server.js') + '\n;return API;'))();
  return LIB_;
}

function src_(name) {
  const cache = CacheService.getScriptCache();
  const fresh = cache.get('SRCV_' + name);
  if (fresh) {
    const hit = getBig_(cache, 'SRC_' + name);
    if (hit !== null) return hit;
  }
  try {
    const text = fetchGh_(name);
    putBig_(cache, 'SRC_' + name, text, STALE_SEC);
    cache.put('SRCV_' + name, '1', FRESH_SEC);
    return text;
  } catch (err) {
    const old = getBig_(cache, 'SRC_' + name);
    if (old !== null) return old;   // GitHub ใช้ไม่ได้ชั่วคราว ใช้ชุดเดิมไปก่อน
    throw err;
  }
}

function fetchGh_(name) {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('ยังไม่ได้ตั้ง GITHUB_TOKEN (การตั้งค่าโปรเจกต์ > คุณสมบัติของสคริปต์)');
  const url = 'https://api.github.com/repos/' + GH_REPO + '/contents/' + encodeURI(GH_DIR + name) + '?ref=' + encodeURIComponent(GH_BRANCH);
  const res = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code === 401 || code === 403) throw new Error('GitHub ไม่ยอมให้อ่าน (' + code + ') ตรวจ GITHUB_TOKEN ว่าถูกต้องและยังไม่หมดอายุ');
  if (code !== 200) throw new Error('ดึง ' + name + ' จาก GitHub ไม่ได้ (HTTP ' + code + ')');
  return res.getContentText('UTF-8');
}

function clearCache_() {
  const cache = CacheService.getScriptCache();
  cache.removeAll(['server.js', 'index.html', 'core.html', 'app.html', 'remote.html'].map(function (f) { return 'SRCV_' + f; }));
}

// เก็บข้อความยาวใน Cache แบบแบ่งชิ้น (Cache รับได้ไม่เกิน 100 KB ต่อค่า, ภาษาไทยใช้ 3 ไบต์ต่อตัวอักษร)
function putBig_(cache, name, text, ttl) {
  const n = Math.ceil(text.length / 30000) || 1;
  const m = {};
  for (let i = 0; i < n; i++) m[name + '_' + i] = text.slice(i * 30000, (i + 1) * 30000);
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
  return s;
}
