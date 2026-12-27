from __future__ import annotations

import importlib
import sys
import threading
from pathlib import Path
from types import ModuleType
from typing import Any, Callable

from pydantic import BaseModel, Field, model_validator

from .config import ROOT_DIR


PROGRESS_CONTRACT_VERSION = 1


class TeleprompterFollowError(RuntimeError):
    pass


class FollowStartRequest(BaseModel):
    project_id: str | None = None
    script_text: str | None = None
    device_id: int | str | None = None
    device_index: int | None = None
    device_name: str | None = None
    use_gpu: bool = True
    match_characters: int = Field(default=4, ge=1, le=10)
    start_index: int = Field(default=0, ge=0)
    line_chars: int = Field(default=10, ge=6, le=30)
    font_size: float = Field(default=54.0, ge=28.0, le=96.0)
    line_height: float = Field(default=1.65, ge=1.2, le=2.4)
    overlay_scale: float = Field(default=1.0, ge=0.6, le=1.8)
    focus_position: float = Field(default=0.5, ge=0.2, le=0.8)


class FollowSeekRequest(BaseModel):
    index: int | None = Field(default=None, ge=0)
    direction: int | None = Field(default=None, ge=-1, le=1)

    @model_validator(mode="after")
    def require_target(self) -> "FollowSeekRequest":
        if self.index is None and self.direction not in {-1, 1}:
            raise ValueError("请提供目标行编号，或用 direction 指定上一行/下一行。")
        return self


class FollowPreloadRequest(BaseModel):
    use_gpu: bool = True


class OverlayRequest(BaseModel):
    project_id: str | None = None


_desktop_import_lock = threading.Lock()


def load_desktop_teleprompter() -> ModuleType:
    """Load the existing headless-capable audio/core classes without opening Tk."""

    with _desktop_import_lock:
        existing = sys.modules.get("teleprompter_app")
        if isinstance(existing, ModuleType):
            return existing
        directory = ROOT_DIR / "提词器"
        if not (directory / "teleprompter_app.py").is_file():
            raise TeleprompterFollowError("找不到现有本地语音跟随模块。")
        sys.path.insert(0, str(directory))
        try:
            return importlib.import_module("teleprompter_app")
        except Exception as exc:
            raise TeleprompterFollowError(
                f"本地语音跟随模块加载失败：{exc}"
            ) from exc
        finally:
            try:
                sys.path.remove(str(directory))
            except ValueError:
                pass


