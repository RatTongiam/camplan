import { parentPort, workerData } from 'node:worker_threads';
import { loadCoreFromHtml, applyInputsToState, DISCLAIMER } from './core-loader.js';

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

  const cameras = cams.map((c, i) => ({
    index: i + 1,
    x: +core.f2(c.x),
    y: +core.f2(c.y),
    z: +core.f2(c.z),
    yaw_deg: Math.round(((c.yaw * 180 / Math.PI) % 360 + 360) % 360),
    pitch_deg: Math.round(c.pitch * 180 / Math.PI),
    roll_deg: c.roll ? 90 : 0
  }));

  return {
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

(async () => {
  try {
    const { html, source, kind, inputs, budgetMs = 15000, compareTotalMs = 40000 } = workerData;
    const core = loadCoreFromHtml(html, source);
    if (kind === 'plan_volume') {
      const result = await computeSingle(core, inputs, budgetMs);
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
