#!/usr/bin/env node
// Prima Room Studio (F16): local web front end for tools/sh3d-room.
// Node 20+, built-in modules only. Binds 127.0.0.1:8790 by default; --lan binds 0.0.0.0 with STUDIO_PASSWORD Basic auth.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { runBuilder, sh3dInit, sh3dCall, hasSavedCamsParam, modelLabelFromLink } from '../build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_PORT = Number(process.env.STUDIO_PORT || 8790);
const OUTPUT_ROOT = path.resolve(process.env.STUDIO_OUTPUT_DIR || path.join(os.homedir(), 'Documents', 'Prima Rooms'));
const CAMPLAN_MCP = 'https://mcp.primamotion.tech/mcp';
const BLANK_SH3D = path.join(ROOT_DIR, 'blank.sh3d');
const MAX_WAITING = 5;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8',
  '.sh3d': 'application/octet-stream',
  '.zip': 'application/zip'
};

export function isValidCamplanLink(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    const isCamplanHost = host === 'camplan.primamotion.tech' || host === 'primamotion.tech' || host.endsWith('.primamotion.tech');
    if (!isCamplanHost && !u.searchParams.has('w')) return false;
    return u.searchParams.has('w') && u.searchParams.has('l') && u.searchParams.has('n');
  } catch {
    return false;
  }
}

