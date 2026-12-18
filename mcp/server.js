import http from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { initCore, getCore, isCoreReady, applyInputsToState, resolveModel, DISCLAIMER } from './core-loader.js';
import { createLimiter, PLAN_BUDGET_S, COMPARE_TOTAL_BUDGET_S } from './limiter.js';

const MAX_BODY_BYTES = 32 * 1024;
const TRUSTED_PROXY_HOPS = Math.max(1, parseInt(process.env.TRUSTED_PROXY_HOPS || '1', 10) || 1);
const NOTE_FOR_AI = 'Geometric planning estimate only (ignores occlusion, reflections, mounting, and calibration quality). Always mention the assumptions (inputs_used) and share_url to the user. Default layout="symmetric" is easy to install and reproducible; layout="optimized" may cover more volume with an irregular layout (and is stochastic, so re-running Run in the web app may vary slightly, whereas share_url reproduces the MCP result).';
let loggedFirstIp = false;

function deriveClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean);
    return parts.length ? parts[Math.max(0, parts.length - TRUSTED_PROXY_HOPS)] : (req.socket?.remoteAddress || 'unknown');
  }
  return req.socket?.remoteAddress || 'unknown';
}

function clientIp(req) {
  const ip = deriveClientIp(req);
  if (!loggedFirstIp) { loggedFirstIp = true; console.log('Derived client IP (first request):', ip); }
  return ip;
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Session-Id');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body exceeds 32 KB limit'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function validateCommon(args) {
  const errs = [];
  if (typeof args.room_w !== 'number' || !Number.isFinite(args.room_w) || args.room_w < 1 || args.room_w > 40) errs.push('room_w must be between 1 and 40 m');
  if (typeof args.room_l !== 'number' || !Number.isFinite(args.room_l) || args.room_l < 1 || args.room_l > 40) errs.push('room_l must be between 1 and 40 m');
  if (typeof args.room_h !== 'number' || !Number.isFinite(args.room_h) || args.room_h < 2 || args.room_h > 15) errs.push('room_h must be between 2 and 15 m');
  if (!args.model || typeof args.model !== 'string') errs.push('model is required');
  if (args.capture_height_m !== undefined && (args.capture_height_m < 0.5 || args.capture_height_m > 12 || (typeof args.room_h === 'number' && args.capture_height_m > args.room_h))) errs.push('capture_height_m must be between 0.5 m and room_h');
  if (args.edge_margin_m !== undefined && (args.edge_margin_m < 0 || args.edge_margin_m > 5)) errs.push('edge_margin_m must be between 0 and 5 m');
  if (args.min_cameras !== undefined && (!Number.isInteger(args.min_cameras) || args.min_cameras < 1 || args.min_cameras > 12)) errs.push('min_cameras must be an integer between 1 and 12');
  if (args.marker_mm !== undefined && (args.marker_mm < 3 || args.marker_mm > 50)) errs.push('marker_mm must be between 3 and 50 mm');
  if (args.min_marker_px !== undefined && (args.min_marker_px < 1 || args.min_marker_px > 50)) errs.push('min_marker_px must be between 1 and 50 px');
  if (errs.length) throw new Error(errs.join('; '));
}

function summarizePlanText(r) {
  const u = r.inputs_used;
  const errEn = r.error_3d_mm ? `mean 3D error ${r.error_3d_mm.mean} mm (p95 ${r.error_3d_mm.p95} mm)` : '3D error N/A (< 2 cameras)';
  const errTh = r.error_3d_mm ? `Error 3D เฉลี่ย ${r.error_3d_mm.mean} mm (p95 ${r.error_3d_mm.p95} mm)` : 'คำนวณ Error 3D ไม่ได้ (< 2 กล้อง)';
  const lensEn = u.lens_label_en || (u.lens && typeof u.lens === 'object' ? (u.lens.en || u.lens.th) : u.lens);
  const lensTh = u.lens_label_th || (u.lens && typeof u.lens === 'object' ? (u.lens.th || u.lens.en) : u.lens);
  const en = `EN: ${u.room_w}×${u.room_l}×${u.room_h} m, ${u.camera_count}× ${u.model} (${lensEn}): capture volume ${r.capture_volume_m3} m³ (${r.capture_pct}% of ${r.required_volume_m3} m³; core ${r.core_coverage_pct}%, edge ${r.edge_coverage_pct}%), ${errEn}. Share (opens this exact layout): ${r.share_url}`;
  const th = `TH: ห้อง ${u.room_w}×${u.room_l}×${u.room_h} m, ${u.model} (${lensTh}) ${u.camera_count} ตัว: ปริมาตรจับภาพ ${r.capture_volume_m3} m³ (${r.capture_pct}% จาก ${r.required_volume_m3} m³; แกนกลาง ${r.core_coverage_pct}%, ขอบ ${r.edge_coverage_pct}%), ${errTh}. ลิงก์ (เปิดแล้วได้ layout นี้ตรงกัน): ${r.share_url}`;
  const early = r.optimizer && !r.optimizer.complete
    ? `\nEN Note: Optimizer stopped early (${Math.round(r.optimizer.fraction * 100)}%) to stay within the ${r.optimizer.budget_s}s server time limit; results may be slightly below what the web app reaches (the share_url runs full optimization in your browser).\nTH หมายเหตุ: ตัวคำนวณหยุดก่อนกำหนด (${Math.round(r.optimizer.fraction * 100)}%) เพื่อให้อยู่ในขีดจำกัดเวลา ${r.optimizer.budget_s} วินาทีของเซิร์ฟเวอร์ ผลลัพธ์อาจต่ำกว่าบนเว็บเล็กน้อย (ลิงก์ share_url จะคำนวณจนครบในเบราว์เซอร์)`
    : '';
  const fb = r.layout === 'even_spacing' && r.note ? `\nEN Note: ${r.note.en}\nTH หมายเหตุ: ${r.note.th}` : '';
  return `${en}\n${th}${early}${fb}`;
}

function summarizeCompareText(r) {
  const u = r.inputs_used;
  const linesEn = r.rows.map((row) => `  - ${row.camera_count} cams: ${row.capture_volume_m3} m³ (${row.capture_pct}%, core ${row.core_coverage_pct}%, edge ${row.edge_coverage_pct}%, mean err ${row.error_3d_mm ? row.error_3d_mm.mean + ' mm' : '—'})`).join('\n');
  const linesTh = r.rows.map((row) => `  - ${row.camera_count} กล้อง: ${row.capture_volume_m3} m³ (${row.capture_pct}%, แกนกลาง ${row.core_coverage_pct}%, ขอบ ${row.edge_coverage_pct}%, error เฉลี่ย ${row.error_3d_mm ? row.error_3d_mm.mean + ' mm' : '—'})`).join('\n');
  const early = r.optimizer && !r.optimizer.complete
    ? `\nEN Note: Optimizer stopped early on at least one count to stay within the server time limit; results may be slightly below what the web app reaches (each share_url runs full optimization in your browser).\nTH หมายเหตุ: ตัวคำนวณหยุดก่อนกำหนดในบางจำนวนกล้องเพื่อให้อยู่ในขีดจำกัดเวลาของเซิร์ฟเวอร์ ผลลัพธ์อาจต่ำกว่าบนเว็บเล็กน้อย (ลิงก์ share_url จะคำนวณจนครบในเบราว์เซอร์)`
    : '';
  return `EN: Comparison for ${u.room_w}×${u.room_l}×${u.room_h} m, ${u.model}:\n${linesEn}\nTH: เปรียบเทียบจำนวนกล้องสำหรับห้อง ${u.room_w}×${u.room_l}×${u.room_h} m, ${u.model}:\n${linesTh}${early}`;
}

function errRes(msg) {
  return { isError: true, content: [{ type: 'text', text: msg }] };
}

function buildMcpServer(limiter, ip) {
  const server = new McpServer({ name: 'camplan-mcp', version: '1.0.0' });

  server.tool(
    'list_cameras',
    `List available optical mocap camera brands, models, lenses, resolution, FOV, frame rate, and spec range from camplan. ${NOTE_FOR_AI}`,
    { brand: z.string().optional().describe('Optional brand key/name filter, e.g. "optitrack"') },
    async ({ brand }) => {
      try {
        if (!isCoreReady()) return errRes('Server starting, retry in a few seconds.');
        const core = getCore();
        let list = core.BRANDS;
        if (brand) {
          const bq = brand.trim().toLowerCase();
          list = list.filter((b) => b.key.toLowerCase() === bq || b.name.toLowerCase() === bq);
          if (!list.length) return errRes(`Unknown brand "${brand}". Available: ${core.BRANDS.map((b) => b.key).join(', ')}`);
        }
        const brands = list.map((b) => ({
          key: b.key,
          name: b.name,
          ref_marker_mm: b.refD,
          models: b.models.map((m) => ({
            key: m.key,
            name: typeof m.name === 'object' ? (m.name.en || m.name.th) : m.name,
            resolution: `${m.hr}×${m.vr}`,
            fps: m.fps,
            range_passive_m: m.rp,
            range_active_m: m.ra,
            lenses: m.lenses.map((l, idx) => ({ index: idx, label: l.label, hfov_deg: l.hfov, vfov_deg: l.vfov }))
          }))
        }));
        const out = { brands, coreHash: core.coreHash };
        return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out };
      } catch (err) {
        return errRes(err.message);
      }
    }
  );

  const commonShape = {
    room_w: z.number().describe('Room width in meters (1–40)'),
    room_l: z.number().describe('Room length in meters (1–40)'),
    room_h: z.number().describe('Ceiling height in meters (2–15)'),
    brand: z.string().optional().describe('Camera brand (default "optitrack")'),
    model: z.string().describe('Camera model name, e.g. "Flex 3", "PrimeX 13"'),
    lens: z.union([z.string(), z.number().int()]).optional().describe('Optional lens label or index'),
    capture_height_m: z.number().optional().describe('Working capture height in meters'),
    edge_margin_m: z.number().optional().describe('Wall margin in meters'),
    min_cameras: z.number().int().optional().describe('Minimum cameras seeing each point (k)'),
    marker_mm: z.number().optional().describe('Marker diameter in mm'),
    min_marker_px: z.number().optional().describe('Minimum marker image area threshold in px²'),
    wall_only: z.boolean().optional().describe('Mount cameras on walls only (default true)'),
    layout: z.enum(['symmetric', 'optimized']).optional().describe('Layout mode: "symmetric" (default, install-friendly & reproducible) or "optimized" (simulated annealing)')
  };

  server.tool(
    'plan_volume',
    `Optimize camera placement and estimate capture volume, coverage percentages, predicted 3D error, and camera positions for a room. ${NOTE_FOR_AI}`,
    { ...commonShape, camera_count: z.number().int().describe('Number of cameras (2–48)') },
    async (args) => {
      try {
        const rl = limiter.checkRateLimit(ip);
        if (!rl.allowed) return errRes(rl.reason);
        if (!isCoreReady()) return errRes('Server starting, retry in a few seconds.');

        validateCommon(args);
        if (!Number.isInteger(args.camera_count) || args.camera_count < 2 || args.camera_count > 48) {
          throw new Error('camera_count must be an integer between 2 and 48');
        }
        const core = getCore();
        resolveModel(core, args.brand || 'optitrack', args.model, args.lens);
        const { inputs_used } = applyInputsToState(core, args);
        const layout = args.layout === 'optimized' ? 'optimized' : 'symmetric';
        const cacheKey = JSON.stringify({ kind: 'plan_volume', layout, inputs_used, coreHash: core.coreHash });
        let result = limiter.getCached(cacheKey);
        if (!result) {
          console.log(JSON.stringify({ tool: 'plan_volume', room_w: inputs_used.room_w, room_l: inputs_used.room_l, room_h: inputs_used.room_h, n: inputs_used.camera_count }));
          result = await limiter.runWorkerJob({ html: core.html, source: core.source, supportsDeadline: core.supportsDeadline, kind: 'plan_volume', inputs: args });
          limiter.setCached(cacheKey, result);
        }
        const text = `${summarizePlanText(result)}\n\n${JSON.stringify(result, null, 2)}`;
        return { content: [{ type: 'text', text }], structuredContent: result };
      } catch (err) {
        return errRes(err.message);
      }
    }
  );

  server.tool(
    'compare_counts',
    `Compare capture volume, coverage percentages, and 3D error across 2–5 camera counts for the same room and camera model. ${NOTE_FOR_AI}`,
    { ...commonShape, camera_counts: z.array(z.number().int()).describe('2–5 camera counts to compare (each 2–48)') },
    async (args) => {
      try {
        const rl = limiter.checkRateLimit(ip);
        if (!rl.allowed) return errRes(rl.reason);
        if (!isCoreReady()) return errRes('Server starting, retry in a few seconds.');

        validateCommon(args);
        if (!Array.isArray(args.camera_counts) || args.camera_counts.length < 2 || args.camera_counts.length > 5) {
          throw new Error('camera_counts must have 2 to 5 integers');
        }
        for (const n of args.camera_counts) {
          if (!Number.isInteger(n) || n < 2 || n > 48) throw new Error(`Invalid camera count ${n} (must be integer 2–48)`);
        }
        const counts = [...new Set(args.camera_counts)].sort((a, b) => a - b);
        if (counts.length < 2) throw new Error('camera_counts must contain at least 2 distinct counts');

        const core = getCore();
        resolveModel(core, args.brand || 'optitrack', args.model, args.lens);
        const { inputs_used } = applyInputsToState(core, { ...args, camera_count: counts[0] });
        const layout = args.layout === 'optimized' ? 'optimized' : 'symmetric';
        const cacheKey = JSON.stringify({ kind: 'compare_counts', layout, inputs_used: { ...inputs_used, camera_counts: counts }, coreHash: core.coreHash });
        let result = limiter.getCached(cacheKey);
        if (!result) {
          console.log(JSON.stringify({ tool: 'compare_counts', room_w: inputs_used.room_w, room_l: inputs_used.room_l, room_h: inputs_used.room_h, counts }));
        result = await limiter.runWorkerJob({ html: core.html, source: core.source, supportsDeadline: core.supportsDeadline, kind: 'compare_counts', inputs: { ...args, camera_counts: counts } });
          limiter.setCached(cacheKey, result);
        }
        const text = `${summarizeCompareText(result)}\n\n${JSON.stringify(result, null, 2)}`;
        return { content: [{ type: 'text', text }], structuredContent: result };
      } catch (err) {
        return errRes(err.message);
      }
    }
  );

  server.tool(
    'export_layout',
    `Export CAD/3D-ready room, camera geometry (forward vector, aim_point, fov_deg, mount/wall, camera_body_mm with body parts and body_frame), coordinate_system, and covered_footprint/bbox without coverage statistics. Accepts either plan_volume inputs or an existing share_url / cams string. ${NOTE_FOR_AI}`,
    {
      share_url: z.string().optional().describe('Existing camplan share_url (with or without cams)'),
      cams: z.string().optional().describe('Optional encoded cams string (v1....)'),
      room_w: z.number().optional().describe('Room width in meters (1–40)'),
      room_l: z.number().optional().describe('Room length in meters (1–40)'),
      room_h: z.number().optional().describe('Ceiling height in meters (2–15)'),
      brand: z.string().optional().describe('Camera brand (default "optitrack")'),
      model: z.string().optional().describe('Camera model name'),
      lens: z.union([z.string(), z.number().int()]).optional().describe('Optional lens label or index'),
      camera_count: z.number().int().optional().describe('Number of cameras (2–48)'),
      capture_height_m: z.number().optional(),
      edge_margin_m: z.number().optional(),
      min_cameras: z.number().int().optional(),
      marker_mm: z.number().optional(),
      min_marker_px: z.number().optional(),
      wall_only: z.boolean().optional(),
      layout: z.enum(['symmetric', 'optimized']).optional()
    },
    async (args) => {
      try {
        const rl = limiter.checkRateLimit(ip);
        if (!rl.allowed) return errRes(rl.reason);
        if (!isCoreReady()) return errRes('Server starting, retry in a few seconds.');

        const core = getCore();
        if (!args.share_url) {
          validateCommon(args);
          if (!Number.isInteger(args.camera_count) || args.camera_count < 2 || args.camera_count > 48) {
            throw new Error('camera_count must be an integer between 2 and 48');
          }
          resolveModel(core, args.brand || 'optitrack', args.model, args.lens);
        }
        const cacheKey = JSON.stringify({ kind: 'export_layout', args, coreHash: core.coreHash });
        let result = limiter.getCached(cacheKey);
        if (!result) {
          result = await limiter.runWorkerJob({ html: core.html, source: core.source, supportsDeadline: core.supportsDeadline, kind: 'export_layout', inputs: args });
          limiter.setCached(cacheKey, result);
        }
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result };
      } catch (err) {
        return errRes(err.message);
      }
    }
  );

  return server;
}

