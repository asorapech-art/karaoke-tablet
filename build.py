"""รวม source/core.js เข้ากับ source/app.html ได้เป็น apps-script/index.html
ใช้: python3 build.py"""
from pathlib import Path
root = Path(__file__).parent
core = (root / 'source' / 'core.js').read_text(encoding='utf-8')
app = (root / 'source' / 'app.html').read_text(encoding='utf-8')
assert '/*CORE*/' in app
(root / 'apps-script' / 'index.html').write_text(app.replace('/*CORE*/', core), encoding='utf-8')
print('สร้าง apps-script/index.html แล้ว')
