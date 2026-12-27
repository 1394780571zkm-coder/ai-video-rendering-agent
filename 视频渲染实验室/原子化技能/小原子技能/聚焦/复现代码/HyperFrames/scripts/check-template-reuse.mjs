import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const indexPath = path.join(projectRoot, "index.html");
const slotPath = path.join(projectRoot, "assets", "images", "主体图片插槽.png");
const subjectComponent = path.join(
  projectRoot,
  "components",
  "focus-shutter-subject-slot.js",
);
const motionComponent = path.join(
  projectRoot,
  "components",
  "focus-shutter-motion-template.js",
);
const failures = [];

const requireFile = (filePath, label) => {
  if (!fs.existsSync(filePath)) failures.push(`缺少${label}：${filePath}`);
};
requireFile(indexPath, "母工程入口");
requireFile(slotPath, "主体图片插槽");
requireFile(subjectComponent, "主体图片嵌入组件");
requireFile(motionComponent, "挡板运动模板");

const mustContain = (source, fragment, label) => {
  if (!source.includes(fragment)) failures.push(`${label}缺少：${fragment}`);
};
const mustNotContain = (source, fragment, label) => {
  if (source.includes(fragment)) failures.push(`${label}不应出现：${fragment}`);
};

if (fs.existsSync(indexPath)) {
  const index = fs.readFileSync(indexPath, "utf8");
  mustContain(
    index,
    'src="components/focus-shutter-subject-slot.js"',
    "母工程入口",
  );
  mustContain(
    index,
    'src="components/focus-shutter-motion-template.js"',
    "母工程入口",
  );
  mustContain(index, "FocusShutterSubjectSlot.apply()", "母工程入口");
  mustContain(
    index,
    'window.__timelines["focus-shutter"] =',
    "母工程入口",
  );
  mustContain(index, "FocusShutterMotionTemplate.apply({", "母工程入口");
  mustContain(index, 'timelineId: "focus-shutter"', "母工程入口");
  mustContain(index, "data-duration=\"3.2\"", "母工程入口");
  mustContain(index, "data-width=\"1920\"", "母工程入口");
  mustContain(index, "data-height=\"1080\"", "母工程入口");
  mustContain(index, "data-fps=\"30\"", "母工程入口");
  mustContain(index, "height: 38%", "母工程样式");
  mustContain(index, "width: 1260px", "母工程样式");
  mustContain(index, "height: 840px", "母工程样式");
  mustContain(index, "background-color: #e9dfc5", "米黄色构成网格背景");
  mustContain(index, "48px 48px", "米黄色构成网格背景");
  mustContain(index, "192px 192px", "米黄色构成网格背景");
  mustNotContain(index, "gsap.timeline", "母工程入口");
  mustNotContain(index, ".fromTo(", "母工程入口");
  mustNotContain(index, "getVariables", "母工程入口");
  mustNotContain(index, "data-composition-variables", "母工程入口");
}

if (fs.existsSync(motionComponent)) {
  const motion = fs.readFileSync(motionComponent, "utf8");
  for (const fragment of [
    "syncStartAt: 0.16",
    "syncPushDuration: 0.5",
    "syncSettleAt: 0.66",
    "syncSettleDuration: 0.2",
    'addLabel("同步聚焦开始", lockedMotion.syncStartAt)',
    'addLabel("共同回弹落位", lockedMotion.syncSettleAt)',
    'window.__timelines[timelineId] = tl',
  ]) {
    mustContain(motion, fragment, "挡板运动模板");
  }
}

if (fs.existsSync(slotPath)) {
  const png = fs.readFileSync(slotPath);
  const signature = "89504e470d0a1a0a";
  if (png.subarray(0, 8).toString("hex") !== signature) {
    failures.push("主体图片插槽不是有效 PNG。");
  } else {
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const colorType = png[25];
    if (width !== 1260 || height !== 840) {
      failures.push(`主体图片插槽必须为 1260×840，当前为 ${width}×${height}。`);
    }
    if (![4, 6].includes(colorType)) {
      failures.push("主体图片插槽必须带透明通道。");
    }
  }
}

if (failures.length) {
  console.error("模板保障检查失败：");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log("模板保障检查通过：图片插槽、挡板运动组件和锁定入口均保持有效。");
