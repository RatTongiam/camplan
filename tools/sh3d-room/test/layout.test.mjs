import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlan, determineMountMode } from '../layout.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const theme = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'themes', 'prima-lab.json'), 'utf8'));
const loadFixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

const CASES = [
  { name: '5x5x3 Flex 3 x6 (rail)', room: { w: 5, l: 5, h: 3 }, fixture: '5x5x3-flex3-x6.json', expectedMode: 'rail' },
  { name: '8x6x3.5 PrimeX 13 x10 (rail)', room: { w: 8, l: 6, h: 3.5 }, fixture: '8x6x3.5-primex13-x10.json', expectedMode: 'rail' },
  { name: '12x8x4 PrimeX 22 x16 (truss)', room: { w: 12, l: 8, h: 4 }, fixture: '12x8x4-primex22-x16-truss.json', expectedMode: 'truss' }
];

function outsideCaptureRect(rect, x, y, tol = 0) {
  return x < rect[0][0] - tol || x > rect[1][0] + tol || y < rect[0][1] - tol || y > rect[1][1] + tol;
}

for (const tc of CASES) {
  test(tc.name, () => {
    const exportData = loadFixture(tc.fixture);
    const plan = buildPlan({ room: tc.room, exportData, theme, options: { forcePlates: 2 } });
    const W = tc.room.w * 100, L = tc.room.l * 100;

    // Mount mode rule: truss only when max side > 10 m
    assert.equal(determineMountMode(tc.room, theme), tc.expectedMode);
    assert.equal(plan.mountMode, tc.expectedMode);

    // Truss camera alignment (± 2 cm on truss line)
    if (tc.expectedMode === 'truss') {
      const ins = theme.mount.truss.inset_cm;
      for (const c of plan.cameras) {
        const d = Math.min(Math.abs(c.xCm - ins), Math.abs(c.xCm - (W - ins)), Math.abs(c.yCm - ins), Math.abs(c.yCm - (L - ins)));
        assert.ok(d <= 2.01, `Camera C${c.index} off truss line by ${d} cm`);
      }
      // Every truss leg outside capture rect
      for (const [lx, ly] of plan.trussLegs) {
        assert.ok(outsideCaptureRect(plan.captureRect, lx, ly, 0), `Truss leg (${lx}, ${ly}) inside capture rect`);
      }
    }

    // All placed cameras, lights, and station inside room (bay counts as room)
    for (const c of plan.cameras) {
      assert.ok(c.xCm >= -0.1 && c.xCm <= W + 0.1 && c.yCm >= -plan.bayWindow.depth - 0.1 && c.yCm <= L + 0.1);
    }
    for (const [lx, ly] of plan.lights) {
      assert.ok(lx >= 0 && lx <= W && ly >= 0 && ly <= L);
      for (const c of plan.cameras) {
        const dist = Math.hypot(lx - c.xCm, ly - c.yCm);
        assert.ok(dist >= theme.lights.camera_clearance_cm - 0.01, `Light (${lx}, ${ly}) too close to C${c.index}: ${dist}`);
      }
    }

    // Even light spacing (max - min spacing <= 1 cm per axis) on unskipped grid coordinates
    const xs = [...new Set(plan.lights.map((p) => p[0]))].sort((a, b) => a - b);
    const ys = [...new Set(plan.lights.map((p) => p[1]))].sort((a, b) => a - b);
    if (xs.length >= 3 && tc.expectedMode === 'rail') {
      const dxs = xs.slice(1).map((v, i) => v - xs[i]);
      assert.ok(Math.max(...dxs) - Math.min(...dxs) <= 1.01, `Uneven light X spacing: ${dxs}`);
    }
    if (ys.length >= 3 && tc.expectedMode === 'rail') {
      const dys = ys.slice(1).map((v, i) => v - ys[i]);
      assert.ok(Math.max(...dys) - Math.min(...dys) <= 1.01, `Uneven light Y spacing: ${dys}`);
    }

    // Control station outside capture rect (unless room is warned too tight)
    if (!plan.warnings.some((w) => w.includes('too tight'))) {
      assert.ok(outsideCaptureRect(plan.captureRect, plan.stationPos[0], plan.stationPos[1], 0), 'Control station inside capture rect');
    }

    // Door (south) and bay window (north) on opposite walls and not overlapping rail-mode cameras
    assert.equal(theme.door.wall, 'south');
    assert.equal(theme.bay_window.wall, 'north');
    if (tc.expectedMode === 'rail') {
      for (const c of plan.cameras) {
        if (c.wall === 'yL' && !plan.warnings.some((w) => w.includes('Door overlaps'))) {
          assert.ok(c.xCm <= plan.door.x0 - 49.9 || c.xCm >= plan.door.x1 + 49.9, `Door overlaps C${c.index}`);
        }
        if (c.wall === 'y0' && !plan.warnings.some((w) => w.includes('Bay window overlaps'))) {
          assert.ok(c.xCm <= plan.bayWindow.x0 - 49.9 || c.xCm >= plan.bayWindow.x1 + 49.9, `Bay window overlaps C${c.index}`);
        }
      }
    }

    // <= 50 commands per batch
    for (const b of plan.batches) {
      assert.ok(b.commands.length <= 50, `Batch exceeded 50 commands: ${b.commands.length}`);
    }

    // Determinism: identical input -> identical JSON
    const plan2 = buildPlan({ room: tc.room, exportData, theme, options: { forcePlates: 2 } });
    assert.equal(JSON.stringify(plan.batches), JSON.stringify(plan2.batches));
  });
}
