import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlan, determineMountMode, camplanYawToSh3dAngle } from '../layout.mjs';
import { parseSceneFromLink } from '../build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const theme = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'themes', 'prima-lab.json'), 'utf8'));
const links = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'links.json'), 'utf8'));

const CASES = [
  { name: '5x5x3 Flex 3 x6 (rail)', key: '5x5x3-flex3-x6', expectedMode: 'rail' },
  { name: '8x6x3.5 PrimeX 13 x10 (rail)', key: '8x6x3.5-primex13-x10', expectedMode: 'rail' },
  { name: '12x8x4 PrimeX 22 x16 (truss)', key: '12x8x4-primex22-x16', expectedMode: 'truss' }
];

function outsideCaptureRect(rect, x, y, tol = 0) {
  return x < rect[0][0] - tol || x > rect[1][0] + tol || y < rect[0][1] - tol || y > rect[1][1] + tol;
}

for (const tc of CASES) {
  test(tc.name, () => {
    const entry = links[tc.key];
    assert.ok(entry?.link && entry.link.includes('cams='), `Missing cams= link for ${tc.key}`);
    const exportData = entry.exportData;
    const plan = buildPlan({ exportData, theme, options: { forcePlates: 2 } });
    const W = exportData.room.w * 100, L = exportData.room.l * 100, H = exportData.room.h * 100;

    // 1. Mount mode: truss only when max side > 10 m
    assert.equal(determineMountMode(exportData.room, theme), tc.expectedMode);
    assert.equal(plan.mountMode, tc.expectedMode);
    assert.ok(plan.mountSummary.length > 0, 'mountSummary must have at least one line');

    // 2. Cameras exactly match export_layout (±0.5 cm / ±0.1°)
    assert.equal(plan.cameras.length, exportData.cameras.length);
    for (let i = 0; i < exportData.cameras.length; i++) {
      const src = exportData.cameras[i];
      const dst = plan.cameras[i];
      assert.ok(Math.abs(dst.xCm - src.x * 100) <= 0.5, `C${dst.index} x mismatch`);
      assert.ok(Math.abs(dst.yCm - src.y * 100) <= 0.5, `C${dst.index} y mismatch`);
      assert.ok(Math.abs(dst.zCm - src.z * 100) <= 0.5, `C${dst.index} z mismatch`);
      assert.ok(Math.abs(dst.yaw_deg - src.yaw_deg) <= 0.1, `C${dst.index} yaw mismatch`);
      assert.ok(Math.abs(dst.pitch_deg - src.pitch_deg) <= 0.1, `C${dst.index} pitch mismatch`);
    }

    // 3. Rails or truss checks
    const wallCams = plan.cameras.filter((c) => c.mount === 'wall');
    if (tc.expectedMode === 'rail') {
      const camZSet = wallCams.map((c) => c.zCm);
      for (const r of plan.rails) {
        assert.ok(camZSet.some((z) => Math.abs(z - r.zCm) <= 0.01), `Rail ${r.wallName} z=${r.zCm} matches no camera`);
      }
      for (const c of wallCams) {
        const covered = plan.rails.some((r) => r.wall === c.wallKey && Math.abs(r.zCm - c.zCm) <= 10.01);
        assert.ok(covered, `Wall camera C${c.index} has no rail at its height`);
      }
    } else {
      assert.ok(plan.trussZ !== null && plan.trussZ <= H - 5, `Invalid trussZ=${plan.trussZ}`);
      for (const [lx, ly] of plan.trussLegs) {
        assert.ok(outsideCaptureRect(plan.captureRect, lx, ly, 0), `Truss leg (${lx}, ${ly}) inside capture rect`);
      }
    }

    // 4. Walls: exactly 4 lab walls (plus 3 lobby walls when lobby enabled), all height H
    const allCmds = plan.batches.flatMap((b) => b.commands);
    const walls = allCmds.filter((c) => c.action === 'create_wall');
    const labWalls = walls.filter((w) => !String(w._storeId || '').includes('lobby'));
    assert.equal(labWalls.length, 4, `Expected 4 flat lab walls, got ${labWalls.length}`);
    assert.equal(walls.length, plan.lobby.enabled ? 7 : 4);
    for (const w of walls) assert.equal(w.params.height, H);

    // 5. Openings never within blocking zone of a camera after sliding (or a warning)
    const doorHead = (theme.door.height_cm || 208) + 20;
    const winHead = (theme.window_wall.sill_cm ?? 80) + (theme.window_wall.window_height_cm || 174) + 20;
    const doorWallKey = plan.door.wall === 'south' ? 'yL' : plan.door.wall === 'north' ? 'y0' : plan.door.wall === 'west' ? 'x0' : 'xW';
    const winWallKey = plan.windowWall.wall === 'north' ? 'y0' : plan.windowWall.wall === 'south' ? 'yL' : plan.windowWall.wall === 'west' ? 'x0' : 'xW';
    const along = (c, k) => (k === 'y0' || k === 'yL' ? c.xCm : c.yCm);
    for (const c of wallCams) {
      if (c.wallKey === doorWallKey && c.zCm < doorHead && !plan.warnings.some((w) => w.includes('Door overlaps'))) {
        const p = along(c, doorWallKey);
        assert.ok(p <= plan.door.start - 49.9 || p >= plan.door.end + 49.9, `Door overlaps low C${c.index}`);
      }
      if (c.wallKey === winWallKey && c.zCm < winHead && !plan.warnings.some((w) => w.includes('Window row overlaps'))) {
        const p = along(c, winWallKey);
        assert.ok(p <= plan.windowWall.start - 49.9 || p >= plan.windowWall.end + 49.9, `Window row overlaps low C${c.index}`);
      }
    }

    // 6. Curtains not floating: top = rod height ± 3 cm, elevation >= 0
    assert.ok(plan.curtainInfo.panelElevation >= 0, 'Curtain below floor');
    assert.ok(Math.abs(plan.curtainInfo.panelTop - plan.curtainInfo.rodZ) <= 3, `Curtain top ${plan.curtainInfo.panelTop} != rod ${plan.curtainInfo.rodZ}`);

    // 7. Desk angle in {0, 90, 180, 270}, within 3 cm of two walls
    assert.ok([0, 90, 180, 270].includes(plan.desk.angle), `Invalid desk angle: ${plan.desk.angle}`);
    const [[dx0, dy0], [dx1, dy1]] = plan.desk.bounds;
    const dists = [dx0, W - dx1, dy0, L - dy1].sort((a, b) => a - b);
    assert.ok(dists[0] <= 3.01 && dists[1] <= 3.01, `Desk not within 3 cm of two walls: ${dists}`);

    // 8. Downlights clear of cameras
    for (const [lx, ly] of plan.lights) {
      assert.ok(lx >= 0 && lx <= W && ly >= 0 && ly <= L);
      for (const c of plan.cameras) {
        const dist = Math.hypot(lx - c.xCm, ly - c.yCm);
        assert.ok(dist >= theme.lights.camera_clearance_cm - 0.01, `Light (${lx}, ${ly}) too close to C${c.index}: ${dist}`);
      }
    }

    // 9. Batch size & determinism
    for (const b of plan.batches) assert.ok(b.commands.length <= 50);
    const plan2 = buildPlan({ exportData, theme, options: { forcePlates: 2 } });
    assert.equal(JSON.stringify(plan.batches), JSON.stringify(plan2.batches));
  });
}

