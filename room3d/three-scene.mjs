// Shared Three.js scene builder used by viewer, path tracer, and GLB exporter (F17a).
import { buildAsset } from './assets/index.mjs';

// Convert camplan camera basis (+f forward, +u up) to right-handed glTF Y-up metres.
// Swapping y and z ([x, z, y]) is a reflection, so local +X = u x f (negated camplan right) to keep det = +1.
export function camBasisGltf(yawDeg, pitchDeg) {
  const y = (yawDeg * Math.PI) / 180;
  const p = (pitchDeg * Math.PI) / 180;
  const cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p);
  return {
    f: [cp * cy, -sp, cp * sy],
    r: [sy, 0, -cy],
    u: [sp * cy, cp, sp * sy]
  };
}

function buildWallWithOpenings(THREE, wall, openings) {
  const dx = wall.x2 - wall.x1, dy = wall.y2 - wall.y1;
  const len = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  const wallMat = new THREE.MeshStandardMaterial({ color: wall.color, roughness: 0.92, metalness: 0.0 });
  const grp = new THREE.Group();
  grp.name = wall.id;
  grp.position.set(wall.x1, 0, wall.y1);
  grp.rotation.y = -angle;

  const wName = wall.id.replace(/^wall-/, '');
  const ops = openings
    .filter((o) => o.wall === wName)
    .map((o) => {
      // Opening center measured in world coord along wall axis (south/lobby-south run from x=W to 0)
      const isReversed = wall.id === 'wall-south' || wall.id === 'wall-lobby-south' || wall.id === 'wall-west' || wall.id === 'wall-lobby-west';
      const localC = isReversed ? len - (o.center + wall.thickness / 2) : o.center + wall.thickness / 2;
      return { ...o, x0: Math.max(0, localC - o.width / 2), x1: Math.min(len, localC + o.width / 2) };
    })
    .sort((a, b) => a.x0 - b.x0);

  let cursor = 0;
  const addRect = (x0, x1, y0, y1) => {
    const w = x1 - x0, h = y1 - y0;
    if (w <= 0.002 || h <= 0.002) return;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, wall.thickness), wallMat);
    m.position.set(x0 + w / 2, y0 + h / 2, 0);
    m.receiveShadow = true;
    m.castShadow = true;
    grp.add(m);
  };

  for (const o of ops) {
    if (o.x0 > cursor) addRect(cursor, o.x0, 0, wall.height);
    if (o.elevation > 0) addRect(o.x0, o.x1, 0, o.elevation);
    if (o.elevation + o.height < wall.height) addRect(o.x0, o.x1, o.elevation + o.height, wall.height);
    cursor = Math.max(cursor, o.x1);
  }
  if (cursor < len) addRect(cursor, len, 0, wall.height);
  return grp;
}

