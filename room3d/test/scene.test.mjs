import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import validator from 'gltf-validator';
import { buildScene } from '../scene.mjs';
import { buildThreeScene } from '../three-scene.mjs';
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

test('F17e geometry invariants: horizontal rails, downward ceiling over room, subject aligned with treadmill', () => {
  const entry = links['rat-5x4x3-treadmill'];
  const sc = buildScene({ layout: entry.exportData, theme, scene: parseSceneFromLink(entry.link) });
  const { scene } = buildThreeScene(THREE, sc);
  scene.updateMatrixWorld(true);

  // 1. Every rail's bounding box height <= 0.2 m, and all 8 wall cameras mount on rails (0 stands)
  const rails = scene.children.filter((c) => c.name.startsWith('RAIL '));
  const stands = scene.children.filter((c) => c.name.startsWith('STAND '));
  assert.equal(rails.length, 4, `Expected 4 horizontal rails, got ${rails.length}`);
  assert.equal(stands.length, 0, `Expected 0 floor stands, got ${stands.length}`);
  for (const r of rails) {
    const box = new THREE.Box3().setFromObject(r);
    const h = box.max.y - box.min.y;
    assert.ok(h <= 0.2, `Rail "${r.name}" height ${h.toFixed(3)} m > 0.2 m`);
  }

  // 2. Ceilings sit over the room (+Z > 0) and normals point down (normal.y < -0.9)
  const ceilings = scene.children.filter((c) => c.name.startsWith('ceiling-'));
  assert.equal(ceilings.length, 2);
  for (const cl of ceilings) {
    const box = new THREE.Box3().setFromObject(cl);
    assert.ok(box.min.z >= -0.01 && box.max.z > 0.5, `Ceiling "${cl.name}" Z bounds outside room: [${box.min.z}, ${box.max.z}]`);
    const nAttr = cl.geometry.attributes.normal;
    assert.ok(nAttr && nAttr.getY(0) < -0.9, `Ceiling "${cl.name}" normal Y=${nAttr?.getY(0)} should point down`);
  }

  // 3. F17f geometry-based alignment: belt long axis, console direction, human heel->toe forward vector, zero handrail/leg collision
  const tmObj = scene.children.find((c) => c.name === 'TREADMILL');
  const subjObj = scene.children.find((c) => c.name === 'SUBJECT');
  assert.ok(tmObj && subjObj);
  const beltMesh = tmObj.getObjectByName('treadmill_belt');
  const consoleMesh = tmObj.getObjectByName('treadmill_console');
  const heelL = subjObj.getObjectByName('human_heel_L');
  const toeL = subjObj.getObjectByName('human_toe_L');
  assert.ok(beltMesh && consoleMesh && heelL && toeL, 'Missing named sub-meshes for geometry check');

  const beltBox = new THREE.Box3().setFromObject(beltMesh);
  const beltSize = new THREE.Vector3();
  const beltCenter = new THREE.Vector3();
  beltBox.getSize(beltSize);
  beltBox.getCenter(beltCenter);
  const consoleCenter = new THREE.Box3().setFromObject(consoleMesh).getCenter(new THREE.Vector3());

  const beltToConsole = new THREE.Vector3(consoleCenter.x - beltCenter.x, 0, consoleCenter.z - beltCenter.z).normalize();
  const longAxis = beltSize.x >= beltSize.z ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  if (longAxis.dot(beltToConsole) < 0) longAxis.negate();

  const heelPos = new THREE.Vector3();
  const toePos = new THREE.Vector3();
  heelL.getWorldPosition(heelPos);
  toeL.getWorldPosition(toePos);
  const humanFwd = new THREE.Vector3(toePos.x - heelPos.x, 0, toePos.z - heelPos.z).normalize();

  const angleDeg = Math.acos(Math.min(1, Math.max(-1, humanFwd.dot(beltToConsole)))) * 180 / Math.PI;
  assert.ok(angleDeg <= 10, `Human heel->toe forward (${humanFwd.toArray().map((n) => n.toFixed(2))}) differs from belt->console by ${angleDeg.toFixed(1)} deg`);

  const subjBox = new THREE.Box3().setFromObject(subjObj);
  const subjCenter = subjBox.getCenter(new THREE.Vector3());
  const perpDist = Math.abs((subjCenter.x - beltCenter.x) * beltToConsole.z - (subjCenter.z - beltCenter.z) * beltToConsole.x);
  assert.ok(perpDist <= 0.10, `Subject off belt centerline by ${perpDist.toFixed(3)} m`);

  for (const rName of ['treadmill_handrail_L', 'treadmill_handrail_R']) {
    const rMesh = tmObj.getObjectByName(rName);
    const rBox = new THREE.Box3().setFromObject(rMesh);
    for (const lName of ['human_thigh_L', 'human_thigh_R', 'human_shin_L', 'human_shin_R']) {
      const lMesh = subjObj.getObjectByName(lName);
      const lBox = new THREE.Box3().setFromObject(lMesh);
      assert.equal(rBox.intersectsBox(lBox), false, `Handrail ${rName} intersects leg ${lName}`);
    }
  }
});

