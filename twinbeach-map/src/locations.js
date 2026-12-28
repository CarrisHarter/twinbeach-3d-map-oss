// Shared geographic location catalog and terrain placement helpers.
// Reuses the single dem.meta.bounds conversion from geo.js (via world.latLonToWorld)
// and preserves the tested #56 dry-sand beach pins. Supports future #49
// (lightweight island buildings) and #50 (zoom-revealed labels) without adding
// buildings, label UI, or unverified property boundaries.

import locationData from "./locations.json" with { type: "json" };
import {
  signedDistanceToIslandCoastM,
  terrainCoastWeight
} from "./shorelines.js";

export const LOCATION_DATA = locationData;

// Tested dry-sand beach pins from #56. Keep these locked to the rendered sand
// strip rather than substituting OSM polygon midpoints (which sit offshore).
export const TESTED_BEACH_PINS = Object.freeze({
  sunrise: Object.freeze([2.2147, 104.07565]),
  sunset: Object.freeze([2.21412, 104.073903])
});

// GeoNames 1769621 reference for Kampung Duku (Teluk Duku west bay).
// Replaces the stale southeast placeholder (row 157, col 154).
export const KAMPUNG_DUKU_COORDS = Object.freeze([2.2047, 104.0755]);

export function getMappedLocations() {
  return LOCATION_DATA.locations;
}

export function getUnresolvedHolds() {
  return LOCATION_DATA.holds;
}

export function getLocationById(id) {
  return LOCATION_DATA.locations.find((entry) => entry.id === id)
    || LOCATION_DATA.holds.find((entry) => entry.id === id)
    || null;
}

function getEffectiveCoords(entry) {
  if (Array.isArray(entry.testedBeachPin) && entry.testedBeachPin.length === 2) {
    return {
      lat: entry.testedBeachPin[0],
      lon: entry.testedBeachPin[1],
      usesTestedBeachPin: true
    };
  }
  return {
    lat: entry.lat,
    lon: entry.lon,
    usesTestedBeachPin: false
  };
}

// Place a mapped reference location onto the final triangulated terrain mesh
// and return objective terrain/shoreline diagnostic flags for #49 and #50.
export function placeLocationOnTerrain(entry, world) {
  if (!entry || !Number.isFinite(entry.lat) || !Number.isFinite(entry.lon)) {
    throw new Error(`Location "${entry?.id || "unknown"}" has no plottable coordinates`);
  }
  const { lat, lon, usesTestedBeachPin } = getEffectiveCoords(entry);
  const { x, z } = world.latLonToWorld(lat, lon);
  const groundY = world.getYAtXZ(x, z);
  const osmSignedCoastM = signedDistanceToIslandCoastM(lat, lon);
  const isDryTerrain = groundY > 0;
  const osmIsInland = osmSignedCoastM >= 0;
  const localCoastWeight = terrainCoastWeight(lat, lon);
  const inLocalCoastZone = localCoastWeight > 0;

  const flags = [...(entry.unresolvedReasons || [])];
  let terrainMismatch = false;

  if (entry.surface === "land" && !isDryTerrain) {
    flags.push("below-terrain-sea-level");
    terrainMismatch = true;
  }
  if (isDryTerrain !== osmIsInland) {
    flags.push("dem-osm-shoreline-offset");
    terrainMismatch = true;
  }

  return {
    id: entry.id,
    poiId: entry.poiId || null,
    group: entry.group,
    name: entry.name,
    coast: entry.coast,
    surface: entry.surface,
    confidence: entry.confidence,
    precision: entry.precision,
    approximate: Boolean(entry.approximate),
    usesTestedBeachPin,
    referenceLat: entry.lat,
    referenceLon: entry.lon,
    lat,
    lon,
    position: { x, y: groundY, z },
    groundY,
    isDryTerrain,
    osmSignedCoastM,
    osmIsInland,
    localCoastWeight,
    inLocalCoastZone,
    terrainMatchesOsm: isDryTerrain === osmIsInland,
    terrainMismatch,
    unresolved: Boolean(entry.unresolved || terrainMismatch),
    unresolvedReasons: Array.from(new Set(flags)),
    sourceCredit: entry.sourceCredit,
    sourceUrl: entry.sourceUrl,
    crossCheckUrl: entry.crossCheckUrl || null,
    mapEditDate: entry.mapEditDate,
    notes: entry.notes
  };
}

export function placeAllLocationsOnTerrain(world) {
  return LOCATION_DATA.locations.map((entry) => placeLocationOnTerrain(entry, world));
}

export function getTerrainPlacementSummary(placed) {
  const byCoast = {};
  const byGroup = {};
  let approximate = 0;
  let exact = 0;
  let unresolved = 0;
  let terrainMismatch = 0;
  let dry = 0;
  let wet = 0;
  for (const item of placed) {
    byCoast[item.coast] = (byCoast[item.coast] || 0) + 1;
    byGroup[item.group] = (byGroup[item.group] || 0) + 1;
    if (item.approximate) approximate++;
    else exact++;
    if (item.unresolved) unresolved++;
    if (item.terrainMismatch) terrainMismatch++;
    if (item.isDryTerrain) dry++;
    else wet++;
  }
  return {
    total: placed.length,
    holds: LOCATION_DATA.holds.length,
    gazetteerLeadsUnplotted: LOCATION_DATA.meta.gazetteerLeads.count,
    approximate,
    exact,
    unresolved,
    terrainMismatch,
    dry,
    wet,
    byCoast,
    byGroup
  };
}
