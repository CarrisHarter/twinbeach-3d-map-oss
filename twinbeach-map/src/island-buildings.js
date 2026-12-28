import * as THREE from "three";

// Selected way midpoints from #47, © OpenStreetMap contributors (ODbL 1.0).
// https://www.openstreetmap.org/copyright
// Each row gives way ID, latitude, longitude. No surveyed dimensions or uses.
export const clusters = {
  north: [
    [1495797639, 2.230869, 104.061033],
  ],
  northeast: [
    [1495797638, 2.226412, 104.065656],
  ],
  northwest: [
    [177461897, 2.218017, 104.062637],
    [1495797640, 2.218866, 104.06266],
    [1495797641, 2.219067, 104.062721],
    [1495797642, 2.219237, 104.062775],
    [1495797644, 2.219401, 104.06278],
    [1495797643, 2.219766, 104.062888],
  ],
  kambau: [
    [1495797645, 2.221326, 104.069176],
    [1495797647, 2.220919, 104.069392],
    [1495797649, 2.220831, 104.069227],
    [1495797653, 2.220609, 104.068939],
    [1495797656, 2.220109, 104.069226],
    [1495797674, 2.220023, 104.069931],
    [1495797676, 2.219522, 104.070124],
    [1495797670, 2.219445, 104.071219],
    [1495797672, 2.219238, 104.070571],
  ],
  tempinis: [
    [1495797666, 2.218614, 104.070175],
    [1495797663, 2.218286, 104.070134],
    [1495797661, 2.217994, 104.070022],
    [1495797659, 2.217669, 104.069958],
    [1495797660, 2.216926, 104.070235],
  ],
  duku: [
    [1495797743, 2.20739, 104.076006],
    [1495797742, 2.20667, 104.075941],
    [1495797739, 2.206371, 104.076088],
    [1495797753, 2.206111, 104.075253],
    [1495797756, 2.206159, 104.075484],
    [1495797752, 2.206112, 104.075741],
    [1495797755, 2.205827, 104.075512],
    [1495797738, 2.205639, 104.076221],
    [900848793, 2.205555, 104.075275],
    [1495797751, 2.205517, 104.075793],
    [900848791, 2.20523, 104.075449],
    [1495797747, 2.205252, 104.07586],
    [1495797746, 2.205042, 104.076086],
    [1495797749, 2.204981, 104.075425],
    [1495797748, 2.204708, 104.075054],
    [1495797750, 2.204768, 104.075498],
    [1495797744, 2.204518, 104.075978],
    [1495797732, 2.204332, 104.076754],
  ],
  south: [
    [1495797731, 2.203361, 104.076536],
    [1495797727, 2.202983, 104.076862],
    [1495797726, 2.202635, 104.077394],
    [1495797718, 2.203382, 104.078993],
    [1495797716, 2.203258, 104.079376],
    [1495797723, 2.20169, 104.07791],
    [1495797722, 2.201496, 104.078068],
    [1495797724, 2.201133, 104.077783],
    [1495797720, 2.200871, 104.078297],
    [1495797712, 2.20162, 104.079209],
    [1495797710, 2.200098, 104.080762],
    [1495797707, 2.200545, 104.081609],
    [1495797704, 2.200291, 104.08206],
  ],
};

// Local east/south offsets in metres. These are illustrative groupings around
// one mapped building per resort. Keep the original catalog pins independent.
const satellites = {
  north: [[-24, 8], [-48, 15], [22, -9], [8, 23]],
  northeast: [[-11, -22], [12, 22], [26, 44], [-14, 18]],
  northwest: [[7, 10]] // Possible adjoining platform, no roof or landing claim.
};
const longHalls = new Set([1495797639, 1495797638, 900848791, 1495797674]);
const colors = [0x975d44, 0x64777a, 0x78604e, 0x88765e];

export function addIslandBuildings(scene, geo, ground) {
  const unit = geo.worldHeight / geo.meta.physHeightM;
  const sites = [];
  for (const [area, rows] of Object.entries(clusters)) {
    for (const [way, lat, lon] of rows) {
      const anchor = geo.latLonToWorld(lat, lon);
      const offsets = way === rows[0][0] ? satellites[area] || [] : [];
      for (const [east, south] of [[0, 0], ...offsets]) {
        const x = anchor.x + east * unit, z = anchor.z + south * unit;
        const platform = area === "northwest" && east !== 0;
        const hall = !east && !south && longHalls.has(way);
        const width = (platform ? 8 : hall ? 20 : 12) * unit;
        const depth = (hall ? 11 : 9) * unit;
        const angle = area === "northwest" ? 1.3 : area === "north" ? 0.3 :
          area === "northeast" ? -1.1 : ((way % 5) - 2) * 0.24;
        const heights = [];
        for (const u of [-0.5, 0, 0.5]) {
          for (const v of [-0.5, 0, 0.5]) {
            heights.push(ground(x + u * width * Math.cos(angle) + v * depth * Math.sin(angle),
              z - u * width * Math.sin(angle) + v * depth * Math.cos(angle)));
          }
        }
        // Sink the foundation just below the low corner. Keep eaves level
        // above the highest sample even on vertically exaggerated slopes.
        const base = Math.min(...heights) - 0.015;
        const top = Math.max(...heights) + (platform ? 0.035 : hall ? 0.21 : 0.16);
        sites.push({ area, way, x, z, width, depth, angle, base, top, platform,
          r: Math.hypot(width, depth) * 0.6 });
      }
    }
  }

  const material = new THREE.MeshToonMaterial();
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, sites.length);
  const hip = new THREE.CylinderGeometry(0.12, Math.SQRT1_2, 1, 4, 1, false, Math.PI / 4);
  const roofs = new THREE.InstancedMesh(hip, material, sites.filter(s => !s.platform).length);
  const part = new THREE.Object3D();
  let roof = 0;
  sites.forEach(({ x, z, base, top, angle, width, depth, platform, way }, i) => {
    part.rotation.y = angle;
    part.position.set(x, (base + top) / 2, z);
    part.scale.set(width, top - base, depth);
    part.updateMatrix();
    walls.setMatrixAt(i, part.matrix);
    walls.setColorAt(i, new THREE.Color(platform ? 0x88674d : 0xe0c69a));
    if (platform) return;
    const rise = depth * 0.65;
    part.position.y = top + rise / 2 - 0.005;
    part.scale.set(width * 1.18, rise, depth * 1.18);
    part.updateMatrix();
    roofs.setMatrixAt(roof, part.matrix);
    roofs.setColorAt(roof++, new THREE.Color(colors[way % colors.length]));
  });
  walls.name = "Island foundations";
  roofs.name = "Island roofs";
  scene.add(walls, roofs);
  return sites;
}
