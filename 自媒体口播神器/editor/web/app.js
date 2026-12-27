const $ = (id) => document.getElementById(id);
const EDITOR_BASE = "/editor";
const apiPath = (path) => `${EDITOR_BASE}${path}`;

let timer = null;
let nativeVideoPath = "";
let nativeScriptPath = "";
let currentJobId = null;
let finalExportInFlight = false;
let backendApiVersion = 0;
let pollFailureCount = 0;
let editorWorkspaceVisible = !window.frameElement?.classList.contains("hidden");
let deferredPollJob = null;

let timelineState = null;
let timelineLoadRequestId = 0;
let timelineServerRevision = 0;
let timelineSelectedId = null;
let timelineSelectedEdge = "end";
let timelineDirty = false;
let timelineEditGeneration = 0;
let timelineSaveTimer = null;
let timelineSavePromise = null;
let timelineUndoStack = [];
let timelineRedoStack = [];
let timelineDeletedIds = new Set();
let timelineSegmentArchive = new Map();
let timelinePlayheadMs = 0;
let timelinePlaybackMap = [];
const timelineArticles = new Map();
let playingTimelineArticle = null;
let timelinePlayback = null;
let instantUnitPlayback = null;
let timelineAnimationFrame = null;
let timelinePlaybackRequestId = 0;
let instantUnitRequestId = 0;
let timelineScrubbing = false;
let timelinePointerX = null;
let timelineEdgeScrollFrame = null;
let instantUnitPlaybackRequested = false;
let continuousPlaybackPreparing = false;
let timelineAdjustmentBusySegmentId = null;
let timelineActiveMediaId = "timelinePreview";
let manuscriptReviewState = null;
let manuscriptSelectedIds = new Set();
let manuscriptKept = new Set();
const manuscriptNodes = new Map();
let manuscriptFound = new Set();
let manuscriptUndoStack = [];
let manuscriptRedoStack = [];
let manuscriptSaveTimer = null;
let manuscriptSavePromise = null;
let manuscriptEditGeneration = 0;
let manuscriptSavedGeneration = 0;
const INSTANT_UNIT_HANDLE_MS = 1000;
let timelineLastStepMs = Math.max(1, Math.min(60000, Math.round(Number(localStorage.getItem("programmaticTimelineStepMs")) || 20)));
let timelineAdjustContext = null;
let timelineAdjustCloseTimer = null;

function formatBytes(value) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function onVideoSelected() {
  const file = $("videoFile").files[0];
  if (!file) return;
  nativeVideoPath = "";
  $("videoFileName").textContent = `${file.name} · ${formatBytes(file.size)}`;
  $("videoFile").closest(".file-card").classList.add("has-file");
}

function onScriptSelected() {
  const file = $("scriptFile").files[0];
  nativeScriptPath = "";
  $("scriptFileName").textContent = file ? `${file.name} · ${formatBytes(file.size)}` : "选择 .txt 或 .md 原稿";
  refreshScriptMode();
}

function hasProvidedScript() {
  return Boolean(nativeScriptPath || $("scriptFile").files[0] || $("scriptText").value.trim());
}

function refreshScriptMode() {
  const provided = hasProvidedScript();
  $("start").querySelector("span").textContent = provided ? "开始剪辑" : "开始无稿剪辑";
}

const cutPaddingFields = [
  ["cutStartPaddingMs", "cut_start_padding_ms"],
  ["cutEndPaddingMs", "cut_end_padding_ms"],
];

function readCutPadding() {
  const values = {};
  for (const [id, key] of cutPaddingFields) {
    const input = $(id);
    if (!input.value.trim() || !input.checkValidity()) {
      input.reportValidity();
      throw new Error("请填写 0–60000 之间的整数毫秒数；0 表示沿用静音低点。");
    }
    values[key] = input.valueAsNumber;
    localStorage.setItem(id, input.value);
  }
  return values;
}

function initializeCutPadding() {
  for (const [id] of cutPaddingFields) {
    const input = $(id);
    const saved = localStorage.getItem(id);
    if (saved !== null) input.value = saved;
    if (!input.value.trim() || !input.checkValidity()) input.value = "20";
    input.addEventListener("input", () => {
      if (input.value.trim() && input.checkValidity()) localStorage.setItem(id, input.value);
    });
  }
  document.querySelectorAll("[data-cut-padding-ms]").forEach(button => {
    button.addEventListener("click", () => {
      for (const [id] of cutPaddingFields) $(id).value = button.dataset.cutPaddingMs;
      readCutPadding();
    });
  });
}

function nativePathFromResult(result) {
  if (typeof result === "string") return result.trim();
  if (Array.isArray(result) && typeof result[0] === "string") return result[0].trim();
  if (result && typeof result.path === "string") return result.path.trim();
  return "";
}

function nativeDesktopApi() {
  return window.pywebview?.api || window.parent?.pywebview?.api || null;
}

function pathBasename(path) {
  return String(path || "").split(/[\\/]/).filter(Boolean).pop() || String(path || "");
}

async function pickMediaFile() {
  const api = nativeDesktopApi();
  if (typeof api?.pick_media_file !== "function") {
    $("videoFile").click();
    return;
  }
  try {
    const path = nativePathFromResult(await api.pick_media_file());
    if (!path) return;
    nativeVideoPath = path;
    $("videoFile").value = "";
    $("videoFileName").textContent = `${pathBasename(path)} · 本机文件`;
    $("videoFileCard").classList.add("has-file");
  } catch {
    $("videoFile").click();
  }
}

async function pickScriptFile() {
  const api = nativeDesktopApi();
  if (typeof api?.pick_script_file !== "function") {
    $("scriptFile").click();
    return;
  }
  try {
    const path = nativePathFromResult(await api.pick_script_file());
    if (!path) return;
    nativeScriptPath = path;
    $("scriptFile").value = "";
    $("scriptFileName").textContent = `${pathBasename(path)} · 本机文件`;
    refreshScriptMode();
  } catch {
    $("scriptFile").click();
  }
}

async function startJob() {
  if (finalExportInFlight) return;
  $("exportStatus").textContent = "";
  pauseEditorPreviews();
  clearTimeout(timer);
  $("retryJob").hidden = true;
  $("jobActivity").textContent = "正在提交任务…";
  $("error").hidden = true;
  $("error").classList.remove("cancelled");
  updateProgress("", 0, "");
  $("result").hidden = true;
  $("manuscriptReview").hidden = true;
  $("timelineEditor").hidden = true;
  $("start").disabled = true;
  setCancelButton(false);
  try {
    if (manuscriptReviewState) await flushManuscriptSave();
    const jobId = nativeVideoPath ? await nativePathJob() : await uploadJob();
    rememberActiveJob(jobId);
    setCancelButton(true);
    poll(jobId);
  } catch (error) {
    showError(error.message);
  }
}

function isAwaitingManuscriptReview(job) {
  return job?.status === "awaiting_manuscript_review";
}

function showManuscriptReview(jobId, review) {
  currentJobId = jobId;
  clearTimeout(manuscriptSaveTimer);
  manuscriptReviewState = review;
  manuscriptKept = new Set(review.kept_character_ids);
  manuscriptSelectedIds = new Set();
  manuscriptUndoStack = [];
  manuscriptRedoStack = [];
  manuscriptEditGeneration = 0;
  manuscriptSavedGeneration = 0;
  $("start").disabled = false;
  setCancelButton(true, false);
  $("result").hidden = false;
  $("timelineEditor").hidden = true;
  $("manuscriptReview").hidden = false;
  const source = $("manuscriptSourcePreview");
  source.src = apiPath(`/api/jobs/${jobId}/source`);
  source.load();
  renderManuscriptReview();
  $("manuscriptReview").scrollIntoView({behavior:"smooth", block:"start"});
}

function manuscriptSnapshot() {
  return {
    kept_character_ids: manuscriptReviewState.characters
      .map((item) => item.source_character_id)
      .filter((id) => manuscriptKept.has(id)),
    separators: {...(manuscriptReviewState?.separators || {})},
  };
}

function manuscriptSetSelection(ids) {
  manuscriptSelectedIds = new Set(ids);
  const count = manuscriptSelectedIds.size;
  $("manuscriptSelectionHint").textContent = count
    ? `刚刚划取 ${count} 个字；可试听，再次划取可切换删除状态`
    : "划取文字标记为灰白色删除线；再次划取即可恢复正常";
}

function renderManuscriptReview() {
  const state = manuscriptReviewState;
  if (!state) return;
  const documentNode = $("manuscriptDocument");
  const kept = manuscriptKept;
  const separators = state.separators || {};
  const allCharacters = state.characters;
  manuscriptNodes.clear();
  manuscriptFound.clear();
  const fragment = document.createDocumentFragment();
  const addSeparator = (value) => { if (!value) return; const span = document.createElement("span"); span.className = "manuscript-separator"; span.textContent = value; fragment.append(span); };
  addSeparator(separators.__start__ || "");
  for (const character of allCharacters) {
    const span = document.createElement("span");
    span.className = "manuscript-character";
    span.dataset.characterId = character.source_character_id;
    span.dataset.startMs = String(character.start_ms);
    span.dataset.endMs = String(character.end_ms);
    span.dataset.char = character.char;
    span.textContent = character.char;
    if (!kept.has(character.source_character_id)) span.classList.add("deleted");
    if (character.review_disagreement) span.classList.add("model-deleted");
    if (character.uncertain_preserved) span.classList.add("uncertain");
    manuscriptNodes.set(character.source_character_id, span);
    fragment.append(span);
    addSeparator(separators[character.source_character_id] || "");
  }
  documentNode.replaceChildren(fragment);
  updateManuscriptFind();
  manuscriptSetSelection([...manuscriptSelectedIds]);
  $("manuscriptRevision").textContent = `版本 ${state.revision}`;
  $("manuscriptTotalCount").textContent = String((state.characters || []).length);
  updateManuscriptCounts();
  const audit = state.audit || {};
  const selectionFailed = audit.automatic_selection_failed || (
    audit.fallback_to_first_pass && allCharacters.length === kept.size &&
    allCharacters.length > 0 && allCharacters.every((item) => item.uncertain_preserved)
  );
  const attempts = audit.selection_attempts || [];
  const retried = attempts.length > 1;
  const modelDeletedCount = state.model_deleted_character_ids?.length || 0;
  const zeroDeletion = allCharacters.length > 0 && modelDeletedCount === 0;
  $("manuscriptReviewTitle").textContent = retried ? "评判自动重剪后的文稿效果" : "确认无稿智能体筛出的正确文稿";
  $("manuscriptAuditStatus").textContent = zeroDeletion
    ? retried ? "重剪后仍未删减文字" : "本轮未删减文字"
    : selectionFailed ? "自动选稿需要人工复核" : audit.verdict === "pass" ? "独立复审通过" : audit.verdict === "revised" ? "独立复审已修订" : "独立复审保守沿用首审";
  const resultSummary = zeroDeletion
    ? retried ? "首次删除 0 字，已作废并自动重剪一次；第二次仍删除 0 字。请检查原文，手动删减或重新发起剪辑。" : "本轮删除 0 字，请检查原文后决定是否继续。"
    : `${retried ? "首次删除 0 字，已作废并自动重剪一次；第二次" : "自动选稿"}删除 ${modelDeletedCount} 字，保留 ${allCharacters.length - modelDeletedCount} 字。删除原文以灰色删除线显示，请评判效果后确认。`;
  $("manuscriptAuditSummary").textContent = resultSummary + (selectionFailed ? " 模型校验或复审未成功，请人工复核。" : "") + (audit.issues?.length ? ` ${audit.issues.join("；")}` : "");
}

function selectedManuscriptCharacters() {
  return (manuscriptReviewState?.characters || []).filter((item) => manuscriptSelectedIds.has(item.source_character_id));
}

