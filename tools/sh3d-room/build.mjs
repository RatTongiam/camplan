#!/usr/bin/env node
// CLI builder: creates a client-ready motion analysis lab in Sweet Home 3D from camplan MCP export_layout.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlan, camplanExportArgs } from './layout.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CAMPLAN_MCP = 'https://mcp.primamotion.tech/mcp';
const SH3D_MCP = 'http://127.0.0.1:9877/mcp';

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

async function sh3dInit() {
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

async function sh3dBatch(sessionId, commands, id) {
  const res = await fetch(SH3D_MCP, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'batch_commands', arguments: { commands } } })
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
  return { result: json.result };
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
  let sessionId = await sh3dInit();
  let reqId = 2;
  const hideIds = [];

  for (const b of plan.batches) {
    const cleanCmds = b.commands.map(({ _overlayHidden, ...c }) => c);
    let r = await sh3dBatch(sessionId, cleanCmds, reqId++);
    if (r.unknownSession) {
      sessionId = await sh3dInit();
      r = await sh3dBatch(sessionId, cleanCmds, reqId++);
      if (r.unknownSession) throw new Error('SH3D MCP returned Unknown session after re-initialize');
    }
    const sc = r.result?.structuredContent || (r.result?.content?.[0]?.text ? JSON.parse(r.result.content[0].text) : null);
    const results = sc?.results || sc || [];
    if (Array.isArray(results)) {
      b.commands.forEach((cmd, idx) => {
        if (cmd._overlayHidden && results[idx]?.id) hideIds.push(results[idx].id);
      });
    }
  }

  if (hideIds.length) {
    const hideCmds = hideIds.map((id) => ({ action: 'modify_furniture', params: { id, visible: false } }));
    for (let i = 0; i < hideCmds.length; i += 50) {
      await sh3dBatch(sessionId, hideCmds.slice(i, i + 50), reqId++);
    }
  }

  await sh3dBatch(sessionId, [{ action: 'save_home', params: { filePath: outPath } }], reqId++);
  console.log(`saved ${outPath} (mode=${plan.mountMode}, stored cameras=${plan.storedCameras.map((c) => c.name).join(', ')})`);
  return plan;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  runBuilder(opts).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
