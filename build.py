"""สร้างไฟล์สำหรับ Apps Script และหน้าเว็บเดี่ยวจาก source/
ใช้: python3 build.py
  apps-script/index.html  หน้าจอหลัก (HTML + CSS) ดึงไฟล์อื่นด้วย <?!= include('...') ?>
  apps-script/core.html   โค้ดแกนกลาง: อ่าน ZIP/DBF/MIDI/NCN, ตัวแปลง VCD, Drive (source/core.js)
  apps-script/app.html    โค้ดหน้าจอหลัก: คิว, ตัวเล่น, YouTube, QR
  web/index.html          ไฟล์เดียวรวมทุกอย่าง สำหรับเปิดนอก Apps Script"""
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
(root / 'apps-script' / 'index.html').write_text(page.replace(tag, "<?!= include('core') ?>"), encoding='utf-8')
(root / 'apps-script' / 'core.html').write_text('<script>\n' + core + '</script>\n', encoding='utf-8')
(root / 'apps-script' / 'app.html').write_text(module + '\n', encoding='utf-8')
(root / 'web').mkdir(exist_ok=True)
(root / 'web' / 'index.html').write_text(app.replace('<!--SHOP-->', '').replace(tag, '<script>' + core + '</script>'), encoding='utf-8')
print('สร้าง apps-script/index.html, core.html, app.html และ web/index.html แล้ว')
