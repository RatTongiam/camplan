// Pure layout generator for Sweet Home 3D motion analysis lab (F14/F14b).
// Zero network / FS side effects; identical input always produces identical batches JSON.

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

export function hexToInt(hex) {
  return parseInt(String(hex).replace(/^#/, ''), 16) & 0xFFFFFF;
}

export function determineMountMode(room, theme) {
  return Math.max(room.w, room.l) > theme.mount.truss_min_side_m ? 'truss' : 'rail';
}

export function camplanExportArgs(room, model, count, layout, theme) {
  const mode = determineMountMode(room, theme);
  const walkwayM = theme.floor.walkway_m ?? 1.2;
  if (mode === 'truss') {
    const inset = theme.mount.truss.inset_cm / 100;
    const edgeMargin = Math.max(0.3, r2(walkwayM - inset));
    return {
      mode,
      insetCm: theme.mount.truss.inset_cm,
      args: {
        room_w: r2(room.w - 2 * inset),
        room_l: r2(room.l - 2 * inset),
        room_h: r2(room.h - 0.4),
        model,
        camera_count: count,
        layout,
        wall_only: true,
        edge_margin_m: edgeMargin
      }
    };
  }
  return {
    mode,
    insetCm: 0,
    args: {
      room_w: room.w,
      room_l: room.l,
      room_h: room.h,
      model,
      camera_count: count,
      layout,
      wall_only: true,
      edge_margin_m: walkwayM
    }
  };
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
  return {
    action: 'generate_shape',
    params: {
      name,
      mode: 'extrude',
      polygon: [[r2(x0), r2(y0)], [r2(x1), r2(y0)], [r2(x1), r2(y1)], [r2(x0), r2(y1)]],
      elevation: r2(z0),
      height: r2(height),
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

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function rectContains(rect, x, y) {
  return x >= rect[0][0] && x <= rect[1][0] && y >= rect[0][1] && y <= rect[1][1];
}

function pickShiftAlongWall(prefStart, width, wallLen, blockedIntervals, minEdge = 15) {
  const fits = (s) => s >= minEdge && s + width <= wallLen - minEdge && blockedIntervals.every(([a, b]) => s + width <= a || s >= b);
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

export function buildPlan({ room, exportData, theme, options = {} }) {
  const W = room.w * 100;
  const L = room.l * 100;
  const H = room.h * 100;
  const wallThick = 10;
  const halfT = wallThick / 2;
  const mountMode = determineMountMode(room, theme);
  const insetCm = mountMode === 'truss' ? theme.mount.truss.inset_cm : 0;
  const trussZ = H - 40;
  const trussSec = theme.mount.truss.section_cm;
  const curtains = options.curtains || theme.bay_window.curtains_default || 'closed';
  const showOverlays = !!options.overlays;
  const forcePlatesN = Number(options.forcePlates || 0);
  const off = theme.angle_offsets_deg || {};
  const warnings = [];

  const cameras = exportData.cameras.map((c) => {
    const x = r2(c.x * 100 + insetCm);
    const y = r2(c.y * 100 + insetCm);
    const z = mountMode === 'truss' ? r2(Math.min(c.z * 100, trussZ - 12)) : r2(c.z * 100);
    return { ...c, xCm: x, yCm: y, zCm: z };
  });

  const capSrc = exportData.capture_area.rect;
  const capRect = [
    [r2(capSrc[0][0] * 100 + insetCm), r2(capSrc[0][1] * 100 + insetCm)],
    [r2(capSrc[1][0] * 100 + insetCm), r2(capSrc[1][1] * 100 + insetCm)]
  ];
  const capCx = r2((capRect[0][0] + capRect[1][0]) / 2);
  const capCy = r2((capRect[0][1] + capRect[1][1]) / 2);

  // Rail cameras only block an opening if lower than opening head + 20 cm
  const bw = theme.bay_window;
  const doorHead = (theme.door.height_cm || 208) + 20;
  const winHead = bw.sill_cm + 174 + 20;
  const blockedNorth = [];
  const blockedSouth = [];
  if (mountMode === 'rail') {
    for (const c of cameras) {
      if (c.wall === 'y0' && c.zCm < winHead) blockedNorth.push([c.xCm - 50, c.xCm + 50]);
      if (c.wall === 'yL' && c.zCm < doorHead) blockedSouth.push([c.xCm - 50, c.xCm + 50]);
    }
  }

  // 8. Bay window geometry on north wall (y = 0)
  const bayDepth = bw.depth_cm;
  const baySideDx = Math.round(Math.sqrt(Math.max(0, bw.side_width_cm ** 2 - bayDepth ** 2)));
  const bayTotalW = bw.center_width_cm + 2 * baySideDx;
  const bayPrefX0 = (W - bayTotalW) / 2;
  let bayX0 = pickShiftAlongWall(bayPrefX0, bayTotalW, W, blockedNorth, 20);
  if (bayX0 === null) {
    bayX0 = r2(clamp(bayPrefX0, 20, Math.max(20, W - bayTotalW - 20)));
    warnings.push('Bay window overlaps a low rail-mode camera on the north wall; kept centred.');
  }
  const bayX1 = r2(bayX0 + bayTotalW);
  const bayInX0 = r2(bayX0 + baySideDx);
  const bayInX1 = r2(bayX1 - baySideDx);

  // 7. Double door on south wall (y = L)
  const doorW = theme.door.width_cm || 170;
  const doorPrefX0 = (W - doorW) / 2;
  let doorX0 = pickShiftAlongWall(doorPrefX0, doorW, W, blockedSouth, 20);
  if (doorX0 === null) {
    doorX0 = r2(clamp(doorPrefX0, 20, Math.max(20, W - doorW - 20)));
    warnings.push('Door overlaps a low rail-mode camera on the south wall; kept centred.');
  }
  const doorX1 = r2(doorX0 + doorW);
  const doorCx = r2((doorX0 + doorX1) / 2);

  // ---------- Batch stage 1: create walls + create room polygon + set_environment
  const wallDefs = [
    ['north-left', -halfT, -halfT, bayX0, -halfT],
    ['bay-left', bayX0, -halfT, bayInX0, -bayDepth - halfT],
    ['bay-center', bayInX0, -bayDepth - halfT, bayInX1, -bayDepth - halfT],
    ['bay-right', bayInX1, -bayDepth - halfT, bayX1, -halfT],
    ['north-right', bayX1, -halfT, W + halfT, -halfT],
    ['east', W + halfT, -halfT, W + halfT, L + halfT],
    ['south', W + halfT, L + halfT, -halfT, L + halfT],
    ['west', -halfT, L + halfT, -halfT, -halfT]
  ];
  const stage1 = [];
  for (const [label, xStart, yStart, xEnd, yEnd] of wallDefs) {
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
      points: [
        { x: 0, y: 0 }, { x: bayX0, y: 0 }, { x: bayInX0, y: -bayDepth }, { x: bayInX1, y: -bayDepth },
        { x: bayX1, y: 0 }, { x: W, y: 0 }, { x: W, y: L }, { x: 0, y: L }
      ],
      ceilingVisible: true,
      areaVisible: false,
      floorColor: theme.floor.color,
      ceilingColor: theme.ceiling.color
    }
  });
  stage1.push({
    action: 'set_environment',
    params: {
      lightColor: theme.environment.lightColor,
      ceilingLightColor: theme.environment.ceilingLightColor,
      skyColor: theme.environment.skyColor,
      groundColor: theme.environment.groundColor
    }
  });

  // ---------- Batch stage 2: modify walls/room, connect walls, place doors/windows (depend on stage 1 IDs)
  const stage2 = [];
  for (const [label] of wallDefs) {
    stage2.push({
      action: 'modify_wall',
      params: { id: `$wall:${label}`, color: theme.walls.color, shininess: 0 }
    });
  }
  for (let i = 0; i < wallDefs.length; i++) {
    const a = wallDefs[i][0];
    const b = wallDefs[(i + 1) % wallDefs.length][0];
    stage2.push({
      action: 'connect_walls',
      params: { wall1Id: `$wall:${a}`, wall2Id: `$wall:${b}`, wall1End: 'end', wall2End: 'start' }
    });
  }
  stage2.push({
    action: 'modify_room',
    params: { id: '$room:main', floorShininess: 0, ceilingShininess: 0 }
  });
  // Door on south wall (south wall runs from x = W+halfT to x = -halfT)
  const doorPos = r2((W + halfT - doorCx) / (W + wallThick));
  stage2.push({
    action: 'place_door_or_window',
    params: { catalogId: theme.door.catalogId, wallId: '$wall:south', position: clamp(doorPos, 0.05, 0.95), elevation: 0, sashPreset: 'double' }
  });
  // Bay windows (centred on each bay face)
  stage2.push({
    action: 'place_door_or_window',
    params: { catalogId: bw.center_window, wallId: '$wall:bay-center', position: 0.5, elevation: bw.sill_cm }
  });
  stage2.push({
    action: 'place_door_or_window',
    params: { catalogId: bw.side_window, wallId: '$wall:bay-left', position: 0.5, elevation: bw.sill_cm }
  });
  stage2.push({
    action: 'place_door_or_window',
    params: { catalogId: bw.side_window, wallId: '$wall:bay-right', position: 0.5, elevation: bw.sill_cm }
  });

  // ---------- Stage 3+: furniture, rails/truss, cameras, lights, overlays, stored cameras
  const rest = [];

  // Curtains across bay opening
  if (curtains === 'open') {
    rest.push({ action: 'place_furniture', params: { catalogId: bw.curtain, x: r2(bayX0 + 25), y: 8, elevation: 0, angle: r1(off.curtain || 0) } });
    rest.push({ action: 'place_furniture', params: { catalogId: bw.curtain, x: r2(bayX1 - 25), y: 8, elevation: 0, angle: r1(off.curtain || 0) } });
  } else {
    const panels = Math.max(1, Math.ceil(bayTotalW / 210));
    for (let i = 0; i < panels; i++) {
      const px = bayX0 + ((i + 0.5) * bayTotalW) / panels;
      rest.push({ action: 'place_furniture', params: { catalogId: bw.curtain, x: r2(px), y: 8, elevation: 0, angle: r1(off.curtain || 0) } });
    }
  }

  // RAIL or TRUSS
  const trussLegs = [];
  if (mountMode === 'rail') {
    const rl = theme.mount.rail;
    const byWall = { y0: [], yL: [], x0: [], xW: [] };
    for (const c of cameras) if (byWall[c.wall]) byWall[c.wall].push(c);
    for (const [wall, list] of Object.entries(byWall)) {
      if (!list.length) continue;
      const meanZ = r2(list.reduce((s, c) => s + c.zCm, 0) / list.length);
      const sec = rl.section_cm, st = rl.standoff_cm;
      if (wall === 'y0') rest.push(extrudeRect('RAIL north', 0, st, W, st + sec, meanZ - sec / 2, sec, rl.color));
      if (wall === 'yL') rest.push(extrudeRect('RAIL south', 0, L - st - sec, W, L - st, meanZ - sec / 2, sec, rl.color));
      if (wall === 'x0') rest.push(extrudeRect('RAIL west', st, 0, st + sec, L, meanZ - sec / 2, sec, rl.color));
      if (wall === 'xW') rest.push(extrudeRect('RAIL east', W - st - sec, 0, W - st, L, meanZ - sec / 2, sec, rl.color));
      for (const c of list) {
        rest.push(extrudeRect(`CLAMP C${c.index}`, c.xCm - 4, c.yCm - 3, c.xCm + 4, c.yCm + 3, c.zCm - 3, 6, rl.clamp_color));
      }
    }
  } else {
    const tr = theme.mount.truss;
    const hs = trussSec / 2;
    const tx0 = insetCm, ty0 = insetCm, tx1 = W - insetCm, ty1 = L - insetCm;
    rest.push(extrudeRect('TRUSS north', tx0 - hs, ty0 - hs, tx1 + hs, ty0 + hs, trussZ, trussSec, tr.color));
    rest.push(extrudeRect('TRUSS south', tx0 - hs, ty1 - hs, tx1 + hs, ty1 + hs, trussZ, trussSec, tr.color));
    rest.push(extrudeRect('TRUSS west', tx0 - hs, ty0 + hs, tx0 + hs, ty1 - hs, trussZ, trussSec, tr.color));
    rest.push(extrudeRect('TRUSS east', tx1 - hs, ty0 + hs, tx1 + hs, ty1 - hs, trussZ, trussSec, tr.color));

    const maxStep = tr.leg_spacing_max_m * 100;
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
      const sx = rectContains(capRect, lx, ly) ? (lx < capCx ? Math.min(lx, capRect[0][0] - hs - 5) : Math.max(lx, capRect[1][0] + hs + 5)) : lx;
      const sy = rectContains(capRect, sx, ly) ? (ly < capCy ? Math.min(ly, capRect[0][1] - hs - 5) : Math.max(ly, capRect[1][1] + hs + 5)) : ly;
      trussLegs.push([r2(sx), r2(sy)]);
      rest.push(extrudeRect(`TRUSS LEG ${trussLegs.length}`, sx - hs, sy - hs, sx + hs, sy + hs, 0, trussZ, tr.color));
    };
    for (const x of legPos(tx0, tx1)) { addLeg(x, ty0); addLeg(x, ty1); }
    for (const y of legPos(ty0, ty1)) { addLeg(tx0, y); addLeg(tx1, y); }
    for (const c of cameras) {
      rest.push(extrudeRect(`CLAMP C${c.index}`, c.xCm - 4, c.yCm - 4, c.xCm + 4, c.yCm + 4, trussZ - 12, 12, theme.mount.rail.clamp_color));
    }
  }

  // Cameras (meshes from camera_body_mm.parts) + labels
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

  // Downlights on regular grid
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
      rest.push({ action: 'place_furniture', params: { catalogId: lg.catalogId, x, y, elevation: lightZ, angle: 0 } });
    }
  }

  // Control station in corner next to door (south-west), outside capture rect
  const freeLeft = capRect[0][0];
  const freeBottom = L - capRect[1][1];
  const cs = theme.control_station;
  let deskX, deskY, deskAngle;
  if (freeLeft >= 120 && freeBottom >= 120) {
    deskX = r2(Math.min(75, capRect[0][0] - 45));
    deskY = r2(Math.max(L - 75, capRect[1][1] + 45));
    deskAngle = angleFacing(deskX, deskY, capCx, capCy, off.desk || 0);
  } else if (freeBottom >= 90 || freeLeft >= 90) {
    deskX = r2(Math.min(95, Math.max(45, freeLeft - 45)));
    deskY = r2(L - 48);
    deskAngle = angleFacing(deskX, deskY, deskX, 0, off.desk || 0);
  } else {
    deskX = 95;
    deskY = r2(L - 45);
    deskAngle = angleFacing(deskX, deskY, deskX, 0, off.desk || 0);
    warnings.push('room too tight for an operator outside the volume');
  }
  const rad = (deskAngle * Math.PI) / 180;
  const fDir = [-Math.sin(rad), Math.cos(rad)];
  const rDir = [Math.cos(rad), Math.sin(rad)];
  const opX = r2(deskX - fDir[0] * 58);
  const opY = r2(deskY - fDir[1] * 58);
  const stationPos = [deskX, deskY];

  rest.push({ action: 'place_furniture', params: { catalogId: cs.desk, x: deskX, y: deskY, elevation: 0, angle: deskAngle } });
  rest.push({ action: 'place_furniture', params: { catalogId: cs.drawers, x: r2(deskX + rDir[0] * 55), y: r2(deskY + rDir[1] * 55), elevation: 0, angle: deskAngle } });
  for (let m = 0; m < (cs.monitors || 2); m++) {
    const shift = (m - ((cs.monitors || 2) - 1) / 2) * 52;
    rest.push({
      action: 'place_furniture',
      params: { catalogId: cs.monitor, x: r2(deskX + fDir[0] * 20 + rDir[0] * shift), y: r2(deskY + fDir[1] * 20 + rDir[1] * shift), elevation: 72, angle: angleFacing(deskX, deskY, opX, opY, off.monitor || 0) }
    });
  }
  rest.push({ action: 'place_furniture', params: { catalogId: cs.keyboard, x: r2(deskX - fDir[0] * 12), y: r2(deskY - fDir[1] * 12), elevation: 72, angle: r1(((deskAngle + (off.keyboard || 0)) % 360 + 360) % 360) } });
  rest.push({ action: 'place_furniture', params: { catalogId: cs.mouse, x: r2(deskX - fDir[0] * 12 + rDir[0] * 32), y: r2(deskY - fDir[1] * 12 + rDir[1] * 32), elevation: 72, angle: r1(((deskAngle + (off.mouse || 0)) % 360 + 360) % 360) } });
  rest.push({ action: 'place_furniture', params: { catalogId: cs.chair, x: opX, y: opY, elevation: 0, angle: angleFacing(opX, opY, capCx, capCy, off.chair || 0) } });
  rest.push({ action: 'place_furniture', params: { catalogId: cs.operator, x: opX, y: opY, elevation: 0, angle: angleFacing(opX, opY, capCx, capCy, off.operator || 0) } });

  // Subject at capture centre, facing Hero camera
  const heroX = doorCx, heroY = r2(L - 80);
  rest.push({ action: 'place_furniture', params: { catalogId: theme.subject.catalogId, x: capCx, y: capCy, elevation: 0, angle: angleFacing(capCx, capCy, heroX, heroY, off.subject || 0) } });

  // Force plates + hidden overlay (2 plates)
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
        ...extrudeRect(`OVERLAY coverage ${i + 1}`, x0 * 100 + insetCm, y0 * 100 + insetCm, x1 * 100 + insetCm, y1 * 100 + insetCm, ov.coverage_z_m * 100, 0.5, ov.coverage_color, ov.coverage_alpha),
        _overlayHidden: !showOverlays
      });
    });
  }

  // Stored cameras (lookAt is { x, y, z } object)
  const storedCameras = [
    { name: 'Hero', x: heroX, y: heroY, z: 165, lookAt: { x: capCx, y: capCy, z: 100 }, fov: 62 },
    { name: 'Operator', x: r2(opX - fDir[0] * 60), y: r2(opY - fDir[1] * 60), z: 145, lookAt: { x: capCx, y: capCy, z: 110 }, fov: 62 },
    { name: 'Overview', x: r2(W - 40), y: 40, z: r2(H - 30), lookAt: { x: capCx, y: capCy, z: 90 }, fov: 70 }
  ];
  for (const sc of storedCameras) {
    rest.push({ action: 'set_camera', params: { mode: 'observer', x: sc.x, y: sc.y, z: sc.z, lookAt: sc.lookAt, fov: sc.fov } });
    rest.push({ action: 'store_camera', params: { name: sc.name } });
  }
  const hero = storedCameras[0];
  rest.push({ action: 'set_camera', params: { mode: 'observer', x: hero.x, y: hero.y, z: hero.z, lookAt: hero.lookAt, fov: hero.fov } });
  rest.push({ action: 'checkpoint', params: {} });

  // Assemble ordered batches (stage 1 must finish before stage 2 resolves IDs)
  const batches = [...chunk50(stage1), ...chunk50(stage2), ...chunk50(rest)];

  return {
    mountMode,
    insetCm,
    roomCm: { w: W, l: L, h: H },
    bayWindow: { x0: bayX0, x1: bayX1, inX0: bayInX0, inX1: bayInX1, depth: bayDepth },
    door: { x0: doorX0, x1: doorX1, cx: doorCx },
    captureRect: capRect,
    cameras,
    trussLegs,
    lights,
    stationPos,
    storedCameras,
    warnings,
    batches
  };
}
