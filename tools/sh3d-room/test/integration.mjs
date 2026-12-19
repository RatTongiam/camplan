#!/usr/bin/env node
// Manual integration test: requires Sweet Home 3D running with MCP plugin at http://127.0.0.1:9877/mcp and an empty home open.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBuilder } from '../build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', '8x6x3.5-primex13-x10.json'), 'utf8'));

const plan = await runBuilder({
  room: '8x6x3.5',
  model: 'PrimeX 13',
  count: 10,
  layout: 'symmetric',
  theme: 'prima-lab',
  forcePlates: 2,
  curtains: 'closed',
  overlays: false,
  out: '/tmp/sh3d-room-test.sh3d',
  exportData: fixture
});

console.log('Stored cameras:', plan.storedCameras.map((c) => c.name).join(', '));
console.log('Warnings:', plan.warnings.length ? plan.warnings.join('; ') : 'none');
