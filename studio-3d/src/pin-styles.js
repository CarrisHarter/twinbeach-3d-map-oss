import * as THREE from "three";

export const PIN_FAMILIES = [
  "All",
  "Hospitality",
  "Cartographic",
  "3D Spatial",
  "Craft"
];

export const PIN_STYLES = [
  // Hospitality & Wayfinding
  {
    id: "pin-01-svg-icons",
    num: "01",
    name: "Crisp SVG Icon Badges",
    family: "Hospitality",
    bestPractice: "Universal language-free icons colored by category; labels expand on hover.",
    declutter: false
  },
  {
    id: "pin-02-glass-pills",
    num: "02",
    name: "Frosted Glassmorphism Pills",
    family: "Hospitality",
    bestPractice: "Modern translucent pills with micro-icon + English name and overlap guard.",
    declutter: true
  },
  {
    id: "pin-03-leader-stems",
    num: "03",
    name: "Architectural Leader Stems",
    family: "Hospitality",
    bestPractice: "Hairline vertical stems lift labels cleanly above dense jungle canopy & water.",
    declutter: false
  },
  {
    id: "pin-04-luxury-serif",
    num: "04",
    name: "Luxury Serif Editorial Plaques",
    family: "Hospitality",
    bestPractice: "Warm-ivory Aman/Six Senses plaques with category eyebrow + serif title.",
    declutter: true
  },
  {
    id: "pin-05-micro-dots",
    num: "05",
    name: "Minimalist Category Dots",
    family: "Hospitality",
    bestPractice: "Quiet 12px color dots keep 98% of the 3D artwork unobstructed until hovered.",
    declutter: false
  },

  // Cartographic & Reference
  {
    id: "pin-06-numbered-index",
    num: "06",
    name: "Numbered Index (1–11) + Legend",
    family: "Cartographic",
    bestPractice: "Zero narrow-waist clutter — synced with a clickable bottom-left legend card.",
    declutter: false
  },
  {
    id: "pin-07-teardrop-pins",
    num: "07",
    name: "Classic Teardrop Map Pins",
    family: "Cartographic",
    bestPractice: "Instantly recognizable pin tip pointing to the exact 3D ground coordinate.",
    declutter: false
  },
  {
    id: "pin-08-swiss-crosshairs",
    num: "08",
    name: "Swiss Cartographic Crosshairs",
    family: "Cartographic",
    bestPractice: "Precision '+' target reticles paired with crisp uppercase monospace labels.",
    declutter: true
  },
  {
    id: "pin-09-two-letter-codes",
    num: "09",
    name: "Two-Letter Monogram Codes",
    family: "Cartographic",
    bestPractice: "Compact park-map codes (SR, SS, AF, TH, CR) expanding to full names on hover.",
    declutter: false
  },
  {
    id: "pin-10-zoom-lod",
    num: "10",
    name: "Zoom-LOD Progressive Disclosure",
    family: "Cartographic",
    bestPractice: "Shows 5 macro landmarks zoomed out; reveals all 11 spots as you zoom closer.",
    declutter: true
  },

  // 3D Spatial & Smart Decluttering
  {
    id: "pin-11-sonar-rings",
    num: "11",
    name: "3D Ground Sonar Pulse Rings",
    family: "3D Spatial",
    bestPractice: "Real 3D animated concentric ripples anchored directly on terrain & water.",
    declutter: true
  },
  {
    id: "pin-12-light-beacons",
    num: "12",
    name: "3D Vertical Light Pillars",
    family: "3D Spatial",
    bestPractice: "Translucent 3D beacon needles rising out of each spot with glowing cap orbs.",
    declutter: true
  },
  {
    id: "pin-13-depth-scaled",
    num: "13",
    name: "Perspective Depth-Scaled Pins",
    family: "3D Spatial",
    bestPractice: "Scales and softly fades pins by true 3D camera distance for spatial clarity.",
    declutter: false
  },
  {
    id: "pin-14-collision-declutter",
    num: "14",
    name: "Collision-Aware Auto-Declutter",
    family: "3D Spatial",
    bestPractice: "Priority AABB solver collapses colliding labels to dots dynamically as you orbit.",
    declutter: true
  },
  {
    id: "pin-15-hover-minicards",
    num: "15",
    name: "Interactive Hover Mini-Cards",
    family: "3D Spatial",
    bestPractice: "Clean icon pins that expand into rich teaser preview cards on hover.",
    declutter: false
  },

  // Brand Craft & Accessibility
  {
    id: "pin-16-eco-leaf",
    num: "16",
    name: "Eco-Sanctuary Leaf Badges",
    family: "Craft",
    bestPractice: "Organic leaf-shaped badges in Twin Beach deep teal & warm coastal sand.",
    declutter: false
  },
  {
    id: "pin-17-resort-flags",
    num: "17",
    name: "Resort Wayfinding Pennants",
    family: "Craft",
    bestPractice: "Playful miniature flag pennants on slim timber posts along beaches & coves.",
    declutter: false
  },
  {
    id: "pin-18-wcag-high-contrast",
    num: "18",
    name: "WCAG AAA High-Contrast Pills",
    family: "Craft",
    bestPractice: "Bold dark capsules, crisp halo & large 36px touch target for outdoor glare.",
    declutter: true
  },
  {
    id: "pin-19-bilingual-en-bm",
    num: "19",
    name: "Bilingual English + Bahasa Melayu",
    family: "Craft",
    bestPractice: "Dual-line local hospitality labels (Sunrise Beach / Pantai Terbit) for Johor.",
    declutter: true
  },
  {
    id: "pin-20-proximity-spotlight",
    num: "20",
    name: "Viewport Center Spotlight",
    family: "Craft",
    bestPractice: "Highlights the 3 POIs closest to screen center; keeps the rest quiet & clean.",
    declutter: false
  }
];

