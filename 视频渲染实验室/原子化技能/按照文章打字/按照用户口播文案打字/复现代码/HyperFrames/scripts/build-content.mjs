import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlanFromText } from "./content-engine.mjs";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const args = { input: path.join(projectDir, "params", "默认测试文稿.txt"), planOnly: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--input") args.input = path.resolve(argv[++index]);
    else if (token === "--char-seconds") args.charSeconds = Number(argv[++index]);
    else if (token === "--line-char-seconds") args.lineCharSeconds = Number(argv[++index]);
    else if (token === "--plan-only") args.planOnly = true;
    else throw new Error(`未知参数: ${token}`);
  }
  return args;
}

function replaceDuration(html, id, duration) {
  const pattern = new RegExp(`(<(?:div|section)\\s+[^>]*id=["']${id}["'][\\s\\S]*?data-duration=["'])[^"']+(["'])`, "u");
  if (!pattern.test(html)) throw new Error(`index.html 缺少可写入时长的 #${id}`);
  return html.replace(pattern, `$1${duration}$2`);
}

const args = parseArgs(process.argv.slice(2));
if (!fs.existsSync(args.input)) throw new Error(`找不到口播文稿: ${args.input}`);

const rawText = fs.readFileSync(args.input, "utf8");
const plan = buildPlanFromText(rawText, {
  charSeconds: args.charSeconds,
  lineCharSeconds: args.lineCharSeconds,
});

if (!args.planOnly) {
  const generatedJs = `window.__TYPEWRITER_CONTENT__ = ${JSON.stringify(plan, null, 2)};\n`;
  fs.writeFileSync(path.join(projectDir, "content.generated.js"), generatedJs, "utf8");
  fs.writeFileSync(path.join(projectDir, "plan.generated.json"), `${JSON.stringify(plan, null, 2)}\n`, "utf8");

  const indexPath = path.join(projectDir, "index.html");
  let html = fs.readFileSync(indexPath, "utf8");
  html = replaceDuration(html, "root", plan.duration);
  html = replaceDuration(html, "typewriter-scene", plan.duration);
  fs.writeFileSync(indexPath, html, "utf8");

  const motionPath = path.join(projectDir, "index.motion.json");
  const motion = JSON.parse(fs.readFileSync(motionPath, "utf8"));
  motion.duration = plan.duration;
  fs.writeFileSync(motionPath, `${JSON.stringify(motion, null, 2)}\n`, "utf8");
}

process.stdout.write(`${JSON.stringify({
  ok: true,
  input: args.input,
  planOnly: args.planOnly,
  duration: plan.duration,
  segmentCount: plan.segmentCount,
  sourceCharCount: plan.sourceCharCount,
  charSeconds: plan.charSeconds,
  lineCharSeconds: plan.lineCharSeconds,
  timingRule: plan.timingRule,
  segments: plan.segments.map(({ index, text, charCount, start, typingStart, typeEnd, end, typingDuration, lineDuration, nextLineStart, holdDuration, accentText, camera }) => ({
    index: index + 1,
    text,
    charCount,
    start,
    typingStart,
    typeEnd,
    end,
    typingDuration,
    lineDuration,
    nextLineStart,
    holdDuration,
    accentText,
    camera,
  })),
}, null, 2)}\n`);
