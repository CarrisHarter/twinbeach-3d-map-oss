# Deploying & Embedding the Twin Beach Sanctuary 3D Map

**Art Direction:** `#05 Studio Ghibli Hand-Painted Cel`  
**Labeling System:** `#04 Luxury Serif Editorial Plaques` (collision-aware auto-declutter)  
**Ongoing Cost:** **\$0/month** (static self-hosted bundle, no Google Maps / Mapbox API fees)

---

## 1. Free Hosting on Cloudflare Pages (\$0, Unlimited Bandwidth)

1. Run `npm.cmd run build:deploy` inside `twinbeach-map/` to generate the self-hosted `twinbeach-map/deploy/` folder (bundled Three.js `0.174.0`, binary terrain `dem.<hash>.bin`, content-hashed `app.<hash>.js`, Cloudflare `_headers`, and zero external CDN dependency).
2. Push to a GitHub repo connected to Cloudflare Pages — or drag-and-drop the `twinbeach-map/deploy/` folder directly inside **Cloudflare Dashboard → Workers & Pages → Create → Upload assets**.
3. Map a custom subdomain like `https://map.twinbeachsanctuary.com`.
4. Zero build step required on Cloudflare — `deploy/` is self-contained (while `dist/bundle.js` from `npm.cmd run build` is the offline local bundle for opening `index.html` directly).

---

### Local label review

1. Run `npm.cmd run build:review` and open the printed temporary `index.html` path locally. Keep this folder and its screenshots private.
2. Open **All Locations → Island places** for the additional mapped references. Select a name to inspect the area with buildings visible. Crowded labels remain available through this list. Unverified sites do not identify buildings or confirm services.
3. For guest builds, run `npm.cmd run build`, `npm.cmd run build:deploy` and `npm.cmd run test:gate`. The last command checks both output folders for private names and research files. Guest labels are selected at build time in `scripts/label-data.mjs`.

## 2. Universal Website Embed (`<iframe>`)

Works on **Next.js / React, Webflow, Framer, WordPress, or Squarespace**:

```html
<iframe
  src="https://map.twinbeachsanctuary.com/?embed=1"
  title="Explore Twin Beach Sanctuary in 3D"
  style="width:100%;height:680px;border:0;border-radius:12px;"
  loading="lazy"
  allow="fullscreen">
</iframe>
```

### Closing and reopening the map

For a same-origin embed, call `iframe.contentWindow.TwinBeach.unmount()` before removing the frame or hiding it for an extended period. Call `iframe.contentWindow.TwinBeach.mount()` to start a new view in the same document. Both calls are safe to repeat. Unmount cancels pending downloads and frames, releases map listeners and graphics resources, and clears the interactive map handle. Navigation also runs cleanup on `pagehide`. A page restored from the browser cache starts a fresh view.

The web build streams the application and terrain together. Its loading bars use measured bytes, with an indeterminate display when a useful size is missing. Keep the generated security policy, loader and fingerprinted app together. Only the current files listed in the generated manifest are active. If graphics or data are unavailable, an illustrated map stays accessible with credits. Retry starts a new attempt only when the visitor chooses it.

**Optional URL query parameters:**
- `?embed=1` — compacts the top-left crest and hides internal studio/gallery back-links.
- `?time=sunrise` | `?time=midday` | `?time=sunset` | `?time=night` — sets the opening lighting edition (e.g., open a sunset dining page straight in **Golden Hour**!).

---

## 3. Wire Up Booking & Modal Actions (`postMessage`)

When a guest clicks the primary CTA inside any POI drawer (e.g., **Inquire / Book A-Frame** or **Reserve Floating Table**), the map fires a clean `postMessage` event to the parent website:

```javascript
window.addEventListener("message", (event) => {
  if (event.data?.type !== "TWINBEACH_POI_ACTION") return;
  const { poiId, name, action } = event.data;

  // Example: connect directly to your future booking engine or room modal
  if (action === "book_aframe_chalet") {
    openBookingModal("a-frame-chalet");
  } else if (action === "experience_floating_dining") {
    openDiningInquiry();
  }
});
```

---

## 4. Next Steps for Exact Real-World Placement

To snap every chalet, jetty, hatchery, and trail to your exact property layout:
1. Share a rough sketch, site plan PDF, or Google Maps pin list of the 40 acres.
2. Replace `aFrameSpots`, `kampungSpots`, `hatcheryPos`, and `diningPos` in `src/world.js`.
3. Run `npm.cmd run build` to regenerate `dist/bundle.js`.
