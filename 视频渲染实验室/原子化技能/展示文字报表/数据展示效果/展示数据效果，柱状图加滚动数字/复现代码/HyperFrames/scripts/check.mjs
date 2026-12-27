import { spawnSync } from "node:child_process";

const executable = process.platform === "win32" ? "npx.cmd" : "npx";
const checks = [
  ["lint", "--verbose"],
  ["validate"],
  ["inspect"],
];

for (const args of checks) {
  const result = spawnSync(executable, ["--yes", "hyperframes@0.7.52", ...args], {
    cwd: process.cwd(),
    stdio: "inherit",
    shell: false,
  });
  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}
