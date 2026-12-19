#!/usr/bin/env node
// CLI builder: creates a client-ready motion analysis lab in Sweet Home 3D from a camplan share link.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlan } from './layout.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CAMPLAN_MCP = 'https://mcp.primamotion.tech/mcp';
const SH3D_MCP = process.env.SH3D_MCP_URL || 'http://127.0.0.1:9877/mcp';

function parseArgs(argv) {
  const out = { link: null, theme: 'prima-lab', forcePlates: 0, curtains: null, overlays: false, noLobby: false, out: null, preview: null, dryRun: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--link') out.link = argv[++i];
    else if (a === '--theme') out.theme = argv[++i];
    else if (a === '--force-plates') out.forcePlates = Number(argv[++i]);
    else if (a === '--curtains') out.curtains = argv[++i];
    else if (a === '--overlays') out.overlays = true;
    else if (a === '--no-lobby') out.noLobby = true;
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--preview') out.preview = argv[++i];
    else if (a === '--dry-run') out.dryRun = argv[++i];
  }
  return out;
}

function expandHome(p) {
  return p && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p;
}

export function hasSavedCamsParam(link) {
  if (!link) return false;
  try {
    const u = new URL(link);
    return u.searchParams.has('cams') && Boolean(u.searchParams.get('cams'));
  } catch {
    return /[?&]cams=[^&]+/.test(String(link));
  }
}

const MQ_MODES = ['static', 'cmj', 'walk', 'treadmill', 'cycle', 'golf'];
export function parseSceneFromLink(link) {
  const def = {
    on: false,
    mode: 'static',
    x: null,
    y: null,
    yaw: 0,
    pose: 'A',
    h: 1.70,
    jh: 0.35,
    equip: true,
    treadSpd: 3.0,
    cycRpm: 90,
    cycTr: 45,
    golfHand: 'R',
    golfPel: 45,
    golfXf: 45
  };
  if (!link) return def;
  let sp;
  try {
    sp = new URL(link).searchParams;
  } catch {
    const qIdx = String(link).indexOf('?');
    sp = new URLSearchParams(qIdx >= 0 ? String(link).slice(qIdx + 1) : String(link));
  }
  const parseNum = (key, fallback) => {
    const raw = sp.get(key);
    if (raw === null || raw.trim() === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  };
  if (sp.get('mq') === '1') def.on = true;
  if (sp.get('mq') === '0') def.on = false;
  const m = sp.get('mqm');
  if (m && MQ_MODES.includes(m)) def.mode = m;
  const xRaw = sp.get('mqx');
  if (xRaw !== null && xRaw.trim() !== '' && Number.isFinite(Number(xRaw))) def.x = Number(xRaw);
  const yRaw = sp.get('mqy');
  if (yRaw !== null && yRaw.trim() !== '' && Number.isFinite(Number(yRaw))) def.y = Number(yRaw);
  def.yaw = parseNum('mqa', def.yaw);
  const p = sp.get('mqp');
  if (p === 'A' || p === 'T') def.pose = p;
  def.h = Math.min(2.0, Math.max(1.4, parseNum('mqh', def.h)));
  def.jh = parseNum('mqj', def.jh);
  if (sp.get('mqe') === '0') def.equip = false;
  if (sp.get('mqe') === '1') def.equip = true;
  def.treadSpd = parseNum('mqv', def.treadSpd);
  def.cycRpm = parseNum('mqr', def.cycRpm);
  def.cycTr = parseNum('mqt', def.cycTr);
  const g = sp.get('mqg');
  if (g === 'L' || g === 'R') def.golfHand = g;
  def.golfPel = parseNum('mqgp', def.golfPel);
  def.golfXf = parseNum('mqgx', def.golfXf);
  return def;
}

export function modelLabelFromLink(link, exportData) {
  try {
    const u = new URL(link || exportData?.share_url || '');
    const m = u.searchParams.get('md') || u.searchParams.get('model') || u.searchParams.get('m') || u.searchParams.get('cam');
    if (m) return m.replace(/[^\w .-]+/g, '').trim() || 'camera';
  } catch { /* ignore */ }
  return 'camera';
}

function parseSseOrJson(text, contentType) {
  if (contentType && contentType.includes('text/event-stream')) {
    const line = text.split('\n').find((l) => l.startsWith('data: '));
    if (!line) throw new Error('No data line in SSE response');
    return JSON.parse(line.slice(6));
  }
  return JSON.parse(text);
}

async function fetchCamplanExport(shareUrl, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    const res = await fetch(CAMPLAN_MCP, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'export_layout', arguments: { share_url: shareUrl } } })
    });
    if (!res.ok) throw new Error(`camplan MCP HTTP ${res.status}`);
    const json = parseSseOrJson(await res.text(), res.headers.get('content-type'));
    if (json.error) throw new Error(`camplan MCP error: ${json.error.message}`);
    if (json.result?.isError) {
      const msg = json.result.content?.[0]?.text || 'tool error';
      if (/server starting/i.test(msg) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 2500));
        continue;
      }
      throw new Error(`camplan MCP tool error: ${msg}`);
    }
    return json.result.structuredContent || JSON.parse(json.result.content[0].text);
  }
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

