import catalog from "../src/locations.json" with { type: "json" };

// Only publish approved geographic context. Never pass source notes or holds.
const guestIds = new Set([
  "kambau-besar-beach", "teluk-tempinis", "teluk-duku", "teluk-tagal", "tanjung-busong"
]);
const existing = new Set(["sunrise-beach", "sunset-beach", "kampung-duku"]);

export function labelData(review = false) {
  return JSON.stringify(catalog.locations
    .filter(p => !existing.has(p.id) && (review || guestIds.has(p.id)))
    .map(({ id, name, lat, lon, group, precision, unresolved }) => ({
      id, name, lat, lon, group, precision, unresolved,
      overview: ["kambau-besar-beach", "teluk-tempinis", "tanjung-busong"].includes(id)
        || (group === "lodging" && !unresolved),
      warning: review && id === "junansa-villa" ? "Location unverified" :
        review && id === "sibu-coconut-village" ? "Approximate · unverified" : ""
    })));
}
