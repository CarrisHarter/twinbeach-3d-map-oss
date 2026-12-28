import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import dem from "./pulau-sibu-dem.json";
import { STYLES_3D, TOD_MODIFIERS } from "./styles-config.js";
import {
  createStudioTerrainMaterial,
  createStudioOceanMaterial,
  createStudioSkyMaterial
} from "./shaders.js";
import { buildGeometrySystem } from "./geometries.js";
import { buildPropsAndFoliage } from "./props.js";
import { buildPois } from "./pois.js";
import { PIN_STYLES, PIN_FAMILIES, buildPinMarkup, buildPin3DAnchors } from "./pin-styles.js";

const ART_STORAGE_KEY = "twinbeach_3d_shortlist_v1";
const PIN_STORAGE_KEY = "twinbeach_3d_pin_shortlist_v1";
let shortlist = new Set(JSON.parse(localStorage.getItem(ART_STORAGE_KEY) || "[]"));
let pinShortlist = new Set(JSON.parse(localStorage.getItem(PIN_STORAGE_KEY) || "[]"));

const saveShortlist = () => {
  localStorage.setItem(ART_STORAGE_KEY, JSON.stringify([...shortlist]));
  updateShortlistBtn();
};
const savePinShortlist = () => {
  localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify([...pinShortlist]));
  updateShortlistBtn();
};

if (new URLSearchParams(location.search).get("embed") === "1") {
  document.body.classList.add("embed-mode");
}

// Renderer & Scene
const container = document.getElementById("sceneRoot");
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
const BASE_DPR = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(BASE_DPR);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.5, 650);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.068;
controls.minDistance = 12;
controls.maxDistance = 230;
controls.minPolarAngle = 0.16;
controls.maxPolarAngle = 1.38;

// Sky & Lights
const skyMat = createStudioSkyMaterial();
scene.add(new THREE.Mesh(new THREE.SphereGeometry(370, 32, 20), skyMat));

const hemiLight = new THREE.HemisphereLight(0xf6eed6, 0x2c4f4c, 1.08);
scene.add(hemiLight);
const sunLight = new THREE.DirectionalLight(0xfff4d9, 1.45);
scene.add(sunLight);

// Coastal Distance Field Texture
const { cols, rows } = dem.meta;
const distBytes = new Uint8Array(cols * rows * 4);
for (let i = 0; i < cols * rows; i++) {
  const enc = Math.max(0, Math.min(255, Math.round(((dem.distQ[i] / 10 + 60) / 120) * 255)));
  distBytes[i * 4] = enc; distBytes[i * 4 + 1] = enc; distBytes[i * 4 + 2] = enc; distBytes[i * 4 + 3] = 255;
}
const distTex = new THREE.DataTexture(distBytes, cols, rows, THREE.RGBAFormat);
distTex.flipY = true;
distTex.minFilter = THREE.LinearFilter;
distTex.magFilter = THREE.LinearFilter;
distTex.needsUpdate = true;

const terrainMat = createStudioTerrainMaterial();
const WORLD_H = 140;
const WORLD_W = WORLD_H * (dem.meta.physWidthM / dem.meta.physHeightM);
const oceanMat = createStudioOceanMaterial(distTex, WORLD_W, WORLD_H);

const geomSys = buildGeometrySystem(scene, dem, terrainMat, oceanMat);
const propsSys = buildPropsAndFoliage(scene, dem, geomSys);
const pois = buildPois(geomSys, propsSys, dem);

// Build 3D anchors for #11 Sonar Pulse Rings & #12 Vertical Light Pillars
const pin3DAnchors = buildPin3DAnchors(
  scene,
  pois,
  (x, z) => Math.max(0.2, geomSys.getElevAtXZ(x, z)) * geomSys.baseElevScale
);

// Camera Presets
const FULL_VIEW = { pos: new THREE.Vector3(-42, 86, 114), target: new THREE.Vector3(0, 2.0, 2) };
const HERO_VIEW = { pos: new THREE.Vector3(propsSys.heroCenter.x - 24, 24, propsSys.heroCenter.z + 32), target: propsSys.heroCenter.clone() };
const CUTAWAY_VIEW = {
  pos: new THREE.Vector3(geomSys.waistCenterWorld.x - 44, 22, geomSys.waistCenterWorld.z + 52),
  target: new THREE.Vector3(geomSys.waistCenterWorld.x, -3.5, geomSys.waistCenterWorld.z)
};

camera.position.copy(FULL_VIEW.pos);
controls.target.copy(FULL_VIEW.target);
controls.update();

