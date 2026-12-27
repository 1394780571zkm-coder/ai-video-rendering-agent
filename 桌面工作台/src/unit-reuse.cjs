"use strict";

const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const { atomicWriteJson } = require("./unit-render-harness.cjs");

const MEDIA = /\.(?:png|jpe?g|webp|gif|bmp|svg|mp4|mov|webm|m4v|wav|mp3|md|txt|pdf)$/i;
const ENGINEERING = /\.(?:html?|css|[cm]?js|[jt]sx?|py|md|txt|json|png|jpe?g|webp|gif|bmp|svg|mp4|mov|webm|m4v|wav|mp3|woff2?|ttf|otf)$/i;
const EXCLUDED = new Set(["node_modules", "checks", "dist", "cache", "__pycache__"]);

function inside(root, file) {
  const relative = path.relative(root, file);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function spokenUnitNumber(value) {
  const digits = "零一二三四五六七八九";
  if (/^\d+$/.test(value)) return Number(value);
  if (value === "两") return 2;
  if (!value.includes("十")) return digits.indexOf(value);
  const [tens, ones] = value.split("十");
  return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0);
}

function requestedUnitReuse(unit, units = [], messages = []) {
  const requested = new Map();
  for (const message of messages) {
    if (message?.role !== "user") continue;
    for (const clause of String(message.content || "").split(/[，,。！？；\n]+/u)) {
      if (!/复用|沿用|用|拿|参考|照着|复制|拷贝|调用|提取/u.test(clause)) continue;
      if (/不用|无需(?:再)?(?:用|复用)|不要(?:再)?(?:用|复用|参考)|不再(?:用|复用)|别(?:用|复用)/u.test(clause)) continue;
      const media = /素材|截图|照片|图片|图像|贴纸|生成图|提示词|(?:需求|参考)[^，,。]{0,8}(?:文档|图)|图片内容/u.test(clause);
      const video = /视频|成片|录屏/u.test(clause);
      const effect = /动效|转场|动画|工程|效果|代码|源码/u.test(clause);
      if (!media && !video && !effect) continue;
      const mentions = clause.matchAll(/(?:第\s*)?([0-9零一二两三四五六七八九十]+)\s*(?:个\s*)?单元|\bu(\d{1,5})\b|(上(?:一个|一|个)(?:口播)?单元)/giu);
      for (const match of mentions) {
        const number = match[3] ? Number(unit.order) - 1 : spokenUnitNumber(match[1] || match[2]);
        const source = units.find((entry) => Number(entry.order) === number || Number(entry.id?.match(/^u(\d+)$/i)?.[1]) === number);
        if (!source || source.id === unit.id || !/^u\d+$/i.test(source.id)) continue;
        const previous = requested.get(source.id);
        requested.set(source.id, { source, media: media || previous?.media, video: video || previous?.video, effect: effect || previous?.effect });
      }
    }
  }
  return [...requested.values()];
}

async function copyTree(source, destination, unitRoot, formats, files) {
  if (!inside(unitRoot, source)) return;
  const baseStat = await fsp.lstat(source).catch(() => null);
  if (!baseStat?.isDirectory() || baseStat.isSymbolicLink()) return;
  if (!inside(await fsp.realpath(unitRoot), await fsp.realpath(source))) return;
  async function walk(folder, target, depth) {
    if (depth > 6 || files.length >= 160) return;
    for (const entry of await fsp.readdir(folder, { withFileTypes: true })) {
      if (files.length >= 160) break;
      if (entry.name.startsWith(".") || EXCLUDED.has(entry.name) || entry.isSymbolicLink()) continue;
      const sourceFile = path.join(folder, entry.name);
      const targetFile = path.join(target, entry.name);
      if (entry.isDirectory()) await walk(sourceFile, targetFile, depth + 1);
      else if (entry.isFile() && formats.test(entry.name)) {
        await fsp.mkdir(target, { recursive: true });
        await fsp.copyFile(sourceFile, targetFile, fs.constants.COPYFILE_EXCL).catch((error) => {
          if (error.code !== "EEXIST") throw error;
        });
        files.push(targetFile);
      }
    }
  }
  await walk(source, destination, 0);
}

async function snapshotUnitReuse({ root, unit, units, messages }) {
  const sources = [];
  const unitsRoot = path.dirname(unit.unitRoot);
  for (const request of requestedUnitReuse(unit, units, messages)) {
    const { source, media, video, effect } = request;
    if (!source.unitRoot || path.dirname(source.unitRoot) !== unitsRoot || path.basename(source.unitRoot) !== source.id) continue;
    const stat = await fsp.lstat(source.unitRoot).catch(() => null);
    if (!stat?.isDirectory() || stat.isSymbolicLink()) continue;
    const files = [];
    const assetRoot = path.join(root, "素材", "复用参考", source.id);
    if (media) await copyTree(path.join(source.unitRoot, "素材"), path.join(assetRoot, "素材"), source.unitRoot, MEDIA, files);
    const jobs = (source.production?.jobs || []).filter((job) => job.exists && job.projectRoot
      && ["completed", "awaiting_user_review"].includes(job.status) && /^r\d+$/i.test(job.renderJobId || ""));
    if (effect) {
      // Accepted jobs no longer have a disposable workspace. Read their compact
      // final source and frozen skill bundle from the Unit archive instead.
      await copyTree(path.join(source.unitRoot, "动画工程"), path.join(root, "复用动画参考", source.id), source.unitRoot, ENGINEERING, files);
      for (const job of jobs) await copyTree(path.join(job.projectRoot, "工程"),
        path.join(root, "复用动画参考", source.id, job.renderJobId), source.unitRoot, ENGINEERING, files);
    }
    if (video) {
      await copyTree(path.join(source.unitRoot, "输出结果"), path.join(assetRoot, "成片"),
        source.unitRoot, /\.(?:mp4|mov|webm|m4v)$/i, files);
      for (const job of jobs) await copyTree(path.join(job.projectRoot, "输出结果"), path.join(assetRoot, job.renderJobId),
        source.unitRoot, /\.(?:mp4|mov|webm|m4v)$/i, files);
    }
    if (files.length) sources.push({ unitId: source.id, files });
  }
  if (!sources.length) return { sources, context: "" };
  const manifestPath = path.join(root, "复用参考.json");
  await atomicWriteJson(manifestPath, { sources });
  return { sources, context: `\n用户已明确授权复用 ${sources.map(({ unitId }) => unitId).join("、")} 的指定参考。只读取 ${manifestPath} 中列出的当前任务副本。` };
}

module.exports = { requestedUnitReuse, snapshotUnitReuse };
