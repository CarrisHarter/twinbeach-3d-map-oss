// Apply the #56 local Twin Beach shoreline correction to the Pulau Sibu DEM.
//
// Input:  scripts/data/pulau-sibu-dem-base.json (original AWS Terrarium z=14 DEM)
//         src/shorelines.json (measured OSM waterline + Sentinel-2 width/credit data)
// Output: src/pulau-sibu-dem.json (corrected elevation, signed coast distance, anchors)
//
// The rest of the island keeps the base elevation values byte-for-byte. Only
// rows/topology in the Twin Beach bay system are reshaped, with feathered north
// and south transition bands so no straight cliff is cut into the coastline.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGeoMapping } from "../src/geo.js";
import { SHORELINES, lonAtLat } from "../src/shorelines.js";
import { KAMPUNG_DUKU_COORDS } from "../src/locations.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const basePath = path.join(__dirname, "data/pulau-sibu-dem-base.json");
const outPath = path.join(root, "src/pulau-sibu-dem.json");

const base = JSON.parse(fs.readFileSync(basePath, "utf8"));
const { cols, rows, bounds } = base.meta;
const geo = createGeoMapping(base.meta);

const CORE_N = 75;   // first exact OSM row (~2.2216 N)
const CORE_S = 112;  // last exact OSM row (~2.2110 N)
const TRANS_N = 68;  // feather start (~2.2233 N)
const TRANS_S = 120; // feather end (~2.2084 N)

const latOf = (r) => bounds.north - (r / (rows - 1)) * (bounds.north - bounds.south);
const lonOf = (c) => bounds.west + (c / (cols - 1)) * (bounds.east - bounds.west);
const smoothstep = (t) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

const ring = SHORELINES.islandCoastline;
function pointInRing(lat, lon) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0], xi = ring[i][1];
    const yj = ring[j][0], xj = ring[j][1];
    if (((yi > lat) !== (yj > lat))
      && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function rowWeight(r) {
  if (r <= TRANS_N || r >= TRANS_S) return 0;
  if (r < CORE_N) return smoothstep((r - TRANS_N) / (CORE_N - TRANS_N));
  if (r > CORE_S) return smoothstep((TRANS_S - r) / (TRANS_S - CORE_S));
  return 1;
}

const baseLand = new Uint8Array(cols * rows);
for (let i = 0; i < cols * rows; i++) baseLand[i] = base.distQ[i] > 0 ? 1 : 0;

// Per-row land intervals in the correction band.
const oldBounds = new Array(rows).fill(null);
const targetBounds = new Array(rows).fill(null);
const targetMask = new Uint8Array(cols * rows);
for (let r = 0; r < rows; r++) {
  let oMin = -1, oMax = -1;
  for (let c = 0; c < cols; c++) {
    if (baseLand[r * cols + c]) {
      if (oMin < 0) oMin = c;
      oMax = c;
    }
  }
  if (oMin >= 0) oldBounds[r] = { min: oMin, max: oMax };

  if (r >= TRANS_N && r <= TRANS_S) {
    const lat = latOf(r);
    let tMin = -1, tMax = -1;
    for (let c = 0; c < cols; c++) {
      if (pointInRing(lat, lonOf(c))) {
        targetMask[r * cols + c] = 1;
        if (tMin < 0) tMin = c;
        tMax = c;
      }
    }
    if (tMin >= 0) targetBounds[r] = { min: tMin, max: tMax };
  }
}

const newLand = new Uint8Array(baseLand);
const weights = new Float32Array(rows * cols);
for (let r = TRANS_N + 1; r < TRANS_S; r++) {
  const w = rowWeight(r);
  const oldB = oldBounds[r];
  const tgtB = targetBounds[r];
  if (!oldB || !tgtB || w <= 0) continue;
  if (w >= 1) {
    // Exact OSM waterline in the core, including the southern pocket inlet
    // and the small northern headland bay where a row has two land intervals.
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      weights[i] = 1;
      newLand[i] = targetMask[i];
    }
    continue;
  }
  const min = Math.round(oldB.min * (1 - w) + tgtB.min * w);
  const max = Math.round(oldB.max * (1 - w) + tgtB.max * w);
  for (let c = 0; c < cols; c++) {
    const i = r * cols + c;
    weights[i] = w;
    newLand[i] = c >= min && c <= max ? 1 : 0;
  }
}