test('F17f cycle geometry alignment', () => {
  const entry = links['rat-5x4x3-treadmill'];
  const cycLink = entry.link.replace('mqm=treadmill', 'mqm=cycle');
  const sc = buildScene({ layout: entry.exportData, theme, scene: parseSceneFromLink(cycLink) });
  const { scene } = buildThreeScene(THREE, sc);
  scene.updateMatrixWorld(true);

  const bkObj = scene.children.find((c) => c.name === 'BICYCLE');
  const subjObj = scene.children.find((c) => c.name === 'SUBJECT');
  assert.ok(bkObj && subjObj);
  const fWheel = bkObj.getObjectByName('bicycle_front_wheel');
  const saddle = bkObj.getObjectByName('bicycle_saddle');
  const heelL = subjObj.getObjectByName('human_heel_L');
  const toeL = subjObj.getObjectByName('human_toe_L');
  assert.ok(fWheel && saddle && heelL && toeL);

  const fwPos = fWheel.getWorldPosition(new THREE.Vector3());
  const sdPos = saddle.getWorldPosition(new THREE.Vector3());
  const bikeFwd = new THREE.Vector3(fwPos.x - sdPos.x, 0, fwPos.z - sdPos.z).normalize();
  const hPos = heelL.getWorldPosition(new THREE.Vector3());
  const tPos = toeL.getWorldPosition(new THREE.Vector3());
  const humanFwd = new THREE.Vector3(tPos.x - hPos.x, 0, tPos.z - hPos.z).normalize();
  const angleDeg = Math.acos(Math.min(1, Math.max(-1, humanFwd.dot(bikeFwd)))) * 180 / Math.PI;
  assert.ok(angleDeg <= 10, `Cycle human forward differs from bike forward by ${angleDeg.toFixed(1)} deg`);
});

