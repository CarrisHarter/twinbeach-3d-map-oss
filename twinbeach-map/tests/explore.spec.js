const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SURFACES = ['offline', 'hosted'];
const LAYOUT_VIEWPORTS = [
  { name: 'small landscape', width: 568, height: 320, touch: true },
  { name: 'landscape', width: 844, height: 390, touch: true },
  { name: 'embed', width: 390, height: 844, touch: true, embed: true },
];
const BEACH_VIEWPORTS = [
  { name: '568x320 short landscape', width: 568, height: 320 },
  { name: '844x390 landscape', width: 844, height: 390 },
  { name: '320x568 small portrait', width: 320, height: 568 },
];

async function openMap(browser, surface, {
  width = 1280,
  height = 800,
  touch = false,
  embed = false,
  reducedMotion = 'no-preference',
} = {}) {
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: process.env.CI ? 0.5 : 1,
    reducedMotion,
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'file:') return route.continue();
    if (url.origin !== 'http://localhost') return route.abort();
    return route.fulfill({ path: path.resolve('deploy', path.basename(url.pathname)) });
  });
  const base = surface === 'offline'
    ? pathToFileURL(path.resolve('index.html')).href
    : 'http://localhost/index.html';
  await page.goto(embed ? `${base}?embed=1` : base);
  const el = selector => page.locator(selector);
  await expect(el('#loadingVeil.done')).toBeAttached();
  await expect(el('#sceneRoot canvas')).toBeVisible();
  return { page, el, errors };
}

async function waitFrames(page, count = 2) {
  await page.evaluate(async n => {
    const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
    for (let i = 0; i < n; i++) await raf();
  }, count);
}

async function activeElementInfo(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    if (!a) return null;
    const cs = getComputedStyle(a);
    const r = a.getBoundingClientRect();
    return {
      id: a.id || '',
      tag: a.tagName,
      poiId: a.dataset && a.dataset.poiId ? a.dataset.poiId : '',
      key: (a.dataset && a.dataset.poiId) || a.id || a.tagName,
      visible: cs.display !== 'none'
        && cs.visibility !== 'hidden'
        && parseFloat(cs.opacity) > 0.05
        && r.width > 0 && r.height > 0
        && a.getClientRects().length > 0
        && !a.closest('[hidden]'),
    };
  });
}

async function pressKey(locator, key = 'Enter') {
  await locator.focus();
  await locator.press(key);
}

async function interact(locator, touch) {
  if (touch) await locator.tap();
  else await locator.click();
}

async function expectRestoredFocus(page, expectedKeys) {
  const focused = await activeElementInfo(page);
  expect(focused, 'an element should have focus after closing the panel').not.toBeNull();
  expect(focused.visible, `focus should land on a visible control, got ${JSON.stringify(focused)}`).toBe(true);
  expect(expectedKeys, `unexpected focus target: ${JSON.stringify(focused)}`).toContain(focused.key);
}

async function expectNoActivePoi(page) {
  await Promise.all([
    expect(page.locator('[aria-current="location"]')).toHaveCount(0),
    expect(page.locator('.plaque-pin.active, .location-item.active')).toHaveCount(0),
  ]);
}

// Only group reads of the same settled UI state. Inputs, scrolling and the
// observations before and after each action stay in sequence.
async function expectFocusedDrawer(el, title) {
  await Promise.all([
    expect(el('#poiDrawer')).toBeVisible(),
    expect(el('#drawerTitle')).toHaveText(title),
    expect(el('#drawerTitle')).toBeFocused(),
  ]);
}

async function expectPanelsClosed(el) {
  await Promise.all([
    expect(el('#poiDrawer')).toBeHidden(),
    expect(el('#locationsPanel')).toBeHidden(),
    expect(el('#infoPanel')).toBeHidden(),
  ]);
}

async function expectDirectorySelection(el, id) {
  const item = el(`.location-item[data-poi-id="${id}"]`);
  await Promise.all([
    expect(el('#poiDrawer')).toBeHidden(),
    expect(el('#locationsPanel')).toBeVisible(),
    expect(item).toBeFocused(),
    expect(item).toHaveAttribute('aria-current', 'location'),
  ]);
}