// Exact multi-source 8-neighbour chamfer distance (1 cardinal, sqrt(2)
// diagonal) on the final land mask. An unbounded queue avoids the original
// generator's fixed-queue overflow, which could inflate far-field distances.
function distanceTo(targetVal) {
  const d = new Float32Array(cols * rows).fill(1e9);
  const q = [];
  let head = 0;
  for (let i = 0; i < cols * rows; i++) {
    if (newLand[i] === targetVal) {
      d[i] = 0;
      q.push(i);
    }
  }
  const steps = [
    [-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1],
    [-1, -1, Math.SQRT2], [-1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2], [1, 1, Math.SQRT2]
  ];
  while (head < q.length) {
    const i = q[head++];
    const cr = Math.floor(i / cols);
    const cc = i % cols;
    const cd = d[i];
    for (const [dr, dc, step] of steps) {
      const nr = cr + dr, nc = cc + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const ni = nr * cols + nc;
      if (newLand[ni] !== targetVal && cd + step < d[ni]) {
        d[ni] = cd + step;
        q.push(ni);
      }
    }
  }
  return d;
}
const dToOcean = distanceTo(0);
const dToLand = distanceTo(1);
const signedDist = new Float32Array(cols * rows);
const distQ = new Int16Array(cols * rows);
for (let i = 0; i < cols * rows; i++) {
  signedDist[i] = newLand[i] ? dToOcean[i] : -dToLand[i];
  distQ[i] = Math.round(Math.max(-60, Math.min(60, signedDist[i])) * 10);
}
// Keep the base shoreline distance field byte-for-byte outside the bay band;
// only rows inside the transition band adopt the corrected waterline.
for (let r = 0; r < rows; r++) {
  if (r > TRANS_N && r < TRANS_S) continue;
  for (let c = 0; c < cols; c++) {
    const i = r * cols + c;
    distQ[i] = base.distQ[i];
  }
}

// Coastal elevation taper inside the correction band; rest of island exact.
const elevQ = new Uint16Array(cols * rows);
for (let i = 0; i < cols * rows; i++) elevQ[i] = base.elevQ[i];
const preservedHash = crypto.createHash("sha256");

for (let r = 0; r < rows; r++) {
  for (let c = 0; c < cols; c++) {
    const i = r * cols + c;
    const w = weights[i];
    if (w <= 0) {
      preservedHash.update(Buffer.from([elevQ[i] & 0xff, elevQ[i] >> 8]));
      continue;
    }
    const oldElev = base.elevQ[i] / 10;
    if (!newLand[i]) {
      elevQ[i] = 0;
      continue;
    }
    let sourceElev = oldElev;
    if (!baseLand[i]) {
      // Newly reclaimed land cell: borrow the nearest old-land elevation.
      let sum = 0, cnt = 0;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const nr = r + dr, nc = c + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const ni = nr * cols + nc;
          if (baseLand[ni]) { sum += base.elevQ[ni] / 10; cnt++; }
        }
      }
      sourceElev = cnt ? sum / cnt : 2.0;
    }
    const dCells = Math.max(1, signedDist[i]);
    const capM = 1.1 + 2.2 * Math.pow(dCells - 1, 1.35);
    const tapered = Math.max(0.8, Math.min(sourceElev, capM));
    const blended = oldElev * (1 - w) + tapered * w;
    elevQ[i] = Math.max(8, Math.round(blended * 10));
  }
}