function updateManuscriptFind() {
  const query = $("manuscriptFind").value.trim();
  const found = new Set();
  if (query && manuscriptReviewState) {
    const chars = manuscriptReviewState.characters;
    const text = chars.map((item) => item.char).join("");
    let match = text.indexOf(query);
    let end = -1;
    let offset = 0;
    for (const item of chars) {
      const next = offset + item.char.length;
      while (match >= 0 && match < next) {
        end = match + query.length;
        match = text.indexOf(query, match + 1);
      }
      if (offset < end) found.add(item.source_character_id);
      offset = next;
    }
  }
  for (const id of manuscriptFound) {
    if (!found.has(id)) manuscriptNodes.get(id).classList.remove("found");
  }
  for (const id of found) {
    if (!manuscriptFound.has(id)) manuscriptNodes.get(id).classList.add("found");
  }
  manuscriptFound = found;
}

function updateManuscriptCounts() {
  $("manuscriptKeptCount").textContent = String(manuscriptKept.size);
  $("manuscriptDeletedCount").textContent = String(manuscriptNodes.size - manuscriptKept.size);
}

function applyManuscriptEdit(edit, forward) {
  const separators = manuscriptReviewState.separators;
  for (const { id, oldSeparator, newSeparator } of edit.changes) {
    const kept = forward ? edit.restore : !edit.restore;
    const separator = forward ? newSeparator : oldSeparator;
    if (kept) manuscriptKept.add(id);
    else manuscriptKept.delete(id);
    const node = manuscriptNodes.get(id);
    node.classList.toggle("deleted", !kept);
    if (separator === separators[id]) continue;
    if (separator) {
      separators[id] = separator;
      const span = document.createElement("span");
      span.className = "manuscript-separator";
      span.textContent = separator;
      node.after(span);
    } else {
      delete separators[id];
      if (node.nextSibling?.classList.contains("manuscript-separator")) node.nextSibling.remove();
    }
  }
  updateManuscriptCounts();
  manuscriptEditGeneration += 1;
  queueManuscriptSave();
}

function toggleManuscriptRange(ids) {
  if (!manuscriptReviewState || !ids.length || $("approveManuscript").disabled) return;
  const restore = ids.every((id) => !manuscriptKept.has(id));
  const changes = ids.filter((id) => restore || manuscriptKept.has(id)).map((id) => ({
    id, oldSeparator: manuscriptReviewState.separators[id],
    newSeparator: restore ? manuscriptReviewState.initial_separators?.[id] : undefined,
  }));
  if (!restore && changes.length === manuscriptKept.size) {
    setManuscriptMessage("至少要保留一个有声字，不能把整篇文稿全部删除。", "error");
    return;
  }
  const edit = { restore, changes };
  manuscriptUndoStack.push(edit);
  if (manuscriptUndoStack.length > 100) manuscriptUndoStack.shift();
  manuscriptRedoStack = [];
  manuscriptSetSelection(ids);
  applyManuscriptEdit(edit, true);
  setManuscriptMessage(
    restore ? `已恢复 ${changes.length} 个字。` : `已将 ${changes.length} 个字标记为灰白色删除线。`,
    "success",
  );
}

async function saveManuscriptReview() {
  if (!manuscriptReviewState || manuscriptReviewState.state === "approved") return;
  if (manuscriptSavedGeneration === manuscriptEditGeneration) return;
  const review = manuscriptReviewState;
  const generation = manuscriptEditGeneration;
  const snapshot = manuscriptSnapshot();
  const response = await fetch(apiPath(`/api/jobs/${currentJobId}/manuscript-review?summary=true`), {
    method:"PUT", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({expected_revision:manuscriptReviewState.revision, baseline_sha256:manuscriptReviewState.baseline_sha256, ...snapshot}),
  });
  const data = await readApiPayload(response, "文稿保存失败");
  if (review !== manuscriptReviewState) return;
  manuscriptSavedGeneration = generation;
  review.revision = data.revision;
  review.state = data.state;
  $("manuscriptRevision").textContent = `版本 ${review.revision}`;
  if (manuscriptEditGeneration === generation) {
    setManuscriptMessage("文稿修改已保存到本机任务目录。", "success");
  }
}

function queueManuscriptSave() {
  clearTimeout(manuscriptSaveTimer);
  manuscriptSaveTimer = setTimeout(() => {
    const previous = manuscriptSavePromise || Promise.resolve();
    manuscriptSavePromise = previous.catch(() => {}).then(() => saveManuscriptReview()).catch((error) => setManuscriptMessage(error.message, "error"));
  }, 220);
}

async function flushManuscriptSave() {
  clearTimeout(manuscriptSaveTimer);
  if (manuscriptSavePromise) await manuscriptSavePromise;
  if (manuscriptSavedGeneration !== manuscriptEditGeneration) await saveManuscriptReview();
}

function setManuscriptMessage(message, kind = "") {
  const node = $("manuscriptMessage"); node.textContent = message; node.className = `manuscript-message ${kind}`.trim();
}

async function approveManuscriptReview() {
  if (!manuscriptReviewState) return;
  const button = $("approveManuscript"); button.disabled = true;
  try {
    await flushManuscriptSave();
    const response = await fetch(apiPath(`/api/jobs/${currentJobId}/manuscript-review/approve`), {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({expected_revision:manuscriptReviewState.revision, baseline_sha256:manuscriptReviewState.baseline_sha256}),
    });
    manuscriptReviewState = await readApiPayload(response, "确认文稿失败");
    detachEditorMedia($("manuscriptSourcePreview"));
    $("manuscriptReview").hidden = true;
    $("result").hidden = true;
    $("start").disabled = true;
    setCancelButton(true, false);
    updateProgress("resuming_after_manuscript_review", 42, "文稿已确认，正在继续声学剪点和成片流程");
    $("progressTrack").scrollIntoView({behavior:"smooth", block:"center"});
    poll(currentJobId);
  } catch (error) { setManuscriptMessage(error.message, "error"); }
  finally { button.disabled = false; }
}

function manuscriptUndo() {
  if ($("approveManuscript").disabled) return;
  const edit = manuscriptUndoStack.pop();
  if (!edit) return;
  manuscriptRedoStack.push(edit);
  applyManuscriptEdit(edit, false);
}

function manuscriptRedo() {
  if ($("approveManuscript").disabled) return;
  const edit = manuscriptRedoStack.pop();
  if (!edit) return;
  manuscriptUndoStack.push(edit);
  applyManuscriptEdit(edit, true);
}

function manuscriptKeyboard(event) {
  if ($("manuscriptReview").hidden || !manuscriptReviewState) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.isContentEditable) return;
  if (!(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  if (key === "z" && !event.shiftKey) {
    event.preventDefault();
    manuscriptUndo();
  } else if (key === "x" || (key === "z" && event.shiftKey)) {
    event.preventDefault();
    manuscriptRedo();
  }
}

function manuscriptCutRedo(event) {
  if ($("manuscriptReview").hidden || !manuscriptReviewState) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable) return;
  event.preventDefault();
  manuscriptRedo();
}

function uploadJob() {
  const video = $("videoFile").files[0];
  const scriptFile = $("scriptFile").files[0];
  const scriptText = $("scriptText").value.trim();
  if (!video) return Promise.reject(new Error("请先选择视频或音频文件。"));

  const form = new FormData();
  form.append("video", video, video.name);
  if (scriptFile) form.append("script_file", scriptFile, scriptFile.name);
  if (scriptText) form.append("script_text", scriptText);
  if ($("modelRoot").value.trim()) form.append("model_root", $("modelRoot").value.trim());
  form.append("device", "cpu");
  for (const [key, value] of Object.entries(readCutPadding())) form.append(key, String(value));

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", apiPath("/api/jobs/upload"));
    request.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.min(99, Math.round(event.loaded / event.total * 100));
      updateProgress("正在上传到本机", percent, `已上传 ${formatBytes(event.loaded)} / ${formatBytes(event.total)}`);
    };
    request.onerror = () => reject(new Error("本地上传连接失败。"));
    request.onload = () => {
      let body = {};
      try { body = JSON.parse(request.responseText || "{}"); } catch {}
      if (request.status < 200 || request.status >= 300) return reject(new Error(body.detail || "上传失败"));
      updateProgress("上传完成", 1, "文件已安全保存到本机任务目录，开始转写。");
      resolve(body.job_id);
    };
    request.send(form);
  });
}

async function nativePathJob() {
  const scriptText = $("scriptText").value.trim();
  return pathJob({videoPath:nativeVideoPath, scriptPath:nativeScriptPath, scriptText});
}

