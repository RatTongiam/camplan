import { parentPort, workerData } from 'node:worker_threads';
import { loadCoreFromHtml, applyInputsToState, DISCLAIMER } from './core-loader.js';
import { getCameraBodyMm } from './camera-bodies.js';
import { COORDINATE_SYSTEM, enrichCamera, buildVolumeGeometry } from './geometry.js';

function runOptimizeAsync(core, P, G, sig, deadline) {
  return new Promise((resolve) => {
    const h = {
      alive: () => true,
      prog: () => {},
      onTimer: () => {},
      done: (cams, info) => resolve({ cams, info: info || { complete: true, fraction: 1 } })
    };
    if (deadline) h.deadline = deadline;
    core.optimize(P, G, sig, h);
  });
}

async function computeSingle(core, inputs, budgetMs) {
  const layout = inputs.layout === 'optimized' ? 'optimized' : 'symmetric';
  const { P, G, sig, inputs_used } = applyInputsToState(core, inputs);
  core.S.layoutPref = layout === 'optimized' ? 'opt' : 'sym';
  let cams, optimizer = null, actualLayout = layout, layoutNote = null;
  if (layout === 'symmetric' && typeof core.symmetricCams === 'function') {
    cams = core.symmetricCams(P, G);
    if (cams.isFallback) {
      actualLayout = 'even_spacing';
      layoutNote = { th: 'ไม่พบ layout สมมาตรสำหรับจำนวนกล้องนี้ แสดงแบบเว้นระยะเท่ากันแทน', en: 'No symmetric layout found for this camera count; showing even spacing instead' };
    }
  } else {
    const deadline = core.supportsDeadline && budgetMs ? Date.now() + budgetMs : undefined;
    const out = await runOptimizeAsync(core, P, G, sig, deadline);
    cams = out.cams;
    optimizer = {
      complete: Boolean(out.info.complete),
      fraction: +Number(out.info.fraction ?? 1).toFixed(3),
      budget_s: +((budgetMs || 15000) / 1000).toFixed(2)
    };
  }
  const share_url = 'https://camplan.primamotion.tech/?' + core.stateToQuery(cams);
  const res = core.summarize(core.makeState(P, G, cams), P, G);
  const zs = core.zoneStats(res, P, G);
  const es = core.errStats(res, P, G);
  const sigPx = core.num(core.S.inSig, 0.1, 0.005, 5);
  const geom = buildVolumeGeometry(res, P, G);

  const cameras = cams.map((c, i) => enrichCamera(core, c, i, P, inputs_used.model, inputs_used.lens));
  const camera_body_mm = getCameraBodyMm(P.model.key);

  return {
    ...geom,
    coordinate_system: COORDINATE_SYSTEM,
    camera_body_mm,
    capture_volume_m3: +core.f1(res.volK),
    required_volume_m3: +core.f1(res.volTotal),
    capture_pct: +core.f1(res.fracK * 100),
    core_coverage_pct: zs.core.n ? +core.f1(zs.core.ok / zs.core.n * 100) : null,
    edge_coverage_pct: zs.edge.n ? +core.f1(zs.edge.ok / zs.edge.n * 100) : null,
    two_plus_cameras_pct: +core.f1(res.atLeast[2] / G.n * 100),
    mean_cameras_per_point: +core.f2(res.mean),
    error_3d_mm: es.n ? {
      mean: +core.f2(es.mean * sigPx * 1000),
      median: +core.f2(es.med * sigPx * 1000),
      p95: +core.f2(es.p95 * sigPx * 1000)
    } : null,
    cameras,
    inputs_used: { ...inputs_used, layout: actualLayout },
    layout: actualLayout,
    ...(layoutNote ? { note: layoutNote } : {}),
    share_url,
    optimizer,
    disclaimer: DISCLAIMER,
    coreHash: core.coreHash
  };
}