let flyAnim = null;
function flyTo(pos, target, duration = 0.95) {
  flyAnim = {
    startPos: camera.position.clone(),
    endPos: pos.clone(),
    startTarget: controls.target.clone(),
    endTarget: target.clone(),
    elapsed: 0,
    duration
  };
}
controls.addEventListener("start", () => { flyAnim = null; });

// State
let activeStyle = STYLES_3D[7];
let activePinStyle = PIN_STYLES.find(p => p.id === "pin-14-collision-declutter");
let currentTod = "midday";
let pinsVisible = true, reefsVisible = true, contoursVisible = true, fxVisible = true;
let activeTargets = null;
let activeFamily = "All";
let activePinFamily = "All";
let activeSidebarTab = "pins"; // Open on Pins tab initially so user immediately sees all 20 options!
let activePoi = null;

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove("show"), 2300);
}

// --- Art Style & TOD Blending ---
function computeTargets(style, todKey) {
  const p = style.palette;
  const m = TOD_MODIFIERS[todKey] || TOD_MODIFIERS.midday;
  const s = m.tintStrength;
  const mixHex = (hex, targetCol, k = s) => new THREE.Color(hex).lerp(targetCol, k);
  const darkK = todKey === "night" ? 0.58 : (todKey === "sunset" ? 0.25 : (todKey === "sunrise" ? 0.16 : 0));

  return {
    skyTop: mixHex(p.skyTop, m.skyTopMix, style.id === "style-18-dark-bioluminescent-night" && todKey === "night" ? 0 : s),
    skyHorizon: mixHex(p.skyHorizon, m.skyHorizonMix, style.id === "style-18-dark-bioluminescent-night" && todKey === "night" ? 0 : s),
    sunColor: mixHex(p.sunColor, m.sunTint, Math.min(1, s + 0.18)),
    ambient: mixHex(p.ambient, m.skyHorizonMix, s * 0.65),
    sunDir: m.sunDir.clone(),
    deepSea: mixHex(p.deepSea, new THREE.Color("#091529"), darkK * 0.85),
    midSea: mixHex(p.midSea, todKey === "sunset" ? new THREE.Color("#3f4e6b") : new THREE.Color("#102844"), darkK * 0.72),
    shallowSea: mixHex(p.shallowSea, todKey === "sunset" ? new THREE.Color("#a8826a") : new THREE.Color("#1c4a62"), darkK * 0.7),
    foam: mixHex(p.foam, todKey === "night" ? new THREE.Color("#7df4ea") : (todKey === "sunset" ? new THREE.Color("#ffd8b0") : new THREE.Color(p.foam)), todKey === "midday" ? 0 : 0.7),
    reef: mixHex(p.reef, new THREE.Color("#185c6b"), darkK * 0.6),
    sand: mixHex(p.sand, todKey === "sunset" ? new THREE.Color("#e8a86b") : new THREE.Color("#4e606b"), darkK * 0.68),
    lowland: mixHex(p.lowland, new THREE.Color("#1e3f3c"), darkK * 0.65),
    highland: mixHex(p.highland, new THREE.Color("#142e33"), darkK * 0.65),
    ridge: mixHex(p.ridge, new THREE.Color("#0c1f24"), darkK * 0.65),
    ink: new THREE.Color(p.ink),
    fog: mixHex(p.fog, m.skyHorizonMix, s * 0.8),
    lantern: Math.max(m.lantern, style.id === "style-18-dark-bioluminescent-night" ? 1.4 : (style.id === "style-02-golden-hour-cinematic" ? 0.85 : 0)),
    stars: Math.max(m.stars, style.id === "style-18-dark-bioluminescent-night" ? 1.0 : 0),
    biolum: Math.max(m.biolum * 0.85, style.shader.biolumBoost)
  };
}

