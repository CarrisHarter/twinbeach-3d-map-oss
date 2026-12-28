const { test, expect } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { openEmbeddedMap } = require('./embedded-map');

let cachedGroundPoints = null;
function getBeachGroundPoints() {
  if (cachedGroundPoints) return cachedGroundPoints;
  const script = `
    import fs from 'node:fs';
    import * as THREE from 'three';
    import { buildGhibliWorld } from './src/world.js';
    import { buildPois } from './src/pois.js';
    const dem = JSON.parse(fs.readFileSync('src/pulau-sibu-dem.json', 'utf8'));
    const scene = new THREE.Scene();
    const world = buildGhibliWorld(scene, dem);
    const pois = buildPois(world, dem);
    const out = {};
    for (const id of ['sunrise-beach', 'sunset-beach']) {
      const poi = pois.find(p => p.id === id);
      const groundY = world.getYAtXZ(poi.pos.x, poi.pos.z);
      if (Math.abs(poi.pos.y - groundY) > 1e-6) {
        throw new Error(id + ' pos.y (' + poi.pos.y + ') differs from groundY (' + groundY + ')');
      }
      out[id] = [poi.pos.x, groundY, poi.pos.z];
    }
    console.log('__PTS__' + JSON.stringify(out));
  `;
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const line = stdout.split(/\r?\n/).find(l => l.startsWith('__PTS__'));
  if (!line) throw new Error(`Failed to compute ground points: ${stdout}`);
  cachedGroundPoints = JSON.parse(line.slice('__PTS__'.length));
  return cachedGroundPoints;
}

function projectToScreen(view, worldPt, width, height) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
  const f = norm(sub(view.target, view.position));
  const r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const d = sub(worldPt, view.position);
  const zCam = dot(d, f);
  const tanHalf = Math.tan(((width / Math.max(1, height) < 0.85 ? 64 : 40) * Math.PI) / 360);
  const aspect = width / Math.max(1, height);
  const ndcX = dot(d, r) / (zCam * tanHalf * aspect);
  const ndcY = dot(d, u) / (zCam * tanHalf);
  return { x: (1 + ndcX) * width / 2, y: (1 - ndcY) * height / 2 };
}

async function openMap(browser, { surface, width, height, embed = false, reducedMotion = 'reduce' }) {
  const touch = width < 1000;
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: 1,
    reducedMotion,
  });
  const errors = [];
  const blockedExternal = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'file:') return route.continue();
    if (url.origin !== 'http://localhost') {
      blockedExternal.push(url.href);
      return route.abort();
    }
    return route.fulfill({ path: path.resolve('deploy', path.basename(url.pathname)) });
  });
  const base = surface === 'offline'
    ? pathToFileURL(path.resolve('index.html')).href
    : 'http://localhost/index.html';
  const target = embed ? `${base}?embed=1` : base;
  const useIframe = embed && surface === 'hosted';
  const map = useIframe ? await openEmbeddedMap(page, target) : page;
  if (!useIframe) await page.goto(target);
  await expect(map.locator('#loadingVeil.done')).toBeAttached();
  await expect(map.locator('#sceneRoot canvas')).toBeVisible();
  if (embed) await expect(map.locator('body')).toHaveClass(/embed-mode/);
  return { page, map, errors, blockedExternal, touch, useIframe };
}

function createDiagnostics(surface, viewport, stream = false) {
  const startMs = Date.now();
  return {
    surface,
    viewport,
    startMs,
    lastAction: 'openMap',
    steps: [],
    presses: [],
    note(action, state) {
      this.lastAction = action;
      const step = { action, elapsedMs: Date.now() - startMs, ...state };
      this.steps.push(step);
      // The job can end before Playwright attaches files or a catch block runs.
      if (stream) console.log(`[beach-switch] ${JSON.stringify({ label: viewport, ...step })}`);
    },
  };
}

// Forward trusted input immediately. A failed panel assertion, a closed page
// or a cancelled upload must not hide the element that received a press.
function streamSwitchInput(page) {
  page.on('console', message => {
    if (message.type() === 'debug' && message.text().startsWith('[beach-input] ')) {
      console.log(message.text());
    }
  });
}

async function installPressProbe(map, label = null) {
  await map.evaluate(label => {
    if (window.__BEACH_PRESS_PROBE__) return;
    const state = { targetId: null, events: [] };
    window.__BEACH_PRESS_PROBE__ = state;
    const record = e => {
      const targetEl = e.target && e.target.nodeType === 1 ? e.target : null;
      const pin = targetEl?.closest?.('.plaque-pin') || null;
      const hit = Number.isFinite(e.clientX) && Number.isFinite(e.clientY)
        ? document.elementFromPoint(e.clientX, e.clientY)
        : null;
      const targetPin = state.targetId
        ? document.querySelector(`.plaque-pin[data-poi-id="${state.targetId}"]`)
        : null;
      const ar = targetPin?.querySelector('.plaque-anchor')?.getBoundingClientRect() || null;
      const ax = ar ? ar.left + ar.width / 2 : null;
      const ay = ar ? ar.top + ar.height / 2 : null;
      const vs = window.__TWINBEACH_MAP__?.getViewState?.() || null;
      state.events.push({
        type: e.type,
        t: Number(performance.now().toFixed(2)),
        x: Number.isFinite(e.clientX) ? Number(e.clientX.toFixed(2)) : null,
        y: Number.isFinite(e.clientY) ? Number(e.clientY.toFixed(2)) : null,
        isTrusted: e.isTrusted,
        pointerType: e.pointerType || null,
        pointerId: e.pointerId ?? null,
        defaultPrevented: e.defaultPrevented,
        recipientPin: pin?.dataset?.poiId || null,
        recipientTag: targetEl ? (targetEl.id || (typeof targetEl.className === 'string' && targetEl.className) || targetEl.tagName) : null,
        elementFromPointPin: hit?.closest?.('.plaque-pin')?.dataset?.poiId || null,
        anchorAtEvent: ar ? { ax: Number(ax.toFixed(2)), ay: Number(ay.toFixed(2)) } : null,
        driftFromAnchorPx: (ar && Number.isFinite(e.clientX) && Number.isFinite(e.clientY))
          ? Number(Math.hypot(e.clientX - ax, e.clientY - ay).toFixed(2))
          : null,
        flying: vs?.flying ?? null,
        camTarget: vs?.target?.map(v => Number(v.toFixed(2))) || null,
      });
      if (label && state.targetId) {
        console.debug('[beach-input] ' + JSON.stringify({ label, target: state.targetId, event: state.events.at(-1) }));
      }
    };
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) {
      document.addEventListener(type, record, true);
    }
  }, label);
}

async function installEscapeProbe(map) {
  await map.evaluate(() => {
    if (window.__BEACH_ESCAPE_PROBE__) return;
    const events = [];
    window.__BEACH_ESCAPE_PROBE__ = events;
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      const drawer = document.getElementById('poiDrawer');
      events.push({
        t: Number(performance.now().toFixed(1)),
        isTrusted: e.isTrusted,
        flying: window.__TWINBEACH_MAP__?.getViewState?.().flying ?? null,
        targetTag: e.target?.tagName || null,
        targetId: e.target?.id || null,
        targetCls: typeof e.target?.className === 'string' ? e.target.className : null,
        defaultPrevented: e.defaultPrevented,
        drawerHiddenBefore: drawer?.hidden ?? null,
        frameHasFocus: document.hasFocus(),
      });
    }, true);
  });
}

