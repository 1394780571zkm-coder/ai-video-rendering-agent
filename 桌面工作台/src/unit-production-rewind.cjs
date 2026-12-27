const fs = require("node:fs/promises");
const path = require("node:path");

const stages = [
  { id: "plan", label: "回到动画方案确认" },
  { id: "keyframes", label: "重新渲染关键帧" },
  { id: "keyframe-review", label: "回到关键帧确认" },
  { id: "code", label: "直接重新编写动画代码" },
  { id: "scene-review", label: "回到动画参数确认" },
  { id: "render", label: "重新渲染完整视频" },
];

function rewindChoices(state, { hasPlan, planConfirmed, approvedKeyframes, approvedScene }) {
  const { status, phase, stage } = state;
  let current = 0;
  if (["completed", "awaiting_user_review", "needs_review"].includes(status)
      && (state.completion || state.reviewGate?.candidateVideoPath)) current = 6;
  else if (status === "verifying_media" && state.sceneReview?.entry) current = 6;
  else if (state.sceneReview?.entry) current = 5;
  else if (state.sceneReview?.hash) current = 4;
  else if (state.keyframeReview?.approvedAt) current = 3;
  else if (state.keyframeReview) current = 2;
  else if (phase === "keyframe_preview" ||
           ["keyframes_rewound", "keyframe_preview", "awaiting_keyframe_review"].includes(stage)) current = 1;
  const available = [hasPlan, planConfirmed, approvedKeyframes, approvedKeyframes, approvedScene, approvedScene && state.sceneReview?.entry];
  return stages.filter((_, index) => index < current && available[index]).reverse();
}

async function rewindJobFiles({ jobRoot, unitRoot, backupRoot, target, sceneDirectory, files, planFile, writePlan, writeState }) {
  const names = [
    "输出结果", "逐帧验收", "本地验收结果.json", files.completion,
    files.production, files.acceptance, files.stopRequest,
  ].map((name) => path.join(jobRoot, name));
  if (!["render", "scene-review"].includes(target)) {
    names.push(path.join(jobRoot, "最终代码清单.json"));
    if (sceneDirectory) names.push(sceneDirectory);
  }
  if (target === "keyframes" || target === "plan") names.push(path.join(jobRoot, "关键帧预览"));
  if (target === "plan") names.push(planFile);
  const moved = [];
  const checkedRoot = path.resolve(unitRoot);
  const relativeJob = path.relative(checkedRoot, jobRoot);
  if (!relativeJob.startsWith(`制作任务${path.sep}`) || path.relative(jobRoot, await fs.realpath(jobRoot))) {
    throw new Error("制作任务目录无效或经过链接。");
  }
  if (path.relative(checkedRoot, await fs.realpath(checkedRoot))) throw new Error("单元目录不能经过链接。");
  const relativeBackup = path.relative(checkedRoot, backupRoot);
  if (!relativeBackup || relativeBackup.startsWith("..") || path.isAbsolute(relativeBackup)) throw new Error("备份目录越出当前单元。");
  // Create each directory before moving anything and reject a redirected parent.
  let directory = checkedRoot;
  for (const segment of relativeBackup.split(path.sep)) {
    directory = path.join(directory, segment);
    await fs.mkdir(directory).catch((error) => { if (error.code !== "EEXIST") throw error; });
    if (path.relative(directory, await fs.realpath(directory))) throw new Error("备份目录不能经过链接。");
  }
  try {
    await fs.copyFile(path.join(jobRoot, files.state), path.join(backupRoot, files.state));
    for (const source of names) {
      const actual = await fs.realpath(source).catch((error) => { if (error.code !== "ENOENT") throw error; });
      if (!actual) continue;
      const relative = path.relative(unitRoot, source);
      if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || path.relative(source, actual)) {
        throw new Error("制作文件越出当前单元或经过链接。");
      }
      const backup = path.join(backupRoot, relative);
      await fs.mkdir(path.dirname(backup), { recursive: true });
      await fs.rename(source, backup);
      moved.push([source, backup]);
    }
    await fs.mkdir(path.join(jobRoot, "输出结果"), { recursive: true });
    await fs.mkdir(path.join(jobRoot, "逐帧验收"), { recursive: true });
    if (target === "plan") await writePlan();
    await writeState();
  } catch (error) {
    for (const [source, backup] of moved.reverse()) {
      const stat = await fs.lstat(source).catch(() => null);
      if (stat?.isDirectory()) await fs.rmdir(source);
      await fs.rename(backup, source);
    }
    throw error;
  }
}

module.exports = { rewindChoices, rewindJobFiles };
