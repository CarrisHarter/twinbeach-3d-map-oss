const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const BEACHES = [
  { id: 'sunrise-beach', title: 'Sunrise Beach', eyebrow: 'East Coast' },
  { id: 'sunset-beach', title: 'Sunset Beach', eyebrow: 'West Coast' },
];

// Camera fly durations used by src/main.js and src/main-web.js.
const FLY_DURATION_MS = { island: 1150, sanctuary: 1050 };
const SCENARIO_TIMEOUT_MS = 300_000;
const SETTLE_TIMEOUT_MS = 60_000;

for (const [name, width, height] of [['desktop', 1280, 800], ['touch', 390, 844]]) {
  for (const surface of ['offline', 'hosted']) {
    test(`${surface} ${name}: both beaches stay labelled and directly selectable`, async ({ browser }) => {
      test.setTimeout(SCENARIO_TIMEOUT_MS);
      const touch = width < 1000;
      const page = await browser.newPage({
        viewport: { width, height },
        hasTouch: touch,
        isMobile: touch,
        deviceScaleFactor: 1,
        reducedMotion: 'no-preference',
      });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.protocol === 'file:') return route.continue();
        if (url.origin !== 'http://localhost') return route.abort();
        return route.fulfill({ path: path.resolve('deploy', path.basename(url.pathname)) });
      });
      const url = surface === 'offline'
        ? pathToFileURL(path.resolve('index.html')).href
        : 'http://localhost/index.html';
      await page.goto(url);

      const clickControl = async selector => {
        const box = await page.locator(selector).boundingBox();
        expect(box).not.toBeNull();
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        if (touch) await page.touchscreen.tap(point.x, point.y);
        else await page.mouse.click(point.x, point.y);
      };

      const assertBeachLabels = async stage => {
        const result = await page.evaluate(() => {
          const boxOf = r => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
          const overlap = (a, b) => !(a.x1 <= b.x0 || a.x0 >= b.x1 || a.y1 <= b.y0 || a.y0 >= b.y1);
          const isShown = el => {
            if (!el) return false;
            const cs = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05 && r.width > 0 && r.height > 0;
          };
          const issues = [];
          const obstacles = [];
          for (const selector of ['.crest', '.controls', '.tod-dock', '.hint', '#mobileHint', '#btnInfo']) {
            const el = document.querySelector(selector);
            if (isShown(el)) obstacles.push({ name: selector, rect: boxOf(el.getBoundingClientRect()) });
          }
          const cards = {};
          for (const id of ['sunrise-beach', 'sunset-beach']) {
            const pin = document.querySelector(`.plaque-pin[data-poi-id="${id}"]`);
            const card = pin.querySelector('.plaque-card');
            const anchor = pin.querySelector('.plaque-anchor');
            const cs = getComputedStyle(pin);
            const cr = card.getBoundingClientRect();
            const ar = anchor.getBoundingClientRect();
            const cardShown = cs.display !== 'none'
              && cs.visibility !== 'hidden'
              && parseFloat(cs.opacity) > 0.05
              && pin.getAttribute('aria-hidden') !== 'true'
              && getComputedStyle(card).display !== 'none'
              && getComputedStyle(card).pointerEvents !== 'none'
              && cr.width > 0 && cr.height > 0;
            if (!cardShown) issues.push(`${id}: label card is not shown`);
            if (pin.tabIndex !== 0) issues.push(`${id}: not keyboard focusable`);
            const cardBox = boxOf(cr);
            cards[id] = cardBox;
            if (cardBox.x0 < 0 || cardBox.y0 < 0 || cardBox.x1 > innerWidth || cardBox.y1 > innerHeight) {
              issues.push(`${id}: label card is outside the viewport`);
            }
            for (const obstacle of obstacles) {
              if (overlap(cardBox, obstacle.rect)) issues.push(`${id}: label card overlaps ${obstacle.name}`);
            }
            const cardPoint = { x: cr.left + cr.width / 2, y: cr.top + cr.height / 2 };
            const top = document.elementFromPoint(cardPoint.x, cardPoint.y);
            const topPin = top && top.closest('.plaque-pin');
            if (!topPin || topPin.dataset.poiId !== id) {
              issues.push(`${id}: label center hits ${topPin ? topPin.dataset.poiId : (top ? top.tagName : 'nothing')}`);
            }
            const anchorPoint = { x: ar.left + ar.width / 2, y: ar.top + ar.height / 2 };
            const topAnchor = document.elementFromPoint(anchorPoint.x, anchorPoint.y);
            const topAnchorPin = topAnchor && topAnchor.closest('.plaque-pin');
            if (!topAnchorPin || topAnchorPin.dataset.poiId !== id) {
              issues.push(`${id}: anchor center hits ${topAnchorPin ? topAnchorPin.dataset.poiId : (topAnchor ? topAnchor.tagName : 'nothing')}`);
            }
          }
          if (overlap(cards['sunrise-beach'], cards['sunset-beach'])) {
            issues.push('the two beach label cards overlap each other');
          }
          return { issues, cards };
        });
        expect(result.issues, `Beach label/layout issues at ${stage}`).toEqual([]);
        return result.cards;
      };

      const waitSettled = async (stage, { transitionMs = 0, timeoutMs = SETTLE_TIMEOUT_MS } = {}) => {
        let result;
        try {
          result = await page.evaluate(async ({ transitionMs, timeoutMs }) => {
            const readPlaques = () => [...document.querySelectorAll('.plaque-pin')]
              .map(el => {
                const card = el.querySelector('.plaque-card');
                const box = card.getBoundingClientRect();
                const cs = getComputedStyle(el);
                return [
                  el.dataset.poiId,
                  el.style.transform,
                  el.style.opacity,
                  el.style.pointerEvents,
                  el.style.zIndex,
                  el.className,
                  el.getAttribute('aria-hidden'),
                  el.tabIndex,
                  cs.display,
                  cs.visibility,
                  cs.opacity,
                  box.left.toFixed(2),
                  box.top.toFixed(2),
                  box.width.toFixed(2),
                  box.height.toFixed(2),
                ].join(':');
              })
              .join('|');
            const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
            const startedAt = performance.now();
            let previousFrameAt = startedAt;
            let transitionElapsedMs = 0;
            let previous = null;
            let stableFrames = 0;
            let frames = 0;

            while (performance.now() - startedAt < timeoutMs) {
              const frameAt = await nextFrame();
              frames += 1;
              // Match the map's clamped delta so slow frames still advance the
              // camera at its real per-frame rate until the fly has completed.
              transitionElapsedMs += Math.min(50, Math.max(0, frameAt - previousFrameAt));
              previousFrameAt = frameAt;
              const current = readPlaques();
              if (current === previous) stableFrames += 1;
              else {
                previous = current;
                stableFrames = 0;
              }
              if (transitionElapsedMs >= transitionMs && stableFrames >= 3) {
                return { frames, transitionElapsedMs: Math.round(transitionElapsedMs) };
              }
            }
            throw new Error(`timed out after ${frames} rendered frames and ${Math.round(transitionElapsedMs)}ms of transition`);
          }, { transitionMs, timeoutMs });
        } catch (error) {
          throw new Error(`Plaques did not settle at ${stage}: ${error.message}`);
        }
        return result;
      };

      const selectBeach = async beach => {
        const point = await page.evaluate(id => {
          const pin = document.querySelector(`.plaque-pin[data-poi-id="${id}"]`);
          const card = pin.querySelector('.plaque-card');
          const r = card.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, beach.id);
        if (touch) await page.touchscreen.tap(point.x, point.y);
        else await page.mouse.click(point.x, point.y);
        await Promise.all([
          expect(page.locator('#poiDrawer')).toBeVisible(),
          expect(page.locator('#drawerTitle')).toHaveText(beach.title),
          expect(page.locator('#drawerEyebrow')).toHaveText(beach.eyebrow),
        ]);
      };

      const closeDrawer = async () => {
        await page.keyboard.press('Escape');
        await expect(page.locator('#poiDrawer')).toBeHidden();
      };

      try {
        await expect(page.locator('#loadingVeil.done')).toBeAttached();
        await expect(page.locator('#sceneRoot canvas')).toBeVisible();
        await waitSettled('opening');

        // Read independent state together after settling. Leave all seven
        // real camera transitions and their per-frame stability checks intact.
        const landmark = page.locator('.plaque-pin[data-poi-id="tanjung-busong"]');
        const nearby = page.locator('.plaque-pin[data-poi-id="turtle-hatchery"]');
        const [openingCards, pressed] = await Promise.all([
          assertBeachLabels('opening'),
          page.locator('#btnHero').getAttribute('aria-pressed'),
          expect(page.locator('#btnHero')).toHaveText('Zoom to Twin Beach'),
          expect(page.locator('#btnHero')).toHaveClass(/accent/),
          expect(page.locator('#btnTour')).not.toHaveClass(/active/),
          expect(landmark).toHaveAttribute('tabindex', '0'),
          expect(nearby).toHaveAttribute('aria-hidden', 'true'),
        ]);
        expect(pressed).toBeNull();
        const card = landmark.locator('.plaque-card');
        if (touch) await card.tap();
        else await card.click();
        await Promise.all([
          expect(page.locator('#drawerTitle')).toHaveText('Tanjung Busong'),
          expect(page.locator('#drawerCtaBtn')).toBeHidden(),
        ]);
        await closeDrawer();

        await clickControl('#btnIsland');
        await waitSettled('Full Island from opening', { transitionMs: FLY_DURATION_MS.island });
        await assertBeachLabels('Full Island from opening');

        await selectBeach(BEACHES[0]);
        expect(await page.locator('#drawerTags .tag').allTextContents()).toEqual(['East-Facing', 'Calm Morning Sea', 'Reef Entry']);
        await closeDrawer();
        await clickControl('#btnIsland');
        await waitSettled('Full Island after Sunrise Beach', { transitionMs: FLY_DURATION_MS.island });
        await assertBeachLabels('Full Island after Sunrise Beach');

        await selectBeach(BEACHES[1]);
        expect(await page.locator('#drawerTags .tag').allTextContents()).toEqual(['West-Facing', 'Golden Hour', 'Mapped Pier']);
        await closeDrawer();
        await clickControl('#btnIsland');
        await waitSettled('Full Island after Sunset Beach', { transitionMs: FLY_DURATION_MS.island });
        await assertBeachLabels('Full Island after Sunset Beach');

        await clickControl('#btnHero');
        await waitSettled('Sanctuary via Zoom to Twin Beach', { transitionMs: FLY_DURATION_MS.sanctuary });
        const [sanctuaryCards] = await Promise.all([
          assertBeachLabels('Sanctuary via Zoom to Twin Beach'),
          expect(nearby).toHaveAttribute('tabindex', '0'),
        ]);
        const maxDelta = Math.max(...BEACHES.map(beach => {
          const a = openingCards[beach.id];
          const b = sanctuaryCards[beach.id];
          return Math.max(Math.abs(a.x0 - b.x0), Math.abs(a.y0 - b.y0));
        }));
        expect(maxDelta).toBeGreaterThan(20);

        await clickControl('#btnIsland');
        await waitSettled('Full Island from Sanctuary', { transitionMs: FLY_DURATION_MS.island });
        await assertBeachLabels('Full Island from Sanctuary');

        await clickControl('#btnHero');
        await waitSettled('Sanctuary before Sunrise select', { transitionMs: FLY_DURATION_MS.sanctuary });
        await assertBeachLabels('Sanctuary before Sunrise select');
        await selectBeach(BEACHES[0]);
        await closeDrawer();

        await clickControl('#btnHero');
        await waitSettled('Sanctuary before Sunset select', { transitionMs: FLY_DURATION_MS.sanctuary });
        await assertBeachLabels('Sanctuary before Sunset select');
        await selectBeach(BEACHES[1]);

        expect(errors).toEqual([]);
      } finally {
        await page.close();
      }
    });
  }
}

