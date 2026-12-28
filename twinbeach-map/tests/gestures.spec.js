const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SURFACES = ['offline', 'hosted'];
const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const DRAG_STEPS = 10;
const STEP_DELAY_MS = 10;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function openMap(browser, surface, {
  width = MOBILE.width,
  height = MOBILE.height,
  touch = true,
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
  const url = surface === 'offline'
    ? pathToFileURL(path.resolve('index.html')).href
    : 'http://localhost/index.html';
  await page.goto(url);
  await expect(page.locator('#loadingVeil.done')).toBeAttached();
  await expect(page.locator('#sceneRoot canvas')).toBeVisible();
  return { page, errors };
}

async function waitFrames(page, count = 2) {
  await page.evaluate(async n => {
    const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
    for (let i = 0; i < n; i++) await raf();
  }, count);
}

async function viewState(page) {
  return page.evaluate(() => window.__TWINBEACH_MAP__.getViewState());
}

async function touchClient(page) {
  const client = await page.context().newCDPSession(page);
  const points = list => list.map(p => ({
    x: p.x, y: p.y, id: p.id, radiusX: 4, radiusY: 4, force: 1,
  }));
  return {
    start: list => client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(list) }),
    move: list => client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(list) }),
    // CDP touchEnd releases the listed touchPoints (empty array releases all).
    end: (list = []) => client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: points(list) }),
  };
}

async function dragOne(touch, from, to, steps = DRAG_STEPS) {
  await touch.start([{ x: from.x, y: from.y, id: 1 }]);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await touch.move([{ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, id: 1 }]);
    await sleep(STEP_DELAY_MS);
  }
  await touch.end();
  await sleep(50);
}

async function twoFingerDrag(touch, p1, p2, dx, dy, steps = 8) {
  await touch.start([{ x: p1.x, y: p1.y, id: 1 }]);
  await touch.start([{ x: p1.x, y: p1.y, id: 1 }, { x: p2.x, y: p2.y, id: 2 }]);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await touch.move([
      { x: p1.x + dx * t, y: p1.y + dy * t, id: 1 },
      { x: p2.x + dx * t, y: p2.y + dy * t, id: 2 },
    ]);
    await sleep(STEP_DELAY_MS);
  }
  await touch.end();
  await sleep(60);
}

async function pinch(touch, center, startGap, endGap, steps = 8) {
  await touch.start([{ x: center.x - startGap / 2, y: center.y, id: 1 }]);
  await touch.start([
    { x: center.x - startGap / 2, y: center.y, id: 1 },
    { x: center.x + startGap / 2, y: center.y, id: 2 },
  ]);
  for (let i = 1; i <= steps; i++) {
    const gap = startGap + (endGap - startGap) * (i / steps);
    await touch.move([
      { x: center.x - gap / 2, y: center.y, id: 1 },
      { x: center.x + gap / 2, y: center.y, id: 2 },
    ]);
    await sleep(STEP_DELAY_MS);
  }
  await touch.end();
  await sleep(60);
}

async function mouseDrag(page, from, to, button = 'left', steps = DRAG_STEPS) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button });
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await page.mouse.move(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
    await sleep(STEP_DELAY_MS);
  }
  await page.mouse.up({ button });
  await sleep(50);
}

async function modifierDrag(page, from, to, modifier) {
  await page.keyboard.down(modifier);
  try {
    await mouseDrag(page, from, to, 'left');
  } finally {
    await page.keyboard.up(modifier);
  }
}

async function findCanvasRun(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#sceneRoot canvas');
    if (!canvas) throw new Error('Missing map canvas');
    const radius = 24;
    const clear = (x, y) => {
      if (x < radius || y < radius || x > innerWidth - radius || y > innerHeight - radius) return false;
      for (let dx = -radius; dx <= radius; dx += radius / 2) {
        for (let dy = -radius; dy <= radius; dy += radius / 2) {
          if (document.elementFromPoint(x + dx, y + dy) !== canvas) return false;
        }
      }
      return true;
    };
    let best = null;
    for (let y = radius + 20; y <= innerHeight - radius - 20; y += 20) {
      let start = null;
      for (let x = radius + 12; x <= innerWidth - radius - 12; x += 10) {
        if (clear(x, y)) {
          if (start === null) start = x;
          if (!best || x - start > best.x1 - best.x0) best = { x0: start, x1: x, y };
        } else {
          start = null;
        }
      }
    }
    if (!best || best.x1 - best.x0 < 180) {
      throw new Error('No unobstructed canvas run: ' + JSON.stringify(best));
    }
    return best;
  });
}

async function findCanvasVerticalRun(page, { length = 120 } = {}) {
  return page.evaluate(len => {
    const canvas = document.querySelector('#sceneRoot canvas');
    if (!canvas) throw new Error('Missing map canvas');
    const radius = 24;
    const clear = (x, y) => {
      if (x < radius || y < radius || x > innerWidth - radius || y > innerHeight - radius) return false;
      for (let ox = -radius; ox <= radius; ox += radius / 2) {
        for (let oy = -radius; oy <= radius; oy += radius / 2) {
          if (document.elementFromPoint(x + ox, y + oy) !== canvas) return false;
        }
      }
      return true;
    };
    for (let x = radius + 20; x <= innerWidth - radius - 20; x += 20) {
      for (let y = radius + 20; y <= innerHeight - radius - 20 - len; y += 20) {
        if (clear(x, y) && clear(x, y + len / 2) && clear(x, y + len)) {
          return { x, y0: y, y1: y + len };
        }
      }
    }
    throw new Error('No unobstructed vertical canvas run');
  }, length);
}

async function findCanvasPartner(page, anchor, { dx = 30, dy = 30, minDist = 90 } = {}) {
  return page.evaluate(({ anchor, dx, dy, minDist }) => {
    const canvas = document.querySelector('#sceneRoot canvas');
    if (!canvas) throw new Error('Missing map canvas');
    const radius = 24;
    const clear = (x, y) => {
      if (x < radius || y < radius || x > innerWidth - radius || y > innerHeight - radius) return false;
      for (let ox = -radius; ox <= radius; ox += radius / 2) {
        for (let oy = -radius; oy <= radius; oy += radius / 2) {
          if (document.elementFromPoint(x + ox, y + oy) !== canvas) return false;
        }
      }
      return true;
    };
    let best = null;
    for (let y = 100; y <= innerHeight - 140; y += 20) {
      for (let x = 40; x <= innerWidth - 40; x += 20) {
        const dist = Math.hypot(x - anchor.x, y - anchor.y);
        if (dist < minDist) continue;
        if (!clear(x, y) || !clear(x + dx, y + dy)) continue;
        if (!best || dist < best.dist) best = { x, y, dist };
      }
    }
    if (!best) throw new Error('No unobstructed canvas partner point');
    return { x: best.x, y: best.y };
  }, { anchor, dx, dy, minDist });
}

async function findCanvasPair(page, { gap = 120, dx = 30, dy = 30 } = {}) {
  return page.evaluate(({ gap, dx, dy }) => {
    const canvas = document.querySelector('#sceneRoot canvas');
    if (!canvas) throw new Error('Missing map canvas');
    const radius = 24;
    const clear = (x, y) => {
      if (x < radius || y < radius || x > innerWidth - radius || y > innerHeight - radius) return false;
      for (let ox = -radius; ox <= radius; ox += radius / 2) {
        for (let oy = -radius; oy <= radius; oy += radius / 2) {
          if (document.elementFromPoint(x + ox, y + oy) !== canvas) return false;
        }
      }
      return true;
    };
    for (let y = 80; y <= innerHeight - 120; y += 20) {
      for (let cx = 80; cx <= innerWidth - 80; cx += 10) {
        const p1 = { x: cx - gap / 2, y };
        const p2 = { x: cx + gap / 2, y };
        const q1 = { x: p1.x + dx, y: y + dy };
        const q2 = { x: p2.x + dx, y: y + dy };
        if ([p1, p2, q1, q2].every(p => clear(p.x, p.y))) return { p1, p2 };
      }
    }
    throw new Error('No unobstructed canvas pair');
  }, { gap, dx, dy });
}

