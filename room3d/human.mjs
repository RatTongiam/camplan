// Procedural athletic mannequin built from smooth capsules/spheres (zero third-party models, zero DOM).
// Unified directional convention (F17f): at rotationDeg = 0, local +X = forward (chest/toes/knees point +X),
// +Y = up, +Z = right. Feet sit at y = 0 in standing poses.

export function buildHumanGroup(THREE, { height = 1.7, pose = 'static', color = '#8C8A94', accentColor = '#4D2994', roughness = 0.72 } = {}) {
  const s = Math.min(2.1, Math.max(1.3, Number(height || 1.7))) / 1.7;
  const root = new THREE.Group();
  root.name = `human_${pose}`;
  // Inner rig is built in +Z-forward coordinates and rotated +90 deg about +Y so +Z maps to +X (forward).
  const g = new THREE.Group();
  g.name = 'human_rig';
  g.rotation.y = Math.PI / 2;
  root.add(g);

  const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.04 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.65, metalness: 0.05 });

  const addSeg = (pA, pB, r, m = mat, name = '') => {
    const a = new THREE.Vector3(...pA).multiplyScalar(s);
    const b = new THREE.Vector3(...pB).multiplyScalar(s);
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) return null;
    const cyl = new THREE.Mesh(new THREE.CapsuleGeometry(r * s, Math.max(0.001, len - 2 * r * s), 6, 12), m);
    if (name) cyl.name = name;
    cyl.position.copy(a).addScaledVector(dir, 0.5);
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    cyl.castShadow = true;
    cyl.receiveShadow = true;
    g.add(cyl);
    return cyl;
  };

  const addJoint = (p, r, m = mat, name = '') => {
    const sph = new THREE.Mesh(new THREE.SphereGeometry(r * s, 12, 10), m);
    if (name) sph.name = name;
    sph.position.set(p[0] * s, p[1] * s, p[2] * s);
    sph.castShadow = true;
    sph.receiveShadow = true;
    g.add(sph);
    return sph;
  };

  if (pose === 'seated') {
    // Seated pose facing +X (via root rig rotation): hips at y=0.48, knees bent forward, feet flat at y=0, hands forward typing
    const hipY = 0.48, hipX = 0.105;
    addJoint([0, hipY, -0.02], 0.08, accentMat, 'human_pelvis');
    addSeg([0, hipY, -0.02], [0, 0.99, -0.06], 0.105, accentMat, 'human_torso'); // torso
    addJoint([0, 1.15, -0.06], 0.10, mat, 'human_head'); // head
    addSeg([0, 0.99, -0.06], [0, 1.07, -0.06], 0.045); // neck
    for (const side of [-1, 1]) {
      const lbl = side < 0 ? 'L' : 'R';
      // Thighs forward
      addSeg([side * hipX, hipY, -0.02], [side * hipX, hipY - 0.02, 0.42], 0.072, mat, `human_thigh_${lbl}`);
      // Shins down to floor
      addSeg([side * hipX, hipY - 0.02, 0.42], [side * hipX, 0.05, 0.44], 0.055, mat, `human_shin_${lbl}`);
      // Feet
      addSeg([side * hipX, 0.04, 0.42], [side * hipX, 0.04, 0.56], 0.04, mat, `human_foot_${lbl}`);
      addJoint([side * hipX, 0.04, 0.42], 0.01, mat, `human_heel_${lbl}`);
      addJoint([side * hipX, 0.04, 0.56], 0.01, mat, `human_toe_${lbl}`);
      // Upper arms forward slightly down
      addSeg([side * 0.19, 0.95, -0.05], [side * 0.20, 0.72, 0.08], 0.048);
      // Forearms forward to keyboard
      addSeg([side * 0.20, 0.72, 0.08], [side * 0.14, 0.74, 0.36], 0.040);
    }
    return root;
  }

  // Standing / athletic poses (inner rig faces +Z; root rotated so chest/knees/toes face local +X)
  let hipY = 0.90, leanZ = 0;
  let shL = [-0.24, 1.12, 0.02], shR = [0.24, 1.12, 0.02];
  let elL = [-0.28, 0.92, 0.05], elR = [0.28, 0.92, 0.05];
  let lFoot = [-0.10, 0.05, 0], rFoot = [0.10, 0.05, 0];
  let lKnee = [-0.10, 0.48, 0.02], rKnee = [0.10, 0.48, 0.02];

  if (pose === 'T') {
    shL = [-0.46, 1.38, 0]; elL = [-0.72, 1.38, 0];
    shR = [0.46, 1.38, 0]; elR = [0.72, 1.38, 0];
  } else if (pose === 'treadmill') {
    // Mid-stride running pose
    leanZ = 0.06;
    lKnee = [-0.10, 0.46, 0.18]; lFoot = [-0.10, 0.08, -0.05];
    rKnee = [0.10, 0.50, -0.08]; rFoot = [0.10, 0.18, -0.34];
    shL = [-0.23, 1.15, -0.10]; elL = [-0.22, 1.18, 0.16];
    shR = [0.23, 1.15, 0.16]; elR = [0.22, 1.24, 0.36];
  } else if (pose === 'walk') {
    lKnee = [-0.10, 0.48, 0.12]; lFoot = [-0.10, 0.05, 0.22];
    rKnee = [0.10, 0.48, -0.08]; rFoot = [0.10, 0.06, -0.22];
    shL = [-0.23, 1.12, -0.12]; elL = [-0.24, 0.90, -0.18];
    shR = [0.23, 1.12, 0.12]; elR = [0.24, 0.90, 0.22];
  } else if (pose === 'cmj') {
    hipY = 0.72; leanZ = 0.14;
    lKnee = [-0.13, 0.44, 0.18]; rKnee = [0.13, 0.44, 0.18];
    shL = [-0.24, 1.05, -0.14]; elL = [-0.25, 0.92, -0.28];
    shR = [0.24, 1.05, -0.14]; elR = [0.25, 0.92, -0.28];
  } else if (pose === 'golf') {
    leanZ = 0.18;
    lFoot = [-0.18, 0.05, 0.04]; rFoot = [0.18, 0.05, 0.04];
    lKnee = [-0.18, 0.46, 0.08]; rKnee = [0.18, 0.46, 0.08];
    shL = [-0.14, 1.10, 0.22]; elL = [0.02, 0.92, 0.36];
    shR = [0.14, 1.10, 0.22]; elR = [0.02, 0.92, 0.36];
  }

  // Torso, neck, head (overlapping slightly so no gaps appear at joints)
  addSeg([0, hipY - 0.04, 0], [0, hipY + 0.52, leanZ], 0.115, accentMat);
  addSeg([0, hipY + 0.48, leanZ], [0, hipY + 0.64, leanZ], 0.048);
  addJoint([0, hipY + 0.70, leanZ], 0.105);
  addJoint([-0.10, hipY, 0], 0.075, accentMat);
  addJoint([0.10, hipY, 0], 0.075, accentMat);

  // Shoulders
  const shY = hipY + 0.46;
  addSeg([-0.19, shY, leanZ], [0.19, shY, leanZ], 0.055, accentMat);
  // Arms
  addSeg([-0.19, shY, leanZ], shL, 0.046);
  addSeg(shL, elL, 0.038);
  addSeg([0.19, shY, leanZ], shR, 0.046);
  addSeg(shR, elR, 0.038);

  // Hips & Legs (named for geometry-based alignment & collision tests)
  addSeg([-0.10, hipY, 0], lKnee, 0.072, mat, 'human_thigh_L');
  addSeg(lKnee, lFoot, 0.052, mat, 'human_shin_L');
  const lFootY = Math.max(0.035, lFoot[1] - 0.035);
  addSeg([lFoot[0], lFootY, lFoot[2] - 0.02], [lFoot[0], lFootY, lFoot[2] + 0.14], 0.038, mat, 'human_foot_L');
  addJoint([lFoot[0], lFootY, lFoot[2] - 0.02], 0.01, mat, 'human_heel_L');
  addJoint([lFoot[0], lFootY, lFoot[2] + 0.14], 0.01, mat, 'human_toe_L');

  addSeg([0.10, hipY, 0], rKnee, 0.072, mat, 'human_thigh_R');
  addSeg(rKnee, rFoot, 0.052, mat, 'human_shin_R');
  const rFootY = Math.max(0.035, rFoot[1] - 0.035);
  addSeg([rFoot[0], rFootY, rFoot[2] - 0.02], [rFoot[0], rFootY, rFoot[2] + 0.14], 0.038, mat, 'human_foot_R');
  addJoint([rFoot[0], rFootY, rFoot[2] - 0.02], 0.01, mat, 'human_heel_R');
  addJoint([rFoot[0], rFootY, rFoot[2] + 0.14], 0.01, mat, 'human_toe_R');

  return root;
}
