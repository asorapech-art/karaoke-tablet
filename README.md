# คาราโอเกะแท็บเล็ต

เว็บแอปคาราโอเกะบน Google Apps Script สำหรับ Galaxy Tab S10 (เปิดใน Chrome)

- รายชื่อเพลงจาก Google Sheet **SONG.DBF** (แผ่นงาน `SONG`) — อ่านอย่างเดียว ไม่แก้ไขชีตต้นฉบับ
- เปิดวิดีโอจากโฟลเดอร์ **VIDEO** ใน Google Drive โดยตรง ไม่ต้องคัดลอกไฟล์
  - VCD (`.DAT`) และ MPG (MPEG-1): เล่นในโปรแกรม ปิดเสียงร้องนำได้ (เลือกช่องซ้าย/ขวา) จบแล้วขึ้นเพลงถัดไปเอง
  - AVI / WMV / MPEG-2: เปิดผ่านตัวเล่นของ Drive (กดเล่นเองและกด “ถัดไป” เอง)
- เพลงจาก **YouTube**: ค้นหาในแอป (โควตาประมาณ 100 ครั้ง/วัน) หรือวางลิงก์ (ไม่ใช้โควตา)
- **คิวกลาง** เดียวกันทุกจอ
  - QR สำหรับแขก: ค้นหาและจองเพลง (คลังเพลง + YouTube)
  - QR สำหรับผู้ควบคุม (หลายเครื่องพร้อมกันได้): เลื่อนคิว ลบ ดันขึ้นเป็นเพลงถัดไป ข้ามเพลง เล่น/หยุด
- เพลง MIDI แบบ NCN (Song/Lyrics/Cursor + SONG.DBF ใน .zip) ในเครื่อง — ไม่บังคับ

## ไม่ต้องสร้างชีตฐานข้อมูลเพิ่ม

| ข้อมูล | เก็บที่ |
|---|---|
| รายชื่อเพลง | ชีต SONG.DBF (อ่านอย่างเดียว) |
| รหัสเพลง → ไฟล์ใน Drive | `คาราโอเกะ_filemap.json` ใน Drive ของบัญชีที่ติดตั้ง |
| คิวเพลง, รหัสห้อง, รหัสผู้ดูแล | Script Properties + Cache |

## โครงสร้าง

```
apps-script/      ไฟล์สำหรับวางในโปรเจกต์ Apps Script (6 ไฟล์ คัดลอกได้ทันที)
  appsscript.json เปิดบริการ YouTube Data API v3 + ตั้งค่าเว็บแอป
  Code.gs         ฝั่งเซิร์ฟเวอร์: รายชื่อเพลง, อ่านไฟล์ Drive, YouTube, คิว
  index.html      หน้าแท็บเล็ต (HTML + CSS) ดึง core และ app ด้วย include
  core.html       ตัวอ่าน ZIP/DBF/MIDI/NCN, ตัวแปลง VCD → MPEG-TS, Drive
  app.html        โค้ดหน้าแท็บเล็ต: คิว, ตัวเล่น, YouTube, QR
  remote.html     หน้ามือถือ (แขก/ผู้ควบคุม)
source/
  core.js         ต้นฉบับของ core.html
  app.html        ต้นฉบับหน้าแท็บเล็ตทั้งหน้า
web/index.html    หน้าแท็บเล็ตแบบไฟล์เดียว (เปิดนอก Apps Script ได้ แต่ไม่มี Drive/คิวกลาง)
build.py          python3 build.py → สร้างไฟล์ใน apps-script/ และ web/ จาก source/
```

## ติดตั้ง (บัญชี a.sorapech@gmail.com)

1. แชร์โฟลเดอร์ **VIDEO** และชีต **SONG.DBF** ให้บัญชีที่จะติดตั้ง (สิทธิ์ผู้มีสิทธิ์อ่าน)
2. สร้างโปรเจกต์ใหม่ที่ script.google.com แล้ววางไฟล์ทั้ง 6 ไฟล์จาก `apps-script/`
   (ไฟล์ HTML ตั้งชื่อ `index`, `core`, `app`, `remote` — ไม่ต้องพิมพ์ .html)
   (เปิด “แสดงไฟล์ manifest appsscript.json” ในการตั้งค่าโปรเจกต์ก่อน)
3. รันฟังก์ชัน `authorize` แล้วกดอนุญาต
4. รันฟังก์ชัน `linkFilesNow` เพื่อจับคู่ไฟล์วิดีโอกับรหัสเพลง
5. Deploy → New deployment → Web app — Execute as: **Me**, Who has access: **Anyone**
6. รันฟังก์ชัน `showLinks` แล้วเปิด “ลิงก์สำหรับแท็บเล็ต” บน Tab S10 (เก็บลิงก์นี้เป็นความลับ)

เมื่อแก้โค้ด ให้ Deploy → Manage deployments → แก้ไข → Version: New version เพื่อให้ลิงก์เดิมใช้โค้ดใหม่

## ไลบรารีที่ใช้ (โหลดจาก CDN)

- [spessasynth_lib](https://github.com/spessasus/spessasynth_lib) (Apache-2.0) — เล่น MIDI ด้วย SoundFont
- [@cycjimmy/jsmpeg-player](https://github.com/cycjimmy/jsmpeg-player) / JSMpeg (MIT) — ถอดรหัส MPEG-1 สำหรับ VCD
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) — สร้าง QR Code
- YouTube IFrame Player API
