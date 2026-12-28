import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import {
  SHORELINES,
  LOCAL_COAST_BOUNDS,
  LOCAL_DIST_RANGE_M,
  haversineM,
  polylineArcM,
  nearestOnPolyline,
  lonAtLat,
  pointInRing,
  signedDistanceToIslandCoastM,
  beachSandWidthM,
  twinBeachSandWidthM,
  smoothCoastZoneWeight,
  terrainSandWidthCells,
  buildLocalOceanDistanceField,
  referenceBeachAnchors
} from "../src/shorelines.js";
import { createGeoMapping, DEFAULT_WORLD_HEIGHT } from "../src/geo.js";
import * as THREE from "three";
import { buildGhibliWorld } from "../src/world.js";
import { buildPois } from "../src/pois.js";

const base = JSON.parse(fs.readFileSync("scripts/data/pulau-sibu-dem-base.json", "utf8"));
const dem = JSON.parse(fs.readFileSync("src/pulau-sibu-dem.json", "utf8"));
const { cols, rows, bounds } = dem.meta;
const geo = createGeoMapping(dem.meta, DEFAULT_WORLD_HEIGHT);
const CELL_M = (geo.cellSizeM.x + geo.cellSizeM.y) / 2;
const latOf = (r) => bounds.north - (r / (rows - 1)) * (bounds.north - bounds.south);
const lonOf = (c) => bounds.west + (c / (cols - 1)) * (bounds.east - bounds.west);
const close = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${message || "value"}: expected ${expected} ± ${tolerance}, got ${actual}`);

function ringCrossings(ring, lat) {
  const crossings = [];
  for (let i = 1; i <= ring.length; i++) {
    const a = ring[i - 1];
    const b = ring[i % ring.length];
    if ((a[0] > lat) === (b[0] > lat)) continue;
    crossings.push(a[1] + ((lat - a[0]) * (b[1] - a[1])) / (b[0] - a[0]));
  }
  crossings.sort((u, v) => u - v);
  return crossings;
}

function ringSpanM(ring, lat) {
  const xs = ringCrossings(ring, lat);
  return (xs[xs.length - 1] - xs[0]) * 111320 * Math.cos((lat * Math.PI) / 180);
}

function fieldPixel(field, lat, lon) {
  const px = Math.floor(((lon - field.bounds.west) / (field.bounds.east - field.bounds.west)) * field.width);
  const py = Math.floor(((lat - field.bounds.north) / (field.bounds.south - field.bounds.north)) * field.height);
  return field.data[(py * field.width + px) * 4];
}

const METRES_PER_DEG_LAT = (Math.PI / 180) * 6371000;
const metresPerDegLon = (lat) => METRES_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);

function pointAtArcM(points, targetS) {
  let along = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const segLen = haversineM(a, b);
    if (targetS <= along + segLen || i === points.length - 1) {
      const t = Math.max(0, Math.min(1, (targetS - along) / Math.max(1e-9, segLen)));
      const lat = a[0] + (b[0] - a[0]) * t;
      const lon = a[1] + (b[1] - a[1]) * t;
      const te = (b[1] - a[1]) * metresPerDegLon(lat);
      const tn = (b[0] - a[0]) * METRES_PER_DEG_LAT;
      const len = Math.hypot(te, tn);
      return { lat, lon, te: te / len, tn: tn / len };
    }
    along += segLen;
  }
  return null;
}

// Independent perpendicular distance from a measured waterline station to the
// mapped landward sand edge. This intentionally does not read sandWidthProfile.
function mappedPerpendicularWidthM(beach, arcS) {
  const station = pointAtArcM(beach.waterline, arcS);
  const edge = beach.landwardEdge;
  assert.ok(station && Array.isArray(edge) && edge.length >= 2,
    `${beach.name} must expose mapped landwardEdge points`);
  let best = Infinity;
  for (const [ne, nn] of [[station.tn, -station.te], [-station.tn, station.te]]) {
    for (let i = 1; i < edge.length; i++) {
      const a = edge[i - 1], b = edge[i];
      const ax = (a[1] - station.lon) * metresPerDegLon(station.lat);
      const ay = (a[0] - station.lat) * METRES_PER_DEG_LAT;
      const ex = (b[1] - a[1]) * metresPerDegLon(station.lat);
      const ey = (b[0] - a[0]) * METRES_PER_DEG_LAT;
      const det = ne * (-ey) - nn * (-ex);
      if (Math.abs(det) < 1e-12) continue;
      const distanceM = (ax * (-ey) - ay * (-ex)) / det;
      const u = (ne * ay - nn * ax) / det;
      if (distanceM > 0 && u >= -1e-6 && u <= 1 + 1e-6) {
        best = Math.min(best, distanceM);
      }
    }
  }
  // At the northern endpoint the perpendicular ray runs almost parallel to
  // the edge, so use the nearest mapped-edge point there.
  return Number.isFinite(best)
    ? best
    : nearestOnPolyline(edge, station.lat, station.lon).distanceM;
}

test("shoreline metadata records natural-coast sources, credits and tide uncertainty", () => {
  const meta = SHORELINES.meta;
  assert.equal(meta.version, 1);
  const credits = meta.credits.join("\n");
  assert.match(credits, /OpenStreetMap contributors/);
  assert.match(credits, /ODbL/);
  assert.match(credits, /relation 20405409/);
  assert.match(credits, /way\/177598452/);
  assert.match(credits, /way\/177516265/);
  assert.match(credits, /way\/177516266/);
  assert.match(credits, /way\/177598454/);
  assert.match(credits, /Copernicus Sentinel data 2024/);
  assert.match(credits, /Copernicus Sentinel data 2026/);
  assert.match(credits, /S2B_48NUH_20240628_0_L2A/);
  assert.match(credits, /S2C_48NUH_20260325_0_L2A/);
  assert.match(meta.uncertainty, /tide/i);
  assert.match(meta.uncertainty, /31 m/);
  assert.match(meta.scopeNote, /Natural waterline/);
  assert.match(meta.scopeNote, /No ownership/i);

  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  assert.equal(pkg.scripts["correct:shorelines"], "node scripts/correct-shorelines.mjs");
  assert.equal(pkg.scripts["test:data"], "node --test tests/shorelines.test.mjs tests/locations.test.mjs");
});

test("island outline fixes the waist while keeping the island fixed", () => {
  const ring = SHORELINES.islandCoastline;
  assert.ok(ring.length > 200 && ring.length < 1000);
  for (const [lat, lon] of ring) {
    assert.ok(Number.isFinite(lat) && Number.isFinite(lon));
    assert.ok(lat > 2.18 && lat < 2.25 && lon > 104.03 && lon < 104.11);
  }
  // #56 check latitude 2.21498 N: imagery 243-256 m, OSM 253 m.
  const waistSpan = ringSpanM(ring, 2.21498);
  assert.ok(waistSpan >= 243 && waistSpan <= 257, `waist span ${waistSpan}`);
  // The old coarse model stretched the waist to ~1,324 m; that must be gone.
  assert.ok(waistSpan < 400);
  assert.equal(SHORELINES.beaches.sunrise.side, "east");
  assert.equal(SHORELINES.beaches.sunset.side, "west");
  assert.ok(SHORELINES.beaches.sunrise.waterline[6][1] > SHORELINES.beaches.sunset.waterline[1][1]);
});

test("measured beach arcs and sand-width profiles match the research ranges", () => {
  const sunrise = SHORELINES.beaches.sunrise;
  const sunset = SHORELINES.beaches.sunset;

  const sunriseArc = polylineArcM(sunrise.waterline);
  close(sunriseArc, sunrise.measured.arcM, 2, "sunrise full waterline arc");
  assert.ok(sunriseArc >= 805 && sunriseArc <= 815, `sunrise full arc ${sunriseArc}`);
  // Both quoted lengths use the same OSM waterline. 776.6 m stops at the
  // inner southern-pocket vertex, 34.9 m before the mapped south end.
  const pocketVertex = sunrise.measured.waterlineArcEndpoint;
  assert.deepEqual(pocketVertex, sunrise.waterline[sunrise.waterline.length - 2]);
  const prefixArc = polylineArcM(sunrise.waterline.slice(0, -1));
  close(prefixArc, sunrise.measured.waterlineArcM, 2, "sunrise inner-end arc");
  close(sunriseArc - prefixArc, 34.9, 1, "southern pocket closing segment");
  assert.match(sunrise.measured.waterlineArcNote, /same OSM waterline/);
  assert.match(sunrise.measured.taperNote, /70 m/);
  close(sunrise.measured.naturalEndpointsM[0].lat, sunrise.waterline[0][0], 1e-5, "north endpoint lat");
  close(sunrise.measured.naturalEndpointsM[0].lon, sunrise.waterline[0][1], 1e-5, "north endpoint lon");
  close(
    sunrise.measured.naturalEndpointsM[1].lat,
    sunrise.waterline[sunrise.waterline.length - 1][0],
    1e-5,
    "south endpoint lat"
  );
  close(
    sunrise.measured.naturalEndpointsM[1].lon,
    sunrise.waterline[sunrise.waterline.length - 1][1],
    1e-5,
    "south endpoint lon"
  );
  assert.deepEqual(sunrise.measured.sandWidthRangeM, [26, 42]);
  assert.deepEqual(sunrise.measured.southPocketWidthRangeM, [10, 20]);

  const sunsetArc = polylineArcM(sunset.waterline);
  close(sunsetArc, sunset.measured.arcM, 2, "sunset waterline arc");
  assert.ok(sunsetArc >= 245 && sunsetArc <= 260, `sunset arc ${sunsetArc}`);
  // The 10-26 m range is the retained AGY research estimate, not the mapped
  // sand geometry. Sunset widths come from perpendiculars to the OSM
  // landward edge (way/177598452), including a true taper to zero south.
  assert.deepEqual(sunset.measured.sandWidthRangeM, [10, 26]);
  assert.deepEqual(sunset.measured.mappedLandwardWidthRangeM, [0, 18.2]);
  assert.match(sunset.measured.mappedWidthMethod, /way\/177598452/);
  close(sunset.measured.mappedPierWidthM, 15.2, 0.15, "recorded mapped pier width");

  for (const beach of [sunrise, sunset]) {
    const profile = beach.sandWidthProfile;
    assert.ok(profile.length >= 4);
    for (let i = 1; i < profile.length; i++) {
      assert.ok(profile[i].sM > profile[i - 1].sM, "profile distance must increase");
    }
    close(profile[profile.length - 1].sM, polylineArcM(beach.waterline), 3,
      `${beach.name} profile end`);
  }
  // Sunrise main crescent is 26-42 m wide; only the southern hook pinches to 10-20 m.
  for (const p of sunrise.sandWidthProfile.slice(0, 5)) {
    assert.ok(p.widthM >= 26 && p.widthM <= 42, `sunrise width ${p.widthM}`);
  }
  const southEnd = sunrise.sandWidthProfile[sunrise.sandWidthProfile.length - 1];
  assert.ok(southEnd.widthM >= 10 && southEnd.widthM <= 20, `south pocket width ${southEnd.widthM}`);

  const sunsetWidths = sunset.sandWidthProfile.map((p) => p.widthM);
  close(Math.min(...sunsetWidths), sunset.measured.mappedLandwardWidthRangeM[0], 1e-9,
    "mapped sunset minimum width");
  close(Math.max(...sunsetWidths), sunset.measured.mappedLandwardWidthRangeM[1], 1e-9,
    "mapped sunset maximum width");
  assert.ok(sunsetWidths.some((width) => width < 10),
    "mapped sunset widths should depart from the 10-26 m research envelope");
  for (const p of sunset.sandWidthProfile) {
    assert.ok(p.widthM >= 0 && p.widthM <= 18.2, `mapped sunset width ${p.widthM}`);
    close(p.widthM, mappedPerpendicularWidthM(sunset, p.sM), 0.15,
      `sunset mapped perpendicular width at sM ${p.sM}`);
    close(nearestOnPolyline(sunset.waterline, p.lat, p.lon).distanceM, 0, 0.15,
      `sunset profile sM ${p.sM} waterline anchor`);
  }
  const mappedByS = new Map(sunset.sandWidthProfile.map((p) => [p.sM, p.widthM]));
  const southTip = sunset.sandWidthProfile[sunset.sandWidthProfile.length - 1];
  assert.ok(mappedByS.get(230) > mappedByS.get(245) &&
    mappedByS.get(245) > southTip.widthM && southTip.widthM === 0,
    "mapped sunset width must taper through 7.4 m to zero at the south point");
  close(haversineM([southTip.lat, southTip.lon], sunset.landwardEdge[sunset.landwardEdge.length - 1]),
    0, 0.2, "south sand tip meets mapped landward edge");
  const pierWidthM = beachSandWidthM(sunset, SHORELINES.pier.root[0], SHORELINES.pier.root[1]).widthM;
  close(pierWidthM, 15.2, 0.15, "sunset sand width at the pier");
  const pierAlongM = nearestOnPolyline(sunset.waterline, SHORELINES.pier.root[0], SHORELINES.pier.root[1]).alongM;
  close(mappedPerpendicularWidthM(sunset, pierAlongM), 15.2, 0.25,
    "independent mapped pier width");
});

test("geo mapping and DEM anchors agree with the measured shorelines", () => {
  const e = SHORELINES.beaches.sunrise;
  const refLat = SHORELINES.waist.reference[0];
  const refLon = SHORELINES.waist.reference[1];
  const eastLon = lonAtLat(e.waterline, refLat);
  const westLon = lonAtLat(SHORELINES.westBayWaterline, refLat);
  assert.ok(Number.isFinite(eastLon) && Number.isFinite(westLon));
  assert.ok(eastLon > westLon);

  const waist = geo.latLonToGrid(refLat, refLon);
  const east = geo.latLonToGrid(refLat, eastLon);
  const west = geo.latLonToGrid(refLat, westLon);
  const anchors = dem.meta.anchors;
  close(anchors.waist.r, waist.r, 0.011, "waist row");
  close(anchors.waist.c, waist.c, 0.011, "waist column");
  close(anchors.waist.cMin, west.c, 0.011, "waist west column");
  close(anchors.waist.cMax, east.c, 0.011, "waist east column");
  close(anchors.sunriseBeach.r, east.r, 0.011, "sunrise row");
  close(anchors.sunriseBeach.c, east.c, 0.011, "sunrise column");
  close(anchors.sunsetBeach.r, west.r, 0.011, "sunset row");
  close(anchors.sunsetBeach.c, west.c, 0.011, "sunset column");

  // Peak stays pinned to the base DEM; Kampung Duku moves off the stale
  // southern placeholder (r=157, c=154) to GeoNames 1769621 (2.2047, 104.0755).
  assert.deepEqual(anchors.peak, base.meta.anchors.peak);
  const dukuGrid = geo.latLonToGrid(2.2047, 104.0755);
  close(anchors.kampongDuku.r, dukuGrid.r, 0.011, "kampongDuku row");
  close(anchors.kampongDuku.c, dukuGrid.c, 0.011, "kampongDuku column");
  assert.notDeepEqual(anchors.kampongDuku, base.meta.anchors.kampongDuku);
  assert.notEqual(anchors.waist.r, base.meta.anchors.waist.r);

  const waistWidthM = (anchors.waist.cMax - anchors.waist.cMin) * geo.cellSizeM.x;
  const measuredWidthM = haversineM([refLat, westLon], [refLat, eastLon]);
  close(waistWidthM, measuredWidthM, 1, "waist anchor width");
  assert.ok(measuredWidthM >= 240 && measuredWidthM <= 265, `waist width ${measuredWidthM}`);

  // Conversion round-trips and world edge orientation (row 0 north, col 0 west).
  for (const [lat, lon] of [[2.2147, 104.07458], [2.221, 104.068], [2.209, 104.079]]) {
    const rc = geo.latLonToGrid(lat, lon);
    const back = geo.gridToLatLon(rc.r, rc.c);
    close(back.lat, lat, 1e-9, "lat round-trip");
    close(back.lon, lon, 1e-9, "lon round-trip");
    const rc2 = geo.worldToGrid(...Object.values(geo.gridToWorld(rc.r, rc.c)));
    close(rc2.r, rc.r, 1e-9, "row world round-trip");
    close(rc2.c, rc.c, 1e-9, "col world round-trip");
  }
  const nw = geo.gridToWorld(0, 0);
  const se = geo.gridToWorld(rows - 1, cols - 1);
  close(nw.x, -geo.worldWidth / 2, 1e-9, "north-west west edge");
  close(nw.z, -DEFAULT_WORLD_HEIGHT / 2, 1e-9, "north-west north edge");
  close(se.x, geo.worldWidth / 2, 1e-9, "south-east east edge");
  close(se.z, DEFAULT_WORLD_HEIGHT / 2, 1e-9, "south-east south edge");
  const ll = geo.latLonToWorld(bounds.north, bounds.west);
  close(ll.x, nw.x, 1e-9, "latLonToWorld west");
  close(ll.z, nw.z, 1e-9, "latLonToWorld north");

  const refs = referenceBeachAnchors();
  assert.equal(refs.lat, refLat);
  assert.equal(refs.lon, refLon);
  close(refs.sunrise[1], eastLon, 1e-12, "reference sunrise lon");
  close(refs.sunset[1], westLon, 1e-12, "reference sunset lon");
});

test("DEM correction preserves the rest of the island and matches the OSM mask", () => {
  const baseBytes = fs.readFileSync("scripts/data/pulau-sibu-dem-base.json");
  const correction = dem.meta.shorelineCorrection;
  assert.equal(correction.issue, "#56");
  assert.equal(
    crypto.createHash("sha256").update(baseBytes).digest("hex"),
    correction.baseSha256
  );
  assert.equal(dem.elevQ.length, cols * rows);
  assert.equal(dem.distQ.length, cols * rows);
  assert.deepEqual(dem.meta.bounds, base.meta.bounds);
  assert.equal(dem.meta.cols, base.meta.cols);
  assert.equal(dem.meta.rows, base.meta.rows);

  const [transitionNorth, transitionSouth] = correction.transitionRows;
  const [coreNorth, coreSouth] = correction.coreRows;
  const preserved = crypto.createHash("sha256");
  let outsideElevChanged = 0;
  let outsideMaskChanged = 0;
  let outsideDistChanged = 0;
  for (let r = 0; r < rows; r++) {
    const inBand = r > transitionNorth && r < transitionSouth;
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (!inBand) {
        if (dem.elevQ[i] !== base.elevQ[i]) outsideElevChanged++;
        if (dem.distQ[i] !== base.distQ[i]) outsideDistChanged++;
        if ((dem.distQ[i] > 0) !== (base.distQ[i] > 0)) outsideMaskChanged++;
        preserved.update(Buffer.from([dem.elevQ[i] & 0xff, dem.elevQ[i] >> 8]));
      }
    }
  }
  assert.equal(outsideElevChanged, 0, "elevation outside bay band must stay base");
  assert.equal(outsideMaskChanged, 0, "land mask outside bay band must stay base");
  assert.equal(outsideDistChanged, 0, "distance field outside bay band must stay base");
  assert.equal(preserved.digest("hex"), correction.preservedElevSha256);

  let changedElev = 0;
  for (let i = 0; i < dem.elevQ.length; i++) {
    if (dem.elevQ[i] !== base.elevQ[i]) changedElev++;
    if (dem.distQ[i] !== base.distQ[i]) {
      const r = Math.floor(i / cols);
      assert.ok(r > transitionNorth && r < transitionSouth, `distance changed outside band at row ${r}`);
    }
  }
  assert.ok(changedElev > 1000, "bay rows should actually be reshaped");
  const peak = dem.meta.anchors.peak;
  assert.equal(dem.elevQ[peak.r * cols + peak.c], 1480);
  assert.equal(dem.elevQ[peak.r * cols + peak.c], base.elevQ[peak.r * cols + peak.c]);

  let coreMismatch = 0;
  for (let r = coreNorth; r <= coreSouth; r++) {
    const lat = latOf(r);
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const expectedLand = pointInRing(lat, lonOf(c));
      if (expectedLand !== (dem.distQ[i] > 0)) coreMismatch++;
    }
  }
  assert.equal(coreMismatch, 0, "core rows must match the measured OSM waterline");

  for (let r = transitionNorth + 1; r < transitionSouth; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (dem.distQ[i] > 0) {
        assert.ok(dem.elevQ[i] >= 8, `land height at ${r},${c}`);
        assert.ok(dem.distQ[i] >= 10, `land distance at ${r},${c}`);
      } else {
        assert.equal(dem.elevQ[i], 0, `water height at ${r},${c}`);
        assert.ok(dem.distQ[i] <= -10, `water distance at ${r},${c}`);
      }
    }
  }

  // Row 98 (~2.21499 N) is the #56 waist check row: about 253 m across.
  const waistRow = 98;
  close(latOf(waistRow), 2.21498, 0.00002, "waist check row latitude");
  let minC = -1, maxC = -1, landCells = 0;
  for (let c = 0; c < cols; c++) {
    if (dem.distQ[waistRow * cols + c] > 0) {
      if (minC < 0) minC = c;
      maxC = c;
      landCells++;
    }
  }
  assert.equal(landCells, maxC - minC + 1, "waist row must be one contiguous land strip");
  const modelWaistWidthM = landCells * CELL_M;
  assert.ok(modelWaistWidthM >= 243 && modelWaistWidthM <= 257,
    `DEM waist width ${modelWaistWidthM}`);
});

test("shoreline geometry helpers and sand profiles behave deterministically", () => {
  assert.ok(haversineM([2.2147, 104.07458], [2.2147, 104.07458]) < 1e-6);
  close(haversineM([0, 0], [1, 0]), 111194.93, 2, "one degree latitude");
  close(
    haversineM([2.2147, 104.07458], [2.2157, 104.07458]),
    haversineM([2.2157, 104.07458], [2.2147, 104.07458]),
    1e-6,
    "haversine symmetry"
  );

  const line = [[0, 0], [0, 0.001]];
  const onMid = nearestOnPolyline(line, 0, 0.0005);
  close(onMid.distanceM, 0, 0.01, "midpoint distance");
  close(onMid.alongM, 55.6, 0.2, "midpoint along distance");
  close(onMid.totalM, 111.2, 0.2, "polyline length");
  assert.equal(onMid.segment, 0);
  assert.equal(onMid.beyondSide, 0);
  const before = nearestOnPolyline(line, 0, -0.0002);
  close(before.beyondM, 22.2, 0.2, "beyond start distance");
  close(before.distanceM, before.beyondM, 0.01, "beyond start point distance");
  assert.equal(before.beyondSide, -1);
  const after = nearestOnPolyline(line, 0, 0.0012);
  assert.equal(after.beyondSide, 1);
  const off = nearestOnPolyline(line, 0.0001, 0.0005);
  close(off.distanceM, 11.1, 0.1, "perpendicular distance");

  const diagonal = [[0, 0], [2, 1]];
  close(lonAtLat(diagonal, 1), 0.5, 1e-12, "interpolated longitude");
  assert.equal(lonAtLat(diagonal, 3), null);
  assert.equal(lonAtLat([[0, 0], [0, 1]], 0), 0);

  const square = [[0, 0], [0, 1], [1, 1], [1, 0]];
  assert.equal(pointInRing(0.5, 0.5, square), true);
  assert.equal(pointInRing(1.5, 0.5, square), false);
  assert.equal(pointInRing(0.5, 1.5, square), false);

  // Measured waterline distance is positive inland around the Twin Beach waist.
  assert.ok(signedDistanceToIslandCoastM(2.2147, 104.0746) > 20);
  assert.ok(signedDistanceToIslandCoastM(SHORELINES.pier.tip[0], SHORELINES.pier.tip[1]) < -200);
  assert.ok(Math.abs(signedDistanceToIslandCoastM(SHORELINES.pier.root[0], SHORELINES.pier.root[1])) < 2);

  const synthetic = {
    waterline: [[0, 0], [0, 0.001]],
    sandWidthProfile: [{ sM: 0, widthM: 20 }, { sM: 111.19, widthM: 40 }]
  };
  close(beachSandWidthM(synthetic, 0, 0.0005).widthM, 30, 0.2, "interpolated sand width");
  const taperBefore = beachSandWidthM(synthetic, 0, -0.0002).widthM;
  close(taperBefore, 20 * (1 - 22.24 / 70), 0.5, "start taper");
  const taperAfter = beachSandWidthM(synthetic, 0, 0.0012).widthM;
  close(taperAfter, 40 * (1 - 22.24 / 70), 0.5, "end taper");
  assert.equal(beachSandWidthM(synthetic, 0, -0.001).widthM, 0);

  for (const index of [0, 3]) {
    const p = SHORELINES.beaches.sunrise.sandWidthProfile[index];
    const found = twinBeachSandWidthM(p.lat, p.lon);
    assert.equal(found.beach, "sunrise");
    close(found.widthM, p.widthM, 0.5, `sunrise profile ${index}`);
  }
  const sunsetPoint = SHORELINES.beaches.sunset.sandWidthProfile[1];
  const sunsetFound = twinBeachSandWidthM(sunsetPoint.lat, sunsetPoint.lon);
  assert.equal(sunsetFound.beach, "sunset");
  close(sunsetFound.widthM, sunsetPoint.widthM, 0.5, "sunset profile width");

  const hatchery = SHORELINES.hero.hatchery;
  assert.deepEqual(twinBeachSandWidthM(hatchery[0], hatchery[1]), {
    widthM: 0, beach: "rock-or-forest"
  });
  assert.equal(twinBeachSandWidthM(2.22, 104.066), null);
});

test("smooth coast weight, sand width blend and local ocean field follow the box", () => {
  assert.equal(smoothCoastZoneWeight(2.2230, 104.0745), 0);
  assert.equal(smoothCoastZoneWeight(2.2222, 104.0745), 0);
  assert.equal(smoothCoastZoneWeight(2.1900, 104.0745), 0);
  assert.equal(smoothCoastZoneWeight(2.2147, 104.0615), 0);
  assert.equal(smoothCoastZoneWeight(2.2147, 104.0820), 0);
  assert.equal(smoothCoastZoneWeight(2.2147, 104.0745), 1);
  const fading = smoothCoastZoneWeight(2.2205, 104.0745);
  assert.ok(fading > 0 && fading < 1, `north fade weight ${fading}`);
  for (let lat = LOCAL_COAST_BOUNDS.south - 0.002; lat <= LOCAL_COAST_BOUNDS.north + 0.002; lat += 0.001) {
    for (let lon = LOCAL_COAST_BOUNDS.west - 0.002; lon <= LOCAL_COAST_BOUNDS.east + 0.002; lon += 0.002) {
      const w = smoothCoastZoneWeight(lat, lon);
      assert.ok(w >= 0 && w <= 1, `weight out of range at ${lat},${lon}: ${w}`);
    }
  }

  const defaultWidth = 3.5;
  assert.equal(terrainSandWidthCells(2.22, 104.066, CELL_M, defaultWidth), defaultWidth);
  const sunrisePoint = SHORELINES.beaches.sunrise.sandWidthProfile[0];
  const expectedCells = twinBeachSandWidthM(sunrisePoint.lat, sunrisePoint.lon).widthM / CELL_M;
  close(
    terrainSandWidthCells(sunrisePoint.lat, sunrisePoint.lon, CELL_M, defaultWidth),
    expectedCells,
    1e-6,
    "measured sand width cells at full weight"
  );

  const field = buildLocalOceanDistanceField({ stepM: 8 });
  const b = LOCAL_COAST_BOUNDS;
  const midLat = (b.north + b.south) / 2;
  const widthM = (b.east - b.west) * (Math.PI / 180) * 6371000 * Math.cos((midLat * Math.PI) / 180);
  const heightM = (b.north - b.south) * (Math.PI / 180) * 6371000;
  assert.equal(field.width, Math.ceil(widthM / 8));
  assert.equal(field.height, Math.ceil(heightM / 8));
  assert.equal(field.data.length, field.width * field.height * 4);
  assert.equal(field.rangeM, LOCAL_DIST_RANGE_M);
  assert.deepEqual(field.bounds, LOCAL_COAST_BOUNDS);
  for (let i = 0; i < field.data.length; i += 4) {
    assert.equal(field.data[i + 2], 255);
    assert.equal(field.data[i + 3], 255);
  }

  // Land stores zero; offshore stores metres/range, north at row 0.
  assert.equal(fieldPixel(field, 2.2147, 104.0746), 0);
  assert.equal(fieldPixel(field, 2.2092, 104.0617), 255);
  const westBay = fieldPixel(field, 2.2147, 104.0725);
  assert.ok(westBay > 0 && westBay < 255);
  for (const [lat, lon] of [[2.2147, 104.0725], [2.2147, 104.081], [2.220, 104.075]]) {
    const storedM = (fieldPixel(field, lat, lon) / 255) * LOCAL_DIST_RANGE_M;
    const nearestM = nearestOnPolyline(SHORELINES.islandCoastline, lat, lon).distanceM;
    close(storedM, nearestM, 8 * 1.2 + 8, `ocean distance at ${lat},${lon}`);
  }
});

test("map credits and README surface the shoreline data attribution", () => {
  const html = fs.readFileSync("index.html", "utf8");
  assert.match(html, /OpenStreetMap contributors/);
  assert.match(html, /ODbL/);
  assert.match(html, /Copernicus Sentinel-2/);
  assert.match(html, /2024 and 2026/);
  assert.match(html, /no ownership or resort cutoff inferred/i);
  assert.doesNotMatch(html, /ready for future/);
  const readme = fs.readFileSync("../README.md", "utf8");
  assert.match(readme, /OpenStreetMap/);
  assert.match(readme, /ODbL/);
  assert.match(readme, /Copernicus Sentinel data 2024 and 2026/);
});

test("hero kayaks float in open water clear of the west pier", () => {
  const pier = [SHORELINES.pier.root, SHORELINES.pier.tip];
  close(polylineArcM(pier), SHORELINES.pier.measured.lengthM, 1, "west pier length");
  const yellow = SHORELINES.hero.kayaks[1];
  const toPier = nearestOnPolyline(pier, yellow[0], yellow[1]);
  assert.ok(
    toPier.distanceM >= 30,
    `yellow kayak must clear the west pier deck (${toPier.distanceM.toFixed(1)} m from centerline)`
  );
  for (const [lat, lon] of SHORELINES.hero.kayaks) {
    assert.ok(
      signedDistanceToIslandCoastM(lat, lon) < -20,
      "kayaks must sit in open water"
    );
  }
  const [a, b, c] = SHORELINES.hero.kayaks;
  assert.ok(haversineM(a, b) > 80);
  assert.ok(haversineM(a, c) > 80);
  assert.ok(haversineM(b, c) > 80);
});

// ---------------------------------------------------------------------------
// #56 rendered-geometry regressions.
// These build the real Three.js world and sample its final indexed terrain
// triangles, so they check what the browser actually renders rather than a
// parallel copy of the height formulas.
// ---------------------------------------------------------------------------

const WAIST_LAT = 2.21498;

let builtWorld = null;

function buildTerrainSampler(scene) {
  let terrainMesh = null;
  scene.traverse((obj) => {
    if (terrainMesh || !obj.isMesh) return;
    const g = obj.geometry;
    if (!g || !g.index || !g.attributes?.position) return;
    if (!g.attributes.aCoastDist || !g.attributes.aBeachWidth) return;
    if (g.attributes.position.count < cols * rows) return;
    if (g.index.count < (cols - 1) * (rows - 1) * 6) return;
    terrainMesh = obj;
  });
  assert.ok(terrainMesh, "buildGhibliWorld must add the indexed DEM terrain mesh");
  const geometry = terrainMesh.geometry;
  const pos = geometry.attributes.position.array;
  const idx = geometry.index.array;
  const coastDist = geometry.attributes.aCoastDist?.array;
  const beachWidth = geometry.attributes.aBeachWidth?.array;
  assert.ok(coastDist && beachWidth,
    "terrain geometry must keep the shader's coast-distance and beach-width attributes");

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < cols * rows; i++) {
    const x = pos[i * 3], z = pos[i * 3 + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const bucketNX = cols - 1;
  const bucketNZ = rows - 1;
  const cellX = (maxX - minX) / bucketNX;
  const cellZ = (maxZ - minZ) / bucketNZ;
  const buckets = Array.from({ length: bucketNX * bucketNZ }, () => []);
  for (let t = 0; t < idx.length / 3; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const xs = [pos[a * 3], pos[b * 3], pos[c * 3]];
    const zs = [pos[a * 3 + 2], pos[b * 3 + 2], pos[c * 3 + 2]];
    const ix0 = Math.max(0, Math.min(bucketNX - 1, Math.floor((Math.min(...xs) - minX) / cellX)));
    const ix1 = Math.max(0, Math.min(bucketNX - 1, Math.floor((Math.max(...xs) - minX) / cellX)));
    const iz0 = Math.max(0, Math.min(bucketNZ - 1, Math.floor((Math.min(...zs) - minZ) / cellZ)));
    const iz1 = Math.max(0, Math.min(bucketNZ - 1, Math.floor((Math.max(...zs) - minZ) / cellZ)));
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) buckets[iz * bucketNX + ix].push(t);
    }
  }

  const sample = (x, z) => {
    const fx = (x - minX) / cellX;
    const fz = (z - minZ) / cellZ;
    if (!(fx >= 0 && fx <= bucketNX && fz >= 0 && fz <= bucketNZ)) return null;
    const ix = Math.max(0, Math.min(bucketNX - 1, Math.floor(fx)));
    const iz = Math.max(0, Math.min(bucketNZ - 1, Math.floor(fz)));
    for (const t of buckets[iz * bucketNX + ix]) {
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      const ax = pos[a * 3], az = pos[a * 3 + 2];
      const bx = pos[b * 3], bz = pos[b * 3 + 2];
      const cx = pos[c * 3], cz = pos[c * 3 + 2];
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-15) continue;
      const w0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den;
      const w1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-7 || w1 < -1e-7 || w2 < -1e-7) continue;
      return {
        y: pos[a * 3 + 1] * w0 + pos[b * 3 + 1] * w1 + pos[c * 3 + 1] * w2,
        coastDist: coastDist[a] * w0 + coastDist[b] * w1 + coastDist[c] * w2,
        beachWidth: beachWidth[a] * w0 + beachWidth[b] * w1 + beachWidth[c] * w2
      };
    }
    return null;
  };
  return { mesh: terrainMesh, geometry, sample };
}

function getBuiltWorld() {
  if (builtWorld) return builtWorld;
  const scene = new THREE.Scene();
  const world = buildGhibliWorld(scene, dem);
  scene.updateMatrixWorld(true);
  builtWorld = { scene, world, terrain: buildTerrainSampler(scene) };
  return builtWorld;
}

test("northwest lighting is continuous at the shared terrain vertices", () => {
  const { position, normal } = getBuiltWorld().terrain.geometry.attributes;
  const key = i => [position.getX(i), position.getZ(i)].join(",");
  const fine = new Map();
  for (let i = cols * rows; i < position.count; i++) fine.set(key(i), i);
  const shared = [];
  for (let i = 0; i < cols * rows; i++) {
    const other = fine.get(key(i));
    if (other === undefined) continue;
    const n = new THREE.Vector3().fromBufferAttribute(normal, i);
    if (!n.lengthSq()) continue; // Unused coarse vertices inside the patch.
    shared.push(i);
    const adjacent = new THREE.Vector3().fromBufferAttribute(normal, other);
    assert.ok(n.angleTo(adjacent) < 1e-5, "normal mismatch at " + key(i));
  }
  assert.ok(shared.includes(82 * cols + 76), "dry west rim must be checked");
});

test("northwest mesh follows the southern shore on both sides of the waterline", () => {
  const { world, terrain } = getBuiltWorld();
  // Cross the mapped southern edge independently of any lodging pins.
  for (const lon of [104.0624, 104.06255, 104.06265, 104.0627]) {
    for (let j = 0; j <= 30; j++) {
      const lat = 2.21775 + j * 0.00001;
      const { x, z } = world.latLonToWorld(lat, lon);
      const hit = terrain.sample(x, z);
      assert.ok(hit, `missing terrain at ${lat},${lon}`);
      close(world.getYAtXZ(x, z), hit.y, 0.00001, "mesh height");
      const distance = signedDistanceToIslandCoastM(lat, lon);
      if (Math.abs(distance) > 1) assert.equal(hit.y > 0, distance > 0);
    }
  }
});

function unitsPerMetre(world) {
  return world.WORLD_H / dem.meta.physHeightM;
}

function seawardNormalAt(lat, lon, te, tn) {
  let best = null;
  for (const [ne, nn] of [[tn, -te], [-tn, te]]) {
    const lat2 = lat + (nn * 2) / METRES_PER_DEG_LAT;
    const lon2 = lon + (ne * 2) / metresPerDegLon(lat);
    const sd = signedDistanceToIslandCoastM(lat2, lon2);
    if (!best || sd < best.sd) best = { ne, nn, sd };
  }
  let nx = best.ne, nz = -best.nn;
  const len = Math.hypot(nx, nz);
  return { nx: nx / len, nz: nz / len };
}

function bisectBoundary(pred, lo, hi) {
  let plo = pred(lo);
  if (plo === pred(hi)) return NaN;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const pm = pred(mid);
    if (pm === plo) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// Finds the boundary closest to the measured line at s=0 (positive = seaward).
function boundaryFromZero(pred, maxM = 150) {
  if (pred(0)) {
    let prev = 0;
    for (let s = 0.5; s <= maxM; s += 0.5) {
      if (!pred(s)) return bisectBoundary(pred, prev, s);
      prev = s;
    }
  } else {
    let prev = 0;
    for (let s = 0.5; s <= maxM; s += 0.5) {
      if (pred(-s)) return bisectBoundary(pred, -s, -prev);
      prev = s;
    }
  }
  return NaN;
}

const meanAbs = (values) =>
  values.reduce((sum, value) => sum + Math.abs(value), 0) / values.length;

const formatNumber = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value.toFixed(4) : String(value);

test("rendered terrain spans 243-257 m of dry land at 2.21498 N", () => {
  const { world, terrain } = getBuiltWorld();
  const WPM = unitsPerMetre(world);
  const z = geo.latLonToWorld(WAIST_LAT, 104.0745).z;
  const westLon = lonAtLat(SHORELINES.westBayWaterline, WAIST_LAT);
  const eastLon = lonAtLat(SHORELINES.beaches.sunrise.waterline, WAIST_LAT);
  const westX = geo.latLonToWorld(WAIST_LAT, westLon).x;
  const eastX = geo.latLonToWorld(WAIST_LAT, eastLon).x;
  const startX = westX - 100 * WPM;
  const endX = eastX + 100 * WPM;
  const yAt = (x) => {
    const m = terrain.sample(x, z);
    assert.ok(m, "waist sample must lie inside the terrain mesh");
    return m.y;
  };
  const crossings = [];
  let prevX = startX;
  let prevDry = yAt(startX) > 0;
  for (let x = startX + 0.5 * WPM; x <= endX; x += 0.5 * WPM) {
    const dry = yAt(x) > 0;
    if (dry !== prevDry) {
      crossings.push(bisectBoundary((u) => yAt(u) > 0, prevX, x));
    }
    prevDry = dry;
    prevX = x;
  }
  assert.equal(crossings.length, 2,
    `expected one contiguous dry waist crossing at ${WAIST_LAT} N, got ${crossings.length} shore intersections`);
  const renderedWidthM = (crossings[1] - crossings[0]) / WPM;
  assert.ok(renderedWidthM >= 243 && renderedWidthM <= 257,
    `rendered dry waist crossing ${renderedWidthM.toFixed(1)} m is outside 243-257 m`);
  assert.ok(yAt((crossings[0] + crossings[1]) / 2) > 0, "waist interior must stay above sea level");
  for (const x of crossings) {
    const crossing = terrain.sample(x, z);
    assert.ok(crossing.coastDist >= -0.35,
      `waterline crossing must not be discarded by the terrain shader (coastDist ${crossing.coastDist.toFixed(3)})`);
  }
});

test("rendered terrain aligns along both beaches and shows their mapped sand", () => {
  const { world, terrain } = getBuiltWorld();
  const WPM = unitsPerMetre(world);
  const offsets = [];
  const sunriseSandErrors = [];
  const sunsetMappedErrors = [];
  for (const beachKey of ["sunrise", "sunset"]) {
    const beach = SHORELINES.beaches[beachKey];
    const arc = polylineArcM(beach.waterline);
    let stationCount = 0;
    for (let s = 5; s < arc - 5; s += 20) {
      const st = pointAtArcM(beach.waterline, s);
      const n = seawardNormalAt(st.lat, st.lon, st.te, st.tn);
      const origin = geo.latLonToWorld(st.lat, st.lon);
      const at = (offsetM) => terrain.sample(
        origin.x + n.nx * offsetM * WPM,
        origin.z + n.nz * offsetM * WPM
      );
      assert.ok(at(0), `${beach.name} station ${s.toFixed(0)} m must lie inside the terrain mesh`);
      const visible = (offsetM) => {
        const m = at(offsetM);
        return Boolean(m) && m.y > 0 && m.coastDist >= -0.35;
      };
      const sVisible = boundaryFromZero(visible);
      assert.ok(Number.isFinite(sVisible),
        `${beach.name} station ${s.toFixed(0)} m: rendered terrain waterline not found`);
      const sSand = boundaryFromZero((offsetM) => {
        const m = at(offsetM);
        return Boolean(m) && m.coastDist - m.beachWidth >= 0;
      });
      assert.ok(Number.isFinite(sSand),
        `${beach.name} station ${s.toFixed(0)} m: rendered sand/inland boundary not found`);
      const measured = twinBeachSandWidthM(st.lat, st.lon);
      assert.ok(measured && measured.widthM > 0,
        `${beach.name} station ${s.toFixed(0)} m: no measured sand width`);
      assert.equal(measured.beach, beachKey,
        `${beach.name} station ${s.toFixed(0)} m matched the wrong beach profile`);
      const visibleSandM = sVisible - sSand;
      assert.ok(visibleSandM > 0,
        `${beach.name} station ${s.toFixed(0)} m: rendered sand is submerged (${visibleSandM.toFixed(1)} m visible)`);
      offsets.push(sVisible);
      if (beachKey === "sunset") {
        const mappedWidthM = mappedPerpendicularWidthM(beach, s);
        sunsetMappedErrors.push(visibleSandM - mappedWidthM);
      } else {
        sunriseSandErrors.push(visibleSandM - measured.widthM);
      }
      stationCount++;
    }
    assert.ok(stationCount >= 10, `${beach.name} should have at least 10 station checks`);
  }
  assert.ok(Math.max(...offsets.map(Math.abs)) <= 2.5,
    `rendered shoreline offset reaches ${Math.max(...offsets.map(Math.abs)).toFixed(1)} m from the measured line`);
  assert.ok(meanAbs(offsets) <= 1,
    `mean rendered shoreline offset is ${meanAbs(offsets).toFixed(1)} m`);
  assert.ok(Math.max(...sunriseSandErrors.map(Math.abs)) <= 4.5,
    `rendered Sunrise sand differs from the measured width by up to ` +
    `${Math.max(...sunriseSandErrors.map(Math.abs)).toFixed(1)} m`);
  assert.ok(meanAbs(sunriseSandErrors) <= 1,
    `mean Sunrise visible-sand difference is ${meanAbs(sunriseSandErrors).toFixed(1)} m`);
  assert.ok(Math.max(...sunsetMappedErrors.map(Math.abs)) <= 3,
    `rendered Sunset sand differs from the mapped landward edge by up to ` +
    `${Math.max(...sunsetMappedErrors.map(Math.abs)).toFixed(1)} m`);
  assert.ok(meanAbs(sunsetMappedErrors) <= 1,
    `mean Sunset visible-sand difference from the mapped edge is ${meanAbs(sunsetMappedErrors).toFixed(1)} m`);
});

test("getYAtXZ samples the final terrain triangles", () => {
  const { world, terrain } = getBuiltWorld();
  const points = [];
  const b = LOCAL_COAST_BOUNDS;
  for (let lat = b.south + 0.0015; lat <= b.north - 0.0015 + 1e-9; lat += 0.0005) {
    for (let lon = b.west + 0.001; lon <= b.east - 0.001 + 1e-9; lon += 0.0006) {
      points.push(geo.latLonToWorld(lat, lon));
    }
  }
  for (const key of ["crossWaist", "resortSpur"]) {
    for (const [lat, lon] of SHORELINES.paths[key].points) {
      points.push(geo.latLonToWorld(lat, lon));
    }
  }
  assert.ok(Array.isArray(SHORELINES.eastLanding?.root) && Array.isArray(SHORELINES.eastLanding?.tip),
    "SHORELINES must provide the mapped eastLanding root and tip");
  for (const [lat, lon] of [
    SHORELINES.pier.root, SHORELINES.pier.tip,
    SHORELINES.eastLanding.root, SHORELINES.eastLanding.tip
  ]) points.push(geo.latLonToWorld(lat, lon));

  let checked = 0;
  let worst = 0;
  let worstPoint = null;
  for (const p of points) {
    const m = terrain.sample(p.x, p.z);
    if (!m || m.y <= 0.03) continue; // stay clear of any low ground clamp
    checked++;
    const getY = world.getYAtXZ(p.x, p.z);
    const deviation = Math.abs(getY - m.y);
    if (!Number.isFinite(deviation)) {
      worst = Infinity;
      worstPoint = { x: p.x, z: p.z, meshY: m.y, getY };
    } else if (!worstPoint || deviation > worst) {
      worst = deviation;
      worstPoint = { x: p.x, z: p.z, meshY: m.y, getY };
    }
  }
  assert.ok(checked >= 100, `only ${checked} dry terrain points sampled`);
  assert.ok(worstPoint, "expected at least one dry terrain sample for getYAtXZ");
  assert.ok(worst <= 0.01,
    `getYAtXZ differs from the final triangles by ${formatNumber(worst)} world units at ` +
    `(${worstPoint.x.toFixed(2)}, ${worstPoint.z.toFixed(2)}): ` +
    `triangle ${formatNumber(worstPoint.meshY)}, getYAtXZ ${formatNumber(worstPoint.getY)}`);
});

test("active buildPois beach pins sit on rendered dry sand", () => {
  const { world, terrain } = getBuiltWorld();
  const pois = buildPois(world, dem);
  for (const [id, beachKey] of [["sunrise-beach", "sunrise"], ["sunset-beach", "sunset"]]) {
    const poi = pois.find((p) => p.id === id);
    assert.ok(poi, `buildPois must include ${id}`);
    const ground = terrain.sample(poi.pos.x, poi.pos.z);
    assert.ok(ground, `${id} must lie inside the terrain mesh`);
    assert.ok(ground.y > 0,
      `${id} pin ground must be above sea level (got y ${ground.y.toFixed(4)})`);
    assert.ok(ground.coastDist >= -0.35,
      `${id} pin ground is discarded by the terrain shader (coastDist ${ground.coastDist.toFixed(3)})`);
    assert.ok(ground.coastDist >= 0,
      `${id} pin must sit inland of the rendered waterline (coastDist ${ground.coastDist.toFixed(3)})`);
    assert.ok(ground.coastDist <= ground.beachWidth,
      `${id} pin must sit on rendered sand, not vegetation ` +
      `(coastDist ${ground.coastDist.toFixed(3)} vs beachWidth ${ground.beachWidth.toFixed(3)})`);
    const grid = geo.worldToGrid(poi.pos.x, poi.pos.z);
    const ll = geo.gridToLatLon(grid.r, grid.c);
    const measured = twinBeachSandWidthM(ll.lat, ll.lon);
    assert.ok(measured, `${id} lies outside the Twin Beach sand corridor`);
    assert.equal(measured.beach, beachKey, `${id} matches the wrong measured sand profile`);
    const offsetM = signedDistanceToIslandCoastM(ll.lat, ll.lon);
    assert.ok(offsetM > 0 && offsetM <= measured.widthM,
      `${id} measured offset ${offsetM.toFixed(1)} m must lie within its ` +
      `${measured.widthM.toFixed(1)} m sand band`);
  }
});

test("pier and east landing approaches are grounded on visible dry terrain", () => {
  const { world, terrain } = getBuiltWorld();
  const WPM = unitsPerMetre(world);
  assert.ok(Array.isArray(SHORELINES.eastLanding?.root) && Array.isArray(SHORELINES.eastLanding?.tip),
    "SHORELINES must provide the mapped eastLanding root and tip");
  const piers = [
    { name: "west pier", root: SHORELINES.pier.root, tip: SHORELINES.pier.tip },
    { name: "east landing", root: SHORELINES.eastLanding.root, tip: SHORELINES.eastLanding.tip }
  ];
  for (const pier of piers) {
    const root = geo.latLonToWorld(pier.root[0], pier.root[1]);
    const tip = geo.latLonToWorld(pier.tip[0], pier.tip[1]);
    const dx = tip.x - root.x;
    const dz = tip.z - root.z;
    const lengthWorld = Math.hypot(dx, dz);
    assert.ok(lengthWorld > 0, `${pier.name} must have a nonzero length`);
    const ux = dx / lengthWorld;
    const uz = dz / lengthWorld;
    const at = (sM) => terrain.sample(
      root.x + ux * sM * WPM,
      root.z + uz * sM * WPM
    );
    const visible = (m) => Boolean(m) && m.y > 0 && m.coastDist >= -0.35;
    assert.ok(visible(at(-60)),
      `${pier.name}: 60 m inland of the root must be dry visible terrain`);
    let dryEdgeM = NaN;
    let prev = visible(at(-60));
    for (let s = -59.5; s <= 30; s += 0.5) {
      const cur = visible(at(s));
      if (prev && !cur) {
        dryEdgeM = bisectBoundary((u) => visible(at(u)), s - 0.5, s);
        break;
      }
      prev = cur;
    }
    assert.ok(Number.isFinite(dryEdgeM),
      `${pier.name}: along its centerline the terrain must transition from dry land to water near the coast`);
    assert.ok(dryEdgeM >= -6,
      `${pier.name}: water reaches ${(-dryEdgeM).toFixed(1)} m inland of the root (limit 6 m)`);
    assert.ok(dryEdgeM <= 20,
      `${pier.name}: dry terrain extends ${dryEdgeM.toFixed(1)} m seaward of the root; the root should stay near the waterline`);
    for (let s = -60; s <= -6 + 1e-9; s += 1) {
      assert.ok(visible(at(s)),
        `${pier.name}: approach ${s.toFixed(0)} m inland of the root must stay dry and visible`);
    }
    const tipGround = at(lengthWorld / WPM);
    assert.ok(!visible(tipGround),
      `${pier.name}: the tip should extend over water (terrain y ${tipGround?.y.toFixed(3)})`);
  }
});

test("jetty approach ramps touch dry ground and meet their deck tops", () => {
  const { scene, terrain } = getBuiltWorld();
  const jetties = [];
  scene.traverse((group) => {
    if (!group.isGroup) return;
    const boxes = group.children.filter(
      (child) => child.isMesh && child.geometry?.type === "BoxGeometry"
    );
    const deck = boxes.find((child) => {
      const p = child.geometry.parameters;
      return Math.abs(p.height - 0.16) < 1e-6 && p.width > 1;
    });
    if (!deck) return;
    const ramp = boxes.find((child) => {
      if (child === deck) return false;
      const p = child.geometry.parameters;
      return Math.abs(p.height - 0.1) < 1e-6 &&
        p.width > 0.2 && Math.abs(child.rotation.z) > 1e-3;
    });
    jetties.push({ deck, ramp });
  });
  assert.equal(jetties.length, 2,
    `expected two jetty decks with approach ramps, found ${jetties.length}`);
  for (let i = 0; i < jetties.length; i++) {
    const { deck, ramp } = jetties[i];
    assert.ok(ramp, `jetty ${i + 1} must include a landward approach ramp`);
    const rp = ramp.geometry.parameters;
    const dp = deck.geometry.parameters;
    const landwardTop = ramp.localToWorld(new THREE.Vector3(-rp.width / 2, rp.height / 2, 0));
    const rootTop = ramp.localToWorld(new THREE.Vector3(rp.width / 2, rp.height / 2, 0));
    const deckRootTop = deck.localToWorld(new THREE.Vector3(-dp.width / 2, dp.height / 2, 0));
    const ground = terrain.sample(landwardTop.x, landwardTop.z);
    assert.ok(ground, `jetty ${i + 1} ramp foot must lie inside the terrain mesh`);
    assert.ok(ground.y > 0 && ground.coastDist >= -0.35,
      `jetty ${i + 1} ramp foot must touch dry visible terrain ` +
      `(y ${ground.y.toFixed(3)}, coastDist ${ground.coastDist.toFixed(3)})`);
    const grid = geo.worldToGrid(landwardTop.x, landwardTop.z);
    const ll = geo.gridToLatLon(grid.r, grid.c);
    assert.ok(signedDistanceToIslandCoastM(ll.lat, ll.lon) > 0,
      `jetty ${i + 1} ramp foot must sit landward of the measured waterline`);
    const groundGap = landwardTop.y - ground.y;
    assert.ok(groundGap >= -0.005 && groundGap <= 0.05,
      `jetty ${i + 1} ramp landward top center must touch the ground ` +
      `(gap ${groundGap.toFixed(3)} world units)`);
    const meetGap = rootTop.distanceTo(deckRootTop);
    assert.ok(meetGap <= 0.02,
      `jetty ${i + 1} ramp root top must meet the deck top ` +
      `(gap ${meetGap.toFixed(4)} world units)`);
  }
});

test("built trail tubes stay on dry terrain and close to the final surface", () => {
  const { scene, terrain } = getBuiltWorld();
  const trails = [];
  scene.traverse((obj) => {
    if (obj.isMesh && !obj.isInstancedMesh && obj.geometry?.type === "TubeGeometry"
      && obj.geometry.parameters?.path && Number.isFinite(obj.geometry.parameters.radius)) {
      trails.push(obj);
    }
  });
  assert.ok(trails.length >= 2,
    `expected at least the two mapped trail tubes, found ${trails.length}`);
  for (const trail of trails) {
    const { path, radius } = trail.geometry.parameters;
    const sampleCount = trail.geometry.parameters.tubularSegments ?? 144;
    const gaps = [];
    let minTerrainY = Infinity;
    let minCoastDist = Infinity;
    let badSamples = 0;
    for (let i = 0; i <= sampleCount; i++) {
      const p = path.getPoint(i / sampleCount).clone();
      trail.localToWorld(p);
      const m = terrain.sample(p.x, p.z);
      assert.ok(m, `trail radius ${radius} leaves the terrain mesh`);
      gaps.push(p.y - radius - m.y);
      minTerrainY = Math.min(minTerrainY, m.y);
      minCoastDist = Math.min(minCoastDist, m.coastDist);
      if (!(m.y > 0 && m.coastDist >= -0.35)) badSamples++;
    }
    assert.equal(badSamples, 0,
      `trail radius ${radius}: ${badSamples} centerline samples are underwater or discarded ` +
      `(min terrain y ${minTerrainY.toFixed(3)}, min coastDist ${minCoastDist.toFixed(3)})`);
    const maxGap = Math.max(...gaps);
    const meanGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    assert.ok(maxGap <= 0.01,
      `trail radius ${radius}: tube bottom floats ${maxGap.toFixed(3)} world units above the final terrain`);
    assert.ok(meanGap <= 0.005,
      `trail radius ${radius}: mean tube-bottom gap ${meanGap.toFixed(3)} world units is too high`);
    assert.ok(Math.min(...gaps) >= -0.01,
      `trail radius ${radius}: tube bottom is buried ${(-Math.min(...gaps)).toFixed(3)} world units below the terrain`);
    for (const control of path.points) {
      const p = control.clone();
      trail.localToWorld(p);
      const m = terrain.sample(p.x, p.z);
      const bottomGap = p.y - radius - m.y;
      assert.ok(bottomGap <= 0.01,
        `trail radius ${radius}: control point floats ${bottomGap.toFixed(3)} world units above the terrain`);
      assert.ok(bottomGap >= -0.01,
        `trail radius ${radius}: control point is buried ${(-bottomGap).toFixed(3)} world units below the terrain`);
    }
  }
});

test("built trail ring vertices make actual surface contact on dry terrain", () => {
  const { scene, terrain } = getBuiltWorld();
  scene.updateMatrixWorld(true);
  const trails = [];
  scene.traverse((obj) => {
    if (obj.isMesh && !obj.isInstancedMesh && obj.geometry?.type === "TubeGeometry"
      && obj.geometry.parameters?.path && Number.isFinite(obj.geometry.parameters.radius)) {
      trails.push(obj);
    }
  });
  assert.ok(trails.length >= 2,
    `expected at least the two mapped trail tubes, found ${trails.length}`);
  // World units. Every ring must have a real rendered vertex touching the
  // terrain (within 0.001 hover), and no rendered vertex may sink deeply.
  const MAX_RING_HOVER = 0.001;
  const MAX_VERTEX_EMBED = 0.004;
  const vertex = new THREE.Vector3();
  for (const trail of trails) {
    const { radius, tubularSegments = 144, radialSegments = 8 } = trail.geometry.parameters;
    const position = trail.geometry.attributes.position;
    const rings = tubularSegments + 1;
    const stride = radialSegments + 1;
    assert.equal(position.count, rings * stride,
      `trail radius ${radius}: expected ${rings} rings of ${stride} vertices, found ${position.count}`);
    const ringMinGaps = [];
    let minVertexGap = Infinity;
    let dryViolations = 0;
    let minTerrainY = Infinity;
    let minCoastDist = Infinity;
    for (let ring = 0; ring < rings; ring++) {
      let ringMinGap = Infinity;
      for (let side = 0; side < radialSegments; side++) {
        // The final side vertex duplicates the seam vertex; skip it so each
        // actual cross-section corner is measured once at its own XZ ground.
        const vi = ring * stride + side;
        vertex.fromBufferAttribute(position, vi);
        trail.localToWorld(vertex);
        const ground = terrain.sample(vertex.x, vertex.z);
        assert.ok(ground,
          `trail radius ${radius}: ring ${ring} vertex ${side} leaves the terrain mesh`);
        if (!(ground.y > 0 && ground.coastDist >= -0.35)) dryViolations++;
        minTerrainY = Math.min(minTerrainY, ground.y);
        minCoastDist = Math.min(minCoastDist, ground.coastDist);
        const gap = vertex.y - ground.y;
        if (gap < ringMinGap) ringMinGap = gap;
        if (gap < minVertexGap) minVertexGap = gap;
      }
      ringMinGaps.push(ringMinGap);
    }
    assert.equal(dryViolations, 0,
      `trail radius ${radius}: ${dryViolations} rendered ring vertices are underwater or ` +
      `discarded by the terrain shader (min terrain y ${minTerrainY.toFixed(3)}, ` +
      `min coastDist ${minCoastDist.toFixed(3)})`);
    const floatingRings = ringMinGaps.filter((gap) => gap > MAX_RING_HOVER);
    assert.equal(floatingRings.length, 0,
      `trail radius ${radius}: ${floatingRings.length}/${rings} rings hover above the terrain ` +
      `(worst ring minimum vertex gap ${Math.max(...ringMinGaps).toFixed(4)} world units)`);
    assert.ok(minVertexGap >= -MAX_VERTEX_EMBED,
      `trail radius ${radius}: rendered tube vertex sinks ${(-minVertexGap).toFixed(4)} ` +
      `world units below the terrain`);
  }
});
