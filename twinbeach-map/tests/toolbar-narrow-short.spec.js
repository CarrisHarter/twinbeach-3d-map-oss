const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { openEmbeddedMap } = require('./embedded-map');

function checkOverlap(a, b) {
  const ra = { left: a.x, top: a.y, right: a.x + a.width, bottom: a.y + a.height };
  const rb = { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height };
  return !(ra.right <= rb.left + 0.5 || ra.left >= rb.right - 0.5 || ra.bottom <= rb.top + 0.5 || ra.top >= rb.bottom - 0.5);
}

async function setupRoute(page) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'file:') return route.continue();
    if (url.origin !== 'http://localhost') return route.abort();
    return route.fulfill({ path: path.resolve('deploy', path.basename(url.pathname)) });
  });
}

async function openMap(browser, { surface, width, height, embed }) {
  const touch = width < 1000;
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: 1,
    reducedMotion: embed ? 'reduce' : 'no-preference',
  });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await setupRoute(page);
  const baseUrl = surface === 'offline'
    ? pathToFileURL(path.resolve('index.html')).href
    : 'http://localhost/index.html';
  const targetUrl = embed ? `${baseUrl}?embed=1` : baseUrl;
  const useIframe = embed && surface === 'hosted';
  const map = useIframe ? await openEmbeddedMap(page, targetUrl) : page;
  if (!useIframe) await page.goto(targetUrl);
  await expect(map.locator('#loadingVeil.done')).toBeAttached();
  await expect(map.locator('#sceneRoot canvas')).toBeVisible();
  if (embed) await expect(map.locator('body')).toHaveClass(/embed-mode/);
  return { page, map, errors, touch };
}

