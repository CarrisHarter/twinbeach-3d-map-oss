import * as THREE from "three";
import { TESTED_BEACH_PINS } from "./locations.js";

export const POI_ICONS = {
  sunrise: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4"/><path d="M5.2 9.2l2.1 2.1"/><path d="M18.8 9.2l-2.1 2.1"/><path d="M4 18h16"/><path d="M7 18a5 5 0 0 1 10 0"/><path d="M8 22h8"/></svg>`,
  sunset: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10V6"/><path d="M5.2 10.2l2.1 2.1"/><path d="M18.8 10.2l-2.1 2.1"/><path d="M3 18h18"/><path d="M7 18a5 5 0 0 1 10 0"/></svg>`,
  aframe: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3L3 20h18L12 3z"/><path d="M12 12l-3.5 8"/><path d="M12 12l3.5 8"/></svg>`,
  kampung: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v7h14v-7"/><path d="M7 17v4"/><path d="M17 17v4"/></svg>`,
  turtle: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="13" rx="5.5" ry="6.5"/><circle cx="12" cy="4.2" r="2"/><path d="M6.8 9.5L3.5 8"/><path d="M17.2 9.5l3.3-1.5"/><path d="M7 17l-2.8 2"/><path d="M17 17l2.8 2"/></svg>`,
  coral: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21v-8"/><path d="M12 13c0-3-2-5-4-7"/><path d="M12 13c0-3 2-5 4-7"/><path d="M6 21h12"/></svg>`,
  seagrass: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 20c0-4 2-7 1-11"/><path d="M12 20c0-5 2-9 0-15"/><path d="M17 20c0-4-1.5-7 0-11"/></svg>`,
  dining: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13h16"/><path d="M7 13v-1a5 5 0 0 1 10 0v1"/><path d="M3 17c2-1.2 4 1.2 6 0s4 1.2 6 0 4 1.2 6 0"/></svg>`,
  kayak: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 15c5-4 13-4 18 0-5 4-13 4-18 0z"/><path d="M6 6l12 12"/></svg>`,
  stars: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/></svg>`,
  village: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13l5-4 5 4"/><path d="M5.5 12v7h7v-7"/><path d="M13 14l4-3 4 3"/><path d="M14 13.5V19h6v-5.5"/></svg>`
};

