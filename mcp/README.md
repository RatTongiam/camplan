# camplan MCP Server

Stateless remote Model Context Protocol (MCP) server for the **Prima Motion Capture Volume Planner** (`camplan`). It runs camplan's own geometric calculation engine (`https://camplan.primamotion.tech/index.html`, refreshed hourly with a bundled fallback) and returns capture volume, coverage percentages, predicted 3D error, camera coordinates, and a `share_url` that opens the exact same layout in the web app.

- **Endpoint URL:** `https://mcp.primamotion.tech/mcp`
- **Health check:** `https://mcp.primamotion.tech/health`
- **Transport:** Streamable HTTP (`POST /mcp`, stateless)

## Tools

- `list_cameras` — List supported brands, models, lenses, resolution, FOV, FPS, and spec range.
- `plan_volume` — Optimize camera placement for a room and return capture volume (`m³`), core/edge/2+ coverage percentages, predicted 3D error (`mm`), camera table, `inputs_used`, `share_url`, and `coreHash`.
- `compare_counts` — Compare 2–5 camera counts for the same room and camera model.

## Connect in Claude.ai

1. Open **Claude.ai → Settings → Connectors → Add custom connector**.
2. Enter the MCP server URL: `https://mcp.primamotion.tech/mcp`.
3. Ask questions such as:
   - *"Room 5 × 5 × 3 m, 6 × OptiTrack Flex 3 — what capture volume do I get?"*
   - *"Compare 8, 10, and 12 PrimeX 13 cameras in a 10 × 5 × 3 m gait lab."*

## Plain JSON-RPC `curl` Example

```bash
# 1. initialize
curl -s -X POST https://mcp.primamotion.tech/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'

# 2. tools/list
curl -s -X POST https://mcp.primamotion.tech/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'

# 3. tools/call (plan_volume)
curl -s -X POST https://mcp.primamotion.tech/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"plan_volume","arguments":{"room_w":5,"room_l":5,"room_h":3,"model":"Flex 3","camera_count":6}}}'
```

## Limits & Safety

- Optimizer time budget: **15 s** hard cap per `plan_volume` job (`PLAN_BUDGET_S`, default `15`) and **40 s** total budget for `compare_counts` (`COMPARE_TOTAL_BUDGET_S`, default `40`), with worker thread termination backstop at budget + 4 s.
- Concurrency: **1** active optimizer job at a time, max **4** queued requests.
- Rate limit: **20 calls / 10 min**, **100 calls / day** per client IP (in-memory only; no IPs persisted). Behind a reverse proxy, set `TRUSTED_PROXY_HOPS` (default `1`) so the server reads the entry appended by the hosting proxy (`TRUSTED_PROXY_HOPS` from the right of `X-Forwarded-For`) rather than a client-spoofable left-most entry. To verify after deploy, call `GET /whoami` or make one request and check the server stdout for `Derived client IP (first request): ...` (logged once at startup, never persisted).
- Request body limit: **32 KB**; identical requests cached for **24 h**.
- Dependency note (`zod` advisory `GHSA-mrhx-c7xc-m3w5`): this advisory concerns oversized constrained collections; request bodies are capped at 32 KB and `camera_counts` at 5 items, so exposure is limited. Upgrade to `zod` v4 is planned separately.

## Disclaimer & License (AGPL-3.0)

Results are a geometric planning estimate only and do not model occlusion, reflections, lighting, mounting structures, or calibration quality. For a real project, contact **hello@primamotion.tech**.

This server runs camplan over a network and is licensed under **GNU AGPL-3.0** (`https://github.com/RatTongiam/camplan`).

---

## ภาษาไทย

เซิร์ฟเวอร์ MCP แบบ stateless สำหรับ **Prima Motion Capture Volume Planner (camplan)** ใช้เอนจินคำนวณเดียวกับหน้าเว็บ (`https://camplan.primamotion.tech/index.html`) เพื่อประเมิน capture volume, เปอร์เซ็นต์ความครอบคลุม, error 3D คาดการณ์, ตำแหน่งกล้อง และสร้างลิงก์ `share_url` ที่เปิดดูในเว็บแอปได้ทันที

- **URL:** `https://mcp.primamotion.tech/mcp`
- **วิธีเชื่อมต่อใน Claude.ai:** ไปที่ **Settings → Connectors → Add custom connector** แล้วใส่ `https://mcp.primamotion.tech/mcp`
- **ตัวอย่างคำถาม:** *"ห้อง 5 × 5 × 3 m ใช้ OptiTrack Flex 3 จำนวน 6 ตัว จะได้ capture volume เท่าไร?"*
- **ข้อจำกัดความรับผิดชอบ:** เป็นค่าประมาณการเชิงเรขาคณิตเบื้องต้นเท่านั้น ไม่รวมการบดบัง แสงสะท้อน โครงยึดกล้อง หรือคุณภาพการ calibrate หากต้องการคำปรึกษาสำหรับโครงการจริง ติดต่อ **hello@primamotion.tech**
