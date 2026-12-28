const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { openEmbeddedMap } = require('./embedded-map');

for (const [name, width, height] of [
  ['desktop', 1280, 800], ['phone', 390, 844], ['small phone', 320, 568],
  ['landscape', 844, 390], ['embed', 390, 844], ['offline', 844, 390],
]) {
  test(name, async ({ browser }) => {
    const touch = width < 1000;
    const page = await browser.newPage({
      viewport: { width, height }, hasTouch: touch, isMobile: touch,
      // Hosted runners render WebGL in software. Keep CSS viewport sizes intact.
      deviceScaleFactor: process.env.CI ? 0.5 : 1,
      reducedMotion: name === 'embed' ? 'reduce' : 'no-preference',
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Serve only the local build. The separate gate test exercises the worker.
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.protocol === 'file:') return route.continue();
      if (url.origin !== 'http://localhost') return route.abort();
      return route.fulfill({ path: path.resolve('deploy', path.basename(url.pathname)) });
    });
    const url = 'http://localhost/index.html';
    const map = name === 'embed' ? await openEmbeddedMap(page, url + '?embed=1') : page;
    if (name !== 'embed') await page.goto(name === 'offline' ? pathToFileURL(path.resolve('index.html')).href : url);
    const el = selector => map.locator(selector);
    const click = selector => touch ? el(selector).tap() : el(selector).click();
    const escape = () => page.keyboard.press('Escape');
    await expect(el('#loadingVeil.done')).toBeAttached();
    await expect(el('#sceneRoot canvas')).toBeVisible();
    if (name === 'embed') await expect(el('body')).toHaveClass(/embed-mode/);
    const modes = name === 'desktop' ? ['sunrise', 'sunset', 'midday', 'night'] : ['night'];
    for (const mode of modes) {
      await click('[data-mode-btn="' + mode + '"]');
      await expect(el('body')).toHaveAttribute('data-mode', mode);
    }
    await click('#btnInfo');
    await Promise.all([
      expect(el('#infoHeading')).toBeFocused(),
      expect(el('.info-link[target="_blank"]')).toHaveCount(5),
    ]);
    const [bar, info] = await Promise.all([
      el('.controls').boundingBox(),
      el('#infoPanel').boundingBox(),
    ]);
    expect(info.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    await el('.info-disclaimer').scrollIntoViewIfNeeded();
    await expect(el('.info-disclaimer')).toBeInViewport();
    await click('#btnLocations');
    await Promise.all([
      expect(el('#infoPanel')).toBeHidden(),
      expect(el('#locationsPanel')).toBeVisible(),
    ]);
    await escape();
    await expect(el('#btnLocations')).toBeFocused();
    await el('#btnInfo').press('Enter');
    await expect(el('#infoHeading')).toBeFocused();
    await escape();
    await expect(el('#btnInfo')).toBeFocused();
    await click('#btnInfo');
    await expect(el('#infoHeading')).toBeFocused();
    // Pin positions and the card height vary with font metrics and viewport.
    const target = await el('#sceneRoot canvas').evaluate(canvas => {
      for (let y = 160; y < innerHeight - 60; y += 16) {
        for (let x = 24; x < innerWidth - 16; x += 16) {
          if ([-10, 0, 10].every(dx => [-10, 0, 10].every(dy =>
            document.elementFromPoint(x + dx, y + dy) === canvas))) return { x, y };
        }
      }
      throw new Error('No unobstructed map area for dismissal');
    });
    const canvas = await el('#sceneRoot canvas').boundingBox();
    const point = [canvas.x + target.x, canvas.y + target.y];
    if (touch) await page.touchscreen.tap(...point);
    else await page.mouse.click(...point);
    await Promise.all([
      expect(el('#infoPanel')).toBeHidden(),
      expect(el('#btnInfo')).toBeFocused(),
    ]);
    await click('#btnTour');
    await expect(el('#poiDrawer')).toBeVisible();
    const first = await el('#drawerTitle').innerText();
    await click('#tourNext');
    await expect(el('#drawerTitle')).not.toHaveText(first);
    await escape();
    await el('.plaque-pin[tabindex="0"]').first().press('Enter');
    await expect(el('#poiDrawer')).toBeVisible();
    expect(errors).toEqual([]);
    await page.close();
  });
}
