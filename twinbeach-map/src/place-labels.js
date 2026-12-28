import * as THREE from "three";
import { POI_ICONS } from "./pois.js";
import { placeBeachPlaques, applyBeachPlacement } from "./beach-placement.js";

export function buildPlaceLabels(world) {
  return __PLACE_LABELS__.map(p => {
    const { x, z } = world.latLonToWorld(p.lat, p.lon);
    // Keep offshore references at the original latitude/longitude.
    const target = new THREE.Vector3(x, Math.max(0, world.getYAtXZ(x, z)), z);
    const precision = {
      "reference-area": "Approximate area", "mapped-midpoint": "Approximate midpoint",
      "mapped-point": "Mapped point"
    }[p.precision];
    const desc = p.warning ? "The reference does not identify a building. The location and current operation remain unconfirmed."
      : p.group === "lodging" ? "This area reference does not establish building identity or property boundaries."
      : ["landing", "pier"].includes(p.group) ? "Map reference only. Access and transport services are unverified."
      : "Geographic reference from OpenStreetMap contributors. See Map Credits for source details.";
    return {
      ...p, reference: true, priority: p.group === "lodging" ? 1 : p.overview ? 2 : 12,
      eyebrow: p.warning || (p.unresolved ? precision + " · unverified" : precision),
      pos: target, target, camPos: target.clone().add(new THREE.Vector3(-6, 11, 12)),
      accent: p.unresolved ? "#99582b" : "#32675d", icon: POI_ICONS.village,
      bestMode: "midday", desc, tags: [precision, "OpenStreetMap"]
    };
  });
}

const beaches = new Set(["sunrise-beach", "sunset-beach"]);
const projected = new THREE.Vector3();

function hide(el) {
  el.style.opacity = "0";
  el.style.pointerEvents = "none";
  el.tabIndex = -1;
  el.setAttribute("aria-hidden", "true");
}

export function layoutLabels(pois, pinEls, metrics, camera, controls, activePoi, obstacles) {
  const width = window.innerWidth, height = window.innerHeight;
  // Scale by the visible world span, including the wider portrait field of view.
  const span = 2 * camera.position.distanceTo(controls.target) * Math.tan(camera.fov * Math.PI / 360);
  const beachItems = [], others = [];
  for (const poi of pois) {
    const el = pinEls.get(poi.id);
    const beach = beaches.has(poi.id);
    const major = beach || poi.overview || poi.id === "kampong-duku";
    projected.copy(poi.pos).project(camera);
    const m = metrics.get(poi.id);
    const sx = (1 + projected.x) * width / 2;
    const sy = (1 - projected.y) * height / 2 + (poi.reference || beach ? m.padBottom + m.anchorH / 2 : 0);
    if (Math.abs(projected.z) > 1 || sx <= 8 || sx >= width - 8 || sy <= 4 || sy >= height - 4 ||
        (!major && poi !== activePoi && span > (poi.reference ? 78 : 50))) {
      hide(el);
      continue;
    }
    (beach ? beachItems : others).push({ poi, el, sx, sy });
  }

  // Reserve the two beach cards first, including their anchors and leaders.
  function place(entry) {
    const rect = applyBeachPlacement(entry, activePoi);
    if (!rect) return;
    const { sx, anchorTop, anchorBottom, m, trueSx, trueAnchorY, dotOffset } = entry;
    obstacles.push(rect, { x0: sx - m.anchorW / 2, x1: sx + m.anchorW / 2,
      y0: Math.min(anchorTop, rect.y1), y1: Math.max(anchorBottom, rect.y0) });
    if (Number(dotOffset) > 0.5 && Number.isFinite(trueSx) && Number.isFinite(trueAnchorY)) {
      obstacles.push({ x0: trueSx - 4, x1: trueSx + 4, y0: trueAnchorY - 4, y1: trueAnchorY + 4 });
    }
  }
  const options = { metrics, obstacles, width, height };
  placeBeachPlaques({ ...options, items: beachItems }).forEach(place);

  const rank = ({ poi }) => poi === activePoi ? -1 : poi.id === "kampong-duku" ? 0 : poi.priority;
  others.sort((a, b) => rank(a) - rank(b));
  for (const item of others) {
    const { el, sx, sy, poi } = item;
    const m = metrics.get(poi.id);
    const top = sy - m.padBottom - m.anchorH;
    if (obstacles.some(o => sx > o.x0 - 9 && sx < o.x1 + 9 && sy > o.y0 - 3 && top < o.y1 + 3)) {
      hide(el);
      continue;
    }
    // Prefer keeping other major landmarks clear, especially close resort areas.
    const nearby = poi.overview && poi !== activePoi ? others
      .filter(other => other !== item && other.poi.overview && other.poi.group === "lodging")
      .map(other => {
        const y = other.sy - metrics.get(other.poi.id).padBottom - 5;
        return { x0: other.sx - 6, x1: other.sx + 6, y0: y - 6, y1: y + 6 };
      }) : [];
    const [entry] = placeBeachPlaques({ ...options, obstacles: obstacles.concat(nearby), items: [item] });
    // A clamped card at the screen edge must leave its anchor on the map point.
    entry.baseCenter = sx;
    entry.placement = entry.list.find(c => c.tick <= 36 && !obstacles.some(o =>
      sx >= o.x0 && sx <= o.x1 && Math.min(top, c.rect.y1) < o.y1 && Math.max(sy - m.padBottom, c.rect.y0) > o.y0));
    place(entry);
  }
}
