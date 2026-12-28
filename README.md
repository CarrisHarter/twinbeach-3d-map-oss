# Twin Beach Sanctuary — Interactive 3D Map (Pulau Sibu, Johor)

Source code, prototypes, and satellite-to-3D research for the interactive **Twin Beach Sanctuary** 3D map on **Pulau Sibu Besar**, Mersing District, Johor, Malaysia (`~2°12′53″N, 104°04′28″E`).

- **Live Hosted Map (Cloudflare Pages, `$0/mo`):** https://twinbeach-sanctuary.pages.dev
- **Embed Mode:** `https://twinbeach-sanctuary.pages.dev/?embed=1&time=sunset`

## Repository Structure

| Path | Description |
| :--- | :--- |
| `twinbeach-map/` | **Production 3D map** — **#05 Studio Ghibli Hand-Painted Cel** × **#04 Luxury Serif Editorial Plaques**, mobile-optimized (`390×844` verified), Sunrise/Midday/Sunset/Stargazing lighting editions, Guided Tour concierge drawer, and `postMessage` booking hooks. Includes `EMBED.md` and `deploy/` Cloudflare Pages build. |
| `studio-3d/` | **Interactive 20-Style Studio** — switch live between all 20 art styles (5 geometry modes: smooth, stepped terraces, faceted crystal, true 3D voxel blocks, and underwater cutaway cube) and 20 best-practice POI pin/labeling techniques on real Pulau Sibu terrain. |
| `prototype-ukiyo-e/` | Initial Japanese Woodblock Print (*Ukiyo-e*) prototype and `scripts/fetch-pulau-sibu-dem.mjs` (fetches free AWS Open Data Terrarium `z=14` satellite elevation tiles and extracts Pulau Sibu Besar + twin-beach waist anchors). |
| `index.html` | Offline 20-style concept explorer & visual research hub (links directly into `twinbeach-map/` and `studio-3d/`). |
| `RESEARCH.md` | Full technical research report: 5-tier satellite/drone comparison, Sentinel-2 bathymetry, commercial licensing traps (FABDEM CC BY-NC-SA vs Copernicus GLO-30), and `$0` Blender → glTF KTX2/Meshopt → Three.js → Cloudflare Pages blueprint. |

## Quick Build Commands (Windows PowerShell)

Use `npm.cmd` on Windows if script execution policy blocks `npm.ps1`.

```powershell
# Rebuild the production map (offline local bundle + self-hosted Cloudflare deploy package)
cd twinbeach-map
npm.cmd install
npm.cmd run build
npm.cmd run build:deploy
# Outputs self-hosted deploy/ with bundled Three.js 0.174.0, hashed assets, _headers, and zero CDN dependency

# Optional separate refresh of the prototype terrain only
cd ..\prototype-ukiyo-e
npm.cmd install
npm.cmd run fetch-dem

# Rebuild the active map terrain from its checked-in base, then verify it
cd ..\twinbeach-map
npm.cmd run correct:shorelines
npm.cmd run test:data
```

## Map Coordinates & Shorelines

- **Geo placement:** `twinbeach-map/src/geo.js` is the shared conversion from latitude/longitude to terrain row/column and world X/Z using `dem.meta.bounds`. Row 0 is north, row `rows - 1` is south, column 0 is west, column `cols - 1` is east:
  `r = (north - lat) / (north - south) * (rows - 1)`, `c = (lon - west) / (east - west) * (cols - 1)`.
  Both beach anchors, sand widths, hero props and paths use this mapping; `#48` and `#7` should reuse it.
- **Measured shorelines:** `twinbeach-map/src/shorelines.json` records the OSM coastline and west beach/pier/path geometry plus Sentinel-2 sand-width profiles (2024-06-28 and 2026-03-25, 10 m/px). `scripts/correct-shorelines.mjs` reshapes only the Twin Beach bay rows of the base DEM (`scripts/data/pulau-sibu-dem-base.json`) and leaves the rest of the island elevation unchanged.
- **Sunrise Beach** follows an eastern crescent about 811 m long. Stopping at the inner edge of the southern pocket gives 777 m. Estimated sand widths range from 26 to 42 m along the main crescent and narrow to about 15 m at the pocket.
- **Sunset Beach** follows the mapped western beach for about 253 m. The early 10–26 m estimate included oblique measurements. The map now measures across the sand perpendicular to the waterline. The strip is about 15 m wide at the pier, reaches about 18 m and tapers to a point at the southern end. Tree cover adds uncertainty.
- **Terrain checks** measure where the final terrain triangles cross sea level. At 2.21498° N the reference spans about 253 m east to west. Both approaches connect to dry ground. The east landing is illustrative. The shoreline data does not establish property boundaries, resort limits or exact chalet locations.
- **Tide uncertainty:** Sentinel-2 waterlines agreed with OSM within 0-10 m east and 1-13 m west; four dates shifted 5-20 m (up to 31 m in the shallow southern east hook). Exact tide height at acquisition is unverified.

