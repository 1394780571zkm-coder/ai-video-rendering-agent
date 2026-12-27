import { spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const 当前目录 = path.dirname(fileURLToPath(import.meta.url));
const 技能根目录 = path.resolve(当前目录, "..", "..");
const 实验根目录 = path.join(技能根目录, "实验文件夹");
const 渲染器 = path.join(当前目录, "本地逐帧渲染.mjs");
const 过滤 = process.argv[2] || "";

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: "inherit" });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`子进程退出码：${code}`))));
  });
}

const 实验目录列表 = (await readdir(实验根目录, { withFileTypes: true }))
  .filter((item) => item.isDirectory() && (!过滤 || item.name.includes(过滤)))
  .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));

for (const 实验目录 of 实验目录列表) {
  const 绝对实验目录 = path.join(实验根目录, 实验目录.name);
  const files = await readdir(绝对实验目录);
  const 参数文件名 = files.find((name) => /^测试参数_.+\.json$/u.test(name));
  if (!参数文件名) {
    console.warn(`跳过，没有测试参数：${实验目录.name}`);
    continue;
  }
  const 参数路径 = path.join(绝对实验目录, 参数文件名);
  const 参数 = JSON.parse(await readFile(参数路径, "utf8"));
  const 输出文件名 = 参数.outputFile || `${实验目录.name}_${参数.styleId}.mp4`;
  const 输出路径 = path.join(绝对实验目录, "渲染结果", 输出文件名);
  console.log(`\n=== 渲染 ${实验目录.name} / ${参数.styleId} ===`);
  await run([渲染器, 参数路径, 输出路径]);
}

console.log("\n全部实验渲染完成");

