(function registerSplitCaptionImageTemplate(global) {
  const LOWER_START_SCALE = 1.02;
  const LOWER_END_SCALE = 1.06;
  const LOWER_FIXED_Y = -7.2;
  const UPPER_START_SCALE = 1.18;
  const UPPER_END_SCALE = 1.23;
  const TEXT_START_SECONDS = 0.55;

  function mount({ compositionId, rootId }) {
    const root = document.getElementById(rootId);
    if (!root) throw new Error(`找不到组合根节点：${rootId}`);

    const defaults = {
      upperImage: "assets/images/IMG-01_上区.jpg",
      lowerImage: "assets/images/IMG-01_下区.jpg",
      line1: "真正的速度不是一味冲刺",
      line2: "耐力来自稳定的节奏",
      lineCount: 2,
      durationSeconds: 9.35,
      charInterval: 0.17,
      holdPerChar: 0.27,
    };
    const variables = {
      ...defaults,
      ...(global.__hyperframes?.getVariables?.() || {}),
    };

    root.querySelectorAll(".clip").forEach((element) => {
      element.setAttribute("data-duration", String(variables.durationSeconds));
    });

    const lines = [String(variables.line1 || "").trim(), String(variables.line2 || "").trim()]
      .slice(0, Number(variables.lineCount) || 1);
    if (!lines[0]) throw new Error("第一行显示文字不能为空。");
    if (!lines[1]) document.getElementById("split-row-2").style.display = "none";

    const lowerImage = document.getElementById("split-lower-image");
    const upperImage = document.getElementById("split-upper-image");
    lowerImage.src = variables.lowerImage;
    upperImage.src = variables.upperImage;

    const timeline = gsap.timeline({ paused: true });

    timeline.fromTo(
      lowerImage,
      { opacity: 0 },
      { opacity: 1, duration: 0.55, ease: "power2.out" },
      0,
    );
    timeline.fromTo(
      lowerImage,
      { scale: LOWER_START_SCALE, y: LOWER_FIXED_Y },
      {
        scale: LOWER_END_SCALE,
        y: LOWER_FIXED_Y,
        duration: variables.durationSeconds,
        ease: "sine.inOut",
      },
      0,
    );
    timeline.fromTo(
      upperImage,
      { opacity: 0 },
      { opacity: 0.96, duration: 0.55, ease: "power2.out" },
      0,
    );
    timeline.fromTo(
      upperImage,
      { scale: UPPER_START_SCALE },
      {
        scale: UPPER_END_SCALE,
        duration: variables.durationSeconds,
        ease: "sine.inOut",
      },
      0,
    );
    timeline.to(
      "#split-divider",
      { scaleX: 1, duration: 0.9, ease: "power4.out" },
      0.22,
    );

    let cursor = TEXT_START_SECONDS;
    lines.forEach((line, index) => {
      const metalTitle = document.getElementById(`split-metal-line-${index + 1}`);
      metalTitle.alt = line;
      const duration = [...line].filter((character) => !/\s/u.test(character)).length
        * Number(variables.charInterval);
      timeline.fromTo(
        metalTitle,
        { clipPath: "inset(0 100% 0 0)", y: 8 },
        {
          clipPath: "inset(0 0% 0 0)",
          y: 0,
          duration,
          ease: `steps(${Math.max(1, [...line].length)})`,
        },
        cursor,
      );
      cursor += duration;
    });

    return timeline;
  }

  global.SplitCaptionImageTemplate = Object.freeze({ mount });
})(window);
