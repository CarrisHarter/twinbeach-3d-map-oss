import * as THREE from "three";

export function buildPois(world, dem) {
  const { gridToWorld, getYAtXZ, spots } = world;
  const { westX, eastX, waistZ, spanX, diningPos, hatcheryPos, dukuWorld } = spots;
  const peakWorld = gridToWorld(dem.meta.anchors.peak.r, dem.meta.anchors.peak.c);

  return [
    {
      id: "sunrise-beach",
      seal: "SR",
      name: "Sunrise Beach",
      category: "East Coast · South China Sea",
      bestMode: "sunrise",
      action: "explore_sunrise_beach",
      pos: new THREE.Vector3(eastX - 0.5, getYAtXZ(eastX - 0.5, waistZ) + 1.8, waistZ - 1.8),
      camPos: new THREE.Vector3(eastX + 24, 18, waistZ - 18),
      target: new THREE.Vector3(eastX - 1.5, 1.5, waistZ),
      desc: "Wide east-facing white-sand crescent catching first dawn light straight over the South China Sea. Calm early-morning waters ideal for swimming and sunrise walks.",
      tags: ["East-Facing", "Dawn Swim", "Reef Access"]
    },
    {
      id: "sunset-beach",
      seal: "SS",
      name: "Sunset Beach",
      category: "West Coast · Sheltered Bay",
      bestMode: "sunset",
      action: "explore_sunset_beach",
      pos: new THREE.Vector3(westX + 0.6, getYAtXZ(westX + 0.6, waistZ) + 1.2, waistZ + 0.6),
      camPos: new THREE.Vector3(westX - 24, 16, waistZ + 20),
      target: new THREE.Vector3(westX + 1.5, 1.5, waistZ),
      desc: "Sheltered golden-hour shoreline facing the Johor mainland — just a short barefoot stroll through the coconut palms from Sunrise Beach.",
      tags: ["West-Facing", "Golden Hour", "Jetty"]
    },
    {
      id: "a-frame-chalets",
      seal: "AF",
      name: "A-Frame Eco-Chalets",
      category: "Sanctuary Stay",
      bestMode: "sunset",
      action: "book_aframe_chalet",
      pos: new THREE.Vector3(westX + spanX * 0.22, getYAtXZ(westX + spanX * 0.22, waistZ - 2.6) + 2.8, waistZ - 2.6),
      camPos: new THREE.Vector3(westX - 6, 13, waistZ + 17),
      target: new THREE.Vector3(westX + spanX * 0.26, 1.8, waistZ - 0.5),
      desc: "Refurbished sustainable timber A-frames tucked beneath swaying palms, designed for quiet low-distraction island escapes.",
      tags: ["Eco-Stay", "Direct Booking", "Lantern Glow"]
    },
    {
      id: "kampung-chalets",
      seal: "KG",
      name: "Kampung Heritage Chalets",
      category: "Sanctuary Stay",
      bestMode: "midday",
      action: "book_kampung_chalet",
      pos: new THREE.Vector3(westX + spanX * 0.44, getYAtXZ(westX + spanX * 0.44, waistZ - 4.2) + 2.8, waistZ - 4.2),
      camPos: new THREE.Vector3(westX + spanX * 0.48, 17, waistZ - 22),
      target: new THREE.Vector3(westX + spanX * 0.48, 2.0, waistZ - 3.6),
      desc: "Elevated traditional Malaysian timber architecture surrounded by shaded coastal rainforest and breezy island cross-winds.",
      tags: ["Heritage Wood", "Shaded Grove", "Family-Friendly"]
    },
    {
      id: "turtle-hatchery",
      seal: "TH",
      name: "Sea Turtle Hatchery",
      category: "Conservation",
      bestMode: "midday",
      action: "conservation_turtles",
      pos: new THREE.Vector3(hatcheryPos.x + 1.2, getYAtXZ(hatcheryPos.x, hatcheryPos.z) + 2.4, hatcheryPos.z + 1.2),
      camPos: new THREE.Vector3(eastX + 16, 14, waistZ + 22),
      target: new THREE.Vector3(hatcheryPos.x, 1.0, hatcheryPos.z),
      desc: "Protected coastal sanctuary supporting sea turtle conservation, egg incubation, and educational guest & school programs.",
      tags: ["Hatchery", "Eco-Education", "Marine Park"]
    },
    {
      id: "coral-reef",
      seal: "CR",
      name: "House Coral Reef",
      category: "Marine · Snorkeling",
      bestMode: "midday",
      action: "activity_snorkeling",
      pos: new THREE.Vector3(eastX + 9.2, 0.9, waistZ + 6.5),
      camPos: new THREE.Vector3(eastX + 28, 22, waistZ + 20),
      target: new THREE.Vector3(eastX + 5.0, 0.2, waistZ + 4.0),
      desc: "Clear shallow coral shelf inside Sultan Iskandar Marine Park. In production, real depth contours derive straight from free Sentinel-2 satellite bands.",
      tags: ["Snorkeling", "SDB Depth", "Coral Reef"]
    },
    {
      id: "seagrass-dugong",
      seal: "SG",
      name: "Seagrass & Dugong Waters",
      category: "Marine Conservation",
      bestMode: "midday",
      action: "conservation_dugong",
      pos: new THREE.Vector3(westX - 11.5, 0.9, waistZ - 10.0),
      camPos: new THREE.Vector3(westX - 28, 24, waistZ - 20),
      target: new THREE.Vector3(westX - 6.0, 0.2, waistZ - 6.0),
      desc: "Sheltered western meadows vital to Pulau Sibu's protected seagrass ecosystem and iconic Johor dugong population.",
      tags: ["Dugong Habitat", "Seagrass", "Conservation"]
    },
    {
      id: "floating-dining",
      seal: "FD",
      name: "Floating Dining Deck",
      category: "Experience · Dining",
      bestMode: "sunset",
      action: "experience_floating_dining",
      pos: new THREE.Vector3(diningPos.x, 1.8, diningPos.z),
      camPos: new THREE.Vector3(diningPos.x - 16, 11, diningPos.z + 15),
      target: new THREE.Vector3(diningPos.x, 0.5, diningPos.z),
      desc: "Signature floating dinner table moored in calm shallow water — watch the sky turn persimmon and gold across Sunset Beach.",
      tags: ["Sunset Dinner", "Signature", "Lanterns"]
    },
    {
      id: "kayak-launch",
      seal: "KY",
      name: "Transparent Kayak Launch",
      category: "Activity · Jetty",
      bestMode: "sunrise",
      action: "activity_kayaking",
      pos: new THREE.Vector3(westX - 6.5, 1.6, waistZ + 1.0),
      camPos: new THREE.Vector3(westX - 22, 14, waistZ + 12),
      target: new THREE.Vector3(westX - 3.5, 0.5, waistZ + 0.5),
      desc: "Push off the wooden jetty in clear-bottom kayaks to glide right over coral gardens and shallow tropical fish.",
      tags: ["Clear Kayaks", "Jetty", "Guided Loop"]
    },
    {
      id: "stargazing",
      seal: "ST",
      name: "Stargazing & Night Coast",
      category: "Night · Dark Sky",
      bestMode: "night",
      action: "experience_stargazing",
      pos: new THREE.Vector3(peakWorld.x, getYAtXZ(peakWorld.x, peakWorld.z) + 1.9, peakWorld.z),
      camPos: new THREE.Vector3(peakWorld.x - 42, 46, peakWorld.z + 52),
      target: new THREE.Vector3(peakWorld.x, 4.0, peakWorld.z),
      desc: "Pulau Sibu's low light pollution opens brilliant Milky Way skies above quiet dark-wood ridges and glowing shoreline surf.",
      tags: ["Dark Sky", "Milky Way", "Night Mode"]
    },
    {
      id: "kampong-duku",
      seal: "KD",
      name: "Kampong Duku",
      category: "Island Cultural Context",
      bestMode: "midday",
      action: "context_kampong_duku",
      pos: new THREE.Vector3(dukuWorld.x, getYAtXZ(dukuWorld.x, dukuWorld.z) + 2.2, dukuWorld.z),
      camPos: new THREE.Vector3(dukuWorld.x + 28, 22, dukuWorld.z + 28),
      target: new THREE.Vector3(dukuWorld.x, 1.0, dukuWorld.z),
      desc: "Traditional fishing village on the southern tip of Pulau Sibu Besar — included lightly as authentic island context while keeping Twin Beach as hero.",
      tags: ["Southern Tip", "Local Culture", "Context Only"]
    }
  ];
}
