import fs from "node:fs";
import path from "node:path";

const projectDir = process.cwd();
const read = (relativePath) => fs.readFileSync(path.join(projectDir, relativePath), "utf8");
const index = read("index.html");
const component = read("components/split-caption-image-template.js");
const styles = read("components/split-caption-image-template.css");
const packageJson = JSON.parse(read("package.json"));
const variables = JSON.parse(read("variables.generated.json"));
const manifest = JSON.parse(read("assets/text-metal/manifest.json"));

const failures = [];
const requireText = (text, needle, label) => {
  if (!text.includes(needle)) failures.push(`缺少${label}：${needle}`);
};
requireText(index, "components/split-caption-image-template.css", "模板样式引用");
requireText(index, "components/split-caption-image-template.js", "模板代码引用");
requireText(index, "SplitCaptionImageTemplate.mount", "模板公开入口调用");
requireText(index, 'window.__timelines["split-caption-image"] =', "入口显式时间线注册");
requireText(index, "assets/vendor/gsap/gsap-3.14.2.min.js", "项目内 GSAP 引用");
requireText(component, "return timeline", "组件返回暂停时间线");
requireText(styles, "--split-upper-height: 360px", "上区固定高度");
requireText(styles, "--split-lower-height: 720px", "下区固定高度");
requireText(styles, "--split-boundary-y: 352.8px", "固定交界线");

for (const [label, text] of [["入口", index], ["模板样式", styles], ["模板代码", component]]) {
  for (const forbidden of ["linear-gradient", "radial-gradient", "conic-gradient", "<video", "mediaKind", "upperFocus"]) {
    if (text.includes(forbidden)) failures.push(`${label}中仍有禁用旧实现：${forbidden}`);
  }
}

const allowedVariables = new Set([
  "upperImage",
  "lowerImage",
  "line1",
  "line2",
  "lineCount",
  "durationSeconds",
  "charInterval",
  "holdPerChar",
]);
for (const key of Object.keys(variables)) {
  if (!allowedVariables.has(key)) failures.push(`出现模板未授权变量：${key}`);
}
for (const imageVariable of ["upperImage", "lowerImage"]) {
  if (!fs.existsSync(path.resolve(projectDir, variables[imageVariable]))) {
    failures.push(`背景图片副本不存在：${variables[imageVariable]}`);
  }
}
const expectedLines = [variables.line1, variables.line2].filter(Boolean);
if (!Array.isArray(manifest.lines) || manifest.lines.length !== expectedLines.length) {
  failures.push("金属字清单行数与显示文字不一致");
} else {
  manifest.lines.forEach((entry, indexValue) => {
    if (entry.text !== expectedLines[indexValue]) {
      failures.push(`第${indexValue + 1}行金属字文字不一致`);
    }
    const assetPath = path.resolve(projectDir, entry.file);
    if (!fs.existsSync(assetPath) || fs.statSync(assetPath).size < 1024) {
      failures.push(`金属字文件无效：${entry.file}`);
    }
  });
}
if (
  !String(packageJson.scripts?.check || "").includes("template:check")
  || !String(packageJson.scripts?.["template:check"] || "").includes("check-template-reuse.mjs")
) {
  failures.push("package.json 的 check 没有接入模板保障检查");
}

if (failures.length) {
  console.error(failures.map((failure) => `- ${failure}`).join("\n"));
  process.exit(1);
}
console.log("模板保障检查通过：入口真实调用固定组件，变量仅包含背景图、两行文字与派生时长。");