function snapColors(t) {
  terrainMat.uniforms.uSunColor.value.copy(t.sunColor);
  terrainMat.uniforms.uAmbient.value.copy(t.ambient);
  terrainMat.uniforms.uSand.value.copy(t.sand);
  terrainMat.uniforms.uLowland.value.copy(t.lowland);
  terrainMat.uniforms.uHighland.value.copy(t.highland);
  terrainMat.uniforms.uRidge.value.copy(t.ridge);
  terrainMat.uniforms.uFoam.value.copy(t.foam);
  terrainMat.uniforms.uInk.value.copy(t.ink);
  terrainMat.uniforms.uFogColor.value.copy(t.fog);
  terrainMat.uniforms.uSunDir.value.copy(t.sunDir);
  oceanMat.uniforms.uDeepSea.value.copy(t.deepSea);
  oceanMat.uniforms.uMidSea.value.copy(t.midSea);
  oceanMat.uniforms.uShallowSea.value.copy(t.shallowSea);
  oceanMat.uniforms.uFoam.value.copy(t.foam);
  oceanMat.uniforms.uReef.value.copy(t.reef);
  oceanMat.uniforms.uInk.value.copy(t.ink);
  oceanMat.uniforms.uFogColor.value.copy(t.fog);
  oceanMat.uniforms.uBiolum.value = t.biolum;
  skyMat.uniforms.uTop.value.copy(t.skyTop);
  skyMat.uniforms.uHorizon.value.copy(t.skyHorizon);
  skyMat.uniforms.uSunColor.value.copy(t.sunColor);
  skyMat.uniforms.uSunDir.value.copy(t.sunDir);
  skyMat.uniforms.uStars.value = t.stars;
  sunLight.position.copy(t.sunDir).multiplyScalar(120);
  sunLight.color.copy(t.sunColor);
  hemiLight.color.copy(t.ambient);
}

function applyStyle(styleId, instantSnap = false) {
  const found = STYLES_3D.find(s => s.id === styleId);
  if (!found) return;
  const prevGeom = activeStyle ? activeStyle.geomMode : null;
  activeStyle = found;

  if (found.overlayMode === "pixel") {
    renderer.setPixelRatio(0.36);
    renderer.domElement.style.imageRendering = "pixelated";
  } else {
    renderer.setPixelRatio(BASE_DPR);
    renderer.domElement.style.imageRendering = "";
  }
  renderer.setSize(window.innerWidth, window.innerHeight);

  document.body.dataset.overlay = fxVisible ? found.overlayMode : "none";
  document.body.dataset.styleId = found.id;

  geomSys.applyGeometryMode(found);
  propsSys.applyPropsStyle(found);

  const sp = found.shader;
  terrainMat.uniforms.uCelSteps.value = sp.celSteps;
  terrainMat.uniforms.uFlatFacets.value = sp.flatFacets;
  terrainMat.uniforms.uContourStep.value = sp.contourStep;
  terrainMat.uniforms.uContourAlpha.value = sp.contourAlpha;
  terrainMat.uniforms.uGrainAmt.value = sp.grainAmt;
  terrainMat.uniforms.uHalftone.value = sp.halftone;
  terrainMat.uniforms.uGlassFresnel.value = sp.glassFresnel;
  terrainMat.uniforms.uRimInk.value = sp.rimInk;
  terrainMat.uniforms.uWoodStepEdge.value = sp.woodStepEdge;
  terrainMat.uniforms.uBeachWidthBoost.value = sp.beachWidthBoost;
  terrainMat.uniforms.uContours.value = contoursVisible ? 1.0 : 0.0;

  oceanMat.uniforms.uWaveStyle.value = sp.waveStyle;
  oceanMat.uniforms.uReefAmt.value = sp.reefAmt;
  oceanMat.uniforms.uGridAmt.value = sp.gridAmt;
  oceanMat.uniforms.uFoamWidth.value = sp.foamWidth;
  oceanMat.uniforms.uReefLayer.value = reefsVisible ? 1.0 : 0.0;

  currentTod = found.defaultTod || "midday";
  document.querySelectorAll("[data-mode-btn]").forEach(b => b.classList.toggle("active", b.dataset.modeBtn === currentTod));

  activeTargets = computeTargets(found, currentTod);
  if (instantSnap) snapColors(activeTargets);

  if (found.geomMode === "cutaway" && prevGeom !== "cutaway") {
    flyTo(CUTAWAY_VIEW.pos, CUTAWAY_VIEW.target, 0.9);
  } else if (prevGeom === "cutaway" && found.geomMode !== "cutaway") {
    flyTo(FULL_VIEW.pos, FULL_VIEW.target, 0.9);
  }

  document.getElementById("artActiveNum").textContent = `#${found.num}`;
  document.getElementById("artActiveName").textContent = found.name;
  document.getElementById("artActiveMeta").textContent = `${found.family} · ${found.geomMode.toUpperCase()} · ${found.payload}`;
  updateActiveStarBtns();
  renderArtList();
  history.replaceState(null, "", `#${found.id}`);
}

function setMode(todKey) {
  if (!TOD_MODIFIERS[todKey]) return;
  currentTod = todKey;
  document.querySelectorAll("[data-mode-btn]").forEach(b => b.classList.toggle("active", b.dataset.modeBtn === todKey));
  activeTargets = computeTargets(activeStyle, currentTod);
}
document.querySelectorAll("[data-mode-btn]").forEach(btn => {
  btn.addEventListener("click", () => setMode(btn.dataset.modeBtn));
});

