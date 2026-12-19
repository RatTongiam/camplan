#!/usr/bin/env node
// CLI builder: creates a client-ready motion analysis lab in Sweet Home 3D from camplan MCP export_layout.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlan, camplanExportArgs } from './layout.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CAMPLAN_MCP = 'https://mcp.primamotion.tech/mcp';
const SH3D_MCP = process.env.SH3D_MCP_URL || 'http://127.0.0.1:9877/mcp';

function parseArgs(argv) {
  const out = { layout: 'symmetric', theme: 'prima-lab', forcePlates: 0, curtains: null, overlays: false, out: null, dryRun: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--room') out.room = argv[++i];
    else if (a === '--model') out.model = argv[++i];
    else if (a === '--count') out.count = Number(argv[++i]);
    else if (a === '--layout') out.layout = argv[++i];
    else if (a === '--theme') out.theme = argv[++i];
    else if (a === '--force-plates') out.forcePlates = Number(argv[++i]);
    else if (a === '--curtains') out.curtains = argv[++i];
    else if (a === '--overlays') out.overlays = true;
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--dry-run') out.dryRun = argv[++i];
  }
  return out;
}

function expandHome(p) {
  return p && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p;
}

function parseRoom(str) {
  const m = String(str || '').match(/^([0-9.]+)x([0-9.]+)x([0-9.]+)$/i);
  if (!m) throw new Error(`Invalid --room "${str}" (expected WxLxH in metres, e.g. 8x6x3.5)`);
  return { w: Number(m[1]), l: Number(m[2]), h: Number(m[3]) };
}

function parseSseOrJson(text, contentType) {
  if (contentType && contentType.includes('text/event-stream')) {
    const line = text.split('\n').find((l) => l.startsWith('data: '));
    if (!line) throw new Error('No data line in SSE response');
    return JSON.parse(line.slice(6));
  }
  return JSON.parse(text);
}

async function fetchCamplanExport(args) {
  const res = await fetch(CAMPLAN_MCP, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'export_layout', arguments: args } })
  });
  if (!res.ok) throw new Error(`camplan MCP HTTP ${res.status}`);
  const json = parseSseOrJson(await res.text(), res.headers.get('content-type'));
  if (json.error) throw new Error(`camplan MCP error: ${json.error.message}`);
  if (json.result?.isError) throw new Error(`camplan MCP tool error: ${json.result.content?.[0]?.text}`);
  return json.result.structuredContent || JSON.parse(json.result.content[0].text);
}

export async function sh3dInit() {
  const res = await fetch(SH3D_MCP, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'camplan-sh3d-room', version: '1.0' } }
    })
  });
  if (!res.ok) throw new Error(`SH3D MCP initialize HTTP ${res.status}`);
  return res.headers.get('mcp-session-id') || '';
}

export async function sh3dCall(sessionId, name, args, id = 2) {
  const res = await fetch(SH3D_MCP, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
  });
  const text = await res.text();
  if (!res.ok) {
    if (text.includes('Unknown session')) return { unknownSession: true };
    throw new Error(`SH3D MCP HTTP ${res.status}: ${text}`);
  }
  const json = parseSseOrJson(text, res.headers.get('content-type'));
  if (json.error?.message?.includes('Unknown session') || JSON.stringify(json.result || '').includes('Unknown session')) {
    return { unknownSession: true };
  }
  if (json.error) throw new Error(`SH3D MCP error: ${json.error.message}`);
  const sc = json.result?.structuredContent || (json.result?.content?.[0]?.text ? JSON.parse(json.result.content[0].text) : null);
  return { result: json.result, data: sc };
}

function stripInternalAndResolve(cmd, idMap) {
  const resolveVal = (v) => {
    if (typeof v === 'string' && v.startsWith('$')) {
      const key = v.slice(1);
      if (!idMap.has(key)) throw new Error(`Unresolved placeholder ID: ${v}`);
      return idMap.get(key);
    }
    if (Array.isArray(v)) return v.map(resolveVal);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) out[k] = resolveVal(val);
      return out;
    }
    return v;
  };
  const clean = { action: cmd.action, params: resolveVal(cmd.params || {}) };
  return clean;
}

