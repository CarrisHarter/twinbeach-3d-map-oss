import shorelineData from "./shorelines.json" with { type: "json" };

export const SHORELINES = shorelineData;

// Local high-resolution ocean distance field over the Twin Beach bay system.
// Outside this box the map falls back to the global DEM coast-distance texture.
export const LOCAL_COAST_BOUNDS = {
  north: 2.2222,
  south: 2.2088,
  west: 104.0615,
  east: 104.0820
};
export const LOCAL_DIST_RANGE_M = 800;

const EARTH_RADIUS_M = 6371000;
const rad = (deg) => (deg * Math.PI) / 180;

export function haversineM(a, b) {
  const lat1 = Array.isArray(a) ? a[0] : a.lat;
  const lon1 = Array.isArray(a) ? a[1] : a.lon;
  const lat2 = Array.isArray(b) ? b[0] : b.lat;
  const lon2 = Array.isArray(b) ? b[1] : b.lon;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(s));
}

export function polylineArcM(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineM(points[i - 1], points[i]);
  return total;
}

function localScaleM(lat) {
  return {
    x: rad(1) * EARTH_RADIUS_M * Math.cos(rad(lat)),
    y: rad(1) * EARTH_RADIUS_M
  };
}

// Nearest point on a [lat, lon] polyline using a local equirectangular frame.
// Distances are short (under ~1 km), so this is within centimetres of
// great-circle distance while remaining simple and deterministic.
export function nearestOnPolyline(points, lat, lon) {
  const scale = localScaleM(lat);
  let best = {
    distanceM: Infinity, alongM: 0, totalM: 0, point: points[0],
    segment: 0, t: 0, beyondM: 0, beyondSide: 0
  };
  let along = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const ax = (a[1] - lon) * scale.x;
    const ay = (a[0] - lat) * scale.y;
    const bx = (b[1] - lon) * scale.x;
    const by = (b[0] - lat) * scale.y;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(lenSq);
    const rawT = lenSq > 0 ? -(ax * dx + ay * dy) / lenSq : 0;
    const t = Math.max(0, Math.min(1, rawT));
    const qx = ax + dx * t;
    const qy = ay + dy * t;
    const distanceM = Math.hypot(qx, qy);
    if (distanceM < best.distanceM) {
      let beyondM = 0;
      let beyondSide = 0;
      if (i === 1 && rawT < 0) {
        beyondM = -rawT * segLen;
        beyondSide = -1;
      } else if (i === points.length - 1 && rawT > 1) {
        beyondM = (rawT - 1) * segLen;
        beyondSide = 1;
      }
      best = {
        distanceM,
        alongM: along + segLen * t,
        point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
        segment: i - 1,
        t,
        beyondM,
        beyondSide
      };
    }
    along += segLen;
  }
  best.totalM = along;
  return best;
}

// Latitude where an open polyline crosses targetLat, interpolating linearly.
// Returns null when the polyline never spans targetLat.
export function lonAtLat(points, targetLat) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const lo = Math.min(a[0], b[0]);
    const hi = Math.max(a[0], b[0]);
    if (targetLat < lo - 1e-9 || targetLat > hi + 1e-9) continue;
    if (Math.abs(b[0] - a[0]) < 1e-12) return a[1];
    const t = (targetLat - a[0]) / (b[0] - a[0]);
    if (t < -1e-9 || t > 1 + 1e-9) continue;
    return a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, t));
  }
  return null;
}

export function pointInRing(lat, lon, ring = SHORELINES.islandCoastline) {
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

// Signed distance to the measured OSM waterline in metres: positive inland,
// negative offshore. Used for the smooth Twin Beach terrain mesh and shaders.
export function signedDistanceToIslandCoastM(lat, lon) {
  const nearest = nearestOnPolyline(SHORELINES.islandCoastline, lat, lon);
  return pointInRing(lat, lon) ? nearest.distanceM : -nearest.distanceM;
}

export function beachSandWidthM(beach, lat, lon, taperM = 70) {
  const nearest = nearestOnPolyline(beach.waterline, lat, lon);
  const profile = beach.sandWidthProfile;
  if (!profile.length) return { widthM: 0, nearest };
  if (nearest.beyondM > 0) {
    const endWidth = nearest.beyondSide < 0
      ? profile[0].widthM
      : profile[profile.length - 1].widthM;
    // Natural sand pinches out beyond the measured ends (rock / forest).
    return { widthM: Math.max(0, endWidth * (1 - nearest.beyondM / taperM)), nearest };
  }
  if (nearest.alongM <= profile[0].sM) return { widthM: profile[0].widthM, nearest };
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1];
    const b = profile[i];
    if (nearest.alongM <= b.sM) {
      const t = (nearest.alongM - a.sM) / Math.max(1e-6, b.sM - a.sM);
      return { widthM: a.widthM + (b.widthM - a.widthM) * t, nearest };
    }
  }
  return { widthM: profile[profile.length - 1].widthM, nearest };
}

