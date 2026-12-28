const BEACH_CARD_GAP = 4;
const BEACH_OBSTACLE_GAP = 3;
const BEACH_DOT_GAP = 2;
const BEACH_MIN_TICK = 2;
const MIN_BEACH_DOT_DIST = 22;

export function measureOpenPanelObstacles() {
  const panels = [];
  if (typeof document === "undefined") return panels;
  for (const selector of ["#poiDrawer", "#locationsPanel", "#infoPanel"]) {
    const el = document.querySelector(selector);
    if (!el || el.hidden) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) <= 0.05) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      panels.push({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
    }
  }
  return panels;
}

function beachCardFits(rect, obstacles, w, h) {
  if (rect.x0 < 8 || rect.x1 > w - 8 || rect.y0 < 3 || rect.y1 > h - 3) return false;
  return !obstacles.some(o => !(
    rect.x1 + BEACH_OBSTACLE_GAP <= o.x0 ||
    rect.x0 >= o.x1 + BEACH_OBSTACLE_GAP ||
    rect.y1 + BEACH_OBSTACLE_GAP <= o.y0 ||
    rect.y0 >= o.y1 + BEACH_OBSTACLE_GAP
  ));
}

function beachRectsConflict(a, b, gap) {
  return !(a.x1 + gap <= b.x0 || a.x0 >= b.x1 + gap || a.y1 + gap <= b.y0 || a.y0 >= b.y1 + gap);
}

function beachOverlapArea(a, b) {
  return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
    * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
}

function beachDotPenalty(rect, dots, dotGap) {
  let count = 0;
  let area = 0;
  for (const d of dots) {
    if (!beachRectsConflict(rect, d, dotGap)) continue;
    const ov = beachOverlapArea(rect, d);
    if (ov > 0) { count++; area += ov; }
    else area += 0.1;
  }
  return count * 1000 + area * 10;
}

function beachAllowedCenters(m, sx, y0, y1, w, obstacles, edgeMargin = 1) {
  const half = m.cardW / 2;
  const lo0 = Math.max(8 + half, sx - half + edgeMargin);
  const hi0 = Math.min(w - 8 - half, sx + half - edgeMargin);
  if (lo0 > hi0) return [];
  let intervals = [[lo0, hi0]];
  for (const o of obstacles) {
    if (y1 + BEACH_OBSTACLE_GAP <= o.y0 || y0 >= o.y1 + BEACH_OBSTACLE_GAP) continue;
    const leftMax = o.x0 - BEACH_OBSTACLE_GAP - half;
    const rightMin = o.x1 + BEACH_OBSTACLE_GAP + half;
    const next = [];
    for (const [lo, hi] of intervals) {
      if (lo <= leftMax) next.push([lo, Math.min(hi, leftMax)]);
      if (hi >= rightMin) next.push([Math.max(lo, rightMin), hi]);
    }
    intervals = next;
    if (!intervals.length) break;
  }
  return intervals;
}

