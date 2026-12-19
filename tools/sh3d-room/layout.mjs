// Pure layout generator for Sweet Home 3D motion analysis lab (F14e).
// Zero network / FS side effects; identical input always produces identical batches JSON.
// Reproduces exact camera positions/heights/aims from a camplan share link export_layout.

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

export function hexToInt(hex) {
  return parseInt(String(hex).replace(/^#/, ''), 16) & 0xFFFFFF;
}

export function determineMountMode(room, theme) {
  return Math.max(room.w, room.l) > theme.mount.truss_min_side_m ? 'truss' : 'rail';
}

const WALL_NAMES = { y0: 'north', yL: 'south', x0: 'west', xW: 'east' };
const OPPOSITE_WALL = { south: 'north', north: 'south', west: 'east', east: 'west' };

function inferWallKey(c, W, L, tolCm = 5) {
  if (c.mount === 'free') return null;
  if (c.wall && WALL_NAMES[c.wall]) return c.wall;
  const x = c.x * 100, y = c.y * 100;
  if (Math.abs(y) <= tolCm) return 'y0';
  if (Math.abs(y - L) <= tolCm) return 'yL';
  if (Math.abs(x) <= tolCm) return 'x0';
  if (Math.abs(x - W) <= tolCm) return 'xW';
  return null;
}

// Convert a point in camera local body frame (mm: +f forward, +r right, +u up) to SH3D room coords (cm: x right, y down, z up).
function camFrameVectors(yawDeg, pitchDeg) {
  const y = yawDeg * Math.PI / 180;
  const p = pitchDeg * Math.PI / 180;
  const cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p);
  return {
    f: [cp * cy, cp * sy, -sp],
    r: [-sy, cy, 0],
    u: [sp * cy, sp * sy, cp]
  };
}

function localToRoomCm(camCm, basis, fm, rm, um) {
  const fcm = fm / 10, rcm = rm / 10, ucm = um / 10;
  return [
    r2(camCm[0] + basis.f[0] * fcm + basis.r[0] * rcm + basis.u[0] * ucm),
    r2(camCm[1] + basis.f[1] * fcm + basis.r[1] * rcm + basis.u[1] * ucm),
    r2(camCm[2] + basis.f[2] * fcm + basis.r[2] * rcm + basis.u[2] * ucm)
  ];
}

function boxMesh(camCm, basis, p) {
  const hw = p.w / 2, hh = p.h / 2, f0 = p.f0, f1 = p.f0 + p.d;
  const u0 = (p.u_off || 0) - hh, u1 = (p.u_off || 0) + hh;
  const corners = [
    [f0, -hw, u0], [f0, hw, u0], [f0, hw, u1], [f0, -hw, u1],
    [f1, -hw, u0], [f1, hw, u0], [f1, hw, u1], [f1, -hw, u1]
  ].map(([fm, rm, um]) => localToRoomCm(camCm, basis, fm, rm, um));
  const triangles = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
    [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5]
  ];
  return { vertices: corners, triangles };
}

function cylMesh(camCm, basis, p, segs = 12) {
  const rad = p.dia / 2, f0 = p.f0, f1 = p.f0 + p.len;
  const vertices = [];
  for (let i = 0; i < segs; i++) {
    const a = (2 * Math.PI * i) / segs;
    const rm = rad * Math.cos(a), um = rad * Math.sin(a);
    vertices.push(localToRoomCm(camCm, basis, f0, rm, um));
    vertices.push(localToRoomCm(camCm, basis, f1, rm, um));
  }
  const c0 = vertices.length;
  vertices.push(localToRoomCm(camCm, basis, f0, 0, 0));
  const c1 = vertices.length;
  vertices.push(localToRoomCm(camCm, basis, f1, 0, 0));
  const triangles = [];
  for (let i = 0; i < segs; i++) {
    const n = (i + 1) % segs;
    const b0 = i * 2, t0 = i * 2 + 1, b1 = n * 2, t1 = n * 2 + 1;
    triangles.push([b0, b1, t1], [b0, t1, t0]);
    triangles.push([c0, b1, b0], [c1, t0, t1]);
  }
  return { vertices, triangles };
}

function extrudeRect(name, x0, y0, x1, y1, z0, height, colorHex, transparency = 0) {
  const ax0 = Math.min(x0, x1), ax1 = Math.max(x0, x1);
  const ay0 = Math.min(y0, y1), ay1 = Math.max(y0, y1);
  return {
    action: 'generate_shape',
    params: {
      name,
      mode: 'extrude',
      polygon: [[r2(ax0), r2(ay0)], [r2(ax1), r2(ay0)], [r2(ax1), r2(ay1)], [r2(ax0), r2(ay1)]],
      elevation: r2(z0),
      height: r2(Math.max(0.1, height)),
      color: hexToInt(colorHex),
      ...(transparency > 0 ? { transparency } : {})
    }
  };
}

function fovPyramidMesh(camCm, basis, fovDeg, lenCm) {
  const th = Math.tan((fovDeg[0] * Math.PI) / 360) * lenCm * 10;
  const tv = Math.tan((fovDeg[1] * Math.PI) / 360) * lenCm * 10;
  const f1 = lenCm * 10;
  const vertices = [
    localToRoomCm(camCm, basis, 0, 0, 0),
    localToRoomCm(camCm, basis, f1, -th, -tv),
    localToRoomCm(camCm, basis, f1, th, -tv),
    localToRoomCm(camCm, basis, f1, th, tv),
    localToRoomCm(camCm, basis, f1, -th, tv)
  ];
  const triangles = [
    [0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1],
    [1, 4, 3], [1, 3, 2]
  ];
  return { vertices, triangles };
}

// Sweet Home 3D angle convention: 0 faces +Y, clockwise positive (90 -> -X, 180 -> -Y, 270 -> +X)
function angleFacing(fromX, fromY, toX, toY, offsetDeg = 0) {
  const dx = toX - fromX, dy = toY - fromY;
  const base = (Math.atan2(-dx, dy) * 180) / Math.PI;
  return r1(((base + offsetDeg) % 360 + 360) % 360);
}

// Convert camplan mannequin yaw (index.html: +x forward, +y left, +z up; yaw 0 = +X east, 90 = +Y south, 180 = -X west, 270 = -Y north)
// to Sweet Home 3D angle (0 = +Y south, 90 = -X west, 180 = -Y north, 270 = +X east).
export function camplanYawToSh3dAngle(yawDeg = 0, offsetDeg = 0) {
  return r1(((270 + Number(yawDeg || 0) + offsetDeg) % 360 + 360) % 360);
}

function extrudePolygon(name, polygon, z0, height, colorHex, transparency = 0) {
  return {
    action: 'generate_shape',
    params: {
      name,
      mode: 'extrude',
      polygon: polygon.map(([x, y]) => [r2(x), r2(y)]),
      elevation: r2(z0),
      height: r2(Math.max(0.1, height)),
      color: hexToInt(colorHex),
      ...(transparency > 0 ? { transparency } : {})
    }
  };
}