export function buildPinMarkup(poi, pinStyleId) {
  const col = poi.catColor;
  switch (pinStyleId) {
    case "pin-02-glass-pills":
    case "pin-14-collision-declutter":
    case "pin-10-zoom-lod":
    case "pin-11-sonar-rings":
    case "pin-12-light-beacons":
    case "pin-13-depth-scaled":
      return `<span class="pm-icon" style="--pc:${col}">${poi.icon}</span><span class="pm-label">${poi.name}</span>`;

    case "pin-03-leader-stems":
      return `<span class="pm-stem-wrap"><span class="pm-label">${poi.name}</span><span class="pm-stem" style="--pc:${col}"></span><span class="pm-ground-dot" style="--pc:${col}"></span></span>`;

    case "pin-04-luxury-serif":
      return `<span class="pm-dot-anchor" style="--pc:${col}"></span><span class="pm-plaque"><span class="pm-eyebrow">${poi.catGroup}</span><span class="pm-serif-title">${poi.name}</span></span>`;

    case "pin-05-micro-dots":
    case "pin-20-proximity-spotlight":
      return `<span class="pm-micro-dot" style="--pc:${col}"></span><span class="pm-label">${poi.name}</span>`;

    case "pin-06-numbered-index":
      return `<span class="pm-num" style="--pc:${col}">${poi.num}</span><span class="pm-label">${poi.name}</span>`;

    case "pin-07-teardrop-pins":
      return `<span class="pm-drop" style="--pc:${col}"><span class="pm-drop-inner">${poi.icon}</span></span><span class="pm-label">${poi.name}</span>`;

    case "pin-08-swiss-crosshairs":
      return `<span class="pm-cross" style="--pc:${col}">+</span><span class="pm-label pm-mono">${poi.index} ${poi.name.toUpperCase()}</span>`;

    case "pin-09-two-letter-codes":
      return `<span class="pm-code" style="--pc:${col}">${poi.code}</span><span class="pm-label">${poi.name}</span>`;

    case "pin-15-hover-minicards":
      return `<span class="pm-icon" style="--pc:${col}">${poi.icon}</span><span class="pm-minicard"><span class="pm-mc-cat" style="color:${col}">${poi.category}</span><span class="pm-mc-title">${poi.name}</span><span class="pm-mc-desc">${poi.shortHighlight}</span><span class="pm-mc-cta">Click to fly in &rarr;</span></span>`;

    case "pin-16-eco-leaf":
      return `<span class="pm-leaf" style="--pc:${col}">${poi.icon}</span><span class="pm-label">${poi.name}</span>`;

    case "pin-17-resort-flags":
      return `<span class="pm-flag-wrap"><span class="pm-flag-pole"></span><span class="pm-flag" style="--pc:${col}">${poi.code}</span></span><span class="pm-label">${poi.name}</span>`;

    case "pin-18-wcag-high-contrast":
      return `<span class="pm-hc-pill"><span class="pm-hc-ico" style="--pc:${col}">${poi.icon}</span><span class="pm-hc-text">${poi.name}</span></span>`;

    case "pin-19-bilingual-en-bm":
      return `<span class="pm-icon" style="--pc:${col}">${poi.icon}</span><span class="pm-bi-label"><strong>${poi.name}</strong><em>${poi.nameBm}</em></span>`;

    case "pin-01-svg-icons":
    default:
      return `<span class="pm-icon" style="--pc:${col}">${poi.icon}</span><span class="pm-label">${poi.name}</span>`;
  }
}

