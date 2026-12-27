const crypto = require("node:crypto");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { assertRecognizableMedia, fileDigest, ordinaryPath } = require("./atomic-artifacts.cjs");
const { PRESENTER_MANIFEST } = require("./presenter-compositor.cjs");

const KEYFRAME_REVIEW_STATUS = "awaiting_keyframe_review";
const KEYFRAME_PREVIEW_FOLDER = "关键帧预览";
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

async function fingerprintFile(root, value) {
  if (!value) return "";
  try {
    const stat = await ordinaryPath(root, value);
    if (!stat.isFile()) throw new Error("关键帧审核输入必须是普通文件。");
    return await fileDigest(value);
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}

async function keyframeInputFingerprint(job, request) {
  const root = job.projectRoot;
  const inputs = await Promise.all([
    fingerprintFile(root, path.join(root, "已确认动画方案.json")),
    fingerprintFile(root, job.userMaterialsManifestPath),
    fingerprintFile(root, job.taskMetadata?.collaborationCanvasPath),
  ]);
  const presenter = await fingerprintFile(root, path.join(root, PRESENTER_MANIFEST));
  if (presenter) inputs.push(presenter);
  return crypto.createHash("sha256").update(JSON.stringify([
    inputs, request?.revision || 0, request?.content || "", request?.attachments || [], request?.mediaContext || "",
  ])).digest("hex");
}

function childFile(root, value) {
  if (typeof value !== "string" || !value.trim()) throw new Error("关键帧审核缺少文件路径。");
  const target = path.resolve(root, value);
  const relative = path.relative(root, target);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("关键帧审核文件越出指定目录。");
  }
  return target;
}

async function createKeyframeReview({ job, id, inputFingerprint, result }) {
  const root = job.projectRoot;
  const previewRoot = path.join(root, KEYFRAME_PREVIEW_FOLDER, id);
  const entryPath = childFile(root, result.entryPath);
  const entrySha256 = await fingerprintFile(root, entryPath);
  if (!entrySha256) throw new Error("找不到用于生成预览的可复用渲染工程入口。");
  if (!Array.isArray(result.frames) || !result.frames.length) throw new Error("没有可供确认的关键帧。");
  const checked = await Promise.allSettled(result.frames.map(async (frame) => {
    const file = childFile(previewRoot, frame.path);
    const extension = path.extname(file).toLowerCase();
    const seconds = frame.seconds;
    const description = String(frame.description || "").trim();
    if (!IMAGE_EXTENSIONS.has(extension) || !Number.isFinite(seconds) || seconds < 0 || !description) {
      throw new Error("关键帧必须包含图片、有效时间点和画面说明。");
    }
    const sha256 = await fingerprintFile(root, file);
    if (!sha256) throw new Error("关键帧图片缺失。");
    await assertRecognizableMedia(file, extension);
    return { path: file, sha256, seconds, description, previewUrl: pathToFileURL(file).href };
  }));
  const problems = checked.flatMap((check, index) => check.status === "rejected"
    ? [`第 ${index + 1} 帧（${result.frames[index]?.seconds ?? "?"} 秒，${result.frames[index]?.path || "未提供路径"}）：${check.reason.message}`]
    : []);
  if (problems.length) throw new Error(problems.join("\n"));
  const frames = checked.map((check) => check.value);
  if (new Set(frames.map((frame) => frame.seconds)).size !== frames.length
      || new Set(frames.map((frame) => frame.path.toLowerCase())).size !== frames.length) {
    throw new Error("每张关键帧需要对应不同的画面时间点和图片文件。");
  }
  frames.sort((left, right) => left.seconds - right.seconds);
  return { id, inputFingerprint, entryPath, entrySha256, frames, approvedAt: "" };
}

async function assertKeyframeReviewCurrent(job, request, review) {
  if (!review?.id || !review.frames?.length || review.inputFingerprint !== await keyframeInputFingerprint(job, request)) {
    throw new Error("方案或素材已更新，请重新预览并确认关键帧。");
  }
  const files = [[review.entryPath, review.entrySha256], ...review.frames.map((frame) => [frame.path, frame.sha256])];
  await Promise.all(files.map(async ([file, sha256]) => {
    if (sha256 !== await fingerprintFile(job.projectRoot, file)) {
      throw new Error("预览图或渲染工程已变化，请重新预览并确认关键帧。");
    }
  }));
}

module.exports = {
  KEYFRAME_PREVIEW_FOLDER,
  KEYFRAME_REVIEW_STATUS,
  assertKeyframeReviewCurrent,
  createKeyframeReview,
  keyframeInputFingerprint,
};
