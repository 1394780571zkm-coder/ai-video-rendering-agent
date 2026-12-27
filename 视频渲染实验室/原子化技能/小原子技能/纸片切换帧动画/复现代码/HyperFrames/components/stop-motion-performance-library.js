(() => {
  "use strict";

  const ROCK_POSES = Object.freeze([
    Object.freeze({ x: -4, y: 0, rotation: -0.7 }),
    Object.freeze({ x: 4, y: -7, rotation: 0.8 }),
    Object.freeze({ x: 8, y: -3, rotation: 0.35 }),
    Object.freeze({ x: 1, y: 3, rotation: -0.45 }),
    Object.freeze({ x: -7, y: -5, rotation: -0.9 }),
    Object.freeze({ x: -1, y: -1, rotation: 0.3 }),
  ]);

  const DISCUSSION_POSES = Object.freeze([
    Object.freeze({ x: -7, y: 0, rotation: -1.2 }),
    Object.freeze({ x: 5, y: -9, rotation: 0.8 }),
    Object.freeze({ x: 11, y: -3, rotation: 1.15 }),
    Object.freeze({ x: 2, y: 4, rotation: -0.4 }),
    Object.freeze({ x: -9, y: -6, rotation: -1.05 }),
  ]);

  const GAIT_Y = Object.freeze([0, -10, 3, -7, 1, -5]);
  const GAIT_ROTATION = Object.freeze([-2.4, 2.1, -1.45, 1.75, -0.8, 0.65]);

  function seconds(frame, fps) {
    return frame / fps;
  }

  function targetIds(event) {
    return event.targets || (event.target ? [event.target] : []);
  }

  function assertEntity(runtime, id) {
    const entity = runtime.entities[id];
    if (!entity) throw new Error(`定格事件引用了不存在的实体: ${id}`);
    return entity;
  }

  function eventHoldFrames(event) {
    const value = event.holdFrames ?? 6;
    if (!Number.isInteger(value) || value < 1) {
      throw new Error(`${event.type} 的 holdFrames 必须是大于等于1的整数`);
    }
    return value;
  }

  function initialize(runtime) {
    Object.values(runtime.entities).forEach((entity) => {
      Object.values(entity.channels).forEach((channel) => {
        gsap.set(channel, { x: 0, y: 0, rotation: 0, scale: 1, autoAlpha: 1 });
      });
    });
  }

  function prime(runtime, events) {
    const firstMovementByTarget = new Map();
    [...events]
      .filter((event) => ["stepped_traverse", "enter_wobble", "exit_wobble"].includes(event.type))
      .sort((a, b) => a.startFrame - b.startFrame)
      .forEach((event) => {
        if (!firstMovementByTarget.has(event.target)) firstMovementByTarget.set(event.target, event);
      });

    firstMovementByTarget.forEach((event, target) => {
      const channel = assertEntity(runtime, target).channels.entrance;
      const from = event.from || { x: event.type === "exit_wobble" ? 0 : -480, y: 0 };
      gsap.set(channel, {
        x: from.x,
        y: from.y,
        rotation: event.type === "exit_wobble" ? 0 : GAIT_ROTATION[0],
        autoAlpha: event.type === "enter_wobble" ? 0 : 1,
      });
    });

    events
      .filter((event) => ["idle_rock", "ensemble_discussion"].includes(event.type) && event.startFrame === 0)
      .forEach((event) => {
        const pattern = event.type === "ensemble_discussion" ? DISCUSSION_POSES : ROCK_POSES;
        const intensity = event.intensity ?? 1;
        targetIds(event).forEach((id, targetIndex) => {
          const pose = pattern[(targetIndex * 2) % pattern.length];
          gsap.set(assertEntity(runtime, id).channels.idle, {
            x: pose.x * intensity,
            y: pose.y * intensity,
            rotation: pose.rotation * intensity,
          });
        });
      });
  }

  function addHeldRock(tl, runtime, event, pattern) {
    const fps = runtime.canvas.fps;
    const hold = eventHoldFrames(event);
    const steps = Math.ceil(event.durationFrames / hold);
    const intensity = event.intensity ?? 1;
    targetIds(event).forEach((id, targetIndex) => {
      const channel = assertEntity(runtime, id).channels.idle;
      for (let step = 0; step <= steps; step += 1) {
        const pose = pattern[(step + targetIndex * 2) % pattern.length];
        const frame = Math.min(event.startFrame + step * hold, event.startFrame + event.durationFrames);
        tl.set(channel, {
          x: pose.x * intensity,
          y: pose.y * intensity,
          rotation: pose.rotation * intensity,
        }, seconds(frame, fps));
      }
    });
  }

  function addSteppedTraverse(tl, runtime, event) {
    const entity = assertEntity(runtime, event.target);
    const channel = entity.channels.entrance;
    const fps = runtime.canvas.fps;
    const hold = eventHoldFrames(event);
    const steps = Math.max(2, Math.ceil(event.durationFrames / hold));
    const from = event.from || { x: -480, y: 0 };
    const to = event.to || { x: 0, y: 0 };

    tl.set(channel, {
      x: from.x,
      y: from.y,
      rotation: GAIT_ROTATION[0],
      autoAlpha: 1,
    }, seconds(event.startFrame, fps));

    for (let step = 0; step <= steps; step += 1) {
      const linear = step / steps;
      const progress = 1 - ((1 - linear) * (1 - linear));
      const frame = Math.min(event.startFrame + step * hold, event.startFrame + event.durationFrames);
      const atEnd = step === steps;
      tl.set(channel, {
        x: from.x + ((to.x - from.x) * progress),
        y: atEnd ? to.y : from.y + ((to.y - from.y) * progress) + GAIT_Y[step % GAIT_Y.length],
        rotation: atEnd ? 0 : GAIT_ROTATION[step % GAIT_ROTATION.length],
        autoAlpha: 1,
      }, seconds(frame, fps));
    }
  }

  function addExit(tl, runtime, event) {
    const reversed = {
      ...event,
      from: event.from || { x: 0, y: 0 },
      to: event.to || { x: 520, y: 20 },
    };
    addSteppedTraverse(tl, runtime, reversed);
    const fps = runtime.canvas.fps;
    tl.set(assertEntity(runtime, event.target).channels.entrance, { autoAlpha: 0 },
      seconds(event.startFrame + event.durationFrames, fps));
  }

  function addReaction(tl, runtime, event) {
    const fps = runtime.canvas.fps;
    const hold = eventHoldFrames(event);
    const direction = event.direction === "left" ? -1 : 1;
    targetIds(event).forEach((id, index) => {
      const channel = assertEntity(runtime, id).channels.emphasis;
      const at = (frame) => seconds(event.startFrame + frame, fps);
      tl.set(channel, { x: 0, y: 0, rotation: 0, scale: 1 }, at(0));
      tl.set(channel, { x: 8 * direction, y: -9, rotation: 1.7 * direction, scale: 1.015 }, at(hold + index));
      tl.set(channel, { x: -3 * direction, y: 2, rotation: -0.7 * direction, scale: 1 }, at(hold * 2 + index));
      tl.set(channel, { x: 0, y: 0, rotation: 0, scale: 1 }, at(event.durationFrames));
    });
  }

  function addPointBeat(tl, runtime, event) {
    const fps = runtime.canvas.fps;
    const channel = assertEntity(runtime, event.target).channels.emphasis;
    const start = seconds(event.startFrame, fps);
    const end = seconds(event.startFrame + event.durationFrames, fps);
    tl.set(channel, { scale: 1, y: 0, rotation: 0 }, start);
    tl.set(channel, { scale: 1.045, y: -10, rotation: -1.1 }, start + eventHoldFrames(event) / fps);
    tl.set(channel, { scale: 1, y: 0, rotation: 0 }, end);
  }

  function addEvent(tl, runtime, event) {
    switch (event.type) {
      case "idle_rock":
        addHeldRock(tl, runtime, event, ROCK_POSES);
        break;
      case "ensemble_discussion":
        addHeldRock(tl, runtime, event, DISCUSSION_POSES);
        break;
      case "stepped_traverse":
        addSteppedTraverse(tl, runtime, event);
        break;
      case "enter_wobble":
        addSteppedTraverse(tl, runtime, event);
        break;
      case "exit_wobble":
        addExit(tl, runtime, event);
        break;
      case "reaction_turn":
        addReaction(tl, runtime, event);
        break;
      case "point_beat":
        addPointBeat(tl, runtime, event);
        break;
      default:
        break;
    }
  }

  window.StopMotionPerformance = Object.freeze({ initialize, prime, addEvent });
})();
