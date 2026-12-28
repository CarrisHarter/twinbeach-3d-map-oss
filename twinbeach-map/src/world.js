import { addIslandBuildings } from "./island-buildings.js";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  GHIBLI_PALETTES,
  createGhibliTerrainMaterial,
  createGhibliOceanMaterial,
  createGhibliSkyMaterial,
  createGhibliFoliageMaterial
} from "./ghibli-shaders.js";
import { createGeoMapping } from "./geo.js";
import {
  SHORELINES,
  LOCAL_COAST_BOUNDS,
  LOCAL_DIST_RANGE_M,
  terrainSandWidthCells,
  terrainCoastWeight,
  signedDistanceToIslandCoastM,
  buildLocalOceanDistanceField
} from "./shorelines.js";
import { KAMPUNG_DUKU_COORDS } from "./locations.js";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addSoftOutline(mesh, thickness = 1.065, color = 0x38291d) {
  const om = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color, side: THREE.BackSide }));
  om.scale.setScalar(thickness);
  mesh.add(om);
  return om;
}

// Builds a lush multi-lobed fluffy Miyazaki gouache canopy crown (merged 3 spheres)
function makeFluffyCanopyGeo() {
  const parts = [];
  const specs = [
    [0, 1.95, 0, 1.25],
    [-0.68, 1.55, 0.32, 0.92],
    [0.72, 1.62, -0.22, 0.88],
    [0.12, 1.55, -0.62, 0.84]
  ];
  for (const [x, y, z, r] of specs) {
    const s = new THREE.IcosahedronGeometry(r, 1);
    s.scale(1.08, 0.82, 1.08);
    s.translate(x, y, z);
    parts.push(s.toNonIndexed());
  }
  const merged = mergeGeometries(parts, false);
  merged.computeVertexNormals();
  return merged;
}

// Builds a true arching tropical coconut palm crown (6 drooping arched frond blades)
function makePalmCrownGeo() {
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const f = new THREE.ConeGeometry(0.42, 2.35, 4);
    f.scale(0.95, 1.0, 0.16);
    f.rotateX(Math.PI * 0.42); // drooping arch!
    f.translate(0, 0, 1.1);
    f.rotateY(a);
    f.translate(0.18, 2.95, 0);
    parts.push(f.toNonIndexed());
  }
  const merged = mergeGeometries(parts, false);
  merged.computeVertexNormals();
  return merged;
}

// Curved palm trunk matching the slightly leaning crown
function makePalmTrunkGeo() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.05, 1.1, 0),
    new THREE.Vector3(0.12, 2.1, 0),
    new THREE.Vector3(0.18, 2.98, 0)
  ]);
  return new THREE.TubeGeometry(curve, 6, 0.12, 5, false);
}

