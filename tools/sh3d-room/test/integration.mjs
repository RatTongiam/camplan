#!/usr/bin/env node
// Manual integration test: requires Sweet Home 3D running with MCP plugin at http://127.0.0.1:9877/mcp and an empty home open.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBuilder, sh3dInit, sh3dCall } from '../build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const links = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'links.json'), 'utf8'));
const entry = links['8x6x3.5-primex13-x10'];
const outPath = path.join(os.homedir(), 'Documents', 'Prima Rooms', '_integration-test.sh3d');
const previewDir = process.env.PREVIEW_DIR || null;

const sessionId = await sh3dInit();
const before = (await sh3dCall(sessionId, 'get_state', {}, 1)).data;
const wallCountBefore = (before?.walls || []).length;
const furnCountBefore = (before?.furniture || []).length;
if (wallCountBefore > 0 || furnCountBefore > 0) {
  console.error('open an empty home first');
  process.exit(3);
}

const plan = await runBuilder({
  link: entry.link,
  theme: 'prima-lab',
  forcePlates: 2,
  curtains: 'closed',
  overlays: false,
  out: outPath,
  ...(previewDir ? { preview: previewDir } : {}),
  exportData: entry.exportData,
  sessionId
});

const after = (await sh3dCall(sessionId, 'get_state', {}, 999)).data;
const walls = after?.walls || [];
const furniture = after?.furniture || [];
const doorsWindows = furniture.filter((f) => f.isDoorOrWindow);
const visibleOverlays = furniture.filter((f) => String(f.name || '').startsWith('OVERLAY') && f.visible !== false);
const storedCameras = (after?.storedCameras || []).map((c) => c.name || c);

console.log('Walls:', walls.length, 'heights:', [...new Set(walls.map((w) => w.height))]);
console.log('Doors/Windows:', doorsWindows.length);
console.log('Visible OVERLAY items:', visibleOverlays.length);
console.log('Stored cameras:', storedCameras.join(', ') || plan.storedCameras.map((c) => c.name).join(', '));
console.log('Saved:', plan.savedPath);
if (plan.previewPaths?.length) console.log('Previews:', plan.previewPaths.join(', '));
console.log('Warnings:', plan.warnings.length ? plan.warnings.join('; ') : 'none');