async function waitForBeachLabels(page) {
  await page.evaluate(async () => {
    const bothVisible = () => ['sunrise-beach', 'sunset-beach'].every(id => {
      const pin = document.querySelector(`.plaque-pin[data-poi-id="${id}"]`);
      if (!pin) return false;
      const cs = getComputedStyle(pin);
      const card = pin.querySelector('.plaque-card');
      const cr = card.getBoundingClientRect();
      return cs.opacity > 0.05
        && cs.visibility !== 'hidden'
        && pin.getAttribute('aria-hidden') !== 'true'
        && pin.tabIndex === 0
        && getComputedStyle(card).display !== 'none'
        && cr.width > 0 && cr.height > 0
        && cr.left >= 0 && cr.top >= 0 && cr.right <= innerWidth && cr.bottom <= innerHeight;
    });
    const deadline = performance.now() + 60000;
    while (performance.now() < deadline) {
      if (bothVisible()) return;
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    throw new Error('Beach labels were not both visible inside the viewport');
  });
}

async function assertBeachCardsDirect(page, label) {
  const issues = await page.evaluate(() => {
    const boxOf = r => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
    const overlap = (a, b) => !(a.x1 <= b.x0 || a.x0 >= b.x1 || a.y1 <= b.y0 || a.y0 >= b.y1);
    const problems = [];
    const obstacles = [];
    for (const selector of ['.crest', '.controls', '.tod-dock', '.hint', '#mobileHint', '#btnInfo']) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05 && r.width > 0 && r.height > 0) {
        obstacles.push({ name: selector, rect: boxOf(r) });
      }
    }
    const cards = {};
    for (const id of ['sunrise-beach', 'sunset-beach']) {
      const pin = document.querySelector(`.plaque-pin[data-poi-id="${id}"]`);
      const card = pin.querySelector('.plaque-card');
      const anchor = pin.querySelector('.plaque-anchor');
      const cs = getComputedStyle(pin);
      const cr = card.getBoundingClientRect();
      const ar = anchor.getBoundingClientRect();
      if (pin.getAttribute('aria-hidden') === 'true' || pin.tabIndex !== 0 || cs.display === 'none' || parseFloat(cs.opacity) <= 0.05) {
        problems.push(`${id}: pin is hidden`);
      }
      if (getComputedStyle(card).display === 'none' || cr.width <= 0 || cr.height <= 0) {
        problems.push(`${id}: card is not visible`);
      }
      const cb = boxOf(cr);
      cards[id] = cb;
      if (cb.x0 < 0 || cb.y0 < 0 || cb.x1 > innerWidth || cb.y1 > innerHeight) {
        problems.push(`${id}: card is outside the viewport`);
      }
      for (const obstacle of obstacles) {
        if (overlap(cb, obstacle.rect)) problems.push(`${id}: card overlaps ${obstacle.name}`);
      }
      const cardPoint = { x: cr.left + cr.width / 2, y: cr.top + cr.height / 2 };
      const top = document.elementFromPoint(cardPoint.x, cardPoint.y);
      const topPin = top && top.closest('.plaque-pin');
      if (!topPin || topPin.dataset.poiId !== id) {
        problems.push(`${id}: card center hits ${topPin ? topPin.dataset.poiId : (top ? top.tagName : 'nothing')}`);
      }
      const anchorCenterX = ar.left + ar.width / 2;
      if (anchorCenterX < cb.x0 - 0.5 || anchorCenterX > cb.x1 + 0.5) {
        problems.push(`${id}: anchor tick is detached from its card`);
      }
    }
    if (overlap(cards['sunrise-beach'], cards['sunset-beach'])) {
      problems.push('beach cards overlap each other');
    }
    return problems;
  });
  expect(issues, `Beach label direct-hit issues at ${label}`).toEqual([]);
}

