// Lazy-loaded full-screen 3D Room viewer for camplan web app (F17b).
// Nothing from three.js or three-gpu-pathtracer is loaded until the user clicks "3D Room".
import { buildScene } from './scene.mjs';
import { buildThreeScene } from './three-scene.mjs';
import { exportSceneGlb } from './glb.mjs';
import { buildPlanSvg } from './plan-svg.mjs';
import { checkPathTracerSupport, startRender, stopRender } from './render.mjs';

const THREE_CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
const ORBIT_CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/controls/OrbitControls.js';
const GLTF_CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/exporters/GLTFExporter.js';

let cachedDeps = null;
async function loadDeps() {
  if (cachedDeps) return cachedDeps;
  const [THREE, { OrbitControls }, { GLTFExporter }, theme] = await Promise.all([
    import(THREE_CDN),
    import(ORBIT_CDN),
    import(GLTF_CDN),
    fetch(new URL('./themes/prima-lab.json?v=f17h', import.meta.url)).then((r) => r.json())
  ]);
  cachedDeps = { THREE, OrbitControls, GLTFExporter, theme };
  return cachedDeps;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function isPhone() {
  return window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 640;
}

export async function openRoom3DViewer({ layout, scene: sceneOpts, lang = 'en' }) {
  const th = lang === 'th';
  const { THREE, OrbitControls, GLTFExporter, theme } = await loadDeps();

  const state = { overlays: false, lobby: true, curtains: 'closed', activeVp: 'Hero', rendering: false };
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#181622;display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;color:#fff;';
  overlay.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;background:#221e30;border-bottom:1px solid #352f4a;font-size:13px;">
      <strong style="color:#d6bcfa;margin-right:8px;">Prima 3D Room</strong>
      <span id="r3d-vps" style="display:flex;gap:6px;"></span>
      <span style="flex:1"></span>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" id="r3d-ov"> ${th ? 'Overlay' : 'Overlays'}</label>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" id="r3d-lb" checked> ${th ? 'Lobby' : 'Lobby'}</label>
      <button id="r3d-ct" style="padding:5px 10px;border-radius:6px;border:1px solid #4a4366;background:#2e2842;color:#fff;cursor:pointer;">${th ? 'ม่าน: ปิด' : 'Curtains: Closed'}</button>
      <button id="r3d-glb" style="padding:5px 10px;border-radius:6px;border:1px solid #4a4366;background:#2e2842;color:#fff;cursor:pointer;">GLB</button>
      <button id="r3d-svg" style="padding:5px 10px;border-radius:6px;border:1px solid #4a4366;background:#2e2842;color:#fff;cursor:pointer;">Plan SVG</button>
      <button id="r3d-ren" style="padding:5px 12px;border-radius:6px;border:none;background:#4d2994;color:#fff;font-weight:600;cursor:pointer;">${th ? 'Render ภาพ' : 'Render photo'}</button>
      <button id="r3d-close" style="padding:5px 10px;border-radius:6px;border:1px solid #4a4366;background:transparent;color:#fff;cursor:pointer;">✕</button>
    </div>
    <div id="r3d-wrap" style="position:relative;flex:1;overflow:hidden;">
      <div id="r3d-hud" style="position:absolute;left:12px;bottom:12px;background:rgba(20,16,32,.82);padding:8px 12px;border-radius:8px;font-size:12px;display:none;align-items:center;gap:10px;">
        <span id="r3d-prog">0 / 256</span>
        <button id="r3d-stop" style="padding:3px 9px;border-radius:5px;border:1px solid #888;background:#333;color:#fff;cursor:pointer;">${th ? 'หยุด' : 'Stop'}</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const wrap = overlay.querySelector('#r3d-wrap');
  const renBtn = overlay.querySelector('#r3d-ren');
  if (isPhone()) {
    renBtn.style.display = 'none';
    const note = document.createElement('div');
    note.style.cssText = 'position:absolute;left:12px;top:12px;background:rgba(20,16,32,.8);padding:6px 10px;border-radius:6px;font-size:11px;';
    note.textContent = th ? 'การ Render ภาพเหมาะสำหรับคอมพิวเตอร์' : 'Path-traced rendering is meant for desktop';
    wrap.appendChild(note);
  }

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(wrap.clientWidth, wrap.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = theme.render?.exposure ?? 1.05;
  wrap.appendChild(renderer.domElement);

  const camera = new THREE.PerspectiveCamera(62, wrap.clientWidth / Math.max(1, wrap.clientHeight), 0.1, 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  let curSceneJson, curBuilt, animId = 0;

  const setVp = (name) => {
    const vp = curSceneJson.viewpoints.find((v) => v.name === name) || curSceneJson.viewpoints[0];
    if (!vp) return;
    state.activeVp = vp.name;
    camera.fov = vp.fov;
    camera.position.set(...vp.position);
    camera.updateProjectionMatrix();
    controls.target.set(...vp.target);
    controls.update();
  };

  const rebuild = () => {
    curSceneJson = buildScene({
      layout,
      theme,
      scene: sceneOpts,
      options: { overlays: state.overlays, noLobby: !state.lobby, curtains: state.curtains }
    });
    curBuilt = buildThreeScene(THREE, curSceneJson);
    curBuilt.scene.background = new THREE.Color(theme.render?.background_color || '#DCE5EF');
    const vps = overlay.querySelector('#r3d-vps');
    vps.innerHTML = '';
    for (const vp of curSceneJson.viewpoints) {
      const b = document.createElement('button');
      b.textContent = vp.name;
      b.style.cssText = 'padding:4px 9px;border-radius:6px;border:1px solid #4a4366;background:#2e2842;color:#fff;cursor:pointer;font-size:12px;';
      b.onclick = () => setVp(vp.name);
      vps.appendChild(b);
    }
    setVp(state.activeVp);
  };
  rebuild();

  const onResize = () => {
    const w = wrap.clientWidth, h = Math.max(1, wrap.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  window.addEventListener('resize', onResize);

  const loop = () => {
    if (!state.rendering) {
      controls.update();
      renderer.render(curBuilt.scene, camera);
    }
    animId = requestAnimationFrame(loop);
  };
  loop();

  overlay.querySelector('#r3d-ov').onchange = (e) => { state.overlays = e.target.checked; if (curBuilt?.overlays) curBuilt.overlays.visible = state.overlays; };
  overlay.querySelector('#r3d-lb').onchange = (e) => { state.lobby = e.target.checked; rebuild(); };
  overlay.querySelector('#r3d-ct').onclick = (e) => {
    state.curtains = state.curtains === 'closed' ? 'open' : 'closed';
    e.target.textContent = state.curtains === 'closed' ? (th ? 'ม่าน: ปิด' : 'Curtains: Closed') : (th ? 'ม่าน: เปิด' : 'Curtains: Open');
    rebuild();
  };
  overlay.querySelector('#r3d-glb').onclick = async () => {
    const glb = await exportSceneGlb(curSceneJson, THREE, GLTFExporter);
    downloadBlob(new Blob([glb], { type: 'model/gltf-binary' }), `room-${curSceneJson.room.w}x${curSceneJson.room.l}m.glb`);
  };
  overlay.querySelector('#r3d-svg').onclick = () => {
    const svg = buildPlanSvg(curSceneJson, { title: 'Prima Motion Lab', date: new Date().toISOString().slice(0, 10) });
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `plan-${curSceneJson.room.w}x${curSceneJson.room.l}m.svg`);
  };

  const hud = overlay.querySelector('#r3d-hud');
  const prog = overlay.querySelector('#r3d-prog');
  overlay.querySelector('#r3d-stop').onclick = () => stopRender();

  renBtn.onclick = async () => {
    const sup = checkPathTracerSupport(renderer);
    if (!sup.ok) {
      alert(th ? `ไม่รองรับ Path tracing (${sup.reason}) จะบันทึกภาพหน้าจอแทน` : `Path tracing unavailable (${sup.reason}). Saving WebGL screenshot instead.`);
      renderer.domElement.toBlob((b) => b && downloadBlob(b, `${state.activeVp}-${curSceneJson.room.w}x${curSceneJson.room.l}m.png`), 'image/png');
      return;
    }
    state.rendering = true;
    hud.style.display = 'flex';
    const targetSamples = theme.render?.samples_default ?? 256;
    try {
      const blob = await startRender({
        renderer,
        scene: curBuilt.scene,
        camera,
        THREE,
        samples: targetSamples,
        exposure: theme.render?.exposure ?? 1.05,
        onProgress: (d, t) => { prog.textContent = `${d} / ${t}`; }
      });
      if (blob) downloadBlob(blob, `${state.activeVp}-${curSceneJson.room.w}x${curSceneJson.room.l}m.png`);
    } catch (err) {
      alert((th ? 'Render ไม่สำเร็จ: ' : 'Render failed: ') + err.message);
    } finally {
      state.rendering = false;
      hud.style.display = 'none';
    }
  };

  overlay.querySelector('#r3d-close').onclick = () => {
    stopRender();
    cancelAnimationFrame(animId);
    window.removeEventListener('resize', onResize);
    controls.dispose();
    renderer.dispose();
    overlay.remove();
  };
}