// Width of visible natural sand at a latitude/longitude (metres).
// Returns null outside the Twin Beach shoreline corridor so the rest of the
// island keeps its existing illustrated sand margin.
export function twinBeachSandWidthM(lat, lon, { coastCorridorM = 170 } = {}) {
  const east = SHORELINES.beaches.sunrise;
  const west = SHORELINES.beaches.sunset;
  const eastRes = beachSandWidthM(east, lat, lon);
  const westRes = beachSandWidthM(west, lat, lon);
  const ringRes = nearestOnPolyline(SHORELINES.islandCoastline, lat, lon);
  if (ringRes.distanceM > coastCorridorM) return null;

  // Restrict the measured override to the Twin Beach coastal system; outer
  // coasts keep the previous visual treatment.
  if (lat < 2.2114 || lat > 2.2202 || lon < 104.0620 || lon > 104.0808) return null;

  const eastNear = eastRes.nearest.distanceM <= coastCorridorM
    && (eastRes.nearest.beyondM === 0 || eastRes.widthM > 0);
  const westNear = westRes.nearest.distanceM <= coastCorridorM
    && (westRes.nearest.beyondM === 0 || westRes.widthM > 0);
  if (eastNear && (!westNear || eastRes.nearest.distanceM <= westRes.nearest.distanceM)) {
    return { widthM: eastRes.widthM, beach: "sunrise" };
  }
  if (westNear) return { widthM: westRes.widthM, beach: "sunset" };
  // Rocky headlands and forest-fringed bay stretches have no mapped sand.
  return { widthM: 0, beach: "rock-or-forest" };
}

// Blend factor (0..1) for replacing the default sand margin and coarse grid
// coast distance with the smooth measured Twin Beach shoreline.
export function smoothCoastZoneWeight(lat, lon) {
  const b = LOCAL_COAST_BOUNDS;
  const fadeLat = 0.0012;
  const fadeLon = 0.0018;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const latIn = Math.min(
    clamp01((lat - (b.south + fadeLat)) / fadeLat),
    clamp01(((b.north - fadeLat) - lat) / fadeLat)
  );
  const lonIn = Math.min(
    clamp01((lon - (b.west + fadeLon)) / fadeLon),
    clamp01(((b.east - fadeLon) - lon) / fadeLon)
  );
  // Outside the box with a one-fade margin, weight is zero.
  const latEdge = Math.min(
    clamp01((lat - b.south) / fadeLat),
    clamp01((b.north - lat) / fadeLat)
  );
  const lonEdge = Math.min(
    clamp01((lon - b.west) / fadeLon),
    clamp01((b.east - lon) / fadeLon)
  );
  const w = Math.min(latIn, lonIn, latEdge, lonEdge);
  return w * w * (3 - 2 * w);
}

// #66: the northwest headland falls inside the corrected DEM rows but
// outside the Twin Beach ramp. Blend signed shoreline distances across
// the whole headland, fading over about two grid cells at each edge.
// Keep the separate Twin Beach sand profiles confined to their own bay.
export function terrainCoastWeight(lat, lon) {
  const edge = Math.min(lat - 2.2169, 2.2204 - lat, lon - 104.0615, 104.0644 - lon);
  const t = Math.max(0, Math.min(1, edge / 0.0006));
  return Math.max(smoothCoastZoneWeight(lat, lon), t * t * (3 - 2 * t));
}

