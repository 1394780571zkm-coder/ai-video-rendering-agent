import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requiredFiles = [
  "index.html",
  "styles.css",
  "components/relation-stage.js",
  "scripts/embed-component.mjs",
  "assets/data/relations.generated.js",
  "assets/media/ambient-background.mp4",
  "assets/vendor/gsap/gsap-3.14.2.min.js",
  "assets/fonts/NotoSansSC-VF.ttf",
  "assets/fonts/NotoSerifSC-VF.ttf",
];

const failures = [];
const assert = (condition, message) => {
  if (!condition) failures.push(message);
};
const read = (relativePath) =>
  fs.readFileSync(path.join(projectDir, relativePath), "utf8");

requiredFiles.forEach((relativePath) => {
  assert(
    fs.existsSync(path.join(projectDir, relativePath)),
    `缺少母版文件：${relativePath}`,
  );
});

if (failures.length === 0) {
  const index = read("index.html");
  const component = read("components/relation-stage.js");
  const styles = read("styles.css");
  const packageJson = JSON.parse(read("package.json"));

  assert(
    index.includes('data-composition-id="noun-relations"'),
    "缺少固定的 noun-relations 合成。",
  );
  assert(
    index.includes('data-duration="11.6"'),
    "母版总时长必须锁定为 11.6 秒。",
  );
  assert(
    index.includes("assets/vendor/gsap/gsap-3.14.2.min.js"),
    "必须使用项目内 GSAP 3.14.2。",
  );
  assert(!/https?:\/\//i.test(index), "index.html 不允许引用网络运行时资源。");
  assert(
    index.includes(
      "Generated from components/relation-stage.js. Do not edit this block directly.",
    ),
    "组件源码尚未嵌入 index.html。",
  );
  assert(
    index.includes('id="relation-label-layer"'),
    "并列关系标签必须位于独立前景层。",
  );
  assert(
    component.includes("node.containedBy") &&
      component.includes("childrenByParent"),
    "缺少父窗口包含子窗口的渲染机制。",
  );
  assert(
    component.includes("relation-rail") &&
      component.includes("rail-reveal") &&
      component.includes("flowCycleDuration") &&
      styles.includes(".rail-segments"),
    "缺少带裁切边界的动态分节传送带机制。",
  );
  assert(
    styles.includes("transform: translate3d(0, 0, 56px)") &&
      styles.includes(".child-layer"),
    "被包含窗口必须抬升到父窗口表面之前，避免 3D 平面穿插。",
  );
  assert(
    component.includes("visibleBoxesAt") &&
      component.includes("balancedCameraTarget") &&
      component.includes("cameraDirections"),
    "镜头必须依据当前可见窗口的包围范围实时居中。",
  );
  assert(
    component.includes("wideAngleWorldBias") &&
      component.includes("wideAngleScaleForStage") &&
      component.includes("hasVisibleParallelNeighbor") &&
      component.includes("camera-wide-") &&
      component.includes("stageScale - 0.02") &&
      component.includes("power3.out"),
    "新增并列顶层名词必须先建立更宽视野，再展示新窗口。",
  );
  assert(
    component.includes("childLayerByParent") &&
      component.includes("preContainmentOffsetY"),
    "提前出现的子窗口必须先保持同层水平线，再移动到包含位置。",
  );
  assert(
    packageJson.scripts?.check?.includes("hyperframes@0.7.82"),
    "HyperFrames 检查版本必须固定为 0.7.82。",
  );
  assert(
    packageJson.scripts?.render?.includes("hyperframes@0.7.82"),
    "HyperFrames 渲染版本必须固定为 0.7.82。",
  );
}

if (failures.length > 0) {
  console.error("母版复用检查失败：");
  failures.forEach((failure) => console.error(`- ${failure}`));
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      lockedMotion: true,
      duration: 11.6,
      relationGrammar: ["contained", "parallel"],
      cameraDirections: ["left", "right", "up", "down"],
      hyperframes: "0.7.82",
    },
    null,
    2,
  ),
);
