import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const motherProject = path.join(skillRoot, "复现代码", "HyperFrames");
const experimentsRoot = path.join(skillRoot, "实验文件夹");
const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : "";
};
const number = valueAfter("--编号");
const topic = valueAfter("--主题");
const title = valueAfter("--题目");
const displayText = valueAfter("--文字");
const imagePath = valueAfter("--图片");
const planOnly = args.includes("--plan-only");

if (!/^\d{2}$/u.test(number) || !topic || !title || !displayText || !imagePath) {
  console.error('用法：node scripts/produce-split-caption-experiment.mjs --编号 03 --主题 "主题" --题目 "口播题目" --文字 "第一行｜第二行" --图片 "本地图片路径" [--plan-only]');
  process.exit(1);
}

const experimentRoot = path.join(experimentsRoot, `实验${number}_${topic}`);
const experimentProject = path.join(experimentRoot, "复现代码", "HyperFrames");
const resolvedImage = path.resolve(imagePath);
if (!fs.existsSync(resolvedImage)) throw new Error(`找不到图片：${resolvedImage}`);
const plan = { number, topic, title, displayText, imagePath: resolvedImage, experimentRoot };
console.log(JSON.stringify(plan, null, 2));
if (planOnly) process.exit(0);

const run = (command, commandArgs, cwd) => {
  const result = process.platform === "win32" && /\.(cmd|bat)$/i.test(command)
    ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command, ...commandArgs], { cwd, stdio: "inherit" })
    : spawnSync(command, commandArgs, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
};

run(process.execPath, [
  "scripts/create-experiment.mjs",
  "--编号", number,
  "--主题", topic,
  "--题目", title,
  "--文字", displayText,
  "--图片", resolvedImage,
], motherProject);
run("npm.cmd", ["run", "check"], experimentProject);
run("npm.cmd", ["run", "snapshot"], experimentProject);
run("npm.cmd", ["run", "render:user"], experimentProject);

const output = path.join(experimentRoot, "渲染结果", "上字幕下图片_成片.mp4");
if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
  throw new Error(`渲染结束但没有得到成片：${output}`);
}
fs.appendFileSync(
  path.join(experimentRoot, "验收记录.md"),
  "\n## 根目录模板入口执行结果\n\n- 模板检查、HyperFrames 检查、快照和正式渲染已完成。\n- 最终画面仍需智能体查看实际 MP4 与关键帧后填写结论。\n",
  "utf8",
);
console.log(`实验已生成：${experimentRoot}`);
