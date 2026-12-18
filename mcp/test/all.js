import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initCore, getCore, refreshCore, resolveModel, applyInputsToState, stopCoreRefresh } from '../core-loader.js';
import { CAMERA_BODY_MM } from '../camera-bodies.js';
import { createLimiter } from '../limiter.js';
import { createApp } from '../server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_DIR = path.resolve(__dirname, '..');

async function rpc(url, method, params, id = 1, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      ...headers
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
  });
  const txt = await res.text();
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    const dataLine = txt.split('\n').find((l) => l.startsWith('data: '));
    return { status: res.status, json: JSON.parse(dataLine.slice(6)) };
  }
  return { status: res.status, json: JSON.parse(txt) };
}

(async () => {
  const core = await initCore({ skipRemote: true, startTimer: false });

  // A3: Model name matching
  assert.equal(resolveModel(core, 'optitrack', 'Flex 3').model.key, 'f3');
  assert.equal(resolveModel(core, 'optitrack', 'flex3').model.key, 'f3');
  assert.equal(resolveModel(core, 'optitrack', 'FLEX-3').model.key, 'f3');
  assert.throws(() => resolveModel(core, 'optitrack', 'Prime'), /Ambiguous model.*Candidates:/);

  // A6: Core refresh with broken HTML keeps previous coreHash
  const prevHash = core.coreHash;
  const r1 = await refreshCore(async () => '<html><body>broken</body></html>');
  assert.equal(r1.updated, false);
  assert.equal(getCore().coreHash, prevHash);

  // Spin up HTTP server for A4, A5, A7
  const limiter = createLimiter();
  const srv = createApp({ limiter });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const mcpUrl = `http://127.0.0.1:${port}/mcp`;
  const healthUrl = `http://127.0.0.1:${port}/health`;

  try {
    // Health check + /whoami
    const hRes = await fetch(healthUrl);
    const hJson = await hRes.json();
    assert.equal(hJson.ok, true);
    assert.equal(hJson.coreHash, prevHash);
    assert.equal(hJson.coreSource, 'fallback');
    assert.equal(hJson.supportsDeadline, true);
    assert.deepEqual(hJson.budgets, { plan_budget_s: 15, compare_total_budget_s: 40 });

    const wRes = await fetch(`http://127.0.0.1:${port}/whoami`, { headers: { 'x-forwarded-for': '1.2.3.4, 198.51.100.55' } });
    const wJson = await wRes.json();
    assert.equal(wRes.status, 200);
    assert.deepEqual(wJson, { ip: '198.51.100.55', hops: 1 });

    // F9b: GET /mcp and DELETE /mcp -> 405 with Allow: POST
    for (const m of ['GET', 'DELETE']) {
      const r405 = await fetch(mcpUrl, { method: m });
      assert.equal(r405.status, 405);
      assert.equal(r405.headers.get('allow'), 'POST');
    }

    // A7: initialize -> tools/list -> tools/call (list_cameras & plan_volume)
    const initRes = await rpc(mcpUrl, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'test', version: '1.0' }
    }, 1);
    assert.equal(initRes.status, 200);
    assert.ok(initRes.json.result.serverInfo.name === 'camplan-mcp');

    const listRes = await rpc(mcpUrl, 'tools/list', {}, 2);
    const names = listRes.json.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['compare_counts', 'export_layout', 'list_cameras', 'plan_volume']);

    const camRes = await rpc(mcpUrl, 'tools/call', { name: 'list_cameras', arguments: {} }, 3);
    assert.ok(!camRes.json.result.isError);
    assert.ok(camRes.json.result.structuredContent.brands.length >= 1);

    // A4: Validation (out-of-range returns MCP error, not crash)
    const badRes = await rpc(mcpUrl, 'tools/call', {
      name: 'plan_volume',
      arguments: { room_w: 100, room_l: 5, room_h: 3, model: 'Flex 3', camera_count: 6 }
    }, 4);
    assert.equal(badRes.json.result.isError, true);
    assert.match(badRes.json.result.content[0].text, /room_w/);

    // A5: Rate limit (21st call inside 10 min from one IP rejected with retry-after)
    for (let i = 0; i < 20; i++) {
      const ok = await rpc(mcpUrl, 'tools/call', {
        name: 'plan_volume',
        arguments: { room_w: 100, room_l: 5, room_h: 3, model: 'Flex 3', camera_count: 6 }
      }, 10 + i, { 'x-forwarded-for': '203.0.113.9' });
      assert.equal(ok.json.result.isError, true);
    }
    const rl21 = await rpc(mcpUrl, 'tools/call', {
      name: 'plan_volume',
      arguments: { room_w: 5, room_l: 5, room_h: 3, model: 'Flex 3', camera_count: 6 }
    }, 99, { 'x-forwarded-for': '203.0.113.9' });
    assert.equal(rl21.json.result.isError, true);
    assert.match(rl21.json.result.content[0].text, /Retry after/i);

    // A5 / F9b: XFF spoofing test (25 calls with randomized left-most XFF, same right-most proxy IP)
    let limitedCount = 0;
    for (let i = 0; i < 25; i++) {
      const spoofLeft = `10.${i}.${(i * 7) % 255}.${(i * 13) % 255}`;
      const res = await rpc(mcpUrl, 'tools/call', {
        name: 'plan_volume',
        arguments: { room_w: 100, room_l: 5, room_h: 3, model: 'Flex 3', camera_count: 6 }
      }, 100 + i, { 'x-forwarded-for': `${spoofLeft}, 198.51.100.77` });
      if (res.json.result.content[0].text.includes('Retry after')) limitedCount++;
    }
    assert.equal(limitedCount, 5);

    // F9b: Deadline path (1s budget on 40x40x10 x48 -> returns layout with complete: false)
    const dlLimiter = createLimiter({ timeoutMs: 1000 });
    const dlRes = await dlLimiter.runWorkerJob({
      html: core.html,
      source: core.source,
      supportsDeadline: core.supportsDeadline,
      kind: 'plan_volume',
      inputs: { room_w: 40, room_l: 40, room_h: 10, model: 'PrimeX 41', camera_count: 48, layout: 'optimized' }
    });
    assert.equal(dlRes.optimizer.complete, false);
    assert.ok(dlRes.capture_volume_m3 > 0 && dlRes.cameras.length === 48);

    // F9b: compare_counts with 5 counts (8x6x3 PrimeX 13) finishes < 30s
    const tCmp0 = performance.now();
    const cmpRes = await rpc(mcpUrl, 'tools/call', {
      name: 'compare_counts',
      arguments: { room_w: 8, room_l: 6, room_h: 3, model: 'PrimeX 13', camera_counts: [6, 8, 10, 12, 14] }
    }, 200);
    const cmpMs = performance.now() - tCmp0;
    assert.ok(!cmpRes.json.result.isError);
    assert.equal(cmpRes.json.result.structuredContent.rows.length, 5);
    assert.ok(cmpMs < 30000, `compare_counts took ${cmpMs} ms`);

    // A5: Fallback hard-kill test when supportsDeadline is false
    const shortLimiter = createLimiter({ timeoutMs: 30 });
    await assert.rejects(
      () => shortLimiter.runWorkerJob({
        html: core.html,
        source: core.source,
        supportsDeadline: false,
        kind: 'plan_volume',
        inputs: { room_w: 12, room_l: 10, room_h: 4, model: 'PrimeX 13', camera_count: 16 }
      }),
      /timed out/i
    );
    // Process still alive after timeout
    const h2 = await (await fetch(healthUrl)).json();
    assert.equal(h2.ok, true);

    // A8: No Prima Motion Mode data in mcp/
    const files = ['core-loader.js', 'worker.js', 'limiter.js', 'server.js', 'README.md'];
    for (const f of files) {
      const txt = fs.readFileSync(path.join(MCP_DIR, f), 'utf8');
      assert.ok(!txt.includes('pm-data.enc') || f === 'core-loader.js' && !txt.includes('pmDecrypt'), `Unexpected pm-data reference in ${f}`);
    }

    // F11: export_layout geometry, forward, aim_point, round-trip, footprint symmetry, 48-cam payload size
    const pvRes = await rpc(mcpUrl, 'tools/call', {
      name: 'plan_volume',
      arguments: { room_w: 8, room_l: 6, room_h: 3.5, model: 'PrimeX 13', camera_count: 8, layout: 'symmetric' }
    }, 300);
    const pv = pvRes.json.result.structuredContent;
    assert.ok(pv.coordinate_system && pv.camera_body_mm && pv.covered_footprint && pv.covered_bbox);
    for (const c of pv.cameras) {
      const b = core.basis({ yaw: c.yaw_deg * Math.PI / 180, pitch: c.pitch_deg * Math.PI / 180 });
      assert.ok(Math.hypot(c.forward[0] - b.fx, c.forward[1] - b.fy, c.forward[2] - b.fz) < 2e-4);
      const v = [c.aim_point[0] - c.x, c.aim_point[1] - c.y, c.aim_point[2] - c.z];
      const proj = v[0] * b.fx + v[1] * b.fy + v[2] * b.fz;
      const perp = Math.hypot(v[0] - proj * b.fx, v[1] - proj * b.fy, v[2] - proj * b.fz);
      assert.ok(perp < 0.002, `aim_point off ray by ${perp} m`);
    }
    const expRes = await rpc(mcpUrl, 'tools/call', {
      name: 'export_layout',
      arguments: { share_url: pv.share_url }
    }, 301);
    const exp = expRes.json.result.structuredContent;
    assert.equal(exp.capture_volume_m3, undefined);
    assert.deepEqual(exp.cameras, pv.cameras);
    // Footprint symmetry within 1 grid cell
    const [cx, cy] = exp.covered_footprint.cell_size_m;
    const s1 = exp.covered_footprint.slices.find((s) => s.z_m === 1);
    for (const [[x0, y0], [x1, y1]] of s1.rectangles) {
      const matchX = s1.rectangles.some(([[a0, b0], [a1, b1]]) => Math.abs(a0 - (8 - x1)) <= cx + 0.002 && Math.abs(a1 - (8 - x0)) <= cx + 0.002 && Math.abs(b0 - y0) <= cy + 0.002);
      const matchY = s1.rectangles.some(([[a0, b0], [a1, b1]]) => Math.abs(b0 - (6 - y1)) <= cy + 0.002 && Math.abs(b1 - (6 - y0)) <= cy + 0.002 && Math.abs(a0 - x0) <= cx + 0.002);
      assert.ok(matchX && matchY, 'Footprint not symmetric');
    }
    // 48-camera payload size (< 60 KB)
    const exp48Res = await rpc(mcpUrl, 'tools/call', {
      name: 'export_layout',
      arguments: { room_w: 20, room_l: 20, room_h: 6, model: 'PrimeX 41', camera_count: 48, layout: 'symmetric' }
    }, 302);
    const payload48Bytes = Buffer.byteLength(JSON.stringify(exp48Res.json.result.structuredContent), 'utf8');
    assert.ok(payload48Bytes < 60 * 1024, `48-cam payload too big: ${payload48Bytes}`);
    for (const r of [camRes, cmpRes, pvRes, expRes, exp48Res]) {
      assert.ok(!r.json.result.content[0].text.includes('[object Object]'), 'Found [object Object] in tool output');
    }
    assert.equal(typeof pv.inputs_used.lens_label_en, 'string');
    assert.equal(typeof pv.inputs_used.lens_label_th, 'string');

    // F13: Custom-only FOV fields in share_url, PrimeX 41 depth (132 mm), and camera body parts
    const f3Plan = await rpc(mcpUrl, 'tools/call', {
      name: 'plan_volume',
      arguments: { room_w: 5, room_l: 5, room_h: 3, model: 'Flex 3', camera_count: 6, layout: 'symmetric' }
    }, 303);
    const f3Url = f3Plan.json.result.structuredContent.share_url;
    for (const k of ['chf=', 'cvf=', 'chr=', 'cvr=']) assert.ok(!f3Url.includes(k), `Catalog share_url should not have ${k}`);

    const custState = applyInputsToState(core, { room_w: 6, room_l: 6, room_h: 3, brand: 'custom', model: 'Enter FOV', camera_count: 4 });
    const custUrl = custState.share_url;
    for (const k of ['chf=', 'cvf=', 'chr=', 'cvr=']) assert.ok(custUrl.includes(k), `Custom share_url should have ${k}`);

    const f3Exp = await rpc(mcpUrl, 'tools/call', {
      name: 'export_layout',
      arguments: { share_url: f3Url }
    }, 304);
    const f3Body = f3Exp.json.result.structuredContent.camera_body_mm;
    assert.ok(Array.isArray(f3Body.parts) && f3Body.parts.length === 2);
    assert.ok(typeof f3Body.body_frame === 'string' && f3Body.optical_axis_up_mm === 14.8);
    assert.equal(CAMERA_BODY_MM.x41.d, 132);
    for (const [key, b] of Object.entries(CAMERA_BODY_MM)) {
      if (!b.parts) continue;
      for (const p of b.parts) {
        if (p.type === 'box') {
          assert.ok(p.w <= b.w + 0.5 && p.h <= b.h + 0.5, `${key} box exceeds w/h`);
          assert.ok(p.f0 + p.d <= b.d + 0.5, `${key} box exceeds d`);
        } else if (p.type === 'cyl') {
          const isFlex = key === 'f3' || key === 'f13';
          if (!isFlex) assert.ok(p.dia <= b.w + 0.5 && p.dia <= b.h + 0.5, `${key} cyl exceeds w/h`);
          if (isFlex) assert.ok(p.f0 + p.len <= b.d + 0.6, `${key} flex cyl exceeds d`);
        }
      }
    }

    console.log(JSON.stringify({
      A3_model_match: true,
      A4_validation: true,
      A5_rate_limit_and_timeout: true,
      A6_core_refresh_fallback: true,
      A7_jsonrpc_http: true,
      A8_no_pm_data: true,
      F9b_405: true,
      F9b_xff_spoof_blocked: limitedCount,
      F9b_deadline_complete: dlRes.optimizer.complete,
      F9b_compare5_ms: Math.round(cmpMs),
      F11_payload48_bytes: payload48Bytes,
      F13_flex3_share_url: f3Url,
      F13_flex3_body: f3Body
    }, null, 2));
  } finally {
    srv.close();
    stopCoreRefresh();
  }
})();
