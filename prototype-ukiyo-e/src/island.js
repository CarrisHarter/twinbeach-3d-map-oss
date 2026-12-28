import * as THREE from "three";
import {
  PALETTES,
  createUkiyoTerrainMaterial,
  createUkiyoOceanMaterial,
  createUkiyoSkyMaterial
} from "./shaders.js";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Helper: adds crisp sumi-ink inverted-hull outline to hero Ukiyo-e meshes
function addInkOutline(mesh, thickness = 1.07, color = 0x161d22) {
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  const outline = new THREE.Mesh(mesh.geometry, mat);
  outline.scale.setScalar(thickness);
  mesh.add(outline);
  return outline;
}

export function buildPulauSibuWorld(scene, dem) {
  const { cols, rows, physWidthM, physHeightM, anchors } = dem.meta;
  // Scale world so Pulau Sibu sits beautifully around ~100 x 140 scene units
  const WORLD_H = 140;
  const WORLD_W = WORLD_H * (physWidthM / physHeightM);
  const ELEV_SCALE = 0.115; // Natural rolling tropical hills matching real Pulau Sibu proportions

  const gridToWorld = (r, c) => ({
    x: (c / (cols - 1) - 0.5) * WORLD_W,
    z: (r / (rows - 1) - 0.5) * WORLD_H
  });

  const sampleArrayBilinear = (arr, r, c) => {
    const rr = Math.max(0, Math.min(rows - 1.001, r));
    const cc = Math.max(0, Math.min(cols - 1.001, c));
    const r0 = Math.floor(rr), c0 = Math.floor(cc);
    const fr = rr - r0, fc = cc - c0;
    const v00 = arr[r0 * cols + c0], v10 = arr[r0 * cols + c0 + 1];
    const v01 = arr[(r0 + 1) * cols + c0], v11 = arr[(r0 + 1) * cols + c0 + 1];
    return (v00 * (1 - fc) + v10 * fc) * (1 - fr) + (v01 * (1 - fc) + v11 * fc) * fr;
  };

  const getElevM = (r, c) => sampleArrayBilinear(dem.elevQ, r, c) / 10;
  const getDistCells = (r, c) => sampleArrayBilinear(dem.distQ, r, c) / 10;
  const getY = (r, c) => Math.max(0, getElevM(r, c)) * ELEV_SCALE;

  const worldXZToRC = (x, z) => ({
    c: (x / WORLD_W + 0.5) * (cols - 1),
    r: (z / WORLD_H + 0.5) * (rows - 1)
  });
  const getYAtXZ = (x, z) => {
    const { r, c } = worldXZToRC(x, z);
    return getY(r, c);
  };

  // --- Sky Dome ---
  const initPal = PALETTES.midday;
  const skyMat = createUkiyoSkyMaterial(initPal);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(360, 32, 20), skyMat);
  scene.add(sky);

  // --- Lighting for Hero Architecture & Instanced Palms ---
  const hemiLight = new THREE.HemisphereLight(0xf6eed6, 0x2c4f4c, 1.05);
  scene.add(hemiLight);
  const sunLight = new THREE.DirectionalLight(initPal.sunColor, 1.45);
  sunLight.position.copy(initPal.sunDir).multiplyScalar(120);
  scene.add(sunLight);

  // --- Real Pulau Sibu Terrain Mesh ---
  const geo = new THREE.BufferGeometry();
  const nVerts = cols * rows;
  const positions = new Float32Array(nVerts * 3);
  const aElev = new Float32Array(nVerts);
  const aCoastDist = new Float32Array(nVerts);
  const aHero = new Float32Array(nVerts);

  const wr = anchors.waist.r, wc = anchors.waist.c;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const { x, z } = gridToWorld(r, c);
      const em = dem.elevQ[i] / 10;
      const cd = dem.distQ[i] / 10;
      const y = cd >= -0.25 ? Math.max(0.08, em) * ELEV_SCALE : -0.6;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      aElev[i] = em;
      aCoastDist[i] = cd;
      // Soft radial mask highlighting the 40-acre Twin Beach Sanctuary waist
      const hr = (r - wr) / 18;
      const hc = (c - wc) / (Math.max(18, anchors.waist.cMax - anchors.waist.cMin) * 0.72);
      aHero[i] = Math.max(0, 1 - Math.hypot(hr, hc));
    }
  }

  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let ptr = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      indices[ptr++] = a; indices[ptr++] = d; indices[ptr++] = b;
      indices[ptr++] = b; indices[ptr++] = d; indices[ptr++] = e;
    }
  }

  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aElev", new THREE.BufferAttribute(aElev, 1));
  geo.setAttribute("aCoastDist", new THREE.BufferAttribute(aCoastDist, 1));
  geo.setAttribute("aHero", new THREE.BufferAttribute(aHero, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();

  const terrainMat = createUkiyoTerrainMaterial(initPal);
  const terrainMesh = new THREE.Mesh(geo, terrainMat);
  scene.add(terrainMesh);

  // --- Baked Distance Field Texture for Ukiyo-e Ocean Shader ---
  const distBytes = new Uint8Array(cols * rows * 4);
  for (let i = 0; i < cols * rows; i++) {
    const d = dem.distQ[i] / 10; // -60..+60
    const enc = Math.max(0, Math.min(255, Math.round(((d + 60) / 120) * 255)));
    distBytes[i * 4] = enc;
    distBytes[i * 4 + 1] = enc;
    distBytes[i * 4 + 2] = enc;
    distBytes[i * 4 + 3] = 255;
  }
  const distTex = new THREE.DataTexture(distBytes, cols, rows, THREE.RGBAFormat);
  distTex.flipY = true;
  distTex.minFilter = THREE.LinearFilter;
  distTex.magFilter = THREE.LinearFilter;
  distTex.needsUpdate = true;

  const oceanMat = createUkiyoOceanMaterial(distTex, WORLD_W, WORLD_H, initPal);
  const oceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(760, 760), oceanMat);
  oceanMesh.rotation.x = -Math.PI / 2;
  oceanMesh.position.y = 0.0;
  scene.add(oceanMesh);

  // --- Hero Sanctuary 40-Acre Models (with Sumi-Ink Outlines!) ---
  const heroGroup = new THREE.Group();
  scene.add(heroGroup);

  const lanternMats = [];
  const woodMat = new THREE.MeshToonMaterial({ color: 0x7c4e2d });
  const roofVermilion = new THREE.MeshToonMaterial({ color: 0xb84f34 });
  const roofDarkTimber = new THREE.MeshToonMaterial({ color: 0x5c3824 });
  const gableCream = new THREE.MeshToonMaterial({ color: 0xf2e4c4 });
  const mutedVillageMat = new THREE.MeshToonMaterial({ color: 0x9c8260 });

  function makeLanternMat() {
    const m = new THREE.MeshBasicMaterial({ color: 0xffd073, transparent: true, opacity: 0.0 });
    lanternMats.push(m);
    return m;
  }

  function createAFrameChalet(scale = 1.0) {
    const g = new THREE.Group();
    // Steep A-frame prism roof
    const roofGeo = new THREE.ConeGeometry(1.15 * scale, 1.9 * scale, 4);
    roofGeo.rotateY(Math.PI / 4);
    roofGeo.scale(0.88, 1.0, 1.45);
    const roof = new THREE.Mesh(roofGeo, roofVermilion);
    roof.position.y = 0.92 * scale;
    addInkOutline(roof, 1.09);
    g.add(roof);

    // Cream timber deck base with foundation skirt so slopes never cantilever
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.65 * scale, 0.95 * scale, 2.35 * scale), woodMat);
    deck.position.y = -0.25 * scale;
    addInkOutline(deck, 1.07);
    g.add(deck);

    // Glowing lantern front door pane
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.55 * scale, 0.8 * scale), makeLanternMat());
    glow.position.set(0, 0.52 * scale, 1.19 * scale);
    g.add(glow);
    const glowBack = glow.clone();
    glowBack.rotation.y = Math.PI;
    glowBack.position.z = -1.19 * scale;
    g.add(glowBack);

    return g;
  }

  function createKampungChalet(scale = 1.0) {
    const g = new THREE.Group();
    // Elevated body on stilts
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.45 * scale, 0.82 * scale, 1.85 * scale), gableCream);
    body.position.y = 0.68 * scale;
    addInkOutline(body, 1.07);
    g.add(body);

    const roofGeo = new THREE.ConeGeometry(1.45 * scale, 1.15 * scale, 4);
    roofGeo.rotateY(Math.PI / 4);
    roofGeo.scale(0.95, 1.0, 1.15);
    const roof = new THREE.Mesh(roofGeo, roofDarkTimber);
    roof.position.y = 1.56 * scale;
    addInkOutline(roof, 1.07);
    g.add(roof);

    // Deeper stilt legs so hillside Kampung huts ground cleanly on terrain
    const stiltGeo = new THREE.BoxGeometry(0.16 * scale, 1.35 * scale, 0.16 * scale);
    for (const [sx, sz] of [[-0.55, -0.7], [0.55, -0.7], [-0.55, 0.7], [0.55, 0.7]]) {
      const st = new THREE.Mesh(stiltGeo, woodMat);
      st.position.set(sx * scale, -0.22 * scale, sz * scale);
      g.add(st);
    }

    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.45 * scale, 0.35 * scale), makeLanternMat());
    win.position.set(0, 0.7 * scale, 0.94 * scale);
    g.add(win);
    return g;
  }

  // Place A-Frame & Kampung Chalets along the real Twin Beach waist
  const westX = gridToWorld(anchors.sunsetBeach.r, anchors.sunsetBeach.c).x;
  const eastX = gridToWorld(anchors.sunriseBeach.r, anchors.sunriseBeach.c).x;
  const waistZ = gridToWorld(anchors.waist.r, anchors.waist.c).z;
  const spanX = Math.max(8, eastX - westX);

  const aFrameSpots = [
    { x: westX + spanX * 0.26, z: waistZ - 2.3, rot: -1.1 },
    { x: westX + spanX * 0.28, z: waistZ + 2.1, rot: -1.8 },
    { x: eastX - spanX * 0.24, z: waistZ - 2.0, rot: 1.45 },
    { x: eastX - spanX * 0.28, z: waistZ + 2.6, rot: 1.9 },
    { x: westX + spanX * 0.48, z: waistZ + 0.8, rot: 0.4 }
  ];
  aFrameSpots.forEach(sp => {
    const ch = createAFrameChalet(1.05);
    ch.position.set(sp.x, Math.max(0.32, getYAtXZ(sp.x, sp.z)) - 0.02, sp.z);
    ch.rotation.y = sp.rot;
    heroGroup.add(ch);
  });

  const kampungSpots = [
    { x: westX + spanX * 0.42, z: waistZ - 3.6, rot: 0.2 },
    { x: westX + spanX * 0.56, z: waistZ - 3.0, rot: -0.4 },
    { x: westX + spanX * 0.60, z: waistZ + 3.4, rot: 1.2 }
  ];
  kampungSpots.forEach(sp => {
    const ch = createKampungChalet(0.98);
    ch.position.set(sp.x, Math.max(0.3, getYAtXZ(sp.x, sp.z)) - 0.1, sp.z);
    ch.rotation.y = sp.rot;
    heroGroup.add(ch);
  });

  // Wooden Jetties (West Sunset Beach main jetty + East Sunrise kayak launch)
  const buildJetty = (x, z, len, dirX) => {
    const g = new THREE.Group();
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.22, 1.35), woodMat);
    deck.position.set(x + dirX * len * 0.5, 0.45, z);
    addInkOutline(deck, 1.05);
    g.add(deck);
    for (let i = 1; i <= 3; i++) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.9, 0.2), roofDarkTimber);
      post.position.set(x + dirX * (len * (i / 3.2)), 0.12, z + 0.58);
      const post2 = post.clone(); post2.position.z = z - 0.58;
      g.add(post, post2);
    }
    return g;
  };
  const jettyY = getYAtXZ(westX, waistZ);
  heroGroup.add(buildJetty(westX + 1.0, waistZ + 1.0, 7.6, -1));
  heroGroup.add(buildJetty(eastX - 1.0, waistZ - 1.2, 5.2, 1));
  void jettyY;

  // Floating Dining Deck in calm West Sunset bay
  const dining = new THREE.Group();
  const raft = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.26, 2.6), woodMat);
  addInkOutline(raft, 1.07);
  dining.add(raft);
  const table = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.42, 0.95), gableCream);
  table.position.y = 0.34;
  dining.add(table);
  const diningLantern = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), makeLanternMat());
  diningLantern.position.y = 0.85;
  dining.add(diningLantern);
  const diningPos = { x: westX - 9.2, z: waistZ + 7.2 };
  dining.position.set(diningPos.x, 0.18, diningPos.z);
  heroGroup.add(dining);

  // Tiny bobbing kayaks (animated in update())
  const kayaks = [];
  const kayakConfigs = [
    { x: westX - 7.8, z: waistZ - 2.6, col: 0xd95638, rot: 0.4 },
    { x: westX - 5.2, z: waistZ + 4.4, col: 0xf2c14e, rot: -0.6 },
    { x: eastX + 6.2, z: waistZ + 1.4, col: 0x52c4c4, rot: 0.9 }
  ];
  kayakConfigs.forEach((kc, idx) => {
    const kg = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.28, 1.25, 4, 8),
      new THREE.MeshToonMaterial({ color: kc.col })
    );
    hull.rotation.z = Math.PI / 2;
    hull.scale.set(0.65, 1, 1);
    addInkOutline(hull, 1.14);
    kg.add(hull);
    kg.position.set(kc.x, 0.14, kc.z);
    kg.rotation.y = kc.rot;
    heroGroup.add(kg);
    kayaks.push({ mesh: kg, baseY: 0.14, phase: idx * 1.9, baseRot: kc.rot });
  });

  // Sea Turtle Hatchery (fenced sandy dune enclosure near Sunrise side)
  const hatcheryPos = { x: eastX - spanX * 0.14, z: waistZ + 6.2 };
  const hatchery = new THREE.Group();
  const fenceGeo = new THREE.BoxGeometry(3.8, 0.45, 0.12);
  const fenceMat = new THREE.MeshToonMaterial({ color: 0xe6d5b2 });
  for (const [fx, fz, ry] of [[0, -1.6, 0], [0, 1.6, 0], [-1.9, 0, Math.PI/2], [1.9, 0, Math.PI/2]]) {
    const f = new THREE.Mesh(fenceGeo, fenceMat);
    f.scale.x = ry ? 0.85 : 1;
    f.position.set(fx, 0.25, fz);
    f.rotation.y = ry;
    addInkOutline(f, 1.06);
    hatchery.add(f);
  }
  const hRoof = new THREE.Mesh(new THREE.ConeGeometry(1.1, 0.7, 4), roofVermilion);
  hRoof.rotation.y = Math.PI / 4;
  hRoof.position.set(0, 0.75, 0);
  addInkOutline(hRoof, 1.08);
  hatchery.add(hRoof);
  hatchery.position.set(hatcheryPos.x, Math.max(0.25, getYAtXZ(hatcheryPos.x, hatcheryPos.z)), hatcheryPos.z);
  heroGroup.add(hatchery);

  // Connecting waist trail ribbon (Sunrise Beach ↔ Sunset Beach)
  const trailPts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const tx = westX + 0.8 + t * (eastX - westX - 1.6);
    const tz = waistZ + Math.sin(t * Math.PI * 1.4) * 1.8;
    trailPts.push(new THREE.Vector3(tx, Math.max(0.3, getYAtXZ(tx, tz)) + 0.26, tz));
  }
  const trailCurve = new THREE.CatmullRomCurve3(trailPts);
  const trailMesh = new THREE.Mesh(
    new THREE.TubeGeometry(trailCurve, 32, 0.24, 6, false),
    new THREE.MeshBasicMaterial({ color: 0xe68452 })
  );
  heroGroup.add(trailMesh);

  // Subtle Southern Village Context (Kampong Duku — muted tones so Twin Beach stays hero)
  const dukuWorld = gridToWorld(anchors.kampongDuku.r, anchors.kampongDuku.c);
  for (const [ox, oz] of [[-1.6, 0], [1.4, -1.8], [0.4, 2.2]]) {
    const hut = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.65, 1.1), mutedVillageMat);
    const hx = dukuWorld.x + ox, hz = dukuWorld.z + oz;
    hut.position.set(hx, Math.max(0.3, getYAtXZ(hx, hz)) + 0.25, hz);
    const hr = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.65, 4), roofDarkTimber);
    hr.rotation.y = Math.PI / 4; hr.position.y = 0.6;
    hut.add(hr);
    heroGroup.add(hut);
  }

  // --- Instanced Stylized Ukiyo-e Coconut Palms (2 draw calls for ~280 trees!) ---
  const rnd = mulberry32(8080);
  const palmMatrices = [];
  const palmColors = [];
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  const canopyPalette = [0x2a5c44, 0x3b7652, 0x4c8a5a, 0x24503c];

  let attempts = 0;
  while (palmMatrices.length < 280 && attempts < 2500) {
    attempts++;
    const r = 6 + rnd() * (rows - 12);
    const c = 6 + rnd() * (cols - 12);
    const cd = getDistCells(r, c);
    if (cd < 2.2) continue; // keep beaches open
    const { x, z } = gridToWorld(r, c);
    // Keep Twin Beach chalet clearings readable
    if (Math.hypot(x - (westX + spanX * 0.22), z - waistZ) < 4.5) continue;
    if (Math.hypot(x - (eastX - spanX * 0.22), z - waistZ) < 4.5) continue;
    if (Math.hypot(x - hatcheryPos.x, z - hatcheryPos.z) < 3.6) continue;
    if (Math.hypot(x - dukuWorld.x, z - dukuWorld.z) < 5.0) continue;

    const y = getY(r, c);
    const s = 0.72 + rnd() * 0.85;
    dummy.position.set(x, y - 0.1, z);
    dummy.rotation.set((rnd() - 0.5) * 0.18, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.18);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    palmMatrices.push(dummy.matrix.clone());
    cTmp.setHex(canopyPalette[Math.floor(rnd() * canopyPalette.length)]);
    palmColors.push(cTmp.clone());
  }

  const trunkGeo = new THREE.CylinderGeometry(0.11, 0.2, 2.35, 5);
  trunkGeo.translate(0, 1.175, 0);
  const trunkInst = new THREE.InstancedMesh(
    trunkGeo,
    new THREE.MeshToonMaterial({ color: 0x6b472b }),
    palmMatrices.length
  );

  // Crown cluster of 5 angled fronds merged via simple cone-star geometry
  const crownGeo = new THREE.ConeGeometry(1.45, 0.95, 7);
  crownGeo.translate(0, 2.38, 0);
  const crownInst = new THREE.InstancedMesh(
    crownGeo,
    new THREE.MeshToonMaterial({ color: 0xffffff }),
    palmMatrices.length
  );

  palmMatrices.forEach((m, i) => {
    trunkInst.setMatrixAt(i, m);
    crownInst.setMatrixAt(i, m);
    crownInst.setColorAt(i, palmColors[i]);
  });
  trunkInst.instanceMatrix.needsUpdate = true;
  crownInst.instanceMatrix.needsUpdate = true;
  if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
  scene.add(trunkInst, crownInst);

  // --- Drifting Stylized Suyari-Gasumi Ukiyo-e Cloud Bands (rounded pill silhouettes) ---
  const clouds = [];
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xf4ecd6, transparent: true, opacity: 0.72 });
  const cloudDefs = [
    { x: -64, y: 24, z: -56, len: 24, r: 2.2, sp: 0.85 },
    { x: 56, y: 28, z: -42, len: 20, r: 2.0, sp: 0.6 },
    { x: -54, y: 22, z: 38, len: 22, r: 1.9, sp: 0.7 },
    { x: 62, y: 25, z: 48, len: 18, r: 1.8, sp: 0.55 }
  ];
  cloudDefs.forEach(cd => {
    const cg = new THREE.Group();
    const mainBar = new THREE.Mesh(new THREE.CapsuleGeometry(cd.r, cd.len, 6, 12), cloudMat);
    mainBar.rotation.z = Math.PI / 2;
    mainBar.scale.set(0.32, 1, 1.35);
    cg.add(mainBar);
    const subBar = new THREE.Mesh(new THREE.CapsuleGeometry(cd.r * 0.72, cd.len * 0.55, 6, 10), cloudMat);
    subBar.rotation.z = Math.PI / 2;
    subBar.scale.set(0.30, 1, 1.2);
    subBar.position.set(cd.len * 0.25, -0.35, cd.r * 1.45);
    cg.add(subBar);
    cg.position.set(cd.x, cd.y, cd.z);
    scene.add(cg);
    clouds.push({ mesh: cg, baseX: cd.x, sp: cd.sp });
  });

  // --- Smooth Palette Interpolation Helper ---
  const curPal = Object.assign({}, initPal, {
    sunDir: initPal.sunDir.clone()
  });
  let targetKey = "midday";

  function applyPalette(lerpAlpha, targetKeyIn) {
    if (targetKeyIn) targetKey = targetKeyIn;
    const tgt = PALETTES[targetKey];
    const t = lerpAlpha;

    const blendColor = (uni, hex) => uni.lerp(new THREE.Color(hex), t);
    blendColor(terrainMat.uniforms.uSunColor.value, tgt.sunColor);
    blendColor(terrainMat.uniforms.uAmbient.value, tgt.ambient);
    blendColor(terrainMat.uniforms.uSand.value, tgt.sand);
    blendColor(terrainMat.uniforms.uLowland.value, tgt.lowland);
    blendColor(terrainMat.uniforms.uHighland.value, tgt.highland);
    blendColor(terrainMat.uniforms.uRidge.value, tgt.ridge);
    blendColor(terrainMat.uniforms.uFoam.value, tgt.foam);
    blendColor(terrainMat.uniforms.uInk.value, tgt.ink);
    blendColor(terrainMat.uniforms.uFogColor.value, tgt.fog);

    blendColor(oceanMat.uniforms.uDeepSea.value, tgt.deepSea);
    blendColor(oceanMat.uniforms.uMidSea.value, tgt.midSea);
    blendColor(oceanMat.uniforms.uShallowSea.value, tgt.shallowSea);
    blendColor(oceanMat.uniforms.uFoam.value, tgt.foam);
    blendColor(oceanMat.uniforms.uReef.value, tgt.reef);
    blendColor(oceanMat.uniforms.uInk.value, tgt.ink);
    blendColor(oceanMat.uniforms.uFogColor.value, tgt.fog);

    blendColor(skyMat.uniforms.uTop.value, tgt.skyTop);
    blendColor(skyMat.uniforms.uHorizon.value, tgt.skyHorizon);
    blendColor(skyMat.uniforms.uSunColor.value, tgt.sunColor);

    terrainMat.uniforms.uSunDir.value.lerp(tgt.sunDir, t).normalize();
    skyMat.uniforms.uSunDir.value.copy(terrainMat.uniforms.uSunDir.value);
    sunLight.position.copy(terrainMat.uniforms.uSunDir.value).multiplyScalar(120);
    sunLight.color.lerp(new THREE.Color(tgt.sunColor), t);
    hemiLight.color.lerp(new THREE.Color(tgt.ambient), t);

    oceanMat.uniforms.uBiolum.value += (tgt.biolum - oceanMat.uniforms.uBiolum.value) * t;
    skyMat.uniforms.uStars.value += (tgt.stars - skyMat.uniforms.uStars.value) * t;
    cloudMat.opacity += (tgt.cloudAlpha - cloudMat.opacity) * t;
    cloudMat.color.lerp(new THREE.Color(targetKey === "night" ? 0x203550 : targetKey === "sunset" ? 0xf5bfa0 : 0xf4ecd6), t);

    lanternMats.forEach(m => {
      m.opacity = Math.min(1, m.opacity + (tgt.lantern - m.opacity) * t);
    });
    void curPal;
  }

  return {
    WORLD_W,
    WORLD_H,
    gridToWorld,
    getYAtXZ,
    heroCenter: new THREE.Vector3((westX + eastX) * 0.5, 1.5, waistZ),
    spots: {
      westX,
      eastX,
      waistZ,
      spanX,
      diningPos,
      hatcheryPos,
      dukuWorld
    },
    setMode: (mode) => { targetKey = mode; },
    setContours: (on) => { terrainMat.uniforms.uContours.value = on ? 1.0 : 0.0; },
    setReefs: (on) => { oceanMat.uniforms.uReefLayer.value = on ? 1.0 : 0.0; },
    update: (elapsed, dt) => {
      const a = Math.min(1, dt * 3.8);
      applyPalette(a);
      terrainMat.uniforms.uTime.value = elapsed;
      oceanMat.uniforms.uTime.value = elapsed;
      skyMat.uniforms.uTime.value = elapsed;

      kayaks.forEach(k => {
        k.mesh.position.y = k.baseY + Math.sin(elapsed * 1.9 + k.phase) * 0.06;
        k.mesh.rotation.y = k.baseRot + Math.sin(elapsed * 0.9 + k.phase) * 0.06;
      });
      dining.position.y = 0.18 + Math.sin(elapsed * 1.4) * 0.05;
      clouds.forEach(cl => {
        cl.mesh.position.x = cl.baseX + Math.sin(elapsed * 0.08 * cl.sp) * 18;
      });
    }
  };
}
