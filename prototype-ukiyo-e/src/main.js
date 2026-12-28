import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import dem from "./pulau-sibu-dem.json";
import { buildPulauSibuWorld } from "./island.js";
import { buildPois } from "./pois.js";
import { PALETTES } from "./shaders.js";

// Embed mode support (?embed=1 hides large title cartouche)
const params = new URLSearchParams(location.search);
if (params.get("embed") === "1") {
  document.body.classList.add("embed-mode");
}

const container = document.getElementById("sceneRoot");
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.5, 650);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.065;
controls.minDistance = 12;
controls.maxDistance = 215;
controls.minPolarAngle = 0.18;
controls.maxPolarAngle = 1.32;

// Build REAL Pulau Sibu Besar terrain + Ukiyo-e woodblock ocean + hero Twin Beach sanctuary
const world = buildPulauSibuWorld(scene, dem);
const pois = buildPois(world, dem);

// Curated camera presets
const FULL_VIEW = {
  pos: new THREE.Vector3(-42, 92, 118),
  target: new THREE.Vector3(0, 2.0, 2)
};
const HERO_VIEW = {
  pos: new THREE.Vector3(world.heroCenter.x - 24, 24, world.heroCenter.z + 32),
  target: world.heroCenter.clone()
};

// Start on a dramatic 3/4 view showcasing the full real Pulau Sibu boomerang & Twin Beach waist
camera.position.copy(FULL_VIEW.pos);
controls.target.copy(FULL_VIEW.target);
controls.update();

// Smooth cubic-eased camera fly-to
let flyAnim = null;
function flyTo(pos, target, duration = 1.15) {
  flyAnim = {
    startPos: camera.position.clone(),
    endPos: pos.clone(),
    startTarget: controls.target.clone(),
    endTarget: target.clone(),
    elapsed: 0,
    duration
  };
}
controls.addEventListener("start", () => {
  flyAnim = null; // Immediately yield control when the user drags/zooms
});

// Toast helper
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove("show"), 2600);
}

// Time-of-day edition switcher
let currentMode = "midday";
function setMode(mode) {
  if (!PALETTES[mode]) return;
  currentMode = mode;
  world.setMode(mode);
  document.body.dataset.mode = mode;
  document.querySelectorAll("[data-mode-btn]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.modeBtn === mode);
  });
}
document.querySelectorAll("[data-mode-btn]").forEach(btn => {
  btn.addEventListener("click", () => setMode(btn.dataset.modeBtn));
});
setMode("midday");

// Camera preset buttons
document.getElementById("btnFocusHero").addEventListener("click", () => {
  flyTo(HERO_VIEW.pos, HERO_VIEW.target, 1.1);
});
document.getElementById("btnFullIsland").addEventListener("click", () => {
  closeDrawer();
  flyTo(FULL_VIEW.pos, FULL_VIEW.target, 1.15);
});

// Layer toggles
let pinsVisible = true, reefsVisible = true, contoursVisible = true, grainVisible = true;
const toggleBtn = (id, getVal, setVal, label) => {
  const el = document.getElementById(id);
  el.addEventListener("click", () => {
    const next = !getVal();
    setVal(next);
    el.classList.toggle("active", next);
    el.setAttribute("aria-pressed", String(next));
    showToast(`${label}: ${next ? "ON" : "OFF"}`);
  });
};
toggleBtn("togPins", () => pinsVisible, v => {
  pinsVisible = v;
  pinLayer.style.display = v ? "block" : "none";
}, "Hanko Pins");
toggleBtn("togReefs", () => reefsVisible, v => {
  reefsVisible = v;
  world.setReefs(v);
}, "Coral Reefs");
toggleBtn("togContours", () => contoursVisible, v => {
  contoursVisible = v;
  world.setContours(v);
}, "Ink Contours");
toggleBtn("togGrain", () => grainVisible, v => {
  grainVisible = v;
  document.body.classList.toggle("no-grain", !v);
}, "Washi Grain");

// Floating DOM red hanko-seal POI pins
const pinLayer = document.getElementById("pinLayer");
const pinEls = new Map();
let activePoiId = null;

pois.forEach(poi => {
  const btn = document.createElement("button");
  btn.className = "poi-pin";
  btn.type = "button";
  btn.dataset.poiId = poi.id;
  btn.innerHTML = `<span class="poi-seal">${poi.seal}</span><span class="poi-label">${poi.name}</span>`;
  btn.addEventListener("click", e => {
    e.stopPropagation();
    selectPoi(poi);
  });
  pinLayer.appendChild(btn);
  pinEls.set(poi.id, btn);
});

// POI Info Drawer
const drawer = document.getElementById("poiDrawer");
const drawerSeal = document.getElementById("drawerSeal");
const drawerCat = document.getElementById("drawerCat");
const drawerTitle = document.getElementById("drawerTitle");
const drawerDesc = document.getElementById("drawerDesc");
const drawerTags = document.getElementById("drawerTags");
const drawerLightBtn = document.getElementById("drawerLightBtn");
const drawerActionBtn = document.getElementById("drawerActionBtn");

