// Procedural Three.js geometry builders for room3d (F17a/F17f). Zero third-party models, zero DOM.
// Unified directional convention (F17f/F17g):
//   - At rotationDeg = 0, ALL directional assets (human, treadmill, bicycle, desk, chair, monitor, keyboard,
//     sofa, counter) face local +X (forward = side a seated person faces / working side), Y up.
//     * treadmill: belt length along X, console + uprights at +X end.
//     * bicycle: front wheel at +X end, rear trainer at -X end.
//     * human: chest/toes/knees point +X.
//     * desk / chair / monitor / keyboard / sofa / counter: working / front side points +X.
//   - Wall-aligned items (doors, windows, curtains, rails, truss, strips) span along X with depth along Z.
import { buildHumanGroup } from '../human.mjs';

function stdMat(THREE, color, roughness = 0.6, metalness = 0.05, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}

function glassMat(THREE) {
  return new THREE.MeshPhysicalMaterial({
    color: '#DDEBF5',
    roughness: 0.05,
    metalness: 0.0,
    transmission: 0.88,
    thickness: 0.015,
    ior: 1.5,
    transparent: true,
    opacity: 0.35
  });
}

function box(THREE, w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function buildAsset(THREE, obj) {
  const g = new THREE.Group();
  g.name = obj.id;
  const [sx, sy, sz] = obj.size || [1, 1, 1];
  const mc = obj.material || {};

  switch (obj.asset) {
    case 'human':
      return buildHumanGroup(THREE, { height: obj.height, pose: obj.pose, color: mc.color, accentColor: mc.accentColor, roughness: mc.roughness });

    case 'desk': {
      const rig = new THREE.Group();
      rig.rotation.y = Math.PI / 2; // +Z working side -> +X forward
      g.add(rig);
      const topMat = stdMat(THREE, mc.color || '#C9B08F', mc.roughness ?? 0.55);
      const frmMat = stdMat(THREE, mc.frameColor || '#2A2A2D', 0.45, 0.6);
      const top = box(THREE, sx, 0.035, sz, topMat, 0, sy - 0.0175, 0);
      top.name = 'desk_top';
      rig.add(top);
      // Legs
      for (const lx of [-sx / 2 + 0.06, sx / 2 - 0.06]) {
        rig.add(box(THREE, 0.05, sy - 0.035, 0.05, frmMat, lx, (sy - 0.035) / 2, -sz / 2 + 0.08));
        rig.add(box(THREE, 0.05, sy - 0.035, 0.05, frmMat, lx, (sy - 0.035) / 2, sz / 2 - 0.08));
      }
      // Drawer pedestal at corner end (-X)
      rig.add(box(THREE, 0.42, 0.56, 0.54, frmMat, -sx / 2 + 0.25, 0.29, 0));
      break;
    }

    case 'chair': {
      const rig = new THREE.Group();
      rig.rotation.y = Math.PI / 2; // +Z sitter faces -> +X forward
      g.add(rig);
      const seatMat = stdMat(THREE, mc.color || '#3A3842', mc.roughness ?? 0.7);
      const metal = stdMat(THREE, '#202026', 0.4, 0.7);
      const seat = box(THREE, 0.48, 0.06, 0.46, seatMat, 0, 0.46, 0.0);
      seat.name = 'chair_seat';
      rig.add(seat);
      rig.add(box(THREE, 0.46, 0.48, 0.06, seatMat, 0, 0.73, -0.20));
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.38, 10), metal);
      stem.position.set(0, 0.25, 0);
      rig.add(stem);
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        const arm = box(THREE, 0.04, 0.03, 0.28, metal, Math.sin(a) * 0.14, 0.06, Math.cos(a) * 0.14);
        arm.rotation.y = a;
        rig.add(arm);
      }
      break;
    }

    case 'monitor': {
      const rig = new THREE.Group();
      rig.rotation.y = Math.PI / 2; // +Z screen front -> +X forward
      g.add(rig);
      const mat = stdMat(THREE, mc.color || '#1F1F24', 0.4, 0.2);
      const scr = stdMat(THREE, '#2D3442', 0.25, 0.1, { emissive: '#1D2940', emissiveIntensity: 0.4 });
      rig.add(box(THREE, 0.18, 0.015, 0.14, mat, 0, 0.0075, 0));
      rig.add(box(THREE, 0.04, 0.14, 0.03, mat, 0, 0.08, -0.02));
      rig.add(box(THREE, sx, sy * 0.72, 0.028, mat, 0, 0.14 + sy * 0.36, 0));
      const screenMesh = box(THREE, sx - 0.025, sy * 0.72 - 0.025, 0.004, scr, 0, 0.14 + sy * 0.36, 0.016);
      screenMesh.name = 'monitor_screen';
      rig.add(screenMesh);
      break;
    }

    case 'keyboard': {
      const rig = new THREE.Group();
      rig.rotation.y = Math.PI / 2;
      g.add(rig);
      rig.add(box(THREE, sx, sy, sz, stdMat(THREE, mc.color || '#2B2B30', 0.6), 0, sy / 2, 0));
      break;
    }

    case 'sofa': {
      const rig = new THREE.Group();
      rig.rotation.y = Math.PI / 2; // +Z sitter faces -> +X forward
      g.add(rig);
      const mat = stdMat(THREE, mc.color || '#CFC4B0', 0.9);
      const legMat = stdMat(THREE, '#2B2620', 0.6);
      rig.add(box(THREE, sx, 0.26, sz, mat, 0, 0.21, 0));
      rig.add(box(THREE, sx - 0.24, 0.14, sz - 0.18, mat, 0, 0.41, 0.06));
      rig.add(box(THREE, sx, 0.52, 0.16, mat, 0, 0.60, -sz / 2 + 0.08));
      rig.add(box(THREE, 0.14, 0.40, sz, mat, -sx / 2 + 0.07, 0.44, 0));
      rig.add(box(THREE, 0.14, 0.40, sz, mat, sx / 2 - 0.07, 0.44, 0));
      for (const lx of [-sx / 2 + 0.12, sx / 2 - 0.12]) {
        for (const lz of [-sz / 2 + 0.12, sz / 2 - 0.12]) {
          rig.add(box(THREE, 0.06, 0.08, 0.06, legMat, lx, 0.04, lz));
        }
      }
      break;
    }

    case 'coffee_table': {
      const mat = stdMat(THREE, mc.color || '#3B3B40', 0.5, 0.15);
      g.add(box(THREE, sx, 0.04, sz, mat, 0, sy - 0.02, 0));
      for (const lx of [-sx / 2 + 0.08, sx / 2 - 0.08]) {
        for (const lz of [-sz / 2 + 0.08, sz / 2 - 0.08]) {
          g.add(box(THREE, 0.04, sy - 0.04, 0.04, mat, lx, (sy - 0.04) / 2, lz));
        }
      }
      break;
    }

    case 'plant': {
      const pot = stdMat(THREE, '#E5E2DC', 0.8);
      const leaf = stdMat(THREE, mc.color || '#3F6E44', 0.82);
      const potMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.36, 14), pot);
      potMesh.position.set(0, 0.18, 0);
      potMesh.castShadow = true;
      g.add(potMesh);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.45, 8), stdMat(THREE, '#6B523E', 0.9));
      trunk.position.set(0, 0.52, 0);
      g.add(trunk);
      const crown = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10), leaf);
      crown.position.set(0, 0.80, 0);
      crown.scale.set(1, 1.15, 1);
      crown.castShadow = true;
      g.add(crown);
      break;
    }

    case 'counter': {
      const rig = new THREE.Group();
      rig.rotation.y = Math.PI / 2; // +Z public front -> +X forward
      g.add(rig);
      const frontMat = stdMat(THREE, mc.color || '#4D2994', 0.45);
      const topMat = stdMat(THREE, mc.topColor || '#EFEBE2', 0.4);
      const front = box(THREE, sx, 1.10, 0.40, frontMat, 0, 0.55, 0.20);
      front.name = 'counter_front';
      rig.add(front);
      rig.add(box(THREE, sx + 0.10, 0.03, 0.60, topMat, 0, 1.115, 0.20));
      rig.add(box(THREE, sx, 0.03, 0.60, topMat, 0, 0.735, -0.30));
      rig.add(box(THREE, 0.04, 0.72, 0.58, topMat, -sx / 2 + 0.02, 0.36, -0.30));
      rig.add(box(THREE, 0.04, 0.72, 0.58, topMat, sx / 2 - 0.02, 0.36, -0.30));
      break;
    }

    case 'treadmill': {
      // Built along local +X forward: length = sx (along X), height = sy (along Y), width = sz (along Z).
      // Console & uprights at the +X end; belt top at y = 0.20 m.
      const frame = stdMat(THREE, mc.color || '#2A2A30', 0.45, 0.4);
      const beltMat = stdMat(THREE, '#18181C', 0.85, 0.0);
      const trim = stdMat(THREE, '#B8BAC0', 0.35, 0.6);
      // Deck + belt (top at y = 0.20 m)
      g.add(box(THREE, sx, 0.18, sz, frame, 0, 0.09, 0));
      const belt = box(THREE, sx - 0.16, 0.02, sz - 0.22, beltMat, -0.02, 0.19, 0);
      belt.name = 'treadmill_belt';
      g.add(belt);
      // Front uprights & side handrails (+X is front/console), kept clearly outside the belt width
      for (const [side, label] of [[-1, 'L'], [1, 'R']]) {
        const zOff = side * (sz / 2 - 0.04);
        const up = box(THREE, 0.08, 1.05, 0.06, trim, sx / 2 - 0.18, 0.70, zOff);
        up.name = `treadmill_upright_${label}`;
        g.add(up);
        const rail = box(THREE, 0.62, 0.04, 0.04, trim, sx / 2 - 0.48, 0.96, zOff);
        rail.name = `treadmill_handrail_${label}`;
        g.add(rail);
      }
      // Console bar & screen at +X end
      const consoleBox = box(THREE, 0.08, 0.26, sz - 0.08, frame, sx / 2 - 0.18, 1.24, 0);
      consoleBox.name = 'treadmill_console';
      g.add(consoleBox);
      g.add(box(THREE, 0.015, 0.18, 0.34, stdMat(THREE, '#203048', 0.2, 0.1, { emissive: '#1D3354', emissiveIntensity: 0.4 }), sx / 2 - 0.225, 1.25, 0));
      break;
    }

    case 'bicycle': {
      // Built along local +X forward: length = sx (along X), front wheel at +X, rear trainer at -X.
      const frame = stdMat(THREE, mc.color || '#323640', 0.35, 0.7);
      const tire = stdMat(THREE, '#19191D', 0.85);
      // Rear trainer block
      g.add(box(THREE, 0.28, 0.22, 0.36, frame, -0.45, 0.11, 0));
      // Wheels (lying in XY plane, spinning around Z)
      const fWheel = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.022, 10, 24), tire);
      fWheel.name = 'bicycle_front_wheel';
      fWheel.position.set(0.56, 0.32, 0);
      g.add(fWheel);
      const rWheel = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.022, 10, 24), tire);
      rWheel.name = 'bicycle_rear_wheel';
      rWheel.position.set(-0.45, 0.32, 0);
      g.add(rWheel);
      // Frame tubes
      g.add(box(THREE, 0.035, 0.52, 0.035, frame, -0.18, 0.56, 0)); // seat tube
      const saddle = box(THREE, 0.24, 0.05, 0.14, tire, -0.20, 0.86, 0);
      saddle.name = 'bicycle_saddle';
      g.add(saddle);
      g.add(box(THREE, 0.65, 0.035, 0.035, frame, 0.12, 0.70, 0)); // top tube
      g.add(box(THREE, 0.03, 0.03, 0.44, frame, 0.44, 0.82, 0)); // handlebar
      g.add(box(THREE, 0.035, 0.50, 0.035, frame, 0.48, 0.58, 0)); // fork
      break;
    }

    case 'sliding_glass_door': {
      const frm = stdMat(THREE, mc.color || '#F0F0EC', 0.35, 0.15);
      const gl = glassMat(THREE);
      const ft = 0.07;
      // Outer frame
      g.add(box(THREE, sx, ft, sz, frm, 0, sy - ft / 2, 0));
      g.add(box(THREE, ft, sy, sz, frm, -sx / 2 + ft / 2, sy / 2, 0));
      g.add(box(THREE, ft, sy, sz, frm, sx / 2 - ft / 2, sy / 2, 0));
      // Two sliding glass panels (one offset in Z)
      const pw = (sx - ft * 2) / 2 + 0.04;
      for (const [px, pz] of [[-pw / 2 + 0.02, -0.022], [pw / 2 - 0.02, 0.022]]) {
        g.add(box(THREE, pw, sy - ft, 0.014, gl, px, (sy - ft) / 2, pz));
        g.add(box(THREE, pw, 0.06, 0.03, frm, px, 0.03, pz));
        g.add(box(THREE, pw, 0.06, 0.03, frm, px, sy - ft - 0.03, pz));
        g.add(box(THREE, 0.05, sy - ft, 0.03, frm, px - pw / 2 + 0.025, (sy - ft) / 2, pz));
        g.add(box(THREE, 0.05, sy - ft, 0.03, frm, px + pw / 2 - 0.025, (sy - ft) / 2, pz));
      }
      break;
    }

    case 'double_door': {
      const frm = stdMat(THREE, mc.color || '#F0F0EC', 0.5);
      const handle = stdMat(THREE, '#9A9EA4', 0.25, 0.85);
      g.add(box(THREE, sx, sy, 0.06, frm, 0, sy / 2, 0));
      g.add(box(THREE, 0.008, sy - 0.04, 0.068, stdMat(THREE, '#8A8A88', 0.7), 0, sy / 2, 0));
      g.add(box(THREE, 0.08, 0.025, 0.09, handle, -0.08, 1.0, 0));
      g.add(box(THREE, 0.08, 0.025, 0.09, handle, 0.08, 1.0, 0));
      break;
    }

    case 'window': {
      const frm = stdMat(THREE, mc.color || '#E8E8E4', 0.35);
      const gl = glassMat(THREE);
      const ft = 0.06;
      g.add(box(THREE, sx, ft, sz, frm, 0, ft / 2, 0));
      g.add(box(THREE, sx, ft, sz, frm, 0, sy - ft / 2, 0));
      g.add(box(THREE, ft, sy, sz, frm, -sx / 2 + ft / 2, sy / 2, 0));
      g.add(box(THREE, ft, sy, sz, frm, sx / 2 - ft / 2, sy / 2, 0));
      g.add(box(THREE, 0.04, sy - ft * 2, 0.06, frm, 0, sy / 2, 0));
      g.add(box(THREE, sx - ft * 2, sy - ft * 2, 0.014, gl, 0, sy / 2, 0));
      break;
    }

    case 'curtain_rod': {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, sx, 12), stdMat(THREE, mc.color || '#2A2A2D', 0.35, 0.75));
      rod.rotation.z = Math.PI / 2;
      g.add(rod);
      break;
    }

    case 'curtain': {
      // Pleated sine mesh hanging from top (y = sy) to bottom (y = 0)
      const segsX = Math.max(12, Math.round(sx * 24));
      const geo = new THREE.PlaneGeometry(sx, sy, segsX, 1);
      const pos = geo.attributes.position;
      const pleats = Math.max(4, Math.round(sx / 0.14));
      for (let i = 0; i < pos.count; i++) {
        const u = (pos.getX(i) + sx / 2) / sx;
        pos.setZ(i, Math.sin(u * pleats * Math.PI * 2) * (sz * 0.42));
      }
      geo.computeVertexNormals();
      const mat = stdMat(THREE, mc.color || '#B8B8B4', 0.92, 0, { side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, sy / 2, 0);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
      break;
    }

    case 'downlight': {
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(sx / 2 + 0.015, sx / 2 + 0.015, sy, 16), stdMat(THREE, '#E5E5E2', 0.4, 0.2));
      const emit = new THREE.Mesh(
        new THREE.CylinderGeometry(sx / 2, sx / 2, sy + 0.002, 16),
        new THREE.MeshStandardMaterial({ color: mc.color || '#FFF0DA', emissive: mc.emissive || '#FFF0DA', emissiveIntensity: mc.emissiveIntensity ?? 3.5, roughness: 0.2 })
      );
      g.add(rim, emit);
      break;
    }

    case 'rail':
    case 'clamp':
    case 'strip':
      g.add(box(THREE, sx, sy, sz, stdMat(THREE, mc.color || '#A7A9AC', mc.roughness ?? 0.5, mc.metalness ?? 0.3, mc.opacity !== undefined ? { transparent: true, opacity: mc.opacity } : {}), 0, sy / 2, 0));
      break;

    case 'truss': {
      // Real 30x30 cm lattice box truss: 4 longitudinal chords + diagonals
      const mat = stdMat(THREE, mc.color || '#1C1C1F', 0.45, 0.8);
      const halfY = sy / 2 - 0.02, halfZ = sz / 2 - 0.02;
      for (const cy of [-halfY, halfY]) {
        for (const cz of [-halfZ, halfZ]) {
          g.add(box(THREE, sx, 0.032, 0.032, mat, 0, cy, cz));
        }
      }
      const bays = Math.max(2, Math.round(sx / 0.6));
      for (let i = 0; i <= bays; i++) {
        const bx = -sx / 2 + (sx * i) / bays;
        g.add(box(THREE, 0.022, sy, 0.022, mat, bx, 0, -halfZ));
        g.add(box(THREE, 0.022, sy, 0.022, mat, bx, 0, halfZ));
      }
      break;
    }

    case 'truss_leg': {
      const mat = stdMat(THREE, mc.color || '#1C1C1F', 0.45, 0.8);
      const halfX = sx / 2 - 0.02, halfZ = sz / 2 - 0.02;
      for (const cx of [-halfX, halfX]) {
        for (const cz of [-halfZ, halfZ]) {
          g.add(box(THREE, 0.032, sy, 0.032, mat, cx, sy / 2, cz));
        }
      }
      break;
    }

    case 'stand': {
      const mat = stdMat(THREE, mc.color || '#A7A9AC', 0.4, 0.7);
      g.add(box(THREE, sx, 0.02, sx, mat, 0, 0.01, 0));
      g.add(box(THREE, sz, Math.max(0.05, sy - 0.02), sz, mat, 0, (sy - 0.02) / 2 + 0.02, 0));
      break;
    }

    case 'force_plate': {
      g.add(box(THREE, sx + 0.02, sy, sz + 0.02, stdMat(THREE, mc.frameColor || '#2A2A2D', 0.5, 0.4), 0, sy / 2, 0));
      g.add(box(THREE, sx, sy + 0.002, sz, stdMat(THREE, mc.color || '#C8CCD2', 0.4, 0.35), 0, sy / 2 + 0.001, 0));
      break;
    }

    default:
      g.add(box(THREE, sx, sy, sz, stdMat(THREE, mc.color || '#999999', 0.7), 0, sy / 2, 0));
  }
  return g;
}
