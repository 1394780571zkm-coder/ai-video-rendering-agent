// A wall belongs to one reviewed scene. Its cells count authoring work, while the flying bricks use screen pixels.
(() => {
  const palette = ["#e8b4bc", "#94a89a", "#d4e09b", "#c7ac92", "#9cb380", "#d282a6", "#92c5d5", "#e5a398"];
  const memory = new Map();
  const motionListeners = new Set();
  const preferenceKey = "workbench.flyBricks";
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let preference = localStorage.getItem(preferenceKey);
  const motionEnabled = () => preference === null ? !reducedMotion.matches : preference === "on";
  function updateMotion() {
    for (const listener of motionListeners) listener();
  }
  reducedMotion.addEventListener("change", updateMotion);
  function bindToggle(button) {
    const render = () => {
      const enabled = motionEnabled();
      button.textContent = enabled ? "关闭飞砖" : "开启飞砖";
      button.classList.toggle("active", enabled);
      button.setAttribute("aria-pressed", String(enabled));
    };
    button.addEventListener("click", () => {
      preference = motionEnabled() ? "off" : "on";
      localStorage.setItem(preferenceKey, preference);
      updateMotion();
    });
    motionListeners.add(render);
    render();
  }
  const brickColor = (i) => palette[(i * 3 + Math.floor(i / 7)) % palette.length];
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

  // Width is the whole clip in timeline pixels, independent of horizontal scrolling.
  const densityBands = [
    { min: 480, columns: 25, rows: 4 },
    { min: 240, columns: 16, rows: 3 },
    { min: 120, columns: 10, rows: 3 },
    { min: 60, columns: 6, rows: 2 },
    { min: 32, columns: 4, rows: 2 },
    { min: 16, columns: 2, rows: 2 },
    { min: 0, columns: 1, rows: 1 },
  ];

  const contentTypes = { scene: "画面", camera: "镜头", text: "文字", image: "图片", rect: "色块", path: "图形" };
  function describe(row) {
    const tags = [contentTypes[row.type] || "画面"];
    if (row.keys?.length > 0) tags.push("运动");
    if (row.frames?.length) tags.push("动图");
    return tags;
  }
  function readWork(code) {
    let meta;
    let layers = 0;
    const tags = new Set(["画面"]);
    for (const line of code.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line);
        if (row?.type === "scene") meta = row;
        else if (row?.id && row.type) {
          layers++;
          for (const tag of describe(row)) tags.add(tag);
        }
      } catch {
        /* The writer may still be appending this record. */
      }
    }
    if (!meta) return { count: 0, tags: code.trim() ? ["代码"] : [] };
    const planned = Number(meta.plannedLayers);
    const total =
      Number.isInteger(planned) && planned > 0
        ? planned
        : Math.max(5, Math.ceil((Number(meta.duration) || 5) * 1.2));
    const count = 1 + Math.floor(98 * Math.min(1, layers / total));
    return { count, tags: [...tags] };
  }
  function paint(marker, state) {
    const grid = marker.querySelector(".scene-brick-grid");
    const { count } = state;
    // The grid reflects the production snapshot directly. Decorative animation never writes to it.
    if (marker._brickSnapshot === state) return;
    const filled = Math.floor(count * grid.childElementCount / 100);
    for (let i = 0; i < grid.childElementCount; i++) {
      const cell = grid.children[i];
      cell.classList.toggle("placed", i < filled);
    }
    marker._brickSnapshot = state;
    marker.dataset.bricks = count;
    marker.querySelector(".scene-brick-percent").textContent = state.label || `${count}%`;
    marker.title = `${marker.dataset.sceneMarker.toUpperCase()} · ${state.label || (count === 100 ? "可调整参数" : `编写进度（估算） ${count}%`)}`;
  }
  function setup(marker, reviewId, width, height, ready) {
    if (marker.dataset.sceneReview !== reviewId) {
      marker._brickSnapshot = null;
      marker.dataset.sceneReview = reviewId;
      marker.dataset.bricks = 0;
      const grid = document.createElement("span");
      grid.className = "scene-brick-grid";
      grid.setAttribute("aria-hidden", "true");
      const caption = document.createElement("span");
      caption.className = "scene-brick-label";
      caption.textContent = marker.dataset.sceneMarker.toUpperCase() + " ";
      const percent = document.createElement("b");
      percent.className = "scene-brick-percent";
      caption.append(percent);
      marker.replaceChildren(grid, caption);
    }
    const { columns, rows } = densityBands.find(band => width >= band.min);
    const capacity = columns * rows;
    const grid = marker.querySelector(".scene-brick-grid");
    if (grid.childElementCount !== capacity) {
      while (grid.childElementCount > capacity) grid.lastElementChild.remove();
      const batch = document.createDocumentFragment();
      for (let i = grid.childElementCount; i < capacity; i++) {
        const cell = document.createElement("i");
        cell.style.setProperty("--brick-color", brickColor(i));
        batch.append(cell);
      }
      grid.append(batch);
      marker._brickSnapshot = null;
    }
    marker.style.setProperty("--brick-cols", columns);
    marker.style.setProperty("--brick-rows", rows);
    marker.classList.toggle("scene-brick-compact", width < 60);
    const state = memory.get(reviewId);
    if (state) paint(marker, state);
    else if (!marker._brickSnapshot || marker._brickSnapshot.count !== (ready ? 100 : 0))
      paint(marker, { count: ready ? 100 : 0, tags: [] });
  }
  function origin(pre) {
    const text = pre?.firstChild;
    if (text?.nodeType !== Node.TEXT_NODE || !pre.clientHeight) return null;
    const rect = pre.getBoundingClientRect();
    const pane = pre.closest(".unit-scene-pane").getBoundingClientRect();
    const top = Math.max(0, rect.top, pane.top),
      bottom = Math.min(innerHeight, rect.bottom, pane.bottom);
    const range = document.createRange();
    const tail = text.data.slice(-3500),
      offset = text.length - tail.length;
    // Cache word offsets, and measure at most eight words per launch.
    if (pre._brickText !== text) {
      pre._brickText = text;
      pre._brickWords = Array.from(tail.matchAll(/[\p{L}\p{N}_#.-]{2,}/gu), (m) => [
        offset + m.index,
        m[0].length,
      ]);
      if (!pre._brickWords.length) {
        pre._brickWords = Array.from(tail.matchAll(/\S/gu), (m) => [offset + m.index, m[0].length]);
      }
    }
    const words = pre._brickWords;
    for (let i = 0; i < 8 && words.length; i++) {
      const [at, length] = words[words.length - 1 - Math.floor(Math.random() * Math.min(words.length, 48))];
      range.setStart(text, at);
      range.setEnd(text, at + length);
      const r = range.getBoundingClientRect();
      if (
        r.width &&
        r.top >= top &&
        r.bottom <= bottom &&
        r.right > rect.left &&
        r.left < Math.min(rect.right, innerWidth)
      )
        return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    }
    return null;
  }
  function titleOrigin(title) {
    const rect = title?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return null;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight ? { x, y } : null;
  }
  function flight(pre, title, marker, label, host, index) {
    const r = marker.getBoundingClientRect();
    const viewport = marker.closest(".st-tl-scroller")?.getBoundingClientRect()
      || marker.closest(".st-tl-viewport")?.getBoundingClientRect();
    const left = Math.max(0, r.left, viewport?.left ?? 0),
      right = Math.min(innerWidth, r.right, viewport?.right ?? innerWidth);
    const top = Math.max(0, r.top, viewport?.top ?? 0),
      bottom = Math.min(innerHeight, r.bottom, viewport?.bottom ?? innerHeight);
    if (right <= left || bottom <= top) return;
    const w = clamp(innerWidth * 0.04, 48, 70),
      h = w * 0.52;
    const head = pre && host.querySelector("#stPlayhead")?.getBoundingClientRect();
    const x = head && head.left >= left && head.left <= right ? head.left : (left + right) / 2;
    const y = top + (bottom - top) * 0.5;
    const start = origin(pre) || titleOrigin(title);
    if (!start) return;
    const brick = document.createElement("i");
    brick.className = "scene-flying-brick";
    brick.dataset.sceneUnit = marker.dataset.sceneMarker;
    brick.setAttribute("aria-hidden", "true");
    const color = brickColor(index);
    brick.style.cssText = `width:${w}px;height:${h}px;--flight-color:${color}`;
    const caption = document.createElement("b");
    caption.textContent = label;
    brick.append(caption);
    const trail = document.createElement("i");
    trail.className = "scene-brick-trail";
    trail.setAttribute("aria-hidden", "true");
    trail.style.setProperty("--flight-color", color);
    host.append(trail, brick);
    const dx = x - start.x,
      dy = y - start.y,
      lift = 40 + Math.random() * 100,
      bend = (Math.random() - 0.5) * 180,
      tilt = (Math.random() - 0.5) * 32;
    function point(t) {
      const u = 1 - t;
      return {
        x: start.x + 3 * u * u * t * (dx * 0.12 + bend) + 3 * u * t * t * (dx * 0.72 - bend) + t * t * t * dx,
        y: start.y + 3 * u * u * t * -lift + 3 * u * t * t * (dy * 0.5 - lift) + t * t * t * dy,
      };
    }
    const frames = [],
      trailFrames = [],
      labelFrames = [];
    // Both ends of the ribbon sample the brick's curve. Once the head lands, the tail catches up.
    const lag = 0.22;
    let previousAngle = 0;
    for (let i = 0; i <= 42; i++) {
      const offset = i / 42,
        phase = offset * (1 + lag),
        t = Math.min(1, phase);
      const head = point(t),
        tail = point(Math.max(0, phase - lag));
      const arrive = clamp((t - 0.86) / 0.14, 0, 1);
      const scale = (0.7 + 0.3 * Math.min(1, t * 5)) * (1 - 0.64 * arrive);
      const opacity = Math.min(1, t * 9) * (1 - arrive);
      frames.push({
        offset,
        transform: `translate(${head.x - w / 2}px,${head.y - h / 2}px) rotate(${tilt * Math.sin(Math.PI * t)}deg) scale(${scale})`,
        opacity,
      });
      const remaining = Math.hypot(x - head.x, y - head.y);
      labelFrames.push({ offset, opacity: Math.min(1 - arrive, clamp((remaining - h * 0.9) / h, 0, 1)) });
      const vx = head.x - tail.x,
        vy = head.y - tail.y;
      const length = Math.hypot(vx, vy);
      let angle = length > 0.1 ? (Math.atan2(vy, vx) * 180) / Math.PI : previousAngle;
      // Unwrap the tangent for smooth interpolation across the +/-180 degree boundary.
      angle = previousAngle + (((angle - previousAngle + 540) % 360) - 180);
      previousAngle = angle;
      trailFrames.push({
        offset,
        transform: `translate(${tail.x}px,${tail.y - 4}px) rotate(${angle}deg) scale(${length / 100},${0.48 + 0.52 * Math.sin(Math.PI * t)})`,
        opacity: Math.min(1, t * 8) * clamp((1 + lag - phase) / lag, 0, 1),
      });
    }
    const timing = { duration: 620, easing: "linear", fill: "both" };
    const effects = [
      trail.animate(trailFrames, timing),
      caption.animate(labelFrames, timing),
      brick.animate(frames, timing),
    ];
    return {
      anim: effects[2],
      remove() {
        for (const effect of effects) effect.cancel();
        trail.remove();
        brick.remove();
      },
    };
  }
  function attach(ctx) {
    const id = ctx.target.reviewId;
    const host = ctx.panel?.closest("dialog") || document.body;
    const flightLimit = ctx.panel ? 10 : 5;
    const launchInterval = ctx.panel ? 65 : 115;
    const flights = new Set();
    const pulses = new Set();
    let timer,
      running = false,
      serial = 0;
    const walls = () =>
      [...host.querySelectorAll("[data-scene-review]")].filter(
        (m) => m.dataset.sceneReview === id && m.dataset.sceneMarker === ctx.target.unitId,
      );
    function publish(work) {
      memory.set(id, work);
      for (const m of walls()) paint(m, work);
    }
    function clearFlights() {
      clearTimeout(timer);
      timer = 0;
      for (const f of flights) {
        f.remove();
      }
      flights.clear();
      for (const pulse of pulses) pulse.cancel();
      pulses.clear();
    }
    function tick() {
      timer = 0;
      if (!running || document.hidden || ctx.panel?.hidden || !motionEnabled()) return;
      const pre = ctx.panel?.querySelector("pre") || null;
      const tags = memory.get(id)?.tags;
      if (tags?.length && !pre?.hidden && flights.size < flightLimit && (ctx.canFly?.() ?? true)) {
        const title = host === document.body
          ? document.querySelector('#stRightTabs [data-right-tab="scene"]')
          : ctx.panel?.querySelector("header strong");
        const all = walls();
        const atPlayhead = all.findIndex((m) => Number(m.dataset.start) <= Studio.S.time && Studio.S.time < Number(m.dataset.end));
        if (atPlayhead > 0) all.unshift(...all.splice(atPlayhead, 1));
        for (const marker of all) {
          const f = flight(pre, title, marker, tags[serial % tags.length], host, serial++);
          if (!f) continue;
          flights.add(f);
          f.anim.onfinish = () => {
            flights.delete(f);
            f.remove();
            if (!marker.isConnected) return;
            const pulse = marker.animate([{ filter: "brightness(1.55)" }, { filter: "brightness(1)" }], 140);
            pulses.add(pulse);
            pulse.onfinish = () => pulses.delete(pulse);
          };
          break;
        }
      }
      timer = setTimeout(tick, launchInterval + Math.random() * 35);
    }
    function refreshMotion() {
      clearFlights();
      if (running) tick();
    }
    const visibility = new MutationObserver(refreshMotion);
    if (ctx.panel) visibility.observe(ctx.panel, { attributes: true, attributeFilter: ["hidden"] });
    document.addEventListener("visibilitychange", refreshMotion);
    motionListeners.add(refreshMotion);
    return {
      progress(code, phase = "") {
        if (phase === "render") publish({ count: 100, tags: ["渲染"], label: "渲染中" });
        else publish(readWork(code));
        if (!running) {
          running = true;
          if (ctx.panel) tick();
          else timer = setTimeout(tick, launchInterval);
        }
      },
      complete() {
        running = false;
        clearFlights();
        publish({ count: 100, tags: [] });
      },
      pause(label) {
        running = false;
        clearFlights();
        if (label) publish({ count: memory.get(id)?.count || 0, tags: [], label });
      },
      dispose() {
        running = false;
        clearFlights();
        visibility.disconnect();
        document.removeEventListener("visibilitychange", refreshMotion);
        motionListeners.delete(refreshMotion);
      },
    };
  }
  Studio.sceneBricks = { setup, attach, bindToggle };
})();
