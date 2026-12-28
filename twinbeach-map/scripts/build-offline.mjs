import * as esbuild from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { labelData } from "./label-data.mjs";

const review = process.argv.includes("--review");
const watch = process.argv.includes("--watch");
const root = review ? fs.mkdtempSync(path.join(os.tmpdir(), "twinbeach-review-")) : ".";
const options = {
  entryPoints: ["src/main.js"], bundle: true, format: "iife", target: "es2020",
  minify: !watch, outfile: path.join(root, "dist/bundle.js"),
  define: { __PLACE_LABELS__: labelData(review) }
};
if (watch) await (await esbuild.context(options)).watch();
else await esbuild.build(options);
if (review) {
  fs.mkdirSync(path.join(root, "assets"));
  fs.copyFileSync("assets/favicon.svg", path.join(root, "assets/favicon.svg"));
  const html = fs.readFileSync("index.html", "utf8")
    .replace("<title>", "<title>Private review · ")
    .replace("All Locations</h2>", "Private review · All Locations</h2>");
  fs.writeFileSync(path.join(root, "index.html"), html);
  console.log(path.join(root, "index.html"));
}