async function pathJob({videoPath, scriptPath, scriptText = ""}) {
  const payload = {
    video_path: String(videoPath || "").trim(),
    script_path: String(scriptPath || "").trim(),
    script_text: String(scriptText || "").trim(),
    model_root: $("modelRoot").value.trim() || undefined,
    ...readCutPadding(),
    device: "cpu"
  };
  if (!payload.video_path) throw new Error("请先选择视频或音频文件。");
  if (!payload.script_text) delete payload.script_text;
  if (!payload.model_root) delete payload.model_root;
  const response = await fetch(apiPath("/api/jobs"), {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
  const data = await response.json();
  if (!response.ok) throw new Error(data.detail || JSON.stringify(data));
  return data.job_id;
}

async function poll(jobId) {
  clearTimeout(timer);
  if (!editorWorkspaceVisible || document.hidden) {
    deferredPollJob = jobId;
    return;
  }
  try {
    const response = await fetch(apiPath(`/api/jobs/${jobId}`), {signal:AbortSignal.timeout(10000)});
    const job = await readApiPayload(response, "暂时无法读取剪辑状态");
    if (jobId !== currentJobId) return;
    if (!editorWorkspaceVisible || document.hidden) {
      deferredPollJob = jobId;
      return;
    }
    pollFailureCount = 0;
    $("error").hidden = true;
    $("error").classList.remove("recovering");
    const progress = job.progress || {percent:1,stage:job.status,message:"任务已排队"};
    updateProgress(progress.stage, progress.percent || 0, progress.message || "");
    showJobActivity(job);
    setCancelButton(["queued", "running", "cancelling"].includes(job.status), job.status === "cancelling");
    if (job.status === "cancelled") return showCancelled(job.can_retry);
    if (isAwaitingManuscriptReview(job)) {
      if (job.manuscript_review?.characters) return showManuscriptReview(jobId, job.manuscript_review);
      const reviewResponse = await fetch(apiPath(`/api/jobs/${jobId}/manuscript-review`), {signal:AbortSignal.timeout(10000)});
      const review = await readApiPayload(reviewResponse, "暂时无法读取待审文稿");
      return showManuscriptReview(jobId, review);
    }
    if (job.status === "failed") return showError(job.error || "剪辑失败", job.can_retry);
    if (job.report) return showResult(jobId, job.report);
    timer = setTimeout(() => poll(jobId), 1000);
  } catch (error) {
    if (jobId !== currentJobId) return;
    pollFailureCount += 1;
    $("error").hidden = false;
    $("error").classList.add("recovering");
    $("error").textContent = "暂时无法读取任务状态，正在重新连接。请保持应用开启，无需重复提交。";
    const delay = Math.min(5000, 1000 + pollFailureCount * 500);
    timer = setTimeout(() => poll(jobId), delay);
  }
}

function rememberActiveJob(jobId) {
  currentJobId = jobId;
  pollFailureCount = 0;
  localStorage.setItem("programmaticActiveJobId", jobId);
}

function updateProgress(stage, percent, message) {
  const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
  $("bar").style.width = `${safePercent}%`;
  const track = $("progressTrack");
  track.setAttribute("aria-valuenow", String(safePercent));
  track.setAttribute("aria-valuetext", `${Number.isInteger(safePercent) ? safePercent : safePercent.toFixed(1)}%`);
  $("jobPercent").textContent = safePercent ? `${safePercent.toFixed(0)}%` : "";
}

function showJobActivity(job) {
  const activity = job.activity || {};
  const elapsed = Math.max(0, Math.floor(Number(activity.elapsed_seconds) || 0));
  const duration = elapsed ? ` · 已用时 ${Math.floor(elapsed / 60)}分${elapsed % 60}秒` : "";
  const labels = {queued:"任务已排队", awaiting_manuscript_review:"文稿已就绪，请在下方确认后继续", completed:"剪辑完成", failed:"任务已暂停，已有结果保留", cancelled:"任务已停止", cancelling:"正在停止，请稍候"};
  $("jobActivity").textContent = (labels[job.status] || activity.message || "正在处理，请保持应用开启") + duration;
  $("retryJob").hidden = true;
  $("start").disabled = ["queued", "running", "cancelling"].includes(job.status);
}

async function retryCurrentJob() {
  if (!currentJobId) return;
  const button = $("retryJob");
  button.disabled = true;
  button.textContent = "正在恢复…";
  $("start").disabled = true;
  try {
    const response = await fetch(apiPath(`/api/jobs/${currentJobId}/retry`), {method:"POST", signal:AbortSignal.timeout(30000)});
    const data = await readApiPayload(response, "暂时无法恢复任务，请稍后再试");
    rememberActiveJob(data.job_id);
    button.hidden = true;
    $("error").hidden = true;
    poll(data.job_id);
  } catch (error) {
    showError(error.message, true);
  } finally {
    button.disabled = false;
    button.textContent = "继续上次任务";
  }
}

function showCutPaddingResult(report) {
  const target = $("cutPaddingResult");
  const padding = report?.cut_padding;
  if (!target || !padding) { if (target) target.hidden = true; return; }
  const start = Number(padding.start_padding_ms) || 0;
  const end = Number(padding.end_padding_ms) || 0;
  const edits = Array.isArray(padding.edits) ? padding.edits : [];
  const limited = edits.filter(item => item.limited_by_available_space).length;
  const overlap = Math.max(0, Number(report.selected_candidate?.overlap_ms) || 0);
  target.textContent = `自动剪辑剪点外扩：片头设定 ${start}ms、片尾设定 ${end}ms；${edits.length ? `${edits.length - limited}/${edits.length} 个边缘达到设定，${limited} 个因相邻字音、片段或原片边界限位。` : "未请求额外外扩。"}${overlap ? ` 最终采用 ${overlap}ms 交叉淡化，内部画面接缝各收 ${overlap / 2}ms 以同步音画。` : ""}`;
  target.hidden = false;
}

function showResult(jobId, report) {
  currentJobId = jobId;
  pollFailureCount = 0;
  localStorage.removeItem("programmaticActiveJobId");
  localStorage.setItem("programmaticLastJobId", jobId);
  $("start").disabled = false;
  setCancelButton(false);
  $("error").hidden = true;
  $("error").classList.remove("recovering");
  $("result").hidden = false;
  $("manuscriptReview").hidden = true;
  const generatedScriptLink = $("downloadGeneratedScript");
  generatedScriptLink.hidden = !report.generated_script;
  generatedScriptLink.removeAttribute("href");
  generatedScriptLink.removeAttribute("download");
  if (report.generated_script) {
    generatedScriptLink.href = apiPath(`/api/jobs/${jobId}/generated-script`);
    generatedScriptLink.download = "自动生成正确原稿.md";
  }
  updateProgress("completed", 100, "成片、审计报告和本地复核均已完成。");
  showCutPaddingResult(report);
  setComparisonVisible(false);
  cleanupTimelinePlayback();
  timelineState = null;
  timelinePlaybackMap = [];
  const preview = activeTimelineMedia();
  preview.src = apiPath(`/api/jobs/${jobId}/video`);
  preview.load();
  $("timelinePreviewLabel").textContent = "已完成成片 · 可直接播放";
  $("downloadCompletedVideo").href = apiPath(`/api/jobs/${jobId}/video`);
  $("downloadCompletedVideo").download = "最终成片.mp4";
  loadTimeline(jobId);
  $("timelineEditor").scrollIntoView({behavior:"smooth",block:"start"});
}

function setComparisonVisible(visible) {
  const enabled = Boolean(visible && currentJobId);
  const grid = $("timelinePreviewGrid");
  const pane = $("originalComparisonPane");
  const media = $("player");
  grid.classList.toggle("comparing", enabled);
  pane.hidden = !enabled;
  $("toggleComparison").setAttribute("aria-pressed", enabled ? "true" : "false");
  $("toggleComparison").textContent = enabled ? "关闭左右对照" : "开启左右对照";
  if (enabled) {
    const url = apiPath(`/api/jobs/${currentJobId}/source`);
    if (media.dataset.jobId !== currentJobId) {
      media.dataset.jobId = currentJobId;
      media.src = url;
      media.load();
    }
  } else {
    media.pause();
    media.removeAttribute("src");
    delete media.dataset.jobId;
    media.load();
  }
}

function toggleComparison() {
  setComparisonVisible($("toggleComparison").getAttribute("aria-pressed") !== "true");
}

function showError(message, canRetry = false) {
  clearTimeout(timer);
  $("start").disabled = false;
  setCancelButton(false);
  $("error").hidden = false;
  $("error").classList.remove("recovering");
  $("error").classList.remove("cancelled");
  $("error").textContent = message;
  $("retryJob").hidden = !canRetry;
}

function setCancelButton(visible, stopping = false) {
  const button = $("cancelJob");
  button.hidden = !visible;
  button.disabled = Boolean(stopping);
  button.textContent = stopping ? "正在停止…" : "停止剪辑";
}

function showCancelled(canRetry = false) {
  clearTimeout(timer);
  localStorage.removeItem("programmaticActiveJobId");
  $("start").disabled = false;
  setCancelButton(false);
  $("error").hidden = false;
  $("error").classList.remove("recovering");
  $("error").classList.add("cancelled");
  $("error").textContent = "剪辑已停止，没有继续调用大模型或进入后续渲染。";
  $("retryJob").hidden = !canRetry;
}

async function cancelCurrentJob() {
  if (!currentJobId) return;
  setCancelButton(true, true);
  try {
    const response = await fetch(apiPath(`/api/jobs/${currentJobId}/cancel`), {method:"POST"});
    await readApiPayload(response, "无法停止当前剪辑");
    poll(currentJobId);
  } catch (error) {
    setCancelButton(true, false);
    $("error").hidden = false;
    $("error").classList.remove("recovering");
    $("error").textContent = error.message;
  }
}

async function loadHealth() {
  try {
    const response = await fetch(apiPath("/api/health"));
    const health = await response.json();
    backendApiVersion = Number(health.api_version) || 0;
    if (health.model_root) $("modelRoot").value = health.model_root;
  } catch {}
}

async function requireCurrentBackend() {
  const response = await fetch(apiPath("/api/health"));
  const health = await response.json();
  backendApiVersion = Number(health.api_version) || 0;
  if (backendApiVersion < 11) {
    throw new Error("当前 Python 后台仍是旧版本。请关闭黑色运行窗口，再重新打开“打开用户界面.cmd”，然后刷新本页。");
  }
}

async function resumeRequestedJob() {
  const queryJob = new URLSearchParams(location.search).get("job");
  const activeJob = localStorage.getItem("programmaticActiveJobId");
  const requested = [queryJob, activeJob].find((value) => /^[a-f0-9]{12}$/.test(value || ""));
  try {
    const response = await fetch(apiPath(requested ? `/api/jobs/${requested}` : "/api/jobs/latest"), {signal:AbortSignal.timeout(10000)});
    if (response.status === 404) return;
    const job = await readApiPayload(response, "暂时无法恢复最近一次剪辑");
    const jobId = job.job_id;
    if (!/^[a-f0-9]{12}$/.test(jobId || "")) return;
    rememberActiveJob(jobId);
    showJobActivity(job);
    updateProgress("", job.progress?.percent || 0, "");
    if (job.status === "cancelled") return showCancelled(job.can_retry);
    if (isAwaitingManuscriptReview(job)) {
      if (job.manuscript_review?.characters) return showManuscriptReview(jobId, job.manuscript_review);
      const reviewResponse = await fetch(apiPath(`/api/jobs/${jobId}/manuscript-review`), {signal:AbortSignal.timeout(10000)});
      const review = await readApiPayload(reviewResponse, "暂时无法读取待审文稿");
      return showManuscriptReview(jobId, review);
    }
    if (job.status === "failed") return showError(job.error || "剪辑失败", job.can_retry);
    if (job.report) return showResult(jobId, job.report);
    poll(jobId);
  } catch {
    $("jobActivity").textContent = "暂时无法恢复上次任务，正在重新连接…";
    timer = setTimeout(resumeRequestedJob, 3000);
  }
}

function roundMs(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function timelineStep() {
  return timelineLastStepMs;
}

function setTimelineStep(value) {
  timelineLastStepMs = Math.max(1, Math.min(60000, Math.round(Number(value) || 20)));
  localStorage.setItem("programmaticTimelineStepMs", String(timelineLastStepMs));
  const custom = $("timelineCustomMs");
  if (custom) custom.value = String(timelineLastStepMs);
  return timelineLastStepMs;
}

function setTimelineMessage(message, tone = "") {
  $("timelineMessage").textContent = message;
  $("timelineMessage").className = `timeline-message${tone ? ` ${tone}` : ""}`;
}

async function readApiPayload(response, fallbackMessage) {
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      const suffix = response.status ? `（HTTP ${response.status}）` : "";
      throw new Error(`${fallbackMessage}${suffix}；后台返回了非 JSON 错误，界面修改仍会保留并自动重试。`);
    }
  }
  if (!response.ok) throw new Error(data.detail || `${fallbackMessage}（HTTP ${response.status}）`);
  return data;
}

async function loadTimeline(jobId) {
  const requestId = ++timelineLoadRequestId;
  $("timelineEditor").hidden = false;
  $("timelineEditor").classList.toggle("timeline-loading", !timelineState);
  $("retryTimeline").hidden = true;
  $("downloadCompletedVideo").hidden = false;
  setTimelineMessage("成片已完成，可以直接播放；正在加载可编辑时间线……");
  try {
    if (timelineState) await flushTimelineSave();
    const response = await fetch(apiPath(`/api/jobs/${jobId}/timeline`), {signal:AbortSignal.timeout(15000)});
    const data = await readApiPayload(response, "无法读取可编辑时间线");
    if (jobId !== currentJobId || requestId !== timelineLoadRequestId) return;
    timelineState = data;
    timelineServerRevision = data.revision;
    timelineDeletedIds = new Set(data.deleted_segment_ids || []);
    timelineSegmentArchive = new Map(
      [...data.segments, ...(data.deleted_segments || [])]
        .map((segment) => [segment.id, structuredClone(segment)])
    );
    timelineSelectedId = data.segments[0]?.id || null;
    timelineSelectedEdge = "end";
    timelineDirty = false;
    timelineEditGeneration = 0;
    timelineUndoStack = [];
    timelineRedoStack = [];
    cleanupTimelinePlayback();
    timelinePlayheadMs = 0;
    renderTimeline();
    $("timelineEditor").classList.remove("timeline-loading");
    prepareSelectedSourcePreview();
    $("downloadCompletedVideo").hidden = true;
    $("timelinePreviewLabel").textContent = "正在定位当前时间线预览";
    setTimelineMessage(`已载入 ${data.summary.segment_count} 个可编辑单元；调整即时生效并自动保存，按 Enter 可试听片段。`, "success");
  } catch (error) {
    if (jobId !== currentJobId || requestId !== timelineLoadRequestId) return;
    $("retryTimeline").hidden = false;
    setTimelineMessage(`成片已保留，可以播放或下载。时间线暂未就绪：${error.message}`, "error");
  }
}

function selectedSegment() {
  return timelineState?.segments.find((segment) => segment.id === timelineSelectedId) || null;
}

function selectedIndex() {
  return Math.max(0, timelineState?.segments.findIndex((segment) => segment.id === timelineSelectedId) ?? 0);
}

function archivedSegmentsInOrder() {
  return [...timelineSegmentArchive.values()].sort((left, right) =>
    (Number(left.order) || 0) - (Number(right.order) || 0)
    || left.original_start_ms - right.original_start_ms
  );
}

function timelineOwnershipIndex() {
  const ordered = archivedSegmentsInOrder();
  return {
    ordered,
    positions: new Map(ordered.map((item, index) => [item.id, index])),
    activeById: new Map(timelineState.segments.map((item) => [item.id, item])),
  };
}

function ownershipBounds(segment, {ordered, positions, activeById} = timelineOwnershipIndex()) {
  const index = positions.get(segment.id) ?? -1;
  const previous = index > 0 ? ordered[index - 1] : null;
  const following = index >= 0 && index + 1 < ordered.length ? ordered[index + 1] : null;
  const previousActive = previous ? activeById.get(previous.id) : null;
  const followingActive = following ? activeById.get(following.id) : null;
  return {
    minimumStart: previous
      ? Math.max(previousActive?.end_ms ?? previous.original_end_ms, previous.original_end_ms)
      : 0,
    maximumEnd: following
      ? Math.min(followingActive?.start_ms ?? following.original_start_ms, following.original_start_ms)
      : timelineState.source_duration_ms
  };
}

function recomputeClientTimeline() {
  if (!timelineState) return;
  const segments = timelineState.segments;
  const minimum = timelineState.minimum_segment_duration_ms;
  const ownership = timelineOwnershipIndex();
  let kept = 0;
  let changed = 0;
  segments.forEach((segment) => {
    const {minimumStart:previousEnd, maximumEnd:nextStart} = ownershipBounds(segment, ownership);
    segment.duration_ms = roundMs(segment.end_ms - segment.start_ms);
    segment.changed = Math.abs(segment.start_ms - segment.original_start_ms) > 0.0005 || Math.abs(segment.end_ms - segment.original_end_ms) > 0.0005;
    segment.constraints = {
      minimum_start_ms: previousEnd,
      maximum_start_ms: roundMs(segment.end_ms - minimum),
      minimum_end_ms: roundMs(segment.start_ms + minimum),
      maximum_end_ms: nextStart,
      left_extension_available_ms: roundMs(Math.max(0, segment.start_ms - previousEnd)),
      right_extension_available_ms: roundMs(Math.max(0, nextStart - segment.end_ms))
    };
    kept += segment.duration_ms;
    changed += Number(segment.changed);
  });
  const overlap = timelineState.join_policy.overlap_ms || 0;
  const deletedCount = timelineDeletedIds.size;
  timelineState.summary = {
    segment_count: segments.length,
    original_segment_count: timelineSegmentArchive.size,
    deleted_segment_count: deletedCount,
    deleted_segment_ids: [...timelineDeletedIds],
    boundary_changed_segment_count: changed,
    changed_segment_count: changed + deletedCount,
    has_manual_changes: Boolean(changed || deletedCount),
    source_kept_duration_ms: roundMs(kept),
    theoretical_output_duration_ms: roundMs(kept - overlap * Math.max(0, segments.length - 1))
  };
}

function formatTimelineTime(milliseconds) {
  const safe = Math.max(0, Number(milliseconds) || 0);
  const minutes = Math.floor(safe / 60000);
  const seconds = (safe - minutes * 60000) / 1000;
  return `${String(minutes).padStart(2, "0")}:${seconds.toFixed(3).padStart(6, "0")}`;
}

function rebuildTimelinePlaybackMap() {
  if (!timelineState) {
    timelinePlaybackMap = [];
    return;
  }
  const overlap = Math.max(0, Number(timelineState.join_policy?.overlap_ms) || 0);
  const half = overlap / 2;
  let cursor = 0;
  timelinePlaybackMap = timelineState.segments.map((segment, index) => {
    const sourceStartMs = segment.start_ms + (index ? half : 0);
    const sourceEndMs = segment.end_ms - (index + 1 < timelineState.segments.length ? half : 0);
    const durationMs = Math.max(1, sourceEndMs - sourceStartMs);
    const item = {
      segmentId: segment.id,
      sourceStartMs,
      sourceEndMs,
      timelineStartMs: cursor,
      timelineEndMs: cursor + durationMs
    };
    cursor = item.timelineEndMs;
    return item;
  });
  timelinePlayheadMs = Math.max(0, Math.min(cursor, timelinePlayheadMs));
}

function timelineDurationMs() {
  return timelinePlaybackMap.at(-1)?.timelineEndMs || 0;
}

function timelineItemAt(milliseconds) {
  const duration = timelineDurationMs();
  const time = Math.max(0, Math.min(duration, Number(milliseconds) || 0));
  let low = 0;
  let high = timelinePlaybackMap.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (time < timelinePlaybackMap[mid].timelineEndMs - 0.0005) high = mid;
    else low = mid + 1;
  }
  return timelinePlaybackMap[low] || null;
}

