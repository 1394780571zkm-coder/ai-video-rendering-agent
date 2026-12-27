import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const skillDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const projectDir = path.join(skillDir, "复现代码", "HyperFrames");
const args = process.argv.slice(2);

function valueAfter(flag, fallback) {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

function run(command, commandArgs, cwd) {
  const result = spawnSync(command, commandArgs, {
    cwd,
    stdio: "inherit",
    shell: false,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const npxCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
const input = path.resolve(skillDir, valueAfter("--input", path.join("复现代码", "HyperFrames", "用户输入.json")));
const output = path.resolve(skillDir, valueAfter("--output", path.join("最终渲染", "快速名词关系网_无声.mp4")));
const quality = args.includes("--draft") ? "draft" : "high";

mkdirSync(path.dirname(output), { recursive: true });
run(process.execPath, [path.join("scripts", "build-input.mjs"), input], projectDir);
run(process.execPath, [npxCli, "--yes", "hyperframes@0.7.83", "check", "--snapshots"], projectDir);
run(process.execPath, [npxCli, "--yes", "hyperframes@0.7.83", "render", "--quality", quality, "--format", "mp4", "--output", output], projectDir);