test('free cameras get floor stands', () => {
  const base = structuredClone(links['8x6x3.5-primex13-x10'].exportData);
  base.cameras.push({
    index: 11,
    x: 4,
    y: 3,
    z: 2.1,
    yaw_deg: 0,
    pitch_deg: 20,
    fov_deg: [56, 46],
    mount: 'free',
    wall: null
  });
  const plan = buildPlan({ exportData: base, theme });
  assert.deepEqual(plan.stands, [11]);
  assert.ok(plan.mountSummary.some((l) => l.startsWith('stand: C11')));
});

// Heading conversion check (camplan index.html: +x forward, +y left, +z up):
// - mqa = 0 deg  => faces +X (east, right on the plan) => SH3D angle 270 deg
// - mqa = 90 deg => faces +Y (south, down on the plan) => SH3D angle 0 deg
test('F14f heading conversion matches camplan plan view', () => {
  assert.equal(camplanYawToSh3dAngle(0), 270);
  assert.equal(camplanYawToSh3dAngle(90), 0);
  assert.equal(camplanYawToSh3dAngle(180), 90);
  assert.equal(camplanYawToSh3dAngle(270), 180);
});

test('F14f scene modes: treadmill (Rat link), cycle, golf, walk, mqe=0, mq=0', () => {
  const rat = links['rat-5x4x3-treadmill'];
  const W = rat.exportData.room.w * 100;
  const L = rat.exportData.room.l * 100;

  // 1. Rat's treadmill link (5x4x3, mq=1, mqm=treadmill, mqe=1, mqh=1.70, mqa=0)
  const tmScene = parseSceneFromLink(rat.link);
  assert.equal(tmScene.on, true);
  assert.equal(tmScene.mode, 'treadmill');
  assert.equal(tmScene.equip, true);
  assert.equal(tmScene.h, 1.70);
  assert.equal(tmScene.yaw, 0);

  const tmPlan = buildPlan({ exportData: rat.exportData, theme, scene: tmScene });
  const tmCmds = tmPlan.batches.flatMap((b) => b.commands);
  const tmItem = tmCmds.find((c) => c.action === 'place_furniture' && c.params.catalogId === theme.scene.treadmill);
  assert.ok(tmItem, 'Treadmill must be placed when mqe=1');
  assert.equal(tmItem.params.angle, camplanYawToSh3dAngle(0, theme.angle_offsets_deg.treadmill), 'treadmill console must face subject (+X east)');
  assert.equal(tmPlan.scene.angle, 270, 'subject mqa=0 must face +X (east, SH3D 270 deg)');
  assert.ok(tmItem.params.x >= 0 && tmItem.params.x <= W && tmItem.params.y >= 0 && tmItem.params.y <= L);
  assert.equal(tmPlan.scene.elevation, theme.scene.treadmill_belt_cm);
  assert.ok(Math.abs(tmPlan.scene.heightCm - 170) <= 1, `Subject height ${tmPlan.scene.heightCm} != 170`);
  const hero = tmPlan.storedCameras.find((c) => c.name === 'Hero');
  assert.equal(hero.lookAt.x, tmPlan.scene.centerX);
  assert.equal(hero.lookAt.y, tmPlan.scene.centerY);

  // 2. Treadmill with mqe=0 => no treadmill placed, elevation 0
  const tmNoEq = parseSceneFromLink(rat.link.replace('mqe=1', 'mqe=0'));
  const tmNoEqPlan = buildPlan({ exportData: rat.exportData, theme, scene: tmNoEq });
  assert.ok(!tmNoEqPlan.batches.flatMap((b) => b.commands).some((c) => c.params?.catalogId === theme.scene.treadmill));
  assert.equal(tmNoEqPlan.scene.elevation, 0);

  // 3. Cycle with mqe=1 and mqa=90 (+Y south => SH3D 0 deg)
  const cycLink = rat.link.replace('mqm=treadmill', 'mqm=cycle').replace('mqa=0', 'mqa=90').replace('mqh=1.70', 'mqh=1.82');
  const cycPlan = buildPlan({ exportData: rat.exportData, theme, scene: parseSceneFromLink(cycLink) });
  const bkItem = cycPlan.batches.flatMap((b) => b.commands).find((c) => c.params?.catalogId === theme.scene.bicycle);
  assert.ok(bkItem, 'Bicycle must be placed when mqe=1');
  assert.equal(bkItem.params.angle, 0, 'mqa=90 must face +Y (south, SH3D 0 deg)');
  assert.ok(Math.abs(cycPlan.scene.heightCm - 182) <= 1);
  assert.ok(cycPlan.scene.x >= 0 && cycPlan.scene.x <= W && cycPlan.scene.y >= 0 && cycPlan.scene.y <= L);

  // 4. Golf => 150x150 cm hitting mat (#2F4A3A)
  const golfLink = rat.link.replace('mqm=treadmill', 'mqm=golf');
  const golfPlan = buildPlan({ exportData: rat.exportData, theme, scene: parseSceneFromLink(golfLink) });
  const mat = golfPlan.batches.flatMap((b) => b.commands).find((c) => c.action === 'generate_shape' && c.params.name === 'SCENE golf mat');
  assert.ok(mat, 'Golf mat must be placed');
  assert.equal(mat.params.height, 1);

  // 5. Walk => walkway strip clipped to room
  const walkLink = rat.link.replace('mqm=treadmill', 'mqm=walk');
  const walkPlan = buildPlan({ exportData: rat.exportData, theme, scene: parseSceneFromLink(walkLink) });
  const strip = walkPlan.batches.flatMap((b) => b.commands).find((c) => c.action === 'generate_shape' && c.params.name === 'SCENE walkway');
  assert.ok(strip, 'Walkway strip must be placed');
  for (const [px, py] of strip.params.polygon) {
    assert.ok(px >= -0.01 && px <= W + 0.01 && py >= -0.01 && py <= L + 0.01, `Walkway point outside room: ${px},${py}`);
  }

  // 6. mq=0 => default F14e standing subject at capture centre, no equipment
  const offLink = rat.link.replace('mq=1', 'mq=0');
  const offPlan = buildPlan({ exportData: rat.exportData, theme, scene: parseSceneFromLink(offLink) });
  assert.equal(offPlan.scene.active, false);
  assert.ok(!offPlan.batches.flatMap((b) => b.commands).some((c) => c.params?.catalogId === theme.scene.treadmill));
});