// Clip a convex polygon to room bounds [0..W] x [0..L] using Sutherland-Hodgman
function clipPolyToRect(poly, W, L) {
  const clip = (pts, inside, intersect) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ia = inside(a), ib = inside(b);
      if (ia && ib) out.push(b);
      else if (ia && !ib) out.push(intersect(a, b));
      else if (!ia && ib) { out.push(intersect(a, b)); out.push(b); }
    }
    return out;
  };
  let pts = poly;
  pts = clip(pts, (p) => p[0] >= 0, (a, b) => [0, a[1] + ((b[1] - a[1]) * (0 - a[0])) / (b[0] - a[0])]);
  pts = clip(pts, (p) => p[0] <= W, (a, b) => [W, a[1] + ((b[1] - a[1]) * (W - a[0])) / (b[0] - a[0])]);
  pts = clip(pts, (p) => p[1] >= 0, (a, b) => [a[0] + ((b[0] - a[0]) * (0 - a[1])) / (b[1] - a[1]), 0]);
  pts = clip(pts, (p) => p[1] <= L, (a, b) => [a[0] + ((b[0] - a[0]) * (L - a[1])) / (b[1] - a[1]), L]);
  return pts;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function rectContains(rect, x, y) {
  return x >= rect[0][0] && x <= rect[1][0] && y >= rect[0][1] && y <= rect[1][1];
}

function rectsOverlap(a, b) {
  return a[0][0] < b[1][0] && a[1][0] > b[0][0] && a[0][1] < b[1][1] && a[1][1] > b[0][1];
}

function pickShiftAlongWall(prefStart, width, wallLen, blockedIntervals, minEdge = 15) {
  const fits = (s) =>
    s >= minEdge &&
    s + width <= wallLen - minEdge &&
    blockedIntervals.every(([a, b]) => s + width <= a || s >= b);
  if (fits(prefStart)) return r2(prefStart);
  const step = 10;
  for (let d = step; d <= wallLen; d += step) {
    if (fits(prefStart - d)) return r2(prefStart - d);
    if (fits(prefStart + d)) return r2(prefStart + d);
  }
  return null;
}

function chunk50(cmds) {
  const out = [];
  for (let i = 0; i < cmds.length; i += 50) out.push({ commands: cmds.slice(i, i + 50) });
  return out;
}

function clusterHeights(list, tolCm = 10) {
  const sorted = [...list].sort((a, b) => a.zCm - b.zCm);
  const groups = [];
  for (const c of sorted) {
    const g = groups.find((grp) => Math.abs(c.zCm - grp.zCm) <= tolCm);
    if (g) g.cameras.push(c);
    else groups.push({ zCm: c.zCm, cameras: [c] });
  }
  return groups;
}