async function captureFailureDiag(page, map, useIframe, diag, errors, blockedExternal, err, testInfo) {
  const safe = async (fn, fallback) => {
    try { return await fn(); } catch (e) { return { ...fallback, probeError: e.message }; }
  };
  const pageFocus = await safe(
    () => page.evaluate(() => ({
      hasFocus: document.hasFocus(),
      activeTag: document.activeElement?.tagName || null,
      activeId: document.activeElement?.id || null,
    })),
    { hasFocus: null, activeTag: null, activeId: null }
  );
  const frameState = await safe(
    () => map.evaluate(() => {
      const drawer = document.getElementById('poiDrawer');
      const title = document.getElementById('drawerTitle');
      return {
        hasFocus: document.hasFocus(),
        activeTag: document.activeElement?.tagName || null,
        activeId: document.activeElement?.id || null,
        drawerHidden: drawer?.hidden ?? null,
        drawerOpen: drawer?.classList.contains('open') ?? null,
        drawerTitle: title?.textContent?.trim() || '',
        escapeEvents: (window.__BEACH_ESCAPE_PROBE__ || []).slice(-10),
        livePressEvents: (window.__BEACH_PRESS_PROBE__?.events || []).slice(-12),
        cam: window.__TWINBEACH_MAP__?.getViewState?.() || null,
      };
    }),
    { hasFocus: null, drawerHidden: null, escapeEvents: [], livePressEvents: [] }
  );
  const payload = {
    surface: diag.surface,
    viewport: diag.viewport,
    useIframe,
    elapsedMs: Date.now() - diag.startMs,
    lastAction: diag.lastAction,
    steps: diag.steps.slice(-20),
    presses: diag.presses.slice(-6),
    pageFocus,
    frameState,
    pageErrors: errors.slice(),
    blockedExternal: blockedExternal.slice(),
    error: String(err?.message || err).slice(0, 600),
  };
  // Print immediately so diagnostics survive job cancellation even if artifact upload is skipped.
  console.log(`[beach-diag] ${JSON.stringify(payload)}`);
  if (testInfo) {
    try {
      await testInfo.attach('beach-diag.json', {
        body: Buffer.from(JSON.stringify(payload, null, 2)),
        contentType: 'application/json',
      });
    } catch { /* ignore attach error if test already tearing down */ }
  }
}

async function waitFrames(map, count = 4) {
  await map.evaluate(async n => {
    for (let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r));
  }, count);
}

// Run the existing DOM click, frame waits and geometry read in one trip. No
// element handle is needed for document-wide reads once the map is ready.
async function measureBeaches(map, frames = 0, button = null) {
  return map.evaluate(async ({ frames, button }) => {
    if (button) {
      const matches = document.querySelectorAll(button);
      if (matches.length !== 1) throw new Error(`Expected one ${button}, found ${matches.length}`);
      matches[0].click();
    }
    for (let i = 0; i < frames; i++) await new Promise(requestAnimationFrame);
    const overlaps = (a, b) => !(a.x1 <= b.x0 + 0.5 || a.x0 >= b.x1 - 0.5 || a.y1 <= b.y0 + 0.5 || a.y0 >= b.y1 - 0.5);
    const box = r => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
    const isShown = el => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05 && r.width > 0 && r.height > 0;
    };
    const read = id => {
      const pin = document.querySelector(`.plaque-pin[data-poi-id="${id}"]`);
      const anchor = pin.querySelector('.plaque-anchor');
      const card = pin.querySelector('.plaque-card');
      const leader = pin.querySelector('.plaque-leader');
      const eyebrow = pin.querySelector('.plaque-eyebrow');
      const ar = anchor.getBoundingClientRect();
      const cr = card.getBoundingClientRect();
      const ax = ar.left + ar.width / 2;
      const ay = ar.top + ar.height / 2;
      const cx = cr.left + cr.width / 2;
      const cy = cr.top + cr.height / 2;
      const dotHit = document.elementFromPoint(ax, ay);
      const cardHit = document.elementFromPoint(cx, cy);
      return {
        id,
        ax, ay, aw: ar.width, ah: ar.height,
        card: box(cr),
        dotHitId: dotHit?.closest('.plaque-pin')?.dataset.poiId || dotHit?.tagName || 'none',
        cardHitId: cardHit?.closest('.plaque-pin')?.dataset.poiId || cardHit?.tagName || 'none',
        hasLeader: pin.classList.contains('has-leader') && Boolean(leader && getComputedStyle(leader).display !== 'none'),
        captionPx: parseFloat(getComputedStyle(eyebrow).fontSize),
        visible: isShown(pin) && isShown(card) && pin.getAttribute('aria-hidden') !== 'true' && pin.tabIndex === 0,
      };
    };
    const sr = read('sunrise-beach');
    const ss = read('sunset-beach');
    const centerDist = Math.hypot(sr.ax - ss.ax, sr.ay - ss.ay);
    const edgeGap = centerDist - (sr.aw + ss.aw) / 2;
    const obstacles = ['.crest', '.controls', '.tod-dock', '.hint', '#mobileHint', '#btnInfo']
      .map(sel => {
        const el = document.querySelector(sel);
        return isShown(el) ? { sel, rect: box(el.getBoundingClientRect()) } : null;
      })
      .filter(Boolean);
    const issues = [];
    for (const b of [sr, ss]) {
      if (!b.visible) issues.push(`${b.id} not visible/selectable`);
      if (b.dotHitId !== b.id) issues.push(`${b.id} dot hit ${b.dotHitId}`);
      if (b.cardHitId !== b.id) issues.push(`${b.id} card hit ${b.cardHitId}`);
      if (b.card.x0 < 0 || b.card.y0 < 0 || b.card.x1 > innerWidth || b.card.y1 > innerHeight) {
        issues.push(`${b.id} card outside viewport`);
      }
      for (const o of obstacles) {
        if (overlaps(b.card, o.rect)) issues.push(`${b.id} card overlaps ${o.sel}`);
      }
    }
    if (overlaps(sr.card, ss.card)) issues.push('beach cards overlap');
    const dotBox = b => ({ x0: b.ax - b.aw / 2, y0: b.ay - b.ah / 2, x1: b.ax + b.aw / 2, y1: b.ay + b.ah / 2 });
    if (overlaps(sr.card, dotBox(ss))) issues.push('sunrise card overlaps sunset dot');
    if (overlaps(ss.card, dotBox(sr))) issues.push('sunset card overlaps sunrise dot');
    const ctrl = document.querySelector('.controls').getBoundingClientRect();
    const tod = document.querySelector('.tod-dock').getBoundingClientRect();
    const vs = window.__TWINBEACH_MAP__.getViewState();
    return {
      sr, ss, centerDist, edgeGap, issues,
      ctrlBottom: ctrl.bottom,
      todTop: tod.top,
      camDist: vs.distance,
      camPosition: vs.position,
      camTarget: vs.target,
      vw: innerWidth,
      vh: innerHeight,
    };
  }, { frames, button });
}