export async function sh3dCall(sessionId, name, args, id = 2, timeoutMs = 120000) {
  const res = await fetch(SH3D_MCP, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
    ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {})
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
  return { action: cmd.action, params: resolveVal(cmd.params || {}) };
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
  if (!opts.link) throw new Error('--link "<camplan share_url>" is required');
  const emit = (msg) => {
    console.log(msg);
    if (typeof opts.onLog === 'function') opts.onLog(msg);
  };
  const emitWarn = (msg) => {
    console.warn('[warn]', msg);
    if (typeof opts.onLog === 'function') opts.onLog(`[warn] ${msg}`);
  };
  const timings = {};

  const themePath = path.isAbsolute(opts.theme || 'prima-lab') ? opts.theme : path.join(__dirname, 'themes', `${opts.theme || 'prima-lab'}.json`);
  const theme = JSON.parse(fs.readFileSync(themePath, 'utf8'));

  if (!hasSavedCamsParam(opts.link)) {
    emitWarn('link has no saved camera layout — camplan computed one; open the link in camplan, adjust, copy the share link again');
  }

  const scene = opts.scene || parseSceneFromLink(opts.link);
  const tExp0 = Date.now();
  emit('Calling camplan export_layout...');
  const exportData = opts.exportData || await fetchCamplanExport(opts.link);
  timings.exportMs = Date.now() - tExp0;
  emit(`export_layout done (${timings.exportMs} ms): ${exportData.room.w}x${exportData.room.l}x${exportData.room.h} m, ${exportData.cameras.length} cameras`);

  const plan = buildPlan({ exportData, theme, scene, options: opts });
  const room = exportData.room;
  const modelLabel = modelLabelFromLink(opts.link, exportData);
  const defaultOut = path.join(os.homedir(), 'Documents', 'Prima Rooms', `Lab ${room.w}x${room.l}x${room.h} ${modelLabel} x${exportData.cameras.length}.sh3d`);
  const outPath = expandHome(opts.out) || defaultOut;

  for (const line of plan.mountSummary) emit(line);
  for (const w of plan.warnings) emitWarn(w);

  if (opts.dryRun) {
    const dryPath = expandHome(opts.dryRun);
    fs.mkdirSync(path.dirname(path.resolve(dryPath)), { recursive: true });
    fs.writeFileSync(dryPath, JSON.stringify({ room, mountMode: plan.mountMode, mountSummary: plan.mountSummary, warnings: plan.warnings, share_url: exportData.share_url, batches: plan.batches }, null, 2) + '\n');
    emit(`dry-run wrote ${plan.batches.length} batches to ${dryPath}`);
    return plan;
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let sessionId = opts.sessionId || await sh3dInit();
  let reqId = 2;
  const idMap = new Map();
  const hideIds = [];
  const lightIds = [];
  const failures = [];

  const callTool = async (name, args, timeoutMs = 120000) => {
    let r = await sh3dCall(sessionId, name, args, reqId++, timeoutMs);
    if (r.unknownSession) {
      sessionId = await sh3dInit();
      r = await sh3dCall(sessionId, name, args, reqId++, timeoutMs);
      if (r.unknownSession) throw new Error('SH3D MCP returned Unknown session after re-initialize');
    }
    return r;
  };

  if (opts.loadBlank) {
    const blankPath = typeof opts.loadBlank === 'string' ? opts.loadBlank : path.join(__dirname, 'blank.sh3d');
    emit(`Loading blank template: ${blankPath}`);
    await callTool('load_home', { filePath: blankPath });
    const st = (await callTool('get_state', {})).data;
    if ((st?.walls || []).length > 0 || (st?.furniture || []).length > 0) {
      throw new Error(`blank.sh3d is not empty (walls=${st?.walls?.length || 0}, furniture=${st?.furniture?.length || 0})`);
    }
  }

  const sendBatch = async (label, cmds) => {
    const r = await callTool('batch_commands', { commands: cmds });
    recordBatchFailures(label, r.data, failures);
    return r.data;
  };

  const tBuild0 = Date.now();
  for (let bi = 0; bi < plan.batches.length; bi++) {
    const b = plan.batches[bi];
    emit(`Batch ${bi + 1}/${plan.batches.length} (${b.commands.length} commands)`);
    const cleanCmds = b.commands.map((cmd) => stripInternalAndResolve(cmd, idMap));
    const data = await sendBatch(`batch${bi + 1}`, cleanCmds);
    const results = data?.results || [];
    b.commands.forEach((cmd, idx) => {
      const id = results[idx]?.data?.id;
      if (cmd._storeId && id) idMap.set(cmd._storeId, id);
      if (cmd._overlayHidden && id) hideIds.push(id);
      if (cmd._light && id) lightIds.push(id);
    });
  }

  if (hideIds.length) {
    const hideCmds = hideIds.map((id) => ({ action: 'modify_furniture', params: { id, visible: false } }));
    for (let i = 0; i < hideCmds.length; i += 50) {
      await sendBatch(`hide${Math.floor(i / 50) + 1}`, hideCmds.slice(i, i + 50));
    }
  }
  timings.buildMs = Date.now() - tBuild0;

  const saveData = await sendBatch('save_home', [{ action: 'save_home', params: { filePath: outPath } }]);
  const savedPath = saveData?.results?.[0]?.data?.filePath || saveData?.results?.[0]?.data?.path || outPath;
  const linkTxtPath = savedPath.replace(/\.sh3d$/i, '') + '.link.txt';
  fs.writeFileSync(linkTxtPath, String(opts.link).trim() + '\n');
  emit(`saved ${savedPath} (mode=${plan.mountMode}, stored cameras=${plan.storedCameras.map((c) => c.name).join(', ')})`);
  emit(`saved link ${linkTxtPath}`);

  // Optional --preview <dir>: hide downlights, render stored cameras low 900x560 + export plan image 800, restore lights
  const previewPaths = [];
  if (opts.preview) {
    const tPrev0 = Date.now();
    const previewDir = expandHome(opts.preview);
    fs.mkdirSync(previewDir, { recursive: true });
    if (lightIds.length) {
      const cmds = lightIds.map((id) => ({ action: 'modify_furniture', params: { id, visible: false } }));
      for (let i = 0; i < cmds.length; i += 50) await sendBatch(`preview-hide-lights-${i}`, cmds.slice(i, i + 50));
    }
    try {
      for (const sc of plan.storedCameras) {
        await callTool('set_camera', { mode: 'observer', x: sc.x, y: sc.y, z: sc.z, lookAt: sc.lookAt, fov: sc.fov });
        const imgPath = path.join(previewDir, `${sc.name}.jpg`);
        await callTool('render_photo', { width: 900, height: 560, quality: 'low', format: 'jpeg', filePath: imgPath });
        previewPaths.push(imgPath);
        emit(`preview ${imgPath}`);
      }
      const planPng = path.join(previewDir, 'plan.png');
      await callTool('export_plan_image', { width: 800, filePath: planPng });
      previewPaths.push(planPng);
      emit(`preview ${planPng}`);
    } finally {
      if (lightIds.length) {
        const cmds = lightIds.map((id) => ({ action: 'modify_furniture', params: { id, visible: true } }));
        for (let i = 0; i < cmds.length; i += 50) await sendBatch(`preview-show-lights-${i}`, cmds.slice(i, i + 50));
      }
    }
    timings.previewMs = Date.now() - tPrev0;

    // Final quality Hero render (1920x1080, high quality, ALL lights ON, 20-minute timeout)
    if (opts.quality === 'final') {
      const hero = plan.storedCameras[0];
      if (hero) {
        const tFin0 = Date.now();
        emit('Starting final Hero render (1920x1080, high, all lights ON, 20 min timeout)...');
        try {
          await callTool('set_camera', { mode: 'observer', x: hero.x, y: hero.y, z: hero.z, lookAt: hero.lookAt, fov: hero.fov });
          const finalPath = path.join(previewDir, 'Hero-final.jpg');
          await callTool('render_photo', { width: 1920, height: 1080, quality: 'high', format: 'jpeg', filePath: finalPath }, 20 * 60 * 1000);
          timings.finalMs = Date.now() - tFin0;
          previewPaths.push(finalPath);
          emit(`final ${finalPath} (${Math.round(timings.finalMs / 1000)} s)`);
        } catch (err) {
          timings.finalMs = Date.now() - tFin0;
          emitWarn(`Final render failed/timed out after ${Math.round(timings.finalMs / 1000)} s: ${err.message} (keeping previews)`);
        }
      }
    }

    // Restore Hero view
    const hero = plan.storedCameras[0];
    if (hero) await callTool('set_camera', { mode: 'observer', x: hero.x, y: hero.y, z: hero.z, lookAt: hero.lookAt, fov: hero.fov });
  }

  plan.savedPath = savedPath;
  plan.linkTxtPath = linkTxtPath;
  plan.previewPaths = previewPaths;
  plan.timings = timings;
  plan.idMap = idMap;

  if (failures.length > 0) {
    emitWarn(`Completed with ${failures.length} failed command(s)`);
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