function timelineArticle(item) {
  return item ? timelineArticles.get(item.segmentId) : null;
}

function updateTimelinePlayhead() {
  const playhead = $("timelinePlayhead");
  const duration = timelineDurationMs();
  if (!playhead || !duration) {
    if ($("timelineClock")) $("timelineClock").textContent = "00:00.000 / 00:00.000";
    return;
  }
  timelinePlayheadMs = Math.max(0, Math.min(duration, timelinePlayheadMs));
  const item = timelineItemAt(timelinePlayheadMs);
  const article = timelineArticle(item);
  if (!item || !article) return;
  const itemDuration = Math.max(1, item.timelineEndMs - item.timelineStartMs);
  const ratio = Math.max(0, Math.min(1, (timelinePlayheadMs - item.timelineStartMs) / itemDuration));
  const x = article.offsetLeft + ratio * article.offsetWidth;
  playhead.style.left = `${x}px`;
  playhead.setAttribute("aria-valuemax", String(Math.round(duration)));
  playhead.setAttribute("aria-valuenow", String(Math.round(timelinePlayheadMs)));
  playhead.setAttribute("aria-valuetext", formatTimelineTime(timelinePlayheadMs));
  playhead.classList.toggle("at-end", timelinePlayheadMs >= duration * 0.88);
  $("timelinePlayheadLabel").textContent = formatTimelineTime(timelinePlayheadMs);
  $("timelineClock").textContent = `${formatTimelineTime(timelinePlayheadMs)} / ${formatTimelineTime(duration)}`;
  const playing = timelinePlayback && timelinePlayheadMs >= item.timelineStartMs && timelinePlayheadMs < item.timelineEndMs ? article : null;
  if (playing !== playingTimelineArticle) {
    playingTimelineArticle?.classList.remove("playing");
    playing?.classList.add("playing");
    playingTimelineArticle = playing;
  }
}

function keepTimelinePlayheadVisible() {
  const scroll = $("timelineScroll");
  const item = timelineItemAt(timelinePlayheadMs);
  const article = timelineArticle(item);
  if (!scroll || !item || !article || timelineScrubbing) return;
  const itemDuration = Math.max(1, item.timelineEndMs - item.timelineStartMs);
  const ratio = Math.max(0, Math.min(1, (timelinePlayheadMs - item.timelineStartMs) / itemDuration));
  const x = article.offsetLeft + ratio * article.offsetWidth;
  const left = scroll.scrollLeft;
  const width = scroll.clientWidth;
  if (x > left + width * 0.84) {
    scroll.scrollLeft = Math.max(0, x - width * 0.68);
  } else if (x < left + 18) {
    scroll.scrollLeft = Math.max(0, x - 18);
  }
}

function setTimelinePlayhead(milliseconds, {follow = false} = {}) {
  timelinePlayheadMs = Math.max(0, Math.min(timelineDurationMs(), Number(milliseconds) || 0));
  updateTimelinePlayhead();
  if (follow) keepTimelinePlayheadVisible();
}

function timelineTimeFromClientX(clientX) {
  const canvas = $("timelineCanvas");
  if (!canvas || !timelinePlaybackMap.length) return null;
  const x = Number(clientX) - canvas.getBoundingClientRect().left;
  for (let index = 0; index < timelinePlaybackMap.length; index += 1) {
    const item = timelinePlaybackMap[index];
    const article = timelineArticle(item);
    if (!article) continue;
    const left = article.offsetLeft;
    const right = left + article.offsetWidth;
    if (x < left) return item.timelineStartMs;
    if (x <= right || index === timelinePlaybackMap.length - 1) {
      const ratio = Math.max(0, Math.min(1, (x - left) / Math.max(1, article.offsetWidth)));
      return item.timelineStartMs + ratio * (item.timelineEndMs - item.timelineStartMs);
    }
  }
  return timelineDurationMs();
}

function setTimelineFromClientX(clientX) {
  const time = timelineTimeFromClientX(clientX);
  if (time == null) return null;
  setTimelinePlayhead(time);
  return time;
}

function stopTimelineAnimation() {
  if (timelineAnimationFrame != null) cancelAnimationFrame(timelineAnimationFrame);
  timelineAnimationFrame = null;
}

function stopTimelineEdgeScroll() {
  if (timelineEdgeScrollFrame != null) cancelAnimationFrame(timelineEdgeScrollFrame);
  timelineEdgeScrollFrame = null;
}

function timelineMediaElements() {
  return [$("timelinePreview"), $("timelinePreviewBuffer")].filter(Boolean);
}

function activeTimelineMedia() {
  return $(timelineActiveMediaId) || $("timelinePreview");
}

function standbyTimelineMedia() {
  const active = activeTimelineMedia();
  return timelineMediaElements().find((media) => media !== active) || active;
}

function activateTimelineMedia(nextMedia) {
  const previousMedia = activeTimelineMedia();
  timelineActiveMediaId = nextMedia.id;
  timelineMediaElements().forEach((media) => {
    const active = media === nextMedia;
    media.classList.toggle("active", active);
    media.controls = active && media.dataset.mode !== "timeline-source";
    media.tabIndex = active ? 0 : -1;
    if (active) media.removeAttribute("aria-hidden");
    else media.setAttribute("aria-hidden", "true");
  });
  return previousMedia;
}

function pauseTimelineMedia() {
  sourceTimelinePlayer?.pause();
  timelineMediaElements().forEach((media) => media.pause());
}

function updateTimelinePlayButton() {
  const button = $("timelinePlayToggle");
  if (!button) return;
  const playing = Boolean(sourceTimelinePlayer?.playing);
  button.textContent = continuousPlaybackPreparing ? "◌ 正在加载预览" : playing ? "❚❚ 暂停主轨" : "▶ 播放主轨";
  button.setAttribute("aria-busy", String(continuousPlaybackPreparing));
  button.setAttribute("aria-label", playing ? "暂停时间线" : "播放时间线");
}

function cleanupTimelinePlayback({pause = true, invalidate = true} = {}) {
  sourceTimelinePlayer?.cancel();
  if (invalidate) timelinePlaybackRequestId += 1;
  stopTimelineAnimation();
  const playback = timelinePlayback;
  if (!playback) {
    updateTimelinePlayButton();
    return;
  }
  if (playback.onEnded) playback.media.removeEventListener("ended", playback.onEnded);
  if (pause) playback.media.pause();
  timelinePlayback = null;
  updateTimelinePlayhead();
  updateTimelinePlayButton();
}

function cleanupInstantUnitPlayback({pause = true} = {}) {
  instantUnitRequestId += 1;
  const playback = instantUnitPlayback;
  if (!playback) return;
  if (playback.onEnded) playback.media.removeEventListener("ended", playback.onEnded);
  if (pause) playback.media.pause();
  instantUnitPlaybackRequested = false;
  instantUnitPlayback = null;
}

