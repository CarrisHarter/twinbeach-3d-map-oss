// Map plaques sit above the WebGL canvas, so pointers that start on a plaque
// would otherwise never reach OrbitControls. Hand them to the canvas once they
// move past a small threshold; a single-finger tap still fires the plaque's
// native click. When another map touch is already down, forward at once so a
// mixed canvas/label two-finger gesture starts without a jump.
const DRAG_THRESHOLD_PX = 6;
const CLICK_SUPPRESS_MS = 60;

export function forwardLabelDragsToCanvas({ canvas }) {
  if (!canvas) return () => {};
  const tracked = new Map();
  const activeMapTouches = new Set();
  const activeMapMouse = new Set();
  const ignoredMixedPointers = new Set();
  const suppressedClicks = new Map();
  let releasedCanvasTouchId = null;
  let dispatching = false;

  function labelPinFor(event) {
    const target = event.target;
    const pin = target && target.closest ? target.closest(".plaque-pin") : null;
    if (!pin || pin.getAttribute("aria-hidden") === "true") return null;
    if (event.pointerType === "mouse" && event.button !== 0) return null;
    return pin;
  }

  function isCanvasTarget(target) {
    return target === canvas;
  }

  function isMixedMouseTouch(pointerType) {
    return (pointerType === "touch" && activeMapMouse.size > 0)
      || (pointerType === "mouse" && activeMapTouches.size > 0);
  }

  function clearSuppression(pointerId) {
    const existing = suppressedClicks.get(pointerId);
    if (!existing) return;
    clearTimeout(existing.timer);
    suppressedClicks.delete(pointerId);
  }

  function scheduleClickSuppression(pointerId, pin) {
    clearSuppression(pointerId);
    const timer = setTimeout(() => {
      const current = suppressedClicks.get(pointerId);
      if (current && current.timer === timer) suppressedClicks.delete(pointerId);
    }, CLICK_SUPPRESS_MS);
    suppressedClicks.set(pointerId, { pin, timer });
  }

  function dispatchPointer(type, pointerId, state, x, y) {
    const isDown = type === "pointerdown";
    const isEnd = type === "pointerup" || type === "pointercancel";
    dispatching = true;
    try {
      canvas.dispatchEvent(new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId,
        pointerType: state.pointerType,
        isPrimary: state.isPrimary,
        button: isDown ? state.button : -1,
        buttons: isEnd ? 0 : 1,
        clientX: x,
        clientY: y,
        shiftKey: state.shiftKey,
        ctrlKey: state.ctrlKey,
        altKey: state.altKey,
        metaKey: state.metaKey
      }));
    } finally {
      dispatching = false;
    }
  }

  function forwardAt(pointerId, state, x, y) {
    if (state.forwarded || state.forwardBlocked) return false;
    if (isMixedMouseTouch(state.pointerType)) return false;
    try {
      canvas.setPointerCapture(pointerId);
    } catch {
      state.forwardBlocked = true;
      return false;
    }
    state.forwarded = true;
    state.captured = true;
    dispatchPointer("pointerdown", pointerId, state, x, y);
    return true;
  }

  function onPointerDown(event) {
    if (dispatching) return;
    clearSuppression(event.pointerId);
    ignoredMixedPointers.delete(event.pointerId);
    const onCanvas = isCanvasTarget(event.target);
    const pin = labelPinFor(event);
    const isMouse = event.pointerType === "mouse";
    const isTouch = event.pointerType === "touch";
    // A pan may end without a click. Never carry its release into a new tap.
    if (isTouch && event.isPrimary && event.isTrusted) releasedCanvasTouchId = null;
    const mixed = (isMouse || isTouch) && (onCanvas || pin) && isMixedMouseTouch(event.pointerType);

    if (mixed) {
      ignoredMixedPointers.add(event.pointerId);
      if (onCanvas) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // Track plaque movement past DRAG_THRESHOLD_PX even when forwarding is
      // blocked so a dragged mixed pointer cannot fire a native plaque click.
    } else if (isMouse && (onCanvas || pin)) {
      activeMapMouse.add(event.pointerId);
    } else if (isTouch && (onCanvas || pin)) {
      activeMapTouches.add(event.pointerId);
    }

    if (pin) {
      tracked.set(event.pointerId, {
        pin,
        startX: event.clientX,
        startY: event.clientY,
        pointerType: event.pointerType,
        isPrimary: event.isPrimary,
        button: event.button,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        forwarded: false,
        forwardBlocked: mixed,
        captured: false,
        dragged: false
      });
    }

    if (mixed || !isTouch || (!onCanvas && !pin)) return;
    if (activeMapMouse.size > 0 || activeMapTouches.size !== 2) return;
    for (const [id, pending] of [...tracked]) {
      if (pending.forwarded || pending.forwardBlocked || pending.pointerType !== "touch") continue;
      if (forwardAt(id, pending, pending.startX, pending.startY)) {
        pending.dragged = true;
      }
    }
  }

  function onPointerMove(event) {
    if (dispatching) return;
    const state = tracked.get(event.pointerId);
    if (state && !state.dragged) {
      const moved = Math.hypot(event.clientX - state.startX, event.clientY - state.startY);
      if (moved > DRAG_THRESHOLD_PX) state.dragged = true;
    }
    if (ignoredMixedPointers.has(event.pointerId)) {
      if (isCanvasTarget(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (!state) return;
    if (state.forwarded) {
      if (!state.captured && event.target !== canvas) {
        dispatchPointer("pointermove", event.pointerId, state, event.clientX, event.clientY);
      }
      return;
    }
    if (!state.dragged || state.forwardBlocked || isMixedMouseTouch(state.pointerType)) return;
    if (forwardAt(event.pointerId, state, state.startX, state.startY)) {
      dispatchPointer("pointermove", event.pointerId, state, event.clientX, event.clientY);
    }
  }

  function onLostPointerCapture(event) {
    const state = tracked.get(event.pointerId);
    if (!state || !state.forwarded) return;
    state.captured = false;
  }

  function onPointerEnd(event) {
    if (dispatching) return;
    const state = tracked.get(event.pointerId);
    if (state) tracked.delete(event.pointerId);
    const mixed = ignoredMixedPointers.delete(event.pointerId);
    if (event.isTrusted && event.pointerType === "touch" && event.isPrimary) {
      // Map touches starting on a plaque have tracked state, even when mixed.
      // Capture can keep pointerup on the canvas while the later click is hit-tested anew.
      const fromCanvas = !state && (mixed || activeMapTouches.has(event.pointerId));
      releasedCanvasTouchId = event.type === "pointerup" && fromCanvas ? event.pointerId : null;
    }
    if (mixed) {
      if (isCanvasTarget(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (state && event.type === "pointerup" && state.dragged) {
        scheduleClickSuppression(event.pointerId, state.pin);
      }
      return;
    }
    activeMapTouches.delete(event.pointerId);
    activeMapMouse.delete(event.pointerId);
    if (!state) return;
    if (state.forwarded && event.target !== canvas) {
      dispatchPointer(event.type, event.pointerId, state, event.clientX, event.clientY);
    }
    if (event.type === "pointerup" && state.dragged) {
      scheduleClickSuppression(event.pointerId, state.pin);
    }
  }

  function onMouseDownCapture(event) {
    // The primary touch's compatibility mousedown can focus a passing button
    // before click. A real mouse press must retain its normal focus behavior.
    if (releasedCanvasTouchId !== null && event.isTrusted &&
        event.sourceCapabilities?.firesTouchEvents && labelPinFor(event)) {
      event.preventDefault();
    }
  }

  function onClickCapture(event) {
    // Never suppress keyboard or programmatic clicks (detail === 0).
    if (event.detail === 0) return;
    if (releasedCanvasTouchId !== null && event.isTrusted &&
        event.pointerType === "touch" && event.pointerId === releasedCanvasTouchId) {
      releasedCanvasTouchId = null;
      if (!labelPinFor(event)) return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (suppressedClicks.size === 0) return;
    const target = event.target;
    const clickedPin = target && target.closest ? target.closest(".plaque-pin") : null;
    if (!clickedPin) return;

    const pointerId = event.pointerId;
    let key = null;
    if (typeof pointerId === "number" && pointerId >= 0) {
      const entry = suppressedClicks.get(pointerId);
      if (!entry || entry.pin !== clickedPin) return;
      key = pointerId;
    } else {
      for (const [id, candidate] of suppressedClicks) {
        if (candidate.pin === clickedPin) {
          key = id;
          break;
        }
      }
      if (key === null) return;
    }

    clearSuppression(key);
    event.preventDefault();
    event.stopPropagation();
  }

  // Capture pointerdown on window so a label pointer can join a canvas pointer
  // before the canvas receives its own pointerdown.
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointerup", onPointerEnd, true);
  window.addEventListener("pointercancel", onPointerEnd, true);
  window.addEventListener("mousedown", onMouseDownCapture, true);
  window.addEventListener("click", onClickCapture, true);
  canvas.addEventListener("lostpointercapture", onLostPointerCapture);

  return () => {
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerEnd, true);
    window.removeEventListener("pointercancel", onPointerEnd, true);
    window.removeEventListener("mousedown", onMouseDownCapture, true);
    window.removeEventListener("click", onClickCapture, true);
    releasedCanvasTouchId = null;
    canvas.removeEventListener("lostpointercapture", onLostPointerCapture);
    for (const id of [...suppressedClicks.keys()]) clearSuppression(id);
    tracked.clear();
    activeMapTouches.clear();
    activeMapMouse.clear();
    ignoredMixedPointers.clear();
  };
}
