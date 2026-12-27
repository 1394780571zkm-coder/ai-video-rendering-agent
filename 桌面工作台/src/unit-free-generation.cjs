"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const FREE_UNIT_DIRECTORY = "builtin-free-unit-video";
const FREE_UNIT_ID = crypto.createHash("sha256").update(FREE_UNIT_DIRECTORY).digest("hex").slice(0, 24);
const FREE_UNIT_TITLE = "自由生成";
const UNIT_VISUAL_DIRECTION = [
  "按成熟头部视频创作者的制作标准完成画面。先逐段理解口播的对象、动作、因果和对比，再把用户在画布及文稿选区中保存的理解、画面要求和素材用途落实到具体镜头。",
  "以清楚的视觉焦点、细致的 UI、前中后景、遮挡与透视、光影和体积感建立层次。用统一的字体、色彩、间距和运动节奏维持视觉连贯，细节服务于文本信息。",
  "按语义选择画面载体，例如操作过程用界面状态变化，关系用可读的关系图，比较用真实可比的信息。让关键动作、状态及局部细节随口播展开，并检查可读性、边界和遮挡。",
  "优先使用用户指定的素材及用途。事实、品牌界面和数据以已提供资料为依据，概念画面可用示意表达。输出只覆盖当前单元。",
].join("\n");

const recipe = [
  "# 自由生成单元视频",
  "",
  "你拥有当前单元的视觉设计权。先完整读取本轮文稿、共建画布的节点和连线、附件清单及素材用途。把明确的用户要求转化为逐段画面与时间安排；其余细节由所选模型自行决定。",
  "在任务工程内构建可渲染的原创场景，使用已有渲染流程生成候选 MP4。按当前单元口播时长安排节奏，如有逐字对齐时间则优先采用。先检查代表帧和进出场，再渲染最终候选。",
  UNIT_VISUAL_DIRECTION,
  "",
].join("\n");

function freeUnitSkill(workspaceRoot, hash) {
  if (!/^[a-f0-9]{64}$/u.test(hash || "")) throw new Error("自由生成规则版本无效。");
  const root = path.resolve(workspaceRoot, ".codex-work", FREE_UNIT_DIRECTORY, hash);
  return { id: FREE_UNIT_ID, title: FREE_UNIT_TITLE, root, skillFile: path.join(root, "SKILL.md"), referenceVideos: [] };
}

async function ensureFreeUnitSkill(workspaceRoot) {
  const hash = crypto.createHash("sha256").update(recipe).digest("hex");
  const skill = freeUnitSkill(workspaceRoot, hash);
  let current = path.resolve(workspaceRoot);
  for (const folder of [".codex-work", FREE_UNIT_DIRECTORY, hash]) {
    current = path.join(current, folder);
    await fs.mkdir(current).catch(error => { if (error.code !== "EEXIST") throw error; });
    const stat = await fs.lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("自由生成规则目录无效。");
  }
  await fs.writeFile(skill.skillFile, recipe, { flag: "wx" }).catch(error => { if (error.code !== "EEXIST") throw error; });
  const stat = await fs.lstat(skill.skillFile);
  if (!stat.isFile() || stat.isSymbolicLink() || await fs.readFile(skill.skillFile, "utf8") !== recipe) {
    throw new Error("自由生成规则文件与当前程序版本不匹配。");
  }
  return skill;
}

module.exports = { FREE_UNIT_ID, FREE_UNIT_TITLE, UNIT_VISUAL_DIRECTION, freeUnitSkill, ensureFreeUnitSkill };
