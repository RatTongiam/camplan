import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REMOTE_CORE_URL = 'https://camplan.primamotion.tech/index.html';
export const FALLBACK_HTML_PATH = path.join(__dirname, 'fallback-index.html');
const REFRESH_MS = 60 * 60 * 1000;

export const DISCLAIMER = {
  en: 'This tool is provided only to support preliminary assessment and planning of camera placement. All results come from a geometric model combined with camera specifications and values set by the user. The model does not account for occlusion by people or objects (except the simplified mannequin test), reflections, lighting conditions, mounting structures and calibration quality. Camera specifications were collected from publicly available sources and may be incomplete or inaccurate. Prima Motion Co., Ltd. accepts no liability for any loss or cost arising from the use of these results. Contact hello@primamotion.tech for a real project.',
  th: 'เครื่องมือนี้จัดทำขึ้นเพื่อช่วยประเมินและวางแผนตำแหน่งการติดตั้งกล้องในเบื้องต้นเท่านั้น ผลลัพธ์ทั้งหมดได้จากการคำนวณด้วยแบบจำลองทางเรขาคณิต ร่วมกับข้อมูลจำเพาะของกล้องและค่าที่ผู้ใช้กำหนดเอง แบบจำลองยังไม่ครอบคลุมปัจจัยหน้างานหลายประการ เช่น การบดบังจากคนหรือวัตถุ แสงสะท้อน สภาพแสง โครงสร้างสำหรับยึดกล้อง และคุณภาพของการ calibrate ข้อมูลจำเพาะของกล้องรวบรวมจากเอกสารที่เผยแพร่ต่อสาธารณะซึ่งอาจไม่ครบถ้วนหรือคลาดเคลื่อน บริษัท พริมา โมชั่น จำกัด ไม่รับผิดชอบต่อความเสียหายหรือค่าใช้จ่ายใด ๆ ติดต่อ hello@primamotion.tech สำหรับโครงการจริง'
};

function makeDomStub() {
  const elStub = () => ({
    checked: false,
    hidden: false,
    value: '',
    textContent: '',
    innerHTML: '',
    classList: { toggle: () => {}, add: () => {}, remove: () => {} },
    style: { setProperty: () => {} },
    dataset: {},
    addEventListener: () => {},
    setAttribute: () => {},
    getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }),
    closest: () => null
  });
  return {
    document: {
      documentElement: { lang: 'en' },
      body: { classList: { toggle: () => {} }, appendChild: () => {} },
      getElementById: elStub,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: elStub,
      addEventListener: () => {}
    },
    window: { addEventListener: () => {}, location: { search: '', href: 'https://camplan.primamotion.tech/' } },
    location: { protocol: 'https:', search: '', href: 'https://camplan.primamotion.tech/' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  };
}

export function loadCoreFromHtml(html, source = 'unknown') {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainMatch = scripts.find((m) => m[1].includes('const BRANDS'));
  if (!mainMatch) throw new Error('Main <script> with BRANDS not found in HTML');
  let code = mainMatch[1];
  const bootMarker = '/* ======================= boot ======================= */';
  const bootIdx = code.indexOf(bootMarker);
  if (bootIdx > 0) code = code.slice(0, bootIdx);

  const coreHash = createHash('sha256').update(code, 'utf8').digest('hex');
  const stubs = makeDomStub();
  const ctx = {
    ...stubs,
    URLSearchParams,
    btoa,
    atob,
    setTimeout,
    clearTimeout,
    performance,
    console: { log: () => {}, warn: () => {}, error: () => {} }
  };
  vm.createContext(ctx);
  vm.runInContext(
    code + '\nthis.__core = { BRANDS, S, parse, sigOf, makeGrid, basis, baselineCams, symmetricCams, makeState, summarize, optimize, zoneStats, errStats, livePix, tt, f1, f2, num, encodeCams, decodeCams, stateToQuery, applyQuery, cmpPerson, OPTIMIZE_SUPPORTS_DEADLINE: typeof OPTIMIZE_SUPPORTS_DEADLINE !== "undefined" ? OPTIMIZE_SUPPORTS_DEADLINE : false };',
    ctx
  );
  const core = ctx.__core;
  const defaultS = JSON.parse(JSON.stringify(core.S));

  // Smoke test on default room
  const P = core.parse();
  const G = core.makeGrid(P);
  const res = core.summarize(core.makeState(P, G, core.baselineCams(P)), P, G);
  if (!Number.isFinite(res.volK) || res.volK <= 0) {
    throw new Error('Core smoke test failed: invalid capture volume');
  }

  return {
    ...core,
    html,
    defaultS,
    coreHash,
    supportsDeadline: Boolean(core.OPTIMIZE_SUPPORTS_DEADLINE),
    source,
    fetchedAt: new Date().toISOString()
  };
}

