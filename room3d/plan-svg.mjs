// 1:50 A3 landscape SVG floor plan generator (pure JS, zero DOM, deterministic).
const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildPlanSvg(sceneJson, { title = 'Prima Motion Lab', date = '' } = {}) {
  // A3 landscape: 420 x 297 mm, scale 1:50 -> 1 m = 20 mm -> viewBox 420 x 297
  const W_MM = 420, H_MM = 297;
  const W = sceneJson.room.w, L = sceneJson.room.l, H = sceneJson.room.h;
  const totalL = sceneJson.lobby?.enabled ? L + sceneJson.lobby.depthM : L;
  // Auto-fit if room exceeds 1:50 printable box (360 x 215 mm)
  const scale = Math.min(20, 340 / Math.max(1, W), 205 / Math.max(1, totalL));
  const ox = (W_MM - W * scale) / 2;
  const oy = (H_MM - 40 - totalL * scale) / 2 + 10;
  const px = (x) => (ox + x * scale).toFixed(2);
  const py = (y) => (oy + y * scale).toFixed(2);
  const pm = (m) => (m * scale).toFixed(2);

  const out = [];
  out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 ${W_MM} ${H_MM}" font-family="Helvetica,Arial,sans-serif">`);
  out.push(`<rect width="${W_MM}" height="${H_MM}" fill="#ffffff"/>`);
  out.push(`<rect x="8" y="8" width="${W_MM - 16}" height="${H_MM - 16}" fill="none" stroke="#1f1d2b" stroke-width="0.6"/>`);

  // Floors
  for (const fl of sceneJson.floors) {
    const pts = fl.polygon.map(([x, y]) => `${px(x)},${py(y)}`).join(' ');
    const fill = fl.room === 'lobby' ? '#efe7d8' : '#f4f3f8';
    out.push(`<polygon points="${pts}" fill="${fill}" stroke="none"/>`);
  }

  // Capture area rectangle
  const [[cx0, cy0], [cx1, cy1]] = sceneJson.captureRect;
  out.push(`<rect x="${px(cx0)}" y="${py(cy0)}" width="${pm(cx1 - cx0)}" height="${pm(cy1 - cy0)}" fill="none" stroke="#4d2994" stroke-width="0.45" stroke-dasharray="2.5,1.8"/>`);

  // Walls
  for (const w of sceneJson.walls) {
    out.push(`<line x1="${px(w.x1)}" y1="${py(w.y1)}" x2="${px(w.x2)}" y2="${py(w.y2)}" stroke="#1f1d2b" stroke-width="${pm(w.thickness)}" stroke-linecap="square"/>`);
  }

  // Openings (door swings, sliding arrows, windows)
  for (const o of sceneJson.openings) {
    if (o.type === 'window') {
      const y = o.wall === 'north' ? 0 : L;
      out.push(`<line x1="${px(o.center - o.width / 2)}" y1="${py(y - 0.05)}" x2="${px(o.center + o.width / 2)}" y2="${py(y - 0.05)}" stroke="#3b82f6" stroke-width="1.2"/>`);
    } else if (o.type === 'sliding_glass_door') {
      const x0 = o.center - o.width / 2, x1 = o.center + o.width / 2;
      out.push(`<line x1="${px(x0)}" y1="${py(L)}" x2="${px(x1)}" y2="${py(L)}" stroke="#0ea5e9" stroke-width="1.4"/>`);
      out.push(`<text x="${px(o.center)}" y="${py(L) - 1.5}" font-size="2.8" text-anchor="middle" fill="#0369a1">SLIDING</text>`);
    } else if (o.type === 'double_door') {
      const y = o.wall === 'lobby-south' ? totalL : L;
      out.push(`<line x1="${px(o.center - o.width / 2)}" y1="${py(y)}" x2="${px(o.center + o.width / 2)}" y2="${py(y)}" stroke="#ffffff" stroke-width="${pm(0.14)}"/>`);
      const r = (o.width / 2) * scale;
      out.push(`<path d="M ${px(o.center - o.width / 2)} ${py(y)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${px(o.center)} ${py(y - o.width / 2)}" fill="none" stroke="#475569" stroke-width="0.35"/>`);
      out.push(`<path d="M ${px(o.center + o.width / 2)} ${py(y)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 0 ${px(o.center)} ${py(y - o.width / 2)}" fill="none" stroke="#475569" stroke-width="0.35"/>`);
    }
  }

  // Rails / truss / furniture outlines
  for (const obj of sceneJson.objects) {
    if (['downlight', 'curtain_rod', 'curtain', 'sliding_glass_door', 'double_door', 'window', 'strip'].includes(obj.asset)) continue;
    const x = obj.position[0], y = obj.position[2];
    const [sx, , sz] = obj.size || [0.5, 0.5, 0.5];
    const rot = obj.rotationDeg || 0;
    const w = rot === 90 || rot === 270 ? sz : sx;
    const d = rot === 90 || rot === 270 ? sx : sz;
    if (obj.asset === 'human') {
      out.push(`<circle cx="${px(x)}" cy="${py(y)}" r="${pm(0.22)}" fill="#4d2994" fill-opacity="0.22" stroke="#4d2994" stroke-width="0.4"/>`);
    } else {
      const col = obj.id.startsWith('LOBBY counter') ? '#4d2994' : '#64748b';
      out.push(`<rect x="${px(x - w / 2)}" y="${py(y - d / 2)}" width="${pm(w)}" height="${pm(d)}" fill="${col}" fill-opacity="0.16" stroke="${col}" stroke-width="0.35"/>`);
    }
  }

  // Cameras + FOV wedges + labels
  for (const c of sceneJson.cameras) {
    const yaw = (c.yaw_deg * Math.PI) / 180;
    const hfov = ((c.fov_deg?.[0] || 56) * Math.PI) / 360;
    const r = 1.2;
    const a1 = yaw - hfov, a2 = yaw + hfov;
    out.push(`<path d="M ${px(c.x)} ${py(c.y)} L ${px(c.x + Math.cos(a1) * r)} ${py(c.y + Math.sin(a1) * r)} A ${pm(r)} ${pm(r)} 0 0 1 ${px(c.x + Math.cos(a2) * r)} ${py(c.y + Math.sin(a2) * r)} Z" fill="#ef94ca" fill-opacity="0.22" stroke="#ab1d79" stroke-width="0.25"/>`);
    out.push(`<circle cx="${px(c.x)}" cy="${py(c.y)}" r="1.8" fill="#272030" stroke="#ab1d79" stroke-width="0.45"/>`);
    out.push(`<text x="${px(c.x)}" y="${(Number(py(c.y)) - 2.6).toFixed(2)}" font-size="3.2" font-weight="bold" text-anchor="middle" fill="#1f1d2b">C${c.index}</text>`);
  }

  // Overall dimensions
  out.push(`<text x="${px(W / 2)}" y="${(Number(py(0)) - 5).toFixed(2)}" font-size="3.8" text-anchor="middle" fill="#1f1d2b">${W.toFixed(2)} m</text>`);
  out.push(`<text x="${(Number(px(0)) - 6).toFixed(2)}" y="${py(L / 2)}" font-size="3.8" text-anchor="middle" fill="#1f1d2b" transform="rotate(-90 ${(Number(px(0)) - 6).toFixed(2)} ${py(L / 2)})">${L.toFixed(2)} m</text>`);

  // Title block
  const ty = H_MM - 28;
  out.push(`<rect x="8" y="${ty}" width="${W_MM - 16}" height="20" fill="#f8f7fc" stroke="#1f1d2b" stroke-width="0.5"/>`);
  out.push(`<text x="14" y="${ty + 7}" font-size="4.8" font-weight="bold" fill="#4d2994">${esc(title)}</text>`);
  out.push(`<text x="14" y="${ty + 13.5}" font-size="3.4" fill="#1f1d2b">Room: ${W} × ${L} × ${H} m · Cameras: ${sceneJson.cameras.length} (${sceneJson.mountMode.toUpperCase()}) · Scale 1:${Math.round(1000 / scale)}${date ? ` · ${esc(date)}` : ''}</text>`);
  if (sceneJson.meta?.shareUrl) {
    out.push(`<text x="14" y="${ty + 18}" font-size="2.0" fill="#6b6778">${esc(sceneJson.meta.shareUrl.slice(0, 180))}</text>`);
  }
  out.push(`</svg>\n`);
  return out.join('\n');
}