async function findCanvasPinch(page, { startGap = 80, endGap = 160 } = {}) {
  return page.evaluate(({ startGap, endGap }) => {
    const canvas = document.querySelector('#sceneRoot canvas');
    if (!canvas) throw new Error('Missing map canvas');
    const radius = 24;
    const clear = (x, y) => {
      if (x < radius || y < radius || x > innerWidth - radius || y > innerHeight - radius) return false;
      for (let ox = -radius; ox <= radius; ox += radius / 2) {
        for (let oy = -radius; oy <= radius; oy += radius / 2) {
          if (document.elementFromPoint(x + ox, y + oy) !== canvas) return false;
        }
      }
      return true;
    };
    for (let y = 100; y <= innerHeight - 120; y += 20) {
      for (let cx = 100; cx <= innerWidth - 100; cx += 10) {
        const xs = [cx - startGap / 2, cx + startGap / 2, cx - endGap / 2, cx + endGap / 2];
        if (xs.every(x => clear(x, y))) return { x: cx, y };
      }
    }
    throw new Error('No unobstructed canvas pinch center');
  }, { startGap, endGap });
}

async function findVisibleLabel(page, preferredId = null) {
  return page.evaluate(id => {
    const pins = [...document.querySelectorAll('.plaque-pin')];
    const ordered = id ? pins.filter(pin => pin.dataset.poiId === id) : pins;
    for (const pin of ordered) {
      if (pin.getAttribute('aria-hidden') === 'true' || pin.tabIndex !== 0) continue;
      const cs = getComputedStyle(pin);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.5) continue;
      const card = pin.querySelector('.plaque-card');
      if (!card) continue;
      const cardCs = getComputedStyle(card);
      const r = card.getBoundingClientRect();
      if (cardCs.display === 'none' || r.width <= 0 || r.height <= 0) continue;
      if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) continue;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (!hit || hit.closest('.plaque-pin') !== pin) continue;
      const titleEl = card.querySelector('.plaque-title');
      return { id: pin.dataset.poiId, title: titleEl ? titleEl.textContent.trim() : '', x, y };
    }
    return null;
  }, preferredId);
}

async function waitVisibleLabel(page, preferredId = null) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const label = await findVisibleLabel(page, preferredId);
    if (label) return label;
    await sleep(100);
  }
  throw new Error(`No visible plaque label${preferredId ? ' for ' + preferredId : ''}`);
}

function xzDistance(a, b) {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

function targetDelta(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

async function waitForViewNear(page, expected, label, tolerance = 0.05, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await viewState(page);
    if (!last.flying && targetDelta(last.target, expected).every(v => Math.abs(v) < tolerance)) return last;
    await sleep(50);
  }
  throw new Error(`${label}: expected target ${JSON.stringify(expected)}, got ${JSON.stringify(last)}`);
}

// Fast test-setup reset only; tests verifying animated/damped flights call #btnIsland directly.
async function instantResetToIsland(page, expectedTarget, label) {
  await page.evaluate(() => {
    window.__TWINBEACH_MAP__.setReducedMotion(true);
    document.getElementById('btnIsland').click();
    window.__TWINBEACH_MAP__.setReducedMotion(false);
  });
  await waitForViewNear(page, expectedTarget, label, 0.25, 5000);
}

function expectUnchangedOrientation(before, after, tolerance = 1e-4) {
  expect(Math.abs(after.azimuth - before.azimuth), 'azimuth should not change').toBeLessThan(tolerance);
  expect(Math.abs(after.polar - before.polar), 'polar angle should not change').toBeLessThan(tolerance);
  expect(Math.abs(after.distance - before.distance), 'camera distance should not change').toBeLessThan(tolerance);
  const offsetBefore = before.position.map((v, i) => v - before.target[i]);
  const offsetAfter = after.position.map((v, i) => v - after.target[i]);
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(offsetAfter[i] - offsetBefore[i]), 'camera offset should translate with target').toBeLessThan(1e-3);
  }
}

function expectExactPose(actual, expected, label, { targetTol = 1e-3, posTol = 0.05, angleTol = 1e-3 } = {}) {
  expect(actual.flying, `${label}: camera should be settled`).toBe(false);
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(actual.target[i] - expected.target[i]), `${label}: target[${i}] should match`).toBeLessThan(targetTol);
    expect(Math.abs(actual.position[i] - expected.position[i]), `${label}: position[${i}] should match`).toBeLessThan(posTol);
  }
  expect(Math.abs(actual.distance - expected.distance), `${label}: distance should match`).toBeLessThan(posTol);
  expect(Math.abs(actual.azimuth - expected.azimuth), `${label}: azimuth should match`).toBeLessThan(angleTol);
  expect(Math.abs(actual.polar - expected.polar), `${label}: polar should match`).toBeLessThan(angleTol);
}

function expectSmoothFirstFrame(before, afterClick, frame1, destPos, destTarget, label) {
  const checkVec = (b, c, f, d, name) => {
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(c[i] - b[i]), `${label} ${name} must not jump on click`).toBeLessThan(1e-4);
    }
    const toDest = d.map((v, i) => v - b[i]);
    const step = f.map((v, i) => v - b[i]);
    const lenSq = toDest.reduce((s, v) => s + v * v, 0);
    const proj = step.reduce((s, v, i) => s + v * toDest[i], 0) / lenSq;
    const perp = Math.hypot(...step.map((v, i) => v - proj * toDest[i]));
    expect(proj, `${label} ${name} first frame should advance smoothly toward destination`).toBeGreaterThan(0);
    expect(proj, `${label} ${name} first frame should not overshoot`).toBeLessThan(0.45);
    expect(perp, `${label} ${name} first frame should stay on the displayed-to-destination path`).toBeLessThan(0.05);
  };
  checkVec(before.target, afterClick.target, frame1.target, destTarget, 'target');
  checkVec(before.position, afterClick.position, frame1.position, destPos, 'position');
}

async function flingOffshore(page, touch, steps = 5) {
  const run = await findCanvasRun(page);
  const width = run.x1 - run.x0;
  const x0 = run.x0 + width * 0.85;
  const x1 = run.x0 + width * 0.15;
  await touch.start([{ x: x0, y: run.y, id: 1 }]);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await touch.move([{ x: x0 + (x1 - x0) * t, y: run.y, id: 1 }]);
  }
  await touch.end();
}

async function installOffshoreTapProbe(page) {
  await page.evaluate(() => {
    if (window.__OFFSHORE_TAP_PROBE__) return;
    const state = { events: [], lastCanvasEnd: null, pending: null };
    window.__OFFSHORE_TAP_PROBE__ = state;
    const round1 = v => Number.isFinite(v) ? Number(v.toFixed(1)) : null;
    const targetName = node => node && node.nodeType === 1 ? (node.id || node.tagName) : null;
    const types = [
      'pointerdown', 'pointerup', 'pointercancel', 'gotpointercapture', 'lostpointercapture',
      'touchstart', 'touchend', 'touchcancel',
      'mousedown', 'mouseup', 'click',
    ];
    for (const type of types) {
      window.addEventListener(type, e => {
        const name = targetName(e.target);
        const x = e.clientX ?? e.changedTouches?.[0]?.clientX ?? e.touches?.[0]?.clientX ?? null;
        const y = e.clientY ?? e.changedTouches?.[0]?.clientY ?? e.touches?.[0]?.clientY ?? null;
        const t = Number(performance.now().toFixed(2));
        const ts = Number(e.timeStamp.toFixed(2));
        if ((type === 'touchend' || type === 'pointerup') && name === 'CANVAS') {
          state.lastCanvasEnd = { type, t, ts, x: round1(x), y: round1(y) };
        }
        if (!state.pending || state.events.length >= 64) return;
        const hitEl = Number.isFinite(x) && Number.isFinite(y) ? document.elementFromPoint(x, y) : null;
        state.events.push({
          type,
          target: name,
          hit: targetName(hitEl),
          x: round1(x),
          y: round1(y),
          t,
          ts,
          trusted: e.isTrusted,
          cancelled: e.defaultPrevented,
          pointerType: e.pointerType || null,
          pointerId: e.pointerId ?? null,
          detail: type === 'click' ? (e.detail ?? null) : null,
        });
      }, { capture: true, passive: true });
    }
  });
}

async function beginOffshoreTapProbe(page, intendedId) {
  await page.evaluate(id => {
    const state = window.__OFFSHORE_TAP_PROBE__;
    if (!state) return;
    const btn = document.getElementById(id);
    const r = btn ? btn.getBoundingClientRect() : null;
    const vs = window.__TWINBEACH_MAP__?.getViewState?.() || null;
    state.events.length = 0;
    state.pending = {
      intended: id,
      rect: r ? {
        cx: Number((r.left + r.width / 2).toFixed(1)),
        cy: Number((r.top + r.height / 2).toFixed(1)),
        w: Number(r.width.toFixed(1)),
        h: Number(r.height.toFixed(1)),
      } : null,
      bodyReducedMotion: document.body.classList.contains('reduced-motion'),
      lastCanvasEnd: state.lastCanvasEnd ? { ...state.lastCanvasEnd } : null,
      before: vs ? {
        target: vs.target.map(v => Number(v.toFixed(2))),
        distance: Number(vs.distance.toFixed(2)),
        flying: vs.flying,
      } : null,
    };
  }, intendedId);
}

