# Changelog

ทุก notable change ถูกบันทึกไว้ในไฟล์นี้ ตาม [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) format  
Versioning: [Semantic Versioning](https://semver.org/)

---

## [Unreleased]

---

## [0.1.34] — 2026-12-13

### Fixed
- **image เก่าสะสมใน project แบบ compose** — deploy หลาย component ไม่เคยลบ image เก่า ตอนนี้ลบหลัง deploy
  สำเร็จทุกครั้ง (best-effort) เก็บ image ของ 3 deployment ล่าสุดตาม label `platform.deployment_id`
  · ไม่ลบ image ที่ container (รวมที่หยุดอยู่) ยังใช้ และไม่แตะ image ที่ pull มา (postgres/redis ฯลฯ)
  · image ที่ค้างอยู่แล้วถูกกวาดใน deploy สำเร็จครั้งถัดไป
- retention ของ project แบบ single นับ deployment ทุกแบบ (เดิมกรองเฉพาะที่มี image_tag)

---

## [0.1.33] — 2026-12-13

### Fixed
- **วันที่ "รอบถัดไป"** ของการล้างอัตโนมัติในหน้า Monitoring แสดงตามภาษาที่เลือกในแอป (เดิมตามภาษาเบราว์เซอร์)
- **ฟอร์มเพิ่มสมาชิก** บอกเหตุผลที่ยังบันทึกไม่ได้ — ชื่อผู้ใช้ผิดรูปแบบหรือรหัสผ่านสั้นไปขึ้นข้อความสีแดงใต้ช่อง
  และสรุปข้างปุ่มบันทึกว่ายังต้องกรอกอะไร (เดิมปุ่มเป็นสีเทาเฉย ๆ)
- **ฟอร์มสร้าง volume** คืนค่า read-only / access mode เป็นค่าเริ่มต้นหลังสร้าง — เดิมค้างจากรอบก่อน
  ทำให้ volume ถัดไปกลายเป็น read-only โดยไม่ตั้งใจ

---

## [0.1.32] — 2026-12-13

### Added
- **volume เดียว mount ได้หลาย component** (โปรเจกต์ compose) — ในการ์ด volume ที่แท็บ Volumes กด
  "mount เข้า component อื่น" เลือก component, mount path และ read-only แยกต่อตัว แล้ว redeploy ·
  เช่น secrets ให้ app/worker/postgres อ่านอย่างเดียว หรือ uploads ที่ app กับ worker เขียนร่วมกัน ·
  volume แบบ single-writer เขียนได้จาก component เดียว (ตัวอื่นต้อง read-only) · ลบ component หลัก →
  component ที่ mount ร่วมตัวแรกขึ้นเป็นหลักแทน volume ไม่หลุด · API ใหม่
  `PUT/DELETE /api/v1/projects/:id/volumes/:volumeId/mounts/:componentId`
- migration 0037 (`volume_mounts`) แบบ additive — volume เดิมไม่ต้องย้ายข้อมูล

---

## [0.1.31] — 2026-12-12

### Added
- **ล้าง cache อัตโนมัติ** — zixploy ล้าง build cache และ image ที่ไม่มี tag เองวันละครั้งตามเวลาที่
  ตั้งในหน้า Monitoring ไม่ต้องตั้ง cron บนเครื่อง · ค่าเริ่มต้น: เปิด ตี 3 เวลาไทย (20:00 UTC) ·
  ถ้า worker restart ตรงเวลานั้นจะตามล้างให้ภายใน 6 ชม. · งานอัตโนมัติมีป้ายกำกับในผลล่าสุด
- **เพดานขนาด build cache** (ค่าเริ่มต้น 10 GB) — เกินแล้วลบส่วนที่ไม่ได้ใช้นานสุดก่อน ใช้กับทั้ง
  งานอัตโนมัติและปุ่ม "ล้าง cache" · 0 = ไม่จำกัด (ตัดตามอายุ 7 วันอย่างเดียวเหมือนเดิม)

---

## [0.1.30] — 2026-12-12

### Changed
- **developer สร้างโปรเจกต์ได้** (เดิม admin เท่านั้น) — คนสร้างถูกเพิ่มเป็นสมาชิกของโปรเจกต์นั้น
  อัตโนมัติ จึงเห็น ตั้งค่า และ deploy ได้ทันที · viewer ยังสร้างไม่ได้ · archive และการจัดการ
  สมาชิกของโปรเจกต์ยังเป็นของ admin

---

## [0.1.29] — 2026-12-12

### Added
- **GitHub App แยกตามเจ้าของ** — developer สร้างและเชื่อม GitHub App ของตัวเองได้จากหน้า GitHub
  (เดิมเป็นของ admin เท่านั้น) · คนอื่นไม่เห็น app นั้นจนกว่าเจ้าของหรือ admin จะให้สิทธิ์ผ่านปุ่ม
  "สิทธิ์" · คนที่ได้รับสิทธิ์เลือก repo/branch จาก app นั้นตอนตั้ง source ได้ แต่ติดตั้ง ลบ
  หรือให้สิทธิ์ต่อไม่ได้ · admin เห็นและจัดการได้ทุก app · app ที่มีอยู่ก่อนรุ่นนี้เป็น app ของระบบ
  (เห็นเฉพาะ admin จนกว่าจะให้สิทธิ์) · ลบบัญชีเจ้าของแล้ว app กลับเป็นของระบบ (migration 0036)
- **ปุ่มตรวจหาอัปเดต** — ไอคอนข้างเลขเวอร์ชันท้าย sidebar ตรวจกับ registry ทันทีโดยไม่ต้องรอรอบ
  ตรวจอัตโนมัติทุก 30 นาที ถ้าใช้รุ่นล่าสุดอยู่แล้วจะขึ้นข้อความบอก

### Fixed
- ผลการล้างพื้นที่ (Monitoring) รายงาน build cache เป็น 0 B เสมอ เพราะอ่านรูปแบบผลลัพธ์ของ
  `docker buildx prune` ("Total: …") ไม่ออก — ตอนนี้แสดงพื้นที่ที่คืนจริง

---

## [0.1.28] — 2026-12-12

### Added
- **สมาชิกและสิทธิ์** — เพิ่มผู้ใช้ได้หลายคนในหน้า Settings → สมาชิก (admin เท่านั้น) มี 3 role:
  `admin` ทำได้ทุกอย่างและเห็นทุกโปรเจกต์ · `developer` deploy และแก้ไขได้ · `viewer` ดูอย่างเดียว
  โดย developer/viewer เห็นเฉพาะโปรเจกต์ที่ admin เลือกให้ (โปรเจกต์อื่นตอบ 404 เหมือนไม่มีอยู่)
  · ปิดบัญชี ตั้งรหัสผ่านใหม่ และลบสมาชิกได้ — ระบบกันไม่ให้เหลือ admin ที่ใช้งานได้น้อยกว่า 1 คน
  · ส่วนของทั้งเครื่อง (Databases, Monitoring, Docker, GitHub Apps, ตั้งค่าระบบ, อัปเดต, audit log)
  และสิ่งที่ข้ามขอบเขตโปรเจกต์ (bind mount, link network, ผูก managed service, สร้าง/archive โปรเจกต์)
  เป็นของ admin · user เดิมเป็น admin ทั้งหมด พฤติกรรมหลังอัปเกรดไม่เปลี่ยน (migration 0035)
- **สองภาษา ไทย/อังกฤษ** — สลับได้จากปุ่มที่ sidebar และหน้า login ค่าที่เลือกจำไว้ในคุกกี้
  `zx_locale` · ข้อความ error จาก API ตอบตามภาษาที่เลือก (header `x-zixploy-locale` หรือคุกกี้)
  ไม่ระบุ = ไทยเหมือนเดิม · ข้อความที่ worker บันทึกลงฐานข้อมูล (สาเหตุที่ deploy/backup ล้ม)
  และ build log ยังเป็นภาษาไทย

### Changed
- `bootstrap:admin` สร้าง admin เพิ่มได้แม้มี user อยู่แล้ว และ `--reset` คืน role admin พร้อมเปิดบัญชี
  ที่ถูกปิด — ใช้กู้คืนเมื่อไม่เหลือ admin ที่ login ได้

---

## [0.1.27] — 2026-11-24

### Added
- **ตั้งค่า health check ต่อ component ได้** — interval, timeout และจำนวน retries ในฟอร์ม
  component และผ่าน API (`healthCheckIntervalSec`, `healthCheckTimeoutSec`,
  `healthCheckRetries`) · service ที่ start ช้า เช่น ต้องโหลดโมเดล ให้เพิ่ม retries แทนที่
  deploy จะล้มหลังรอ 15 วินาที
- **auto-deploy จาก repo ของ component** — push เข้า repo/branch ที่ build component ของ
  โปรเจกต์ compose ชี้ไว้ จะ deploy โปรเจกต์นั้นด้วยเมื่อเปิด auto-deploy (เดิมจับเฉพาะ repo
  หลักของโปรเจกต์) · ข้อความ commit ในประวัติ deploy ขึ้นต้นด้วย `[owner/repo@branch]`

### Fixed
- **command ของ component ถูกส่งเป็น argument เดียว** — command ที่มีหลายคำ เช่น
  `--model-id=x --auto-truncate` ทำให้ container อ่าน flag ไม่ออกแล้ว crash loop · ตอนนี้แยก
  ด้วยเว้นวรรค รองรับ `"..."` และ `'...'` ครอบค่าที่มีเว้นวรรค (ไม่ผ่าน shell — ต้องการ shell
  ให้เขียน `sh -c "..."`) และปฏิเสธ command ที่ quote ไม่ปิดตั้งแต่ตอนบันทึก

## [0.1.26] — 2026-11-24

### Added
- **link network ระหว่าง project compose** — ตั้งชื่อ link เดียวกันในหน้า Settings แล้ว component
  ของทุก project ใน link เรียกกันด้วยชื่อ component ได้ (network ร่วม `zx-link-<ชื่อ>`) · เช่น
  แยก service หนัก ๆ อย่างโมเดล embedding/OCR ไว้ project ของตัวเอง แอปหลัก deploy ใหม่ได้
  โดยไม่ต้องสร้าง service พวกนั้นซ้อนทุกครั้ง · ระบบไม่ให้ตั้งถ้าชื่อ component ซ้ำกับ project อื่น
  ใน link เดียวกัน (ตรวจทั้งตอนบันทึกและตอน deploy)

### Changed
- migration 0034 เพิ่มคอลัมน์ `link_network` ของ project (rollback ได้ ข้อมูลเดิมไม่เปลี่ยน)

## [0.1.25] — 2026-11-24

### Added
- **build component ดึงโค้ดจาก repo/branch ของตัวเองได้** — โปรเจกต์ compose เดียวรวม service
  จากหลาย repo ได้ (เช่น backend กับ frontend) และยังเรียกกันด้วยชื่อ component ผ่าน network
  ภายในเหมือนเดิม · เลือก repo/branch ได้ในแท็บ Components ระบบตรวจกับ GitHub ก่อนบันทึก ·
  deploy ใช้ commit ล่าสุดของ branch ส่วน redeploy ใช้ commit เดิมของแต่ละ component
- **build arg / build secret ต่อ component ในโปรเจกต์ compose** — ตัวแปร scope build ของ
  component ทับของโปรเจกต์ · secret ส่งผ่าน `--secret` (เช่น `NPM_TOKEN` สำหรับ package
  private) และถูกปิดในล็อก

### Fixed
- **compose mode ทิ้ง build secret ไปเงียบ ๆ** — เดิม secret ของโปรเจกต์ไม่ถูกส่งตอน build
  component ทำให้ build ที่ต้องใช้ secret ล้ม

### Changed
- migration 0033 เพิ่มคอลัมน์ repo/branch ของ component และ commit ต่อ component ของ deployment
  (rollback ได้ ข้อมูลเดิมไม่เปลี่ยน)

### Known limits
- webhook auto-deploy ยังทำงานเฉพาะ push เข้า repo หลักของโปรเจกต์

## [0.1.24] — 2026-11-12

### Added
- **โปรเจกต์ compose ที่ใช้แต่ image สำเร็จรูป deploy ได้โดยไม่ต้องผูก repo** — เดิมต้องตั้ง
  GitHub source ก่อนถึงจะกด deploy ได้ แม้ทุก component จะดึง image จาก registry อยู่แล้ว ·
  ตอนนี้ถ้าไม่มี component ที่ต้อง build ก็ deploy/redeploy ได้ทันที และเปลี่ยน tag ของ image
  ก็นับเป็นรอบใหม่
- **domain ต่อ component และแยกตาม path** — ผูก domain เข้ากับ web component ตัวไหนก็ได้ และตั้ง
  path prefix ได้ เช่น `app.example.com` → web, `app.example.com/api/` → api · โปรเจกต์เดียวมี
  web component หลายตัวได้แล้ว (redirect www/root ใช้กับแถวที่มี path ไม่ได้)
- **login private registry** — เพิ่ม credential ของ registry (เช่น `ghcr.io`) ได้ที่หน้า
  Settings → System · รหัสผ่านเข้ารหัสเก็บ และ worker ใช้เฉพาะตอน pull image แล้วลบทิ้ง
  ไม่ `docker login` ค้างไว้บนเครื่อง
- **volume ต่อ component ในโปรเจกต์ compose** — เลือกได้ว่า volume จะ mount เข้า component ไหน
  ข้อมูลอยู่ข้ามรอบ deploy (เช่น cache ของโมเดล)
- **hardening ต่อ component** — ตั้ง `cap-drop ALL`, `no-new-privileges`, memory swap และ
  pids limit ได้จากหน้า Components

### Fixed
- **ลบ component ที่มี domain, volume หรือตัวแปรผูกอยู่ไม่ได้** — ตอนนี้ลบได้ โดย domain ย้ายไป
  web component ตัวแรก, volume ถูกปลดออกแต่ข้อมูลยังอยู่ และตัวแปรเฉพาะ component ถูกลบตาม

### Changed
- migration 0030–0032 · 0030 สร้างตาราง domain ใหม่โดยคงข้อมูลเดิมครบ (รวม cert ที่อัปโหลดเอง)
  ถ้า rollback จะทิ้งเฉพาะ domain ที่มี path · โปรเจกต์ single และ compose ที่มี web ตัวเดียว
  ได้ Traefik label ชุดเดิม ไม่ต้อง deploy ใหม่

---

## [0.1.23] — 2026-10-27

### Added
- **PostgreSQL + pgvector, MinIO และ ClamAV ในหน้า Databases** — ระบบที่ต้องใช้ vector search,
  ที่เก็บไฟล์ หรือตัวสแกนไวรัส เดิมต้องรันด้วย docker compose แยกเอง เพราะ Postgres สำเร็จรูป
  ไม่มี pgvector และโหมด compose ยังไม่เก็บข้อมูลข้ามรอบ deploy · ตอนนี้กดสร้างได้จากหน้า
  Databases ทั้งสามตัว ได้ volume ถาวร, backup/restore และ log เหมือน database อื่น
  - **PostgreSQL + pgvector** (pg17/pg16) — ใช้ `CREATE EXTENSION vector` ได้ทันที
  - **MinIO** — S3 API ที่ port 9000 หน้าข้อมูลเชื่อมต่อแสดงเป็น access key / secret key
  - **ClamAV** — clamd ที่ port 3310 จอง RAM 1600 MB และรอโหลด signature ครั้งแรกได้นานสุด
    10 นาที · ไม่มีรหัสผ่าน หน้าเว็บจึงเตือนชัดขึ้นถ้าจะเปิด port ออกภายนอก

### Changed
- migration ที่ต้องสร้างตารางใหม่ทับตารางที่มีตารางอื่นอ้างอิงอยู่ ปิด foreign key ชั่วคราว
  ระหว่างรัน แล้วตรวจความถูกต้องก่อนบันทึก — กันประวัติ backup/log ของ database ถูกลบตาม
  ตอนอัปเกรด

---

## [0.1.22] — 2026-08-21

### Fixed
- **นำเข้า container แล้วได้ตัวแปรที่ไม่ได้ตั้งเองติดมาด้วย** — ค่าที่ image กำหนดมาเอง (เช่น
  เวอร์ชันของ nginx) ถูกนับเป็น environment variable ของผู้ใช้ ทำให้แยกไม่ออกว่าอะไรคือค่าที่
  ตั้งไว้จริง · ตอนนี้เหลือเฉพาะที่ตั้งเองตอนสร้าง container (ถ้าตั้งทับค่าของ image ก็ยังเก็บให้)

---

## [0.1.21] — 2026-08-21

### Added
- **นำเข้า container ที่มีอยู่แล้วบนเซิร์ฟเวอร์** — container ที่สร้างไว้เองก่อนหน้า (หรือมาจาก
  docker compose ของตัวเอง) เดิมเห็นได้แค่ในหน้า Docker แต่จัดการอะไรไม่ได้ · ตอนนี้กด "นำเข้า"
  ที่รายการนั้น ระบบจะอ่านค่าตั้งค่าของ container (image, คำสั่ง, port, volume, ชื่อ environment
  variable) มาแสดงให้ตรวจก่อน แล้วสร้างเป็น project ให้เมื่อยืนยัน
  - **ไม่แตะ container เดิมเลย** — ของเดิมทำงานต่อตามปกติ และระบบจะยังไม่ deploy จนกว่าจะกดเอง
  - ค่าของ environment variable ไม่ถูกแสดงบนหน้าเว็บและไม่ถูกเก็บแบบอ่านได้ — ระบบอ่านจาก
    container แล้วเข้ารหัสให้ตอนยืนยันเท่านั้น
  - volume ที่ container เดิมใช้ยังไม่ถูกผูกให้อัตโนมัติ (เพิ่มได้ที่แท็บ Volumes ของ project)

---

## [0.1.20] — 2026-08-20

### Changed
- **ชื่อ container อ่านออกแล้วว่าเป็นของ project ไหน** — เดิมเห็นแต่รหัสยาว ๆ
  (`zx-01kzcx…-01kzve…`) ต้องเปิด dashboard เทียบทุกครั้ง · ตอนนี้ขึ้นต้นด้วยชื่อ project เช่น
  `giveme-zx-…` และโปรเจกต์แบบหลาย container มีชื่อส่วนประกอบด้วย (`giveme-web-zx-…`) ทำให้
  `docker ps` บนเซิร์ฟเวอร์อ่านรู้เรื่องทันที
  - รหัสยังต่อท้ายครบเหมือนเดิมและยังเป็นตัวชี้ขาด การเปลี่ยนชื่อ project จึงไม่กระทบ container
    ที่รันอยู่ · ชื่อที่ใช้อักขระที่ Docker ไม่รองรับ (เช่นภาษาไทยล้วน) จะได้ชื่อรูปแบบเดิม
  - container ที่รันอยู่ตอนนี้ยังชื่อเดิม จะเปลี่ยนเป็นชื่อใหม่เองตอน deploy ครั้งถัดไป

---

## [0.1.19] — 2026-08-20

### Fixed
- **ปุ่ม "ตรวจ DNS" กดแล้วเหมือนไม่มีอะไรเกิดขึ้น** — ถ้าเรียกตรวจไม่สำเร็จ (เช่น session หมดอายุ
  หรือเข้าผ่าน host ที่ระบบยังไม่รู้จัก) หน้าเว็บจะเงียบไปเฉย ๆ แยกไม่ออกว่า "ตรวจแล้วยังไม่เจอ
  DNS" หรือ "เรียกตรวจไม่สำเร็จ" · ตอนนี้แสดงสาเหตุจากเซิร์ฟเวอร์ใต้สถานะของ domain นั้น

---

## [0.1.18] — 2026-08-20

### Fixed
- **ติดตั้งด้วย domain แล้วเว็บเข้าไม่ได้เลย (ต่อจาก 0.1.17)** — การเปิด HTTPS ในรุ่นก่อนหน้า
  ประกาศเส้นทางภายในซ้ำกับที่มีอยู่แล้ว ทำให้ Traefik ปฏิเสธการจัดเส้นทางของทั้ง dashboard และ
  API พร้อมกัน ผลคือเข้าไม่ได้ทั้ง http และ https (ขึ้น `404 page not found`) · แก้ให้ใช้เส้นทาง
  เดิมที่มีอยู่แล้ว — ใครที่ติดตั้ง/อัปเดตเป็น 0.1.17 พร้อม domain ควรอัปเดตรุ่นนี้ทันที

---

## [0.1.17] — 2026-08-20

### Security
- **เปิด HTTPS ให้หน้า dashboard และ API เมื่อติดตั้งด้วย domain** — เดิมตัวจัดการระบบทำงานบน
  HTTP อย่างเดียวทุกการติดตั้ง รหัสผ่านและ session จึงเดินทางแบบไม่เข้ารหัสทุกครั้งที่เข้าใช้งาน
  (ทั้งที่เว็บของผู้ใช้ได้ HTTPS อัตโนมัติอยู่แล้ว) · ติดตั้งด้วย `ZIXPLOY_DOMAIN=...` ตอนนี้ได้
  ใบรับรองจาก Let's Encrypt อัตโนมัติ พร้อมพา http ไป https ให้เอง — ติดตั้งด้วย IP ทำงานเหมือนเดิม
  แต่จะมีคำเตือนบอกว่ายังไม่ได้เข้ารหัสและวิธีเปลี่ยนไปใช้ domain

### Fixed
- **ตั้ง domain ตอนติดตั้งแล้ว login ไม่ผ่าน** — ระบบตั้งค่าให้เข้าผ่าน https แต่ยังไม่มีเส้นทาง
  https จริงให้เข้า ทำให้เข้าไม่ได้ทั้งสองทาง แก้พร้อมกับการเปิด HTTPS ด้านบน
- **หน้า Deploy ไม่รีเฟรชเอง ต้องกดเองตลอด** — เดิมหน้าจะอัปเดตอัตโนมัติเฉพาะตอนที่มี deploy
  ทำงานอยู่แล้วเท่านั้น เปิดหน้าทิ้งไว้แล้วมี deploy ใหม่เริ่มจากที่อื่น (เช่น push เข้า repo)
  จึงไม่เห็นจนกว่าจะกดรีเฟรช · ตอนนี้อัปเดตให้ต่อเนื่อง ถี่ขึ้นตอนมีงานกำลังทำ และหยุดยิงข้อมูล
  เมื่อสลับไปแท็บอื่น แล้วรีเฟรชทันทีที่กลับมา
- **worker ขึ้น error ทุกครั้งที่อัปเดตพร้อมโครงสร้างฐานข้อมูลใหม่** — worker กับ API เริ่มพร้อมกัน
  worker จึงเห็นฐานข้อมูลรุ่นเก่าอยู่ครู่หนึ่งเป็นเรื่องปกติ แต่เดิมมันจะหยุดตัวเองทันทีแล้วรอ
  restart ทำให้มี error ค้างใน log ทุกครั้งที่อัปเดต · ตอนนี้รอจนพร้อมแล้วทำงานต่อ (ถ้ารอนานเกินไป
  ยังหยุดพร้อมแจ้งเหตุผลเหมือนเดิม)

---

## [0.1.16] — 2026-08-20

### Fixed
- **ปุ่มอัปเดตไม่เคยอัปเดตไฟล์ `docker-compose.yml`** — ตัวอัปเดตเดิมแค่ดึง image ใหม่แล้ว
  restart โดยใช้ไฟล์ compose ตัวเดิมที่วางไว้ตอนติดตั้งครั้งแรก การเปลี่ยนแปลงโครงสร้างระบบใน
  รุ่นถัดมา (service ใหม่, ตัวแปรที่เพิ่มเข้ามา, การตั้งค่า proxy) จึงไปไม่ถึงเครื่องที่อัปเดต
  ผ่านหน้าเว็บเลย มีแต่คนติดตั้งใหม่เท่านั้นที่ได้ · ตอนนี้ตัวอัปเดตดึงไฟล์ของรุ่นเป้าหมายมาใช้
  ด้วย โดยตรวจความถูกต้องก่อนใช้เสมอ และถ้าอัปเดตล้มเหลวจะคืนไฟล์เดิมแล้วพยุงระบบกลับขึ้นมาทันที
  (ดึงไฟล์ไม่ได้ก็ใช้ของเดิมต่อ ไม่ทำให้การอัปเดตล้มทั้งรุ่น)

---

## [0.1.15] — 2026-08-20

### Fixed
- **volume ที่สั่งลบไม่ถูกลบสักที** — volume ที่ยังไม่เคยถูก deploy (Docker volume จริงยังไม่มี)
  จะค้างสถานะ "รอ worker ลบ…" ตลอดไป เพราะตัวตรวจ "ของถูกลบไปแล้ว" ของระบบไม่ครอบคลุม volume
  (ครอบแค่ container/image/network) คำสั่งลบจึงถูกนับเป็นความล้มเหลวแล้วถูกกลืนเงียบ ๆ ทุกรอบ ·
  ตอนนี้ลบสำเร็จตามปกติ และ volume ที่ค้างอยู่เดิมจะถูกเก็บกวาดเองภายใน 30 วินาทีหลังอัปเดต

### Changed
- **เข้มขึ้นกับ host path ที่ห้ามใช้ทำ bind mount** — เพิ่ม `/root` (ที่เก็บ SSH key ของผู้ดูแล),
  `/lib64` และโฟลเดอร์ติดตั้งของ Zixploy เอง (`/opt/zixploy` หรือที่ตั้งไว้ด้วย
  `ZIXPLOY_INSTALL_DIR`) — path อื่นใต้ `/opt` ยังใช้ได้ตามปกติ

---

## [0.1.14] — 2026-08-20

### Added
- **Volume แบบ bind mount (host path)** — ตอนสร้าง volume ระบุโฟลเดอร์บนเซิร์ฟเวอร์ได้เลย
  (เช่น `/home/mydata`) ข้อมูลจะไปอยู่ที่นั่นตรง ๆ เปิดดู/สำรองจาก host ได้ทันที · เว้นว่างไว้
  = ให้ Docker จัดการที่เก็บให้เหมือนเดิม (แนะนำ) · มีการตรวจ path อันตราย (`/etc`, `/usr`,
  `/var/lib/docker` ฯลฯ) และเปลี่ยน path ทีหลังไม่ได้ตามข้อจำกัดของ Docker เอง — เดิมต้องไปสร้าง
  volume เองบนเซิร์ฟเวอร์ด้วย `docker volume create -o type=none -o o=bind` ระหว่างที่หยุด worker ไว้
- **โหมด "TLS จัดการโดย proxy ภายนอก" ในหน้า Domains** — สำหรับคนที่รัน Zixploy หลัง Nginx
  Proxy Manager, Cloudflare หรือ load balancer ที่ terminate TLS มาให้แล้ว · ติ๊กครั้งเดียวปิด
  HTTPS + redirect ให้พร้อมกัน (เปิดไว้จะเกิด redirect วนซ้ำจนหน้าเว็บเปิดไม่ได้) · การ์ด domain
  เตือนอัตโนมัติเมื่อ DNS ชี้ผ่าน proxy แต่ยังเปิด HTTPS/redirect ไว้ · แก้ค่าเหล่านี้ของ domain
  ที่สร้างไปแล้วได้จากหน้าเว็บ (เดิมตั้งได้เฉพาะตอนสร้าง)
- **วันที่เผยแพร่ของเวอร์ชันใหม่ในตัวเช็คอัปเดต** — แสดงคู่กับเลขเวอร์ชันบนปุ่มอัปเดตและกล่อง
  ยืนยัน ทำให้เห็นทันทีถ้ามี tag ผิดปกติ (เลขสูงกว่าแต่ build เก่ากว่าที่รันอยู่)
- **ปุ่ม Redeploy บอก commit ที่จะ build** (เช่น `Redeploy f811672`) พร้อมคำอธิบายว่าเป็นการ
  build ซ้ำ commit เดิม ไม่ได้ดึงโค้ดล่าสุดจาก branch — ถ้าเพิ่ง push ต้องใช้ปุ่ม Deploy
- **แจ้งเตือนเมื่อแก้ environment variables หลัง deploy ล่าสุด** — ขึ้นแถบเตือนในแท็บ Deploy
  ว่าค่าใหม่ยังไม่มีผลจนกว่าจะ deploy อีกครั้ง

### Fixed
- **volume ที่เพิ่งสร้างไม่ถูกตีตราว่าเสียหายอีกต่อไป** — เดิม volume ที่สร้างจากหน้าเว็บจะกลาย
  เป็นสถานะ error ภายใน 30 วินาทีถ้ายังไม่ได้ deploy (เพราะ Docker volume จริงเกิดตอน deploy
  เท่านั้น) แล้วไม่มีทางกลับมาใช้งานได้เลย · ตอนนี้ระบบสร้าง Docker volume ให้เองและกู้สถานะ
  error ที่เกิดจากสาเหตุนี้กลับมาเป็นปกติอัตโนมัติ · ส่วน volume ที่เคยใช้งานจริงแล้วหายไปยังคง
  ขึ้น error พร้อมชี้ทางกู้คืนเหมือนเดิม
- **volume ที่ลบค้างบอกสาเหตุแล้ว** — เดิมค้างที่ "รอ worker ลบ…" ตลอดไปโดยไม่บอกอะไร ตอนนี้
  แสดงสาเหตุจริง เช่น ยังมี container ใช้ volume นี้อยู่ ต้อง deploy ใหม่ก่อนถึงจะลบได้

### Changed
- คำอธิบายใต้ช่อง **Exposed port** บอกชัดขึ้นว่าถ้าเข้าใช้งานผ่าน domain อยู่แล้วไม่จำเป็นต้อง
  ตั้งค่านี้ และการเว้นว่างทำให้ deploy ไม่มีช่วงดับ พร้อมได้การกู้คืนเวอร์ชันเก่าอัตโนมัติเมื่อ
  deploy ล้มเหลว

---

## [0.1.13] — 2026-08-20

### Fixed
- **deploy ที่ crash หลัง start ไม่ถูกนับว่าสำเร็จอีกต่อไป** — โปรเจกต์ที่ไม่ได้ตั้ง health check
  path เดิมระบบเช็คแค่ว่า container start ติดครั้งเดียว แอปที่ crash ในไม่กี่วินาทีถัดมา (เช่น env
  ขาด, config ผิด) จึงถูกนับเป็น deploy สำเร็จ: เวอร์ชันเก่าถูกถอดออกและ image เก่าถูกเก็บกวาด
  จน rollback ไม่ได้ เว็บล่มจนกว่าจะมาแก้มือ · ตอนนี้ระบบเฝ้าดู container ~10 วินาทีหลัง start —
  เห็น crash/restart เมื่อไหร่ deployment นับเป็นล้มเหลวทันที เวอร์ชันเก่ายังให้บริการต่อตามปกติ
  และ image เก่าไม่ถูกลบ (deployment ที่ล้มเหลวไม่กินโควต้า image retention แล้ว)
- **env ที่ฉีดเข้า deployment ไม่ได้ ไม่ผ่านเงียบ ๆ อีกต่อไป** — เดิมถ้าถอดรหัสค่าไม่ได้ (เช่น
  master key เปลี่ยน) ระบบข้าม key นั้นเงียบ ๆ container จึงรันแบบไร้ config โดยไม่มีใครรู้จนแอป
  พัง · ตอนนี้ถ้าตั้ง env ไว้แต่ฉีดเข้าไม่ได้เลยสักตัว deployment จะล้มเหลวทันทีพร้อมข้อความบอก
  วิธีแก้ (`ENV_INJECTION_FAILED`) และถ้าเสียเพียงบางตัวจะมี warning ระบุชื่อ key ใน deploy log
  — ครอบทั้งโปรเจกต์ปกติและ compose (ทั้ง env ระดับโปรเจกต์และระดับ component)

### Added
- **ปุ่ม "ตรวจสอบการถอดรหัส" ในแท็บ Environment** — เช็คได้ทุกเมื่อว่า env ทุกตัว (รวมของทุก
  component) ยังถอดรหัสได้ด้วย master key ปัจจุบันหรือไม่ พร้อมรายชื่อ key ที่เสียและวิธีแก้ —
  จับปัญหา master key เปลี่ยนได้ทันทีโดยไม่ต้องรอให้ deploy พังก่อน ไม่มี plaintext ใด ๆ ออกจาก
  server (endpoint ใหม่ `GET /api/v1/projects/:id/environment/health`)

---

## [0.1.12] — 2026-08-14

### Added
- **เมนู Docker** — หน้าใหม่ดูรายชื่อ container และ image ทั้งหมดบนเซิร์ฟเวอร์จาก dashboard
  โดยไม่ต้อง SSH เข้าไป `docker ps`/`docker images` เอง (อ่านอย่างเดียว):
  - แท็บ Containers: สถานะ (running/exited + ข้อความจาก Docker), image, ports พร้อมนับ
    ว่าทำงานอยู่กี่ตัว — รวม container ที่หยุดแล้วด้วย
  - แท็บ Images: repository/tag, ขนาด, วันที่สร้าง (รวม dangling image)
  - badge แยกว่าอันไหนเป็นของ Zixploy เอง อันไหนเป็น container/image อื่นที่รันอยู่บนเครื่อง
  - ค้นหาตามชื่อ/image ได้ · ข้อมูลอัปเดตอัตโนมัติทุก ~30 วินาที พร้อมแสดงเวลาอัปเดตล่าสุด
    (worker เป็นคนกวาดข้อมูลจาก Docker แล้วเก็บลงฐานข้อมูล — ตาราง snapshot ใหม่ migration 0026)

---

## [0.1.11] — 2026-08-13

### Added
- **compose: component-scoped environment variables** — ตั้ง env var แยกต่อ
  component ได้ (เช่น `web` กับ `worker` คนละชุด env) โดย override ค่าระดับโปรเจกต์ · หน้า
  Environment มีตัวเลือก "ขอบเขต" (ทั้งโปรเจกต์ / เจาะจง component) · ลำดับ override ตอน deploy:
  project-wide → managed_ref inject → component-scoped

### Changed
- rebuild ตาราง `environment_variables` (migration 0025): เปลี่ยน `UNIQUE(project_id,key)` ระดับ
  ตารางเป็น partial unique index สองอัน (project-scoped + component-scoped) ให้ key เดียวกันอยู่
  ได้ทั้งระดับโปรเจกต์และแยกต่อ component · `component_id` เพิ่ม `ON DELETE CASCADE` (ลบ component
  แล้ว env ที่ผูกไว้หายตาม) · env เดิมทั้งหมดถูกย้ายมาครบ (project-wide, component_id NULL)

---

## [0.1.10] — 2026-08-13

### Added
- **compose: depends_on แบบ `condition: healthy` ทำงานจริง** — เดิม UI ให้เลือก
  'healthy' ได้แต่ orchestrator ปฏิบัติเหมือน 'started' · ตอนนี้ตั้ง Docker-native HEALTHCHECK
  ต่อ component ได้ (ฟิลด์ `healthCmd` เช่น `pg_isready -U app`, `redis-cli ping`) แล้ว dependent
  จะรอ dependency ให้ healthy จริงก่อน start (dependency ที่ไม่มี healthcheck → fallback เป็น
  'started' พร้อม log เตือน ไม่ค้าง deploy)
- **compose: managed_ref เชื่อม managed database ได้จริง** — component ที่
  `depends_on` managed_ref จะได้ env เชื่อมต่อฉีดอัตโนมัติตอน deploy (`<NAME>_URL`, `_HOST`,
  `_PORT`, `_USERNAME`, `_PASSWORD`, `_DATABASE` — ถอดรหัสผ่าน + ประกอบ connection URI) และถูก
  ต่อเข้า proxy network อัตโนมัติเพื่อเข้าถึง service container (เดิม managed_ref แค่ verify ว่า
  service รันอยู่ ต่อ DB จริงไม่ได้)

---

## [0.1.9] — 2026-08-13

### Fixed
- **compose deploy: web health check ล้มเหลวบน production** (พบตอนทดสอบ E2E บน 103) — worker
  ต่ออยู่บน `zixploy-proxy`/`zixploy-internal` เท่านั้น ไม่ได้ต่อ per-deployment network ที่
  orchestrator สร้าง จึง HTTP-probe web container ผ่าน IP บน net นั้นไม่ถึง → deploy ล้มทุกครั้ง
  แก้ให้ probe web ผ่าน `zixploy-proxy` (web join ไว้แล้วสำหรับ Traefik เหมือน single-container)
  · non-web ที่ worker เข้าไม่ถึงจะข้าม HTTP gate (topological order ยังคุมลำดับ dependency อยู่)

---

## [0.1.8] — 2026-08-13

### Added
- **Multi-container (compose-style) projects** — โปรเจกต์เดียวรันได้หลาย container
  (เว็บ + worker + database) แบบ docker-compose:
  - แท็บ **Components** ใหม่ในหน้า project: เพิ่ม/แก้/ลบ component ทีละตัว (build จาก Dockerfile,
    image สำเร็จรูป, หรืออ้าง managed database), ตั้ง `depends_on` ระหว่าง component พร้อมเงื่อนไข
    (started/healthy) แล้วกด "เปลี่ยนเป็น compose" เมื่อพร้อม (ต้องมี ≥1 component + ≥1 web)
  - worker orchestrator ใหม่: build/pull ทุก component → สร้าง per-deployment network ที่ให้แต่ละ
    container คุยกันด้วย DNS alias (เช่น `redis://cache:6379`) → start ตามลำดับ topological +
    รอ health check ตามเงื่อนไข → activate ทับ generation เก่าแบบ start-before-stop
  - โปรเจกต์เดิม (mode='single') วิ่ง pipeline เดิม byte-for-byte — ฟีเจอร์นี้ opt-in ล้วน

### Notes
- managed_ref (อ้าง database ที่มีอยู่) เวอร์ชันนี้ verify ว่า service รันอยู่เท่านั้น — การ inject
  connection string อัตโนมัติ + component-scoped env/volume จะตามมาในรุ่นถัดไป

---

## [0.1.7] — 2026-08-13

### Fixed
- **Web Terminal พิมพ์ไม่ได้** — เปิด terminal เข้า database แล้วพิมพ์อะไรก็ไม่มีอะไรเกิดขึ้น:
  worker ใช้ `docker exec -i` (ไม่มี `-t` = ไม่มี PTY) จึงไม่มี terminal line discipline —
  Enter จาก xterm.js ส่ง `\r` (CR) แต่ `sh` รอ `\n` (LF) คำสั่งเลยไม่เคยรัน และไม่มี echo ให้เห็น
  สิ่งที่พิมพ์ แก้โดยครอบด้วย `script` (util-linux) ที่สร้าง PTY จริง — `docker exec -it` ยอมทำงาน
  แม้ stdin ของ worker เป็น pipe และ container ได้ PTY ครบ (echo + CR→LF + prompt + line editing)
  ตอนนี้ต่อ `psql`/`mysql`/`redis-cli` แล้วใช้งานได้จริง

### Security
- **แก้ปัญหา shell ค้างสะสมของ terminal (พบจากการตรวจสอบภายในก่อนปล่อยรุ่น)** — การปิด
  terminal session อาจทิ้ง shell ค้างไว้ในคอนเทนเนอร์ สะสมมากเข้าจนกระทบการทำงานของ database ได้
  ตอนนี้ระบบเก็บกวาด shell ที่ค้างให้อัตโนมัติทุกครั้งที่ปิด session

### Changed
- Terminal ตั้งขนาด PTY ตามขนาดจอจริงของ browser ตอนเปิด (แทน fixed 100x30) — mysql/psql จัดตาราง
  ได้พอดีตั้งแต่คำสั่งแรก
- ซ่อนปุ่ม Terminal + ปฏิเสธที่ control-api/worker สำหรับ engine ที่ image ไม่มี shell (libsql
  distroless) — เดิมกดแล้วเจอ OCI error งง ๆ ตอนนี้ไม่แสดงปุ่มเลย
- ปิด WebSocket ที่ค้างถ้า spawn terminal ล้มเหลว (กัน connection รั่ว)

---

## [0.1.6] — 2026-08-13

### Fixed
- **Dialog ของ Logs / Backups / Terminal ไม่แสดงผล** — กดปุ่มแล้วเหมือนไม่มีอะไรเกิดขึ้น ทั้งที่
  dialog เปิดอยู่จริงและโหลดข้อมูลสำเร็จแล้ว: component ทั้งสามใช้ `<Teleport to="body">` ย้าย DOM
  ออกไปนอก component tree ตัวเอง แต่เขียน `class="backdrop"` โดยไม่ได้นิยาม CSS ของมันในไฟล์ตัวเอง
  — scoped style ผูกกับ `data-v-<hash>` ของ component ที่**นิยาม** rule ไม่ใช่ของ component ที่
  render ตัว backdrop จึงไม่ได้ style เลย กลายเป็น block ธรรมดา (`position: static`) ไหลไปต่อท้าย
  `<body>` ใต้เนื้อหาหน้าเว็บ มองไม่เห็นจากใน viewport
  - ย้าย `.backdrop` ไปเป็น global utility ใน `main.css` (พร้อม comment อธิบายกับดักนี้ไว้กันพลาดซ้ำ)
    แล้วลบ definition ที่ซ้ำซ้อนออกจาก `ConfirmDialog.vue` และ `databases.vue`
  - เปลี่ยนชื่อ backdrop ของ mobile nav ใน layout เป็น `.nav-backdrop` — คนละหน้าที่/คนละ z-index
    กับ modal backdrop ไม่ควรใช้ชื่อ class ชนกัน
  - บั๊กนี้อยู่มาตั้งแต่ 0.1.3 (Logs) และติดมากับ 0.1.4 (Backups) กับ 0.1.5 (Terminal) เพราะแต่ละตัว
    copy โครง template มาโดยไม่ได้ copy CSS ของ `.backdrop` มาด้วย

---

## [0.1.5] — 2026-08-13

### Added
- **Web Terminal เข้า managed database** — เปิด shell เข้า container ของ database โดยตรงจาก
  หน้าเว็บ (ปุ่ม "Terminal" ที่การ์ดแต่ละ database ในหน้า Databases) ไม่ต้อง SSH เข้าเซิร์ฟเวอร์
  แล้ว `docker exec` เอง — ใช้ xterm.js เต็มรูปแบบพร้อม live output
  - สถาปัตยกรรม: control-api ไม่แตะ Docker เลย — แค่ relay byte ดิบระหว่าง
    WebSocket สองเส้น (browser กับ deploy-worker) worker เป็นฝ่าย exec เข้า container จริง
    แล้วต่อ WebSocket **ออกไปหา control-api เอง** ผ่าน internal Docker network โดยตรง
    (เพราะ worker ไม่มี server ของตัวเอง ไม่เคยรับ connection จากใครมาก่อน)
  - auth แยกสองชั้น: browser ใช้ session cookie ปกติเหมือนหน้าอื่น, worker ใช้ internal
    bearer token ที่สร้างอัตโนมัติตอนติดตั้ง — คนละหน้าที่
    จาก master key โดยสิ้นเชิง (ไม่เข้ารหัสอะไร แค่ยืนยันตัวตนระหว่างสอง service)
  - v1 ยังไม่ allocate PTY จริง (`docker exec -i` ไม่ใช่ `-it`) — คำสั่งพื้นฐานทำงานได้ปกติ
    (`psql`, `mysql`, `redis-cli`, `ls`, `cat` ฯลฯ) แต่ arrow-key history/tab completion/
    full-screen tool (`vim`, `less`, `top`) ยังใช้ไม่ได้ — ปรับปรุงต่อได้ในเวอร์ชันถัดไป

---

## [0.1.4] — 2026-08-13

### Added
- **Backup ของ managed database** — สำรองข้อมูลของ database ที่ deploy ผ่าน one-click services
  ได้ทั้งแบบตั้งเวลาอัตโนมัติและกดสำรองเองทันที เก็บไฟล์บน Docker volume เดิม
  (`zixploy-backups`) ที่ control-api ใช้ backup ตัวเองอยู่แล้ว:
  - ตั้งเวลาได้ 4 ความถี่ (ทุก 6/12/24 ชม. หรือทุกสัปดาห์) พร้อมกำหนดจำนวนที่เก็บไว้ล่าสุด
    (1-30 ชุด) — เกินจำนวนที่ตั้งไว้ backup เก่าสุดถูกลบทิ้งอัตโนมัติหลัง backup ใหม่สำเร็จ
  - PostgreSQL/MySQL/MariaDB/MongoDB สำรองแบบ live (`pg_dump`/`mysqldump`/`mongodump` ผ่าน
    `docker exec`) โดยไม่มี downtime; Redis/libSQL สำรองด้วยการหยุด container สั้น ๆ แล้ว
    tar ทั้ง data volume (ไม่มี dump tool ที่ปลอดภัยพอสำหรับสองตัวนี้)
  - ดาวน์โหลดไฟล์ backup, ลบ, และ **restore** ย้อนกลับได้จากหน้า Databases (ปุ่ม "Backups" ที่
    การ์ดแต่ละ database) — restore ต้องพิมพ์ชื่อ database ยืนยันก่อนเพราะเขียนทับข้อมูลปัจจุบัน
    ทั้งหมดและย้อนกลับไม่ได้
  - `GET/POST /api/v1/services/:id/backups`, `GET .../backups/:backupId/download`,
    `DELETE .../backups/:backupId`, `POST .../backups/:backupId/restore`

---

## [0.1.3] — 2026-08-13

### Added
- Logs ของ managed service (database) — เดิมมีแค่ log ของ project เท่านั้น ตอนนี้กด "Logs" ที่การ์ด
  database ในหน้า Databases ดู live tail ของ container (`postgres`/`mysql`/... init log ฯลฯ)
  ได้เลยโดยไม่ต้อง SSH เข้าเซิร์ฟเวอร์แล้ว `docker logs` เอง — ตาราง `service_logs` ใหม่ (ring
  buffer แยกจาก `runtime_logs` ของ project) + worker poller คู่ขนาน (`serviceLogLoop`) +
  `GET /api/v1/services/:id/logs` (paginated) และ `/logs/stream` (SSE live)
- การ์ด database แสดง **internal host เต็ม** (`zxsvc-<id>:<port>`) พร้อมปุ่ม copy โดยไม่ต้องเปิด
  modal "ข้อมูลเชื่อมต่อ" ก่อน — ลดขั้นตอนตอนต้องต่อ database จาก project อื่นในเซิร์ฟเวอร์เดียวกัน

### Fixed
- Secure flag ของ session/CSRF cookie ตัดสินจาก scheme ของ `ZIXPLOY_BASE_URL` แทน `NODE_ENV` —
  เดิมสมมติว่า "production = HTTPS เสมอ" ซึ่งไม่จริงกับการติดตั้งที่เข้าผ่าน IP ตรง ๆ (`http://<ip>`)
  ทำให้ตั้ง `NODE_ENV=production` ไม่ได้เลยโดยไม่ล็อกตัวเองออกจากระบบ (browser ทิ้ง Secure cookie
  ที่ส่งมาทาง HTTP)

- `/api/v1/system/health` ได้รับยกเว้นการตรวจ Host header — Docker healthcheck ยิงด้วย
  `Host: 127.0.0.1:3001` ซึ่งไม่มีทางอยู่ใน allowlist ตอน `NODE_ENV=production` ทำให้ได้ 400 →
  container unhealthy → Traefik ข้าม container → API ตายทั้งระบบ (endpoint นี้ไม่ต้อง auth,
  เป็น GET, และไม่สะท้อน Host กลับใน response จึงยกเว้นได้โดยไม่เปิดช่องโจมตี)

### Security
- ตั้ง `NODE_ENV=production` ให้ control-api ใน `deploy/server/docker-compose.yml` — เปิดการ
  ตรวจ Host header เข้มงวดตามที่ออกแบบไว้ (ตัด `localhost`/`127.0.0.1` ออกจาก allowlist)

---

## [0.1.2] — 2026-08-13

### Fixed
- Deploy จาก source แบบวาง Dockerfile ล้มเหลวทันที (0 วินาที) ด้วย "commitSha must be a hex SHA" —
  ตัวตรวจรูปแบบใน `imageName()` จำกัด commit SHA ที่ 40 ตัวอักษร (git SHA-1) แต่ source แบบนี้ใช้
  sha256 ของเนื้อหา (64 ตัว) เป็น commitSha สังเคราะห์ ขยาย validator เป็น 7–64 hex และเพิ่ม
  regression test ทั้งฝั่ง shared และ worker pipeline (เทสต์เดิมบังเอิญใช้ค่า 40 ตัวพอดีเลยไม่จับ)

---

## [0.1.1] — 2026-08-12

### Added
- **Exposed port ราย project** — เปิด host port ให้เข้าถึง container ตรง ๆ (เช่น host `3100` →
  container `3000`) ตั้งได้ที่ project → ตั้งค่า ตรวจ conflict กับ project อื่น/managed
  service/port ของระบบให้อัตโนมัติ
  - deploy ของ project ที่เปิด exposed port มี downtime สั้น ๆ ระหว่างสลับ container
    (host port ผูกได้ container เดียว จึงทำ start-before-stop ไม่ได้) — ถ้า deploy ใหม่
    ล้มเหลว ระบบ start container เก่าคืนให้อัตโนมัติ
- **Dashboard Domain** — หน้าตั้งค่าระบบใหม่ ตั้ง domain ที่ใช้เข้า dashboard ได้จาก UI
  มีผลทันทีไม่ต้อง restart (แก้ปัญหา `INVALID_HOST` โดยไม่ต้อง SSH ไปแก้ `.env`)
  พร้อมแสดง IP ของเครื่อง (A record) ให้คัดลอกไปตั้งค่า DNS
- Source แบบวาง Dockerfile ตรง ๆ แทนการเชื่อม GitHub repository (dashboard → Source tab)
- นำเข้า build config จาก docker-compose.yml (dashboard → Settings)
- ตัวติดตั้ง (`install.sh`) เปลี่ยน HTTP/HTTPS port ได้ผ่าน `ZIXPLOY_HTTP_PORT`/`ZIXPLOY_HTTPS_PORT`
- ตัวติดตั้งรองรับ `ZIXPLOY_DOMAIN` — ติดตั้งพร้อมใช้ domain ตั้งแต่แรกโดยไม่เจอ `INVALID_HOST`

### Fixed
- ตัวติดตั้งตั้ง `NODE_ENV=production` ให้ control-api — เปิดใช้ Secure cookie และการตรวจ
  Host header เข้มงวดตั้งแต่ติดตั้ง
- คำสั่งติดตั้งแบบตั้ง environment variable ใน README — รูปแบบเดิม (`VAR=x curl | sudo -E sh`)
  ตัวแปรไม่ถึงสคริปต์จริง เปลี่ยนเป็น `curl | sudo VAR=x sh`
- URL repository ใหม่หลังย้ายเป็น `github.com/iitopfii/zixploy`

---

## [0.1.0] — 2026-08-07

### Phase 8: Production Hardening

#### Added — M6: Production Docker Compose + Runbooks
- `deploy/control-plane/docker-compose.prod.yml` — production compose ครบ 4 services พร้อม resource limits, healthchecks, ACME TLS production
- `deploy/control-plane/.env.production.example` — template สำหรับ production environment variables
- `docs/runbooks/control-plane-down.md` — วินิจฉัยและแก้ไขเมื่อ Dashboard/API ไม่ตอบสนอง
- `docs/runbooks/deployment-stuck.md` — แก้ไข deployment ที่ค้างใน in-flight state
- `docs/runbooks/docker-daemon-unavailable.md` — recovery เมื่อ Docker daemon หยุด
- `docs/runbooks/disk-full.md` — ล้าง disk + ป้องกัน disk full ใน production
- `docs/runbooks/certificate-failed.md` — debug Let's Encrypt ACME failures
- `docs/runbooks/github-app-revoked.md` — กู้คืนเมื่อ GitHub App installation ถูกถอน
- `docs/runbooks/rotate-github-credentials.md` — rotate GitHub App private key + webhook secret อย่างปลอดภัย
- `docs/runbooks/release-checklist.md` — checklist ก่อน deploy ทุกครั้ง (CI, backup, smoke test, rollback plan)

#### Added — M5: Web Security Hardening
- HSTS header (`Strict-Transport-Security`) พร้อม preload
- Session token rotation หลัง login สำเร็จ (session fixation protection)
- Origin + Host validation middleware
- Security hardening integration tests

#### Added — M4: Backup Automation
- Automated backup: SQLite DB, master key envelope, ACME storage
- Backup retention policy (configurable, default 14 files)
- Backup CLI: `bun run cli:backup`
- Restore runbook: `docs/runbooks/backup-restore.md`

#### Added — M3: Audit Log
- Structured audit log สำหรับ login, project config changes, deploy/rollback triggers, volume deletion
- Audit events เก็บใน `audit_logs` table (migration 0010)

#### Added — M2: Reconciliation Loop
- General reconciliation loop สำหรับ degraded projects และ orphan container report
- Worker ตรวจสอบสุขภาพ container ที่รันอยู่ตาม schedule

#### Added — M1: Untrusted Build Sandbox
- Resource limits สำหรับ untrusted build: memory, cpu, nproc cgroup limits
- Workspace size assertion ก่อนเริ่ม build
- Build sandbox tests

---

### Phase 7: Volume Management

#### Added
- `volumes` table + migration 0009 พร้อม lifecycle state machine (`active → detached → deletion_pending → deleted | error`)
- Volume CRUD API: create, list, detach, delete (typed confirmation)
- Worker: attach/detach named volume จาก container ระหว่าง deploy
- Dashboard: Volumes tab พร้อม lifecycle badges, delete confirmation dialog (typed)
- `docs/runbooks/volume-backup-restore.md` — backup + restore named volume data

---

### Phase 6: Runtime Logs + Domain Management

#### Added
- Runtime log streaming: SSE `/api/v1/projects/:id/runtime-logs/stream`
- Build log: paginated GET + SSE stream สำหรับ in-flight deployment
- Domain CRUD API: add/remove/enable/disable custom domain
- DNS check service: verify A/CNAME record ชี้ถูกต้องก่อนออก cert
- Traefik label generator: generate จาก DB เท่านั้น (ไม่รับ raw label จาก user)
- Dashboard: Logs tab (build + runtime, SSE, auto-scroll), Domains tab (add/check/toggle/delete)

---

### Phase 5: Environment Variables

#### Added
- `env_vars` table + migration 0008: encryption envelope (AES-256-GCM) ต่อ variable
- Environment CRUD API: full-replace PUT, import .env, metadata-only GET (ไม่คืน plaintext)
- Worker: inject env vars เป็น BuildKit secrets (`--secret`) และ runtime env
- Key rotation CLI + runbook: `docs/runbooks/rotate-encryption-key.md`
- Dashboard: Environment tab พร้อม import, scope selector, secret masking

---

### Phase 4: Deploy Engine

#### Added (Phase 4 — deploy pipeline core)
- `deploy_jobs` + `deployments` tables + migration 0006 พร้อม state machine, partial indexes
- Deploy worker queue: claim/lease/renew/recover (lease recovery อัตโนมัติ)
- Build pipeline: `queued → cloning → building → starting → health_checking → activating → succeeded`
- Start-before-stop activation (ADR-0004): candidate ผ่าน health check ก่อนค่อย stop เก่า
- Cancel mechanism: `cancel_requested_at` ไม่ race กับ lease
- Cleanup worker: image retention (3 latest per project), workspace cleanup ใน `finally`
- Deploy timeout: `AbortController` ครอบทั้ง pipeline
- Crash-loop detection: `RestartCount` polling ระหว่าง health check
- Dashboard: Deploy tab พร้อม deployment list, status badges, cancel/rollback actions

---

### Phase 3: GitHub App Integration

#### Added
- GitHub App manifest flow: สร้าง App → callback → store (private key encrypted)
- Installation webhook: verify HMAC-SHA256 signature ก่อนประมวลผล
- Push webhook: enqueue deploy job อัตโนมัติเมื่อ push ถึง deploy branch
- Installation token minting: JWT → installation access token (worker มีสำเนา crypto code ของตัวเอง — ADR-0002)
- Git clone: `http.extraheader` authorization (token ไม่ปรากฏใน clone URL)
- `redactString()` สำหรับ stdout/stderr ก่อน log ใน clone/build step

---

### Phase 2: Auth + Project Management

#### Added
- SQLite migration runner + schema: users, sessions, projects, login_attempts (migrations 0001-0002)
- Auth: bcrypt password hash, session token (128-bit random), CSRF double-submit cookie
- Rate limiting: login 5 attempts / 15 min per IP
- Session expiry: configurable via `SESSION_TTL_HOURS`
- Project CRUD: create, list, get, update, archive
- Admin bootstrap CLI: `bun run cli:bootstrap-admin`
- Dashboard: login screen, app shell, project list, project overview, project settings

---

### Phase 1: Foundation

#### Added
- Bun monorepo workspace (`apps/control-api`, `apps/deploy-worker`, `apps/dashboard`, `internal/shared`, `internal/db`)
- TypeScript base config
- Elysia HTTP framework (control-api)
- Nuxt 3 (dashboard)
- Eden treaty typed API client
- SQLite via `bun:sqlite` (zero native dependency)
- Local dev stack: Traefik + docker compose dev
- CI: lint, typecheck, test, migrate:check
- Architecture enforcement test: `apps/control-api/test/architecture.test.ts`
- ADR-0001 through ADR-0005: key architectural decisions documented

---

[Unreleased]: https://github.com/iiTOPii/zixploy.com/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/iiTOPii/zixploy.com/releases/tag/v0.1.0
