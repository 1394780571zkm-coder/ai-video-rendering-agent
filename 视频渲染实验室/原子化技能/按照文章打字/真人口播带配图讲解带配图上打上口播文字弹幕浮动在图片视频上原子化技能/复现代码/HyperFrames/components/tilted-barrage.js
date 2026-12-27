const LEFT_PATTERN = [760, 610, 820, 680, 860, 750, 640, 800];
const ROTATION_PATTERN = [-1.5, 1.1, -0.8, 1.4, -1.2, 0.7, -1.1, 1.3];
const ENTRANCES = [
  { x: 180, y: 0, scale: 0.88, rotation: -5, ease: "power4.out" },
  { x: -160, y: 24, scale: 0.94, rotation: 4, ease: "power3.out" },
  { x: 110, y: -42, scale: 0.9, rotation: -3, ease: "expo.out" },
  { x: -120, y: 34, scale: 0.92, rotation: 5, ease: "power4.out" },
  { x: 90, y: 26, scale: 0.9, rotation: -4, ease: "power3.out" },
];

const FIRST_START = 1.55;
const PHRASE_INTERVAL = 1.65;
const VISIBLE_SLOTS = 5;
const TOP_Y = 100;
const SLOT_GAP = 140;

function fontSizeFor(text) {
  if (text.length <= 8) return 54;
  if (text.length <= 12) return 48;
  return 42;
}

function addPhraseDom({ card, root, lines, starts, soundEnabled, soundSource }) {
  lines.forEach((line, index) => {
    const slot = document.createElement("div");
    slot.className = "phrase-slot";
    slot.id = `barrage-line-${index + 1}`;
    slot.dataset.hfId = `barrage-line-${index + 1}`;
    slot.style.left = `${LEFT_PATTERN[index % LEFT_PATTERN.length]}px`;

    const bubble = document.createElement("div");
    bubble.className = "phrase-float";
    bubble.style.fontSize = `${fontSizeFor(line)}px`;
    bubble.textContent = line;

    const flash = document.createElement("span");
    flash.className = "phrase-flash";
    flash.setAttribute("aria-hidden", "true");
    bubble.appendChild(flash);
    slot.appendChild(bubble);
    card.appendChild(slot);

    if (soundEnabled) {
      const audio = document.createElement("audio");
      audio.id = `barrage-sfx-${index + 1}`;
      audio.src = soundSource;
      audio.setAttribute("data-start", String(starts[index]));
      audio.setAttribute("data-duration", "1");
      audio.setAttribute("data-track-index", String(20 + index));
      audio.setAttribute("data-volume", "0.58");
      root.appendChild(audio);
    }
  });
}

function addMediaEntrance({ timeline, activeSelector, cardSelector, durationSeconds }) {
  const fromState = {
    x: 180,
    scale: 0.88,
    rotationY: -18,
    rotationX: 4,
    rotationZ: 1.8,
    transformPerspective: 1700,
    opacity: 0,
  };
  const endState = {
    x: 0,
    scale: 1,
    rotationY: -8,
    rotationX: 2,
    rotationZ: -1.2,
    transformPerspective: 1700,
    opacity: 1,
    duration: 1.12,
    ease: "expo.out",
  };
  timeline.fromTo(activeSelector, fromState, endState, 0.18);
  timeline.fromTo(cardSelector, fromState, endState, 0.18);
  timeline.to(
    activeSelector,
    {
      scale: 1.025,
      duration: Math.max(1, durationSeconds - 1.3),
      ease: "sine.inOut",
    },
    1.3,
  );
}

function addPhraseTimeline({ timeline, lines, starts, durationSeconds }) {
  for (let index = 0; index < lines.length; index += 1) {
    const start = starts[index];
    const isOverflow = index >= VISIBLE_SLOTS;

    if (isOverflow) {
      const shiftStart = Math.max(0, start - 0.58);
      const nextWindowStart = index - VISIBLE_SLOTS + 1;
      for (let previous = index - VISIBLE_SLOTS; previous < index; previous += 1) {
        const targetSlot = previous - nextWindowStart;
        const leavesWindow = targetSlot < 0;
        timeline.to(
          `#barrage-line-${previous + 1}`,
          {
            y: leavesWindow ? TOP_Y - SLOT_GAP : TOP_Y + targetSlot * SLOT_GAP,
            opacity: leavesWindow ? 0 : 1,
            scale: leavesWindow ? 0.94 : 1,
            duration: 0.5,
            ease: "power3.inOut",
          },
          shiftStart,
        );
      }
    }

    const entrance = ENTRANCES[index % ENTRANCES.length];
    const restingRotation = ROTATION_PATTERN[index % ROTATION_PATTERN.length];
    const targetSlot = isOverflow ? VISIBLE_SLOTS - 1 : index;
    const targetY = TOP_Y + targetSlot * SLOT_GAP;

    timeline.fromTo(
      `#barrage-line-${index + 1}`,
      {
        x: entrance.x,
        y: targetY + 70 + entrance.y,
        scale: entrance.scale,
        rotation: restingRotation + entrance.rotation,
        opacity: 0,
      },
      {
        x: 0,
        y: targetY,
        scale: 1,
        rotation: restingRotation,
        opacity: 1,
        duration: 0.62,
        ease: entrance.ease,
        immediateRender: false,
      },
      start,
    );

    timeline.fromTo(
      `#barrage-line-${index + 1} .phrase-flash`,
      { opacity: 1 },
      { opacity: 0, duration: 0.48, ease: "sine.inOut", immediateRender: false },
      start + 0.3,
    );

    const idleStart = start + 0.76;
    const removalIndex = index + VISIBLE_SLOTS;
    const idleEnd = removalIndex < lines.length ? starts[removalIndex] - 0.58 : durationSeconds;
    const halfCycle = 0.82 + (index % 3) * 0.08;
    const repeatCount = Math.max(0, Math.floor((idleEnd - idleStart) / halfCycle) - 1);
    const floatX = index % 2 === 0 ? 2.2 : -2.2;
    const floatY = index % 3 === 0 ? -4 : 4;

    timeline.fromTo(
      `#barrage-line-${index + 1} .phrase-float`,
      { x: 0, y: 0, rotation: 0 },
      {
        x: floatX,
        y: floatY,
        rotation: floatX > 0 ? 0.28 : -0.28,
        duration: halfCycle,
        ease: "sine.inOut",
        yoyo: true,
        repeat: repeatCount,
        immediateRender: false,
      },
      idleStart,
    );
  }
}

export function createTiltedBarrage({
  gsap,
  root,
  card,
  lines,
  mediaKind,
  durationSeconds,
  soundEnabled = false,
  soundSource = "",
}) {
  if (!gsap || !root || !card) throw new Error("斜角媒体观点弹幕组件缺少必要入口。");
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > 12) {
    throw new Error("斜角媒体观点弹幕组件需要2至12条短句。");
  }

  const starts = lines.map((_, index) => Number((FIRST_START + index * PHRASE_INTERVAL).toFixed(2)));
  addPhraseDom({ card, root, lines, starts, soundEnabled, soundSource });

  const timeline = gsap.timeline({ paused: true });
  timeline.set(".phrase-slot", { opacity: 0 }, 0);
  timeline.set(".phrase-flash", { opacity: 0 }, 0);
  const activeSelector = mediaKind === "video" ? "#barrage-video" : "#barrage-image";
  addMediaEntrance({
    timeline,
    activeSelector,
    cardSelector: "#barrage-card",
    durationSeconds,
  });
  addPhraseTimeline({ timeline, lines, starts, durationSeconds });
  return timeline;
}
