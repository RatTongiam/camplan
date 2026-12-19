#!/usr/bin/env node
// Headless CLI for room3d (F17c): link -> room.glb, scene.json, plan.svg, link.txt, warnings.txt (+ optional Playwright --render).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { buildScene } from './scene.mjs';
import { exportSceneGlb } from './glb.mjs';
import { buildPlanSvg } from './plan-svg.mjs';
import { parseSceneFromLink } from '../tools/sh3d-room/build.mjs';

if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => { this.result = buf; if (this.onloadend) this.onloadend(); });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`;
        if (this.onloadend) this.onloadend();
      });
    }
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CAMPLAN_MCP = 'https://mcp.primamotion.tech/mcp';

function expandHome(p) {
  return p && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p;
}

function parseArgs(argv) {
  const out = { link: null, out: null, render: false, samples: 512, res: '1920x1080', overlays: false, forcePlates: 0, noLobby: false, curtains: 'closed', timeoutMin: 15 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--link') out.link = argv[++i];
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--render') out.render = true;
    else if (a === '--samples') out.samples = Number(argv[++i]);
    else if (a === '--res') out.res = argv[++i];
    else if (a === '--overlays') out.overlays = true;
    else if (a === '--force-plates') out.forcePlates = Number(argv[++i]);
    else if (a === '--no-lobby') out.noLobby = true;
    else if (a === '--curtains') out.curtains = argv[++i];
    else if (a === '--timeout-min') out.timeoutMin = Number(argv[++i]);
  }
  return out;
}

async function fetchLayoutViaMcp(shareUrl) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(CAMPLAN_MCP, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'export_layout', arguments: { share_url: shareUrl } } })
    });
    if (!res.ok) throw new Error(`camplan MCP HTTP ${res.status}`);
    const text = await res.text();
    const ct = res.headers.get('content-type') || '';
    const json = ct.includes('text/event-stream')
      ? JSON.parse(text.split('\n').find((l) => l.startsWith('data: ')).slice(6))
      : JSON.parse(text);
    if (json.error) throw new Error(json.error.message);
    if (json.result?.isError) {
      const msg = json.result.content?.[0]?.text || 'tool error';
      if (/server starting/i.test(msg) && attempt < 3) { await new Promise((r) => setTimeout(r, 2500)); continue; }
      throw new Error(msg);
    }
    return json.result.structuredContent || JSON.parse(json.result.content[0].text);
  }
}

async function loadLayout(link) {
  try {
    const coreLoader = await import('../mcp/core-loader.js');
    if (typeof coreLoader.loadCore === 'function' && typeof coreLoader.exportLayoutFromUrl === 'function') {
      return await coreLoader.exportLayoutFromUrl(link);
    }
  } catch { /* fall through to MCP */ }
  return fetchLayoutViaMcp(link);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json' };

function startStaticServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname).replace(/^\/+/, '');
      const full = path.resolve(__dirname, rel);
      if (!full.startsWith(__dirname) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.link) throw new Error('--link "<camplan link>" is required');
  if (!opts.out) throw new Error('--out "<output dir>" is required');

  const outDir = expandHome(opts.out);
  fs.mkdirSync(outDir, { recursive: true });
  const theme = JSON.parse(fs.readFileSync(path.join(__dirname, 'themes', 'prima-lab.json'), 'utf8'));

  const t0 = Date.now();
  const layout = await loadLayout(opts.link);
  const tLayout = Date.now();
  const sceneOpts = parseSceneFromLink(opts.link);
  const sceneJson = buildScene({
    layout,
    theme,
    scene: sceneOpts,
    options: { overlays: opts.overlays, forcePlates: opts.forcePlates, noLobby: opts.noLobby, curtains: opts.curtains }
  });
  const glb = await exportSceneGlb(sceneJson, THREE, GLTFExporter);
  const svg = buildPlanSvg(sceneJson, { title: 'Prima Motion Lab', date: new Date().toISOString().slice(0, 10) });

  fs.writeFileSync(path.join(outDir, 'scene.json'), JSON.stringify(sceneJson, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'room.glb'), glb);
  fs.writeFileSync(path.join(outDir, 'plan.svg'), svg);
  fs.writeFileSync(path.join(outDir, 'link.txt'), opts.link.trim() + '\n');
  fs.writeFileSync(path.join(outDir, 'warnings.txt'), sceneJson.warnings.join('\n') + (sceneJson.warnings.length ? '\n' : ''));
  const tExport = Date.now();

  console.log(`wrote ${outDir} (layout ${tLayout - t0} ms, glb+svg ${tExport - tLayout} ms, glb ${(glb.byteLength / 1024).toFixed(1)} KB)`);
  for (const line of sceneJson.mountSummary) console.log(line);
  for (const w of sceneJson.warnings) console.warn('[warn]', w);

  if (opts.render) {
    let pw;
    try { pw = await import('playwright'); } catch {
      console.error('Playwright is not installed. To enable --render, ask before installing Chromium (~150 MB):');
      console.error('  cd room3d && npm install -D playwright && npx playwright install chromium');
      process.exitCode = 2;
      return;
    }
    const [rw, rh] = opts.res.split('x').map(Number);
    const srv = await startStaticServer();
    const port = srv.address().port;
    const browser = await pw.chromium.launch({
      headless: true,
      args: ['--use-gl=angle', '--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist']
    });
    try {
      const page = await browser.newPage({ viewport: { width: rw || 1920, height: rh || 1080 } });
      await page.goto(`http://127.0.0.1:${port}/render-page.html`, { waitUntil: 'networkidle' });
      const gpu = await page.evaluate(() => window.__getGpuRenderer());
      console.log('GPU:', gpu);
      if (/swiftshader/i.test(gpu)) console.warn('[warn] Falling back to SwiftShader software rendering — this will be slow.');
      for (const vp of sceneJson.viewpoints) {
        const tv = Date.now();
        const dataUrl = await page.evaluate(
          ({ s, name, w, h, samples }) => window.__renderViewpoint(s, name, w, h, samples),
          { s: sceneJson, name: vp.name, w: rw || 1920, h: rh || 1080, samples: opts.samples }
        );
        const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
        const outPng = path.join(outDir, `${vp.name}.png`);
        fs.writeFileSync(outPng, buf);
        console.log(`rendered ${outPng} (${((Date.now() - tv) / 1000).toFixed(1)} s)`);
      }
    } finally {
      await browser.close();
      srv.close();
    }
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