async function selectBeachByPoint(page, id, touch) {
  const point = await page.evaluate(poiId => {
    const card = document.querySelector(`.plaque-pin[data-poi-id="${poiId}"] .plaque-card`);
    const r = card.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, id);
  if (touch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await Promise.all([
    expect(page.locator('#poiDrawer')).toBeVisible(),
    expect(page.locator('#drawerTitle')).toHaveText(id === 'sunrise-beach' ? 'Sunrise Beach' : 'Sunset Beach'),
  ]);
}

async function expectMapControlsReachable(page) {
  const issues = await page.evaluate(() => {
    const selectors = [
      '.controls #btnHero', '.controls #btnIsland', '.controls #btnTour',
      '.controls #btnLocations', '.controls #btnReefs', '.controls #btnLabels',
      '.tod-dock .tod-btn', '#btnInfo',
    ];
    const problems = [];
    for (const selector of selectors) {
      const els = [...document.querySelectorAll(selector)];
      if (!els.length) {
        problems.push(`missing ${selector}`);
        continue;
      }
      for (const el of els) {
        const b = el.getBoundingClientRect();
        const label = `${selector}[${(el.id || el.textContent || '').trim().slice(0, 18)}]`;
        if (b.width < 1 || b.height < 1) {
          problems.push(`${label}: zero size`);
          continue;
        }
        if (b.left < -0.5 || b.top < -0.5 || b.right > innerWidth + 0.5 || b.bottom > innerHeight + 0.5) {
          problems.push(`${label}: outside viewport ${Math.round(b.left)},${Math.round(b.top)}-${Math.round(b.right)},${Math.round(b.bottom)}`);
          continue;
        }
        const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        if (!top || !(top === el || el.contains(top))) {
          problems.push(`${label}: covered by ${top ? `${top.tagName}.${top.className || ''}` : 'nothing'}`);
        }
      }
    }
    return problems;
  });
  expect(issues, 'map controls hidden or blocked').toEqual([]);
}

async function expectPanelBox(page, panelSelector) {
  const result = await page.evaluate(sel => {
    const panel = document.querySelector(sel);
    if (!panel) return { issues: ['missing panel'] };
    const r = panel.getBoundingClientRect();
    const issues = [];
    if (r.width <= 0 || r.height <= 0) issues.push('zero size');
    if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) {
      issues.push(`outside viewport (${Math.round(r.left)},${Math.round(r.top)})-(${Math.round(r.right)},${Math.round(r.bottom)}) in ${innerWidth}x${innerHeight}`);
    }
    const controls = document.querySelector('.controls').getBoundingClientRect();
    if (!(controls.right <= r.left || controls.left >= r.right || controls.bottom <= r.top || controls.top >= r.bottom)) {
      issues.push(`overlaps map controls (${Math.round(controls.left)},${Math.round(controls.top)})-(${Math.round(controls.right)},${Math.round(controls.bottom)})`);
    }
    const cs = getComputedStyle(panel);
    return {
      issues,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      scroll: { scrollHeight: panel.scrollHeight, clientHeight: panel.clientHeight, overflowY: cs.overflowY },
    };
  }, panelSelector);
  expect(result.issues, `${panelSelector} layout ${JSON.stringify(result.rect)}`).toEqual([]);
  if (result.scroll.scrollHeight > result.scroll.clientHeight + 1) {
    expect(['auto', 'scroll'], `${panelSelector} overflowing content must be scrollable`).toContain(result.scroll.overflowY);
  }
  return result;
}

async function expectElementReachableInPanel(page, selector, panelSelector) {
  const loc = page.locator(selector).first();
  await expect(loc).toBeVisible();
  await loc.scrollIntoViewIfNeeded();
  const result = await page.evaluate(({ selector, panelSel }) => {
    const el = document.querySelector(selector);
    const b = el.getBoundingClientRect();
    const p = document.querySelector(panelSel).getBoundingClientRect();
    const insideViewport = b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5;
    const insidePanel = b.left >= p.left - 1 && b.top >= p.top - 1 && b.right <= p.right + 1 && b.bottom <= p.bottom + 1;
    const cx = b.left + b.width / 2;
    const cy = b.top + b.height / 2;
    const top = document.elementFromPoint(cx, cy);
    return {
      insideViewport,
      insidePanel,
      hit: Boolean(top && (top === el || el.contains(top))),
      hitLabel: top ? `${top.tagName}.${top.className || ''}` : 'nothing',
      rect: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) },
    };
  }, { selector, panelSel: panelSelector });
  expect(result.insideViewport, `${selector} inside viewport ${JSON.stringify(result.rect)}`).toBe(true);
  expect(result.insidePanel, `${selector} inside ${panelSelector} ${JSON.stringify(result.rect)}`).toBe(true);
  expect(result.hit, `${selector} covered by ${result.hitLabel}`).toBe(true);
}