export function normalizeName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function lensLabelText(lbl, lang = 'en') {
  if (lbl && typeof lbl === 'object') return String(lbl[lang] || lbl.en || lbl.th || '');
  return String(lbl ?? '');
}

export function resolveModel(core, brandKey, modelQuery, lensQuery) {
  const bKey = String(brandKey || 'optitrack').trim().toLowerCase();
  const brand = core.BRANDS.find((b) => b.key.toLowerCase() === bKey || b.name.toLowerCase() === bKey);
  if (!brand) {
    throw new Error(`Unknown brand "${brandKey}". Available brands: ${core.BRANDS.map((b) => b.key).join(', ')}`);
  }
  const qNorm = normalizeName(modelQuery);
  if (!qNorm) throw new Error('Parameter "model" is required.');

  const modelName = (m) => (typeof m.name === 'object' ? (m.name.en || m.name.th) : m.name);
  // Exact match on key or normalized name first
  let matches = brand.models.filter((m) => normalizeName(m.key) === qNorm || normalizeName(modelName(m)) === qNorm);
  if (!matches.length) {
    matches = brand.models.filter((m) => normalizeName(m.key).includes(qNorm) || normalizeName(modelName(m)).includes(qNorm));
  }
  if (matches.length === 0) {
    throw new Error(`Model "${modelQuery}" not found in ${brand.name}. Available models: ${brand.models.map((m) => modelName(m)).join(', ')}`);
  }
  if (matches.length > 1) {
    throw new Error(`Ambiguous model "${modelQuery}". Candidates: ${matches.map((m) => modelName(m)).join(', ')}`);
  }
  const model = matches[0];
  let lensIdx = 0;
  if (lensQuery !== undefined && lensQuery !== null && lensQuery !== '') {
    if (typeof lensQuery === 'number' && Number.isInteger(lensQuery)) {
      if (lensQuery < 0 || lensQuery >= model.lenses.length) {
        throw new Error(`Lens index ${lensQuery} out of range (0..${model.lenses.length - 1})`);
      }
      lensIdx = lensQuery;
    } else {
      const lNorm = normalizeName(lensQuery);
      const idx = model.lenses.findIndex((l) => normalizeName(lensLabelText(l.label, 'en')).includes(lNorm) || normalizeName(lensLabelText(l.label, 'th')).includes(lNorm));
      if (idx < 0) {
        throw new Error(`Lens "${lensQuery}" not found for ${modelName(model)}. Available: ${model.lenses.map((l) => lensLabelText(l.label, 'en')).join(', ')}`);
      }
      lensIdx = idx;
    }
  }
  return { brand, model, lensIdx };
}