// --- POI Pins Engine (20 Best-Practice Techniques) ---
const pinLayer = document.getElementById("pinLayer");
const pinEls = new Map();
const indexLegend = document.getElementById("indexLegend");
const lodHint = document.getElementById("lodHint");

function rebuildPinDOM() {
  pinLayer.innerHTML = "";
  pinEls.clear();
  pois.forEach(poi => {
    const btn = document.createElement("button");
    btn.className = "poi-pin" + (activePoi && activePoi.id === poi.id ? " active" : "");
    btn.type = "button";
    btn.dataset.poiId = poi.id;
    btn.setAttribute("aria-label", `${poi.name} (${poi.category})`);
    btn.innerHTML = buildPinMarkup(poi, activePinStyle.id);
    btn.addEventListener("click", e => { e.stopPropagation(); selectPoi(poi); });
    pinLayer.appendChild(btn);
    pinEls.set(poi.id, btn);
  });
}

// Build clickable bottom-left numbered legend card (shown in pin-06-numbered-index)
function buildLegend() {
  indexLegend.innerHTML = `<div class="leg-title">Pulau Sibu Index (Click to Fly)</div>` +
    pois.map(p => `<button class="leg-row" data-leg-id="${p.id}"><span class="leg-num" style="background:${p.catColor}">${p.num}</span><span>${p.name}</span></button>`).join("");
  indexLegend.querySelectorAll(".leg-row").forEach(btn => {
    btn.addEventListener("click", () => {
      const p = pois.find(x => x.id === btn.dataset.legId);
      if (p) selectPoi(p);
    });
  });
}
buildLegend();

function applyPinStyle(pinStyleId) {
  const found = PIN_STYLES.find(p => p.id === pinStyleId);
  if (!found) return;
  activePinStyle = found;
  document.body.dataset.pinStyle = found.id;
  pin3DAnchors.setMode(found.id);
  indexLegend.classList.toggle("visible", found.id === "pin-06-numbered-index" && pinsVisible);
  rebuildPinDOM();

  document.getElementById("pinActiveNum").textContent = `#${found.num}`;
  document.getElementById("pinActiveName").textContent = found.name;
  document.getElementById("pinActiveMeta").textContent = found.bestPractice;
  updateActiveStarBtns();
  renderPinList();
}

// --- Left Sidebar Tabs & Lists ---
function setSidebarTab(tab) {
  activeSidebarTab = tab;
  document.querySelectorAll("[data-side-tab]").forEach(b => b.classList.toggle("active", b.dataset.sideTab === tab));
  document.getElementById("sidePanelArt").classList.toggle("active", tab === "art");
  document.getElementById("sidePanelPins").classList.toggle("active", tab === "pins");
}
document.querySelectorAll("[data-side-tab]").forEach(btn => {
  btn.addEventListener("click", () => setSidebarTab(btn.dataset.sideTab));
});

// Art Family Filters & List
const artFamWrap = document.getElementById("artFamilyStrip");
["All", "Realistic & Architectural", "Painterly & Illustrated", "Stylized Game & Diorama", "Tactile Craft & Retro", "Editorial, Luxury & Data"].forEach(fam => {
  const b = document.createElement("button");
  b.className = "fam-pill" + (fam === "All" ? " active" : "");
  b.textContent = fam === "All" ? "All 20" : fam.split(" ")[0];
  b.title = fam;
  b.addEventListener("click", () => {
    activeFamily = fam;
    artFamWrap.querySelectorAll(".fam-pill").forEach(x => x.classList.toggle("active", x === b));
    renderArtList();
  });
  artFamWrap.appendChild(b);
});

function renderArtList() {
  const listEl = document.getElementById("artStyleList");
  const filtered = activeFamily === "All" ? STYLES_3D : STYLES_3D.filter(s => s.family === activeFamily);
  listEl.innerHTML = "";
  filtered.forEach(s => {
    const row = document.createElement("div");
    row.className = "style-item" + (s.id === activeStyle.id ? " active" : "");
    const dots = [s.palette.deepSea, s.palette.shallowSea, s.palette.sand, s.palette.lowland]
      .map(c => `<span class="swatch-dot" style="background:${c}"></span>`).join("");
    const starred = shortlist.has(s.id);
    row.innerHTML = `
      <div class="si-top">
        <span class="si-num">#${s.num}</span>
        <span class="si-name">${s.name}</span>
        <button class="si-star ${starred ? "on" : ""}" title="Shortlist art style">${starred ? "★" : "☆"}</button>
      </div>
      <div class="si-sub"><span class="dots">${dots}</span><span class="si-tag">${s.geomMode}</span></div>
    `;
    row.addEventListener("click", () => applyStyle(s.id));
    row.querySelector(".si-star").addEventListener("click", e => {
      e.stopPropagation();
      shortlist.has(s.id) ? shortlist.delete(s.id) : shortlist.add(s.id);
      saveShortlist();
      updateActiveStarBtns();
      renderArtList();
    });
    listEl.appendChild(row);
  });
}

