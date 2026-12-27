(() => {
  "use strict";

  function stateConfig(entity, stateId) {
    return (entity.item.states || []).find((state) => state.id === stateId);
  }

  function createMask(entity, state, owner, eventId) {
    const mask = document.createElement("div");
    mask.id = `${eventId}-${owner}-mask`;
    mask.className = "stage-paper-mask";
    mask.style.webkitMaskImage = `url("${state.src}")`;
    mask.style.maskImage = `url("${state.src}")`;
    return mask;
  }

  function mount(runtime, event, index) {
    const entity = runtime.entities[event.target];
    if (!entity) throw new Error(`状态切换目标不存在: ${event.target}`);
    const fromState = stateConfig(entity, event.fromState);
    const toState = stateConfig(entity, event.toState);
    if (!fromState || !toState) {
      throw new Error(`${event.target} 缺少状态 ${event.fromState} 或 ${event.toState}`);
    }

    const eventId = `paper-state-switch-${index}`;
    const root = document.createElement("div");
    root.id = eventId;
    root.className = "stage-paper-transition";
    const fromMask = createMask(entity, fromState, "from", eventId);
    const toMask = createMask(entity, toState, "to", eventId);
    const [left, top, right, bottom] = entity.item.bbox;
    const box = {
      left: left * runtime.canvas.width,
      top: top * runtime.canvas.height,
      width: (right - left) * runtime.canvas.width,
      height: (bottom - top) * runtime.canvas.height,
    };

    const frames = [];
    for (let frameIndex = 0; frameIndex < 16; frameIndex += 1) {
      const frame = document.createElement("div");
      frame.id = `${eventId}-frame-${String(frameIndex).padStart(3, "0")}`;
      frame.className = "stage-paper-frame";
      const paper = document.createElement("img");
      paper.src = `${runtime.paperSequencePath}/frame-${String(frameIndex).padStart(3, "0")}.png`;
      paper.alt = "";
      paper.draggable = false;
      paper.style.left = `${box.left}px`;
      paper.style.top = `${box.top}px`;
      paper.style.width = `${box.width}px`;
      paper.style.height = `${box.height}px`;
      frame.appendChild(paper);
      (frameIndex < 8 ? fromMask : toMask).appendChild(frame);
      frames.push(frame);
    }

    root.append(fromMask, toMask);
    entity.transitionHost.appendChild(root);
    return {
      root,
      fromMask,
      toMask,
      frames,
      fromNode: entity.states[event.fromState],
      toNode: entity.states[event.toState],
    };
  }

  function addEvent(tl, runtime, event, index) {
    if (event.type !== "state_switch") return;
    const fps = runtime.canvas.fps;
    const instance = mount(runtime, event, index);
    const start = event.startFrame / fps;
    const durationFrames = event.durationFrames || 15;
    const splitFrame = durationFrames / 2;
    const at = (frame) => start + frame / fps;

    tl.set(instance.root, { autoAlpha: 0 }, 0);
    tl.set(instance.frames, { autoAlpha: 0 }, 0);
    tl.set(instance.fromMask, { autoAlpha: 1 }, start);
    tl.set(instance.toMask, { autoAlpha: 0 }, start);
    tl.set(instance.root, { autoAlpha: 1 }, start);
    tl.set(instance.fromNode, { autoAlpha: 1 }, start);
    tl.set(instance.toNode, { autoAlpha: 0 }, start);

    instance.frames.forEach((frame, frameIndex) => {
      const showFrame = frameIndex * (durationFrames / 16);
      const hideFrame = (frameIndex + 1) * (durationFrames / 16);
      tl.set(frame, { autoAlpha: 1 }, at(showFrame));
      tl.set(frame, { autoAlpha: 0 }, at(hideFrame));
    });

    tl.set(instance.fromNode, { autoAlpha: 0 }, at(splitFrame));
    tl.set(instance.toNode, { autoAlpha: 1 }, at(splitFrame));
    tl.set(instance.fromMask, { autoAlpha: 0 }, at(splitFrame));
    tl.set(instance.toMask, { autoAlpha: 1 }, at(splitFrame));
    tl.set(instance.root, { autoAlpha: 0 }, at(durationFrames));
  }

  window.PaperStateSwitch = Object.freeze({ addEvent });
})();
