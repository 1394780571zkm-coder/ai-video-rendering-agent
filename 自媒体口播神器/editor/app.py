from __future__ import annotations

import asyncio
import hashlib
import json
import mimetypes
import os
import runpy
import shutil
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .optimizer.cut_padding import DEFAULT_CUT_PADDING_MS
from .optimizer.codex_app_server import (
    DEFAULT_CODEX_MODEL,
    DEFAULT_REASONING_EFFORT,
    CodexAppServerError,
    is_transient_app_server_error,
)
from .optimizer.manuscript_review import (
    ManuscriptReviewConflict,
    ManuscriptReviewError,
    approve_manuscript,
    load_manuscript_review,
    save_manuscript_draft,
)
from .optimizer.pipeline import ManuscriptReviewRequired, default_model_root, run_edit
from .optimizer.acoustics import extract_pcm
from .optimizer.asr import LocalFunASR
from .optimizer.cache import EditCache
from .optimizer.contracts import MediaSegment
from .optimizer.process import CommandExecutionError, EditCancelled, ffprobe, write_json_atomic
from .optimizer.render import assemble_audio, render_video, write_wav
from .optimizer.timeline_editor import (
    TimelineConflict,
    TimelineError,
    TimelineRevisionConflict,
    adjust_boundary_operation,
    delete_timeline_segment,
    load_editable_timeline,
    render_boundary_preview,
    render_refined_video,
    render_timeline_playback_preview,
    replace_timeline_boundaries,
    reset_editable_timeline,
)


ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
WEB_RUNS = Path(
    os.getenv(
        "SELF_MEDIA_EDITOR_RUNS",
        str(ROOT.parent / "data" / "editor-runs"),
    )
).resolve()
WEB_RUNS.mkdir(parents=True, exist_ok=True)
EDITOR_PREFIX = "/editor"
API_VERSION = 17
INSTANCE_TOKEN = uuid.uuid4().hex

app = FastAPI(title="全新优化智能体", docs_url=None, redoc_url=None)
app.mount("/assets", StaticFiles(directory=WEB), name="assets")
executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="programmatic-editor")
jobs: dict[str, dict[str, Any]] = {}
jobs_lock = threading.Lock()
job_cancel_events: dict[str, threading.Event] = {}
manuscript_review_locks: dict[str, threading.RLock] = {}
timeline_locks: dict[str, threading.RLock] = {}
timeline_playback_locks: dict[str, threading.Lock] = {}
VIDEO_SUFFIXES = {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v", ".mp3", ".wav", ".m4a"}
SCRIPT_SUFFIXES = {".txt", ".md"}
MAX_VIDEO_BYTES = 16 * 1024 * 1024 * 1024
MAX_SCRIPT_BYTES = 10 * 1024 * 1024


class EditRequest(BaseModel):
    video_path: str
    script_path: str = ""
    script_text: str = ""
    model_root: str = str(default_model_root())
    device: str = "cpu"
    workbench: bool = False
    writer_project_id: str = ""
    workbench_project_id: str = ""
    cut_start_padding_ms: float = Field(DEFAULT_CUT_PADDING_MS, ge=0, le=60000, allow_inf_nan=False)
    cut_end_padding_ms: float = Field(DEFAULT_CUT_PADDING_MS, ge=0, le=60000, allow_inf_nan=False)


class TimelineAdjustmentRequest(BaseModel):
    segment_id: str
    edge: Literal["start", "end"]
    operation: Literal["extend", "trim"]
    amount_ms: float
    expected_revision: int | None = None


class TimelinePreviewRequest(BaseModel):
    segment_id: str
    edge: Literal["start", "end"]
    expected_revision: int | None = None


class TimelineBoundarySnapshot(BaseModel):
    segment_id: str
    start_ms: float
    end_ms: float


class TimelineReplaceRequest(BaseModel):
    segments: list[TimelineBoundarySnapshot]
    deleted_segment_ids: list[str] | None = None
    expected_revision: int | None = None


class TimelineRenderRequest(BaseModel):
    expected_revision: int | None = None


class RoughCutRange(BaseModel):
    start_ms: float = Field(ge=0, allow_inf_nan=False)
    end_ms: float = Field(gt=0, allow_inf_nan=False)


class RoughCutRequest(BaseModel):
    cuts: list[RoughCutRange]


class RoughTranscriptRequest(BaseModel):
    media_id: str
    units: list[str]


class ManuscriptDraftRequest(BaseModel):
    expected_revision: int
    baseline_sha256: str
    kept_character_ids: list[str]
    separators: dict[str, str]


class ManuscriptApproveRequest(BaseModel):
    expected_revision: int
    baseline_sha256: str
    kept_character_ids: list[str] | None = None
    separators: dict[str, str] | None = None


def _snapshot_local_file(source: Path, inputs_dir: Path, filename: str) -> Path:
    """Keep a job-owned input even if the user later moves the selected file."""

    inputs_dir.mkdir(parents=True, exist_ok=True)
    target = inputs_dir / filename
    try:
        os.link(source, target)
    except OSError:
        shutil.copy2(source, target)
    return target


@app.get("/")
def index() -> FileResponse:
    return FileResponse(
        WEB / "index.html",
        headers={"Cache-Control": "no-store, max-age=0", "Pragma": "no-cache"},
    )


@app.get("/favicon.ico", include_in_schema=False)
def favicon() -> FileResponse:
    return FileResponse(WEB / "favicon.svg", media_type="image/svg+xml")


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "app_id": "programmatic-video-editor",
        "api_version": API_VERSION,
        "instance_token": INSTANCE_TOKEN,
        "ok": True,
        "local_only": True,
        "no_script_mode": {
            "enabled": True,
            "model": DEFAULT_CODEX_MODEL,
            "reasoning_effort": DEFAULT_REASONING_EFFORT,
            "media_sent_to_codex": False,
            "funasr_text_sent_to_codex": True,
        },
        "model_root": str(default_model_root()),
        "busy": any(job.get("status") in {"queued", "running", "cancelling"} for job in jobs.values()),
    }


