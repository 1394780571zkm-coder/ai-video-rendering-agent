import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const filePath = args[args.indexOf("--file") + 1];
const outPath = args[args.indexOf("--out") + 1];
if (!filePath) {
  console.error("用法：node scripts/parse-barrage-brief.mjs --file user-input.txt --out variables.generated.json");
  process.exit(1);
}

const text = fs.readFileSync(filePath, "utf8");
const field = (label, fallback = "") => {
  const match = text.match(new RegExp(`^${label}[：:]\\s*(.+)$`, "m"));
  return match?.[1]?.trim() || fallback;
};
const source = field("文稿");
if (source.length < 12 || source.length > 240) {
  console.error(`文稿必须为12至240字，当前为${source.length}字。`);
  process.exit(2);
}

let lines = source.split(/[，,。！？!?；;\r\n]+/).map((s) => s.trim()).filter(Boolean);
if (lines.length < 2) {
  const cut = Math.ceil(source.length / 2);
  lines = [source.slice(0, cut), source.slice(cut)];
}
if (lines.length > 12) {
  console.error(`短句最多12条，当前为${lines.length}条。请缩短口播或拆成另一段视频。`);
  process.exit(3);
}
const tooLong = lines.find((line) => line.length > 16);
if (tooLong) {
  console.error(`单条短句最多16字：${tooLong}`);
  process.exit(4);
}
const lineCount = lines.length;
const durationSeconds = Number((1.55 + (lineCount - 1) * 1.65 + 2.2).toFixed(2));
const mediaInput = field("媒体类型", "image").toLowerCase();
const mediaKind = ["video", "视频"].includes(mediaInput) ? "video" : "image";
const mediaFitInput = field("媒体适配", "cover").toLowerCase();
const mediaFit = ["contain", "完整显示"].includes(mediaFitInput) ? "contain" : "cover";
const mediaSource = field("媒体路径");
if (!mediaSource) {
  console.error("必须填写媒体路径。");
  process.exit(5);
}
const projectRoot = process.cwd();
const validateLocalPath = (inputPath, label) => {
  const resolved = path.resolve(projectRoot, inputPath);
  const relative = path.relative(projectRoot, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    console.error(`${label}必须位于当前工程内部：${inputPath}`);
    process.exit(6);
  }
  if (!fs.existsSync(resolved)) {
    console.error(`${label}不存在：${inputPath}`);
    process.exit(7);
  }
};
validateLocalPath(mediaSource, "媒体文件");
const soundValue = field("启用音效", "否").toLowerCase();
const soundEnabled = ["是", "true", "yes", "1"].includes(soundValue);
const soundSource = field("音效路径");
if (soundEnabled) {
  if (!soundSource) {
    console.error("启用音效时必须填写音效路径。");
    process.exit(8);
  }
  validateLocalPath(soundSource, "音效文件");
}

const variables = {
  mediaKind,
  mediaFit,
  mediaSource,
  phrasesJson: JSON.stringify(lines),
  accentColor: field("强调色", "#f4d35e"),
  soundEnabled,
  soundSource,
  durationSeconds,
};
const output = `${JSON.stringify(variables, null, 2)}\n`;
if (outPath) fs.writeFileSync(outPath, output, "utf8");
else process.stdout.write(output);