async function expectPanelsUsableAt(page, el, touch, label) {
  await expectMapControlsReachable(page);

  await interact(el('#btnTour'), touch);
  await Promise.all([
    expect(el('#poiDrawer'), `drawer opens at ${label}`).toBeVisible(),
    expect(el('#drawerTitle')).toHaveText('Sunrise Beach'),
  ]);
  await Promise.all([
    expectPanelBox(page, '#poiDrawer'),
    expectMapControlsReachable(page),
  ]);
  for (const selector of ['#drawerClose', '#tourNext', '#drawerAllLocations']) {
    await expectElementReachableInPanel(page, selector, '#poiDrawer');
  }
  await page.keyboard.press('Escape');
  await expect(el('#poiDrawer')).toBeHidden();
  await expect(el('#btnTour')).toBeFocused();

  await interact(el('#btnLocations'), touch);
  await expect(el('#locationsPanel'), `locations open at ${label}`).toBeVisible();
  await Promise.all([
    expectPanelBox(page, '#locationsPanel'),
    expectMapControlsReachable(page),
  ]);
  await expectElementReachableInPanel(page, '#locationsHeading', '#locationsPanel');
  await expectElementReachableInPanel(page, '.location-item[data-poi-id="sunrise-beach"]', '#locationsPanel');
  await expectElementReachableInPanel(page, '.location-item[data-poi-id="kampong-duku"]', '#locationsPanel');
  await page.keyboard.press('Escape');
  await expect(el('#locationsPanel')).toBeHidden();
  await expect(el('#btnLocations')).toBeFocused();
}