test.describe('Twin Beach marker separation & hero camera framing', () => {
  const matrix = [
    { name: 'desktop 1280x800', w: 1280, h: 800, embed: false, expectLeaderOnFull: false, captionMin: 7 },
    { name: 'phone 360x536', w: 360, h: 536, embed: false, expectLeaderOnFull: true, captionMin: 10 },
    { name: 'phone 390x844', w: 390, h: 844, embed: false, expectLeaderOnFull: true, captionMin: 10 },
    { name: 'short 640x256', w: 640, h: 256, embed: false, expectLeaderOnFull: true, captionMin: 10 },
    { name: 'embed 320x320', w: 320, h: 320, embed: true, expectLeaderOnFull: true, captionMin: 10 },
  ];

  for (const surface of ['offline', 'hosted']) {
    for (const v of matrix) {
      test(`${surface} ${v.name}: separated truthful beach dots, independent selection, hero framing, labels toggle, recovery & tour`, async ({ browser }, testInfo) => {
        const diag = createDiagnostics(surface, v.name);
        const { page, map, errors, blockedExternal, touch, useIframe } = await openMap(browser, {
          surface, width: v.w, height: v.h, embed: v.embed,
        });
        try {
          await installEscapeProbe(map);
          diag.note('waitFrames:initial');
          const full = await measureBeaches(map, 4);
          diag.note('measure:full');
          expect(full.issues, `${surface} ${v.name} FULL issues`).toEqual([]);
          expect(full.centerDist, `${surface} ${v.name} FULL dot centerDist`).toBeGreaterThanOrEqual(21.5);
          expect(full.edgeGap, `${surface} ${v.name} FULL dot edgeGap`).toBeGreaterThanOrEqual(10.5);
          expect(full.sr.captionPx, `${surface} ${v.name} caption`).toBeGreaterThanOrEqual(v.captionMin);
          expect(full.sr.hasLeader, `${surface} ${v.name} FULL leader`).toBe(v.expectLeaderOnFull);
          expect(full.ss.hasLeader, `${surface} ${v.name} FULL leader`).toBe(v.expectLeaderOnFull);

          // Independently tap/click each orange dot center from Full Island (verifies real separated hit targets & switching)
          for (const [id, title] of [['sunrise-beach', 'Sunrise Beach'], ['sunset-beach', 'Sunset Beach']]) {
            diag.note(`resetIsland:${id}`);
            const cur = await measureBeaches(map, 4, '#btnIsland');
            const dot = id === 'sunrise-beach' ? cur.sr : cur.ss;
            diag.note(`select:${id}:${touch ? 'touch' : 'mouse'}:${dot.ax.toFixed(1)},${dot.ay.toFixed(1)}`);
            if (touch) await page.touchscreen.tap(dot.ax, dot.ay);
            else await page.mouse.click(dot.ax, dot.ay);
            await Promise.all([
              expect(map.locator('#poiDrawer')).toBeVisible(),
              expect(map.locator('#drawerTitle')).toHaveText(title),
            ]);
            diag.note(`escape:${id}`);
            await page.keyboard.press('Escape');
            await expect(map.locator('#poiDrawer')).toBeHidden();
          }
          diag.note('resetIsland:beforeHero');
          await map.locator('#btnIsland').evaluate(b => b.click());
          await waitFrames(map, 4);

          // Zoom to Twin Beach: check camera distance + both shores inside unobstructed vertical band
          diag.note('btnHero');
          const hero = await measureBeaches(map, 5, '#btnHero');
          expect(hero.camDist, `${surface} ${v.name} HERO zoomed in`).toBeLessThan(55);
          expect(hero.camDist, `${surface} ${v.name} HERO zoomed out from full`).toBeLessThan(full.camDist - 50);
          expect(hero.sr.ax, `${surface} ${v.name} HERO sr x`).toBeGreaterThan(24);
          expect(hero.sr.ax, `${surface} ${v.name} HERO sr x`).toBeLessThan(v.w - 24);
          expect(hero.ss.ax, `${surface} ${v.name} HERO ss x`).toBeGreaterThan(24);
          expect(hero.ss.ax, `${surface} ${v.name} HERO ss x`).toBeLessThan(v.w - 24);
          expect(hero.sr.ay, `${surface} ${v.name} HERO sr y`).toBeGreaterThan(hero.ctrlBottom);
          expect(hero.ss.ay, `${surface} ${v.name} HERO ss y`).toBeLessThan(hero.todTop);
          expect(hero.sr.hasLeader, `${surface} ${v.name} HERO leader off`).toBe(false);
          expect(hero.ss.hasLeader, `${surface} ${v.name} HERO leader off`).toBe(false);
          expect(hero.issues, `${surface} ${v.name} HERO issues`).toEqual([]);
          expect(hero.centerDist, `${surface} ${v.name} HERO dot separation`).toBeGreaterThan(45);

          // Verify both displayed dots project squarely onto unchanged ground sand coordinates (zero artificial lift/offset)
          diag.note('checkProjection');
          const points = getBeachGroundPoints();
          const view = { position: hero.camPosition, target: hero.camTarget };
          for (const [id, b] of [['sunrise-beach', hero.sr], ['sunset-beach', hero.ss]]) {
            const proj = projectToScreen(view, points[id], v.w, v.h);
            const drift = Math.hypot(b.ax - proj.x, b.ay - proj.y);
            expect(drift, `${surface} ${v.name} HERO ${id} dot drift vs ground projection`).toBeLessThanOrEqual(1.5);
          }

          // Labels off/on toggle preserves camera, leaves zero orphan leader lines, and restores markers
          diag.note('labelsOff');
          await map.locator('#btnLabels').evaluate(b => b.click());
          await expect(map.locator('#pinLayer')).toBeHidden();
          const visibleLeaders = await map.evaluate(() =>
            [...document.querySelectorAll('.plaque-leader, .plaque-pin')].filter(el => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
            }).length
          );
          expect(visibleLeaders, `${surface} ${v.name} zero orphan pins/leaders when labels off`).toBe(0);
          diag.note('labelsOn');
          await map.locator('#btnLabels').evaluate(b => b.click());
          await expect(map.locator('#pinLayer')).toBeVisible();
          const heroBack = await measureBeaches(map, 3);
          expect(Math.abs(heroBack.camDist - hero.camDist)).toBeLessThan(0.1);

          // Turtle Hatchery stays visible & selectable on Zoom to Twin Beach for desktop and phone
          if (v.name === 'desktop 1280x800' || v.name === 'phone 390x844') {
            diag.note('select:turtle-hatchery');
            const th = map.locator('.plaque-pin[data-poi-id="turtle-hatchery"]');
            await Promise.all([
              expect(th).toHaveAttribute('tabindex', '0'),
              expect(th).not.toHaveAttribute('aria-hidden', 'true'),
            ]);
            await th.locator('.plaque-card').click();
            await expect(map.locator('#drawerTitle')).toHaveText('Turtle Hatchery');
            diag.note('escape:turtle-hatchery');
            await page.keyboard.press('Escape');
            await expect(map.locator('#poiDrawer')).toBeHidden();
          }

          // Guided tour works from zoomed state
          diag.note('tour:open');
          await map.locator('#btnTour').evaluate(b => b.click());
          await expect(map.locator('#poiDrawer')).toBeVisible();
          diag.note('escape:tour');
          await page.keyboard.press('Escape');
          await expect(map.locator('#poiDrawer')).toBeHidden();

          // Full Island recovery returns camera cleanly and keeps dots separated
          diag.note('recover:fullIsland');
          const recovered = await measureBeaches(map, 5, '#btnIsland');
          expect(Math.abs(recovered.camDist - full.camDist)).toBeLessThan(1.0);
          expect(recovered.centerDist).toBeGreaterThanOrEqual(21.5);
          expect(recovered.issues, `${surface} ${v.name} recovered FULL issues`).toEqual([]);

          expect(blockedExternal, `${surface} ${v.name} zero outbound requests`).toEqual([]);
          expect(errors, `${surface} ${v.name} zero pageerrors`).toEqual([]);
          diag.note('done');
        } catch (err) {
          await captureFailureDiag(page, map, useIframe, diag, errors, blockedExternal, err, testInfo);
          throw err;
        } finally {
          await page.close();
        }
      });
    }

    test(`${surface}: drag starting on separated beach marker forwards to map without opening drawer, and viewport rotation stays stable`, async ({ browser }) => {
      const { page, map, errors } = await openMap(browser, {
        surface, width: 360, height: 536, embed: false,
      });
      try {
        const before = await measureBeaches(map, 4);
        const start = { x: before.sr.ax, y: before.sr.ay };
        const beforeCam = await map.evaluate(() => window.__TWINBEACH_MAP__.getViewState());

        // Single-finger drag starting right on Sunrise Beach dot
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: start.x, y: start.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
        });
        for (let i = 1; i <= 8; i++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x: start.x + i * 10, y: start.y + i * 4, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
          });
          await new Promise(r => setTimeout(r, 15));
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await waitFrames(map, 4);

        await expect(map.locator('#poiDrawer')).toBeHidden();
        const afterCam = await map.evaluate(() => window.__TWINBEACH_MAP__.getViewState());
        const moved = Math.hypot(
          afterCam.target[0] - beforeCam.target[0],
          afterCam.target[2] - beforeCam.target[2]
        );
        expect(moved, `${surface} drag on beach dot pans map`).toBeGreaterThan(0.5);

        // Clear-space two-finger pinch zooms camera without opening drawer
        const pinchStart = await map.evaluate(() => window.__TWINBEACH_MAP__.getViewState());
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [
            { x: 110, y: 360, id: 10, radiusX: 4, radiusY: 4, force: 1 },
            { x: 250, y: 360, id: 11, radiusX: 4, radiusY: 4, force: 1 },
          ],
        });
        for (let i = 1; i <= 6; i++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [
              { x: 110 + i * 8, y: 360, id: 10, radiusX: 4, radiusY: 4, force: 1 },
              { x: 250 - i * 8, y: 360, id: 11, radiusX: 4, radiusY: 4, force: 1 },
            ],
          });
          await new Promise(r => setTimeout(r, 15));
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await waitFrames(map, 4);
        await expect(map.locator('#poiDrawer')).toBeHidden();
        const pinchEnd = await map.evaluate(() => window.__TWINBEACH_MAP__.getViewState());
        expect(Math.abs(pinchEnd.distance - pinchStart.distance), `${surface} clear-space pinch zooms`).toBeGreaterThan(5);

        // Rotate viewport portrait -> landscape -> portrait and verify separation remains valid with zero errors
        for (const [rw, rh] of [[536, 360], [844, 390], [390, 844], [360, 536]]) {
          await page.setViewportSize({ width: rw, height: rh });
          const rot = await measureBeaches(map, 4, '#btnIsland');
          expect(rot.centerDist, `${surface} rotate ${rw}x${rh}`).toBeGreaterThanOrEqual(21.5);
          expect(rot.edgeGap, `${surface} rotate ${rw}x${rh}`).toBeGreaterThanOrEqual(10.5);
          expect(Number.isFinite(rot.sr.ax) && Number.isFinite(rot.ss.ax)).toBe(true);
        }

        expect(errors).toEqual([]);
      } finally {
        await page.close();
      }
    });

    // Keep one new page and the original deadline per journey. Each result
    // names the exact combination even when the rest of the job is cancelled.
    const titleOf = id => id === 'sunrise-beach' ? 'Sunrise Beach' : 'Sunset Beach';
    const combos = [
      { input: 'touch', first: 'sunrise-beach', second: 'sunset-beach', settle: false, rm: 'no-preference' },
      { input: 'touch', first: 'sunset-beach', second: 'sunrise-beach', settle: false, rm: 'no-preference' },
      { input: 'touch', first: 'sunrise-beach', second: 'sunset-beach', settle: true, rm: 'no-preference' },
      { input: 'touch', first: 'sunset-beach', second: 'sunrise-beach', settle: true, rm: 'no-preference' },
      { input: 'mouse', first: 'sunrise-beach', second: 'sunset-beach', settle: false, rm: 'no-preference' },
      { input: 'mouse', first: 'sunset-beach', second: 'sunrise-beach', settle: false, rm: 'no-preference' },
      { input: 'touch', first: 'sunrise-beach', second: 'sunset-beach', settle: true, rm: 'reduce' },
      { input: 'mouse', first: 'sunset-beach', second: 'sunrise-beach', settle: true, rm: 'reduce' },
    ];
    for (const c of combos) {
      const label = `${surface} ${c.input} ${c.first}->${c.second} ${c.settle ? 'settled' : 'immediate'} rm=${c.rm}`;
      test(`320x320 embed direct beach switch: ${label}`, async ({ browser }, testInfo) => {
        test.setTimeout(180_000);
        const diag = createDiagnostics(surface, label, true);
        diag.note('openMap');
        const { page, map, errors, blockedExternal, useIframe } = await openMap(browser, {
          surface, width: 320, height: 320, embed: true, reducedMotion: c.rm,
        });
        try {
          streamSwitchInput(page);
          await Promise.all([installEscapeProbe(map), installPressProbe(map, label)]);
          diag.note('waitFrames:initial');
          const offset = surface === 'hosted'
            ? await page.locator('iframe').boundingBox().then(b => ({ x: b.x, y: b.y }))
            : { x: 0, y: 0 };
          const aimAndPress = async (stepName, targetId) => {
            diag.note(`select:${stepName}:${targetId}`);
            // Read visible anchor centre and hit check afresh together immediately
            // before the single trusted input, with no intervening async steps.
            const fresh = await map.evaluate(id => {
              const probe = window.__BEACH_PRESS_PROBE__;
              if (probe) {
                probe.targetId = id;
                probe.events.length = 0;
              }
              const pin = document.querySelector(`.plaque-pin[data-poi-id="${id}"]`);
              const anchor = pin?.querySelector('.plaque-anchor');
              const card = pin?.querySelector('.plaque-card');
              const cs = pin ? getComputedStyle(pin) : null;
              const ccs = card ? getComputedStyle(card) : null;
              const ar = anchor ? anchor.getBoundingClientRect() : null;
              const cr = card ? card.getBoundingClientRect() : null;
              const ax = ar ? ar.left + ar.width / 2 : NaN;
              const ay = ar ? ar.top + ar.height / 2 : NaN;
              const hit = Number.isFinite(ax) && Number.isFinite(ay)
                ? document.elementFromPoint(ax, ay)
                : null;
              const vs = window.__TWINBEACH_MAP__?.getViewState?.() || null;
              return {
                t: Number(performance.now().toFixed(2)),
                ax,
                ay,
                visible: Boolean(
                  pin && cs && ccs && cr && ar &&
                  cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05 &&
                  ccs.display !== 'none' && cr.width > 0 && cr.height > 0 &&
                  ar.width > 0 && ar.height > 0 &&
                  pin.getAttribute('aria-hidden') !== 'true' && pin.tabIndex === 0
                ),
                dotHitId: hit?.closest?.('.plaque-pin')?.dataset?.poiId || hit?.tagName || 'none',
                flying: vs?.flying ?? null,
                camTarget: vs?.target?.map(v => Number(v.toFixed(2))) || null,
              };
            }, targetId);
            const tx = offset.x + fresh.ax;
            const ty = offset.y + fresh.ay;
            const pressRec = {
              label,
              step: stepName,
              targetId,
              input: c.input,
              offset,
              intended: { ax: Number(fresh.ax.toFixed(2)), ay: Number(fresh.ay.toFixed(2)), tx: Number(tx.toFixed(2)), ty: Number(ty.toFixed(2)) },
              preHitId: fresh.dotHitId,
              preVisible: fresh.visible,
              preFlying: fresh.flying,
              preTime: fresh.t,
              preCamTarget: fresh.camTarget,
              events: [],
              down: null,
              up: null,
              click: null,
              drawerHidden: null,
              drawerTitle: null,
            };
            diag.presses.push(pressRec);
            expect(fresh.visible, `${label} ${stepName} fresh target visible`).toBe(true);
            expect(fresh.dotHitId, `${label} ${stepName} fresh dot elementFromPoint`).toBe(targetId);
            if (c.input === 'touch') await page.touchscreen.tap(tx, ty);
            else await page.mouse.click(tx, ty);
            const readOutcome = async () => {
              const out = await map.evaluate(() => {
                const drawer = document.getElementById('poiDrawer');
                const title = document.getElementById('drawerTitle');
                return {
                  events: (window.__BEACH_PRESS_PROBE__?.events || []).slice(-12),
                  drawerHidden: drawer?.hidden ?? null,
                  drawerTitle: title?.textContent?.trim() || '',
                };
              });
              pressRec.events = out.events;
              pressRec.drawerHidden = out.drawerHidden;
              pressRec.drawerTitle = out.drawerTitle;
              pressRec.down = out.events.find(e => e.type === 'pointerdown') || null;
              pressRec.up = out.events.find(e => e.type === 'pointerup') || null;
              pressRec.click = out.events.find(e => e.type === 'click') || null;
            };
            try {
              await Promise.all([
                expect(map.locator('#poiDrawer')).toBeVisible(),
                expect(map.locator('#drawerTitle'), `${label} drawer switched to ${stepName} beach`).toHaveText(titleOf(targetId)),
              ]);
            } finally {
              try { await readOutcome(); } catch { /* preserve diagnostic if page closed */ }
              console.log(`[beach-press] ${JSON.stringify({
                label,
                step: stepName,
                targetId,
                input: c.input,
                offset, preVisible: fresh.visible, preHitId: fresh.dotHitId,
                intended: pressRec.intended,
                preFlying: pressRec.preFlying,
                preTime: pressRec.preTime,
                down: pressRec.down ? { x: pressRec.down.x, y: pressRec.down.y, pin: pressRec.down.recipientPin, driftPx: pressRec.down.driftFromAnchorPx, t: pressRec.down.t, flying: pressRec.down.flying, isTrusted: pressRec.down.isTrusted } : null,
                up: pressRec.up ? { pin: pressRec.up.recipientPin, driftPx: pressRec.up.driftFromAnchorPx, t: pressRec.up.t, isTrusted: pressRec.up.isTrusted } : null,
                click: pressRec.click ? { pin: pressRec.click.recipientPin, driftPx: pressRec.click.driftFromAnchorPx, t: pressRec.click.t, isTrusted: pressRec.click.isTrusted } : null,
                drawerHidden: pressRec.drawerHidden,
                drawerTitle: pressRec.drawerTitle,
              })}`);
            }
            // Fail a wrong hit even if the final drawer happens to be correct.
            expect(pressRec.down?.isTrusted, `${label} ${stepName} trusted pointerdown`).toBe(true);
            expect(pressRec.down?.recipientPin, `${label} ${stepName} pointerdown recipient`).toBe(targetId);
            expect(pressRec.up?.isTrusted, `${label} ${stepName} trusted pointerup`).toBe(true);
            expect(pressRec.up?.recipientPin, `${label} ${stepName} pointerup recipient`).toBe(targetId);
            expect(pressRec.click?.isTrusted, `${label} ${stepName} trusted click`).toBe(true);
            expect(pressRec.click?.recipientPin, `${label} ${stepName} click recipient`).toBe(targetId);
            expect(pressRec.events.map(e => [e.type, e.pointerType, e.elementFromPointPin]), label)
              .toEqual(['pointerdown', 'pointerup', 'click'].map(type => [type, c.input, targetId]));
          };

          const m1 = await measureBeaches(map, 4);
          const d1 = c.first === 'sunrise-beach' ? m1.sr : m1.ss;
          expect(d1.dotHitId, `${label} first hit`).toBe(c.first);
          await aimAndPress('first', c.first);
          diag.note(`escape:first:${c.first}`);
          await page.keyboard.press('Escape');
          await expect(map.locator('#poiDrawer')).toBeHidden();

          const closed = await map.evaluate(() => ({
            escape: window.__BEACH_ESCAPE_PROBE__.slice(),
            focus: document.activeElement?.id || document.activeElement?.tagName,
            frameHasFocus: document.hasFocus(),
            drawerHidden: document.getElementById('poiDrawer').hidden,
            cam: window.__TWINBEACH_MAP__.getViewState(),
          }));
          diag.note(`waitSettledCam:${c.settle}`, closed);
          expect(closed.escape, label).toMatchObject([{ isTrusted: true, drawerHiddenBefore: false }]);
          expect(closed.drawerHidden, label).toBe(true);

          // Keep the two-frame cadence and the same 15 s bound. Check inside
          // the frame instead of repeatedly finding it from the host page.
          const ready = await map.evaluate(async ({ settle, rm }) => {
            const view = () => window.__TWINBEACH_MAP__.getViewState();
            let frames = 0;
            const advance = async count => {
              for (let i = 0; i < count; i++) {
                await new Promise(requestAnimationFrame);
                frames++;
              }
            };
            if (settle && rm !== 'reduce') {
              const t0 = Date.now();
              while (Date.now() - t0 < 15000 && view().flying) await advance(2);
              await advance(3);
            } else {
              await advance(2);
            }
            return { frames, cam: view() };
          }, c);
          diag.note('measure:second', ready);
          if (c.settle) expect(ready.cam.flying, label).toBe(false);
          const m2 = await measureBeaches(map);
          const d2 = c.second === 'sunrise-beach' ? m2.sr : m2.ss;
          expect(d2.ay, `${label} second dot below controls`).toBeGreaterThan(m2.ctrlBottom);
          expect(d2.ay, `${label} second dot above tod-dock`).toBeLessThan(m2.todTop);
          expect(d2.dotHitId, `${label} second dot elementFromPoint`).toBe(c.second);
          expect(m2.issues, `${label} second layout issues`).toEqual([]);
          await aimAndPress('second', c.second);
          expect(errors, `${label} zero pageerrors`).toEqual([]);
          expect(blockedExternal, label).toEqual([]);
          diag.note('done');
        } catch (err) {
          await captureFailureDiag(page, map, useIframe, diag, errors, blockedExternal, err, testInfo);
          throw err;
        } finally {
          await page.close();
          await testInfo.attach(`beach-press-${surface}.json`, {
            body: Buffer.from(JSON.stringify(diag.presses, null, 2)),
            contentType: 'application/json',
          });
          await testInfo.attach('beach-switch.json', {
            body: Buffer.from(JSON.stringify(diag.steps)), contentType: 'application/json',
          });
        }
      });
    }

    // The held, offset-frame checks have a separate clock and input path.
    const heldSwitches = [
      { input: 'touch', first: 'sunrise-beach', second: 'sunset-beach' },
      { input: 'mouse', first: 'sunrise-beach', second: 'sunset-beach' },
      { input: 'touch', first: 'sunset-beach', second: 'sunrise-beach' },
      { input: 'mouse', first: 'sunset-beach', second: 'sunrise-beach' },
    ];
    for (const c of heldSwitches) {
      const label = `${surface} ${c.input} ${c.first}->${c.second} held mid-flight`;
      test(`320x320 embed moving beach switch: ${label}`, async ({ browser }, testInfo) => {
        test.setTimeout(120_000);
        const diag = createDiagnostics(surface, label, true);
        diag.note('openMap');
        const useOffset = surface === 'hosted';
        const page = await browser.newPage({
          viewport: { width: useOffset ? 420 : 320, height: useOffset ? 440 : 320 },
          hasTouch: c.input === 'touch',
          isMobile: c.input === 'touch',
          deviceScaleFactor: 1,
          reducedMotion: 'no-preference',
        });
        const errors = [];
        page.on('pageerror', err => errors.push(err.message));
        try {
          await page.addInitScript(() => {
            const origRaf = window.requestAnimationFrame.bind(window);
            let paused = false;
            const queue = [];
            window.__RAF_HOLD__ = {
              pause() { paused = true; },
              step(n = 1) {
                for (let k = 0; k < n; k++) {
                  const batch = queue.splice(0, queue.length);
                  const now = performance.now();
                  for (const cb of batch) cb(now);
                }
              },
              resume() {
                paused = false;
                const batch = queue.splice(0, queue.length);
                for (const cb of batch) origRaf(cb);
              },
            };
            window.requestAnimationFrame = cb => {
              if (paused) { queue.push(cb); return queue.length; }
              return origRaf(cb);
            };
          });
          await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.protocol === 'file:') return route.continue();
            if (url.origin !== 'http://localhost') return route.abort();
            return route.fulfill({ path: path.resolve('deploy', path.basename(url.pathname)) });
          });
          const target = surface === 'offline'
            ? `${pathToFileURL(path.resolve('index.html')).href}?embed=1`
            : 'http://localhost/index.html?embed=1';
          const map = useOffset ? await openEmbeddedMap(page, target, { offset: true }) : page;
          if (!useOffset) await page.goto(target);
          await expect(map.locator('#loadingVeil.done')).toBeAttached();
          const offset = useOffset
            ? await page.locator('#f').boundingBox().then(b => ({ x: b.x, y: b.y }))
            : { x: 0, y: 0 };
          expect(offset).toEqual(useOffset ? { x: 48, y: 72 } : { x: 0, y: 0 });
          streamSwitchInput(page);
          await Promise.all([waitFrames(map, 4), installPressProbe(map, label)]);

          await map.evaluate(id => {
            window.__RAF_HOLD__.pause();
            document.querySelector(`.plaque-pin[data-poi-id="${id}"]`).click();
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          }, c.first);
          await map.evaluate(() => window.__RAF_HOLD__.step(1));

          const pre = await map.evaluate(id => {
            const probe = window.__BEACH_PRESS_PROBE__;
            probe.targetId = id;
            probe.events.length = 0;
            const vs = window.__TWINBEACH_MAP__.getViewState();
            const pin = document.querySelector(`.plaque-pin[data-poi-id="${id}"]`);
            const ar = pin.querySelector('.plaque-anchor').getBoundingClientRect();
            const ax = ar.left + ar.width / 2;
            const ay = ar.top + ar.height / 2;
            const hit = document.elementFromPoint(ax, ay);
            return { ax, ay, flying: vs.flying, hitId: hit?.closest?.('.plaque-pin')?.dataset?.poiId || null };
          }, c.second);
          diag.note('beforeDown', { offset, pre });
          expect(pre.flying, `${surface} ${c.input} ${c.first}->${c.second} must start mid-flight`).toBe(true);
          expect(pre.hitId, `${surface} ${c.input} ${c.first}->${c.second} pre-press hit`).toBe(c.second);

          const tx = offset.x + pre.ax;
          const ty = offset.y + pre.ay;
          const cdp = c.input === 'touch' ? await page.context().newCDPSession(page) : null;
          if (c.input === 'touch') {
            await cdp.send('Input.dispatchTouchEvent', {
              type: 'touchStart',
              touchPoints: [{ x: tx, y: ty, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
            });
          } else {
            await page.mouse.move(tx, ty);
            await page.mouse.down();
          }

          const flyingAfterDown = await map.evaluate(() => window.__TWINBEACH_MAP__.getViewState().flying);
          diag.note('afterDown', { flyingAfterDown });
          expect(flyingAfterDown, `${surface} ${c.input} ${c.first}->${c.second} pointerdown stops flight`).toBe(false);

          await map.evaluate(() => window.__RAF_HOLD__.resume());
          await new Promise(r => setTimeout(r, 150));

          if (c.input === 'touch') {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          } else {
            await page.mouse.up();
          }

          diag.note('released');
          await Promise.all([
            expect(map.locator('#poiDrawer')).toBeVisible(),
            expect(map.locator('#drawerTitle')).toHaveText(titleOf(c.second)),
          ]);
          const outcome = await map.evaluate(() => ({
            events: window.__BEACH_PRESS_PROBE__.events,
            title: document.getElementById('drawerTitle').textContent,
            drawerHidden: document.getElementById('poiDrawer').hidden,
          }));
          diag.note('panel', outcome);
          expect(outcome.events.map(e => [e.type, e.isTrusted, e.pointerType, e.recipientPin]), label)
            .toEqual(['pointerdown', 'pointerup', 'click'].map(type => [type, true, c.input, c.second]));
          expect(errors).toEqual([]);
          diag.note('done');
        } finally {
          await page.close();
          await testInfo.attach('held-switch.json', {
            body: Buffer.from(JSON.stringify(diag.steps)), contentType: 'application/json',
          });
        }
      });
    }

    for (const target of ['canvas', 'sunrise-beach']) {
      test(`${surface}: 320x320 first-use instructions clear both beaches throughout ${target} dismissal`, async ({ browser }, testInfo) => {
        const { page, map, errors, blockedExternal } = await openMap(browser, {
          surface, width: 320, height: 320, embed: true, reducedMotion: 'no-preference',
        });
        try {
          const body = map.locator('body');
          await installPressProbe(map);
          const start = await measureBeaches(map);
          expect(start.issues).toEqual([]);
          const aim = target === 'canvas' ? { x: 24, y: 150 } : { x: start.sr.ax, y: start.sr.ay };
          const initial = await body.evaluate((_, { x, y }) => {
            const hint = document.getElementById('mobileHint');
            const drawer = document.getElementById('poiDrawer');
            const pins = ['sunrise-beach', 'sunset-beach'].map(id =>
              document.querySelector('.plaque-pin[data-poi-id="' + id + '"]'));
            const hit = (x, y) => {
              const el = document.elementFromPoint(x, y);
              return el?.closest('.plaque-pin')?.dataset.poiId || el?.localName;
            };
            const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
            const frames = [];
            // Observe every rendered step, including the first frame back from Escape.
            // A transparent box may intersect. Any painted part of the hint must stay clear.
            window.__beachFade = new Promise(resolve => {
              const sample = () => {
                const h = hint.getBoundingClientRect();
                const opacity = Number(getComputedStyle(hint).opacity);
                const { flying } = window.__TWINBEACH_MAP__.getViewState();
                const issues = [], boxes = [];
                for (const pin of pins) {
                  const id = pin.dataset.poiId;
                  const alpha = Number(getComputedStyle(pin).opacity);
                  for (const part of ['card', 'anchor']) {
                    const el = pin.querySelector('.plaque-' + part);
                    const r = el.getBoundingClientRect();
                    if (opacity > 0 && alpha > 0 && overlaps(h, r)) {
                      issues.push(id + ' ' + part + ' overlaps instructions');
                    }
                    if (drawer.hidden) {
                      if (boxes.some(b => b.id !== id && overlaps(b.r, r))) issues.push(id + ' ' + part + ' overlaps the other beach');
                      boxes.push({ id, r });
                      const recipient = hit(r.x + r.width / 2, r.y + r.height / 2);
                      if (alpha <= 0.05 || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
                          !r.width || !r.height || pin.tabIndex !== 0 || pin.getAttribute('aria-hidden') === 'true' ||
                          r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || recipient !== id) {
                        issues.push({ id, part, alpha, recipient, bounds: r.toJSON() });
                      }
                    }
                  }
                }
                frames.push({ opacity, flying, drawerHidden: drawer.hidden, issues });
                if ((opacity === 0 && !flying && drawer.hidden) || frames.length === 600) resolve(frames);
                else requestAnimationFrame(sample);
              };
              sample();
            });
            return {
              hit: hit(x, y), opacity: frames[0].opacity, visible: hint.checkVisibility({ visibilityProperty: true }),
              fits: hint.scrollWidth <= hint.clientWidth && hint.scrollHeight <= hint.clientHeight,
            };
          }, aim);
          expect(initial).toEqual({ hit: target, opacity: 1, visible: true, fits: true });
          if (target === 'canvas') {
            await page.touchscreen.tap(aim.x, aim.y);
          } else {
            await page.mouse.click(aim.x, aim.y);
            await expect(map.locator('#poiDrawer')).toBeVisible();
            await expect(map.locator('#drawerTitle')).toHaveText('Sunrise Beach');
            await page.keyboard.press('Escape');
            await expect(map.locator('#poiDrawer')).toBeHidden();
          }
          const { frames, events } = await body.evaluate(async () => ({
            frames: await window.__beachFade, events: window.__BEACH_PRESS_PROBE__.events,
          }));
          await testInfo.attach('beach-fade.json', {
            body: Buffer.from(JSON.stringify({ initial, frames, events })), contentType: 'application/json',
          });
          expect(events.map(e => [e.type, e.isTrusted, e.recipientPin || e.recipientTag.toLowerCase()]))
            .toEqual(['pointerdown', 'pointerup', 'click'].map(type => [type, true, target]));
          expect(frames.at(-1)).toMatchObject({ opacity: 0, flying: false, drawerHidden: true });
          expect(frames.filter(f => f.issues.length)).toEqual([]);
          expect(frames.some(f => f.opacity > 0 && f.opacity < 1)).toBe(true);
          expect(frames.some(f => f.flying)).toBe(target !== 'canvas');
          expect((await measureBeaches(map)).issues).toEqual([]);
          expect(errors).toEqual([]);
          expect(blockedExternal).toEqual([]);
        } finally {
          await page.close();
        }
      });
    }
  }

  test('beach plaque solver keeps both dots uncovered through narrow 320x320 close-range band', () => {
    const script = `
      import { placeBeachPlaques } from './src/beach-placement.js';
      const metrics = new Map([
        ['sunrise-beach', { cardW: 95.18, cardH: 38, anchorW: 11, anchorH: 11, tickH: 11, padTop: 10, padBottom: 0 }],
        ['sunset-beach',  { cardW: 96.68, cardH: 38, anchorW: 11, anchorH: 11, tickH: 11, padTop: 10, padBottom: 0 }],
      ]);
      const obstacles = [
        { x0: 8, y0: 6, x1: 185, y1: 42 },
        { x0: 276, y0: 6, x1: 312, y1: 42 },
        { x0: 8, y0: 46, x1: 312, y1: 122 },
        { x0: 8, y0: 270, x1: 312, y1: 314 },
      ];
      const hits = (r, d) => !(r.x1 <= d.x0 || r.x0 >= d.x1 || r.y1 <= d.y0 || r.y0 >= d.y1);
      const check = (srAx, srAy, ssAx, ssAy) => {
        const items = [
          { poi: { id: 'sunrise-beach' }, sx: srAx, sy: srAy + 5.5 },
          { poi: { id: 'sunset-beach' },  sx: ssAx, sy: ssAy + 5.5 },
        ];
        const [a, b] = placeBeachPlaques({ items, metrics, obstacles, width: 320, height: 320 });
        if (!a?.placement || !b?.placement) return 'missing placement';
        const srDot = { x0: a.sx - 5.5, x1: a.sx + 5.5, y0: a.sy - 11, y1: a.sy };
        const ssDot = { x0: b.sx - 5.5, x1: b.sx + 5.5, y0: b.sy - 11, y1: b.sy };
        if (hits(b.placement.rect, srDot)) return 'sunset card covers sunrise dot';
        if (hits(a.placement.rect, ssDot)) return 'sunrise card covers sunset dot';
        if (hits(a.placement.rect, b.placement.rect)) return 'cards overlap';
        return null;
      };
      // Exact flight-probe frame 9 geometry (320x320, dist=27.84).
      const f9 = check(149.29, 204, 154.89, 152.4);
      if (f9) throw new Error('frame9 failed: ' + f9);
      let checked = 0;
      for (let dx = -5.5; dx <= 5.5; dx += 0.5) {
        for (let srY = 186; srY <= 222; srY += 2) {
          for (let dy = 32; dy <= 66; dy += 2) {
            checked++;
            const err = check(155 - dx, srY, 155, srY - dy);
            if (err) throw new Error(err + ' at dx=' + dx + ' srY=' + srY + ' dy=' + dy);
          }
        }
      }
      console.log('__SOLVER_OK__' + checked);
    `;
    const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(stdout).toContain('__SOLVER_OK__7866');
  });
});

