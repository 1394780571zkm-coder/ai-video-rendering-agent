(() => {
  const lockedMotion = Object.freeze({
    syncStartAt: 0.16,
    syncPushDuration: 0.5,
    syncSettleAt: 0.66,
    syncSettleDuration: 0.2,
  });

  window.FocusShutterMotionTemplate = Object.freeze({
    settings: lockedMotion,
    apply({ gsap, timelineId = "focus-shutter" } = {}) {
      if (!gsap) {
        throw new Error("挡板运动模板需要已经本地加载的 GSAP。");
      }

      const tl = gsap.timeline({ paused: true });
      tl.addLabel("同步聚焦开始", lockedMotion.syncStartAt)
        .fromTo(
          "#subject-wrap",
          { y: 96, scale: 0.76, opacity: 0 },
          {
            y: -8,
            scale: 1.045,
            opacity: 1,
            duration: lockedMotion.syncPushDuration,
            ease: "power4.out",
          },
          "同步聚焦开始",
        )
        .fromTo(
          "#shutter-top",
          { yPercent: -102 },
          {
            yPercent: -28.8,
            duration: lockedMotion.syncPushDuration,
            ease: "power4.out",
          },
          "同步聚焦开始",
        )
        .fromTo(
          "#shutter-bottom",
          { yPercent: 102 },
          {
            yPercent: 28.8,
            duration: lockedMotion.syncPushDuration,
            ease: "power4.out",
          },
          "同步聚焦开始",
        )
        .addLabel("共同回弹落位", lockedMotion.syncSettleAt)
        .to(
          "#subject-wrap",
          {
            y: 0,
            scale: 1,
            duration: lockedMotion.syncSettleDuration,
            ease: "sine.inOut",
          },
          "共同回弹落位",
        )
        .to(
          "#shutter-top",
          {
            yPercent: -34.2,
            duration: lockedMotion.syncSettleDuration,
            ease: "sine.inOut",
          },
          "共同回弹落位",
        )
        .to(
          "#shutter-bottom",
          {
            yPercent: 34.2,
            duration: lockedMotion.syncSettleDuration,
            ease: "sine.inOut",
          },
          "共同回弹落位",
        );

      window.__timelines = window.__timelines || {};
      window.__timelines[timelineId] = tl;
      return tl;
    },
  });
})();