// Pin Family Filters & List
const pinFamWrap = document.getElementById("pinFamilyStrip");
PIN_FAMILIES.forEach(fam => {
  const b = document.createElement("button");
  b.className = "fam-pill" + (fam === "All" ? " active" : "");
  b.textContent = fam === "All" ? "All 20" : fam;
  b.addEventListener("click", () => {
    activePinFamily = fam;
    pinFamWrap.querySelectorAll(".fam-pill").forEach(x => x.classList.toggle("active", x === b));
    renderPinList();
  });
  pinFamWrap.appendChild(b);
});

function renderPinList() {
  const listEl = document.getElementById("pinStyleList");
  const filtered = activePinFamily === "All" ? PIN_STYLES : PIN_STYLES.filter(p => p.family === activePinFamily);
  listEl.innerHTML = "";
  filtered.forEach(p => {
    const row = document.createElement("div");
    row.className = "style-item" + (p.id === activePinStyle.id ? " active" : "");
    const starred = pinShortlist.has(p.id);
    row.innerHTML = `
      <div class="si-top">
        <span class="si-num">#${p.num}</span>
        <span class="si-name">${p.name}</span>
        <button class="si-star ${starred ? "on" : ""}" title="Shortlist pin style">${starred ? "★" : "☆"}</button>
      </div>
      <div class="si-desc">${p.bestPractice}</div>
      <div class="si-sub"><span class="si-tag">${p.family}</span>${p.declutter ? `<span class="si-pill">Auto-Declutter</span>` : ""}</div>
    `;
    row.addEventListener("click", () => applyPinStyle(p.id));
    row.querySelector(".si-star").addEventListener("click", e => {
      e.stopPropagation();
      pinShortlist.has(p.id) ? pinShortlist.delete(p.id) : pinShortlist.add(p.id);
      savePinShortlist();
      updateActiveStarBtns();
      renderPinList();
    });
    listEl.appendChild(row);
  });
}

function updateActiveStarBtns() {
  const aBtn = document.getElementById("btnStarArt");
  const aOn = shortlist.has(activeStyle.id);
  aBtn.textContent = aOn ? "★" : "☆";
  aBtn.classList.toggle("on", aOn);

  const pBtn = document.getElementById("btnStarPin");
  const pOn = pinShortlist.has(activePinStyle.id);
  pBtn.textContent = pOn ? "★" : "☆";
  pBtn.classList.toggle("on", pOn);
}

function updateShortlistBtn() {
  const total = shortlist.size + pinShortlist.size;
  const b = document.getElementById("btnCopyShortlist");
  b.textContent = `Copy ★ Picks (${shortlist.size} art · ${pinShortlist.size} pin)`;
  b.disabled = total === 0;
}

document.getElementById("btnStarArt").addEventListener("click", () => {
  shortlist.has(activeStyle.id) ? shortlist.delete(activeStyle.id) : shortlist.add(activeStyle.id);
  saveShortlist(); updateActiveStarBtns(); renderArtList();
  showToast(shortlist.has(activeStyle.id) ? "Art style shortlisted ★" : "Art style removed");
});
document.getElementById("btnStarPin").addEventListener("click", () => {
  pinShortlist.has(activePinStyle.id) ? pinShortlist.delete(activePinStyle.id) : pinShortlist.add(activePinStyle.id);
  savePinShortlist(); updateActiveStarBtns(); renderPinList();
  showToast(pinShortlist.has(activePinStyle.id) ? "Pin style shortlisted ★" : "Pin style removed");
});

