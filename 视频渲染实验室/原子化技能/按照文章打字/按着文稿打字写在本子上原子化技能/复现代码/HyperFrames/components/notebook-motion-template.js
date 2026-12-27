(function registerNotebookMotionTemplate(global) {
  "use strict";

  const subject = "#notebook-book";
  const entryAt = 0;
  const floatAt = 1.2;
  const floatHalfCycle = 2.4;

  function apply(timeline, durationSeconds) {
    if (!timeline || typeof timeline.fromTo !== "function") {
      throw new Error("账簿运动模板需要一个有效的 GSAP 时间线。");
    }
    if (!Number.isFinite(Number(durationSeconds)) || Number(durationSeconds) <= 0) {
      throw new Error("账簿运动模板需要大于 0 的总时长。");
    }

    timeline.fromTo(
      subject,
      { y: 110, scale: 0.88, rotationZ: -4, opacity: 0 },
      {
        y: 0,
        scale: 1,
        rotationZ: 0,
        opacity: 1,
        duration: 0.9,
        ease: "expo.out",
      },
      entryAt,
    );

    const repeat = Math.max(
      0,
      Math.floor((Number(durationSeconds) - floatAt) / (floatHalfCycle * 2)) - 1,
    );
    timeline.to(
      subject,
      {
        y: -6,
        duration: floatHalfCycle,
        ease: "sine.inOut",
        yoyo: true,
        repeat,
      },
      floatAt,
    );

    return timeline;
  }

  global.NotebookMotionTemplate = Object.freeze({ apply });
})(window);
