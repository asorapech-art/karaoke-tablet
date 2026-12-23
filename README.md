# คาราOK

เว็บแอปคาราโอเกะบน Google Apps Script สำหรับ Galaxy Tab S10 (เปิดใน Chrome)

- รายชื่อเพลงจาก Google Sheet **SONG.DBF** (แผ่นงาน `SONG`) — อ่านอย่างเดียว ไม่แก้ไขชีตต้นฉบับ
- เปิดวิดีโอจากโฟลเดอร์ **VIDEO** ใน Google Drive โดยตรง ไม่ต้องคัดลอกไฟล์
  - VCD (`.DAT`) และ MPG (MPEG-1): เล่นในโปรแกรม ปิดเสียงร้องนำได้ (เลือกช่องซ้าย/ขวา) จบแล้วขึ้นเพลงถัดไปเอง
  - AVI / WMV / MPEG-2: เปิดผ่านตัวเล่นของ Drive (กดเล่นเองและกด “ถัดไป” เอง)
- เพลงจาก **YouTube**: ค้นหาในแอป (โควตาประมาณ 100 ครั้ง/วัน) หรือวางลิงก์ (ไม่ใช้โควตา)
  - รายการเพลงให้ลูกค้าค้น: หน้าแอดมินเพิ่มช่องหรือเพลย์ลิสต์ ทุกห้องค้นชื่อเพลงได้โดยไม่ใช้โควตาค้นหา (ดึงรายชื่อใช้ 2 หน่วยต่อ 50 คลิป ควรกดอัปเดตทุก 30 วัน)
- ข้อกำหนดการใช้งาน: ข้อความอยู่ใน `TERMS` ใน Code.gs ผู้ซื้อต้องกดรับทราบก่อนใช้ อ่านได้ที่ `…/exec?terms` แก้ข้อความแล้วเปลี่ยน `TERMS_VER` เพื่อขอให้รับทราบใหม่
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
apps-script/      วางในโปรเจกต์ Apps Script (8 ไฟล์ คัดลอกได้ทันที)
  appsscript.json เปิดบริการ YouTube Data API v3 + ตั้งค่าเว็บแอป
  Code.gs         ฝั่งเซิร์ฟเวอร์: รายชื่อเพลง, อ่านไฟล์ Drive, YouTube, คิว
  index.html      หน้าจอหลัก (HTML + CSS) ดึง core และ app ด้วย include
  core.html       ตัวอ่าน ZIP/DBF/MIDI/NCN, ตัวแปลง VCD → MPEG-TS, Drive  (สร้างจาก source/core.js)
  app.html        โค้ดหน้าจอหลัก: คิว, ตัวเล่น, YouTube, QR            (สร้างจาก source/app.html)
  remote.html     หน้ามือถือ (แขก/ผู้ควบคุม)
  shop.html       หน้าขาย (?shop และตอนหมดเวลา): เลือกแพ็กเกจ โอนด้วย QR พร้อมเพย์ แจ้งโอนพร้อมสลิป รอแอดมินอนุมัติ (สลิปอยู่ในโฟลเดอร์ส่วนตัว `คาราโอเกะ_สลิป` ลบเองหลังตรวจ 30 วัน)
  admin.html      หน้าแอดมิน (?admin) เข้าด้วยรหัสผ่าน สร้างลิงก์ขาย 30/60/ตั้งเอง เลือกเปิดคลังเพลงได้
                  ลิงก์ทดลอง 1 ชั่วโมง (เริ่มนับเมื่อเปิดครั้งแรก) เตือนให้สั่งซื้อทุก 15 นาที หมดเวลาแล้วแจ้งและเข้าหน้าขาย (?shop) เอง เปลี่ยนเป็น 30 วันโดยใช้ลิงก์เดิมได้
source/           ต้นฉบับของหน้าจอหลัก — แก้ที่นี่แล้วรัน python3 build.py
web/index.html    หน้าจอหลักแบบไฟล์เดียว (เปิดนอก Apps Script ได้ แต่ไม่มี Drive/คิวกลาง)
```

## ติดตั้ง (บัญชี a.sorapech@gmail.com)

1. แชร์โฟลเดอร์ **VIDEO** และชีต **SONG.DBF** ให้บัญชีที่จะติดตั้ง (สิทธิ์ผู้มีสิทธิ์อ่าน)
2. สร้างโปรเจกต์ที่ script.google.com แล้ววางไฟล์ทั้ง 8 ไฟล์จาก `apps-script/`
   (ไฟล์ HTML ตั้งชื่อ `index`, `core`, `app`, `remote`, `admin`, `shop` — ไม่ต้องพิมพ์ .html; เปิด “แสดงไฟล์ appsscript.json” ในการตั้งค่าโปรเจกต์ก่อน)
3. รันฟังก์ชัน `authorize` แล้วกดอนุญาต จากนั้นรัน `linkFilesNow`
4. Deploy → New deployment → Web app — Execute as: **Me**, Who has access: **Anyone**
5. รัน `showLinks` แล้วเปิด “ลิงก์สำหรับจอหลัก” บน Tab S10 (เก็บลิงก์นี้เป็นความลับ)

แก้โค้ดแล้ว: วางไฟล์ที่เปลี่ยน → Deploy → Manage deployments → ✏️ → Version: New version

## ไลบรารีที่ใช้ (โหลดจาก CDN)

- [spessasynth_lib](https://github.com/spessasus/spessasynth_lib) (Apache-2.0) — เล่น MIDI ด้วย SoundFont
- [@cycjimmy/jsmpeg-player](https://github.com/cycjimmy/jsmpeg-player) / JSMpeg (MIT) — ถอดรหัส MPEG-1 สำหรับ VCD
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) — สร้าง QR Code
- YouTube IFrame Player API
