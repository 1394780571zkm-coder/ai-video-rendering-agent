from __future__ import annotations

import atexit
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from .config import DEFAULT_HOST, DEFAULT_PORT, LOGS_DIR, MOUNT_PATH, ROOT_DIR


def native_overlay_environment() -> dict[str, str]:
    env = os.environ.copy()
    env["SELF_MEDIA_OVERLAY_ONLY"] = "1"
    source_root = str(ROOT_DIR)
    inherited = [item for item in env.get("PYTHONPATH", "").split(os.pathsep) if item]
    env["PYTHONPATH"] = os.pathsep.join(
        [source_root, *(item for item in inherited if Path(item).resolve() != ROOT_DIR.resolve())]
    )
    return env


def _write_json_atomic(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        temporary.write_text(
            json.dumps(payload, ensure_ascii=False),
            encoding="utf-8",
        )
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def _read_json_safe(path: Path | None) -> dict[str, Any]:
    if path is None or not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, UnicodeError, json.JSONDecodeError):
        return {}


class NativeOverlayManager:
    """Own one native transparent teleprompter window with pre-warmed standby support."""

    STARTUP_TIMEOUT_SECONDS = 20.0
    CONTROL_ACK_TIMEOUT_SECONDS = 4.0

    def __init__(
        self,
        *,
        base_url: str | None = None,
        log_filename: str = "native-overlay.log",
    ) -> None:
        self._lock = threading.Lock()
        self._process: subprocess.Popen[Any] | None = None
        self._child_pid: int | None = None
        self._project_id = ""
        self._visible = False
        self._control_seq = 0
        self._ready_path: Path | None = None
        self._control_path: Path | None = None
        self._state_path: Path | None = None
        self._prewarming = False
        self._base_url = (
            str(base_url).rstrip("/")
            if base_url
            else f"http://{DEFAULT_HOST}:{DEFAULT_PORT}{MOUNT_PATH}"
        )
        self._log_path = LOGS_DIR / Path(log_filename).name
        self._last_exit_code: int | None = None
        atexit.register(self.shutdown)

    def prewarm(self, *, base_url: str | None = None) -> None:
        """Warm the Tcl/Tk overlay process invisibly so Start opens it instantly."""
        with self._lock:
            if base_url:
                self._base_url = str(base_url).rstrip("/")
            if self._prewarming or self._is_process_alive_locked():
                return
            self._prewarming = True

        def worker() -> None:
            try:
                with self._lock:
                    if self._is_process_alive_locked():
                        return
                    self._spawn_locked(standby=True, project_id="")
            except Exception:
                pass
            finally:
                with self._lock:
                    self._prewarming = False

        threading.Thread(
            target=worker,
            name="teleprompter-overlay-prewarm",
            daemon=True,
        ).start()

    def open(
        self,
        project_id: str | None = None,
        *,
        base_url: str | None = None,
        recover: bool = False,
    ) -> dict[str, Any]:
        clean_project_id = (project_id or "").strip()
        with self._lock:
            if base_url:
                self._base_url = str(base_url).rstrip("/")

            if self._is_process_alive_locked() and self._control_path and self._state_path:
                if self._send_control_locked(
                    visible=True,
                    recover=recover,
                    project_id=clean_project_id,
                    base_url=self._base_url,
                ):
                    self._project_id = clean_project_id
                    self._visible = True
                    self._last_exit_code = None
                    return {
                        **self._status_locked(),
                        "message": "透明置顶提词窗已打开",
                    }
                self._terminate_locked()

            last_error: Exception | None = None
            for attempt in range(2):
                try:
                    self._spawn_locked(
                        standby=False,
                        project_id=clean_project_id,
                    )
                    return {
                        **self._status_locked(),
                        "message": "透明置顶提词窗已打开",
                    }
                except FileNotFoundError:
                    raise
                except OSError as exc:
                    last_error = exc
                    self._terminate_locked()
                    if attempt == 0:
                        time.sleep(0.15)
            assert last_error is not None
            raise last_error

    def recover(
        self,
        project_id: str | None = None,
        *,
        base_url: str | None = None,
    ) -> dict[str, Any]:
        return self.open(project_id, base_url=base_url, recover=True)

    def close(self, *, keep_warm: bool = True) -> dict[str, Any]:
        with self._lock:
            if (
                keep_warm
                and self._is_process_alive_locked()
                and self._control_path
                and self._state_path
            ):
                if self._send_control_locked(
                    visible=False,
                    recover=False,
                    project_id="",
                    base_url=self._base_url,
                ):
                    self._visible = False
                    self._project_id = ""
                    self._last_exit_code = None
                    return self._status_locked()
            self._terminate_locked()
            return self._status_locked()

    def shutdown(self) -> dict[str, Any]:
        return self.close(keep_warm=False)

    def status(self) -> dict[str, Any]:
        with self._lock:
            return self._status_locked()

    def _is_process_alive_locked(self) -> bool:
        process = self._process
        return process is not None and process.poll() is None

    def _status_locked(self) -> dict[str, Any]:
        process = self._process
        exit_code = process.poll() if process is not None else None
        alive = process is not None and exit_code is None
        if process is not None and exit_code is not None:
            self._last_exit_code = int(exit_code)
            self._visible = False
            self._project_id = ""
            self._child_pid = None
        if alive and self._state_path is not None:
            state = _read_json_safe(self._state_path)
            if "visible" in state and int(state.get("seq") or 0) >= self._control_seq:
                self._visible = bool(state.get("visible"))
        running = alive and self._visible
        active_pid = (self._child_pid or process.pid) if (running and process is not None) else None
        return {
            "overlay_running": running,
            "project_id": self._project_id if running else "",
            "pid": active_pid,
            "overlay_exit_code": self._last_exit_code if not alive else None,
        }

    def _spawn_locked(self, *, standby: bool, project_id: str) -> None:
        self._terminate_locked()
        script = ROOT_DIR / "提词器" / "super_app_overlay.py"
        if not script.is_file():
            raise FileNotFoundError("原生透明提词窗程序不存在。")
        python = Path(getattr(sys, "_base_executable", "") or sys.executable)
        if not python.is_file():
            python = Path(sys.executable)
        pythonw = python.with_name("pythonw.exe")
        if pythonw.is_file():
            python = pythonw

        runtime_dir = ROOT_DIR / ".runtime"
        runtime_dir.mkdir(parents=True, exist_ok=True)
        token = uuid.uuid4().hex
        ready_path = runtime_dir / f"native-overlay-{token}.ready"
        control_path = runtime_dir / f"native-overlay-{token}.control.json"
        state_path = runtime_dir / f"native-overlay-{token}.state.json"
        self._control_seq = 1
        _write_json_atomic(
            control_path,
            {
                "seq": self._control_seq,
                "visible": not standby,
                "recover": not standby,
                "project_id": project_id,
                "base_url": self._base_url,
                "shutdown": False,
            },
        )

        command = [
            str(python),
            str(script),
            "--base-url",
            self._base_url,
            "--ready-file",
            str(ready_path),
            "--control-file",
            str(control_path),
            "--state-file",
            str(state_path),
            "--log-file",
            str(self._log_path),
        ]
        if standby:
            command.append("--standby")
        if project_id:
            command.extend(["--project-id", project_id])

        self._log_path.parent.mkdir(parents=True, exist_ok=True)
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        with self._log_path.open("a", encoding="utf-8") as log_stream:
            mode_label = "standby prewarm" if standby else "startup"
            log_stream.write(
                f"\n{time.strftime('%Y-%m-%d %H:%M:%S')} "
                f"workbench requested native overlay {mode_label}\n"
            )
            log_stream.flush()
            self._process = subprocess.Popen(
                command,
                cwd=str(script.parent),
                env=native_overlay_environment(),
                stdin=subprocess.DEVNULL,
                stdout=log_stream,
                stderr=subprocess.STDOUT,
                creationflags=flags,
            )
        self._project_id = project_id if not standby else ""
        self._visible = not standby
        self._ready_path = ready_path
        self._control_path = control_path
        self._state_path = state_path
        try:
            self._wait_until_ready_locked(ready_path)
        finally:
            ready_path.unlink(missing_ok=True)
            self._ready_path = None

    def _send_control_locked(
        self,
        *,
        visible: bool,
        recover: bool,
        project_id: str,
        base_url: str,
    ) -> bool:
        control_path = self._control_path
        state_path = self._state_path
        if control_path is None or state_path is None:
            return False
        self._control_seq += 1
        target_seq = self._control_seq
        try:
            _write_json_atomic(
                control_path,
                {
                    "seq": target_seq,
                    "visible": visible,
                    "recover": recover,
                    "project_id": project_id,
                    "base_url": base_url,
                    "shutdown": False,
                },
            )
        except OSError:
            return False

        deadline = time.monotonic() + self.CONTROL_ACK_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            if not self._is_process_alive_locked():
                return False
            state = _read_json_safe(state_path)
            if int(state.get("seq") or 0) >= target_seq and bool(state.get("visible")) == visible:
                child_pid = int(state.get("pid") or 0)
                if child_pid > 0:
                    self._child_pid = child_pid
                return True
            time.sleep(0.025)
        return False

    def _wait_until_ready_locked(self, ready_path: Path) -> None:
        deadline = time.monotonic() + self.STARTUP_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            process = self._process
            if process is None:
                break
            exit_code = process.poll()
            if exit_code is not None:
                self._last_exit_code = int(exit_code)
                self._process = None
                self._child_pid = None
                self._project_id = ""
                self._visible = False
                self._cleanup_control_files_locked()
                raise OSError(self._startup_failure_message(exit_code))
            if ready_path.is_file():
                payload = _read_json_safe(ready_path)
                child_pid = int(payload.get("pid") or 0)
                launcher_pid = int(payload.get("launcher_pid") or 0)
                if process.pid in {child_pid, launcher_pid}:
                    self._child_pid = child_pid or process.pid
                    self._last_exit_code = None
                    return
            time.sleep(0.03)

        self._terminate_locked()
        raise OSError(
            "透明窗启动超时，已经安全结束本次启动；"
            f"详情已写入 {self._log_path}。"
        )

    def _startup_failure_message(self, exit_code: int) -> str:
        detail = ""
        try:
            lines = self._log_path.read_text(
                encoding="utf-8",
                errors="replace",
            ).splitlines()
            detail = next(
                (
                    line.strip()
                    for line in reversed(lines)
                    if line.strip()
                    and "workbench requested native overlay" not in line
                ),
                "",
            )
        except OSError:
            pass
        suffix = f"；最后错误：{detail}" if detail else ""
        return (
            f"透明窗启动失败（退出码 {exit_code}）{suffix}。"
            f"详情已写入 {self._log_path}。"
        )

    def _cleanup_control_files_locked(self) -> None:
        for attr in ("_ready_path", "_control_path", "_state_path"):
            path: Path | None = getattr(self, attr, None)
            setattr(self, attr, None)
            if path is not None:
                path.unlink(missing_ok=True)

    def _terminate_locked(self) -> None:
        control_path = self._control_path
        if control_path is not None:
            try:
                self._control_seq += 1
                _write_json_atomic(
                    control_path,
                    {"seq": self._control_seq, "visible": False, "shutdown": True},
                )
            except OSError:
                pass
        process = self._process
        child_pid = self._child_pid
        self._process = None
        self._child_pid = None
        self._project_id = ""
        self._visible = False
        self._cleanup_control_files_locked()
        if process is None:
            return
        if process.poll() is not None:
            if process.returncode is not None:
                self._last_exit_code = int(process.returncode)
            return
        if os.name == "nt":
            pids = {process.pid}
            if child_pid and child_pid > 0:
                pids.add(child_pid)
            for pid in pids:
                try:
                    subprocess.run(
                        ["taskkill.exe", "/PID", str(pid), "/T", "/F"],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=3,
                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                    )
                except Exception:
                    pass
            try:
                process.wait(timeout=1.5)
            except subprocess.TimeoutExpired:
                pass
        else:
            process.terminate()
            try:
                process.wait(timeout=2.0)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=2.0)
        # Windows reports a non-zero code for TerminateProcess even when the
        # workbench deliberately closed the child. Do not mislabel that as a crash.
        self._last_exit_code = None
