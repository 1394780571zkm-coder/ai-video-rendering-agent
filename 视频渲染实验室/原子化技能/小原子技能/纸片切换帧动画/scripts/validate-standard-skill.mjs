#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateRoutingDecision } from "./produce-paper-stop-motion.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const errors = [];
const checks = [];

function readOutputPath(argv) {
  const index = argv.indexOf("--output");
  if (index === -1) return null;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error("--output 后必须提供技能目录内的 JSON 路径");
  }
  const absolute = path.resolve(value);
  const relative = path.relative(root, absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("--output 只能写入当前技能目录内");
  }
  return absolute;
}

const outputPath = readOutputPath(process.argv.slice(2));

function pass(name, detail = "") {
  checks.push({ name, pass: true, detail });
}

function reject(name, detail) {
  checks.push({ name, pass: false, detail });
  errors.push(`${name}: ${detail}`);
}

function requireFile(relative) {
  const absolute = path.join(root, relative);
  if (fs.existsSync(absolute) && fs.statSync(absolute).isFile()) pass(`文件 ${relative}`);
  else reject(`文件 ${relative}`, "缺失");
}

function sha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();
}

const required = [
  "SKILL.md",
  "README.md",
  "agents/openai.yaml",
  "技能说明/字体规则.md",
  "技能说明/音效规则.md",
  "技能说明/图片生成规范/01_成功案例复刻提示词.md",
  "技能说明/图片生成规范/02_泛化提示词模板.md",
  "技能说明/图片生成规范/03_变量生成规则.md",
  "技能说明/视频生成规范/01_视频动画复刻规则.md",
  "技能说明/视频生成规范/02_视频动画泛化模板.md",
  "技能说明/视频生成规范/03_动画变量生成规则.md",
  "参数模板/制作模式路由示例.json",
  "参数模板/狼来了_小红帽定格舞台计划示例.json",
  "复现代码/HyperFrames/index.html",
  "复现代码/HyperFrames/package.json",
  "参考视频/当前技能参考成片.mp4",
  "参考视频/参考说明.md",
  "参考帧/参考帧说明.md",
  "实验文件夹/实验索引.md",
  "scripts/produce-paper-stop-motion.mjs",
  "scripts/produce-paper-stop-motion-stage.mjs",
  "scripts/analyze-stage-assets.py",
  "scripts/test-mode-routing.mjs",
  "scripts/test-stage-plan-gates.mjs",
];
required.forEach(requireFile);

for (const [folder, exact] of [
  ["技能说明/图片生成规范", ["01_成功案例复刻提示词.md", "02_泛化提示词模板.md", "03_变量生成规则.md"]],
  ["技能说明/视频生成规范", ["01_视频动画复刻规则.md", "02_视频动画泛化模板.md", "03_动画变量生成规则.md"]],
]) {
  const actual = fs.readdirSync(path.join(root, folder), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name).sort();
  const expected = [...exact].sort();
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass(`${folder} 三件套`, actual.join(", "));
  else reject(`${folder} 三件套`, `实际为 ${actual.join(", ")}`);
}

const skillText = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
const frontmatter = skillText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
if (!frontmatter) reject("SKILL frontmatter", "格式无效");
else {
  const name = frontmatter[1].match(/^name:\s*([^\r\n]+)$/m)?.[1]?.trim();
  const description = frontmatter[1].match(/^description:\s*([^\r\n]+)$/m)?.[1]?.trim();
  if (name === "paper-stop-motion-stage" && /^[a-z0-9-]+$/.test(name)) pass("SKILL name", name);
  else reject("SKILL name", name || "缺失");
  if (description && description.length <= 1024) pass("SKILL description", `${description.length}字符`);
  else reject("SKILL description", "缺失或超过1024字符");
}
for (const token of ["simple_state_switch", "full_stage", "chase_stage", "scripts/produce-paper-stop-motion.mjs"]) {
  if (skillText.includes(token)) pass(`SKILL 路由 ${token}`);
  else reject(`SKILL 路由 ${token}`, "未声明");
}

const yamlText = fs.readFileSync(path.join(root, "agents", "openai.yaml"), "utf8");
for (const key of ["display_name", "short_description", "default_prompt"]) {
  if (new RegExp(`^\\s*${key}:\\s*\"[^\"]+\"`, "m").test(yamlText)) pass(`openai.yaml ${key}`);
  else reject(`openai.yaml ${key}`, "缺失或未使用引号");
}
if (yamlText.includes("$paper-stop-motion-stage")) pass("openai.yaml 技能调用名");
else reject("openai.yaml 技能调用名", "default_prompt 未显式调用技能");

