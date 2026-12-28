import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as THREE from "three";
import { createGeoMapping, DEFAULT_WORLD_HEIGHT } from "../src/geo.js";
import {
  haversineM,
  signedDistanceToIslandCoastM,
  twinBeachSandWidthM
} from "../src/shorelines.js";
import {
  LOCATION_DATA,
  TESTED_BEACH_PINS,
  KAMPUNG_DUKU_COORDS,
  getMappedLocations,
  getUnresolvedHolds,
  getLocationById,
  placeLocationOnTerrain,
  placeAllLocationsOnTerrain,
  getTerrainPlacementSummary
} from "../src/locations.js";
import { buildGhibliWorld } from "../src/world.js";
import { buildPois } from "../src/pois.js";

const dem = JSON.parse(fs.readFileSync("src/pulau-sibu-dem.json", "utf8"));
const baseDem = JSON.parse(fs.readFileSync("scripts/data/pulau-sibu-dem-base.json", "utf8"));
const geo = createGeoMapping(dem.meta, DEFAULT_WORLD_HEIGHT);

let cachedWorld = null;
function getWorld() {
  if (cachedWorld) return cachedWorld;
  const scene = new THREE.Scene();
  const world = buildGhibliWorld(scene, dem);
  const pois = buildPois(world, dem);
  cachedWorld = { scene, world, pois };
  return cachedWorld;
}