def _read_json_object(path: Path) -> dict[str, Any] | None:
    """Return only a complete JSON object; a file being published is not an API error."""

    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _public_job_error(value: Any) -> str:
    """Hide command internals saved by older editor builds."""

    error = str(value or "").strip()
    if is_transient_app_server_error(CodexAppServerError(error)):
        return "在线连接中断，自动重连后仍未完成。素材和已通过校验的结果已保留；网络恢复后点击“继续上次任务”，无需重新上传。"
    missing_input_codes = (
        "returned non-zero exit status 4294967294",
        "returned non-zero exit status -2",
    )
    if any(code in error for code in missing_input_codes):
        return (
            "上次剪辑使用的原始素材已无法读取，可能已被移动、重命名或删除。"
            "请重新选择原片后再次开始；已有转写和选稿文件仍保留在任务目录。"
        )
    if error.startswith("Command [") or error.startswith("Command '"):
        return "上次剪辑在本地媒体处理阶段失败。请重新选择素材后再试。"
    return error or "剪辑失败，请重新选择素材后再试。"


def _latest_job_id() -> str | None:
    with jobs_lock:
        latest = next((job_id for job_id in reversed(jobs) if not jobs[job_id].get("workbench")), None)
        if latest:
            return latest

    candidates = [
        path for path in WEB_RUNS.iterdir()
        if path.is_dir() and len(path.name) == 12
        and not (_read_json_object(path / "job-request.json") or {}).get("workbench")
    ]
    if not candidates:
        return None

    def last_activity(job_dir: Path) -> float:
        tracked = (
            job_dir / "result" / "input.json",
            job_dir / "result" / "progress.json",
            job_dir / "result" / "report.json",
        )
        timestamps: list[float] = []
        for path in tracked:
            try:
                timestamps.append(path.stat().st_mtime)
            except OSError:
                continue
        if timestamps:
            return max(timestamps)
        try:
            return job_dir.stat().st_mtime
        except OSError:
            return 0.0

    return max(candidates, key=last_activity).name


@app.post("/api/jobs")
def create_job(request: EditRequest) -> dict[str, str]:
    video = Path(request.video_path).expanduser().resolve()
    model_root = Path(request.model_root).expanduser().resolve()
    if not video.is_file():
        raise HTTPException(422, f"视频不存在: {video}")
    clean_text = request.script_text.strip()
    if len(clean_text.encode("utf-8")) > MAX_SCRIPT_BYTES:
        raise HTTPException(413, "粘贴的原文超过 10MB")
    script = Path(request.script_path).expanduser().resolve() if request.script_path.strip() else None
    if script is not None and not script.is_file():
        raise HTTPException(422, f"原稿不存在: {script}")
    if request.device not in {"cpu", "cuda"}:
        raise HTTPException(422, "device 只能是 cpu 或 cuda")
    if request.workbench and (script is not None or clean_text or video.suffix.lower() not in VIDEO_SUFFIXES):
        raise HTTPException(422, "请在工作台选择支持的口播视频或音频。")
    job_id = uuid.uuid4().hex[:12]
    job_dir = WEB_RUNS / job_id
    output_dir = job_dir / "result"
    inputs_dir = job_dir / "inputs"
    source_name = video.name
    video = _snapshot_local_file(video, inputs_dir, f"原始素材{video.suffix.lower()}")
    if clean_text:
        script = inputs_dir / "粘贴原稿.txt"
        script.write_text(clean_text, encoding="utf-8")
    elif script is not None:
        script = _snapshot_local_file(script, inputs_dir, f"正确原稿{script.suffix.lower()}")
    write_json_atomic(job_dir / "job-request.json", {
        "source_name": source_name,
        "video_path": str(video), "script_path": str(script) if script else "",
        "model_root": str(model_root), "device": request.device,
        "cut_start_padding_ms": request.cut_start_padding_ms,
        "cut_end_padding_ms": request.cut_end_padding_ms,
        "workbench": request.workbench,
        **({"writer_project_id": request.writer_project_id.strip()} if request.writer_project_id.strip() else {}),
        **({"workbench_project_id": request.workbench_project_id.strip()} if request.workbench_project_id.strip() else {}),
    })
    with jobs_lock:
        cancel_event = threading.Event()
        job_cancel_events[job_id] = cancel_event
        jobs[job_id] = {
            "status": "queued",
            "job_dir": str(job_dir),
            "output_dir": str(output_dir),
            "input_mode": "local_snapshot",
            "script_source": "provided" if script is not None else "codex_generated_from_funasr",
            "error": "",
            "workbench": request.workbench,
        }
    executor.submit(_run_job, job_id, video, script, model_root, request.device, output_dir, cancel_event,
                    cut_start_padding_ms=request.cut_start_padding_ms, cut_end_padding_ms=request.cut_end_padding_ms,
                    **({"workbench": True} if request.workbench else {}))
    # Prepare playback from the same snapshot while speech analysis runs.
    if request.workbench:
        return {"job_id": job_id, "preview_path": str(video)}
    return {"job_id": job_id}