for (const surface of SURFACES) {
  test(`${surface} short landscape and small portrait: both beach labels fit and select directly`, async ({ browser }) => {
    test.setTimeout(300000);
    for (const vp of BEACH_VIEWPORTS) {
      const { page, el, errors } = await openMap(browser, surface, {
        width: vp.width,
        height: vp.height,
        touch: true,
        reducedMotion: 'reduce',
      });
      try {
        await waitForBeachLabels(page);
        await assertBeachCardsDirect(page, `${vp.name} opening`);
        const sunrisePin = el('.plaque-pin[data-poi-id="sunrise-beach"]');
        const sunriseIsShifted = (await sunrisePin.getAttribute('class') || '').split(/\s+/).includes('shifted');
        if (sunriseIsShifted) {
          await page.keyboard.press('Tab');
          await expect(sunrisePin).toBeFocused();
          const ring = await sunrisePin.locator('.plaque-card').evaluate(node => {
            const cs = getComputedStyle(node);
            return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
          });
          expect(ring.style, 'shifted pin focus ring style').not.toBe('none');
          expect(ring.width, 'shifted pin focus ring width').toBeGreaterThan(0);
          await page.keyboard.press('Enter');
          await expectFocusedDrawer(el, 'Sunrise Beach');
          await page.keyboard.press('Escape');
          await expect(el('#poiDrawer')).toBeHidden();
          await expect(sunrisePin).toBeFocused();
        } else {
          await selectBeachByPoint(page, 'sunrise-beach', true);
          await page.keyboard.press('Escape');
          await expect(el('#poiDrawer')).toBeHidden();
        }

        await el('#btnIsland').tap();
        await waitForBeachLabels(page);
        await assertBeachCardsDirect(page, `${vp.name} return to Full Island`);
        await selectBeachByPoint(page, 'sunset-beach', true);
        await page.keyboard.press('Escape');
        await expect(el('#poiDrawer')).toBeHidden();

        await el('#btnHero').tap();
        await waitForBeachLabels(page);
        await assertBeachCardsDirect(page, `${vp.name} Zoom to Twin Beach`);
        await selectBeachByPoint(page, 'sunset-beach', true);
        await page.keyboard.press('Escape');
        await expect(el('#poiDrawer')).toBeHidden();
        await el('#btnHero').tap();
        await waitForBeachLabels(page);
        await assertBeachCardsDirect(page, `${vp.name} Zoom to Twin Beach again`);
        await selectBeachByPoint(page, 'sunrise-beach', true);
        await page.keyboard.press('Escape');
        await expect(el('#poiDrawer')).toBeHidden();
        expect(errors, `page errors at ${vp.name}`).toEqual([]);
      } finally {
        await page.close();
      }
    }
  });

  test(`${surface} desktop keyboard: explore, close panels and return to Full Island`, async ({ browser }) => {
    test.setTimeout(300000);
    const { page, el, errors } = await openMap(browser, surface, { width: 1280, height: 800 });
    try {
      await expectMapControlsReachable(page);
      await expect(el('.plaque-pin[data-poi-id="sunrise-beach"]')).toHaveAttribute('tabindex', '0');

      // Guided Tour entry from the keyboard lands in the drawer; Escape returns focus to its button.
      await pressKey(el('#btnTour'));
      await expectFocusedDrawer(el, 'Sunrise Beach');
      await page.keyboard.press('ArrowRight');
      await expect(el('#drawerTitle')).toHaveText('Sunset Beach');
      await page.keyboard.press('Escape');
      await Promise.all([
        expect(el('#poiDrawer')).toBeHidden(),
        expect(el('#btnTour')).toBeFocused(),
        expectNoActivePoi(page),
      ]);

      // Open a beach by keyboard from its map plaque.
      const sunrisePin = el('.plaque-pin[data-poi-id="sunrise-beach"]');
      await pressKey(sunrisePin);
      await expectFocusedDrawer(el, 'Sunrise Beach');
      // Wrap from a focused booking action to a reference with no booking action.
      for (const id of ['drawerClose', 'tourPrev', 'tourNext', 'drawerLightBtn', 'drawerCtaBtn']) {
        await page.keyboard.press('Tab');
        await expect(el('#' + id)).toBeFocused();
      }
      await page.keyboard.press('ArrowLeft');
      await Promise.all([
        expect(el('#drawerTitle')).toHaveText('Tanjung Busong'),
        expect(el('#drawerCtaBtn')).toBeHidden(),
        expect(el('#drawerTitle')).toBeFocused(),
        expect(el('#drawerTitle')).toBeInViewport(),
      ]);
      await page.keyboard.press('Tab');
      await expect(el('#drawerClose')).toBeFocused();
      await expect(el('#drawerClose')).toBeInViewport();
      await page.keyboard.press('ArrowRight');
      await Promise.all([
        expect(el('#drawerTitle')).toHaveText('Sunrise Beach'),
        expect(el('#drawerCtaBtn')).toBeVisible(),
        expect(el('#drawerClose')).toBeFocused(),
      ]);
      await page.keyboard.press('Escape');
      await expect(el('#poiDrawer')).toBeHidden();
      await expectRestoredFocus(page, ['sunrise-beach', 'btnLocations']);
      await expectNoActivePoi(page);

      // Open an activity through All Locations using its keyboard directory controls.
      await pressKey(el('#btnLocations'));
      await expect(el('#locationsPanel')).toBeVisible();
      await expect(el('#locationsHeading')).toBeFocused();
      await page.keyboard.press('End');
      await expect(el('.location-item[data-poi-id="kampong-duku"]')).toBeFocused();
      await page.keyboard.press('Home');
      await expect(el('.location-item[data-poi-id="sunrise-beach"]')).toBeFocused();
      await el('.location-item[data-poi-id="floating-dining"]').focus();
      await page.keyboard.press('Enter');
      await Promise.all([
        expect(el('#locationsPanel')).toBeHidden(),
        expectFocusedDrawer(el, 'Floating Dining'),
      ]);
      await page.keyboard.press('Escape');
      await Promise.all([
        expect(el('#poiDrawer')).toBeHidden(),
        expect(el('#btnLocations')).toBeFocused(),
        expectNoActivePoi(page),
      ]);

      // Drawer -> Browse All Locations -> Escape -> arrows must not reopen the closed drawer.
      await pressKey(el('#btnLocations'));
      await expect(el('#locationsHeading')).toBeFocused();
      await el('.location-item[data-poi-id="sunset-beach"]').focus();
      await page.keyboard.press('Enter');
      await expect(el('#drawerTitle')).toHaveText('Sunset Beach');
      await expect(el('#drawerTitle')).toBeFocused();
      await pressKey(el('#drawerAllLocations'));
      await expectDirectorySelection(el, 'sunset-beach');
      await page.keyboard.press('Escape');
      await Promise.all([
        expect(el('#locationsPanel')).toBeHidden(),
        expect(el('#btnLocations')).toBeFocused(),
        expectNoActivePoi(page),
      ]);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowLeft');
      await waitFrames(page, 2);
      await Promise.all([
        expect(el('#poiDrawer')).toBeHidden(),
        expect(el('#locationsPanel')).toBeHidden(),
        expectNoActivePoi(page),
      ]);

      // With no drawer open, Guided Tour starts at the first stop and returns focus to its button.
      await pressKey(el('#btnTour'));
      await expect(el('#drawerTitle')).toHaveText('Sunrise Beach');
      await expect(el('#drawerTitle')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(el('#poiDrawer')).toBeHidden();
      await expect(el('#btnTour')).toBeFocused();

      // Zoom to Twin Beach closes an unrelated open drawer.
      await pressKey(el('#btnLocations'));
      await expect(el('#locationsHeading')).toBeFocused();
      await el('.location-item[data-poi-id="kayak-launch"]').focus();
      await page.keyboard.press('Enter');
      await expect(el('#drawerTitle')).toHaveText('Kayak Launch');
      await expect(el('#poiDrawer')).toBeVisible();
      await pressKey(el('#btnHero'));
      await expectPanelsClosed(el);
      await expect(el('#btnHero')).toBeFocused();
      await expectNoActivePoi(page);

      // A hidden trigger falls back to a visible control instead of losing focus.
      await waitForBeachLabels(page);
      await pressKey(el('.plaque-pin[data-poi-id="sunrise-beach"]'));
      await expect(el('#drawerTitle')).toHaveText('Sunrise Beach');
      await expect(el('#drawerTitle')).toBeFocused();
      await pressKey(el('#btnLabels'));
      await expect(el('#btnLabels')).toHaveAttribute('aria-pressed', 'false');
      await expect(el('#pinLayer')).toBeHidden();
      await page.keyboard.press('Escape');
      await expect(el('#poiDrawer')).toBeHidden();
      await expectRestoredFocus(page, ['btnLocations']);
      await expectNoActivePoi(page);
      await pressKey(el('#btnLabels'));
      await expect(el('#btnLabels')).toHaveAttribute('aria-pressed', 'true');

      // Return to Full Island and find Twin Beach again.
      await pressKey(el('#btnIsland'));
      await expect(el('#btnIsland')).toBeFocused();
      await expectPanelsClosed(el);
      await waitForBeachLabels(page);
      const sunriseAgain = el('.plaque-pin[data-poi-id="sunrise-beach"]');
      await expect(sunriseAgain).toBeInViewport();
      await pressKey(sunriseAgain);
      await expectFocusedDrawer(el, 'Sunrise Beach');
      await page.keyboard.press('Escape');
      await expect(el('#poiDrawer')).toBeHidden();
      await expectRestoredFocus(page, ['sunrise-beach', 'btnLocations']);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test(`${surface} small portrait touch: explore, close panels and return to Full Island`, async ({ browser }) => {
    test.setTimeout(300000);
    const { page, el, errors } = await openMap(browser, surface, { width: 320, height: 568, touch: true });
    try {
      await expectMapControlsReachable(page);

      // Open Sunrise Beach by tapping its label card.
      const sunriseCard = el('.plaque-pin[data-poi-id="sunrise-beach"] .plaque-card');
      await expect(sunriseCard).toBeInViewport();
      await sunriseCard.tap();
      await Promise.all([
        expect(el('#poiDrawer')).toBeVisible(),
        expect(el('#drawerTitle')).toHaveText('Sunrise Beach'),
      ]);
      await Promise.all([
        expectPanelBox(page, '#poiDrawer'),
        expectMapControlsReachable(page),
      ]);
      await expectElementReachableInPanel(page, '#drawerClose', '#poiDrawer');
      await el('#drawerClose').tap();
      await expect(el('#poiDrawer')).toBeHidden();
      await expectRestoredFocus(page, ['sunrise-beach', 'btnLocations']);
      await expectNoActivePoi(page);

      // Open an activity through All Locations by touch.
      await el('#btnLocations').tap();
      await Promise.all([
        expect(el('#locationsPanel')).toBeVisible(),
        expect(el('#locationsHeading')).toBeFocused(),
      ]);
      await Promise.all([
        expectPanelBox(page, '#locationsPanel'),
        expectMapControlsReachable(page),
      ]);
      await expectElementReachableInPanel(page, '.location-item[data-poi-id="floating-dining"]', '#locationsPanel');
      await el('.location-item[data-poi-id="floating-dining"]').tap();
      await Promise.all([
        expect(el('#locationsPanel')).toBeHidden(),
        expectFocusedDrawer(el, 'Floating Dining'),
      ]);

      // Browse All Locations from the drawer, close by touch, then confirm ArrowRight cannot reopen it.
      await expectElementReachableInPanel(page, '#drawerAllLocations', '#poiDrawer');
      await el('#drawerAllLocations').tap();
      await expectDirectorySelection(el, 'floating-dining');
      await el('#locationsClose').tap();
      await Promise.all([
        expect(el('#locationsPanel')).toBeHidden(),
        expect(el('#btnLocations')).toBeFocused(),
        expectNoActivePoi(page),
      ]);
      await page.keyboard.press('ArrowRight');
      await waitFrames(page, 2);
      await expect(el('#poiDrawer')).toBeHidden();

      // Guided Tour by touch starts at the first stop and Next advances.
      await el('#btnTour').tap();
      await Promise.all([
        expect(el('#poiDrawer')).toBeVisible(),
        expect(el('#drawerTitle')).toHaveText('Sunrise Beach'),
      ]);
      await expectMapControlsReachable(page);
      await expectElementReachableInPanel(page, '#tourNext', '#poiDrawer');
      await el('#tourNext').tap();
      await expect(el('#drawerTitle')).toHaveText('Sunset Beach');

      // Zoom to Twin Beach closes the unrelated drawer.
      await el('#btnHero').tap();
      await expectPanelsClosed(el);
      await expectNoActivePoi(page);

      // Close the credits panel by touch.
      await el('#btnInfo').tap();
      await expect(el('#infoPanel')).toBeVisible();
      await Promise.all([
        expectPanelBox(page, '#infoPanel'),
        expectMapControlsReachable(page),
      ]);
      await expectElementReachableInPanel(page, '#infoClose', '#infoPanel');
      await el('#infoClose').tap();
      await expect(el('#infoPanel')).toBeHidden();
      await expect(el('#btnInfo')).toBeFocused();

      // Return to Full Island and find Twin Beach again by touch.
      await el('#btnIsland').tap();
      await expectPanelsClosed(el);
      await expectNoActivePoi(page);
      await waitForBeachLabels(page);
      const sunsetCard = el('.plaque-pin[data-poi-id="sunset-beach"] .plaque-card');
      await expect(sunsetCard).toBeInViewport();
      await sunsetCard.tap();
      await Promise.all([
        expect(el('#poiDrawer')).toBeVisible(),
        expect(el('#drawerTitle')).toHaveText('Sunset Beach'),
      ]);
      await expectPanelBox(page, '#poiDrawer');
      await el('#drawerClose').tap();
      await expect(el('#poiDrawer')).toBeHidden();
      await expectRestoredFocus(page, ['sunset-beach', 'btnLocations']);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test(`${surface} reduced motion: jumps between views and keeps panels usable`, async ({ browser }) => {
    test.setTimeout(240000);
    const { page, el, errors } = await openMap(browser, surface, { width: 1280, height: 800, reducedMotion: 'reduce' });
    try {
      await expect(el('body')).toHaveClass(/reduced-motion/);
      expect(await page.evaluate(() => window.__TWINBEACH_MAP__.isReducedMotion())).toBe(true);
      const transitionSeconds = await el('#poiDrawer').evaluate(node => parseFloat(getComputedStyle(node).transitionDuration));
      expect(transitionSeconds).toBeLessThan(0.01);
      const snapshot = () => page.evaluate(() => ['sunrise-beach', 'sunset-beach'].map(id => {
        const pin = document.querySelector(`.plaque-pin[data-poi-id="${id}"]`);
        return `${id}:${pin.style.transform}:${pin.style.opacity}:${pin.getAttribute('aria-hidden')}`;
      }).join('|'));

      await el('.plaque-pin[data-poi-id="sunrise-beach"] .plaque-card').click();
      await Promise.all([
        expect(el('#poiDrawer')).toBeVisible(),
        expect(el('#drawerTitle')).toHaveText('Sunrise Beach'),
      ]);
      await waitFrames(page, 2);
      const openedView = await snapshot();
      await page.waitForTimeout(300);
      expect(await snapshot(), 'reduced motion view change should not keep animating').toBe(openedView);
      await page.keyboard.press('Escape');
      await expect(el('#poiDrawer')).toBeHidden();
      await expectRestoredFocus(page, ['sunrise-beach', 'btnLocations']);

      await el('#btnIsland').click();
      await waitFrames(page, 2);
      const islandView = await snapshot();
      await waitForBeachLabels(page);
      expect(await snapshot(), 'Full Island should already be settled under reduced motion').toBe(islandView);
      await page.waitForTimeout(300);
      expect(await snapshot()).toBe(islandView);

      await pressKey(el('#btnTour'));
      await expect(el('#drawerTitle')).toHaveText('Sunrise Beach');
      await expect(el('#drawerTitle')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(el('#poiDrawer')).toBeHidden();
      await expect(el('#btnTour')).toBeFocused();

      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(el('body')).not.toHaveClass(/reduced-motion/);
      expect(await page.evaluate(() => window.__TWINBEACH_MAP__.isReducedMotion())).toBe(false);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(el('body')).toHaveClass(/reduced-motion/);
      expect(await page.evaluate(() => window.__TWINBEACH_MAP__.isReducedMotion())).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test(`${surface} landscape and embed: panels and controls stay reachable`, async ({ browser }) => {
    test.setTimeout(300000);
    const landscape = LAYOUT_VIEWPORTS.filter(cfg => !cfg.embed);
    const { page, el, errors } = await openMap(browser, surface, {
      width: landscape[0].width,
      height: landscape[0].height,
      touch: landscape[0].touch,
      reducedMotion: 'reduce',
    });
    try {
      await expectPanelsUsableAt(page, el, landscape[0].touch, landscape[0].name);
      for (const cfg of landscape.slice(1)) {
        await page.setViewportSize({ width: cfg.width, height: cfg.height });
        await waitFrames(page, 3);
        await expectPanelsUsableAt(page, el, cfg.touch, cfg.name);
      }
      expect(errors, 'page errors at landscape sizes').toEqual([]);
    } finally {
      await page.close();
    }

    const embedCfg = LAYOUT_VIEWPORTS.find(cfg => cfg.embed);
    const embed = await openMap(browser, surface, {
      width: embedCfg.width,
      height: embedCfg.height,
      touch: embedCfg.touch,
      embed: true,
      reducedMotion: 'reduce',
    });
    try {
      await expect(embed.el('body')).toHaveClass(/embed-mode/);
      expect(await embed.el('body').evaluate(() => [...document.querySelectorAll('.crest-links')].every(node => getComputedStyle(node).display === 'none'))).toBe(true);
      await expectPanelsUsableAt(embed.page, embed.el, embedCfg.touch, embedCfg.name);
      expect(embed.errors, 'page errors in embed').toEqual([]);
    } finally {
      await embed.page.close();
    }
  });
}
