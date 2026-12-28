const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const csp = readFileSync('deploy/_headers', 'utf8').match(/Content-Security-Policy: (.+)/)[1].trim();
const ready = '#loadingVeil.done';
const preview = '#mapFallback';

async function local(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/too many active WebGL contexts|content security policy/i.test(m.text())) errors.push(m.text());
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'file:') return route.continue();
    if (url.origin !== 'http://localhost') {
      errors.push('unexpected request');
      return route.abort();
    }
    return route.fulfill({
      path: path.resolve('deploy', path.basename(url.pathname)),
      headers: { 'Content-Security-Policy': csp }
    });
  });
  return errors;
}

for (const surface of ['offline', 'hosted']) {
  test(surface + ' shows the local map on WebGL failure, retries once and recovers from loss', async ({ page }) => {
    const errors = await local(page);
    await page.setViewportSize({ width: 320, height: 320 });
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      window.attempts = 0;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === 'webgl2' && ++window.attempts <= 2) return null;
        return original.call(this, type, ...args);
      };
    });
    await page.goto(surface === 'offline' ? pathToFileURL(path.resolve('index.html')).href : 'http://localhost/index.html?embed=1');
    const retry = page.getByRole('button', { name: 'Retry 3D map' });
    await expect(retry).toBeFocused();
    await expect(retry).toBeInViewport({ ratio: 1 });
    await expect(page.locator(preview + ' svg')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#sceneRoot canvas')).toHaveCount(0);
    await page.locator(preview + ' summary').click();
    await expect(page.locator(preview + ' .info-link')).toHaveCount(5);
    await expect(page.locator(preview + ' .info-disclaimer')).toBeVisible();
    expect(await page.evaluate(() => window.attempts)).toBe(1);
    await retry.click();
    await expect(retry).toBeFocused();
    expect(await page.evaluate(() => window.attempts)).toBe(2);
    await page.keyboard.press('Enter');
    await expect(page.locator(ready)).toBeAttached();
    await expect(page.locator('#sceneRoot canvas')).toHaveCount(1);
    await page.evaluate(() => {
      const canvas = document.querySelector('#sceneRoot canvas');
      window.restored = new Promise(resolve => canvas.addEventListener('webglcontextrestored', () => resolve(true), { once: true }));
      window.oldContext = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
      window.oldContext.loseContext();
    });
    await expect(retry).toBeVisible();
    await expect(page.locator('#sceneRoot canvas')).toHaveCount(0);
    await page.evaluate(() => {
      window.oldContext.restoreContext();
      return window.restored;
    });
    await expect(page.locator(preview)).toBeVisible();
    await retry.click();
    await expect(page.locator(ready)).toBeAttached();
    await expect(page.locator('#sceneRoot canvas')).toHaveCount(1);
    await page.locator('#btnTour').click();
    await expect(page.locator('#poiDrawer')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#poiDrawer')).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('same-document embed shutdown cancels frames and releases each context before remount', async ({ page }) => {
  const errors = await local(page);
  await page.addInitScript(() => {
    let draws = 0;
    const proto = WebGL2RenderingContext.prototype;
    const disposed = { deleteBuffer: 0, deleteTexture: 0, deleteProgram: 0 };
    for (const method of Object.keys(disposed)) {
      const original = proto[method];
      proto[method] = function (resource) {
        disposed[method]++;
        return original.call(this, resource);
      };
    }
    window.disposed = disposed;
    const draw = proto.drawElements;
    proto.drawElements = function (...args) { draws++; return draw.apply(this, args); };
    window.drawCount = () => draws;
  });
  await page.goto('http://localhost/index.html?embed=1');
  for (let i = 0; i < 3; i++) {
    await expect(page.locator(ready)).toBeAttached();
    await expect(page.locator('#sceneRoot canvas')).toHaveCount(1);
    await expect(page.locator('.plaque-pin')).toHaveCount(16);
    const metrics = await page.evaluate(async () => {
      const canvas = document.querySelector('canvas');
      const gl = canvas.getContext('webgl2');
      const api = window.__TWINBEACH_MAP__;
      api.openLocations();
      const before = { ...window.disposed };
      api.dispose();
      api.dispose();
      const count = window.drawCount();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const released = Object.keys(before).every(key => window.disposed[key] > before[key]);
      return [released, gl.isContextLost(), !canvas.isConnected, count > 0, window.drawCount() === count, !window.__TWINBEACH_MAP__];
    });
    expect(metrics).toEqual([true, true, true, true, true, true]);
    await expect(page.locator('.plaque-pin')).toHaveCount(0);
    await page.evaluate(() => Promise.all([window.TwinBeach.mount(), window.TwinBeach.mount()]));
  }
  await expect(page.locator(ready)).toBeAttached();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('#sceneRoot canvas')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator(ready)).toBeAttached();
  await expect(page.locator('#sceneRoot canvas')).toHaveCount(1);
  expect(errors).toEqual([]);
});

// Stop both responses part way through, so a timer or a fake 100% cannot pass.
test('actual stream lengths drive both downloads, unknown lengths, cancellation and failed retry', async ({ page }) => {
  const pending = [];
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let mode = 'measured';
  const server = http.createServer((req, res) => {
    const file = path.basename(req.url);
    if (!/^(index\.html|app\.[a-f0-9]+\.js|dem\.[a-f0-9]+\.bin|favicon\.svg)$/.test(file)) {
      res.writeHead(404).end();
      return;
    }
    const body = readFileSync(path.join('deploy', file));
    const headers = { 'Cache-Control': 'no-store', 'Content-Security-Policy': csp,
      'Content-Type': ({ '.js': 'text/javascript', '.bin': 'application/octet-stream',
        '.svg': 'image/svg+xml', '.html': 'text/html' })[path.extname(file)] };
    if (!/\.(js|bin)$/.test(file)) return res.writeHead(200, headers).end(body);
    requests.push(file);
    if (mode === 'error' && file.endsWith('.bin')) return res.writeHead(503).end();
    if (mode === 'wrong-build') {
      if (file.endsWith('.js')) body.fill(32);
      return res.writeHead(200, headers).end(body);
    }
    if (mode !== 'unknown') headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    if (mode === 'error' || mode === 'complete') return res.end(body);
    const cut = Math.ceil(body.length / (file.endsWith('.bin') ? 4 : 2));
    res.write(body.subarray(0, cut));
    pending.push(() => res.end(body.subarray(cut)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#mapProgressValue')).toHaveText('50%');
    await expect(page.locator('#terrainProgressValue')).toHaveText('25%');
    expect(requests.length).toBe(2);
    await page.evaluate(() => window.TwinBeach.unmount());
    pending.splice(0).forEach(end => end());
    mode = 'unknown';
    await page.evaluate(() => { window.TwinBeach.mount(); });
    for (const id of ['mapProgress', 'terrainProgress']) {
      await expect(page.locator('#' + id + 'Value')).toHaveText(/bytes$/);
      await expect(page.locator('#' + id)).not.toHaveAttribute('value', /.+/);
    }
    pending.splice(0).forEach(end => end());
    await expect(page.locator(ready)).toBeAttached();
    expect(requests.length).toBe(4);
    mode = 'error';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator(preview)).toBeVisible();
    await expect(page.locator('#sceneRoot canvas')).toHaveCount(0);
    mode = 'wrong-build';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator(preview)).toBeVisible();
    await expect(page.locator('#sceneRoot canvas')).toHaveCount(0);
    mode = 'complete';
    await page.locator('#retryMap').click();
    await expect(page.locator(ready)).toBeAttached();
    await expect(page.locator('#sceneRoot canvas')).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
