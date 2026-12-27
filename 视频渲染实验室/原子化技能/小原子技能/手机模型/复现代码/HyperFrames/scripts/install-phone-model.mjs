#!/usr/bin/env node

import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const sourceRoot = path.resolve(scriptDir, "..");
const force = process.argv.includes("--force");
const targetArg = process.argv.slice(2).find((arg) => arg !== "--force");

if (!targetArg) {
  console.error("用法：node scripts/install-phone-model.mjs <目标 HyperFrames 工程目录> [--force]");
  process.exit(1);
}

const targetRoot = path.resolve(targetArg);
const files = [
  "assets/model/explodable-phone-model.js",
  "assets/vendor/three/three.module.min.js",
  "assets/vendor/three/three.core.min.js",
  "assets/vendor/three/addons/geometries/RoundedBoxGeometry.js",
  "assets/fonts/NotoSansSC-VF.ttf",
];

async function digest(filePath) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

for (const relativePath of files) {
  const source = path.join(sourceRoot, ...relativePath.split("/"));
  const target = path.join(targetRoot, ...relativePath.split("/"));
  await mkdir(path.dirname(target), { recursive: true });
  let shouldCopy = true;
  try {
    if ((await digest(source)) === (await digest(target))) {
      console.log(`已存在且一致：${relativePath}`);
      shouldCopy = false;
    } else if (!force) {
      throw new Error(`目标文件内容不同：${relativePath}\n如确认覆盖，请追加 --force。`);
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (shouldCopy) {
    await copyFile(source, target);
    console.log(`已安装：${relativePath}`);
  }
}

console.log("\n模型安装完成。请按技能说明/视频生成规范/03_动画变量生成规则.md 在目标 index.html 中加入本地 importmap，并从 ./assets/model/explodable-phone-model.js 导入模型。");
