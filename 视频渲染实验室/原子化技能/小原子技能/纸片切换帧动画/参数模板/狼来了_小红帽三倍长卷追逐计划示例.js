(() => {
  "use strict";

  const frames = (folder, count) => Object.freeze(
    Array.from({ length: count }, (_, index) =>
      `./assets/chase/${folder}/frame-${String(index + 1).padStart(2, "0")}.png`),
  );

  window.PAPER_CHASE_PLAN = Object.freeze({
    compositionId: "paper-stop-motion-chase",
    name: "狼来了·小红帽三倍长卷追逐戏",
    canvas: Object.freeze({ width: 1920, height: 1080, fps: 30 }),
    durationFrames: 480,
    audio: Object.freeze({ enabled: false }),
    timing: Object.freeze({
      approachStartFrame: 18,
      reactionStartFrame: 132,
      chaseStartFrame: 156,
      chaseEndFrame: 480,
      runHoldFrames: 3,
      approachHoldFrames: 6,
    }),
    shots: Object.freeze([
      Object.freeze({ id: "wide-opening", kind: "wide", startFrame: 156, endFrame: 204 }),
      Object.freeze({ id: "wolf-head", kind: "wolf-head", startFrame: 204, endFrame: 240 }),
      Object.freeze({ id: "wolf-feet", kind: "wolf-feet", startFrame: 240, endFrame: 276 }),
      Object.freeze({ id: "redhood-face", kind: "redhood-face", startFrame: 276, endFrame: 318 }),
      Object.freeze({ id: "redhood-legs", kind: "redhood-legs", startFrame: 318, endFrame: 354 }),
      Object.freeze({ id: "wide-finish", kind: "wide", startFrame: 354, endFrame: 480 }),
    ]),
    panorama: Object.freeze({
      src: "./assets/chase/background/forest-panorama-3x.png",
      width: 5760,
      height: 1080,
      fromX: 0,
      toX: -3520,
    }),
    camera: Object.freeze({
      transitionFrames: 8,
      returnFrames: 8,
      focuses: Object.freeze({
        "wolf-head": Object.freeze({
          actor: "wolf", actorOffsetX: 381, stageY: 547,
          screenX: 960, screenY: 500, scale: 2.3,
        }),
        "wolf-feet": Object.freeze({
          actor: "wolf", actorOffsetX: 250, stageY: 800,
          screenX: 960, screenY: 600, scale: 2.2,
        }),
        "redhood-face": Object.freeze({
          actor: "redhood", actorOffsetX: 279, stageY: 552,
          screenX: 960, screenY: 500, scale: 2.5,
        }),
        "redhood-legs": Object.freeze({
          actor: "redhood", actorOffsetX: 231, stageY: 822,
          screenX: 960, screenY: 520, scale: 2.2,
        }),
      }),
    }),
    originals: Object.freeze({
      redhood: "./assets/stage-demo/wolf/layers/actor-redhood.png",
      wolf: "./assets/stage-demo/wolf/layers/actor-wolf.png",
      foreground: "./assets/stage-demo/wolf/layers/foreground-ferns.png",
    }),
    sprites: Object.freeze({
      redhoodReaction: frames("redhood/frames/reaction", 4),
      redhoodRun: frames("redhood/frames/run", 10),
      wolfRun: frames("wolf/frames/run", 10),
    }),
  });
})();
