const fs = require("node:fs");
const path = require("node:path");

function resolveProjectTrashTarget(workspaceRoot, projectRoot) {
  if (!workspaceRoot || !projectRoot) throw new Error("缺少项目删除目标");
  const projectsRoot = path.resolve(workspaceRoot, "项目");
  const target = path.resolve(projectRoot);
  const relative = path.relative(projectsRoot, target);
  if (!relative || path.isAbsolute(relative) || relative.startsWith(`..${path.sep}`) || relative === "..") {
    throw new Error("只能删除当前工程“项目”目录中的项目");
  }
  if (path.dirname(relative) !== ".") throw new Error("只能删除项目目录的直接子项目");
  if (!fs.existsSync(path.join(target, "项目.json"))) throw new Error("目标不是有效的工作台项目");
  return target;
}

function resolveAtomicJobTrashTarget(workspaceRoot, jobRoot, jobId) {
  if (!workspaceRoot || !jobRoot || !jobId) throw new Error("缺少制作任务删除目标");
  const atomicProjectsRoot = path.resolve(workspaceRoot, "项目", "原子技能直跑");
  const target = path.resolve(jobRoot);
  const normalizedId = String(jobId).trim();
  const relative = path.relative(atomicProjectsRoot, target);
  if (!relative || path.isAbsolute(relative) || relative.startsWith(`..${path.sep}`) || relative === "..") {
    throw new Error("只能删除原子技能直跑目录中的制作任务");
  }
  if (path.dirname(relative) !== "." || path.basename(target) !== normalizedId) {
    throw new Error("只能删除制作任务目录的直接子任务");
  }
  const manifestPath = path.join(target, "项目.json");
  const statePath = path.join(target, "任务状态.json");
  if (!fs.existsSync(manifestPath) || !fs.existsSync(statePath)) throw new Error("目标不是有效的制作任务");
  let manifest;
  let state;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch {
    throw new Error("制作任务身份文件无法读取");
  }
  if (manifest?.id !== normalizedId || state?.jobId !== normalizedId) throw new Error("制作任务身份与目录不一致");
  return target;
}

module.exports = { resolveAtomicJobTrashTarget, resolveProjectTrashTarget };
