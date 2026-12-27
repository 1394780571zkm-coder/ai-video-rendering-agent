(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  function targetScreenPoint(runtime, event) {
    if (!event.target || !runtime.entities[event.target]) {
      throw new Error(`${event.type} 缺少有效 target`);
    }
    if (!event.screen || !Number.isFinite(event.screen.x) || !Number.isFinite(event.screen.y)) {
      throw new Error(`${event.type} 必须为目标 ${event.target} 提供 screen.x/screen.y`);
    }
    return {
      x: event.screen.x * runtime.canvas.width,
      y: event.screen.y * runtime.canvas.height,
    };
  }

  function mountSpotlight(runtime, event, index) {
    const { width, height } = runtime.canvas;
    const point = targetScreenPoint(runtime, event);
    const root = document.createElement("div");
    root.id = `spotlight-${index}`;
    root.className = "stage-effect spotlight-effect";

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));

    const defs = document.createElementNS(SVG_NS, "defs");
    const mask = document.createElementNS(SVG_NS, "mask");
    mask.id = `spotlight-mask-${index}`;
    const white = document.createElementNS(SVG_NS, "rect");
    white.setAttribute("width", String(width));
    white.setAttribute("height", String(height));
    white.setAttribute("fill", "white");
    const aperture = document.createElementNS(SVG_NS, "circle");
    aperture.id = `spotlight-aperture-${index}`;
    aperture.setAttribute("cx", String(point.x));
    aperture.setAttribute("cy", String(point.y));
    aperture.setAttribute("r", "0");
    aperture.setAttribute("fill", "black");
    mask.append(white, aperture);
    defs.appendChild(mask);

    const dimmer = document.createElementNS(SVG_NS, "rect");
    dimmer.setAttribute("width", String(width));
    dimmer.setAttribute("height", String(height));
    dimmer.setAttribute("fill", `rgba(8, 12, 10, ${event.dim ?? 0.55})`);
    dimmer.setAttribute("mask", `url(#spotlight-mask-${index})`);
    svg.append(defs, dimmer);
    root.appendChild(svg);
    runtime.effectsLayer.appendChild(root);
    return { root, aperture };
  }

  function addSpotlight(tl, runtime, event, index) {
    const fps = runtime.canvas.fps;
    const { root, aperture } = mountSpotlight(runtime, event, index);
    const start = event.startFrame / fps;
    const duration = event.durationFrames / fps;
    const edge = Math.min(10 / fps, duration * 0.3);
    tl.set(root, { autoAlpha: 0 }, 0);
    tl.set(root, { autoAlpha: 1 }, start);
    tl.to(aperture, {
      attr: { r: event.radius || 210 },
      duration: edge,
      ease: "power3.out",
    }, start);
    tl.to(aperture, {
      attr: { r: 0 },
      duration: edge,
      ease: "power3.in",
    }, start + duration - edge);
    tl.set(root, { autoAlpha: 0 }, start + duration);
  }

  function mountBurst(runtime, event, index) {
    const point = targetScreenPoint(runtime, event);
    const root = document.createElement("div");
    root.id = `burst-${index}`;
    root.className = "stage-effect burst-effect";
    root.style.left = `${point.x}px`;
    root.style.top = `${point.y}px`;
    const marks = [];
    for (let ray = 0; ray < 12; ray += 1) {
      const spoke = document.createElement("div");
      spoke.className = "burst-spoke";
      spoke.style.transform = `rotate(${ray * 30}deg) translateY(-${event.radius || 176}px)`;
      const mark = document.createElement("div");
      mark.className = "burst-mark";
      mark.style.background = event.color || "#f3d548";
      spoke.appendChild(mark);
      root.appendChild(spoke);
      marks.push(mark);
    }
    runtime.effectsLayer.appendChild(root);
    return { root, marks };
  }

  function addBurst(tl, runtime, event, index) {
    const fps = runtime.canvas.fps;
    const { root, marks } = mountBurst(runtime, event, index);
    const start = event.startFrame / fps;
    const duration = event.durationFrames / fps;
    tl.set(root, { autoAlpha: 0 }, 0);
    tl.set(root, { autoAlpha: 1 }, start);
    tl.set(marks, { scaleY: 0.15, autoAlpha: 0 }, start);
    tl.to(marks, { scaleY: 1, autoAlpha: 1, duration: Math.min(0.32, duration * 0.45), ease: "power3.out", stagger: 0.012 }, start);
    tl.to(marks, { scaleY: 0.35, autoAlpha: 0, duration: Math.min(0.24, duration * 0.3), ease: "power3.in" }, start + duration - Math.min(0.24, duration * 0.3));
    tl.set(root, { autoAlpha: 0 }, start + duration);
  }

  function mountSymbol(runtime, event, index) {
    const point = targetScreenPoint(runtime, event);
    const root = document.createElement("div");
    root.id = `reaction-symbol-${index}`;
    root.className = "stage-effect reaction-symbol";
    root.textContent = event.symbol || "?";
    root.style.left = `${point.x}px`;
    root.style.top = `${point.y}px`;
    root.style.color = event.color || "#f0d861";
    runtime.effectsLayer.appendChild(root);
    return root;
  }

  function addSymbol(tl, runtime, event, index) {
    const fps = runtime.canvas.fps;
    const root = mountSymbol(runtime, event, index);
    const start = event.startFrame / fps;
    const duration = event.durationFrames / fps;
    tl.set(root, { autoAlpha: 0, scale: 0.4, y: 28, rotation: -8 }, 0);
    tl.to(root, { autoAlpha: 1, scale: 1, y: 0, rotation: 0, duration: Math.min(0.32, duration * 0.4), ease: "power3.out" }, start);
    tl.to(root, { autoAlpha: 0, scale: 0.82, y: -16, duration: Math.min(0.24, duration * 0.3), ease: "power2.in" }, start + duration - Math.min(0.24, duration * 0.3));
  }

  function addEvent(tl, runtime, event, index) {
    if (event.type === "spotlight") addSpotlight(tl, runtime, event, index);
    if (event.type === "burst") addBurst(tl, runtime, event, index);
    if (event.type === "reaction_symbol") addSymbol(tl, runtime, event, index);
  }

  window.StageEffects = Object.freeze({ addEvent });
})();