document.getElementById("btnCopyShortlist").addEventListener("click", async () => {
  const lines = ["### Twin Beach Sanctuary — Shortlisted 3D Map Picks"];
  const arts = STYLES_3D.filter(s => shortlist.has(s.id));
  const pins = PIN_STYLES.filter(p => pinShortlist.has(p.id));
  if (arts.length) {
    lines.push("\n**Art Styles:**");
    arts.forEach(s => lines.push(`- **#${s.num} ${s.name}** (${s.geomMode}, ${s.payload})`));
  }
  if (pins.length) {
    lines.push("\n**Pin / Label Styles:**");
    pins.forEach(p => lines.push(`- **#${p.num} ${p.name}** (${p.family}) — *${p.bestPractice}*`));
  }
  const md = lines.join("\n");
  try { await navigator.clipboard.writeText(md); } catch {
    const ta = document.createElement("textarea"); ta.value = md; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
  }
  showToast("Copied shortlisted Art & Pin picks!");
});

const stepArt = (dir) => {
  const i = STYLES_3D.findIndex(s => s.id === activeStyle.id);
  applyStyle(STYLES_3D[(i + dir + STYLES_3D.length) % STYLES_3D.length].id);
};
const stepPin = (dir) => {
  const i = PIN_STYLES.findIndex(p => p.id === activePinStyle.id);
  applyPinStyle(PIN_STYLES[(i + dir + PIN_STYLES.length) % PIN_STYLES.length].id);
};
document.getElementById("btnPrevStyle").addEventListener("click", () => stepArt(-1));
document.getElementById("btnNextStyle").addEventListener("click", () => stepArt(1));
document.getElementById("btnPrevPin").addEventListener("click", () => stepPin(-1));
document.getElementById("btnNextPin").addEventListener("click", () => stepPin(1));
document.getElementById("btnToggleDrawer").addEventListener("click", () => document.body.classList.toggle("picker-collapsed"));

// Camera & Layer Toggles
document.getElementById("btnFocusHero").addEventListener("click", () => {
  if (activeStyle.geomMode === "cutaway") flyTo(CUTAWAY_VIEW.pos, CUTAWAY_VIEW.target, 0.9);
  else flyTo(HERO_VIEW.pos, HERO_VIEW.target, 1.0);
});
document.getElementById("btnFullIsland").addEventListener("click", () => {
  closePoiDrawer();
  if (activeStyle.geomMode === "cutaway") flyTo(CUTAWAY_VIEW.pos, CUTAWAY_VIEW.target, 0.9);
  else flyTo(FULL_VIEW.pos, FULL_VIEW.target, 1.05);
});
const bindToggle = (id, getV, setV) => {
  const el = document.getElementById(id);
  el.addEventListener("click", () => {
    const next = !getV(); setV(next);
    el.classList.toggle("active", next);
  });
};
bindToggle("togPins", () => pinsVisible, v => {
  pinsVisible = v;
  pinLayer.style.display = v ? "block" : "none";
  indexLegend.classList.toggle("visible", v && activePinStyle.id === "pin-06-numbered-index");
});
bindToggle("togReefs", () => reefsVisible, v => { reefsVisible = v; oceanMat.uniforms.uReefLayer.value = v ? 1.0 : 0.0; });
bindToggle("togContours", () => contoursVisible, v => { contoursVisible = v; terrainMat.uniforms.uContours.value = v ? 1.0 : 0.0; });
bindToggle("togFx", () => fxVisible, v => { fxVisible = v; document.body.dataset.overlay = v ? activeStyle.overlayMode : "none"; });

// POI Info Drawer
const poiDrawer = document.getElementById("poiDrawer");
function selectPoi(poi) {
  activePoi = poi;
  pinEls.forEach((el, id) => el.classList.toggle("active", id === poi.id));
  indexLegend.querySelectorAll(".leg-row").forEach(el => el.classList.toggle("active", el.dataset.legId === poi.id));

  const iconEl = document.getElementById("drawerSeal");
  iconEl.innerHTML = poi.icon;
  iconEl.style.background = poi.catColor;
  document.getElementById("drawerCat").textContent = poi.category;
  document.getElementById("drawerTitle").textContent = poi.name;
  document.getElementById("drawerDesc").textContent = poi.desc;
  document.getElementById("drawerTags").innerHTML = poi.tags.map(t => `<span class="drawer-tag">${t}</span>`).join("");
  document.getElementById("drawerLightBtn").textContent = `View in ${TOD_MODIFIERS[poi.bestMode].label}`;
  poiDrawer.classList.add("open");
  flyTo(poi.camPos, poi.target, 0.95);
}
function closePoiDrawer() {
  activePoi = null;
  pinEls.forEach(el => el.classList.remove("active"));
  indexLegend.querySelectorAll(".leg-row").forEach(el => el.classList.remove("active"));
  poiDrawer.classList.remove("open");
}
document.getElementById("drawerClose").addEventListener("click", closePoiDrawer);
document.getElementById("drawerLightBtn").addEventListener("click", () => activePoi && setMode(activePoi.bestMode));
document.getElementById("drawerActionBtn").addEventListener("click", () => {
  if (!activePoi) return;
  try { window.parent.postMessage({ type: "TWINBEACH_POI_ACTION", poiId: activePoi.id, action: activePoi.action }, "*"); } catch {}
  showToast(`Hook fired: "${activePoi.action}"`);
});