@app.post("/api/jobs/upload")
async def create_upload_job(
    video: UploadFile = File(...),
    script_file: UploadFile | None = File(None),
    script_text: str = Form(""),
    model_root: str = Form(""),
    device: str = Form("cpu"),
    cut_start_padding_ms: float = Form(DEFAULT_CUT_PADDING_MS, ge=0, le=60000, allow_inf_nan=False),
    cut_end_padding_ms: float = Form(DEFAULT_CUT_PADDING_MS, ge=0, le=60000, allow_inf_nan=False),
) -> dict[str, str]:
    """Accept browser-owned files without exposing their source filesystem paths."""

    video_suffix = Path(video.filename or "").suffix.lower()
    if video_suffix not in VIDEO_SUFFIXES:
        raise HTTPException(422, "视频格式不支持，请选择 MP4、MOV、MKV、AVI、WEBM、M4V、MP3、WAV 或 M4A")
    clean_text = script_text.strip()
    script_suffix = Path(script_file.filename or "").suffix.lower() if script_file else ""
    if script_file is not None and script_suffix not in SCRIPT_SUFFIXES:
        raise HTTPException(422, "原稿文件只支持 .txt 或 .md")
    if len(clean_text.encode("utf-8")) > MAX_SCRIPT_BYTES:
        raise HTTPException(413, "粘贴的原文超过 10MB")
    if device not in {"cpu", "cuda"}:
        raise HTTPException(422, "device 只能是 cpu 或 cuda")

    resolved_model_root = Path(model_root).expanduser().resolve() if model_root.strip() else default_model_root()
    job_id = uuid.uuid4().hex[:12]
    job_dir = WEB_RUNS / job_id
    uploads_dir = job_dir / "uploads"
    output_dir = job_dir / "result"
    uploads_dir.mkdir(parents=True, exist_ok=False)

    video_path = uploads_dir / f"上传视频{video_suffix}"
    await _save_upload(video, video_path, MAX_VIDEO_BYTES, "视频")
    if clean_text:
        script_path = uploads_dir / "粘贴原稿.txt"
        script_path.write_text(clean_text, encoding="utf-8")
        script_source = "pasted_text"
    else:
        if script_file is not None:
            script_path = uploads_dir / f"上传原稿{script_suffix}"
            await _save_upload(script_file, script_path, MAX_SCRIPT_BYTES, "原稿")
            script_source = "uploaded_file"
        else:
            script_path = None
            script_source = "codex_generated_from_funasr"

    write_json_atomic(job_dir / "job-request.json", {
        "source_name": Path(video.filename or "").name,
        "video_path": str(video_path), "script_path": str(script_path) if script_path else "",
        "model_root": str(resolved_model_root), "device": device,
        "cut_start_padding_ms": cut_start_padding_ms,
        "cut_end_padding_ms": cut_end_padding_ms,
    })
    with jobs_lock:
        cancel_event = threading.Event()
        job_cancel_events[job_id] = cancel_event
        jobs[job_id] = {
            "status": "queued",
            "job_dir": str(job_dir),
            "output_dir": str(output_dir),
            "input_mode": "browser_upload",
            "video_filename": video.filename,
            "script_filename": script_file.filename if script_file else None,
            "script_source": script_source,
            "error": "",
        }
    executor.submit(_run_job, job_id, video_path, script_path, resolved_model_root, device, output_dir, cancel_event,
                    cut_start_padding_ms=cut_start_padding_ms, cut_end_padding_ms=cut_end_padding_ms)
    return {"job_id": job_id}


async def _save_upload(upload: UploadFile, target: Path, maximum_bytes: int, label: str) -> None:
    written = 0
    try:
        with target.open("wb") as handle:
            while chunk := await upload.read(1024 * 1024):
                written += len(chunk)
                if written > maximum_bytes:
                    raise HTTPException(413, f"{label}文件过大")
                handle.write(chunk)
    finally:
        await upload.close()
    if written == 0:
        raise HTTPException(422, f"{label}文件为空")


def _run_job(
    job_id: str,
    video: Path,
    script: Path | None,
    model_root: Path,
    device: str,
    output_dir: Path,
    cancel_event: threading.Event,
    *,
    cut_start_padding_ms: float = DEFAULT_CUT_PADDING_MS,
    cut_end_padding_ms: float = DEFAULT_CUT_PADDING_MS,
    workbench: bool = False,
) -> None:
    with jobs_lock:
        if cancel_event.is_set():
            jobs[job_id]["status"] = "cancelled"
            return
        jobs[job_id]["status"] = "running"
    state_path = output_dir.parent / "job-state.json"
    write_json_atomic(state_path, {"status": "running", "error": ""})
    try:
        report = run_edit(
            video,
            script,
            model_root=model_root,
            output_dir=output_dir,
            device=device,
            cancel_requested=cancel_event.is_set,
            pause_for_manuscript_review=script is None and not workbench,
            **({"stop_at_rough_timeline": True} if workbench else {}),
            cut_start_padding_ms=cut_start_padding_ms,
            cut_end_padding_ms=cut_end_padding_ms,
        )
    except ManuscriptReviewRequired as pending:
        with jobs_lock:
            jobs[job_id]["status"] = "awaiting_manuscript_review"
            jobs[job_id]["manuscript_review"] = pending.review
            jobs[job_id]["error"] = ""
        write_json_atomic(
            state_path,
            {"status": "awaiting_manuscript_review", "error": "", "review_ready": True},
        )
        return
    except EditCancelled:
        with jobs_lock:
            jobs[job_id]["status"] = "cancelled"
            jobs[job_id]["error"] = ""
        write_json_atomic(state_path, {"status": "cancelled", "error": ""})
        return
    except Exception as exc:
        error = str(exc)
        failure = {
            "type": type(exc).__name__,
            "message": error,
        }
        if isinstance(exc, CommandExecutionError):
            failure["diagnostic"] = exc.diagnostic
        write_json_atomic(output_dir.parent / "failure.json", failure)
        with jobs_lock:
            jobs[job_id]["status"] = "failed"
            jobs[job_id]["error"] = error
        write_json_atomic(state_path, {"status": "failed", "error": error})
        return
    if workbench:
        write_json_atomic(state_path, {"status": "rough_ready", "error": ""})
        with jobs_lock:
            jobs[job_id]["status"] = "rough_ready"
        return
    with jobs_lock:
        jobs[job_id]["status"] = "completed"
        jobs[job_id]["report"] = report
    write_json_atomic(state_path, {"status": "completed", "error": ""})


