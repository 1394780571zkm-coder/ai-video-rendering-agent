import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const valueAfter = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const projectRoot = process.cwd();
const inputFile = valueAfter("--file", "params/本次内容.json");
const inputPath = path.resolve(projectRoot, inputFile);
const input = JSON.parse(fs.readFileSync(inputPath, "utf8"));
const outputRelative = String(input.outputFile || "outputs/本次成片.mp4");
const outputPath = path.resolve(projectRoot, outputRelative);
const outputsRoot = path.resolve(projectRoot, "outputs");

if (!/^[\p{L}\p{N}_ .\\/-]+\.mp4$/u.test(outputRelative)) {
  throw new Error("outputFile 只能包含中文、字母、数字、空格、下划线、连字符和路径分隔符。");
}
if (!(outputPath === outputsRoot || outputPath.startsWith(`${outputsRoot}${path.sep}`))) {
  throw new Error("outputFile 只能写入当前工程 outputs/。");
}
fs.mkdirSync(path.dirname(outputPath), { recursive: true });

const run = (program, programArgs) => {
  const result = spawnSync(program, programArgs, {
    cwd: projectRoot,
    stdio: "inherit"
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
};
const runNpx = (programArgs) => {
  if (process.platform !== "win32") {
    run("npx", programArgs);
    return;
  }
  run(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npx.cmd", ...programArgs]);
};

run(process.execPath, ["scripts/prepare-content.mjs", "--file", inputFile, "--out", "variables.generated.json"]);
run(process.execPath, ["scripts/check-template-connection.mjs"]);
runNpx(["--yes", "hyperframes@0.7.71", "check", "--strict"]);
runNpx([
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
  outputRelative,
  "--no-browser-gpu",
  "--low-memory-mode",
  "--browser-timeout",
  "180"
]);

if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
  throw new Error("渲染命令结束，但输出文件不存在或为空。");
}
console.log(`成片已生成：${outputRelative}`);
