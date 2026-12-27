import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const indexPath = path.join(projectRoot, "index.html");
const componentPath = path.join(projectRoot, "components", "tilted-barrage.js");
const gsapPath = path.join(projectRoot, "assets", "vendor", "gsap", "gsap-3.14.2.min.js");
const variablesPath = path.join(projectRoot, "variables.generated.json");
const expectedGsapHash = "C174BFCE53A729418D57A8AD8625E7247C793A22FEF8E2851E3CFA3DE9CD8280";

const fail = (message) => {
  console.error(`模板保障检查失败：${message}`);
  process.exit(1);
};

for (const requiredPath of [indexPath, componentPath, gsapPath]) {
  if (!fs.existsSync(requiredPath)) fail(`缺少 ${path.relative(projectRoot, requiredPath)}`);
}

const index = fs.readFileSync(indexPath, "utf8");
const component = fs.readFileSync(componentPath, "utf8");
const combined = `${index}\n${component}`;

if (!index.includes('import { createTiltedBarrage } from "./components/tilted-barrage.js";')) {
  fail("index.html 没有导入 createTiltedBarrage()");
}
if (!index.includes("createTiltedBarrage({")) fail("index.html 没有调用 createTiltedBarrage()");
for (const forbiddenInline of ["lines.forEach(", "VISIBLE_SLOTS", "repeatCount"]) {
  if (index.includes(forbiddenInline)) fail(`index.html 重新实现了组件职责：${forbiddenInline}`);
}
if (!component.includes("export function createTiltedBarrage")) fail("组件没有公开调用入口");
if (!index.includes("assets/vendor/gsap/gsap-3.14.2.min.js")) fail("入口没有使用本地 GSAP");
if (/https?:\/\//i.test(index)) fail("入口仍存在运行时网络地址");
if (/(linear|radial|conic)-gradient\s*\(/i.test(combined)) fail("代码仍包含禁止使用的渐变");
if (/repeat\s*:\s*-1/.test(combined)) fail("代码存在无限循环");
if (/\bMath\.random\s*\(/.test(combined)) fail("代码存在随机数");
if (/\bsetTimeout\s*\(/.test(combined)) fail("代码存在计时器");

const gsapHash = crypto.createHash("sha256").update(fs.readFileSync(gsapPath)).digest("hex").toUpperCase();
if (gsapHash !== expectedGsapHash) fail(`GSAP 哈希不匹配：${gsapHash}`);

if (fs.existsSync(variablesPath)) {
  const variables = JSON.parse(fs.readFileSync(variablesPath, "utf8"));
  for (const [label, localPath] of [
    ["媒体路径", variables.mediaSource],
    ["音效路径", variables.soundEnabled ? variables.soundSource : ""],
  ]) {
    if (!localPath) continue;
    const resolved = path.resolve(projectRoot, localPath);
    const relative = path.relative(projectRoot, resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative)) fail(`${label}跨出当前工程`);
    if (!fs.existsSync(resolved)) fail(`${label}不存在：${localPath}`);
  }
}

console.log("模板保障检查通过：组件已接入，本地依赖、路径与禁止项均合格。");