def _continue_after_manuscript_review(
    job_id: str,
    approved: dict[str, Any],
    cancel_event: threading.Event,
) -> None:
    job_dir = _job_dir(job_id)
    output_dir = _result_dir(job_id)
    input_payload = _read_json_object(output_dir / "input.json") or {}
    video = Path(str(input_payload.get("video_path") or "")).resolve()
    model_root = Path(str(input_payload.get("model_root") or default_model_root())).resolve()
    with jobs_lock:
        job = jobs.setdefault(
            job_id,
            {"job_dir": str(job_dir), "output_dir": str(output_dir), "script_source": "codex_generated_from_funasr"},
        )
        if cancel_event.is_set():
            job["status"] = "cancelled"
            return
        job["status"] = "running"
        job["error"] = ""
    state_path = job_dir / "job-state.json"
    write_json_atomic(state_path, {"status": "running", "error": "", "resumed_from_manuscript_review": True})
    try:
        report = run_edit(
            video,
            None,
            model_root=model_root,
            output_dir=output_dir,
            device=str(input_payload.get("device") or "cpu"),
            cancel_requested=cancel_event.is_set,
            approved_manuscript=approved,
            cut_start_padding_ms=input_payload.get("cut_start_padding_ms", 0),
            cut_end_padding_ms=input_payload.get("cut_end_padding_ms", 0),
        )
    except EditCancelled:
        with jobs_lock:
            jobs[job_id]["status"] = "cancelled"
            jobs[job_id]["error"] = ""
        write_json_atomic(state_path, {"status": "cancelled", "error": ""})
        return
    except Exception as exc:
        error = str(exc)
        failure = {"type": type(exc).__name__, "message": error}
        if isinstance(exc, CommandExecutionError):
            failure["diagnostic"] = exc.diagnostic
        write_json_atomic(job_dir / "failure.json", failure)
        with jobs_lock:
            jobs[job_id]["status"] = "failed"
            jobs[job_id]["error"] = error
        write_json_atomic(state_path, {"status": "failed", "error": error})
        return
    with jobs_lock:
        jobs[job_id]["status"] = "completed"
        jobs[job_id]["report"] = report
    write_json_atomic(state_path, {"status": "completed", "error": ""})


def _request_job_cancel(job_id: str) -> str:
    with jobs_lock:
        job = jobs.get(job_id)
        if job is None:
            job_dir = _job_dir(job_id)
            stored_state = _read_json_object(job_dir / "job-state.json") if job_dir.exists() else None
            if not stored_state:
                raise HTTPException(404, "任务不存在")
            job = {
                **stored_state,
                "job_dir": str(job_dir),
                "output_dir": str(_result_dir(job_id)),
            }
            jobs[job_id] = job
        status = str(job.get("status") or "")
        if status in {"completed", "failed", "cancelled", "rough_ready"}:
            return status
        if status == "awaiting_manuscript_review":
            job["status"] = "cancelled"
            job["error"] = ""
            event = job_cancel_events.get(job_id)
            if event is not None:
                event.set()
            write_json_atomic(_job_dir(job_id) / "job-state.json", {"status": "cancelled", "error": ""})
            return "cancelled"
        event = job_cancel_events.get(job_id)
        if event is None:
            raise HTTPException(409, "任务没有可用的停止信号")
        event.set()
        job["status"] = "cancelling"
        job["error"] = ""
        return "cancelling"


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> dict[str, str]:
    return {"job_id": job_id, "status": _request_job_cancel(job_id)}


def _retry_request(job_id: str) -> dict[str, Any] | None:
    request = _read_json_object(_job_dir(job_id) / "job-request.json")
    if request is None:
        request = _read_json_object(_result_dir(job_id) / "input.json")
        if request and request.get("script_mode") == "codex_generated_from_funasr":
            request = {**request, "script_path": ""}
    if not request or not Path(str(request.get("video_path") or "")).is_file():
        return None
    script = str(request.get("script_path") or "")
    if script and not Path(script).is_file():
        return None
    return request


@app.post("/api/jobs/{job_id}/retry")
def retry_job(job_id: str) -> dict[str, str]:
    # Serialize repeated clicks and preserve approved edits on render recovery.
    with _manuscript_review_lock(job_id):
        current = read_job(job_id)
        if current.get("retry_job_id"):
            return {"job_id": current["retry_job_id"]}
        if current.get("status") not in {"failed", "cancelled"}:
            return {"job_id": job_id}
        request = _retry_request(job_id)
        if request is None:
            raise HTTPException(422, "原素材或原稿已不在本机，请重新选择文件。")
        output = _result_dir(job_id)
        approved = _read_json_object(output / "manuscript-review" / "approved.json")
        if not request.get("workbench") and (output / "manuscript-review" / "baseline.json").is_file():
            # Validate the saved baseline and edits before scheduling anything.
            try:
                review = load_manuscript_review(output)
            except (ValueError, OSError) as exc:
                raise HTTPException(409, "已保存的文稿无法恢复，请重新开始并检查文稿。") from exc
            status = "queued" if approved else "awaiting_manuscript_review"
            with jobs_lock:
                event = threading.Event()
                job_cancel_events[job_id] = event
                jobs[job_id] = {**current, "status": status, "error": "", "manuscript_review": review}
            write_json_atomic(_job_dir(job_id) / "job-state.json", {"status": status, "error": ""})
            if approved:
                executor.submit(_continue_after_manuscript_review, job_id, approved, event)
            return {"job_id": job_id}
        # A fresh result directory preserves the failed run's diagnostics. The
        # content-validated cache reuses transcription and successful selection.
        result = create_job(EditRequest(
            video_path=request["video_path"], script_path=str(request.get("script_path") or ""),
            model_root=str(request.get("model_root") or default_model_root()),
            device=str(request.get("device") or "cpu"),
            cut_start_padding_ms=request.get("cut_start_padding_ms", 0),
            cut_end_padding_ms=request.get("cut_end_padding_ms", 0),
            workbench=bool(request.get("workbench")),
            writer_project_id=str(request.get("writer_project_id") or ""),
            workbench_project_id=str(request.get("workbench_project_id") or ""),
        ))
        state = {"status": current["status"], "error": current.get("error", ""), "retry_job_id": result["job_id"]}
        write_json_atomic(_job_dir(job_id) / "job-state.json", state)
        with jobs_lock:
            if job_id in jobs:
                jobs[job_id].update(state)
        return result


@app.post("/api/jobs/cancel-active")
def cancel_active_jobs() -> dict[str, Any]:
    with jobs_lock:
        active_ids = [
            job_id
            for job_id, job in jobs.items()
            if job.get("status") in {"queued", "running", "awaiting_manuscript_review", "cancelling"}
        ]
    for job_id in active_ids:
        _request_job_cancel(job_id)
    return {"status": "cancelling" if active_ids else "idle", "job_ids": active_ids}