const close = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg}: expected ${expected} ± ${tol}, got ${actual}`);

test("location catalog separates 28 mapped references, 6 holds, and 26 unplotted leads", () => {
  const mapped = getMappedLocations();
  const holds = getUnresolvedHolds();

  assert.equal(mapped.length, 28);
  assert.equal(holds.length, 6);
  assert.equal(LOCATION_DATA.meta.gazetteerLeads.count, 26);
  assert.equal(LOCATION_DATA.meta.gazetteerLeads.plottable, false);
  assert.match(LOCATION_DATA.meta.scopeNote, /No property boundaries/i);

  // Ensure unique IDs across mapped entries and holds.
  const ids = new Set();
  for (const item of [...mapped, ...holds]) {
    assert.ok(!ids.has(item.id), `duplicate location id: ${item.id}`);
    ids.add(item.id);
  }

  // Holds carry zero coordinates and cannot be plotted on the terrain.
  const { world } = getWorld();
  for (const hold of holds) {
    assert.equal(hold.plottable, false);
    assert.equal(hold.unresolved, true);
    assert.equal(hold.approximate, true);
    assert.equal("lat" in hold, false, `hold ${hold.id} must not store lat`);
    assert.equal("lon" in hold, false, `hold ${hold.id} must not store lon`);
    assert.throws(() => placeLocationOnTerrain(hold, world), /no plottable coordinates/);
  }

  // Every mapped entry stays inside Pulau Sibu's DEM bounds and cites a source.
  const { bounds } = dem.meta;
  for (const entry of mapped) {
    assert.ok(entry.lat >= bounds.south && entry.lat <= bounds.north, `${entry.id} lat out of bounds`);
    assert.ok(entry.lon >= bounds.west && entry.lon <= bounds.east, `${entry.id} lon out of bounds`);
    assert.equal(typeof entry.approximate, "boolean");
    assert.equal(typeof entry.unresolved, "boolean");
    assert.ok(Array.isArray(entry.unresolvedReasons));
    assert.ok(["east", "west", "north", "south", "interior"].includes(entry.coast));
    assert.ok(["land", "shore", "water"].includes(entry.surface));
    assert.ok(["osm", "geonames"].includes(entry.sourceCredit));
    assert.match(entry.sourceUrl, /^https:\/\//);
    if (entry.unresolved) {
      assert.ok(entry.unresolvedReasons.length > 0, `${entry.id} unresolved entry needs a reason`);
    }
  }
});

test("location placement reuses geo.js and preserves tested #56 beach pins", () => {
  const { world, pois } = getWorld();
  const placed = placeAllLocationsOnTerrain(world);
  assert.equal(placed.length, 28);

  // Every placed world coordinate matches geo.latLonToWorld and groundY matches getYAtXZ.
  for (const item of placed) {
    const expectedXZ = geo.latLonToWorld(item.lat, item.lon);
    close(item.position.x, expectedXZ.x, 1e-9, `${item.id} world x`);
    close(item.position.z, expectedXZ.z, 1e-9, `${item.id} world z`);
    close(item.position.y, world.getYAtXZ(expectedXZ.x, expectedXZ.z), 1e-9, `${item.id} ground y`);
    assert.equal(item.groundY, item.position.y);
  }

  // Both #56 beach pins remain locked on dry rendered sand.
  for (const [id, key, coast] of [
    ["sunrise-beach", "sunrise", "east"],
    ["sunset-beach", "sunset", "west"]
  ]) {
    const item = placed.find((p) => p.id === id);
    const poi = pois.find((p) => p.id === id);
    assert.ok(item && poi);
    assert.equal(item.coast, coast);
    assert.equal(item.usesTestedBeachPin, true);
    assert.deepEqual([item.lat, item.lon], [...TESTED_BEACH_PINS[key]]);
    assert.notDeepEqual([item.lat, item.lon], [item.referenceLat, item.referenceLon]);
    assert.equal(item.isDryTerrain, true, `${id} must sit on dry terrain`);
    assert.equal(item.osmIsInland, true, `${id} must sit inland of the OSM waterline`);
    assert.equal(item.terrainMismatch, false, `${id} must have no terrain mismatch`);
    const sand = twinBeachSandWidthM(item.lat, item.lon);
    assert.equal(sand.beach, key);
    assert.ok(item.osmSignedCoastM > 0 && item.osmSignedCoastM <= sand.widthM);
    close(poi.pos.x, item.position.x, 1e-9, `${id} active POI x`);
    close(poi.pos.y, item.groundY, 1e-9, `${id} active POI grounded y`);
    close(poi.pos.z, item.position.z, 1e-9, `${id} active POI z`);
  }
});

test("northwest headland follows the mapped coast without filling the bay", () => {
  const { world } = getWorld();
  const height = (lat, lon) => {
    const { x, z } = world.latLonToWorld(lat, lon);
    return world.getYAtXZ(x, z);
  };
  // Independent transects along the eastern face of the headland.
  // At the bends allow about a quarter of a 31 m terrain cell.
  for (const lat of [2.21806, 2.2183, 2.2186, 2.2189, 2.21919, 2.21936]) {
    let west = 104.06255, east = 104.06335;
    assert.ok(height(lat, west) > 0 && height(lat, east) < 0);
    for (let i = 0; i < 20; i++) {
      const mid = (west + east) / 2;
      if (height(lat, mid) > 0) west = mid;
      else east = mid;
    }
    assert.ok(Math.abs(signedDistanceToIslandCoastM(lat, west)) < 8, `shore at ${lat}`);
  }
  assert.ok(height(2.218053, 104.062564) > 0, "original Coconut reference");
  assert.ok(height(2.219087, 104.062944) < 0, "original Junansa point remains offshore");
  for (const id of ["northwest-pier-coconut", "northwest-landing-coconut", "northwest-beach-junansa"]) {
    const p = placeLocationOnTerrain(getLocationById(id), world);
    assert.equal(p.isDryTerrain, p.group === "beach", id);
    assert.equal(p.terrainMatchesOsm, true, id);
  }
});

test("both coasts check out against reference locations and flag DEM/OSM offsets", () => {
  const { world } = getWorld();
  const placed = placeAllLocationsOnTerrain(world);
  const byId = new Map(placed.map((p) => [p.id, p]));

  // East coast lodging and beach references lie east of Twin Beach Sanctuary.
  const twinBeach = byId.get("twin-beach-sanctuary");
  assert.equal(twinBeach.isDryTerrain, true);
  assert.equal(twinBeach.osmIsInland, true);
  assert.equal(twinBeach.approximate, true);

  const eastLodging = byId.get("sea-gypsy-village");
  const eastBeach = byId.get("kambau-besar-beach");
  const eastKecil = byId.get("kambau-kecil-beach");
  const eastSunrise = byId.get("sunrise-beach");
  assert.equal(eastLodging.coast, "east");
  assert.equal(eastLodging.isDryTerrain, true);
  assert.equal(eastLodging.osmIsInland, true);
  assert.equal(eastBeach.coast, "east");
  assert.equal(eastKecil.coast, "east");
  assert.equal(eastKecil.unresolved, true);
  assert.ok(eastSunrise.position.x > byId.get("sunset-beach").position.x, "Sunrise sits east of Sunset");

  // North coast reference sits north of Twin Beach on dry land.
  const rimba = byId.get("rimba-resort");
  assert.equal(rimba.coast, "north");
  assert.equal(rimba.isDryTerrain, true);
  assert.equal(rimba.osmIsInland, true);
  assert.ok(rimba.position.z < twinBeach.position.z, "Rimba sits north of Twin Beach");

  // West coast references sit on the west/southwest side; coarse DEM offsets are flagged.
  const coconut = byId.get("sibu-coconut-village");
  const junansa = byId.get("junansa-villa");
  const duku = byId.get("kampung-duku");
  assert.equal(coconut.coast, "west");
  assert.equal(coconut.unresolved, true);
  assert.equal(coconut.terrainMismatch, false);
  assert.equal(coconut.isDryTerrain, true);
  assert.equal(junansa.coast, "west");
  assert.equal(junansa.unresolved, true);
  assert.equal(junansa.terrainMismatch, true);
  assert.equal(duku.coast, "west");
  assert.equal(duku.isDryTerrain, true);
  assert.equal(duku.osmIsInland, true);
  assert.equal(duku.terrainMismatch, false);

  // Piers carry midpoint-only approximate + unresolved flags.
  const piers = placed.filter((p) => p.group === "pier");
  assert.equal(piers.length, 6);
  for (const pier of piers) {
    assert.equal(pier.approximate, true);
    assert.equal(pier.unresolved, true);
    assert.equal(pier.precision, "mapped-midpoint");
  }

  // Exact mapped points (landings + survey point) are distinguished from approximate areas.
  const landings = placed.filter((p) => p.group === "landing");
  assert.equal(landings.length, 3);
  for (const landing of landings) {
    assert.equal(landing.approximate, false);
    assert.equal(landing.unresolved, true);
    assert.equal(landing.precision, "mapped-point");
  }
  const survey = byId.get("hill-survey-point");
  assert.equal(survey.approximate, false);
  assert.equal(survey.unresolved, true);
  assert.equal(survey.isDryTerrain, true);
  assert.equal(survey.osmIsInland, true);
  assert.ok(survey.groundY > 15, `Hill survey point should sit high on the ridge (y=${survey.groundY})`);

  // Summary counts cover both coasts and preserve approximate vs exact separation.
  const summary = getTerrainPlacementSummary(placed);
  assert.equal(summary.total, 28);
  assert.equal(summary.holds, 6);
  assert.equal(summary.gazetteerLeadsUnplotted, 26);
  assert.equal(summary.exact, 4);
  assert.equal(summary.approximate, 24);
  assert.ok(summary.byCoast.east >= 4);
  assert.ok(summary.byCoast.west >= 15);
  assert.ok(summary.terrainMismatch > 0, "expected known coarse DEM/OSM offsets to be flagged");
});

test("Kampung Duku replaces the stale southeast placeholder in world, DEM, and POI", () => {
  const { world, pois } = getWorld();
  const staleLL = geo.gridToLatLon(
    baseDem.meta.anchors.kampongDuku.r,
    baseDem.meta.anchors.kampongDuku.c
  );
  const newLL = { lat: KAMPUNG_DUKU_COORDS[0], lon: KAMPUNG_DUKU_COORDS[1] };

  // Confirm why the old anchor was stale: ~1.2 km away and offshore in OSM.
  const shiftM = haversineM([staleLL.lat, staleLL.lon], [newLL.lat, newLL.lon]);
  assert.ok(shiftM > 1000 && shiftM < 1400, `expected ~1.2 km correction, got ${shiftM.toFixed(1)} m`);
  assert.ok(signedDistanceToIslandCoastM(staleLL.lat, staleLL.lon) < -40);
  assert.ok(signedDistanceToIslandCoastM(newLL.lat, newLL.lon) > 60);

  // DEM meta anchor, world.spots.dukuWorld, and POI all agree on the GeoNames position.
  const expectedWorld = geo.latLonToWorld(newLL.lat, newLL.lon);
  close(world.spots.dukuWorld.x, expectedWorld.x, 1e-9, "dukuWorld x");
  close(world.spots.dukuWorld.z, expectedWorld.z, 1e-9, "dukuWorld z");

  const dukuAnchorLL = geo.gridToLatLon(
    dem.meta.anchors.kampongDuku.r,
    dem.meta.anchors.kampongDuku.c
  );
  close(dukuAnchorLL.lat, newLL.lat, 0.0001, "DEM anchor lat");
  close(dukuAnchorLL.lon, newLL.lon, 0.0001, "DEM anchor lon");

  // POI keeps its stable ID/action while fixing stale "southern tip" copy and camera side.
  const dukuPoi = pois.find((p) => p.id === "kampong-duku");
  assert.ok(dukuPoi);
  assert.equal(dukuPoi.name, "Kampung Duku");
  assert.equal(dukuPoi.action, "context_kampong_duku");
  close(dukuPoi.pos.x, expectedWorld.x, 1e-9, "POI x");
  close(dukuPoi.pos.z, expectedWorld.z, 1e-9, "POI z");
  assert.ok(dukuPoi.camPos.x < dukuPoi.target.x, "camera approaches from the west/Teluk Duku side");
  assert.doesNotMatch(dukuPoi.desc, /southern tip/i);
  assert.ok(!dukuPoi.tags.some((t) => /southern tip/i.test(t)));
  assert.match(dukuPoi.desc, /Teluk Duku|southwest bay/i);
  assert.ok(dukuPoi.tags.includes("Approximate Area"));
});

test("GeoNames credits and private-research boundaries are preserved", () => {
  const html = fs.readFileSync("index.html", "utf8");
  assert.match(html, /GeoNames/);
  assert.match(html, /CC BY 4\.0/);
  assert.match(html, /no property boundaries inferred/i);

  const readme = fs.readFileSync("../README.md", "utf8");
  assert.match(readme, /104°04′28″E/);
  assert.doesNotMatch(readme, /104°04′14″E/);
  assert.match(readme, /GeoNames/);
  assert.match(readme, /CC BY 4\.0/);

  // Keep private research paths out of bundled app source files.
  const rawLocations = fs.readFileSync("src/locations.json", "utf8");
  assert.doesNotMatch(rawLocations, /research\/private|Places\.csv|Footprints\.csv/i);
  assert.equal(getLocationById("hold-sari-pacifica-sibu")?.plottable, false);

  // Confirm offline and hosted entry points share the exact same world/POI build flow.
  const mainJs = fs.readFileSync("src/main.js", "utf8");
  const mainWebJs = fs.readFileSync("src/main-web.js", "utf8");
  assert.match(mainJs, /buildPois\(world, dem\)/);
  assert.match(mainWebJs, /buildPois\(world, dem\)/);
  assert.equal(
    mainJs.includes("locations.json"),
    mainWebJs.includes("locations.json"),
    "main.js and main-web.js must keep location behavior in parity"
  );
});

test("Island buildings stay dry, grounded and clear of Twin Beach", () => {
  const { scene, world } = getWorld();
  const walls = scene.getObjectByName("Island foundations");
  const roofs = scene.getObjectByName("Island roofs");
  assert.ok(walls.isInstancedMesh && roofs.isInstancedMesh);
  assert.equal(walls.count, world.buildings.length);
  assert.equal(roofs.count, walls.count - 1);
  assert.deepEqual(new Set(world.buildings.map(s => s.area)),
    new Set(["north", "northeast", "northwest", "kambau", "tempinis", "duku", "south"]));
  const hero = world.latLonToWorld(2.214697, 104.074579);
  const m = new THREE.Matrix4();
  let roofIndex = 0;
  world.buildings.forEach(({ way, x, z, platform }, i) => {
    assert.ok(Math.hypot(x - hero.x, z - hero.z) > 5);
    walls.getMatrixAt(i, m);
    for (let u = -4; u <= 4; u++) {
      for (let v = -4; v <= 4; v++) {
        const foot = new THREE.Vector3(u / 8, -0.5, v / 8).applyMatrix4(m);
        const ground = world.getYAtXZ(foot.x, foot.z);
        const rc = geo.worldToGrid(foot.x, foot.z);
        const ll = geo.gridToLatLon(rc.r, rc.c);
        assert.ok(ground > 0 && signedDistanceToIslandCoastM(ll.lat, ll.lon) > 0, way + " wet");
        assert.ok(foot.y <= ground, way + " floating");
        assert.ok(foot.y + m.elements[5] > ground, way + " buried");
      }
    }
    if (!platform) {
      const top = m.elements[13] + m.elements[5] / 2;
      roofs.getMatrixAt(roofIndex++, m);
      close(m.elements[13] - m.elements[5] / 2, top - 0.005, 1e-5, "roof rests on walls");
    }
  });
  for (const [lat, lon, deck] of [[2.21806, 104.06258, false], [2.21793, 104.06270, true],
    [2.21919, 104.06279, false]]) {
    const target = geo.latLonToWorld(lat, lon);
    assert.ok(world.buildings.some(s => s.platform === deck &&
      Math.hypot(target.x - s.x, target.z - s.z) < 10 * geo.worldHeight / dem.meta.physHeightM));
  }
});