async function computeExportLayout(core, inputs, budgetMs) {
  let P, G, cams, modelLabel, lensLabel, share_url;
  const camsParam = inputs.cams || (inputs.share_url ? new URL(inputs.share_url).searchParams.get('cams') : null);
  if (inputs.share_url) {
    Object.keys(core.S).forEach((k) => delete core.S[k]);
    Object.assign(core.S, JSON.parse(JSON.stringify(core.defaultS)));
    core.applyQuery(new URL(inputs.share_url).search);
    P = core.parse();
    G = core.makeGrid(P);
    modelLabel = typeof P.model.name === 'object' ? (P.model.name.en || P.model.name.th) : P.model.name;
    lensLabel = P.model.lenses[core.S.lens]?.label || String(core.S.lens);
    if (camsParam) {
      cams = core.decodeCams(camsParam, P);
      if (!cams) throw new Error('Invalid or mismatched "cams" layout for the room/camera count in share_url.');
    } else if (core.S.layoutPref === 'opt') {
      const out = await runOptimizeAsync(core, P, G, core.sigOf(P), core.supportsDeadline ? Date.now() + budgetMs : undefined);
      cams = out.cams;
    } else {
      cams = core.symmetricCams(P, G);
    }
    share_url = 'https://camplan.primamotion.tech/?' + core.stateToQuery(cams);
  } else if (camsParam) {
    const st = applyInputsToState(core, inputs);
    P = st.P; G = st.G; modelLabel = st.inputs_used.model; lensLabel = st.inputs_used.lens;
    cams = core.decodeCams(camsParam, P);
    if (!cams) throw new Error('Invalid or mismatched "cams" layout for the provided room/camera count.');
    share_url = 'https://camplan.primamotion.tech/?' + core.stateToQuery(cams);
  } else {
    const single = await computeSingle(core, inputs, budgetMs);
    return {
      room: single.room,
      coordinate_system: single.coordinate_system,
      camera_body_mm: single.camera_body_mm,
      cameras: single.cameras,
      capture_area: single.capture_area,
      covered_footprint: single.covered_footprint,
      covered_bbox: single.covered_bbox,
      share_url: single.share_url,
      coreHash: single.coreHash
    };
  }
  const res = core.summarize(core.makeState(P, G, cams), P, G);
  const geom = buildVolumeGeometry(res, P, G);
  return {
    ...geom,
    coordinate_system: COORDINATE_SYSTEM,
    camera_body_mm: getCameraBodyMm(P.model.key),
    cameras: cams.map((c, i) => enrichCamera(core, c, i, P, modelLabel, lensLabel)),
    share_url,
    coreHash: core.coreHash
  };
}

(async () => {
  try {
    const { html, source, kind, inputs, budgetMs = 15000, compareTotalMs = 40000 } = workerData;
    const core = loadCoreFromHtml(html, source);
    if (kind === 'plan_volume') {
      const result = await computeSingle(core, inputs, budgetMs);
      parentPort.postMessage({ ok: true, result });
    } else if (kind === 'export_layout') {
      const result = await computeExportLayout(core, inputs, budgetMs);
      parentPort.postMessage({ ok: true, result });
    } else if (kind === 'compare_counts') {
      const rows = [];
      let baseMeta = null;
      const perCountMs = Math.min(budgetMs, Math.floor(compareTotalMs / inputs.camera_counts.length));
      for (const n of inputs.camera_counts) {
        const single = await computeSingle(core, { ...inputs, camera_count: n }, perCountMs);
        if (!baseMeta) baseMeta = { inputs_used: single.inputs_used, disclaimer: single.disclaimer, coreHash: single.coreHash };
        rows.push({
          camera_count: n,
          capture_volume_m3: single.capture_volume_m3,
          required_volume_m3: single.required_volume_m3,
          capture_pct: single.capture_pct,
          core_coverage_pct: single.core_coverage_pct,
          edge_coverage_pct: single.edge_coverage_pct,
          two_plus_cameras_pct: single.two_plus_cameras_pct,
          mean_cameras_per_point: single.mean_cameras_per_point,
          error_3d_mm: single.error_3d_mm,
          optimizer: single.optimizer,
          share_url: single.share_url
        });
      }
      const optRows = rows.filter((r) => r.optimizer);
      const cmpOpt = optRows.length
        ? { complete: optRows.every((r) => r.optimizer.complete), fraction: Math.min(...optRows.map((r) => r.optimizer.fraction)), budget_s: +(perCountMs / 1000).toFixed(2) }
        : null;
      const layout = inputs.layout === 'optimized' ? 'optimized' : 'symmetric';
      parentPort.postMessage({
        ok: true,
        result: {
          rows,
          layout,
          optimizer: cmpOpt,
          inputs_used: { ...baseMeta.inputs_used, layout, camera_counts: inputs.camera_counts },
          disclaimer: baseMeta.disclaimer,
          coreHash: baseMeta.coreHash
        }
      });
    } else {
      throw new Error(`Unknown worker kind: ${kind}`);
    }
  } catch (err) {
    parentPort.postMessage({ ok: false, error: err.message || String(err) });
  }
})();