@app.get("/api/jobs/latest")
def read_latest_job() -> dict[str, Any]:
    job_id = _latest_job_id()
    if job_id is None:
        raise HTTPException(404, "还没有可恢复的剪辑任务")
    return read_job(job_id)


@app.get("/api/jobs/{job_id}")
def read_job(job_id: str) -> dict[str, Any]:
    with jobs_lock:
        job = dict(jobs.get(job_id) or {})
    job_dir = WEB_RUNS / job_id
    output = Path(job["output_dir"]) if job else _result_dir(job_id)
    report_path = output / "report.json"
    stored_report = _read_json_object(report_path) if report_path.is_file() else None
    if not job:
        if stored_report is not None:
            job = {"status": "completed", "job_dir": str(job_dir), "output_dir": str(output)}
        elif not job_dir.exists():
            raise HTTPException(404, "任务不存在")
        else:
            stored_state = _read_json_object(job_dir / "job-state.json") or {}
            if stored_state.get("status") == "awaiting_manuscript_review":
                stored_state["manuscript_review"] = load_manuscript_review(output)
            elif stored_state.get("status") not in {"failed", "cancelled", "rough_ready"}:
                stored_state = {
                    "status": "failed",
                    "error": "上次剪辑已中断，后台没有继续运行。已有转写和通过校验的选稿已保留，可点击“继续上次任务”。",
                }
            job = {**stored_state, "job_dir": str(job_dir), "output_dir": str(output)}
    if job.get("status") == "failed":
        job["error"] = _public_job_error(job.get("error"))
    progress_path = output / "progress.json"
    if progress_path.is_file():
        progress = _read_json_object(progress_path)
        if progress is not None:
            # Stage names and diagnostic messages describe the private editing
            # pipeline. Keep them in the local progress file for support, but
            # expose only the values required to draw the public progress bar.
            job["progress"] = {
                key: progress[key]
                for key in ("percent", "sequence", "updated_at")
                if key in progress
            }
            message = str(progress.get("message") or "")
            reconnecting = message.startswith(("连接暂时中断", "正在重新连接"))
            job["activity"] = {
                "message": message.split("（活动进度")[0] if reconnecting else "正在处理，请保持应用开启",
                "reconnecting": reconnecting,
                "elapsed_seconds": progress.get("elapsed_seconds", 0),
            }
    if stored_report is not None:
        job["report"] = stored_report
    elif job.get("status") == "awaiting_manuscript_review":
        try:
            job["manuscript_review"] = load_manuscript_review(output)
        except (FileNotFoundError, ValueError):
            pass
    job["job_id"] = job_id
    job["can_retry"] = job.get("status") in {"failed", "cancelled"} and _retry_request(job_id) is not None
    return job


def _workbench_input(job_id: str) -> tuple[Path, Path, dict, int]:
    base = _job_dir(job_id)
    request = _read_json_object(base / "job-request.json") or {}
    if not request.get("workbench"):
        raise HTTPException(404, "剪辑工作台任务不存在。")
    output = _result_dir(job_id)
    if read_job(job_id)["status"] != "rough_ready":
        raise HTTPException(409, "建议剪点尚未就绪。")
    source = Path(request["video_path"]).resolve()
    if base not in source.parents or not source.is_file():
        raise HTTPException(404, "找不到口播原片。")
    probe = (_read_json_object(output / "input.json") or {}).get("source_probe") or {}
    duration = round(float(probe.get("format", {}).get("duration") or 0) * 1000)
    if duration <= 0:
        raise HTTPException(422, "口播原片没有有效时长。")
    return source, output, probe, duration


def _workbench_has_video(probe: dict) -> bool:
    return any(row.get("codec_type") == "video" and not row.get("disposition", {}).get("attached_pic")
               for row in probe.get("streams", []))


@app.get("/api/jobs/{job_id}/rough-cut")
def read_rough_cut(job_id: str) -> dict:
    source, output, probe, duration = _workbench_input(job_id)
    timeline = _read_json_object(output / "timeline" / "timeline.json") or {}
    segments = timeline.get("segments") or []
    if not segments:
        raise HTTPException(409, "建议剪点文件不完整，请重新分析。")
    cuts = []
    cursor = 0
    for segment in segments:
        start = min(duration, round(segment["start_ms"]))
        end = min(duration, round(segment["end_ms"]))
        if start > cursor:
            cuts.append({"startMs": cursor, "endMs": start})
        cursor = max(cursor, end)
    if duration > cursor:
        cuts.append({"startMs": cursor, "endMs": duration})
    return {"sourcePath": str(source), "durationMs": duration, "hasVideo": _workbench_has_video(probe), "cuts": cuts}


def _workbench_media(output: Path, media_id: str, has_video: bool) -> Path:
    if len(media_id) != 24 or any(char not in "0123456789abcdef" for char in media_id):
        raise HTTPException(422, "成片编号无效。")
    return output / "workbench" / (media_id + (".mp4" if has_video else ".wav"))


