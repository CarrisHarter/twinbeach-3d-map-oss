const COOKIE_NAME = "tb_auth";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const TOKEN_PREFIX = "tb-auth-v1:";
const SITE_ORIGIN = "https://twinbeach-sanctuary.pages.dev";
const OG_IMAGE_PATH = "/og-image.bf860aa9.jpg";
const APP_CSP = "default-src 'self'; script-src 'self' 'sha256-xU7JfnNPSoaBLeQWsEqGoC4ZaWB2PBsx7qWD+1NJFfY=' 'sha256-HpP4/DGkpTA9Ywidr1oG31oyhw221Qtj5dgB3pL+MkY='; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors *";
const REFERRER_POLICY = "strict-origin-when-cross-origin";
const PUBLIC_PREVIEW_PATHS = new Set(["/favicon.svg", OG_IMAGE_PATH]);

const encoder = new TextEncoder();

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

async function sha256Bytes(str) {
  const buf = await crypto.subtle.digest("SHA-256", encoder.encode(str));
  return new Uint8Array(buf);
}

function timingSafeEqualBytes(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  if (typeof crypto.subtle.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

function parseCookie(header, name) {
  if (!header) return null;
  const parts = header.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) return part.slice(eq + 1).trim();
  }
  return null;
}

function sanitizeNext(nextVal) {
  if (typeof nextVal !== "string") return "/";
  const v = nextVal.trim();
  if (!v.startsWith("/") || v.startsWith("//") || v.startsWith("/__auth/")) {
    return "/";
  }
  return v;
}

async function isAuthenticated(request, env) {
  const token = parseCookie(request.headers.get("Cookie"), COOKIE_NAME);
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot === -1 || token.indexOf(".", dot + 1) !== -1) return false;

  const expStr = token.slice(0, dot);
  const sigHex = token.slice(dot + 1);
  if (!/^\d+$/.test(expStr) || !/^[0-9a-f]{64}$/.test(sigHex)) return false;

  const exp = Number(expStr);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(exp) || exp <= now) return false;

  const expectedHex = await hmacHex(env.AUTH_COOKIE_SECRET, TOKEN_PREFIX + expStr);
  return timingSafeEqualBytes(encoder.encode(sigHex), encoder.encode(expectedHex));
}