export function buildThreeScene(THREE, sceneJson) {
  const s = new THREE.Scene();
  s.name = 'PrimaRoom';

  // Walls (with clean rectangular cutouts for doors/windows)
  for (const w of sceneJson.walls) s.add(buildWallWithOpenings(THREE, w, sceneJson.openings));

  // Floors & ceilings
  for (const fl of sceneJson.floors) {
    const shape = new THREE.Shape();
    fl.polygon.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, -y) : shape.lineTo(x, -y)));
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2); // (x, -y, 0) -> (x, 0, +y), normal (0, +1, 0) up
    const mat = new THREE.MeshStandardMaterial({ color: fl.color, roughness: fl.roughness ?? 0.85, metalness: 0.0, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = fl.id;
    mesh.position.y = fl.y;
    mesh.receiveShadow = true;
    s.add(mesh);
  }
  for (const cl of sceneJson.ceilings) {
    const shape = new THREE.Shape();
    cl.polygon.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(Math.PI / 2); // (x, +y, 0) -> (x, 0, +y), normal (0, -1, 0) down into room
    const mat = new THREE.MeshStandardMaterial({ color: cl.color, roughness: cl.roughness ?? 0.95, metalness: 0.0, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = cl.id;
    mesh.position.y = cl.y;
    s.add(mesh);
  }

  // Procedural objects
  for (const obj of sceneJson.objects) {
    const grp = buildAsset(THREE, obj);
    grp.name = obj.id;
    grp.position.set(obj.position[0], obj.position[1], obj.position[2]);
    grp.rotation.y = ((obj.rotationDeg || 0) * Math.PI) / 180;
    s.add(grp);
  }

  // Camera bodies & OVERLAYS group
  const overlaysGrp = new THREE.Group();
  overlaysGrp.name = 'OVERLAYS';
  overlaysGrp.userData = { hidden: true };
  overlaysGrp.visible = sceneJson.meshes.some((m) => m.overlay && m.visible);
  s.add(overlaysGrp);

  for (const m of sceneJson.meshes) {
    if (m.type === 'camera_body') {
      const grp = new THREE.Group();
      grp.name = m.id;
      const b = camBasisGltf(m.yaw_deg, m.pitch_deg);
      const bm = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(...b.r),
        new THREE.Vector3(...b.u),
        new THREE.Vector3(...b.f)
      );
      if (m.roll_deg) bm.multiply(new THREE.Matrix4().makeRotationZ((m.roll_deg * Math.PI) / 180));
      grp.position.set(m.position[0], m.position[1], m.position[2]);
      grp.quaternion.setFromRotationMatrix(bm);
      const bodyMat = new THREE.MeshStandardMaterial({ color: m.bodyColor || '#272030', roughness: 0.4, metalness: 0.3 });
      const lensMat = new THREE.MeshStandardMaterial({ color: m.lensColor || '#AB1D79', roughness: 0.2, metalness: 0.6 });
      if (Array.isArray(m.body?.parts) && m.body.parts.length) {
        for (const p of m.body.parts) {
          const uOff = (p.u_off || 0) / 1000;
          if (p.type === 'cyl') {
            const len = (p.len || 2) / 1000;
            const cyl = new THREE.Mesh(new THREE.CylinderGeometry((p.dia || 40) / 2000, (p.dia || 40) / 2000, len, 14), lensMat);
            cyl.rotation.x = Math.PI / 2;
            cyl.position.set(0, uOff, (p.f0 || 0) / 1000 + len / 2);
            grp.add(cyl);
          } else {
            const d = (p.d || 50) / 1000;
            const box = new THREE.Mesh(new THREE.BoxGeometry((p.w || 60) / 1000, (p.h || 60) / 1000, d), bodyMat);
            box.position.set(0, uOff, (p.f0 || 0) / 1000 + d / 2);
            grp.add(box);
          }
        }
      } else {
        const bw = (m.body.w || 70) / 1000, bh = (m.body.h || 70) / 1000, bd = (m.body.d || 60) / 1000;
        const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), bodyMat);
        bodyMesh.position.z = bd / 2;
        grp.add(bodyMesh);
        const lensMesh = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(bw, bh) * 0.3, Math.min(bw, bh) * 0.3, 0.02, 12), lensMat);
        lensMesh.rotation.x = Math.PI / 2;
        lensMesh.position.z = bd + 0.01;
        grp.add(lensMesh);
      }
      s.add(grp);
    } else if (m.type === 'fov_pyramid') {
      const len = m.length || 1.5;
      const th = Math.tan(((m.fov_deg?.[0] || 56) * Math.PI) / 360) * len;
      const tv = Math.tan(((m.fov_deg?.[1] || 46) * Math.PI) / 360) * len;
      const geo = new THREE.BufferGeometry();
      const verts = new Float32Array([
        0, 0, 0,
        -th, -tv, len,
        th, -tv, len,
        th, tv, len,
        -th, tv, len
      ]);
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geo.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1, 1, 4, 3, 1, 3, 2]);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color: m.color || '#EF94CA', transparent: true, opacity: m.alpha ?? 0.3, side: THREE.DoubleSide, depthWrite: false })
      );
      mesh.name = m.id;
      const b = camBasisGltf(m.yaw_deg, m.pitch_deg);
      const bm = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(...b.r),
        new THREE.Vector3(...b.u),
        new THREE.Vector3(...b.f)
      );
      if (m.roll_deg) bm.multiply(new THREE.Matrix4().makeRotationZ((m.roll_deg * Math.PI) / 180));
      mesh.position.set(m.position[0], m.position[1], m.position[2]);
      mesh.quaternion.setFromRotationMatrix(bm);
      overlaysGrp.add(mesh);
    }
  }

  // Lighting (hemisphere + ambient for crisp live WebGL preview + rectangular area lights for path tracer)
  const amb = new THREE.AmbientLight('#EAECEF', 0.65);
  amb.name = 'AMBIENT';
  s.add(amb);
  const hemi = new THREE.HemisphereLight('#F8F9FC', '#5C5A62', 1.15);
  hemi.name = 'HEMI';
  s.add(hemi);
  for (const l of sceneJson.lights) {
    if (l.type === 'area') {
      const rect = new THREE.RectAreaLight(l.color || '#FFF0DA', l.power ? l.power / 6 : 2.5, l.size[0], l.size[1]);
      rect.name = l.id;
      rect.position.set(l.position[0], l.position[1], l.position[2]);
      rect.lookAt(l.position[0], 0, l.position[2]);
      s.add(rect);
    }
  }

  // Viewpoints exported as glTF PerspectiveCameras
  const cameras = sceneJson.viewpoints.map((vp) => {
    const cam = new THREE.PerspectiveCamera(vp.fov, 16 / 9, 0.1, 100);
    cam.name = vp.name;
    cam.position.set(vp.position[0], vp.position[1], vp.position[2]);
    cam.lookAt(vp.target[0], vp.target[1], vp.target[2]);
    s.add(cam);
    return cam;
  });

  return { scene: s, overlays: overlaysGrp, cameras };
}