class TeleprompterFollowService:
    def __init__(
        self,
        desktop_loader: Callable[[], Any] = load_desktop_teleprompter,
    ) -> None:
        self._desktop_loader = desktop_loader
        self._lock = threading.RLock()
        self._follower: Any = None
        self._tracker: Any = None
        self._requested_running = False
        self._stop_generation = 0
        self._overlay_requested = False
        self._position_event_counter = 0
        self._state: dict[str, Any] = {
            "progress_contract_version": PROGRESS_CONTRACT_VERSION,
            "cues": [],
            "current_index": 0,
            "recognized_index": None,
            "matched_characters": 0,
            "progress_line_index": 0,
            "spoken_characters": 0,
            "remaining_characters": 0,
            "line_characters": 0,
            "progress_source_text": "",
            "progress_line_text": "",
            "progress_spoken_text": "",
            "progress_remaining_text": "",
            "progress_alignment": "waiting_for_speech",
            "progress_confirmed": False,
            "match_characters": 4,
            "match_event_id": 0,
            "position_event_id": 0,
            "status": "尚未开始语音跟随",
            "latest_text": "",
            "score": 0.0,
            "coverage": 0.0,
            "spectrum": [0.0] * 28,
            "level": 0.0,
            "error": None,
            "model_ready": False,
            "model_device": "",
            "model_preload_state": "idle",
            "model_preload_error": "",
            "device_index": None,
            "device_name": "",
        }

    @property
    def running(self) -> bool:
        with self._lock:
            return self._is_running_unlocked()

    def list_devices(self, *, refresh: bool = True) -> dict[str, Any]:
        desktop = self._desktop_loader()
        try:
            snapshot = getattr(desktop, "input_device_snapshot", None)
            if callable(snapshot):
                raw_devices, default_index = snapshot(refresh=refresh)
            else:
                raw_devices = desktop.list_input_devices()
                default_index = desktop.default_input_device_index()
        except Exception as exc:
            raise TeleprompterFollowError(f"无法读取麦克风列表：{exc}") from exc
        devices = [
            {
                "id": str(index),
                "index": int(index),
                "name": str(name),
            }
            for index, name in raw_devices
        ]
        return {
            "devices": devices,
            "default_index": default_index,
        }

    def preload(self, *, use_gpu: bool = True) -> dict[str, Any]:
        """Start background model initialization through the same follower as Start."""
        desktop = self._desktop_loader()
        with self._lock:
            follower = self._ensure_follower_unlocked(desktop)
            if self._requested_running or follower.model_ready or follower.preload_running:
                return self.status()
            self._state["status"] = "正在后台预热本地语音模型"
            follower.preload(use_gpu)
            return self.status()

    def start(
        self,
        *,
        script_text: str,
        device_id: int | str | None,
        device_index: int | None,
        device_name: str | None,
        use_gpu: bool,
        match_characters: int,
        start_index: int,
        line_chars: int = 10,
        font_size: float = 54.0,
        line_height: float = 1.65,
        overlay_scale: float = 1.0,
        focus_position: float = 0.5,
    ) -> dict[str, Any]:
        with self._lock:
            generation = self._stop_generation
        desktop = self._desktop_loader()
        cues = desktop.build_cues(script_text, max_chars=line_chars)
        if not cues:
            raise TeleprompterFollowError("提词稿为空，无法开始语音跟随。")
        devices_payload = self.list_devices(refresh=False)
        try:
            resolved_index, resolved_name = _resolve_device(
                devices_payload["devices"],
                default_index=devices_payload.get("default_index"),
                device_id=device_id,
                device_index=device_index,
                device_name=device_name,
            )
        except TeleprompterFollowError:
            devices_payload = self.list_devices(refresh=True)
            resolved_index, resolved_name = _resolve_device(
                devices_payload["devices"],
                default_index=devices_payload.get("default_index"),
                device_id=device_id,
                device_index=device_index,
                device_name=device_name,
            )
        span_calculator = getattr(desktop, "visible_line_span", None)
        visible_before, visible_after = (
            span_calculator(
                font_size=font_size,
                line_height=line_height,
                overlay_scale=overlay_scale,
                focus_position=focus_position,
            )
            if callable(span_calculator)
            else (5, 5)
        )

        with self._lock:
            if generation != self._stop_generation:
                raise TeleprompterFollowError("语音跟随启动已取消。")
            if self._requested_running:
                raise TeleprompterFollowError("语音跟随已经在运行，请先停止。")
            self._tracker = desktop.PromptTracker(
                cues,
                match_characters=match_characters,
                visible_before=visible_before,
                visible_after=visible_after,
                early_advance_remaining=3,
            )
            self._tracker.set_index(start_index)
            self._position_event_counter += 1
            self._requested_running = True
            self._state.update(
                {
                    "cues": list(cues),
                    "current_index": int(self._tracker.current_index),
                    "recognized_index": None,
                    "matched_characters": 0,
                    "progress_line_index": int(
                        self._tracker.progress_line_index
                    ),
                    "spoken_characters": int(self._tracker.spoken_characters),
                    "remaining_characters": int(
                        self._tracker.remaining_characters
                    ),
                    "line_characters": int(self._tracker.line_characters),
                    "progress_source_text": "",
                    "progress_line_text": str(
                        self._tracker.progress_line_text
                    ),
                    "progress_spoken_text": str(
                        self._tracker.progress_spoken_text
                    ),
                    "progress_remaining_text": str(
                        self._tracker.progress_remaining_text
                    ),
                    "progress_alignment": "waiting_for_speech",
                    "progress_confirmed": False,
                    "match_characters": int(match_characters),
                    "visible_before": int(visible_before),
                    "visible_after": int(visible_after),
                    "match_event_id": 0,
                    "position_event_id": self._position_event_counter,
                    "status": "正在启动本地语音跟随",
                    "latest_text": "",
                    "score": 0.0,
                    "coverage": 0.0,
                    "spectrum": [0.0] * 28,
                    "level": 0.0,
                    "error": None,
                    "device_index": resolved_index,
                    "device_name": resolved_name,
                }
            )
            self._follower = self._ensure_follower_unlocked(desktop)
            self._state["model_ready"] = bool(
                getattr(self._follower, "model_ready", False)
            )

            follower = self._follower

        # SpeechFollower.start now confirms that PortAudio has delivered a
        # real block before the API reports success.  Do not hold the service
        # lock while waiting: its status/spectrum callbacks use this same lock.
        try:
            try:
                follower.start(
                    resolved_index,
                    use_gpu,
                    device_name=resolved_name,
                )
            except TypeError as exc:
                # Keep compatibility with lightweight follower adapters used
                # by integrations and older callers that accept two arguments.
                if "device_name" not in str(exc):
                    raise
                follower.start(resolved_index, use_gpu)
        except Exception as exc:
            with self._lock:
                if generation == self._stop_generation:
                    self._requested_running = False
                    self._state["error"] = str(exc)
                    self._state["status"] = "语音跟随未能启动"
            raise TeleprompterFollowError(str(exc)) from exc
        return self.status()

    def stop(self) -> dict[str, Any]:
        with self._lock:
            follower = self._follower
            self._stop_generation += 1
            self._requested_running = False
            self._state["error"] = None
            self._state["status"] = "语音跟随已停止"
        if follower is not None:
            follower.stop()
        return self.status()

    def release_model(self) -> dict[str, Any]:
        with self._lock:
            follower = self._follower
            self._stop_generation += 1
            self._requested_running = False
            self._state["error"] = None
            self._state["status"] = "语音跟随已停止"
        if follower is not None:
            unload = getattr(follower, "unload", None)
            if callable(unload):
                unload()
            else:
                follower.stop()
        with self._lock:
            self._state["model_ready"] = False
            self._state["model_device"] = ""
            self._state["model_preload_state"] = "idle"
            self._state["model_preload_error"] = ""
        return self.status()

    def seek(
        self,
        *,
        index: int | None,
        direction: int | None,
    ) -> dict[str, Any]:
        with self._lock:
            if self._tracker is None:
                raise TeleprompterFollowError("请先载入提词稿并开始语音跟随。")
            if index is not None:
                current = self._tracker.set_index(index)
            elif direction == -1:
                current = self._tracker.previous()
            elif direction == 1:
                current = self._tracker.next()
            else:
                raise TeleprompterFollowError("无效的提词行移动方向。")
            self._position_event_counter += 1
            self._state["current_index"] = int(current)
            self._state["recognized_index"] = None
            self._state["matched_characters"] = 0
            self._state["progress_line_index"] = int(
                self._tracker.progress_line_index
            )
            self._state["spoken_characters"] = int(
                self._tracker.spoken_characters
            )
            self._state["remaining_characters"] = int(
                self._tracker.remaining_characters
            )
            self._state["line_characters"] = int(self._tracker.line_characters)
            self._state["progress_source_text"] = ""
            self._state["progress_line_text"] = str(
                self._tracker.progress_line_text
            )
            self._state["progress_spoken_text"] = str(
                self._tracker.progress_spoken_text
            )
            self._state["progress_remaining_text"] = str(
                self._tracker.progress_remaining_text
            )
            self._state["progress_alignment"] = "manual_position"
            self._state["progress_confirmed"] = False
            self._state["latest_text"] = ""
            self._state["score"] = 0.0
            self._state["coverage"] = 0.0
            self._state["position_event_id"] = self._position_event_counter
            self._state["status"] = f"已定位到第 {current + 1} 行"
            return self.status()

    def status(
        self,
        *,
        overlay_status: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            self._sync_model_state_unlocked()
            cues = list(self._state["cues"])
            current = int(self._state["current_index"])
            running = self._is_running_unlocked()
            latest_text = str(self._state["latest_text"])
            score = float(self._state["score"])
            status_text = str(self._state["status"])
            result = {
                **self._state,
                "cues": cues,
                "spectrum": list(self._state["spectrum"]),
                "running": running,
                "starting": self._requested_running and not running,
                "recognized_text": latest_text,
                "match_percent": round(score * 100, 1),
                "current_line": cues[current] if cues else "",
                "total_lines": len(cues),
                "message": status_text,
                "overlay_running": False,
                "overlay_requested": self._overlay_requested,
            }
            if overlay_status:
                result.update(overlay_status)
            return result

    def request_overlay_open(self) -> dict[str, Any]:
        with self._lock:
            self._overlay_requested = True
        return self._overlay_status(
            "已记录打开透明提词子窗的请求；原生子窗将由独立进程接入。"
        )

    def request_overlay_recover(self) -> dict[str, Any]:
        with self._lock:
            self._overlay_requested = True
        return self._overlay_status(
            "已记录找回透明提词子窗的请求；原生子窗将由独立进程接入。"
        )

    def request_overlay_close(self) -> dict[str, Any]:
        with self._lock:
            self._overlay_requested = False
        return self._overlay_status("透明提词子窗打开请求已取消。")

    def _overlay_status(self, message: str) -> dict[str, Any]:
        return {
            "overlay_running": False,
            "overlay_requested": self._overlay_requested,
            "supported": False,
            "message": message,
        }

    def _is_running_unlocked(self) -> bool:
        if not self._requested_running or self._follower is None:
            return False
        return bool(getattr(self._follower, "running", False))

    def _ensure_follower_unlocked(self, desktop: Any) -> Any:
        if self._follower is None:
            self._follower = desktop.SpeechFollower(
                on_status=self._on_status,
                on_text=self._on_text,
                on_error=self._on_error,
                on_spectrum=self._on_spectrum,
                on_ready=self._on_ready,
            )
        return self._follower

    def _sync_model_state_unlocked(self) -> None:
        follower = self._follower
        if follower is None:
            return

        model_ready = bool(getattr(follower, "model_ready", False))
        preload_running = bool(getattr(follower, "preload_running", False))
        preload_error = str(getattr(follower, "preload_error", "") or "")
        self._state["model_ready"] = model_ready
        self._state["gpu_status"] = str(getattr(follower, "gpu_status", "") or "")
        self._state["model_device"] = str(
            getattr(follower, "model_device", "") or ""
        )
        if model_ready:
            self._state["model_preload_state"] = "ready"
            self._state["model_preload_error"] = ""
        elif preload_running:
            self._state["model_preload_state"] = "loading"
            self._state["model_preload_error"] = ""
        elif preload_error:
            self._state["model_preload_state"] = "error"
            self._state["model_preload_error"] = preload_error
        else:
            self._state["model_preload_state"] = "idle"
            self._state["model_preload_error"] = ""

    def _on_status(self, message: str) -> None:
        with self._lock:
            self._state["status"] = str(message)

    def _on_text(self, text: str) -> None:
        with self._lock:
            self._state["latest_text"] = str(text)
            if self._tracker is None:
                return
            decision = self._tracker.process(str(text))
            self._state["current_index"] = int(decision.current_index)
            self._state["score"] = round(float(decision.score), 4)
            self._state["coverage"] = round(float(decision.coverage), 4)
            self._state["progress_line_index"] = int(
                decision.progress_line_index
            )
            self._state["spoken_characters"] = int(decision.spoken_characters)
            self._state["remaining_characters"] = int(
                decision.remaining_characters
            )
            self._state["line_characters"] = int(decision.line_characters)
            self._state["progress_source_text"] = str(
                decision.normalized_recognized_text
            )
            self._state["progress_line_text"] = str(
                decision.progress_line_text
            )
            self._state["progress_spoken_text"] = str(
                decision.progress_spoken_text
            )
            self._state["progress_remaining_text"] = str(
                decision.progress_remaining_text
            )
            self._state["progress_alignment"] = str(
                decision.progress_alignment
            )
            self._state["progress_confirmed"] = bool(
                decision.progress_confirmed
            )
            if decision.matched_index is not None:
                # The tracker deliberately advances one line when only the
                # final three characters remain. Publish that same line as the
                # orange line so the reader sees the hand-off immediately.
                self._state["recognized_index"] = int(decision.current_index)
                self._state["matched_characters"] = int(
                    decision.matched_characters
                )
                self._state["match_event_id"] = int(
                    self._state.get("match_event_id") or 0
                ) + 1

    def _on_error(self, message: str) -> None:
        with self._lock:
            self._requested_running = False
            self._state["error"] = str(message)
            self._state["status"] = "语音跟随失败"

    def _on_spectrum(self, bars: list[float], level: float) -> None:
        with self._lock:
            self._state["spectrum"] = [round(float(value), 4) for value in bars]
            self._state["level"] = round(float(level), 4)

    def _on_ready(self, device: str) -> None:
        with self._lock:
            self._state["model_ready"] = True
            self._state["model_device"] = str(device)
            self._state["model_preload_state"] = "ready"
            self._state["model_preload_error"] = ""
            if not self._requested_running:
                self._state["status"] = "本地语音模型已就绪"


def _resolve_device(
    devices: list[dict[str, Any]],
    *,
    default_index: int | None,
    device_id: int | str | None,
    device_index: int | None,
    device_name: str | None,
) -> tuple[int, str]:
    if not devices:
        raise TeleprompterFollowError("没有找到可用的麦克风输入设备。")

    # Windows can renumber PortAudio devices after a USB/Bluetooth device is
    # reconnected.  The browser submits both fields, so prefer the stable
    # display name and use the numeric id only for older clients that do not
    # send a name.
    normalized_name = str(device_name or "").strip().casefold()
    if normalized_name:
        for item in devices:
            if str(item["name"]).strip().casefold() == normalized_name:
                return int(item["index"]), str(item["name"])
        raise TeleprompterFollowError(
            f"找不到麦克风：{device_name}。请刷新麦克风列表后重新选择。"
        )

    requested_index = device_index
    if requested_index is None and device_id is not None:
        try:
            requested_index = int(device_id)
        except (TypeError, ValueError):
            requested_index = None
    if requested_index is not None:
        for item in devices:
            if int(item["index"]) == requested_index:
                return int(item["index"]), str(item["name"])
        raise TeleprompterFollowError(f"找不到麦克风编号：{requested_index}")

    if default_index is not None:
        for item in devices:
            if int(item["index"]) == int(default_index):
                return int(item["index"]), str(item["name"])
    first = devices[0]
    return int(first["index"]), str(first["name"])
