const pages = {
  editor: document.querySelector("#editorFrame"),
  teleprompter: document.querySelector("#teleprompterFrame"),
};

const windowControls = {
  minimize: document.querySelector("#windowMinimize"),
  maximize: document.querySelector("#windowMaximize"),
  close: document.querySelector("#windowClose"),
  drag: document.querySelector("#windowDragRegion"),
};

function desktopWindowApi() {
  return window.pywebview?.api;
}

function setWindowControlsEnabled(enabled) {
  [windowControls.minimize, windowControls.maximize, windowControls.close].forEach((button) => {
    button.disabled = !enabled;
  });
}

function setMaximizedState(maximized) {
  const active = Boolean(maximized);
  windowControls.maximize.classList.toggle("restoring", active);
  windowControls.maximize.setAttribute("aria-label", active ? "还原" : "最大化");
  windowControls.maximize.title = active ? "还原" : "最大化";
}

async function initializeWindowControls() {
  const api = desktopWindowApi();
  const available = ["minimize_window", "toggle_maximize_window", "close_window"]
    .every((name) => typeof api?.[name] === "function");
  setWindowControlsEnabled(available);
  if (!available) return;
  try {
    const state = await api.get_window_state();
    setMaximizedState(state?.maximized);
  } catch (_) {
    setMaximizedState(false);
  }
}

windowControls.minimize.addEventListener("click", async () => {
  await desktopWindowApi()?.minimize_window?.();
});

windowControls.maximize.addEventListener("click", async () => {
  const state = await desktopWindowApi()?.toggle_maximize_window?.();
  setMaximizedState(state?.maximized);
});

windowControls.close.addEventListener("click", async () => {
  await desktopWindowApi()?.close_window?.();
});

windowControls.drag.addEventListener("dblclick", async () => {
  const state = await desktopWindowApi()?.toggle_maximize_window?.();
  setMaximizedState(state?.maximized);
});

window.addEventListener("selfmedia:window-state", (event) => {
  setMaximizedState(event.detail?.maximized);
});

async function deactivateTeleprompter() {
  await Promise.allSettled([
    fetch("/teleprompter/api/teleprompter/follow/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    fetch("/teleprompter/api/teleprompter/overlay/close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
  ]);
  pages.teleprompter.contentWindow?.postMessage(
    { type: "selfmedia:teleprompter-deactivated" },
    window.location.origin,
  );
  refreshStatus();
}

let currentPage = null;

function selectPage(name) {
  if (name === currentPage) return;
  const previous = currentPage;
  currentPage = name;
  const selected = pages[name] || pages.editor;
  Object.values(pages).forEach((frame) => {
    frame.classList.toggle("hidden", frame !== selected);
    if (frame === selected && frame.dataset.src && !frame.hasAttribute("src")) {
      frame.src = frame.dataset.src;
    } else if (frame.hasAttribute("src")) {
      frame.contentWindow?.postMessage({ type: "selfmedia:visibility", visible: frame === selected }, location.origin);
    }
  });
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.page === name);
  });
  if (previous === "teleprompter") void deactivateTeleprompter();
}

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => selectPage(button.dataset.page));
});

let statusInFlight = false;
async function refreshStatus() {
  if (document.hidden || statusInFlight) return;
  statusInFlight = true;
  const dot = document.querySelector("#healthDot");
  const health = document.querySelector("#healthText");
  const activity = document.querySelector("#activityText");
  try {
    const response = await fetch("/api/desktop/status", { cache: "no-store" });
    const status = await response.json();
    dot.classList.toggle("ready", Boolean(status.ok && status.ffmpeg_ready));
    health.textContent = status.ok && status.ffmpeg_ready ? "本地组件已就绪" : "本地组件需要检查";
    if (status.editor_busy) activity.textContent = "视频正在本机剪辑，请保持应用开启";
    else if (status.voice_running) activity.textContent = "麦克风语音跟随正在本机运行";
    else activity.textContent = "FunASR 仅在这台电脑上运行";
  } catch (_) {
    dot.classList.remove("ready");
    health.textContent = "本地服务连接中";
    activity.textContent = "正在重新连接应用内部服务";
  } finally {
    statusInFlight = false;
  }
}

async function refreshOutputFolder() {
  const api = window.pywebview?.api;
  if (typeof api?.get_output_folder !== "function") return;
  try {
    const setting = await api.get_output_folder();
    const label = document.querySelector("#outputFolder");
    const usable = Boolean(setting?.available);
    label.textContent = usable ? setting.path : setting?.configured ? "原位置不可用，请重新设置" : "未设置，下载时询问";
    label.title = setting?.path || "";
    document.querySelector("#openOutputFolder").hidden = !usable;
  } catch (_) {
    document.querySelector("#outputFolder").textContent = "读取设置失败";
  }
}

document.querySelector("#setOutputFolder").addEventListener("click", async () => {
  const api = window.pywebview?.api;
  if (typeof api?.choose_output_folder !== "function") return;
  try {
    await api.choose_output_folder();
    await refreshOutputFolder();
  } catch (_) {
    document.querySelector("#outputFolder").textContent = "设置失败，请重试";
  }
});

document.querySelector("#openOutputFolder").addEventListener("click", async () => {
  try {
    await window.pywebview?.api?.open_output_folder?.();
  } catch (_) {
    // The configured folder may have been removed or disconnected.
  }
});

selectPage("editor");
refreshOutputFolder();
setWindowControlsEnabled(false);
if (window.pywebview?.api) initializeWindowControls();
window.addEventListener("pywebviewready", () => {
  refreshOutputFolder();
  initializeWindowControls();
});
let statusTimer = null;
function scheduleStatusRefresh() {
  clearInterval(statusTimer);
  if (!document.hidden) {
    void refreshStatus();
    statusTimer = window.setInterval(refreshStatus, 5000);
  }
}
document.addEventListener("visibilitychange", scheduleStatusRefresh);
scheduleStatusRefresh();
