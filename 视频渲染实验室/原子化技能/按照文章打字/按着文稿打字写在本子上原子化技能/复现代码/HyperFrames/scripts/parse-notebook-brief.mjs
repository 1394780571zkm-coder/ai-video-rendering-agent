import fs from "node:fs";

const args = process.argv.slice(2);
const filePath = args[args.indexOf("--file") + 1];
const outPath = args[args.indexOf("--out") + 1];
if (!filePath) {
  console.error("用法：node scripts/parse-notebook-brief.mjs --file user-input.txt --out variables.generated.json");
  process.exit(1);
}

const text = fs.readFileSync(filePath, "utf8");
const field = (label, fallback = "") => {
  const match = text.match(new RegExp(`^${label}[：:]\\s*(.+)$`, "m"));
  return match?.[1]?.trim() || fallback;
};

const bodyText = field("正文");
if (bodyText.length < 20 || bodyText.length > 100) {
  console.error(`正文必须为20至100字，当前为${bodyText.length}字。`);
  process.exit(2);
}

const explicitPaperTexture = field("纸张材质");
const paperTextureAliases = new Map([
  ["干净象牙纸", "paper-clean-ivory.png"],
  ["暖色档案纸", "paper-archival-warm.png"],
  ["冷色技术纸", "paper-technical-cool.png"],
  ["再生纤维纸", "paper-recycled-fiber.png"],
  ["paper-clean-ivory.png", "paper-clean-ivory.png"],
  ["paper-archival-warm.png", "paper-archival-warm.png"],
  ["paper-technical-cool.png", "paper-technical-cool.png"],
  ["paper-recycled-fiber.png", "paper-recycled-fiber.png"],
]);

const inferPaperTexture = () => {
  if (explicitPaperTexture) {
    const explicit = paperTextureAliases.get(explicitPaperTexture);
    if (!explicit) {
      console.error("纸张材质只允许：干净象牙纸、暖色档案纸、冷色技术纸、再生纤维纸。");
      process.exit(3);
    }
    return explicit;
  }
  const topicText = `${field("标题")} ${bodyText}`;
  if (/(历史|档案|回忆|往事|故事)/.test(topicText)) return "paper-archival-warm.png";
  if (/(科技|技术|工程|数据|人工智能|研究|成本|收入|交通|住房|房租|城市|经济)/.test(topicText)) {
    return "paper-technical-cool.png";
  }
  if (/(环保|自然|手作|植物|生活方式)/.test(topicText)) return "paper-recycled-fiber.png";
  return "paper-clean-ivory.png";
};

const strongEnds = [];
const softBreaks = [];
for (let i = 0; i < bodyText.length; i += 1) {
  if (/[。！？!?；;]/.test(bodyText[i])) strongEnds.push(i + 1);
  if (/[，,、：:]/.test(bodyText[i])) softBreaks.push(i + 1);
}

const charInterval = 0.27;
const typingStart = 1.0;
const minFirstPageChars = 48;
const maxFirstPageChars = 60;
const minSecondPageChars = 20;
const canFillBothPages = bodyText.length >= minFirstPageChars + minSecondPageChars;
const latestSafeFlip = Math.min(maxFirstPageChars, bodyText.length - minSecondPageChars);
const inSafeFlipRange = (index) => index >= minFirstPageChars && index <= latestSafeFlip;
const naturalFlip = strongEnds.find(inSafeFlipRange);
const pauseFlip = softBreaks.find(inSafeFlipRange);
const shouldFlip = canFillBothPages;
const flipIndex = shouldFlip ? naturalFlip ?? pauseFlip ?? latestSafeFlip : bodyText.length;

const flipAt = shouldFlip
  ? Number((typingStart + flipIndex * charInterval + 0.4).toFixed(2))
  : Number((typingStart + bodyText.length * charInterval + 1.8).toFixed(2));
const secondStart = shouldFlip ? Number((flipAt + 0.75).toFixed(2)) : flipAt;
const durationSeconds = shouldFlip
  ? Number((secondStart + (bodyText.length - flipIndex) * charInterval + 1.8).toFixed(2))
  : flipAt;

const variables = {
  title: field("标题", bodyText.slice(0, 6)),
  bodyText,
  pageTwoTitle: field("第二页标题", ""),
  flipIndex,
  flipAt,
  secondStart,
  durationSeconds,
  charInterval,
  paperTexture: inferPaperTexture(),
};

const output = `${JSON.stringify(variables, null, 2)}\n`;
if (outPath) fs.writeFileSync(outPath, output, "utf8");
else process.stdout.write(output);
