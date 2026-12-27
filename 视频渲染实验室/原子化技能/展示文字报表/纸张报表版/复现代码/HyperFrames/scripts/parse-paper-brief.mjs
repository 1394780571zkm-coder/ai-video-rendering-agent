import fs from "node:fs";

const args = process.argv.slice(2);
const fileIndex = args.indexOf("--file");
const outIndex = args.indexOf("--out");
const filePath = fileIndex >= 0 ? args[fileIndex + 1] : null;
const outPath = outIndex >= 0 ? args[outIndex + 1] : null;

if (!filePath) {
  console.error("用法：node scripts/parse-paper-brief.mjs --file user-input.txt [--out variables.json]");
  process.exit(1);
}

const text = fs.readFileSync(filePath, "utf8");
const field = (label, fallback = "") => {
  const match = text.match(new RegExp(`^${label}[：:]\\s*(.+)$`, "m"));
  return match?.[1]?.trim() || fallback;
};

const angleInput = field("镜头角度", "auto").toLowerCase();
const angleMap = {
  "自动": "auto",
  "左": "left",
  "左倾": "left",
  "右": "right",
  "右倾": "right",
  "俯视": "top",
};
const cameraAngle = ["auto", "left", "right", "top"].includes(angleInput)
  ? angleInput
  : angleMap[angleInput] || "auto";
const showTitleText = field("显示标题开场", "是");
const effectInput = field("效果模式", "斜线提取").toLowerCase();
const effectMap = {
  "斜线提取": "callout",
  "数字提取": "callout",
  "重点提取": "callout",
  "翻译插入": "translate",
  "解释插入": "explain",
  "深度解释": "explain",
  "报表插图": "illustration",
  "插图": "illustration",
  "图表": "illustration",
};
const effectMode = ["callout", "translate", "illustration"].includes(effectInput)
  ? effectInput
  : effectMap[effectInput] || "callout";

const variables = {
  introTitle: field("开场标题", "重点数据解读"),
  reportTitle: field("报告标题", "阶段数据研究报告"),
  periodLabel: field("统计周期", "CURRENT PERIOD"),
  keyData: field("核心数据", "核心指标发生显著变化。"),
  explanation: field("解释口播", "这项变化说明真正的问题出现在结构，而不只是总量。"),
  englishOriginal: field("英文原文", "The highlighted result requires additional interpretation."),
  chineseTranslation: field("中文翻译", "高亮结论需要结合业务背景进一步解释。"),
  insertedText: field("插入文字", field("中文翻译", field("解释口播", "高亮结论需要结合业务背景进一步解释。"))),
  calloutValue: field("提取数字", "203.07亿元"),
  calloutCaption: field("提取说明", "核心数据"),
  illustrationTitle: field("插图标题", "数据结构对比"),
  effectMode,
  cameraAngle,
  showTitleIntro: /^(否|不|false|0|no)$/i.test(showTitleText) ? 0 : 1,
  accentColor: "#00d997"
};

const output = `${JSON.stringify(variables, null, 2)}\n`;
if (outPath) {
  fs.writeFileSync(outPath, output, "utf8");
  console.log(outPath);
} else {
  process.stdout.write(output);
}
