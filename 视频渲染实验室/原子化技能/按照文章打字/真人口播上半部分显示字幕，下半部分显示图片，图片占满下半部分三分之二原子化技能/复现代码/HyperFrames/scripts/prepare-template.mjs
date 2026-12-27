import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const valueAfter = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const projectDir = process.cwd();
const inputPath = path.resolve(projectDir, valueAfter("--file", "user-input.txt"));
const variablesPath = path.resolve(projectDir, valueAfter("--out", "variables.generated.json"));

if (!fs.existsSync(inputPath)) {
  throw new Error(`找不到输入文件：${inputPath}`);
}

const inputText = fs.readFileSync(inputPath, "utf8");
const field = (label, fallback = "") => {
  const match = inputText.match(new RegExp(`^${label}[：:][ \\t]*([^\\r\\n]*)$`, "m"));
  return match?.[1]?.trim() || fallback;
};
const countVisibleChars = (text) => [...text].filter((character) => !/\s/u.test(character)).length;

function splitDisplayText(text) {
  const explicit = text
    .split(/[｜|]/u)
    .map((line) => line.trim())
    .filter(Boolean);
  if (explicit.length > 1) return explicit;

  const characters = [...text.trim()];
  if (characters.length <= 22) return [characters.join("")];

  const half = characters.length / 2;
  const candidates = characters
    .map((character, index) => ("，。！？；、".includes(character) ? index + 1 : -1))
    .filter((index) => index >= 8 && index <= characters.length - 8)
    .sort((a, b) => Math.abs(a - half) - Math.abs(b - half));
  const splitAt = candidates[0] || Math.ceil(characters.length / 2);
  return [
    characters.slice(0, splitAt).join("").trim(),
    characters.slice(splitAt).join("").trim(),
  ].filter(Boolean);
}

const rawDisplay = field("显示文字");
const legacyLines = [field("第一行", field("第一句")), field("第二行", field("第二句"))]
  .map((line) => line.trim())
  .filter(Boolean);
const lines = rawDisplay ? splitDisplayText(rawDisplay) : legacyLines;

if (lines.length < 1 || lines.length > 2) {
  throw new Error("显示文字必须能放入一至两行；需要更多行时，本次任务退出模板直跑。");
}
const totalChars = countVisibleChars(lines.join(""));
if (totalChars > 50) {
  throw new Error(`显示文字最多50字，当前为${totalChars}字；请先提炼真正需要上画面的结论。`);
}
if (lines.some((line) => countVisibleChars(line) > 30)) {
  throw new Error("单行最多30字；请用“｜”明确分成两行，或缩短显示文字。");
}

const imageInput = field("背景图片", "assets/images/IMG-01_背景.jpg");
const sourceImage = path.isAbsolute(imageInput)
  ? path.normalize(imageInput)
  : path.resolve(projectDir, imageInput);
if (!fs.existsSync(sourceImage) || !fs.statSync(sourceImage).isFile()) {
  throw new Error(`找不到背景图片：${sourceImage}`);
}
const extension = path.extname(sourceImage).toLowerCase();
if (![".png", ".jpg", ".jpeg", ".webp"].includes(extension)) {
  throw new Error("背景图片只接受 PNG、JPG、JPEG 或 WEBP。");
}

const imagesDir = path.join(projectDir, "assets", "images");
fs.mkdirSync(imagesDir, { recursive: true });
const targetImage = path.join(imagesDir, `IMG-01_背景${extension}`);
for (const filename of fs.readdirSync(imagesDir)) {
  if (/^IMG-01_(背景|上区|下区)\.(png|jpe?g|webp)$/iu.test(filename)) {
    const candidate = path.join(imagesDir, filename);
    if (path.normalize(candidate) !== path.normalize(sourceImage)) fs.rmSync(candidate);
  }
}
if (path.normalize(sourceImage) !== path.normalize(targetImage)) {
  fs.copyFileSync(sourceImage, targetImage);
}
const upperImage = path.join(imagesDir, `IMG-01_上区${extension}`);
const lowerImage = path.join(imagesDir, `IMG-01_下区${extension}`);
fs.copyFileSync(targetImage, upperImage);
fs.copyFileSync(targetImage, lowerImage);

const charInterval = 0.17;
const holdPerChar = 0.27;
const durationSeconds = Number((0.55 + totalChars * (charInterval + holdPerChar)).toFixed(2));
const variables = {
  upperImage: `assets/images/${path.basename(upperImage)}`,
  lowerImage: `assets/images/${path.basename(lowerImage)}`,
  line1: lines[0],
  line2: lines[1] || "",
  lineCount: lines.length,
  durationSeconds,
  charInterval,
  holdPerChar,
};
fs.writeFileSync(variablesPath, `${JSON.stringify(variables, null, 2)}\n`, "utf8");

const indexPath = path.join(projectDir, "index.html");
let html = fs.readFileSync(indexPath, "utf8");
const replaceVariableDefault = (source, id, value) => source.replace(
  new RegExp(`(\\{"id":"${id}"[^\\n]*"default":)(?:"(?:[^"\\\\]|\\\\.)*"|-?\\d+(?:\\.\\d+)?|true|false|null)`, "u"),
  `$1${JSON.stringify(value)}`,
);

html = replaceVariableDefault(html, "upperImage", variables.upperImage);
html = replaceVariableDefault(html, "lowerImage", variables.lowerImage);
html = replaceVariableDefault(html, "line1", variables.line1);
html = replaceVariableDefault(html, "line2", variables.line2);
html = replaceVariableDefault(html, "lineCount", variables.lineCount);
html = replaceVariableDefault(html, "durationSeconds", variables.durationSeconds);
html = html.replace(/data-duration="[^"]+"/gu, `data-duration="${durationSeconds}"`);
html = html.replace(
  /(<img id="split-upper-image"[^>]*\ssrc=")[^"]+(")/u,
  `$1${variables.upperImage}$2`,
);
html = html.replace(
  /(<img id="split-lower-image"[^>]*\ssrc=")[^"]+(")/u,
  `$1${variables.lowerImage}$2`,
);
fs.writeFileSync(indexPath, html, "utf8");

const motionPath = path.join(projectDir, "index.motion.json");
if (fs.existsSync(motionPath)) {
  const motion = JSON.parse(fs.readFileSync(motionPath, "utf8"));
  motion.duration = durationSeconds;
  fs.writeFileSync(motionPath, `${JSON.stringify(motion, null, 2)}\n`, "utf8");
}

const pythonCommand = process.platform === "win32" ? "py" : "python3";
const pythonArgs = process.platform === "win32"
  ? ["-3", "scripts/render-metal-text.py", "--variables", path.basename(variablesPath)]
  : ["scripts/render-metal-text.py", "--variables", path.basename(variablesPath)];
const metalResult = spawnSync(pythonCommand, pythonArgs, {
  cwd: projectDir,
  encoding: "utf8",
  stdio: "inherit",
});
if (metalResult.status !== 0) {
  throw new Error("金属字生成失败。");
}

console.log(`模板准备完成：${lines.length}行，${totalChars}字，${durationSeconds}秒。`);
console.log(`背景源图：assets/images/${path.basename(targetImage)}`);
console.log(`上区副本：${variables.upperImage}`);
console.log(`下区副本：${variables.lowerImage}`);
