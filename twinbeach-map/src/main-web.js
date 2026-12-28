import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GHIBLI_PALETTES } from "./ghibli-shaders.js";
import { buildGhibliWorld } from "./world.js";
import { buildPois } from "./pois.js";
import { measureOpenPanelObstacles } from "./beach-placement.js";
import { buildPlaceLabels, layoutLabels } from "./place-labels.js";
import { forwardLabelDragsToCanvas } from "./pointer-routing.js";
import { createRenderer, disposeScene } from "./map-graphics.js";

function parseDem(buf) {
  const view = new DataView(buf);
  const metaLen = view.getUint32(0, true);
  const metaBytes = new Uint8Array(buf, 4, metaLen);
  const meta = JSON.parse(new TextDecoder().decode(metaBytes));

  // Align to 2-byte offset after header + meta
  const dataOffset = 4 + metaLen + ((4 + metaLen) % 2);
  const count = meta.cols * meta.rows;
  if (!Number.isSafeInteger(count) || count <= 0 || buf.byteLength !== dataOffset + count * 4) throw new Error("Invalid terrain size");
  const elevQ = new Uint16Array(buf, dataOffset, count);
  const distQ = new Int16Array(buf, dataOffset + count * 2, count);
  return { meta, elevQ, distQ };
}

window.__startTwinBeach = function startMap(scope, terrain) {
  const dem = parseDem(terrain);
  const params = new URLSearchParams(location.search);
  if (params.get("embed") === "1") {
    document.body.classList.add("embed-mode");
  }

  const container = document.getElementById("sceneRoot");
  const renderer = createRenderer(scope);
  const getTargetDpr = () => Math.min(window.devicePixelRatio || 1, window.innerWidth < 780 ? 1.75 : 2);
  renderer.setPixelRatio(getTargetDpr());
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scope.defer(() => disposeScene(scene));
  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.5, 680);

  const controls = new OrbitControls(camera, renderer.domElement);
  scope.defer(() => {
    controls.dispose();
    // OrbitControls r174 installs a temporary keyup listener while Ctrl is held.
    document.removeEventListener("keyup", controls._interceptControlUp, true);
  });
  controls.autoRotate = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.062;
  controls.minDistance = 12;
  controls.maxDistance = 260;
  controls.minPolarAngle = 0.18;
  controls.maxPolarAngle = 1.32;
  controls.screenSpacePanning = false;
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };

  const world = buildGhibliWorld(scene, dem);
  const tour = buildPois(world, dem);
  const references = buildPlaceLabels(world);
  const pois = [...tour, ...references];

  const srStatus = document.getElementById("srStatus");
  function announce(msg) {
    if (!srStatus) return;
    srStatus.textContent = "";
    scope.frame(() => { srStatus.textContent = msg; });
  }

  let flyAnim = null;
  const reducedMotionQuery = typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : { matches: false };
  let reducedMotion = Boolean(reducedMotionQuery.matches);
  function applyReducedMotionState(next) {
    reducedMotion = Boolean(next);
    document.body.classList.toggle("reduced-motion", reducedMotion);
    controls.autoRotate = false;
    controls.enableDamping = !reducedMotion;
    if (reducedMotion) flyAnim = null;
  }
  applyReducedMotionState(reducedMotion);
  if (typeof reducedMotionQuery.addEventListener === "function") {
    scope.listen(reducedMotionQuery, "change", e => applyReducedMotionState(e.matches));
  } else if (typeof reducedMotionQuery.addListener === "function") {
    const onChange = e => applyReducedMotionState(e.matches);
    reducedMotionQuery.addListener(onChange);
    scope.defer(() => reducedMotionQuery.removeListener(onChange));
  }

  const isPortrait = () => window.innerWidth / Math.max(1, window.innerHeight) < 0.85;
  const getFullView = () => isPortrait()
    ? { pos: new THREE.Vector3(-50, 152, 178), target: new THREE.Vector3(0, 0, 2) }
    : { pos: new THREE.Vector3(-42, 84, 114), target: new THREE.Vector3(0, 1.5, 2) };
  // Twin Beach Sanctuary overview: elevated south-west angle that keeps both
  // measured crescents fully in frame on desktop and portrait phones.
  const HERO_VIEW_DIR = new THREE.Vector3(-4, 16, 12).normalize();
  const getHeroView = () => {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const portrait = isPortrait();
    const shortViewport = !portrait && window.innerHeight <= 360;
    const target = world.heroCenter.clone();
    if (portrait) {
      target.add(new THREE.Vector3(-0.6, -0.3, 0.8));
      const dist = Math.min(39, Math.max(32, 18 / Math.max(0.45, aspect)));
      return { pos: target.clone().addScaledVector(HERO_VIEW_DIR, dist), target };
    }
    if (shortViewport) {
      const compact = window.innerWidth < 520;
      const dist = Math.max(29, (compact ? 38 : 32) / Math.max(0.85, aspect));
      // The two-row toolbar and first-use hint leave a shallow strip. Look
      // farther north at a lower angle to fit Sunrise and the west pier.
      if (compact) {
        target.z -= 1;
        const dir = new THREE.Vector3(-3, 6, 12).normalize();
        return { pos: target.clone().addScaledVector(dir, dist), target };
      }
      target.y -= 0.3;
      return { pos: target.clone().addScaledVector(HERO_VIEW_DIR, dist), target };
    }
    target.add(new THREE.Vector3(0.2, -0.3, 0.3));
    return {
      pos: target.clone().addScaledVector(HERO_VIEW_DIR, 21.5),
      target
    };
  };

  function updateCameraForViewport() {
    camera.fov = isPortrait() ? 64 : 40;
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
    controls.maxDistance = isPortrait() ? 290 : 210;
    renderer.setPixelRatio(getTargetDpr());
    renderer.setSize(window.innerWidth, window.innerHeight);
  }

  updateCameraForViewport();
  const initView = getFullView();
  camera.position.copy(initView.pos);
  controls.target.copy(initView.target);
  controls.update();

  // Dismiss mobile gesture onboarding hint on first touch/drag
  const mobileHintEl = document.getElementById("mobileHint");
  const dismissMobileHint = () => {
    if (mobileHintEl && !mobileHintEl.classList.contains("dismissed")) {
      mobileHintEl.classList.add("dismissed");
      uiObstaclesDirty = true;
    }
  };
  scope.listen(renderer.domElement, "pointerdown", dismissMobileHint, { once: true, passive: true });
  scope.listen(renderer.domElement, "touchstart", dismissMobileHint, { once: true, passive: true });

  function flyTo(pos, target, duration = 1.15) {
    const startPos = camera.position.clone();
    const startTarget = controls.target.clone();
    // Discard any residual drag inertia without jumping the displayed camera
    // position or target before starting the flight.
    if (controls.enableDamping) {
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = true;
      camera.position.copy(startPos);
      controls.target.copy(startTarget);
      controls.update();
    }
    if (reducedMotion) {
      flyAnim = null;
      // Clear any stale OrbitControls inertia left over if damping was just disabled.
      controls.update();
      camera.position.copy(pos);
      controls.target.copy(target);
      controls.update();
      return;
    }
    flyAnim = {
      startPos,
      endPos: pos.clone(),
      startTarget,
      endTarget: target.clone(),
      elapsed: 0,
      duration
    };
  }
  const onStart = () => { flyAnim = null; };
  controls.addEventListener("start", onStart);
  scope.defer(() => controls.removeEventListener("start", onStart));

  scope.defer(() => clearTimeout(showToast._t));
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 2600);
  }

  let currentMode = "midday";
  function setMode(mode, { silent = false } = {}) {
    if (!GHIBLI_PALETTES[mode]) return;
    currentMode = mode;
    world.setMode(mode);
    document.body.dataset.mode = mode;
    document.querySelectorAll("[data-mode-btn]").forEach(btn => {
      const isAct = btn.dataset.modeBtn === mode;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-pressed", String(isAct));
    });
    const ed = document.getElementById("editionSubtitle");
    if (ed) ed.textContent = GHIBLI_PALETTES[mode].edition;
    if (!silent) announce(`Lighting switched to ${GHIBLI_PALETTES[mode].label}`);
  }
  document.querySelectorAll("[data-mode-btn]").forEach(btn => {
    scope.listen(btn, "click", () => setMode(btn.dataset.modeBtn));
  });
  setMode(params.get("time") && GHIBLI_PALETTES[params.get("time")] ? params.get("time") : "midday", { silent: true });

  let labelsVisible = true;
  let reefsVisible = true;
  let uiObstaclesDirty = true;

  const btnLocations = document.getElementById("btnLocations");
  const locationsPanel = document.getElementById("locationsPanel");
  const locationsHeading = document.getElementById("locationsHeading");
  const locationsList = document.getElementById("locationsList");
  const locationsClose = document.getElementById("locationsClose");
  const drawerAllLocations = document.getElementById("drawerAllLocations");
  const btnInfo = document.getElementById("btnInfo");
  const infoPanel = document.getElementById("infoPanel");
  const infoHeading = document.getElementById("infoHeading");
  const infoClose = document.getElementById("infoClose");

  scope.listen(document.getElementById("btnHero"), "click", () => {
    closeInfo({ restoreFocus: false });
    closeLocations({ restoreFocus: false });
    closeDrawer({ restoreFocus: false });
    const v = getHeroView();
    flyTo(v.pos, v.target, 1.05);
    announce("Zoomed to Twin Beach Sanctuary");
  });
  scope.listen(document.getElementById("btnIsland"), "click", () => {
    closeInfo({ restoreFocus: false });
    closeLocations({ restoreFocus: false });
    closeDrawer({ restoreFocus: false });
    const v = getFullView();
    flyTo(v.pos, v.target, 1.15);
    announce("Showing full island view");
  });
  scope.listen(document.getElementById("btnTour"), "click", e => {
    const resumeTour = activePoi && !drawer.hidden;
    const startIdx = resumeTour ? (pois.indexOf(activePoi) + 1) % pois.length : 0;
    selectPoi(pois[startIdx], { focusDrawer: e.detail === 0, triggerEl: e.currentTarget });
  });
  scope.listen(document.getElementById("btnReefs"), "click", e => {
    reefsVisible = !reefsVisible;
    world.setReefs(reefsVisible);
    e.currentTarget.classList.toggle("active", reefsVisible);
    e.currentTarget.setAttribute("aria-pressed", String(reefsVisible));
    announce(reefsVisible ? "Reefs layer shown" : "Reefs layer hidden");
  });
  scope.listen(document.getElementById("btnLabels"), "click", e => {
    labelsVisible = !labelsVisible;
    pinLayer.style.display = labelsVisible ? "block" : "none";
    e.currentTarget.classList.toggle("active", labelsVisible);
    e.currentTarget.setAttribute("aria-pressed", String(labelsVisible));
    announce(labelsVisible ? "Map labels shown" : "Map labels hidden");
  });

  const pinLayer = document.getElementById("pinLayer");
  scope.listen(pinLayer, "pointerdown", dismissMobileHint, { once: true, passive: true });
  scope.listen(pinLayer, "pointerdown", e => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const pin = e.target && e.target.closest ? e.target.closest(".plaque-pin") : null;
    if (pin && pin.getAttribute("aria-hidden") !== "true") flyAnim = null;
  }, { capture: true, passive: true });
  scope.defer(forwardLabelDragsToCanvas({ canvas: renderer.domElement }));
  const pinEls = new Map();
  pois.forEach(poi => {
    const btn = document.createElement("button");
    btn.className = "plaque-pin";
    btn.type = "button";
    btn.dataset.poiId = poi.id;
    btn.setAttribute("aria-label", `${poi.name}, ${poi.eyebrow}`);
    btn.innerHTML = `
      <span class="plaque-anchor" style="--ac:${poi.accent}"></span>
      <span class="plaque-tick"></span>
      <span class="plaque-card">
        <span class="plaque-eyebrow">${poi.eyebrow}</span>
        <span class="plaque-title">${poi.name}</span>
      </span>
    `;
    scope.listen(btn, "click", e => {
      e.stopPropagation();
      selectPoi(poi, { focusDrawer: e.detail === 0, triggerEl: btn });
    });
    pinLayer.appendChild(btn);
    pinEls.set(poi.id, btn);
  });

  // Build categorized accessible "All Locations" directory mirroring every POI plaque
  const LOCATION_GROUPS = [
    { label: "Beaches", ids: ["sunrise-beach", "sunset-beach"] },
    { label: "Sanctuary Stays", ids: ["a-frame-chalets", "kampung-chalets"] },
    { label: "Nature & Marine Park", ids: ["turtle-hatchery", "coral-reef", "seagrass-dugong"] },
    { label: "Island places", ids: references.map(p => p.id) },
    { label: "Experiences & Island", ids: ["floating-dining", "kayak-launch", "stargazing", "kampong-duku"] }
  ];
  const poiById = new Map(pois.map(p => [p.id, p]));
  const groupedIds = new Set();
  const locationItemEls = new Map();
  const orderedLocationBtns = [];

  function appendLocationGroup(groupLabel, items) {
    if (!items.length) return;
    const section = document.createElement("section");
    section.className = "locations-group";
    const headingId = `loc-group-${groupLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    section.setAttribute("aria-labelledby", headingId);

    const h3 = document.createElement("h3");
    h3.className = "locations-group-title";
    h3.id = headingId;
    h3.textContent = groupLabel;
    section.appendChild(h3);

    const ul = document.createElement("ul");
    ul.className = "locations-items";
    for (const poi of items) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "location-item";
      btn.dataset.poiId = poi.id;
      btn.innerHTML = `
        <span class="location-item-icon" style="--ac:${poi.accent}" aria-hidden="true">${poi.icon}</span>
        <span class="location-item-text">
          <span class="location-item-name">${poi.name}</span>
          <span class="location-item-eyebrow">${poi.eyebrow}</span>
        </span>
      `;
      scope.listen(btn, "click", () => {
        closeLocations({ restoreFocus: false });
        selectPoi(poi, { focusDrawer: true, triggerEl: btnLocations });
      });
      li.appendChild(btn);
      ul.appendChild(li);
      locationItemEls.set(poi.id, btn);
      orderedLocationBtns.push(btn);
    }
    section.appendChild(ul);
    locationsList.appendChild(section);
  }

  for (const g of LOCATION_GROUPS) {
    const items = g.ids.map(id => poiById.get(id)).filter(Boolean);
    items.forEach(p => groupedIds.add(p.id));
    appendLocationGroup(g.label, items);
  }
  const ungroupedPois = pois.filter(p => !groupedIds.has(p.id));
  appendLocationGroup("More Locations", ungroupedPois);

  let infoOpen = false;
  let locationsOpen = false;
  let lastLocationsTrigger = null;
  let lastDrawerTrigger = null;

  function canRestoreFocus(el) {
    if (!el || !document.contains(el)) return false;
    if (el.hasAttribute("disabled") || el.tabIndex < 0) return false;
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) <= 0.05) return false;
    // The projected label can move or disappear while the camera is flying.
    if (flyAnim && el.classList.contains("plaque-pin")) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function openInfo() {
    closeLocations({ restoreFocus: false });
    closeDrawer({ restoreFocus: false, preserveActive: true });
    infoOpen = true;
    infoPanel.hidden = false;
    infoPanel.classList.add("open");
    btnInfo.setAttribute("aria-expanded", "true");
    btnInfo.classList.add("active");
    dismissMobileHint();
    scope.frame(() => {
      if (infoHeading) infoHeading.focus();
    });
    announce("Map credits and data info opened");
  }

  function closeInfo({ restoreFocus = false } = {}) {
    if (!infoOpen && infoPanel.hidden) return;
    infoOpen = false;
    infoPanel.classList.remove("open");
    infoPanel.hidden = true;
    btnInfo.setAttribute("aria-expanded", "false");
    btnInfo.classList.remove("active");
    if (restoreFocus && btnInfo) btnInfo.focus();
    if (drawer.hidden && activePoi) {
      activePoi = null;
      updateActiveIndicators();
    }
  }

  scope.listen(btnInfo, "click", () => {
    if (infoOpen) closeInfo({ restoreFocus: true });
    else openInfo();
  });
  scope.listen(infoClose, "click", () => closeInfo({ restoreFocus: true }));
  scope.listen(document, "pointerdown", e => {
    if (infoOpen && !infoPanel.contains(e.target) && !btnInfo.contains(e.target)) {
      const onMap = e.target === renderer.domElement;
      // Keep the subsequent mouse press from clearing focus on the canvas.
      if (onMap) e.preventDefault();
      closeInfo({ restoreFocus: onMap });
    }
  });

  function updateActiveIndicators() {
    pinEls.forEach((el, id) => {
      const isAct = Boolean(activePoi && activePoi.id === id);
      el.classList.toggle("active", isAct);
      if (isAct) el.setAttribute("aria-current", "location");
      else el.removeAttribute("aria-current");
    });
    locationItemEls.forEach((el, id) => {
      const isAct = Boolean(activePoi && activePoi.id === id);
      el.classList.toggle("active", isAct);
      if (isAct) el.setAttribute("aria-current", "location");
      else el.removeAttribute("aria-current");
    });
  }

  function openLocations({ triggerEl } = {}) {
    lastLocationsTrigger = triggerEl || btnLocations;
    closeInfo({ restoreFocus: false });
    closeDrawer({ restoreFocus: false, preserveActive: true });
    locationsOpen = true;
    locationsPanel.hidden = false;
    locationsPanel.classList.add("open");
    btnLocations.setAttribute("aria-expanded", "true");
    btnLocations.classList.add("active");
    updateActiveIndicators();
    dismissMobileHint();
    const targetBtn = activePoi ? locationItemEls.get(activePoi.id) : null;
    scope.frame(() => {
      if (targetBtn) targetBtn.focus();
      else if (locationsHeading) locationsHeading.focus();
      else if (orderedLocationBtns[0]) orderedLocationBtns[0].focus();
    });
    announce(`All Locations menu opened, ${pois.length} locations`);
  }

  function closeLocations({ restoreFocus = false } = {}) {
    if (!locationsOpen && locationsPanel.hidden) return;
    locationsOpen = false;
    locationsPanel.classList.remove("open");
    locationsPanel.hidden = true;
    btnLocations.setAttribute("aria-expanded", "false");
    btnLocations.classList.remove("active");
    if (restoreFocus) {
      const tgt = canRestoreFocus(lastLocationsTrigger) ? lastLocationsTrigger : btnLocations;
      if (tgt) tgt.focus();
    }
    if (drawer.hidden && activePoi) {
      activePoi = null;
      updateActiveIndicators();
    }
  }

  scope.listen(btnLocations, "click", () => {
    if (locationsOpen) closeLocations({ restoreFocus: true });
    else openLocations({ triggerEl: btnLocations });
  });
  scope.listen(locationsClose, "click", () => closeLocations({ restoreFocus: true }));
  scope.listen(drawerAllLocations, "click", () => openLocations({ triggerEl: btnLocations }));

  scope.listen(locationsPanel, "keydown", e => {
    const idx = orderedLocationBtns.indexOf(document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx = idx < 0 ? 0 : (idx + 1) % orderedLocationBtns.length;
      orderedLocationBtns[nextIdx].focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx = idx < 0 ? orderedLocationBtns.length - 1 : (idx - 1 + orderedLocationBtns.length) % orderedLocationBtns.length;
      orderedLocationBtns[prevIdx].focus();
    } else if (e.key === "Home" && orderedLocationBtns.length) {
      e.preventDefault();
      orderedLocationBtns[0].focus();
    } else if (e.key === "End" && orderedLocationBtns.length) {
      e.preventDefault();
      orderedLocationBtns[orderedLocationBtns.length - 1].focus();
    }
  });

  const drawer = document.getElementById("poiDrawer");
  const drawerIcon = document.getElementById("drawerIcon");
  const drawerEyebrow = document.getElementById("drawerEyebrow");
  const drawerTitle = document.getElementById("drawerTitle");
  const drawerDesc = document.getElementById("drawerDesc");
  const drawerTags = document.getElementById("drawerTags");
  const drawerLightBtn = document.getElementById("drawerLightBtn");
  const drawerCtaBtn = document.getElementById("drawerCtaBtn");
  const drawerStep = document.getElementById("drawerStep");

  let activePoi = null;
  function selectPoi(poi, { focusDrawer = false, triggerEl = null } = {}) {
    closeInfo({ restoreFocus: false });
    closeLocations({ restoreFocus: false });
    activePoi = poi;
    if (triggerEl) lastDrawerTrigger = triggerEl;
    const idx = pois.indexOf(poi);
    updateActiveIndicators();

    drawerIcon.innerHTML = poi.icon;
    drawerIcon.style.color = poi.accent;
    drawerIcon.style.borderColor = poi.accent;
    drawerEyebrow.textContent = poi.eyebrow;
    drawerTitle.textContent = poi.name;
    drawerDesc.textContent = poi.desc;
    drawerTags.innerHTML = poi.tags.map(t => `<span class="tag">${t}</span>`).join("");
    drawerStep.textContent = `${idx + 1} / ${pois.length}`;
    drawerLightBtn.textContent = `View in ${GHIBLI_PALETTES[poi.bestMode].label}`;
    if (poi.reference && document.activeElement === drawerCtaBtn) drawerTitle.focus();
    drawerCtaBtn.hidden = !!poi.reference;
    drawerCtaBtn.textContent = poi.reference ? "" : `${poi.ctaLabel} →`;
    drawer.hidden = false;
    drawer.classList.add("open");

    dismissMobileHint();
    if (isPortrait()) {
      const target = poi.target.clone();
      target.y -= 3.2; // keep landmark comfortably in upper visible half above bottom sheet
      const offset = poi.camPos.clone().sub(poi.target).multiplyScalar(1.32);
      flyTo(target.clone().add(offset), target, 1.05);
    } else if (window.innerHeight <= 360 && (poi.id === "sunrise-beach" || poi.id === "sunset-beach")) {
      const target = poi.target.clone().lerp(world.heroCenter, 0.35);
      const scale = window.innerWidth < 520 ? 1.55 : 1.3;
      target.y += window.innerWidth < 520 ? 1.9 : 0.7;
      const offset = poi.camPos.clone().sub(poi.target).multiplyScalar(scale);
      flyTo(target.clone().add(offset), target, 1.05);
      if (flyAnim && window.innerWidth < 520) flyAnim.compactBeach = true;
    } else {
      flyTo(poi.camPos, poi.target, 1.05);
    }

    announce(`Selected ${poi.name}, ${poi.eyebrow}`);
    if (focusDrawer && drawerTitle) {
      scope.frame(() => drawerTitle.focus());
    }
  }

  function closeDrawer({ restoreFocus = false, preserveActive = false } = {}) {
    const wasOpen = !drawer.hidden;
    if (!preserveActive) {
      activePoi = null;
      updateActiveIndicators();
    }
    drawer.classList.remove("open");
    drawer.hidden = true;
    if (wasOpen && restoreFocus) {
      // On compact maps the dismissed beach can carry the other dot out from
      // under a pending press. Ease out along the same path, limiting travel
      // to 1% of the current viewing distance for both camera and target.
      if (flyAnim?.compactBeach) {
        const { endPos, endTarget, duration, elapsed } = flyAnim;
        const travel = Math.max(camera.position.distanceTo(endPos), controls.target.distanceTo(endTarget));
        const limit = controls.getDistance() * 0.01;
        if (travel > limit) {
          const fraction = limit / travel;
          flyTo(camera.position.clone().lerp(endPos, fraction),
            controls.target.clone().lerp(endTarget, fraction), duration - elapsed);
        }
      }
      const fallback = canRestoreFocus(lastDrawerTrigger) ? lastDrawerTrigger : btnLocations;
      if (fallback) fallback.focus();
    }
  }

  scope.listen(document.getElementById("drawerClose"), "click", () => closeDrawer({ restoreFocus: true }));
  scope.listen(document.getElementById("tourPrev"), "click", () => {
    const idx = activePoi ? pois.indexOf(activePoi) : 0;
    selectPoi(pois[(idx - 1 + pois.length) % pois.length], { focusDrawer: false });
  });
  scope.listen(document.getElementById("tourNext"), "click", () => {
    const idx = activePoi ? pois.indexOf(activePoi) : -1;
    selectPoi(pois[(idx + 1) % pois.length], { focusDrawer: false });
  });
  scope.listen(drawerLightBtn, "click", () => {
    if (!activePoi) return;
    setMode(activePoi.bestMode);
    showToast(`Switched lighting to ${GHIBLI_PALETTES[activePoi.bestMode].label}`);
  });
  scope.listen(drawerCtaBtn, "click", () => {
    if (!activePoi || activePoi.reference) return;
    try {
      window.parent.postMessage({
        type: "TWINBEACH_POI_ACTION",
        poiId: activePoi.id,
        name: activePoi.name,
        action: activePoi.action
      }, "*");
    } catch { /* standalone */ }
    showToast(`Booking action ready: "${activePoi.name}"`);
  });

  scope.listen(document, "keydown", e => {
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.key === "Escape") {
      if (infoOpen) closeInfo({ restoreFocus: true });
      else if (locationsOpen) closeLocations({ restoreFocus: true });
      else if (!drawer.hidden) closeDrawer({ restoreFocus: true });
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "1") setMode("sunrise");
    if (e.key === "2") setMode("midday");
    if (e.key === "3") setMode("sunset");
    if (e.key === "4") setMode("night");
    if (!locationsOpen && !infoOpen && !drawer.hidden && activePoi && e.key === "ArrowRight") {
      const idx = pois.indexOf(activePoi);
      selectPoi(pois[(idx + 1) % pois.length], { focusDrawer: false });
    }
    if (!locationsOpen && !infoOpen && !drawer.hidden && activePoi && e.key === "ArrowLeft") {
      const idx = pois.indexOf(activePoi);
      selectPoi(pois[(idx - 1 + pois.length) % pois.length], { focusDrawer: false });
    }
  });

  scope.listen(window, "resize", () => {
    updateCameraForViewport();
    uiObstaclesDirty = true;
  });

  const plaqueMetrics = new Map();
  let measuredPlaqueKey = null;
  let uiObstacles = [];

  function measurePlaqueMetrics() {
    const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    const key = `${window.innerWidth <= 780 ? 1 : 0}:${window.innerWidth <= 1024 ? 1 : 0}:${window.innerHeight <= 360 ? 1 : 0}:${coarse ? 1 : 0}`;
    if (measuredPlaqueKey === key && plaqueMetrics.size) return;
    measuredPlaqueKey = key;
    plaqueMetrics.clear();
    pinEls.forEach((el, id) => {
      const wasCollapsed = el.classList.contains("collapsed");
      const previousVisibility = el.style.visibility;
      const anchorEl = el.querySelector(".plaque-anchor");
      const tickEl = el.querySelector(".plaque-tick");
      const cardEl = el.querySelector(".plaque-card");
      if (el.classList.contains("shifted")) {
        el.classList.remove("shifted");
        anchorEl.style.left = ""; anchorEl.style.top = "";
        tickEl.style.left = ""; tickEl.style.top = ""; tickEl.style.height = "";
        cardEl.style.left = ""; cardEl.style.top = "";
      }
      el.classList.remove("collapsed");
      el.style.visibility = "hidden";
      const cs = getComputedStyle(el);
      const cardRect = cardEl.getBoundingClientRect();
      const anchorRect = anchorEl.getBoundingClientRect();
      const tickRect = tickEl.getBoundingClientRect();
      plaqueMetrics.set(id, {
        cardW: cardRect.width,
        cardH: cardRect.height,
        anchorW: anchorRect.width,
        anchorH: anchorRect.height,
        tickH: tickRect.height,
        padTop: parseFloat(cs.paddingTop) || 0,
        padBottom: parseFloat(cs.paddingBottom) || 0,
      });
      if (wasCollapsed) el.classList.add("collapsed");
      el.style.visibility = previousVisibility;
    });
  }

  function measureUiObstacles() {
    if (!uiObstaclesDirty) return uiObstacles;
    uiObstaclesDirty = false;
    uiObstacles = [];
    const selectors = [".crest", ".controls", ".tod-dock", ".hint", "#mobileHint", "#btnInfo"];
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) <= (el === mobileHintEl ? 0 : 0.05)) continue;
      // Dismissal starts the fade. Keep reserving its bounds until the last visible frame.
      if (el === mobileHintEl && el.classList.contains("dismissed")) uiObstaclesDirty = true;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        uiObstacles.push({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
      }
    }
    return uiObstacles;
  }

  function updatePlaques() {
    if (!labelsVisible) return;
    measurePlaqueMetrics();
    layoutLabels(pois, pinEls, plaqueMetrics, camera, controls, activePoi,
      measureUiObstacles().concat(measureOpenPanelObstacles()));
  }

  const clock = new THREE.Clock();
  let animTime = 0;
  let firstFrame = true;

  function animate() {
    scope.frame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    if (!reducedMotion) {
      animTime += dt;
    }

    if (flyAnim && !reducedMotion) {
      flyAnim.elapsed += dt;
      const u = Math.min(1, flyAnim.elapsed / flyAnim.duration);
      const ease = 1 - Math.pow(1 - u, 3);
      camera.position.lerpVectors(flyAnim.startPos, flyAnim.endPos, ease);
      controls.target.lerpVectors(flyAnim.startTarget, flyAnim.endTarget, ease);
      if (u >= 1) flyAnim = null;
    }

    controls.update();
    world.update(animTime, reducedMotion ? 1 : dt);
    renderer.render(scene, camera);
    updatePlaques();

    if (firstFrame) {
      firstFrame = false;
      scope.frame(scope.ready);
    }
  }

  window.__TWINBEACH_MAP__ = {
    setMode,
    selectPoiById: (id) => {
      const p = pois.find(x => x.id === id);
      if (p) selectPoi(p, { focusDrawer: false });
    },
    openLocations: () => openLocations({ triggerEl: btnLocations }),
    closeLocations: () => closeLocations({ restoreFocus: false }),
    openInfo: () => openInfo(),
    closeInfo: () => closeInfo({ restoreFocus: false }),
    isInfoOpen: () => infoOpen,
    focusSanctuary: () => { closeInfo({ restoreFocus: false }); closeLocations({ restoreFocus: false }); closeDrawer({ restoreFocus: false }); const v = getHeroView(); flyTo(v.pos, v.target, 0.8); },
    fullIsland: () => { closeInfo({ restoreFocus: false }); closeLocations({ restoreFocus: false }); closeDrawer({ restoreFocus: false }); const v = getFullView(); flyTo(v.pos, v.target, 0.8); },
    isReducedMotion: () => reducedMotion,
    setReducedMotion: applyReducedMotionState,
    getViewState: () => ({
      position: camera.position.toArray(),
      target: controls.target.toArray(),
      distance: controls.getDistance(),
      azimuth: controls.getAzimuthalAngle(),
      polar: controls.getPolarAngle(),
      flying: Boolean(flyAnim),
      touches: { one: controls.touches.ONE, two: controls.touches.TWO }
    }),
    poiIds: pois.map(p => p.id)
  };

  animate();
};
