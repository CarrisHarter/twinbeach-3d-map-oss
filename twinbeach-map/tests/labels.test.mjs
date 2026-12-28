import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import catalog from "../src/locations.json" with { type: "json" };
import { labelData } from "../scripts/label-data.mjs";

const guest = JSON.parse(labelData());
const review = JSON.parse(labelData(true));
const existing = ["sunrise-beach", "sunset-beach", "kampung-duku"];

test("review keeps the mapped references, without holds or duplicate beach and village pins", () => {
  const expected = catalog.locations.filter(p => !existing.includes(p.id));
  assert.equal(expected.length, 25);
  assert.deepEqual(review.map(p => p.id), expected.map(p => p.id));
  for (const [i, p] of expected.entries()) {
    for (const key of ["lat", "lon", "precision", "name", "unresolved"]) {
      assert.equal(review[i][key], p[key], p.id + " " + key);
    }
  }
  assert.match(review.find(p => p.id === "sibu-coconut-village").warning, /Approximate/);
  assert.equal(review.find(p => p.id === "junansa-villa").warning, "Location unverified");
});

test("public outputs contain only approved geographic labels and no private sources", () => {
  assert.deepEqual(guest.map(p => p.id), [
    "kambau-besar-beach", "teluk-tagal", "teluk-duku", "teluk-tempinis", "tanjung-busong"
  ]);
  const internal = [...review.filter(p => !guest.some(g => g.id === p.id)), ...catalog.holds];
  for (const dir of ["dist", "deploy"]) {
    let found = false;
    for (const file of fs.readdirSync(dir, { recursive: true })) {
      const full = path.join(dir, file);
      if (!fs.statSync(full).isFile()) continue;
      assert.doesNotMatch(file, /private|review|inventory|locations|\.csv$|\.map$/i);
      const text = fs.readFileSync(full, "utf8");
      assert.doesNotMatch(text, /Rimba|Sea.?Gypsy|Junansa|Coconut Village|MYVilla|Sari Pacifica|research[/\\]private|locations\.json|Places\.csv|Footprints\.csv/i);
      for (const p of internal) {
        assert.ok(!text.includes(p.id), file + " contains " + p.id);
        if (p.id !== "twin-beach-sanctuary") assert.ok(!text.includes(p.name), file + " contains " + p.name);
      }
      if (/^(bundle|app\.[a-f0-9]+)\.js$/.test(file)) {
        found = true;
        for (const p of guest) assert.ok(text.includes(p.name), file + " missing " + p.name);
      }
    }
    assert.ok(found, "Build " + dir + " before checking labels");
  }
});