function loginPageHtml(nextPath, errorMessage) {
  const origin = SITE_ORIGIN.startsWith("http") ? SITE_ORIGIN : "https://twinbeach-sanctuary.pages.dev";
  const ogImageUrl = OG_IMAGE_PATH.startsWith("/") ? origin + OG_IMAGE_PATH : origin + "/og-image.jpg";
  const errBlock = errorMessage
    ? `<p class="error" role="alert">${escapeHtml(errorMessage)}</p>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<meta name="robots" content="noindex, nofollow" />
<meta name="description" content="Explore Twin Beach Sanctuary on Pulau Sibu, Johor in interactive 3D — from Sunrise Beach to Sunset Beach, coral reefs, and stargazing skies." />
<meta property="og:site_name" content="Twin Beach Sanctuary" />
<meta property="og:url" content="${escapeHtml(origin)}/" />
<meta property="og:title" content="Twin Beach Sanctuary — Interactive 3D Island Map" />
<meta property="og:description" content="Explore our 40-acre sanctuary on Pulau Sibu, Johor in interactive 3D — switch between Sunrise, Midday, Sunset, and Stargazing." />
<meta property="og:type" content="website" />
<meta property="og:image" content="${escapeHtml(ogImageUrl)}" />
<meta property="og:image:type" content="image/jpeg" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="Twin Beach Sanctuary on Pulau Sibu, Johor — illustrated 3D map preview with editorial pins for Sunrise Beach, Sunset Beach, A-Frame Chalets, and Turtle Hatchery." />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="Twin Beach Sanctuary — Interactive 3D Island Map" />
<meta name="twitter:description" content="Explore our 40-acre sanctuary on Pulau Sibu, Johor in interactive 3D — switch between Sunrise, Midday, Sunset, and Stargazing." />
<meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
<meta name="twitter:image:alt" content="Twin Beach Sanctuary on Pulau Sibu, Johor — illustrated 3D map preview with editorial pins for Sunrise Beach, Sunset Beach, A-Frame Chalets, and Turtle Hatchery." />
<meta name="theme-color" content="#f4efe4" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<title>Twin Beach Sanctuary — Private Preview</title>
<style>
  :root {
    --bg: #f4efe4;
    --card: #fbf8f1;
    --ink: #1b2527;
    --muted: #5c6869;
    --gold: #a88346;
    --teal: #115159;
    --coral: #b34227;
    --border: rgba(27, 37, 39, 0.16);
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; min-height: 100dvh;
    background: var(--bg); color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
    -webkit-font-smoothing: antialiased;
    display: grid; place-items: center;
  }
  main {
    width: min(400px, calc(100vw - 32px));
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 32px 28px 28px;
    box-shadow: 0 18px 44px rgba(10, 32, 38, 0.12);
    text-align: center;
  }
  .eyebrow {
    font-size: 10px; font-weight: 700; letter-spacing: 0.2em;
    text-transform: uppercase; color: var(--gold); margin: 0 0 8px;
  }
  h1 {
    font-family: Georgia, "Times New Roman", "Palatino Linotype", serif;
    font-size: 26px; font-weight: 400; letter-spacing: 0.015em;
    margin: 0 0 8px; line-height: 1.15;
  }
  .sub {
    margin: 0 0 24px; font-size: 13px; color: var(--muted); line-height: 1.5;
  }
  form { display: flex; flex-direction: column; gap: 12px; text-align: left; }
  label {
    font-size: 10.5px; font-weight: 700; letter-spacing: 0.12em;
    text-transform: uppercase; color: var(--muted);
  }
  input[type="password"] {
    width: 100%; padding: 12px 14px; font-size: 16px;
    border: 1px solid var(--border); border-radius: 4px;
    background: #ffffff; color: var(--ink);
    outline: none; transition: border-color 0.18s ease, box-shadow 0.18s ease;
  }
  input[type="password"]:focus {
    border-color: var(--teal);
    box-shadow: 0 0 0 3px rgba(17, 81, 89, 0.14);
  }
  button {
    margin-top: 4px; width: 100%; padding: 12px 16px;
    border: 0; border-radius: 4px;
    background: var(--teal); color: #fbf8f1;
    font-size: 12px; font-weight: 700; letter-spacing: 0.12em;
    text-transform: uppercase; cursor: pointer;
    transition: background 0.18s ease;
  }
  button:hover { background: #0d3f45; }
  .error {
    margin: 0; padding: 9px 12px; border-radius: 4px;
    background: rgba(179, 66, 39, 0.1); color: var(--coral);
    border: 1px solid rgba(179, 66, 39, 0.28);
    font-size: 12.5px; text-align: center;
  }
  .note {
    margin: 18px 0 0; font-size: 11px; color: var(--muted);
  }
</style>
</head>
<body>
<main>
  <p class="eyebrow">Pulau Sibu &middot; Private Preview</p>
  <h1>Twin Beach Sanctuary</h1>
  <p class="sub">Enter the preview password to unlock the interactive 3D island map.</p>
  <form method="post" action="/__auth/login">
    <input type="hidden" name="next" value="${escapeHtml(nextPath)}" />
    <label for="pw">Password</label>
    <input id="pw" type="password" name="password" autocomplete="current-password" required autofocus />
    ${errBlock}
    <button type="submit">Unlock 3D Map</button>
  </form>
  <p class="note">Session stays unlocked for 7 days on this device.</p>
</main>
</body>
</html>`;
}

function loginHeaders() {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": REFERRER_POLICY,
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
  };
}

function textDeny(status, body) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    }
  });
}