test('F17g desk corner flush, chair/operator/receptionist alignment, and note wording', () => {
  const entry = links['rat-5x4x3-treadmill'];
  const W = entry.exportData.room.w, L = entry.exportData.room.l;
  const sc = buildScene({ layout: entry.exportData, theme, scene: parseSceneFromLink(entry.link), options: { forcePlates: 2 } });
  const { scene } = buildThreeScene(THREE, sc);
  scene.updateMatrixWorld(true);

  // 1. Desk bounding box touches two walls of one corner (±2.5 cm)
  const desk = scene.children.find((c) => c.name === 'DESK');
  const dBox = new THREE.Box3().setFromObject(desk);
  const dWall = [dBox.min.x, W - dBox.max.x, dBox.min.z, L - dBox.max.z].sort((a, b) => a - b);
  assert.ok(dWall[0] <= 0.025 && dWall[1] <= 0.025, `Desk not flush in corner: wall distances ${dWall.map((v) => v.toFixed(3))}`);

  // 2. Operator forward points at monitor centre (±15 deg); chair seat centre under pelvis (<= 5 cm)
  const checkSeatedPair = (chairName, humanName, targetObj) => {
    const ch = scene.children.find((c) => c.name === chairName);
    const hu = scene.children.find((c) => c.name === humanName);
    assert.ok(ch && hu, `Missing ${chairName} or ${humanName}`);
    const seat = ch.getObjectByName('chair_seat');
    const pelvis = hu.getObjectByName('human_pelvis');
    const heel = hu.getObjectByName('human_heel_L');
    const toe = hu.getObjectByName('human_toe_L');
    assert.ok(seat && pelvis && heel && toe);
    const sPos = new THREE.Box3().setFromObject(seat).getCenter(new THREE.Vector3());
    const pPos = pelvis.getWorldPosition(new THREE.Vector3());
    const horiz = Math.hypot(sPos.x - pPos.x, sPos.z - pPos.z);
    assert.ok(horiz <= 0.05, `${humanName} pelvis off seat center by ${horiz.toFixed(3)} m`);
    const hPos = heel.getWorldPosition(new THREE.Vector3());
    const tPos = toe.getWorldPosition(new THREE.Vector3());
    const fwd = new THREE.Vector3(tPos.x - hPos.x, 0, tPos.z - hPos.z).normalize();
    const tgt = targetObj.isVector3 ? targetObj : new THREE.Box3().setFromObject(targetObj).getCenter(new THREE.Vector3());
    const toTgt = new THREE.Vector3(tgt.x - pPos.x, 0, tgt.z - pPos.z).normalize();
    const deg = Math.acos(Math.min(1, Math.max(-1, fwd.dot(toTgt)))) * 180 / Math.PI;
    assert.ok(deg <= 15, `${humanName} forward off target by ${deg.toFixed(1)} deg`);
  };
  const m1 = new THREE.Box3().setFromObject(scene.children.find((c) => c.name === 'MONITOR 1')).getCenter(new THREE.Vector3());
  const m2 = new THREE.Box3().setFromObject(scene.children.find((c) => c.name === 'MONITOR 2')).getCenter(new THREE.Vector3());
  const monCenter = m1.clone().add(m2).multiplyScalar(0.5);
  checkSeatedPair('CHAIR operator', 'OPERATOR', monCenter);
  checkSeatedPair('CHAIR receptionist', 'RECEPTIONIST', scene.children.find((c) => c.name === 'LOBBY counter'));

  // 3. Informational note wording for desk inside capture area in small room; NO equipment clearance warning (F17h)
  assert.ok(sc.warnings.some((w) => w.includes('Control desk is inside the capture area (normal for small rooms)')));
  assert.ok(!sc.warnings.some((w) => w.includes('overlaps the subject equipment clearance')), `Unexpected equip clearance warning: ${sc.warnings.join('; ')}`);
  assert.ok(Array.isArray(sc.debug?.deskCandidates) && sc.debug.deskCandidates.length === 8, 'Expected 8 desk candidates logged in debug.deskCandidates');

  // 4. Desk/chair/operator do not intersect force plates or treadmill clearance box
  const fp1 = new THREE.Box3().setFromObject(scene.children.find((c) => c.name === 'FORCE PLATE 1'));
  assert.equal(dBox.intersectsBox(fp1), false);
  const [[ex0, ez0], [ex1, ez1]] = sc.debug.equipClearance;
  const eqBox = new THREE.Box3(new THREE.Vector3(ex0, 0, ez0), new THREE.Vector3(ex1, 2, ez1));
  const opBox = new THREE.Box3().setFromObject(scene.children.find((c) => c.name === 'OPERATOR'));
  assert.equal(dBox.intersectsBox(eqBox), false, `Desk ${sc.debug.chosenDesk} intersects treadmill clearance box`);
  assert.equal(opBox.intersectsBox(eqBox), false, `Operator intersects treadmill clearance box`);
});

