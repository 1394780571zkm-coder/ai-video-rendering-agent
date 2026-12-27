export function styleTaskKey(mode, style) {
  const styleId = String(style?.id || style?.referenceFolderPath || style?.folderPath || style?.name || "").trim();
  return styleId ? `${mode || "unknown"}:${styleId}` : "";
}

export function cloneStyleTaskWorkspace(workspace = {}) {
  const sourceFiles = workspace.files || {};
  const cloneFiles = (kind) => (sourceFiles[kind] || []).map((file) => structuredClone(file));
  return {
    title: workspace.title || "",
    files: {
      person: cloneFiles("person"),
      script: cloneFiles("script"),
      background: cloneFiles("background"),
      canvas: structuredClone(sourceFiles.canvas || { notes: [], titlePosition: { x: 48, y: 48 } })
    },
    transcriptText: workspace.transcriptText || "",
    transcriptDocuments: (workspace.transcriptDocuments || []).map((document) => ({ ...document }))
  };
}

export function createStyleTaskRecord({ mode, style, branchSelection, workspace = {} } = {}) {
  const initialWorkspace = cloneStyleTaskWorkspace(workspace);
  return {
    key: styleTaskKey(mode, style),
    mode,
    style,
    branchSelection: { ...(branchSelection || {}) },
    title: initialWorkspace.title,
    files: initialWorkspace.files,
    transcriptText: initialWorkspace.transcriptText,
    transcriptDocuments: initialWorkspace.transcriptDocuments,
    currentRun: null,
    currentPlan: null,
    packagePreview: null,
    imageResult: null,
    progress: null,
    planRevision: 0,
    workspaceRevision: 0,
    draftGenerationInProgress: false,
    oneClickGenerationInProgress: false,
    revisionGenerationInProgress: false,
    generationProgress: null,
    hasGeneratedImage: false,
    diversity: {
      usedSkillFolderPaths: [],
      plannedStyleKeys: [],
      imageStyleKeys: [],
      imageGenerationCount: 0
    },
    phase: "idle",
    status: "idle",
    error: "",
    runOutputText: "",
    revisionInstruction: ""
  };
}

export function styleTaskIsRunning(task) {
  return Boolean(task?.draftGenerationInProgress
    || task?.oneClickGenerationInProgress
    || task?.revisionGenerationInProgress
    || task?.status === "running");
}

export function styleTaskBadge(task) {
  if (!task) return null;
  if (styleTaskIsRunning(task)) {
    if (task.revisionGenerationInProgress || task.phase === "revision") {
      return { label: "修改中", tone: "running" };
    }
    if (task.oneClickGenerationInProgress || task.phase === "image") {
      return { label: "生图中", tone: "running" };
    }
    return { label: "提示词中", tone: "running" };
  }
  if (task.status === "failed") return { label: "失败", tone: "failed" };
  if (task.hasGeneratedImage || task.imageResult) return { label: "已完成", tone: "completed" };
  if (task.currentPlan) return { label: "提示词已好", tone: "ready" };
  return null;
}

export function styleTaskCanGenerateImage(task, {
  selectedStyleMatches = true,
  hasRequiredUserPerson = true
} = {}) {
  return Boolean(task?.currentRun
    && task?.currentPlan
    && selectedStyleMatches
    && hasRequiredUserPerson
    && !styleTaskIsRunning(task));
}