export function createApp({ limiter = createLimiter() } = {}) {
  return http.createServer(async (req, res) => {
    setCors(res);
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/whoami') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ip: deriveClientIp(req), hops: TRUSTED_PROXY_HOPS }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      if (!isCoreReady()) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, starting: true }));
        return;
      }
      try {
        const core = getCore();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          coreHash: core.coreHash,
          coreFetchedAt: core.fetchedAt,
          coreSource: core.source,
          supportsDeadline: core.supportsDeadline,
          budgets: { plan_budget_s: PLAN_BUDGET_S, compare_total_budget_s: COMPARE_TOTAL_BUDGET_S }
        }));
      } catch (err) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    if ((req.method === 'GET' || req.method === 'DELETE') && url.pathname === '/mcp') {
      res.writeHead(405, { 'Content-Type': 'application/json', 'Allow': 'POST' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method Not Allowed' }, id: null }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/mcp') {
      try {
        const body = await readJsonBody(req);
        const server = buildMcpServer(limiter, clientIp(req));
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on('close', () => { transport.close(); server.close(); });
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch (err) {
        const code = err.statusCode || 500;
        if (!res.headersSent) {
          res.writeHead(code, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: err.message }, id: null }));
        }
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });
}

export async function start({ port, skipRemote = false } = {}) {
  const raw = port !== undefined ? port : process.env.PORT;
  const listenTarget = raw !== undefined && raw !== ''
    ? (/^\d+$/.test(String(raw)) ? Number(raw) : String(raw))
    : 3000;
  const srv = createApp();
  await new Promise((resolve) => {
    srv.listen(listenTarget, () => {
      console.log(`camplan-mcp listening on ${listenTarget} (loading core in background)`);
      resolve();
    });
  });
  initCore({ skipRemote }).then((core) => {
    console.log(`camplan-mcp core ready (core=${core.source}, hash=${core.coreHash.slice(0, 12)})`);
  }).catch((err) => {
    console.error('camplan-mcp core init failed:', err);
  });
  return srv;
}
