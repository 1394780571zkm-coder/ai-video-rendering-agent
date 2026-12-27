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
const briefFile = valueAfter("--brief-file");
const requestedTopic = valueAfter("--topic");
const requestedNumber = valueAfter("--number");
const planOnly = args.includes("--plan-only");
if (!briefFile) {
  console.error("用法：node scripts/produce-tilted-barrage-experiment.mjs --brief-file <输入TXT> [--topic <实验主题>] [--number <编号>] [--plan-only]");
  process.exit(1);
}

const sourceBrief = path.resolve(briefFile);
if (!fs.existsSync(sourceBrief)) throw new Error(`找不到输入文件：${sourceBrief}`);
let brief = fs.readFileSync(sourceBrief, "utf8");
const field = (label) => brief.match(new RegExp(`^${label}[：:]\\s*(.+)$`, "m"))?.[1]?.trim() || "";
const topic = String(requestedTopic || field("主题") || field("文稿").slice(0, 12) || "观点弹幕")
  .replace(/[<>:"/\\|?*]/g, "_");
const numbers = fs.readdirSync(experimentsRoot, { withFileTypes: true })
  .filter((item) => item.isDirectory())
  .map((item) => Number(item.name.match(/^实验(\d+)_/)?.[1]))
  .filter(Number.isFinite);
const number = requestedNumber || String((numbers.length ? Math.max(...numbers) : 0) + 1).padStart(2, "0");
if (!/^\d{2}$/u.test(number)) throw new Error("实验编号必须是两位数字。");

const mediaRaw = field("媒体路径");
if (!mediaRaw) throw new Error("输入文件必须填写“媒体路径”。");
const sourceMedia = path.isAbsolute(mediaRaw) ? mediaRaw : path.resolve(path.dirname(sourceBrief), mediaRaw);
if (!fs.existsSync(sourceMedia)) throw new Error(`找不到媒体：${sourceMedia}`);
const soundEnabled = /^(是|true|yes|1)$/i.test(field("启用音效"));
const soundRaw = field("音效路径");
const sourceSound = soundEnabled
  ? (path.isAbsolute(soundRaw) ? soundRaw : path.resolve(path.dirname(sourceBrief), soundRaw))
  : "";
if (soundEnabled && (!sourceSound || !fs.existsSync(sourceSound))) throw new Error("已启用音效，但找不到音效文件。");

const experimentName = `实验${number}_${topic}`;
const experimentRoot = path.join(experimentsRoot, experimentName);
const projectRoot = path.join(experimentRoot, "复现代码", "HyperFrames");
const outputName = `${experimentName}.mp4`;
console.log(JSON.stringify({ number, topic, briefFile: sourceBrief, media: sourceMedia, experimentRoot }, null, 2));
if (planOnly) process.exit(0);
if (fs.existsSync(experimentRoot)) throw new Error(`实验目录已存在：${experimentRoot}`);

fs.cpSync(motherProject, projectRoot, {
  recursive: true,
  filter: (source) => !["outputs", "snapshots", ".media"].includes(path.basename(source)),
});
for (const directory of [
  path.join(projectRoot, "outputs"),
  path.join(projectRoot, "snapshots"),
  path.join(projectRoot, "assets", "media"),
  path.join(experimentRoot, "素材"),
  path.join(experimentRoot, "复现代码", "检查帧"),
  path.join(experimentRoot, "渲染结果"),
]) fs.mkdirSync(directory, { recursive: true });

const mediaName = `MEDIA-01${path.extname(sourceMedia).toLowerCase()}`;
fs.copyFileSync(sourceMedia, path.join(projectRoot, "assets", "media", mediaName));
fs.copyFileSync(sourceMedia, path.join(experimentRoot, "素材", mediaName));
brief = brief.replace(/^媒体路径[：:].+$/m, `媒体路径：assets/media/${mediaName}`);
if (soundEnabled) {
  const soundName = `SFX-01${path.extname(sourceSound).toLowerCase()}`;
  fs.copyFileSync(sourceSound, path.join(projectRoot, "assets", "media", soundName));
  fs.copyFileSync(sourceSound, path.join(experimentRoot, "素材", soundName));
  brief = brief.replace(/^音效路径[：:].+$/m, `音效路径：assets/media/${soundName}`);
}
fs.writeFileSync(path.join(projectRoot, "user-input.txt"), brief.replace(/\r?\n/g, "\n"), "utf8");
fs.copyFileSync(sourceBrief, path.join(experimentRoot, "原始输入.txt"));
const packagePath = path.join(projectRoot, "package.json");
const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
packageJson.scripts["render:user"] = packageJson.scripts["render:user"].replace(/--output\s+\S+/, `--output outputs/${outputName}`);
fs.writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`, "utf8");

const run = (command, commandArgs) => {
  const result = process.platform === "win32" && /\.(cmd|bat)$/i.test(command)
    ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command, ...commandArgs], { cwd: projectRoot, stdio: "inherit" })
    : spawnSync(command, commandArgs, { cwd: projectRoot, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
};
run("npm.cmd", ["run", "build:variables"]);
run("npm.cmd", ["run", "check"]);
run("npm.cmd", ["run", "snapshot"]);
run("npm.cmd", ["run", "render:user"]);

const innerOutput = path.join(projectRoot, "outputs", outputName);
const finalOutput = path.join(experimentRoot, "渲染结果", outputName);
if (!fs.existsSync(innerOutput) || fs.statSync(innerOutput).size === 0) throw new Error("渲染结束但工程内没有成片。");
fs.copyFileSync(innerOutput, finalOutput);
fs.writeFileSync(path.join(experimentRoot, "测试题目.md"), `# 测试题目\n\n- 主题：${topic}\n- 原始输入：\`原始输入.txt\`\n`, "utf8");
fs.writeFileSync(path.join(experimentRoot, "测试分析过程.md"), "# 测试分析过程\n\n本实验只替换媒体、口播拆句、媒体适配、强调色及授权音效变量；斜角窗、五槽气泡、上移和悬浮组件不改写。\n", "utf8");
fs.writeFileSync(path.join(experimentRoot, "素材需求清单.md"), `# 素材需求清单\n\n| 编号 | 素材 | 路径 | 状态 |\n|---|---|---|---|\n| MEDIA-01 | 本次媒体 | \`素材/${mediaName}\` | 已复制 |\n`, "utf8");
fs.writeFileSync(path.join(experimentRoot, "验收记录.md"), `# 验收记录\n\n- 模板接入、HyperFrames 检查、快照和正式渲染已完成。\n- 最终 MP4：\`渲染结果/${outputName}\`。\n- 最终画面仍需智能体查看实际 MP4 与关键帧后填写结论。\n`, "utf8");
const currentIndex = fs.readFileSync(indexPath, "utf8").replace(/\s+$/, "");
fs.writeFileSync(indexPath, `${currentIndex}\n| ${number} | ${topic} | 验证根目录模板替代入口 | 已生成，待真实画面复核 | 否，只派生实验 | \`${experimentName}/验收记录.md\` |\n`, "utf8");
console.log(`实验已生成：${experimentRoot}`);

