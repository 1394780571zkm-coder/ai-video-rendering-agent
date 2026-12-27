import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const required = [
  "index.html",
  "content.generated.js",
  "plan.generated.json",
  "assets/vendor/gsap/gsap-3.14.2.min.js",
  "assets/fonts/NotoSansSC-VF.ttf",
  "scripts/content-engine.mjs",
  "scripts/build-content.mjs",
];

const missing = required.filter((relativePath) => !fs.existsSync(path.join(projectDir, relativePath)));
if (missing.length) throw new Error(`模板接入缺失: ${missing.join(", ")}`);

const html = fs.readFileSync(path.join(projectDir, "index.html"), "utf8");
if (/https?:\/\//u.test(html)) throw new Error("模板不得依赖 CDN 或其他运行时网络资源。");
for (const marker of ["content.generated.js", "gsap-3.14.2.min.js", "NarrationBlack", "__TYPEWRITER_CONTENT__"]) {
  if (!html.includes(marker)) throw new Error(`index.html 未接入 ${marker}`);
}

const plan = JSON.parse(fs.readFileSync(path.join(projectDir, "plan.generated.json"), "utf8"));
if (!Array.isArray(plan.segments) || plan.segments.length === 0) throw new Error("生成计划没有文字片段。");
if (!Array.isArray(plan.groups) || plan.groups.length === 0) throw new Error("生成计划没有直角文字组。");
if (!Number.isFinite(plan.duration) || plan.duration <= 0) throw new Error("生成计划时长无效。");
if (Math.abs(plan.charSeconds - 0.09) > 0.0001) throw new Error("逐字输入必须保持快速的每字 0.09 秒。");
if (Math.abs(plan.lineCharSeconds - 0.25) > 0.0001) throw new Error("相邻行启动间隔必须固定为每字 0.25 秒（一字行不短于打字时长）。");

function normalizedTurn(from, to) {
  return Math.abs((((to - from) % 360) + 540) % 360 - 180);
}

for (let index = 0; index < plan.groups.length; index += 1) {
  const group = plan.groups[index];
  if (![0, -90].includes(group.rotation)) throw new Error(`${group.id} 不是模板允许的水平或竖向方向。`);
  if (group.rowGap > 12) throw new Error(`${group.id} 的行间距不够紧凑。`);
  if (index > 0 && normalizedTurn(plan.groups[index - 1].rotation, group.rotation) !== 90) {
    throw new Error(`${group.id} 没有与上一文字组形成 90 度关系。`);
  }
}

for (const segment of plan.segments) {
  const numbers = [segment.start, segment.end, segment.x, segment.y, segment.localX, segment.localY, segment.camera?.scale, segment.camera?.rotation];
  if (numbers.some((value) => !Number.isFinite(value))) throw new Error(`${segment.id} 含有无效位置或时长。`);
  if (!(segment.start < segment.typeEnd && segment.typeEnd <= segment.end)) throw new Error(`${segment.id} 的输入时序无效。`);
  const expectedTypingDuration = Math.max(0.26, segment.charCount * plan.charSeconds);
  const expectedLineDuration = Math.max(expectedTypingDuration, segment.charCount * plan.lineCharSeconds);
  const expectedHoldDuration = expectedLineDuration - expectedTypingDuration;
  if (Math.abs(segment.typingStart - segment.start) > 0.001) throw new Error(`${segment.id} 没有从本行起点开始逐字输入。`);
  if (Math.abs(segment.typingDuration - expectedTypingDuration) > 0.001) throw new Error(`${segment.id} 没有按快速打字标准输入。`);
  if (Math.abs(segment.lineDuration - expectedLineDuration) > 0.001) throw new Error(`${segment.id} 没有按字数乘以 0.25 秒计算行窗口。`);
  if (Math.abs(segment.holdDuration - expectedHoldDuration) > 0.001) throw new Error(`${segment.id} 没有把快速打字后的剩余时间用于停留。`);
  if (Math.abs(segment.end - segment.start - expectedLineDuration) > 0.001) throw new Error(`${segment.id} 的下一行启动点不符合字数时间公式。`);
  if (Math.abs(segment.nextLineStart - segment.end) > 0.001) throw new Error(`${segment.id} 的 nextLineStart 没有对齐本行结束点。`);
  if (Math.abs(segment.groupRotation + segment.camera.rotation) > 0.001) throw new Error(`${segment.id} 落稳后没有保持水平可读。`);
  if (!(segment.camera.punchScale >= segment.camera.scale * 1.079)) throw new Error(`${segment.id} 缺少可见的冲击缩放。`);
}

for (let index = 0; index < plan.segments.length - 1; index += 1) {
  const current = plan.segments[index];
  const next = plan.segments[index + 1];
  if (Math.abs(next.typingStart - current.nextLineStart) > 0.001) {
    throw new Error(`${next.id} 没有在上一行字数窗口结束时开始输入。`);
  }
}

const distinctSizes = new Set(plan.segments.map(({ fontSize }) => fontSize));
if (distinctSizes.size < Math.min(3, plan.segments.length)) throw new Error("字号层级不足，未形成长短大小节奏。");

const durationMatches = html.includes(`id="root"`) && html.includes(`data-duration="${plan.duration}"`);
if (!durationMatches) throw new Error("index.html 根时长没有同步到生成计划。");

process.stdout.write(`${JSON.stringify({
  ok: true,
  duration: plan.duration,
  segmentCount: plan.segmentCount,
  localGsap: true,
  localFont: true,
  noRuntimeNetwork: true,
}, null, 2)}\n`);
