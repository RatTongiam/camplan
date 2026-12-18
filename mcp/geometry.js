export const COORDINATE_SYSTEM = {
  units: 'm (positions), deg (angles)',
  origin: 'floor level at the room corner where x = 0 and y = 0',
  x_axis: 'along the room width W, 0..W',
  y_axis: 'along the room length L, 0..L',
  z_axis: 'up from the floor',
  handedness: 'right-handed (x, y on the floor, z up)',
  yaw: 'rotation about +z, 0° = facing +x, positive turns towards +y (counter-clockwise seen from above in +z-up; on 2D top-down plans with +y pointing down, +yaw appears clockwise)',
  pitch: 'positive = camera tilted down below horizontal',
  roll: '0 = normal, 90 = sensor rotated 90° (portrait)',
  conversion_hints: 'camplan 2D top-down plan draws y = 0 at the top and y = L at the bottom (same as SweetHome 3D): x_cm = x * 100, y_cm = y * 100 matches camplan\'s 2D plan orientation directly, whereas y_cm = (L - y) * 100 flips it top-to-bottom; state which you use.'
};

export function enrichCamera(core, c, index, P, modelLabel, lensLabel) {
  const b = core.basis(c);
  const zTarget = P.capH / 2;
  let t;
  if (Math.abs(b.fz) > 0.05) {
    const tCap = (zTarget - c.z) / b.fz;
    const tFloor = -c.z / b.fz;
    if (tCap > 0) t = tCap;
    else if (tFloor > 0) t = tFloor;
    else t = Math.hypot(P.W / 2 - c.x, P.L / 2 - c.y, zTarget - c.z);
  } else {
    t = Math.hypot(P.W / 2 - c.x, P.L / 2 - c.y, zTarget - c.z);
  }
  const walls = [['x0', c.x], ['xW', P.W - c.x], ['y0', c.y], ['yL', P.L - c.y]];
  let bestWall = walls[0];
  for (let i = 1; i < walls.length; i++) if (walls[i][1] < bestWall[1]) bestWall = walls[i];
  const isWall = bestWall[1] <= 0.1;

  return {
    index: index + 1,
    x: +core.f2(c.x),
    y: +core.f2(c.y),
    z: +core.f2(c.z),
    yaw_deg: Math.round((((c.yaw * 180 / Math.PI) % 360 + 360) % 360) * 10) / 10,
    pitch_deg: Math.round((c.pitch * 180 / Math.PI) * 10) / 10,
    roll_deg: c.roll ? 90 : 0,
    forward: [+b.fx.toFixed(4), +b.fy.toFixed(4), +b.fz.toFixed(4)],
    aim_point: [+(c.x + t * b.fx).toFixed(3), +(c.y + t * b.fy).toFixed(3), +(c.z + t * b.fz).toFixed(3)],
    fov_deg: c.roll ? [P.vfov, P.hfov] : [P.hfov, P.vfov],
    mount: isWall ? 'wall' : 'free',
    wall: isWall ? bestWall[0] : null,
    model: modelLabel,
    lens: lensLabel
  };
}

function mergeSliceRectangles(res, P, G, zTarget) {
  const zClamped = Math.min(G.th, Math.max(0, zTarget));
  const kz = Math.min(G.nz - 1, Math.max(0, Math.floor(zClamped / G.cz)));
  const per = G.nx * G.ny;
  const off = kz * per;
  const r3 = (v) => Math.round(v * 1000) / 1000;

  let active = new Map();
  const completed = [];

  for (let j = 0; j < G.ny; j++) {
    const rowRuns = [];
    let i = 0;
    while (i < G.nx) {
      if (res.cov[off + j * G.nx + i] >= P.k) {
        const i0 = i;
        while (i < G.nx && res.cov[off + j * G.nx + i] >= P.k) i++;
        rowRuns.push([i0, i]);
      } else {
        i++;
      }
    }
    const nextActive = new Map();
    for (const [i0, i1] of rowRuns) {
      const key = `${i0}:${i1}`;
      if (active.has(key)) {
        const r = active.get(key);
        r.j1 = j + 1;
        nextActive.set(key, r);
        active.delete(key);
      } else {
        nextActive.set(key, { i0, i1, j0: j, j1: j + 1 });
      }
    }
    for (const r of active.values()) completed.push(r);
    active = nextActive;
  }
  for (const r of active.values()) completed.push(r);

  let rects = completed.map((r) => [
    [r3(P.margin + r.i0 * G.cx), r3(P.margin + r.j0 * G.cy)],
    [r3(P.margin + r.i1 * G.cx), r3(P.margin + r.j1 * G.cy)]
  ]);
  if (rects.length > 50) {
    rects = rects
      .sort((a, b) => ((b[1][0] - b[0][0]) * (b[1][1] - b[0][1])) - ((a[1][0] - a[0][0]) * (a[1][1] - a[0][1])))
      .slice(0, 50);
  }
  return rects;
}

export function buildVolumeGeometry(res, P, G) {
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const heights = [...new Set([0.1, 1.0, P.capH].map((z) => +Math.min(P.capH, Math.max(0, z)).toFixed(3)))];
  const covered_footprint = {
    cell_size_m: [+G.cx.toFixed(4), +G.cy.toFixed(4)],
    slices: heights.map((z) => ({
      z_m: z,
      rectangles: mergeSliceRectangles(res, P, G, z)
    }))
  };

  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  let any = false;
  for (let q = 0; q < G.n; q++) {
    if (res.cov[q] < P.k) continue;
    any = true;
    x0 = Math.min(x0, G.xs[q] - G.cx / 2); x1 = Math.max(x1, G.xs[q] + G.cx / 2);
    y0 = Math.min(y0, G.ys[q] - G.cy / 2); y1 = Math.max(y1, G.ys[q] + G.cy / 2);
    z0 = Math.min(z0, G.zs[q] - G.cz / 2); z1 = Math.max(z1, G.zs[q] + G.cz / 2);
  }
  const covered_bbox = any ? [[r3(x0), r3(y0), r3(z0)], [r3(x1), r3(y1), r3(z1)]] : null;

  return {
    room: { w: P.W, l: P.L, h: P.H },
    capture_area: {
      rect: [[P.margin, P.margin], [r3(P.W - P.margin), r3(P.L - P.margin)]],
      capture_height_m: P.capH
    },
    covered_footprint,
    covered_bbox
  };
}
