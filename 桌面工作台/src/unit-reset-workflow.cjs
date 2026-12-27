"use strict";

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

/**
 * 清空单元到初始状态
 * 删除所有制作相关文件,保留用户创作意图和口播文稿
 */
async function resetUnitToInitialState(unitRoot) {
  const filesToDelete = [
    "单元制作选择.json",
    "原子化技能绑定.cjs",
    "动画制作方案.json",
    "原子化技能选择与使用规划.md",
    "素材需求.json",
    "单元动画共建画布索引.json",
  ];

  const dirsToDelete = [
    "制作任务",
    "动画工程",
  ];

  const results = {
    deleted: [],
    skipped: [],
    errors: [],
  };

  // 删除文件
  for (const filename of filesToDelete) {
    const filePath = path.join(unitRoot, filename);
    try {
      if (fs.existsSync(filePath)) {
        await fsp.unlink(filePath);
        results.deleted.push(filename);
      } else {
        results.skipped.push(filename);
      }
    } catch (error) {
      results.errors.push({ file: filename, error: error.message });
    }
  }

  // 删除目录
  for (const dirname of dirsToDelete) {
    const dirPath = path.join(unitRoot, dirname);
    try {
      if (fs.existsSync(dirPath)) {
        await fsp.rm(dirPath, { recursive: true, force: true });
        results.deleted.push(dirname);
      } else {
        results.skipped.push(dirname);
      }
    } catch (error) {
      results.errors.push({ file: dirname, error: error.message });
    }
  }

  return results;
}

/**
 * 检查单元是否需要技能选择
 */
function unitNeedsSkillSelection(unitRoot) {
  const selectionFile = path.join(unitRoot, "单元制作选择.json");
  const bindingFile = path.join(unitRoot, "原子化技能绑定.cjs");

  const hasSelection = fs.existsSync(selectionFile);
  const hasBinding = fs.existsSync(bindingFile);

  return {
    needsSelection: !hasSelection || !hasBinding,
    hasSelection,
    hasBinding,
  };
}

/**
 * 仅重置渲染输出
 * 删除动画工程和制作任务的输出,保留文稿、技能选择、动画方案
 */
async function resetRenderOutputOnly(taskRoot) {
  const results = {
    deleted: [],
    skipped: [],
    errors: [],
  };

  // 删除制作任务中的输出文件
  const outputDirs = ["outputs", "候选输出"];
  const animationProjectDir = "动画工程";

  for (const dirname of outputDirs) {
    const dirPath = path.join(taskRoot, dirname);
    try {
      if (fs.existsSync(dirPath)) {
        await fsp.rm(dirPath, { recursive: true, force: true });
        results.deleted.push(dirname);
      } else {
        results.skipped.push(dirname);
      }
    } catch (error) {
      results.errors.push({ file: dirname, error: error.message });
    }
  }

  // 删除动画工程目录
  const animationPath = path.join(path.dirname(taskRoot), animationProjectDir);
  try {
    if (fs.existsSync(animationPath)) {
      await fsp.rm(animationPath, { recursive: true, force: true });
      results.deleted.push(animationProjectDir);
    } else {
      results.skipped.push(animationProjectDir);
    }
  } catch (error) {
    results.errors.push({ file: animationProjectDir, error: error.message });
  }

  return results;
}

async function archiveStudioEdits(projectRoot, unit, checkJob) {
  const root = path.resolve(unit.unitRoot);
  if (root !== path.resolve(projectRoot, "units", unit.id) || !/^u[0-9]+$/i.test(unit.id)
      || path.relative(root, await fsp.realpath(root))) throw Error("单元目录无效。");
  async function children(relative) {
    const dir = path.join(root, relative);
    try {
      if (path.relative(dir, await fsp.realpath(dir))) throw Error("单元目录不能经过链接。");
      return await fsp.readdir(dir, {withFileTypes:true});
    } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  }
  for (const version of await children("制作任务")) {
    if (!version.isDirectory()) continue;
    const versionDir = path.join("制作任务", version.name);
    const entries = await children(versionDir);
    if (entries.some(entry => entry.name === "项目.json" && entry.isFile())) {
      await checkJob(path.join(root, versionDir));
      continue;
    }
    for (const job of entries) {
      if (job.isDirectory() && (await children(path.join(versionDir, job.name)))
        .some(entry => entry.name === "项目.json" && entry.isFile())) {
        await checkJob(path.join(root, versionDir, job.name));
      }
    }
  }
  const names = ["制作任务", "动画方案输入", "单元制作选择.json", "原子化技能绑定.cjs",
    "动画制作方案.json", "原子化技能选择与使用规划.md", "素材需求.json", "单元成品归档.json",
    "渲染任务.json", "渲染执行报告.md", "素材台账.json", "动画工程/最终代码"];
  for (const entry of await children("输出结果")) {
    if (/^r[0-9]+$/i.test(entry.name)) names.push(path.join("输出结果", entry.name));
  }
  const archive = path.join(projectRoot, ".单元初始化备份", unit.id, require("node:crypto").randomUUID());
  const moved = [];
  try {
    for (const name of names) {
      const source = path.join(root, name);
      if (!fs.existsSync(source)) continue;
      if (path.relative(source, await fsp.realpath(source))) throw Error("制作文件不能经过链接。");
      const target = path.join(archive, name);
      await fsp.mkdir(path.dirname(target), {recursive:true});
      if (path.relative(path.dirname(target), await fsp.realpath(path.dirname(target)))) throw Error("备份目录不能经过链接。");
      await fsp.rename(source, target);
      moved.push([source, target]);
    }
  } catch (error) {
    for (const [source, target] of moved.reverse()) await fsp.rename(target, source);
    throw error;
  }
}

module.exports = {
  archiveStudioEdits,
  resetUnitToInitialState,
  resetRenderOutputOnly,
  unitNeedsSkillSelection,
};
