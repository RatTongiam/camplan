import { parentPort, workerData } from 'node:worker_threads';
import { loadCoreFromHtml, applyInputsToState, DISCLAIMER } from './core-loader.js';

function runOptimizeAsync(core, P, G, sig) {
  return new Promise((resolve) => {
    core.optimize(P, G, sig, {
      alive: () => true,
      prog: () => {},
      onTimer: () => {},
      done: (cams) => resolve(cams)
    });
  });
}

async function computeSingle(core, inputs) {
  const { P, G, sig, share_url, inputs_used } = applyInputsToState(core, inputs);
  const cams = await runOptimizeAsync(core, P, G, sig);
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
    inputs_used,
    share_url,
    disclaimer: DISCLAIMER,
    coreHash: core.coreHash
  };
}

(async () => {
  try {
    const { html, source, kind, inputs } = workerData;
    const core = loadCoreFromHtml(html, source);
    if (kind === 'plan_volume') {
      const result = await computeSingle(core, inputs);
      parentPort.postMessage({ ok: true, result });
    } else if (kind === 'compare_counts') {
      const rows = [];
      let baseMeta = null;
      for (const n of inputs.camera_counts) {
        const single = await computeSingle(core, { ...inputs, camera_count: n });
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
          share_url: single.share_url
        });
      }
      parentPort.postMessage({
        ok: true,
        result: {
          rows,
          inputs_used: { ...baseMeta.inputs_used, camera_counts: inputs.camera_counts },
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