export function buildGhibliWorld(scene, dem) {
  const { cols, rows, physWidthM, physHeightM, anchors } = dem.meta;
  const WORLD_H = 140;
  const geoMap = createGeoMapping(dem.meta, WORLD_H);
  const WORLD_W = geoMap.worldWidth;
  const ELEV_SCALE = 0.115;
  // World height per metre of signed coast distance. Using one slope on both
  // sides of the measured waterline keeps the triangulated y=0 contour on the
  // shoreline instead of letting the steeper sea floor pull it inland.
  const COAST_SLOPE = 0.006;
  const { gridToWorld, worldToGrid, latLonToWorld } = geoMap;
  const CELL_M = (geoMap.cellSizeM.x + geoMap.cellSizeM.y) / 2;

  const sampleBilinear = (arr, r, c) => {
    const rr = Math.max(0, Math.min(rows - 1.001, r));
    const cc = Math.max(0, Math.min(cols - 1.001, c));
    const r0 = Math.floor(rr), c0 = Math.floor(cc);
    const fr = rr - r0, fc = cc - c0;
    const v00 = arr[r0 * cols + c0], v10 = arr[r0 * cols + c0 + 1];
    const v01 = arr[(r0 + 1) * cols + c0], v11 = arr[(r0 + 1) * cols + c0 + 1];
    return (v00 * (1 - fc) + v10 * fc) * (1 - fr) + (v01 * (1 - fc) + v11 * fc) * fr;
  };
  const getElevM = (r, c) => sampleBilinear(dem.elevQ, r, c) / 10;
  const getDistCells = (r, c) => sampleBilinear(dem.distQ, r, c) / 10;
  const worldXZToRC = worldToGrid;

  const initPal = GHIBLI_PALETTES.midday;

  // Sky Dome
  const skyMat = createGhibliSkyMaterial(initPal);
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(380, 32, 20), skyMat));

  // Soft Warm/Cool Lights for Hero Architecture
  const hemiLight = new THREE.HemisphereLight(0xf6f0d8, 0x266375, 1.08);
  scene.add(hemiLight);
  const sunLight = new THREE.DirectionalLight(initPal.sunColor, 1.48);
  sunLight.position.copy(initPal.sunDir).multiplyScalar(120);
  scene.add(sunLight);

  // Real Pulau Sibu Terrain Mesh
  const geo = new THREE.BufferGeometry();
  // The headland turns twice in a single DEM cell. Replace only this
  // rectangle with ~4 m triangles, tied to the existing surface at its rim.
  const nw = geoMap.latLonToGrid(2.2198, 104.0621);
  const se = geoMap.latLonToGrid(2.2175, 104.0636);
  const top = Math.floor(nw.r), left = Math.floor(nw.c);
  const bottom = Math.ceil(se.r), right = Math.ceil(se.c);
  const subdivisions = 8;
  const fineCols = (right - left) * subdivisions + 1;
  const fineRows = (bottom - top) * subdivisions + 1;
  const fineStart = cols * rows;
  const nV = fineStart + fineCols * fineRows;
  const pos = new Float32Array(nV * 3);
  const aElev = new Float32Array(nV);
  const aDist = new Float32Array(nV);
  const aBeachWidth = new Float32Array(nV);
  const wr = anchors.waist.r, wc = anchors.waist.c;
  const waistSpan = Math.max(2.5, anchors.waist.cMax - anchors.waist.cMin);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const { x, z } = gridToWorld(r, c);
      const em = dem.elevQ[i] / 10;
      const gridCd = dem.distQ[i] / 10;
      let cd = gridCd;
      let y = gridCd >= -0.25 ? Math.max(0.08, em) * ELEV_SCALE : -0.6;
      const { lat, lon } = geoMap.gridToLatLon(r, c);
      const zoneWeight = terrainCoastWeight(lat, lon);
      if (zoneWeight > 0) {
        // Smooth measured waterline: exact signed distance in cells plus a
        // shoreline ramp so the terrain/ocean intersection follows the real
        // curve instead of 31 m grid steps.
        const sdM = signedDistanceToIslandCoastM(lat, lon);
        const smoothCd = sdM / CELL_M;
        cd = gridCd * (1 - zoneWeight) + smoothCd * zoneWeight;
        const emWorld = Math.max(0.08, em) * ELEV_SCALE;
        const coastY = COAST_SLOPE * sdM;
        let smoothY;
        if (sdM >= 0) {
          const u = Math.min(1, sdM / 60);
          const inlandRelief = emWorld * u * u * (3 - 2 * u);
          // Linear coastal profile near the waterline, DEM relief inland.
          smoothY = Math.max(coastY, inlandRelief);
        } else {
          smoothY = Math.max(-0.6, coastY);
        }
        y = y * (1 - zoneWeight) + smoothY * zoneWeight;
      }
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      aElev[i] = em;
      aDist[i] = cd;
      const heroField = Math.max(0, 1 - Math.hypot((r - wr) / 14, (c - wc) / (waistSpan * 0.8)));
      aBeachWidth[i] = terrainSandWidthCells(lat, lon, CELL_M, 2.3 + 2.1 * heroField);
    }
  }
  // Sample the same triangle diagonal on both grids.
  const sampleGrid = (rf, cf, width, height, start, attr = pos) => {
    const c0 = Math.min(width - 2, Math.floor(cf));
    const r0 = Math.min(height - 2, Math.floor(rf));
    const fc = cf - c0;
    const fr = rf - r0;
    const a = start + r0 * width + c0, b = a + 1, d = a + width, e = d + 1;
    const value = i => attr === pos ? pos[i * 3 + 1] : attr[i];
    return fc + fr <= 1
      ? value(a) * (1 - fc - fr) + value(b) * fc + value(d) * fr
      : value(b) * (1 - fr) + value(d) * (1 - fc) + value(e) * (fc + fr - 1);
  };
  for (let j = 0; j < fineRows; j++) {
    for (let k = 0; k < fineCols; k++) {
      const r = top + j / subdivisions, c = left + k / subdivisions;
      const i = fineStart + j * fineCols + k;
      const { x, z } = gridToWorld(r, c);
      const { lat, lon } = geoMap.gridToLatLon(r, c);
      const sd = signedDistanceToIslandCoastM(lat, lon);
      const rim = Math.min(j, k, fineRows - 1 - j, fineCols - 1 - k);
      const weight = Math.min(1, rim / subdivisions) * Math.max(0, Math.min(1, (60 - Math.abs(sd)) / 30));
      const coarse = attr => sampleGrid(r, c, cols, rows, 0, attr);
      pos[i * 3] = x;
      pos[i * 3 + 1] = coarse(pos) * (1 - weight) + COAST_SLOPE * sd * weight;
      pos[i * 3 + 2] = z;
      aDist[i] = coarse(aDist) * (1 - weight) + sd / CELL_M * weight;
      aElev[i] = coarse(aElev);
      aBeachWidth[i] = coarse(aBeachWidth);
    }
  }
  const inPatch = (r, c) => r >= top && r < bottom && c >= left && c < right;
  const getYAtXZ = (x, z) => {
    const { r, c } = worldXZToRC(x, z);
    if (inPatch(r, c)) {
      return sampleGrid((r - top) * subdivisions, (c - left) * subdivisions, fineCols, fineRows, fineStart);
    }
    return sampleGrid(Math.max(0, Math.min(rows - 1, r)), Math.max(0, Math.min(cols - 1, c)), cols, rows, 0);
  };
  const extraCells = (right - left) * (bottom - top) * (subdivisions ** 2 - 1);
  const indices = new Uint32Array(((cols - 1) * (rows - 1) + extraCells) * 6);
  let ptr = 0;
  for (const [start, width, height] of [[0, cols, rows], [fineStart, fineCols, fineRows]]) {
    for (let r = 0; r < height - 1; r++) {
      for (let c = 0; c < width - 1; c++) {
        if (start === 0 && inPatch(r, c)) continue;
        const a = start + r * width + c, b = a + 1, d = a + width, e = d + 1;
        indices[ptr++] = a; indices[ptr++] = d; indices[ptr++] = b;
        indices[ptr++] = b; indices[ptr++] = d; indices[ptr++] = e;
      }
    }
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aElev", new THREE.BufferAttribute(aElev, 1));
  geo.setAttribute("aCoastDist", new THREE.BufferAttribute(aDist, 1));
  geo.setAttribute("aBeachWidth", new THREE.BufferAttribute(aBeachWidth, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();

  // The two grids share positions at the rim, but have separate indices.
  // Give coincident vertices the same lighting, then interpolate the finer
  // edge samples between them. Fade back to local normals over half a cell.
  const normals = geo.attributes.normal;
  const n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let j = 0; j < fineRows; j += subdivisions) {
    for (let k = 0; k < fineCols; k += subdivisions) {
      if (j && k && j !== fineRows - 1 && k !== fineCols - 1) continue;
      const coarse = (top + j / subdivisions) * cols + left + k / subdivisions;
      const fine = fineStart + j * fineCols + k;
      n.fromBufferAttribute(normals, coarse).add(a.fromBufferAttribute(normals, fine)).normalize();
      normals.setXYZ(coarse, n.x, n.y, n.z);
    }
  }
  for (let j = 0; j < fineRows; j++) {
    for (let k = 0; k < fineCols; k++) {
      const rim = Math.min(j, k, fineRows - 1 - j, fineCols - 1 - k);
      if (rim >= subdivisions / 2) continue;
      const horizontal = rim === j || rim === fineRows - 1 - j;
      const along = (horizontal ? k : j) / subdivisions;
      const start = horizontal
        ? (j === rim ? top : bottom) * cols + left
        : top * cols + (k === rim ? left : right);
      const stride = horizontal ? 1 : cols;
      a.fromBufferAttribute(normals, start + Math.floor(along) * stride);
      b.fromBufferAttribute(normals, start + Math.ceil(along) * stride);
      const fine = fineStart + j * fineCols + k;
      n.fromBufferAttribute(normals, fine);
      a.lerp(b, along % 1).normalize().lerp(n, 2 * rim / subdivisions).normalize();
      normals.setXYZ(fine, a.x, a.y, a.z);
    }
  }

  const terrainMat = createGhibliTerrainMaterial(initPal);
  scene.add(new THREE.Mesh(geo, terrainMat));

  // Ocean with Baked Real Coastal Distance Field
  const distBytes = new Uint8Array(cols * rows * 4);
  for (let i = 0; i < cols * rows; i++) {
    const enc = Math.max(0, Math.min(255, Math.round(((dem.distQ[i] / 10 + 60) / 120) * 255)));
    distBytes[i * 4] = enc; distBytes[i * 4 + 1] = enc; distBytes[i * 4 + 2] = enc; distBytes[i * 4 + 3] = 255;
  }
  const distTex = new THREE.DataTexture(distBytes, cols, rows, THREE.RGBAFormat);
  distTex.flipY = true;
  distTex.minFilter = THREE.LinearFilter;
  distTex.magFilter = THREE.LinearFilter;
  distTex.needsUpdate = true;

  const localField = buildLocalOceanDistanceField({ stepM: 8 });
  const localDistTex = new THREE.DataTexture(
    localField.data, localField.width, localField.height, THREE.RGBAFormat
  );
  localDistTex.flipY = true;
  localDistTex.minFilter = THREE.LinearFilter;
  localDistTex.magFilter = THREE.LinearFilter;
  localDistTex.needsUpdate = true;
  const localNW = geoMap.latLonToWorld(LOCAL_COAST_BOUNDS.north, LOCAL_COAST_BOUNDS.west);
  const localSE = geoMap.latLonToWorld(LOCAL_COAST_BOUNDS.south, LOCAL_COAST_BOUNDS.east);
  const oceanMat = createGhibliOceanMaterial(distTex, WORLD_W, WORLD_H, initPal, {
    texture: localDistTex,
    bounds: [localNW.x, localSE.x, localNW.z, localSE.z],
    rangeM: LOCAL_DIST_RANGE_M,
    cellM: CELL_M
  });
  const oceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(780, 780), oceanMat);
  oceanMesh.rotation.x = -Math.PI / 2;
  scene.add(oceanMesh);

  // Key real-world Twin Beach anchors, all placed through dem.meta.bounds.
  const waistAnchor = gridToWorld(anchors.waist.r, anchors.waist.c);
  const sunriseAnchor = gridToWorld(anchors.sunriseBeach.r, anchors.sunriseBeach.c);
  const sunsetAnchor = gridToWorld(anchors.sunsetBeach.r, anchors.sunsetBeach.c);
  const westX = sunsetAnchor.x;
  const eastX = sunriseAnchor.x;
  const waistZ = waistAnchor.z;
  const spanX = Math.max(2, eastX - westX);
  const dukuWorld = latLonToWorld(KAMPUNG_DUKU_COORDS[0], KAMPUNG_DUKU_COORDS[1]);

  const heroPlaces = SHORELINES.hero;
  const place = (pair) => {
    const { x, z } = latLonToWorld(pair[0], pair[1]);
    return { x, z };
  };
  const pathWorld = (pairs) => pairs.map((pair) => place(pair));
  const aFrameRot = [-0.6, 0.35, -0.45, 0.7, 0.2];
  const kampungRot = [0.2, -0.5, 0.9];
  const aFrameSpots = heroPlaces.aFrames.map((pair, i) => ({
    ...place(pair), rot: aFrameRot[i % aFrameRot.length]
  }));
  const kampungSpots = heroPlaces.kampungs.map((pair, i) => ({
    ...place(pair), rot: kampungRot[i % kampungRot.length]
  }));
  const hatcheryPos = place(heroPlaces.hatchery);
  const diningPos = place(heroPlaces.dining);
  const kayakSpots = heroPlaces.kayaks.map(place);
  const boatPos = place(heroPlaces.boat);
  const coralReefPos = place(heroPlaces.coralReef);
  const seagrassPos = place(heroPlaces.seagrass);
  const kayakLaunchPos = place(heroPlaces.kayakLaunch);
  const crossWaistTrail = pathWorld(SHORELINES.paths.crossWaist.points);
  const resortSpur = pathWorld(SHORELINES.paths.resortSpur.points);
  const buildings = addIslandBuildings(scene, geoMap, getYAtXZ);
  const avoidSpots = [
    ...aFrameSpots.map((s) => ({ x: s.x, z: s.z, r: 1.15 })),
    ...kampungSpots.map((s) => ({ x: s.x, z: s.z, r: 1.05 })),
    { x: hatcheryPos.x, z: hatcheryPos.z, r: 1.3 },
    { x: diningPos.x, z: diningPos.z, r: 1.0 },
    { x: boatPos.x, z: boatPos.z, r: 0.9 }
  ];
  const trailAvoid = [...crossWaistTrail, ...resortSpur];
  const nearHero = (x, z, margin = 0) => avoidSpots.some(
    (s) => Math.hypot(x - s.x, z - s.z) < s.r + margin
  );
  const nearTrail = (x, z, radius) => trailAvoid.some(
    (p) => Math.hypot(x - p.x, z - p.z) < radius
  );

  // Cull after seeded placement so adding one roof never reshuffles the
  // trees around Twin Beach. Keep the parallel RGB array in step.
  function clearRooflines(matrices, colors, margin) {
    for (let i = matrices.length - 1; i >= 0; i--) {
      const { elements: m } = matrices[i];
      if (buildings.some(b => Math.hypot(b.x - m[12], b.z - m[14]) < b.r + margin)) {
        matrices.splice(i, 1);
        colors.splice(i * 3, 3);
      }
    }
  }

  // --- Two Instanced Tropical Tree Species (4 draw calls total!) ---
  const foliageMat = createGhibliFoliageMaterial(initPal);
  const trunkMat = new THREE.MeshToonMaterial({ color: 0x7a5132 });
  const rnd = mulberry32(5505);
  const dummy = new THREE.Object3D();

  // 1) Arching Coastal Coconut Palms (~95 instances framing Twin Beach & shorelines)
  const palmMatrices = [];
  const palmColors = [];
  const palmPalette = [
    [0.44, 0.78, 0.34], [0.32, 0.68, 0.31], [0.51, 0.82, 0.37], [0.26, 0.58, 0.32]
  ];
  let tries = 0;
  while (palmMatrices.length < 95 && tries < 2400) {
    tries++;
    const r = 6 + rnd() * (rows - 12);
    const c = 6 + rnd() * (cols - 12);
    const cd = getDistCells(r, c);
    if (cd < 1.3 || cd > 5.2) continue; // coastal belt!
    const { x, z } = gridToWorld(r, c);
    if (nearHero(x, z, 0.35)) continue;
    if (nearTrail(x, z, 0.5)) continue;
    const y = Math.max(0.15, getElevM(r, c)) * ELEV_SCALE;
    const s = 0.78 + rnd() * 0.55;
    dummy.position.set(x, y - 0.08, z);
    dummy.rotation.set((rnd() - 0.5) * 0.14, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.14);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    palmMatrices.push(dummy.matrix.clone());
    palmColors.push(...palmPalette[Math.floor(rnd() * palmPalette.length)]);
  }

  clearRooflines(palmMatrices, palmColors, 1.25);
  const palmTrunkInst = new THREE.InstancedMesh(makePalmTrunkGeo(), trunkMat, palmMatrices.length);
  const palmCrownGeo = makePalmCrownGeo();
  palmCrownGeo.setAttribute("aTreeColor", new THREE.InstancedBufferAttribute(new Float32Array(palmColors), 3));
  const palmCrownInst = new THREE.InstancedMesh(palmCrownGeo, foliageMat, palmMatrices.length);
  palmMatrices.forEach((m, i) => {
    palmTrunkInst.setMatrixAt(i, m);
    palmCrownInst.setMatrixAt(i, m);
  });
  palmTrunkInst.instanceMatrix.needsUpdate = true;
  palmCrownInst.instanceMatrix.needsUpdate = true;
  scene.add(palmTrunkInst, palmCrownInst);

  // 2) Fluffy Gouache Rainforest Canopy Clusters (~210 instances on interior hills)
  const canopyMatrices = [];
  const canopyColors = [];
  const canopyPalette = [
    [0.34, 0.72, 0.34], [0.24, 0.58, 0.31], [0.46, 0.79, 0.36], [0.19, 0.48, 0.30]
  ];
  tries = 0;
  while (canopyMatrices.length < 210 && tries < 3200) {
    tries++;
    const r = 6 + rnd() * (rows - 12);
    const c = 6 + rnd() * (cols - 12);
    const cd = getDistCells(r, c);
    if (cd < 3.6) continue;
    const { x, z } = gridToWorld(r, c);
    if (nearHero(x, z, 0.85)) continue;
    if (nearTrail(x, z, 0.65)) continue;
    if (Math.hypot(x - dukuWorld.x, z - dukuWorld.z) < 4.8) continue;
    const y = Math.max(0.2, getElevM(r, c)) * ELEV_SCALE;
    const s = 0.85 + rnd() * 0.9;
    dummy.position.set(x, y - 0.35, z);
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    dummy.scale.set(s * 1.12, s * 0.95, s * 1.12);
    dummy.updateMatrix();
    canopyMatrices.push(dummy.matrix.clone());
    canopyColors.push(...canopyPalette[Math.floor(rnd() * canopyPalette.length)]);
  }
  clearRooflines(canopyMatrices, canopyColors, 2.4);
  const fluffyGeo = makeFluffyCanopyGeo();
  fluffyGeo.setAttribute("aTreeColor", new THREE.InstancedBufferAttribute(new Float32Array(canopyColors), 3));
  const fluffyInst = new THREE.InstancedMesh(fluffyGeo, foliageMat, canopyMatrices.length);
  canopyMatrices.forEach((m, i) => fluffyInst.setMatrixAt(i, m));
  fluffyInst.instanceMatrix.needsUpdate = true;
  scene.add(fluffyInst);

  // --- Detailed Hero 40-Acre Twin Beach Sanctuary Models ---
  const heroGroup = new THREE.Group();
  scene.add(heroGroup);

  const cedarRoof = new THREE.MeshToonMaterial({ color: 0xb86a3a });
  const deepTimber = new THREE.MeshToonMaterial({ color: 0x6b4227 });
  const deckWood = new THREE.MeshToonMaterial({ color: 0x8f623c });
  const wallCream = new THREE.MeshToonMaterial({ color: 0xfbf0d4 });
  const lanternMats = [];

  const makeLanternMat = () => {
    const m = new THREE.MeshBasicMaterial({ color: 0xffd67a, transparent: true, opacity: 0.0 });
    lanternMats.push(m);
    return m;
  };

  function createAFrame(scale = 1.0) {
    const g = new THREE.Group();
    const rg = new THREE.ConeGeometry(1.18 * scale, 1.95 * scale, 4);
    rg.rotateY(Math.PI / 4); rg.scale(0.88, 1.0, 1.48);
    const roof = new THREE.Mesh(rg, cedarRoof);
    roof.position.y = 0.94 * scale;
    addSoftOutline(roof, 1.065);
    g.add(roof);

    // Timber veranda deck + foundation skirt so nothing cantilevers
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.7 * scale, 0.95 * scale, 2.4 * scale), deckWood);
    deck.position.y = -0.24 * scale;
    addSoftOutline(deck, 1.05);
    g.add(deck);

    // Warm cream triangular front gable hint + glowing lantern door
    const door = new THREE.Mesh(new THREE.PlaneGeometry(0.58 * scale, 0.85 * scale), makeLanternMat());
    door.position.set(0, 0.54 * scale, 1.24 * scale);
    g.add(door);
    const doorB = door.clone(); doorB.rotation.y = Math.PI; doorB.position.z = -1.24 * scale;
    g.add(doorB);
    return g;
  }

  function createKampung(scale = 1.0) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.5 * scale, 0.85 * scale, 1.9 * scale), wallCream);
    body.position.y = 0.7 * scale;
    addSoftOutline(body, 1.055);
    g.add(body);
    const rg = new THREE.ConeGeometry(1.5 * scale, 1.18 * scale, 4);
    rg.rotateY(Math.PI / 4); rg.scale(0.95, 1.0, 1.18);
    const roof = new THREE.Mesh(rg, deepTimber);
    roof.position.y = 1.6 * scale;
    addSoftOutline(roof, 1.055);
    g.add(roof);
    const stiltGeo = new THREE.BoxGeometry(0.16 * scale, 1.35 * scale, 0.16 * scale);
    for (const [sx, sz] of [[-0.56,-0.72],[0.56,-0.72],[-0.56,0.72],[0.56,0.72]]) {
      const st = new THREE.Mesh(stiltGeo, deckWood);
      st.position.set(sx * scale, -0.22 * scale, sz * scale);
      g.add(st);
    }
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.48 * scale, 0.36 * scale), makeLanternMat());
    win.position.set(0, 0.72 * scale, 0.97 * scale);
    g.add(win);
    return g;
  }

  // Hero chalets are illustrative markers inside the restored land strip, not
  // surveyed footprints or property boundaries. Their lat/lon positions sit
  // near the OSM building cluster and avoid the mapped footpath.
  const A_FRAME_SCALE = 0.42;
  const KAMPUNG_SCALE = 0.4;
  aFrameSpots.forEach((sp) => {
    const ch = createAFrame(A_FRAME_SCALE);
    ch.position.set(sp.x, Math.max(0.2, getYAtXZ(sp.x, sp.z)) - 0.02, sp.z);
    ch.rotation.y = sp.rot;
    heroGroup.add(ch);
  });
  kampungSpots.forEach((sp) => {
    const ch = createKampung(KAMPUNG_SCALE);
    ch.position.set(sp.x, Math.max(0.2, getYAtXZ(sp.x, sp.z)) - 0.04, sp.z);
    ch.rotation.y = sp.rot;
    heroGroup.add(ch);
  });

  // West pier follows OSM way/177516265 root -> tip. The small east landing is
  // illustrative only; OSM maps no east pier.
  const WORLD_UNITS_PER_M = WORLD_H / physHeightM;
  const PIER_APPROACH_M = 10;
  const buildJetty = (rootLL, tipLL, { width = 0.42, lanterns = true, approachM = PIER_APPROACH_M } = {}) => {
    const root = latLonToWorld(rootLL[0], rootLL[1]);
    const tip = latLonToWorld(tipLL[0], tipLL[1]);
    const dx = tip.x - root.x, dz = tip.z - root.z;
    const len = Math.hypot(dx, dz);
    const g = new THREE.Group();
    g.position.set(root.x, 0, root.z);
    g.rotation.y = -Math.atan2(dz, dx);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.16, width), deckWood);
    deck.position.set(len / 2, 0.4, 0);
    addSoftOutline(deck, 1.04);
    g.add(deck);
    const postGeo = new THREE.BoxGeometry(0.1, 1.0, 0.1);
    for (let i = 1; i <= 5; i++) {
      const px = len * (i / 5.3);
      for (const sz of [-width * 0.36, width * 0.36]) {
        const post = new THREE.Mesh(postGeo, deepTimber);
        post.position.set(px, 0.02, sz);
        g.add(post);
        if (lanterns && (i === 2 || i === 5)) {
          const orb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), makeLanternMat());
          orb.position.set(px, 0.66, sz);
          g.add(orb);
        }
      }
    }
    // Shore connection: a timber approach ramp from dry sand up to the deck
    // top at the mapped root. Extend landward until the foot samples dry
    // terrain so the landing meets the shore rather than stopping in water.
    if (approachM > 0) {
      let footM = approachM;
      let footGround = 0;
      for (let extra = 0; extra <= 8; extra++) {
        footM = approachM + extra;
        footGround = getYAtXZ(
          root.x - (dx / len) * footM * WORLD_UNITS_PER_M,
          root.z - (dz / len) * footM * WORLD_UNITS_PER_M
        );
        if (footGround > 0.01) break;
      }
      const span = footM * WORLD_UNITS_PER_M;
      const deckTopY = 0.48;
      const footTopY = Math.min(
        deckTopY - 0.05,
        Math.max(0.02, footGround + 0.025)
      );
      const rise = Math.max(0.02, deckTopY - footTopY);
      const rampThickness = 0.1;
      const rampLength = Math.hypot(span, rise);
      const ramp = new THREE.Mesh(
        new THREE.BoxGeometry(rampLength, rampThickness, width * 1.04),
        deckWood
      );
      const slope = Math.atan2(rise, span);
      // Local +x runs landward -> root; keep the ramp top flush with deck top.
      ramp.position.set(
        -span / 2 + Math.sin(slope) * rampThickness / 2,
        (deckTopY + footTopY) / 2 - Math.cos(slope) * rampThickness / 2,
        0
      );
      ramp.rotation.z = slope;
      addSoftOutline(ramp, 1.04);
      g.add(ramp);
      g.userData.approachFootM = footM;
    }
    return g;
  };
  const westPier = buildJetty(SHORELINES.pier.root, SHORELINES.pier.tip);
  const westApproachM = westPier.userData.approachFootM || PIER_APPROACH_M;
  heroGroup.add(westPier);
  heroGroup.add(buildJetty(SHORELINES.eastLanding.root, SHORELINES.eastLanding.tip, { width: 0.32 }));

  // Floating Sunset Dining Deck in the sheltered bay
  const DINING_SCALE = 0.42;
  const dining = new THREE.Group();
  const raft = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.28, 2.7), deckWood);
  addSoftOutline(raft, 1.055);
  dining.add(raft);
  const table = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.44, 0.98), wallCream);
  table.position.y = 0.34; dining.add(table);
  const dLantern = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), makeLanternMat());
  dLantern.position.y = 0.88; dining.add(dLantern);
  dining.scale.setScalar(DINING_SCALE);
  const DINING_BASE_Y = 0.13;
  dining.position.set(diningPos.x, DINING_BASE_Y, diningPos.z);
  heroGroup.add(dining);

  // Bobbing Transparent Kayaks + Little White Coastal Boat
  const bobbers = [];
  const KAYAK_SCALE = 0.38;
  const kayakDefs = [
    { col: 0xf27d4e, rot: 0.4 },
    { col: 0xffd566, rot: -0.6 },
    { col: 0x5be0db, rot: 0.9 }
  ];
  kayakSpots.forEach((pos, i) => {
    const kc = kayakDefs[i % kayakDefs.length];
    const kg = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.25, 4, 8), new THREE.MeshToonMaterial({ color: kc.col }));
    hull.rotation.z = Math.PI / 2; hull.scale.set(0.65, 1, 1);
    addSoftOutline(hull, 1.09);
    kg.add(hull);
    kg.scale.setScalar(KAYAK_SCALE);
    kg.position.set(pos.x, 0.09, pos.z); kg.rotation.y = kc.rot;
    heroGroup.add(kg);
    bobbers.push({ mesh: kg, baseY: 0.09, phase: i * 1.8, baseRot: kc.rot });
  });

  // Cozy white moored coastal boat in Sunset bay
  const BOAT_SCALE = 0.42;
  const boat = new THREE.Group();
  const bHull = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.48, 2.8), wallCream);
  addSoftOutline(bHull, 1.06);
  boat.add(bHull);
  const bCabin = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.48, 1.05), new THREE.MeshToonMaterial({ color: 0x4ca1c4 }));
  bCabin.position.set(0, 0.44, -0.2);
  addSoftOutline(bCabin, 1.06);
  boat.add(bCabin);
  boat.scale.setScalar(BOAT_SCALE);
  boat.position.set(boatPos.x, 0.12, boatPos.z);
  boat.rotation.y = 0.5;
  heroGroup.add(boat);
  bobbers.push({ mesh: boat, baseY: 0.12, phase: 2.5, baseRot: 0.5 });

  // Sea Turtle Hatchery on the low southern land
  const HATCHERY_SCALE = 0.3;
  const hatchery = new THREE.Group();
  const fenceMat = new THREE.MeshToonMaterial({ color: 0xf2e3c2 });
  for (const [fx, fz, ry] of [[0,-1.6,0],[0,1.6,0],[-1.9,0,Math.PI/2],[1.9,0,Math.PI/2]]) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(ry ? 3.2 : 3.8, 0.45, 0.12), fenceMat);
    f.position.set(fx, 0.25, fz); f.rotation.y = ry;
    addSoftOutline(f, 1.05);
    hatchery.add(f);
  }
  const hRoof = new THREE.Mesh(new THREE.ConeGeometry(1.15, 0.72, 4), cedarRoof);
  hRoof.rotation.y = Math.PI / 4; hRoof.position.y = 0.76;
  addSoftOutline(hRoof, 1.06);
  hatchery.add(hRoof);
  hatchery.scale.setScalar(HATCHERY_SCALE);
  hatchery.position.set(
    hatcheryPos.x,
    Math.max(0.12, getYAtXZ(hatcheryPos.x, hatcheryPos.z)) - 0.01,
    hatcheryPos.z
  );
  heroGroup.add(hatchery);

  // Mapped sandy footpath (OSM way/177516266) and resort spur (way/177598454).
  // Resample the mapped XZ curve densely and lift every sample to the final
  // terrain surface so each tube rests on the ground along its length instead
  // of floating or sinking between sparse control points. The cross-waist
  // trail starts at the foot of the west pier approach so it stays on sand.
  const makeTrail = (points, radius, color, { trimStartM = 0 } = {}) => {
    const xzCurve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(p.x, 0, p.z)),
      false, "centripetal"
    );
    const totalLen = xzCurve.getLength();
    const trim = Math.max(0, Math.min(totalLen * 0.5, trimStartM * WORLD_UNITS_PER_M));
    const startU = totalLen > 0 ? trim / totalLen : 0;
    const SAMPLES = 180;
    const grounded = [];
    for (let i = 0; i <= SAMPLES; i++) {
      const u = startU + (1 - startU) * (i / SAMPLES);
      const p = xzCurve.getPointAt(u);
      grounded.push(new THREE.Vector3(p.x, getYAtXZ(p.x, p.z) + radius + 0.002, p.z));
    }
    const curve = new THREE.CatmullRomCurve3(grounded, false, "centripetal");
    const RADIAL = 10;
    const TRAIL_EMBED = 0.001;
    const geometry = new THREE.TubeGeometry(curve, SAMPLES, radius, RADIAL, false);
    // TubeGeometry builds one closed ring of RADIAL + 1 vertices per segment
    // (the last vertex duplicates the first for the UV seam). Settle each ring
    // vertically against the final terrain at its actual vertex XZ so the
    // rendered tube has real surface contact instead of floating on the round
    // polygon sides or cutting into cross-slopes. Only Y changes; the mapped
    // path XZ stays untouched.
    const position = geometry.attributes.position;
    const stride = RADIAL + 1;
    for (let i = 0; i <= SAMPLES; i++) {
      const ringStart = i * stride;
      let minGap = Infinity;
      for (let j = 0; j < RADIAL; j++) {
        const vi = ringStart + j;
        const gap = position.getY(vi) - getYAtXZ(position.getX(vi), position.getZ(vi));
        if (gap < minGap) minGap = gap;
      }
      const dy = -TRAIL_EMBED - minGap;
      for (let j = 0; j <= RADIAL; j++) {
        const vi = ringStart + j;
        position.setY(vi, position.getY(vi) + dy);
      }
    }
    position.needsUpdate = true;
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color }));
  };
  heroGroup.add(makeTrail(crossWaistTrail, 0.085, 0xf0d295, { trimStartM: westApproachM }));
  heroGroup.add(makeTrail(resortSpur, 0.05, 0xe8c789));

  // --- Sculpted Fluffy 3D Miyazaki Cumulus Cloud Banks ---
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xfffdf8, transparent: true, opacity: 0.9 });
  const clouds = [];
  const makeCumulus = (x, y, z, s, sp) => {
    const cg = new THREE.Group();
    [[0,0,0,4.6],[3.8,-0.8,0.4,3.4],[-3.8,-0.7,-0.2,3.6],[1.8,1.6,-0.3,3.1],[-1.9,1.2,0.4,2.8]].forEach(([ox,oy,oz,r]) => {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), cloudMat);
      m.position.set(ox, oy, oz);
      m.scale.set(1.2, 0.72, 0.95);
      cg.add(m);
    });
    cg.position.set(x, y, z);
    cg.scale.setScalar(s);
    scene.add(cg);
    clouds.push({ mesh: cg, baseX: x, sp });
  };
  makeCumulus(-76, 32, -68, 1.35, 0.7);
  makeCumulus(74, 38, -56, 1.25, 0.5);
  makeCumulus(-64, 28, 52, 1.05, 0.6);
  makeCumulus(78, 30, 56, 1.15, 0.45);

  // --- 6 Gliding White Seabirds circling gently above the bay ---
  const birds = [];
  const birdMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const wingGeo = new THREE.PlaneGeometry(0.95, 0.28);
  wingGeo.translate(0.475, 0, 0);
  for (let i = 0; i < 6; i++) {
    const bg = new THREE.Group();
    const wl = new THREE.Mesh(wingGeo, birdMat);
    const wrMesh = new THREE.Mesh(wingGeo, birdMat);
    wrMesh.rotation.y = Math.PI;
    bg.add(wl, wrMesh);
    scene.add(bg);
    birds.push({
      group: bg, wl, wr: wrMesh,
      cx: (westX + eastX) * 0.5 + (i % 2 === 0 ? -12 : 14),
      cz: waistZ + (i - 2.5) * 6,
      r: 18 + i * 4.0,
      y: 16 + (i % 3) * 2.8,
      speed: 0.22 + (i % 3) * 0.06,
      phase: i * 1.1
    });
  }

  // Smooth edition blending
  let targetKey = "midday";
  function applyPalette(dt) {
    const tgt = GHIBLI_PALETTES[targetKey];
    const a = Math.min(1, dt * 3.6);
    const lerpC = (u, hex) => u.lerp(new THREE.Color(hex), a);

    lerpC(terrainMat.uniforms.uSunColor.value, tgt.sunColor);
    lerpC(terrainMat.uniforms.uShadowTint.value, tgt.shadowTint);
    lerpC(terrainMat.uniforms.uSand.value, tgt.sand);
    lerpC(terrainMat.uniforms.uMeadow.value, tgt.meadow);
    lerpC(terrainMat.uniforms.uLowland.value, tgt.lowland);
    lerpC(terrainMat.uniforms.uHighland.value, tgt.highland);
    lerpC(terrainMat.uniforms.uRidge.value, tgt.ridge);
    lerpC(terrainMat.uniforms.uFoam.value, tgt.foam);
    lerpC(terrainMat.uniforms.uInk.value, tgt.ink);
    lerpC(terrainMat.uniforms.uFogColor.value, tgt.fog);
    terrainMat.uniforms.uSunDir.value.lerp(tgt.sunDir, a).normalize();

    lerpC(oceanMat.uniforms.uDeepSea.value, tgt.deepSea);
    lerpC(oceanMat.uniforms.uMidSea.value, tgt.midSea);
    lerpC(oceanMat.uniforms.uShallowSea.value, tgt.shallowSea);
    lerpC(oceanMat.uniforms.uFoam.value, tgt.foam);
    lerpC(oceanMat.uniforms.uReef.value, tgt.reef);
    lerpC(oceanMat.uniforms.uCloudColor.value, tgt.cloudColor);
    lerpC(oceanMat.uniforms.uFogColor.value, tgt.fog);
    oceanMat.uniforms.uBiolum.value += (tgt.biolum - oceanMat.uniforms.uBiolum.value) * a;
    oceanMat.uniforms.uCloudAlpha.value += (tgt.cloudAlpha - oceanMat.uniforms.uCloudAlpha.value) * a;

    lerpC(skyMat.uniforms.uTop.value, tgt.skyTop);
    lerpC(skyMat.uniforms.uHorizon.value, tgt.skyHorizon);
    lerpC(skyMat.uniforms.uCloudColor.value, tgt.skyCloud);
    lerpC(skyMat.uniforms.uSunColor.value, tgt.sunColor);
    skyMat.uniforms.uSunDir.value.copy(terrainMat.uniforms.uSunDir.value);
    skyMat.uniforms.uStars.value += (tgt.stars - skyMat.uniforms.uStars.value) * a;
    skyMat.uniforms.uCloudAlpha.value += (tgt.cloudAlpha - skyMat.uniforms.uCloudAlpha.value) * a;

    lerpC(foliageMat.uniforms.uSunColor.value, tgt.sunColor);
    lerpC(foliageMat.uniforms.uShadowTint.value, tgt.shadowTint);
    lerpC(foliageMat.uniforms.uInk.value, tgt.ink);
    lerpC(foliageMat.uniforms.uFogColor.value, tgt.fog);
    foliageMat.uniforms.uSunDir.value.copy(terrainMat.uniforms.uSunDir.value);

    sunLight.position.copy(terrainMat.uniforms.uSunDir.value).multiplyScalar(120);
    sunLight.color.lerp(new THREE.Color(tgt.sunColor), a);
    hemiLight.color.lerp(new THREE.Color(tgt.skyHorizon), a);

    cloudMat.color.lerp(new THREE.Color(tgt.cloudColor), a);
    cloudMat.opacity += (tgt.cloudAlpha - cloudMat.opacity) * a;
    birdMat.color.lerp(new THREE.Color(tgt.isNight ? 0x6c8eb0 : 0xffffff), a);
    lanternMats.forEach(m => { m.opacity = Math.min(1, m.opacity + (tgt.lantern - m.opacity) * a); });
  }

  return {
    buildings, WORLD_W, WORLD_H, gridToWorld, latLonToWorld, geo: geoMap, getYAtXZ,
    heroCenter: new THREE.Vector3((westX + eastX) * 0.5, 1.5, waistZ),
    spots: {
      westX, eastX, waistZ, spanX,
      sunriseAnchor, sunsetAnchor, waistAnchor,
      diningPos, hatcheryPos, dukuWorld,
      aFrameSpots, kampungSpots, kayakSpots, boatPos,
      coralReefPos, seagrassPos, kayakLaunchPos
    },
    setMode: (m) => { targetKey = m; },
    setReefs: (on) => { oceanMat.uniforms.uReefLayer.value = on ? 1.0 : 0.0; },
    update: (elapsed, dt) => {
      applyPalette(dt);
      terrainMat.uniforms.uTime.value = elapsed;
      oceanMat.uniforms.uTime.value = elapsed;
      skyMat.uniforms.uTime.value = elapsed;
      foliageMat.uniforms.uTime.value = elapsed;

      bobbers.forEach(b => {
        b.mesh.position.y = b.baseY + Math.sin(elapsed * 1.8 + b.phase) * 0.06;
        b.mesh.rotation.y = b.baseRot + Math.sin(elapsed * 0.85 + b.phase) * 0.05;
      });
      dining.position.y = DINING_BASE_Y + Math.sin(elapsed * 1.4) * 0.05;
      clouds.forEach(c => { c.mesh.position.x = c.baseX + Math.sin(elapsed * 0.06 * c.sp) * 16; });

      birds.forEach(b => {
        const ang = elapsed * b.speed + b.phase;
        b.group.position.set(b.cx + Math.cos(ang) * b.r, b.y + Math.sin(elapsed * 1.1 + b.phase) * 0.8, b.cz + Math.sin(ang) * b.r * 0.72);
        b.group.rotation.y = -ang;
        const flap = Math.sin(elapsed * 6.5 + b.phase) * 0.42;
        b.wl.rotation.z = flap;
        b.wr.rotation.z = -flap;
      });
    }
  };
}
