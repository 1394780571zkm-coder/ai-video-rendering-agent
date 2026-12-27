(function (global) {
  "use strict";

  const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
  const easeInOutCubic = (x) => {
    const t = clamp01(x);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  };

  let mountedScenes = [];

  function initEngine(cfg) {
    const root = document.getElementById("cp-scene-root");
    if (!root) return;
    root.innerHTML = "";
    mountedScenes = [];

    const segments = Array.isArray(cfg.segments) ? cfg.segments : [];
    segments.forEach((seg, idx) => {
      const mountFn = global.CPScenes && global.CPScenes[seg.type];
      if (!mountFn) {
        throw new Error("未知场景类型: " + seg.type);
      }
      const el = document.createElement("section");
      el.className = "cp-scene";
      el.dataset.sceneIndex = String(idx);
      el.dataset.sceneType = seg.type;
      el.style.zIndex = String(idx + 1);
      el.style.display = "none";
      root.appendChild(el);

      const updateFn = mountFn(el, seg.props || {});
      mountedScenes.push({
        el,
        start: Number(seg.start || 0),
        end: Number(seg.end || cfg.duration || 10),
        transition: seg.transition || "slide",
        updateFn,
      });
    });
  }

  function renderAt(t) {
    const time = Math.max(0, Number(t || 0));
    const transDur = 0.24;

    mountedScenes.forEach((sc, idx) => {
      const dur = Math.max(0.01, sc.end - sc.start);
      const inRange = time >= sc.start && time < sc.end + (idx < mountedScenes.length - 1 ? 0.04 : 0.08);
      if (!inRange) {
        sc.el.style.display = "none";
        return;
      }
      sc.el.style.display = "block";
      const localT = Math.max(0, Math.min(dur, time - sc.start));
      sc.updateFn(localT, dur);

      let opacity = 1;
      let tx = 0;
      let scale = 1;
      if (idx > 0 && time < sc.start + transDur) {
        const p = easeInOutCubic((time - sc.start) / transDur);
        if (sc.transition === "zoom") {
          opacity = Math.min(1, p * 1.6);
          scale = 0.95 + 0.05 * p;
        } else if (sc.transition === "fade") {
          opacity = p;
        } else {
          opacity = Math.min(1, p * 1.8);
          tx = (1 - p) * 110;
        }
      }

      sc.el.style.opacity = String(clamp01(opacity).toFixed(4));
      sc.el.style.transform =
        tx === 0 && scale === 1
          ? "none"
          : `translate3d(${tx.toFixed(1)}px, 0, 0) scale(${scale.toFixed(4)})`;
    });
  }

  global.__initChapingEngine = initEngine;
  global.__renderChapingAt = renderAt;
})(window);
