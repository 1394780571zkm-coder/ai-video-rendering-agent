from __future__ import annotations

import asyncio
import hmac
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field


APP_ROOT = Path(__file__).resolve().parent
DATA_ROOT = Path(os.getenv("SELF_MEDIA_DATA_ROOT") or APP_ROOT / "data")
SHELL_ROOT = APP_ROOT / "shell"
EDITOR_ROOT = APP_ROOT / "editor"
TELEPROMPTER_ROOT = APP_ROOT / "teleprompter"
MODEL_ROOT = APP_ROOT / "models" / "funasr"
FFMPEG_ROOT = APP_ROOT / "tools" / "ffmpeg" / "bin"
PORT = int(os.getenv("SELF_MEDIA_PORT", "17944"))
APP_BUILD_VERSION = "2026.08.14.1"


def _configure_local_runtime() -> None:
    for directory in (
        DATA_ROOT,
        DATA_ROOT / "editor-runs",
        DATA_ROOT / "teleprompter",
    ):
        directory.mkdir(parents=True, exist_ok=True)

    os.environ.setdefault("SELF_MEDIA_APP_ROOT", str(APP_ROOT))
    os.environ.setdefault("SELF_MEDIA_DATA_ROOT", str(DATA_ROOT))
    os.environ.setdefault("SELF_MEDIA_EDITOR_RUNS", str(DATA_ROOT / "editor-runs"))
    os.environ.setdefault("SELF_MEDIA_PORT", str(PORT))
    os.environ.setdefault("TALKCUT_FUNASR_ASR_MODEL", str(MODEL_ROOT / "paraformer-vad-punc"))
    os.environ.setdefault("TALKCUT_FUNASR_VAD_MODEL", str(MODEL_ROOT / "fsmn-vad"))
    os.environ.setdefault("TALKCUT_FUNASR_PUNC_MODEL", str(MODEL_ROOT / "ct-punc"))
    os.environ.setdefault("MODELSCOPE_CACHE", str(DATA_ROOT / "model-cache" / "modelscope"))
    os.environ.setdefault("HF_HOME", str(DATA_ROOT / "model-cache" / "huggingface"))
    os.environ.setdefault("TORCH_HOME", str(DATA_ROOT / "model-cache" / "torch"))
    if (FFMPEG_ROOT / "ffmpeg.exe").is_file():
        os.environ.setdefault("TALKCUT_FFMPEG", str(FFMPEG_ROOT / "ffmpeg.exe"))
        os.environ.setdefault("TALKCUT_FFPROBE", str(FFMPEG_ROOT / "ffprobe.exe"))
        path_parts = os.environ.get("PATH", "").split(os.pathsep)
        if str(FFMPEG_ROOT) not in path_parts:
            os.environ["PATH"] = str(FFMPEG_ROOT) + os.pathsep + os.environ.get("PATH", "")

    # Both migrated applications use short top-level imports internally.  Keep
    # their source roots explicit while the desktop shell owns the process.
    for source_root in (str(TELEPROMPTER_ROOT), str(EDITOR_ROOT), str(APP_ROOT)):
        if source_root not in sys.path:
            sys.path.insert(0, source_root)


_configure_local_runtime()

from editor import app as editor_backend  # noqa: E402
from editor import storage_cleanup  # noqa: E402
from teleprompter.提词器 import web_app as teleprompter_backend  # noqa: E402
from text_enhancement_api import (  # noqa: E402
    ProofreadRequest,
    ProofreadResponse,
    PolishRequest,
    PolishResponse,
    proofread_text,
    polish_text,
)


resource_transition_lock = asyncio.Lock()
desktop_closing = False
editor_requests_in_flight = 0
storage_cleaning = False


class StorageSelection(BaseModel):
    cache: bool = False
    jobs: list[str] = Field(default_factory=list, max_length=5000)


def require_storage_access(request: Request) -> None:
    token = os.getenv("SELF_MEDIA_STORAGE_TOKEN", "")
    if not token or not hmac.compare_digest(token.encode(), request.headers.get("x-storage-token", "").encode()):
        raise HTTPException(403, "仅工作台可以管理剪辑存储。")


def editor_is_busy() -> bool:
    if editor_requests_in_flight or storage_cleaning:
        return True
    with editor_backend.jobs_lock:
        return any(
            item.get("status") in {"queued", "running", "cancelling"}
            for item in editor_backend.jobs.values()
        )


def shutdown_services() -> None:
    teleprompter_backend.shutdown_teleprompter_services()
    if not editor_is_busy():
        editor_backend.executor.shutdown(wait=True, cancel_futures=False)


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    shutdown_services()


app = FastAPI(
    title="自媒体口播神器",
    docs_url=None,
    redoc_url=None,
    lifespan=lifespan,
)