// Use the measured waterlines and actual jetty meshes. The centers of the
// beach dots and a point above the pier tip miss both ends of this view.
let firstZoomPoints;
function getFirstZoomPoints() {
  if (firstZoomPoints) return firstZoomPoints;
  const script = `
    import fs from 'node:fs';
    import * as THREE from 'three';
    import { haversineM } from './src/shorelines.js';
    import { buildGhibliWorld } from './src/world.js';
    const scene = new THREE.Scene();
    const world = buildGhibliWorld(scene, JSON.parse(fs.readFileSync('src/pulau-sibu-dem.json')));
    scene.updateMatrixWorld(true);
    const { beaches, westBayWaterline, pier } = JSON.parse(fs.readFileSync('src/shorelines.json'));
    const water = ([lat, lon]) => {
      const { x, z } = world.latLonToWorld(lat, lon);
      return [x, 0, z];
    };
    const root = new THREE.Vector3(...water(pier.root));
    const deckLength = root.distanceTo(new THREE.Vector3(...water(pier.tip)));
    const deck = [];
    scene.traverse(obj => {
      const g = obj.geometry;
      if (g?.type !== 'BoxGeometry' || g.parameters.height !== 0.16 ||
          Math.abs(g.parameters.width - deckLength) > 1e-5) return;
      // Both the deck and its enlarged outline use the deck geometry.
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        deck.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld).toArray());
      }
    });
    if (deck.length !== 48) throw new Error('Expected the west deck and its outline');
    // The sand extends beyond the surveyed line. Include the end of the
    // 70 m northern taper from beachSandWidthM at the actual terrain height.
    const [north, next] = beaches.sunrise.waterline;
    const scale = 70 / haversineM(north, next);
    const [x, , z] = water(north.map((v, i) => v + (v - next[i]) * scale));
    console.log(JSON.stringify({
      northTaper: [[x, Math.max(0, world.getYAtXZ(x, z)), z]],
      sunrise: beaches.sunrise.waterline.map(water),
      sunset: beaches.sunset.waterline.map(water),
      bay: westBayWaterline.map(water),
      deck,
    }));
  `;
  firstZoomPoints = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }));
  return firstZoomPoints;
}