def _render_rough_cut(job_id: str, request: RoughCutRequest) -> dict:
    source, output, probe, duration = _workbench_input(job_id)
    if len(request.cuts) > 10000:
        raise HTTPException(422, "剪点数量超过上限。")
    keep = []
    cursor = 0.0
    for cut in request.cuts:
        if not cursor <= cut.start_ms < cut.end_ms <= duration:
            raise HTTPException(422, "黄色区间必须有时长、按时间排列且互不重叠。")
        if cut.start_ms > cursor:
            keep.append((cursor, cut.start_ms))
        cursor = cut.end_ms
    if duration > cursor:
        keep.append((cursor, duration))
    if not keep or sum(end - start for start, end in keep) < 100:
        raise HTTPException(422, "请至少保留 100 毫秒的口播素材。")
    media_id = hashlib.sha256(json.dumps(keep).encode()).hexdigest()[:24]
    has_video = _workbench_has_video(probe)
    target = _workbench_media(output, media_id, has_video)
    if not target.is_file():
        target.parent.mkdir(parents=True, exist_ok=True)
        write_json_atomic(
            target.with_suffix(".confirmed-segments.json"),
            {
                "media_id": media_id,
                "source_path": str(source),
                "segment_count": len(keep),
                "total_duration_ms": round(sum(end - start for start, end in keep), 3),
                "keep": [[start, end] for start, end in keep],
                "cuts": [{"startMs": cut.start_ms, "endMs": cut.end_ms} for cut in request.cuts],
            },
        )
        segments = [MediaSegment(str(i), "", start, end, "", "", "") for i, (start, end) in enumerate(keep)]
        pcm = extract_pcm(source, output / "audio" / "source-48k-stereo.wav")
        samples, _, _, _ = assemble_audio(pcm, segments, overlap_ms=0, use_room_tone=False, room_tone=pcm.samples[:0])
        wav = target.with_suffix(".building.wav")
        try:
            write_wav(wav, pcm.sample_rate, samples)
            if has_video:
                render_video(source, wav, segments, target, overlap_ms=0)
            else:
                os.replace(wav, target)
        finally:
            wav.unlink(missing_ok=True)
    return {"mediaId": media_id, "mediaPath": str(target), "hasVideo": has_video}


@app.post("/api/jobs/{job_id}/rough-cut/confirm")
async def confirm_rough_cut(job_id: str, request: RoughCutRequest) -> dict:
    try:
        return await asyncio.get_running_loop().run_in_executor(executor, _render_rough_cut, job_id, request)
    except (OSError, RuntimeError, ValueError) as exc:
        raise HTTPException(422, _public_job_error(str(exc))) from exc


def _transcribe_rough_cut(job_id: str, request: RoughTranscriptRequest) -> dict:
    _, output, probe, _ = _workbench_input(job_id)
    media = _workbench_media(output, request.media_id, _workbench_has_video(probe))
    if not media.is_file():
        raise HTTPException(404, "请先确认剪辑并生成口播成片。")
    if sum(map(len, request.units)) > MAX_SCRIPT_BYTES:
        raise HTTPException(422, "找不到可用于校对的原稿单元。")
    model = LocalFunASR(default_model_root())
    _, _, transcript = model.transcribe(media, output / "workbench" / request.media_id, cache=EditCache(WEB_RUNS))
    duration = round(float(ffprobe(media)["format"]["duration"]) * 1000)
    writer = ROOT.parent.parent / "文稿编辑器" / "src" / "narration-media-align.py"
    try:
        return runpy.run_path(str(writer))["build_alignment"](request.units, transcript, duration, preserve_chunks=True)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/api/jobs/{job_id}/rough-cut/transcribe")
async def transcribe_rough_cut(job_id: str, request: RoughTranscriptRequest) -> dict:
    try:
        return await asyncio.get_running_loop().run_in_executor(executor, _transcribe_rough_cut, job_id, request)
    except (OSError, RuntimeError, ValueError) as exc:
        raise HTTPException(422, _public_job_error(str(exc))) from exc


def _result_dir(job_id: str) -> Path:
    base = _job_dir(job_id)
    modern = base / "result"
    if modern.exists() or not (base / "report.json").is_file():
        return modern
    return base


def _job_dir(job_id: str) -> Path:
    root = WEB_RUNS.resolve()
    base = (root / job_id).resolve()
    if base.parent != root:
        raise HTTPException(404, "任务不存在")
    return base


def _timeline_lock(job_id: str) -> threading.RLock:
    with jobs_lock:
        return timeline_locks.setdefault(job_id, threading.RLock())


def _manuscript_review_lock(job_id: str) -> threading.RLock:
    with jobs_lock:
        return manuscript_review_locks.setdefault(job_id, threading.RLock())


def _timeline_playback_lock(job_id: str) -> threading.Lock:
    """Coalesce duplicate preview renders without blocking boundary saves."""

    with jobs_lock:
        return timeline_playback_locks.setdefault(job_id, threading.Lock())


def _timeline_http_error(exc: TimelineError) -> HTTPException:
    status = 409 if isinstance(exc, (TimelineConflict, TimelineRevisionConflict)) else 422
    return HTTPException(status, str(exc))


def _artifact(job_id: str, filename: str) -> Path:
    base = (WEB_RUNS / job_id).resolve()
    path = (_result_dir(job_id) / filename).resolve()
    if path != base and base not in path.parents or not path.is_file():
        raise HTTPException(404, "文件不存在")
    return path


@app.get("/api/jobs/{job_id}/video")
def job_video(job_id: str) -> FileResponse:
    report_path = _artifact(job_id, "report.json")
    report = json.loads(report_path.read_text(encoding="utf-8"))
    final_path = Path(report["final_video"]).resolve()
    base = (WEB_RUNS / job_id).resolve()
    if base not in final_path.parents or not final_path.is_file():
        raise HTTPException(404, "成片不存在")
    return FileResponse(final_path, media_type="video/mp4", filename=final_path.name)


@app.get("/api/jobs/{job_id}/report")
def job_report(job_id: str) -> FileResponse:
    return FileResponse(_artifact(job_id, "report.json"), media_type="application/json", filename="report.json")


@app.get("/api/jobs/{job_id}/generated-script")
def job_generated_script(job_id: str) -> FileResponse:
    report = json.loads(_artifact(job_id, "report.json").read_text(encoding="utf-8"))
    generated = report.get("generated_script") or {}
    path = Path(str(generated.get("path") or "")).resolve()
    base = (WEB_RUNS / job_id).resolve()
    if base not in path.parents or not path.is_file():
        raise HTTPException(404, "该任务没有自动生成原稿")
    return FileResponse(path, media_type="text/markdown; charset=utf-8", filename="自动生成正确原稿.md")


@app.get("/api/jobs/{job_id}/manuscript-review")
def job_manuscript_review(job_id: str) -> dict[str, Any]:
    try:
        with _manuscript_review_lock(job_id):
            return load_manuscript_review(_result_dir(job_id))
    except (FileNotFoundError, ManuscriptReviewError) as exc:
        raise HTTPException(409, "无稿文稿尚未准备完成") from exc