## Mapped Locations & Decisions (#48)

- **Shared module:** `twinbeach-map/src/locations.json` and `twinbeach-map/src/locations.js` reuse `src/geo.js` (`world.latLonToWorld`) and `world.getYAtXZ` to position all 28 mapped reference locations on the rendered terrain for `#49` and `#50`, without adding buildings, label UI, or property boundaries.
- **Tested `#56` pins preserved:** `TESTED_BEACH_PINS` keeps Sunrise Beach (`2.21470, 104.07565`) and Sunset Beach (`2.21412, 104.073903`) on rendered dry sand rather than substituting OSM beach area midpoints (which sit offshore).
- **Kampung Duku corrected:** Replaced the stale southeast placeholder (`row 157, col 154` in the base DEM — ~1,212 m away and ~63 m offshore relative to the OSM coastline) with GeoNames `1769621` (`2.2047, 104.0755`, Teluk Duku west bay). Updated `dem.meta.anchors.kampongDuku` via `correct-shorelines.mjs`, the 3 existing village context huts in `src/world.js`, and the Kampung Duku POI copy and southwest camera angle in `src/pois.js`. DEM elevations and coast distances are unchanged.
- **Approximate & unresolved flags:** Area points, village areas, and pier/stream midpoints are flagged `approximate: true`. Unconfirmed sites, piers (midpoint only; condition/ownership unknown), transport landing points, `Kambau Kecil area`, `Kampung Duku` ground height/extent, `Sungai Duku`, and `Hill survey point` (OSM 154 m vs DEM 148 m peak ~40 m away) carry explicit `unresolvedReasons`.
- **Northwest shoreline (#66)** — The terrain samples signed OSM coast distances on a local ~4 m mesh that blends into the existing ~31 m grid. The finer spacing improves interpolation without increasing survey accuracy. The original Coconut area reference is dry. The original Junansa point remains just offshore and `placeLocationOnTerrain` flags it as `below-terrain-sea-level`. Both remain approximate and unresolved for building placement. The source coordinates, DEM and Twin Beach sand profiles are unchanged.
- **Holds & gazetteer leads kept unplotted:** 6 hold entries without coordinates are listed with `plottable: false` and no `lat`/`lon`. The 26 low-confidence GeoNames gazetteer leads stay unplotted pending duplicate, shoreline-offset, and off-island review.

## Island buildings (#49)

`twinbeach-map/src/island-buildings.js` groups 53 approximate [OpenStreetMap](https://www.openstreetmap.org/copyright) way midpoints by area (© OpenStreetMap contributors, ODbL 1.0). Eight illustrative neighbors bring the total to 61 roofs. A separate low platform near Coconut is provisional. The Duku cluster replaces the three earlier huts. Dimensions, rotations and uses are unverified. The structures stay anonymous and independent of the location pins. Site verification remains open.

## License & Data Attribution

- Elevation terrain derived from **AWS Open Data Terrain Tiles (Terrarium, `z=14`)** — free and commercially usable.
- Coastline, west beach, west pier and footpaths: **© OpenStreetMap contributors (ODbL 1.0)** (`relation/20405409`, `way/177598452`, `way/177516265`, `way/177516266`, `way/177598454`).
- Village reference (`Kampung Duku`): **GeoNames** (`https://www.geonames.org/1769621/`, **CC BY 4.0**).
- Shoreline reference imagery: **Contains modified Copernicus Sentinel data 2024 and 2026** (`S2B_48NUH_20240628_0_L2A`, `S2C_48NUH_20260325_0_L2A`).
- See `RESEARCH.md` for full commercial licensing guidance (including why free **FABDEM** downloads are avoided in commercial builds).

- Source code: **MIT License** (see `LICENSE`). Map data remains under the data licences above.