export function formatJobFolderName(link, date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}`;
  try {
    const u = new URL(link);
    const w = u.searchParams.get('w') || '8';
    const l = u.searchParams.get('l') || '6';
    const h = u.searchParams.get('h') || '3.5';
    const n = u.searchParams.get('n') || '0';
    const model = modelLabelFromLink(link, null).replace(/[/\\:*?"<>|]/g, '').trim() || 'camera';
    return `${stamp} ${w}x${l}x${h} ${model} x${n}`;
  } catch {
    return `${stamp} room`;
  }
}

export function safeResolveInside(baseDir, relPath) {
  const decoded = decodeURIComponent(String(relPath || '')).replace(/^\/+/, '');
  if (decoded.includes('\0')) return null;
  const base = path.resolve(baseDir);
  const full = path.resolve(base, decoded);
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

export function createQueueController(maxWaiting = MAX_WAITING) {
  let running = false;
  const waiting = [];
  return {
    get running() { return running; },
    get waitingCount() { return waiting.length; },
    canEnqueue() { return !running || waiting.length < maxWaiting; },
    enqueue(task) {
      if (running && waiting.length >= maxWaiting) {
        return { ok: false, error: `Queue full (max ${maxWaiting} waiting)` };
      }
      if (!running) {
        running = true;
        Promise.resolve().then(task).finally(() => this._next());
        return { ok: true, position: 0 };
      }
      waiting.push(task);
      return { ok: true, position: waiting.length };
    },
    _next() {
      const next = waiting.shift();
      if (!next) { running = false; return; }
      Promise.resolve().then(next).finally(() => this._next());
    }
  };
}

// Pure JS uncompressed ZIP builder (no external tools required, works identically on Mac and Linux)
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(0, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(data.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBuf, data);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(data.length, 20);
    cdh.writeUInt32LE(data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    centralParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function jsonReply(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function checkBasicAuth(req, password) {
  const hdr = req.headers.authorization || '';
  if (!hdr.startsWith('Basic ')) return false;
  const decoded = Buffer.from(hdr.slice(6), 'base64').toString('utf8');
  const idx = decoded.indexOf(':');
  const pass = idx >= 0 ? decoded.slice(idx + 1) : decoded;
  const a = Buffer.from(pass, 'utf8');
  const b = Buffer.from(password, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function listHistory() {
  if (!fs.existsSync(OUTPUT_ROOT)) return [];
  const entries = fs.readdirSync(OUTPUT_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .map((d) => {
      const full = path.join(OUTPUT_ROOT, d.name);
      const files = fs.readdirSync(full).filter((f) => !f.startsWith('.'));
      const images = files.filter((f) => /\.(png|jpe?g)$/i.test(f)).sort();
      const sh3d = files.find((f) => /\.sh3d$/i.test(f)) || null;
      const linkTxt = files.find((f) => /\.link\.txt$/i.test(f)) || null;
      const warningsTxt = files.find((f) => f === 'warnings.txt') || null;
      const stat = fs.statSync(full);
      return {
        folder: d.name,
        mtime: stat.mtime.toISOString(),
        images,
        sh3d,
        linkTxt,
        warningsTxt
      };
    })
    .sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  return entries;
}

async function checkHealth() {
  const sh3d = { ok: false, detail: '' };
  const camplan = { ok: false, detail: '' };
  try {
    const sid = await sh3dInit();
    await sh3dCall(sid, 'list_levels', {}, 2, 5000);
    sh3d.ok = true;
    sh3d.detail = 'connected';
  } catch (e) {
    sh3d.detail = e.message;
  }
  try {
    const r = await fetch(CAMPLAN_MCP, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'studio-health', version: '1.0' } } }),
      signal: AbortSignal.timeout(5000)
    });
    camplan.ok = r.ok;
    camplan.detail = r.ok ? 'connected' : `HTTP ${r.status}`;
  } catch (e) {
    camplan.detail = e.message;
  }
  return { sh3d, camplan };
}

export function startServer({ lan = false, port = DEFAULT_PORT } = {}) {
  const password = process.env.STUDIO_PASSWORD || '';
  if (lan && !password) {
    throw new Error('--lan requires STUDIO_PASSWORD environment variable');
  }
  const host = lan ? '0.0.0.0' : '127.0.0.1';
  const jobs = new Map();
  const queue = createQueueController(MAX_WAITING);
  fs.mkdirSync(OUTPUT_ROOT, { recursive: true });

  const server = http.createServer(async (req, res) => {
    if (lan && !checkBasicAuth(req, password)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Prima Room Studio"' });
      res.end('Authentication required');
      return;
    }

    const u = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = u.pathname;

    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const html = fs.readFileSync(path.join(__dirname, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': html.length });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      const h = await checkHealth();
      return jsonReply(res, 200, h);
    }

    if (req.method === 'GET' && pathname === '/api/history') {
      return jsonReply(res, 200, { root: OUTPUT_ROOT, items: listHistory() });
    }

    if (req.method === 'POST' && pathname === '/api/build') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 64 * 1024) return jsonReply(res, 413, { error: 'Payload too large' });
      }
      let payload;
      try { payload = JSON.parse(body || '{}'); } catch { return jsonReply(res, 400, { error: 'Invalid JSON' }); }

      const link = String(payload.link || '').trim();
      if (!isValidCamplanLink(link)) return jsonReply(res, 400, { error: 'Invalid camplan link' });
      if (!queue.canEnqueue()) return jsonReply(res, 429, { error: `Queue full (max ${MAX_WAITING} waiting)` });

      const id = crypto.randomBytes(6).toString('hex');
      const folderName = formatJobFolderName(link);
      const jobDir = path.join(OUTPUT_ROOT, folderName);
      const job = {
        id,
        folderName,
        status: 'queued',
        logs: [],
        listeners: new Set(),
        result: null,
        error: null
      };
      jobs.set(id, job);

      const sendEvent = (event, data) => {
        const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        for (const l of job.listeners) l.write(msg);
      };
      const pushLog = (line) => {
        job.logs.push(line);
        sendEvent('log', { line });
      };

      const enq = queue.enqueue(async () => {
        job.status = 'running';
        fs.mkdirSync(jobDir, { recursive: true });
        pushLog(`Starting job ${id} -> ${folderName}`);
        try {
          const outSh3d = path.join(jobDir, 'room.sh3d');
          const plan = await runBuilder({
            link,
            theme: 'prima-lab',
            curtains: payload.curtains === 'open' ? 'open' : 'closed',
            forcePlates: Number(payload.forcePlates || 0),
            overlays: Boolean(payload.overlays),
            noLobby: payload.lobby === false,
            quality: payload.quality === 'final' ? 'final' : 'preview',
            loadBlank: fs.existsSync(BLANK_SH3D) ? BLANK_SH3D : false,
            out: outSh3d,
            preview: jobDir,
            onLog: pushLog
          });
          fs.writeFileSync(path.join(jobDir, 'warnings.txt'), (plan.warnings || []).join('\n') + (plan.warnings?.length ? '\n' : ''));
          const files = fs.readdirSync(jobDir).filter((f) => !f.startsWith('.'));
          const images = files.filter((f) => /\.(png|jpe?g)$/i.test(f)).sort();
          job.status = 'done';
          job.result = {
            folder: folderName,
            images,
            sh3d: 'room.sh3d',
            linkTxt: 'room.link.txt',
            warnings: plan.warnings || [],
            timings: plan.timings || {}
          };
          sendEvent('done', job.result);
        } catch (err) {
          job.status = 'error';
          job.error = err.message;
          pushLog(`[error] ${err.message}`);
          sendEvent('error', { message: err.message });
        } finally {
          for (const l of job.listeners) l.end();
          job.listeners.clear();
        }
      });

      if (!enq.ok) return jsonReply(res, 429, { error: enq.error });
      return jsonReply(res, 202, {
        jobId: id,
        folderName,
        position: enq.position,
        noCamsWarning: !hasSavedCamsParam(link)
      });
    }

    const sseMatch = pathname.match(/^\/api\/jobs\/([a-f0-9]+)\/events$/);
    if (req.method === 'GET' && sseMatch) {
      const job = jobs.get(sseMatch[1]);
      if (!job) return jsonReply(res, 404, { error: 'Job not found' });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });
      for (const line of job.logs) res.write(`event: log\ndata: ${JSON.stringify({ line })}\n\n`);
      if (job.status === 'done') {
        res.write(`event: done\ndata: ${JSON.stringify(job.result)}\n\n`);
        res.end();
        return;
      }
      if (job.status === 'error') {
        res.write(`event: error\ndata: ${JSON.stringify({ message: job.error })}\n\n`);
        res.end();
        return;
      }
      job.listeners.add(res);
      req.on('close', () => job.listeners.delete(res));
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/zip/')) {
      const folderRel = pathname.slice('/api/zip/'.length);
      const dir = safeResolveInside(OUTPUT_ROOT, folderRel);
      if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        return jsonReply(res, 403, { error: 'Forbidden or not found' });
      }
      const imgs = fs.readdirSync(dir).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort();
      const zipBuf = buildZipBuffer(imgs.map((name) => ({ name, data: fs.readFileSync(path.join(dir, name)) })));
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="images.zip"`,
        'Content-Length': zipBuf.length
      });
      res.end(zipBuf);
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/files/')) {
      const rel = pathname.slice('/files/'.length);
      const full = safeResolveInside(OUTPUT_ROOT, rel);
      if (!full) return jsonReply(res, 403, { error: 'Forbidden path' });
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return jsonReply(res, 404, { error: 'Not found' });
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
      return;
    }

    jsonReply(res, 404, { error: 'Not found' });
  });

  server.listen(port, host, () => {
    console.log(`Prima Room Studio listening on http://${host}:${port}${lan ? ' (LAN, Basic auth required)' : ''}`);
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const lan = process.argv.includes('--lan');
  const portIdx = process.argv.indexOf('--port');
  const port = portIdx >= 0 ? Number(process.argv[portIdx + 1]) : DEFAULT_PORT;
  startServer({ lan, port });
}