async function inspectLayout(map, frames = 0) {
  return map.evaluate(async frames => {
    // Sample the resized viewport in the same call, after both original frames.
    for (let i = 0; i < frames; i++) await new Promise(requestAnimationFrame);
    const box = el => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const isShown = el => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05 && r.width > 0 && r.height > 0;
    };
    const overlaps = (a, b) => !(a.right <= b.left + 0.5 || a.left >= b.right - 0.5 || a.bottom <= b.top + 0.5 || a.top >= b.bottom - 0.5);

    const issues = [];
    const ctrlBtns = [...document.querySelectorAll('.controls .ctrl-btn')];
    const todBtns = [...document.querySelectorAll('.tod-dock .tod-btn')];
    const allBtns = [...ctrlBtns, ...todBtns];

    const ctrlRects = [];
    const todRects = [];
    for (const btn of allBtns) {
      const r = btn.getBoundingClientRect();
      const cs = getComputedStyle(btn);
      const padL = parseFloat(cs.paddingLeft) || 0;
      const padR = parseFloat(cs.paddingRight) || 0;
      const borderL = parseFloat(cs.borderLeftWidth) || 0;
      const borderR = parseFloat(cs.borderRightWidth) || 0;
      const contentLeft = r.left + borderL + padL;
      const contentRight = r.right - borderR - padR;

      const label = btn.id || btn.dataset.modeBtn || btn.textContent.trim();
      if (btn.scrollWidth > btn.clientWidth + 1) {
        issues.push(`${label}: scrollWidth ${btn.scrollWidth} > clientWidth ${btn.clientWidth}`);
      }
      if (btn.scrollHeight > btn.clientHeight + 1) {
        issues.push(`${label}: scrollHeight ${btn.scrollHeight} > clientHeight ${btn.clientHeight}`);
      }
      const range = document.createRange();
      range.selectNodeContents(btn);
      for (const tr of range.getClientRects()) {
        if (tr.width <= 0 || tr.height <= 0) continue;
        if (tr.left < r.left - 0.5 || tr.right > r.right + 0.5 || tr.top < r.top - 0.5 || tr.bottom > r.bottom + 0.5) {
          issues.push(`${label}: text spills outside button (${tr.left.toFixed(1)}..${tr.right.toFixed(1)} vs ${r.left.toFixed(1)}..${r.right.toFixed(1)})`);
        }
        if (tr.left < contentLeft - 1.5 || tr.right > contentRight + 1.5) {
          issues.push(`${label}: text encroaches on button padding (${tr.width.toFixed(1)}px > ${(contentRight - contentLeft).toFixed(1)}px inner)`);
        }
      }
      if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) {
        issues.push(`${label}: button clipped outside viewport`);
      }
      if (innerWidth <= 900 || innerHeight <= 360) {
        if (r.height < 35.5) issues.push(`${label}: touch height ${r.height.toFixed(1)}px < 36px`);
      }
      const entry = { label, rect: box(btn) };
      if (btn.closest('.controls')) ctrlRects.push(entry);
      else todRects.push(entry);
    }

    for (const group of [ctrlRects, todRects]) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          if (overlaps(group[i].rect, group[j].rect)) {
            issues.push(`buttons overlap: ${group[i].label} vs ${group[j].label}`);
          }
        }
      }
    }

    const controls = document.querySelector('.controls');
    const crest = document.querySelector('.crest');
    const infoBtn = document.querySelector('#btnInfo');
    const todDock = document.querySelector('.tod-dock');
    const mobileHint = document.querySelector('#mobileHint');

    const ctrlBox = box(controls);
    const todBox = box(todDock);
    const crestBox = isShown(crest) ? box(crest) : null;
    const infoBox = isShown(infoBtn) ? box(infoBtn) : null;
    const hintBox = isShown(mobileHint) ? box(mobileHint) : null;

    if (ctrlBox.left < -0.5 || ctrlBox.right > innerWidth + 0.5) issues.push('controls outside viewport horizontally');
    if (todBox.left < -0.5 || todBox.right > innerWidth + 0.5) issues.push('tod-dock outside viewport horizontally');
    if (crestBox && overlaps(ctrlBox, crestBox)) issues.push(`controls overlap crest (ctrl.top=${ctrlBox.top.toFixed(1)}, crest.bottom=${crestBox.bottom.toFixed(1)})`);
    if (infoBox && overlaps(ctrlBox, infoBox)) issues.push('controls overlap info button');
    if (crestBox && infoBox && overlaps(crestBox, infoBox)) issues.push('crest overlaps info button');
    if (overlaps(ctrlBox, todBox)) issues.push('controls overlap tod-dock');
    if (hintBox) {
      if (hintBox.left < -0.5 || hintBox.right > innerWidth + 0.5) issues.push(`mobileHint clips horizontally (${hintBox.left.toFixed(1)}..${hintBox.right.toFixed(1)})`);
      if (overlaps(hintBox, ctrlBox)) issues.push('mobileHint overlaps controls');
      if (overlaps(hintBox, todBox)) issues.push('mobileHint overlaps tod-dock');
    }

    const plaqueEyebrow = document.querySelector('.plaque-eyebrow');
    const plaqueFontSize = plaqueEyebrow ? parseFloat(getComputedStyle(plaqueEyebrow).fontSize) : null;
    const distinctRows = new Set(ctrlRects.map(c => Math.round(c.rect.top / 10))).size;

    return {
      issues,
      distinctRows,
      ctrlBottom: +ctrlBox.bottom.toFixed(1),
      todTop: +todBox.top.toFixed(1),
      crestBottom: crestBox ? +crestBox.bottom.toFixed(1) : null,
      clearBandHeight: +(todBox.top - ctrlBox.bottom).toFixed(1),
      plaqueFontSize,
    };
  }, frames);
}