async function emitOffshoreTapProbe(page, { surface, action, intended, motion, ok, errName = null }) {
  try {
    const payload = await page.evaluate(({ surface, action, intended, motion, ok, errName }) => {
      const state = window.__OFFSHORE_TAP_PROBE__;
      const pending = state?.pending || {};
      const events = state?.events || [];
      if (state) state.pending = null;
      const vs = window.__TWINBEACH_MAP__?.getViewState?.() || null;
      const after = vs ? {
        target: vs.target.map(v => Number(v.toFixed(2))),
        distance: Number(vs.distance.toFixed(2)),
        flying: vs.flying,
      } : null;
      const lastEnd = pending.lastCanvasEnd || null;
      const down = events.find(e => e.type === 'pointerdown') || null;
      const up = events.find(e => e.type === 'pointerup') || null;
      const clk = events.find(e => e.type === 'click') || null;
      const cancel = events.find(e => e.type === 'pointercancel' || e.type === 'touchcancel') || null;
      const refT = down ? down.t : (lastEnd ? lastEnd.t : 0);
      const refTs = down ? down.ts : (lastEnd ? lastEnd.ts : 0);
      const compact = events
        .filter(e => e.target === intended || e.hit === intended || e.type === 'pointercancel' || e.type === 'touchcancel' || e.type === 'pointerdown' || e.type === 'pointerup' || e.type === 'click')
        .slice(0, 20)
        .map(e => ({
          type: e.type,
          target: e.target,
          hit: e.hit,
          x: e.x,
          y: e.y,
          dt: Number((e.t - refT).toFixed(1)),
          srcDt: Number((e.ts - refTs).toFixed(1)),
          tr: e.trusted,
          prev: e.cancelled,
          pt: e.pointerType,
          id: e.pointerId,
          det: e.detail,
        }));
      let diagnosis = 'ok';
      if (!ok) {
        if (!down) diagnosis = errName ? 'tap_error' : 'no_pointerdown';
        else if (cancel) diagnosis = 'cancelled';
        else if (down.target !== intended || (clk && clk.target !== intended)) diagnosis = 'wrong_hit';
        else if (!clk) diagnosis = up ? 'missing_click' : 'no_pointerup';
        else diagnosis = 'click_no_camera_move';
      }
      return {
        surface,
        action,
        intended,
        motion,
        bodyReducedMotion: pending.bodyReducedMotion ?? null,
        rect: pending.rect || null,
        endToDownMs: (down && lastEnd) ? Number((down.t - lastEnd.t).toFixed(1)) : null,
        srcEndToDownMs: (down && lastEnd) ? Number((down.ts - lastEnd.ts).toFixed(1)) : null,
        before: pending.before || null,
        after,
        ok,
        diagnosis,
        errName,
        downTarget: down?.target ?? null,
        upTarget: up?.target ?? null,
        clickTarget: clk?.target ?? null,
        clickTrusted: clk?.trusted ?? null,
        events: compact,
      };
    }, { surface, action, intended, motion, ok, errName });
    console.log(`[offshore-tap] ${JSON.stringify(payload)}`);
  } catch {
    console.log(`[offshore-tap] ${JSON.stringify({ surface, action, intended, motion, ok, diagnosis: 'probe_error', errName })}`);
  }
}

// The canvas can still own pointerup while the browser sends the subsequent
// click to a plaque. Follow the held touch independently of the mouse.
async function watchHeldTouch(page) {
  return page.evaluateHandle(() => {
    const canvas = document.querySelector('#sceneRoot canvas');
    const name = el => el === canvas ? 'canvas' : el?.closest('.plaque-pin')?.dataset.poiId || el?.id;
    const events = [];
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) {
      window.addEventListener(type, e => {
        if (!e.isTrusted || e.pointerType !== 'touch') return;
        if (type === 'pointerdown') events.length = 0;
        events.push({
          type, id: e.pointerId, target: name(e.target), x: e.clientX, y: e.clientY,
          hit: name(document.elementFromPoint(e.clientX, e.clientY)),
          prevented: e.defaultPrevented, focus: name(document.activeElement),
        });
      }, { capture: true, passive: true });
    }
    return () => ({
      events, focus: name(document.activeElement),
      hidden: document.getElementById('poiDrawer').hidden,
      selected: document.querySelectorAll('.plaque-pin.active, [aria-current="location"]').length,
    });
  });
}

async function checkHeldRelease(page, read, label) {
  const result = await page.evaluate(snapshot => snapshot(), read);
  const { events, hidden, selected, focus } = result;
  console.log('[canvas-release] ' + JSON.stringify({ label, ...result }));
  expect({ hidden, selected }, label + ' must leave the drawer closed').toEqual({ hidden: true, selected: 0 });
  expect(events.map(e => e.type)).toEqual(['pointerdown', 'pointerup', 'click']);
  const [down, up, click] = events;
  expect([down.target, down.hit, up.target]).toEqual(['canvas', 'canvas', 'canvas']);
  expect([up.id, click.id, up.x, up.y]).toEqual([down.id, down.id, down.x, down.y]);
  expect(click.target).toBe(click.hit);
  expect(click.prevented).toBe(click.target !== 'canvas');
  if (click.target !== 'canvas') expect(focus).toBe(up.focus);
  return { up, click };
}

