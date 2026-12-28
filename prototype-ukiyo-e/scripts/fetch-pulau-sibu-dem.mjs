import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, "../src/pulau-sibu-dem.json");

// AWS Open Data Terrarium tiles (z=14) covering Pulau Sibu Besar (~2.18..2.25N, 104.04..104.10E)
const Z = 14;
const X_MIN = 12927, X_MAX = 12929; // 3 tiles wide = 768 px
const Y_MIN = 8089, Y_MAX = 8092;   // 4 tiles tall = 1024 px
const TILE = 256;

const FULL_W = (X_MAX - X_MIN + 1) * TILE;
const FULL_H = (Y_MAX - Y_MIN + 1) * TILE;

function tile2lon(x, z) {
  return (x / Math.pow(2, z)) * 360 - 180;
}
function tile2lat(y, z) {
  const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

async function fetchTile(x, y) {
  const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  return PNG.sync.read(buf);
}

async function main() {
  console.log(`Downloading ${ (X_MAX - X_MIN + 1) * (Y_MAX - Y_MIN + 1) } AWS Terrarium z=${Z} tiles for Pulau Sibu...`);
  const fullElev = new Float32Array(FULL_W * FULL_H);

  for (let ty = Y_MIN; ty <= Y_MAX; ty++) {
    for (let tx = X_MIN; tx <= X_MAX; tx++) {
      const png = await fetchTile(tx, ty);
      const ox = (tx - X_MIN) * TILE;
      const oy = (ty - Y_MIN) * TILE;
      for (let py = 0; py < TILE; py++) {
        for (let px = 0; px < TILE; px++) {
          const si = (py * TILE + px) * 4;
          const r = png.data[si];
          const g = png.data[si + 1];
          const b = png.data[si + 2];
          // Terrarium formula: (R * 256 + G + B / 256) - 32768
          const m = r * 256 + g + b / 256 - 32768;
          fullElev[(oy + py) * FULL_W + (ox + px)] = m;
        }
      }
      process.stdout.write(`  tile ${tx},${ty} ok\n`);
    }
  }

  // Isolate the largest connected landmass component (Pulau Sibu Besar)
  const LAND_THRESH = 0.6;
  const visited = new Int32Array(FULL_W * FULL_H);
  let bestId = 0, bestSize = 0, compId = 0;
  const qx = new Int32Array(FULL_W * FULL_H);
  const qy = new Int32Array(FULL_W * FULL_H);
  const compBounds = new Map();

  for (let y = 0; y < FULL_H; y++) {
    for (let x = 0; x < FULL_W; x++) {
      const idx = y * FULL_W + x;
      if (visited[idx] !== 0 || fullElev[idx] <= LAND_THRESH) continue;
      compId++;
      let head = 0, tail = 0;
      visited[idx] = compId;
      qx[tail] = x; qy[tail] = y; tail++;
      let minX = x, maxX = x, minY = y, maxY = y;
      while (head < tail) {
        const cx = qx[head], cy = qy[head]; head++;
        if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
        const nbs = [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]];
        for (const [nx, ny] of nbs) {
          if (nx < 0 || nx >= FULL_W || ny < 0 || ny >= FULL_H) continue;
          const ni = ny * FULL_W + nx;
          if (visited[ni] === 0 && fullElev[ni] > LAND_THRESH) {
            visited[ni] = compId;
            qx[tail] = nx; qy[tail] = ny; tail++;
          }
        }
      }
      compBounds.set(compId, { size: tail, minX, maxX, minY, maxY });
      if (tail > bestSize) { bestSize = tail; bestId = compId; }
    }
  }

  console.log(`Found ${compId} land components. Largest (Pulau Sibu Besar): id=${bestId}, pixels=${bestSize}`);
  // Log top 5 components so we confirm we grabbed Sibu Besar, not mainland!
  const topComps = [...compBounds.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 5);
  for (const [id, info] of topComps) {
    console.log(`  comp ${id}: px=${info.size}, x=${info.minX}..${info.maxX}, y=${info.minY}..${info.maxY}`);
  }

  // Pick Pulau Sibu Besar explicitly: in case mainland corner appears on the west edge,
  // exclude any component touching x===0 if there's another large island component.
  let targetId = bestId;
  for (const [id, info] of topComps) {
    const touchesEdge = info.minX === 0 || info.maxX === FULL_W - 1 || info.minY === 0 || info.maxY === FULL_H - 1;
    if (!touchesEdge && info.size > 5000) {
      targetId = id;
      break;
    }
  }
  const bb = compBounds.get(targetId);
  console.log(`Selected Pulau Sibu Besar: id=${targetId}, px=${bb.size}, bounds x=${bb.minX}..${bb.maxX}, y=${bb.minY}..${bb.maxY}`);

  // Compute physical scale (approx meters per tile pixel at 2.21N)
  const latNorth = tile2lat(Y_MIN, Z);
  const latSouth = tile2lat(Y_MAX + 1, Z);
  const lonWest = tile2lon(X_MIN, Z);
  const lonEast = tile2lon(X_MAX + 1, Z);
  const mPerPxX = ((lonEast - lonWest) * 111320 * Math.cos((2.215 * Math.PI) / 180)) / FULL_W;
  const mPerPxY = ((latNorth - latSouth) * 110574) / FULL_H;
  console.log(`Island physical size: ~${((bb.maxX - bb.minX) * mPerPxX / 1000).toFixed(2)} km E-W × ${((bb.maxY - bb.minY) * mPerPxY / 1000).toFixed(2)} km N-S`);

  // Crop with ~22% ocean margin around island bounding box
  const iw = bb.maxX - bb.minX;
  const ih = bb.maxY - bb.minY;
  const padX = Math.round(Math.max(iw * 0.45, ih * 0.24));
  const padY = Math.round(ih * 0.16);
  const cX0 = Math.max(0, bb.minX - padX);
  const cX1 = Math.min(FULL_W - 1, bb.maxX + padX);
  const cY0 = Math.max(0, bb.minY - padY);
  const cY1 = Math.min(FULL_H - 1, bb.maxY + padY);
  const cropW = cX1 - cX0;
  const cropH = cY1 - cY0;

  // Resample to clean WebGL grid (cols x rows preserving aspect ratio)
  const ROWS = 200;
  const physW = cropW * mPerPxX;
  const physH = cropH * mPerPxY;
  const COLS = Math.max(120, Math.round(ROWS * (physW / physH)));
  console.log(`Resampling to ${COLS} x ${ROWS} grid (aspect ${(physW / physH).toFixed(2)})`);

  const elev = new Float32Array(COLS * ROWS);
  const isLand = new Uint8Array(COLS * ROWS);

  for (let r = 0; r < ROWS; r++) {
    const sy = cY0 + (r / (ROWS - 1)) * cropH;
    const y0 = Math.floor(sy), y1 = Math.min(FULL_H - 1, y0 + 1);
    const fy = sy - y0;
    for (let c = 0; c < COLS; c++) {
      const sx = cX0 + (c / (COLS - 1)) * cropW;
      const x0 = Math.floor(sx), x1 = Math.min(FULL_W - 1, x0 + 1);
      const fx = sx - x0;

      const sample = (xx, yy) => {
        const i = yy * FULL_W + xx;
        return visited[i] === targetId ? Math.max(0, fullElev[i]) : 0;
      };
      const v00 = sample(x0, y0), v10 = sample(x1, y0);
      const v01 = sample(x0, y1), v11 = sample(x1, y1);
      const val = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
      elev[r * COLS + c] = val;
      isLand[r * COLS + c] = val > 0.35 ? 1 : 0;
    }
  }

  // Gentle 2-pass blur on land elevations to soften 30m DEM stair-stepping while keeping coastal silhouette crisp
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(elev);
    for (let r = 1; r < ROWS - 1; r++) {
      for (let c = 1; c < COLS - 1; c++) {
        const idx = r * COLS + c;
        if (!isLand[idx]) { next[idx] = 0; continue; }
        let sum = elev[idx] * 4, wt = 4;
        for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
          const ni = (r + dr) * COLS + (c + dc);
          if (isLand[ni]) { sum += elev[ni]; wt += 1; }
        }
        next[idx] = sum / wt;
      }
    }
    elev.set(next);
  }

  // Signed coastal distance field via BFS (in grid cells: >0 inland, <0 ocean)
  const computeDist = (targetVal) => {
    const d = new Float32Array(COLS * ROWS).fill(999);
    const qr = new Int32Array(COLS * ROWS);
    const qc = new Int32Array(COLS * ROWS);
    let head = 0, tail = 0;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c;
        if (isLand[i] === targetVal) {
          d[i] = 0;
          qr[tail] = r; qc[tail] = c; tail++;
        }
      }
    }
    while (head < tail) {
      const cr = qr[head], cc = qc[head]; head++;
      const cd = d[cr * COLS + cc];
      for (const [dr, dc, step] of [[-1,0,1],[1,0,1],[0,-1,1],[0,1,1],[-1,-1,1.414],[-1,1,1.414],[1,-1,1.414],[1,1,1.414]]) {
        const nr = cr + dr, nc = cc + dc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
        const ni = nr * COLS + nc;
        if (cd + step < d[ni]) {
          d[ni] = cd + step;
          qr[tail] = nr; qc[tail] = nc; tail++;
        }
      }
    }
    return d;
  };
  const dToOcean = computeDist(0);
  const dToLand = computeDist(1);
  const signedDist = new Float32Array(COLS * ROWS);
  for (let i = 0; i < COLS * ROWS; i++) {
    signedDist[i] = isLand[i] ? dToOcean[i] : -dToLand[i];
  }

  // Automatically locate key geographic anchors on the REAL island silhouette:
  // Scan rows between 28%..68% of the island N-S span for the narrowest continuous land waist
  let landMinR = ROWS, landMaxR = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (isLand[r * COLS + c]) {
        if (r < landMinR) landMinR = r;
        if (r > landMaxR) landMaxR = r;
      }
    }
  }
  const spanR = landMaxR - landMinR;
  let waist = { r: Math.round(landMinR + spanR * 0.48), cMin: 0, cMax: 0, width: 9999 };
  for (let r = Math.round(landMinR + spanR * 0.25); r <= Math.round(landMinR + spanR * 0.65); r++) {
    let cMin = -1, cMax = -1;
    for (let c = 0; c < COLS; c++) {
      if (isLand[r * COLS + c]) {
        if (cMin === -1) cMin = c;
        cMax = c;
      }
    }
    if (cMin !== -1 && cMax - cMin > 8 && (cMax - cMin) < waist.width) {
      waist = { r, cMin, cMax, width: cMax - cMin };
    }
  }
  const waistCenterC = Math.round((waist.cMin + waist.cMax) / 2);

  // Smooth elevation slightly around the 40-acre Twin Beach waist (softens DEM jungle canopy lumpiness)
  for (let pass = 0; pass < 4; pass++) {
    const next = new Float32Array(elev);
    for (let r = Math.max(1, waist.r - 18); r <= Math.min(ROWS - 2, waist.r + 18); r++) {
      for (let c = 1; c < COLS - 1; c++) {
        const i = r * COLS + c;
        if (!isLand[i]) continue;
        const dr = (r - waist.r) / 18;
        const dc = (c - waistCenterC) / (waist.width * 0.65 + 8);
        const w = Math.max(0, 1 - Math.hypot(dr, dc));
        if (w <= 0) continue;
        let avg = 0, cnt = 0;
        for (const [rr, cc] of [[-1,0],[1,0],[0,-1],[0,1],[0,0]]) {
          const ni = (r + rr) * COLS + (c + cc);
          if (isLand[ni]) { avg += elev[ni]; cnt++; }
        }
        next[i] = elev[i] * (1 - w * 0.45) + (avg / cnt) * (w * 0.45);
        // Gently lower waist center slightly for authentic low-lying twin beach saddle
        if (pass === 0) next[i] = Math.max(1.2, next[i] * (1 - w * 0.28));
      }
    }
    elev.set(next);
  }

  // Find highest peak & southern Kampong Duku tip
  let maxElev = 0, peakR = 0, peakC = 0;
  let southR = landMaxR - Math.round(spanR * 0.12);
  let southCMin = -1, southCMax = -1;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const v = elev[r * COLS + c];
      if (v > maxElev) { maxElev = v; peakR = r; peakC = c; }
      if (r === southR && isLand[r * COLS + c]) {
        if (southCMin === -1) southCMin = c;
        southCMax = c;
      }
    }
  }
  const dukuC = southCMin !== -1 ? Math.round((southCMin + southCMax) * 0.5 + (southCMax - southCMin) * 0.2) : waistCenterC;

  // Print ASCII verification map
  console.log(`\nReal Pulau Sibu Besar ASCII silhouette (N=top, S=bottom, W=left, E=right):`);
  console.log(`Peak: ${maxElev.toFixed(1)}m @ (${peakC},${peakR}) | Waist: width=${waist.width} cells @ row ${waist.r} (W=${waist.cMin}..E=${waist.cMax})`);
  const stepR = Math.max(1, Math.floor(ROWS / 38));
  const stepC = Math.max(1, Math.floor(COLS / 56));
  for (let r = 0; r < ROWS; r += stepR) {
    let line = "";
    for (let c = 0; c < COLS; c += stepC) {
      if (Math.abs(r - waist.r) < stepR && Math.abs(c - waist.cMin) < stepC) line += "S";
      else if (Math.abs(r - waist.r) < stepR && Math.abs(c - waist.cMax) < stepC) line += "E";
      else if (Math.abs(r - waist.r) < stepR && Math.abs(c - waistCenterC) < stepC) line += "W";
      else if (Math.abs(r - southR) < stepR && Math.abs(c - dukuC) < stepC) line += "K";
      else if (Math.abs(r - peakR) < stepR && Math.abs(c - peakC) < stepC) line += "^";
      else {
        const v = elev[r * COLS + c];
        if (v <= 0.35) line += signedDist[r * COLS + c] > -6 ? "~" : ".";
        else if (v < 20) line += ":";
        else if (v < 60) line += "+";
        else line += "#";
      }
    }
    console.log(line);
  }
  console.log("Legend: . deep sea  ~ reef  : low land  + hills  # ridge  ^ peak  W waist  E sunrise  S sunset  K Kampong Duku\n");

  // Save compact quantized JSON
  const elevQ = Array.from(elev, v => Math.round(v * 10)); // decimeters
  const distQ = Array.from(signedDist, v => Math.round(Math.max(-60, Math.min(60, v)) * 10)); // tenths of a cell

  const payload = {
    meta: {
      source: "AWS Open Data Terrarium DEM (z=14)",
      island: "Pulau Sibu Besar, Johor, Malaysia",
      cols: COLS,
      rows: ROWS,
      physWidthM: Math.round(physW),
      physHeightM: Math.round(physH),
      maxElevM: Math.round(maxElev * 10) / 10,
      bounds: {
        north: Number((latNorth - (cY0 / FULL_H) * (latNorth - latSouth)).toFixed(5)),
        south: Number((latNorth - (cY1 / FULL_H) * (latNorth - latSouth)).toFixed(5)),
        west: Number((lonWest + (cX0 / FULL_W) * (lonEast - lonWest)).toFixed(5)),
        east: Number((lonWest + (cX1 / FULL_W) * (lonEast - lonWest)).toFixed(5))
      },
      anchors: {
        waist: { r: waist.r, c: waistCenterC, cMin: waist.cMin, cMax: waist.cMax },
        sunriseBeach: { r: waist.r, c: waist.cMax },
        sunsetBeach: { r: waist.r, c: waist.cMin },
        peak: { r: peakR, c: peakC, elevM: Math.round(maxElev * 10) / 10 },
        kampongDuku: { r: southR, c: dukuC }
      }
    },
    elevQ,
    distQ
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload));
  const kb = (fs.statSync(OUT_PATH).size / 1024).toFixed(1);
  console.log(`Saved ${OUT_PATH} (${kb} KB)`);
}

main().catch(err => {
  console.error("Failed:", err);
  process.exit(1);
});