function recordBatchFailures(label, data, failures) {
  if (!data || !Array.isArray(data.results)) return;
  if (data.failed > 0) {
    for (const item of data.results) {
      if (item.status !== 'ok' && item.status !== 'success') {
        const msg = `${label}[${item.index}] ${item.action}: ${item.error || JSON.stringify(item)}`;
        console.error('[fail]', msg);
        failures.push(msg);
      }
    }
  }
}

export async function runBuilder(opts) {
  const room = parseRoom(opts.room);
  if (!opts.model) throw new Error('--model is required');
  if (!Number.isInteger(opts.count) || opts.count < 2) throw new Error('--count must be an integer >= 2');

  const themePath = path.isAbsolute(opts.theme) ? opts.theme : path.join(__dirname, 'themes', `${opts.theme}.json`);
  const theme = JSON.parse(fs.readFileSync(themePath, 'utf8'));
  const { args } = camplanExportArgs(room, opts.model, opts.count, opts.layout, theme);
  const exportData = opts.exportData || await fetchCamplanExport(args);
  const plan = buildPlan({ room, exportData, theme, options: opts });

  const defaultOut = path.join(os.homedir(), 'Documents', 'Prima Rooms', `Lab ${room.w}x${room.l}x${room.h} ${opts.model} x${opts.count}.sh3d`);
  const outPath = expandHome(opts.out) || defaultOut;

  for (const w of plan.warnings) console.warn('[warn]', w);

  if (opts.dryRun) {
    const dryPath = expandHome(opts.dryRun);
    fs.mkdirSync(path.dirname(path.resolve(dryPath)), { recursive: true });
    fs.writeFileSync(dryPath, JSON.stringify({ room, mountMode: plan.mountMode, warnings: plan.warnings, share_url: exportData.share_url, batches: plan.batches }, null, 2) + '\n');
    console.log(`dry-run wrote ${plan.batches.length} batches to ${dryPath}`);
    return plan;
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let sessionId = opts.sessionId || await sh3dInit();
  let reqId = 2;
  const idMap = new Map();
  const hideIds = [];
  const failures = [];

  const sendBatch = async (label, cmds) => {
    let r = await sh3dCall(sessionId, 'batch_commands', { commands: cmds }, reqId++);
    if (r.unknownSession) {
      sessionId = await sh3dInit();
      r = await sh3dCall(sessionId, 'batch_commands', { commands: cmds }, reqId++);
      if (r.unknownSession) throw new Error('SH3D MCP returned Unknown session after re-initialize');
    }
    recordBatchFailures(label, r.data, failures);
    return r.data;
  };

  for (let bi = 0; bi < plan.batches.length; bi++) {
    const b = plan.batches[bi];
    const cleanCmds = b.commands.map((cmd) => stripInternalAndResolve(cmd, idMap));
    const data = await sendBatch(`batch${bi + 1}`, cleanCmds);
    const results = data?.results || [];
    b.commands.forEach((cmd, idx) => {
      const id = results[idx]?.data?.id;
      if (cmd._storeId && id) idMap.set(cmd._storeId, id);
      if (cmd._overlayHidden && id) hideIds.push(id);
    });
  }

  if (hideIds.length) {
    const hideCmds = hideIds.map((id) => ({ action: 'modify_furniture', params: { id, visible: false } }));
    for (let i = 0; i < hideCmds.length; i += 50) {
      await sendBatch(`hide${Math.floor(i / 50) + 1}`, hideCmds.slice(i, i + 50));
    }
  }

  const saveData = await sendBatch('save_home', [{ action: 'save_home', params: { filePath: outPath } }]);
  const savedPath = saveData?.results?.[0]?.data?.filePath || saveData?.results?.[0]?.data?.path || null;
  if (savedPath) {
    console.log(`saved ${savedPath} (mode=${plan.mountMode}, stored cameras=${plan.storedCameras.map((c) => c.name).join(', ')})`);
  } else {
    console.log(`save_home completed without returned path (mode=${plan.mountMode}, stored cameras=${plan.storedCameras.map((c) => c.name).join(', ')})`);
  }

  if (failures.length > 0) {
    console.error(`Completed with ${failures.length} failed command(s):`);
    for (const f of failures) console.error(' -', f);
    plan.failures = failures;
    process.exitCode = 2;
  }
  return plan;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  runBuilder(opts).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