const engines = fs.readdirSync(path.join(root, "复现代码"), { withFileTypes: true }).filter((entry) => entry.isDirectory());
if (engines.length === 1 && engines[0].name === "HyperFrames") pass("唯一母工程", "复现代码/HyperFrames");
else reject("唯一母工程", engines.map((entry) => entry.name).join(", "));

const routePath = path.join(root, "参数模板", "制作模式路由示例.json");
const route = JSON.parse(fs.readFileSync(routePath, "utf8").replace(/^\uFEFF/, ""));
const routeReport = validateRoutingDecision(route);
if (routeReport.ok) pass("模式路由示例", `${routeReport.selectedMode}/${routeReport.routeStatus}`);
else reject("模式路由示例", routeReport.errors.join("；"));

const imageDocs = [
  "技能说明/图片生成规范/01_成功案例复刻提示词.md",
  "技能说明/图片生成规范/02_泛化提示词模板.md",
  "技能说明/图片生成规范/03_变量生成规则.md",
].map((relative) => fs.readFileSync(path.join(root, relative), "utf8"));
for (const id of ["IMG-01", "IMG-02", "IMG-03", "IMG-04", "IMG-05"]) {
  if (imageDocs.every((text) => text.includes(id))) pass(`图片编号 ${id}`);
  else reject(`图片编号 ${id}`, "没有贯穿图片三件套");
}

const standardOutput = path.join(root, "复现代码", "HyperFrames", "outputs", "狼来了_小红帽定格纸片舞台_升级样片.mp4");
const referenceVideo = path.join(root, "参考视频", "当前技能参考成片.mp4");
if (fs.existsSync(standardOutput) && fs.existsSync(referenceVideo)) {
  const sourceHash = sha256(standardOutput);
  const referenceHash = sha256(referenceVideo);
  if (sourceHash === referenceHash) pass("参考视频与母工程输出一致", referenceHash);
  else reject("参考视频与母工程输出一致", `${referenceHash} != ${sourceHash}`);
  const probe = spawnSync("ffprobe", [
    "-v", "error", "-show_entries", "stream=codec_type,width,height,r_frame_rate,nb_frames", "-of", "json", referenceVideo,
  ], { encoding: "utf8", windowsHide: true });
  if (probe.status !== 0) reject("参考视频媒体检查", probe.stderr.trim() || "ffprobe失败");
  else {
    const streams = JSON.parse(probe.stdout).streams || [];
    const video = streams.find((stream) => stream.codec_type === "video");
    const audio = streams.filter((stream) => stream.codec_type === "audio");
    if (video?.width === 1920 && video?.height === 1080 && video?.r_frame_rate === "30/1"
      && Number(video?.nb_frames) === 192 && audio.length === 0) {
      pass("参考视频媒体检查", "1920x1080/30fps/192帧/静音");
    } else reject("参考视频媒体检查", JSON.stringify(streams));
  }
}

const obsoleteFormalAssets = [
  "复现代码/HyperFrames/assets/chase/redhood/frames/face",
  "复现代码/HyperFrames/assets/chase/wolf/frames/head",
  "复现代码/HyperFrames/assets/chase/wolf/frames/feet",
];
for (const relative of obsoleteFormalAssets) {
  if (!fs.existsSync(path.join(root, relative))) pass(`无替代特写素材 ${relative}`);
  else reject(`无替代特写素材 ${relative}`, "正式母工程仍保留已禁用局部替代图片");
}

const pyc = [];
for (const entry of fs.readdirSync(path.join(root, "scripts"), { withFileTypes: true })) {
  if (entry.name === "__pycache__" || entry.name.endsWith(".pyc")) pyc.push(entry.name);
}
if (pyc.length === 0) pass("脚本目录无编译缓存");
else reject("脚本目录无编译缓存", pyc.join(", "));

const report = {
  schemaVersion: 1,
  skillRoot: root,
  pass: errors.length === 0,
  checkCount: checks.length,
  checks,
  errors,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
if (outputPath) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, serialized, "utf8");
}
console.log(serialized.trimEnd());
process.exit(report.pass ? 0 : 1);