function testFirstZoom(surface, width, height) {
  test(`${surface}: first zoom clears both complete shores, west bay and outlined pier at ${width}x${height}`, async ({ browser }) => {
    const { page, map, errors, blockedExternal } = await openMap(browser, {
      surface, width, height, embed: true, reducedMotion: 'reduce',
    });
    try {
      await map.locator('#btnLabels').tap();
      await map.locator('#btnHero').tap();
      const { view, top, bottom, hint, labels } = await map.evaluate(() => {
        const bounds = selector => [...document.querySelectorAll(selector)]
          .filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
          .map(el => el.getBoundingClientRect());
        return {
          view: window.__TWINBEACH_MAP__.getViewState(),
          top: Math.max(0, ...bounds('.crest, .controls, .controls button, #btnInfo').map(r => r.bottom)),
          bottom: Math.min(innerHeight, ...bounds('.hint, #mobileHint, .tod-dock, .tod-btn').map(r => r.top)),
          hint: bounds('#mobileHint').length,
          labels: document.querySelector('#btnLabels').getAttribute('aria-pressed'),
        };
      });
      expect(labels).toBe('false');
      expect(hint).toBe(1);
      expect(view.flying).toBe(false);
      expect(view.distance).toBeLessThan(55);
      // This strip is convex, so checking every vertex also covers the entire
      // projected segments and faces, including gaps between toolbar buttons.
      for (const [name, points] of Object.entries(getFirstZoomPoints())) {
        const gaps = points.map(p => {
          const { x, y } = projectToScreen(view, p, width, height);
          return Math.min(x, width - x, y - top, bottom - y);
        });
        expect(Math.min(...gaps), `${name} clearance inside y=${top}..${bottom}`).toBeGreaterThan(0);
      }
      expect(errors).toEqual([]);
      expect(blockedExternal).toEqual([]);
    } finally {
      await page.close();
    }
  });
}
for (const surface of ['offline', 'hosted']) {
  for (const [width, height] of [[320, 320], [320, 301], [390, 320], [420, 320]]) {
    testFirstZoom(surface, width, height);
  }

  for (const input of ['touch', 'mouse']) {
    test(`${surface}: early ${input} keeps the original Sunset aim after closing Sunrise`, async ({ browser }, testInfo) => {
      await checkEarlyPress(browser, testInfo, surface, input, 'controlled');
    });
  }
}