// Update shared anchors through the single dem.meta.bounds conversion.
const waistGrid = geo.latLonToGrid(SHORELINES.waist.reference[0], SHORELINES.waist.reference[1]);
const refLat = SHORELINES.waist.reference[0];
const eastLon = lonAtLat(SHORELINES.beaches.sunrise.waterline, refLat);
const westLon = lonAtLat(SHORELINES.westBayWaterline, refLat);
const eastGrid = geo.latLonToGrid(refLat, eastLon);
const westGrid = geo.latLonToGrid(refLat, westLon);
const dukuGrid = geo.latLonToGrid(KAMPUNG_DUKU_COORDS[0], KAMPUNG_DUKU_COORDS[1]);
const round2 = (v) => Math.round(v * 100) / 100;

const out = {
  meta: {
    ...base.meta,
    source: "AWS Open Data Terrarium DEM (z=14), locally corrected for #56",
    anchors: {
      ...base.meta.anchors,
      waist: {
        r: round2(waistGrid.r),
        c: round2(waistGrid.c),
        cMin: round2(westGrid.c),
        cMax: round2(eastGrid.c)
      },
      sunriseBeach: { r: round2(eastGrid.r), c: round2(eastGrid.c) },
      sunsetBeach: { r: round2(westGrid.r), c: round2(westGrid.c) },
      kampongDuku: { r: round2(dukuGrid.r), c: round2(dukuGrid.c) }
    },
    shorelineCorrection: {
      issue: "#56",
      method: "Local OSM coastline mask (relation 20405409) with coastal elevation taper and recomputed signed water distance",
      baseElevation: "scripts/data/pulau-sibu-dem-base.json",
      baseSha256: crypto.createHash("sha256").update(fs.readFileSync(basePath)).digest("hex"),
      coreRows: [CORE_N, CORE_S],
      transitionRows: [TRANS_N, TRANS_S],
      reference: SHORELINES.waist.reference,
      eastBeachRangeM: SHORELINES.beaches.sunrise.measured.sandWidthRangeM,
      westBeachRangeM: SHORELINES.beaches.sunset.measured.sandWidthRangeM,
      preservedElevSha256: preservedHash.digest("hex"),
      credits: SHORELINES.meta.credits,
      note: SHORELINES.meta.scopeNote
    }
  },
  elevQ: Array.from(elevQ),
  distQ: Array.from(distQ)
};

fs.writeFileSync(outPath, JSON.stringify(out));

// Summary / verification output
console.log(`Wrote ${path.relative(root, outPath)} (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
console.log(`Anchors: waist r=${out.meta.anchors.waist.r} c=${out.meta.anchors.waist.c} (cMin=${out.meta.anchors.waist.cMin}, cMax=${out.meta.anchors.waist.cMax})`);
console.log(`         sunrise r=${out.meta.anchors.sunriseBeach.r} c=${out.meta.anchors.sunriseBeach.c}; sunset r=${out.meta.anchors.sunsetBeach.r} c=${out.meta.anchors.sunsetBeach.c}`);
for (const r of [74, 80, 90, 99, 105, 112, 120]) {
  let oMin = -1, oMax = -1, nMin = -1, nMax = -1;
  for (let c = 0; c < cols; c++) {
    if (baseLand[r * cols + c]) { if (oMin < 0) oMin = c; oMax = c; }
    if (newLand[r * cols + c]) { if (nMin < 0) nMin = c; nMax = c; }
  }
  console.log(`row ${String(r).padStart(3)} lat ${latOf(r).toFixed(4)} old ${oMin}..${oMax} new ${nMin}..${nMax}`);
}
const refRow = Math.round(waistGrid.r);
const widthM = (eastLon - westLon) * 111320 * Math.cos((refLat * Math.PI) / 180);
console.log(`Waist E-W at ${refLat} N: ${widthM.toFixed(1)} m`);
