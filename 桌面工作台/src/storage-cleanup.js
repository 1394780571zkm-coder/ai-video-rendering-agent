(() => {
  const byId = (id) => document.getElementById(id);
  const dialog = byId("storageCleanupDialog");
  const list = byId("storageHistoryList");
  const cacheButton = byId("clearStorageCacheBtn");
  const deleteButton = byId("deleteStorageJobsBtn");
  const refreshButton = byId("refreshStorageBtn");
  const status = byId("storageCleanupStatus");
  const states = {
    completed: "已完成", failed: "失败", cancelled: "已取消", awaiting_manuscript_review: "等待审稿",
    interrupted: "已中断", running: "进行中", queued: "排队中", cancelling: "正在取消",
  };
  const active = new Set(["running", "queued", "cancelling"]);
  let busy = false;
  let cacheBytes = 0;

  function formatSize(bytes) {
    if (!bytes) return "0 B";
    const units = ["B", "KiB", "MiB", "GiB", "TiB"];
    const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / 1024 ** index).toLocaleString("zh-CN", { maximumFractionDigits: 2 })} ${units[index]}`;
  }

  function selectedJobs() {
    return [...list.querySelectorAll("input:checked")].map((input) => input.value);
  }

  function updateButtons() {
    cacheButton.disabled = busy || !cacheBytes;
    refreshButton.disabled = busy;
    const count = selectedJobs().length;
    deleteButton.disabled = busy || !count;
    deleteButton.textContent = count ? `删除所选 ${count} 项` : "删除所选任务";
  }

  function render(storage) {
    cacheBytes = storage.cacheBytes;
    byId("storageCacheSize").textContent = formatSize(cacheBytes);
    byId("storageHistorySize").textContent = `${storage.jobs.length} 项 · ${formatSize(storage.jobs.reduce((total, job) => total + job.bytes, 0))}`;
    list.replaceChildren();
    for (const job of storage.jobs) {
      const row = document.createElement("label");
      row.className = "storage-history-row";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = job.id;
      checkbox.disabled = active.has(job.status);
      checkbox.addEventListener("change", updateButtons);
      const description = document.createElement("span");
      const title = document.createElement("strong");
      const source = job.sourceName?.split(/[\\/]/).pop();
      title.textContent = source && !source.startsWith("原始素材.") ? source : job.id;
      const detail = document.createElement("small");
      detail.textContent = `${states[job.status] || "未记录状态"} · ${new Date(job.updatedAt).toLocaleString("zh-CN")} · ${job.hasOutput ? "有成片" : "无成片"}${job.sourceBytes ? ` · 原片 ${formatSize(job.sourceBytes)}` : ""}`;
      description.append(title, detail);
      const size = document.createElement("span");
      size.textContent = formatSize(job.bytes);
      row.append(checkbox, description, size);
      list.append(row);
    }
    if (!storage.jobs.length) list.textContent = "还没有剪辑历史。";
  }

  async function run(selection) {
    if (busy) return;
    busy = true;
    updateButtons();
    status.textContent = selection ? "正在处理…" : "正在统计本机文件…";
    try {
      const result = selection ? await window.desktopApi.manageSelfMediaStorage(selection) : null;
      if (selection && !result) {
        status.textContent = "";
        return;
      }
      render(await window.desktopApi.manageSelfMediaStorage());
      status.textContent = result
        ? `已清理 ${formatSize(result.removedBytes)}（文件大小合计）${result.failures.length ? `，${result.failures.length} 项未能清理，请关闭相关预览后重试` : ""}。`
        : "";
    } catch (error) {
      status.textContent = error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
    } finally {
      busy = false;
      updateButtons();
    }
  }

  byId("storageCleanupBtn").addEventListener("click", () => {
    dialog.showModal();
    void run();
  });
  byId("closeStorageCleanupBtn").addEventListener("click", () => dialog.close());
  refreshButton.addEventListener("click", () => void run());
  cacheButton.addEventListener("click", () => void run({ cache: true, jobs: [] }));
  deleteButton.addEventListener("click", () => void run({ cache: false, jobs: selectedJobs() }));
})();
