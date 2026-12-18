import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initCore, getCore, refreshCore, resolveModel, stopCoreRefresh } from '../core-loader.js';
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
    // Health check
    const hRes = await fetch(healthUrl);
    const hJson = await hRes.json();
    assert.equal(hJson.ok, true);
    assert.equal(hJson.coreHash, prevHash);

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
    assert.deepEqual(names, ['compare_counts', 'list_cameras', 'plan_volume']);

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

    // A5: 8s timeout test (verify worker terminates cleanly and process stays alive)
    const shortLimiter = createLimiter({ timeoutMs: 30 });
    await assert.rejects(
      () => shortLimiter.runWorkerJob({
        html: core.html,
        source: core.source,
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

    console.log(JSON.stringify({
      A3_model_match: true,
      A4_validation: true,
      A5_rate_limit_and_timeout: true,
      A6_core_refresh_fallback: true,
      A7_jsonrpc_http: true,
      A8_no_pm_data: true
    }, null, 2));
  } finally {
    srv.close();
    stopCoreRefresh();
  }
})();
