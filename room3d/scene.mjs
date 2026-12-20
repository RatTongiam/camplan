// Pure, deterministic Scene builder for room3d (F17a). Zero DOM, runs in Node & browser.
//
// Coordinate mapping (documented once):
//   camplan room: metres, x = east (right on plan), y = south (down on plan), z = up (ceiling)
//   glTF / room3d: metres, Y up -> [x_gltf, y_gltf, z_gltf] = [x_camplan, z_camplan, y_camplan]
//     +X = east, +Y = up, +Z = south, -Z = north
//   Rotation (F17f): directional assets (human, treadmill, bicycle) face local +X at rotationDeg = 0.
//   Rotating +X around +Y by rotYDeg maps +X -> [cos(rotY), 0, -sin(rotY)].
//   So camplanYawToGltfYDeg(yaw) = (-yaw + 360) % 360 (yaw 0 east -> 0, yaw 90 south -> 270).

const r3 = (v) => Math.round(v * 1000) / 1000;
const r2 = (v) => Math.round(v * 100) / 100;
const r1 = (v) => Math.round(v * 10) / 10;

export function camplanToGltf(x, y, z) {
  return [r3(x), r3(z), r3(y)];
}

export function camplanYawToGltfYDeg(yawDeg = 0, offsetDeg = 0) {
  return r1(((-Number(yawDeg || 0) + offsetDeg) % 360 + 360) % 360);
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function rectsOverlap(a, b) {
  return a[0][0] < b[1][0] && a[1][0] > b[0][0] && a[0][1] < b[1][1] && a[1][1] > b[0][1];
}

function rectContains(rect, x, y) {
  return x >= rect[0][0] && x <= rect[1][0] && y >= rect[0][1] && y <= rect[1][1];
}

const WALL_NAMES = { y0: 'north', yL: 'south', x0: 'west', xW: 'east' };
const OPPOSITE_WALL = { south: 'north', north: 'south', west: 'east', east: 'west' };

function inferWallKey(c, W, L, tol = 0.10) {
  if (c.mount === 'free') return null;
  if (c.wall && WALL_NAMES[c.wall]) return c.wall;
  if (Math.abs(c.y) <= tol) return 'y0';
  if (Math.abs(c.y - L) <= tol) return 'yL';
  if (Math.abs(c.x) <= tol) return 'x0';
  if (Math.abs(c.x - W) <= tol) return 'xW';
  return null;
}

function pickShiftAlongWall(prefStart, width, wallLen, blockedIntervals, minEdge = 0.2) {
  const fits = (s) =>
    s >= minEdge &&
    s + width <= wallLen - minEdge &&
    blockedIntervals.every(([a, b]) => s + width <= a || s >= b);
  if (fits(prefStart)) return r3(prefStart);
  const step = 0.1;
  for (let d = step; d <= wallLen; d += step) {
    if (fits(prefStart - d)) return r3(prefStart - d);
    if (fits(prefStart + d)) return r3(prefStart + d);
  }
  return null;
}

function clusterHeights(list, tol = 0.10) {
  const sorted = [...list].sort((a, b) => a.z - b.z);
  const groups = [];
  for (const c of sorted) {
    const g = groups.find((grp) => Math.abs(c.z - grp.z) <= tol);
    if (g) g.cameras.push(c);
    else groups.push({ z: c.z, cameras: [c] });
  }
  return groups;
}

export function buildScene({ layout, theme, scene = null, options = {} }) {
  const W = r3(layout.room.w);
  const L = r3(layout.room.l);
  const H = r3(layout.room.h);
  const wallT = 0.10;
  const halfT = wallT / 2;
  const mountMode = Math.max(W, L) > theme.mount.truss_min_side_m ? 'truss' : 'rail';
  const trussCfg = theme.mount.truss;
  const railCfg = theme.mount.rail;
  const standCfg = theme.mount.stand;
  const ww = theme.window_wall;
  const lg = theme.lights;
  const cs = theme.control_station;
  const lobbyCfg = theme.lobby;
  const lobbyEnabled = lobbyCfg.enabled !== false && !options.noLobby;
  const lobbyD = r3(Math.max(2.5, lobbyCfg.depth_m || 3.0));
  const curtains = options.curtains || ww.curtains_default || 'closed';
  const showOverlays = Boolean(options.overlays);
  const forcePlatesN = Number(options.forcePlates || 0);

  const walls = [];
  const openings = [];
  const floors = [];
  const ceilings = [];
  const objects = [];
  const meshes = [];
  const lights = [];
  const viewpoints = [];
  const labels = [];
  const warnings = [];
  const mountSummary = [];

  // Exact cameras from layout — NEVER modified
  const cameras = layout.cameras.map((c, i) => {
    const wallKey = inferWallKey(c, W, L);
    const mount = c.mount === 'free' || !wallKey ? 'free' : 'wall';
    return {
      ...c,
      index: c.index ?? i + 1,
      x: r3(c.x),
      y: r3(c.y),
      z: r3(c.z),
      mount,
      wallKey,
      positionGltf: camplanToGltf(c.x, c.y, c.z)
    };
  });
  const wallCams = cameras.filter((c) => c.mount === 'wall');
  const freeCams = cameras.filter((c) => c.mount === 'free');

  const capSrc = layout.capture_area?.rect || [[0, 0], [W, L]];
  const capRect = [[r3(capSrc[0][0]), r3(capSrc[0][1])], [r3(capSrc[1][0]), r3(capSrc[1][1])]];
  const capCx = r3((capRect[0][0] + capRect[1][0]) / 2);
  const capCy = r3((capRect[0][1] + capRect[1][1]) / 2);

  // Openings: sliding glass door on south (doorWall), window row on north (winWall)
  const doorWall = theme.door.wall || 'south';
  const winWall = OPPOSITE_WALL[doorWall] || 'north';
  const doorWallKey = doorWall === 'north' ? 'y0' : doorWall === 'south' ? 'yL' : doorWall === 'west' ? 'x0' : 'xW';
  const winWallKey = winWall === 'north' ? 'y0' : winWall === 'south' ? 'yL' : winWall === 'west' ? 'x0' : 'xW';
  const doorWallLen = doorWall === 'north' || doorWall === 'south' ? W : L;
  const winWallLen = winWall === 'north' || winWall === 'south' ? W : L;
  const along = (c, k) => (k === 'y0' || k === 'yL' ? c.x : c.y);

  const doorW = theme.door.width_m || 2.39;
  const doorH = theme.door.height_m || 2.10;
  const winW = ww.window_width_m || 1.32;
  const winH = ww.window_height_m || 1.74;
  const winSill = ww.sill_m ?? 0.80;
  const winHead = winSill + winH;
  const winGap = ww.gap_m ?? 0.20;

  const blockedDoor = [], blockedWin = [];
  for (const c of wallCams) {
    if (c.wallKey === doorWallKey && c.z < doorH + 0.20) {
      const p = along(c, doorWallKey);
      blockedDoor.push([p - 0.50, p + 0.50]);
    }
    if (c.wallKey === winWallKey && c.z < winHead + 0.20) {
      const p = along(c, winWallKey);
      blockedWin.push([p - 0.50, p + 0.50]);
    }
  }

  let doorStart = pickShiftAlongWall((doorWallLen - doorW) / 2, doorW, doorWallLen, blockedDoor, 0.2);
  if (doorStart === null) {
    doorStart = r3(clamp((doorWallLen - doorW) / 2, 0.2, Math.max(0.2, doorWallLen - doorW - 0.2)));
    warnings.push(`Door overlaps a low camera on the ${doorWall} wall; kept centred.`);
  }
  const doorCenter = r3(doorStart + doorW / 2);

  const targetRowW = winWallLen * (ww.coverage_frac ?? 0.5);
  const maxFitN = Math.max(1, Math.floor((winWallLen - 0.4 + winGap) / (winW + winGap)));
  let nWin = 1, bestDiff = Infinity;
  for (let n = 1; n <= maxFitN; n++) {
    const diff = Math.abs(n * winW + (n - 1) * winGap - targetRowW);
    if (diff < bestDiff) { bestDiff = diff; nWin = n; }
  }
  const winRowW = r3(nWin * winW + (nWin - 1) * winGap);
  let winRowStart = pickShiftAlongWall((winWallLen - winRowW) / 2, winRowW, winWallLen, blockedWin, 0.2);
  if (winRowStart === null) {
    winRowStart = r3(clamp((winWallLen - winRowW) / 2, 0.2, Math.max(0.2, winWallLen - winRowW - 0.2)));
    warnings.push(`Window row overlaps a low camera on the ${winWall} wall; kept centred.`);
  }
  const winRowEnd = r3(winRowStart + winRowW);

  // 4 flat lab walls (x1,y1 -> x2,y2 in camplan room plan metres)
  const labWallDefs = [
    { id: 'wall-north', x1: -halfT, y1: -halfT, x2: W + halfT, y2: -halfT, height: H, thickness: wallT, color: theme.walls.color, room: 'lab' },
    { id: 'wall-east', x1: W + halfT, y1: -halfT, x2: W + halfT, y2: L + halfT, height: H, thickness: wallT, color: theme.walls.color, room: 'lab' },
    { id: 'wall-south', x1: W + halfT, y1: L + halfT, x2: -halfT, y2: L + halfT, height: H, thickness: wallT, color: theme.walls.color, room: 'lab' },
    { id: 'wall-west', x1: -halfT, y1: L + halfT, x2: -halfT, y2: -halfT, height: H, thickness: wallT, color: theme.walls.color, room: 'lab' }
  ];
  walls.push(...labWallDefs);

  floors.push({ id: 'floor-lab', room: 'lab', polygon: [[0, 0], [W, 0], [W, L], [0, L]], y: 0, color: theme.floor.color, roughness: theme.floor.roughness });
  ceilings.push({ id: 'ceiling-lab', room: 'lab', polygon: [[0, 0], [W, 0], [W, L], [0, L]], y: H, color: theme.ceiling.color, roughness: theme.ceiling.roughness });

  // Lab sliding glass door opening & object
  openings.push({ id: 'door-lab', wall: doorWall, type: 'sliding_glass_door', center: doorCenter, width: doorW, height: doorH, elevation: 0 });
  objects.push({
    id: 'DOOR lab',
    asset: 'sliding_glass_door',
    position: camplanToGltf(doorCenter, L + halfT, 0),
    rotationDeg: 0,
    size: [doorW, doorH, wallT + 0.04],
    material: { color: '#F0F0EC', roughness: 0.35 }
  });

  // Window row + pleated curtains
  for (let i = 0; i < nWin; i++) {
    const cx = r3(winRowStart + i * (winW + winGap) + winW / 2);
    openings.push({ id: `win-${i + 1}`, wall: winWall, type: 'window', center: cx, width: winW, height: winH, elevation: winSill });
    objects.push({
      id: `WINDOW ${i + 1}`,
      asset: 'window',
      position: camplanToGltf(cx, -halfT, winSill),
      rotationDeg: 0,
      size: [winW, winH, wallT + 0.04],
      material: { color: '#E8E8E4', roughness: 0.3 }
    });
  }

  const rodZ = r3(Math.min(winHead + 0.15, H - 0.04));
  const rodStart = r3(Math.max(0.04, winRowStart - 0.30));
  const rodEnd = r3(Math.min(W - 0.04, winRowEnd + 0.30));
  const rodSpan = r3(rodEnd - rodStart);
  const panelElev = 0.01;
  const panelH = r3(Math.max(0.10, rodZ - panelElev));
  objects.push({
    id: 'CURTAIN rod',
    asset: 'curtain_rod',
    position: camplanToGltf((rodStart + rodEnd) / 2, 0.12, rodZ),
    rotationDeg: 0,
    size: [rodSpan, 0.024, 0.024],
    material: { color: ww.rod_color, roughness: 0.4, metalness: 0.6 }
  });
  const curtainInfo = { rodZ, panelElevation: panelElev, panelHeight: panelH, panelTop: r3(panelElev + panelH), mode: curtains };
  if (curtains === 'open') {
    const pw = 0.55;
    objects.push({ id: 'CURTAIN left', asset: 'curtain', position: camplanToGltf(rodStart + pw / 2, 0.12, panelElev), rotationDeg: 0, size: [pw, panelH, 0.10], material: { color: ww.curtain_color, roughness: 0.9 } });
    objects.push({ id: 'CURTAIN right', asset: 'curtain', position: camplanToGltf(rodEnd - pw / 2, 0.12, panelElev), rotationDeg: 0, size: [pw, panelH, 0.10], material: { color: ww.curtain_color, roughness: 0.9 } });
  } else {
    const count = Math.max(1, Math.ceil(rodSpan / 1.8));
    const pw = r3(rodSpan / count);
    for (let i = 0; i < count; i++) {
      objects.push({ id: `CURTAIN ${i + 1}`, asset: 'curtain', position: camplanToGltf(rodStart + (i + 0.5) * pw, 0.12, panelElev), rotationDeg: 0, size: [pw, panelH, 0.10], material: { color: ww.curtain_color, roughness: 0.9 } });
    }
  }

  // Capture border tape
  const bw = theme.floor.capture_border.width_m;
  const [[cx0, cy0], [cx1, cy1]] = capRect;
  objects.push({ id: 'CAPTURE BORDER N', asset: 'strip', position: camplanToGltf((cx0 + cx1) / 2, cy0 - bw / 2, 0), rotationDeg: 0, size: [cx1 - cx0 + 2 * bw, 0.003, bw], material: { color: theme.floor.capture_border.color, roughness: 0.8 } });
  objects.push({ id: 'CAPTURE BORDER S', asset: 'strip', position: camplanToGltf((cx0 + cx1) / 2, cy1 + bw / 2, 0), rotationDeg: 0, size: [cx1 - cx0 + 2 * bw, 0.003, bw], material: { color: theme.floor.capture_border.color, roughness: 0.8 } });
  objects.push({ id: 'CAPTURE BORDER W', asset: 'strip', position: camplanToGltf(cx0 - bw / 2, (cy0 + cy1) / 2, 0), rotationDeg: 0, size: [bw, 0.003, cy1 - cy0], material: { color: theme.floor.capture_border.color, roughness: 0.8 } });
  objects.push({ id: 'CAPTURE BORDER E', asset: 'strip', position: camplanToGltf(cx1 + bw / 2, (cy0 + cy1) / 2, 0), rotationDeg: 0, size: [bw, 0.003, cy1 - cy0], material: { color: theme.floor.capture_border.color, roughness: 0.8 } });

  // Mounts: rails / truss / floor stands
  const rails = [];
  const trussLegs = [];
  let trussZ = null;
  if (mountMode === 'rail') {
    const byWall = { y0: [], yL: [], x0: [], xW: [] };
    for (const c of wallCams) if (byWall[c.wallKey]) byWall[c.wallKey].push(c);
    for (const [wKey, list] of Object.entries(byWall)) {
      if (!list.length) continue;
      for (const grp of clusterHeights(list, 0.10)) {
        const z = r3(grp.z);
        const wName = WALL_NAMES[wKey];
        const sec = railCfg.section_m, st = railCfg.standoff_m;
        rails.push({ wall: wKey, wallName: wName, z, cameras: grp.cameras.map((c) => c.index) });
        if (wKey === 'y0') objects.push({ id: `RAIL ${wName} ${z.toFixed(2)}`, asset: 'rail', position: camplanToGltf(W / 2, st + sec / 2, z), rotationDeg: 0, size: [W, sec, sec], material: { color: railCfg.color, roughness: 0.4, metalness: 0.7 } });
        if (wKey === 'yL') objects.push({ id: `RAIL ${wName} ${z.toFixed(2)}`, asset: 'rail', position: camplanToGltf(W / 2, L - st - sec / 2, z), rotationDeg: 0, size: [W, sec, sec], material: { color: railCfg.color, roughness: 0.4, metalness: 0.7 } });
        if (wKey === 'x0') objects.push({ id: `RAIL ${wName} ${z.toFixed(2)}`, asset: 'rail', position: camplanToGltf(st + sec / 2, L / 2, z), rotationDeg: 90, size: [L, sec, sec], material: { color: railCfg.color, roughness: 0.4, metalness: 0.7 } });
        if (wKey === 'xW') objects.push({ id: `RAIL ${wName} ${z.toFixed(2)}`, asset: 'rail', position: camplanToGltf(W - st - sec / 2, L / 2, z), rotationDeg: 90, size: [L, sec, sec], material: { color: railCfg.color, roughness: 0.4, metalness: 0.7 } });
        mountSummary.push(`rail ${wName} ${z.toFixed(2)} m: ${grp.cameras.map((c) => `C${c.index}`).join(' ')}`);
        for (const c of grp.cameras) {
          objects.push({ id: `CLAMP C${c.index}`, asset: 'clamp', position: camplanToGltf(c.x, c.y, c.z), rotationDeg: 0, size: [0.06, 0.06, 0.06], material: { color: railCfg.clamp_color, roughness: 0.5, metalness: 0.5 } });
        }
      }
    }
  } else {
    const ins = trussCfg.inset_m, sec = trussCfg.section_m, hs = sec / 2;
    const tx0 = ins, ty0 = ins, tx1 = W - ins, ty1 = L - ins;
    const maxCamZ = wallCams.length ? Math.max(...wallCams.map((c) => c.z)) : H - 0.55;
    trussZ = r3(Math.min(maxCamZ + 0.15, H - 0.05));
    objects.push({ id: 'TRUSS north', asset: 'truss', position: camplanToGltf((tx0 + tx1) / 2, ty0, trussZ + hs), rotationDeg: 0, size: [tx1 - tx0 + sec, sec, sec], material: { color: trussCfg.color, roughness: 0.45, metalness: 0.8 } });
    objects.push({ id: 'TRUSS south', asset: 'truss', position: camplanToGltf((tx0 + tx1) / 2, ty1, trussZ + hs), rotationDeg: 0, size: [tx1 - tx0 + sec, sec, sec], material: { color: trussCfg.color, roughness: 0.45, metalness: 0.8 } });
    objects.push({ id: 'TRUSS west', asset: 'truss', position: camplanToGltf(tx0, (ty0 + ty1) / 2, trussZ + hs), rotationDeg: 90, size: [ty1 - ty0 - sec, sec, sec], material: { color: trussCfg.color, roughness: 0.45, metalness: 0.8 } });
    objects.push({ id: 'TRUSS east', asset: 'truss', position: camplanToGltf(tx1, (ty0 + ty1) / 2, trussZ + hs), rotationDeg: 90, size: [ty1 - ty0 - sec, sec, sec], material: { color: trussCfg.color, roughness: 0.45, metalness: 0.8 } });
    const legPos = (a, b) => {
      const segs = Math.max(1, Math.ceil((b - a) / trussCfg.leg_spacing_max_m));
      return Array.from({ length: segs + 1 }, (_, i) => r3(a + ((b - a) * i) / segs));
    };
    const seen = new Set();
    const addLeg = (lx, ly) => {
      const k = `${r2(lx)}:${r2(ly)}`;
      if (seen.has(k)) return;
      seen.add(k);
      let sx = lx, sy = ly;
      if (rectContains(capRect, sx, sy)) {
        sx = lx < capCx ? Math.min(lx, capRect[0][0] - hs - 0.05) : Math.max(lx, capRect[1][0] + hs + 0.05);
      }
      sx = r3(clamp(sx, hs, W - hs));
      sy = r3(clamp(sy, hs, L - hs));
      trussLegs.push([sx, sy]);
      objects.push({ id: `TRUSS LEG ${trussLegs.length}`, asset: 'truss_leg', position: camplanToGltf(sx, sy, 0), rotationDeg: 0, size: [sec, trussZ, sec], material: { color: trussCfg.color, roughness: 0.45, metalness: 0.8 } });
    };
    for (const x of legPos(tx0, tx1)) { addLeg(x, ty0); addLeg(x, ty1); }
    for (const y of legPos(ty0, ty1)) { addLeg(tx0, y); addLeg(tx1, y); }
    mountSummary.push(`truss: ${wallCams.length} cameras`);
  }

  for (const c of freeCams) {
    objects.push({ id: `STAND C${c.index}`, asset: 'stand', position: camplanToGltf(c.x, c.y, 0), rotationDeg: 0, size: [standCfg.base_m, c.z, standCfg.section_m], material: { color: standCfg.color, roughness: 0.4, metalness: 0.7 } });
  }
  if (freeCams.length) mountSummary.push(`stand: ${freeCams.map((c) => `C${c.index}`).join(' ')}`);

  // Camera bodies + FOV overlays (hidden by default)
  const bodyMeta = layout.camera_body_mm || { w: 70, h: 70, d: 60 };
  for (const c of cameras) {
    meshes.push({
      id: `CAM C${c.index}`,
      type: 'camera_body',
      overlay: false,
      position: c.positionGltf,
      yaw_deg: c.yaw_deg,
      pitch_deg: c.pitch_deg,
      roll_deg: c.roll_deg || 0,
      body: bodyMeta,
      bodyColor: theme.cameras.body_color,
      lensColor: theme.cameras.lens_color
    });
    meshes.push({
      id: `OVERLAY FOV C${c.index}`,
      type: 'fov_pyramid',
      overlay: true,
      visible: showOverlays,
      position: c.positionGltf,
      yaw_deg: c.yaw_deg,
      pitch_deg: c.pitch_deg,
      roll_deg: c.roll_deg || 0,
      fov_deg: c.fov_deg,
      length: theme.overlays.fov_length_m,
      color: theme.overlays.fov_color,
      alpha: theme.overlays.fov_alpha
    });
    labels.push({ text: `C${c.index}`, position: [r3(c.x), r3(c.y)], room: 'lab' });
  }

  // Downlight grid + matching rectangular area light per downlight
  const gridCoords = (len) => {
    const usable = Math.max(0, len - 2 * lg.edge_m);
    const n = Math.max(1, Math.round(usable / lg.spacing_m) + 1);
    if (n === 1) return [r3(len / 2)];
    return Array.from({ length: n }, (_, i) => r3(lg.edge_m + (usable * i) / (n - 1)));
  };
  const addDownlight = (id, x, y) => {
    objects.push({ id, asset: 'downlight', position: camplanToGltf(x, y, H - 0.005), rotationDeg: 0, size: [lg.disc_radius_m * 2, 0.01, lg.disc_radius_m * 2], material: { color: lg.color_hex, emissive: lg.color_hex, emissiveIntensity: 3.5 } });
    lights.push({ id: `AREA ${id}`, type: 'area', position: camplanToGltf(x, y, H - 0.02), size: [lg.area_size_m, lg.area_size_m], tempK: lg.color_temp_k, color: lg.color_hex, power: lg.power });
  };
  let lightIdx = 0;
  for (const x of gridCoords(W)) {
    for (const y of gridCoords(L)) {
      if (cameras.some((c) => Math.hypot(c.x - x, c.y - y) < lg.camera_clearance_m)) continue;
      if (mountMode === 'truss') {
        const hs = trussCfg.section_m / 2 + 0.05, ins = trussCfg.inset_m;
        const onH = (Math.abs(y - ins) <= hs || Math.abs(y - (L - ins)) <= hs) && x >= ins - hs && x <= W - ins + hs;
        const onV = (Math.abs(x - ins) <= hs || Math.abs(x - (W - ins)) <= hs) && y >= ins - hs && y <= L - ins + hs;
        if (onH || onV) continue;
      }
      addDownlight(`LIGHT ${++lightIdx}`, x, y);
    }
  }

  // Mannequin scene or default standing subject at capture centre (placed before corner desk selection)
  const heroPos = [r3(W - 0.60), r3(L - 0.60), 1.65];
  let lookX = capCx, lookY = capCy;
  let subjectInfo = { active: false, mode: 'default', x: capCx, y: capCy, yaw: 0, height: 1.70, elevation: 0 };
  let equipClearance = [[capCx - 0.5, capCy - 0.5], [capCx + 0.5, capCy + 0.5]];
  let subjFwdVec = [1, 0];

  if (scene && scene.on) {
    const mode = scene.mode || 'static';
    const sx = scene.x !== null && scene.x !== undefined ? r3(clamp(scene.x, 0, W)) : r3(W / 2);
    const sy = scene.y !== null && scene.y !== undefined ? r3(clamp(scene.y, 0, L)) : r3(L / 2);
    const yawDeg = Number(scene.yaw || 0);
    const yawRad = (yawDeg * Math.PI) / 180;
    const fx = Math.cos(yawRad), fy = Math.sin(yawRad);
    const rx = -fy, ry = fx;
    subjFwdVec = [fx, fy];
    const h = r3(clamp(scene.h || 1.70, 1.4, 2.0));
    const rotY = camplanYawToGltfYDeg(yawDeg);
    let subjX = sx, subjY = sy, subjElev = 0, pose = mode === 'static' ? (scene.pose === 'T' ? 'T' : 'static') : mode;

    const eqBox = (backM, frontM, sideM) => {
      // Asymmetrical clearance: backM behind -fx, frontM ahead of +fx, sideM to +/-rx
      const pts = [
        [sx - fx * backM - rx * sideM, sy - fy * backM - ry * sideM],
        [sx + fx * frontM - rx * sideM, sy + fy * frontM - ry * sideM],
        [sx + fx * frontM + rx * sideM, sy + fy * frontM + ry * sideM],
        [sx - fx * backM + rx * sideM, sy - fy * backM + ry * sideM]
      ];
      return [
        [r3(Math.min(...pts.map((p) => p[0]))), r3(Math.min(...pts.map((p) => p[1])))],
        [r3(Math.max(...pts.map((p) => p[0]))), r3(Math.max(...pts.map((p) => p[1])))]
      ];
    };

    if (mode === 'walk') {
      const len = Math.min(6.0, Math.max(0.5, Math.min(W, L) - 0.2));
      objects.push({ id: 'SCENE walkway', asset: 'strip', position: camplanToGltf(sx, sy, 0), rotationDeg: rotY, size: [0.90, 0.003, len], material: { color: theme.floor.capture_border.color, roughness: 0.85, opacity: theme.scene.walkway_alpha } });
      equipClearance = eqBox(len / 2, len / 2, 0.55);
    } else if (mode === 'treadmill' && scene.equip !== false) {
      objects.push({ id: 'TREADMILL', asset: 'treadmill', position: camplanToGltf(sx, sy, 0), rotationDeg: rotY, size: [1.90, 1.38, 0.85], material: { color: theme.scene.treadmill_color, roughness: 0.45 } });
      subjElev = theme.scene.treadmill_belt_m ?? 0.20;
      subjX = r3(clamp(sx - fx * 0.15, 0, W));
      subjY = r3(clamp(sy - fy * 0.15, 0, L));
      // Treadmill + 0.5 m clearance at back end (-X) and sides; console end (+X) stays tight
      equipClearance = eqBox(1.90 / 2 + 0.5, 1.90 / 2, 0.85 / 2 + 0.5);
    } else if (mode === 'cycle' && scene.equip !== false) {
      objects.push({ id: 'BICYCLE', asset: 'bicycle', position: camplanToGltf(sx, sy, 0), rotationDeg: rotY, size: [1.55, 1.05, 0.50], material: { color: theme.scene.bicycle_color, roughness: 0.4, metalness: 0.6 } });
      subjX = r3(clamp(sx + rx * 0.65, 0.2, W - 0.2));
      subjY = r3(clamp(sy + ry * 0.65, 0.2, L - 0.2));
      pose = 'static';
      equipClearance = eqBox(1.55 / 2 + 0.4, 1.55 / 2 + 0.2, 0.50 / 2 + 0.6);
    } else if (mode === 'golf') {
      objects.push({ id: 'GOLF MAT', asset: 'strip', position: camplanToGltf(sx, sy, 0), rotationDeg: rotY, size: [1.50, 0.01, 1.50], material: { color: theme.scene.golf_mat_color, roughness: 0.9 } });
      equipClearance = eqBox(0.85, 0.85, 0.85);
    }

    objects.push({ id: 'SUBJECT', asset: 'human', pose, height: h, position: camplanToGltf(subjX, subjY, subjElev), rotationDeg: rotY, material: { color: theme.subject.color, accentColor: theme.subject.accent_color, roughness: 0.72 } });
    lookX = sx;
    lookY = sy;
    subjectInfo = { active: true, mode, x: subjX, y: subjY, centerX: sx, centerY: sy, yaw: yawDeg, rotationDeg: rotY, height: h, elevation: subjElev };
  } else {
    const faceHero = r1(((Math.atan2(-(heroPos[1] - capCy), heroPos[0] - capCx) * 180) / Math.PI + 360) % 360);
    subjFwdVec = [heroPos[0] - capCx, heroPos[1] - capCy];
    const fl = Math.hypot(subjFwdVec[0], subjFwdVec[1]) || 1;
    subjFwdVec = [subjFwdVec[0] / fl, subjFwdVec[1] / fl];
    objects.push({ id: 'SUBJECT', asset: 'human', pose: 'static', height: 1.70, position: camplanToGltf(capCx, capCy, 0), rotationDeg: faceHero, material: { color: theme.subject.color, accentColor: theme.subject.accent_color, roughness: 0.72 } });
  }

  // Force plates
  const fp = theme.force_plate;
  const fpBoxes = [];
  if (forcePlatesN > 0) {
    const totalW = forcePlatesN * fp.w_m + (forcePlatesN - 1) * 0.01;
    for (let i = 0; i < forcePlatesN; i++) {
      const fx = capCx - totalW / 2 + i * (fp.w_m + 0.01) + fp.w_m / 2;
      objects.push({ id: `FORCE PLATE ${i + 1}`, asset: 'force_plate', position: camplanToGltf(fx, capCy, 0), rotationDeg: 0, size: [fp.w_m, 0.005, fp.l_m], material: { color: fp.color, frameColor: fp.frame_color, roughness: 0.45, metalness: 0.3 } });
      fpBoxes.push([[fx - fp.w_m / 2, capCy - fp.l_m / 2], [fx + fp.w_m / 2, capCy + fp.l_m / 2]]);
    }
  }

  // Control station corner selection (F17h):
  // Try all 8 placements (4 corners x 2 walls). If none fits with theme depth, try shallower 0.60 m desk before fallback.
  const deskW = cs.desk_w_m, deskH = cs.desk_h_m, gap = 0.02;
  const doorPath = [[doorCenter - doorW / 2, L - 1.20], [doorCenter + doorW / 2, L]];

  const buildCandidates = (dD) => {
    const raw = [
      // Back against north/south walls (long side along X)
      { name: 'SW-south', deskX: r3(gap + deskW / 2), deskY: r3(L - gap - dD / 2), deskRot: 90, opRot: 270, opX: r3(gap + deskW / 2 + 0.12), opY: r3(L - gap - dD - 0.28), monOffset: (m) => [r3(gap + deskW / 2 + 0.12 + m), r3(L - gap - 0.16)], kbPos: () => [r3(gap + deskW / 2 + 0.12), r3(L - gap - dD / 2 - 0.18)], bounds: [[gap, r3(L - gap - dD)], [r3(gap + deskW), r3(L - gap)]] },
      { name: 'SE-south', deskX: r3(W - gap - deskW / 2), deskY: r3(L - gap - dD / 2), deskRot: 90, opRot: 270, opX: r3(W - gap - deskW / 2 - 0.12), opY: r3(L - gap - dD - 0.28), monOffset: (m) => [r3(W - gap - deskW / 2 - 0.12 + m), r3(L - gap - 0.16)], kbPos: () => [r3(W - gap - deskW / 2 - 0.12), r3(L - gap - dD / 2 - 0.18)], bounds: [[r3(W - gap - deskW), r3(L - gap - dD)], [r3(W - gap), r3(L - gap)]] },
      { name: 'NW-north', deskX: r3(gap + deskW / 2), deskY: r3(gap + dD / 2), deskRot: 270, opRot: 90, opX: r3(gap + deskW / 2 + 0.12), opY: r3(gap + dD + 0.28), monOffset: (m) => [r3(gap + deskW / 2 + 0.12 + m), r3(gap + 0.16)], kbPos: () => [r3(gap + deskW / 2 + 0.12), r3(gap + dD / 2 + 0.18)], bounds: [[gap, gap], [r3(gap + deskW), r3(gap + dD)]] },
      { name: 'NE-north', deskX: r3(W - gap - deskW / 2), deskY: r3(gap + dD / 2), deskRot: 270, opRot: 90, opX: r3(W - gap - deskW / 2 - 0.12), opY: r3(gap + dD + 0.28), monOffset: (m) => [r3(W - gap - deskW / 2 - 0.12 + m), r3(gap + 0.16)], kbPos: () => [r3(W - gap - deskW / 2 - 0.12), r3(gap + dD / 2 + 0.18)], bounds: [[r3(W - gap - deskW), gap], [r3(W - gap), r3(gap + dD)]] },
      // Back against west/east walls (long side along Y)
      { name: 'SW-west', deskX: r3(gap + dD / 2), deskY: r3(L - gap - deskW / 2), deskRot: 0, opRot: 180, opX: r3(gap + dD + 0.28), opY: r3(L - gap - deskW / 2 - 0.12), monOffset: (m) => [r3(gap + 0.16), r3(L - gap - deskW / 2 - 0.12 + m)], kbPos: () => [r3(gap + dD / 2 + 0.18), r3(L - gap - deskW / 2 - 0.12)], bounds: [[gap, r3(L - gap - deskW)], [r3(gap + dD), r3(L - gap)]] },
      { name: 'NW-west', deskX: r3(gap + dD / 2), deskY: r3(gap + deskW / 2), deskRot: 0, opRot: 180, opX: r3(gap + dD + 0.28), opY: r3(gap + deskW / 2 + 0.12), monOffset: (m) => [r3(gap + 0.16), r3(gap + deskW / 2 + 0.12 + m)], kbPos: () => [r3(gap + dD / 2 + 0.18), r3(gap + deskW / 2 + 0.12)], bounds: [[gap, gap], [r3(gap + dD), r3(gap + deskW)]] },
      { name: 'SE-east', deskX: r3(W - gap - dD / 2), deskY: r3(L - gap - deskW / 2), deskRot: 180, opRot: 0, opX: r3(W - gap - dD - 0.28), opY: r3(L - gap - deskW / 2 - 0.12), monOffset: (m) => [r3(W - gap - 0.16), r3(L - gap - deskW / 2 - 0.12 + m)], kbPos: () => [r3(W - gap - dD / 2 - 0.18), r3(L - gap - deskW / 2 - 0.12)], bounds: [[r3(W - gap - dD), r3(L - gap - deskW)], [r3(W - gap), r3(L - gap)]] },
      { name: 'NE-east', deskX: r3(W - gap - dD / 2), deskY: r3(gap + deskW / 2), deskRot: 180, opRot: 0, opX: r3(W - gap - dD - 0.28), opY: r3(gap + deskW / 2 + 0.12), monOffset: (m) => [r3(W - gap - 0.16), r3(gap + deskW / 2 + 0.12 + m)], kbPos: () => [r3(W - gap - dD / 2 - 0.18), r3(gap + deskW / 2 + 0.12)], bounds: [[r3(W - gap - dD), gap], [r3(W - gap), r3(gap + deskW)]] }
    ];
    return raw.map((c) => {
      const opBounds = [[r3(c.opX - 0.28), r3(c.opY - 0.28)], [r3(c.opX + 0.28), r3(c.opY + 0.28)]];
      const fullBounds = [[Math.min(c.bounds[0][0], opBounds[0][0]), Math.min(c.bounds[0][1], opBounds[0][1])], [Math.max(c.bounds[1][0], opBounds[1][0]), Math.max(c.bounds[1][1], opBounds[1][1])]];
      const hitsDoor = rectsOverlap(fullBounds, doorPath);
      const hitsEquip = rectsOverlap(fullBounds, equipClearance);
      const hitsFp = fpBoxes.some((b) => rectsOverlap(fullBounds, b));
      const distSubj = Math.hypot(c.deskX - lookX, c.deskY - lookY);
      const distDoor = Math.hypot(c.deskX - doorCenter, c.deskY - L);
      const toOpX = c.opX - lookX, toOpY = c.opY - lookY;
      const toOpLen = Math.hypot(toOpX, toOpY) || 1;
      const canSeeFrontOrSide = (toOpX * subjFwdVec[0] + toOpY * subjFwdVec[1]) / toOpLen >= -0.35;
      const reasons = [];
      if (hitsDoor) reasons.push('door');
      if (hitsEquip) reasons.push('equip');
      if (hitsFp) reasons.push('forcePlate');
      return { ...c, deskD: dD, opBounds, fullBounds, valid: reasons.length === 0, reasons, hitsDoor, hitsEquip, hitsFp, distSubj: r3(distSubj), distDoor: r3(distDoor), canSeeFrontOrSide };
    });
  };

  let allCandidates = buildCandidates(cs.desk_d_m);
  let validCorners = allCandidates.filter((c) => c.valid);
  if (!validCorners.length && cs.desk_d_m > 0.60) {
    const shallow = buildCandidates(0.60);
    const shallowValid = shallow.filter((c) => c.valid);
    if (shallowValid.length) {
      allCandidates = shallow;
      validCorners = shallowValid;
    }
  }
  const pool = validCorners.length ? validCorners : allCandidates;
  pool.sort((a, b) =>
    (Math.abs(b.distSubj - a.distSubj) > 0.15 ? b.distSubj - a.distSubj :
      (b.canSeeFrontOrSide !== a.canSeeFrontOrSide ? (b.canSeeFrontOrSide ? 1 : -1) : b.distDoor - a.distDoor))
  );
  const chosen = pool[0];
  const { deskX, deskY, deskD, deskRot: deskAngleDeg, opRot, opX, opY, monOffset, kbPos, bounds: deskBounds } = chosen;
  const deskCandidatesDebug = allCandidates.map((c) => ({ name: c.name, deskD: c.deskD, valid: c.valid, reasons: c.reasons, distSubj: c.distSubj }));

  if (rectsOverlap(deskBounds, capRect)) {
    warnings.push('Control desk is inside the capture area (normal for small rooms). Keep reflective items covered and mask it in Motive if needed.');
  }
  if (chosen.hitsEquip) warnings.push('Control desk overlaps the subject equipment clearance.');
  if (chosen.hitsFp) warnings.push('Control desk overlaps a force-plate slot.');

  objects.push({ id: 'DESK', asset: 'desk', position: camplanToGltf(deskX, deskY, 0), rotationDeg: deskAngleDeg, size: [deskW, deskH, deskD], material: { color: cs.desk_color, frameColor: cs.frame_color, roughness: 0.55 } });
  for (let m = 0; m < (cs.monitors || 2); m++) {
    const shift = (m - ((cs.monitors || 2) - 1) / 2) * 0.56;
    const [mx, my] = monOffset(shift);
    objects.push({ id: `MONITOR ${m + 1}`, asset: 'monitor', position: camplanToGltf(mx, my, deskH), rotationDeg: deskAngleDeg, size: [0.54, 0.42, 0.16], material: { color: '#1F1F24', roughness: 0.4 } });
  }
  const [kx, ky] = kbPos();
  objects.push({ id: 'KEYBOARD', asset: 'keyboard', position: camplanToGltf(kx, ky, deskH), rotationDeg: deskAngleDeg, size: [0.42, 0.02, 0.14], material: { color: '#2B2B30', roughness: 0.6 } });
  // Chair and operator share the EXACT SAME (x, y) and rotationDeg (F17g).
  objects.push({ id: 'CHAIR operator', asset: 'chair', position: camplanToGltf(opX, opY, 0), rotationDeg: opRot, size: [0.58, 0.96, 0.58], material: { color: cs.chair_color, roughness: 0.7 } });
  objects.push({ id: 'OPERATOR', asset: 'human', pose: 'seated', height: 1.72, position: camplanToGltf(opX, opY, 0), rotationDeg: opRot, material: { color: cs.operator_color, accentColor: theme.subject.accent_color, roughness: 0.75 } });

  // Viewpoints
  viewpoints.push(
    { name: 'Hero', position: camplanToGltf(heroPos[0], heroPos[1], heroPos[2]), target: camplanToGltf(lookX, lookY, 1.0), fov: 62 },
    { name: 'Operator', position: camplanToGltf(clamp(opX - 0.35, 0.35, W - 0.35), clamp(opY - 0.75, 0.35, L - 0.35), 1.45), target: camplanToGltf(lookX, lookY, 1.0), fov: 62 },
    { name: 'Overview', position: camplanToGltf(W - 0.40, 0.40, H - 0.30), target: camplanToGltf(lookX, lookY, 0.9), fov: 70 }
  );

  // Lobby (F14g)
  let lobbyInfo = { enabled: false };
  if (lobbyEnabled) {
    walls.push(
      { id: 'wall-lobby-east', x1: W + halfT, y1: L + halfT, x2: W + halfT, y2: L + lobbyD + halfT, height: H, thickness: wallT, color: lobbyCfg.wall_color, room: 'lobby' },
      { id: 'wall-lobby-south', x1: W + halfT, y1: L + lobbyD + halfT, x2: -halfT, y2: L + lobbyD + halfT, height: H, thickness: wallT, color: lobbyCfg.wall_color, room: 'lobby' },
      { id: 'wall-lobby-west', x1: -halfT, y1: L + lobbyD + halfT, x2: -halfT, y2: L + halfT, height: H, thickness: wallT, color: lobbyCfg.wall_color, room: 'lobby' }
    );
    floors.push({ id: 'floor-lobby', room: 'lobby', polygon: [[0, L], [W, L], [W, L + lobbyD], [0, L + lobbyD]], y: 0, color: lobbyCfg.floor_color, roughness: 0.75 });
    ceilings.push({ id: 'ceiling-lobby', room: 'lobby', polygon: [[0, L], [W, L], [W, L + lobbyD], [0, L + lobbyD]], y: H, color: lobbyCfg.ceiling_color, roughness: 0.95 });

    const entW = lobbyCfg.entrance_width_m;
    const entCenter = r3(clamp(doorCenter + 0.2, 1.2 + entW / 2 + 0.1, W - entW / 2 - 0.2));
    openings.push({ id: 'door-entrance', wall: 'lobby-south', type: 'double_door', center: entCenter, width: entW, height: 2.08, elevation: 0 });
    objects.push({ id: 'DOOR entrance', asset: 'double_door', position: camplanToGltf(entCenter, L + lobbyD + halfT, 0), rotationDeg: 0, size: [entW, 2.08, wallT + 0.04], material: { color: '#F0F0EC', roughness: 0.5 } });

    const cyMid = r3(L + lobbyD / 2);
    objects.push({ id: 'LOBBY counter', asset: 'counter', position: camplanToGltf(1.0, cyMid, 0), rotationDeg: 0, size: [1.80, 1.13, 1.10], material: { color: lobbyCfg.counter_color, topColor: lobbyCfg.counter_top_color, roughness: 0.45 } });
    labels.push({ text: 'PRIMA MOTION', position: [1.70, cyMid], room: 'lobby' });
    if (lobbyCfg.receptionist !== false) {
      objects.push({ id: 'CHAIR receptionist', asset: 'chair', position: camplanToGltf(0.68, cyMid, 0), rotationDeg: 0, size: [0.58, 0.96, 0.58], material: { color: cs.chair_color, roughness: 0.7 } });
      objects.push({ id: 'RECEPTIONIST', asset: 'human', pose: 'seated', height: 1.70, position: camplanToGltf(0.68, cyMid, 0), rotationDeg: 0, material: { color: cs.operator_color, accentColor: lobbyCfg.counter_color, roughness: 0.75 } });
    }

    const sofaY = r3(cyMid + 0.18);
    objects.push({ id: 'LOBBY sofa', asset: 'sofa', position: camplanToGltf(W - 0.37, sofaY, 0), rotationDeg: 180, size: [2.23, 0.88, 0.74], material: { color: lobbyCfg.sofa_color, roughness: 0.88 } });
    objects.push({ id: 'LOBBY table', asset: 'coffee_table', position: camplanToGltf(W - 1.19, sofaY, 0), rotationDeg: 90, size: [1.10, 0.42, 0.50], material: { color: lobbyCfg.table_color, roughness: 0.5 } });
    objects.push({ id: 'LOBBY plant', asset: 'plant', position: camplanToGltf(W - 0.35, L + 0.30, 0), rotationDeg: 0, size: [0.50, 1.05, 0.50], material: { color: lobbyCfg.plant_color, roughness: 0.85 } });

    const clearPathM = r3((W - 1.44) - 1.55);
    if (clearPathM < 1.2) warnings.push(`lobby clear path is ${Math.round(clearPathM * 100)} cm (< 120 cm)`);

    for (const x of gridCoords(W)) {
      for (const y of gridCoords(lobbyD)) addDownlight(`LIGHT ${++lightIdx}`, x, L + y);
    }

    viewpoints.push({ name: 'Lobby', position: camplanToGltf(entCenter, L + lobbyD - 0.25, 1.60), target: camplanToGltf(doorCenter, L, 1.20), fov: 65 });
    lobbyInfo = { enabled: true, depthM: lobbyD, bounds: [[0, L], [W, L + lobbyD]], clearPathM };
  }

  return {
    meta: { generator: 'camplan-room3d', units: 'metres', upAxis: 'Y', shareUrl: layout.share_url || '' },
    room: { w: W, l: L, h: H },
    mountMode,
    mountSummary,
    rails,
    trussZ,
    trussLegs,
    captureRect: capRect,
    cameras,
    desk: { x: deskX, y: deskY, angleDeg: deskAngleDeg, bounds: deskBounds },
    curtainInfo,
    subject: subjectInfo,
    lobby: lobbyInfo,
    walls,
    openings,
    floors,
    ceilings,
    objects,
    meshes,
    lights,
    viewpoints,
    labels,
    warnings,
    debug: { deskCandidates: deskCandidatesDebug, chosenDesk: chosen.name, equipClearance }
  };
}
