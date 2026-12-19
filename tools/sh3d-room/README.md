# Sweet Home 3D Room Builder (`tools/sh3d-room`)

Local desktop tool that builds a client-ready motion analysis lab in **Sweet Home 3D** directly from camplan MCP (`export_layout`), using JSON themes (`themes/prima-lab.json`).

## Requirements

- Node.js 20+ (no external dependencies)
- **Sweet Home 3D** open with the **MCP plugin** running at `http://127.0.0.1:9877/mcp` and an **empty home** open
- Network access to `https://mcp.primamotion.tech/mcp` (unless using saved fixtures)

## Usage

```bash
node tools/sh3d-room/build.mjs --room 8x6x3.5 --model "PrimeX 13" --count 10 \
  [--layout symmetric|optimized] [--theme prima-lab] [--force-plates 0|1|2] \
  [--curtains closed|open] [--overlays] \
  [--out "~/Documents/Prima Rooms/my-lab.sh3d"] \
  [--dry-run /tmp/batches.json]
```

- **Default output:** `~/Documents/Prima Rooms/Lab <W>x<L>x<H> <model> x<count>.sh3d`
- **Mount mode:** automatically chooses **RAIL** when `max(W, L) <= 10 m` and **TRUSS** when `max(W, L) > 10 m`.
- **Dry-run:** `--dry-run <file>` writes all command batches to JSON without contacting Sweet Home 3D.

## Adding a Theme

Copy `tools/sh3d-room/themes/prima-lab.json` to `themes/<name>.json`, edit colors, catalog IDs, dimensions, or `angle_offsets_deg`, and pass `--theme <name>`.

## Tests

```bash
node --test tools/sh3d-room/test/layout.test.mjs   # unit tests (dry-run, saved fixtures)
node tools/sh3d-room/test/integration.mjs          # manual test against a running Sweet Home 3D
```

## Final Photo Steps

Open the saved `.sh3d` file in Sweet Home 3D → **3D view → Go to point of view → Hero** (also try **Operator** and **Overview**) → **Create photo** → choose **Best quality**. Note: rooms with many ceiling downlights render more slowly.

---

## ภาษาไทย

เครื่องมือสำหรับรันบนเครื่อง (desktop) เพื่อสร้างห้อง Motion Analysis Lab ใน **Sweet Home 3D** จากผลคำนวณของ `camplan` MCP (`export_layout`) ด้วยไฟล์ธีม JSON

### สิ่งที่ต้องมี
- Node.js 20+
- เปิด **Sweet Home 3D** พร้อมปลั๊กอิน MCP ที่ `http://127.0.0.1:9877/mcp` และเปิดไฟล์บ้านเปล่าไว้

### วิธีใช้งาน
```bash
node tools/sh3d-room/build.mjs --room 8x6x3.5 --model "PrimeX 13" --count 10 --force-plates 2
```
- ห้องด้านยาวไม่เกิน `10 m` จะใช้ **RAIL**, เกิน `10 m` จะใช้ **TRUSS** อัตโนมัติ
- เพิ่มธีมใหม่ได้โดยคัดลอก `themes/prima-lab.json` แล้วเปลี่ยนชื่อไฟล์และค่าสี/อุปกรณ์
- **ขั้นตอนทำภาพเรนเดอร์:** เปิดไฟล์ `.sh3d` → **3D view → Go to point of view → Hero** → **Create photo** → เลือกคุณภาพสูงสุด (ห้องที่มีไฟ downlight เยอะจะเรนเดอร์ช้าลง)
