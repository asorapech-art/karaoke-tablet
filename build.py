"""สร้างไฟล์สำหรับ Apps Script และหน้าเว็บเดี่ยวจาก source/
ใช้: python3 build.py
  apps-script/index.html  หน้าจอหลัก (HTML + CSS) ดึงไฟล์อื่นด้วย <?!= include('...') ?>
  apps-script/core.html   โค้ดแกนกลาง: อ่าน ZIP/DBF/MIDI/NCN, ตัวแปลง VCD, Drive (source/core.js)
  apps-script/app.html    โค้ดหน้าจอหลัก: คิว, ตัวเล่น, YouTube, QR
  apps-script/demopack.html  เพลงตัวอย่างของลิงก์ทดลอง (tools/sample-pack/pack.zip เป็น base64)
  web/index.html          ไฟล์เดียวรวมทุกอย่าง สำหรับเปิดนอก Apps Script"""
import base64, io, re, zipfile, zlib
from pathlib import Path
root = Path(__file__).parent
core = (root / 'source' / 'core.js').read_text(encoding='utf-8')
app = (root / 'source' / 'app.html').read_text(encoding='utf-8')
tag = '<script>/*CORE*/</script>'
assert tag in app
i = app.index('<script type="module">')
j = app.index('</script>', i) + len('</script>')
module = app[i:j]
page = app[:i] + "<?!= include('app') ?>" + app[j:]
assert '<!--SHOP-->' in app  # หน้าขาย (apps-script/shop.html แก้ตรงนั้นได้เลย) มีเฉพาะใน Apps Script
page = page.replace('<!--SHOP-->', "<?!= include('shop') ?>")
assert '<!--LANG-->' in app  # เมนูภาษาอังกฤษ (apps-script/i18n.html แก้ตรงนั้นได้เลย) ต้องมาก่อนโค้ดอื่น
page = page.replace('<!--LANG-->', "<?!= include('i18n') ?>")
lang = (root / 'apps-script' / 'i18n.html').read_text(encoding='utf-8')
(root / 'apps-script' / 'index.html').write_text(page.replace(tag, "<?!= include('core') ?>"), encoding='utf-8')
(root / 'apps-script' / 'core.html').write_text('<script>\n' + core + '</script>\n', encoding='utf-8')
(root / 'apps-script' / 'app.html').write_text(module + '\n', encoding='utf-8')
(root / 'web').mkdir(exist_ok=True)
(root / 'web' / 'index.html').write_text(app.replace('<!--SHOP-->', '').replace('<!--LANG-->', lang).replace(tag, '<script>' + core + '</script>'), encoding='utf-8')
pack = (root / 'tools' / 'sample-pack' / 'pack.zip').read_bytes()
n = sum(x.lower().endswith('.mid') for x in zipfile.ZipFile(io.BytesIO(pack)).namelist())
(root / 'apps-script' / 'demopack.html').write_text(base64.encodebytes(pack).decode(), encoding='utf-8')
gs = root / 'apps-script' / 'Code.gs'  # v เปลี่ยนตามเนื้อไฟล์ เครื่องที่เคยโหลดไว้จะโหลดชุดใหม่เอง
code, hit = re.subn(r'const DEMO_PD = .*', f'const DEMO_PD = {{ v: {zlib.crc32(pack)}, s: {len(pack)}, n: {n} }};', gs.read_text(encoding='utf-8'))
assert hit == 1
gs.write_text(code, encoding='utf-8')
print('สร้าง apps-script/index.html, core.html, app.html และ web/index.html แล้ว')