function buildBeachCandidates(m, sx, sy, w, h, obstacles) {
  const pad = m.padBottom || 0;
  const anchorBottom = sy - pad;
  const anchorTop = anchorBottom - m.anchorH;
  const baseCenter = Math.max(8 + m.cardW / 2, Math.min(w - 8 - m.cardW / 2, sx));
  const list = [];
  const seen = new Set();
  const add = (orientation, center, y0) => {
    if (sx < center - m.cardW / 2 + 0.5 || sx > center + m.cardW / 2 - 0.5) return;
    const rect = { x0: center - m.cardW / 2, x1: center + m.cardW / 2, y0, y1: y0 + m.cardH };
    const tick = orientation === "above" ? anchorTop - rect.y1 : rect.y0 - anchorBottom;
    if (tick < BEACH_MIN_TICK - 0.01 || !beachCardFits(rect, obstacles, w, h)) return;
    const key = `${orientation}|${center.toFixed(1)}|${y0.toFixed(1)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const cost = (orientation === "above" ? 0 : 6)
      + Math.abs(tick - m.tickH) * 1.5
      + Math.abs(center - baseCenter) * 0.5;
    list.push({ orientation, center, rect, tick, cost });
  };
  const addAtY = (orientation, y0) => {
    const centers = [baseCenter];
    for (const o of obstacles) {
      if (y0 + m.cardH + BEACH_OBSTACLE_GAP <= o.y0 || y0 >= o.y1 + BEACH_OBSTACLE_GAP) continue;
      centers.push(o.x1 + BEACH_OBSTACLE_GAP + m.cardW / 2);
      centers.push(o.x0 - BEACH_OBSTACLE_GAP - m.cardW / 2);
    }
    for (const c of centers) add(orientation, c, y0);
  };
  const aboveMax = anchorTop - BEACH_MIN_TICK - m.cardH;
  const belowMin = anchorBottom + BEACH_MIN_TICK;
  const aboveTops = [anchorTop - m.tickH - m.cardH, aboveMax, 3, h - 3 - m.cardH];
  const belowTops = [anchorBottom + m.tickH, belowMin, h - 3 - m.cardH, 3];
  for (const o of obstacles) {
    const after = o.y1 + BEACH_OBSTACLE_GAP;
    const before = o.y0 - BEACH_OBSTACLE_GAP - m.cardH;
    aboveTops.push(after, before);
    belowTops.push(after, before);
  }
  for (const y0 of aboveTops) {
    if (y0 >= 3 && y0 <= aboveMax) addAtY("above", y0);
  }
  for (const y0 of belowTops) {
    if (y0 >= belowMin && y0 <= h - 3 - m.cardH) addAtY("below", y0);
  }
  list.sort((a, b) => a.cost - b.cost);
  return { list: list.slice(0, 12), baseCenter, anchorTop, anchorBottom };
}

function separateBeachAnchors(built, width, height) {
  if (built.length !== 2) return built;
  const [a, b] = built;
  const aPad = a.m.padBottom || 0;
  const bPad = b.m.padBottom || 0;
  const ay = a.sy - aPad - a.m.anchorH / 2;
  const by = b.sy - bPad - b.m.anchorH / 2;
  const dx = b.sx - a.sx;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy);
  if (dist >= MIN_BEACH_DOT_DIST) return built;

  // Deterministic NE/SW axis keeps Sunrise east and Sunset west if projected onto the same pixel.
  const ux = dist > 0.001 ? dx / dist : -2 / Math.sqrt(5);
  const uy = dist > 0.001 ? dy / dist : 1 / Math.sqrt(5);
  const halfPush = (MIN_BEACH_DOT_DIST - dist) / 2;

  const clampPoint = (x, y, m) => {
    const hw = (m.anchorW || 10) / 2;
    const hh = (m.anchorH || 10) / 2;
    return {
      x: Math.max(8 + hw, Math.min(width - 8 - hw, x)),
      y: Math.max(6 + hh, Math.min(height - 6 - hh, y))
    };
  };

  let ax2 = a.sx - ux * halfPush;
  let ay2 = ay - uy * halfPush;
  let bx2 = b.sx + ux * halfPush;
  let by2 = by + uy * halfPush;
  const ca = clampPoint(ax2, ay2, a.m);
  const cb = clampPoint(bx2, by2, b.m);
  ax2 = ca.x; ay2 = ca.y;
  bx2 = cb.x; by2 = cb.y;

  // Preserve full minimum separation if clamping pinned one marker at a viewport edge.
  const clampedDist = Math.hypot(bx2 - ax2, by2 - ay2);
  if (clampedDist < MIN_BEACH_DOT_DIST - 0.01) {
    const rem = MIN_BEACH_DOT_DIST - clampedDist;
    const shiftB = clampPoint(bx2 + ux * rem, by2 + uy * rem, b.m);
    const gainedB = Math.hypot(shiftB.x - ax2, shiftB.y - ay2) - clampedDist;
    if (gainedB > 0.1) {
      bx2 = shiftB.x; by2 = shiftB.y;
    }
    const remAfterB = MIN_BEACH_DOT_DIST - Math.hypot(bx2 - ax2, by2 - ay2);
    if (remAfterB > 0.01) {
      const shiftA = clampPoint(ax2 - ux * remAfterB, ay2 - uy * remAfterB, a.m);
      ax2 = shiftA.x; ay2 = shiftA.y;
    }
  }

  return [
    {
      ...a,
      trueSx: a.sx,
      trueSy: a.sy,
      trueAnchorY: ay,
      sx: ax2,
      sy: ay2 + aPad + a.m.anchorH / 2,
      dotOffset: Math.hypot(ax2 - a.sx, ay2 - ay)
    },
    {
      ...b,
      trueSx: b.sx,
      trueSy: b.sy,
      trueAnchorY: by,
      sx: bx2,
      sy: by2 + bPad + b.m.anchorH / 2,
      dotOffset: Math.hypot(bx2 - b.sx, by2 - by)
    }
  ];
}

function dotObstacleFor(item) {
  const pad = item.m.padBottom || 0;
  const bottom = item.sy - pad;
  const top = bottom - item.m.anchorH;
  const hw = (item.m.anchorW || 10) / 2;
  const obs = [{ x0: item.sx - hw, x1: item.sx + hw, y0: top, y1: bottom }];
  if (Number(item.dotOffset) > 0.5 && Number.isFinite(item.trueSx) && Number.isFinite(item.trueAnchorY)) {
    obs.push({ x0: item.trueSx - 3, x1: item.trueSx + 3, y0: item.trueAnchorY - 3, y1: item.trueAnchorY + 3 });
  }
  return obs;
}

function cardClearsDots(rect, dots) {
  return !dots.some(d => beachRectsConflict(rect, d, BEACH_DOT_GAP));
}

function solveBeachPair(a, b, obstacles, dotsA, dotsB, width, height, { penalizeDots = false, dotGap = BEACH_DOT_GAP, edgeMargin = 1 } = {}) {
  let best = null;
  const consider = (cost, placements) => {
    if (!best || cost < best.cost) best = { cost, placements };
  };
  for (const ca of a.list) {
    const aDotHit = dotsA.some(d => beachRectsConflict(ca.rect, d, dotGap));
    if (!penalizeDots && aDotHit) continue;
    const aPen = penalizeDots ? beachDotPenalty(ca.rect, dotsA, dotGap) : 0;
    for (const cb of b.list) {
      const bDotHit = dotsB.some(d => beachRectsConflict(cb.rect, d, dotGap));
      if (!penalizeDots && bDotHit) continue;
      const bPen = penalizeDots ? beachDotPenalty(cb.rect, dotsB, dotGap) : 0;
      const baseCost = ca.cost + cb.cost + aPen + bPen;
      if (best && baseCost >= best.cost) continue;
      if (!beachRectsConflict(ca.rect, cb.rect, BEACH_CARD_GAP)) {
        consider(baseCost, [ca, cb]);
        continue;
      }
      const aLeft = a.sx <= b.sx;
      const L = aLeft ? { item: a, cand: ca, dots: dotsA } : { item: b, cand: cb, dots: dotsB };
      const R = aLeft ? { item: b, cand: cb, dots: dotsB } : { item: a, cand: ca, dots: dotsA };
      const wl = L.item.m.cardW;
      const wr = R.item.m.cardW;
      const need = (wl + wr) / 2 + BEACH_CARD_GAP;
      const lIntervals = beachAllowedCenters(L.item.m, L.item.sx, L.cand.rect.y0, L.cand.rect.y1, width, obstacles, edgeMargin);
      const rIntervals = beachAllowedCenters(R.item.m, R.item.sx, R.cand.rect.y0, R.cand.rect.y1, width, obstacles, edgeMargin);
      if (!lIntervals.length || !rIntervals.length) continue;
      let chosen = null;
      for (const [lMin, lMax] of lIntervals) {
        for (const [rMin, rMax] of rIntervals) {
          if (rMax - lMin < need - 0.01) continue;
          const bL = Math.max(lMin, Math.min(lMax, L.cand.center));
          const bR = Math.max(rMin, Math.min(rMax, R.cand.center));
          let cL = bL;
          let cR = bR;
          if (cR - cL < need) {
            const deficit = need - (cR - cL);
            cL = Math.max(lMin, cL - deficit / 2);
            cR = Math.min(rMax, cR + deficit / 2);
            if (cR - cL < need) {
              if (rMax - cL >= need) cR = Math.min(rMax, cL + need);
              else { cR = rMax; cL = Math.max(lMin, Math.min(lMax, cR - need)); }
            }
          }
          if (cR - cL < need - 0.01) continue;
          const shift = Math.abs(cL - L.cand.center) + Math.abs(cR - R.cand.center);
          if (!chosen || shift < chosen.shift) chosen = { cL, cR, shift };
        }
      }
      if (!chosen) continue;
      const { cL, cR } = chosen;
      const rectL = { x0: cL - wl / 2, x1: cL + wl / 2, y0: L.cand.rect.y0, y1: L.cand.rect.y1 };
      const rectR = { x0: cR - wr / 2, x1: cR + wr / 2, y0: R.cand.rect.y0, y1: R.cand.rect.y1 };
      if (!beachCardFits(rectL, obstacles, width, height) || !beachCardFits(rectR, obstacles, width, height)) continue;
      if (!penalizeDots && (L.dots.some(d => beachRectsConflict(rectL, d, dotGap)) || R.dots.some(d => beachRectsConflict(rectR, d, dotGap)))) continue;
      const shiftedDotPenalty = penalizeDots
        ? beachDotPenalty(rectL, L.dots, dotGap) + beachDotPenalty(rectR, R.dots, dotGap)
        : 0;
      const sideCost = ca.cost + cb.cost + shiftedDotPenalty + 0.5 * chosen.shift;
      if (best && sideCost >= best.cost) continue;
      const leftPlacement = { ...L.cand, center: cL, rect: rectL };
      const rightPlacement = { ...R.cand, center: cR, rect: rectR };
      consider(sideCost, aLeft ? [leftPlacement, rightPlacement] : [rightPlacement, leftPlacement]);
    }
  }
  return best;
}

export function placeBeachPlaques({ items, metrics, obstacles, width, height }) {
  const raw = items.map(item => {
    const m = metrics.get(item.poi.id);
    if (!m) return null;
    return {
      ...item,
      m,
      trueSx: item.sx,
      trueSy: item.sy,
      trueAnchorY: item.sy - (m.padBottom || 0) - m.anchorH / 2,
      dotOffset: 0
    };
  }).filter(Boolean);
  if (!raw.length) return [];

  const separated = separateBeachAnchors(raw, width, height);
  if (separated.length === 1) {
    const item = separated[0];
    const cand = buildBeachCandidates(item.m, item.sx, item.sy, width, height, obstacles);
    return [{ ...item, ...cand, placement: cand.list[0] || null }];
  }

  // Keep each beach card clear of the other beach's ground dot (and true dot when leader-shifted).
  const dotsA = dotObstacleFor(separated[1]);
  const dotsB = dotObstacleFor(separated[0]);
  const builtA = { ...separated[0], ...buildBeachCandidates(separated[0].m, separated[0].sx, separated[0].sy, width, height, obstacles) };
  const builtB = { ...separated[1], ...buildBeachCandidates(separated[1].m, separated[1].sx, separated[1].sy, width, height, obstacles) };
  let best = solveBeachPair(builtA, builtB, obstacles, dotsA, dotsB, width, height);
  let outA = builtA;
  let outB = builtB;
  if (!best) {
    // Also try generating candidates shifted directly around the other beach's dot.
    const obsA = obstacles.concat(dotsA);
    const obsB = obstacles.concat(dotsB);
    const shiftedA = { ...separated[0], ...buildBeachCandidates(separated[0].m, separated[0].sx, separated[0].sy, width, height, obsA) };
    const shiftedB = { ...separated[1], ...buildBeachCandidates(separated[1].m, separated[1].sx, separated[1].sy, width, height, obsB) };
    best = solveBeachPair(shiftedA, shiftedB, obstacles, dotsA, dotsB, width, height);
    if (!best) {
      // Relax anchor-edge slack before relaxing dot hover clearance (1.3x scale adds 1.65 px).
      for (const opts of [
        { dotGap: BEACH_DOT_GAP, edgeMargin: 0.5 },
        { dotGap: BEACH_DOT_GAP, edgeMargin: 0 },
        { dotGap: BEACH_DOT_GAP, edgeMargin: -3 },
        { dotGap: 0, edgeMargin: 0.5 },
        { dotGap: 0, edgeMargin: 0 },
        { dotGap: 0, edgeMargin: -3 },
      ]) {
        best = solveBeachPair(shiftedA, shiftedB, obstacles, dotsA, dotsB, width, height, opts);
        if (best) break;
      }
    }
    if (best) { outA = shiftedA; outB = shiftedB; }
  }
  if (!best) {
    // Fallback only if no pair clears both dots simultaneously: minimize actual dot overlap area.
    best = solveBeachPair(builtA, builtB, obstacles, dotsA, dotsB, width, height, { penalizeDots: true, dotGap: 0, edgeMargin: -3 });
  }
  const placements = best
    ? best.placements
    : (outA.list.length ? [outA.list[0], null] : [null, outB.list[0] || null]);
  return [{ ...outA, placement: placements[0] }, { ...outB, placement: placements[1] }];
}

export function applyBeachPlacement(entry, activePoi) {
  const { el, poi, sx, sy, m, placement, baseCenter, anchorTop, anchorBottom, trueSx, trueAnchorY, dotOffset } = entry;
  const isAct = Boolean(activePoi && activePoi.id === poi.id);
  const anchorEl = el.querySelector(".plaque-anchor");
  const tickEl = el.querySelector(".plaque-tick");
  const hasLeader = Number(dotOffset) > 0.5 && Number.isFinite(trueSx) && Number.isFinite(trueAnchorY);
  if (!placement) {
    el.classList.remove("shifted", "below", "has-leader");
    anchorEl.style.left = ""; anchorEl.style.top = "";
    tickEl.style.left = ""; tickEl.style.top = ""; tickEl.style.height = "";
    el.style.opacity = "0";
    el.style.pointerEvents = "none";
    el.tabIndex = -1;
    el.setAttribute("aria-hidden", "true");
    return null;
  }
  const isStandard = !hasLeader
    && Math.abs(placement.center - baseCenter) < 0.05
    && Math.abs(placement.tick - m.tickH) < 0.05;
  if (isStandard) {
    if (el.classList.contains("shifted")) {
      el.classList.remove("shifted");
      anchorEl.style.left = ""; anchorEl.style.top = "";
      tickEl.style.left = ""; tickEl.style.top = ""; tickEl.style.height = "";
    }
    el.classList.remove("has-leader");
    const useBelow = placement.orientation === "below";
    el.classList.toggle("below", useBelow);
    if (useBelow) {
      const topY = sy - m.padBottom - m.anchorH - m.padTop;
      el.style.transform = `translate(${placement.center.toFixed(1)}px, ${topY.toFixed(1)}px) translate(-50%, 0)`;
    } else {
      el.style.transform = `translate(${placement.center.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)`;
    }
  } else {
    el.classList.remove("below");
    el.classList.add("shifted");
    // Keep the button's focus box on its card even when the leader shifts.
    const { x0, y0, y1 } = placement.rect;
    el.style.transform = `translate(${x0.toFixed(1)}px, ${y0.toFixed(1)}px)`;
    anchorEl.style.left = `${(sx - x0 - m.anchorW / 2).toFixed(1)}px`;
    anchorEl.style.top = `${(anchorTop - y0).toFixed(1)}px`;
    tickEl.style.left = `${(sx - x0 - 0.5).toFixed(1)}px`;
    const tickTop = placement.orientation === "above" ? y1 : anchorBottom;
    tickEl.style.top = `${(tickTop - y0).toFixed(1)}px`;
    tickEl.style.height = `${placement.tick.toFixed(1)}px`;
    if (hasLeader) {
      let leaderEl = el.querySelector(".plaque-leader");
      if (!leaderEl && typeof document !== "undefined") {
        leaderEl = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        leaderEl.setAttribute("class", "plaque-leader");
        leaderEl.setAttribute("aria-hidden", "true");
        el.insertBefore(leaderEl, el.firstChild);
      }
      if (leaderEl) {
        const dx1 = (sx - x0).toFixed(1);
        const dy1 = (anchorTop + m.anchorH / 2 - y0).toFixed(1);
        const tx = (trueSx - x0).toFixed(1);
        const ty = (trueAnchorY - y0).toFixed(1);
        const ac = anchorEl.style.getPropertyValue("--ac") || "#c45b38";
        leaderEl.innerHTML =
          `<line x1="${dx1}" y1="${dy1}" x2="${tx}" y2="${ty}" stroke="rgba(10,26,30,0.55)" stroke-width="3" stroke-linecap="round"/>` +
          `<line x1="${dx1}" y1="${dy1}" x2="${tx}" y2="${ty}" stroke="rgba(251,248,241,0.96)" stroke-width="1.5" stroke-linecap="round"/>` +
          `<circle cx="${tx}" cy="${ty}" r="2.2" fill="${ac}" stroke="#fbf8f1" stroke-width="1.2"/>`;
      }
      el.classList.add("has-leader");
    } else {
      el.classList.remove("has-leader");
    }
  }
  el.classList.remove("collapsed");
  el.style.opacity = isAct ? "1" : "0.96";
  el.style.pointerEvents = "auto";
  el.tabIndex = 0;
  el.removeAttribute("aria-hidden");
  el.style.zIndex = isAct ? "260" : "250";
  return placement.rect;
}
