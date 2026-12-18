import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initCore, stopCoreRefresh } from '../core-loader.js';
import { createApp } from '../server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_INDEX = path.resolve(__dirname, '../../index.html');
const CHROME_BIN = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const CASES = [
  { name: '(a) 5x5x3 Flex 3 x6', args: { room_w: 5, room_l: 5, room_h: 3, model: 'Flex 3', camera_count: 6 } },
  { name: '(b) 10x5x3 PrimeX 13 x12', args: { room_w: 10, room_l: 5, room_h: 3, model: 'PrimeX 13', camera_count: 12 } },
  { name: '(c) 8x6x3.5 PrimeX 22 x10 mk 9.5mm', args: { room_w: 8, room_l: 6, room_h: 3.5, model: 'PrimeX 22', camera_count: 10, marker_mm: 9.5 } }
];

async function callPlan(url, args, id) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'plan_volume', arguments: args } })
  });
  const txt = await res.text();
  const json = res.headers.get('content-type')?.includes('text/event-stream')
    ? JSON.parse(txt.split('\n').find((l) => l.startsWith('data: ')).slice(6))
    : JSON.parse(txt);
  if (json.result?.isError) throw new Error(json.result.content[0].text);
  return json.result.structuredContent;
}

async function openInChrome(url, port = 9227) {
  const cp = spawn(CHROME_BIN, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=/tmp/chrome-parity-' + port,
    `--remote-debugging-port=${port}`,
    url
  ], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 25; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/list`);
        if (r.ok) {
          const pages = await r.json();
          if (pages.length) return { cp, wsUrl: pages[0].webSocketDebuggerUrl };
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('Chrome CDP did not start');
  } catch (e) {
    cp.kill('SIGKILL');
    throw e;
  }
}

async function evalChrome(wsUrl, expr) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result);
    }
  };
  await new Promise((r) => { ws.onopen = r; });
  const call = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await call('Runtime.enable');
  const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  ws.close();
  return r.result.value;
}

(async () => {
  await initCore({ skipRemote: true, startTimer: false });
  const srv = createApp();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const mcpUrl = `http://127.0.0.1:${srv.address().port}/mcp`;

  try {
    const report = [];
    for (let i = 0; i < CASES.length; i++) {
      const c = CASES[i];
      const mcp = await callPlan(mcpUrl, c.args, i + 1);
      const query = new URL(mcp.share_url).search;
      const fileUrl = `file://${REPO_INDEX}${query}`;
      const { cp, wsUrl } = await openInChrome(fileUrl, 9227 + i);
      let web;
      try {
        web = await evalChrome(wsUrl, `(async () => {
          for (let k = 0; k < 120; k++) {
            if (typeof sim !== 'undefined' && sim && !sim.pending && typeof curM !== 'undefined' && curM) break;
            await new Promise(r => setTimeout(r, 100));
          }
          return {
            volK: +f1(currentRes().volK),
            fracK: +f1(curM.fracK),
            core: +f1(curM.core),
            edge: +f1(curM.edge),
            fromLink: !!sim.fromLink,
            view: S.view,
            W: sim.P.W, L: sim.P.L, H: sim.P.H, N: sim.P.N
          };
        })()`);
      } finally {
        cp.kill('SIGKILL');
      }

      assert.ok(Math.abs(mcp.capture_volume_m3 - web.volK) <= 0.1 + 1e-9, `${c.name} volK mismatch: ${mcp.capture_volume_m3} vs ${web.volK}`);
      assert.ok(Math.abs(mcp.capture_pct - web.fracK) <= 0.1 + 1e-9, `${c.name} fracK mismatch: ${mcp.capture_pct} vs ${web.fracK}`);
      assert.ok(Math.abs(mcp.core_coverage_pct - web.core) <= 0.1 + 1e-9, `${c.name} core mismatch: ${mcp.core_coverage_pct} vs ${web.core}`);
      assert.ok(Math.abs(mcp.edge_coverage_pct - web.edge) <= 0.1 + 1e-9, `${c.name} edge mismatch: ${mcp.edge_coverage_pct} vs ${web.edge}`);

      report.push({
        case: c.name,
        mcp: { vol: mcp.capture_volume_m3, pct: mcp.capture_pct, core: mcp.core_coverage_pct, edge: mcp.edge_coverage_pct },
        web: { vol: web.volK, pct: web.fracK, core: web.core, edge: web.edge }
      });
    }
    console.log(JSON.stringify(report, null, 2));
  } finally {
    srv.close();
    stopCoreRefresh();
  }
})();
