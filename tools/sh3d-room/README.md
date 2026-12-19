# Sweet Home 3D Room Builder (`tools/sh3d-room`)

Local desktop tool that builds a client-ready motion analysis lab in **Sweet Home 3D** from a **camplan share link**, reproducing the exact room size, camera positions, heights, and aims while adding our theme decoration, furniture, and people.

## Requirements

- Node.js 20+ (no external dependencies)
- **Sweet Home 3D** open with the **MCP plugin** running at `http://127.0.0.1:9877/mcp` and an **empty home** open
- Network access to `https://mcp.primamotion.tech/mcp` (unless using saved fixtures)

## Usage

```bash
node tools/sh3d-room/build.mjs --link "<camplan share_url>" \
  [--theme prima-lab] [--force-plates 0|1|2] \
  [--curtains closed|open] [--overlays] \
  [--out "~/Documents/Prima Rooms/my-lab.sh3d"] \
  [--preview "~/Documents/Prima Rooms/_preview"] \
  [--dry-run /tmp/batches.json]
```

- **Default output:** `~/Documents/Prima Rooms/Lab <W>x<L>x<H> <model> x<N>.sh3d` (with `<name>.link.txt` saved next to it).
- **Mount mode:** automatically uses **RAIL** when `max(W, L) <= 10 m` and **TRUSS** when `max(W, L) > 10 m`. Free cameras (`mount: "free"`) get a floor stand.
- **Preview:** `--preview <dir>` temporarily hides all ceiling downlights, renders `Hero.jpg`, `Operator.jpg`, `Overview.jpg` (`900×560`, low quality) plus `plan.png` (`800 px`), and turns the downlights back on.
- **Dry-run:** `--dry-run <file>` writes all command batches to JSON without contacting Sweet Home 3D.

## Adding a Theme

Copy `tools/sh3d-room/themes/prima-lab.json` to `themes/<name>.json`, edit colors, catalog IDs, dimensions, or `angle_offsets_deg`, and pass `--theme <name>`.

Scene equipment catalog IDs (used when `mq=1&mqe=1` in the camplan link):
- Treadmill: `Blend Swap CC-BY#treadmill` (88.5 × 195.8 × 152.6 cm)
- Bicycle: `Scopia#bicycle` (46 × 149.2 × 84.3 cm)

## Tests

```bash
node --test tools/sh3d-room/test/layout.test.mjs tools/sh3d-room/test/schema.test.mjs
node tools/sh3d-room/test/integration.mjs          # manual test against a running Sweet Home 3D
```

## Final Photo Steps

Open the saved `.sh3d` file in Sweet Home 3D → **3D view → Go to point of view → Hero** (also try **Operator** and **Overview**) → **Create photo** → choose **Best quality**. Note: rooms with many ceiling downlights render more slowly.

---

## ภาษาไทย

เครื่องมือสำหรับรันบนเครื่องเพื่อสร้างห้อง Motion Analysis Lab ใน **Sweet Home 3D** จาก **ลิงก์ camplan** โดยยึดขนาดห้อง ตำแหน่งกล้อง ความสูง และมุมเล็งตามลิงก์แบบเป๊ะ ๆ แล้วเติมผนัง หน้าต่าง ม่าน โต๊ะควบคุม คน และไฟตามธีม JSON

### วิธีใช้งาน
```bash
node tools/sh3d-room/build.mjs --link "<camplan share_url>" --force-plates 2 --preview "~/Documents/Prima Rooms/_preview"
```
- ผลลัพธ์เริ่มต้นบันทึกไว้ที่ `~/Documents/Prima Rooms/Lab <W>x<L>x<H> <model> x<N>.sh3d` พร้อมไฟล์ `.link.txt` คู่กัน
- ห้องด้านยาวไม่เกิน `10 m` ใช้ **RAIL**, เกิน `10 m` ใช้ **TRUSS**, และกล้อง `free` ได้ขาตั้งพื้น
- รันชุดทดสอบออฟไลน์:
  ```bash
  node --test tools/sh3d-room/test/layout.test.mjs tools/sh3d-room/test/schema.test.mjs
  ```
