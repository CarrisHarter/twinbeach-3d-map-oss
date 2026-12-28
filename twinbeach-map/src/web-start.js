import { installMap } from "./map-session.js";

// The build embeds this small, hash-authorized loader in the protected HTML.
// Fetch each asset once, in parallel. A body reader returns *decoded* bytes.
function progress(id) {
  const bar = document.getElementById(id);
  const output = document.getElementById(id + "Value");
  bar.removeAttribute("value");
  output.textContent = "";
  return (loaded, total, done) => {
    if (done) {
      bar.value = 100;
      output.textContent = "100%";
    } else if (total > 0 && loaded < total) {
      const value = Math.floor(loaded * 100 / total);
      bar.value = value;
      output.textContent = value + "%";
    } else {
      bar.removeAttribute("value");
      output.textContent = loaded.toLocaleString("en") + " bytes";
    }
  };
}

async function download(url, size, signal, update, integrity) {
  const response = await fetch(url, { signal, mode: "same-origin", redirect: "error", integrity });
  if (signal.aborted) return;
  if (!response.ok) throw new Error("Map asset unavailable");
  const encoding = response.headers.get("Content-Encoding");
  const length = Number(response.headers.get("Content-Length"));
  // For a compressed version of this fingerprinted asset the wire length
  // would be wrong. Use the exact decoded byte length recorded at build time.
  const total = encoding && encoding !== "identity" ? size : length === size ? size : 0;
  const bytes = new Uint8Array(size);
  let used = 0;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (signal.aborted) return;
        if (done) break;
        bytes.set(value, used);
        used += value.length;
        update(used, total, false);
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    const body = new Uint8Array(await response.arrayBuffer());
    if (signal.aborted) return;
    bytes.set(body);
    used = body.length;
  }
  if (used !== size) throw new Error("Incomplete download");
  update(used, total, true);
  return bytes.buffer;
}

let startMap;
async function loadScript(signal, update) {
  if (startMap) return startMap;
  // Detaching a pending <script src> cannot stop it executing later. Keep the
  // request owned by this mount. Without Web Crypto the browser buffers and
  // verifies Fetch SRI before exposing the body, so progress stays indeterminate.
  const subtle = globalThis.crypto?.subtle;
  if (!subtle && !("integrity" in Request.prototype)) throw new Error("Integrity checks unavailable");
  const integrity = subtle ? undefined : "sha256-" + __APP_DIGEST__;
  const bytes = await download(__APP_URL__, __APP_BYTES__, signal, update, integrity);
  if (signal.aborted) return;
  if (subtle) {
    const hash = new Uint8Array(await subtle.digest("SHA-256", bytes));
    if (signal.aborted) return;
    if (btoa(String.fromCharCode(...hash)) !== __APP_DIGEST__) throw new Error("Incorrect map build");
  }

  // No asynchronous work between the final liveness check and consuming the
  // starter. CSP permits exactly these verified bytes, without eval or blob URLs.
  const script = document.createElement("script");
  try {
    script.textContent = new TextDecoder().decode(bytes);
    document.head.append(script);
    if (typeof window.__startTwinBeach !== "function") throw new Error("Map did not start");
    startMap = window.__startTwinBeach;
    delete window.__startTwinBeach;
    return startMap;
  } finally {
    script.remove();
  }
}

installMap(async scope => {
  const { signal } = scope;
  document.getElementById("downloads").hidden = false;
  document.getElementById("appRow").hidden = Boolean(startMap);
  const [start, terrain] = await Promise.all([
    loadScript(signal, progress("mapProgress")),
    download(__DEM_URL__, __DEM_BYTES__, signal, progress("terrainProgress"))
  ]);
  if (!signal.aborted) start(scope, terrain);
});