function instantUnitPreviewBounds(segment) {
  if (!segment) return null;
  const left = Math.min(INSTANT_UNIT_HANDLE_MS, Math.max(0, segment.start_ms - segment.constraints.minimum_start_ms));
  const right = Math.min(INSTANT_UNIT_HANDLE_MS, Math.max(0, segment.constraints.maximum_end_ms - segment.end_ms));
  return {left:roundMs(left), right:roundMs(right)};
}

function selectedPlaybackMapItem() {
  return timelinePlaybackMap.find((item) => item.segmentId === timelineSelectedId) || null;
}

function finishInstantUnitPreview() {
  const playback = instantUnitPlayback;
  if (!playback) return;
  playback.media.pause();
  instantUnitPlaybackRequested = false;
  playback.media.currentTime = playback.sourceEndMs / 1000;
  stopTimelineAnimation();
  setTimelinePlayhead(playback.timelineEndMs, {follow:true});
  updateTimelinePlayButton();
  setTimelineMessage(`${playback.segmentId} 已试听到当前右边界；继续调整后按 Enter 可立即重播。`, "success");
}

function primeInstantUnitPreview({timelinePositionMs = null} = {}) {
  const segment = selectedSegment();
  const mapItem = selectedPlaybackMapItem();
  if (!segment || !mapItem || !currentJobId) return;
  cleanupInstantUnitPlayback();
  instantUnitPlaybackRequested = false;
  const requestId = ++instantUnitRequestId;
  const media = $("instantUnitPreview");
  const sourceUrl = apiPath(`/api/jobs/${currentJobId}/source`);
  const requestedTimelineMs = timelinePositionMs == null
    ? mapItem.timelineStartMs
    : Math.max(mapItem.timelineStartMs, Math.min(mapItem.timelineEndMs, Number(timelinePositionMs) || 0));
  const requestedSourceMs = timelinePositionMs == null
    ? segment.start_ms
    : mapItem.sourceStartMs + (requestedTimelineMs - mapItem.timelineStartMs);
  const sourceStartMs = Math.max(segment.start_ms, Math.min(segment.end_ms, requestedSourceMs));
  const bounds = instantUnitPreviewBounds(segment);

  const arm = () => {
    if (requestId !== instantUnitRequestId || timelineSelectedId !== segment.id) return;
    media.pause();
    media.currentTime = sourceStartMs / 1000;
    const playback = {
      kind:"unit-source",
      media,
      segmentId:segment.id,
      sourceStartMs,
      sourceEndMs:segment.end_ms,
      timelineStartMs:requestedTimelineMs,
      timelineEndMs:mapItem.timelineEndMs,
      startBoundaryMs:segment.start_ms,
      onEnded:finishInstantUnitPreview
    };
    media.addEventListener("ended", playback.onEnded);
    instantUnitPlayback = playback;
    media.dataset.mode = "unit-source";
    setTimelinePlayhead(requestedTimelineMs, {follow:true});
    updateTimelinePlayButton();
  };

  if (media.dataset.mode !== "unit-source" || media.dataset.sourceUrl !== sourceUrl) {
    media.dataset.sourceUrl = sourceUrl;
    media.dataset.mode = "unit-source";
    delete media.dataset.playbackUrl;
    media.src = sourceUrl;
    media.preload = "auto";
    media.addEventListener("loadedmetadata", arm, {once:true});
    media.load();
  } else if (media.readyState >= 1) {
    arm();
  } else {
    media.addEventListener("loadedmetadata", arm, {once:true});
  }
}

function toggleInstantUnitPlayback() {
  const segment = selectedSegment();
  if (!segment) return;
  let playback = instantUnitPlayback;
  const matches = playback
    && playback.segmentId === segment.id
    && Math.abs(playback.startBoundaryMs - segment.start_ms) < 0.0005
    && Math.abs(playback.sourceEndMs - segment.end_ms) < 0.0005;
  if (!matches) {
    primeInstantUnitPreview();
    playback = instantUnitPlayback;
  }
  if (!playback) {
    setTimelineMessage("原片正在预载；加载完成后再按一次 Enter 即可立即试听。", "error");
    return;
  }
  if (!playback.media.paused) {
    instantUnitPlaybackRequested = false;
    playback.media.pause();
    stopTimelineAnimation();
    return;
  }
  if (playback.media.currentTime * 1000 >= playback.sourceEndMs - 1
      || playback.media.currentTime * 1000 < playback.sourceStartMs - 1) {
    playback.media.currentTime = playback.sourceStartMs / 1000;
    setTimelinePlayhead(playback.timelineStartMs, {follow:true});
  }
  $("player").pause();
  pauseTimelineMedia();
  instantUnitPlaybackRequested = true;
  playback.media.play().then(() => {
    startTimelineAnimation();
    setTimelineMessage(`${segment.id} 正在直接播放原片时间戳范围；本次试听没有临时渲染。`, "success");
  }).catch(() => {
    instantUnitPlaybackRequested = false;
    setTimelineMessage("浏览器没有开始播放，请先在播放器上点击一次播放。", "error");
  });
}

function scrollTimelineAtPointerEdge() {
  if (!timelineScrubbing || timelinePointerX == null) return false;
  const scroll = $("timelineScroll");
  const rect = scroll.getBoundingClientRect();
  const zone = 58;
  let speed = 0;
  if (timelinePointerX < rect.left + zone && scroll.scrollLeft > 0) {
    speed = -Math.max(4, ((rect.left + zone - timelinePointerX) / zone) * 24);
  } else if (timelinePointerX > rect.right - zone && scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth - 1) {
    speed = Math.max(4, ((timelinePointerX - (rect.right - zone)) / zone) * 24);
  }
  if (!speed) return false;
  const before = scroll.scrollLeft;
  scroll.scrollLeft += speed;
  if (Math.abs(scroll.scrollLeft - before) > 0.1) {
    setTimelineFromClientX(timelinePointerX);
    return true;
  }
  return false;
}

function runTimelineEdgeScroll() {
  if (!timelineScrubbing || timelineEdgeScrollFrame != null) return;
  const frame = () => {
    if (!timelineScrubbing) {
      timelineEdgeScrollFrame = null;
      return;
    }
    scrollTimelineAtPointerEdge();
    timelineEdgeScrollFrame = requestAnimationFrame(frame);
  };
  timelineEdgeScrollFrame = requestAnimationFrame(frame);
}

function operationTarget(segment, edge, operation, amount) {
  if (edge === "start") return roundMs(segment.start_ms + (operation === "extend" ? -amount : amount));
  return roundMs(segment.end_ms + (operation === "extend" ? amount : -amount));
}

function operationAllowed(segment, edge, operation, amount) {
  return operationAvailableAmount(segment, edge, operation) + 0.0005 >= amount;
}

function operationAvailableAmount(segment, edge, operation) {
  const constraints = segment.constraints;
  if (edge === "start" && operation === "extend") return roundMs(Math.max(0, segment.start_ms - constraints.minimum_start_ms));
  if (edge === "start") return roundMs(Math.max(0, constraints.maximum_start_ms - segment.start_ms));
  if (operation === "extend") return roundMs(Math.max(0, constraints.maximum_end_ms - segment.end_ms));
  return roundMs(Math.max(0, segment.end_ms - constraints.minimum_end_ms));
}

function selectTimelineUnit(segmentId, edge = timelineSelectedEdge) {
  const previous = timelineArticles.get(timelineSelectedId);
  const element = timelineArticles.get(segmentId);
  if (!element) return;
  previous?.classList.remove("selected", "edge-start", "edge-end");
  timelineSelectedId = segmentId;
  timelineSelectedEdge = edge;
  element.classList.add("selected", `edge-${edge}`);
  prepareSelectedSourcePreview();
  element.scrollIntoView({behavior:"smooth", block:"nearest", inline:"center"});
}

function closeTimelineAdjustPopover() {
  clearTimeout(timelineAdjustCloseTimer);
  timelineAdjustCloseTimer = null;
  const popover = $("timelineAdjustPopover");
  if (popover) popover.hidden = true;
  timelineAdjustContext = null;
}

function scheduleTimelineAdjustPopoverClose() {
  clearTimeout(timelineAdjustCloseTimer);
  timelineAdjustCloseTimer = setTimeout(() => closeTimelineAdjustPopover(), 180);
}

function positionTimelineAdjustPopover(anchor) {
  const popover = $("timelineAdjustPopover");
  if (!popover || popover.hidden || !anchor?.isConnected) return;
  const anchorRect = anchor.getBoundingClientRect();
  const popoverRect = popover.getBoundingClientRect();
  const margin = 10;
  const left = Math.max(margin, Math.min(window.innerWidth - popoverRect.width - margin, anchorRect.left + anchorRect.width / 2 - popoverRect.width / 2));
  let top = anchorRect.top - popoverRect.height - 9;
  if (top < margin) top = Math.min(window.innerHeight - popoverRect.height - margin, anchorRect.bottom + 9);
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function openTimelineAdjustPopover(anchor, segment, edge, operation) {
  if (!anchor || !segment || operationAvailableAmount(segment, edge, operation) <= 0.0005) return;
  clearTimeout(timelineAdjustCloseTimer);
  timelineAdjustCloseTimer = null;
  const available = operationAvailableAmount(segment, edge, operation);
  const side = edge === "start" ? "左" : "右";
  const verb = operation === "extend" ? "增加" : "减少";
  timelineAdjustContext = {segmentId:segment.id, edge, operation};
  $("timelineAdjustTitle").textContent = `${segment.id} · ${side}边界${verb}`;
  $("timelineAdjustAvailable").textContent = `本次最多可${verb} ${Math.floor(available)}ms`;
  document.querySelectorAll("#timelineAdjustPopover [data-adjust-ms]").forEach((button) => {
    const amount = Number(button.dataset.adjustMs);
    button.disabled = amount > available + 0.0005;
  });
  const custom = $("timelineCustomMs");
  custom.max = String(Math.max(1, Math.floor(Math.min(60000, available))));
  custom.value = String(Math.max(1, Math.min(Number(custom.max), timelineStep())));
  const popover = $("timelineAdjustPopover");
  popover.hidden = false;
  positionTimelineAdjustPopover(anchor);
}

function commitTimelineAdjustAmount(rawAmount) {
  const context = timelineAdjustContext;
  if (!context) return false;
  const segment = timelineState?.segments.find((item) => item.id === context.segmentId);
  if (!segment) {
    closeTimelineAdjustPopover();
    return false;
  }
  const amount = setTimelineStep(rawAmount);
  timelineSelectedId = segment.id;
  timelineSelectedEdge = context.edge;
  const {edge, operation} = context;
  closeTimelineAdjustPopover();
  return applyLocalTimelineEdit(edge, operation, amount);
}

function edgeButton(label, edge, operation, position, segment) {
  const button = document.createElement("button");
  const side = edge === "start" ? "左" : "右";
  const verb = operation === "extend" ? "增加" : "减少";
  button.type = "button";
  button.className = `edge-button ${side === "左" ? "left" : "right"} ${position}`;
  const loading = timelineAdjustmentBusySegmentId === segment.id;
  button.dataset.label = label;
  button.classList.toggle("loading", loading);
  button.setAttribute("aria-busy", String(loading));
  button.textContent = loading ? "" : label;
  button.title = `选择${side}边界${verb}时长`;
  button.setAttribute("aria-label", `${segment.id} 选择${side}边界${verb}时长`);
  button.disabled = operationAvailableAmount(segment, edge, operation) <= 0.0005;
  button.addEventListener("pointerenter", () => openTimelineAdjustPopover(button, segment, edge, operation));
  button.addEventListener("pointerleave", scheduleTimelineAdjustPopoverClose);
  button.addEventListener("focus", () => openTimelineAdjustPopover(button, segment, edge, operation));
  button.addEventListener("blur", (event) => {
    if (!$("timelineAdjustPopover").contains(event.relatedTarget)) scheduleTimelineAdjustPopoverClose();
  });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openTimelineAdjustPopover(button, segment, edge, operation);
  });
  return button;
}