@app.put("/api/jobs/{job_id}/manuscript-review")
def update_job_manuscript_review(
    job_id: str, request: ManuscriptDraftRequest, summary: bool = False
) -> dict[str, Any]:
    try:
        with _manuscript_review_lock(job_id):
            draft = save_manuscript_draft(
                _result_dir(job_id),
                request.expected_revision,
                request.baseline_sha256,
                request.kept_character_ids,
                request.separators,
            )
            if summary:
                return {key: draft[key] for key in ("revision", "baseline_sha256", "state")}
            return draft
    except ManuscriptReviewConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except (FileNotFoundError, ManuscriptReviewError) as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/api/jobs/{job_id}/manuscript-review/approve")
def approve_job_manuscript_review(job_id: str, request: ManuscriptApproveRequest) -> dict[str, Any]:
    with _manuscript_review_lock(job_id):
        with jobs_lock:
            current = dict(jobs.get(job_id) or {})
        if not current:
            state = _read_json_object(_job_dir(job_id) / "job-state.json") or {}
            current = {
                **state,
                "job_dir": str(_job_dir(job_id)),
                "output_dir": str(_result_dir(job_id)),
                "script_source": "codex_generated_from_funasr",
            }
        if current.get("status") in {"queued", "running", "completed"}:
            approved_path = _result_dir(job_id) / "manuscript-review" / "approved.json"
            if approved_path.is_file():
                return json.loads(approved_path.read_text(encoding="utf-8"))
            raise HTTPException(409, "任务已进入后续剪辑，不能再次批准文稿")
        if current.get("status") != "awaiting_manuscript_review":
            raise HTTPException(409, "当前任务不在文稿确认阶段")
        try:
            approved = approve_manuscript(
                _result_dir(job_id),
                request.expected_revision,
                request.baseline_sha256,
                request.kept_character_ids,
                request.separators,
            )
        except ManuscriptReviewConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except (FileNotFoundError, ManuscriptReviewError) as exc:
            raise HTTPException(422, str(exc)) from exc
        with jobs_lock:
            cancel_event = job_cancel_events.setdefault(job_id, threading.Event())
            jobs[job_id] = {
                **current,
                "status": "queued",
                "error": "",
                "manuscript_review": approved,
            }
        write_json_atomic(
            _job_dir(job_id) / "job-state.json",
            {"status": "queued", "error": "", "approved_manuscript_revision": approved.get("revision")},
        )
        executor.submit(_continue_after_manuscript_review, job_id, approved, cancel_event)
        return approved


@app.get("/api/jobs/{job_id}/source")
def job_source(job_id: str) -> FileResponse:
    report_path = _result_dir(job_id) / "report.json"
    if report_path.is_file():
        report = json.loads(report_path.read_text(encoding="utf-8"))
        source = Path(str(report.get("source_video", ""))).resolve()
    else:
        input_payload = _read_json_object(_result_dir(job_id) / "input.json") or {}
        source = Path(str(input_payload.get("video_path", ""))).resolve()
    base = _job_dir(job_id)
    if base not in source.parents:
        raise HTTPException(404, "原片不属于当前任务")
    if not source.is_file():
        raise HTTPException(404, "原片不存在")
    media_type = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
    return FileResponse(source, media_type=media_type, headers={"Cache-Control": "private, max-age=3600"})


@app.get("/api/jobs/{job_id}/timeline")
def job_timeline(job_id: str) -> dict[str, Any]:
    output = _result_dir(job_id)
    if not (output / "report.json").is_file():
        raise HTTPException(409, "自动剪辑尚未完成")
    try:
        with _timeline_lock(job_id):
            return load_editable_timeline(output)
    except TimelineError as exc:
        raise _timeline_http_error(exc) from exc


@app.patch("/api/jobs/{job_id}/timeline")
def update_job_timeline(job_id: str, request: TimelineAdjustmentRequest) -> dict[str, Any]:
    output = _result_dir(job_id)
    try:
        with _timeline_lock(job_id):
            return adjust_boundary_operation(
                output,
                segment_id=request.segment_id,
                edge=request.edge,
                operation=request.operation,
                amount_ms=request.amount_ms,
                expected_revision=request.expected_revision,
            )
    except TimelineError as exc:
        raise _timeline_http_error(exc) from exc


@app.put("/api/jobs/{job_id}/timeline")
def replace_job_timeline(job_id: str, request: TimelineReplaceRequest) -> dict[str, Any]:
    output = _result_dir(job_id)
    try:
        with _timeline_lock(job_id):
            return replace_timeline_boundaries(
                output,
                boundaries=[item.model_dump() for item in request.segments],
                deleted_segment_ids=request.deleted_segment_ids,
                expected_revision=request.expected_revision,
            )
    except TimelineError as exc:
        raise _timeline_http_error(exc) from exc


@app.delete("/api/jobs/{job_id}/timeline/{segment_id}")
def delete_job_timeline_segment(
    job_id: str,
    segment_id: str,
    expected_revision: int | None = None,
) -> dict[str, Any]:
    output = _result_dir(job_id)
    try:
        with _timeline_lock(job_id):
            return delete_timeline_segment(
                output,
                segment_id=segment_id,
                expected_revision=expected_revision,
            )
    except TimelineError as exc:
        raise _timeline_http_error(exc) from exc


@app.post("/api/jobs/{job_id}/timeline/reset")
def reset_job_timeline(job_id: str) -> dict[str, Any]:
    output = _result_dir(job_id)
    try:
        with _timeline_lock(job_id):
            return reset_editable_timeline(output)
    except TimelineError as exc:
        raise _timeline_http_error(exc) from exc


@app.post("/api/jobs/{job_id}/timeline/preview")
def preview_job_timeline(job_id: str, request: TimelinePreviewRequest) -> dict[str, Any]:
    output = _result_dir(job_id)
    try:
        with _timeline_lock(job_id):
            snapshot = load_editable_timeline(output)
            if request.expected_revision is not None and int(request.expected_revision) != int(snapshot["revision"]):
                raise TimelineRevisionConflict(f"时间线已更新，请刷新后重试；当前版本为 {snapshot['revision']}")
        preview = render_boundary_preview(
            output,
            segment_id=request.segment_id,
            edge=request.edge,
            timeline_state=snapshot,
        )
    except TimelineError as exc:
        raise _timeline_http_error(exc) from exc
    preview["url"] = f"{EDITOR_PREFIX}/api/jobs/{job_id}/timeline/preview/{preview['filename']}?revision={preview['revision']}"
    return preview


