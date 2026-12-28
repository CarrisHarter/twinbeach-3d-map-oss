const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const csp = readFileSync('deploy/_headers', 'utf8').match(/Content-Security-Policy: (.+)/)[1].trim();
const pauseAt = 32768;

// A real socket distinguishes aborting the network transfer from ignoring an
// onload event or detaching a script that can still execute in the document.
async function heldDownloads(page, webCrypto) {
  const downloads = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/multiple instances of Three|too many active WebGL contexts|content security policy/i.test(message.text())) {
      errors.push(message.text());
    }
  });
  await page.addInitScript(enabled => {
    if (!enabled) Object.defineProperty(crypto, 'subtle', { value: undefined });
    window.contextsCreated = 0;
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === 'webgl2') window.contextsCreated++;
      return original.call(this, type, ...args);
    };
  }, webCrypto);
  const server = http.createServer((req, res) => {
    const file = path.basename(req.url.split('?')[0]);
    if (!/^(index\.html|app\.[a-f0-9]+\.js|dem\.[a-f0-9]+\.bin|favicon\.svg)$/.test(file)) {
      res.writeHead(404).end();
      return;
    }
    const body = readFileSync(path.join('deploy', file));
    const mime = { '.js': 'text/javascript', '.bin': 'application/octet-stream',
      '.svg': 'image/svg+xml', '.html': 'text/html' };
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)], 'Cache-Control': 'no-store',
      'Content-Length': body.length, 'Content-Security-Policy': csp });
    if (!file.endsWith('.js')) return res.end(body);
    const request = {
      size: body.length, cancelled: false,
      finish(wrong = false) {
        if (res.destroyed || res.writableEnded) return;
        // Same size, valid JavaScript, different bytes. Integrity must reject it.
        const tail = body.subarray(pauseAt);
        if (wrong) tail[tail.length - 1] = tail[tail.length - 1] === 32 ? 10 : 32;
        res.end(tail);
      }
    };
    request.closed = new Promise(resolve => res.once('close', () => {
      request.cancelled = !res.writableFinished;
      resolve();
    }));
    res.write(body.subarray(0, pauseAt));
    downloads.push(request);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html?embed=1';
  const pending = async index => {
    await expect.poll(() => downloads.length).toBe(index + 1);
    await expect(page.locator('#terrainProgressValue')).toHaveText('100%');
    if (webCrypto) {
      await expect(page.locator('#mapProgressValue')).toHaveText(Math.floor(100 * pauseAt / downloads[index].size) + '%');
    } else {
      await expect(page.locator('#mapProgress')).not.toHaveAttribute('value', /.+/);
    }
    return downloads[index];
  };
  return { url, downloads, pending, errors, close() { server.closeAllConnections(); server.close(); } };
}

async function stop(page) {
  await page.evaluate(() => { window.TwinBeach.unmount(); window.TwinBeach.unmount(); });
}

function snapshot() {
  return {
    started: typeof window.__startTwinBeach === 'function',
    loaded: !!window.__TWINBEACH_MAP__, contexts: window.contextsCreated,
    canvas: document.querySelectorAll('#sceneRoot canvas').length,
    fallback: !document.querySelector('#mapFallback').hidden,
    hidden: document.querySelector('#loadingVeil').hidden,
    pins: document.querySelectorAll('.plaque-pin').length,
    scripts: document.querySelectorAll('head script').length,
    appBytes: performance.getEntriesByType('resource').filter(r => /app\..*\.js$/.test(r.name)).map(r => r.decodedBodySize)
  };
}

for (const webCrypto of [false, true]) {
  const mode = webCrypto ? 'Web Crypto' : 'native integrity';
  for (const order of ['stopped', 'old first', 'new first']) {
    test(mode + ' cancels the pending app after double shutdown, ' + order, async ({ page }) => {
      const service = await heldDownloads(page, webCrypto);
      try {
        await page.goto(service.url, { waitUntil: 'domcontentloaded' });
        const old = await service.pending(0);
        await stop(page);
        // Browsers can coalesce in-flight script requests for identical URLs.
        // Change only the subdirectory for overlapping mounts. The server
        // uses the same files, bytes and CSP for each path.
        const mount = () => page.evaluate(overlap => {
          if (overlap) history.replaceState(null, '', '/remount/index.html?embed=1');
          window.TwinBeach.mount();
        }, order !== 'stopped');
        if (order !== 'stopped') {
          await mount();
          await service.pending(1);
        }
        await Promise.race([old.closed, delay(1100)]);
        const cancelled = old.cancelled;
        const finishOld = async () => {
          old.finish();
          // Also collect evidence from a browser that did not cancel the request.
          if (!cancelled) await page.waitForFunction(() => performance.getEntriesByType('resource')
            .some(r => new URL(r.name).pathname.startsWith('/app.') && r.decodedBodySize > 0));
        };
        if (order !== 'new first') {
          await finishOld();
          const state = await page.evaluate(snapshot);
          console.log(mode, order, 'cancelled:', cancelled, 'before current load:', JSON.stringify(state));
          expect.soft(state).toMatchObject({ started: false, loaded: false, contexts: 0, canvas: 0,
            pins: 0, fallback: false, hidden: order === 'stopped' });
        }
        if (order === 'stopped') await mount();
        const current = await service.pending(1);
        current.finish();
        await expect(page.locator('#loadingVeil.done')).toBeAttached();
        await page.locator('#btnTour').click();
        await expect(page.locator('#drawerTitle')).toHaveText('Sunrise Beach');
        const live = await page.evaluate(snapshot);
        expect(live).toMatchObject({ loaded: true, contexts: 1, canvas: 1, pins: 16, fallback: false, started: false });
        await stop(page);
        if (order === 'new first') await finishOld();
        const final = await page.evaluate(snapshot);
        console.log(mode, order, 'cancelled:', cancelled, 'final:', JSON.stringify(final), service.errors);
        expect.soft(final).toMatchObject({ loaded: false, contexts: 1, canvas: 0, pins: 0,
          hidden: true, fallback: false, started: false, scripts: 0 });
        expect.soft(final.appBytes.filter(n => n === current.size)).toHaveLength(1);
        expect.soft(service.errors).toEqual([]);
        expect(cancelled).toBe(true);
        expect(service.downloads).toHaveLength(2);
      } finally { service.close(); }
    });
  }

  test(mode + ' rejects an altered app and accepts the verified retry exactly once', async ({ page }) => {
    const service = await heldDownloads(page, webCrypto);
    try {
      await page.goto(service.url, { waitUntil: 'domcontentloaded' });
      (await service.pending(0)).finish(true);
      await expect(page.locator('#retryMap')).toBeVisible();
      expect(await page.evaluate(snapshot)).toMatchObject({ contexts: 0, canvas: 0, started: false, loaded: false });
      await page.locator('#retryMap').click();
      (await service.pending(1)).finish();
      await expect(page.locator('#loadingVeil.done')).toBeAttached();
      expect(await page.evaluate(snapshot)).toMatchObject({ contexts: 1, canvas: 1, started: false, loaded: true });
      await stop(page);
      expect(service.downloads).toHaveLength(2);
      expect(service.errors).toEqual([]);
    } finally { service.close(); }
  });
}
