#!/usr/bin/env node
// Regression & acceptance check for F8/F8b mannequin motions.
// Measures every acceptance metric from posed segment transforms and end points (mqPosed).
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
  vm.runInContext(code + '\nthis.__exp = { S, parse, makeGrid, baselineCams, makeState, mqRun, mqPosed, mqBody, MQ_SPEC, vsub, vadd, vmul, vdot, vlen, tAp, rAp };', ctx);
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

// Helpers measuring directly from mqPosed(base, h, pose)
const angDeg = (u, v) => Math.acos(Math.min(1, Math.max(-1, C.vdot(u, v) / (C.vlen(u) * C.vlen(v))))) * 180 / Math.PI;
function kneeFlex(base, T, sd) {
  const thV = C.vsub(C.tAp(T['th' + sd], base['th' + sd].b), C.tAp(T['th' + sd], base['th' + sd].a));
  const skV = C.vsub(C.tAp(T['sk' + sd], base['sk' + sd].b), C.tAp(T['sk' + sd], base['sk' + sd].a));
  return angDeg(thV, skV);
}
function elbowFlex(base, T, sd) {
  const uaV = C.vsub(C.tAp(T['ua' + sd], base['ua' + sd].b), C.tAp(T['ua' + sd], base['ua' + sd].a));
  const faV = C.vsub(C.tAp(T['fa' + sd], base['fa' + sd].b), C.tAp(T['fa' + sd], base['fa' + sd].a));
  return angDeg(uaV, faV);
}
function handGrip(base, T, sd) {
  const a = C.tAp(T['hd' + sd], base['hd' + sd].a), b = C.tAp(T['hd' + sd], base['hd' + sd].b);
  return C.vmul(C.vadd(a, b), 0.5);
}
function soleZ(base, T, sd) {
  const a = C.tAp(T['ft' + sd], base['ft' + sd].a), b = C.tAp(T['ft' + sd], base['ft' + sd].b);
  return Math.min(a[2], b[2]) - base['ft' + sd].r;
}
function xFactorDeg(base, T) {
  const shL = C.tAp(T.thx, base.uaL.a), shR = C.tAp(T.thx, base.uaR.a);
  const shVec = C.vsub(shL, shR);
  const pelY = C.rAp(T.pel.R, [0, 1, 0]);
  let diff = (Math.atan2(shVec[1], shVec[0]) - Math.atan2(pelY[1], pelY[0])) * 180 / Math.PI;
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;
  return diff;
}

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
  if (sm.nf !== sc.nf || JSON.stringify(sm.stats) !== JSON.stringify(sc.stats)) {
    statsMatch = false;
    throw new Error(`A1 mismatch in ${cfg.mode}/${cfg.pose}`);
  }
  for (let f = 0; f < sm.nf; f++) for (let j = 0; j < sm.nm; j++) for (let k = 0; k < 3; k++) {
    maxDelta = Math.max(maxDelta, Math.abs(sm.frames[f].w[j][k] - sc.frames[f].w[j][k]));
  }
});
if (maxDelta >= 1e-9) throw new Error(`A1 failed: maxDelta=${maxDelta}`);

