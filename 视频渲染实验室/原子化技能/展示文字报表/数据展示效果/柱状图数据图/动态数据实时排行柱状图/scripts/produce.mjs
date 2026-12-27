import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const parentRoot = path.resolve(skillRoot, "..");
const projectRoot = path.join(skillRoot, "复现代码", "HyperFrames");
const defaultConfig = path.join(skillRoot, "实验文件夹", "实验01_高考各省动态实时排行", "输入数据.json");

const args = process.argv.slice(2);
const valueAfter = (flag, fallback = null) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : fallback;
};

const configPath = path.resolve(valueAfter("--config", defaultConfig));
const shouldRender = args.includes("--render");
const requestedOutputPath = path.resolve(
  valueAfter("--output", path.join(projectRoot, "renders", "dynamic-ranking-bar-race-example.mp4")),
);

const nextAvailableOutput = (requested) => {
  if (!fs.existsSync(requested)) return requested;
  const extension = path.extname(requested);
  const stem = requested.slice(0, -extension.length);
  for (let index = 1; index < 1000; index += 1) {
    const suffix = index === 1 ? "_新版" : `_新版_${index}`;
    const candidate = `${stem}${suffix}${extension}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error("无法找到可用的新输出文件名");
};
const outputPath = shouldRender ? nextAvailableOutput(requestedOutputPath) : requestedOutputPath;

if (!fs.existsSync(configPath)) {
  console.error(`输入文件不存在：${configPath}`);
  process.exit(2);
}

const ensureCopy = (source, destination) => {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
};

ensureCopy(
  path.join(parentRoot, "共享视觉实现", "chart-shell.css"),
  path.join(projectRoot, "assets", "styles", "chart-shell.css"),
);
ensureCopy(
  path.join(parentRoot, "共享素材", "字体", "JinzisheBianzheng-Regular.ttf"),
  path.join(projectRoot, "assets", "fonts", "JinzisheBianzheng-Regular.ttf"),
);
ensureCopy(
  path.join(parentRoot, "共享素材", "字体", "Geom-Regular.otf"),
  path.join(projectRoot, "assets", "fonts", "Geom-Regular.otf"),
);

const run = (command, commandArgs) => {
  const useCmdWrapper = process.platform === "win32" && /\.(cmd|bat)$/i.test(command);
  const executable = useCmdWrapper ? process.env.ComSpec || "cmd.exe" : command;
  const executableArgs = useCmdWrapper ? ["/d", "/s", "/c", command, ...commandArgs] : commandArgs;
  const result = spawnSync(executable, executableArgs, {
    cwd: projectRoot,
    stdio: "inherit",
    shell: false,
  });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status || 1);
};

run(process.execPath, [
  path.join(projectRoot, "scripts", "build-data.mjs"),
  "--config",
  configPath,
  "--out",
  path.join(projectRoot, "data.generated.js"),
]);
run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "verify:invariants"]);
run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "check"]);

if (shouldRender) {
  if (outputPath !== requestedOutputPath) {
    console.warn(`目标文件已存在，为避免覆盖已改用：${outputPath}`);
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  run(process.platform === "win32" ? "npm.cmd" : "npm", [
    "run",
    "render",
    "--",
    "--quality",
    "high",
    "--workers",
    "5",
    "--browser-timeout",
    "120",
    "--output",
    outputPath,
  ]);
}

console.log(JSON.stringify({
  ok: true,
  config: configPath,
  rendered: shouldRender,
  requestedOutput: shouldRender ? requestedOutputPath : null,
  output: shouldRender ? outputPath : null,
}, null, 2));