function renderTimeline() {
  if (!timelineState) return;
  recomputeClientTimeline();
  rebuildTimelinePlaybackMap();
  const track = $("timelineUnits");
  const previousScroll = $("timelineScroll").scrollLeft;
  track.replaceChildren();
  timelineArticles.clear();
  playingTimelineArticle = null;
  const total = Math.max(1, timelineState.summary.theoretical_output_duration_ms);
  const overlap = timelineState.join_policy.overlap_ms || 0;
  timelineState.segments.forEach((segment, index) => {
    const contribution = Math.max(1, segment.duration_ms - (index ? overlap / 2 : 0) - (index + 1 < timelineState.segments.length ? overlap / 2 : 0));
    const width = Math.max(170, Math.min(380, 145 + contribution / total * 1500));
    const article = document.createElement("article");
    article.className = `timeline-unit${segment.id === timelineSelectedId ? " selected" : ""}${segment.changed ? " changed" : ""}${segment.reason === "codex_uncertain_preserved" ? " uncertain" : ""}${segment.id === timelineSelectedId ? ` edge-${timelineSelectedEdge}` : ""}`;
    article.dataset.segmentId = segment.id;
    timelineArticles.set(segment.id, article);
    article.tabIndex = 0;
    article.style.width = `${width}px`;
    article.setAttribute("aria-label", `${segment.id}，${segment.text}，${segment.duration_ms}毫秒`);
    article.addEventListener("click", () => selectTimelineUnit(segment.id, timelineSelectedEdge));
    article.addEventListener("focus", () => {
      if (article.matches(":focus-visible") && timelineSelectedId !== segment.id) selectTimelineUnit(segment.id);
    });
    article.append(
      edgeButton("+", "start", "extend", "top", segment),
      edgeButton("−", "start", "trim", "bottom", segment)
    );
    const copy = document.createElement("div");
    copy.className = "unit-copy";
    const ids = document.createElement("b");
    ids.textContent = `${segment.id} · ${segment.unit_id}${segment.reason === "codex_uncertain_preserved" ? " · 待确认" : ""}`;
    const text = document.createElement("strong");
    text.textContent = segment.text || "（无文字）";
    const time = document.createElement("small");
    time.textContent = `${segment.start_ms.toFixed(3)} → ${segment.end_ms.toFixed(3)} ms · ${segment.duration_ms.toFixed(1)} ms`;
    copy.append(ids, text, time);
    article.append(copy);
    article.append(
      edgeButton("+", "end", "extend", "top", segment),
      edgeButton("−", "end", "trim", "bottom", segment)
    );
    track.append(article);
  });
  $("timelineRevision").textContent = timelineDirty ? `版本 ${timelineServerRevision} · 未保存` : `版本 ${timelineServerRevision}`;
  $("timelineUndo").disabled = timelineUndoStack.length === 0;
  $("timelineRedo").disabled = timelineRedoStack.length === 0;
  const canvasWidth = Math.max(track.scrollWidth, $("timelineScroll").clientWidth - 20);
  $("timelineCanvas").style.width = `${canvasWidth}px`;
  $("timelineScroll").scrollLeft = Math.min(previousScroll, Math.max(0, canvasWidth - $("timelineScroll").clientWidth));
  requestAnimationFrame(() => {
    updateTimelinePlayhead();
    updateTimelinePlayButton();
  });
}

function applyLocalTimelineEdit(edge, operation, amount, {record = true} = {}) {
  const segment = selectedSegment();
  if (!segment) return false;
  const requestedAmount = Math.max(0, Number(amount) || 0);
  const availableAmount = operationAvailableAmount(segment, edge, operation);
  const actualAmount = roundMs(Math.min(requestedAmount, availableAmount));
  if (actualAmount <= 0.0005) {
    setTimelineMessage(`${segment.id} 这一侧已经到达允许边界，不能再继续${operation === "extend" ? "增加" : "减少"}。`, "error");
    return false;
  }
  cleanupTimelinePlayback();
  timelineSelectedEdge = edge;
  const key = `${edge}_ms`;
  const after = operationTarget(segment, edge, operation, actualAmount);
  segment[key] = after;
  if (record) {
    const existingIndex = timelineUndoStack.findIndex((entry) => entry.kind === "bounds" && entry.segmentId === segment.id);
    const entry = existingIndex >= 0
      ? timelineUndoStack.splice(existingIndex, 1)[0]
      : {
          kind:"bounds",
          segmentId:segment.id,
          beforeStart:edge === "start" ? roundMs(after - (operation === "extend" ? -actualAmount : actualAmount)) : segment.start_ms,
          beforeEnd:edge === "end" ? roundMs(after - (operation === "extend" ? actualAmount : -actualAmount)) : segment.end_ms
        };
    entry.afterStart = segment.start_ms;
    entry.afterEnd = segment.end_ms;
    entry.lastEdge = edge;
    const netZero = Math.abs(entry.beforeStart - entry.afterStart) < 0.0005 && Math.abs(entry.beforeEnd - entry.afterEnd) < 0.0005;
    if (!netZero) timelineUndoStack.push(entry);
    timelineRedoStack = [];
  }
  timelineDirty = true;
  timelineEditGeneration += 1;
  recomputeClientTimeline();
  renderTimeline();
  prepareSelectedSourcePreview();
  const clampNote = actualAmount + 0.0005 < requestedAmount ? `（按相邻单元边界，已取可用最大值）` : "";
  setTimelineMessage(`${segment.id} ${edge === "start" ? "左" : "右"}边界已${operation === "extend" ? "增加" : "减少"} ${actualAmount}ms${clampNote}；正在定位预览并保存，可继续调整。`);
  scheduleTimelineSave();
  return true;
}

function historySnapshotAllowed(segment, startMs, endMs) {
  const {minimumStart, maximumEnd} = ownershipBounds(segment);
  return startMs >= minimumStart - 0.0005
    && endMs <= maximumEnd + 0.0005
    && endMs - startMs >= timelineState.minimum_segment_duration_ms - 0.0005;
}

function applyHistorySnapshot(entry, startMs, endMs) {
  const segment = timelineState.segments.find((item) => item.id === entry.segmentId);
  if (!segment) return false;
  if (!historySnapshotAllowed(segment, startMs, endMs)) {
    setTimelineMessage(`${entry.segmentId} 的历史边界现在会侵入相邻单元，操作已拒绝；其他单元没有被修改。`, "error");
    return false;
  }
  cleanupTimelinePlayback();
  timelineSelectedId = segment.id;
  timelineSelectedEdge = entry.lastEdge || "end";
  segment.start_ms = startMs;
  segment.end_ms = endMs;
  timelineDirty = true;
  timelineEditGeneration += 1;
  recomputeClientTimeline();
  renderTimeline();
  prepareSelectedSourcePreview();
  scheduleTimelineSave();
  return true;
}

function undoTimeline() {
  const entry = timelineUndoStack.pop();
  if (!entry) return;
  if (entry.kind === "delete") {
    if (!restoreDeletedTimelineUnit(entry)) {
      timelineUndoStack.push(entry);
      return;
    }
    timelineRedoStack.push(entry);
    setTimelineMessage(`已恢复 ${entry.segmentId}，正在保存。`);
    return;
  }
  if (!applyHistorySnapshot(entry, entry.beforeStart, entry.beforeEnd)) {
    timelineUndoStack.push(entry);
    return;
  }
  timelineRedoStack.push(entry);
  setTimelineMessage(`已一次性撤销 ${entry.segmentId} 的全部左右边界调整，正在保存。`);
}

function redoTimeline() {
  const entry = timelineRedoStack.pop();
  if (!entry) return;
  if (entry.kind === "delete") {
    if (!deleteTimelineUnit({entry, record:false})) {
      timelineRedoStack.push(entry);
      return;
    }
    timelineUndoStack.push(entry);
    setTimelineMessage(`已重新删除 ${entry.segmentId}，正在保存。`);
    return;
  }
  if (!applyHistorySnapshot(entry, entry.afterStart, entry.afterEnd)) {
    timelineRedoStack.push(entry);
    return;
  }
  timelineUndoStack.push(entry);
  setTimelineMessage(`已重做 ${entry.segmentId} 的整组左右边界调整，正在保存。`);
}

function commitTimelineStructureChange() {
  cleanupTimelinePlayback();
  cleanupInstantUnitPlayback();
  timelineDirty = true;
  timelineEditGeneration += 1;
  recomputeClientTimeline();
  renderTimeline();
  prepareSelectedSourcePreview();
  scheduleTimelineSave();
}

function deleteTimelineUnit({entry = null, record = true} = {}) {
  if (!timelineState || timelineState.segments.length <= 1) {
    setTimelineMessage("至少要保留一个单元，不能把整条时间线删空。", "error");
    return false;
  }
  const segmentId = entry?.segmentId || timelineSelectedId;
  const index = timelineState.segments.findIndex((item) => item.id === segmentId);
  if (index < 0) return false;
  const segment = timelineState.segments[index];
  let historyEntry = entry;
  if (!historyEntry) {
    const groupedBoundsIndex = timelineUndoStack.findIndex(
      (item) => item.kind === "bounds" && item.segmentId === segment.id
    );
    const groupedBounds = groupedBoundsIndex >= 0 ? timelineUndoStack.splice(groupedBoundsIndex, 1)[0] : null;
    const restoredSegment = structuredClone(segment);
    if (groupedBounds) {
      restoredSegment.start_ms = groupedBounds.beforeStart;
      restoredSegment.end_ms = groupedBounds.beforeEnd;
      restoredSegment.duration_ms = roundMs(restoredSegment.end_ms - restoredSegment.start_ms);
    }
    historyEntry = {
      kind:"delete",
      segmentId:segment.id,
      segment:restoredSegment,
      index
    };
  }
  timelineState.segments.splice(index, 1);
  timelineDeletedIds.add(segment.id);
  if (record) {
    timelineUndoStack.push(historyEntry);
    timelineRedoStack = [];
  }
  const next = timelineState.segments[Math.min(index, timelineState.segments.length - 1)];
  timelineSelectedId = next?.id || null;
  commitTimelineStructureChange();
  if (record) setTimelineMessage(`已删除 ${segment.id}；后续单元已自动前移，正在保存。`);
  return true;
}

function restoreDeletedTimelineUnit(entry) {
  if (!entry?.segment || timelineState.segments.some((item) => item.id === entry.segmentId)) return false;
  const restored = structuredClone(entry.segment);
  const index = Math.max(0, Math.min(Number(entry.index) || 0, timelineState.segments.length));
  timelineState.segments.splice(index, 0, restored);
  timelineDeletedIds.delete(restored.id);
  timelineSegmentArchive.set(restored.id, structuredClone(restored));
  timelineSelectedId = restored.id;
  commitTimelineStructureChange();
  return true;
}

function scheduleTimelineSave() {
  clearTimeout(timelineSaveTimer);
  timelineSaveTimer = setTimeout(() => {
    saveTimelineNow().catch(() => {});
  }, 220);
}

