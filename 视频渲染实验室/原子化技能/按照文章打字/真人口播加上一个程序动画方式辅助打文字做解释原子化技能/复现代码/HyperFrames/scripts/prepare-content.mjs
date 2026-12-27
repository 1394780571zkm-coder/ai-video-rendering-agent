import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const valueAfter = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const projectRoot = process.cwd();
const inputPath = path.resolve(projectRoot, valueAfter("--file", "params/本次内容.json"));
const variablesPath = path.resolve(projectRoot, valueAfter("--out", "variables.generated.json"));
const defaultVideoRelative = "assets/videos/背景视频_默认_可复用.mp4";
const defaultVideoPath = path.resolve(projectRoot, defaultVideoRelative);
const allowedKinds = new Set(["提问", "陈述", "肯定"]);
const videoExtensions = new Set([".mp4", ".mov", ".webm"]);

const visibleLength = (value) => [...String(value).replace(/[\s，,。！？!?；;：:“”"'‘’（）()《》〈〉—…·]/g, "")].length;
const round = (value) => Number(value.toFixed(3));

const ensureQuestionMark = (text, kind) => {
  if (kind !== "提问" || /[？?]$/.test(text)) return text;
  return `${text.replace(/[。！!]$/, "")}？`;
};

if (!fs.existsSync(inputPath)) {
  throw new Error(`找不到内容输入：${inputPath}`);
}

const input = JSON.parse(fs.readFileSync(inputPath, "utf8"));
const topic = String(input.topic || "").trim();
if (visibleLength(topic) < 4 || visibleLength(topic) > 24) {
  throw new Error("主题应为四至二十四个可见字。");
}
if (!Array.isArray(input.items) || input.items.length < 3 || input.items.length > 7) {
  throw new Error("语义短句必须是连续的三至七条。");
}

const hasAnyTiming = input.items.some((item) => item.start !== undefined || item.end !== undefined);
if (hasAnyTiming && input.items.some((item) => item.start === undefined || item.end === undefined)) {
  throw new Error("使用真人口播时间码时，每条短句都必须同时填写 start 与 end。");
}

let cursor = 1.2;
const items = input.items.map((raw, index) => {
  const kind = String(raw.kind || "").trim();
  if (!allowedKinds.has(kind)) {
    throw new Error(`第${index + 1}条 kind 只能是“提问”“陈述”或“肯定”。`);
  }

  const text = ensureQuestionMark(String(raw.text || "").trim(), kind);
  const keyword = String(raw.keyword || "").trim();
  const textLength = visibleLength(text);
  const keywordLength = visibleLength(keyword);
  if (textLength < 6 || textLength > 20) {
    throw new Error(`第${index + 1}条短句应为六至二十个字，当前为${textLength}字。`);
  }
  if (keywordLength < 2 || keywordLength > 8 || !text.includes(keyword)) {
    throw new Error(`第${index + 1}条关键词应为二至八个字，并原样出现在短句中。`);
  }

  let start;
  let end;
  if (hasAnyTiming) {
    start = Number(raw.start);
    end = Number(raw.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 0.9) {
      throw new Error(`第${index + 1}条 start/end 无效，至少保留0.9秒。`);
    }
  } else {
    start = round(cursor);
    const hold = Math.min(2.5, Math.max(1.85, 1.9 + (textLength - 8) * 0.055));
    end = round(start + hold);
    cursor = end + 0.16;
  }

  return { start: round(start), end: round(end), kind, text, keyword };
});

for (let index = 1; index < items.length; index += 1) {
  if (items[index].start < items[index - 1].end) {
    throw new Error(`第${index + 1}条开始时间早于上一条结束时间。`);
  }
}

if (!fs.existsSync(defaultVideoPath)) {
  throw new Error("缺少固定复用背景视频 assets/videos/背景视频_默认_可复用.mp4。");
}

let backgroundVideo = defaultVideoRelative;
const requestedBackground = String(input.backgroundSource || "").trim();
if (requestedBackground) {
  const backgroundSource = path.resolve(projectRoot, requestedBackground);
  const extension = path.extname(backgroundSource).toLowerCase();
  if (
    !fs.existsSync(backgroundSource)
    || !videoExtensions.has(extension)
    || !(backgroundSource === projectRoot || backgroundSource.startsWith(`${projectRoot}${path.sep}`))
  ) {
    throw new Error("backgroundSource 如填写，必须指向当前工程内现有的 MP4、MOV 或 WEBM 视频。");
  }
  const videoTarget = path.resolve(projectRoot, `assets/videos/当前背景${extension}`);
  if (backgroundSource !== videoTarget) {
    fs.copyFileSync(backgroundSource, videoTarget);
  }
  backgroundVideo = path.relative(projectRoot, videoTarget).split(path.sep).join("/");
}

const durationSeconds = round(items.at(-1).end + 0.8);
const variables = {
  topic,
  backgroundVideo,
  summaryItemsJson: JSON.stringify(items),
  lineCount: items.length,
  durationSeconds
};

fs.writeFileSync(variablesPath, `${JSON.stringify(variables, null, 2)}\n`, "utf8");
const compositionPath = path.resolve(projectRoot, "index.html");
const composition = fs.readFileSync(compositionPath, "utf8");
const synchronizedComposition = composition.replace(/data-duration="[0-9.]+"/g, `data-duration="${durationSeconds}"`);
fs.writeFileSync(compositionPath, synchronizedComposition, "utf8");
console.log(
  `内容已准备：${items.length}条短句，${durationSeconds}秒，`
  + `${requestedBackground ? `已复用指定背景视频 ${backgroundVideo}` : `已复用固定背景视频 ${defaultVideoRelative}`}。`
);