let activePoi = null;
function selectPoi(poi) {
  activePoi = poi;
  activePoiId = poi.id;
  pinEls.forEach((el, id) => el.classList.toggle("active", id === poi.id));

  drawerSeal.textContent = poi.seal;
  drawerCat.textContent = poi.category;
  drawerTitle.textContent = poi.name;
  drawerDesc.textContent = poi.desc;
  drawerTags.innerHTML = poi.tags.map(t => `<span class="drawer-tag">${t}</span>`).join("");

  const modeLabel = { sunrise: "Sunrise", midday: "Midday", sunset: "Sunset", night: "Stargazing" }[poi.bestMode];
  drawerLightBtn.textContent = `View in ${modeLabel} Print`;
  drawer.classList.add("open");

  flyTo(poi.camPos, poi.target, 1.05);
}

function closeDrawer() {
  activePoi = null;
  activePoiId = null;
  pinEls.forEach(el => el.classList.remove("active"));
  drawer.classList.remove("open");
}

document.getElementById("drawerClose").addEventListener("click", closeDrawer);
drawerLightBtn.addEventListener("click", () => {
  if (!activePoi) return;
  setMode(activePoi.bestMode);
  showToast(`Switched edition to ${PALETTES[activePoi.bestMode].label}`);
});
drawerActionBtn.addEventListener("click", () => {
  if (!activePoi) return;
  // Universal website integration hook via postMessage
  try {
    window.parent.postMessage({
      type: "TWINBEACH_POI_ACTION",
      poiId: activePoi.id,
      name: activePoi.name,
      action: activePoi.action
    }, "*");
  } catch { /* standalone */ }
  showToast(`Hook fired: "${activePoi.action}" (ready for website embed)`);
});

// Populate real data meta tooltip
const metaEl = document.getElementById("demMeta");
if (metaEl) {
  metaEl.textContent = `DEM: ${(dem.meta.physWidthM / 1000).toFixed(1)}×${(dem.meta.physHeightM / 1000).toFixed(1)} km · Peak ${dem.meta.maxElevM} m`;
}

// Keyboard shortcuts
document.addEventListener("keydown", e => {
  if (e.key === "Escape") closeDrawer();
  if (e.key === "1") setMode("sunrise");
  if (e.key === "2") setMode("midday");
  if (e.key === "3") setMode("sunset");
  if (e.key === "4") setMode("night");
});

// Resize handler
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Project 3D anchors to DOM pins
const projV = new THREE.Vector3();
function updatePins() {
  if (!pinsVisible) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  for (const poi of pois) {
    const el = pinEls.get(poi.id);
    projV.copy(poi.pos).project(camera);
    const visible = projV.z >= -1 && projV.z <= 1 && projV.x >= -1.1 && projV.x <= 1.1 && projV.y >= -1.1 && projV.y <= 1.1;
    if (!visible) {
      el.style.opacity = "0";
      el.style.pointerEvents = "none";
      continue;
    }
    const sx = (projV.x * 0.5 + 0.5) * w;
    const sy = (-projV.y * 0.5 + 0.5) * h;
    const inSafeFrame = sx > 24 && sx < w - 24 && sy > 36 && sy < h - 24;
    if (!inSafeFrame) {
      el.style.opacity = "0";
      el.style.pointerEvents = "none";
      continue;
    }
    el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)`;
    const dist = camera.position.distanceTo(poi.pos);
    el.style.opacity = poi.id === activePoiId ? "1" : (dist > 190 ? "0.78" : "0.96");
    el.style.pointerEvents = "auto";
    el.style.zIndex = poi.id === activePoiId ? "25" : String(Math.max(1, Math.round(250 - dist)));
  }
}

// Gentle intro zoom-in to showcase the island silhouette immediately
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const elapsed = clock.elapsedTime;

  if (flyAnim) {
    flyAnim.elapsed += dt;
    const u = Math.min(1, flyAnim.elapsed / flyAnim.duration);
    const ease = 1 - Math.pow(1 - u, 3);
    camera.position.lerpVectors(flyAnim.startPos, flyAnim.endPos, ease);
    controls.target.lerpVectors(flyAnim.startTarget, flyAnim.endTarget, ease);
    if (u >= 1) flyAnim = null;
  }

  controls.update();
  world.update(elapsed, dt);
  renderer.render(scene, camera);
  updatePins();
}

// Expose minimal debug hook for automated inspection
window.__TWINBEACH_MAP__ = {
  setMode,
  selectPoiById: (id) => {
    const p = pois.find(x => x.id === id);
    if (p) selectPoi(p);
  },
  focusHero: () => flyTo(HERO_VIEW.pos, HERO_VIEW.target, 0.5),
  fullIsland: () => flyTo(FULL_VIEW.pos, FULL_VIEW.target, 0.5),
  poiIds: pois.map(p => p.id)
};

animate();