for (const surface of SURFACES) {
  test(`${surface} mobile: one-finger drag pans without rotating or drifting; hint updated`, async ({ browser }) => {
    const { page, errors } = await openMap(browser, surface);
    try {
      const initial = await viewState(page);
      expect(initial.touches, 'touch bindings').toEqual({ one: 1, two: 3 });
      const hint = await page.evaluate(() => {
        const el = document.getElementById('mobileHint');
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          text: el.textContent,
          visible: cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.5,
          left: r.left, right: r.right, top: r.top, bottom: r.bottom,
          width: innerWidth, height: innerHeight,
        };
      });
      expect(hint.visible, 'mobile hint should be visible on phones').toBe(true);
      expect(hint.text).toContain('Drag to pan');
      expect(hint.text).toContain('Two-finger drag to orbit');
      expect(hint.text).toContain('Pinch to zoom');
      expect(hint.text).toContain('Tap a label');
      expect(hint.left).toBeGreaterThanOrEqual(0);
      expect(hint.right).toBeLessThanOrEqual(hint.width);
      expect(hint.top).toBeGreaterThanOrEqual(0);
      expect(hint.bottom).toBeLessThanOrEqual(hint.height);

      const touch = await touchClient(page);
      // Verify vertical motion directly from rest (fresh initView).
      const vRun = await findCanvasVerticalRun(page, { length: 120 });
      await dragOne(touch, { x: vRun.x, y: vRun.y0 }, { x: vRun.x, y: vRun.y1 });
      const afterVertical = await viewState(page);
      expect(xzDistance(afterVertical.target, initial.target), 'vertical drag from rest should pan horizontally').toBeGreaterThan(10);
      expect(Math.abs(afterVertical.target[1] - initial.target[1]), 'vertical drag from rest should not drift target height').toBeLessThan(0.05);
      expectUnchangedOrientation(initial, afterVertical, 1e-5);
      expect(await page.evaluate(() => window.scrollY), 'vertical gesture should not scroll the page').toBe(0);
      await expect(page.locator('#mobileHint')).toHaveClass(/dismissed/);

      await dragOne(touch, { x: vRun.x, y: vRun.y1 }, { x: vRun.x, y: vRun.y0 });
      const afterUp = await viewState(page);
      expect(xzDistance(afterUp.target, afterVertical.target), 'upward vertical drag should pan horizontally').toBeGreaterThan(10);
      expect(Math.abs(afterUp.target[1] - afterVertical.target[1]), 'upward vertical drag should not drift target height').toBeLessThan(0.05);
      expectUnchangedOrientation(afterVertical, afterUp, 1e-5);

      const run = await findCanvasRun(page);
      const width = run.x1 - run.x0;
      await dragOne(touch, { x: run.x0 + width * 0.25, y: run.y }, { x: run.x0 + width * 0.65, y: run.y });
      const after = await viewState(page);
      expect(xzDistance(after.target, afterUp.target), 'horizontal drag should translate target').toBeGreaterThan(10);
      expect(Math.abs(after.target[1] - afterUp.target[1]), 'horizontal drag should not drift vertically').toBeLessThan(0.05);
      expectUnchangedOrientation(afterUp, after, 1e-5);
      expect(await page.evaluate(() => window.scrollY), 'gesture should not scroll the page').toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test(`${surface} mobile: two-finger drag orbits and tilts without panning`, async ({ browser }) => {
    const { page, errors } = await openMap(browser, surface);
    try {
      const initial = await viewState(page);
      const { p1, p2 } = await findCanvasPair(page, { gap: 120, dx: 30, dy: 30 });
      const touch = await touchClient(page);
      await twoFingerDrag(touch, p1, p2, 30, 30);
      const after = await viewState(page);
      expect(targetDelta(after.target, initial.target).every(v => Math.abs(v) < 0.01), 'two-finger drag should not pan target').toBe(true);
      expect(Math.abs(after.distance - initial.distance), 'two-finger drag should not zoom').toBeLessThan(0.05);
      expect(Math.abs(after.azimuth - initial.azimuth), 'two-finger drag should orbit').toBeGreaterThan(0.05);
      expect(Math.abs(after.polar - initial.polar), 'two-finger drag should tilt').toBeGreaterThan(0.05);
      expect(targetDelta(after.target, initial.target).every(v => Math.abs(v) < 1e-3), 'orbit target displacement should be zero').toBe(true);

      // Orbit-to-reset: return to Full Island from the orbited view and verify exact settled pose.
      await page.locator('#btnIsland').tap();
      await waitForViewNear(page, initial.target, 'Full Island reset after two-finger orbit', 0.05, 15000);
      await sleep(350);
      expectExactPose(await viewState(page), initial, 'mobile orbit-to-reset');
      for (const labelFirst of [true, false]) {
        const label = await waitVisibleLabel(page, 'sunrise-beach');
        const partner = await findCanvasPartner(page, label, { dx: 30, dy: 30, minDist: 90 });
        const beforeMixed = await viewState(page);
        if (labelFirst) await twoFingerDrag(touch, label, partner, 30, 30);
        else await twoFingerDrag(touch, partner, label, 30, 30);
        await sleep(250);
        const afterMixed = await viewState(page);
        expect(targetDelta(afterMixed.target, beforeMixed.target).every(v => Math.abs(v) < 0.05), 'mixed two-finger drag should not pan').toBe(true);
        expect(Math.abs(afterMixed.azimuth - beforeMixed.azimuth), 'mixed two-finger drag should orbit').toBeGreaterThan(0.05);
        expect(Math.abs(afterMixed.polar - beforeMixed.polar), 'mixed two-finger drag should tilt').toBeGreaterThan(0.05);
        await expect(page.locator('#poiDrawer')).toBeHidden();
        await instantResetToIsland(page, initial.target, 'Full Island reset after mixed two-finger drag');
      }

      // Staggered lift: start on label (id 1) + canvas (id 2), lift label first,
      // then keep panning with the remaining canvas finger.
      const stagLabel = await waitVisibleLabel(page, 'sunrise-beach');
      const stagPartner = await findCanvasPartner(page, stagLabel, { dx: 20, dy: 20, minDist: 90 });
      const sp1 = { x: stagLabel.x, y: stagLabel.y, id: 1 };
      const sp2 = { x: stagPartner.x, y: stagPartner.y, id: 2 };
      await touch.start([sp1]);
      await touch.start([sp1, sp2]);
      await touch.move([
        { x: sp1.x + 20, y: sp1.y + 20, id: 1 },
        { x: sp2.x + 20, y: sp2.y + 20, id: 2 },
      ]);
      await sleep(20);
      await touch.end([{ x: sp1.x + 20, y: sp1.y + 20, id: 1 }]);
      await sleep(20);
      const afterLiftLabel = await viewState(page);
      const panDir = stagPartner.x > MOBILE.width / 2 ? -1 : 1;
      for (let i = 1; i <= 5; i++) {
        await touch.move([{ x: sp2.x + 20 + panDir * i * 14, y: sp2.y + 20, id: 2 }]);
        await sleep(12);
      }
      await touch.end();
      await sleep(200);
      const afterContinuePan = await viewState(page);
      expect(xzDistance(afterContinuePan.target, afterLiftLabel.target), 'remaining canvas finger should continue panning after lifting label finger').toBeGreaterThan(3);
      expect(Math.abs(afterContinuePan.target[1] - afterLiftLabel.target[1]), 'staggered lift pan should not drift vertically').toBeLessThan(0.05);
      await expect(page.locator('#poiDrawer')).toBeHidden();
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test(`${surface} mobile: pinch changes distance without panning or rotating`, async ({ browser }) => {
    const { page, errors } = await openMap(browser, surface);
    try {
      const initial = await viewState(page);
      const center = await findCanvasPinch(page, { startGap: 80, endGap: 160 });
      const touch = await touchClient(page);
      await pinch(touch, center, 80, 160);
      const spread = await viewState(page);
      expect(spread.distance, 'spreading fingers should zoom in').toBeLessThan(initial.distance - 20);
      expect(targetDelta(spread.target, initial.target).every(v => Math.abs(v) < 0.05), 'pinch should not pan target').toBe(true);
      expect(Math.abs(spread.azimuth - initial.azimuth), 'symmetric pinch should not orbit').toBeLessThan(0.03);
      expect(Math.abs(spread.polar - initial.polar), 'symmetric pinch should not tilt').toBeLessThan(0.02);
      await pinch(touch, center, 160, 80);
      const narrowed = await viewState(page);
      expect(narrowed.distance, 'pinching fingers should zoom back out').toBeGreaterThan(spread.distance + 20);
      expect(targetDelta(narrowed.target, spread.target).every(v => Math.abs(v) < 0.05), 'reverse pinch should not pan target').toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test(`${surface} mobile: label taps still open the drawer`, async ({ browser }) => {
    const { page, errors } = await openMap(browser, surface);
    try {
      const label = await waitVisibleLabel(page, 'sunrise-beach');
      await page.touchscreen.tap(label.x, label.y);
      await expect(page.locator('#poiDrawer')).toBeVisible();
      await expect(page.locator('#drawerTitle')).toHaveText(label.title);
      await page.locator('#drawerClose').tap();
      await expect(page.locator('#poiDrawer')).toBeHidden();
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test(`${surface} mobile: drag from a label pans without selecting it`, async ({ browser }) => {
    const { page, errors } = await openMap(browser, surface);
    try {
      const label = await waitVisibleLabel(page, 'sunrise-beach');
      const initial = await viewState(page);
      const direction = label.x > MOBILE.width / 2 ? -1 : 1;
      const touch = await touchClient(page);

      // Vertical drag from a label directly from rest.
      await dragOne(touch, { x: label.x, y: label.y }, { x: label.x, y: label.y + 96 });
      const afterVertLabel = await viewState(page);
      expect(xzDistance(afterVertLabel.target, initial.target), 'vertical label-origin drag should pan horizontally').toBeGreaterThan(5);
      expect(Math.abs(afterVertLabel.target[1] - initial.target[1]), 'vertical label-origin drag from rest should not drift vertically').toBeLessThan(0.05);
      expectUnchangedOrientation(initial, afterVertLabel, 1e-5);
      await expect(page.locator('#poiDrawer')).toBeHidden();
      await expect(page.locator('#mobileHint')).toHaveClass(/dismissed/);

      // Diagonal label-origin drag followed immediately by keyboard & scoped click checks.
      const diagLabel = await waitVisibleLabel(page, 'sunrise-beach');
      const beforeDiag = await viewState(page);
      await dragOne(touch, { x: diagLabel.x, y: diagLabel.y }, { x: diagLabel.x + direction * 70, y: diagLabel.y + 60 });
      const after = await viewState(page);
      expect(xzDistance(after.target, beforeDiag.target), 'label-origin drag should pan target').toBeGreaterThan(5);
      expect(Math.abs(after.target[1] - beforeDiag.target[1]), 'label-origin diagonal drag should not drift vertically').toBeLessThan(0.05);
      expectUnchangedOrientation(beforeDiag, after, 1e-5);
      expect(after.flying, 'dragging a label should not start a flight').toBe(false);
      await expect(page.locator('#poiDrawer')).toBeHidden();

      // Pointer-scoped click suppression: keyboard click (detail 0) and a different pointerId pass,
      // while the dragged pointerId on the same plaque is suppressed.
      const scoped = await page.evaluate(() => {
        const pin = document.querySelector('.plaque-pin[data-poi-id="sunrise-beach"]');
        const card = pin.querySelector('.plaque-card');
        const r = card.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const canvas = document.querySelector('#sceneRoot canvas');
        const origCapture = canvas.setPointerCapture;
        const origRelease = canvas.releasePointerCapture;
        canvas.setPointerCapture = () => {};
        canvas.releasePointerCapture = () => {};
        try {
          card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y }));
          card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true, button: -1, buttons: 1, clientX: x + 20, clientY: y }));
          canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true, button: 0, buttons: 0, clientX: x + 20, clientY: y }));
          card.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerId: 41, pointerType: 'touch' }));
          const samePtrHidden = document.getElementById('poiDrawer').hidden;
          // Re-arm suppression for pointer 41, then verify keyboard (detail 0) is NOT suppressed.
          card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y }));
          card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true, button: -1, buttons: 1, clientX: x + 20, clientY: y }));
          canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true, button: 0, buttons: 0, clientX: x + 20, clientY: y }));
          card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
          const kbdOpened = !document.getElementById('poiDrawer').hidden;
          document.getElementById('drawerClose').click();
          // Different pointerId (42) clicking the same plaque within 60ms must NOT be suppressed.
          card.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerId: 42, pointerType: 'touch' }));
          const otherPtrOpened = !document.getElementById('poiDrawer').hidden;
          document.getElementById('drawerClose').click();
          return { samePtrHidden, kbdOpened, otherPtrOpened };
        } finally {
          canvas.setPointerCapture = origCapture;
          canvas.releasePointerCapture = origRelease;
        }
      });
      expect(scoped, 'click suppression must be scoped to dragged pointerId and never block keyboard').toEqual({
        samePtrHidden: true,
        kbdOpened: true,
        otherPtrOpened: true,
      });

      // Real Enter key on focused plaque right after a drag still opens the drawer.
      await dragOne(touch, { x: diagLabel.x, y: diagLabel.y }, { x: diagLabel.x + direction * 25, y: diagLabel.y }, 4);
      await page.locator('.plaque-pin[data-poi-id="sunrise-beach"]').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#poiDrawer')).toBeVisible();
      await page.locator('#drawerClose').tap();
      await expect(page.locator('#poiDrawer')).toBeHidden();

      // Unrelated held UI control + plaque tap must NOT pair or suppress the plaque tap.
      const reefsBox = await page.locator('#btnReefs').boundingBox();
      const uiTapLabel = await waitVisibleLabel(page, 'sunrise-beach');
      const uiPair = await page.evaluate(({ rx, ry, lx, ly }) => {
        const reefs = document.getElementById('btnReefs');
        const pin = document.querySelector('.plaque-pin[data-poi-id="sunrise-beach"]');
        const card = pin.querySelector('.plaque-card');
        const canvas = document.querySelector('#sceneRoot canvas');
        let canvasSawDown = false;
        const onCanvasDown = () => { canvasSawDown = true; };
        canvas.addEventListener('pointerdown', onCanvasDown);
        reefs.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 70, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: rx, clientY: ry }));
        card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 71, pointerType: 'touch', isPrimary: false, button: 0, buttons: 1, clientX: lx, clientY: ly }));
        card.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 71, pointerType: 'touch', isPrimary: false, button: 0, buttons: 0, clientX: lx, clientY: ly }));
        card.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerId: 71, pointerType: 'touch' }));
        const drawerOpened = !document.getElementById('poiDrawer').hidden;
        document.getElementById('drawerClose').click();
        reefs.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 70, pointerType: 'touch', isPrimary: true, button: 0, buttons: 0, clientX: rx, clientY: ry }));
        canvas.removeEventListener('pointerdown', onCanvasDown);
        return {
          canvasSawDown, drawerOpened,
          drawerHidden: document.getElementById('poiDrawer').hidden,
          selectedCount: document.querySelectorAll('.plaque-pin.active, [aria-current="location"]').length,
        };
      }, { rx: reefsBox.x + reefsBox.width / 2, ry: reefsBox.y + reefsBox.height / 2, lx: uiTapLabel.x, ly: uiTapLabel.y });
      expect(uiPair, 'held UI button must not pair with a plaque tap').toEqual({
        canvasSawDown: false, drawerOpened: true, drawerHidden: true, selectedCount: 0,
      });
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  // Closing the previous drawer leaves its camera flight running. Start at rest so
  // a moving plaque cannot turn the stationary canvas hold into a place click.
  test(`${surface} mobile: mixed mouse and touch distinguish plaque drags from taps`, async ({ browser }) => {
    const { page, errors } = await openMap(browser, surface);
    try {
      const held = await watchHeldTouch(page);
      const initial = await viewState(page);
      const touch = await touchClient(page);
      expect(initial.flying).toBe(false);

      // A drag over empty canvas would also leave the drawer closed. Check the
      // trusted input targets, excluding the app's forwarded canvas events.
      const readInputs = await page.evaluateHandle(() => {
        const canvas = document.querySelector('#sceneRoot canvas');
        const events = [];
        const controller = new AbortController();
        for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
          window.addEventListener(type, e => {
            if (!e.isTrusted) return;
            const hit = e.target === canvas ? 'canvas' : e.target.closest('.plaque-pin')?.dataset.poiId;
            events.push({ type, pointer: e.pointerType, hit, x: e.clientX, y: e.clientY });
          }, { capture: true, passive: true, signal: controller.signal });
        }
        return () => {
          controller.abort();
          return events;
        };
      });

      // Mixed mouse held on canvas + plaque/canvas touch, plus native mouse left-drag
      // 10 px inside a plaque while holding a canvas touch (must NOT open drawer, select, or fly).
      const run = await findCanvasRun(page);
      const cx = (run.x0 + run.x1) / 2;
      const cy = run.y;
      const mixedLabel = await waitVisibleLabel(page, 'sunrise-beach');
      const direction = mixedLabel.x > MOBILE.width / 2 ? -1 : 1;
      await page.mouse.move(cx, cy);
      await page.mouse.down({ button: 'left' });
      await touch.start([{ x: mixedLabel.x, y: mixedLabel.y, id: 20 }]);
      await touch.move([{ x: mixedLabel.x + direction * 30, y: mixedLabel.y, id: 20 }]);
      await touch.end();
      await touch.start([{ x: cx + 20, y: cy, id: 22 }]);
      await touch.move([{ x: cx + 50, y: cy, id: 22 }]);
      await touch.end();
      await page.mouse.up({ button: 'left' });

      // Hold a canvas touch and natively left-drag the mouse 10 px within the plaque, releasing over it.
      await touch.start([{ x: cx, y: cy, id: 21 }]);
      await page.mouse.move(mixedLabel.x - 5, mixedLabel.y);
      await page.mouse.down({ button: 'left' });
      await page.mouse.move(mixedLabel.x + 5, mixedLabel.y, { steps: 4 });
      await page.mouse.up({ button: 'left' });
      await sleep(100);
      const { mixedDragState, inputs } = await page.evaluate(read => ({
        mixedDragState: {
          drawerHidden: document.getElementById('poiDrawer').hidden,
          selectedCount: document.querySelectorAll('.plaque-pin.active, [aria-current="location"]').length,
          flying: window.__TWINBEACH_MAP__.getViewState().flying,
        },
        inputs: read(),
      }), readInputs);
      expect(mixedDragState, 'mixed mouse 10 px drag within plaque must not open drawer, select, or fly').toEqual({
        drawerHidden: true,
        selectedCount: 0,
        flying: false,
      });
      expect(inputs.map(e => [e.type, e.pointer, e.hit]), 'mixed gesture must reach the intended targets').toEqual([
        ['pointerdown', 'mouse', 'canvas'],
        ['pointerdown', 'touch', mixedLabel.id], ['pointerup', 'touch', mixedLabel.id],
        ['pointerdown', 'touch', 'canvas'], ['pointerup', 'touch', 'canvas'],
        ['pointerup', 'mouse', 'canvas'],
        ['pointerdown', 'touch', 'canvas'],
        ['pointerdown', 'mouse', mixedLabel.id], ['pointerup', 'mouse', mixedLabel.id],
      ]);
      const [down, up] = inputs.slice(-2);
      expect(up.x - down.x).toBeCloseTo(10, 3);
      expect(up.y).toBe(down.y);

      // Keyboard activation right after the suppressed mixed drag still works.
      await page.locator('.plaque-pin[data-poi-id="sunrise-beach"]').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#poiDrawer')).toBeVisible();
      await page.locator('#drawerClose').click();
      await expect(page.locator('#poiDrawer')).toBeHidden();
      await touch.end();
      await checkHeldRelease(page, held, surface + ' after Enter and Close');
      await instantResetToIsland(page, initial.target, 'Full Island reset before mixed mouse tap check');

      // A genuine <= 6 px mouse tap on a plaque while holding a canvas touch still opens the drawer.
      const mixedTapLabel = await waitVisibleLabel(page, 'sunrise-beach');
      const mixedTapRun = await findCanvasRun(page);
      await touch.start([{ x: (mixedTapRun.x0 + mixedTapRun.x1) / 2, y: mixedTapRun.y, id: 23 }]);
      await page.mouse.move(mixedTapLabel.x, mixedTapLabel.y);
      await page.mouse.down({ button: 'left' });
      await page.mouse.move(mixedTapLabel.x + 2, mixedTapLabel.y);
      await page.mouse.up({ button: 'left' });
      await expect(page.locator('#poiDrawer')).toBeVisible();
      await page.locator('#drawerClose').click();
      await expect(page.locator('#poiDrawer')).toBeHidden();
      await touch.end();
      await checkHeldRelease(page, held, surface + ' after 2 px tap and Close');
      await instantResetToIsland(page, initial.target, 'Full Island reset after mixed mouse tap');

      // Cancelled mixed mouse drag > 6 px must not suppress a subsequent click.
      const mixedCancelLabel = await waitVisibleLabel(page, 'sunrise-beach');
      const mixedCancelRun = await findCanvasRun(page);
      await touch.start([{ x: (mixedCancelRun.x0 + mixedCancelRun.x1) / 2, y: mixedCancelRun.y, id: 24 }]);
      const mixedCancelOpened = await page.evaluate(({ lx, ly }) => {
        const card = document.querySelector('.plaque-pin[data-poi-id="sunrise-beach"] .plaque-card');
        card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: lx - 5, clientY: ly }));
        card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: -1, buttons: 1, clientX: lx + 5, clientY: ly }));
        card.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 0, clientX: lx + 5, clientY: ly }));
        card.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerId: 1, pointerType: 'mouse' }));
        const opened = !document.getElementById('poiDrawer').hidden;
        document.getElementById('drawerClose').click();
        return opened;
      }, { lx: mixedCancelLabel.x, ly: mixedCancelLabel.y });
      await touch.end();
      expect(mixedCancelOpened, 'cancelled mixed mouse drag must not suppress subsequent plaque click').toBe(true);
      await instantResetToIsland(page, initial.target, 'Full Island reset before capture-loss checks');
      expect(errors, 'mixed mouse and touch must never throw').toEqual([]);

      // Capture loss mid-drag (lostpointercapture) and native rejected capture (setPointerCapture throws).
      const capLabel = await waitVisibleLabel(page, 'sunrise-beach');
      const captureCheck = await page.evaluate(({ lx, ly, dir }) => {
        const card = document.querySelector('.plaque-pin[data-poi-id="sunrise-beach"] .plaque-card');
        const canvas = document.querySelector('#sceneRoot canvas');
        const origCapture = canvas.setPointerCapture;
        const origRelease = canvas.releasePointerCapture;
        canvas.setPointerCapture = () => {};
        canvas.releasePointerCapture = () => {};
        try {
          const before = window.__TWINBEACH_MAP__.getViewState();
          card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 50, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: lx, clientY: ly }));
          card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 50, pointerType: 'touch', isPrimary: true, button: -1, buttons: 1, clientX: lx + dir * 20, clientY: ly }));
          // Simulate mid-drag capture loss on canvas.
          let forwardedMoves = 0;
          let forwardedUps = 0;
          const onCanvasMove = () => { forwardedMoves++; };
          const onCanvasUp = () => { forwardedUps++; };
          canvas.addEventListener('pointermove', onCanvasMove);
          canvas.addEventListener('pointerup', onCanvasUp);
          canvas.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 50 }));
          const mid = window.__TWINBEACH_MAP__.getViewState();
          for (const offset of [40, 80, 120, 160]) {
            card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 50, pointerType: 'touch', isPrimary: true, button: -1, buttons: 1, clientX: lx + dir * offset, clientY: ly }));
          }
          const afterLossMove = window.__TWINBEACH_MAP__.getViewState();
          card.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 50, pointerType: 'touch', isPrimary: true, button: 0, buttons: 0, clientX: lx + dir * 160, clientY: ly }));
          const afterUp = window.__TWINBEACH_MAP__.getViewState();
          card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 50, pointerType: 'touch', isPrimary: true, button: -1, buttons: 1, clientX: lx + dir * 220, clientY: ly }));
          const afterStaleMove = window.__TWINBEACH_MAP__.getViewState();
          canvas.removeEventListener('pointermove', onCanvasMove);
          canvas.removeEventListener('pointerup', onCanvasUp);
          return {
            forwardedMoves,
            forwardedUps,
            movedDuringLoss: Math.hypot(afterLossMove.target[0] - mid.target[0], afterLossMove.target[2] - mid.target[2]),
            movedAfterUp: Math.hypot(afterStaleMove.target[0] - afterUp.target[0], afterStaleMove.target[2] - afterUp.target[2]),
            drawerHidden: document.getElementById('poiDrawer').hidden,
            startX: before.target[0],
          };
        } finally {
          canvas.setPointerCapture = origCapture;
          canvas.releasePointerCapture = origRelease;
        }
      }, { lx: capLabel.x, ly: capLabel.y, dir: direction });
      expect(captureCheck.forwardedMoves, 'canvas should receive moves after capture loss').toBe(4);
      expect(captureCheck.forwardedUps, 'canvas should receive pointerup after capture loss').toBe(1);
      expect(captureCheck.movedDuringLoss, 'drag should keep panning after capture loss').toBeGreaterThan(0.5);
      expect(captureCheck.movedAfterUp, 'pointerup after capture loss should clean up OrbitControls').toBeLessThan(1e-4);
      expect(captureCheck.drawerHidden).toBe(true);

      // Rejected setPointerCapture with native mouse AND native touch 10 px drags within the plaque.
      await instantResetToIsland(page, initial.target, 'Full Island reset before rejected capture checks');
      const rejLabel = await waitVisibleLabel(page, 'sunrise-beach');
      await page.evaluate(() => {
        const cv = document.querySelector('#sceneRoot canvas');
        window.__origSetPointerCapture = cv.setPointerCapture;
        cv.setPointerCapture = () => { throw new DOMException('capture rejected', 'NotFoundError'); };
      });
      try {
        await page.mouse.move(rejLabel.x - 5, rejLabel.y);
        await page.mouse.down({ button: 'left' });
        await page.mouse.move(rejLabel.x + 5, rejLabel.y, { steps: 4 });
        await page.mouse.up({ button: 'left' });
        await sleep(100);
        const rejMouse = await page.evaluate(() => ({
          drawerHidden: document.getElementById('poiDrawer').hidden,
          selectedCount: document.querySelectorAll('.plaque-pin.active, [aria-current="location"]').length,
          flying: window.__TWINBEACH_MAP__.getViewState().flying,
        }));
        expect(rejMouse, 'rejected capture mouse 10 px drag must not open drawer, select, or fly').toEqual({
          drawerHidden: true,
          selectedCount: 0,
          flying: false,
        });

        await dragOne(touch, { x: rejLabel.x - 5, y: rejLabel.y }, { x: rejLabel.x + 5, y: rejLabel.y }, 4);
        const rejTouch = await page.evaluate(() => ({
          drawerHidden: document.getElementById('poiDrawer').hidden,
          selectedCount: document.querySelectorAll('.plaque-pin.active, [aria-current="location"]').length,
          flying: window.__TWINBEACH_MAP__.getViewState().flying,
        }));
        expect(rejTouch, 'rejected capture touch 10 px drag must not open drawer, select, or fly').toEqual({
          drawerHidden: true,
          selectedCount: 0,
          flying: false,
        });
      } finally {
        await page.evaluate(() => {
          document.querySelector('#sceneRoot canvas').setPointerCapture = window.__origSetPointerCapture;
          delete window.__origSetPointerCapture;
        });
      }

      // Cancel mid-drag (with capture loss so pointercancel lands on plaque) must not suppress the next tap.
      const cancelLabel = await waitVisibleLabel(page, 'sunrise-beach');
      const cancelResult = await page.evaluate(({ lx, ly, dir }) => {
        const card = document.querySelector('.plaque-pin[data-poi-id="sunrise-beach"] .plaque-card');
        const canvas = document.querySelector('#sceneRoot canvas');
        const origCapture = canvas.setPointerCapture;
        const origRelease = canvas.releasePointerCapture;
        canvas.setPointerCapture = () => {};
        canvas.releasePointerCapture = () => {};
        try {
          card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 60, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: lx, clientY: ly }));
          card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 60, pointerType: 'touch', isPrimary: true, button: -1, buttons: 1, clientX: lx + dir * 25, clientY: ly }));
          canvas.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 60 }));
          card.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, cancelable: true, pointerId: 60, pointerType: 'touch', isPrimary: true, button: 0, buttons: 0, clientX: lx + dir * 25, clientY: ly }));
          card.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerId: 60, pointerType: 'touch' }));
          const tapOpenedAfterCancel = !document.getElementById('poiDrawer').hidden;
          document.getElementById('drawerClose').click();
          return { tapOpenedAfterCancel };
        } finally {
          canvas.setPointerCapture = origCapture;
          canvas.releasePointerCapture = origRelease;
        }
      }, { lx: cancelLabel.x, ly: cancelLabel.y, dir: direction });
      expect(cancelResult.tapOpenedAfterCancel, 'pointercancel must not suppress subsequent plaque click').toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  for (const activation of ['Enter', '2 px tap']) {
    test(`${surface} mobile: canvas release over a moving place after ${activation} and Close`, async ({ browser }) => {
      // At 390 x 844 this point starts on canvas and lands inside Floating
      // Dining in the Sunrise view. Reduced motion makes the projection stable.
      const { page, errors } = await openMap(browser, surface, { reducedMotion: 'reduce' });
      try {
        const held = await watchHeldTouch(page);
        const touch = await touchClient(page);
        const label = await waitVisibleLabel(page, 'sunrise-beach');
        await touch.start([{ x: 280, y: 228, id: 21 }]);
        if (activation === 'Enter') {
          await page.locator('.plaque-pin[data-poi-id="sunrise-beach"]').focus();
          await page.keyboard.press('Enter');
        } else {
          // For the late crossing, move the real button back under the finger
          // at touchend, between the captured pointerup and the native click.
          await page.evaluate(() => {
            const pin = document.querySelector('.plaque-pin[data-poi-id="floating-dining"]');
            pin.style.translate = '0 -80px';
            window.addEventListener('touchend', () => { pin.style.translate = ''; }, { once: true });
          });
          await page.mouse.move(label.x, label.y);
          await page.mouse.down();
          await page.mouse.move(label.x + 2, label.y);
          await page.mouse.up();
        }
        await expect(page.locator('#poiDrawer')).toBeVisible();
        expect(await page.locator('#drawerTitle').textContent()).toBe('Sunrise Beach');
        await page.locator('#drawerClose').click();
        await expect(page.locator('#poiDrawer')).toBeHidden();
        await touch.end();
        const { up, click } = await checkHeldRelease(page, held, surface + ' crossing after ' + activation);
        expect(up.hit).toBe(activation === 'Enter' ? 'floating-dining' : 'canvas');
        expect(click.target).toBe('floating-dining');
        expect(errors).toEqual([]);
      } finally {
        await page.close();
      }
    });
  }

  test(`${surface} mobile: Full Island and Zoom to Twin Beach recover after panning offshore`, async ({ browser }) => {
    const { page, errors } = await openMap(browser, surface, { reducedMotion: 'reduce' });
    try {
      const initial = await viewState(page);
      await page.locator('#btnHero').tap();
      await expect.poll(async () => {
        const state = await viewState(page);
        return !state.flying && xzDistance(state.target, initial.target) > 1;
      }, { message: 'Zoom to Twin Beach should move to the hero view', timeout: 5000 }).toBe(true);
      const hero = await viewState(page);
      await page.locator('#btnIsland').tap();
      await waitForViewNear(page, initial.target, 'Full Island before panning');
      await installOffshoreTapProbe(page);

      const touch = await touchClient(page);
      for (let i = 0; i < 3; i++) {
        const run = await findCanvasRun(page);
        const width = run.x1 - run.x0;
        await dragOne(touch, { x: run.x0 + width * 0.8, y: run.y }, { x: run.x0 + width * 0.2, y: run.y });
      }
      const offshore = await viewState(page);
      expect(xzDistance(offshore.target, initial.target), 'target should be far offshore').toBeGreaterThan(80);

      await beginOffshoreTapProbe(page, 'btnHero');
      await sleep(150);
      let heroOk = false;
      let heroErr = null;
      try {
        await page.locator('#btnHero').tap();
        await waitForViewNear(page, hero.target, 'Zoom to Twin Beach should recover the hero view');
        heroOk = true;
      } catch (err) {
        heroErr = err?.name || 'Error';
        throw err;
      } finally {
        await emitOffshoreTapProbe(page, {
          surface,
          action: 'zoom_to_twin_beach',
          intended: 'btnHero',
          motion: 'reduce',
          ok: heroOk,
          errName: heroErr,
        });
      }

      await page.locator('#btnIsland').tap();
      await waitForViewNear(page, initial.target, 'Full Island should recover before panning again');
      for (let i = 0; i < 3; i++) {
        const run = await findCanvasRun(page);
        const width = run.x1 - run.x0;
        await dragOne(touch, { x: run.x0 + width * 0.8, y: run.y }, { x: run.x0 + width * 0.2, y: run.y });
      }
      expect(xzDistance((await viewState(page)).target, initial.target), 'target should be offshore again').toBeGreaterThan(80);
      await beginOffshoreTapProbe(page, 'btnIsland');
      await sleep(150);
      let islandOk = false;
      let islandErr = null;
      try {
        await page.locator('#btnIsland').tap();
        await waitForViewNear(page, initial.target, 'Full Island should recover the starting view');
        islandOk = true;
      } catch (err) {
        islandErr = err?.name || 'Error';
        throw err;
      } finally {
        await emitOffshoreTapProbe(page, {
          surface,
          action: 'full_island',
          intended: 'btnIsland',
          motion: 'reduce',
          ok: islandOk,
          errName: islandErr,
        });
      }

      // Exercise damped recovery for both Zoom to Twin Beach and Full Island
      // immediately after a fling: verify displayed position/target are preserved
      // on click and first animation frame, and settle with no residual drift.
      await page.evaluate(() => window.__TWINBEACH_MAP__.setReducedMotion(false));
      await flingOffshore(page, touch);
      const heroCheck = await page.evaluate(async () => {
        const before = window.__TWINBEACH_MAP__.getViewState();
        document.getElementById('btnHero').click();
        const afterClick = window.__TWINBEACH_MAP__.getViewState();
        await new Promise(r => requestAnimationFrame(r));
        const frame1 = window.__TWINBEACH_MAP__.getViewState();
        return { before, afterClick, frame1 };
      });
      expectSmoothFirstFrame(heroCheck.before, heroCheck.afterClick, heroCheck.frame1, hero.position, hero.target, 'Zoom to Twin Beach');
      await waitForViewNear(page, hero.target, 'Zoom to Twin Beach should recover with damping enabled', 0.1, 15000);
      await sleep(350);
      const settledHero = await viewState(page);
      expect(targetDelta(settledHero.target, hero.target).every(v => Math.abs(v) < 0.1), 'no residual drift after damped hero recovery').toBe(true);

      await flingOffshore(page, touch);
      const islandCheck = await page.evaluate(async () => {
        const before = window.__TWINBEACH_MAP__.getViewState();
        document.getElementById('btnIsland').click();
        const afterClick = window.__TWINBEACH_MAP__.getViewState();
        await new Promise(r => requestAnimationFrame(r));
        const frame1 = window.__TWINBEACH_MAP__.getViewState();
        return { before, afterClick, frame1 };
      });
      expectSmoothFirstFrame(islandCheck.before, islandCheck.afterClick, islandCheck.frame1, initial.position, initial.target, 'Full Island');
      await waitForViewNear(page, initial.target, 'Full Island should recover with damping enabled', 0.1, 15000);
      await sleep(350);
      const settledIsland = await viewState(page);
      expect(targetDelta(settledIsland.target, initial.target).every(v => Math.abs(v) < 0.1), 'no residual drift after damped Full Island recovery').toBe(true);

      const label = await waitVisibleLabel(page, 'sunrise-beach');
      await page.touchscreen.tap(label.x, label.y);
      await expect(page.locator('#poiDrawer')).toBeVisible();
      await expect(page.locator('#drawerTitle')).toHaveText(label.title);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test(`${surface} desktop: orbit, pan, wheel zoom and label clicks still work`, async ({ browser }) => {
    const { page, errors } = await openMap(browser, surface, {
      width: DESKTOP.width,
      height: DESKTOP.height,
      touch: false,
      reducedMotion: 'reduce',
    });
    try {
      const hints = await page.evaluate(() => {
        const desktop = document.querySelector('.hint');
        const mobile = document.getElementById('mobileHint');
        const dr = desktop.getBoundingClientRect();
        return {
          desktopVisible: getComputedStyle(desktop).display !== 'none' && dr.width > 0 && dr.height > 0,
          desktopText: desktop.textContent,
          mobileDisplay: getComputedStyle(mobile).display,
        };
      });
      expect(hints.desktopVisible).toBe(true);
      expect(hints.desktopText).toContain('Drag to orbit');
      expect(hints.desktopText).toContain('Scroll to zoom');
      expect(hints.mobileDisplay).toBe('none');

      const initial = await viewState(page);
      const run = await findCanvasRun(page);
      const start = { x: (run.x0 + run.x1) / 2 - 60, y: run.y };
      const rotateEnd = { x: start.x + 120, y: start.y + 40 };
      const panEnd = { x: start.x + 120, y: start.y + 60 };

      await mouseDrag(page, start, rotateEnd, 'left');
      await waitFrames(page, 2);
      const rotated = await viewState(page);
      expect(targetDelta(rotated.target, initial.target).every(v => Math.abs(v) < 1e-3), 'left drag should rotate, not pan').toBe(true);
      expect(Math.abs(rotated.distance - initial.distance), 'left drag should not zoom').toBeLessThan(1e-3);
      expect(Math.abs(rotated.azimuth - initial.azimuth), 'left drag should orbit').toBeGreaterThan(0.1);
      expect(Math.abs(rotated.polar - initial.polar), 'left drag should tilt').toBeGreaterThan(0.02);

      // Orbit-to-reset: return to Full Island and assert exact settled pose with zero target displacement.
      await page.locator('#btnIsland').click();
      await waitForViewNear(page, initial.target, 'Full Island reset after desktop orbit', 1e-3);
      await waitFrames(page, 2);
      expectExactPose(await viewState(page), initial, 'desktop orbit-to-reset');

      await mouseDrag(page, start, panEnd, 'right');
      await waitFrames(page, 2);
      const panned = await viewState(page);
      expect(xzDistance(panned.target, initial.target), 'right drag should pan').toBeGreaterThan(3);
      expect(Math.abs(panned.target[1] - initial.target[1]), 'diagonal right drag should not drift vertically').toBeLessThan(0.05);
      expectUnchangedOrientation(initial, panned, 1e-3);

      await page.mouse.move(start.x, start.y);
      await page.mouse.wheel(0, -300);
      await waitFrames(page, 3);
      const zoomed = await viewState(page);
      expect(zoomed.distance, 'wheel up should zoom in').toBeLessThan(panned.distance - 3);
      expect(targetDelta(zoomed.target, panned.target).every(v => Math.abs(v) < 1e-3), 'wheel should not pan').toBe(true);
      expect(Math.abs(zoomed.azimuth - panned.azimuth), 'wheel should not orbit').toBeLessThan(1e-3);
      expect(Math.abs(zoomed.polar - panned.polar), 'wheel should not tilt').toBeLessThan(1e-3);

      await page.locator('#btnIsland').click();
      await waitForViewNear(page, initial.target, 'Full Island reset before label click');
      const label = await waitVisibleLabel(page, 'sunrise-beach');
      await page.mouse.click(label.x, label.y);
      await expect(page.locator('#poiDrawer')).toBeVisible();
      await expect(page.locator('#drawerTitle')).toHaveText(label.title);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test(`${surface} desktop: modifier drag from a plaque pans like the canvas`, async ({ browser }) => {
    const { page, errors } = await openMap(browser, surface, {
      width: DESKTOP.width,
      height: DESKTOP.height,
      touch: false,
      reducedMotion: 'reduce',
    });
    try {
      const initial = await viewState(page);
      const run = await findCanvasRun(page);
      const canvasStart = { x: (run.x0 + run.x1) / 2 - 60, y: run.y };
      const canvasEnd = { x: canvasStart.x + 120, y: canvasStart.y };
      await modifierDrag(page, canvasStart, canvasEnd, 'Shift');
      const canvasPanned = await viewState(page);
      expect(xzDistance(canvasPanned.target, initial.target), 'Shift-drag on the canvas should pan').toBeGreaterThan(3);
      expectUnchangedOrientation(initial, canvasPanned, 1e-3);

      const modSteps = 4;
      for (const modifier of ['Shift', 'Control', 'Meta']) {
        await page.locator('#btnIsland').click();
        await waitForViewNear(page, initial.target, `Full Island reset before ${modifier} label drag`);
        const label = await waitVisibleLabel(page, 'sunrise-beach');
        const direction = label.x > DESKTOP.width / 2 ? -1 : 1;
        const before = await viewState(page);
        // Press with modifier, release modifier before crossing 6 px: must still pan.
        await page.keyboard.down(modifier);
        await page.mouse.move(label.x, label.y);
        await page.mouse.down({ button: 'left' });
        await page.keyboard.up(modifier);
        for (let i = 1; i <= modSteps; i++) {
          const t = i / modSteps;
          await page.mouse.move(label.x + direction * 70 * t, label.y + 50 * t);
          await sleep(STEP_DELAY_MS);
        }
        await page.mouse.up({ button: 'left' });
        await sleep(50);
        const after = await viewState(page);
        expect(xzDistance(after.target, before.target), `${modifier}-pressed drag released before 6 px should still pan`).toBeGreaterThan(3);
        expect(Math.abs(after.target[1] - before.target[1]), `${modifier}-drag from a plaque should not drift vertically`).toBeLessThan(0.05);
        expectUnchangedOrientation(before, after, 1e-3);
        expect(after.flying).toBe(false);
        await expect(page.locator('#poiDrawer')).toBeHidden();
      }

      // Plain press, then hold Shift before crossing 6 px: must still rotate (press-time state).
      await page.locator('#btnIsland').click();
      await waitForViewNear(page, initial.target, 'Full Island reset before late-Shift label drag');
      const lateLabel = await waitVisibleLabel(page, 'sunrise-beach');
      const lateDir = lateLabel.x > DESKTOP.width / 2 ? -1 : 1;
      const beforeLate = await viewState(page);
      await page.mouse.move(lateLabel.x, lateLabel.y);
      await page.mouse.down({ button: 'left' });
      await page.keyboard.down('Shift');
      try {
        for (let i = 1; i <= modSteps; i++) {
          const t = i / modSteps;
          await page.mouse.move(lateLabel.x + lateDir * 90 * t, lateLabel.y + 40 * t);
          await sleep(STEP_DELAY_MS);
        }
      } finally {
        await page.mouse.up({ button: 'left' });
        await page.keyboard.up('Shift');
      }
      await sleep(50);
      const afterLate = await viewState(page);
      expect(targetDelta(afterLate.target, beforeLate.target).every(v => Math.abs(v) < 1e-3), 'plain press with late Shift should rotate, not pan').toBe(true);
      expect(Math.abs(afterLate.azimuth - beforeLate.azimuth), 'plain press with late Shift should orbit').toBeGreaterThan(0.05);
      await expect(page.locator('#poiDrawer')).toBeHidden();

      // Alt press on plaque must rotate (held or released before 6 px), matching canvas.
      for (const releaseEarly of [false, true]) {
        await page.locator('#btnIsland').click();
        await waitForViewNear(page, initial.target, `Full Island reset before Alt label drag (${releaseEarly ? 'released' : 'held'})`);
        const altLabel = await waitVisibleLabel(page, 'sunrise-beach');
        const altDir = altLabel.x > DESKTOP.width / 2 ? -1 : 1;
        const beforeAlt = await viewState(page);
        await page.keyboard.down('Alt');
        try {
          await page.mouse.move(altLabel.x, altLabel.y);
          await page.mouse.down({ button: 'left' });
          if (releaseEarly) await page.keyboard.up('Alt');
          for (let i = 1; i <= modSteps; i++) {
            const t = i / modSteps;
            await page.mouse.move(altLabel.x + altDir * 90 * t, altLabel.y + 40 * t);
            await sleep(STEP_DELAY_MS);
          }
          await page.mouse.up({ button: 'left' });
        } finally {
          if (!releaseEarly) await page.keyboard.up('Alt');
        }
        await sleep(50);
        const afterAlt = await viewState(page);
        expect(targetDelta(afterAlt.target, beforeAlt.target).every(v => Math.abs(v) < 1e-3), `Alt-drag (${releaseEarly ? 'released early' : 'held'}) should rotate, not pan`).toBe(true);
        expect(Math.abs(afterAlt.azimuth - beforeAlt.azimuth), 'Alt-drag should orbit').toBeGreaterThan(0.05);
        await expect(page.locator('#poiDrawer')).toBeHidden();
      }
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });
}
