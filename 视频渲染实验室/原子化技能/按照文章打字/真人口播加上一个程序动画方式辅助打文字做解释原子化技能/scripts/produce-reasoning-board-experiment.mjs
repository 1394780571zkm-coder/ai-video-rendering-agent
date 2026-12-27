import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const motherProject = path.join(skillRoot, "复现代码", "HyperFrames");
const experimentsRoot = path.join(skillRoot, "实验文件夹");
const indexPath = path.join(experimentsRoot, "实验索引.md");
const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : "";
};
const inputFile = valueAfter("--input-file");
const requestedTopic = valueAfter("--topic");
const requestedNumber = valueAfter("--number");
const planOnly = args.includes("--plan-only");
if (!inputFile) {
  console.error("用法：node scripts/produce-reasoning-board-experiment.mjs --input-file <内容JSON> [--topic <实验主题>] [--number <编号>] [--plan-only]");
  process.exit(1);
}

const sourceInputPath = path.resolve(inputFile);
if (!fs.existsSync(sourceInputPath)) throw new Error(`找不到内容输入：${sourceInputPath}`);
const input = JSON.parse(fs.readFileSync(sourceInputPath, "utf8"));
const topic = String(requestedTopic || input.topic || "").trim().replace(/[<>:"/\\|?*]/g, "_");
if (!topic) throw new Error("缺少实验主题。");
const usedNumbers = new Set(fs.readdirSync(experimentsRoot, { withFileTypes: true })
  .filter((item) => item.isDirectory())
  .map((item) => Number(item.name.match(/^实验(\d+)_/)?.[1]))
  .filter(Number.isFinite));
const availableNumber = Array.from({ length: 99 }, (_, index) => index + 1)
  .find((candidate) => !usedNumbers.has(candidate));
if (!requestedNumber && !availableNumber) throw new Error("实验编号 01 至 99 已全部占用。");
const number = requestedNumber || String(availableNumber).padStart(2, "0");
if (!/^\d{2}$/u.test(number)) throw new Error("实验编号必须是两位数字。");

const backgroundRaw = String(input.backgroundSource || "").trim();
let sourceBackground = "";
let extension = "";
if (backgroundRaw) {
  const besideInput = path.resolve(path.dirname(sourceInputPath), backgroundRaw);
  const besideProject = path.resolve(path.dirname(sourceInputPath), "..", backgroundRaw);
  sourceBackground = path.isAbsolute(backgroundRaw)
    ? backgroundRaw
    : (fs.existsSync(besideInput) ? besideInput : besideProject);
  if (!fs.existsSync(sourceBackground)) throw new Error(`找不到背景视频：${sourceBackground}`);
  extension = path.extname(sourceBackground).toLowerCase();
  if (![".mp4", ".mov", ".webm"].includes(extension)) throw new Error("背景只接受现有的 MP4、MOV 或 WEBM 视频。");
}

const experimentName = `实验${number}_${topic}`;
const experimentRoot = path.join(experimentsRoot, experimentName);
const projectRoot = path.join(experimentRoot, "复现代码", "HyperFrames");
const outputName = `${experimentName}.mp4`;
const plan = {
  number,
  topic,
  inputFile: sourceInputPath,
  background: sourceBackground || "复用母工程 assets/videos/背景视频_默认_可复用.mp4",
  experimentRoot
};
console.log(JSON.stringify(plan, null, 2));
if (planOnly) process.exit(0);
if (fs.existsSync(experimentRoot)) throw new Error(`实验目录已存在：${experimentRoot}`);

fs.cpSync(motherProject, projectRoot, {
  recursive: true,
  filter: (source) => !["outputs", "snapshots"].includes(path.basename(source)),
});
for (const directory of [
  path.join(projectRoot, "outputs"),
  path.join(projectRoot, "snapshots"),
  path.join(experimentRoot, "素材"),
  path.join(experimentRoot, "复现代码", "检查帧"),
  path.join(experimentRoot, "渲染结果"),
]) fs.mkdirSync(directory, { recursive: true });

const backgroundName = sourceBackground ? `VID-01_背景视频${extension}` : "";
if (sourceBackground) {
  fs.copyFileSync(sourceBackground, path.join(projectRoot, "params", backgroundName));
  fs.copyFileSync(sourceBackground, path.join(experimentRoot, "素材", backgroundName));
}
const experimentInput = {
  ...input,
  backgroundSource: sourceBackground ? `params/${backgroundName}` : "",
  outputFile: `outputs/${outputName}`,
};
fs.writeFileSync(path.join(projectRoot, "params", "本次内容.json"), `${JSON.stringify(experimentInput, null, 2)}\n`, "utf8");
fs.copyFileSync(sourceInputPath, path.join(experimentRoot, "原始内容输入.json"));

const run = (command, commandArgs) => {
  const result = process.platform === "win32" && /\.(cmd|bat)$/i.test(command)
    ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command, ...commandArgs], { cwd: projectRoot, stdio: "inherit" })
    : spawnSync(command, commandArgs, { cwd: projectRoot, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
};
run("npm.cmd", ["run", "render:content"]);
run("npm.cmd", ["run", "snapshot"]);

const innerOutput = path.join(projectRoot, "outputs", outputName);
const finalOutput = path.join(experimentRoot, "渲染结果", outputName);
if (!fs.existsSync(innerOutput) || fs.statSync(innerOutput).size === 0) throw new Error("渲染结束但工程内没有成片。");
fs.copyFileSync(innerOutput, finalOutput);
const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
const backgroundRecord = sourceBackground
  ? `素材/${backgroundName}`
  : "复现代码/HyperFrames/assets/videos/背景视频_默认_可复用.mp4";
fs.writeFileSync(path.join(experimentRoot, "测试题目.md"), `# 测试题目\n\n- 主题：${topic}\n- 输入：\`原始内容输入.json\`\n- 背景视频：\`${backgroundRecord}\`\n`, "utf8");
fs.writeFileSync(path.join(experimentRoot, "测试分析过程.md"), `# 测试分析过程\n\n本实验只替换主题、三至七条语义短句、关键词、类型和派生时长；背景视频直接复用，固定半透明推理板组件与动画不改写。\n`, "utf8");
fs.writeFileSync(path.join(experimentRoot, "素材需求清单.md"), `# 素材需求清单\n\n| 编号 | 素材 | 路径 | 状态 |\n|---|---|---|---|\n| VID-01 | 背景视频 | \`${backgroundRecord}\` | ${sourceBackground ? "复用用户现有视频" : "复用技能内固定视频"} |\n`, "utf8");
fs.writeFileSync(path.join(experimentRoot, "验收记录.md"), `---\nstatus: 待真实画面复核\nupdated: ${date}\n---\n\n# 验收记录\n\n- 模板接入检查、HyperFrames 严格检查、正式渲染和快照已完成。\n- 最终 MP4：\`渲染结果/${outputName}\`。\n- 智能体仍需查看实际成片与关键帧后填写最终视觉结论。\n`, "utf8");
const currentIndex = fs.readFileSync(indexPath, "utf8").replace(/\s+$/, "");
fs.writeFileSync(indexPath, `${currentIndex}\n| ${number} | ${topic} | 验证根目录模板替代入口 | 已生成，待真实画面复核 | 否，只派生实验 | [[${experimentName}/验收记录]] |\n`, "utf8");
console.log(`实验已生成：${experimentRoot}`);
