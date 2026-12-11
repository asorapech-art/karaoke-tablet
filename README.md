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

## ทำงานอย่างไร (ไม่ต้องคัดลอกโค้ดทุกครั้งที่แก้)

โปรเจกต์ Apps Script มีแค่ **ตัวโหลด** (`gas-loader/`) วางครั้งเดียว ตัวโหลดดึงโค้ดจริงจากโฟลเดอร์ `app/` ใน repo นี้เอง
แก้โค้ดแล้ว push ขึ้น `main` → แท็บเล็ตใช้โค้ดใหม่ภายใน 10 นาที
(หรือทันทีเมื่อเปิดลิงก์ต่อท้าย `&refresh=1` / รันฟังก์ชัน `updateNow`) ถ้า GitHub ใช้ไม่ได้ชั่วคราว จะใช้โค้ดชุดล่าสุดที่ดึงได้ต่อไปอีก 6 ชั่วโมง

## โครงสร้าง

```
gas-loader/       วางในโปรเจกต์ Apps Script ครั้งเดียว
  Code.gs         ตัวโหลด: doGet, api(), authorize, linkFilesNow, showLinks, updateNow
  appsscript.json สิทธิ์ (Sheets อ่าน, Drive, เชื่อมต่อภายนอก, YouTube) + บริการ YouTube Data API v3
app/              ตัวโหลดดึงจาก GitHub (ไม่ต้องคัดลอก)
  server.js       ฝั่งเซิร์ฟเวอร์: รายชื่อเพลง, อ่านไฟล์ Drive, YouTube, คิว (ฟังก์ชันที่เรียกได้อยู่ใน API ท้ายไฟล์)
  index.html      หน้าแท็บเล็ต (HTML + CSS) ดึง core และ app
  core.html       ตัวอ่าน ZIP/DBF/MIDI/NCN, ตัวแปลง VCD → MPEG-TS, Drive  (สร้างจาก source/core.js)
  app.html        โค้ดหน้าแท็บเล็ต: คิว, ตัวเล่น, YouTube, QR            (สร้างจาก source/app.html)
  remote.html     หน้ามือถือ (แขก/ผู้ควบคุม)
source/           ต้นฉบับของหน้าแท็บเล็ต — แก้ที่นี่แล้วรัน python3 build.py
web/index.html    หน้าแท็บเล็ตแบบไฟล์เดียว (เปิดนอก Apps Script ได้ แต่ไม่มี Drive/คิวกลาง)
```

## ติดตั้ง (บัญชี a.sorapech@gmail.com)

1. แชร์โฟลเดอร์ **VIDEO** และชีต **SONG.DBF** ให้บัญชีที่จะติดตั้ง (สิทธิ์ผู้มีสิทธิ์อ่าน)
2. สร้างโทเค็น GitHub แบบ fine-grained: Repository access = เฉพาะ `karaoke-tablet`, Permissions → Contents = Read-only
3. ในโปรเจกต์ Apps Script: วาง `gas-loader/Code.gs` และ `gas-loader/appsscript.json` แล้วลบไฟล์อื่นทิ้ง
4. การตั้งค่าโปรเจกต์ → คุณสมบัติของสคริปต์ → เพิ่ม `GITHUB_TOKEN` = โทเค็นจากข้อ 2
5. รันฟังก์ชัน `authorize` แล้วกดอนุญาต, รัน `linkFilesNow` ครั้งแรก
6. Deploy → New deployment → Web app — Execute as: **Me**, Who has access: **Anyone**
7. รัน `showLinks` แล้วเปิด “ลิงก์สำหรับแท็บเล็ต” บน Tab S10 (เก็บลิงก์นี้เป็นความลับ)

เมื่อแก้ไฟล์ใน `gas-loader/` เท่านั้น จึงต้องวางใหม่และ Deploy เวอร์ชันใหม่ (ไม่บ่อย)

## ไลบรารีที่ใช้ (โหลดจาก CDN)

- [spessasynth_lib](https://github.com/spessasus/spessasynth_lib) (Apache-2.0) — เล่น MIDI ด้วย SoundFont
- [@cycjimmy/jsmpeg-player](https://github.com/cycjimmy/jsmpeg-player) / JSMpeg (MIT) — ถอดรหัส MPEG-1 สำหรับ VCD
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) — สร้าง QR Code
- YouTube IFrame Player API
