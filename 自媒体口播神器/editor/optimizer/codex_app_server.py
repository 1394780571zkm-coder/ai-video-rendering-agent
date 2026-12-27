from __future__ import annotations

from collections import deque
from dataclasses import dataclass
import json
import os
from pathlib import Path
from queue import Empty, Queue
import shutil
import subprocess
import threading
import time
from typing import Any, Callable

from .process import EditCancelled


DEFAULT_CODEX_MODEL = "gpt-6.1-sol"
DEFAULT_REASONING_EFFORT = "high"


class CodexAppServerError(RuntimeError):
    pass


def is_transient_app_server_error(error: CodexAppServerError) -> bool:
    message = str(error).casefold()
    return any(marker in message for marker in (
        "stream disconnected",
        "error sending request",
        "timed out",
        "timeout",
        "超时",
        "超过等待时间",
        "connection reset",
        "connection refused",
        "broken pipe",
        "eof",
        "temporarily unavailable",
        "通道不可用",
        "已退出",
        "http 502",
        "http 503",
        "http 504",
    ))


@dataclass(slots=True)
class CodexTurnResult:
    content: str
    thread_id: str
    turn_id: str
    model_id: str
    reasoning_effort: str
    account_label: str


def _managed_codex_executables() -> list[Path]:
    local_app_data = os.getenv("LOCALAPPDATA", "").strip()
    if not local_app_data:
        return []
    bin_root = Path(local_app_data) / "OpenAI" / "Codex" / "bin"
    if not bin_root.is_dir():
        return []
    candidates = [path.resolve() for path in bin_root.glob("*/codex.exe") if path.is_file()]
    return sorted(
        candidates,
        key=lambda path: path.stat().st_mtime_ns,
        reverse=True,
    )


def _is_restricted_windowsapps_path(path: Path) -> bool:
    return "windowsapps" in {part.casefold() for part in path.parts}


def resolve_codex_executable() -> Path:
    configured = os.getenv("SELF_MEDIA_CODEX_EXE", "").strip()
    candidates = [Path(configured).expanduser()] if configured else []
    candidates.extend(_managed_codex_executables())
    path_candidate = shutil.which("codex.exe") or shutil.which("codex")
    if path_candidate:
        candidates.append(Path(path_candidate))
    for candidate in candidates:
        resolved = candidate.resolve()
        if resolved.is_file() and not _is_restricted_windowsapps_path(resolved):
            return resolved
    searched = "；".join(str(item) for item in candidates)
    raise FileNotFoundError(
        "没有找到可由本软件启动的 Codex App Server。请先安装并打开 Codex 桌面应用完成登录。"
        f"已检查：{searched or 'Codex 桌面应用本地运行目录与 PATH'}。"
        "也可通过 SELF_MEDIA_CODEX_EXE 指定可直接运行的 codex.exe。"
    )


def _turn_status(turn: dict[str, Any]) -> str:
    raw = turn.get("status")
    if isinstance(raw, dict):
        raw = raw.get("type") or raw.get("status") or raw.get("state")
    return str(raw or turn.get("state") or "").strip().lower().replace("_", "")


def _account_label(account: dict[str, Any] | None) -> str:
    if not account:
        return ""
    kind = str(account.get("type") or "OpenAI")
    if kind == "chatgpt":
        return "ChatGPT"
    if kind == "apiKey":
        return "OpenAI API Key"
    return kind


