from __future__ import annotations

import ctypes
import hashlib
import json
import os
import re
import shutil
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any

import uvicorn
import webview

from app import (
    APP_BUILD_VERSION,
    APP_ROOT,
    DATA_ROOT,
    PORT,
    app,
    editor_backend,
)


HOST = "127.0.0.1"
APP_URL = f"http://{HOST}:{PORT}/"
INSTANCE_ID = hashlib.sha256(
    str(APP_ROOT.resolve()).casefold().encode("utf-8")
).hexdigest()[:12].upper()
WINDOW_TITLE = f"自媒体口播神器 · {INSTANCE_ID}"
MUTEX_NAME = f"Local\\SelfMediaOralArtifact-{INSTANCE_ID}"
ERROR_ALREADY_EXISTS = 183
SW_RESTORE = 9
SETTINGS_PATH = DATA_ROOT / "desktop-settings.json"
SETTINGS_LOCK = threading.Lock()


def _read_desktop_settings() -> dict[str, Any]:
    with SETTINGS_LOCK:
        try:
            payload = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError, TypeError):
            return {}
    return payload if isinstance(payload, dict) else {}


def _write_desktop_settings(payload: dict[str, Any]) -> None:
    SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary = SETTINGS_PATH.with_name(f".{SETTINGS_PATH.name}.{uuid.uuid4().hex}.tmp")
    with SETTINGS_LOCK:
        try:
            temporary.write_text(
                json.dumps(payload, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            temporary.replace(SETTINGS_PATH)
        finally:
            temporary.unlink(missing_ok=True)


class DesktopBridge:
    def __init__(self) -> None:
        self._window_maximized = False
        self._window_state_lock = threading.Lock()
        self._latest_export: tuple[str, str, Path, int] | None = None

    @staticmethod
    def _main_window() -> Any:
        if not webview.windows:
            raise RuntimeError("桌面窗口尚未就绪")
        return webview.windows[0]

    def set_window_maximized(self, maximized: bool) -> None:
        with self._window_state_lock:
            self._window_maximized = bool(maximized)

    def get_window_state(self) -> dict[str, bool]:
        with self._window_state_lock:
            maximized = self._window_maximized
        return {"desktop": True, "maximized": maximized}

    def minimize_window(self) -> dict[str, bool]:
        self._main_window().minimize()
        return self.get_window_state()

    def toggle_maximize_window(self) -> dict[str, bool]:
        window = self._main_window()
        with self._window_state_lock:
            should_restore = self._window_maximized
            self._window_maximized = not should_restore
            maximized = self._window_maximized
        if should_restore:
            window.restore()
        else:
            window.maximize()
        return {"desktop": True, "maximized": maximized}

    def close_window(self) -> bool:
        self._main_window().destroy()
        return True

    def _pick(self, file_types: tuple[str, ...]) -> str:
        if not webview.windows:
            return ""
        paths = webview.windows[0].create_file_dialog(
            webview.FileDialog.OPEN,
            allow_multiple=False,
            file_types=file_types,
        )
        return str(paths[0]) if paths else ""

    def pick_media_file(self) -> str:
        return self._pick(
            (
                "视频和音频 (*.mp4;*.mov;*.mkv;*.avi;*.webm;*.m4v;*.mp3;*.wav;*.m4a)",
                "所有文件 (*.*)",
            )
        )

    def pick_script_file(self) -> str:
        return self._pick(("口播原稿 (*.txt;*.md)", "所有文件 (*.*)"))

    @staticmethod
    def _download_url(path: str) -> str:
        parsed = urllib.parse.urlsplit(str(path or ""))
        if parsed.scheme or parsed.netloc or parsed.fragment or not re.fullmatch(
            r"/editor/api/jobs/[a-f0-9]{12}/(?:video|timeline/video/\d+)", parsed.path
        ):
            raise ValueError("只能保存本软件刚刚生成的最终成片")
        return urllib.parse.urlunsplit(("", "", parsed.path, parsed.query, ""))

    @staticmethod
    def _external_export_path(destination: Path) -> Path:
        canonical = destination.parent.resolve(strict=True) / destination.name
        if canonical.is_relative_to(editor_backend.WEB_RUNS):
            raise ValueError("请选择剪辑历史目录以外的位置保存成片。")
        return canonical

    @staticmethod
    def _filename(value: str) -> str:
        name = Path(str(value or "最终成片.mp4")).name.strip() or "最终成片.mp4"
        if Path(name).suffix.lower() != ".mp4":
            name = f"{name}.mp4"
        return name

    @staticmethod
    def _available_destination(folder: Path, filename: str) -> Path:
        candidate = folder / filename
        if not candidate.exists():
            return candidate
        for index in range(1, 10_000):
            numbered = folder / f"{candidate.stem} ({index}){candidate.suffix}"
            if not numbered.exists():
                return numbered
        raise RuntimeError("输出目录中同名成片过多，请清理后重试")

    def get_output_folder(self) -> dict[str, Any]:
        value = str(_read_desktop_settings().get("final_video_output_folder", "")).strip()
        folder = Path(value).expanduser() if value else None
        return {
            "path": str(folder) if folder else "",
            "configured": bool(folder),
            "available": bool(folder and folder.is_dir()),
        }

    def choose_output_folder(self) -> dict[str, Any]:
        if not webview.windows:
            raise RuntimeError("桌面窗口尚未就绪，不能选择输出位置")
        current = self.get_output_folder()
        downloads = Path.home() / "Downloads"
        initial = Path(current["path"]) if current["available"] else downloads
        paths = webview.windows[0].create_file_dialog(
            webview.FileDialog.FOLDER,
            directory=str(initial) if initial.is_dir() else "",
            allow_multiple=False,
        )
        if not paths:
            return {**current, "saved": False, "cancelled": True}
        folder = Path(paths[0]).expanduser().resolve()
        if not folder.is_dir():
            raise RuntimeError("选择的成片输出文件夹不存在")
        settings = _read_desktop_settings()
        settings["final_video_output_folder"] = str(folder)
        _write_desktop_settings(settings)
        return {
            "path": str(folder),
            "configured": True,
            "available": True,
            "saved": True,
            "cancelled": False,
        }

    def open_output_folder(self) -> bool:
        setting = self.get_output_folder()
        if not setting["available"]:
            return False
        os.startfile(setting["path"])
        return True

    def save_final_video(self, url: str, filename: str) -> dict[str, Any]:
        """Save to the permanent output folder, or ask once when none is configured."""
        relative_url = self._download_url(url)
        suggested_name = self._filename(filename)
        output = self.get_output_folder()
        automatic = bool(output["available"])
        if automatic:
            destination = self._available_destination(Path(output["path"]), suggested_name)
        else:
            if not webview.windows:
                raise RuntimeError("桌面窗口尚未就绪，不能选择保存位置")
            downloads = Path.home() / "Downloads"
            paths = webview.windows[0].create_file_dialog(
                webview.FileDialog.SAVE,
                directory=str(downloads) if downloads.is_dir() else "",
                save_filename=suggested_name,
                file_types=("MP4 视频 (*.mp4)", "所有文件 (*.*)"),
            )
            if not paths:
                return {"saved": False, "cancelled": True, "automatic": False}
            destination = Path(paths[0]).expanduser()
            if destination.suffix.lower() != ".mp4":
                destination = destination.with_suffix(".mp4")
        destination = self._external_export_path(destination)
        temporary = destination.with_name(f".{destination.name}.{uuid.uuid4().hex}.partial")
        try:
            request = urllib.request.Request(
                f"{APP_URL.rstrip('/')}{relative_url}",
                headers={"Accept": "video/mp4"},
            )
            with urllib.request.urlopen(request, timeout=30.0) as response, temporary.open("wb") as output:
                shutil.copyfileobj(response, output, length=1024 * 1024)
                length = response.headers.get("Content-Length")
            size = temporary.stat().st_size
            if not size or (length is not None and int(length) != size):
                raise ValueError("成片保存不完整，请重新下载。")
            temporary.replace(destination)
        except Exception:
            temporary.unlink(missing_ok=True)
            raise
        receipt = uuid.uuid4().hex
        job_id = urllib.parse.urlsplit(relative_url).path.split("/")[4]
        self._latest_export = (receipt, job_id, destination, size)
        return {
            "saved": True,
            "cancelled": False,
            "automatic": automatic,
            "path": str(destination),
            "receipt": receipt,
        }

    def discard_exported_job(self, receipt: str) -> dict[str, bool]:
        exported = self._latest_export
        if not exported or receipt != exported[0]:
            raise ValueError("找不到本次导出的保存记录。")
        _, job_id, destination, size = exported
        destination = self._external_export_path(destination)
        if destination.is_symlink() or not destination.is_file() or destination.stat().st_size != size:
            raise ValueError("导出的成片已移动或改变，已保留剪辑任务。")
        token = os.environ.setdefault("SELF_MEDIA_STORAGE_TOKEN", uuid.uuid4().hex)
        request = urllib.request.Request(
            f"{APP_URL.rstrip('/')}/api/desktop/storage",
            headers={"Content-Type": "application/json", "X-Storage-Token": token},
            data=json.dumps({"cache": False, "jobs": [job_id]}).encode("utf-8"),
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=120.0) as response:
                result = json.load(response)
        except urllib.error.HTTPError as error:
            raise RuntimeError(json.load(error).get("detail", "清理本次剪辑任务失败。")) from error
        removed = job_id in result["removedJobs"]
        if removed and self._latest_export == exported:
            self._latest_export = None
        return {"removed": removed, "incomplete": bool(result["failures"])}

    def runtime_info(self) -> dict[str, Any]:
        return {
            "app_root": str(APP_ROOT),
            "data_root": str(DATA_ROOT),
            "python": sys.executable,
            "desktop": True,
        }


def _request_json(path: str, *, method: str = "GET", timeout: float = 2.0) -> dict[str, Any]:
    request = urllib.request.Request(
        f"http://{HOST}:{PORT}{path}",
        method=method,
        headers={"Content-Type": "application/json"},
        data=b"{}" if method != "GET" else None,
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def _wait_until_ready(timeout_seconds: float = 35.0) -> None:
    deadline = time.monotonic() + timeout_seconds
    last_error = ""
    while time.monotonic() < deadline:
        try:
            payload = _request_json("/api/desktop/status", timeout=1.0)
            if payload.get("ok"):
                live_build = str(payload.get("app_build_version") or "")
                try:
                    live_pid = int(payload.get("process_id") or 0)
                except (TypeError, ValueError):
                    live_pid = 0
                if live_build == APP_BUILD_VERSION and live_pid == os.getpid():
                    return
                raise RuntimeError(
                    f"检测到 {PORT} 端口仍被其它后台占用。为了避免新版界面连接旧逻辑，"
                    "本次启动已停止；请先完全退出旧后台后再打开软件。"
                )
            last_error = "本地模型文件不完整"
        except (OSError, urllib.error.URLError, json.JSONDecodeError) as exc:
            last_error = str(exc)
        time.sleep(0.15)
    raise RuntimeError(
        f"本地服务没有就绪（端口 {PORT}）：{last_error or '未知原因'}。"
        "请完全退出同名旧窗口后重试；若仍失败，请保留启动命令窗口中的错误信息。"
    )


def _find_existing_window() -> int:
    user32 = ctypes.windll.user32
    found = ctypes.c_void_p(0)

    @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    def callback(hwnd: int, _: int) -> bool:
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buffer = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buffer, length + 1)
        if buffer.value == WINDOW_TITLE:
            found.value = hwnd
            return False
        return True

    user32.EnumWindows(callback, 0)
    return int(found.value or 0)


def _activate_existing_window() -> None:
    hwnd = _find_existing_window()
    if not hwnd:
        return
    user32 = ctypes.windll.user32
    user32.ShowWindow(hwnd, SW_RESTORE)
    user32.SetForegroundWindow(hwnd)


def _single_instance_mutex() -> tuple[int, bool]:
    kernel32 = ctypes.windll.kernel32
    kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_bool, ctypes.c_wchar_p]
    kernel32.CreateMutexW.restype = ctypes.c_void_p
    handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
    already_running = kernel32.GetLastError() == ERROR_ALREADY_EXISTS
    return int(handle or 0), already_running


def _close_mutex(handle: int) -> None:
    if not handle:
        return
    kernel32 = ctypes.windll.kernel32
    kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
    kernel32.CloseHandle.restype = ctypes.c_bool
    kernel32.CloseHandle(ctypes.c_void_p(handle))


def _message(text: str, *, warning: bool = False) -> None:
    flags = 0x30 if warning else 0x40
    ctypes.windll.user32.MessageBoxW(None, text, WINDOW_TITLE, flags)


def main() -> int:
    mutex_handle, already_running = _single_instance_mutex()
    if already_running:
        _activate_existing_window()
        _close_mutex(mutex_handle)
        return 0

    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host=HOST,
            port=PORT,
            log_level="info",
            access_log=False,
        )
    )
    server_thread = threading.Thread(
        target=server.run,
        name="self-media-local-api",
        daemon=False,
    )
    server_thread.start()
    try:
        _wait_until_ready()
    except Exception as exc:
        server.should_exit = True
        server_thread.join(timeout=8.0)
        _message(str(exc), warning=True)
        return 1

    bridge = DesktopBridge()
    window = webview.create_window(
        WINDOW_TITLE,
        APP_URL,
        js_api=bridge,
        width=1480,
        height=940,
        min_size=(1060, 700),
        resizable=True,
        frameless=True,
        easy_drag=False,
        shadow=True,
        background_color="#0a0a0a",
        text_select=True,
    )

    def update_window_state(maximized: bool) -> None:
        bridge.set_window_maximized(maximized)
        try:
            window.run_js(
                "window.dispatchEvent(new CustomEvent('selfmedia:window-state', "
                f"{{detail:{{maximized:{str(maximized).lower()}}}}}));"
            )
        except Exception:
            pass

    window.events.maximized += lambda: update_window_state(True)
    window.events.restored += lambda: update_window_state(False)

    closing = False

    def before_close() -> bool | None:
        nonlocal closing
        try:
            status = _request_json("/api/desktop/status", timeout=1.5)
        except Exception:
            status = {}
        if status.get("editor_busy"):
            try:
                _request_json(
                    "/editor/api/jobs/cancel-active",
                    method="POST",
                    timeout=3.0,
                )
                deadline = time.monotonic() + 6.0
                while time.monotonic() < deadline:
                    current = _request_json("/api/desktop/status", timeout=1.0)
                    if not current.get("editor_busy"):
                        break
                    time.sleep(0.15)
                else:
                    _message("正在停止剪辑，请稍后再关闭一次。", warning=True)
                    return False
            except Exception:
                _message("暂时无法停止剪辑，请先在剪辑页点击“停止剪辑”。", warning=True)
                return False
        closing = True
        try:
            _request_json(
                "/teleprompter/api/teleprompter/follow/stop",
                method="POST",
                timeout=3.0,
            )
            _request_json(
                "/teleprompter/api/teleprompter/overlay/close",
                method="POST",
                timeout=3.0,
            )
        except Exception:
            pass
        return None

    window.events.closing += before_close

    try:
        webview.start(
            gui="edgechromium",
            debug=False,
            private_mode=False,
            storage_path=str(DATA_ROOT / "webview"),
        )
    finally:
        if not closing:
            try:
                before_close()
            except Exception:
                pass
        server.should_exit = True
        server_thread.join(timeout=15.0)
        _close_mutex(mutex_handle)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
