(function attachReasoningBoardTemplate(global) {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ROW_HEIGHT = 96;
  const LOCATOR_HEIGHT = 552;

  const addCharacters = (parent, value, group) => {
    [...value].forEach((character) => {
      const span = document.createElement("span");
      span.className = "char";
      span.textContent = character;
      parent.appendChild(span);
      group.push(span);
    });
  };

  const createArrow = () => {
    const arrow = document.createElementNS(SVG_NS, "svg");
    arrow.classList.add("turn-arrow");
    arrow.setAttribute("viewBox", "0 0 72 68");
    arrow.setAttribute("aria-hidden", "true");
    arrow.setAttribute("data-layout-ignore", "");
    const shape = document.createElementNS(SVG_NS, "path");
    shape.classList.add("turn-arrow-shape");
    shape.setAttribute("d", "M 8 6 H 17 V 37 Q 17 44 24 44 H 48 V 34 L 69 48 L 48 62 V 53 H 23 Q 8 53 8 38 Z");
    arrow.appendChild(shape);
    return arrow;
  };

  const createRow = (item, index) => {
    const row = document.createElement("div");
    row.className = "reason-line";
    row.id = `reasoning-line-${index + 1}`;
    row.style.marginLeft = `${Math.min(index, 4) * 38}px`;
    row.appendChild(createArrow());

    const keywordIndex = item.text.indexOf(item.keyword);
    const prefix = item.text.slice(0, keywordIndex);
    const suffix = item.text.slice(keywordIndex + item.keyword.length);
    const characters = [];

    addCharacters(row, prefix, characters);
    const keywordWrap = document.createElement("span");
    keywordWrap.className = "keyword-wrap";
    keywordWrap.id = `reasoning-keyword-${index + 1}`;
    keywordWrap.setAttribute("data-layout-allow-overlap", "");

    const marker = document.createElement("span");
    marker.className = "keyword-bar";
    marker.id = `reasoning-bar-${index + 1}`;
    keywordWrap.appendChild(marker);
    addCharacters(keywordWrap, item.keyword, characters);

    const kind = document.createElement("span");
    kind.className = "kind-label";
    kind.id = `reasoning-kind-${index + 1}`;
    kind.textContent = item.kind;
    keywordWrap.appendChild(kind);
    row.appendChild(keywordWrap);
    addCharacters(row, suffix, characters);

    return { row, characters };
  };

  const addNudge = (timeline, target, start, fromRows, toRows) => {
    const fromY = fromRows * ROW_HEIGHT;
    const toY = toRows * ROW_HEIGHT;
    const distance = toY - fromY;
    timeline.to(target, { y: -(fromY + distance * 0.1), duration: 0.11, ease: "power3.in" }, start);
    timeline.to(target, { y: -(fromY + distance * 0.75), duration: 0.1, ease: "none" }, start + 0.11);
    timeline.to(target, { y: -toY, duration: 0.34, ease: "power4.out" }, start + 0.21);
  };

  const mount = ({ root, topic, items, durationSeconds }) => {
    if (!root || !Array.isArray(items) || items.length < 3) {
      throw new Error("推理板模板缺少根元素或有效短句。");
    }

    document.getElementById("reasoning-topic").textContent = topic;
    const scroll = document.getElementById("reasoning-scroll");
    const locatorThumb = document.getElementById("reasoning-locator-thumb");
    const thumbHeight = Math.max(92, Math.min(236, Math.round(LOCATOR_HEIGHT * Math.min(1, 4 / items.length))));
    locatorThumb.style.height = `${thumbHeight}px`;

    const characterGroups = [];
    items.forEach((item, index) => {
      const { row, characters } = createRow(item, index);
      scroll.appendChild(row);
      characterGroups.push(characters);
    });

    const timeline = gsap.timeline({ paused: true });
    timeline.fromTo(
      "#reasoning-background-video",
      { scale: 1.015 },
      { scale: 1.045, duration: durationSeconds, ease: "none" },
      0
    );
    timeline.fromTo(
      "#reasoning-board-rig",
      { x: 132, y: 24, scale: 0.94, rotationY: -16, rotationX: 8, rotationZ: -1.2, opacity: 0 },
      { x: 0, y: 0, scale: 1, rotationY: -9, rotationX: 5, rotationZ: -0.55, opacity: 1, duration: 0.82, ease: "expo.out" },
      0
    );
    timeline.to(
      "#reasoning-board-rig",
      {
        keyframes: [
          { y: -7, rotationX: 4.4, rotationY: -8.1, rotationZ: -0.35, duration: Math.max(0.8, (durationSeconds - 0.82) * 0.25), ease: "sine.inOut" },
          { y: 6, rotationX: 5.7, rotationY: -9.8, rotationZ: -0.72, duration: Math.max(0.8, (durationSeconds - 0.82) * 0.25), ease: "sine.inOut" },
          { y: -4, rotationX: 4.8, rotationY: -8.5, rotationZ: -0.42, duration: Math.max(0.8, (durationSeconds - 0.82) * 0.25), ease: "sine.inOut" },
          { y: 0, rotationX: 5, rotationY: -9, rotationZ: -0.55, duration: Math.max(0.8, (durationSeconds - 0.82) * 0.25), ease: "sine.inOut" }
        ],
        ease: "none"
      },
      0.82
    );
    timeline.to("#reasoning-topic", { y: 0, opacity: 1, duration: 0.42, ease: "power3.out" }, 0.24);

    items.forEach((item, index) => {
      const visibleSpan = item.end - item.start;
      const typingDuration = Math.min(0.72, Math.max(0.34, visibleSpan * 0.3));
      const step = characterGroups[index].length > 1 ? typingDuration / (characterGroups[index].length - 1) : 0;
      const highlightAt = Math.min(item.end - 0.14, item.start + typingDuration + 0.08);
      const rowSelector = `#reasoning-line-${index + 1}`;

      timeline.to(rowSelector, { opacity: 1, duration: 0.1, ease: "power2.out" }, item.start);
      timeline.to(`${rowSelector} .turn-arrow`, { opacity: 1, scale: 1, duration: 0.24, ease: "back.out(1.5)" }, item.start);
      characterGroups[index].forEach((character, characterIndex) => {
        timeline.to(character, { opacity: 1, y: 0, duration: 0.1, ease: "power2.out" }, item.start + characterIndex * step);
      });
      timeline.to(`#reasoning-bar-${index + 1}`, { scaleX: 1, duration: 0.3, ease: "power3.out" }, highlightAt);
      timeline.to(`#reasoning-kind-${index + 1}`, { opacity: 1, y: 0, duration: 0.18, ease: "power2.out" }, highlightAt + 0.04);

      if (index >= 4) {
        addNudge(timeline, "#reasoning-scroll", item.start, index - 4, index - 3);
      }

      const locatorProgress = items.length > 1 ? index / (items.length - 1) : 0;
      timeline.to(
        "#reasoning-locator-thumb",
        { y: (LOCATOR_HEIGHT - thumbHeight) * locatorProgress, duration: 0.42, ease: "power3.out" },
        item.start
      );
      timeline.to(rowSelector, { opacity: 0.8, duration: 0.14, ease: "power2.out" }, Math.max(item.start + 0.35, item.end - 0.14));
    });

    return timeline;
  };

  global.ReasoningBoardTemplate = { mount };
})(window);
