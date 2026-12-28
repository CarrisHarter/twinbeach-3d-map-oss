import * as THREE from "three";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildPropsAndFoliage(scene, dem, geomSys) {
  const { cols, rows, anchors } = dem.meta;
  const { gridToWorld, getElevM, getDistCells, getElevAtXZ, baseElevScale } = geomSys;

  const westX = gridToWorld(anchors.sunsetBeach.r, anchors.sunsetBeach.c).x;
  const eastX = gridToWorld(anchors.sunriseBeach.r, anchors.sunriseBeach.c).x;
  const waistZ = gridToWorld(anchors.waist.r, anchors.waist.c).z;
  const spanX = Math.max(8, eastX - westX);
  const dukuWorld = gridToWorld(anchors.kampongDuku.r, anchors.kampongDuku.c);
  const hatcheryPos = { x: eastX - spanX * 0.14, z: waistZ + 6.2 };
  const diningPos = { x: westX - 9.2, z: waistZ + 7.2 };

  const getYAtXZ = (x, z, elevScale) => Math.max(0.2, getElevAtXZ(x, z)) * elevScale;

  // --- Shared Instanced Foliage Scatter Positions (respects Twin Beach clearings) ---
  const rnd = mulberry32(8080);
  const treeSpots = [];
  let attempts = 0;
  while (treeSpots.length < 250 && attempts < 2600) {
    attempts++;
    const r = 6 + rnd() * (rows - 12);
    const c = 6 + rnd() * (cols - 12);
    if (getDistCells(r, c) < 2.2) continue;
    const { x, z } = gridToWorld(r, c);
    if (Math.hypot(x - (westX + spanX * 0.26), z - waistZ) < 4.5) continue;
    if (Math.hypot(x - (eastX - spanX * 0.24), z - waistZ) < 4.5) continue;
    if (Math.hypot(x - hatcheryPos.x, z - hatcheryPos.z) < 3.5) continue;
    if (Math.hypot(x - dukuWorld.x, z - dukuWorld.z) < 4.8) continue;
    treeSpots.push({
      x, z,
      elev: getElevM(r, c),
      s: 0.72 + rnd() * 0.78,
      ry: rnd() * Math.PI * 2,
      tx: (rnd() - 0.5) * 0.16,
      tz: (rnd() - 0.5) * 0.16,
      inCutaway: Math.abs(x - geomSys.waistCenterWorld.x) < 25 && Math.abs(z - geomSys.waistCenterWorld.z) < 25,
      ci: Math.floor(rnd() * 4)
    });
  }

  // Create 5 Swappable Foliage InstancedMesh Sets
  const trunkGeo = new THREE.CylinderGeometry(0.11, 0.2, 2.25, 5);
  trunkGeo.translate(0, 1.125, 0);
  const trunkMat = new THREE.MeshToonMaterial({ color: 0x6b472b });

  const makeFoliageSet = (crownGeo, useTrunk, matOpts = {}) => {
    const g = new THREE.Group();
    const crownMat = new THREE.MeshToonMaterial(Object.assign({ color: 0xffffff }, matOpts));
    const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, treeSpots.length);
    const trunkInst = useTrunk ? new THREE.InstancedMesh(trunkGeo, trunkMat, treeSpots.length) : null;
    if (trunkInst) g.add(trunkInst);
    g.add(crownInst);
    g.visible = false;
    scene.add(g);
    return { group: g, crownInst, trunkInst, crownMat };
  };

  const organicCrown = new THREE.ConeGeometry(1.42, 0.92, 7);
  organicCrown.translate(0, 2.32, 0);
  const roundCrown = new THREE.IcosahedronGeometry(1.15, 1);
  roundCrown.translate(0, 1.85, 0);
  const origamiCrown = new THREE.ConeGeometry(1.15, 1.8, 4);
  origamiCrown.translate(0, 1.35, 0);
  const voxelCrown = new THREE.BoxGeometry(1.55, 1.25, 1.55);
  voxelCrown.translate(0, 2.2, 0);
  const minCrown = new THREE.SphereGeometry(0.45, 8, 8);
  minCrown.translate(0, 0.6, 0);

  const foliageSets = {
    organic: makeFoliageSet(organicCrown, true),
    round: makeFoliageSet(roundCrown, true),
    origami: makeFoliageSet(origamiCrown, false),
    voxel: makeFoliageSet(voxelCrown, true),
    minimal: makeFoliageSet(minCrown, false)
  };

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  function updateFoliageMatrices(style) {
    const fm = style.foliageMode;
    Object.entries(foliageSets).forEach(([k, set]) => {
      set.group.visible = (k === fm);
    });
    const active = foliageSets[fm];
    if (!active) return;

    const onlyCut = (style.geomMode === "cutaway");
    const pal = style.palette.trees;

    treeSpots.forEach((t, i) => {
      if (onlyCut && !t.inCutaway) {
        dummy.scale.setScalar(0.0001);
        dummy.updateMatrix();
      } else {
        const y = Math.max(0.1, t.elev) * style.elevScale - 0.12;
        dummy.position.set(t.x, y, t.z);
        dummy.rotation.set(t.tx, t.ry, t.tz);
        dummy.scale.setScalar(t.s * (fm === "round" ? 1.08 : 1.0));
        dummy.updateMatrix();
      }
      if (active.trunkInst) active.trunkInst.setMatrixAt(i, dummy.matrix);
      active.crownInst.setMatrixAt(i, dummy.matrix);
      cTmp.setHex(pal[t.ci % pal.length]);
      active.crownInst.setColorAt(i, cTmp);
    });
    active.crownInst.instanceMatrix.needsUpdate = true;
    if (active.crownInst.instanceColor) active.crownInst.instanceColor.needsUpdate = true;
    if (active.trunkInst) active.trunkInst.instanceMatrix.needsUpdate = true;
  }

  // --- Hero 40-Acre Twin Beach Sanctuary Models ---
  const heroGroup = new THREE.Group();
  scene.add(heroGroup);

  const roofMat = new THREE.MeshToonMaterial({ color: 0xb84f34 });
  const wallMat = new THREE.MeshToonMaterial({ color: 0xf2e4c4 });
  const woodMat = new THREE.MeshToonMaterial({ color: 0x7c4e2d });
  const darkWoodMat = new THREE.MeshToonMaterial({ color: 0x5c3824 });
  const trailMat = new THREE.MeshBasicMaterial({ color: 0xe68452 });
  const lanternMats = [];
  const wireframes = [];
  const outlines = [];
  const groundedItems = []; // { obj, x, z, yOffset }

  const makeLanternMat = () => {
    const m = new THREE.MeshBasicMaterial({ color: 0xffd073, transparent: true, opacity: 0 });
    lanternMats.push(m);
    return m;
  };
  const addOutline = (mesh, thickness = 1.08) => {
    const om = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: 0x161d22, side: THREE.BackSide }));
    om.scale.setScalar(thickness);
    mesh.add(om);
    outlines.push(om);
    const wm = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color: 0x9cfcf4, transparent: true, opacity: 0.85 })
    );
    wm.visible = false;
    mesh.add(wm);
    wireframes.push(wm);
  };

  function createAFrame(scale = 1.0) {
    const g = new THREE.Group();
    const rg = new THREE.ConeGeometry(1.15 * scale, 1.9 * scale, 4);
    rg.rotateY(Math.PI / 4);
    rg.scale(0.88, 1.0, 1.45);
    const roof = new THREE.Mesh(rg, roofMat);
    roof.position.y = 0.92 * scale;
    addOutline(roof, 1.09);
    g.add(roof);

    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.65 * scale, 0.95 * scale, 2.35 * scale), woodMat);
    deck.position.y = -0.25 * scale;
    addOutline(deck, 1.07);
    g.add(deck);

    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.55 * scale, 0.8 * scale), makeLanternMat());
    glow.position.set(0, 0.52 * scale, 1.19 * scale);
    g.add(glow);
    return g;
  }

  function createKampung(scale = 1.0) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.45 * scale, 0.82 * scale, 1.85 * scale), wallMat);
    body.position.y = 0.68 * scale;
    addOutline(body, 1.07);
    g.add(body);
    const rg = new THREE.ConeGeometry(1.45 * scale, 1.15 * scale, 4);
    rg.rotateY(Math.PI / 4);
    rg.scale(0.95, 1.0, 1.15);
    const roof = new THREE.Mesh(rg, darkWoodMat);
    roof.position.y = 1.56 * scale;
    addOutline(roof, 1.07);
    g.add(roof);
    const stiltGeo = new THREE.BoxGeometry(0.16 * scale, 1.35 * scale, 0.16 * scale);
    for (const [sx, sz] of [[-0.55,-0.7],[0.55,-0.7],[-0.55,0.7],[0.55,0.7]]) {
      const st = new THREE.Mesh(stiltGeo, woodMat);
      st.position.set(sx * scale, -0.22 * scale, sz * scale);
      g.add(st);
    }
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.45 * scale, 0.35 * scale), makeLanternMat());
    win.position.set(0, 0.7 * scale, 0.94 * scale);
    g.add(win);
    return g;
  }

  const aFrameSpots = [
    { x: westX + spanX * 0.26, z: waistZ - 2.3, rot: -1.1 },
    { x: westX + spanX * 0.28, z: waistZ + 2.1, rot: -1.8 },
    { x: eastX - spanX * 0.24, z: waistZ - 2.0, rot: 1.45 },
    { x: eastX - spanX * 0.28, z: waistZ + 2.6, rot: 1.9 },
    { x: westX + spanX * 0.48, z: waistZ + 0.8, rot: 0.4 }
  ];
  aFrameSpots.forEach(sp => {
    const ch = createAFrame(1.05);
    ch.rotation.y = sp.rot;
    heroGroup.add(ch);
    groundedItems.push({ obj: ch, x: sp.x, z: sp.z, yOff: -0.02 });
  });

  const kampungSpots = [
    { x: westX + spanX * 0.42, z: waistZ - 3.6, rot: 0.2 },
    { x: westX + spanX * 0.56, z: waistZ - 3.0, rot: -0.4 },
    { x: westX + spanX * 0.60, z: waistZ + 3.4, rot: 1.2 }
  ];
  kampungSpots.forEach(sp => {
    const ch = createKampung(0.98);
    ch.rotation.y = sp.rot;
    heroGroup.add(ch);
    groundedItems.push({ obj: ch, x: sp.x, z: sp.z, yOff: -0.05 });
  });

  // Jetties
  const buildJetty = (x, z, len, dirX) => {
    const g = new THREE.Group();
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.22, 1.35), woodMat);
    deck.position.set(x + dirX * len * 0.5, 0.45, z);
    addOutline(deck, 1.05);
    g.add(deck);
    for (let i = 1; i <= 3; i++) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.9, 0.2), darkWoodMat);
      post.position.set(x + dirX * (len * (i / 3.2)), 0.12, z + 0.58);
      const p2 = post.clone(); p2.position.z = z - 0.58;
      g.add(post, p2);
    }
    return g;
  };
  heroGroup.add(buildJetty(westX + 1.0, waistZ + 1.0, 7.6, -1));
  heroGroup.add(buildJetty(eastX - 1.0, waistZ - 1.2, 5.2, 1));

  // Floating dining deck
  const dining = new THREE.Group();
  const raft = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.26, 2.6), woodMat);
  addOutline(raft, 1.07);
  dining.add(raft);
  const table = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.42, 0.95), wallMat);
  table.position.y = 0.34;
  dining.add(table);
  const dLant = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), makeLanternMat());
  dLant.position.y = 0.85;
  dining.add(dLant);
  dining.position.set(diningPos.x, 0.18, diningPos.z);
  heroGroup.add(dining);

  // Bobbing kayaks
  const kayaks = [];
  [
    { x: westX - 7.8, z: waistZ - 2.6, col: 0xd95638, rot: 0.4 },
    { x: westX - 5.2, z: waistZ + 4.4, col: 0xf2c14e, rot: -0.6 },
    { x: eastX + 6.2, z: waistZ + 1.4, col: 0x52c4c4, rot: 0.9 }
  ].forEach((kc, idx) => {
    const kg = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.25, 4, 8), new THREE.MeshToonMaterial({ color: kc.col }));
    hull.rotation.z = Math.PI / 2;
    hull.scale.set(0.65, 1, 1);
    addOutline(hull, 1.12);
    kg.add(hull);
    kg.position.set(kc.x, 0.14, kc.z);
    kg.rotation.y = kc.rot;
    heroGroup.add(kg);
    kayaks.push({ mesh: kg, baseY: 0.14, phase: idx * 1.9, baseRot: kc.rot });
  });

  // Sea turtle hatchery
  const hatchery = new THREE.Group();
  const fMat = new THREE.MeshToonMaterial({ color: 0xe6d5b2 });
  for (const [fx, fz, ry] of [[0,-1.6,0],[0,1.6,0],[-1.9,0,Math.PI/2],[1.9,0,Math.PI/2]]) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(ry ? 3.2 : 3.8, 0.45, 0.12), fMat);
    f.position.set(fx, 0.25, fz); f.rotation.y = ry;
    addOutline(f, 1.06);
    hatchery.add(f);
  }
  const hRoof = new THREE.Mesh(new THREE.ConeGeometry(1.1, 0.7, 4), roofMat);
  hRoof.rotation.y = Math.PI / 4; hRoof.position.set(0, 0.75, 0);
  addOutline(hRoof, 1.08);
  hatchery.add(hRoof);
  heroGroup.add(hatchery);
  groundedItems.push({ obj: hatchery, x: hatcheryPos.x, z: hatcheryPos.z, yOff: 0.0 });

  // Waist trail ribbon
  const trailPts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const tx = westX + 0.8 + t * (eastX - westX - 1.6);
    const tz = waistZ + Math.sin(t * Math.PI * 1.4) * 1.8;
    trailPts.push(new THREE.Vector3(tx, Math.max(0.25, getElevAtXZ(tx, tz)) * baseElevScale + 0.26, tz));
  }
  const trailMesh = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trailPts), 32, 0.24, 6, false), trailMat);
  heroGroup.add(trailMesh);

  // Subtle Southern Kampong Duku context huts (hidden in cutaway cube!)
  const dukuGroup = new THREE.Group();
  for (const [ox, oz] of [[-1.6,0],[1.4,-1.8],[0.4,2.2]]) {
    const hx = dukuWorld.x + ox, hz = dukuWorld.z + oz;
    const hut = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.65, 1.1), wallMat);
    const hr = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.65, 4), darkWoodMat);
    hr.rotation.y = Math.PI / 4; hr.position.y = 0.6;
    hut.add(hr);
    dukuGroup.add(hut);
    groundedItems.push({ obj: hut, x: hx, z: hz, yOff: 0.25 });
  }
  scene.add(dukuGroup);

  // --- Rounded Suyari-Gasumi Clouds ---
  const clouds = [];
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xf4ecd6, transparent: true, opacity: 0.68 });
  const cloudGroup = new THREE.Group();
  [
    { x: -64, y: 24, z: -56, len: 24, r: 2.2, sp: 0.85 },
    { x: 56, y: 28, z: -42, len: 20, r: 2.0, sp: 0.6 },
    { x: -54, y: 22, z: 38, len: 22, r: 1.9, sp: 0.7 },
    { x: 62, y: 25, z: 48, len: 18, r: 1.8, sp: 0.55 }
  ].forEach(cd => {
    const cg = new THREE.Group();
    const mainBar = new THREE.Mesh(new THREE.CapsuleGeometry(cd.r, cd.len, 6, 12), cloudMat);
    mainBar.rotation.z = Math.PI / 2; mainBar.scale.set(0.32, 1, 1.35);
    cg.add(mainBar);
    const subBar = new THREE.Mesh(new THREE.CapsuleGeometry(cd.r * 0.72, cd.len * 0.55, 6, 10), cloudMat);
    subBar.rotation.z = Math.PI / 2; subBar.scale.set(0.3, 1, 1.2);
    subBar.position.set(cd.len * 0.25, -0.35, cd.r * 1.45);
    cg.add(subBar);
    cg.position.set(cd.x, cd.y, cd.z);
    cloudGroup.add(cg);
    clouds.push({ mesh: cg, baseX: cd.x, sp: cd.sp });
  });
  scene.add(cloudGroup);

  function applyPropsStyle(style) {
    roofMat.color.set(style.palette.roof);
    wallMat.color.set(style.palette.wall);
    trailMat.color.set(style.palette.roof);

    const isWire = (style.chaletMode === "wireframe");
    const showInkOutlines = (style.shader.rimInk > 0.25) && !isWire;

    roofMat.transparent = isWire; roofMat.opacity = isWire ? 0.14 : 1.0;
    wallMat.transparent = isWire; wallMat.opacity = isWire ? 0.14 : 1.0;
    woodMat.transparent = isWire; woodMat.opacity = isWire ? 0.18 : 1.0;
    darkWoodMat.transparent = isWire; darkWoodMat.opacity = isWire ? 0.18 : 1.0;

    outlines.forEach(o => { o.visible = showInkOutlines; });
    wireframes.forEach(w => { w.visible = isWire; });

    // Hide southern context village & outer clouds in cutaway cube or tabletop modes
    dukuGroup.visible = (style.geomMode !== "cutaway");
    cloudGroup.visible = (style.geomMode !== "cutaway" && style.plinthMode === "none" && style.chaletMode !== "wireframe");
    cloudMat.color.set(style.palette.skyHorizon);

    // Re-seat hero chalets & hatchery onto the style's exact elevScale!
    groundedItems.forEach(item => {
      item.obj.position.set(item.x, getYAtXZ(item.x, item.z, style.elevScale) + item.yOff, item.z);
    });
    trailMesh.position.y = (style.elevScale - baseElevScale) * 2.2;

    updateFoliageMatrices(style);
  }

  function updateProps(elapsed, targetLantern, dt) {
    kayaks.forEach(k => {
      k.mesh.position.y = k.baseY + Math.sin(elapsed * 1.9 + k.phase) * 0.06;
      k.mesh.rotation.y = k.baseRot + Math.sin(elapsed * 0.9 + k.phase) * 0.05;
    });
    dining.position.y = 0.18 + Math.sin(elapsed * 1.4) * 0.05;
    clouds.forEach(cl => {
      cl.mesh.position.x = cl.baseX + Math.sin(elapsed * 0.08 * cl.sp) * 18;
    });
    const a = Math.min(1, dt * 4);
    lanternMats.forEach(m => {
      m.opacity = Math.min(1, m.opacity + (targetLantern - m.opacity) * a);
    });
  }

  return {
    heroCenter: new THREE.Vector3((westX + eastX) * 0.5, 1.4, waistZ),
    spots: { westX, eastX, waistZ, spanX, diningPos, hatcheryPos, dukuWorld },
    applyPropsStyle,
    updateProps
  };
}
