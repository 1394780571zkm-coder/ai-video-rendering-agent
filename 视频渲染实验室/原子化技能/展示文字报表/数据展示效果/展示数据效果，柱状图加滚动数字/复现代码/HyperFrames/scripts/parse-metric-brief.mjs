import fs from "node:fs";

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outPath = outIndex >= 0 ? args[outIndex + 1] : null;
const fileIndex = args.indexOf("--file");
const filePath = fileIndex >= 0 ? args[fileIndex + 1] : null;
const positionalText = args
  .filter((_, index) => ![outIndex, outIndex + 1, fileIndex, fileIndex + 1].includes(index))
  .join(" ")
  .trim();
const text = filePath ? fs.readFileSync(filePath, "utf8").trim() : positionalText;

if (!text) {
  console.error("用法：node scripts/parse-metric-brief.mjs \"播放量突破500万\" [--out variables.json]，或 --file 用户输入.txt");
  process.exit(1);
}

const metricRules = [
  { kind: "money", pattern: /金额|营收|成交额|销售额|资金|融资|估值|市值|收入|成本|人民币|美元|元/, label: "金额", mode: "candlestick", accent: "#d63b43" },
  { kind: "views", pattern: /播放|观看|浏览|阅读|曝光|点击|访问量/, label: "播放量", mode: "bar", accent: "#e13d45" },
  { kind: "users", pattern: /用户|粉丝|订阅|人数|人口|访客|会员/, label: "用户量", mode: "line", accent: "#3578d4" },
  { kind: "sales", pattern: /销量|订单|成交量|出货|售出|卖出/, label: "销量", mode: "bar", accent: "#ef5b3d" },
];

const metric = metricRules.find((rule) => rule.pattern.test(text)) || {
  kind: "generic",
  label: "核心指标",
  mode: "line",
  accent: "#e13d45",
};

const seriesRows = text
  .split(/\r?\n/)
  .map((line) => line.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月[\t |：:]+([\d,]+(?:\.\d+)?)/))
  .filter(Boolean)
  .map((match) => ({
    year: Number(match[1]),
    month: Number(match[2]),
    value: Number(match[3].replace(/,/g, "")),
  }))
  .filter((row) => Number.isFinite(row.value));

const numberPattern = /(\d[\d,]*(?:\.\d+)?)\s*(千万|百万|万|亿|千)?/g;
const matches = [...text.matchAll(numberPattern)]
  .map((match) => ({ raw: match[0], number: Number(match[1].replace(/,/g, "")), magnitude: match[2] || "" }))
  .filter((item) => Number.isFinite(item.number));

if (!matches.length) {
  console.error("没有识别到阿拉伯数字目标值，请在文案中保留类似“500万”或“12.5亿”的写法。");
  process.exit(2);
}

const scale = { "": 1, 千: 1e3, 万: 1e4, 百万: 1e6, 千万: 1e7, 亿: 1e8 };
const target = matches.sort((a, b) => b.number * scale[b.magnitude] - a.number * scale[a.magnitude])[0];
const rawTargetValue = target.number * scale[target.magnitude];

let prefix = "";
let suffix = "";
if (metric.kind === "money") {
  prefix = /美元|美金/.test(text) ? "$" : "¥";
  suffix = /美元|美金/.test(text) ? "美元" : "元";
} else if (metric.kind === "views") {
  suffix = "次";
} else if (metric.kind === "users") {
  suffix = "人";
} else if (metric.kind === "sales") {
  suffix = /订单|成交量/.test(text) ? "单" : "件";
} else {
  suffix = text.match(/(?:千万|百万|万|亿|千)(元|美元|美金|次|人|件|单|口|吨|公里|台|个)/)?.[1] || "";
}

const axisMagnitude = target.magnitude || (rawTargetValue >= 1e8 ? "亿" : rawTargetValue >= 1e4 ? "万" : "");
const axisDivisor = scale[axisMagnitude];
const axisUnit = `${axisMagnitude}${suffix}`;

const explicitLabel = text.match(/([\u4e00-\u9fa5A-Za-z]{2,8})(?:达到|突破|涨到|增长到|超过|飙升到)/)?.[1];
const candidateLabel = explicitLabel?.split("的").at(-1);
const metricLabel = candidateLabel && !/^(最终|累计|当前|总计|全网)$/.test(candidateLabel) ? candidateLabel : metric.label;
const reportTitleMap = {
  money: `${metricLabel}资金趋势`,
  views: `${metricLabel}增长趋势`,
  users: `${metricLabel}累计趋势`,
  sales: `${metricLabel}阶段趋势`,
  generic: `${metricLabel}变化趋势`,
};
const labelsMap = {
  money: "起点,Q1,Q2,Q3,Q4,当前",
  views: "发布,1小时,6小时,12小时,24小时,当前",
  users: "第1周,第2周,第3周,第4周,第5周,当前",
  sales: "阶段1,阶段2,阶段3,阶段4,阶段5,当前",
  generic: "起点,阶段1,阶段2,阶段3,阶段4,当前",
};

let variables;
if (seriesRows.length >= 2) {
  const values = seriesRows.map((row) => row.value);
  const total = values.reduce((sum, value) => sum + value, 0);
  const average = Math.round(total / values.length);
  const maximum = Math.max(...values);
  const minimum = Math.min(...values);
  const chartStep = 10 ** Math.floor(Math.log10(Math.max(1, maximum)));
  const chartMaxValue = Math.ceil(maximum / chartStep) * chartStep;
  const first = seriesRows[0];
  const last = seriesRows.at(-1);
  const compactDate = (row) => `${String(row.year).slice(-2)}.${String(row.month).padStart(2, "0")}`;
  const longDate = (row) => `${row.year}.${String(row.month).padStart(2, "0")}`;
  const seriesAxisDivisor = maximum >= 1e8 ? 1e8 : maximum >= 1e4 ? 1e4 : 1;
  const seriesAxisMagnitude = seriesAxisDivisor === 1e8 ? "亿" : seriesAxisDivisor === 1e4 ? "万" : "";

  variables = {
    metricLabel: `${seriesRows.length}个月总${metric.label}`,
    startValue: 0,
    targetValue: total,
    prefix,
    unit: suffix,
    axisDivisor: seriesAxisDivisor,
    axisUnit: `${seriesAxisMagnitude}${suffix}`,
    metricKind: metric.kind,
    chartMode: metric.mode,
    reportTitle: `${longDate(first)}—${longDate(last)} 月度${metric.label}`,
    xLabels: seriesRows.map(compactDate).join(","),
    seriesValues: values.join(","),
    chartMaxValue,
    summaryText: `月均 ${average.toLocaleString("zh-CN")} · 最高 ${maximum.toLocaleString("zh-CN")} · 最低 ${minimum.toLocaleString("zh-CN")}`,
    accentColor: metric.accent,
  };
} else {
  variables = {
    metricLabel,
    startValue: 0,
    targetValue: rawTargetValue,
    prefix,
    unit: suffix,
    axisDivisor,
    axisUnit,
    metricKind: metric.kind,
    chartMode: metric.mode,
    reportTitle: reportTitleMap[metric.kind],
    xLabels: labelsMap[metric.kind],
    seriesValues: "",
    chartMaxValue: 0,
    summaryText: "",
    accentColor: metric.accent,
  };
}

const output = `${JSON.stringify(variables, null, 2)}\n`;
if (outPath) {
  fs.writeFileSync(outPath, output, "utf8");
  console.log(outPath);
} else {
  process.stdout.write(output);
}
