import { labelData } from "./label-data.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const deployDir = path.join(root, "deploy");
const SITE_ORIGIN = (process.env.SITE_ORIGIN || "https://twinbeach-sanctuary.pages.dev").replace(/\/+$/, "");
const CSP_FRAME_ANCESTORS = (process.env.CSP_FRAME_ANCESTORS || "*").trim();
if (!CSP_FRAME_ANCESTORS || /[\r\n;]/.test(CSP_FRAME_ANCESTORS)) {
  throw new Error(`Invalid CSP_FRAME_ANCESTORS value: ${JSON.stringify(CSP_FRAME_ANCESTORS)}`);
}
const REFERRER_POLICY = "strict-origin-when-cross-origin";
const makePolicy = (loaderDigest, appDigest) => [
  "default-src 'self'",
  `script-src 'self' 'sha256-${loaderDigest}' 'sha256-${appDigest}'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `frame-ancestors ${CSP_FRAME_ANCESTORS}`
].join("; ");
fs.mkdirSync(deployDir, { recursive: true });

// 0. Guard exact Three.js version (0.174.0)
const EXPECTED_THREE_VERSION = "0.174.0";
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const pinnedThreeVersion = pkg.dependencies?.three;
const threePkg = JSON.parse(fs.readFileSync(path.join(root, "node_modules/three/package.json"), "utf8"));
if (pinnedThreeVersion !== EXPECTED_THREE_VERSION) {
  throw new Error(`Expected package.json dependencies.three to be pinned to "${EXPECTED_THREE_VERSION}", got "${pinnedThreeVersion}"`);
}
if (threePkg.version !== EXPECTED_THREE_VERSION) {
  throw new Error(`Expected installed three version "${EXPECTED_THREE_VERSION}", got "${threePkg.version}"`);
}
console.log(`Bundling Three.js v${threePkg.version}`);

// 1. Pack src/pulau-sibu-dem.json losslessly into fingerprinted binary deploy/dem.<hash>.bin
const dem = JSON.parse(fs.readFileSync(path.join(root, "src/pulau-sibu-dem.json"), "utf8"));
const metaBuf = Buffer.from(JSON.stringify(dem.meta), "utf8");
const pad = (4 + metaBuf.length) % 2;
const count = dem.meta.cols * dem.meta.rows;
const binBuf = Buffer.alloc(4 + metaBuf.length + pad + count * 4);
binBuf.writeUInt32LE(metaBuf.length, 0);
metaBuf.copy(binBuf, 4);
const dataOffset = 4 + metaBuf.length + pad;
for (let i = 0; i < count; i++) {
  binBuf.writeUInt16LE(Math.max(0, Math.min(65535, dem.elevQ[i])), dataOffset + i * 2);
}
const distOffset = dataOffset + count * 2;
for (let i = 0; i < count; i++) {
  binBuf.writeInt16LE(Math.max(-32768, Math.min(32767, dem.distQ[i])), distOffset + i * 2);
}
const demHash = crypto.createHash("sha256").update(binBuf).digest("hex").slice(0, 8);
const demFile = `dem.${demHash}.bin`;

// 2. A single self-contained, hash-pinned app and a small streaming loader.
const buildResult = await esbuild.build({
  entryPoints: [path.join(root, "src/main-web.js")],
  bundle: true,
  format: "iife",
  minify: true,
  write: false,
  target: "es2020",
  define: {
    __PLACE_LABELS__: labelData()
  }
});
const jsBuf = Buffer.from(buildResult.outputFiles[0].contents);
const sha256Hex = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const appSha256 = sha256Hex(jsBuf);
const appName = bytes => `app.${sha256Hex(bytes).slice(0, 8)}.js`;
const appFile = appName(jsBuf);

const digest = bytes => crypto.createHash("sha256").update(bytes).digest("base64");
const loader = await esbuild.build({
  entryPoints: [path.join(root, "src/web-start.js")],
  bundle: true, format: "iife", target: "es2020", minify: true, write: false,
  define: {
    __APP_URL__: JSON.stringify("./" + appFile),
    __APP_DIGEST__: JSON.stringify(digest(jsBuf)),
    __APP_BYTES__: String(jsBuf.length),
    __DEM_URL__: JSON.stringify("./" + demFile),
    __DEM_BYTES__: String(binBuf.length)
  }
});
const bootstrap = loader.outputFiles[0].text.trim();
if (/<\/script/i.test(bootstrap)) throw new Error("Invalid inline loader");
const APP_CSP = makePolicy(digest(bootstrap), digest(jsBuf));

// 2b. Read social preview image + favicon assets
const ogSrcBuf = fs.readFileSync(path.join(root, "assets/og-image.jpg"));
const ogHash = crypto.createHash("sha256").update(ogSrcBuf).digest("hex").slice(0, 8);
const ogImageFile = `og-image.${ogHash}.jpg`;
const ogImageUrl = `${SITE_ORIGIN}/${ogImageFile}`;

const faviconSrcBuf = fs.readFileSync(path.join(root, "assets/favicon.svg"));
const faviconFile = "favicon.svg";

// Whole-folder uploads include files outside _meta.json. Never retire files
// by filename/content heuristics; identify proven prior map outputs only by
// full 256-bit SHA-256 or fail closed and preserve unrecognized files.
if (!fs.lstatSync(deployDir).isDirectory()) throw new Error("Expected a real deploy directory");
const provenPriorApps = new Map([
  // Verified pre-loader main (2f1ab6b2) website app output.
  ["app.9dff926e.js", "9dff926e6c19b570d5f7fe97388244f257a7abbdbc8d0cb2382b6a97e4dfe023"]
]);
function readRegularUtf8(file) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  if (!stat.isFile() || stat.nlink !== 1) return null;
  return fs.readFileSync(file, "utf8");
}
// Also recognize a prior app cryptographically pinned across the existing
// index.html inline loader, _headers CSP and (when present) _worker.js CSP.
const priorHtml = readRegularUtf8(path.join(deployDir, "index.html"));
const priorHeaders = readRegularUtf8(path.join(deployDir, "_headers"));
const priorWorker = readRegularUtf8(path.join(deployDir, "_worker.js"));
if (priorHtml && priorHeaders) {
  const priorScripts = [...priorHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const headerCsp = priorHeaders.match(/^\s*Content-Security-Policy:\s*([^\r\n]+)$/m)?.[1] || "";
  const cspHashes = [...headerCsp.matchAll(/'sha256-([A-Za-z0-9+/=]{43,44})'/g)].map(m => m[1]);
  if (priorScripts.length === 1 && cspHashes.length === 2) {
    const priorLoader = priorScripts[0][1];
    const [priorLoaderB64, priorAppB64] = cspHashes;
    const urlMatch = priorLoader.match(/\.\/(app\.[0-9a-f]{8}\.js)\b/i);
    const priorAppHex = Buffer.from(priorAppB64, "base64").toString("hex");
    const workerMatches =
      priorWorker === null ||
      (priorWorker.includes(`'sha256-${priorLoaderB64}'`) && priorWorker.includes(`'sha256-${priorAppB64}'`));
    if (
      urlMatch &&
      priorAppHex.length === 64 &&
      digest(Buffer.from(priorLoader, "utf8")) === priorLoaderB64 &&
      urlMatch[1].toLowerCase() === `app.${priorAppHex.slice(0, 8)}.js` &&
      priorLoader.includes(priorAppB64) &&
      workerMatches
    ) {
      provenPriorApps.set(urlMatch[1].toLowerCase(), priorAppHex);
    }
  }
}

const existingApps = fs.readdirSync(deployDir).filter(name => /^app\.[0-9a-f]{8}\.js$/i.test(name));
function verifyApp(name) {
  const file = path.join(deployDir, name);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error("Unexpected linked or non-file app: " + name);
  const bytes = fs.readFileSync(file);
  const expectedPriorHex = provenPriorApps.get(name.toLowerCase());
  const known = name === appFile
    ? bytes.equals(jsBuf)
    : Boolean(expectedPriorHex) && sha256Hex(bytes) === expectedPriorHex;
  if (!known) throw new Error("Unrecognized deploy app: " + name);
  return file;
}
for (const name of existingApps) verifyApp(name);

fs.writeFileSync(path.join(deployDir, demFile), binBuf);
if (!existingApps.includes(appFile)) fs.writeFileSync(path.join(deployDir, appFile), jsBuf, { flag: "wx" });
fs.writeFileSync(path.join(deployDir, ogImageFile), ogSrcBuf);
fs.writeFileSync(path.join(deployDir, faviconFile), faviconSrcBuf);

// 3. Build clean standalone deploy/index.html (zero external CDN / importmap + OG tags)
let html = fs.readFileSync(path.join(root, "index.html"), "utf8");

// Rewrite favicon path for deployed root (or inject if missing)
if (html.includes('href="./assets/favicon.svg"')) {
  html = html.replace('href="./assets/favicon.svg"', 'href="./favicon.svg"');
} else {
  html = html.replace("<title>", `<link rel="icon" type="image/svg+xml" href="./favicon.svg" />\n<title>`);
}

// Inject OpenGraph & Twitter share tags for WhatsApp / iMessage / social previews
const ogAlt = "Twin Beach Sanctuary on Pulau Sibu, Johor — illustrated 3D map preview with editorial pins for Sunrise Beach, Sunset Beach, A-Frame Chalets, and Turtle Hatchery.";
const ogTags = `<meta name="description" content="Explore Twin Beach Sanctuary on Pulau Sibu, Johor in interactive 3D — from Sunrise Beach to Sunset Beach, coral reefs, and stargazing skies." />
<link rel="canonical" href="${SITE_ORIGIN}/" />
<meta property="og:site_name" content="Twin Beach Sanctuary" />
<meta property="og:url" content="${SITE_ORIGIN}/" />
<meta property="og:title" content="Twin Beach Sanctuary — Interactive 3D Island Map" />
<meta property="og:description" content="Explore our 40-acre sanctuary on Pulau Sibu, Johor in interactive 3D — switch between Sunrise, Midday, Sunset, and Stargazing." />
<meta property="og:type" content="website" />
<meta property="og:image" content="${ogImageUrl}" />
<meta property="og:image:type" content="image/jpeg" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${ogAlt}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="Twin Beach Sanctuary — Interactive 3D Island Map" />
<meta name="twitter:description" content="Explore our 40-acre sanctuary on Pulau Sibu, Johor in interactive 3D — switch between Sunrise, Midday, Sunset, and Stargazing." />
<meta name="twitter:image" content="${ogImageUrl}" />
<meta name="twitter:image:alt" content="${ogAlt}" />
<meta name="theme-color" content="#1f74bc" />
<title>`;
html = html.replace("<title>", ogTags);

// Remove internal studio/gallery back-links block
html = html.replace(/\s*<div class="crest-links">[\s\S]*?<\/div>/, "");
html = html.replace(/\s*<script src="\.\/dist\/bundle\.js"><\/script>/, () => `\n<script>${bootstrap}</script>`);

// Build-time safety assertions
if (!html.includes(`<script>${bootstrap}</script>`)) {
  throw new Error(`deploy/index.html is missing expected loader for ./${appFile}`);
}
if (!html.includes(`<meta property="og:image" content="${ogImageUrl}" />`)) {
  throw new Error(`deploy/index.html is missing expected og:image tag for ${ogImageUrl}`);
}
if (!html.includes('<meta property="og:image:width" content="1200" />') || !html.includes('<meta property="og:image:height" content="630" />')) {
  throw new Error("deploy/index.html is missing og:image dimension tags");
}
if (!html.includes('<meta name="twitter:card" content="summary_large_image" />')) {
  throw new Error("deploy/index.html is missing twitter:card tag");
}
if (!html.includes('href="./favicon.svg"')) {
  throw new Error("deploy/index.html is missing ./favicon.svg link");
}
if (html.includes("cdn.jsdelivr.net") || html.includes("importmap")) {
  throw new Error("Unexpected cdn.jsdelivr.net or importmap reference found in deploy/index.html");
}
if (jsBuf.toString("utf8").includes("cdn.jsdelivr.net")) {
  throw new Error(`Unexpected cdn.jsdelivr.net reference found in deploy/${appFile}`);
}
// Check zero Japanese chars just in case
if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(html)) {
  throw new Error("Unexpected CJK characters found in deploy/index.html");
}
fs.writeFileSync(path.join(deployDir, "index.html"), html, "utf8");

// 4. Optional password gate worker + Cloudflare Pages _headers
const authWorkerSrc = path.join(__dirname, "auth-worker.js");
const authWorkerOut = path.join(deployDir, "_worker.js");
const hasAuthWorker = fs.existsSync(authWorkerSrc);
if (hasAuthWorker) {
  let workerSrc = fs.readFileSync(authWorkerSrc, "utf8");
  workerSrc = workerSrc
    .replaceAll("__SITE_ORIGIN__", SITE_ORIGIN)
    .replaceAll("__OG_IMAGE_PATH__", `/${ogImageFile}`)
    .replaceAll("__APP_CSP__", APP_CSP)
    .replaceAll("__REFERRER_POLICY__", REFERRER_POLICY);
  if (
    workerSrc.includes("__SITE_ORIGIN__") ||
    workerSrc.includes("__OG_IMAGE_PATH__") ||
    workerSrc.includes("__APP_CSP__") ||
    workerSrc.includes("__REFERRER_POLICY__")
  ) {
    throw new Error("Unreplaced placeholder remained in deploy/_worker.js");
  }
  fs.writeFileSync(authWorkerOut, workerSrc, "utf8");
  console.log(`/_worker.js -> built from scripts/auth-worker.js (password gate enabled; public preview: /favicon.svg, /${ogImageFile})`);
} else if (fs.existsSync(authWorkerOut)) {
  fs.unlinkSync(authWorkerOut);
}

const htmlCacheControl = hasAuthWorker ? "private, no-cache, no-store" : "public, no-cache";
const versionedCachePrefix = hasAuthWorker ? "private" : "public";
const headersContent = [
  "/*",
  "  X-Content-Type-Options: nosniff",
  `  Referrer-Policy: ${REFERRER_POLICY}`,
  `  Content-Security-Policy: ${APP_CSP}`,
  "",
  "/",
  `  Cache-Control: ${htmlCacheControl}`,
  "",
  "/index.html",
  `  Cache-Control: ${htmlCacheControl}`,
  "",
  "/*.js",
  `  Cache-Control: ${versionedCachePrefix}, max-age=31536000, immutable`,
  "",
  "/*.bin",
  `  Cache-Control: ${versionedCachePrefix}, max-age=31536000, immutable`,
  "",
  "/favicon.svg",
  "  Cache-Control: public, max-age=86400",
  "",
  "/*.jpg",
  "  Cache-Control: public, max-age=31536000, immutable",
  ""
].join("\n");

// Build-time assertions for _headers policy
if (!headersContent.includes("X-Content-Type-Options: nosniff")) {
  throw new Error("deploy/_headers is missing X-Content-Type-Options: nosniff");
}
if (!headersContent.includes(`Referrer-Policy: ${REFERRER_POLICY}`)) {
  throw new Error(`deploy/_headers is missing Referrer-Policy: ${REFERRER_POLICY}`);
}
if (!headersContent.includes(`Content-Security-Policy: ${APP_CSP}`)) {
  throw new Error("deploy/_headers is missing expected Content-Security-Policy");
}
if (!headersContent.includes(`/index.html\n  Cache-Control: ${htmlCacheControl}`) || !htmlCacheControl.includes("no-cache")) {
  throw new Error("deploy/_headers is missing no-cache rule for /index.html");
}
if (!headersContent.includes(`/*.js\n  Cache-Control: ${versionedCachePrefix}, max-age=31536000, immutable`)) {
  throw new Error("deploy/_headers is missing immutable Cache-Control rule for /*.js");
}
if (!headersContent.includes(`/*.bin\n  Cache-Control: ${versionedCachePrefix}, max-age=31536000, immutable`)) {
  throw new Error("deploy/_headers is missing immutable Cache-Control rule for /*.bin");
}
const headersOut = path.join(deployDir, "_headers");
fs.writeFileSync(headersOut, headersContent, "utf8");
const headersBytes = fs.readFileSync(headersOut);
const headersHash = crypto.createHash("sha256").update(headersBytes).digest("hex").slice(0, 32);

// 5. Compute 32-char lowercase hex hashes for Cloudflare Pages Direct Upload manifest (static assets only)
const files = [
  { name: "index.html", path: "/index.html", ext: "html", contentType: "text/html; charset=utf-8" },
  { name: appFile, path: `/${appFile}`, ext: "js", contentType: "application/javascript; charset=utf-8" },
  { name: demFile, path: `/${demFile}`, ext: "bin", contentType: "application/octet-stream" },
  { name: faviconFile, path: "/favicon.svg", ext: "svg", contentType: "image/svg+xml" },
  { name: ogImageFile, path: `/${ogImageFile}`, ext: "jpg", contentType: "image/jpeg" }
];
// Revalidate the retained current app against the in-memory build output
// before recording _meta.json or proposing any retirement.
verifyApp(appFile);
const expectedOutputs = new Map([
  ["index.html", Buffer.from(html, "utf8")],
  [appFile, jsBuf],
  [demFile, binBuf],
  [faviconFile, faviconSrcBuf],
  [ogImageFile, ogSrcBuf]
]);
const meta = files.map(f => {
  const bytes = fs.readFileSync(path.join(deployDir, f.name));
  if (!bytes.equals(expectedOutputs.get(f.name))) {
    throw new Error(`Deploy output changed before manifest: ${f.name}`);
  }
  const b64 = bytes.toString("base64");
  const hash = crypto.createHash("sha256").update(b64 + f.ext).digest("hex").slice(0, 32);
  console.log(`${f.path} -> ${bytes.length} bytes (${(bytes.length / 1024).toFixed(1)} KB) | b64=${b64.length} | hash=${hash}`);
  return { ...f, size: bytes.length, hash, b64Len: b64.length };
});

console.log(`/_headers -> ${headersBytes.length} bytes | sha256=${headersHash} | frame-ancestors=${CSP_FRAME_ANCESTORS}`);
fs.writeFileSync(path.join(deployDir, "_meta.json"), JSON.stringify(meta, null, 2));
// Do not retire a proven prior app unless every replacement output succeeded
// and the retained current app still matches the in-memory build byte for byte.
for (const name of existingApps) {
  if (name !== appFile) {
    verifyApp(appFile);
    fs.unlinkSync(verifyApp(name));
  }
}
console.log("Clean deploy package written to:", deployDir);