function runMode(mode, opts = {}) {
  Object.assign(C.S.mq, { on: true, mode, equip: true, treadSpd: '3.0', cycRpm: '90', cycTr: '45', golfHand: 'R', golfPel: '45', golfXf: '45' }, opts);
  const t0 = performance.now();
  const seq = C.mqRun(c0.res, c0.P);
  const ms = performance.now() - t0;
  return { seq, ms };
}
function checkContinuity(seq, name) {
  let maxStep = 0;
  for (let f = 1; f < seq.nf; f++) for (let j = 0; j < seq.nm; j++) {
    const a = seq.frames[f].w[j], b = seq.frames[f - 1].w[j];
    maxStep = Math.max(maxStep, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  }
  if (maxStep > 0.25) throw new Error(`A2 continuity failed in ${name}: ${maxStep}`);
  return maxStep;
}

// A3: Treadmill (measured from posed segments)
const tm = runMode('treadmill');
const tmStep = checkContinuity(tm.seq, 'treadmill');
let tmMinSole = Infinity, tmMaxSole = -Infinity, tmMaxKnee = 0, tmPelMinX = Infinity, tmPelMaxX = -Infinity, tmFlightFrames = 0;
for (let f = 0; f < tm.seq.nf; f++) {
  const T = C.mqPosed(tm.seq.base, tm.seq.h, tm.seq.poses[f]);
  const sL = soleZ(tm.seq.base, T, 'L'), sR = soleZ(tm.seq.base, T, 'R');
  tmMinSole = Math.min(tmMinSole, sL, sR);
  tmMaxSole = Math.max(tmMaxSole, sL, sR);
  if (sL > 0.22 && sR > 0.22) tmFlightFrames++;
  tmMaxKnee = Math.max(tmMaxKnee, kneeFlex(tm.seq.base, T, 'L'), kneeFlex(tm.seq.base, T, 'R'));
  const px = C.tAp(T.pel, [0, 0, 0.55 * tm.seq.h])[0];
  tmPelMinX = Math.min(tmPelMinX, px);
  tmPelMaxX = Math.max(tmPelMaxX, px);
}
if (tm.seq.info.cad < 165 || tm.seq.info.cad > 185) throw new Error(`Treadmill cadence: ${tm.seq.info.cad}`);
if (tmMaxKnee < 95 || tmMaxKnee > 115) throw new Error(`Treadmill peak swing knee out of 95-115°: ${tmMaxKnee.toFixed(1)}`);
if (tmMinSole < 0.20) throw new Error(`Treadmill sole < 0.20 m: ${tmMinSole}`);
if (tmPelMaxX - tmPelMinX > 0.02) throw new Error(`Treadmill pelvis x drift > 2 cm`);
if (tmFlightFrames < 8) throw new Error(`Treadmill flight frames too low: ${tmFlightFrames}`);

// A4: Cycle (measured from posed segments)
const cyc = runMode('cycle');
const cycStep = checkContinuity(cyc.seq, 'cycle');
const Tbdc = C.mqPosed(cyc.seq.base, cyc.seq.h, cyc.seq.poses[0]);
const cycBdcKnee = kneeFlex(cyc.seq.base, Tbdc, 'L');
let cycMinElbow = 180, cycMaxElbow = 0, cycMaxHandErr = 0, cycMaxRadErr = 0, cycMinSoleMargin = Infinity;
const hood = cyc.seq.info.hood;
const ballLocal = [0.0584 * cyc.seq.h, cyc.seq.base.ftL.a[1], 0.023 * cyc.seq.h - cyc.seq.base.ftL.r];
for (let f = 0; f < cyc.seq.nf; f++) {
  const T = C.mqPosed(cyc.seq.base, cyc.seq.h, cyc.seq.poses[f]);
  ['L', 'R'].forEach((sd) => {
    const el = elbowFlex(cyc.seq.base, T, sd);
    cycMinElbow = Math.min(cycMinElbow, el);
    cycMaxElbow = Math.max(cycMaxElbow, el);
    const g = handGrip(cyc.seq.base, T, sd);
    const hTarget = [hood[0], sd === 'L' ? hood[1] : -hood[1], hood[2]];
    cycMaxHandErr = Math.max(cycMaxHandErr, Math.hypot(g[0] - hTarget[0], g[1] - hTarget[1], g[2] - hTarget[2]));
  });
  const spL = C.tAp(T.ftL, ballLocal);
  cycMaxRadErr = Math.max(cycMaxRadErr, Math.abs(Math.hypot(spL[0] - 0, spL[2] - 0.27) - 0.1725));
  const spR = C.tAp(T.ftR, [ballLocal[0], -ballLocal[1], ballLocal[2]]);
  cycMinSoleMargin = Math.min(cycMinSoleMargin, soleZ(cyc.seq.base, T, 'L') - spL[2], soleZ(cyc.seq.base, T, 'R') - spR[2]);
}
if (cycBdcKnee < 25 || cycBdcKnee > 30) throw new Error(`Cycle BDC knee out of 25-30°: ${cycBdcKnee.toFixed(2)}`);
if (cycMinElbow < 15 || cycMaxElbow > 25) throw new Error(`Cycle elbow out of 15-25°: ${cycMinElbow.toFixed(1)}-${cycMaxElbow.toFixed(1)}`);
if (cycMaxHandErr > 0.02) throw new Error(`Cycle hand error > 2 cm: ${cycMaxHandErr}`);
if (cycMinSoleMargin < -0.02) throw new Error(`Cycle sole below spindle - 2 cm: ${cycMinSoleMargin}`);
if (cycMaxRadErr > 0.001) throw new Error(`Cycle pedal radius error > 1 mm: ${cycMaxRadErr}`);

// A5: Golf (measured from posed segments)
const golfR = runMode('golf', { golfHand: 'R' });
const golfStep = checkContinuity(golfR.seq, 'golf');
const fTop = Math.round(1.3 * 30);
const Ttop = C.mqPosed(golfR.seq.base, golfR.seq.h, golfR.seq.poses[fTop]);
const golfTopLeadEl = elbowFlex(golfR.seq.base, Ttop, 'L');
const golfTopTrailEl = elbowFlex(golfR.seq.base, Ttop, 'R');
const golfTopXFactor = Math.abs(xFactorDeg(golfR.seq.base, Ttop));
const clubTop = golfR.seq.poses[fTop].club;
const clubVec = C.vsub(clubTop.b, clubTop.a);
const shaftHorizDeg = Math.abs(Math.asin(clubVec[2] / C.vlen(clubVec)) * 180 / Math.PI);
const shaftTargetDeg = angDeg([clubVec[0], clubVec[1], 0], [0, 1, 0]);
let golfMaxGripGap = 0, golfMaxFootMove = 0;
const T0g = C.mqPosed(golfR.seq.base, golfR.seq.h, golfR.seq.poses[0]);
const ft0L = C.tAp(T0g.ftL, golfR.seq.base.ftL.b), ft0R = C.tAp(T0g.ftR, golfR.seq.base.ftR.b);
for (let f = 0; f < golfR.seq.nf; f++) {
  const T = C.mqPosed(golfR.seq.base, golfR.seq.h, golfR.seq.poses[f]);
  const gL = handGrip(golfR.seq.base, T, 'L'), gR = handGrip(golfR.seq.base, T, 'R');
  golfMaxGripGap = Math.max(golfMaxGripGap, Math.hypot(gL[0] - gR[0], gL[1] - gR[1], gL[2] - gR[2]));
  const fL = C.tAp(T.ftL, golfR.seq.base.ftL.b), fR = C.tAp(T.ftR, golfR.seq.base.ftR.b);
  golfMaxFootMove = Math.max(golfMaxFootMove,
    Math.hypot(fL[0] - ft0L[0], fL[1] - ft0L[1], fL[2] - ft0L[2]),
    Math.hypot(fR[0] - ft0R[0], fR[1] - ft0R[1], fR[2] - ft0R[2])
  );
}
const gR0 = runMode('golf', { golfHand: 'R', yaw: '0', x: '', y: '' }).seq;
const gL0 = runMode('golf', { golfHand: 'L', yaw: '0', x: '', y: '' }).seq;
let golfMirrorErr = 0;
const cyRoom = c0.P.L / 2;
for (let f = 0; f < gR0.nf; f++) for (let j = 0; j < gR0.nm; j++) {
  const name = C.MQ_SPEC[j].n;
  const opp = name[0] === 'L' ? 'R' + name.slice(1) : name[0] === 'R' ? 'L' + name.slice(1) : name;
  const jOpp = C.MQ_SPEC.findIndex((s) => s.n === opp);
  golfMirrorErr = Math.max(golfMirrorErr, Math.abs((gR0.frames[f].w[j][1] - cyRoom) + (gL0.frames[f].w[jOpp][1] - cyRoom)));
}
if (golfTopLeadEl > 20) throw new Error(`Golf top lead elbow > 20°: ${golfTopLeadEl}`);
if (golfTopTrailEl < 80 || golfTopTrailEl > 100) throw new Error(`Golf top trail elbow out of 80-100°: ${golfTopTrailEl}`);
if (shaftHorizDeg > 20 || shaftTargetDeg > 30) throw new Error(`Golf top shaft angles: horiz=${shaftHorizDeg}, target=${shaftTargetDeg}`);
if (golfMaxGripGap > 0.03) throw new Error(`Golf grip gap > 3 cm: ${golfMaxGripGap}`);
if (golfMaxFootMove > 0.01) throw new Error(`Golf foot move > 1 cm: ${golfMaxFootMove}`);
if (Math.abs(golfTopXFactor - 45) > 3) throw new Error(`Golf X-factor: ${golfTopXFactor}`);
if (golfMirrorErr > 1e-6) throw new Error(`Golf mirror err: ${golfMirrorErr}`);

// A6: Equipment blocks rays
const tmOff = runMode('treadmill', { equip: false }).seq;
const tmOn = runMode('treadmill', { equip: true }).seq;
const cycOff = runMode('cycle', { equip: false }).seq;
const cycOn = runMode('cycle', { equip: true }).seq;
if (tmOn.stats.okTot >= tmOff.stats.okTot || cycOn.stats.okTot >= cycOff.stats.okTot) {
  throw new Error('A6 failed: equipment did not block additional rays');
}

// A7: Timing < 400 ms
if (tm.ms >= 400 || cyc.ms >= 400 || golfR.ms >= 400) throw new Error(`A7 timing >= 400 ms`);

console.log(JSON.stringify({
  A1_regression: { maxDelta, statsMatch },
  A2_continuity_m: { tm: +tmStep.toFixed(4), cyc: +cycStep.toFixed(4), golf: +golfStep.toFixed(4) },
  cycle: {
    bdcKneeDeg: +cycBdcKnee.toFixed(2),
    elbowRangeDeg: [+cycMinElbow.toFixed(2), +cycMaxElbow.toFixed(2)],
    maxHandToHoodM: +cycMaxHandErr.toFixed(6),
    minSoleAboveSpindleM: +cycMinSoleMargin.toFixed(4),
    maxPedalRadErrM: +cycMaxRadErr.toFixed(6)
  },
  golf: {
    topLeadElbowDeg: +golfTopLeadEl.toFixed(2),
    topTrailElbowDeg: +golfTopTrailEl.toFixed(2),
    topShaftHorizDeg: +shaftHorizDeg.toFixed(2),
    topShaftTargetDeg: +shaftTargetDeg.toFixed(2),
    maxGripGapM: +golfMaxGripGap.toFixed(6),
    maxFootMoveM: +golfMaxFootMove.toFixed(6),
    topXFactorDeg: +golfTopXFactor.toFixed(2),
    mirrorErrM: golfMirrorErr
  },
  treadmill: {
    peakSwingKneeDeg: +tmMaxKnee.toFixed(2),
    minSoleZ: +tmMinSole.toFixed(4),
    maxSoleZ: +tmMaxSole.toFixed(4),
    cadence: tm.seq.info.cad,
    flightFrames: tmFlightFrames,
    pelDriftX: +(tmPelMaxX - tmPelMinX).toFixed(6)
  },
  A6_equipment_blocks: { tmOkOff: tmOff.stats.okTot, tmOkOn: tmOn.stats.okTot, cycOkOff: cycOff.stats.okTot, cycOkOn: cycOn.stats.okTot },
  A7_ms: { tm: +tm.ms.toFixed(1), cyc: +cyc.ms.toFixed(1), golf: +golfR.ms.toFixed(1) }
}, null, 2));
