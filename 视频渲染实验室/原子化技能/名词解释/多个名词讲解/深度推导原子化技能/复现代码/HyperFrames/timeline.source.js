window.__timelines = window.__timelines || {};

const tl = gsap.timeline({ paused: true });
const world = document.getElementById("world");
const camera = { x: 0, y: 0, scale: 1 };

function applyCamera() {
  world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
}

function cameraTarget(worldX, worldY, scale) {
  return { x: 960 - worldX * scale, y: 540 - worldY * scale, scale };
}

function moveCamera(worldX, worldY, scale, start, duration) {
  tl.to(camera, {
    ...cameraTarget(worldX, worldY, scale),
    duration,
    ease: "power2.inOut",
    onUpdate: applyCamera
  }, start);
}

function popCard(selector, at) {
  tl.fromTo(`${selector} .card-pop`,
    { opacity: 0, scale: .68, y: 24 },
    { opacity: 1, scale: 1, y: 0, duration: .58, ease: "power3.out" },
    at
  );
  tl.fromTo(`${selector} .micro-note`,
    { opacity: 0, scale: .78, y: 10 },
    { opacity: 1, scale: 1, y: 0, duration: .34, stagger: .08, ease: "power3.out" },
    at + .28
  );
}

function revealConnector(selector, at) {
  tl.fromTo(selector,
    { opacity: 0, scaleX: 0 },
    { opacity: 1, scaleX: 1, duration: .46, ease: "power2.out" },
    at
  );
}

// 口播时间线：当前未提供配音，时长来自“模拟口播与名词时长.md”的文字估时。
// 拿到真实音频或字幕时码后，只替换这些段落边界，不改三张卡的镜头规则。
const narrationBeats = {
  radioactivity: { arrowAt: 8.40, cardAt: .12 },
  elements: { arrowAt: 17.00, cardAt: 8.70 },
  isolation: { arrowAt: 25.40, cardAt: 17.30 },
  xray: { arrowAt: 33.45, cardAt: 26.45 },
  nobel: { arrowAt: 42.80, cardAt: 34.50 },
  legacy: { overviewAt: 54.00, cardAt: 43.85 }
};

// 正常叙事阶段：镜头永远只容纳连续的三张纸片。
// 当出现下一张时，镜头向右推进，画面中的整组纸片随之向左移出最早一张。
Object.assign(camera, cameraTarget(960, 540, 1));
applyCamera();

popCard("#card-radioactivity", .12);
revealConnector("#connector-12", narrationBeats.radioactivity.arrowAt);
popCard("#card-elements", narrationBeats.elements.cardAt);

revealConnector("#connector-23", narrationBeats.elements.arrowAt);
popCard("#card-isolation", narrationBeats.isolation.cardAt);

moveCamera(1620, 540, 1, narrationBeats.isolation.arrowAt, .75);
tl.set("#connector-12", { autoAlpha: 0 }, narrationBeats.isolation.arrowAt + .08);
revealConnector("#connector-34", 26.15);
popCard("#card-xray", narrationBeats.xray.cardAt);

moveCamera(2280, 540, 1, narrationBeats.xray.arrowAt, .75);
tl.set("#connector-23", { autoAlpha: 0 }, narrationBeats.xray.arrowAt + .08);
revealConnector("#connector-45", 34.20);
popCard("#card-nobel", narrationBeats.nobel.cardAt);

moveCamera(2940, 540, 1, narrationBeats.nobel.arrowAt, .75);
tl.set("#connector-34", { autoAlpha: 0 }, narrationBeats.nobel.arrowAt + .08);
revealConnector("#connector-56", 43.55);
popCard("#card-legacy", narrationBeats.legacy.cardAt);

// 只有结尾总结，才拉远一次性看见六个名词及五条关系箭头。
moveCamera(1950, 540, .47, narrationBeats.legacy.overviewAt, 1.4);
tl.set(["#connector-12", "#connector-23", "#connector-34"], { autoAlpha: 1 }, narrationBeats.legacy.overviewAt + .95);

const floatNodes = [
  { selector: "#card-radioactivity .card-float", phase: 0, amplitude: 1.8, rotation: -.16 },
  { selector: "#card-elements .card-float", phase: Math.PI / 3, amplitude: 1.6, rotation: .14 },
  { selector: "#card-isolation .card-float", phase: Math.PI * 2 / 3, amplitude: 1.7, rotation: -.13 },
  { selector: "#card-xray .card-float", phase: Math.PI, amplitude: 1.5, rotation: .12 },
  { selector: "#card-nobel .card-float", phase: Math.PI * 4 / 3, amplitude: 1.6, rotation: -.14 },
  { selector: "#card-legacy .card-float", phase: Math.PI * 5 / 3, amplitude: 1.5, rotation: .13 }
];

const idle = { phase: 0 };

function applyCardFloat() {
  floatNodes.forEach((node) => {
    const wave = Math.sin(idle.phase + node.phase);
    const element = document.querySelector(node.selector);
    element.style.transform = `translateY(${wave * node.amplitude}px) rotate(${wave * node.rotation}deg)`;
  });
}

applyCardFloat();
tl.to(idle, {
  phase: Math.PI * 2 * 7.2,
  duration: 60,
  ease: "none",
  onUpdate: applyCardFloat
}, 0);

window.__timelines.main = tl;