async function saveTimelineNow() {
  clearTimeout(timelineSaveTimer);
  if (!timelineDirty || timelineSavePromise) return timelineSavePromise;
  const savedGeneration = timelineEditGeneration;
  const payload = {
    expected_revision: timelineServerRevision,
    segments: timelineState.segments.map((segment) => ({segment_id: segment.id, start_ms: segment.start_ms, end_ms: segment.end_ms})),
    deleted_segment_ids: [...timelineDeletedIds]
  };
  timelineDirty = false;
  timelineSavePromise = (async () => {
    try {
      const response = await fetch(apiPath(`/api/jobs/${currentJobId}/timeline`), {
        method: "PUT",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(payload)
      });
      const data = await readApiPayload(response, "时间线保存失败");
      timelineServerRevision = data.revision;
      if (timelineEditGeneration === savedGeneration) {
        const selectedId = timelineSelectedId;
        timelineState = data;
        if (Array.isArray(data.deleted_segment_ids)) timelineDeletedIds = new Set(data.deleted_segment_ids);
        [...data.segments, ...(data.deleted_segments || [])]
          .forEach((segment) => timelineSegmentArchive.set(segment.id, structuredClone(segment)));
        timelineSelectedId = timelineState.segments.some((item) => item.id === selectedId) ? selectedId : timelineState.segments[0]?.id;
      } else {
        timelineState.revision = data.revision;
        timelineDirty = true;
        recomputeClientTimeline();
      }
      renderTimeline();
      if (!timelineDirty) setTimelineMessage(`已保存到本机时间线版本 ${data.revision}；预览按当前边界直接播放原片。`, "success");
    } catch (error) {
      timelineDirty = true;
      setTimelineMessage(error.message, "error");
      throw error;
    } finally {
      timelineSavePromise = null;
      if (timelineDirty) scheduleTimelineSave();
    }
  })();
  return timelineSavePromise;
}

async function flushTimelineSave() {
  clearTimeout(timelineSaveTimer);
  while (timelineDirty || timelineSavePromise) {
    if (timelineSavePromise) await timelineSavePromise;
    else await saveTimelineNow();
  }
}

function startTimelineAnimation() {
  stopTimelineAnimation();
  const frame = () => {
    const playback = instantUnitPlayback && !instantUnitPlayback.media.paused
      ? instantUnitPlayback
      : timelinePlayback;
    if (!playback || playback.media.paused) {
      timelineAnimationFrame = null;
      updateTimelinePlayButton();
      return;
    }
    if (playback === instantUnitPlayback) {
      const sourceMs = playback.media.currentTime * 1000;
      if (sourceMs >= playback.sourceEndMs - 0.5) {
        finishInstantUnitPreview();
        timelineAnimationFrame = null;
        return;
      }
      const mapped = playback.timelineStartMs + Math.max(0, sourceMs - playback.sourceStartMs);
      setTimelinePlayhead(Math.min(playback.timelineEndMs, mapped), {follow:true});
    } else if (playback.kind === "timeline-source") {
      timelineAnimationFrame = null;
      return;
    } else {
      setTimelinePlayhead(Math.min(timelineDurationMs(), playback.media.currentTime * 1000), {follow:true});
    }
    timelineAnimationFrame = requestAnimationFrame(frame);
  };
  timelineAnimationFrame = requestAnimationFrame(frame);
}

function finishTimelinePlayback() {
  const duration = timelineDurationMs();
  cleanupTimelinePlayback();
  setTimelinePlayhead(duration, {follow:true});
}

function setSourcePreviewBusy(busy, segmentId = null) {
  continuousPlaybackPreparing = busy;
  timelineAdjustmentBusySegmentId = busy ? segmentId : null;
  document.querySelectorAll(".timeline-unit").forEach(article => {
    const loading = busy && article.dataset.segmentId === segmentId;
    article.classList.toggle("loading", loading);
    article.querySelectorAll(".edge-button").forEach(button => {
      button.classList.toggle("loading", loading);
      button.setAttribute("aria-busy", String(loading));
      button.textContent = loading ? "" : button.dataset.label;
    });
  });
  $("timelinePreviewBusy").hidden = !busy;
  $("timelinePreviewBusy").textContent = busy ? "正在定位原片…" : "";
  updateTimelinePlayButton();
}

let sourceTimelinePlayer = null;
function getSourceTimelinePlayer() {
  if (sourceTimelinePlayer) return sourceTimelinePlayer;
  sourceTimelinePlayer = new SourceTimelinePlayer({
    media:timelineMediaElements(),
    activate:activateTimelineMedia,
    onBusy:setSourcePreviewBusy,
    onPosition:position => setTimelinePlayhead(position, {follow:true}),
    onReady:(media, item) => {
      timelinePlayback = {kind:"timeline-source", media};
      $("timelinePreviewLabel").textContent = `即时主轨预览 · ${item.segmentId}`;
      if (!sourceTimelinePlayer.playing) setTimelineMessage("预览已就绪，按空格播放；边界调整无需重新渲染。", "success");
      updateTimelinePlayButton();
    },
    onError:error => { setTimelineMessage(error.message, "error"); updateTimelinePlayButton(); },
    onEnded:() => { setTimelineMessage("主轨已播放完成。", "success"); updateTimelinePlayButton(); }
  });
  return sourceTimelinePlayer;
}

async function prepareTimelinePlayback(startMs = timelinePlayheadMs, {autoplay = false} = {}) {
  if (!editorWorkspaceVisible || document.hidden || !timelinePlaybackMap.length || !currentJobId) return;
  $("player").pause();
  cleanupInstantUnitPlayback();
  const player = getSourceTimelinePlayer();
  return player.prepare({
    url:apiPath(`/api/jobs/${currentJobId}/source`),
    entries:timelinePlaybackMap,
    position:startMs,
    autoplay
  });
}

function prepareSelectedSourcePreview() {
  const item = selectedPlaybackMapItem();
  if (item) prepareTimelinePlayback(item.timelineStartMs);
}

function startTimelinePlayback(startMs = timelinePlayheadMs) {
  return prepareTimelinePlayback(startMs, {autoplay:true});
}

function toggleTimelinePlayback() {
  const player = getSourceTimelinePlayer();
  if (player.playing) {
    player.pause();
    updateTimelinePlayButton();
  } else if (player.prepared && !continuousPlaybackPreparing) {
    player.play();
  } else {
    startTimelinePlayback();
  }
}

function seekTimelineMedia(milliseconds) {
  const item = timelineItemAt(milliseconds);
  if (!item) return;
  timelineSelectedId = item.segmentId;
  renderTimeline();
  prepareTimelinePlayback(milliseconds);
}

function detachEditorMedia(media) {
  media.pause();
  media.removeAttribute("src");
  media.load();
}

function confirmExportCleanup(api, receipt, path, releaseMedia) {
  const dialog = $("exportCleanupDialog");
  const form = dialog.querySelector("form");
  const keepButton = form.querySelector('[value="keep"]');
  const cleanButton = form.querySelector('[value="clean"]');
  const status = $("exportCleanupStatus");
  $("exportCleanupPath").textContent = path;
  status.textContent = "";
  cleanButton.textContent = "清理本次剪辑";
  return new Promise((resolve) => {
    const events = new AbortController();
    const options = {signal:events.signal};
    const finish = (result) => {
      events.abort();
      dialog.close();
      resolve(result);
    };
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      if (!cleanButton.disabled) finish(null);
    }, options);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (cleanButton.disabled) return;
      if (event.submitter !== cleanButton) return finish(null);
      keepButton.disabled = cleanButton.disabled = true;
      status.className = "timeline-message";
      status.textContent = "正在清理本次剪辑和任务文件……";
      try {
        releaseMedia();
        const response = await api.discard_exported_job(receipt);
        if (!response.removed) throw new Error("任务文件可能仍在使用中，请稍后重试。");
        finish(response);
      } catch (error) {
        status.className = "timeline-message error";
        status.textContent = `清理未完成，剪辑记录仍保留。${error.message}`;
        cleanButton.textContent = "重试清理";
      } finally {
        keepButton.disabled = cleanButton.disabled = false;
      }
    }, options);
    dialog.showModal();
  });
}

async function saveDesktopExport(api, jobId, url, filename) {
  const saved = await api.save_final_video(url, filename);
  if (!saved?.saved) {
    setTimelineMessage("已取消保存；剪辑记录已保留。");
    return;
  }
  const message = `成片已保存到：${saved.path}`;
  setTimelineMessage(message, "success");
  if (!saved.receipt || typeof api.discard_exported_job !== "function") return;
  let mediaDetached = false;
  const result = await confirmExportCleanup(api, saved.receipt, saved.path, () => {
    if (currentJobId !== jobId || mediaDetached) return;
    timelineLoadRequestId += 1;
    cleanupTimelinePlayback();
    cleanupInstantUnitPlayback();
    setComparisonVisible(false);
    document.querySelectorAll("video[src], audio[src]").forEach(detachEditorMedia);
    mediaDetached = true;
  });
  if (!result) {
    if (mediaDetached && currentJobId === jobId) {
      const preview = activeTimelineMedia();
      preview.dataset.mode = "timeline-final";
      preview.controls = true;
      preview.src = url;
      if (!timelineState) $("retryTimeline").hidden = false;
      setTimelineMessage(`${message}。剪辑记录已保留。`, "success");
    }
    return;
  }
  for (const key of ["programmaticActiveJobId", "programmaticLastJobId"]) {
    if (localStorage.getItem(key) === jobId) localStorage.removeItem(key);
  }
  if (currentJobId === jobId) {
    clearTimeout(timer);
    deferredPollJob = null;
    currentJobId = null;
    timelineState = null;
    timelinePlaybackMap = [];
    $("downloadCompletedVideo").removeAttribute("href");
    $("downloadGeneratedScript").removeAttribute("href");
    $("timelineEditor").hidden = true;
    $("result").hidden = true;
    updateProgress("", 0, "");
    $("jobActivity").textContent = "";
  }
  const status = $("exportStatus");
  status.textContent = `${message}。${result.incomplete ? "剪辑记录已移除，部分任务文件仍待清理。" : "本次剪辑记录和任务文件已清理。"}`;
  status.className = `timeline-message ${result.incomplete ? "error" : "success"}`;
  if (!currentJobId) status.scrollIntoView({block:"nearest"});
}

async function downloadFinalTimeline() {
  if (finalExportInFlight || !currentJobId) return;
  finalExportInFlight = true;
  const jobId = currentJobId;
  const start = $("start");
  const startDisabled = start.disabled;
  start.disabled = true;
  $("timelineEditor").inert = true;
  const button = $("downloadFinal");
  button.disabled = true;
  const originalText = button.innerHTML;
  button.textContent = "正在生成最终成片……";
  try {
    await requireCurrentBackend();
    await flushTimelineSave();
    setTimelineMessage(`正在按当前时间线版本 ${timelineServerRevision} 自动渲染并准备下载……`);
    const response = await fetch(apiPath(`/api/jobs/${jobId}/timeline/render`), {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({expected_revision:timelineServerRevision})
    });
    const data = await readApiPayload(response, "最终成片生成失败");
    cleanupTimelinePlayback();
    const player = activeTimelineMedia();
    player.dataset.mode = "timeline-final";
    player.src = data.url;
    $("timelinePreviewLabel").textContent = `最终成片 · 时间线版本 ${data.revision}`;
    const api = nativeDesktopApi();
    if (typeof api?.save_final_video === "function") {
      button.textContent = "请选择保存位置……";
      await saveDesktopExport(api, jobId, data.url, data.filename || `最终成片-r${data.revision}.mp4`);
    } else {
      const download = document.createElement("a");
      download.href = data.url;
      download.download = data.filename || `最终成片-r${data.revision}.mp4`;
      download.hidden = true;
      document.body.append(download);
      download.click();
      download.remove();
      setTimelineMessage(`最终成片版本 ${data.revision} 已生成并开始下载。`, "success");
    }
  } catch (error) {
    setTimelineMessage(error.message, "error");
  } finally {
    finalExportInFlight = false;
    start.disabled = startDisabled;
    $("timelineEditor").inert = false;
    button.disabled = false;
    button.innerHTML = originalText;
  }
}

function moveTimelineSelection(direction) {
  if (!timelineState?.segments.length) return;
  const index = selectedIndex();
  const next = Math.max(0, Math.min(timelineState.segments.length - 1, index + direction));
  selectTimelineUnit(timelineState.segments[next].id);
}

