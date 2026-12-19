import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import validator from 'gltf-validator';
import { buildScene } from '../scene.mjs';
import { exportSceneGlb } from '../glb.mjs';
import { buildPlanSvg } from '../plan-svg.mjs';
import { parseSceneFromLink } from '../../tools/sh3d-room/build.mjs';

if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf;
        if (this.onloadend) this.onloadend();
      });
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
const theme = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'themes', 'prima-lab.json'), 'utf8'));
const links = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'sh3d-room', 'test', 'fixtures', 'links.json'), 'utf8'));

const CASES = [
  { key: '5x5x3-flex3-x6', expectedMode: 'rail' },
  { key: '8x6x3.5-primex13-x10', expectedMode: 'rail' },
  { key: '12x8x4-primex22-x16', expectedMode: 'truss' },
  { key: 'rat-5x4x3-treadmill', expectedMode: 'rail' }
];

for (const tc of CASES) {
  test(`scene invariants: ${tc.key}`, () => {
    const entry = links[tc.key];
    const sceneOpts = parseSceneFromLink(entry.link);
    const sc = buildScene({ layout: entry.exportData, theme, scene: sceneOpts, options: { forcePlates: 2 } });

    assert.equal(sc.mountMode, tc.expectedMode);
    assert.equal(sc.cameras.length, entry.exportData.cameras.length);
    for (let i = 0; i < sc.cameras.length; i++) {
      const a = entry.exportData.cameras[i], b = sc.cameras[i];
      assert.ok(Math.abs(b.x - a.x) <= 0.005);
      assert.ok(Math.abs(b.y - a.y) <= 0.005);
      assert.ok(Math.abs(b.z - a.z) <= 0.005);
      assert.ok(Math.abs(b.yaw_deg - a.yaw_deg) <= 0.1);
      assert.ok(Math.abs(b.pitch_deg - a.pitch_deg) <= 0.1);
    }

    // 4 flat lab walls
    const labWalls = sc.walls.filter((w) => w.room === 'lab');
    assert.equal(labWalls.length, 4);

    // Rail heights match camera heights in rail mode
    if (tc.expectedMode === 'rail') {
      const zs = sc.cameras.filter((c) => c.mount === 'wall').map((c) => c.z);
      for (const r of sc.rails) {
        assert.ok(zs.some((z) => Math.abs(z - r.z) <= 0.005));
      }
    }

    // Desk angle in {0,90,180,270}
    assert.ok([0, 90, 180, 270].includes(sc.desk.angleDeg));

    // Curtains hang from rod
    assert.ok(Math.abs(sc.curtainInfo.panelTop - sc.curtainInfo.rodZ) <= 0.01);

    // Lobby clear path >= 1.20 m
    if (sc.lobby.enabled) assert.ok(sc.lobby.clearPathM >= 1.20);

    // Every downlight has its matching area light
    const downlights = sc.objects.filter((o) => o.asset === 'downlight');
    assert.equal(sc.lights.filter((l) => l.type === 'area').length, downlights.length);

    // Deterministic output
    const sc2 = buildScene({ layout: entry.exportData, theme, scene: sceneOpts, options: { forcePlates: 2 } });
    assert.equal(JSON.stringify(sc), JSON.stringify(sc2));
  });
}

test('GLB export valid (gltf-validator) and < 10 MB for 12x8m room', async () => {
  const entry = links['12x8x4-primex22-x16'];
  const sc = buildScene({ layout: entry.exportData, theme, scene: parseSceneFromLink(entry.link) });
  const glb = await exportSceneGlb(sc, THREE, GLTFExporter);
  assert.ok(glb.byteLength > 1000 && glb.byteLength < 10 * 1024 * 1024, `Unexpected GLB size: ${glb.byteLength}`);
  const report = await validator.validateBytes(glb);
  assert.equal(report.issues.numErrors, 0, `GLB validation errors: ${JSON.stringify(report.issues.messages.filter((m) => m.severity === 0))}`);
});

test('plan.svg snapshot (Rat 5x4x3 treadmill)', () => {
  const entry = links['rat-5x4x3-treadmill'];
  const sc = buildScene({ layout: entry.exportData, theme, scene: parseSceneFromLink(entry.link) });
  const svg1 = buildPlanSvg(sc, { title: 'Prima Motion Lab', date: '2026-12-19' });
  const svg2 = buildPlanSvg(sc, { title: 'Prima Motion Lab', date: '2026-12-19' });
  assert.equal(svg1, svg2);
  assert.ok(svg1.includes('<svg') && svg1.includes('width="420mm"'));
  assert.ok(svg1.includes('Prima Motion Lab'));
  assert.ok(svg1.includes('C1') && svg1.includes('C8'));
});