class CodexAppServerClient:
    """Minimal synchronous JSONL client for the locally installed App Server."""

    def __init__(
        self,
        *,
        executable_path: str | Path | None = None,
        command_args: list[str] | None = None,
        request_timeout_seconds: float = 60.0,
        turn_timeout_seconds: float = 15.0 * 60.0,
    ) -> None:
        self.executable_path = Path(executable_path).resolve() if executable_path else None
        self.command_args = list(command_args) if command_args is not None else ["--search", "app-server", "--listen", "stdio://"]
        self.request_timeout_seconds = float(request_timeout_seconds)
        self.turn_timeout_seconds = float(turn_timeout_seconds)
        self.process: subprocess.Popen[str] | None = None
        self.messages: Queue[dict[str, Any] | BaseException] = Queue()
        self.stderr_lines: deque[str] = deque(maxlen=80)
        self.next_request_id = 1
        self.account: dict[str, Any] | None = None
        self.account_label = ""
        self.models: list[dict[str, Any]] = []
        self.turn_outputs: dict[tuple[str, str], str] = {}
        self.notifications: list[dict[str, Any]] = []
        self._write_lock = threading.Lock()
        self._closed = False

    def __enter__(self) -> "CodexAppServerClient":
        self.start()
        return self

    def __exit__(self, exc_type: object, exc: object, traceback: object) -> None:
        self.close()

    def start(self) -> None:
        if self.process and self.process.poll() is None:
            return
        executable = self.executable_path or resolve_codex_executable()
        if not executable.is_file():
            raise FileNotFoundError(f"Codex 运行程序不存在：{executable}")
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self.process = subprocess.Popen(
            [str(executable), *self.command_args],
            cwd=str(executable.parent),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            creationflags=creation_flags,
        )
        assert self.process.stdout is not None
        assert self.process.stderr is not None
        threading.Thread(target=self._read_stdout, daemon=True, name="codex-app-server-stdout").start()
        threading.Thread(target=self._read_stderr, daemon=True, name="codex-app-server-stderr").start()
        try:
            self.request(
                "initialize",
                {
                    "clientInfo": {
                        "name": "self_media_narration_editor",
                        "title": "自媒体口播神器",
                        "version": "1.0.0",
                    },
                    "capabilities": {"experimentalApi": True, "requestAttestation": False},
                },
                timeout_seconds=30.0,
            )
            self.notify("initialized", {})
            account_result = self.request("account/read", {"refreshToken": False}, timeout_seconds=30.0)
            self.account = account_result.get("account") if isinstance(account_result, dict) else None
            requires_auth = not isinstance(account_result, dict) or account_result.get("requiresOpenaiAuth") is not False
            if not self.account and requires_auth:
                raise CodexAppServerError("Codex 尚未登录 ChatGPT，无法执行无稿剪辑。请先在 Codex 中完成登录。")
            self.account_label = _account_label(self.account)
            catalog = self.request("model/list", {"limit": 100, "includeHidden": False}, timeout_seconds=30.0)
            self.models = list(catalog.get("data") or []) if isinstance(catalog, dict) else []
            if not self.models:
                raise CodexAppServerError("Codex App Server 没有返回当前账号可用的模型。")
        except Exception:
            self.close()
            raise

    def validate_model(self, model_id: str, reasoning_effort: str) -> dict[str, Any]:
        model = next(
            (
                item
                for item in self.models
                if str(item.get("id") or item.get("model") or "") == model_id
            ),
            None,
        )
        if model is None:
            available = "、".join(str(item.get("id") or item.get("model") or "") for item in self.models)
            raise CodexAppServerError(f"当前 Codex 账号不可用模型 {model_id}；可用模型：{available}")
        efforts = {
            str(item.get("reasoningEffort") or "")
            for item in list(model.get("supportedReasoningEfforts") or [])
        }
        if reasoning_effort not in efforts:
            raise CodexAppServerError(
                f"模型 {model_id} 不支持推理档位 {reasoning_effort}；可用档位：{'、'.join(sorted(efforts))}"
            )
        return model

    def start_thread(
        self,
        *,
        cwd: str | Path,
        developer_instructions: str,
        model_id: str = DEFAULT_CODEX_MODEL,
        reasoning_effort: str = DEFAULT_REASONING_EFFORT,
    ) -> str:
        self.validate_model(model_id, reasoning_effort)
        result = self.request(
            "thread/start",
            {
                "approvalPolicy": "never",
                "cwd": str(Path(cwd).resolve()),
                "developerInstructions": developer_instructions,
                "ephemeral": True,
                "model": model_id,
                "sandbox": "read-only",
                "serviceName": "self_media_no_script_editing",
            },
        )
        thread_id = str((result.get("thread") or {}).get("id") or "") if isinstance(result, dict) else ""
        if not thread_id:
            raise CodexAppServerError("Codex App Server 没有返回 thread id。")
        return thread_id

    def run_turn(
        self,
        thread_id: str,
        *,
        cwd: str | Path,
        input_text: str,
        output_schema: dict[str, Any],
        model_id: str = DEFAULT_CODEX_MODEL,
        reasoning_effort: str = DEFAULT_REASONING_EFFORT,
        progress: Callable[[str], None] | None = None,
        cancel_requested: Callable[[], bool] | None = None,
    ) -> CodexTurnResult:
        if cancel_requested and cancel_requested():
            raise EditCancelled("用户已停止大模型剪辑。")
        self.validate_model(model_id, reasoning_effort)
        result = self.request(
            "turn/start",
            {
                "threadId": thread_id,
                "input": [{"type": "text", "text": input_text, "text_elements": []}],
                "approvalPolicy": "never",
                "cwd": str(Path(cwd).resolve()),
                "effort": reasoning_effort,
                "model": model_id,
                "sandboxPolicy": {"type": "readOnly", "networkAccess": False},
                "outputSchema": output_schema,
            },
        )
        turn = result.get("turn") if isinstance(result, dict) else None
        turn_id = str((turn or {}).get("id") or "")
        if not turn_id:
            raise CodexAppServerError("Codex App Server 没有返回 turn id。")
        deadline = time.monotonic() + self.turn_timeout_seconds
        if progress:
            progress("Codex 已开始逐字选择正确叙述")
        completed_turn: dict[str, Any] | None = None
        while time.monotonic() < deadline:
            if cancel_requested and cancel_requested():
                try:
                    self.request(
                        "turn/interrupt",
                        {"threadId": thread_id, "turnId": turn_id},
                        timeout_seconds=2.0,
                    )
                except Exception:
                    pass
                raise EditCancelled("用户已停止大模型剪辑。")
            wait_seconds = 0.5 if cancel_requested else 5.0
            message = self._next_message(min(wait_seconds, max(0.1, deadline - time.monotonic())))
            if self._consume_async(message, progress=progress):
                params = message.get("params") or {}
                candidate = params.get("turn") or {}
                if (
                    message.get("method") == "turn/completed"
                    and str(params.get("threadId") or thread_id) == thread_id
                    and str(candidate.get("id") or "") == turn_id
                ):
                    completed_turn = candidate
                    break
        if completed_turn is None:
            try:
                self.request("turn/interrupt", {"threadId": thread_id, "turnId": turn_id}, timeout_seconds=15.0)
            except Exception:
                pass
            raise CodexAppServerError("Codex 无稿选稿超过等待时间，已中断本次任务。")
        status = _turn_status(completed_turn)
        if status != "completed":
            error = completed_turn.get("error") or {}
            raise CodexAppServerError(str(error.get("message") or f"Codex Turn 未完成：{status or 'unknown'}"))
        content = self.turn_outputs.pop((thread_id, turn_id), "")
        if not content:
            items = list(completed_turn.get("items") or [])
            content = next(
                (
                    str(item.get("text") or "")
                    for item in reversed(items)
                    if item.get("type") == "agentMessage" and item.get("text")
                ),
                "",
            )
        if not content.strip():
            raise CodexAppServerError("Codex 返回了空的无稿选稿结果。")
        return CodexTurnResult(
            content=content,
            thread_id=thread_id,
            turn_id=turn_id,
            model_id=model_id,
            reasoning_effort=reasoning_effort,
            account_label=self.account_label,
        )

    def notify(self, method: str, params: dict[str, Any]) -> None:
        self._write({"method": method, "params": params})

    def request(
        self,
        method: str,
        params: dict[str, Any],
        *,
        timeout_seconds: float | None = None,
    ) -> dict[str, Any]:
        request_id = self.next_request_id
        self.next_request_id += 1
        self._write({"method": method, "id": request_id, "params": params})
        deadline = time.monotonic() + float(timeout_seconds or self.request_timeout_seconds)
        while time.monotonic() < deadline:
            message = self._next_message(min(5.0, max(0.1, deadline - time.monotonic())))
            if message.get("id") == request_id and not message.get("method"):
                if message.get("error"):
                    error = message["error"]
                    raise CodexAppServerError(str(error.get("message") or f"Codex 请求失败：{method}"))
                result = message.get("result")
                return result if isinstance(result, dict) else {}
            self._consume_async(message)
        raise CodexAppServerError(f"Codex App Server 请求超时：{method}")

    def _consume_async(
        self,
        message: dict[str, Any],
        *,
        progress: Callable[[str], None] | None = None,
    ) -> bool:
        if message.get("id") is not None and message.get("method"):
            self._write(
                {
                    "id": message["id"],
                    "error": {
                        "code": -32601,
                        "message": "自媒体口播神器不允许 Codex 请求交互工具或权限提升",
                    },
                }
            )
            return True
        method = str(message.get("method") or "")
        if not method:
            return False
        self.notifications.append(message)
        if len(self.notifications) > 300:
            del self.notifications[:100]
        params = message.get("params") or {}
        if method == "item/completed" and (params.get("item") or {}).get("type") == "agentMessage":
            item = params["item"]
            self.turn_outputs[(str(params.get("threadId") or ""), str(params.get("turnId") or ""))] = str(
                item.get("text") or ""
            )
        if progress and method == "item/started":
            item_type = str((params.get("item") or {}).get("type") or "")
            if item_type == "agentMessage":
                progress("Codex 已完成分析，正在生成严格结构化结果")
            elif item_type:
                progress("Codex 正在分析 FunASR 逐字稿")
        return True

    def _next_message(self, timeout_seconds: float) -> dict[str, Any]:
        try:
            item = self.messages.get(timeout=max(0.1, timeout_seconds))
        except Empty as exc:
            process = self.process
            if process and process.poll() is not None:
                raise CodexAppServerError(self._process_error()) from exc
            return {}
        if isinstance(item, BaseException):
            raise CodexAppServerError(str(item)) from item
        return item

    def _write(self, message: dict[str, Any]) -> None:
        process = self.process
        if not process or process.poll() is not None or not process.stdin:
            raise CodexAppServerError(self._process_error())
        serialized = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
        with self._write_lock:
            try:
                process.stdin.write(serialized + "\n")
                process.stdin.flush()
            except OSError as exc:
                raise CodexAppServerError(self._process_error()) from exc

    def _read_stdout(self) -> None:
        process = self.process
        if not process or not process.stdout:
            return
        try:
            for line in process.stdout:
                text = line.strip()
                if not text:
                    continue
                try:
                    payload = json.loads(text)
                except json.JSONDecodeError as exc:
                    self.messages.put(CodexAppServerError(f"Codex App Server 返回了无效 JSONL：{exc}"))
                    continue
                if isinstance(payload, dict):
                    self.messages.put(payload)
        finally:
            if not self._closed:
                self.messages.put(CodexAppServerError(self._process_error()))

    def _read_stderr(self) -> None:
        process = self.process
        if not process or not process.stderr:
            return
        for line in process.stderr:
            text = line.strip()
            if text:
                self.stderr_lines.append(text)

    def _process_error(self) -> str:
        process = self.process
        code = process.poll() if process else None
        detail = "；".join(self.stderr_lines)[-1200:]
        base = "Codex App Server 通道不可用" if code is None else f"Codex App Server 已退出（退出码 {code}）"
        return f"{base}；{detail}" if detail else base

    def close(self) -> None:
        self._closed = True
        process = self.process
        self.process = None
        if not process:
            return
        try:
            if process.stdin:
                process.stdin.close()
        except OSError:
            pass
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=3.0)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=3.0)
