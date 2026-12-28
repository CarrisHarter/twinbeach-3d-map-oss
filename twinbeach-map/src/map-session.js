// One active generation per document. The host may unmount during a download,
// an animation, a pointer gesture or a WebGL failure, then mount again.
export function installMap(start) {
  const ui = document.getElementById("mapUI");
  const initial = ui.cloneNode(true);
  const veil = document.getElementById("loadingVeil");
  const fallback = document.getElementById("mapFallback");
  const retry = document.getElementById("retryMap");
  const credits = fallback.querySelector("details");

  let current = null;

  function unmount() {
    const session = current;
    if (!session) return;
    current = null;
    window.removeEventListener("pagehide", onHide);
    window.removeEventListener("pageshow", onShow);
    retry.onclick = null;
    credits.replaceChildren(credits.querySelector("summary"));
    session.stop();
    fallback.hidden = true;
    veil.hidden = true;
    ui.hidden = true;
  }

  function onShow(event) {
    if (event.persisted) mount();
  }
  function onHide(event) {
    unmount();
    if (event.persisted) window.addEventListener("pageshow", onShow, { once: true });
  }

  function mount() {
    if (current) return current.started;
    const controller = new AbortController();
    const frames = new Set();
    const cleanup = [];
    const session = current = { stop };
    const { signal } = controller;
    const isLive = () => current === session && !signal.aborted;

    function stop() {
      if (signal.aborted) return;
      controller.abort();
      for (const id of frames) cancelAnimationFrame(id);
      frames.clear();
      for (const release of cleanup.reverse()) {
        try { release(); } catch (error) { console.warn("Map cleanup", error); }
      }
      cleanup.length = 0;
      if (window.__TWINBEACH_MAP__) {
        // A parent holding a stale handle must not retain the previous scene.
        const api = window.__TWINBEACH_MAP__;
        for (const key of Object.keys(api)) if (key !== "dispose") delete api[key];
        delete window.__TWINBEACH_MAP__;
      }
      ui.replaceChildren(...initial.cloneNode(true).childNodes);
      ui.hidden = true;
      document.body.classList.remove("embed-mode", "reduced-motion");
      delete document.body.dataset.mode;
    }

    function fail() {
      if (!isLive()) return;
      stop();
      veil.hidden = true;
      credits.open = false;
      credits.append(ui.querySelector(".info-credits").cloneNode(true),
        ui.querySelector(".info-disclaimer").cloneNode(true));
      fallback.hidden = false;
      retry.onclick = () => {
        if (current !== session) return;
        unmount();
        mount();
      };
      retry.focus({ preventScroll: true });
    }

    function frame(callback) {
      if (!isLive()) return;
      const id = requestAnimationFrame(time => {
        frames.delete(id);
        if (isLive()) callback(time);
      });
      frames.add(id);
    }

    function ready() {
      if (!isLive()) return;
      veil.classList.add("done");
      veil.setAttribute("aria-hidden", "true");
      ui.inert = false;
      window.__TWINBEACH_MAP__.dispose = () => {
        if (current === session) unmount();
      };
    }

    const scope = {
      signal, frame, ready, fail,
      defer: release => cleanup.push(release),
      listen(target, type, handler, options) {
        target.addEventListener(type, handler, { ...options, signal });
      }
    };
    window.addEventListener("pagehide", onHide);
    fallback.hidden = true;
    ui.hidden = false;
    ui.inert = true;
    veil.hidden = false;
    veil.classList.remove("done");
    veil.removeAttribute("aria-hidden");
    session.started = Promise.resolve().then(() => {
      if (isLive()) return start(scope);
    }).catch(fail);
    return session.started;
  }

  window.TwinBeach = { mount, unmount };
  mount();
}
