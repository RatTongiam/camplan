// Browser / headless progressive GPU path tracer (F17b).
// Lazy-loads three-gpu-pathtracer@0.0.23 + three-mesh-bvh@0.8.3 from cdn.jsdelivr.net (or uses passed ptModule in CLI).

const PT_CDN = 'https://cdn.jsdelivr.net/npm/three-gpu-pathtracer@0.0.23/build/index.module.js';

let activeCancelled = false;
let activeRaf = 0;
let activeFinish = null;

export function checkPathTracerSupport(renderer) {
  const gl = renderer?.getContext?.();
  if (!gl) return { ok: false, reason: 'No WebGL context' };
  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  if (!isWebGL2) return { ok: false, reason: 'WebGL2 is required for path tracing' };
  const hasFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
  if (!hasFloat) return { ok: false, reason: 'EXT_color_buffer_float not supported on this GPU' };
  return { ok: true, reason: '' };
}

export function stopRender() {
  activeCancelled = true;
  if (activeRaf && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(activeRaf);
    activeRaf = 0;
  }
  if (typeof activeFinish === 'function') {
    const fn = activeFinish;
    activeFinish = null;
    fn();
  }
}

export async function startRender({ renderer, scene, camera, THREE, samples = 256, exposure = 1.05, onProgress, ptModule } = {}) {
  const support = checkPathTracerSupport(renderer);
  if (!support.ok) throw new Error(support.reason);

  activeCancelled = false;
  const mod = ptModule || await import(PT_CDN);
  const { WebGLPathTracer } = mod;

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  if (THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;

  const pt = new WebGLPathTracer(renderer);
  pt.bounces = 4;
  pt.multipleImportanceSampling = true;
  pt.filterGlossyFactor = 0.5;
  pt.minSamples = 0;
  pt.fadeDuration = 0;
  pt.enablePathTracing = true;
  pt.setScene(scene, camera);

  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      activeFinish = null;
      if (activeRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(activeRaf);
        activeRaf = 0;
      }
      renderer.domElement.toBlob((blob) => {
        try { pt.dispose?.(); } catch { /* ignore */ }
        resolve(blob);
      }, 'image/png');
    };
    activeFinish = finish;

    const step = () => {
      if (finished) return;
      if (activeCancelled) return finish();
      pt.renderSample();
      const done = Math.floor(pt.samples);
      if (typeof onProgress === 'function') onProgress(Math.min(done, samples), samples);
      if (done >= samples) return finish();
      activeRaf = requestAnimationFrame(step);
    };

    activeRaf = requestAnimationFrame(step);
  });
}
