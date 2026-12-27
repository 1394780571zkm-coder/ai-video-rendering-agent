import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const projectDir = process.cwd();
const possibleExperimentRoot = path.resolve(projectDir, "..", "..");
const isExperiment = path.basename(path.dirname(possibleExperimentRoot)) === "实验文件夹";
const outputPath = isExperiment
  ? path.join(possibleExperimentRoot, "渲染结果", "上字幕下图片_成片.mp4")
  : path.join(projectDir, "outputs", "母工程基线_上字幕下图片.mp4");
fs.mkdirSync(path.dirname(outputPath), { recursive: true });

const renderArgs = [
  "--yes",
  "hyperframes@0.7.71",
  "render",
  ".",
  "--variables-file",
  "variables.generated.json",
  "--strict-variables",
  "--quality",
  "high",
  "--output",
  outputPath,
  "--no-browser-gpu",
  "--low-memory-mode",
  "--browser-timeout",
  "180",
  "--player-ready-timeout",
  "120000",
];
const renderCommand = process.platform === "win32"
  ? [process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npx.cmd", ...renderArgs]]
  : ["npx", renderArgs];
const result = spawnSync(
  renderCommand[0],
  renderCommand[1],
  {
    cwd: projectDir,
    stdio: "inherit",
    encoding: "utf8",
  },
);
if (result.error) throw result.error;
if (result.status !== 0) {
  process.exit(result.status || 1);
}
console.log(`渲染完成：${outputPath}`);