test('F19 camera rotation (det +1, local +Z == forward, aim_point ray, Flex 3 lens above body)', () => {
  const fixtureKeys = ['5x5x3-flex3-x6', '8x6x3.5-primex13-x10', '12x8x4-primex22-x16'];
  let totalChecked = 0;
  let maxErr = 0;
  let maxAimDist = 0;

  for (const key of fixtureKeys) {
    const entry = links[key];
    const sc = buildScene({ layout: entry.exportData, theme, scene: parseSceneFromLink(entry.link) });
    const { scene, overlays } = buildThreeScene(THREE, sc);
    scene.updateMatrixWorld(true);

    for (const camData of entry.exportData.cameras) {
      const grp = scene.children.find((c) => c.name === `CAM C${camData.index}`);
      const fovMesh = overlays.children.find((c) => c.name === `OVERLAY FOV C${camData.index}`);
      assert.ok(grp && fovMesh, `Missing CAM C${camData.index} or OVERLAY FOV C${camData.index} in ${key}`);

      // 1. Determinant must be +1 (proper rotation, no reflection)
      const det = grp.matrixWorld.determinant();
      assert.ok(Math.abs(det - 1) <= 1e-6, `${key} C${camData.index} det=${det}`);
      const fovDet = fovMesh.matrixWorld.determinant();
      assert.ok(Math.abs(fovDet - 1) <= 1e-6, `${key} FOV C${camData.index} det=${fovDet}`);

      // 2. Local +Z in world equals camplan forward mapped to glTF within 1e-6
      const y = (camData.yaw_deg * Math.PI) / 180;
      const p = (camData.pitch_deg * Math.PI) / 180;
      const expectedFwd = new THREE.Vector3(Math.cos(p) * Math.cos(y), -Math.sin(p), Math.cos(p) * Math.sin(y));
      const actualFwd = new THREE.Vector3(0, 0, 1).transformDirection(grp.matrixWorld);
      const err = actualFwd.distanceTo(expectedFwd);
      maxErr = Math.max(maxErr, err);
      assert.ok(err <= 1e-6, `${key} C${camData.index} forward error ${err}`);

      const fovFwd = new THREE.Vector3(0, 0, 1).transformDirection(fovMesh.matrixWorld);
      assert.ok(fovFwd.distanceTo(expectedFwd) <= 1e-6, `${key} FOV C${camData.index} forward mismatch`);

      // 3. Ray from camera along local +Z passes within 5 cm of aim_point
      if (Array.isArray(camData.aim_point)) {
        const origin = new THREE.Vector3().setFromMatrixPosition(grp.matrixWorld);
        const aim = new THREE.Vector3(camData.aim_point[0], camData.aim_point[2], camData.aim_point[1]);
        const toAim = aim.clone().sub(origin);
        const proj = toAim.dot(actualFwd);
        assert.ok(proj > 0, `${key} C${camData.index} aim_point behind camera`);
        const closest = origin.clone().addScaledVector(actualFwd, proj);
        const dist = closest.distanceTo(aim);
        maxAimDist = Math.max(maxAimDist, dist);
        assert.ok(dist <= 0.05, `${key} C${camData.index} aim_point miss ${dist.toFixed(4)} m`);
      }

      // 4. For Flex 3, lens ring (cylinder) must sit ABOVE body box center in camera local frame (+Y = up)
      if (key === '5x5x3-flex3-x6') {
        const boxPart = grp.children.find((ch) => ch.geometry?.type === 'BoxGeometry');
        const cylPart = grp.children.find((ch) => ch.geometry?.type === 'CylinderGeometry');
        assert.ok(boxPart && cylPart && cylPart.position.y > boxPart.position.y, 'Flex 3 lens must sit above body box');
      }
      totalChecked++;
    }
  }
  console.log(`F19 orientation check: ${totalChecked} cameras, maxFwdErr=${maxErr.toExponential(2)}, maxAimMiss=${(maxAimDist * 100).toFixed(2)} cm`);
});

test('F19b camera-bodies sync and portrait (roll_deg=90) camera pyramid', () => {
  // 1. room3d/camera-bodies.mjs and mcp/camera-bodies.js must match byte-for-byte
  const a = fs.readFileSync(path.join(__dirname, '..', 'camera-bodies.mjs'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '..', '..', 'mcp', 'camera-bodies.js'), 'utf8');
  assert.equal(a, b, 'room3d/camera-bodies.mjs and mcp/camera-bodies.js are out of sync');

  // 2. Portrait camera (roll_deg = 90) at yaw=0, pitch=0 -> wide FOV side is vertical (Y span > Z span), det = +1
  const entry = structuredClone(links['5x5x3-flex3-x6']);
  entry.exportData.cameras[0].yaw_deg = 0;
  entry.exportData.cameras[0].pitch_deg = 0;
  entry.exportData.cameras[0].roll_deg = 90;
  entry.exportData.cameras[0].fov_deg = [60, 40];
  const sc = buildScene({ layout: entry.exportData, theme, scene: null });
  const { scene, overlays } = buildThreeScene(THREE, sc);
  scene.updateMatrixWorld(true);

  const camGrp = scene.children.find((c) => c.name === 'CAM C1');
  const fovMesh = overlays.children.find((c) => c.name === 'OVERLAY FOV C1');
  assert.ok(camGrp && fovMesh);
  assert.ok(Math.abs(camGrp.matrixWorld.determinant() - 1) <= 1e-6);
  assert.ok(Math.abs(fovMesh.matrixWorld.determinant() - 1) <= 1e-6);

  const box = new THREE.Box3().setFromObject(fovMesh);
  const sz = box.getSize(new THREE.Vector3());
  assert.ok(sz.y > sz.z, `Portrait pyramid should be taller than wide (Y=${sz.y.toFixed(3)}, Z=${sz.z.toFixed(3)})`);
});