test('narrow phones: Zoom to Twin Beach stays inside its button at normal size', async ({ browser }) => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
  });
  try {
    await page.goto(pathToFileURL(path.resolve('index.html')).href);
    await expect(page.locator('#loadingVeil.done')).toBeAttached();
    await expect(page.locator('#sceneRoot canvas')).toBeVisible();
    await expect(page.locator('#btnHero')).toHaveText('Zoom to Twin Beach');
    for (const width of [320, 360, 361, 375, 390]) {
      await page.setViewportSize({ width, height: width < 390 ? 568 : 844 });
      await page.waitForTimeout(200);
      const result = await page.evaluate(() => {
        const btn = document.getElementById('btnHero');
        const br = btn.getBoundingClientRect();
        const cs = getComputedStyle(btn);
        const textNode = [...btn.childNodes].find(node => node.nodeType === 3 && node.textContent.trim());
        const range = document.createRange();
        range.selectNodeContents(textNode);
        const lines = [...range.getClientRects()].map(r => ({
          x: r.x, y: r.y, right: r.right, bottom: r.bottom,
        }));
        const controls = document.querySelector('.controls').getBoundingClientRect();
        return {
          btn: { x: br.x, y: br.y, right: br.right, bottom: br.bottom, width: br.width, height: br.height },
          controls: { x: controls.x, y: controls.y, right: controls.right, bottom: controls.bottom },
          scrollWidth: btn.scrollWidth,
          clientWidth: btn.clientWidth,
          scrollHeight: btn.scrollHeight,
          clientHeight: btn.clientHeight,
          fontSize: parseFloat(cs.fontSize),
          lines,
        };
      });
      expect(result.scrollWidth, `button horizontal fit at ${width}px`).toBeLessThanOrEqual(result.clientWidth);
      expect(result.scrollHeight, `button vertical fit at ${width}px`).toBeLessThanOrEqual(result.clientHeight);
      expect(result.fontSize, `normal type size at ${width}px`).toBeGreaterThanOrEqual(9.5);
      expect(result.lines.length, `label wraps cleanly at ${width}px`).toBeGreaterThanOrEqual(1);
      expect(result.lines.length, `label line count at ${width}px`).toBeLessThanOrEqual(2);
      const centerX = result.btn.x + result.btn.width / 2;
      for (const line of result.lines) {
        expect(line.x, `line left inside button at ${width}px`).toBeGreaterThanOrEqual(result.btn.x + 1);
        expect(line.right, `line right inside button at ${width}px`).toBeLessThanOrEqual(result.btn.right - 1);
        expect(Math.abs((line.x + line.right) / 2 - centerX), `line centered at ${width}px`).toBeLessThan(1.5);
      }
      expect(result.btn.x).toBeGreaterThanOrEqual(result.controls.x);
      expect(result.btn.right).toBeLessThanOrEqual(result.controls.right);
    }
  } finally {
    await page.close();
  }
});