// Keep wall-clock input delivery independent of the reproducible in-flight check.
for (const surface of ['offline', 'hosted']) {
  for (const input of ['touch', 'mouse']) {
    test(`${surface}: live ${input} keeps the original Sunset aim after closing Sunrise`, async ({ browser }, testInfo) => {
      await checkEarlyPress(browser, testInfo, surface, input, 'live');
    });
  }
}

async function checkEarlyPress(browser, testInfo, surface, input, mode) {
  const controlled = mode === 'controlled';
  const touch = input === 'touch';
  const aimFrame = touch ? 2 : 1;
  const latency = touch ? 120 : 85;
  const frameMs = 16; // Playwright clock's requestAnimationFrame interval.
  // Install before the map starts its render loop, including in the hosted iframe.
  const clockedBrowser = {
    async newPage(options) {
      const page = await browser.newPage(options);
      await page.clock.install({ time: new Date(1_000) });
      return page;
    },
  };
  const { page, map, errors, blockedExternal } = await openMap(controlled ? clockedBrowser : browser, {
    surface, width: 320, height: 320, embed: true, reducedMotion: 'no-preference',
  });
  try {
    // Align the idle page once. From the first press on, run every map frame.
    if (controlled) await page.clock.pauseAt(new Date(61_000));
    const body = await map.locator('body').elementHandle();
    await installPressProbe(map);
    // Count from Escape itself, independent of when the driver regains control.
    await body.evaluate((_, frame) => {
      const probe = window.__BEACH_PRESS_PROBE__;
      probe.path = [];
      probe.aim = new Promise(resolve => {
        window.addEventListener('keydown', e => {
          if (e.key !== 'Escape' || !e.isTrusted) return;
          probe.escapeMs = performance.now();
          probe.targetId = 'sunset-beach';
          const dot = document.querySelector('[data-poi-id="sunset-beach"] .plaque-anchor');
          let n = 0;
          const sample = () => {
            if (probe.events.length > 3) return;
            if (++n < frame) return requestAnimationFrame(sample);
            const r = dot.getBoundingClientRect();
            const x = r.x + r.width / 2, y = r.y + r.height / 2;
            const ms = performance.now();
            const view = window.__TWINBEACH_MAP__.getViewState();
            probe.path.push({ ms, x, y, distance: view.distance, flying: view.flying });
            if (n === frame) {
              resolve({
                x, y, radius: Math.min(r.width, r.height) / 2, ms, view,
                hit: document.elementFromPoint(x, y)?.closest('.plaque-pin')?.dataset.poiId,
                closed: document.querySelector('#poiDrawer').hidden,
                visible: dot.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
              });
            }
            if (view.flying) requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        }, { capture: true, once: true, passive: true });
      });
    }, aimFrame);
    const { sr } = await measureBeaches(map);
    if (touch) await page.touchscreen.tap(sr.ax, sr.ay);
    else await page.mouse.click(sr.ax, sr.ay);
    expect(await body.evaluate(() => !document.querySelector('#poiDrawer').hidden)).toBe(true);
    // Close 320 ms into the 1050 ms flight. The live journey has no clock control.
    if (controlled) await page.clock.runFor(320);
    await page.keyboard.press('Escape');
    if (controlled) await page.clock.runFor(aimFrame * frameMs);
    const aim = await body.evaluate(() => window.__BEACH_PRESS_PROBE__.aim);
    if (!touch) await page.mouse.move(aim.x, aim.y);

    // Advance to the first frame covering the original delay. Never follow the dot.
    const deliveryFrames = Math.ceil(latency / frameMs);
    if (controlled) await page.clock.runFor(deliveryFrames * frameMs);
    const dispatch = await body.evaluate(async (_, { controlled, deadline }) => {
      if (!controlled) {
        do { await new Promise(requestAnimationFrame); } while (performance.now() < deadline);
      }
      return { ...window.__TWINBEACH_MAP__.getViewState(), ms: performance.now() };
    }, { controlled, deadline: aim.ms + latency });
    if (touch) {
      await page.touchscreen.tap(aim.x, aim.y);
    } else {
      await page.mouse.down();
      if (controlled) await page.clock.runFor(2 * frameMs);
      else await waitFrames(map, 2);
      await page.mouse.up();
    }
    const result = await body.evaluate(() => ({
      events: window.__BEACH_PRESS_PROBE__.events,
      escapeMs: window.__BEACH_PRESS_PROBE__.escapeMs,
      path: window.__BEACH_PRESS_PROBE__.path,
      open: !document.querySelector('#poiDrawer').hidden,
      title: document.querySelector('#drawerTitle').textContent,
    }));
    const [, , , down, up] = result.events;
    const phase = down?.type !== 'pointerdown' ? 'missing' : down.flying ? 'moving' : 'settled';
    await testInfo.attach('early-beach-press.json', {
      body: Buffer.from(JSON.stringify({ mode, phase, aimFrame, aim, latency, dispatch, result })),
      contentType: 'application/json',
    });
    expect(aim).toMatchObject({ hit: 'sunset-beach', visible: true, closed: true, view: { flying: true } });
    expect(dispatch.position).not.toEqual(aim.view.position);
    expect(result.events.map(e => [e.type, e.isTrusted, e.pointerType, e.recipientPin, e.elementFromPointPin]))
      .toEqual(['sunrise-beach', 'sunset-beach'].flatMap(id =>
        ['pointerdown', 'pointerup', 'click'].map(type => [type, true, input, id, id])));
    expect([down.x, down.y]).toEqual([aim.x, aim.y].map(v => Number(v.toFixed(2))));
    expect(down.t - aim.ms).toBeGreaterThanOrEqual(latency);
    if (controlled) {
      expect(aim.ms - result.escapeMs).toBe(aimFrame * frameMs);
      expect(dispatch.flying).toBe(true);
      expect(down.flying).toBe(true);
      expect(down.t).toBe(dispatch.ms);
      expect(result.path.map(p => p.ms - aim.ms)).toEqual(
        Array.from({ length: deliveryFrames + 1 }, (_, i) => i * frameMs));
      expect(result.path.every((p, i, path) => p.flying && (!i || p.distance !== path[i - 1].distance))).toBe(true);
      expect(result.path.some(p => p.x !== aim.x || p.y !== aim.y)).toBe(true);
    }
    expect(down.driftFromAnchorPx).toBeLessThan(aim.radius);
    expect(up.flying).toBe(false);
    expect(result).toMatchObject({ open: true, title: 'Sunset Beach' });
    expect(errors).toEqual([]);
    expect(blockedExternal).toEqual([]);
  } finally {
    await page.close();
  }
}