export function terrainSandWidthCells(lat, lon, cellSizeM, defaultWidthCells) {
  const weight = smoothCoastZoneWeight(lat, lon);
  if (weight <= 0) return defaultWidthCells;
  const measured = twinBeachSandWidthM(lat, lon);
  if (!measured) return defaultWidthCells;
  const measuredCells = measured.widthM / cellSizeM;
  return defaultWidthCells * (1 - weight) + measuredCells * weight;
}

// Builds a compact single-channel (stored in R) 8-bit ocean distance texture
// over LOCAL_COAST_BOUNDS. Row 0 is north (matching the global DEM texture
// upload with flipY=true). Land is 0; offshore distance is clamped to
// LOCAL_DIST_RANGE_M and linearly filtered in the ocean shader.
export function buildLocalOceanDistanceField({ stepM = 8 } = {}) {
  const b = LOCAL_COAST_BOUNDS;
  const midLat = (b.north + b.south) / 2;
  const widthM = (b.east - b.west) * rad(1) * EARTH_RADIUS_M * Math.cos(rad(midLat));
  const heightM = (b.north - b.south) * rad(1) * EARTH_RADIUS_M;
  const width = Math.ceil(widthM / stepM);
  const height = Math.ceil(heightM / stepM);
  const ring = SHORELINES.islandCoastline;

  // Local ring segments for fast nearest-distance queries (margin well beyond
  // the stored 800 m range).
  const margin = 0.012;
  const segments = [];
  for (let i = 1; i <= ring.length; i++) {
    const a = ring[i - 1];
    const c = ring[i % ring.length];
    if (Math.max(a[0], c[0]) < b.south - margin || Math.min(a[0], c[0]) > b.north + margin) continue;
    if (Math.max(a[1], c[1]) < b.west - margin || Math.min(a[1], c[1]) > b.east + margin) continue;
    segments.push([a[0], a[1], c[0], c[1]]);
  }

  const data = new Uint8Array(width * height * 4);
  const scaleX = rad(1) * EARTH_RADIUS_M * Math.cos(rad(midLat));
  const scaleY = rad(1) * EARTH_RADIUS_M;
  const range = LOCAL_DIST_RANGE_M;

  for (let py = 0; py < height; py++) {
    const lat = b.north - ((py + 0.5) / height) * (b.north - b.south);
    // Even-odd horizontal crossings of the island ring at this latitude.
    const crossings = [];
    for (let i = 1; i <= ring.length; i++) {
      const a = ring[i - 1];
      const c = ring[i % ring.length];
      if ((a[0] > lat) === (c[0] > lat)) continue;
      crossings.push(a[1] + ((lat - a[0]) * (c[1] - a[1])) / (c[0] - a[0]));
    }
    crossings.sort((u, v) => u - v);
    for (let px = 0; px < width; px++) {
      const lon = b.west + ((px + 0.5) / width) * (b.east - b.west);
      let inside = false;
      for (let k = 0; k < crossings.length; k += 2) {
        if (lon >= crossings[k] && lon <= crossings[k + 1]) { inside = true; break; }
      }
      let distM = 0;
      if (!inside) {
        let best = 1e12;
        for (let s = 0; s < segments.length; s++) {
          const seg = segments[s];
          const ax = (seg[1] - lon) * scaleX;
          const ay = (seg[0] - lat) * scaleY;
          const bx = (seg[3] - lon) * scaleX;
          const by = (seg[2] - lat) * scaleY;
          const dx = bx - ax, dy = by - ay;
          const lenSq = dx * dx + dy * dy;
          const t = lenSq > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
          const qx = ax + dx * t, qy = ay + dy * t;
          const d2 = qx * qx + qy * qy;
          if (d2 < best) best = d2;
        }
        distM = Math.min(range, Math.sqrt(best));
      }
      const idx = (py * width + px) * 4;
      data[idx] = Math.round((distM / range) * 255);
      data[idx + 2] = 255;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data, bounds: b, rangeM: range, stepM };
}

export function referenceBeachAnchors() {
  const lat = SHORELINES.waist.reference[0];
  const eastLon = lonAtLat(SHORELINES.beaches.sunrise.waterline, lat);
  const westLon = lonAtLat(SHORELINES.westBayWaterline, lat);
  return {
    lat,
    lon: SHORELINES.waist.reference[1],
    sunrise: [lat, eastLon],
    sunset: [lat, westLon]
  };
}
