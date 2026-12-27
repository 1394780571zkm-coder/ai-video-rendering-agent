from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
import uuid
import threading
from collections.abc import Callable
from queue import Empty, Queue
from pathlib import Path
from typing import Any, Iterable


class AtomicWriteBusyError(PermissionError):
    """Windows kept the destination file locked beyond the short retry window."""


class EditCancelled(RuntimeError):
    """The user explicitly stopped the active editing task."""


class CommandExecutionError(RuntimeError):
    """A local media command failed; keep diagnostics out of the public UI."""

    def __init__(self, message: str, *, diagnostic: str) -> None:
        super().__init__(message)
        self.diagnostic = diagnostic


def require_tool(name: str) -> str:
    resolved = shutil.which(name)
    if not resolved:
        raise RuntimeError(f"找不到 {name}，请先安装并加入 PATH")
    return resolved


def run_command(
    command: list[str],
    *,
    cwd: str | Path | None = None,
    capture: bool = True,
    timeout: float | None = None,
) -> subprocess.CompletedProcess[str]:
    # The packaged desktop application has no parent console.  Without this
    # flag Windows creates a new console window for every FFmpeg/FFprobe call,
    # which makes black command windows flash repeatedly during editing.
    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        return subprocess.run(
            command,
            cwd=str(cwd) if cwd else None,
            text=True,
            encoding="utf-8",
            errors="replace",
            stdout=subprocess.PIPE if capture else None,
            stderr=subprocess.PIPE if capture else None,
            check=True,
            creationflags=creation_flags,
            **({"timeout": timeout} if timeout is not None else {}),
        )
    except subprocess.CalledProcessError as exc:
        return_code = int(exc.returncode)
        signed_code = return_code - 0x1_0000_0000 if return_code > 0x7FFF_FFFF else return_code
        stderr = str(exc.stderr or "").strip()
        stdout = str(exc.stdout or "").strip()
        input_path: Path | None = None
        if "-i" in command:
            input_index = command.index("-i") + 1
            if input_index < len(command):
                input_path = Path(command[input_index])
        if input_path is not None and not input_path.is_file():
            message = "剪辑过程中找不到原始素材。文件可能已被移动、重命名或删除，请重新选择后再开始。"
        else:
            tool_name = Path(command[0]).stem.upper()
            message = f"{tool_name} 处理素材失败。完整诊断已保存在本次任务目录。"
        diagnostic_parts = [
            f"exit_code={signed_code}",
            f"command={command!r}",
        ]
        if input_path is not None:
            diagnostic_parts.append(f"input_path={input_path}")
        if stderr:
            diagnostic_parts.append(f"stderr:\n{stderr}")
        if stdout:
            diagnostic_parts.append(f"stdout:\n{stdout}")
        raise CommandExecutionError(
            message,
            diagnostic="\n".join(diagnostic_parts),
        ) from exc


def run_ffmpeg(
    command: list[str],
    *,
    log_path: Path,
    duration_seconds: float,
    progress: Callable[[float, str], None] | None = None,
    cancel_requested: Callable[[], bool] | None = None,
) -> None:
    """Drain progress independently so cancellation also works during a stalled encode."""
    if cancel_requested and cancel_requested():
        raise EditCancelled("用户已停止剪辑。")
    log_path.parent.mkdir(parents=True, exist_ok=True)
    messages: Queue[str | None] = Queue()
    started = time.monotonic()
    with log_path.open("w", encoding="utf-8") as log:
        process = subprocess.Popen(
            [command[0], "-progress", "pipe:1", "-nostats", *command[1:]],
            stdout=subprocess.PIPE, stderr=log, text=True, encoding="utf-8", errors="replace",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

        def read_progress() -> None:
            assert process.stdout is not None
            try:
                for line in process.stdout:
                    messages.put(line.strip())
            finally:
                messages.put(None)

        reader = threading.Thread(target=read_progress, daemon=True, name="ffmpeg-progress")
        reader.start()
        values: dict[str, str] = {}
        try:
            while True:
                if cancel_requested and cancel_requested():
                    raise EditCancelled("用户已停止剪辑。")
                try:
                    line = messages.get(timeout=0.2)
                except Empty:
                    continue
                if line is None:
                    break
                key, separator, value = line.partition("=")
                if separator:
                    values[key] = value
                if key == "progress" and progress:
                    try:
                        seconds = max(0.0, float(values.get("out_time_us", "0")) / 1_000_000)
                    except ValueError:
                        seconds = 0.0
                    fraction = min(0.999, seconds / max(duration_seconds, 0.001))
                    progress(fraction, f"已处理 {seconds:.1f}/{duration_seconds:.1f} 秒，速度 {values.get('speed', '?')}，已用时 {time.monotonic() - started:.0f} 秒")
            return_code = process.wait()
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
            reader.join(timeout=3)
            if process.stdout:
                process.stdout.close()
    if return_code:
        detail = log_path.read_text(encoding="utf-8", errors="replace")[-8000:]
        raise RuntimeError(f"FFmpeg 失败（退出码 {return_code}），日志：{log_path}\n{detail}")


def write_json(path: str | Path, payload: Any) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return target


def write_json_atomic(
    path: str | Path,
    payload: Any,
    *,
    busy_is_error: bool = True,
    attempts: int = 12,
) -> bool:
    """Atomically replace one JSON file, tolerating brief Windows read locks."""

    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(f".{target.name}.{uuid.uuid4().hex}.tmp")
    try:
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        for attempt in range(max(1, attempts)):
            try:
                os.replace(temporary, target)
                return True
            except OSError as exc:
                lock_error = getattr(exc, "winerror", None) in {5, 32, 33} or isinstance(exc, PermissionError)
                if not lock_error:
                    raise
                if attempt + 1 >= max(1, attempts):
                    if busy_is_error:
                        raise AtomicWriteBusyError(f"文件正被短暂占用: {target}") from exc
                    return False
                time.sleep(min(0.05, 0.005 * (attempt + 1)))
        return False
    finally:
        temporary.unlink(missing_ok=True)


def ffprobe(path: str | Path) -> dict[str, Any]:
    result = run_command(
        [
            require_tool("ffprobe"),
            "-v",
            "error",
            "-show_entries",
            "format=duration,size,bit_rate:stream=index,codec_name,codec_type,width,height,sample_rate,channels,r_frame_rate",
            "-of",
            "json",
            str(Path(path).resolve()),
        ]
    )
    return json.loads(result.stdout)


def flatten(values: Iterable[Iterable[Any]]) -> list[Any]:
    return [item for group in values for item in group]