// Builds real 3D animated Sonar Pulse Rings (#11) & Vertical Light Pillars (#12)
export function buildPin3DAnchors(scene, pois, getYAtXZ) {
  const sonarGroup = new THREE.Group();
  const beaconGroup = new THREE.Group();
  const sonarItems = [];
  const beaconItems = [];

  const ringGeo = new THREE.RingGeometry(0.9, 1.32, 32);
  ringGeo.rotateX(-Math.PI / 2);

  const pillarGeo = new THREE.CylinderGeometry(0.14, 0.22, 8.5, 10, 1, true);
  pillarGeo.translate(0, 4.25, 0);
  const orbGeo = new THREE.SphereGeometry(0.45, 12, 12);

  pois.forEach((poi, idx) => {
    const col = new THREE.Color(poi.catColor);
    const groundY = poi.pos.y < 1.1 ? 0.12 : Math.max(0.18, getYAtXZ(poi.pos.x, poi.pos.z) + 0.22);

    // 3D Sonar Pulse (double ring)
    const rMat1 = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
    const rMat2 = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });
    const r1 = new THREE.Mesh(ringGeo, rMat1);
    const r2 = new THREE.Mesh(ringGeo, rMat2);
    r1.position.set(poi.pos.x, groundY, poi.pos.z);
    r2.position.set(poi.pos.x, groundY + 0.03, poi.pos.z);
    sonarGroup.add(r1, r2);
    sonarItems.push({ r1, r2, m1: rMat1, m2: rMat2, phase: idx * 0.55 });

    // 3D Vertical Light Pillar + glowing cap orb
    const pMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false });
    const oMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const pillar = new THREE.Mesh(pillarGeo, pMat);
    const orb = new THREE.Mesh(orbGeo, oMat);
    pillar.position.set(poi.pos.x, groundY, poi.pos.z);
    orb.position.set(poi.pos.x, groundY + 8.6, poi.pos.z);
    beaconGroup.add(pillar, orb);
    beaconItems.push({ orb, pMat, phase: idx * 0.7, baseY: groundY + 8.6 });
  });

  sonarGroup.visible = false;
  beaconGroup.visible = false;
  scene.add(sonarGroup, beaconGroup);

  return {
    setMode: (pinStyleId) => {
      sonarGroup.visible = (pinStyleId === "pin-11-sonar-rings");
      beaconGroup.visible = (pinStyleId === "pin-12-light-beacons");
    },
    update: (elapsed) => {
      if (sonarGroup.visible) {
        for (const s of sonarItems) {
          const t1 = (elapsed * 0.55 + s.phase) % 1;
          const t2 = (elapsed * 0.55 + s.phase + 0.5) % 1;
          s.r1.scale.setScalar(0.6 + t1 * 2.9);
          s.m1.opacity = (1 - t1) * 0.85;
          s.r2.scale.setScalar(0.6 + t2 * 2.9);
          s.m2.opacity = (1 - t2) * 0.7;
        }
      }
      if (beaconGroup.visible) {
        for (const b of beaconItems) {
          b.orb.position.y = b.baseY + Math.sin(elapsed * 2.2 + b.phase) * 0.32;
          b.pMat.opacity = 0.34 + 0.14 * Math.sin(elapsed * 1.8 + b.phase);
        }
      }
    }
  };
}