export function buildPlan({ exportData, theme, scene = null, options = {} }) {
  const room = exportData.room;
  const W = r2(room.w * 100);
  const L = r2(room.l * 100);
  const H = r2(room.h * 100);
  const wallThick = 10;
  const halfT = wallThick / 2;
  const mountMode = determineMountMode(room, theme);
  const trussCfg = theme.mount.truss;
  const railCfg = theme.mount.rail;
  const standCfg = theme.mount.stand || { section_cm: 4, base_cm: 50, base_h_cm: 2, color: railCfg.color };
  const trussSec = trussCfg.section_cm;
  const insetCm = trussCfg.inset_cm; // 20 cm inside walls carrying cameras
  const ww = theme.window_wall;
  const curtains = options.curtains || ww.curtains_default || 'closed';
  const showOverlays = !!options.overlays;
  const forcePlatesN = Number(options.forcePlates || 0);
  const off = theme.angle_offsets_deg || {};
  const warnings = [];
  const mountSummary = [];

  // Exact camera coordinates from camplan link — NEVER modified.
  const cameras = exportData.cameras.map((c, i) => {
    const xCm = r2(c.x * 100);
    const yCm = r2(c.y * 100);
    const zCm = r2(c.z * 100);
    const wallKey = inferWallKey(c, W, L);
    const mount = c.mount === 'free' || !wallKey ? 'free' : 'wall';
    return {
      ...c,
      index: c.index ?? i + 1,
      xCm,
      yCm,
      zCm,
      mount,
      wallKey
    };
  });

  const wallCameras = cameras.filter((c) => c.mount === 'wall');
  const freeCameras = cameras.filter((c) => c.mount === 'free');

  const capSrc = exportData.capture_area?.rect || [[0, 0], [room.w, room.l]];
  const capRect = [
    [r2(capSrc[0][0] * 100), r2(capSrc[0][1] * 100)],
    [r2(capSrc[1][0] * 100), r2(capSrc[1][1] * 100)]
  ];
  const capCx = r2((capRect[0][0] + capRect[1][0]) / 2);
  const capCy = r2((capRect[0][1] + capRect[1][1]) / 2);

  // Door wall & opposite window wall
  const doorWall = theme.door.wall || 'south';
  const winWall = OPPOSITE_WALL[doorWall] || 'north';
  const doorWallKey = doorWall === 'north' ? 'y0' : doorWall === 'south' ? 'yL' : doorWall === 'west' ? 'x0' : 'xW';
  const winWallKey = winWall === 'north' ? 'y0' : winWall === 'south' ? 'yL' : winWall === 'west' ? 'x0' : 'xW';
  const doorWallLen = doorWall === 'north' || doorWall === 'south' ? W : L;
  const winWallLen = winWall === 'north' || winWall === 'south' ? W : L;

  const camAlongWall = (c, wKey) => (wKey === 'y0' || wKey === 'yL' ? c.xCm : c.yCm);

  // Opening blocking intervals: only camera on that wall, below opening head + 20 cm, within 50 cm horizontally
  const doorW = theme.door.width_cm || 170;
  const doorH = theme.door.height_cm || 208;
  const doorHead = doorH;
  const winW = ww.window_width_cm || 132;
  const winH = ww.window_height_cm || 174;
  const winSill = ww.sill_cm ?? 80;
  const winHead = winSill + winH;
  const winGap = ww.gap_cm ?? 20;

  const blockedDoor = [];
  const blockedWin = [];
  for (const c of wallCameras) {
    if (c.wallKey === doorWallKey && c.zCm < doorHead + 20) {
      const p = camAlongWall(c, doorWallKey);
      blockedDoor.push([p - 50, p + 50]);
    }
    if (c.wallKey === winWallKey && c.zCm < winHead + 20) {
      const p = camAlongWall(c, winWallKey);
      blockedWin.push([p - 50, p + 50]);
    }
  }

  // Double door on door wall
  const doorPrefStart = (doorWallLen - doorW) / 2;
  let doorStart = pickShiftAlongWall(doorPrefStart, doorW, doorWallLen, blockedDoor, 20);
  if (doorStart === null) {
    doorStart = r2(clamp(doorPrefStart, 20, Math.max(20, doorWallLen - doorW - 20)));
    warnings.push(`Door overlaps a low camera on the ${doorWall} wall; kept centred.`);
  }
  const doorEnd = r2(doorStart + doorW);
  const doorCenter = r2((doorStart + doorEnd) / 2);

  // Window row on opposite wall: total ≈ coverage_frac (50%) of wall length
  const targetRowW = winWallLen * (ww.coverage_frac ?? 0.5);
  const maxFitN = Math.max(1, Math.floor((winWallLen - 40 + winGap) / (winW + winGap)));
  let nWin = 1;
  let bestDiff = Infinity;
  for (let n = 1; n <= maxFitN; n++) {
    const rw = n * winW + (n - 1) * winGap;
    const diff = Math.abs(rw - targetRowW);
    if (diff < bestDiff) {
      bestDiff = diff;
      nWin = n;
    }
  }
  const winRowW = r2(nWin * winW + (nWin - 1) * winGap);
  const winPrefStart = (winWallLen - winRowW) / 2;
  let winRowStart = pickShiftAlongWall(winPrefStart, winRowW, winWallLen, blockedWin, 20);
  if (winRowStart === null) {
    winRowStart = r2(clamp(winPrefStart, 20, Math.max(20, winWallLen - winRowW - 20)));
    warnings.push(`Window row overlaps a low camera on the ${winWall} wall; kept centred.`);
  }
  const winRowEnd = r2(winRowStart + winRowW);
  const windows = [];
  for (let i = 0; i < nWin; i++) {
    const s = r2(winRowStart + i * (winW + winGap));
    windows.push({ start: s, end: r2(s + winW), center: r2(s + winW / 2) });
  }

  const lobbyCfg = theme.lobby || {};
  const lobbyEnabled = lobbyCfg.enabled !== false && !options.noLobby;
  const lobbyD = r2(Math.max(250, lobbyCfg.depth_cm || 300));
  let lobbyInfo = { enabled: false };

  // ---------- Stage 1: exactly 4 flat lab walls (+ 3 lobby walls if enabled) + room polygon + environment
  const wallDefs = [
    ['north', -halfT, -halfT, W + halfT, -halfT],
    ['east', W + halfT, -halfT, W + halfT, L + halfT],
    ['south', W + halfT, L + halfT, -halfT, L + halfT],
    ['west', -halfT, L + halfT, -halfT, -halfT]
  ];
  const lobbyWallDefs = lobbyEnabled ? [
    ['lobby-east', W + halfT, L + halfT, W + halfT, L + lobbyD + halfT],
    ['lobby-south', W + halfT, L + lobbyD + halfT, -halfT, L + lobbyD + halfT],
    ['lobby-west', -halfT, L + lobbyD + halfT, -halfT, L + halfT]
  ] : [];
  const stage1 = [];
  for (const [label, xStart, yStart, xEnd, yEnd] of wallDefs) {
    stage1.push({
      action: 'create_wall',
      _storeId: `wall:${label}`,
      params: { xStart: r2(xStart), yStart: r2(yStart), xEnd: r2(xEnd), yEnd: r2(yEnd), thickness: wallThick, height: H }
    });
  }
  for (const [label, xStart, yStart, xEnd, yEnd] of lobbyWallDefs) {
    stage1.push({
      action: 'create_wall',
      _storeId: `wall:${label}`,
      params: { xStart: r2(xStart), yStart: r2(yStart), xEnd: r2(xEnd), yEnd: r2(yEnd), thickness: wallThick, height: H }
    });
  }
  stage1.push({
    action: 'create_room_polygon',
    _storeId: 'room:main',
    params: {
      name: theme.name,
      points: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: L }, { x: 0, y: L }],
      ceilingVisible: true,
      areaVisible: false,
      floorColor: theme.floor.color,
      ceilingColor: theme.ceiling.color
    }
  });
  if (lobbyEnabled) {
    stage1.push({
      action: 'create_room_polygon',
      _storeId: 'room:lobby',
      params: {
        name: 'Reception',
        points: [{ x: 0, y: L }, { x: W, y: L }, { x: W, y: L + lobbyD }, { x: 0, y: L + lobbyD }],
        ceilingVisible: true,
        areaVisible: false,
        floorColor: lobbyCfg.floor_color || '#B89B72',
        ceilingColor: lobbyCfg.ceiling_color || theme.ceiling.color
      }
    });
  }
  stage1.push({
    action: 'set_environment',
    params: {
      lightColor: theme.environment.lightColor,
      ceilingLightColor: theme.environment.ceilingLightColor,
      skyColor: theme.environment.skyColor,
      groundColor: theme.environment.groundColor
    }
  });

  // ---------- Stage 2: modify walls/room, connect walls, place door & windows
  const stage2 = [];
  for (const [label] of wallDefs) {
    stage2.push({
      action: 'modify_wall',
      params: { id: `$wall:${label}`, color: theme.walls.color, shininess: 0 }
    });
  }
  for (let i = 0; i < wallDefs.length; i++) {
    stage2.push({
      action: 'connect_walls',
      params: {
        wall1Id: `$wall:${wallDefs[i][0]}`,
        wall2Id: `$wall:${wallDefs[(i + 1) % wallDefs.length][0]}`,
        wall1End: 'end',
        wall2End: 'start'
      }
    });
  }
  const posOnWall = (wallName, coord) => {
    if (wallName === 'north') return clamp((coord + halfT) / (W + wallThick), 0.05, 0.95);
    if (wallName === 'south') return clamp((W + halfT - coord) / (W + wallThick), 0.05, 0.95);
    if (wallName === 'east') return clamp((coord + halfT) / (L + wallThick), 0.05, 0.95);
    return clamp((L + halfT - coord) / (L + wallThick), 0.05, 0.95);
  };

  stage2.push({
    action: 'modify_room',
    params: { id: '$room:main', floorShininess: 0, ceilingShininess: 0 }
  });
  if (lobbyEnabled) {
    for (const [label] of lobbyWallDefs) {
      stage2.push({
        action: 'modify_wall',
        params: { id: `$wall:${label}`, color: lobbyCfg.wall_color || '#E6E3DD', shininess: 0 }
      });
    }
    stage2.push({
      action: 'connect_walls',
      params: { wall1Id: '$wall:lobby-east', wall2Id: '$wall:lobby-south', wall1End: 'end', wall2End: 'start' }
    });
    stage2.push({
      action: 'connect_walls',
      params: { wall1Id: '$wall:lobby-south', wall2Id: '$wall:lobby-west', wall1End: 'end', wall2End: 'start' }
    });
    stage2.push({
      action: 'modify_room',
      params: { id: '$room:lobby', floorShininess: 0, ceilingShininess: 0 }
    });
    if (lobbyCfg.floor_texture) {
      stage2.push({
        action: 'apply_texture',
        params: { targetType: 'room', targetId: '$room:lobby', surface: 'floor', textureName: lobbyCfg.floor_texture }
      });
    }
    // Main entrance double door on lobby-south (opposite lab glass door), offset opposite counter (slightly east)
    const entW = lobbyCfg.entrance_width_cm || 170;
    const entCenter = r2(clamp(doorCenter + 20, 120 + entW / 2 + 10, W - entW / 2 - 20));
    stage2.push({
      action: 'place_door_or_window',
      params: {
        catalogId: lobbyCfg.entrance_door || 'OlaKristianHoff#double_door',
        wallId: '$wall:lobby-south',
        position: r2(posOnWall('south', entCenter)),
        elevation: 0,
        sashPreset: 'double'
      }
    });
    lobbyInfo._entCenter = entCenter;
    lobbyInfo._entW = entW;
  }

  stage2.push({
    action: 'place_door_or_window',
    params: {
      catalogId: theme.door.catalogId,
      wallId: `$wall:${doorWall}`,
      position: r2(posOnWall(doorWall, doorCenter)),
      elevation: 0,
      sashPreset: theme.door.sashPreset || 'double'
    }
  });
  for (const win of windows) {
    stage2.push({
      action: 'place_door_or_window',
      params: {
        catalogId: ww.window,
        wallId: `$wall:${winWall}`,
        position: r2(posOnWall(winWall, win.center)),
        elevation: winSill
      }
    });
  }

  // ---------- Stage 3: curtains (placed now, height modified in stage 4), mounts, cameras, lights, furniture, overlays
  const rest = [];
  const postFix = [];

  // Curtain rod & panels on window wall (assumed north/south handled cleanly; support east/west too)
  const rodZ = r2(Math.min(winHead + 15, H - 4));
  const rodOverhang = 30;
  const rodStart = r2(Math.max(4, winRowStart - rodOverhang));
  const rodEnd = r2(Math.min(winWallLen - 4, winRowEnd + rodOverhang));
  const rodSpan = r2(rodEnd - rodStart);
  const panelElev = 1; // 1 cm above floor
  const panelH = r2(Math.max(10, rodZ - panelElev)); // top exactly at rodZ
  const curtainD = ww.curtain_depth_cm || 32.8;
  const curtainBackGap = 3; // back edge 3 cm off the wall
  const curtainOffsetFromWall = r2(curtainBackGap + curtainD / 2);
  const curtainAngle =
    winWall === 'north' ? 0 :
    winWall === 'south' ? 180 :
    winWall === 'east' ? 90 : 270;

  if (winWall === 'north') {
    rest.push(extrudeRect('CURTAIN rod', rodStart, 12, rodEnd, 14, rodZ - 1, 2, ww.rod_color || '#2A2A2D'));
  } else if (winWall === 'south') {
    rest.push(extrudeRect('CURTAIN rod', rodStart, L - 14, rodEnd, L - 12, rodZ - 1, 2, ww.rod_color || '#2A2A2D'));
  } else if (winWall === 'west') {
    rest.push(extrudeRect('CURTAIN rod', 12, rodStart, 14, rodEnd, rodZ - 1, 2, ww.rod_color || '#2A2A2D'));
  } else {
    rest.push(extrudeRect('CURTAIN rod', W - 14, rodStart, W - 12, rodEnd, rodZ - 1, 2, ww.rod_color || '#2A2A2D'));
  }

  const placeCurtainPanel = (idx, alongPos, widthCm) => {
    let x, y;
    if (winWall === 'north') { x = alongPos; y = curtainOffsetFromWall; }
    else if (winWall === 'south') { x = alongPos; y = L - curtainOffsetFromWall; }
    else if (winWall === 'west') { x = curtainOffsetFromWall; y = alongPos; }
    else { x = W - curtainOffsetFromWall; y = alongPos; }
    const storeId = `curtain:${idx}`;
    rest.push({
      action: 'place_furniture',
      _storeId: storeId,
      params: { catalogId: ww.curtain, x: r2(x), y: r2(y), elevation: panelElev, angle: r1(((curtainAngle + (off.curtain || 0)) % 360 + 360) % 360) }
    });
    postFix.push({
      action: 'modify_furniture',
      params: { id: `$${storeId}`, height: panelH, width: r2(widthCm) }
    });
  };

  const curtainPanels = [];
  if (curtains === 'open') {
    const pw = 55;
    placeCurtainPanel(1, rodStart + pw / 2, pw);
    placeCurtainPanel(2, rodEnd - pw / 2, pw);
    curtainPanels.push({ width: pw, elevation: panelElev, height: panelH }, { width: pw, elevation: panelElev, height: panelH });
  } else {
    const count = Math.max(1, Math.ceil(rodSpan / 210));
    const pw = r2(rodSpan / count);
    for (let i = 0; i < count; i++) {
      placeCurtainPanel(i + 1, rodStart + (i + 0.5) * pw, pw);
      curtainPanels.push({ width: pw, elevation: panelElev, height: panelH });
    }
  }
  const curtainInfo = {
    wall: winWall,
    rodStart,
    rodEnd,
    rodZ,
    panelElevation: panelElev,
    panelHeight: panelH,
    panelTop: r2(panelElev + panelH),
    panels: curtainPanels,
    mode: curtains
  };

  // Mounts: rail (max side <= 10 m) or truss (max side > 10 m), plus stands for free cameras
  const rails = [];
  const trussLegs = [];
  let trussZ = null;
  let trussWalls = [];

  if (mountMode === 'rail') {
    const byWall = { y0: [], yL: [], x0: [], xW: [] };
    for (const c of wallCameras) if (byWall[c.wallKey]) byWall[c.wallKey].push(c);
    for (const [wKey, list] of Object.entries(byWall)) {
      if (!list.length) continue;
      const groups = clusterHeights(list, 10);
      for (const grp of groups) {
        const z = r2(grp.zCm);
        const sec = railCfg.section_cm;
        const st = railCfg.standoff_cm;
        const wName = WALL_NAMES[wKey];
        rails.push({ wall: wKey, wallName: wName, zCm: z, cameras: grp.cameras.map((c) => c.index) });
        if (wKey === 'y0') rest.push(extrudeRect(`RAIL ${wName} ${(z / 100).toFixed(2)}m`, 0, st, W, st + sec, z - sec / 2, sec, railCfg.color));
        if (wKey === 'yL') rest.push(extrudeRect(`RAIL ${wName} ${(z / 100).toFixed(2)}m`, 0, L - st - sec, W, L - st, z - sec / 2, sec, railCfg.color));
        if (wKey === 'x0') rest.push(extrudeRect(`RAIL ${wName} ${(z / 100).toFixed(2)}m`, st, 0, st + sec, L, z - sec / 2, sec, railCfg.color));
        if (wKey === 'xW') rest.push(extrudeRect(`RAIL ${wName} ${(z / 100).toFixed(2)}m`, W - st - sec, 0, W - st, L, z - sec / 2, sec, railCfg.color));
        mountSummary.push(`rail ${wName} ${(z / 100).toFixed(2)} m: ${grp.cameras.map((c) => `C${c.index}`).join(' ')}`);

        for (const c of grp.cameras) {
          // Clamp + short arm from rail to camera origin
          const armZ0 = Math.min(z, c.zCm) - 2;
          const armH = Math.max(4, Math.abs(c.zCm - z) + 4);
          if (wKey === 'y0') rest.push(extrudeRect(`CLAMP C${c.index}`, c.xCm - 3, 0, c.xCm + 3, st + sec + 2, armZ0, armH, railCfg.clamp_color));
          if (wKey === 'yL') rest.push(extrudeRect(`CLAMP C${c.index}`, c.xCm - 3, L - st - sec - 2, c.xCm + 3, L, armZ0, armH, railCfg.clamp_color));
          if (wKey === 'x0') rest.push(extrudeRect(`CLAMP C${c.index}`, 0, c.yCm - 3, st + sec + 2, c.yCm + 3, armZ0, armH, railCfg.clamp_color));
          if (wKey === 'xW') rest.push(extrudeRect(`CLAMP C${c.index}`, W - st - sec - 2, c.yCm - 3, W, c.yCm + 3, armZ0, armH, railCfg.clamp_color));
        }
      }
    }
  } else {
    const hs = trussSec / 2;
    const tx0 = insetCm, ty0 = insetCm, tx1 = W - insetCm, ty1 = L - insetCm;
    const maxCamZ = wallCameras.length ? Math.max(...wallCameras.map((c) => c.zCm)) : H - 55;
    trussZ = r2(Math.min(maxCamZ + 15, H - 5));
    trussWalls = ['y0', 'yL', 'x0', 'xW'];
    rest.push(extrudeRect('TRUSS north', tx0 - hs, ty0 - hs, tx1 + hs, ty0 + hs, trussZ, trussSec, trussCfg.color));
    rest.push(extrudeRect('TRUSS south', tx0 - hs, ty1 - hs, tx1 + hs, ty1 + hs, trussZ, trussSec, trussCfg.color));
    rest.push(extrudeRect('TRUSS west', tx0 - hs, ty0 + hs, tx0 + hs, ty1 - hs, trussZ, trussSec, trussCfg.color));
    rest.push(extrudeRect('TRUSS east', tx1 - hs, ty0 + hs, tx1 + hs, ty1 - hs, trussZ, trussSec, trussCfg.color));

    const maxStep = trussCfg.leg_spacing_max_m * 100;
    const legPos = (a, b) => {
      const segs = Math.max(1, Math.ceil((b - a) / maxStep));
      const pts = [];
      for (let i = 0; i <= segs; i++) pts.push(r2(a + ((b - a) * i) / segs));
      return pts;
    };
    const seen = new Set();
    const addLeg = (lx, ly) => {
      const key = `${r1(lx)}:${r1(ly)}`;
      if (seen.has(key)) return;
      seen.add(key);
      let sx = lx, sy = ly;
      if (rectContains(capRect, sx, sy)) {
        sx = lx < capCx ? Math.min(lx, capRect[0][0] - hs - 5) : Math.max(lx, capRect[1][0] + hs + 5);
        if (rectContains(capRect, sx, sy)) {
          sy = ly < capCy ? Math.min(ly, capRect[0][1] - hs - 5) : Math.max(ly, capRect[1][1] + hs + 5);
        }
      }
      sx = r2(clamp(sx, hs, W - hs));
      sy = r2(clamp(sy, hs, L - hs));
      trussLegs.push([sx, sy]);
      rest.push(extrudeRect(`TRUSS LEG ${trussLegs.length}`, sx - hs, sy - hs, sx + hs, sy + hs, 0, trussZ, trussCfg.color));
    };
    for (const x of legPos(tx0, tx1)) { addLeg(x, ty0); addLeg(x, ty1); }
    for (const y of legPos(ty0, ty1)) { addLeg(tx0, y); addLeg(tx1, y); }

    for (const c of wallCameras) {
      // Vertical drop arm from truss bottom chord to camera z + horizontal bracket to camera x/y
      const tx = c.wallKey === 'x0' ? tx0 : c.wallKey === 'xW' ? tx1 : clamp(c.xCm, tx0, tx1);
      const ty = c.wallKey === 'y0' ? ty0 : c.wallKey === 'yL' ? ty1 : clamp(c.yCm, ty0, ty1);
      const dropH = Math.max(2, trussZ - c.zCm);
      rest.push(extrudeRect(`DROP ARM C${c.index}`, tx - 2, ty - 2, tx + 2, ty + 2, c.zCm, dropH, railCfg.clamp_color));
      if (Math.hypot(tx - c.xCm, ty - c.yCm) > 1) {
        rest.push(extrudeRect(`ARM C${c.index}`, Math.min(tx, c.xCm) - 2, Math.min(ty, c.yCm) - 2, Math.max(tx, c.xCm) + 2, Math.max(ty, c.yCm) + 2, c.zCm - 2, 4, railCfg.clamp_color));
      }
    }
    mountSummary.push(`truss: ${wallCameras.length} cameras`);
  }

  // Floor stands for free cameras
  const stands = [];
  if (freeCameras.length) {
    const ps = standCfg.section_cm / 2;
    const bs = standCfg.base_cm / 2;
    const bh = standCfg.base_h_cm;
    for (const c of freeCameras) {
      stands.push(c.index);
      rest.push(extrudeRect(`STAND BASE C${c.index}`, c.xCm - bs, c.yCm - bs, c.xCm + bs, c.yCm + bs, 0, bh, standCfg.color));
      rest.push(extrudeRect(`STAND POLE C${c.index}`, c.xCm - ps, c.yCm - ps, c.xCm + ps, c.yCm + ps, bh, Math.max(5, c.zCm - bh), standCfg.color));
    }
    mountSummary.push(`stand: ${freeCameras.map((c) => `C${c.index}`).join(' ')}`);
  }

  // Camera bodies (meshes from camera_body_mm.parts) + labels
  const bodyMeta = exportData.camera_body_mm || { w: 70, h: 70, d: 60 };
  const parts = bodyMeta.parts || [{ type: 'box', w: bodyMeta.w, h: bodyMeta.h, d: bodyMeta.d, f0: 0, u_off: 0 }];
  for (const c of cameras) {
    const camCm = [c.xCm, c.yCm, c.zCm];
    const basis = camFrameVectors(c.yaw_deg, c.pitch_deg);
    parts.forEach((p, idx) => {
      const m = p.type === 'cyl' ? cylMesh(camCm, basis, p) : boxMesh(camCm, basis, p);
      rest.push({
        action: 'generate_shape',
        params: {
          name: `CAM C${c.index} ${p.type}${idx + 1}`,
          mode: 'mesh',
          vertices: m.vertices,
          triangles: m.triangles,
          color: hexToInt(p.type === 'cyl' ? theme.cameras.lens_color : theme.cameras.body_color)
        }
      });
    });
    rest.push({ action: 'add_label', params: { text: `C${c.index}`, x: c.xCm, y: c.yCm } });
  }

  // Capture floor border tape
  const bwTape = theme.floor.capture_border.width_cm;
  const colTape = theme.floor.capture_border.color;
  const [[cx0, cy0], [cx1, cy1]] = capRect;
  rest.push(extrudeRect('CAPTURE BORDER north', cx0 - bwTape, cy0 - bwTape, cx1 + bwTape, cy0, 0, 0.2, colTape));
  rest.push(extrudeRect('CAPTURE BORDER south', cx0 - bwTape, cy1, cx1 + bwTape, cy1 + bwTape, 0, 0.2, colTape));
  rest.push(extrudeRect('CAPTURE BORDER west', cx0 - bwTape, cy0, cx0, cy1, 0, 0.2, colTape));
  rest.push(extrudeRect('CAPTURE BORDER east', cx1, cy0, cx1 + bwTape, cy1, 0, 0.2, colTape));

  // Downlights on even grid (skip within 60 cm of a camera or inside truss)
  const lg = theme.lights;
  const lightZ = r2(H - 0.4);
  const gridCoords = (len) => {
    const usable = Math.max(0, len - 2 * lg.edge_cm);
    const n = Math.max(1, Math.round(usable / lg.spacing_cm) + 1);
    if (n === 1) return [r2(len / 2)];
    const step = usable / (n - 1);
    const out = [];
    for (let i = 0; i < n; i++) out.push(r2(lg.edge_cm + i * step));
    return out;
  };
  const lxList = gridCoords(W);
  const lyList = gridCoords(L);
  const lights = [];
  for (const x of lxList) {
    for (const y of lyList) {
      const nearCam = cameras.some((c) => Math.hypot(c.xCm - x, c.yCm - y) < lg.camera_clearance_cm);
      if (nearCam) continue;
      if (mountMode === 'truss') {
        const hs = trussSec / 2 + 5;
        const onH = (Math.abs(y - insetCm) <= hs || Math.abs(y - (L - insetCm)) <= hs) && x >= insetCm - hs && x <= W - insetCm + hs;
        const onV = (Math.abs(x - insetCm) <= hs || Math.abs(x - (W - insetCm)) <= hs) && y >= insetCm - hs && y <= L - insetCm + hs;
        if (onH || onV) continue;
      }
      lights.push([x, y]);
      rest.push({
        action: 'place_furniture',
        _light: true,
        params: { catalogId: lg.catalogId, x, y, elevation: lightZ, angle: 0 }
      });
    }
  }

  // Control station in corner next to door (south-west):
  // Back edge 2 cm from south wall (L), west end 2 cm from west wall (0).
  // Desk angle strictly 0/90/180/270. In SH3D, angle 180 means back (+Y) is against south wall and front (-Y) faces north (into room).
  const cs = theme.control_station;
  const deskW = cs.desk_w_cm || 160;
  const deskD = cs.desk_d_cm || 80;
  const deskH = cs.desk_h_cm || 72;
  const drawersW = cs.drawers_w_cm || 42;
  const drawersD = cs.drawers_d_cm || 53.75;
  const deskGap = 2;

  const deskAngle = 180;
  const deskX = r2(deskGap + deskW / 2);
  const deskY = r2(L - deskGap - deskD / 2);
  const deskBounds = [[deskGap, r2(L - deskGap - deskD)], [r2(deskGap + deskW), r2(L - deskGap)]];
  if (rectsOverlap(deskBounds, capRect)) {
    warnings.push('desk inside capture area of the link');
  }

  // Operator sits north of the desk, facing south (angle 0) toward monitors against the south wall.
  const opX = r2(deskX + 12);
  const opY = r2(deskY - deskD / 2 - 22);
  const opAngle = r1(((0 + (off.operator || 0)) % 360 + 360) % 360);
  const chairAngle = r1(((0 + (off.chair || 0)) % 360 + 360) % 360);
  const opElev = Number(cs.operator_elevation_cm || 0);
  const chairBackOff = Number(cs.chair_back_offset_cm || 0);
  const stationPos = [deskX, deskY];

  rest.push({ action: 'place_furniture', params: { catalogId: cs.desk, x: deskX, y: deskY, elevation: 0, angle: deskAngle } });
  // Drawer pedestal under the west (corner) end of the desk
  rest.push({
    action: 'place_furniture',
    params: {
      catalogId: cs.drawers,
      x: r2(deskGap + drawersW / 2 + 4),
      y: r2(L - deskGap - drawersD / 2 - 8),
      elevation: 0,
      angle: r1(((deskAngle + (off.drawers || 0)) % 360 + 360) % 360)
    }
  });
  // Monitors against the south wall facing the operator (north, angle 180)
  const monD = cs.monitor_d_cm || 30.7;
  const monY = r2(L - deskGap - monD / 2 - 4);
  for (let m = 0; m < (cs.monitors || 2); m++) {
    const shift = (m - ((cs.monitors || 2) - 1) / 2) * 56;
    rest.push({
      action: 'place_furniture',
      params: {
        catalogId: cs.monitor,
        x: r2(deskX + 12 + shift),
        y: monY,
        elevation: deskH,
        angle: r1(((180 + (off.monitor || 0)) % 360 + 360) % 360)
      }
    });
  }
  rest.push({
    action: 'place_furniture',
    params: {
      catalogId: cs.keyboard,
      x: r2(deskX + 12),
      y: r2(deskY - 18),
      elevation: deskH,
      angle: r1(((180 + (off.keyboard || 0)) % 360 + 360) % 360)
    }
  });
  rest.push({
    action: 'place_furniture',
    params: {
      catalogId: cs.mouse,
      x: r2(deskX + 42),
      y: r2(deskY - 18),
      elevation: deskH,
      angle: r1(((180 + (off.mouse || 0)) % 360 + 360) % 360)
    }
  });
  rest.push({
    action: 'place_furniture',
    _storeId: 'chair:operator',
    params: { catalogId: cs.chair, x: opX, y: r2(opY - chairBackOff), elevation: 0, angle: chairAngle }
  });
  rest.push({
    action: 'place_furniture',
    _storeId: 'person:operator',
    params: { catalogId: cs.operator, x: opX, y: opY, elevation: opElev, angle: opAngle }
  });

  // Stored cameras
  // Hero: door wall corner opposite desk, 60 cm from both walls, z 165, lookAt scene x/y (or capture centre if mq=0) z 100, fov 62
  const heroX = r2(W - 60), heroY = r2(L - 60);
  // Operator: behind operator's shoulder, z 145, lookAt subject
  const opCamX = r2(clamp(opX - 35, 35, W - 35));
  const opCamY = r2(clamp(opY - 75, 35, L - 35));
  // Overview: corner opposite the door, z H - 30, fov 70
  const ovCamX = r2(W - 40), ovCamY = 40;

  // Mannequin scene from camplan link (F14f) or F14e default when mq=0
  const scCfg = theme.scene || {};
  const subjNatW = theme.subject.width_cm || 58.5;
  const subjNatD = theme.subject.depth_cm || 26.8;
  const subjNatH = theme.subject.height_cm || 175;
  let sceneInfo = { active: false, mode: 'default', x: capCx, y: capCy, yaw: 0, heightCm: subjNatH, equipment: null };
  let lookX = capCx, lookY = capCy;

  if (scene && scene.on) {
    const mode = scene.mode || 'static';
    const sx = scene.x !== null && scene.x !== undefined ? r2(clamp(scene.x * 100, 0, W)) : r2(W / 2);
    const sy = scene.y !== null && scene.y !== undefined ? r2(clamp(scene.y * 100, 0, L)) : r2(L / 2);
    const yawDeg = Number(scene.yaw || 0);
    const yawRad = (yawDeg * Math.PI) / 180;
    const fx = Math.cos(yawRad), fy = Math.sin(yawRad); // camplan room forward: 0 -> +X, 90 -> +Y
    const rx = -fy, ry = fx; // left/side vector
    const targetH = r2(Math.min(200, Math.max(140, (scene.h || 1.70) * 100)));
    const scale = targetH / subjNatH;
    const scaledW = r2(subjNatW * scale);
    const scaledD = r2(subjNatD * scale);
    const subjAngle = camplanYawToSh3dAngle(yawDeg, off.subject || 0);
    let subjX = sx, subjY = sy, subjElev = 0;
    let equipPlaced = null;

    if (mode === 'walk') {
      const halfLen = 300, halfW = 45; // 6 m walkway strip
      const poly = [
        [sx - fx * halfLen - rx * halfW, sy - fy * halfLen - ry * halfW],
        [sx + fx * halfLen - rx * halfW, sy + fy * halfLen - ry * halfW],
        [sx + fx * halfLen + rx * halfW, sy + fy * halfLen + ry * halfW],
        [sx - fx * halfLen + rx * halfW, sy - fy * halfLen + ry * halfW]
      ];
      const clipped = clipPolyToRect(poly, W, L);
      if (clipped.length >= 3) {
        const transp = r2(clamp(1 - (scCfg.walkway_alpha ?? 0.4), 0, 0.99));
        rest.push(extrudePolygon('SCENE walkway', clipped, 0, 0.2, theme.floor.capture_border.color, transp));
      }
    } else if (mode === 'treadmill') {
      if (scene.equip !== false) {
        const tmAngle = camplanYawToSh3dAngle(yawDeg, off.treadmill || 0);
        rest.push({
          action: 'place_furniture',
          _storeId: 'scene:treadmill',
          params: { catalogId: scCfg.treadmill || 'Blend Swap CC-BY#treadmill', x: sx, y: sy, elevation: 0, angle: tmAngle }
        });
        subjElev = r2(scCfg.treadmill_belt_cm ?? 18);
        // Stand slightly back on the belt facing the console
        subjX = r2(clamp(sx - fx * 15, 0, W));
        subjY = r2(clamp(sy - fy * 15, 0, L));
        equipPlaced = { type: 'treadmill', catalogId: scCfg.treadmill || 'Blend Swap CC-BY#treadmill', x: sx, y: sy, angle: tmAngle };
      }
    } else if (mode === 'cycle') {
      if (scene.equip !== false) {
        const bkAngle = camplanYawToSh3dAngle(yawDeg, off.bicycle || 0);
        rest.push({
          action: 'place_furniture',
          _storeId: 'scene:bicycle',
          params: { catalogId: scCfg.bicycle || 'Scopia#bicycle', x: sx, y: sy, elevation: 0, angle: bkAngle }
        });
        // Standing subject beside the bicycle (no seated rider in catalog)
        subjX = r2(clamp(sx + rx * 65, 20, W - 20));
        subjY = r2(clamp(sy + ry * 65, 20, L - 20));
        equipPlaced = { type: 'bicycle', catalogId: scCfg.bicycle || 'Scopia#bicycle', x: sx, y: sy, angle: bkAngle };
      }
    } else if (mode === 'golf') {
      const half = 75; // 150x150 cm hitting mat
      const matPoly = [
        [sx - fx * half - rx * half, sy - fy * half - ry * half],
        [sx + fx * half - rx * half, sy + fy * half - ry * half],
        [sx + fx * half + rx * half, sy + fy * half + ry * half],
        [sx - fx * half + rx * half, sy - fy * half + ry * half]
      ];
      const clipped = clipPolyToRect(matPoly, W, L);
      if (clipped.length >= 3) {
        rest.push(extrudePolygon('SCENE golf mat', clipped, 0, 1, scCfg.golf_mat_color || '#2F4A3A'));
      }
    }

    const subjBounds = [[subjX - 25, subjY - 25], [subjX + 25, subjY + 25]];
    if (rectsOverlap(subjBounds, deskBounds)) {
      warnings.push('subject overlaps control desk');
    }

    rest.push({
      action: 'place_furniture',
      _storeId: 'person:subject',
      params: { catalogId: theme.subject.catalogId, x: subjX, y: subjY, elevation: subjElev, angle: subjAngle }
    });
    postFix.push({
      action: 'modify_furniture',
      params: { id: '$person:subject', width: scaledW, depth: scaledD, height: targetH }
    });

    lookX = sx;
    lookY = sy;
    sceneInfo = { active: true, mode, x: subjX, y: subjY, centerX: sx, centerY: sy, elevation: subjElev, yaw: yawDeg, angle: subjAngle, heightCm: targetH, equipment: equipPlaced };
  } else {
    // F14e default when mq=0: standing subject at capture centre, facing Hero camera
    const subjAngle = angleFacing(capCx, capCy, heroX, heroY, off.subject || 0);
    rest.push({
      action: 'place_furniture',
      _storeId: 'person:subject',
      params: { catalogId: theme.subject.catalogId, x: capCx, y: capCy, elevation: 0, angle: subjAngle }
    });
    sceneInfo = { active: false, mode: 'default', x: capCx, y: capCy, centerX: capCx, centerY: capCy, elevation: 0, yaw: null, angle: subjAngle, heightCm: subjNatH, equipment: null };
  }

  // Force plates (none by default) + always-hidden OVERLAY force plate slots (2 plates)
  const fp = theme.force_plate;
  const fpW = fp.w_mm / 10, fpL = fp.l_mm / 10, fpGap = 1;
  const placeForcePlates = (count, prefix, visible) => {
    const totalW = count * fpW + (count - 1) * fpGap;
    for (let i = 0; i < count; i++) {
      const fx0 = capCx - totalW / 2 + i * (fpW + fpGap);
      const fy0 = capCy - fpL / 2;
      rest.push({ ...extrudeRect(`${prefix} frame ${i + 1}`, fx0 - 1, fy0 - 1, fx0 + fpW + 1, fy0 + fpL + 1, 0, 0.25, fp.frame_color), ...(visible ? {} : { _overlayHidden: true }) });
      rest.push({ ...extrudeRect(`${prefix} plate ${i + 1}`, fx0, fy0, fx0 + fpW, fy0 + fpL, 0, 0.3, fp.color), ...(visible ? {} : { _overlayHidden: true }) });
    }
  };
  if (forcePlatesN > 0) placeForcePlates(forcePlatesN, 'FORCE PLATE', true);
  placeForcePlates(2, 'OVERLAY force plate slots', false);

  // Overlays: FOV pyramids + coverage slice
  const ov = theme.overlays;
  for (const c of cameras) {
    const camCm = [c.xCm, c.yCm, c.zCm];
    const basis = camFrameVectors(c.yaw_deg, c.pitch_deg);
    const m = fovPyramidMesh(camCm, basis, c.fov_deg, ov.fov_length_cm);
    rest.push({
      action: 'generate_shape',
      params: { name: `OVERLAY FOV C${c.index}`, mode: 'mesh', vertices: m.vertices, triangles: m.triangles, color: hexToInt(ov.fov_color), transparency: ov.fov_alpha },
      _overlayHidden: !showOverlays
    });
  }
  const covSlice = exportData.covered_footprint?.slices?.find((s) => Math.abs(s.z_m - ov.coverage_z_m) < 0.05) || exportData.covered_footprint?.slices?.[0];
  if (covSlice) {
    covSlice.rectangles.forEach(([[x0, y0], [x1, y1]], i) => {
      rest.push({
        ...extrudeRect(`OVERLAY coverage ${i + 1}`, x0 * 100, y0 * 100, x1 * 100, y1 * 100, ov.coverage_z_m * 100, 0.5, ov.coverage_color, ov.coverage_alpha),
        _overlayHidden: !showOverlays
      });
    });
  }

  const storedCameras = [
    { name: 'Hero', x: heroX, y: heroY, z: 165, lookAt: { x: lookX, y: lookY, z: 100 }, fov: 62 },
    { name: 'Operator', x: opCamX, y: opCamY, z: 145, lookAt: { x: lookX, y: lookY, z: 100 }, fov: 62 },
    { name: 'Overview', x: ovCamX, y: ovCamY, z: r2(H - 30), lookAt: { x: lookX, y: lookY, z: 90 }, fov: 70 }
  ];

  // Reception lobby furniture, counter, lighting, and stored camera (F14g)
  if (lobbyEnabled) {
    const entCenter = lobbyInfo._entCenter;
    const entW = lobbyInfo._entW;
    const ctrCol = lobbyCfg.counter_color || '#4D2994';
    const ctrTopCol = lobbyCfg.counter_top_color || '#EFEBE2';
    const cyMid = r2(L + lobbyD / 2);
    // Custom reception counter on west side, facing +X east (towards entrance & sofa)
    // Shift east so the receptionist sits cleanly inside the lobby without touching the west wall.
    const cY0 = r2(cyMid - 90), cY1 = r2(cyMid + 90);
    // Front panel 180 x 40 x 110 cm (depth along X, length along Y)
    rest.push(extrudeRect('LOBBY counter front', 105, cY0, 145, cY1, 0, 110, ctrCol));
    // Light top 190 x 60 x 3 cm at 110 cm
    rest.push(extrudeRect('LOBBY counter top', 95, cY0 - 5, 155, cY1 + 5, 110, 3, ctrTopCol));
    // Work desk behind it at 75 cm (180 x 60)
    rest.push(extrudeRect('LOBBY counter desk', 45, cY0, 105, cY1, 72, 3, ctrTopCol));
    rest.push({ action: 'add_label', params: { text: 'PRIMA MOTION', x: 170, y: cyMid } });

    const counterBounds = [[45, cY0 - 5], [155, cY1 + 5]];
    if (lobbyCfg.receptionist !== false) {
      // Reuse F14e seated operator pair behind counter facing east (+X => angle 270)
      rest.push({
        action: 'place_furniture',
        params: { catalogId: cs.chair, x: r2(78 - (cs.chair_back_offset_cm || 0)), y: cyMid, elevation: 0, angle: 270 }
      });
      rest.push({
        action: 'place_furniture',
        params: { catalogId: cs.operator, x: 78, y: cyMid, elevation: Number(cs.operator_elevation_cm || 0), angle: 270 }
      });
    }

    // Waiting area on east side: sofa against lobby-east wall, coffee table in front, plant in north-east corner
    const sofaX = r2(W - 37);
    const sofaY = r2(cyMid + 18);
    rest.push({
      action: 'place_furniture',
      params: { catalogId: lobbyCfg.sofa || 'Scopia#beige_sofa', x: sofaX, y: sofaY, elevation: 0, angle: 90 }
    });
    const tableX = r2(W - 74 - 22 - 23);
    const tableY = sofaY;
    rest.push({
      action: 'place_furniture',
      params: { catalogId: lobbyCfg.coffee_table || 'eTeks#coffeeTable', x: tableX, y: tableY, elevation: 0, angle: 90 }
    });
    rest.push({
      action: 'place_furniture',
      params: { catalogId: lobbyCfg.plant || 'Blend Swap CC-0#decorativePlant', x: r2(W - 35), y: r2(L + 30), elevation: 0, angle: 0 }
    });

    // Clear path check from entrance to lab glass door: between counter front (x=155) and coffee table west edge (W-142)
    const tableWestX = r2(W - 74 - 22 - 46);
    const clearPathCm = r2(tableWestX - 155);
    if (clearPathCm < 120) {
      warnings.push(`lobby clear path is ${clearPathCm} cm (< 120 cm)`);
    }

    // Lobby downlights on even grid + 2 downlights over the sofa waiting area
    const lobbyLx = gridCoords(W);
    const lobbyLyRaw = gridCoords(lobbyD).map((y) => r2(L + y));
    for (const x of lobbyLx) {
      for (const y of lobbyLyRaw) {
        rest.push({ action: 'place_furniture', _light: true, params: { catalogId: lg.catalogId, x, y, elevation: lightZ, angle: 0 } });
      }
    }
    rest.push({ action: 'place_furniture', _light: true, params: { catalogId: lg.catalogId, x: r2(W - 65), y: r2(cyMid - 60), elevation: lightZ, angle: 0 } });
    rest.push({ action: 'place_furniture', _light: true, params: { catalogId: lg.catalogId, x: r2(W - 65), y: r2(cyMid + 60), elevation: lightZ, angle: 0 } });

    storedCameras.push({
      name: 'Lobby',
      x: entCenter,
      y: r2(L + lobbyD - 25),
      z: 160,
      lookAt: { x: doorCenter, y: L, z: 120 },
      fov: 65
    });

    lobbyInfo = {
      enabled: true,
      bounds: [[0, L], [W, L + lobbyD]],
      depthCm: lobbyD,
      entrance: { wall: 'lobby-south', center: entCenter, width: entW },
      counterBounds,
      sofaBounds: [[W - 74, cyMid - 112], [W, cyMid + 112]],
      tableWestX,
      clearPathCm
    };
  }
  for (const sc of storedCameras) {
    postFix.push({ action: 'set_camera', params: { mode: 'observer', x: sc.x, y: sc.y, z: sc.z, lookAt: sc.lookAt, fov: sc.fov } });
    postFix.push({ action: 'store_camera', params: { name: sc.name } });
  }
  const hero = storedCameras[0];
  postFix.push({ action: 'set_camera', params: { mode: 'observer', x: hero.x, y: hero.y, z: hero.z, lookAt: hero.lookAt, fov: hero.fov } });
  postFix.push({ action: 'checkpoint', params: {} });

  // Ordered batches: stage1 (walls/room) -> stage2 (modify/connect/openings) -> rest (curtains, mounts, cameras, furniture, lights) -> postFix (curtain resize, stored cameras)
  const batches = [...chunk50(stage1), ...chunk50(stage2), ...chunk50(rest), ...chunk50(postFix)];

  return {
    mountMode,
    mountSummary,
    rails,
    stands,
    trussZ,
    trussWalls,
    trussLegs,
    roomCm: { w: W, l: L, h: H },
    door: { wall: doorWall, start: doorStart, end: doorEnd, center: doorCenter, width: doorW, height: doorH },
    windowWall: { wall: winWall, start: winRowStart, end: winRowEnd, windows, sill: winSill, height: winH },
    curtainInfo,
    captureRect: capRect,
    cameras,
    lights,
    desk: { x: deskX, y: deskY, angle: deskAngle, bounds: deskBounds },
    stationPos,
    scene: sceneInfo,
    lobby: lobbyInfo,
    storedCameras,
    warnings,
    batches
  };
}
