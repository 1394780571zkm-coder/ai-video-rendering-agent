import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readAllTextFiles(dir) {
  const results = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    if (["node_modules", "outputs", ".hyperframes", "vendor"].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      results.push(...(await readAllTextFiles(full)));
    } else if (/\.(html|css|js|mjs|json)$/i.test(e.name)) {
      results.push({ file: path.relative(projectRoot, full), text: await fs.readFile(full, "utf8") });
    }
  }
  return results;
}

async function main() {
  const errors = [];
  const required = [
    "index.html",
    "scene-data.js",
    "assets/vendor/gsap/gsap-3.14.2.min.js",
    "assets/fonts/ChillGSans-Medium.otf",
    "assets/fonts/NanoByongGyeHei-Regular.ttf",
    "assets/fonts/Geom-Bold.woff2",
    "assets/css/chaping-studio.css",
    "assets/js/halftone.js",
    "assets/js/scenes.js",
    "assets/js/engine.js",
  ];
  for (const rel of required) {
    const st = await fs.stat(path.join(projectRoot, rel)).catch(() => null);
    if (!st || !st.isFile() || st.size === 0) errors.push(`缺少必要离线资产: ${rel}`);
  }

  const files = await readAllTextFiles(projectRoot);
  const gradientRe = /\b(?:linear|radial|conic)-gradient\s*\(/i;
  const cdnRe = /https?:\/\/(?:cdn|unpkg|jsdelivr|fonts\.googleapis|fonts\.gstatic)/i;
  const forbiddenTextRe = /(?:测试编号|样片名称|DEMO_FRAME|FRAME_SAMPLE|第[0-9一二三四五]+单元)/;

  for (const { file, text } of files) {
    if (file.endsWith("check-integrity.mjs")) continue;
    if (gradientRe.test(text)) errors.push(`硬规则违规 [禁止背景渐变]: ${file}`);
    if (cdnRe.test(text)) errors.push(`硬规则违规 [禁止外链CDN]: ${file}`);
    if (/\bMath\.random\s*\(/.test(text)) errors.push(`确定性违规 [禁止Math.random]: ${file}`);
    if (file === "scene-data.js" && forbiddenTextRe.test(text)) {
      errors.push(`硬规则违规 [成片禁止工程/调试文案]: ${file}`);
    }
  }

  // Validate scene.json if present
  const sceneJsonPath = path.join(projectRoot, "scene.json");
  const sceneStat = await fs.stat(sceneJsonPath).catch(() => null);
  if (sceneStat?.isFile()) {
    const data = JSON.parse(await fs.readFile(sceneJsonPath, "utf8"));
    if (!Number.isFinite(Number(data.duration)) || Number(data.duration) <= 0) {
      errors.push("scene.json 缺少合法 duration");
    }
    if (!Array.isArray(data.segments) || data.segments.length === 0) {
      errors.push("scene.json 缺少 segments");
    }
  }

  if (errors.length > 0) {
    console.error("INTEGRITY_CHECK_FAILED:\n" + errors.map((e) => " - " + e).join("\n"));
    process.exit(1);
  }
  console.log("INTEGRITY_CHECK_PASSED:", path.basename(projectRoot));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
