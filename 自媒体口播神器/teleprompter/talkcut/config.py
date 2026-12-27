from __future__ import annotations

import os
import shutil
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parent.parent
APP_ROOT = Path(os.getenv("SELF_MEDIA_APP_ROOT", ROOT_DIR.parent)).resolve()
DATA_DIR = Path(
    os.getenv(
        "SELF_MEDIA_TELEPROMPTER_DATA_DIR",
        APP_ROOT / "data" / "teleprompter",
    )
).resolve()
PROJECTS_DIR = DATA_DIR
OUTPUTS_DIR = DATA_DIR / "outputs"
MODELS_DIR = Path(
    os.getenv("SELF_MEDIA_MODELS_DIR", APP_ROOT / "models")
).resolve()
LOGS_DIR = DATA_DIR / "logs"

# Keep every downloaded model inside the project.
os.environ.setdefault("MODELSCOPE_CACHE", str(MODELS_DIR / "modelscope-cache"))
os.environ.setdefault("HF_HOME", str(MODELS_DIR / "huggingface-cache"))
os.environ.setdefault("TORCH_HOME", str(MODELS_DIR / "torch-cache"))

FFMPEG_BIN = os.getenv("TALKCUT_FFMPEG") or shutil.which("ffmpeg") or "ffmpeg"
FFPROBE_BIN = os.getenv("TALKCUT_FFPROBE") or shutil.which("ffprobe") or "ffprobe"

FUNASR_ASR_MODEL = os.getenv(
    "TALKCUT_FUNASR_ASR_MODEL",
    str(MODELS_DIR / "funasr" / "paraformer-vad-punc"),
)
FUNASR_VAD_MODEL = os.getenv(
    "TALKCUT_FUNASR_VAD_MODEL",
    str(MODELS_DIR / "funasr" / "fsmn-vad"),
)
FUNASR_PUNC_MODEL = os.getenv(
    "TALKCUT_FUNASR_PUNC_MODEL",
    str(MODELS_DIR / "funasr" / "ct-punc"),
)
QWEN_ALIGN_MODEL = os.getenv(
    "TALKCUT_QWEN_ALIGN_MODEL",
    str(MODELS_DIR / "qwen" / "Qwen3-ForcedAligner-0.6B"),
)

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = int(os.getenv("SELF_MEDIA_PORT", "17920"))
MOUNT_PATH = "/teleprompter"
APP_TITLE = "独立提示词念稿器"