export function applyInputsToState(core, inputs) {
  // Reset S to default snapshot
  Object.keys(core.S).forEach((k) => delete core.S[k]);
  Object.assign(core.S, JSON.parse(JSON.stringify(core.defaultS)));

  const { brand, model, lensIdx } = resolveModel(core, inputs.brand || 'optitrack', inputs.model, inputs.lens);
  core.S.brand = brand.key;
  core.S.model = model.key;
  core.S.lens = lensIdx;
  core.S.inRange = '';
  core.S.inW = String(inputs.room_w);
  core.S.inL = String(inputs.room_l);
  core.S.inH = String(inputs.room_h);
  core.S.inN = String(inputs.camera_count);
  if (inputs.capture_height_m !== undefined) core.S.inCapH = String(inputs.capture_height_m);
  if (inputs.edge_margin_m !== undefined) core.S.inMargin = String(inputs.edge_margin_m);
  if (inputs.min_cameras !== undefined) core.S.inK = String(inputs.min_cameras);
  if (inputs.marker_mm !== undefined) core.S.inMk = String(inputs.marker_mm);
  if (inputs.min_marker_px !== undefined) core.S.inMinPx = String(inputs.min_marker_px);
  if (inputs.wall_only !== undefined) core.S.wallOnly = Boolean(inputs.wall_only);

  const P = core.parse();
  const G = core.makeGrid(P);
  const sig = core.sigOf(P);
  const shareUrl = 'https://camplan.primamotion.tech/?' + core.stateToQuery();

  const mName = typeof model.name === 'object' ? (model.name.en || model.name.th) : model.name;
  const lensObj = model.lenses[lensIdx];
  const lensRaw = lensObj?.label ?? String(lensIdx);
  const inputsUsed = {
    room_w: P.W,
    room_l: P.L,
    room_h: P.H,
    brand: brand.key,
    model: mName,
    lens: lensRaw,
    lens_label_en: lensLabelText(lensRaw, 'en') || String(lensIdx),
    lens_label_th: lensLabelText(lensRaw, 'th') || String(lensIdx),
    camera_count: P.N,
    capture_height_m: P.capH,
    edge_margin_m: P.margin,
    min_cameras: P.k,
    marker_mm: P.mkD * 1000,
    min_marker_px: P.minPx,
    wall_only: P.wallOnly
  };

  return { P, G, sig, share_url: shareUrl, inputs_used: inputsUsed };
}

let activeCore = null;
let refreshTimer = null;

async function fetchRemoteHtml(timeoutMs = 5000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(REMOTE_CORE_URL, { signal: ac.signal, headers: { 'cache-control': 'no-cache' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

export async function refreshCore(fetcher = fetchRemoteHtml) {
  try {
    const html = await fetcher();
    const next = loadCoreFromHtml(html, 'remote');
    activeCore = next;
    return { updated: true, coreHash: activeCore.coreHash };
  } catch (err) {
    return { updated: false, error: err.message, coreHash: activeCore ? activeCore.coreHash : null };
  }
}

export function isCoreReady() {
  return activeCore !== null;
}

export async function initCore({ skipRemote = false, startTimer = true, fastTimeoutMs = 2000 } = {}) {
  if (!skipRemote) {
    const res = await refreshCore(() => fetchRemoteHtml(fastTimeoutMs));
    if (res.updated) {
      if (startTimer && !refreshTimer) {
        refreshTimer = setInterval(() => { refreshCore(); }, REFRESH_MS);
        refreshTimer.unref();
      }
      return activeCore;
    }
  }
  const fallbackHtml = fs.readFileSync(FALLBACK_HTML_PATH, 'utf8');
  activeCore = loadCoreFromHtml(fallbackHtml, 'fallback');
  if (!skipRemote) {
    // Swap to remote core in the background when it arrives
    refreshCore(() => fetchRemoteHtml(15000)).catch(() => {});
  }
  if (startTimer && !refreshTimer) {
    refreshTimer = setInterval(() => { refreshCore(); }, REFRESH_MS);
    refreshTimer.unref();
  }
  return activeCore;
}

export function getCore() {
  if (!activeCore) throw new Error('Core not initialized');
  return activeCore;
}

export function stopCoreRefresh() {
  if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
}
