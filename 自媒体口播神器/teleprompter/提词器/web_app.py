from __future__ import annotations

import atexit
import importlib.util
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles


APP_DIR = Path(__file__).resolve().parent
ROOT_DIR = APP_DIR.parent
STATIC_DIR = APP_DIR / "static"
FRONTEND_VERSION = "teleprompter-20261221-17"

from ..talkcut.config import (
    DEFAULT_HOST,
    DEFAULT_PORT,
    FUNASR_ASR_MODEL,
    MOUNT_PATH,
)
from ..talkcut.native_overlay import NativeOverlayManager
from ..talkcut.store import ProjectStore
from ..talkcut.teleprompter import TeleprompterPayload, load_draft, save_draft
from ..talkcut.teleprompter_files import (
    ArticleSelectRequest,
    TeleprompterFileError,
    select_article_dialog,
)
from ..talkcut.teleprompter_follow import (
    FollowPreloadRequest,
    FollowSeekRequest,
    FollowStartRequest,
    PROGRESS_CONTRACT_VERSION,
    TeleprompterFollowError,
    TeleprompterFollowService,
)


app = FastAPI(title="独立提示词念稿器", docs_url="/api/docs", redoc_url=None)
store = ProjectStore()
follow_service = TeleprompterFollowService()
overlay_manager = NativeOverlayManager(
    base_url=f"http://{DEFAULT_HOST}:{DEFAULT_PORT}{MOUNT_PATH}",
    log_filename="teleprompter-overlay.log",
)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.middleware("http")
async def disable_frontend_cache(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if (
        path.rstrip("/") in {"", MOUNT_PATH}
        or path.startswith("/static/")
        or path.startswith(f"{MOUNT_PATH}/static/")
    ):
        response.headers["Cache-Control"] = (
            "no-store, no-cache, must-revalidate, max-age=0"
        )
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response


def shutdown_teleprompter_services() -> None:
    try:
        follow_service.release_model()
    finally:
        shutdown = getattr(overlay_manager, "shutdown", None)
        if callable(shutdown):
            shutdown()
        else:
            overlay_manager.close()


app.router.add_event_handler("shutdown", shutdown_teleprompter_services)
atexit.register(shutdown_teleprompter_services)


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/ping", status_code=204, include_in_schema=False)
async def ping() -> Response:
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@app.get("/api/health")
def health() -> dict[str, Any]:
    required_packages = ("funasr", "torch", "soundfile", "sounddevice",
                         "onnxruntime", "kaldi_native_fbank")
    packages = {
        name: importlib.util.find_spec(name) is not None for name in required_packages
    }
    model_path = Path(FUNASR_ASR_MODEL)
    live = model_path.parent / "live"
    fast_installed = (
        packages["onnxruntime"] and packages["kaldi_native_fbank"]
        and (live / "paraformer.int8.ort").is_file() and (live / "fsmn.onnx").is_file()
        and (model_path / "tokens.json").is_file() and (model_path / "am.mvn").is_file()
        and (model_path.parent / "fsmn-vad/am.mvn").is_file()
    )
    original_installed = (
        packages["funasr"] and packages["torch"] and packages["soundfile"]
        and (model_path / "model.pt").is_file()
        and (model_path.parent / "fsmn-vad/model.pt").is_file()
    )
    installed = packages["sounddevice"] and (fast_installed or original_installed)
    current = follow_service.status()
    overlay_script_path = APP_DIR / "super_app_overlay.py"
    return {
        "app_name": "独立提示词念稿器",
        "ok": installed,
        "packages": packages,
        "fast_model_installed": fast_installed,
        "model_ready": current["model_ready"],
        "model_preload_state": current["model_preload_state"],
        "model_name": "FunASR Paraformer-large",
        "model_path": str(model_path),
        "voice_ready": (
            installed
            and (APP_DIR / "teleprompter_app.py").is_file()
            and (APP_DIR / "teleprompter_core.py").is_file()
        ),
        "native_overlay_ready": overlay_script_path.is_file(),
        "frontend_version": FRONTEND_VERSION,
        "progress_contract_version": PROGRESS_CONTRACT_VERSION,
        "draft_path": str(store.root_dir / "提词器草稿.json"),
    }


@app.get("/api/teleprompter/draft")
def get_draft() -> dict[str, Any]:
    return load_draft(store)


@app.put("/api/teleprompter/draft")
def put_draft(request: TeleprompterPayload) -> dict[str, Any]:
    try:
        return save_draft(
            store,
            script_text=request.script_text,
            settings=request.settings,
        )
    except TeleprompterFileError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/teleprompter/source/select")
def select_source(
    request: ArticleSelectRequest | None = None,
) -> dict[str, Any]:
    try:
        selected = select_article_dialog(request.initial_path if request else "", request.selected_path if request else "")
        if selected.get("cancelled"):
            return selected
        existing = load_draft(store)
        draft = save_draft(
            store,
            script_text=str(selected.get("script_text") or ""),
            settings={
                **dict(existing.get("settings") or {}),
                "article_source": selected.get("source"),
                "reading_annotations": selected.get("reading_annotations", {}),
            },
            save_linked_copy=False,
        )
        return {**selected, "draft": draft}
    except TeleprompterFileError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/teleprompter/devices")
def devices() -> dict[str, Any]:
    try:
        return follow_service.list_devices()
    except TeleprompterFollowError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.post("/api/teleprompter/follow/preload")
def preload_follow(request: FollowPreloadRequest, http_request: Request) -> dict[str, Any]:
    try:
        status = follow_service.preload(use_gpu=request.use_gpu)
        prewarm = getattr(overlay_manager, "prewarm", None)
        if callable(prewarm):
            prewarm(base_url=_external_base_url(http_request))
        return status
    except TeleprompterFollowError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.post("/api/teleprompter/follow/start")
def start_follow(request: FollowStartRequest) -> dict[str, Any]:
    try:
        script_text = (
            request.script_text
            if request.script_text is not None
            else load_draft(store)["script_text"]
        )
        return follow_service.start(
            script_text=script_text,
            device_id=request.device_id,
            device_index=request.device_index,
            device_name=request.device_name,
            use_gpu=request.use_gpu,
            match_characters=request.match_characters,
            start_index=request.start_index,
            line_chars=request.line_chars,
            font_size=request.font_size,
            line_height=request.line_height,
            overlay_scale=request.overlay_scale,
            focus_position=request.focus_position,
        )
    except (ValueError, TeleprompterFollowError) as exc:
        detail = str(exc)
        status = 409 if "已经在运行" in detail else 400
        raise HTTPException(status, detail) from exc


@app.post("/api/teleprompter/follow/stop")
def stop_follow() -> dict[str, Any]:
    return follow_service.stop()


@app.post("/api/teleprompter/follow/seek")
def seek_follow(request: FollowSeekRequest) -> dict[str, Any]:
    try:
        return follow_service.seek(index=request.index, direction=request.direction)
    except TeleprompterFollowError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/teleprompter/follow/status")
def follow_status() -> dict[str, Any]:
    return follow_service.status(overlay_status=overlay_manager.status())


@app.post("/api/teleprompter/overlay/open")
def open_overlay(request: Request) -> dict[str, Any]:
    try:
        return overlay_manager.open(base_url=_external_base_url(request))
    except (FileNotFoundError, OSError) as exc:
        raise HTTPException(503, str(exc)) from exc


@app.post("/api/teleprompter/overlay/recover")
def recover_overlay(request: Request) -> dict[str, Any]:
    try:
        return overlay_manager.recover(base_url=_external_base_url(request))
    except (FileNotFoundError, OSError) as exc:
        raise HTTPException(503, str(exc)) from exc


@app.post("/api/teleprompter/overlay/close")
def close_overlay() -> dict[str, Any]:
    return overlay_manager.close()


def _external_base_url(request: Request) -> str:
    return f"{request.url.scheme}://{request.url.netloc}{MOUNT_PATH}"


def create_standalone_app() -> FastAPI:
    """Development wrapper; production mounts ``app`` at ``MOUNT_PATH``."""

    root_app = FastAPI(title="自媒体口播神器 · 提词器开发入口")
    root_app.mount(MOUNT_PATH, app)

    @root_app.get("/", include_in_schema=False)
    def redirect_to_teleprompter() -> RedirectResponse:
        return RedirectResponse(f"{MOUNT_PATH}/")

    return root_app


def main() -> None:
    import uvicorn

    uvicorn.run(
        create_standalone_app(),
        host=DEFAULT_HOST,
        port=DEFAULT_PORT,
        log_level="info",
    )


if __name__ == "__main__":
    main()