test.describe('Narrow short toolbar overflow & responsive invariants', () => {
  const shortCases = [
    [320, 320, true],
    [360, 320, true],
    [390, 320, true],
    [420, 320, true],
    [320, 320, false],
    [360, 320, false],
    [390, 320, false],
    [420, 320, false],
    [519, 320, true],
    [520, 320, true],
    [631, 320, true],
    [632, 320, true],
    [640, 256, true],
    [640, 256, false],
  ];

  for (const surface of ['offline', 'hosted']) {
    test(`${surface}: zero toolbar text spill or overlap across narrow short & near-breakpoint viewports`, async ({ browser }) => {
      for (const embed of [true, false]) {
        const cases = shortCases.filter(([, , e]) => e === embed);
        const [firstW, firstH] = cases[0];
        const { page, map, errors } = await openMap(browser, { surface, width: firstW, height: firstH, embed });
        for (const [width, height] of cases) {
          await page.setViewportSize({ width, height });
          const result = await inspectLayout(map, 2);
          expect(result.issues, `${surface} ${width}x${height}${embed ? '?embed=1' : ''}`).toEqual([]);
          expect(result.plaqueFontSize, `${surface} ${width}x${height} plaque caption`).toBeGreaterThanOrEqual(10);
          if (width >= 632) {
            expect(result.distinctRows, `${surface} ${width}x${height} single-row top bar`).toBe(1);
            expect(result.ctrlBottom, `${surface} ${width}x${height} compact top bar`).toBeLessThanOrEqual(48);
          } else if (width >= 520) {
            expect(result.distinctRows, `${surface} ${width}x${height} single-row toolbar`).toBe(1);
          } else {
            expect(result.distinctRows, `${surface} ${width}x${height} 2-row grid`).toBe(2);
            expect(result.clearBandHeight, `${surface} ${width}x${height} unobstructed map band`).toBeGreaterThanOrEqual(120);
          }
        }
        expect(errors).toEqual([]);
        await page.close();
      }
    });

    test(`${surface}: panels stay clear of controls and tod-dock at 320x320?embed=1 and 390x320?embed=1`, async ({ browser }) => {
      for (const [width, height] of [[320, 320], [390, 320]]) {
        const { page, map, errors, touch } = await openMap(browser, { surface, width, height, embed: true });
        const tap = sel => touch ? map.locator(sel).tap() : map.locator(sel).click();

        const [ctrlBox, todBox] = await Promise.all([
          map.locator('.controls').boundingBox(),
          map.locator('.tod-dock').boundingBox(),
        ]);

        for (const [trigger, panel, heading] of [
          ['#btnInfo', '#infoPanel', '#infoHeading'],
          ['#btnLocations', '#locationsPanel', '#locationsHeading'],
          ['#btnTour', '#poiDrawer', '#drawerTitle'],
        ]) {
          await tap(trigger);
          await Promise.all([
            expect(map.locator(panel)).toBeVisible(),
            expect(map.locator(heading)).toBeVisible(),
          ]);
          const panelBox = await map.locator(panel).boundingBox();
          expect(panelBox).not.toBeNull();
          expect(checkOverlap(panelBox, ctrlBox), `${surface} ${width}x${height} ${panel} vs controls`).toBe(false);
          expect(checkOverlap(panelBox, todBox), `${surface} ${width}x${height} ${panel} vs tod-dock`).toBe(false);
          await page.keyboard.press('Escape');
          await expect(map.locator(panel)).toBeHidden();
        }
        expect(errors).toEqual([]);
        await page.close();
      }
    });

    test(`${surface}: preserves portrait, tablet, and desktop layouts`, async ({ browser }) => {
      for (const [width, height, expectedCaption] of [
        [320, 568, 10],
        [390, 844, 10],
        [768, 1024, 10],
        [1280, 800, 7.5],
      ]) {
        const { page, map, errors } = await openMap(browser, { surface, width, height, embed: false });
        const result = await inspectLayout(map);
        expect(result.issues, `${surface} ${width}x${height}`).toEqual([]);
        expect(result.plaqueFontSize, `${surface} ${width}x${height} plaque caption`).toBeCloseTo(expectedCaption, 1);
        expect(errors).toEqual([]);
        await page.close();
      }
    });
  }
});
