(() => {
  "use strict";

  const GAIT_Y = Object.freeze([0, -12, -24, -9, 3, -14, -27, -11, 2, -7]);
  const GAIT_R = Object.freeze([-1.6, 0.8, 2.0, 0.4, -1.1, -2.0, -0.2, 1.7, 0.6, -1.0]);

  function at(frame, fps) {
    return frame / fps;
  }

  function node(tag, className, id) {
    const value = document.createElement(tag);
    if (className) value.className = className;
    if (id) value.id = id;
    return value;
  }

  function image(src, className, alt = "") {
    const value = node("img", className);
    value.src = src;
    value.alt = alt;
    value.draggable = false;
    value.decoding = "sync";
    return value;
  }

  function sprite(parent, id, files, className = "") {
    const root = node("div", `chase-sprite ${className}`.trim(), id);
    const frameNodes = files.map((file, index) => {
      const frame = image(file, "chase-sprite-frame", `${id} ${index + 1}`);
      frame.dataset.frameIndex = String(index);
      root.appendChild(frame);
      return frame;
    });
    parent.appendChild(root);
    return Object.freeze({ root, frames: Object.freeze(frameNodes), files });
  }

  function mount(plan) {
    const stage = document.getElementById("paper-chase-clip");
    const cameraLayer = node("div", "chase-camera", "chase-camera");
    cameraLayer.dataset.layoutAllowOverflow = "true";
    stage.appendChild(cameraLayer);

    const panorama = image(plan.panorama.src, "panorama-image", "三倍长卷森林");
    panorama.id = "forest-panorama";
    panorama.dataset.layoutAllowOverflow = "true";
    cameraLayer.appendChild(panorama);

    const foregroundWorld = node("div", "foreground-world", "foreground-world");
    foregroundWorld.dataset.layoutAllowOverflow = "true";
    for (let index = 0; index < 3; index += 1) {
      const tile = image(plan.originals.foreground, "foreground-tile", "前景蕨叶");
      tile.style.left = `${index * 1920}px`;
      if (index === 1) tile.style.transform = "scaleX(-1)";
      foregroundWorld.appendChild(tile);
    }
    cameraLayer.appendChild(foregroundWorld);

    const approach = node("div", "actor-layer", "approach-actors");
    const approachWolf = image(plan.originals.wolf, "registered-actor", "逐格靠近的大灰狼");
    approachWolf.id = "approach-wolf";
    const approachRedhood = image(plan.originals.redhood, "registered-actor", "尚未发现危险的小红帽");
    approachRedhood.id = "approach-redhood";
    approach.append(approachWolf, approachRedhood);
    cameraLayer.appendChild(approach);

    const reactionLayer = node("div", "actor-layer reaction-layer", "reaction-layer");
    const redhoodReaction = sprite(reactionLayer, "redhood-reaction", plan.sprites.redhoodReaction, "redhood-reaction");
    cameraLayer.appendChild(reactionLayer);

    const wideActors = node("div", "actor-layer", "wide-actors");
    const wolfRun = sprite(wideActors, "wolf-run", plan.sprites.wolfRun, "run-actor wolf-run");
    const redhoodRun = sprite(wideActors, "redhood-run", plan.sprites.redhoodRun, "run-actor redhood-run");
    wolfRun.root.dataset.layoutAllowOverflow = "true";
    redhoodRun.root.dataset.layoutAllowOverflow = "true";
    cameraLayer.appendChild(wideActors);

    const fearFlash = node("div", "fear-flash", "fear-flash");
    stage.appendChild(fearFlash);

    return Object.freeze({
      stage,
      cameraLayer,
      panorama,
      foregroundWorld,
      approach,
      approachWolf,
      approachRedhood,
      reactionLayer,
      redhoodReaction,
      wideActors,
      wolfRun,
      redhoodRun,
      fearFlash,
    });
  }

  function showOnly(spriteRuntime, frameIndex) {
    const index = frameIndex % spriteRuntime.files.length;
    spriteRuntime.frames.forEach((frame, framePosition) => {
      gsap.set(frame, { autoAlpha: framePosition === index ? 1 : 0 });
    });
  }

  function setSpriteFrame(timeline, spriteRuntime, frameIndex, time) {
    const index = frameIndex % spriteRuntime.files.length;
    const previous = (index - 1 + spriteRuntime.frames.length) % spriteRuntime.frames.length;
    if (previous !== index) timeline.set(spriteRuntime.frames[previous], { autoAlpha: 0 }, time);
    timeline.set(spriteRuntime.frames[index], { autoAlpha: 1 }, time);
  }

  function addCycle(timeline, spriteRuntime, startFrame, endFrame, holdFrames, fps, offset = 0) {
    for (let frame = startFrame; frame < endFrame; frame += holdFrames) {
      const index = (Math.floor((frame - startFrame) / holdFrames) + offset) % spriteRuntime.files.length;
      setSpriteFrame(timeline, spriteRuntime, index, at(frame, fps));
    }
  }

  function addApproach(timeline, runtime, plan) {
    const { fps } = plan.canvas;
    const { approachStartFrame, reactionStartFrame, approachHoldFrames } = plan.timing;
    const steps = Math.floor((reactionStartFrame - approachStartFrame) / approachHoldFrames);
    for (let step = 0; step <= steps; step += 1) {
      const linear = step / steps;
      const progress = 1 - ((1 - linear) * (1 - linear));
      const frame = Math.min(approachStartFrame + step * approachHoldFrames, reactionStartFrame);
      timeline.set(runtime.approachWolf, {
        x: -270 + 500 * progress,
        y: GAIT_Y[(step * 2) % GAIT_Y.length] * 0.48,
        rotation: GAIT_R[(step * 2) % GAIT_R.length] * 0.65,
      }, at(frame, fps));
      timeline.set(runtime.approachRedhood, {
        x: step % 2 === 0 ? -2 : 3,
        y: step % 2 === 0 ? 0 : -5,
        rotation: step % 2 === 0 ? -0.25 : 0.35,
      }, at(frame, fps));
    }
  }

  function addReaction(timeline, runtime, plan) {
    const { fps } = plan.canvas;
    const start = plan.timing.reactionStartFrame;
    timeline.set(runtime.approachRedhood, { autoAlpha: 0 }, at(start, fps));
    timeline.set(runtime.reactionLayer, { autoAlpha: 1 }, at(start, fps));
    const sequence = [0, 1, 1, 2, 2, 2, 3, 3];
    sequence.forEach((frameIndex, index) => {
      setSpriteFrame(timeline, runtime.redhoodReaction, frameIndex, at(start + index * 3, fps));
    });
    timeline.set(runtime.fearFlash, { autoAlpha: 0.24 }, at(start + 9, fps));
    timeline.set(runtime.fearFlash, { autoAlpha: 0 }, at(start + 12, fps));
  }

  function chasePosition(progress, isRedhood) {
    const exitProgress = Math.max(0, (progress - 0.87) / 0.13);
    const base = isRedhood ? 1045 + 185 * progress : 430 + 300 * progress;
    return base + exitProgress * (isRedhood ? 850 : 930);
  }

  function addWideRun(timeline, runtime, plan) {
    const { fps } = plan.canvas;
    const { chaseStartFrame, chaseEndFrame, runHoldFrames } = plan.timing;
    addCycle(timeline, runtime.redhoodRun, chaseStartFrame, chaseEndFrame, runHoldFrames, fps, 0);
    addCycle(timeline, runtime.wolfRun, chaseStartFrame, chaseEndFrame, runHoldFrames, fps, 5);
    for (let frame = chaseStartFrame; frame < chaseEndFrame; frame += runHoldFrames) {
      const step = Math.floor((frame - chaseStartFrame) / runHoldFrames);
      const progress = (frame - chaseStartFrame) / (chaseEndFrame - chaseStartFrame);
      timeline.set(runtime.redhoodRun.root, {
        x: chasePosition(progress, true),
        y: GAIT_Y[step % GAIT_Y.length],
        rotation: GAIT_R[step % GAIT_R.length] * 0.55,
      }, at(frame, fps));
      timeline.set(runtime.wolfRun.root, {
        x: chasePosition(progress, false),
        y: GAIT_Y[(step + 5) % GAIT_Y.length] * 1.08,
        rotation: GAIT_R[(step + 5) % GAIT_R.length] * 0.7,
      }, at(frame, fps));
    }
  }

  function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
  }

  function cameraPose(plan, shotKind, frame) {
    const focus = plan.camera.focuses[shotKind];
    const chaseFrames = plan.timing.chaseEndFrame - plan.timing.chaseStartFrame;
    const progress = clamp((frame - plan.timing.chaseStartFrame) / chaseFrames, 0, 1);
    const isRedhood = focus.actor === "redhood";
    const targetX = chasePosition(progress, isRedhood) + focus.actorOffsetX;
    const targetY = focus.stageY;
    return Object.freeze({
      x: focus.screenX - targetX * focus.scale,
      y: focus.screenY - targetY * focus.scale,
      scale: focus.scale,
    });
  }

  function addFocusMove(timeline, cameraLayer, plan, shot) {
    const { fps } = plan.canvas;
    const transitionFrames = Math.min(plan.camera.transitionFrames, shot.endFrame - shot.startFrame);
    const transitionEndFrame = shot.startFrame + transitionFrames;
    const transitionPose = cameraPose(plan, shot.kind, transitionEndFrame);
    timeline.to(cameraLayer, {
      ...transitionPose,
      duration: transitionFrames / fps,
      ease: "power3.inOut",
    }, at(shot.startFrame, fps));

    if (transitionEndFrame < shot.endFrame) {
      const endPose = cameraPose(plan, shot.kind, shot.endFrame);
      timeline.to(cameraLayer, {
        ...endPose,
        duration: (shot.endFrame - transitionEndFrame) / fps,
        ease: "none",
      }, at(transitionEndFrame, fps));
    }
  }

  function addCameraAndShots(timeline, runtime, plan) {
    const { fps } = plan.canvas;
    const { chaseStartFrame, chaseEndFrame } = plan.timing;
    timeline.to(runtime.panorama, {
      x: plan.panorama.toX,
      duration: (chaseEndFrame - chaseStartFrame) / fps,
      ease: "none",
    }, at(chaseStartFrame, fps));
    timeline.to(runtime.foregroundWorld, {
      x: plan.panorama.toX * 1.07,
      duration: (chaseEndFrame - chaseStartFrame) / fps,
      ease: "none",
    }, at(chaseStartFrame, fps));
    timeline.set(runtime.foregroundWorld, { autoAlpha: 1 }, at(chaseStartFrame, fps));
    timeline.set(runtime.wideActors, { autoAlpha: 1 }, at(chaseStartFrame, fps));

    const finishShot = plan.shots.find((shot) => shot.id === "wide-finish");
    const returnStartFrame = finishShot.startFrame - plan.camera.returnFrames;
    const focusShots = plan.shots.filter((shot) => shot.kind !== "wide");
    focusShots.forEach((shot, index) => {
      const trackedShot = index === focusShots.length - 1
        ? { ...shot, endFrame: returnStartFrame }
        : shot;
      addFocusMove(timeline, runtime.cameraLayer, plan, trackedShot);
    });

    timeline.to(runtime.cameraLayer, {
      x: 0,
      y: 0,
      scale: 1,
      duration: plan.camera.returnFrames / fps,
      ease: "power3.inOut",
    }, at(returnStartFrame, fps));
  }

  function buildTimeline(runtime, plan) {
    const { fps } = plan.canvas;
    const timeline = gsap.timeline({ paused: true });
    addApproach(timeline, runtime, plan);
    addReaction(timeline, runtime, plan);
    timeline.set(runtime.approach, { autoAlpha: 0 }, at(plan.timing.chaseStartFrame, fps));
    timeline.set(runtime.reactionLayer, { autoAlpha: 0 }, at(plan.timing.chaseStartFrame, fps));
    addWideRun(timeline, runtime, plan);
    addCameraAndShots(timeline, runtime, plan);
    return timeline;
  }

  function prime(runtime, plan) {
    gsap.set(runtime.cameraLayer, { x: 0, y: 0, scale: 1, transformOrigin: "0 0" });
    gsap.set(runtime.panorama, { x: 0 });
    gsap.set(runtime.foregroundWorld, { x: 0 });
    gsap.set(runtime.approach, { autoAlpha: 1 });
    gsap.set(runtime.approachWolf, { x: -270, y: 0, rotation: 0, autoAlpha: 1 });
    gsap.set(runtime.approachRedhood, { x: 0, y: 0, rotation: 0, autoAlpha: 1 });
    gsap.set(runtime.reactionLayer, { autoAlpha: 0 });
    gsap.set(runtime.wideActors, { autoAlpha: 0 });
    gsap.set(runtime.fearFlash, { autoAlpha: 0 });
    showOnly(runtime.redhoodReaction, 0);
    showOnly(runtime.redhoodRun, 0);
    showOnly(runtime.wolfRun, 5);
  }

  window.ChasePerformance = Object.freeze({ mount, buildTimeline, prime });
})();
