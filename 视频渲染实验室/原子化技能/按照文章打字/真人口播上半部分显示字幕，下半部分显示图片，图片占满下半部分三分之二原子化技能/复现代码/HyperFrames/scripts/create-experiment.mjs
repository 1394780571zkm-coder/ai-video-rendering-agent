import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1].trim() : "";
};
const number = valueAfter("--编号");
const topic = valueAfter("--主题");
const title = valueAfter("--题目");
const displayText = valueAfter("--文字");
const imageArgument = valueAfter("--图片");
const currentDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
if (!/^\d{2}$/u.test(number) || !topic || !title || !displayText || !imageArgument) {
  console.error('用法：node scripts/create-experiment.mjs --编号 02 --主题 "主题" --题目 "口播题目" --文字 "第一行｜第二行" --图片 "图片路径"');
  process.exit(1);
}
if (/[<>:"/\\|?*]/u.test(topic)) {
  throw new Error("实验主题不能包含 Windows 文件名禁用字符。");
}

const motherProject = process.cwd();
const skillRoot = path.resolve(motherProject, "..", "..");
const experimentRoot = path.join(skillRoot, "实验文件夹", `实验${number}_${topic}`);
if (fs.existsSync(experimentRoot)) {
  throw new Error(`实验目录已经存在：${experimentRoot}`);
}
const experimentProject = path.join(experimentRoot, "复现代码", "HyperFrames");
const sourceImage = path.resolve(process.cwd(), imageArgument);
if (!fs.existsSync(sourceImage)) throw new Error(`找不到图片：${sourceImage}`);
const extension = path.extname(sourceImage).toLowerCase();
if (![".png", ".jpg", ".jpeg", ".webp"].includes(extension)) {
  throw new Error("实验图片只接受 PNG、JPG、JPEG 或 WEBP。");
}

const excludedTop = new Set([".media", "outputs", "renders", "snapshots"]);
fs.cpSync(motherProject, experimentProject, {
  recursive: true,
  filter: (source) => {
    const relative = path.relative(motherProject, source);
    if (!relative) return true;
    const parts = relative.split(path.sep);
    if (excludedTop.has(parts[0])) return false;
    if (parts.includes("__pycache__")) return false;
    if (parts[0] === "assets" && ["images", "media", "text-metal", "text-plates"].includes(parts[1])) return false;
    if (["user-input.txt", "variables.generated.json"].includes(relative)) return false;
    return true;
  },
});

const materialsDir = path.join(experimentRoot, "素材");
const framesDir = path.join(experimentRoot, "复现代码", "检查帧");
const renderDir = path.join(experimentRoot, "渲染结果");
const projectImageDir = path.join(experimentProject, "assets", "images");
const projectMetalDir = path.join(experimentProject, "assets", "text-metal");
for (const directory of [materialsDir, framesDir, renderDir, projectImageDir, projectMetalDir]) {
  fs.mkdirSync(directory, { recursive: true });
}

const materialName = `IMG-01_背景${extension}`;
const materialPath = path.join(materialsDir, materialName);
const projectImagePath = path.join(projectImageDir, materialName);
fs.copyFileSync(sourceImage, materialPath);
fs.copyFileSync(sourceImage, projectImagePath);
fs.writeFileSync(
  path.join(experimentProject, "user-input.txt"),
  `题目：${title}\n显示文字：${displayText}\n背景图片：assets/images/${materialName}\n`,
  "utf8",
);

const prepareCommand = process.platform === "win32"
  ? [process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm.cmd", "run", "prepare"]]
  : ["npm", ["run", "prepare"]];
const prepare = spawnSync(prepareCommand[0], prepareCommand[1], {
  cwd: experimentProject,
  stdio: "inherit",
  encoding: "utf8",
});
if (prepare.error) throw prepare.error;
if (prepare.status !== 0) process.exit(prepare.status || 1);

const sha256 = (filePath) => crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();
const componentHash = sha256(path.join(experimentProject, "components", "split-caption-image-template.js"));
const styleHash = sha256(path.join(experimentProject, "components", "split-caption-image-template.css"));
const variables = JSON.parse(fs.readFileSync(path.join(experimentProject, "variables.generated.json"), "utf8"));

fs.writeFileSync(
  path.join(experimentRoot, "测试题目.md"),
  `---\ntitle: ${title}\nstatus: 实验中\nscope: 本次口播与显示文字\nupdated: ${currentDate}\n---\n\n# 测试题目\n\n## 口播文稿题目\n\n${title}\n\n## 本次口播文稿\n\n${displayText.replace("｜", "，")}\n\n## 画面显示文字\n\n- 第一行：${variables.line1}\n- 第二行：${variables.line2 || "无"}\n\n## 明确输入\n\n- 画布：16:9，1920×1080。\n- 背景图片：\`素材/${materialName}\`。\n- 成片保持无音轨，不擅自生成口播声音。\n`,
  "utf8",
);
fs.writeFileSync(
  path.join(experimentRoot, "测试分析过程.md"),
  `---\ntitle: ${topic}实验分析\nstatus: 实验中\nscope: 本次模板替换与可审计制作决定\nupdated: ${currentDate}\n---\n\n# 测试分析过程\n\n## 输入理解\n\n- 画面只表达最终观点，不展开完整论证。\n- 本次只替换 \`IMG-01\` 背景图与两行显示文字。\n- 金属字由程序按准确汉字临时生成，固定构图与动画组件不改写。\n\n## 模板复用证据\n\n- 模板代码 SHA-256：\`${componentHash}\`。\n- 模板样式 SHA-256：\`${styleHash}\`。\n- 母工程与实验工程应保持以上两个哈希一致。\n\n## 待完成\n\n- 运行模板保障检查、HyperFrames 检查、关键帧诊断与真实渲染。\n- 目视检查上区黑白近景、下区彩色图片、金属字和固定分割线。\n`,
  "utf8",
);
fs.writeFileSync(
  path.join(experimentRoot, "素材需求清单.md"),
  `---\ntitle: ${topic}素材需求清单\nstatus: 已准备\nscope: 本次实验实际素材\nupdated: ${currentDate}\n---\n\n# 素材需求清单\n\n| 编号 | 文稿用途 | 素材内容 | 来源方式 | 规格 | 实际路径 | 使用状态 |\n|---|---|---|---|---|---|---|\n| IMG-01 | 解释最终观点 | 与“${topic}”直接相关的横屏主题图片 | 已准备的本地位图 | 16:9；上下裁切后主体仍可辨；无文字与水印 | \`素材/${materialName}\` | 已复制进实验工程 |\n| TEXT-01 | 第一行前景字 | ${variables.line1} | 程序按本地字体生成金属 PNG | 精确汉字轮廓、透明背景 | \`复现代码/HyperFrames/assets/text-metal/line-1-metal.png\` | 已生成 |\n| TEXT-02 | 第二行前景字 | ${variables.line2 || "无"} | 程序按本地字体生成金属 PNG | 精确汉字轮廓、透明背景 | \`复现代码/HyperFrames/assets/text-metal/line-2-metal.png\` | ${variables.line2 ? "已生成" : "不使用"} |\n`,
  "utf8",
);
fs.writeFileSync(
  path.join(experimentRoot, "验收记录.md"),
  `---\ntitle: ${topic}验收记录\nstatus: 待验收\nscope: 本次最终 MP4 的真实检查\nupdated: ${currentDate}\n---\n\n# 验收记录\n\n## 验收对象\n\n- 最终 MP4：待渲染。\n- 对应代码：\`复现代码/HyperFrames/\`。\n- 对应参数：\`复现代码/HyperFrames/variables.generated.json\`。\n\n## 实际检查\n\n| 检查项 | 方法 | 结果 | 证据路径 |\n|---|---|---|---|\n| 模板组件未被重写 | SHA-256 对照 | 待检查 | \`测试分析过程.md\` |\n| HyperFrames 完整检查 | \`npm.cmd run check\` | 待检查 | 待补 |\n| 关键帧与接触表 | 实际截图与目视 | 待检查 | \`复现代码/检查帧/\` |\n| 视频流与音轨 | \`ffprobe\` | 待检查 | 待补 |\n\n## 最终结论\n\n待真实渲染后填写；不得提前标记通过。\n`,
  "utf8",
);

console.log(`实验包已建立：${experimentRoot}`);
console.log("下一步：在实验工程运行 npm.cmd run check，再运行 npm.cmd run render:user。");