function timelineKeyboard(event) {
  if (finalExportInFlight || $("timelineEditor").hidden || !timelineState) return;
  const target = event.target;
  if (target === $("timelinePlayhead")) {
    const step = event.shiftKey ? 5000 : 1000;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      cleanupTimelinePlayback();
      if (event.key === "Home") setTimelinePlayhead(0, {follow:true});
      else if (event.key === "End") setTimelinePlayhead(timelineDurationMs(), {follow:true});
      else setTimelinePlayhead(timelinePlayheadMs + (event.key === "ArrowRight" ? step : -step), {follow:true});
      seekTimelineMedia(timelinePlayheadMs);
      return;
    }
  }
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.isContentEditable) return;
  if (target instanceof HTMLButtonElement && !target.classList.contains("edge-button")) return;
  const control = event.ctrlKey || event.metaKey;
  if (control && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) redoTimeline(); else undoTimeline();
    return;
  }
  if (control && event.key.toLowerCase() === "x") {
    event.preventDefault();
    redoTimeline();
    return;
  }
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    moveTimelineSelection(-1);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    moveTimelineSelection(1);
  } else if (event.key === "[") {
    event.preventDefault();
    timelineSelectedEdge = "start";
    renderTimeline();
  } else if (event.key === "]") {
    event.preventDefault();
    timelineSelectedEdge = "end";
    renderTimeline();
  } else if ((event.key === "+" || event.key === "=") && !event.repeat) {
    event.preventDefault();
    applyLocalTimelineEdit(timelineSelectedEdge, "extend", timelineStep() * (event.altKey ? 10 : 1));
  } else if (event.key === "-" && !event.repeat) {
    event.preventDefault();
    applyLocalTimelineEdit(timelineSelectedEdge, "trim", timelineStep() * (event.altKey ? 10 : 1));
  } else if (event.code === "Space") {
    event.preventDefault();
    toggleTimelinePlayback();
  } else if (event.key === "Enter") {
    event.preventDefault();
    toggleInstantUnitPlayback();
  } else if ((event.key === "Delete" || event.key === "Del") && !event.repeat) {
    event.preventDefault();
    deleteTimelineUnit();
  } else if (event.key === "Escape") {
    sourceTimelinePlayer?.pause();
    pauseTimelineMedia();
    $("instantUnitPreview").pause();
  } else if (event.key === "Home") {
    event.preventDefault();
    selectTimelineUnit(timelineState.segments[0].id);
  } else if (event.key === "End") {
    event.preventDefault();
    selectTimelineUnit(timelineState.segments.at(-1).id);
  }
}

$("timelineCanvas").addEventListener("click", (event) => {
  if (event.target.closest(".timeline-unit, .edge-button, .timeline-playhead")) return;
  const time = setTimelineFromClientX(event.clientX);
  if (time == null) return;
  cleanupTimelinePlayback();
  seekTimelineMedia(time);
});

$("timelinePlayhead").addEventListener("pointerdown", (event) => {
  if (!event.target.closest(".timeline-playhead-handle")) return;
  event.preventDefault();
  event.stopPropagation();
  cleanupTimelinePlayback();
  timelineScrubbing = true;
  timelinePointerX = event.clientX;
  $("timelinePlayhead").classList.add("dragging");
  $("timelineScroll").classList.add("scrubbing");
  $("timelinePlayhead").focus({preventScroll:true});
  event.target.setPointerCapture?.(event.pointerId);
  setTimelineFromClientX(event.clientX);
  runTimelineEdgeScroll();
});

window.addEventListener("pointermove", (event) => {
  if (!timelineScrubbing) return;
  event.preventDefault();
  timelinePointerX = event.clientX;
  setTimelineFromClientX(event.clientX);
  scrollTimelineAtPointerEdge();
  runTimelineEdgeScroll();
}, {passive:false});

function finishTimelineScrub() {
  if (!timelineScrubbing) return;
  timelineScrubbing = false;
  timelinePointerX = null;
  $("timelinePlayhead").classList.remove("dragging");
  $("timelineScroll").classList.remove("scrubbing");
  stopTimelineEdgeScroll();
  seekTimelineMedia(timelinePlayheadMs);
}

window.addEventListener("pointerup", finishTimelineScrub);
window.addEventListener("pointercancel", finishTimelineScrub);

$("pickVideoButton").addEventListener("click", pickMediaFile);
$("pickScriptButton").addEventListener("click", pickScriptFile);
$("videoFile").addEventListener("change", onVideoSelected);
$("scriptFile").addEventListener("change", onScriptSelected);
$("scriptText").addEventListener("input", refreshScriptMode);
$("start").addEventListener("click", startJob);
$("cancelJob").addEventListener("click", cancelCurrentJob);
$("retryJob").addEventListener("click", retryCurrentJob);
$("retryTimeline").addEventListener("click", () => loadTimeline(currentJobId));
$("timelineAdjustPopover").addEventListener("pointerenter", () => {
  clearTimeout(timelineAdjustCloseTimer);
  timelineAdjustCloseTimer = null;
});
$("timelineAdjustPopover").addEventListener("pointerleave", scheduleTimelineAdjustPopoverClose);
document.querySelectorAll("#timelineAdjustPopover [data-adjust-ms]").forEach((button) => {
  button.addEventListener("click", () => commitTimelineAdjustAmount(button.dataset.adjustMs));
});
$("timelineCustomAdjust").addEventListener("submit", (event) => {
  event.preventDefault();
  commitTimelineAdjustAmount($("timelineCustomMs").value);
});
document.addEventListener("pointerdown", (event) => {
  if ($("timelineAdjustPopover").hidden) return;
  if (event.target.closest("#timelineAdjustPopover, .edge-button")) return;
  closeTimelineAdjustPopover();
});
window.addEventListener("resize", closeTimelineAdjustPopover);
$("timelineScroll").addEventListener("scroll", closeTimelineAdjustPopover, {passive:true});
$("timelineUndo").addEventListener("click", undoTimeline);
$("timelineRedo").addEventListener("click", redoTimeline);
$("timelinePlayToggle").addEventListener("click", toggleTimelinePlayback);
$("timelineMute").addEventListener("click", () => {
  const player = getSourceTimelinePlayer();
  player.muted = !player.muted;
  timelineMediaElements().forEach(media => { media.muted = player.muted; });
  $("timelineMute").textContent = player.muted ? "🔇 静音" : "🔊 声音";
  $("timelineMute").setAttribute("aria-label", player.muted ? "取消静音" : "静音预览");
});
$("timelineFullscreen").addEventListener("click", () => {
  const shell = activeTimelineMedia().closest(".preview-shell");
  const action = document.fullscreenElement ? document.exitFullscreen() : shell.requestFullscreen();
  action?.catch(error => setTimelineMessage(error.message, "error"));
});
timelineMediaElements().forEach(media => media.addEventListener("click", () => {
  if (media.dataset.mode === "timeline-source") toggleTimelinePlayback();
}));
$("toggleComparison").addEventListener("click", toggleComparison);
timelineMediaElements().forEach((media) => {
  media.addEventListener("play", () => {
    if (media !== activeTimelineMedia()) {
      media.pause();
      return;
    }
    $("player").pause();
    if (!$("instantUnitPreview").paused) $("instantUnitPreview").pause();
    if (timelinePlayback?.media === media) startTimelineAnimation();
    updateTimelinePlayButton();
  });
  media.addEventListener("pause", () => {
    if (media === activeTimelineMedia()) {
      stopTimelineAnimation();
      updateTimelinePlayButton();
    }
  });
});
$("instantUnitPreview").addEventListener("pause", () => {
  instantUnitPlaybackRequested = false;
  if (activeTimelineMedia().paused) stopTimelineAnimation();
});
$("player").addEventListener("play", () => {
  pauseTimelineMedia();
  $("instantUnitPreview").pause();
});
$("downloadFinal").addEventListener("click", downloadFinalTimeline);
$("downloadCompletedVideo").addEventListener("click", async (event) => {
  const api = nativeDesktopApi();
  if (typeof api?.save_final_video !== "function") return;
  event.preventDefault();
  if (finalExportInFlight || !currentJobId) return;
  finalExportInFlight = true;
  const start = $("start");
  const startDisabled = start.disabled;
  start.disabled = true;
  $("timelineEditor").inert = true;
  try {
    await saveDesktopExport(api, currentJobId, event.currentTarget.getAttribute("href"), "最终成片.mp4");
  } catch (error) {
    setTimelineMessage(error.message, "error");
  } finally {
    finalExportInFlight = false;
    start.disabled = startDisabled;
    $("timelineEditor").inert = false;
  }
});
$('manuscriptDocument').addEventListener('mouseup', () => {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return;
  const documentNode = $('manuscriptDocument');
  if (!documentNode.contains(selection.anchorNode) || !documentNode.contains(selection.focusNode)) return;
  const range = selection.getRangeAt(0);
  // The article contains sibling spans, each holding one character or separator.
  // DOM Range endpoints are already ordered for both drag directions.
  function boundary(container, offset, start) {
    if (container === documentNode) return documentNode.childNodes[offset - (start ? 0 : 1)];
    const span = container.nodeType === Node.TEXT_NODE ? container.parentNode : container;
    const length = container.nodeType === Node.TEXT_NODE ? container.length : container.childNodes.length;
    if (start && offset === length) return span.nextSibling;
    if (!start && offset === 0) return span.previousSibling;
    return span;
  }
  const first = boundary(range.startContainer, range.startOffset, true);
  const last = boundary(range.endContainer, range.endOffset, false);
  const ids = [];
  if (first && last) {
    const stop = last.nextSibling;
    for (let node = first; node && node !== stop; node = node.nextSibling) {
      if (node.dataset.characterId) ids.push(node.dataset.characterId);
    }
  }
  selection.removeAllRanges();
  if (ids.length) toggleManuscriptRange(ids);
});
$('manuscriptFind').addEventListener('input', updateManuscriptFind);
$('manuscriptPreviewSelection').addEventListener('click', () => {
  const selected = selectedManuscriptCharacters();
  if (!selected.length) return setManuscriptMessage('请先选择要试听的原字。', 'error');
  const media = $('manuscriptSourcePreview');
  const start = Math.max(0, Math.min(...selected.map((item) => item.start_ms)) - 500) / 1000;
  const end = (Math.max(...selected.map((item) => item.end_ms)) + 500) / 1000;
  media.currentTime = start;
  media.play().then(() => {
    const stop = () => { if (media.currentTime >= end) { media.pause(); media.removeEventListener('timeupdate', stop); } };
    media.addEventListener('timeupdate', stop);
  }).catch(() => setManuscriptMessage('原片尚未加载完成，请稍后再试听。', 'error'));
});
$('approveManuscript').addEventListener('click', approveManuscriptReview);
document.addEventListener("keydown", manuscriptKeyboard);
document.addEventListener("cut", manuscriptCutRedo);
document.addEventListener("keydown", timelineKeyboard);

function onEditorVisibilityChanged() {
  if (editorWorkspaceVisible && !document.hidden) {
    const job = deferredPollJob;
    deferredPollJob = null;
    if (job && job === currentJobId) void poll(job);
    return;
  }
  pauseEditorPreviews();
}

function pauseEditorPreviews() {
  cleanupTimelinePlayback();
  cleanupInstantUnitPlayback();
  document.querySelectorAll("video, audio").forEach((media) => {
    if (!media.paused) media.pause();
  });
}

function setEditorWorkspaceVisible(visible) {
  editorWorkspaceVisible = visible;
  onEditorVisibilityChanged();
}

window.pywebview?.onWorkspaceVisibilityChanged?.(setEditorWorkspaceVisible);
window.addEventListener("message", (event) => {
  if (event.source === window.parent && event.origin === location.origin && event.data?.type === "selfmedia:visibility") {
    setEditorWorkspaceVisible(event.data.visible === true);
  }
});
document.addEventListener("visibilitychange", onEditorVisibilityChanged);

setTimelineStep(localStorage.getItem("programmaticTimelineStepMs") || 20);
initializeCutPadding();
refreshScriptMode();
loadHealth();
resumeRequestedJob();
