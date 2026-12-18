#!/usr/bin/env node
// Regression & acceptance check for F8 mannequin motions (A1-A7).
// Compares static A/T, CMJ, and walk against `main:index.html` (|Δ| < 1e-9 m) and verifies treadmill, cycle, golf, and equipment occlusion.
const fs = require('fs');
const vm = require('vm');
const { execSync } = require('child_process');
const { performance } = require('perf_hooks');

function loadSim(html) {
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('No <script> found');
  let code = m[1];
  const cut = code.indexOf('function render()');
  if (cut > 0) code = code.slice(0, cut);
  const ctx = {
    document: { getElementById: () => ({}), addEventListener: () => {} },
    window: { addEventListener: () => {}, location: { search: '' } },
    localStorage: { getItem: () => null, setItem: () => {} },
    performance,
    console
  };
  vm.createContext(ctx);
  vm.runInContext(code + '\nthis.__exp = { S, parse, makeGrid, baselineCams, makeState, mqRun, mqPosed, mqBody, MQ_SPEC, vsub, vlen, tAp };', ctx);
  return ctx.__exp;
}

const mainHtml = execSync('git show main:index.html', { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
const curHtml = fs.readFileSync('index.html', 'utf8');
const M = loadSim(mainHtml);
const C = loadSim(curHtml);

function setup(E) {
  const P = E.parse();
  const G = E.makeGrid(P);
  const res = E.makeState(P, G, E.baselineCams(P));
  return { P, res };
}

const m0 = setup(M), c0 = setup(C);

// A1: Regression on static A/T, CMJ, walk
let maxDelta = 0, statsMatch = true;
[
  { mode: 'static', pose: 'A' },
  { mode: 'static', pose: 'T' },
  { mode: 'cmj', pose: 'A' },
  { mode: 'walk', pose: 'A' }
].forEach((cfg) => {
  M.S.mq.on = C.S.mq.on = true;
  M.S.mq.mode = C.S.mq.mode = cfg.mode;
  M.S.mq.pose = C.S.mq.pose = cfg.pose;
  const sm = M.mqRun(m0.res, m0.P);
  const sc = C.mqRun(c0.res, c0.P);
  if (sm.nf !== sc.nf) throw new Error(`Frame count mismatch in ${cfg.mode}/${cfg.pose}`);
  if (JSON.stringify(sm.stats) !== JSON.stringify(sc.stats)) {
    statsMatch = false;
    throw new Error(`Stats mismatch in ${cfg.mode}/${cfg.pose}`);
  }
  for (let f = 0; f < sm.nf; f++) {
    for (let j = 0; j < sm.nm; j++) {
      for (let k = 0; k < 3; k++) {
        const d = Math.abs(sm.frames[f].w[j][k] - sc.frames[f].w[j][k]);
        if (d > maxDelta) maxDelta = d;
      }
    }
  }
});
if (maxDelta >= 1e-9) throw new Error(`A1 failed: maxDelta=${maxDelta}`);

// Helper to run a new mode on default 12-camera layout
function runMode(mode, opts = {}) {
  Object.assign(C.S.mq, { on: true, mode, equip: true, treadSpd: '3.0', cycRpm: '90', cycTr: '45', golfHand: 'R', golfPel: '45', golfXf: '45' }, opts);
  const t0 = performance.now();
  const seq = C.mqRun(c0.res, c0.P);
  const ms = performance.now() - t0;
  return { seq, ms };
}

// A2: Continuity (< 0.25 m per frame) for treadmill, cycle, golf
function checkContinuity(seq, name) {
  let maxStep = 0;
  for (let f = 1; f < seq.nf; f++) {
    for (let j = 0; j < seq.nm; j++) {
      const d = Math.hypot(
        seq.frames[f].w[j][0] - seq.frames[f - 1].w[j][0],
        seq.frames[f].w[j][1] - seq.frames[f - 1].w[j][1],
        seq.frames[f].w[j][2] - seq.frames[f - 1].w[j][2]
      );
      if (d > maxStep) maxStep = d;
    }
  }
  if (maxStep > 0.25) throw new Error(`A2 continuity failed in ${name}: maxStep=${maxStep.toFixed(4)} m`);
  return maxStep;
}

// A3: Treadmill
const tm = runMode('treadmill');
const tmStep = checkContinuity(tm.seq, 'treadmill');
let tmMinFootZ = Infinity, tmPelMinX = Infinity, tmPelMaxX = -Infinity, flightFrames = 0;
const idxLHEE = C.MQ_SPEC.findIndex((s) => s.n === 'LFCC');
const idxRHEE = C.MQ_SPEC.findIndex((s) => s.n === 'RFCC');
const idxLTOE = C.MQ_SPEC.findIndex((s) => s.n === 'LFM2');
const idxRTOE = C.MQ_SPEC.findIndex((s) => s.n === 'RFM2');
for (let f = 0; f < tm.seq.nf; f++) {
  const fr = tm.seq.frames[f].w;
  [idxLHEE, idxRHEE, idxLTOE, idxRTOE].forEach((idx) => { if (fr[idx][2] < tmMinFootZ) tmMinFootZ = fr[idx][2]; });
  if (fr[idxLHEE][2] > 0.24 && fr[idxRHEE][2] > 0.24) flightFrames++;
  const px = tm.seq.poses[f].dx;
  if (px < tmPelMinX) tmPelMinX = px;
  if (px > tmPelMaxX) tmPelMaxX = px;
}
if (tm.seq.info.cad < 165 || tm.seq.info.cad > 185) throw new Error(`A3 cadence out of range: ${tm.seq.info.cad}`);
if (tmMinFootZ < 0.20) throw new Error(`A3 foot below 0.20 m: ${tmMinFootZ}`);
if (tmPelMaxX - tmPelMinX > 0.02) throw new Error(`A3 pelvis x drift > 2 cm`);
if (flightFrames < 8) throw new Error(`A3 insufficient flight frames: ${flightFrames}`);

// A4: Cycle
const cyc = runMode('cycle');
const cycStep = checkContinuity(cyc.seq, 'cycle');
let bdcKneeDeg = 0, maxRadErr = 0, maxHandErr = 0;
const Lth = C.vlen(C.vsub(cyc.seq.base.thL.a, cyc.seq.base.thL.b));
const Lsh = C.vlen(C.vsub(cyc.seq.base.skL.a, cyc.seq.base.skL.b));
const bdcPose = cyc.seq.poses[0];
bdcKneeDeg = bdcPose.kfL * 180 / Math.PI;
for (let f = 0; f < cyc.seq.nf; f++) {
  const pose = cyc.seq.poses[f];
  const T = C.mqPosed(cyc.seq.base, cyc.seq.h, pose);
  const ankL = C.tAp(T.skL, cyc.seq.base.skL.b);
  const rad = Math.hypot(ankL[0] - 0, ankL[2] - 0.27);
  maxRadErr = Math.max(maxRadErr, Math.abs(rad - 0.1725));
  const wrL = C.tAp(T.faL, cyc.seq.base.faL.b);
  const wrR = C.tAp(T.faR, cyc.seq.base.faR.b);
  maxHandErr = Math.max(maxHandErr,
    Math.hypot(wrL[0] - 0.50, wrL[1] - 0.20, wrL[2] - 0.94),
    Math.hypot(wrR[0] - 0.50, wrR[1] + 0.20, wrR[2] - 0.94)
  );
}
if (bdcKneeDeg < 25 || bdcKneeDeg > 30) throw new Error(`A4 knee flexion at BDC out of range: ${bdcKneeDeg}`);
if (maxRadErr > 0.001) throw new Error(`A4 pedal radius error > 1 mm: ${maxRadErr}`);
if (maxHandErr > 0.02) throw new Error(`A4 hand error > 2 cm: ${maxHandErr}`);

// A5: Golf
const golfR = runMode('golf', { golfHand: 'R' });
const golfStep = checkContinuity(golfR.seq, 'golf');
let maxGripGap = 0, maxFootMove = 0, topXFactor = 0;
const fTop = Math.round(1.3 * 30);
topXFactor = Math.abs(golfR.seq.poses[fTop].trAx * 180 / Math.PI);
const foot0L = golfR.seq.frames[0].w[idxLHEE], foot0R = golfR.seq.frames[0].w[idxRHEE];
for (let f = 0; f < golfR.seq.nf; f++) {
  const T = C.mqPosed(golfR.seq.base, golfR.seq.h, golfR.seq.poses[f]);
  const wrL = C.tAp(T.faL, golfR.seq.base.faL.b), wrR = C.tAp(T.faR, golfR.seq.base.faR.b);
  maxGripGap = Math.max(maxGripGap, Math.hypot(wrL[0] - wrR[0], wrL[1] - wrR[1], wrL[2] - wrR[2]));
  const fL = golfR.seq.frames[f].w[idxLHEE], fR = golfR.seq.frames[f].w[idxRHEE];
  maxFootMove = Math.max(maxFootMove,
    Math.hypot(fL[0] - foot0L[0], fL[1] - foot0L[1], fL[2] - foot0L[2]),
    Math.hypot(fR[0] - foot0R[0], fR[1] - foot0R[1], fR[2] - foot0R[2])
  );
}
// Left-handed mirror check (body-local y negated, yaw=0 centered at cx, cy0)
C.S.mq.yaw = '0'; C.S.mq.x = ''; C.S.mq.y = '';
const gR0 = runMode('golf', { golfHand: 'R', yaw: '0' }).seq;
const gL0 = runMode('golf', { golfHand: 'L', yaw: '0' }).seq;
let maxMirrorErr = 0;
const cyRoom = c0.P.L / 2;
for (let f = 0; f < gR0.nf; f++) {
  for (let j = 0; j < gR0.nm; j++) {
    const mR = gR0.frames[f].w[j];
    const name = C.MQ_SPEC[j].n;
    const oppName = name[0] === 'L' ? 'R' + name.slice(1) : name[0] === 'R' ? 'L' + name.slice(1) : name;
    const jOpp = C.MQ_SPEC.findIndex((s) => s.n === oppName);
    const mL = gL0.frames[f].w[jOpp];
    const dy = Math.abs((mR[1] - cyRoom) + (mL[1] - cyRoom));
    if (dy > maxMirrorErr) maxMirrorErr = dy;
  }
}
if (maxGripGap > 0.03) throw new Error(`A5 grip gap > 3 cm: ${maxGripGap}`);
if (maxFootMove > 0.01) throw new Error(`A5 foot move > 1 cm: ${maxFootMove}`);
if (Math.abs(topXFactor - 45) > 2) throw new Error(`A5 top X-factor=${topXFactor}`);
if (maxMirrorErr > 1e-6) throw new Error(`A5 mirror error=${maxMirrorErr}`);

// A6: Equipment blocks rays (compare equip: true vs equip: false)
const tmOff = runMode('treadmill', { equip: false }).seq;
const tmOn = runMode('treadmill', { equip: true }).seq;
const cycOff = runMode('cycle', { equip: false }).seq;
const cycOn = runMode('cycle', { equip: true }).seq;
const eqBlockTm = tmOn.stats.okTot < tmOff.stats.okTot || tmOn.stats.lostTot > tmOff.stats.lostTot;
const eqBlockCyc = cycOn.stats.okTot < cycOff.stats.okTot || cycOn.stats.lostTot > cycOff.stats.lostTot;
if (!eqBlockTm || !eqBlockCyc) throw new Error(`A6 failed: eqBlockTm=${eqBlockTm}, eqBlockCyc=${eqBlockCyc}`);

// A7: Timing < 400 ms per new mode
if (tm.ms >= 400 || cyc.ms >= 400 || golfR.ms >= 400) {
  throw new Error(`A7 timing >= 400 ms: tm=${tm.ms}, cyc=${cyc.ms}, golf=${golfR.ms}`);
}

console.log(JSON.stringify({
  A1_regression: { maxDelta, statsMatch },
  A2_continuity_m: { tm: +tmStep.toFixed(4), cyc: +cycStep.toFixed(4), golf: +golfStep.toFixed(4) },
  A3_treadmill: { cad: tm.seq.info.cad, flightFrames, minFootZ: +tmMinFootZ.toFixed(4), pelDriftX: +(tmPelMaxX - tmPelMinX).toFixed(6) },
  A4_cycle: { bdcKneeDeg: +bdcKneeDeg.toFixed(2), maxRadErr: +maxRadErr.toFixed(6), maxHandErr: +maxHandErr.toFixed(6) },
  A5_golf: { maxGripGap: +maxGripGap.toFixed(6), maxFootMove: +maxFootMove.toFixed(6), topXFactor: +topXFactor.toFixed(2), maxMirrorErr },
  A6_equipment_blocks: { tmOkOff: tmOff.stats.okTot, tmOkOn: tmOn.stats.okTot, cycOkOff: cycOff.stats.okTot, cycOkOn: cycOn.stats.okTot },
  A7_ms: { tm: +tm.ms.toFixed(1), cyc: +cyc.ms.toFixed(1), golf: +golfR.ms.toFixed(1) }
}, null, 2));