@app.middleware("http")
async def coordinate_single_funasr_owner(request: Request, call_next):
    """Prevent video ASR and live microphone ASR from loading two models."""

    global editor_requests_in_flight
    path = request.url.path.rstrip("/")
    starts_editor = request.method == "POST" and path in {
        "/editor/api/jobs",
        "/editor/api/jobs/upload",
    }
    starts_editor = starts_editor or (
        request.method == "POST" and path.startswith("/editor/api/jobs/")
        and path.endswith(("/retry", "/manuscript-review/approve", "/rough-cut/confirm", "/rough-cut/transcribe"))
    )
    starts_voice = (
        request.method == "POST"
        and path in {
            "/teleprompter/api/teleprompter/follow/start",
            "/teleprompter/api/teleprompter/follow/preload",
        }
    )
    if (
        desktop_closing
        and path != "/api/desktop/shutdown"
        and request.method in {"POST", "PUT", "PATCH", "DELETE"}
    ):
        return JSONResponse(status_code=503, content={"detail": "工作台正在关闭。"})
    if path.startswith("/editor/api/"):
        if storage_cleaning:
            return JSONResponse(status_code=409, content={"detail": "正在清理剪辑存储，请稍后再试。"})
        editor_requests_in_flight += 1
        try:
            if starts_editor:
                async with resource_transition_lock:
                    await asyncio.to_thread(teleprompter_backend.follow_service.release_model)
                    return await call_next(request)
            return await call_next(request)
        finally:
            editor_requests_in_flight -= 1
    if starts_voice:
        async with resource_transition_lock:
            if editor_is_busy():
                return JSONResponse(
                    status_code=409,
                    content={
                        "detail": "视频正在剪辑并使用本地语音模型，请等待剪辑完成后再开始语音跟随。"
                    },
                )
            return await call_next(request)
    return await call_next(request)


@app.get("/")
def desktop_home() -> FileResponse:
    return FileResponse(
        SHELL_ROOT / "index.html",
        headers={"Cache-Control": "no-store, max-age=0", "Pragma": "no-cache"},
    )


@app.get("/api/desktop/status")
def desktop_status() -> dict[str, Any]:
    model_files = {
        name: (MODEL_ROOT / name / "model.pt").is_file()
        for name in ("paraformer-vad-punc", "fsmn-vad", "ct-punc")
    }
    voice_status = teleprompter_backend.follow_service.status(
        overlay_status=teleprompter_backend.overlay_manager.status()
    )
    return {
        "ok": all(model_files.values()),
        "app_name": "自媒体口播神器",
        "app_build_version": APP_BUILD_VERSION,
        "process_id": os.getpid(),
        "teleprompter_frontend_version": teleprompter_backend.FRONTEND_VERSION,
        "teleprompter_progress_contract_version": (
            teleprompter_backend.PROGRESS_CONTRACT_VERSION
        ),
        "local_only": True,
        "editor_busy": editor_is_busy(),
        "voice_running": bool(voice_status.get("running")),
        "voice_model_ready": bool(voice_status.get("model_ready")),
        "voice_model_preload_state": str(
            voice_status.get("model_preload_state") or "idle"
        ),
        "voice_model_device": str(voice_status.get("model_device") or ""),
        "overlay_running": bool(voice_status.get("overlay_running")),
        "model_root": str(MODEL_ROOT),
        "model_files": model_files,
        "ffmpeg_ready": (FFMPEG_ROOT / "ffmpeg.exe").is_file()
        and (FFMPEG_ROOT / "ffprobe.exe").is_file(),
    }


@app.get("/api/desktop/storage")
def desktop_storage(request: Request) -> dict[str, Any]:
    require_storage_access(request)
    if storage_cleaning:
        raise HTTPException(409, "正在清理，请稍后刷新。")
    with editor_backend.jobs_lock:
        live = {job_id: job.get("status") for job_id, job in editor_backend.jobs.items()}
    return storage_cleanup.inspect(editor_backend.WEB_RUNS, live)


@app.post("/api/desktop/storage")
async def clean_desktop_storage(request: Request, selection: StorageSelection) -> dict[str, Any]:
    global storage_cleaning
    require_storage_access(request)
    if any(not storage_cleanup.JOB_ID.fullmatch(job_id) for job_id in selection.jobs):
        raise HTTPException(400, "剪辑任务编号无效。")
    if editor_is_busy() or desktop_closing:
        raise HTTPException(409, "剪辑服务正在工作，请等当前任务结束后再清理。")
    storage_cleaning = True
    try:
        result = await asyncio.to_thread(
            storage_cleanup.clean, editor_backend.WEB_RUNS, selection.cache, selection.jobs
        )
        with editor_backend.jobs_lock:
            for job_id in result["removedJobs"]:
                editor_backend.jobs.pop(job_id, None)
                editor_backend.job_cancel_events.pop(job_id, None)
        return result
    finally:
        storage_cleaning = False


@app.post("/api/desktop/shutdown")
async def desktop_shutdown() -> dict[str, Any]:
    global desktop_closing
    async with resource_transition_lock:
        if editor_is_busy():
            return {"ok": False, "editor_busy": True}
        desktop_closing = True
        try:
            await asyncio.to_thread(teleprompter_backend.shutdown_teleprompter_services)
        except BaseException:
            desktop_closing = False
            raise
        return {"ok": True}


@app.post("/api/text/proofread", response_model=ProofreadResponse)
async def proofread_endpoint(request: ProofreadRequest) -> ProofreadResponse:
    """
    校对文本API端点

    检测文本中的错别字、语法错误、标点符号问题等
    """
    try:
        result = await asyncio.to_thread(proofread_text, request.text)
        return result
    except Exception as e:
        return ProofreadResponse(
            success=False,
            suggestions=[],
            totalIssues=0,
            message=f"校对失败: {str(e)}"
        )


@app.post("/api/text/polish", response_model=PolishResponse)
async def polish_endpoint(request: PolishRequest) -> PolishResponse:
    """
    润色文本API端点

    根据指定风格优化文本表达
    """
    try:
        result = await asyncio.to_thread(polish_text, request.text, request.style)
        return result
    except Exception as e:
        return PolishResponse(
            success=False,
            polishedText=request.text,
            changes=[],
            message=f"润色失败: {str(e)}"
        )


app.mount("/shell", StaticFiles(directory=SHELL_ROOT), name="shell")
app.mount("/editor", editor_backend.app, name="editor")
app.mount("/teleprompter", teleprompter_backend.app, name="teleprompter")
