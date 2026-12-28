# Twin Beach Sanctuary × Pulau Sibu — Interactive 3D Map Research & Blueprint

> **Prepared for:** [Twin Beach Sanctuary](https://twinbeachsanctuary.com/) (Pulau Sibu, Mersing District, Johor, Malaysia)  
> **Coordinates:** `~2°12′53″N, 104°04′14″E` · Sultan Iskandar Marine Park  
> **Core Goal:** \$0 data cost, \$0 ongoing monthly API fees, self-hosted interactive 3D map embeddable into any future website, with 20 selectable art direction concepts.  
> **Interactive Companion:** Open [`index.html`](./index.html) in any browser to explore, filter, compare, and shortlist all 20 art styles side-by-side.

---

## 1. Executive Summary & Spatial Strategy

**Twin Beach Sanctuary** sits on a rare piece of island geography: a **40-acre eco-sanctuary** spanning the narrow waist of **Pulau Sibu Besar** (~6 km × 1 km), giving guests direct walking access to two opposite-facing beaches — an **East-facing Sunrise Beach** overlooking the South China Sea and a **West-facing Sunset Beach** — framed by coastal rainforest, A-frame and Malaysian Kampung chalets, mangroves, a sea turtle hatchery, seagrass beds (dugong habitat), and coral reefs.

### Recommended Approach: The "Two-Tier Hero Strategy"

Trying to photorealistically reconstruct all of Pulau Sibu from free satellite imagery produces blurry green blobs over dense tropical canopy — and wastes polygon/texture budget on neighboring islets and competing resorts. Instead, top boutique-hospitality 3D maps use a **two-tier architecture**:

1. **Tier A — Macro Island Context (`Pulau Sibu Besar`, \$0 open data)**
   - Built from **Copernicus DEM GLO-30** terrain + **Sentinel-2** derived shallow bathymetry/reef contours + **OpenStreetMap** coastline.
   - Styled cleanly to sit gently in the background: lush rolling greenery across the rest of the island, **other resorts left completely unmarked**, **Kampong Duku** lightly noted on the southern tip as authentic cultural context, and zero wasted modeling detail on neighboring islets.
2. **Tier B — Hero Sanctuary Zone (`Twin Beach 40 Acres`, hand-modeled/stylized)**
   - Sculpted bare-earth waist smoothing out satellite canopy noise, showcasing the dramatic narrow gap between **Sunrise Beach** and **Sunset Beach**.
   - Modular, crisp 3D assets for your actual sanctuary experience: A-frame & Kampung chalets, wooden jetty, transparent kayak launch, floating dining deck, sea turtle hatchery, mangrove boardwalk, jungle/cycling trails, and visible shallow coral reefs + seagrass/dugong zone beneath stylized translucent water.

### Signature Interactive UX Hook
Beyond clickable POI pins with smooth damped camera fly-to, Twin Beach's single strongest storytelling mechanic is an interactive **Time-of-Day Lighting Scrubber**:

`Sunrise (East Glow)` → `Midday (Reef Clarity)` → `Sunset (West Amber)` → `Stargazing (Night & Bioluminescence)`

In a single drag, prospective guests *immediately understand why it's called Twin Beach Sanctuary* — and experience the transition from morning kayak waters to sunset cocktails and zero-light-pollution stargazing.

---

## 2. Satellite-to-3D Reconstruction Methods Compared (5 Tiers)

| Tier | Method / Data Source | Effective Resolution | Data Cost | Ongoing Fee | Commercial Use? | Canopy Penetration? | Best Role for Twin Beach |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Tier 1** *(Recommended Base)* | **Open Satellite + DEM + Bathymetry**<br>Copernicus DEM GLO-30 + Sentinel-2 L2A + OSM + GEBCO | 30m land DEM · 10m optical/reef SDB | **\$0** | **\$0** | **YES** *(with attribution)* | No (DSM includes ~20–30m canopy — smooth in Blender) | Macro Pulau Sibu landmass, coastline, reef flats & seagrass bathymetry |
| **Tier 2** *(Best Upgrade)* | **DIY On-Site Drone Photogrammetry / 3DGS**<br>Consumer drone + OpenDroneMap (WebODM) / OpenSplat | **2–5 cm** orthomosaic & mesh | **\$0 software** *(uses your own drone)* | **\$0** | **YES** *(100% owned)* | Partial (captures exact roofs, beaches, clearings, jetty) | Hyper-accurate 40-acre hero zone, exact chalet placement, photoreal coves |
| **Tier 3** | **Commercial High-Res Satellite**<br>WorldView-3 / Pléiades Neo Stereo (30–50 cm) | 0.3–0.5 m | \$500–\$2,500+ min order | \$0 after license | YES *(per license)* | No (blocked by dense palm/rainforest canopy) | Poor ROI — skip in favor of Tier 1 + Tier 2 |
| **Tier 4** | **Streaming 3D Geospatial APIs**<br>Google Photorealistic 3D Tiles, Cesium Ion, Mapbox GL | Coarse terrain + 2D drape *(no 3D buildings on Pulau Sibu)* | Free dev tier, then metered | **Per-session / per-tile fees** | Restricted (ToS + billing) | No | Fails \$0 ongoing goal & lacks 3D mesh detail on Pulau Sibu |
| **Tier 5** | **AI 3D Asset Generators**<br>Tripo3D, Meshy, Rodin, Trellis | Asset-level | \$0–\$20/mo | \$0 after export | Check tier ToS | N/A | **Force multiplier for modular props** (chalets, palms, kayaks, turtles, dugongs) — NOT whole-island terrain |

---

### Deep-Dive: Tier 1 — \$0 Open Satellite + DEM + Bathymetry Pipeline

All datasets below are **free and legally permitted for commercial resort websites** with simple attribution:

1. **Land Elevation — Copernicus DEM GLO-30 (ESA)**
   - **Why it wins:** Cleanest free global 30m radar elevation model (TanDEM-X derived). Alternative public-domain backup: **NASADEM / SRTM 30m**.
   - **Important nuance:** GLO-30 is a **Digital Surface Model (DSM)** — radar reflects off the *tops* of tropical rainforest trees rather than the forest floor. Across Pulau Sibu, canopy adds ~20–30 m of lumpy pillow elevation. For macro background hills, this actually reads like rolling jungle; for the **40-acre Twin Beach waist**, smooth/sculpt down to realistic beach-to-hilltop profiles in Blender before placing stylized palm trees and chalets.
   - **Where to download:** [Copernicus Data Space Ecosystem (CDSE)](https://dataspace.copernicus.eu/) or [OpenTopography](https://opentopography.org/).
   - **Attribution:** `Copernicus DEM [Year]`

2. **Optical Imagery & Coral Reef Depth — Sentinel-2 Level-2A (SDB)**
   - **Why it wins:** Free **10m resolution** multispectral imagery (Blue Band 2, Green Band 3, Red Band 4) refreshed every 5 days — filter for a cloud-free, calm-sea, low-glint tile.
   - **Satellite-Derived Bathymetry (SDB) magic:** Because clear tropical water around Pulau Sibu lets sunlight bounce off white sand, coral patches, and seagrass meadows up to ~15–20m deep, you can calculate *real water depth* in **QGIS** for \$0 using the **Stumpf Log-Ratio algorithm**:

     $$\text{Depth} = m_1 \cdot \left(\frac{\ln(\text{Band 2 Blue})}{\ln(\text{Band 3 Green})}\right) - m_0$$

   - **Automation shortcut:** Install the free **Bathymetrix-AI** plugin in QGIS, which can pull ICESat-2 laser altimetry photons to help auto-calibrate shallow reef depths without needing a boat sonar survey. Use a Water Index (MNDWI) to mask land vs. ocean and blend into **GEBCO** public-domain bathymetry for deeper outer water.
   - **Attribution:** `Contains modified Copernicus Sentinel-2 data [Year]`

3. **Coastline & Reference Vectors — OpenStreetMap (OSM) + GEBCO**
   - Clean shoreline polygons, existing paths, and Kampong Duku footprint (`ODbL` — commercial use allowed with attribution).
   - **Projection:** Reproject all GIS layers inside **QGIS** to **UTM Zone 48N (`EPSG:32648`)** so meters in QGIS map 1:1 to meters in Blender.

> [!CAUTION]
> ### Two Critical Legal & Licensing Traps to Avoid
> 1. **The FABDEM Trap (`CC BY-NC-SA 4.0`):** You will see many YouTube/Blender tutorials recommending **FABDEM v1.2** (Forest And Buildings removed Copernicus DEM) because its ML strips tropical trees down to bare earth. **Do NOT use the free download on a commercial resort website.** FABDEM's free release is strictly **Non-Commercial** and requires a paid commercial license from Fathom Global. For a legal \$0 commercial build, use **Copernicus DEM GLO-30** or **NASADEM** and smooth the hero waist manually in Blender.
> 2. **Google Earth / Bing / ESRI Satellite Scraping Trap:** Ripping high-res satellite tiles directly from Google Maps/Earth, Bing, or ESRI and baking them as diffuse textures onto your website's 3D island violates their Terms of Service and risks takedown/legal exposure. You *may* visually inspect satellite imagery as reference while modeling and hand-painting your own original geometry and stylized textures, OR drape legally open **Sentinel-2** imagery / your own **drone orthomosaic**.

---

### Deep-Dive: Tier 2 — DIY Drone Photogrammetry & 3D Gaussian Splatting (Optional Upgrade)

Because you **own and operate** Twin Beach Sanctuary, you hold a massive unfair advantage over remote mappers:

- **Capture plan:** Fly any consumer drone (e.g., DJI Mini 3/4 Pro) on a calm, bright morning (low wind, minimal sun glint on water) at **60–80 m altitude** with ~75% front/side overlap across the 40 acres (usually 2 batteries, ~25–40 minutes).
- **Processing (\$0 open source):** Run the photos through **OpenDroneMap (WebODM)** locally to generate:
  - A **2–5 cm/px legally owned orthomosaic** showing exact roofs, clearings, boardwalks, reef edge, and sandbars.
  - A dense textured 3D mesh (`.obj` / `.glb`) to align exact chalet/beach positions in Blender before stylizing or cleaning up.
- **3D Gaussian Splatting (3DGS) option:** Process oblique/orbit shots via **OpenSplat** or Nerfstudio into a compressed `.spz` file and render directly in modern Three.js (`three/webgpu` + `SPZLoader` + `GaussianSplat`).
  - *Best used for:* Optional photoreal **hero vignettes** (e.g., click into an A-frame chalet porch or Sunset Beach cove to inspect the real vibe).
  - *Why NOT for the whole interactive map:* Splats have heavier download sizes, require real-time view-dependent depth sorting on mobile GPUs, and have baked lighting — making the signature **Sunrise → Sunset → Stargazing** dynamic lighting toggle difficult compared to a stylized glTF mesh.

---

### Deep-Dive: Tier 4 — Why Google Photorealistic 3D Tiles Are Skipped

Google's Photorealistic 3D Tiles in Malaysia focus on dense urban metros (Klang Valley / KL, Penang, Johor Bahru city center) — **remote offshore islands like Pulau Sibu default to low-detail terrain with draped 2D imagery**, not building-level 3D meshes. Combined with ongoing per-session API charges, it fails both visual quality and \$0 ongoing cost goals.

---

## 3. End-to-End \$0 Production & Web Embed Blueprint

```text
Copernicus DEM GLO-30 + Sentinel-2 L2A + OSM (+ optional WebODM drone orthomosaic)
        │
        ▼  [QGIS — Free]
  Clip Pulau Sibu · Reproject EPSG:32648 · Compute SDB reef depth · Export 16-bit GeoTIFF
        │
        ▼  [Blender — Free]
  Import heightmap (BlenderGIS / Displace) · Smooth Twin Beach 40-acre waist
  Decimate background island · Model/kitbash modular chalets, jetty, reef, palms
  Bake AO / stylized color atlases (PNG/JPEG — NOT WebP before KTX2!)
  Export island.glb + invisible low-poly raycast hitboxes
        │
        ▼  [@gltf-transform/cli — Free]
  KTX2 Basis Universal texture compression (keeps textures compressed in GPU VRAM)
  Meshopt geometry compression (fast decode, tiny ~30 KB decoder)
        │
        ▼  [Vite + Three.js Micro-App — Free]
  THREE.InstancedMesh for palms/rocks/coral · Custom water & Sunrise/Sunset shaders
  Damped camera fly-to · Clickable POI pins · PostMessage booking bridge
        │
        ▼  [Cloudflare Pages — Free Unlimited Bandwidth]
  https://map.twinbeachsanctuary.com  ──► Embedded via responsive <iframe> or Web Component
```

### Blender → Three.js Optimization Commands

Use PNG or JPEG source textures inside Blender (avoid WebP prior to KTX2 conversion, as some encoders silently skip WebP):

```bash
# 1. GPU-compressed KTX2 textures (huge mobile VRAM savings)
npx @gltf-transform/cli etc1s input.glb output-ktx.glb --quality 128

# 2. Fast-decoding Meshopt geometry compression (70-90% smaller mesh)
npx @gltf-transform/cli meshopt output-ktx.glb island-final.glb
```

*(Use `etc1s` for stylized/diffuse atlases and small payloads; use `uastc` for high-frequency normal maps or photoreal textures.)*

### Mobile Performance Budget (Island Wi-Fi & 4G Ready)

| Metric | Target Budget | Why It Matters |
| :--- | :--- | :--- |
| **Total Initial Payload** | `< 2–3 MB` (stylized) · `< 5–8 MB` (detailed) | Loads fast on spotty island cellular data |
| **Draw Calls** | `< 50` (merge static meshes + `THREE.InstancedMesh`) | Renders 300+ coconut palms in **1 draw call** |
| **Raycasting** | Invisible low-poly hitbox meshes | Zero frame stutter on pointer hover/tap |
| **Lighting & Shadows** | Baked AO + 1 directional sun + `PMREMGenerator` env map | Smooth 60 FPS on mid-range phones |
| **Pixel Ratio** | `Math.min(window.devicePixelRatio, 2)` | Prevents 4K mobile screens from melting batteries |
| **Initial State** | Instant SVG/poster preview shell + streaming progress bar | Perceived zero-wait hero embed |

### Universal \$0 Website Embed Pattern

Host the standalone interactive map free on **Cloudflare Pages** (unlimited static bandwidth), Netlify, or GitHub Pages. Embed it into *any* future site (Next.js/React, Webflow, Framer, WordPress, Squarespace) without rebuilding:

```html
<iframe
  src="https://map.twinbeachsanctuary.com/?embed=1&theme=sanctuary"
  title="Explore Twin Beach Sanctuary in 3D"
  style="width:100%;height:680px;border:0;border-radius:16px;"
  loading="lazy"
  allow="fullscreen; accelerometer; gyroscope">
</iframe>
```

Use `window.postMessage` so clicking **"Book A-Frame Chalet"** or **"View Turtle Program"** inside the 3D map seamlessly opens the parent website's booking drawer or room page.

---

## 4. Recommended Starter POI Set (Twin Beach Sanctuary)

| # | POI Name | Zone | Category | Highlight / Interactive Action |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Sunrise Beach** | East Coast (South China Sea) | Beach | Snaps lighting slider to Sunrise; calm morning swim & dawn rays |
| 2 | **Sunset Beach** | West Coast (Sheltered Bay) | Beach | Snaps lighting slider to Golden Hour; evening views & chillout |
| 3 | **A-Frame Eco-Chalets** | Sanctuary Core | Stay | Room photos, capacity, `"View / Book"` parent-site trigger |
| 4 | **Kampung Heritage Chalets** | Palm Grove | Stay | Rustic Malaysian timber architecture story & availability |
| 5 | **Sea Turtle Hatchery** | Protected Dune | Conservation | Nesting season info & educational sanctuary program |
| 6 | **House Coral Reef** | Shallow Reef Flat | Marine | Snorkeling highlights & visible reef depth contour toggle |
| 7 | **Seagrass & Dugong Waters** | Sheltered Shallows | Marine | Eco-conservation spotlight on local dugongs & marine park |
| 8 | **Mangrove Ecosystem** | Coastal Edge | Nature | Guided biodiversity walk & coastal protection role |
| 9 | **Floating Dining Table** | Shallow Bay | Dining | Signature sunset dining experience preview |
| 10 | **Transparent Kayak Launch** | Wooden Jetty | Activity | Paddling loop route line over coral & reef drop-off |
| 11 | **Jungle & Cycling Trails** | Island Waist / Ridge | Activity | Animated glowing trail ribbon connecting both beaches |
| 12 | **Stargazing Point** | Clear Beach / Jetty | Night | Snaps lighting slider to Night; dark-sky Pulau Sibu preview |
| 13 | **Kampong Duku** *(Context)* | Southern Pulau Sibu | Cultural | Light contextual pin honoring the island's local fishing village |

---

## 5. Twenty Art Style Directions Matrix

All 20 concept renders share the **exact same Twin Beach Sanctuary geographic composition** (East Sunrise Beach, West Sunset Beach, lush central palm canopy, A-frame & Kampung chalets, jetty, kayaks, and turquoise coral reef shallows) so you can evaluate pure art direction side-by-side. Open [`index.html`](./index.html) to inspect live procedural 16:9 previews (rendered client-side while the raster image-gen service recovers from an HTTP 503 capacity outage), filter by family/performance, copy ready-to-paste AI image prompts, read exact Blender + Three.js shader pipelines, and build a shortlist.

| # | Style Name | Family | Gallery Link | WebGL Perf | Est. `.glb` | Build Effort | Twin Beach Fit |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| 01 | **Hyper-Real Aerial Drone** | Realistic & Architectural | [View #01](./index.html#style-01-drone-photoreal) | 3/5 | 6–12 MB | High | Classic luxury showcase; best paired with Tier 2 drone scan |
| 02 | **Golden Hour Resort Cinema** | Realistic & Architectural | [View #02](./index.html#style-02-golden-hour-cinematic) | 3/5 | 5–9 MB | High | Emotional wow-factor for **Sunset Beach** hero banner |
| 03 | **Architectural Basswood & Resin Maquette** | Tactile Craft & Retro | [View #03](./index.html#style-03-architectural-wood-maquette) | 5/5 | 2–4 MB | Med | Stunning eco-luxury physical model feel; ultra-refined |
| 04 | **Soft Matte Clay & Ceramic Diorama** | Tactile Craft & Retro | [View #04](./index.html#style-04-matte-clay-diorama) | 5/5 | 1.5–3 MB | Low–Med | Tactile, calm, timeless; **tiny download** & blazing fast |
| 05 | **Studio Ghibli Hand-Painted Cel** | Painterly & Illustrated | [View #05](./index.html#style-05-ghibli-anime-tropical) | 4/5 | 2–4 MB | Med–High | Unforgettable nostalgic eco-sanctuary warmth & clouds |
| 06 | **Editorial Watercolor & Ink Wash** | Painterly & Illustrated | [View #06](./index.html#style-06-watercolor-botanical) | 4/5 | 2–4 MB | Med | Magazine-ready botanical travel-journal identity |
| 07 | **Antique Maritime Relief Chart** | Editorial, Luxury & Data | [View #07](./index.html#style-07-vintage-nautical-chart) | 5/5 | 1.5–3 MB | Med | Heritage explorer vibe; great for reef bathymetry rings |
| 08 | **Japanese Woodblock Print (Ukiyo-e)** | Painterly & Illustrated | [View #08](./index.html#style-08-ukiyo-e-woodblock) | 4/5 | 1.5–3 MB | Med–High | Iconic artistic differentiation; bold flat mineral palette |
| 09 | **Sun-Drenched Cel-Shaded Adventure** | Stylized Game & Diorama | [View #09](./index.html#style-09-zelda-wind-waker-cel) | 5/5 | 1.5–3 MB | Med | **Top interactive pick**: vibrant sea foam + crisp lighting toggle |
| 10 | **Cozy Miniature Island** | Stylized Game & Diorama | [View #10](./index.html#style-10-cozy-animal-crossing) | 5/5 | 2–3.5 MB | Med | Instantly approachable, joyous family/group sanctuary appeal |
| 11 | **Geometric Pastel Zen** | Stylized Game & Diorama | [View #11](./index.html#style-11-monument-valley-minimal) | 5/5 | 0.8–1.8 MB | Low | Ultra-lightweight serenity; sublime Sunrise/Sunset gradients |
| 12 | **Crisp Low-Poly Faceted Gem** | Stylized Game & Diorama | [View #12](./index.html#style-12-low-poly-faceted-crystal) | 5/5 | 0.8–1.5 MB | Low | Fastest to build & load; sparkling crystal-water facets |
| 13 | **3D Layered Papercraft & Origami** | Tactile Craft & Retro | [View #13](./index.html#style-13-layered-papercraft-cutout) | 5/5 | 1.5–2.5 MB | Low–Med | Topographic layers double as playful handcrafted art |
| 14 | **Tilt-Shift Underwater Cutaway Cube** | Stylized Game & Diorama | [View #14](./index.html#style-14-tilt-shift-cutaway-diorama) | 4/5 | 3–5 MB | Med–High | **Marine-park hero!** Simultaneously shows reefs, seagrass & chalets |
| 15 | **Charming Voxel Block World** | Tactile Craft & Retro | [View #15](./index.html#style-15-voxel-isometric-resort) | 4/5 | 2–4 MB | Med | Memorable playful craft; strong social/shareable appeal |
| 16 | **Classic Isometric Tropical Sim** | Tactile Craft & Retro | [View #16](./index.html#style-16-retro-isometric-sim) | 5/5 | 1.5–3 MB | Med | Nostalgic resort-explorer clarity with kayaks & wooden piers |
| 17 | **Swiss Editorial Topographic Relief** | Editorial, Luxury & Data | [View #17](./index.html#style-17-minimalist-topo-contour) | 5/5 | 1–2 MB | Low | **Peak boutique eco-luxury**; pairs seamlessly with clean web UI |
| 18 | **Nocturnal Bioluminescent & Stargazing** | Realistic & Architectural | [View #18](./index.html#style-18-dark-bioluminescent-night) | 4/5 | 2–4 MB | Med | **Ultimate night-mode target** for the lighting toggle! |
| 19 | **Translucent Sea-Glass & Frosted Acrylic** | Editorial, Luxury & Data | [View #19](./index.html#style-19-frosted-glass-hologram) | 3/5 | 1.5–3 MB | Med | Sleek contemporary conservation-lab showcase |
| 20 | **Mid-Century Risograph Travel Poster** | Painterly & Illustrated | [View #20](./index.html#style-20-riso-print-tropical-poster) | 5/5 | 1.5–2.5 MB | Med | Bold boutique hospitality personality; iconic brand voice |

> **Note on Raster Images:** If you later drop generated PNG files into `./assets/styles/<style-id>.png` (for example `style-01-drone-photoreal.png`), [`index.html`](./index.html) automatically detects and displays them in place of the procedural canvas preview.

---

## 6. Recommended Next Action Plan

1. **Pick 1–2 favorite art directions** using [`index.html`](./index.html) → hit **Copy Shortlist Summary** and share it.
2. **Confirm hero ground layout:** Drop in any existing site sketch, resort map PDF, or rough pin locations of Sunrise Beach, Sunset Beach, chalets, hatchery, and jetty (plus optional drone photos later if you ever want Tier 2 accuracy).
3. **Phase 1 Build (\$0):** Download Copernicus DEM GLO-30 + Sentinel-2 L2A → run QGIS SDB bathymetry → sculpt & refine the 40-acre Twin Beach waist in Blender.
4. **Phase 2 Prototype:** Build a fast Three.js web prototype in your chosen art style with real Pulau Sibu terrain, clickable POI pins, and the **Sunrise → Midday → Sunset → Stargazing** lighting toggle.
5. **Phase 3 Embed:** Deploy free to Cloudflare Pages and drop into the new Twin Beach Sanctuary website via responsive `<iframe>` + `postMessage` booking hooks.