@app.get("/api/jobs/{job_id}/timeline/preview/{filename}")
def job_timeline_preview_video(job_id: str, filename: str) -> FileResponse:
    preview_dir = (_result_dir(job_id) / "manual" / "previews").resolve()
    path = (preview_dir / filename).resolve()
    if path.parent != preview_dir or path.suffix.lower() != ".mp4" or not path.is_file():
        raise HTTPException(404, "边界试听不存在")
    return FileResponse(path, media_type="video/mp4", filename=path.name, headers={"Cache-Control": "no-store"})


@app.post("/api/jobs/{job_id}/timeline/playback")
def prepare_job_timeline_playback(job_id: str, request: TimelineRenderRequest) -> dict[str, Any]:
    output = _result_dir(job_id)
    try:
        with _timeline_lock(job_id):
            snapshot = load_editable_timeline(output)
            if request.expected_revision is not None and int(request.expected_revision) != int(snapshot["revision"]):
                raise TimelineRevisionConflict(f"时间线已更新，请刷新后重试；当前版本为 {snapshot['revision']}")
        if not bool(snapshot["summary"]["has_manual_changes"]):
            report = json.loads((output / "report.json").read_text(encoding="utf-8"))
            final_path = Path(str(report.get("final_video", ""))).resolve()
            if final_path.is_file():
                return {
                    "revision": snapshot["revision"],
                    "duration_seconds": float(report.get("final_duration_seconds", 0.0) or 0.0),
                    "cached": True,
                    "url": f"{EDITOR_PREFIX}/api/jobs/{job_id}/video?timeline_revision={snapshot['revision']}",
                }
        with _timeline_playback_lock(job_id):
            # A request can wait behind a previous preview render while a newer
            # boundary edit is saved. Re-read after acquiring the render lock so
            # an obsolete snapshot is never rendered and offered to the desktop.
            with _timeline_lock(job_id):
                locked_snapshot = load_editable_timeline(output)
                if int(locked_snapshot["revision"]) != int(snapshot["revision"]):
                    raise TimelineRevisionConflict(
                        f"时间线已更新，请重新准备连续主轨；当前版本为 {locked_snapshot['revision']}"
                    )
            playback = render_timeline_playback_preview(output, timeline_state=locked_snapshot)
            with _timeline_lock(job_id):
                current_snapshot = load_editable_timeline(output)
                if int(current_snapshot["revision"]) != int(locked_snapshot["revision"]):
                    raise TimelineRevisionConflict(
                        f"时间线已更新，请重新准备连续主轨；当前版本为 {current_snapshot['revision']}"
                    )
    except TimelineError as exc:
        raise _timeline_http_error(exc) from exc
    playback["url"] = f"{EDITOR_PREFIX}/api/jobs/{job_id}/timeline/playback/{playback['revision']}/{playback['filename']}"
    return playback


@app.get("/api/jobs/{job_id}/timeline/playback/{revision}/{filename}")
def job_timeline_playback_video(job_id: str, revision: int, filename: str) -> FileResponse:
    playback_dir = (_result_dir(job_id) / "manual" / "playback").resolve()
    expected_name = f"timeline-r{revision:04d}.mp4"
    path = (playback_dir / filename).resolve()
    if path.parent != playback_dir or filename != expected_name or not path.is_file():
        raise HTTPException(404, "连续时间线预览不存在")
    return FileResponse(path, media_type="video/mp4", filename=path.name, headers={"Cache-Control": "no-store"})


@app.post("/api/jobs/{job_id}/timeline/render")
def render_job_timeline(job_id: str, request: TimelineRenderRequest) -> dict[str, Any]:
    output = _result_dir(job_id)
    try:
        with _timeline_lock(job_id):
            snapshot = load_editable_timeline(output)
            if request.expected_revision is not None and int(request.expected_revision) != int(snapshot["revision"]):
                raise TimelineRevisionConflict(f"时间线已更新，请刷新后重试；当前版本为 {snapshot['revision']}")
        if not bool(snapshot["summary"]["has_manual_changes"]):
            report = json.loads((output / "report.json").read_text(encoding="utf-8"))
            final_path = Path(str(report.get("final_video", ""))).resolve()
            if final_path.is_file():
                return {
                    "status": "completed",
                    "revision": snapshot["revision"],
                    "changed_segment_count": 0,
                    "filename": final_path.name,
                    "duration_seconds": float(report.get("final_duration_seconds", 0.0) or 0.0),
                    "full_decode_ok": bool((report.get("qc") or {}).get("full_decode_ok", True)),
                    "url": f"{EDITOR_PREFIX}/api/jobs/{job_id}/video?timeline_revision={snapshot['revision']}",
                }
        rendered = render_refined_video(output, timeline_state=snapshot)
    except TimelineError as exc:
        raise _timeline_http_error(exc) from exc
    rendered["url"] = f"{EDITOR_PREFIX}/api/jobs/{job_id}/timeline/video/{rendered['revision']}"
    return rendered


@app.get("/api/jobs/{job_id}/timeline/video/{revision}")
def job_refined_video(job_id: str, revision: int) -> FileResponse:
    revision_dir = (_result_dir(job_id) / "manual" / f"revision-{revision:04d}").resolve()
    report_path = revision_dir / "manual-report.json"
    if not report_path.is_file():
        raise HTTPException(404, "人工精修成片不存在")
    manual_report = json.loads(report_path.read_text(encoding="utf-8"))
    path = Path(str(manual_report.get("video_path", ""))).resolve()
    manual_root = (_result_dir(job_id) / "manual").resolve()
    if manual_root not in path.parents or not path.is_file():
        raise HTTPException(404, "人工精修成片不存在")
    return FileResponse(path, media_type="video/mp4", filename=path.name, headers={"Cache-Control": "no-store"})
