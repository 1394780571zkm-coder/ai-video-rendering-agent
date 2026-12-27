(() => {
  "use strict";

  function applyCamera(runtime, camera) {
    runtime.world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  }

  function create(runtime) {
    const camera = { x: 0, y: 0, scale: 1 };
    applyCamera(runtime, camera);
    return camera;
  }

  function focusValues(runtime, event) {
    const entity = runtime.entities[event.target];
    if (!entity) throw new Error(`运镜目标不存在: ${event.target}`);
    const { width, height } = runtime.canvas;
    const bbox = entity.item.bbox;
    const offset = event.targetOffset || { x: 0, y: 0 };
    const worldX = ((bbox[0] + bbox[2]) / 2) * width + offset.x;
    const worldY = ((bbox[1] + bbox[3]) / 2) * height + offset.y;
    const desiredX = (event.screen?.x ?? 0.5) * width;
    const desiredY = (event.screen?.y ?? 0.5) * height;
    const scale = event.scale || 1.25;
    return {
      scale,
      x: desiredX - (width / 2) - ((worldX - (width / 2)) * scale),
      y: desiredY - (height / 2) - ((worldY - (height / 2)) * scale),
    };
  }

  function addEvent(tl, runtime, camera, event) {
    const fps = runtime.canvas.fps;
    const start = event.startFrame / fps;
    const duration = event.durationFrames / fps;
    if (event.type === "camera_focus") {
      tl.to(camera, {
        ...focusValues(runtime, event),
        duration,
        ease: "power3.inOut",
        onUpdate: () => applyCamera(runtime, camera),
      }, start);
    }
    if (event.type === "camera_reset") {
      tl.to(camera, {
        x: 0,
        y: 0,
        scale: 1,
        duration,
        ease: "power3.inOut",
        onUpdate: () => applyCamera(runtime, camera),
      }, start);
    }
  }

  window.StageCamera = Object.freeze({ create, addEvent });
})();