export default {
  async fetch(request, env) {
    // Fail closed if secrets are not configured
    if (!env.ACCESS_PASSWORD || !env.AUTH_COOKIE_SECRET) {
      return textDeny(503, "Access gate misconfigured: missing required secrets.");
    }

    const url = new URL(request.url);

    // Logout route
    if (url.pathname === "/__auth/logout") {
      return new Response(null, {
        status: 303,
        headers: {
          Location: "/",
          "Set-Cookie": `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
          "Cache-Control": "private, no-store",
          "X-Robots-Tag": "noindex, nofollow"
        }
      });
    }

    // Login POST route
    if (url.pathname === "/__auth/login") {
      if (request.method !== "POST") {
        return textDeny(405, "Method Not Allowed");
      }
      const origin = request.headers.get("Origin");
      const fetchSite = request.headers.get("Sec-Fetch-Site");
      if (origin && origin !== "null" && origin !== url.origin) {
        return textDeny(403, "Forbidden: invalid origin.");
      }
      if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
        return textDeny(403, "Forbidden: cross-site request.");
      }

      let submittedPassword = "";
      let nextVal = "/";
      try {
        const contentType = request.headers.get("Content-Type") || "";
        if (contentType.includes("application/x-www-form-urlencoded")) {
          const params = new URLSearchParams(await request.text());
          submittedPassword = params.get("password") || "";
          nextVal = params.get("next") || "/";
        } else {
          const form = await request.formData();
          submittedPassword = String(form.get("password") || "");
          nextVal = String(form.get("next") || "/");
        }
      } catch {
        return textDeny(400, "Bad Request");
      }
      submittedPassword = submittedPassword.trim();

      const nextPath = sanitizeNext(nextVal);
      const [submittedHash, expectedHash] = await Promise.all([
        sha256Bytes(submittedPassword),
        sha256Bytes(env.ACCESS_PASSWORD)
      ]);

      if (!timingSafeEqualBytes(submittedHash, expectedHash)) {
        return new Response(
          loginPageHtml(nextPath, "Incorrect password. Please try again."),
          { status: 401, headers: loginHeaders() }
        );
      }

      const expStr = String(Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS);
      const sigHex = await hmacHex(env.AUTH_COOKIE_SECRET, TOKEN_PREFIX + expStr);

      return new Response(null, {
        status: 303,
        headers: {
          Location: nextPath,
          "Set-Cookie": `${COOKIE_NAME}=${expStr}.${sigHex}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`,
          "Cache-Control": "private, no-store",
          "X-Robots-Tag": "noindex, nofollow"
        }
      });
    }

    // Serve public social-preview assets without auth so WhatsApp/iMessage/tabs work while the map stays locked
    if ((request.method === "GET" || request.method === "HEAD") && PUBLIC_PREVIEW_PATHS.has(url.pathname)) {
      const previewRes = await env.ASSETS.fetch(request);
      const previewHeaders = new Headers(previewRes.headers);
      previewHeaders.set("X-Content-Type-Options", "nosniff");
      previewHeaders.set("Referrer-Policy", REFERRER_POLICY);
      previewHeaders.set("Content-Security-Policy", APP_CSP);
      if (url.pathname === OG_IMAGE_PATH && OG_IMAGE_PATH.startsWith("/")) {
        previewHeaders.set("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        previewHeaders.set("Cache-Control", "public, max-age=86400");
      }
      return new Response(previewRes.body, {
        status: previewRes.status,
        statusText: previewRes.statusText,
        headers: previewHeaders
      });
    }

    // Require valid signed cookie for all assets and pages
    const authed = await isAuthenticated(request, env);
    if (!authed) {
      const accept = request.headers.get("Accept") || "";
      const isHtmlNav =
        request.method === "GET" &&
        (accept.includes("text/html") || url.pathname === "/" || url.pathname === "/index.html");

      if (isHtmlNav) {
        const nextPath = sanitizeNext(url.pathname + url.search);
        return new Response(loginPageHtml(nextPath, ""), {
          status: 200,
          headers: loginHeaders()
        });
      }
      return textDeny(401, "Authentication required");
    }

    // Serve protected static asset from Cloudflare Pages asset store
    const assetRes = await env.ASSETS.fetch(request);
    const headers = new Headers(assetRes.headers);
    headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", REFERRER_POLICY);
    headers.set("Content-Security-Policy", APP_CSP);
    headers.set("Vary", "Cookie");
    if (url.pathname.endsWith(".js") || url.pathname.endsWith(".bin")) {
      headers.set("Cache-Control", "private, max-age=31536000, immutable");
    } else {
      headers.set("Cache-Control", "private, no-cache, no-store");
    }

    return new Response(assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers
    });
  }
};