test('F14g reception lobby and --no-lobby flag', () => {
  const rat = links['rat-5x4x3-treadmill'];
  const W = rat.exportData.room.w * 100;
  const L = rat.exportData.room.l * 100;

  // With lobby enabled (default)
  const plan = buildPlan({ exportData: rat.exportData, theme, scene: parseSceneFromLink(rat.link) });
  assert.equal(plan.lobby.enabled, true);
  assert.equal(plan.lobby.entrance.wall, 'lobby-south');
  assert.equal(plan.door.wall, 'south');
  assert.ok(plan.lobby.clearPathCm >= 120, `Lobby clear path ${plan.lobby.clearPathCm} < 120 cm`);
  const [[lx0, ly0], [lx1, ly1]] = plan.lobby.bounds;
  assert.equal(lx0, 0);
  assert.equal(lx1, W);
  assert.equal(ly0, L);
  assert.ok(ly1 >= L + 250);
  // Counter strictly inside lobby west side, not blocking entrance or lab door X span
  const [[cx0, cy0], [cx1, cy1]] = plan.lobby.counterBounds;
  assert.ok(cx0 >= 0 && cx1 <= W && cy0 >= L && cy1 <= ly1);
  assert.ok(cx1 < plan.lobby.entrance.center - plan.lobby.entrance.width / 2 + 10 || cy1 < ly1 - 40);
  assert.ok(plan.storedCameras.some((c) => c.name === 'Lobby'));

  // With --no-lobby
  const noLobbyPlan = buildPlan({ exportData: rat.exportData, theme, scene: parseSceneFromLink(rat.link), options: { noLobby: true } });
  assert.equal(noLobbyPlan.lobby.enabled, false);
  const noLobbyWalls = noLobbyPlan.batches.flatMap((b) => b.commands).filter((c) => c.action === 'create_wall');
  assert.equal(noLobbyWalls.length, 4);
  assert.ok(!noLobbyPlan.storedCameras.some((c) => c.name === 'Lobby'));
});