export function buildPois(world, dem) {
  const { gridToWorld, latLonToWorld, getYAtXZ, spots } = world;
  const {
    westX, eastX, waistZ, spanX,
    diningPos, hatcheryPos, dukuWorld,
    aFrameSpots, kampungSpots,
    coralReefPos, seagrassPos, kayakLaunchPos
  } = spots;
  const peakWorld = gridToWorld(dem.meta.anchors.peak.r, dem.meta.anchors.peak.c);

  const ll = (lat, lon) => latLonToWorld(lat, lon);
  const spotPin = (spot, up = 1.5) => new THREE.Vector3(
    spot.x, getYAtXZ(spot.x, spot.z) + up, spot.z
  );

  // Active beach pins sit in the mapped dry sand strip, measured inland from
  // the nearest mapped waterline: Sunrise ~16 m of ~33 m sand, Sunset ~11 m
  // of ~18 m sand (staying clear of the waterline's residual mesh shift and
  // the landward sand boundary). Keep ids, order and label layout unchanged.
  const sunrisePin = ll(TESTED_BEACH_PINS.sunrise[0], TESTED_BEACH_PINS.sunrise[1]);
  const sunsetPin = ll(TESTED_BEACH_PINS.sunset[0], TESTED_BEACH_PINS.sunset[1]);
  const aFramePin = spotPin(aFrameSpots[1], 1.6);
  const kampungPin = spotPin(kampungSpots[0], 1.6);
  const hatcheryPin = new THREE.Vector3(
    hatcheryPos.x + 0.25,
    getYAtXZ(hatcheryPos.x, hatcheryPos.z) + 1.5,
    hatcheryPos.z + 0.25
  );

  return [
    {
      id: "sunrise-beach",
      eyebrow: "East Coast",
      name: "Sunrise Beach",
      accent: "#d97b43",
      priority: 1,
      icon: POI_ICONS.sunrise,
      bestMode: "sunrise",
      ctaLabel: "Explore Dawn Experiences",
      action: "explore_sunrise_beach",
      pos: new THREE.Vector3(sunrisePin.x, getYAtXZ(sunrisePin.x, sunrisePin.z), sunrisePin.z),
      camPos: new THREE.Vector3(eastX + 12.5, 12, waistZ - 10.5),
      target: new THREE.Vector3(eastX - 0.9, 1.1, waistZ - 0.5),
      desc: "An expansive east-facing white-sand crescent meeting the South China Sea at first light. Ideal for calm morning swims, barefoot walks, and unhurried sunrise coffee.",
      tags: ["East-Facing", "Calm Morning Sea", "Reef Entry"]
    },
    {
      id: "sunset-beach",
      eyebrow: "West Coast",
      name: "Sunset Beach",
      accent: "#c45b38",
      priority: 2,
      icon: POI_ICONS.sunset,
      bestMode: "sunset",
      ctaLabel: "Explore Sunset Coast",
      action: "explore_sunset_beach",
      pos: new THREE.Vector3(sunsetPin.x, getYAtXZ(sunsetPin.x, sunsetPin.z), sunsetPin.z),
      camPos: new THREE.Vector3(westX - 9.5, 8.5, waistZ + 8.5),
      target: new THREE.Vector3(westX + 1.4, 1.1, waistZ + 0.4),
      desc: "Sheltered golden-hour bay overlooking the distant Johor coastline — connected to Sunrise Beach by a breezy walk beneath the coconut palms.",
      tags: ["West-Facing", "Golden Hour", "Mapped Pier"]
    },
    {
      id: "a-frame-chalets",
      eyebrow: "Sanctuary Stay",
      name: "A-Frame Chalets",
      accent: "#9c4e2b",
      priority: 3,
      icon: POI_ICONS.aframe,
      bestMode: "sunset",
      ctaLabel: "Inquire / Book A-Frame",
      action: "book_aframe_chalet",
      pos: aFramePin,
      camPos: new THREE.Vector3(westX - 6.5, 8, waistZ + 7.5),
      target: new THREE.Vector3(westX + spanX * 0.45, 1.1, waistZ + 0.2),
      desc: "Refurbished sustainable timber A-frames nestled quietly inside the palm grove, lit softly by warm lanterns as dusk settles over the sanctuary.",
      tags: ["Eco-Stay", "Timber Architecture", "Twin Beach Access"]
    },
    {
      id: "kampung-chalets",
      eyebrow: "Sanctuary Stay",
      name: "Kampung Chalets",
      accent: "#8a5a32",
      priority: 7,
      icon: POI_ICONS.kampung,
      bestMode: "midday",
      ctaLabel: "Inquire / Book Kampung",
      action: "book_kampung_chalet",
      pos: kampungPin,
      camPos: new THREE.Vector3(westX + spanX + 6.0, 8.5, waistZ - 6.5),
      target: new THREE.Vector3(westX + spanX * 0.55, 1.3, waistZ + 0.4),
      desc: "Elevated traditional Malaysian stilt chalets designed for cross-breeze comfort, birdsong mornings, and unhurried family or group retreats.",
      tags: ["Heritage Craft", "Shaded Grove", "Retreats"]
    },
    {
      id: "turtle-hatchery",
      eyebrow: "Conservation",
      name: "Turtle Hatchery",
      accent: "#2e7d52",
      priority: 5,
      icon: POI_ICONS.turtle,
      bestMode: "midday",
      ctaLabel: "View Conservation Program",
      action: "conservation_turtles",
      pos: hatcheryPin,
      camPos: new THREE.Vector3(hatcheryPos.x - 4.5, 7.5, hatcheryPos.z + 7.5),
      target: new THREE.Vector3(hatcheryPos.x, 0.8, hatcheryPos.z),
      desc: "Protected coastal dune sanctuary supporting sea turtle nesting, egg incubation, and hands-on marine stewardship programs for guests and school groups.",
      tags: ["Hatchery", "Stewardship", "Marine Park"]
    },
    {
      id: "coral-reef",
      eyebrow: "Marine Park",
      name: "House Coral Reef",
      accent: "#0d7c86",
      priority: 4,
      icon: POI_ICONS.coral,
      bestMode: "midday",
      ctaLabel: "Plan Snorkeling Session",
      action: "activity_snorkeling",
      pos: new THREE.Vector3(coralReefPos.x, 0.9, coralReefPos.z),
      camPos: new THREE.Vector3(eastX + 12, 15, waistZ + 10),
      target: new THREE.Vector3(coralReefPos.x, 0.2, coralReefPos.z),
      desc: "Clear shallow coral gardens just off the sand inside Sultan Iskandar Marine Park, alive with tropical fish and calm summer visibility.",
      tags: ["Snorkeling", "Coral Gardens", "Protected Waters"]
    },
    {
      id: "seagrass-dugong",
      eyebrow: "Marine Habitat",
      name: "Seagrass & Dugongs",
      accent: "#166e66",
      priority: 8,
      icon: POI_ICONS.seagrass,
      bestMode: "midday",
      ctaLabel: "Learn About Dugongs",
      action: "conservation_dugong",
      pos: new THREE.Vector3(seagrassPos.x, 0.9, seagrassPos.z),
      camPos: new THREE.Vector3(seagrassPos.x - 8, 12, seagrassPos.z - 9),
      target: new THREE.Vector3(seagrassPos.x, 0.2, seagrassPos.z),
      desc: "Sheltered coastal meadows that nourish Pulau Sibu's protected seagrass ecosystem — vital foraging waters for Johor's rare dugongs.",
      tags: ["Dugong Habitat", "Seagrass", "Eco-Education"]
    },
    {
      id: "floating-dining",
      eyebrow: "Dining",
      name: "Floating Dining",
      accent: "#b84f34",
      priority: 6,
      icon: POI_ICONS.dining,
      bestMode: "sunset",
      ctaLabel: "Reserve Floating Table",
      action: "experience_floating_dining",
      pos: new THREE.Vector3(diningPos.x, 1.3, diningPos.z),
      camPos: new THREE.Vector3(diningPos.x - 7, 6.5, diningPos.z + 8),
      target: new THREE.Vector3(diningPos.x, 0.4, diningPos.z),
      desc: "A signature candle-lit floating dining experience moored peacefully in the calm shallows as the sky softens to tangerine and gold.",
      tags: ["Signature Dinner", "Lantern-Lit", "Private Bay"]
    },
    {
      id: "kayak-launch",
      eyebrow: "Activity",
      name: "Kayak Launch",
      accent: "#1f6c96",
      priority: 9,
      icon: POI_ICONS.kayak,
      bestMode: "sunrise",
      ctaLabel: "Explore Kayak Routes",
      action: "activity_kayaking",
      pos: new THREE.Vector3(kayakLaunchPos.x, getYAtXZ(kayakLaunchPos.x, kayakLaunchPos.z) + 1.3, kayakLaunchPos.z),
      camPos: new THREE.Vector3(westX - 5.5, 6.5, waistZ + 4.5),
      target: new THREE.Vector3(kayakLaunchPos.x + 0.5, 0.4, kayakLaunchPos.z),
      desc: "Launch transparent kayaks beside the wooden pier to glide effortlessly over shimmering turquoise water and reef flats below.",
      tags: ["Clear Kayaks", "Wooden Jetty", "Self-Guided"]
    },
    {
      id: "stargazing",
      eyebrow: "Dark Sky",
      name: "Stargazing Ridge",
      accent: "#3c4b85",
      priority: 10,
      icon: POI_ICONS.stars,
      bestMode: "night",
      ctaLabel: "Preview Night Mode",
      action: "experience_stargazing",
      pos: new THREE.Vector3(peakWorld.x, getYAtXZ(peakWorld.x, peakWorld.z) + 1.9, peakWorld.z),
      camPos: new THREE.Vector3(peakWorld.x - 42, 42, peakWorld.z + 52),
      target: new THREE.Vector3(peakWorld.x, 3.0, peakWorld.z),
      desc: "Far from city glow, Pulau Sibu's tranquil dark skies unveil brilliant constellations above moonlit hills and luminous coastal surf.",
      tags: ["Dark Sky", "Milky Way", "Night Experience"]
    },
    {
      id: "kampong-duku",
      eyebrow: "Approximate area",
      name: "Kampung Duku",
      accent: "#6e685c",
      priority: 11,
      icon: POI_ICONS.village,
      bestMode: "midday",
      ctaLabel: "Read Island Story",
      action: "context_kampong_duku",
      pos: new THREE.Vector3(dukuWorld.x, getYAtXZ(dukuWorld.x, dukuWorld.z) + 2.0, dukuWorld.z),
      camPos: new THREE.Vector3(dukuWorld.x - 24, 18, dukuWorld.z + 20),
      target: new THREE.Vector3(dukuWorld.x, 1.0, dukuWorld.z),
      desc: "Pulau Sibu's main village area on the southwest bay (Teluk Duku), placed from the GeoNames reference as approximate local context alongside Twin Beach Sanctuary.",
      tags: ["Main Village", "Approximate Area", "Local Context"]
    }
  ];
}