// Keyboard shortcuts
document.addEventListener("keydown", e => {
  if (e.key === "Escape") closePoiDrawer();
  if (e.key === "[") stepArt(-1);
  if (e.key === "]") stepArt(1);
  if (e.key === ",") stepPin(-1);
  if (e.key === ".") stepPin(1);
  if (e.key === "1") setMode("sunrise");
  if (e.key === "2") setMode("midday");
  if (e.key === "3") setMode("sunset");
  if (e.key === "4") setMode("night");
});

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Smooth color lerp
function lerpTargets(dt) {
  if (!activeTargets) return;
  const a = Math.min(1, dt * 4.5);
  const t = activeTargets;
  terrainMat.uniforms.uSunColor.value.lerp(t.sunColor, a);
  terrainMat.uniforms.uAmbient.value.lerp(t.ambient, a);
  terrainMat.uniforms.uSand.value.lerp(t.sand, a);
  terrainMat.uniforms.uLowland.value.lerp(t.lowland, a);
  terrainMat.uniforms.uHighland.value.lerp(t.highland, a);
  terrainMat.uniforms.uRidge.value.lerp(t.ridge, a);
  terrainMat.uniforms.uFoam.value.lerp(t.foam, a);
  terrainMat.uniforms.uInk.value.lerp(t.ink, a);
  terrainMat.uniforms.uFogColor.value.lerp(t.fog, a);
  terrainMat.uniforms.uSunDir.value.lerp(t.sunDir, a).normalize();
  oceanMat.uniforms.uDeepSea.value.lerp(t.deepSea, a);
  oceanMat.uniforms.uMidSea.value.lerp(t.midSea, a);
  oceanMat.uniforms.uShallowSea.value.lerp(t.shallowSea, a);
  oceanMat.uniforms.uFoam.value.lerp(t.foam, a);
  oceanMat.uniforms.uReef.value.lerp(t.reef, a);
  oceanMat.uniforms.uInk.value.lerp(t.ink, a);
  oceanMat.uniforms.uFogColor.value.lerp(t.fog, a);
  oceanMat.uniforms.uBiolum.value += (t.biolum - oceanMat.uniforms.uBiolum.value) * a;
  skyMat.uniforms.uTop.value.lerp(t.skyTop, a);
  skyMat.uniforms.uHorizon.value.lerp(t.skyHorizon, a);
  skyMat.uniforms.uSunColor.value.lerp(t.sunColor, a);
  skyMat.uniforms.uSunDir.value.copy(terrainMat.uniforms.uSunDir.value);
  skyMat.uniforms.uStars.value += (t.stars - skyMat.uniforms.uStars.value) * a;
  sunLight.position.copy(terrainMat.uniforms.uSunDir.value).multiplyScalar(120);
  sunLight.color.lerp(t.sunColor, a);
  hemiLight.color.lerp(t.ambient, a);
}

