"""สร้างไฟล์สำหรับ Apps Script และหน้าเว็บเดี่ยวจาก source/
ใช้: python3 build.py
  app/index.html  หน้าแท็บเล็ต (HTML + CSS) ดึงไฟล์อื่นด้วย <?!= include('...') ?>
  app/core.html   โค้ดแกนกลาง: อ่าน ZIP/DBF/MIDI/NCN, ตัวแปลง VCD, Drive (source/core.js)
  app/app.html    โค้ดหน้าแท็บเล็ต: คิว, ตัวเล่น, YouTube, QR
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
(root / 'app' / 'index.html').write_text(page.replace(tag, "<?!= include('core') ?>"), encoding='utf-8')
(root / 'app' / 'core.html').write_text('<script>\n' + core + '</script>\n', encoding='utf-8')
(root / 'app' / 'app.html').write_text(module + '\n', encoding='utf-8')
(root / 'web').mkdir(exist_ok=True)
(root / 'web' / 'index.html').write_text(app.replace(tag, '<script>' + core + '</script>'), encoding='utf-8')
print('สร้าง app/index.html, core.html, app.html และ web/index.html แล้ว')
