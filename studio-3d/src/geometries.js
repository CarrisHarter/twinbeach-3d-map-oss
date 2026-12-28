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

export function buildGeometrySystem(scene, dem, terrainMat, oceanMat) {
  const { cols, rows, physWidthM, physHeightM, anchors } = dem.meta;
  const WORLD_H = 140;
  const WORLD_W = WORLD_H * (physWidthM / physHeightM);
  const BASE_ELEV = 0.115;

  const gridToWorld = (r, c) => ({
    x: (c / (cols - 1) - 0.5) * WORLD_W,
    z: (r / (rows - 1) - 0.5) * WORLD_H
  });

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
  const worldXZToRC = (x, z) => ({
    c: (x / WORLD_W + 0.5) * (cols - 1),
    r: (z / WORLD_H + 0.5) * (rows - 1)
  });
  const getElevAtXZ = (x, z) => {
    const { r, c } = worldXZToRC(x, z);
    return Math.max(0, getElevM(r, c));
  };

  const wr = anchors.waist.r, wc = anchors.waist.c;
  const waistSpan = Math.max(18, anchors.waist.cMax - anchors.waist.cMin);

  // Helper to build indexed terrain geometry at arbitrary resolution & height transform
  function makeTerrainGeo(targetCols, targetRows, quantizeSteps = 0, flatJitter = 0) {
    const nV = targetCols * targetRows;
    const pos = new Float32Array(nV * 3);
    const aElev = new Float32Array(nV);
    const aDist = new Float32Array(nV);
    const aHero = new Float32Array(nV);
    const rnd = mulberry32(4422);

    for (let rr = 0; rr < targetRows; rr++) {
      const r = (rr / (targetRows - 1)) * (rows - 1);
      for (let cc = 0; cc < targetCols; cc++) {
        const c = (cc / (targetCols - 1)) * (cols - 1);
        const i = rr * targetCols + cc;
        let { x, z } = gridToWorld(r, c);
        if (flatJitter > 0 && rr > 0 && rr < targetRows - 1 && cc > 0 && cc < targetCols - 1) {
          x += (rnd() - 0.5) * flatJitter;
          z += (rnd() - 0.5) * flatJitter;
        }
        let em = getElevM(r, c);
        const cd = getDistCells(r, c);
        if (quantizeSteps > 0 && cd >= 0) {
          em = Math.round((em / 148) * quantizeSteps) * (148 / quantizeSteps);
          if (em < 1.5) em = 2.0;
        }
        const y = cd >= -0.25 ? Math.max(0.08, em) * BASE_ELEV : -0.6;
        pos[i * 3] = x;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = z;
        aElev[i] = em;
        aDist[i] = cd;
        const hr = (r - wr) / 18;
        const hc = (c - wc) / (waistSpan * 0.72);
        aHero[i] = Math.max(0, 1 - Math.hypot(hr, hc));
      }
    }

    const idx = new Uint32Array((targetCols - 1) * (targetRows - 1) * 6);
    let p = 0;
    for (let r = 0; r < targetRows - 1; r++) {
      for (let c = 0; c < targetCols - 1; c++) {
        const a = r * targetCols + c;
        const b = a + 1;
        const d = (r + 1) * targetCols + c;
        const e = d + 1;
        idx[p++] = a; idx[p++] = d; idx[p++] = b;
        idx[p++] = b; idx[p++] = d; idx[p++] = e;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aElev", new THREE.BufferAttribute(aElev, 1));
    geo.setAttribute("aCoastDist", new THREE.BufferAttribute(aDist, 1));
    geo.setAttribute("aHero", new THREE.BufferAttribute(aHero, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    return geo;
  }

  // 1. Smooth Terrain Mesh (full 233x200)
  const smoothMesh = new THREE.Mesh(makeTerrainGeo(cols, rows, 0, 0), terrainMat);
  scene.add(smoothMesh);

  // 2. Stepped Contour Terrain Mesh (for #03 Basswood & #13 Papercraft)
  const steppedMesh = new THREE.Mesh(makeTerrainGeo(145, 128, 10, 0), terrainMat);
  steppedMesh.visible = false;
  scene.add(steppedMesh);

  // 3. Low-Poly Faceted Terrain + Animated Crystal Ocean (for #11 & #12)
  const facetedGroup = new THREE.Group();
  const facetedTerrain = new THREE.Mesh(makeTerrainGeo(68, 58, 0, 0.55), terrainMat);
  facetedGroup.add(facetedTerrain);

  const crystalSeaGeo = new THREE.PlaneGeometry(360, 360, 44, 44);
  crystalSeaGeo.rotateX(-Math.PI / 2);
  const cPos = crystalSeaGeo.attributes.position;
  const cRnd = mulberry32(1212);
  const cBaseY = new Float32Array(cPos.count);
  for (let i = 0; i < cPos.count; i++) {
    cPos.setX(i, cPos.getX(i) + (cRnd() - 0.5) * 1.4);
    cPos.setZ(i, cPos.getZ(i) + (cRnd() - 0.5) * 1.4);
    cBaseY[i] = cPos.getY(i);
  }
  const crystalSeaMat = new THREE.MeshStandardMaterial({
    color: 0x1a96a6, roughness: 0.25, metalness: 0.15, flatShading: true
  });
  const crystalSea = new THREE.Mesh(crystalSeaGeo, crystalSeaMat);
  crystalSea.position.y = -0.05;
  facetedGroup.add(crystalSea);
  facetedGroup.visible = false;
  scene.add(facetedGroup);

  // 4. Full-Island Standard Animated Ocean Plane
  const oceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(760, 760), oceanMat);
  oceanMesh.rotation.x = -Math.PI / 2;
  scene.add(oceanMesh);

  // 5. True 3D Voxel Pulau Sibu Group (for #15 Voxel Block World)
  const voxelGroup = new THREE.Group();
  const VX = 64, VZ = 56;
  const cellW = (WORLD_W * 0.92) / VX;
  const cellD = (WORLD_H * 0.92) / VZ;
  const voxelBox = new THREE.BoxGeometry(cellW * 1.02, 1, cellD * 1.02);
  const landMatrices = [];
  const landColors = [];
  const waterMatrices = [];
  const waterColors = [];
  const vDummy = new THREE.Object3D();

  for (let rIdx = 0; rIdx < VZ; rIdx++) {
    const r = 4 + (rIdx / (VZ - 1)) * (rows - 8);
    for (let cIdx = 0; cIdx < VX; cIdx++) {
      const c = 4 + (cIdx / (VX - 1)) * (cols - 8);
      const { x, z } = gridToWorld(r, c);
      const cd = getDistCells(r, c);
      const em = getElevM(r, c);
      if (cd >= -0.2) {
        const blocks = Math.max(1, Math.round(em / 12));
        const hTot = 0.8 + blocks * 1.15;
        vDummy.position.set(x, hTot * 0.5 - 0.5, z);
        vDummy.scale.set(1, hTot, 1);
        vDummy.updateMatrix();
        landMatrices.push(vDummy.matrix.clone());
        landColors.push(cd < 2.3 ? 0xf4e1b8 : (blocks < 3 ? 0x52bd59 : (blocks < 6 ? 0x379140 : 0x256e2d)));
      } else if (cd > -14) {
        vDummy.position.set(x, -0.35, z);
        vDummy.scale.set(1, 0.8, 1);
        vDummy.updateMatrix();
        waterMatrices.push(vDummy.matrix.clone());
        waterColors.push(cd > -6 ? 0x4cd4d8 : 0x1e8eb0);
      }
    }
  }
  const vLandMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const vLandInst = new THREE.InstancedMesh(voxelBox, vLandMat, landMatrices.length);
  const tmpC = new THREE.Color();
  landMatrices.forEach((m, i) => {
    vLandInst.setMatrixAt(i, m);
    tmpC.setHex(landColors[i]);
    vLandInst.setColorAt(i, tmpC);
  });
  vLandInst.instanceMatrix.needsUpdate = true;
  if (vLandInst.instanceColor) vLandInst.instanceColor.needsUpdate = true;
  voxelGroup.add(vLandInst);

  const vWaterMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.88 });
  const vWaterInst = new THREE.InstancedMesh(voxelBox, vWaterMat, waterMatrices.length);
  waterMatrices.forEach((m, i) => {
    vWaterInst.setMatrixAt(i, m);
    tmpC.setHex(waterColors[i]);
    vWaterInst.setColorAt(i, tmpC);
  });
  vWaterInst.instanceMatrix.needsUpdate = true;
  if (vWaterInst.instanceColor) vWaterInst.instanceColor.needsUpdate = true;
  voxelGroup.add(vWaterInst);
  voxelGroup.visible = false;
  scene.add(voxelGroup);

  // 6. Floating Underwater Cutaway Cube (for #14 Tilt-Shift Underwater Cutaway!)
  const cutawayGroup = new THREE.Group();
  const waistW = gridToWorld(wr, wc);
  const CUBE_S = 54;
  const CUBE_DEPTH = 14;

  // Clipped surface island slice centered right on Twin Beach's 40 acres!
  const cutN = 46;
  const cutGeo = new THREE.BufferGeometry();
  const cutPos = new Float32Array(cutN * cutN * 3);
  const cutElev = new Float32Array(cutN * cutN);
  const cutDist = new Float32Array(cutN * cutN);
  const cutHero = new Float32Array(cutN * cutN);
  for (let rr = 0; rr < cutN; rr++) {
    const lz = (rr / (cutN - 1) - 0.5) * CUBE_S;
    for (let cc = 0; cc < cutN; cc++) {
      const lx = (cc / (cutN - 1) - 0.5) * CUBE_S;
      const i = rr * cutN + cc;
      const wx = waistW.x + lx;
      const wz = waistW.z + lz;
      const rc = worldXZToRC(wx, wz);
      const em = Math.max(0, getElevM(rc.r, rc.c));
      const cd = getDistCells(rc.r, rc.c);
      const y = cd >= -0.25 ? Math.max(0.15, em) * BASE_ELEV : -0.4;
      cutPos[i * 3] = wx;
      cutPos[i * 3 + 1] = y;
      cutPos[i * 3 + 2] = wz;
      cutElev[i] = em;
      cutDist[i] = cd;
      cutHero[i] = 1.0;
    }
  }
  const cutIdx = new Uint32Array((cutN - 1) * (cutN - 1) * 6);
  let cp = 0;
  for (let r = 0; r < cutN - 1; r++) {
    for (let c = 0; c < cutN - 1; c++) {
      const a = r * cutN + c, b = a + 1, d = (r + 1) * cutN + c, e = d + 1;
      cutIdx[cp++] = a; cutIdx[cp++] = d; cutIdx[cp++] = b;
      cutIdx[cp++] = b; cutIdx[cp++] = d; cutIdx[cp++] = e;
    }
  }
  cutGeo.setAttribute("position", new THREE.BufferAttribute(cutPos, 3));
  cutGeo.setAttribute("aElev", new THREE.BufferAttribute(cutElev, 1));
  cutGeo.setAttribute("aCoastDist", new THREE.BufferAttribute(cutDist, 1));
  cutGeo.setAttribute("aHero", new THREE.BufferAttribute(cutHero, 1));
  cutGeo.setIndex(new THREE.BufferAttribute(cutIdx, 1));
  cutGeo.computeVertexNormals();
  const cutTop = new THREE.Mesh(cutGeo, terrainMat);
  cutawayGroup.add(cutTop);

  // Translucent aquarium water volume box
  const aquaBox = new THREE.Mesh(
    new THREE.BoxGeometry(CUBE_S, CUBE_DEPTH * 0.72, CUBE_S),
    new THREE.MeshPhysicalMaterial({
      color: 0x1eaeb8, transparent: true, opacity: 0.42, roughness: 0.12, side: THREE.DoubleSide
    })
  );
  aquaBox.position.set(waistW.x, -CUBE_DEPTH * 0.36, waistW.z);
  cutawayGroup.add(aquaBox);

  // Top water surface cap inside cube
  const aquaCap = new THREE.Mesh(
    new THREE.PlaneGeometry(CUBE_S, CUBE_S),
    new THREE.MeshBasicMaterial({ color: 0x2ec8cf, transparent: true, opacity: 0.65 })
  );
  aquaCap.rotation.x = -Math.PI / 2;
  aquaCap.position.set(waistW.x, 0.02, waistW.z);
  cutawayGroup.add(aquaCap);

  // Sandy seabed + deep basalt rock strata block underneath!
  const sandSlab = new THREE.Mesh(
    new THREE.BoxGeometry(CUBE_S + 0.1, 3.2, CUBE_S + 0.1),
    new THREE.MeshLambertMaterial({ color: 0xd9c296 })
  );
  sandSlab.position.set(waistW.x, -CUBE_DEPTH * 0.72 - 1.6, waistW.z);
  cutawayGroup.add(sandSlab);
  const rockSlab = new THREE.Mesh(
    new THREE.BoxGeometry(CUBE_S + 0.1, 2.8, CUBE_S + 0.1),
    new THREE.MeshLambertMaterial({ color: 0x5c5347 })
  );
  rockSlab.position.set(waistW.x, -CUBE_DEPTH * 0.72 - 4.6, waistW.z);
  cutawayGroup.add(rockSlab);

  // 35 Colorful 3D Coral Heads + 80 Swaying Seagrass Blades inside the underwater slice!
  const coralRnd = mulberry32(1414);
  const coralGeo = new THREE.DodecahedronGeometry(0.9, 1);
  const coralPalette = [0xe87e5c, 0xf4a261, 0xe76f51, 0xe9c46a, 0xd86c8e];
  const coralInst = new THREE.InstancedMesh(coralGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), 36);
  for (let i = 0; i < 36; i++) {
    const cx = waistW.x + (coralRnd() - 0.5) * (CUBE_S - 6);
    const cz = waistW.z + (coralRnd() - 0.5) * (CUBE_S - 6);
    const sc = 0.7 + coralRnd() * 1.4;
    vDummy.position.set(cx, -CUBE_DEPTH * 0.72 + 0.4 * sc, cz);
    vDummy.scale.set(sc, sc * 0.8, sc);
    vDummy.rotation.set(coralRnd(), coralRnd(), coralRnd());
    vDummy.updateMatrix();
    coralInst.setMatrixAt(i, vDummy.matrix);
    tmpC.setHex(coralPalette[i % coralPalette.length]);
    coralInst.setColorAt(i, tmpC);
  }
  coralInst.instanceMatrix.needsUpdate = true;
  if (coralInst.instanceColor) coralInst.instanceColor.needsUpdate = true;
  cutawayGroup.add(coralInst);

  const grassGeo = new THREE.BoxGeometry(0.18, 2.8, 0.18);
  grassGeo.translate(0, 1.4, 0);
  const grassInst = new THREE.InstancedMesh(grassGeo, new THREE.MeshLambertMaterial({ color: 0x3ea86b }), 80);
  for (let i = 0; i < 80; i++) {
    const gx = waistW.x + (coralRnd() - 0.5) * (CUBE_S - 5);
    const gz = waistW.z + (coralRnd() - 0.5) * (CUBE_S - 5);
    vDummy.position.set(gx, -CUBE_DEPTH * 0.72, gz);
    vDummy.rotation.set((coralRnd() - 0.5) * 0.35, coralRnd() * 3, (coralRnd() - 0.5) * 0.35);
    vDummy.scale.set(1, 0.7 + coralRnd() * 0.8, 1);
    vDummy.updateMatrix();
    grassInst.setMatrixAt(i, vDummy.matrix);
  }
  grassInst.instanceMatrix.needsUpdate = true;
  cutawayGroup.add(grassInst);

  // Subtle aquarium frame edges
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(CUBE_S + 0.15, CUBE_DEPTH * 0.72 + 6.0, CUBE_S + 0.15)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.48 })
  );
  edges.position.set(waistW.x, -CUBE_DEPTH * 0.36 - 3.0, waistW.z);
  cutawayGroup.add(edges);
  cutawayGroup.visible = false;
  scene.add(cutawayGroup);

  // 7. Resin Architectural Tabletop Plinth (for #03 Basswood & Resin Maquette)
  const resinPlinth = new THREE.Group();
  const tabletop = new THREE.Mesh(
    new THREE.PlaneGeometry(520, 520),
    new THREE.MeshStandardMaterial({ color: 0xe6dfd3, roughness: 0.92 })
  );
  tabletop.rotation.x = -Math.PI / 2;
  tabletop.position.y = -6.8;
  resinPlinth.add(tabletop);

  const resinSlab = new THREE.Mesh(
    new THREE.BoxGeometry(WORLD_W * 0.92, 6.6, WORLD_H * 0.94),
    new THREE.MeshPhysicalMaterial({ color: 0x16707a, transparent: true, opacity: 0.72, roughness: 0.15, clearcoat: 0.8 })
  );
  resinSlab.position.y = -3.4;
  resinPlinth.add(resinSlab);
  const resinEdges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(WORLD_W * 0.92, 6.6, WORLD_H * 0.94)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 })
  );
  resinEdges.position.y = -3.4;
  resinPlinth.add(resinEdges);
  resinPlinth.visible = false;
  scene.add(resinPlinth);

  // 8. Soft Floating Clay Plinth (for #04 Soft Matte Clay Diorama)
  const clayPlinth = new THREE.Group();
  const clayBg = new THREE.Mesh(
    new THREE.PlaneGeometry(520, 520),
    new THREE.MeshLambertMaterial({ color: 0xede6da })
  );
  clayBg.rotation.x = -Math.PI / 2;
  clayBg.position.y = -11;
  clayPlinth.add(clayBg);

  const clayDisc = new THREE.Mesh(
    new THREE.CylinderGeometry(84, 78, 8.5, 48),
    new THREE.MeshStandardMaterial({ color: 0x62aba6, roughness: 0.92 })
  );
  clayDisc.position.y = -4.25;
  clayPlinth.add(clayDisc);
  clayPlinth.visible = false;
  scene.add(clayPlinth);

  // Mode Switcher
  function applyGeometryMode(style) {
    const gm = style.geomMode;
    const pm = style.plinthMode;

    smoothMesh.visible = (gm === "smooth");
    steppedMesh.visible = (gm === "stepped");
    facetedGroup.visible = (gm === "faceted");
    voxelGroup.visible = (gm === "voxel");
    cutawayGroup.visible = (gm === "cutaway");

    // Ocean visibility: hide global plane on crystal faceted, cutaway cube, resin block & clay disc!
    const useGlobalOcean = (gm === "smooth" || gm === "stepped") && pm === "none";
    oceanMesh.visible = useGlobalOcean;

    resinPlinth.visible = (pm === "resin");
    clayPlinth.visible = (pm === "clay");

    // Sync crystal ocean color when in faceted mode
    if (gm === "faceted") {
      crystalSeaMat.color.set(style.palette.midSea);
    }

    // Apply per-style vertical scale cleanly
    const ys = style.elevScale / BASE_ELEV;
    smoothMesh.scale.y = ys;
    steppedMesh.scale.y = ys;
    facetedTerrain.scale.y = ys;
  }

  function updateGeometries(elapsed, activeGeomMode) {
    if (activeGeomMode === "faceted") {
      const p = crystalSeaGeo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        p.setY(i, cBaseY[i] + Math.sin(x * 0.09 + elapsed * 1.1) * 0.45 + Math.cos(z * 0.08 - elapsed * 0.8) * 0.35);
      }
      p.needsUpdate = true;
      crystalSeaGeo.computeVertexNormals();
    }
  }

  return {
    WORLD_W,
    WORLD_H,
    gridToWorld,
    getElevM,
    getDistCells,
    getElevAtXZ,
    worldXZToRC,
    waistCenterWorld: waistW,
    baseElevScale: BASE_ELEV,
    applyGeometryMode,
    updateGeometries
  };
}