// --- Real-Time Smart Pin Projection (Collision Declutter + Zoom-LOD + Depth Scale + Spotlight) ---
const projV = new THREE.Vector3();
function updatePins() {
  if (!pinsVisible) {
    lodHint.classList.remove("visible");
    return;
  }
  const w = window.innerWidth, h = window.innerHeight;
  const isCut = activeStyle.geomMode === "cutaway";
  const camDist = camera.position.distanceTo(controls.target);
  const ps = activePinStyle;
  const isLod = (ps.id === "pin-10-zoom-lod");
  const isLodFar = isLod && camDist > 92;
  lodHint.classList.toggle("visible", isLodFar);

  // Project all candidates first
  const projected = [];
  for (const poi of pois) {
    const el = pinEls.get(poi.id);
    if (!el) continue;
    if (isCut && (poi.id === "kampong-duku" || poi.id === "stargazing")) {
      el.style.opacity = "0"; el.style.pointerEvents = "none"; continue;
    }
    if (isLodFar && poi.tier > 1) {
      el.style.opacity = "0"; el.style.pointerEvents = "none"; continue;
    }
    projV.copy(poi.pos).project(camera);
    const sx = (projV.x * 0.5 + 0.5) * w;
    const sy = (-projV.y * 0.5 + 0.5) * h;
    const ok = projV.z >= -1 && projV.z <= 1 && sx > 20 && sx < w - 20 && sy > 24 && sy < h - 20;
    if (!ok) {
      el.style.opacity = "0"; el.style.pointerEvents = "none"; continue;
    }
    const dist = camera.position.distanceTo(poi.pos);
    const centerDist = Math.hypot(sx - w * 0.54, sy - h * 0.5);
    projected.push({ poi, el, sx, sy, dist, centerDist });
  }

  // Spotlight ranking for #20 Viewport Center Spotlight
  const spotlightIds = new Set();
  if (ps.id === "pin-20-proximity-spotlight") {
    projected.slice().sort((a, b) => a.centerDist - b.centerDist).slice(0, 3).forEach(item => spotlightIds.add(item.poi.id));
  }

  // Collision-aware AABB decluttering sorted by priority
  const placedBoxes = [];
  const sorted = projected.slice().sort((a, b) => a.poi.priority - b.poi.priority);

  for (const item of sorted) {
    const { poi, el, sx, sy, dist } = item;
    let scale = 1.0;
    let alpha = 1.0;

    if (ps.id === "pin-13-depth-scaled") {
      scale = Math.max(0.68, Math.min(1.24, 96 / Math.max(20, dist)));
      alpha = Math.max(0.62, Math.min(1.0, 1.35 - dist / 240));
    } else if (ps.id === "pin-20-proximity-spotlight") {
      const lit = spotlightIds.has(poi.id) || (activePoi && activePoi.id === poi.id);
      el.classList.toggle("spotlight", lit);
      alpha = lit ? 1.0 : 0.6;
    }

    if (ps.declutter) {
      const estW = (ps.id === "pin-19-bilingual-en-bm" ? 168 : (ps.id === "pin-04-luxury-serif" ? 150 : 142)) * scale;
      const estH = (ps.id === "pin-19-bilingual-en-bm" || ps.id === "pin-04-luxury-serif" ? 38 : 28) * scale;
      const box = { x0: sx - 12, y0: sy - estH - 4, x1: sx + estW - 12, y1: sy + 4 };
      const collides = !(activePoi && activePoi.id === poi.id) && placedBoxes.some(b =>
        !(box.x1 < b.x0 || box.x0 > b.x1 || box.y1 < b.y0 || box.y0 > b.y1)
      );
      el.classList.toggle("collapsed", collides);
      if (!collides) placedBoxes.push(box);
      else placedBoxes.push({ x0: sx - 14, y0: sy - 26, x1: sx + 14, y1: sy + 2 });
    } else {
      el.classList.remove("collapsed");
    }

    el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%) scale(${scale.toFixed(3)})`;
    el.style.opacity = activePoi && activePoi.id === poi.id ? "1" : alpha.toFixed(2);
    el.style.pointerEvents = "auto";
    el.style.zIndex = activePoi && activePoi.id === poi.id ? "26" : String(Math.max(1, Math.round(250 - dist)));
  }
}

// Init
const urlParams = new URLSearchParams(location.search);
const hashId = location.hash ? location.hash.slice(1) : "";
const initArtId = STYLES_3D.some(s => s.id === hashId) ? hashId : "style-08-ukiyo-e-woodblock";
const initPinId = PIN_STYLES.some(p => p.id === urlParams.get("pin")) ? urlParams.get("pin") : "pin-14-collision-declutter";

updateShortlistBtn();
applyStyle(initArtId, true);
applyPinStyle(initPinId);
setSidebarTab("pins");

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
  lerpTargets(dt);
  terrainMat.uniforms.uTime.value = elapsed;
  oceanMat.uniforms.uTime.value = elapsed;
  skyMat.uniforms.uTime.value = elapsed;
  geomSys.updateGeometries(elapsed, activeStyle.geomMode);
  propsSys.updateProps(elapsed, activeTargets ? activeTargets.lantern : 0, dt);
  pin3DAnchors.update(elapsed);
  renderer.render(scene, camera);
  updatePins();
}

window.__TWINBEACH_STUDIO__ = {
  styleIds: STYLES_3D.map(s => s.id),
  pinStyleIds: PIN_STYLES.map(p => p.id),
  setStyle: (id, snap = true) => applyStyle(id, snap),
  setPinStyle: (id) => applyPinStyle(id),
  setMode,
  getActiveStyle: () => activeStyle.id,
  getActivePinStyle: () => activePinStyle.id
};

animate();
