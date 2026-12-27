from __future__ import annotations

import json
import logging
import os
import queue
import re
import gc
import subprocess
import sys
import threading
import time
import traceback
from contextlib import contextmanager
from math import gcd
from pathlib import Path
from typing import Any, Callable, Iterator

_OVERLAY_ONLY = os.getenv("SELF_MEDIA_OVERLAY_ONLY") == "1"

import tkinter as tk
from tkinter import font as tkfont
if not _OVERLAY_ONLY:
    from tkinter import filedialog, messagebox, ttk

# The transparent child never captures audio. Avoid loading NumPy and opening
# PortAudio in that process while the selected microphone is already in use.
if not _OVERLAY_ONLY:
    import numpy as np
    import sounddevice as sd

try:
    if not _OVERLAY_ONLY:
        from .live_asr import LiveParaformer
    else:
        LiveParaformer = object  # type: ignore[misc,assignment]
    from .teleprompter_core import (
        PromptTracker,
        build_cues,
        score_spoken_text,
        visible_line_span,
    )
except ImportError:  # Executed directly by the native overlay child process.
    if not _OVERLAY_ONLY:
        from live_asr import LiveParaformer
    else:
        LiveParaformer = object  # type: ignore[misc,assignment]
    from teleprompter_core import (
        PromptTracker,
        build_cues,
        score_spoken_text,
        visible_line_span,
    )


APP_DIR = Path(__file__).resolve().parent
PROJECT_DIR = APP_DIR.parent
APP_ROOT = Path(os.getenv("SELF_MEDIA_APP_ROOT", PROJECT_DIR.parent)).resolve()
DATA_DIR = Path(
    os.getenv(
        "SELF_MEDIA_TELEPROMPTER_DATA_DIR",
        APP_ROOT / "data" / "teleprompter",
    )
).resolve()
SESSION_PATH = DATA_DIR / "last_session.json"
LOG_PATH = DATA_DIR / "logs" / "teleprompter.log"
MODELS_DIR = Path(os.getenv("SELF_MEDIA_MODELS_DIR", APP_ROOT / "models")).resolve()
ASR_MODEL_PATH = MODELS_DIR / "funasr" / "paraformer-vad-punc"
VAD_MODEL_PATH = MODELS_DIR / "funasr" / "fsmn-vad"
SAMPLE_RATE = 16000
WINDOW_SECONDS = 3.6
HOP_SECONDS = 0.90
MINIMUM_AUDIO_SECONDS = 1.25
AUDIO_BLOCKSIZE = 400
MODEL_START_TIMEOUT_SECONDS = 300.0
MICROPHONE_START_TIMEOUT_SECONDS = 22.0
MICROPHONE_STOP_TIMEOUT_SECONDS = 5.0
PREVIOUS_RUN_HANDOFF_TIMEOUT_SECONDS = 5.0
MICROPHONE_CALLBACK_TIMEOUT_SECONDS = 3.0
MICROPHONE_OPEN_ATTEMPTS = 3
SPECTRUM_UI_INTERVAL_MS = 30
PREFERENCES_VERSION = 3

os.environ.setdefault("MODELSCOPE_CACHE", str(MODELS_DIR / "modelscope-cache"))
os.environ.setdefault("HF_HOME", str(MODELS_DIR / "huggingface-cache"))
os.environ.setdefault("TORCH_HOME", str(MODELS_DIR / "torch-cache"))

if not _OVERLAY_ONLY:
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(
        filename=LOG_PATH,
        level=logging.INFO,
        encoding="utf-8",
        format="%(asctime)s %(levelname)s %(message)s",
    )
LOGGER = logging.getLogger("teleprompter")
_portaudio_lock = threading.RLock()
_portaudio_streams = 0


def calculate_spectrum(samples: np.ndarray, bar_count: int = 28) -> tuple[list[float], float]:
    """Return log-frequency spectrum bars and a 0..1 microphone level."""

    if samples.size == 0:
        return [0.0] * bar_count, 0.0
    samples = np.asarray(samples, dtype=np.float32).reshape(-1)
    rms = float(np.sqrt(np.mean(np.square(samples), dtype=np.float64)))
    level_db = 20.0 * np.log10(max(rms, 1e-7))
    level = float(np.clip((level_db + 58.0) / 46.0, 0.0, 1.0))

    fft_size = min(2048, len(samples))
    if fft_size < 128:
        return [level] * bar_count, level
    windowed = samples[-fft_size:] * np.hanning(fft_size)
    magnitudes = np.abs(np.fft.rfft(windowed))
    frequencies = np.fft.rfftfreq(fft_size, 1.0 / SAMPLE_RATE)
    edges = np.geomspace(70.0, 7600.0, bar_count + 1)
    bars: list[float] = []
    for start, end in zip(edges[:-1], edges[1:]):
        selected = magnitudes[(frequencies >= start) & (frequencies < end)]
        magnitude = float(np.max(selected)) if selected.size else 0.0
        magnitude_db = 20.0 * np.log10(max(magnitude / max(fft_size, 1), 1e-8))
        bars.append(float(np.clip((magnitude_db + 72.0) / 58.0, 0.0, 1.0)))
    return bars, level


def extract_result_text(result: Any) -> str:
    if not result:
        return ""
    if isinstance(result, dict):
        result = [result]
    parts: list[str] = []
    for item in result:
        if isinstance(item, dict):
            text = str(item.get("text") or "").strip()
            if text:
                parts.append(text)
    # Paraformer separates Chinese tokens when punctuation is disabled.
    return re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])", "", "".join(parts))


def _refresh_portaudio_unlocked() -> None:
    # Reinitializing PortAudio invalidates its device indices and closes streams.
    if sys.platform == "win32" and not _portaudio_streams:
        if sd._initialized:
            sd._terminate()
        sd._initialize()


@contextmanager
def _portaudio_stream_slot(*, refresh: bool = False) -> Iterator[None]:
    global _portaudio_streams
    with _portaudio_lock:
        if refresh:
            _refresh_portaudio_unlocked()
        _portaudio_streams += 1
    try:
        yield
    finally:
        with _portaudio_lock:
            _portaudio_streams -= 1


def _input_sample_rate(index: int, info: dict[str, Any]) -> int:
    native_rate = round(float(info["default_samplerate"]))
    try:
        sd.check_input_settings(device=index, channels=1, samplerate=SAMPLE_RATE, dtype="float32")
        return SAMPLE_RATE
    except sd.PortAudioError:
        if native_rate == SAMPLE_RATE:
            raise
    sd.check_input_settings(device=index, channels=1, samplerate=native_rate, dtype="float32")
    return native_rate


def input_device_snapshot(*, refresh: bool = False) -> tuple[list[tuple[int, str]], int | None]:
    with _portaudio_lock:
        if refresh:
            _refresh_portaudio_unlocked()
        return list_input_devices(), default_input_device_index()


def list_input_devices() -> list[tuple[int, str]]:
    devices: list[tuple[int, str]] = []
    seen: set[str] = set()
    for index, info in enumerate(sd.query_devices()):
        if int(info.get("max_input_channels", 0)) < 1:
            continue
        name = str(info.get("name") or f"输入设备 {index}").strip()
        # Windows commonly exposes the same microphone through several host APIs.
        key = name.casefold()
        if key in seen:
            continue
        try:
            _input_sample_rate(index, info)
        except Exception:
            continue
        seen.add(key)
        devices.append((index, name))
    return devices


def find_saved_device_position(
    devices: list[tuple[int, str]],
    saved_name: str,
    saved_index: int | None,
) -> int | None:
    """Restore by stable device name first, with numeric index only as a fallback."""

    normalized_name = saved_name.strip().casefold()
    if normalized_name:
        for position, (_, name) in enumerate(devices):
            if name.strip().casefold() == normalized_name:
                return position
    if saved_index is not None:
        for position, (device_index, _) in enumerate(devices):
            if device_index == saved_index:
                return position
    return None


def default_input_device_index() -> int | None:
    try:
        index = int(sd.default.device[0])
    except (TypeError, ValueError, IndexError):
        return None
    return index if index >= 0 else None


def read_article_file(path: Path) -> tuple[str, str]:
    """Read a TXT/Markdown file while remembering a safe write-back encoding."""

    raw = path.read_bytes()
    if raw.startswith(b"\xef\xbb\xbf"):
        text, encoding = raw.decode("utf-8-sig"), "utf-8-sig"
    else:
        try:
            text, encoding = raw.decode("utf-8"), "utf-8"
        except UnicodeDecodeError:
            text, encoding = raw.decode("gb18030"), "gb18030"

    # Tk uses \n internally. Collapse both normal Windows CRLF and any repeated
    # carriage return left by an older write-back into one stable line break.
    while "\r\r\n" in text:
        text = text.replace("\r\r\n", "\r\n")
    return text.replace("\r\n", "\n").replace("\r", "\n"), encoding


def write_article_file(path: Path, text: str, encoding: str) -> None:
    """Replace the linked article atomically so an interrupted save cannot truncate it."""

    temporary_path = path.with_name(
        f".{path.name}.{os.getpid()}.talkcut-saving"
    )
    try:
        temporary_path.write_text(text, encoding=encoding)
        os.replace(temporary_path, path)
    finally:
        try:
            temporary_path.unlink(missing_ok=True)
        except OSError:
            pass


def preserve_prompt_index(
    old_cues: list[str],
    old_index: int,
    new_cues: list[str],
) -> int:
    """Keep the reader on the same text when an earlier paragraph is edited."""

    if not new_cues:
        return 0
    if not old_cues:
        return min(max(0, old_index), len(new_cues) - 1)

    old_index = min(max(0, old_index), len(old_cues) - 1)
    target = old_cues[old_index]
    exact_matches = [
        index for index, cue in enumerate(new_cues) if cue == target
    ]
    if exact_matches:
        return min(exact_matches, key=lambda index: abs(index - old_index))

    scored_matches = [
        (index, score_spoken_text(target, cue))
        for index, cue in enumerate(new_cues)
    ]
    best_index, best_score = max(
        scored_matches,
        key=lambda item: (
            item[1].score,
            item[1].coverage,
            -abs(item[0] - old_index),
        ),
    )
    if best_score.score >= 0.45:
        return best_index
    return min(old_index, len(new_cues) - 1)


class SpeechFollower:
    def __init__(
        self,
        on_status: Callable[[str], None],
        on_text: Callable[[str], None],
        on_error: Callable[[str], None],
        on_spectrum: Callable[[list[float], float], None],
        on_ready: Callable[[str], None],
    ) -> None:
        self.on_status = on_status
        self.on_text = on_text
        self.on_error = on_error
        self.on_spectrum = on_spectrum
        self.on_ready = on_ready
        self._model: Any = None
        self._gpu_model: Any = None
        self._gpu_thread: threading.Thread | None = None
        self._gpu_error = ""
        self._model_device = ""
        self._model_lock = threading.Lock()
        self._preload_lock = threading.Lock()
        self._preload_use_gpu: bool | None = None
        self._preload_thread: threading.Thread | None = None
        self._preload_cancelled = threading.Event()
        self._preload_error = ""
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._lifecycle_lock = threading.Lock()
        self._startup_event: threading.Event | None = None
        self._startup_error = ""
        self._stream_lock = threading.Lock()
        self._stream: sd.InputStream | None = None
        self._aborted_streams: set[int] = set()

    @property
    def running(self) -> bool:
        return bool(
            self._thread and self._thread.is_alive()
            and self._startup_event and self._startup_event.is_set()
            and not self._stop_event.is_set() and not self._startup_error
        )

    def start(
        self,
        device_index: int,
        use_gpu: bool,
        device_name: str = "",
    ) -> None:
        # A recognition call can still be returning when the user presses Stop
        # and immediately presses Start again.  The old implementation silently
        # ignored that second Start while the old thread was alive, which made
        # the UI briefly look active and then fall back to "stopped".  Serialize
        # the hand-off and do not report success until PortAudio has delivered
        # the first block from the selected endpoint.
        with self._lifecycle_lock:
            previous_thread = self._thread
            previous_stop = self._stop_event
            if previous_thread is not None and previous_thread.is_alive():
                if not previous_stop.is_set():
                    raise RuntimeError("语音跟随已经在运行。")
                self._abort_active_stream()
                previous_thread.join(timeout=PREVIOUS_RUN_HANDOFF_TIMEOUT_SECONDS)
                if previous_thread.is_alive():
                    with self._stream_lock:
                        stream_still_held = self._stream is not None
                    if stream_still_held:
                        raise RuntimeError(
                            "上一次语音识别仍在停止，请稍候再试。"
                        )
                    LOGGER.warning(
                        "Detaching slow post-stream cleanup thread so a fresh run can start"
                    )

            stop_event = threading.Event()
            model_event = threading.Event()
            startup_event = threading.Event()
            self._stop_event = stop_event
            self._startup_event = startup_event
            self._startup_error = ""
            thread = threading.Thread(
                target=self._run,
                args=(
                    device_index,
                    use_gpu,
                    device_name,
                    stop_event,
                    model_event,
                    startup_event,
                ),
                name="teleprompter-speech-follower",
                daemon=True,
            )
            self._thread = thread
            thread.start()

        # A cold import can take longer than opening the audio device. The
        # listener can leave its wait without killing the shared model loader.
        prepared = model_event.wait(timeout=MODEL_START_TIMEOUT_SECONDS)
        if not prepared or not startup_event.wait(timeout=MICROPHONE_START_TIMEOUT_SECONDS):
            stop_event.set()
            self._abort_active_stream()
            thread.join(timeout=MICROPHONE_STOP_TIMEOUT_SECONDS)
            if not prepared:
                raise RuntimeError("模型加载超时，仍在后台预热，就绪后可重新开始。")
            raise RuntimeError("麦克风启动超时，已自动取消本次启动，请重试。")
        if stop_event.is_set():
            raise RuntimeError("语音跟随启动已取消。")
        if self._startup_error:
            raise RuntimeError(self._startup_error)
        if not thread.is_alive():
            raise RuntimeError("麦克风启动后意外停止，请重试。")

    def stop(self) -> None:
        with self._lifecycle_lock:
            self._stop_event.set()
            self._abort_active_stream()
            thread = self._thread
        if (
            thread is not None
            and thread.is_alive()
            and thread is not threading.current_thread()
        ):
            thread.join(timeout=MICROPHONE_STOP_TIMEOUT_SECONDS)

    def _abort_active_stream(self) -> None:
        """Wake PortAudio promptly so a following Start cannot race the old run."""

        with self._stream_lock:
            stream = self._stream
            if stream is not None and id(stream) not in self._aborted_streams:
                self._aborted_streams.add(id(stream))
                try:
                    stream.abort()
                except Exception:
                    LOGGER.debug("Could not abort microphone stream", exc_info=True)

    def unload(self) -> None:
        """Stop listening and release the local model before video transcription."""

        self._preload_cancelled.set()
        self.stop()
        thread = self._thread
        if (
            thread is not None
            and thread.is_alive()
            and thread is not threading.current_thread()
        ):
            thread.join(timeout=2.5)
        with self._model_lock:
            had_cuda = self._model_device == "cuda"
            self._model = None
            self._gpu_model = None
            self._gpu_error = ""
            self._model_device = ""
            self._preload_error = ""
        if not had_cuda:
            return
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass

    @property
    def model_ready(self) -> bool:
        return self._model is not None

    @property
    def model_device(self) -> str:
        return self._model_device

    @property
    def gpu_status(self) -> str:
        if self._model_device == "cuda" or not self._preload_use_gpu:
            return ""
        if self._gpu_error:
            return self._gpu_error
        if self._gpu_thread and self._gpu_thread.is_alive():
            return "显卡加速准备中"
        return ""

    @property
    def preload_running(self) -> bool:
        return bool(
            self._preload_thread and self._preload_thread.is_alive()
            and not self._preload_cancelled.is_set()
        )

    @property
    def preload_error(self) -> str:
        return self._preload_error

    def preload(self, use_gpu: bool) -> None:
        with self._preload_lock:
            if self._preload_thread and self._preload_thread.is_alive():
                return
            if self.model_ready and self._preload_use_gpu == use_gpu:
                return
            if isinstance(self._model, LiveParaformer):
                self._preload_use_gpu = use_gpu
                self._gpu_error = ""
                if not use_gpu:
                    self._gpu_model = None
                    self._model_device = "cpu"
                return
            self._preload_cancelled.clear()
            self._preload_error = ""
            self._preload_use_gpu = use_gpu
            self._preload_thread = threading.Thread(
                target=self._prepare_model,
                args=(use_gpu,),
                name="teleprompter-model-preload",
                daemon=True,
            )
            self._preload_thread.start()

    def _prepare_model(self, use_gpu: bool) -> None:
        started = time.monotonic()
        try:
            self.on_status("正在初始化本地语音引擎…")
            model = self._load_model(use_gpu=use_gpu)
            with self._model_lock:
                if self._preload_cancelled.is_set():
                    return
                self._model = model
                if isinstance(model, LiveParaformer):
                    self._model_device = "cpu"
                LOGGER.info(
                    "Paraformer ready on %s in %.2fs",
                    self._model_device, time.monotonic() - started,
                )
                self.on_ready(self._model_device)
        except Exception as exc:
            if self._preload_cancelled.is_set():
                return
            self._preload_error = "".join(traceback.format_exception_only(type(exc), exc)).strip()
            LOGGER.exception("Model preparation failed")
            self.on_status("本地语音模型预热失败，点击开始可重试")

    def _wait_for_model(self, use_gpu: bool, stop_event: threading.Event) -> Any:
        # Stop only cancels this listener. A retry shares the original preload.
        while not stop_event.is_set():
            self.preload(use_gpu)
            loader = self._preload_thread
            assert loader is not None
            while loader.is_alive():
                if stop_event.wait(0.05):
                    return None
            if self._preload_cancelled.is_set() or self._preload_use_gpu != use_gpu:
                continue
            if self._preload_error:
                raise RuntimeError(self._preload_error)
            return self._model
        return None

    def _load_model(self, use_gpu: bool) -> Any:
        live = ASR_MODEL_PATH.parent / "live"
        if (live / "paraformer.int8.ort").is_file() and (live / "fsmn.onnx").is_file():
            self.on_status("正在加载本地快速识别模型…")
            try:
                model = LiveParaformer(ASR_MODEL_PATH, VAD_MODEL_PATH)
                warmup = getattr(model, "warmup", None)
                if callable(warmup):
                    warmup()
                else:
                    model.recognize(np.zeros(SAMPLE_RATE, dtype=np.float32))
                return model
            except Exception:
                LOGGER.exception("Fast Paraformer unavailable, falling back to FunASR")
                self.on_status("快速识别组件不可用，正在加载原版模型…")
        return self._load_original_model(use_gpu)

    def _load_original_model(self, use_gpu: bool) -> Any:
        import torch

        if self._preload_cancelled.is_set():
            return None
        requested_device = "cuda" if use_gpu and torch.cuda.is_available() else "cpu"
        with self._model_lock:
            if self._preload_cancelled.is_set():
                return None
            if self._model is not None and self._model_device == requested_device:
                return self._model
            self._model = None
            self._model_device = ""
            # Matching strips punctuation. Keep the separate punctuation
            # model for video transcription only.
            for model_path in (ASR_MODEL_PATH, VAD_MODEL_PATH):
                if not (model_path / "model.pt").is_file():
                    raise FileNotFoundError(f"缺少本地模型：{model_path}")

        self.on_status("正在加载本地识别组件…")
        from funasr import AutoModel

        with self._model_lock:
            for device in (("cuda", "cpu") if requested_device == "cuda" else ("cpu",)):
                if self._preload_cancelled.is_set():
                    return None
                self.on_status(f"正在加载本地 Paraformer（{device.upper()}）…")
                try:
                    model = AutoModel(
                        model=str(ASR_MODEL_PATH),
                        vad_model=str(VAD_MODEL_PATH),
                        device=device,
                        disable_update=True,
                        disable_pbar=True,
                    )
                    self._recognize(model, np.zeros(SAMPLE_RATE, dtype=np.float32))
                except (RuntimeError, OSError) as exc:
                    if device != "cuda" or not any(
                        token in str(exc).lower()
                        for token in ("cuda", "cudnn", "cublas", "out of memory")
                    ):
                        raise
                    LOGGER.warning("GPU unavailable, retrying on CPU", exc_info=True)
                    self.on_status("显卡暂不可用，正在改用 CPU…")
                    model = None
                    continue
                self._model_device = device
                return model

    def _start_acceleration(self, model: Any) -> None:
        if not isinstance(model, LiveParaformer) or self._gpu_model is not None:
            return
        # Real bundled INT8 ONNX LiveParaformer already finishes 3.6s windows in ~90ms;
        # loading multi-GB PyTorch/FunASR CUDA weights in-process stalls the GIL and disk for ~60s.
        if getattr(model, "fast_local_ready", False):
            return
        if self._gpu_thread and self._gpu_thread.is_alive():
            return
        self._gpu_error = ""
        self._gpu_thread = threading.Thread(
            target=self._prepare_acceleration, args=(model,),
            name="teleprompter-cuda", daemon=True,
        )
        self._gpu_thread.start()

    def _prepare_acceleration(self, owner: Any) -> None:
        def wanted() -> bool:
            return (self._model is owner and self._preload_use_gpu
                    and not self._preload_cancelled.is_set())

        try:
            # Don't import several GB of CUDA libraries on a busy or CPU-only PC.
            result = subprocess.run(
                ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits", "-i", "0"],
                capture_output=True, timeout=3, check=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if not wanted():
                return
            if int(result.stdout.strip()) < 1800:
                self._gpu_error = "显存不足，继续使用 CPU"
                return
            import torch
            if not wanted():
                return
            if not torch.cuda.is_available():
                self._gpu_error = "显卡暂不可用，继续使用 CPU"
                return
            from funasr import AutoModel

            if not wanted():
                return
            accelerated = AutoModel(
                model=str(ASR_MODEL_PATH), vad_model=str(VAD_MODEL_PATH),
                device="cuda", disable_update=True, disable_pbar=True,
            )
            self._recognize(accelerated, np.zeros(SAMPLE_RATE, dtype=np.float32))
            # Only lock briefly to commit the warmed model so release_model never blocks.
            with self._model_lock:
                if wanted():
                    self._gpu_model = accelerated
                    self._model_device = "cuda"
                    LOGGER.info("Live Paraformer switched to CUDA")
        except Exception:
            if wanted():
                LOGGER.warning("CUDA acceleration unavailable, keeping live CPU model", exc_info=True)
                self._gpu_error = "显卡暂不可用，继续使用 CPU"

    def _recognize(self, model: Any, audio: np.ndarray) -> str:
        if isinstance(model, LiveParaformer):
            accelerated = self._gpu_model
            if accelerated is not None:
                try:
                    return self._recognize(accelerated, audio)
                except Exception:
                    LOGGER.exception("CUDA inference failed, retrying this window on CPU")
                    self._gpu_model = None
                    self._model_device = "cpu"
                    self._gpu_error = "显卡识别失败，已切换到 CPU"
            return extract_result_text({"text": model.recognize(audio)})
        try:
            result = model.generate(
                input=audio,
                fs=SAMPLE_RATE,
                batch_size_s=60,
                merge_vad=True,
                disable_pbar=True,
            )
        except TypeError:
            result = model.generate(
                input=audio,
                fs=SAMPLE_RATE,
                batch_size_s=60,
                disable_pbar=True,
            )
        return extract_result_text(result)

    def _run(
        self,
        device_index: int,
        use_gpu: bool,
        device_name: str,
        stop_event: threading.Event,
        model_event: threading.Event,
        startup_event: threading.Event,
    ) -> None:
        audio_queue: queue.Queue[np.ndarray] = queue.Queue(maxsize=80)
        first_audio_event = threading.Event()
        last_callback_at = [0.0]

        def emit_status(msg: str) -> None:
            if not stop_event.is_set() and self._thread is threading.current_thread():
                self.on_status(msg)

        def audio_callback(
            indata: np.ndarray,
            frames: int,
            callback_time: Any,
            status: sd.CallbackFlags,
        ) -> None:
            del frames, callback_time
            if stop_event.is_set():
                return
            last_callback_at[0] = time.monotonic()
            first_audio_event.set()
            if status.input_overflow:
                emit_status("麦克风数据一度过载，正在继续监听…")
            bars, level = calculate_spectrum(indata[:, 0])
            if not stop_event.is_set() and self._thread is threading.current_thread():
                self.on_spectrum(bars, level)
            try:
                audio_queue.put_nowait(indata[:, 0].copy())
            except queue.Full:
                try:
                    audio_queue.get_nowait()
                    audio_queue.put_nowait(indata[:, 0].copy())
                except queue.Empty:
                    pass

        try:
            if self.preload_running:
                emit_status("正在等待语音模型预热完成…")
            model = self._wait_for_model(use_gpu, stop_event)
            if stop_event.is_set():
                return
            model_event.set()
            stream_interruptions = 0

            while not stop_event.is_set():
                emit_status(
                    "正在重新连接麦克风…"
                    if stream_interruptions
                    else "正在打开麦克风…"
                )
                LOGGER.info(
                    "Opening microphone device=%s sample_rate=%s",
                    device_index,
                    SAMPLE_RATE,
                )
                while not audio_queue.empty():
                    audio_queue.get_nowait()
                need_refresh = stream_interruptions > 0 or not self._device_visible_without_refresh(
                    device_index,
                    device_name,
                )
                with _portaudio_stream_slot(refresh=need_refresh):
                    stream, sample_rate = self._open_microphone_stream(
                        device_index=device_index,
                        device_name=device_name,
                        callback=audio_callback,
                        stop_event=stop_event,
                        first_audio_event=first_audio_event,
                    )
                    window_samples = int(sample_rate * WINDOW_SECONDS)
                    hop_samples = int(sample_rate * HOP_SECONDS)
                    minimum_samples = int(sample_rate * MINIMUM_AUDIO_SECONDS)
                    with self._stream_lock:
                        self._stream = stream
                    try:
                        emit_status("正在聆听；请从当前高亮文字开始朗读")
                        if not startup_event.is_set():
                            startup_event.set()
                            if use_gpu:
                                self._start_acceleration(model)
                        audio_buffer = np.empty(0, dtype=np.float32)
                        samples_since_run = 0
                        while not stop_event.is_set():
                            try:
                                block = audio_queue.get(timeout=0.2)
                            except queue.Empty:
                                if (
                                    last_callback_at[0]
                                    and time.monotonic() - last_callback_at[0]
                                    > MICROPHONE_CALLBACK_TIMEOUT_SECONDS
                                ):
                                    raise RuntimeError("麦克风数据流已中断")
                                continue
                            audio_buffer = np.concatenate((audio_buffer, block))
                            if len(audio_buffer) > window_samples:
                                audio_buffer = audio_buffer[-window_samples:]
                            samples_since_run += len(block)
                            if (
                                len(audio_buffer) < minimum_samples
                                or samples_since_run < hop_samples
                            ):
                                continue
                            samples_since_run = 0
                            rms = float(
                                np.sqrt(
                                    np.mean(np.square(audio_buffer), dtype=np.float64)
                                )
                            )
                            if rms < 0.003:
                                emit_status("麦克风已接入；正在等待清晰人声")
                                continue
                            emit_status("已收到人声；正在识别最近内容…")
                            audio = audio_buffer.copy()
                            if sample_rate != SAMPLE_RATE:
                                from scipy.signal import resample_poly

                                divisor = gcd(sample_rate, SAMPLE_RATE)
                                audio = resample_poly(
                                    audio, SAMPLE_RATE // divisor, sample_rate // divisor,
                                )
                            text = self._recognize(model, audio)
                            if stop_event.is_set():
                                break
                            if text:
                                LOGGER.info("ASR text: %s", text)
                                if self._thread is threading.current_thread():
                                    self.on_text(text)
                                emit_status("正在聆听并自动对齐…")
                            else:
                                LOGGER.info("ASR returned empty text rms=%.5f", rms)
                                emit_status(
                                    "已收到声音，但本轮没有识别出文字；请继续朗读"
                                )
                    except RuntimeError as exc:
                        if stop_event.is_set() or str(exc) != "麦克风数据流已中断":
                            raise
                        stream_interruptions += 1
                        LOGGER.warning(
                            "Microphone stream interrupted; reconnecting attempt=%s",
                            stream_interruptions,
                        )
                        emit_status("麦克风数据流中断，正在自动重连…")
                    finally:
                        with self._stream_lock:
                            if self._stream is stream:
                                self._stream = None
                            already_aborted = id(stream) in self._aborted_streams
                            self._aborted_streams.discard(id(stream))
                            try:
                                if not already_aborted:
                                    if stop_event.is_set():
                                        stream.abort()
                                    else:
                                        stream.stop()
                            except Exception:
                                pass
                            finally:
                                try:
                                    stream.close()
                                except Exception:
                                    LOGGER.debug(
                                        "Could not close microphone stream",
                                        exc_info=True,
                                    )
        except Exception as exc:
            if stop_event.is_set():
                return
            detail = "".join(traceback.format_exception_only(type(exc), exc)).strip()
            self._startup_error = detail
            startup_event.set()
            LOGGER.exception("Speech follower failed")
            if self._thread is threading.current_thread():
                self.on_error(detail)
        finally:
            model_event.set()
            startup_event.set()
            with self._stream_lock:
                if self._thread is threading.current_thread():
                    self._stream = None
            if self._thread is threading.current_thread():
                self.on_spectrum([0.0] * 28, 0.0)
                if stop_event.is_set():
                    self.on_status("语音跟随已停止")

    @staticmethod
    def _device_visible_without_refresh(device_index: int, device_name: str) -> bool:
        try:
            devices = sd.query_devices()
        except Exception:
            return False
        normalized_name = str(device_name or "").strip().casefold()
        for idx, info in enumerate(devices):
            if int(info.get("max_input_channels", 0)) <= 0:
                continue
            if normalized_name:
                label = str(info.get("name") or f"输入设备 {idx}").strip().casefold()
                if label == normalized_name:
                    return True
            elif idx == device_index:
                return True
        return False

    def _open_microphone_stream(
        self,
        *,
        device_index: int,
        device_name: str,
        callback: Callable[..., None],
        stop_event: threading.Event,
        first_audio_event: threading.Event,
    ) -> tuple[sd.InputStream, int]:
        """Open and verify the chosen endpoint, retrying transient Windows errors."""

        last_error: Exception | None = None
        normalized_name = str(device_name or "").strip().casefold()
        for attempt in range(1, MICROPHONE_OPEN_ATTEMPTS + 1):
            if stop_event.is_set():
                raise RuntimeError("麦克风启动已取消。")

            devices = sd.query_devices()
            candidates = [
                index for index, info in enumerate(devices)
                if int(info.get("max_input_channels", 0)) > 0
            ]
            if normalized_name:
                candidates = [
                    index for index in candidates
                    if str(devices[index].get("name") or f"输入设备 {index}").strip().casefold()
                    == normalized_name
                ]
            else:
                candidates = [device_index] if device_index in candidates else []
            candidates.sort(key=lambda index: index != device_index)
            if not candidates:
                last_error = RuntimeError(f"找不到所选麦克风：{device_name or device_index}")

            for candidate in candidates:
                if stop_event.is_set():
                    raise RuntimeError("麦克风启动已取消。")
                stream: sd.InputStream | None = None
                first_audio_event.clear()
                try:
                    sample_rate = _input_sample_rate(candidate, devices[candidate])
                    stream = sd.InputStream(
                        device=candidate,
                        channels=1,
                        samplerate=sample_rate,
                        dtype="float32",
                        blocksize=round(AUDIO_BLOCKSIZE * sample_rate / SAMPLE_RATE),
                        callback=callback,
                    )
                    stream.start()
                    deadline = time.monotonic() + 1.25
                    while not first_audio_event.wait(timeout=0.05):
                        if stop_event.is_set():
                            raise RuntimeError("麦克风启动已取消。")
                        if time.monotonic() >= deadline:
                            raise RuntimeError("麦克风已打开，但没有返回音频数据")
                    LOGGER.info(
                        "Microphone stream started device=%s requested_device=%s attempt=%s rate=%s",
                        candidate,
                        device_index,
                        attempt,
                        sample_rate,
                    )
                    return stream, sample_rate
                except Exception as exc:
                    last_error = exc
                    LOGGER.warning(
                        "Microphone endpoint %s failed attempt=%s: %s",
                        candidate,
                        attempt,
                        exc,
                    )
                    if stream is not None:
                        try:
                            stream.abort()
                        except Exception:
                            pass
                        try:
                            stream.close()
                        except Exception:
                            LOGGER.exception(
                                "Could not close failed microphone endpoint"
                            )

            if attempt < MICROPHONE_OPEN_ATTEMPTS:
                self.on_status(
                    f"麦克风暂时未响应，正在自动重试（{attempt + 1}/"
                    f"{MICROPHONE_OPEN_ATTEMPTS}）…"
                )
                stop_event.wait(0.2 * attempt)

        if last_error is not None:
            raise RuntimeError(f"无法启动所选麦克风：{last_error}") from last_error
        raise RuntimeError("没有可打开的麦克风输入端")


class MicrophoneMonitor:
    """Preview the selected microphone before recognition starts."""

    def __init__(
        self,
        on_spectrum: Callable[[list[float], float], None],
        on_status: Callable[[str], None],
    ) -> None:
        self.on_spectrum = on_spectrum
        self.on_status = on_status
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self, device_index: int) -> None:
        self.stop()
        self._stop_event = threading.Event()
        self._thread = threading.Thread(
            target=self._run,
            args=(device_index, self._stop_event),
            name="teleprompter-microphone-monitor",
            daemon=True,
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if (
            self._thread is not None
            and self._thread.is_alive()
            and self._thread is not threading.current_thread()
        ):
            self._thread.join(timeout=0.5)

    def _run(self, device_index: int, stop_event: threading.Event) -> None:
        def callback(
            indata: np.ndarray,
            frames: int,
            callback_time: Any,
            status: sd.CallbackFlags,
        ) -> None:
            del frames, callback_time
            bars, level = calculate_spectrum(indata[:, 0])
            self.on_spectrum(bars, level)

        try:
            with _portaudio_stream_slot():
                info = sd.query_devices(device_index)
                sample_rate = _input_sample_rate(device_index, info)
                with sd.InputStream(
                    device=device_index,
                    channels=1,
                    samplerate=sample_rate,
                    dtype="float32",
                    blocksize=round(AUDIO_BLOCKSIZE * sample_rate / SAMPLE_RATE),
                    callback=callback,
                ):
                    self.on_status("麦克风已接入；说话时下方频谱会跳动")
                    while not stop_event.wait(0.2):
                        pass
        except Exception as exc:
            LOGGER.exception("Microphone monitor failed")
            self.on_status(f"麦克风接入失败：{exc}")


class SpectrumMeter(tk.Canvas):
    def __init__(self, master: tk.Misc, width: int = 620, height: int = 86) -> None:
        super().__init__(
            master,
            width=width,
            height=height,
            bg="#0B1524",
            highlightthickness=1,
            highlightbackground="#29405E",
            bd=0,
        )
        self._width = width
        self._height = height
        self._bars = [0.0] * 28
        self._level = 0.0
        self._target_bars = [0.0] * 28
        self._target_level = 0.0
        self._last_signal_at = 0.0
        self.draw_count = 0
        self._bar_ids = [
            self.create_rectangle(0, 0, 0, 0, fill="#3C6E9F", outline="")
            for _ in self._bars
        ]
        self._status_text_id = self.create_text(
            0,
            0,
            text="",
            fill="#A8B8CB",
            font=("Microsoft YaHei UI", 9),
            anchor="w",
        )
        self._meter_background_id = self.create_rectangle(
            0,
            0,
            0,
            0,
            fill="#1C2D43",
            outline="",
        )
        self._meter_fill_id = self.create_rectangle(
            0,
            0,
            0,
            0,
            fill="#55D6BE",
            outline="",
        )
        self.bind("<Configure>", self._on_resize)
        self._draw()

    def _on_resize(self, event: tk.Event) -> None:
        self._width = max(200, int(event.width))
        self._height = max(60, int(event.height))
        self._draw()

    def update_spectrum(self, bars: list[float], level: float) -> None:
        self._target_bars = list(bars)
        self._target_level = float(level)
        if level > 0.08:
            self._last_signal_at = time.monotonic()

    def render_frame(self) -> None:
        """Interpolate audio bursts into a steady ~30 FPS visual animation."""

        next_bars: list[float] = []
        for current, target in zip(self._bars, self._target_bars):
            response = 0.72 if target >= current else 0.34
            next_bars.append(current + (target - current) * response)
        self._bars = next_bars
        level_response = 0.72 if self._target_level >= self._level else 0.34
        self._level += (self._target_level - self._level) * level_response
        self._target_bars = [value * 0.94 for value in self._target_bars]
        self._target_level *= 0.94
        self._draw()

    def _draw(self) -> None:
        self.draw_count += 1
        padding_x = 14
        top = 12
        bottom = self._height - 22
        bar_area_width = self._width - padding_x * 2
        gap = 4
        bar_width = max(3, (bar_area_width - gap * (len(self._bars) - 1)) / len(self._bars))
        for index, (item_id, value) in enumerate(zip(self._bar_ids, self._bars)):
            x0 = padding_x + index * (bar_width + gap)
            x1 = x0 + bar_width
            height = max(3, value * (bottom - top))
            y0 = bottom - height
            if value > 0.72:
                color = "#FFCF5A"
            elif value > 0.28:
                color = "#55D6BE"
            else:
                color = "#3C6E9F"
            self.coords(item_id, x0, y0, x1, bottom)
            self.itemconfigure(item_id, fill=color)
        db_hint = "有人声" if time.monotonic() - self._last_signal_at < 0.8 else "等待声音"
        self.coords(
            self._status_text_id,
            padding_x,
            self._height - 9,
        )
        self.itemconfigure(
            self._status_text_id,
            text=f"实时麦克风频谱 · {db_hint}",
        )
        meter_x0 = self._width - 130
        meter_y = self._height - 11
        self.coords(
            self._meter_background_id,
            meter_x0,
            meter_y - 4,
            self._width - 14,
            meter_y + 2,
        )
        self.coords(
            self._meter_fill_id,
            meter_x0,
            meter_y - 4,
            meter_x0 + (self._width - 14 - meter_x0) * self._level,
            meter_y + 2,
        )


class TransparentPromptWindow:
    TRANSPARENT_COLOR = "#010203"
    BASE_WINDOW_WIDTH = 920
    BASE_WINDOW_HEIGHT = 720
    MIN_WINDOW_WIDTH = 420
    MIN_WINDOW_HEIGHT = 280
    INTERACTION_PADDING_X = 28
    INTERACTION_PADDING_Y = 18
    ANIMATION_DURATION_MS = 1000
    RECOGNIZED_COLOR = "#FFE68A"
    LINE_GAP = 58
    TEXT_SLOT_COUNT = 31
    OUTLINE_OFFSETS = ((-2, 0), (2, 0), (0, -2), (0, 2))

    def __init__(
        self,
        master: tk.Tk,
        on_manual_move: Callable[[int], None],
        on_seek: Callable[[int], None],
        on_browse_state: Callable[[bool], None],
        on_position_changed: Callable[[], None] | None = None,
    ) -> None:
        self.window = tk.Toplevel(master)
        self.window.title("透明提词窗口")
        self.window.overrideredirect(True)
        self.window.attributes("-topmost", True)
        self.window.configure(bg=self.TRANSPARENT_COLOR)
        self.window.geometry("920x720+180+120")
        try:
            self.window.wm_attributes("-transparentcolor", self.TRANSPARENT_COLOR)
        except tk.TclError:
            self.window.attributes("-alpha", 0.90)

        self.canvas = tk.Canvas(
            self.window,
            width=920,
            height=720,
            bg=self.TRANSPARENT_COLOR,
            highlightthickness=0,
            bd=0,
            cursor="fleur",
        )
        self.canvas.pack(fill="both", expand=True)

        # Color-key transparency makes blank pixels click through on Windows. A
        # nearly invisible sibling window sits immediately behind the drawn text,
        # so mouse gestures also work in the surrounding prompt area.
        self.interaction_window = tk.Toplevel(master)
        self.interaction_window.title("提词窗口鼠标操作区")
        self.interaction_window.overrideredirect(True)
        self.interaction_window.configure(bg="#000000", cursor="fleur")
        self.interaction_window.attributes("-alpha", 0.03)
        self.interaction_window.attributes("-topmost", True)
        self._interaction_bounds = (150, 20, 770, 700)
        self.interaction_window.geometry("620x680+330+140")
        self.interaction_canvas = tk.Canvas(
            self.interaction_window,
            bg="#000000",
            highlightthickness=0,
            bd=0,
            cursor="fleur",
        )
        self.interaction_canvas.pack(fill="both", expand=True)
        self._topmost_enabled = True
        self._font_size = 54.0
        self._line_height = 1.65
        self._line_gap = self._font_size * self._line_height
        self._display_scale = 1.0
        self._window_width = self.BASE_WINDOW_WIDTH
        self._window_height = self.BASE_WINDOW_HEIGHT
        self._focus_position = 0.5
        self._text_color: tuple[int, int, int] | None = None
        self._measurement_fonts: dict[tuple[int, str], tkfont.Font] = {}
        self._text_slots: list[dict[str, Any]] = []
        self._create_text_slots()
        self._drag_origin: tuple[int, int, int, int] | None = None
        self._cues: list[str] = []
        self._current_index = 0
        self._highlight_index: int | None = None
        self._visual_center = 0.0
        self._animation_after_id: str | None = None
        self._animation_started_at = 0.0
        self._animation_start_center = 0.0
        self._animation_target_center = 0.0
        self._animation_fps = 60
        self._animation_next_frame_at = 0.0
        self._animation_frame_count = 0
        self.last_animation_fps = 0.0
        self._browse_origin_y = 0
        self._browse_origin_center = 0.0
        self._right_browsing = False
        self._on_manual_move = on_manual_move
        self._on_seek = on_seek
        self._on_browse_state = on_browse_state
        self._on_position_changed = on_position_changed or (lambda: None)

        for widget in (
            self.window,
            self.canvas,
            self.interaction_window,
            self.interaction_canvas,
        ):
            widget.bind("<ButtonPress-1>", self._begin_drag)
            widget.bind("<ButtonRelease-1>", self._end_drag)
            widget.bind("<ButtonPress-3>", self._begin_browse)
            widget.bind("<ButtonRelease-3>", self._end_browse)
            widget.bind("<Motion>", self._pointer_motion)
            widget.bind("<MouseWheel>", self._mouse_wheel)
        self.window.bind("<Escape>", lambda event: self.hide())
        self.interaction_window.bind("<Escape>", lambda event: self.hide())
        self.window.bind("<Configure>", self._on_window_configure, add="+")
        self.window.protocol("WM_DELETE_WINDOW", self.hide)
        self.interaction_window.protocol("WM_DELETE_WINDOW", self.hide)
        self.window.after_idle(self._stack_prompt_windows)

    def show(self) -> None:
        self.interaction_window.deiconify()
        self.window.deiconify()
        self.window.update_idletasks()
        if self._cues:
            self._render_prompt(self._visual_center)
        else:
            self._sync_interaction_window()
        self._stack_prompt_windows()
        self.window.lift()
        self.set_topmost(self._topmost_enabled)

    def recover_near(self, reference: tk.Misc) -> None:
        self.show()
        self.window.update_idletasks()
        width = max(self.MIN_WINDOW_WIDTH, self.window.winfo_width())
        height = max(self.MIN_WINDOW_HEIGHT, self.window.winfo_height())
        reference.update_idletasks()
        x = reference.winfo_rootx() + max(20, (reference.winfo_width() - width) // 2)
        y = reference.winfo_rooty() + max(20, (reference.winfo_height() - height) // 2)
        self.window.geometry(f"{width}x{height}+{x}+{y}")
        self._sync_interaction_window()
        self._stack_prompt_windows()
        self.window.lift()
        self._on_position_changed()

    def hide(self) -> None:
        if self._right_browsing:
            self._right_browsing = False
            self._on_browse_state(False)
        self.window.withdraw()
        self.interaction_window.withdraw()

    def set_topmost(self, enabled: bool) -> None:
        self._topmost_enabled = bool(enabled)
        self.window.attributes("-topmost", self._topmost_enabled)
        self.interaction_window.attributes("-topmost", self._topmost_enabled)
        self._stack_prompt_windows()

    def set_animation_fps(self, fps: int) -> None:
        self._animation_fps = 30 if int(fps) == 30 else 60

    def set_display_scale(self, scale: float = 1.0) -> None:
        """Resize the overlay from the shared workbench size control."""
        normalized_scale = max(0.6, min(1.8, float(scale)))
        width = round(self.BASE_WINDOW_WIDTH * normalized_scale)
        height = round(self.BASE_WINDOW_HEIGHT * normalized_scale)
        self._display_scale = normalized_scale
        self._window_width = width
        self._window_height = height
        self.window.geometry(f"{width}x{height}")
        self.window.update_idletasks()
        if self._cues:
            self._render_prompt(self._visual_center)
        else:
            self._sync_interaction_window()

    def set_focus_position(self, position: float = 0.5) -> None:
        """Place the active reading line higher or lower in the overlay."""
        self._focus_position = max(0.2, min(0.8, float(position)))
        if self._cues:
            self._render_prompt(self._visual_center)

    def set_display_settings(
        self,
        *,
        font_size: float = 54.0,
        line_height: float = 1.65,
        text_color: str = "#ffffff",
    ) -> None:
        """Apply the shared web-workbench typography to the native overlay."""
        self._font_size = max(28.0, min(96.0, float(font_size)))
        self._line_height = max(1.2, min(2.4, float(line_height)))
        self._line_gap = self._font_size * self._line_height
        normalized_color = str(text_color).strip()
        if (
            len(normalized_color) == 7
            and normalized_color.startswith("#")
            and all(
                character in "0123456789abcdefABCDEF"
                for character in normalized_color[1:]
            )
        ):
            self._text_color = tuple(
                int(normalized_color[offset : offset + 2], 16)
                for offset in (1, 3, 5)
            )
        else:
            self._text_color = None
        if self._cues:
            self._render_prompt(self._visual_center)

    def set_position(self, geometry: str) -> None:
        if geometry:
            safe_geometry, parsed_size = self._sanitize_geometry(geometry)
            if parsed_size is not None:
                self._window_width, self._window_height = parsed_size
            try:
                self.window.geometry(safe_geometry)
                self._sync_interaction_window()
            except tk.TclError:
                pass

    def _sanitize_geometry(
        self,
        geometry: str,
    ) -> tuple[str, tuple[int, int] | None]:
        match = re.match(
            r"^(?:(\d+)x(\d+))?\+?(-?\d+)\+?(-?\d+)$",
            geometry.strip(),
        )
        if not match:
            return geometry, None
        raw_w, raw_h, raw_x, raw_y = match.groups()
        width = int(raw_w) if raw_w else getattr(self, "_window_width", self.BASE_WINDOW_WIDTH)
        height = int(raw_h) if raw_h else getattr(self, "_window_height", self.BASE_WINDOW_HEIGHT)
        x, y = int(raw_x), int(raw_y)
        size_part = f"{width}x{height}" if (raw_w and raw_h) else ""
        monitors = self._connected_monitor_rects()
        if monitors:
            min_w = min(120, max(40, width // 3))
            min_h = min(80, max(40, height // 3))
            visible = any(
                (min(x + width, right) - max(x, left)) >= min_w
                and (min(y + height, bottom) - max(y, top)) >= min_h
                for left, top, right, bottom in monitors
            )
            if not visible:
                primary_w = max(800, self.window.winfo_screenwidth())
                primary_h = max(600, self.window.winfo_screenheight())
                x = max(20, (primary_w - width) // 2)
                y = max(40, (primary_h - height) // 2)
                return f"{size_part}+{x}+{y}", (width, height) if size_part else None
        return geometry, (width, height) if size_part else None

    @staticmethod
    def _connected_monitor_rects() -> list[tuple[int, int, int, int]]:
        if sys.platform != "win32":
            return []
        try:
            import ctypes
            from ctypes import wintypes

            rects: list[tuple[int, int, int, int]] = []
            proc_type = ctypes.WINFUNCTYPE(
                ctypes.c_int,
                ctypes.c_void_p,
                ctypes.c_void_p,
                ctypes.POINTER(wintypes.RECT),
                ctypes.c_longlong,
            )

            def collect(_monitor: Any, _hdc: Any, rect_ptr: Any, _data: Any) -> int:
                rect = rect_ptr.contents
                rects.append((int(rect.left), int(rect.top), int(rect.right), int(rect.bottom)))
                return 1

            ctypes.windll.user32.EnumDisplayMonitors(0, 0, proc_type(collect), 0)
            return rects
        except Exception:
            return []

    def geometry(self) -> str:
        return self.window.geometry()

    def _sync_interaction_window(self, event: tk.Event | None = None) -> None:
        del event
        try:
            if self.window.state() == "withdrawn":
                return
            self._place_interaction_window(
                self.window.winfo_x(),
                self.window.winfo_y(),
            )
        except tk.TclError:
            pass

    def _on_window_configure(self, event: tk.Event | None = None) -> None:
        if event is not None and event.widget is not self.window:
            return
        if self._cues:
            self._render_prompt(self._visual_center)
        else:
            self._sync_interaction_window()

    def _place_interaction_window(self, main_x: int, main_y: int) -> None:
        left, top, right, bottom = self._interaction_bounds
        width = max(80, right - left)
        height = max(80, bottom - top)
        x = main_x + left
        y = main_y + top
        self.interaction_window.geometry(f"{width}x{height}+{x}+{y}")

    def _stack_prompt_windows(self) -> None:
        try:
            if self.window.state() == "withdrawn":
                return
            self.window.lift()
            self.interaction_window.lift()
        except tk.TclError:
            pass

    def _begin_drag(self, event: tk.Event) -> str:
        self._drag_origin = (
            event.x_root,
            event.y_root,
            self.window.winfo_x(),
            self.window.winfo_y(),
        )
        try:
            event.widget.grab_set_global()
        except tk.TclError:
            LOGGER.exception("Could not capture prompt drag pointer")
        return "break"

    def _pointer_motion(self, event: tk.Event) -> str | None:
        if self._right_browsing:
            return self._browse(event)
        if self._drag_origin is not None:
            return self._drag(event)
        return None

    def _drag(self, event: tk.Event) -> str:
        if self._drag_origin is None:
            return "break"
        start_x, start_y, window_x, window_y = self._drag_origin
        x = window_x + event.x_root - start_x
        y = window_y + event.y_root - start_y
        self.window.geometry(f"+{x}+{y}")
        self._place_interaction_window(x, y)
        return "break"

    def _end_drag(self, event: tk.Event) -> str:
        self._drag_origin = None
        try:
            event.widget.grab_release()
        except tk.TclError:
            pass
        self._on_position_changed()
        return "break"

    def _mouse_wheel(self, event: tk.Event) -> str:
        self._on_manual_move(-1 if event.delta > 0 else 1)
        return "break"

    def _begin_browse(self, event: tk.Event) -> str:
        if not self._cues:
            return "break"
        self._cancel_animation()
        self._right_browsing = True
        self._browse_origin_y = event.y_root
        self._browse_origin_center = self._visual_center
        self.canvas.configure(cursor="sb_v_double_arrow")
        self.interaction_window.configure(cursor="sb_v_double_arrow")
        self.interaction_canvas.configure(cursor="sb_v_double_arrow")
        self._on_browse_state(True)
        try:
            event.widget.grab_set_global()
        except tk.TclError:
            LOGGER.exception("Could not capture prompt browse pointer")
        return "break"

    def _browse(self, event: tk.Event) -> str:
        if not self._right_browsing or not self._cues:
            return "break"
        dragged_pixels = self._browse_origin_y - event.y_root
        visual_center = self._browse_origin_center + dragged_pixels / self._line_gap
        self._visual_center = max(
            0.0,
            min(float(len(self._cues) - 1), visual_center),
        )
        self._render_prompt(self._visual_center)
        return "break"

    def _end_browse(self, event: tk.Event) -> str:
        if not self._right_browsing or not self._cues:
            return "break"
        self._right_browsing = False
        self.canvas.configure(cursor="fleur")
        self.interaction_window.configure(cursor="fleur")
        self.interaction_canvas.configure(cursor="fleur")
        try:
            event.widget.grab_release()
        except tk.TclError:
            pass
        target_index = max(
            0,
            min(len(self._cues) - 1, round(self._visual_center)),
        )
        self._on_browse_state(False)
        self._on_seek(target_index)
        return "break"

    def update_prompt(
        self,
        cues: list[str],
        current_index: int,
        *,
        highlight_index: int | None = None,
        animate: bool = True,
    ) -> None:
        cues_changed = cues != self._cues
        previous_target = self._current_index
        self._cues = cues
        self._current_index = max(
            0,
            min(int(current_index), max(0, len(cues) - 1)),
        )
        self._highlight_index = (
            max(0, min(int(highlight_index), len(cues) - 1))
            if highlight_index is not None and cues
            else None
        )
        if not cues:
            self._cancel_animation()
            self._highlight_index = None
            self._hide_unused_slots(0)
            self.canvas.delete("empty-message")
            self._draw_outlined_text(
                460,
                360,
                "请先在设置窗口导入文章",
                fill="#FFFFFF",
                font=("Microsoft YaHei UI", 30, "bold"),
                tags=("empty-message",),
            )
            self.window.after_idle(
                lambda: self._update_interaction_bounds("empty-message")
            )
            return

        if cues_changed or not animate:
            self._cancel_animation()
            self._visual_center = float(self._current_index)
            self._render_prompt(self._visual_center)
            return

        # Highlight the actual recognized line immediately, before scheduling
        # any movement. If an animation is already heading to the same line,
        # keep it running instead of restarting or snapping to its destination.
        self._render_prompt(self._visual_center)
        if previous_target == self._current_index:
            return

        self._cancel_animation()
        start_center = self._visual_center
        difference = self._current_index - start_center
        if abs(difference) < 0.001:
            self._visual_center = float(self._current_index)
            self._render_prompt(self._visual_center)
            return
        self._animation_start_center = start_center
        self._animation_target_center = float(self._current_index)
        self._animation_started_at = time.perf_counter()
        self._animation_next_frame_at = self._animation_started_at
        self._animation_frame_count = 0
        self._visual_center = start_center
        self._animation_after_id = self.window.after(1, self._animate_prompt)

    def set_visual_center(
        self,
        center: float,
        *,
        highlight_current: bool = False,
    ) -> tuple[float, bool]:
        """Move the native prompt to an exact fractional line position."""
        self._cancel_animation()
        maximum = max(0.0, float(len(self._cues) - 1))
        self._visual_center = max(0.0, min(maximum, float(center)))
        self._current_index = max(
            0,
            min(round(self._visual_center), max(0, len(self._cues) - 1)),
        )
        if highlight_current and self._cues:
            self._highlight_index = self._current_index
        if self._cues:
            self._render_prompt(self._visual_center)
        return self._visual_center, self._visual_center >= maximum

    def advance_prompt_pixels(self, pixels: float) -> tuple[float, bool]:
        """Advance constant-speed playback using the current rendered line gap."""
        line_gap = max(1.0, float(self._line_gap))
        return self.set_visual_center(
            self._visual_center + float(pixels) / line_gap,
            highlight_current=True,
        )

    def _cancel_animation(self) -> None:
        if self._animation_after_id is not None:
            try:
                self.window.after_cancel(self._animation_after_id)
            except tk.TclError:
                pass
        self._animation_after_id = None

    def _animate_prompt(self) -> None:
        elapsed_ms = (time.perf_counter() - self._animation_started_at) * 1000.0
        progress = min(1.0, elapsed_ms / self.ANIMATION_DURATION_MS)
        eased = 1.0 - pow(1.0 - progress, 3)
        self._visual_center = (
            self._animation_start_center
            + (self._animation_target_center - self._animation_start_center) * eased
        )
        self._render_prompt(self._visual_center)
        self._animation_frame_count += 1
        if progress < 1.0:
            # Windows/Tk scheduling and text-coordinate updates add a small amount
            # of overhead, so the 60 FPS mode uses a 16 ms cadence.
            frame_interval = (
                0.016 if self._animation_fps == 60 else 1.0 / 30.0
            )
            self._animation_next_frame_at += frame_interval
            now = time.perf_counter()
            while self._animation_next_frame_at <= now:
                self._animation_next_frame_at += frame_interval
            delay_ms = max(
                1,
                round((self._animation_next_frame_at - now) * 1000.0),
            )
            self._animation_after_id = self.window.after(
                delay_ms,
                self._animate_prompt,
            )
        else:
            self._visual_center = self._animation_target_center
            self._animation_after_id = None
            self._render_prompt(self._visual_center)
            elapsed = max(0.001, time.perf_counter() - self._animation_started_at)
            self.last_animation_fps = self._animation_frame_count / elapsed
            LOGGER.info(
                "Prompt animation target_fps=%s actual_fps=%.1f frames=%s",
                self._animation_fps,
                self.last_animation_fps,
                self._animation_frame_count,
            )

    def _render_prompt(self, visual_center: float) -> None:
        self.canvas.delete("empty-message")
        raw_width = self.window.winfo_width()
        raw_height = self.window.winfo_height()
        canvas_width = raw_width if raw_width > 1 else max(1, getattr(self, "_window_width", self.BASE_WINDOW_WIDTH))
        canvas_height = raw_height if raw_height > 1 else max(1, getattr(self, "_window_height", self.BASE_WINDOW_HEIGHT))
        center_x = canvas_width / 2
        center_y = canvas_height * self._focus_position
        maximum_radius = (self.TEXT_SLOT_COUNT - 1) / 2
        above_radius = min(
            maximum_radius,
            max(0.5, center_y / max(1.0, self._line_gap) - 0.5),
        )
        below_radius = min(
            maximum_radius,
            max(
                0.5,
                (canvas_height - center_y) / max(1.0, self._line_gap) - 0.5,
            ),
        )
        first_index = max(0, int(visual_center - above_radius))
        final_index = min(
            len(self._cues) - 1,
            int(visual_center + below_radius) + 1,
        )
        visible_lines: list[tuple[int, float]] = []
        for index in range(first_index, final_index + 1):
            signed_distance = index - visual_center
            distance = abs(signed_distance)
            if signed_distance < 0 and distance > above_radius:
                continue
            if signed_distance >= 0 and distance > below_radius:
                continue
            y = center_y + (index - visual_center) * self._line_gap
            if not 0 <= index < len(self._cues):
                continue
            visible_lines.append((index, y))

        for slot_index, (index, y) in enumerate(visible_lines):
            distance = abs(index - visual_center)
            highlighted = index == self._highlight_index
            color = self._line_color(distance, highlighted=highlighted)
            weight = "bold" if highlighted or distance < 1.25 else "normal"
            font_size = self._fit_font_size_to_width(
                self._cues[index],
                self._line_font_size(distance),
                weight,
                max(80, canvas_width - 64),
            )
            font = (
                "Microsoft YaHei UI",
                font_size,
                weight,
            )
            self._configure_text_slot(
                slot_index,
                center_x,
                y,
                self._cues[index],
                fill=color,
                font=font,
                camera_flags=(getattr(self, "_camera_flags", [])[index] if index < len(getattr(self, "_camera_flags", [])) else []),
            )
        self._hide_unused_slots(len(visible_lines))
        self._update_interaction_bounds()

    def _update_interaction_bounds(self, tag: str | None = None) -> None:
        boxes: list[tuple[int, int, int, int]] = []
        if tag is not None:
            tagged_box = self.canvas.bbox(tag)
            if tagged_box is not None:
                boxes.append(tagged_box)
        else:
            for slot in self._text_slots:
                if not slot["visible"]:
                    continue
                box = self.canvas.bbox(slot["outline_ids"][0])
                if box is not None:
                    boxes.append(box)
        if not boxes:
            return
        canvas_width = max(1, self.window.winfo_width())
        canvas_height = max(1, self.window.winfo_height())
        left = max(
            0,
            min(box[0] for box in boxes) - self.INTERACTION_PADDING_X,
        )
        top = max(
            0,
            min(box[1] for box in boxes) - self.INTERACTION_PADDING_Y,
        )
        right = min(
            canvas_width,
            max(box[2] for box in boxes) + self.INTERACTION_PADDING_X,
        )
        bottom = min(
            canvas_height,
            max(box[3] for box in boxes) + self.INTERACTION_PADDING_Y,
        )
        self._interaction_bounds = (left, top, right, bottom)
        self._sync_interaction_window()

    def _create_text_slots(self) -> None:
        for _ in range(self.TEXT_SLOT_COUNT):
            outline_ids = [
                self.canvas.create_text(
                    0,
                    0,
                    text="",
                    fill="#000000",
                    anchor="center",
                    state="hidden",
                )
                for _ in self.OUTLINE_OFFSETS
            ]
            main_id = self.canvas.create_text(
                0,
                0,
                text="",
                fill="#FFFFFF",
                anchor="center",
                state="hidden",
            )
            self._text_slots.append(
                {
                    "outline_ids": outline_ids,
                    "main_id": main_id,
                    "text": None,
                    "font": None,
                    "fill": None,
                    "visible": False,
                }
            )

    def _configure_text_slot(
        self,
        slot_index: int,
        x: float,
        y: float,
        text: str,
        *,
        fill: str,
        font: tuple[Any, ...],
        camera_flags: list[bool] | None = None,
    ) -> None:
        slot = self._text_slots[slot_index]
        outline_ids: list[int] = slot["outline_ids"]
        main_id: int = slot["main_id"]

        if slot["text"] != text or slot["font"] != font:
            for item_id in (*outline_ids, main_id):
                self.canvas.itemconfigure(item_id, text=text, font=font)
            slot["text"] = text
            slot["font"] = font
        if slot["fill"] != fill:
            self.canvas.itemconfigure(main_id, fill=fill)
            slot["fill"] = fill
        if not slot["visible"]:
            for item_id in (*outline_ids, main_id):
                self.canvas.itemconfigure(item_id, state="normal")
            slot["visible"] = True

        outline_size = 1 if abs(int(font[1])) <= 22 else 2
        for item_id, (dx, dy) in zip(outline_ids, self.OUTLINE_OFFSETS):
            offset_x = 0 if dx == 0 else (-outline_size if dx < 0 else outline_size)
            offset_y = 0 if dy == 0 else (-outline_size if dy < 0 else outline_size)
            self.canvas.coords(item_id, x + offset_x, y + offset_y)
        self.canvas.coords(main_id, x, y)
        segments = slot.setdefault("color_segments", [])
        if camera_flags and any(camera_flags) and len(camera_flags) == len(text):
            measurement = self._measurement_fonts.get((font[1], font[2]))
            if measurement is None:
                measurement = tkfont.Font(root=self.window, family=font[0], size=font[1], weight=font[2])
                self._measurement_fonts[(font[1], font[2])] = measurement
            self.canvas.itemconfigure(main_id, state="hidden")
            left = x - measurement.measure(text) / 2
            runs = []
            for index, char in enumerate(text):
                red = camera_flags[index]
                if runs and runs[-1][2] == red:
                    runs[-1][1] += char
                else:
                    runs.append([index, char, red])
            for index, (start, value, red) in enumerate(runs):
                if index >= len(segments):
                    segments.append(self.canvas.create_text(0, 0, anchor="w"))
                item_id = segments[index]
                self.canvas.itemconfigure(item_id, text=value, font=font, fill="#FF5A1F" if red else fill, state="normal")
                self.canvas.coords(item_id, left + measurement.measure(text[:start]), y)
            for item_id in segments[len(runs):]:
                self.canvas.itemconfigure(item_id, state="hidden")
        else:
            self.canvas.itemconfigure(main_id, state="normal")
            for item_id in segments:
                self.canvas.itemconfigure(item_id, state="hidden")

    def _hide_unused_slots(self, used_count: int) -> None:
        for slot in self._text_slots[used_count:]:
            if not slot["visible"]:
                continue
            for item_id in (*slot["outline_ids"], slot["main_id"], *slot.get("color_segments", [])):
                self.canvas.itemconfigure(item_id, state="hidden")
            slot["visible"] = False

    def _line_font_size(self, distance: float) -> int:
        if distance <= 1.0:
            scale = 1.0 - 0.18 * distance
        elif distance <= 3.0:
            scale = 0.82 - 0.07 * (distance - 1.0)
        else:
            scale = 0.68 - 0.04 * (distance - 3.0)
        return max(12, round(self._font_size * max(0.35, scale)))

    def _fit_font_size_to_width(
        self,
        text: str,
        desired_size: int,
        weight: str,
        available_width: float,
    ) -> int:
        """Keep a complete cue inside narrow overlay windows."""
        size = max(12, int(desired_size))
        while size > 12:
            measurement_font = self._measurement_fonts.get((size, weight))
            if measurement_font is None:
                measurement_font = tkfont.Font(
                    root=self.window,
                    family="Microsoft YaHei UI",
                    size=size,
                    weight=weight,
                )
                self._measurement_fonts[(size, weight)] = measurement_font
            measured_width = measurement_font.measure(text)
            if measured_width <= available_width:
                return size
            ratio = available_width / max(1, measured_width)
            size = max(12, min(size - 1, int(size * ratio)))
        return 12

    def _line_color(self, distance: float, *, highlighted: bool = False) -> str:
        if highlighted:
            return self.RECOGNIZED_COLOR
        if self._text_color is not None:
            brightness = max(0.54, 1.0 - 0.082 * distance)
            values = tuple(
                max(0, min(255, round(channel * brightness)))
                for channel in self._text_color
            )
            return "#{:02X}{:02X}{:02X}".format(*values)
        color_stops = (
            (0.0, (255, 230, 138)),
            (1.0, (255, 255, 255)),
            (3.0, (214, 222, 232)),
            (5.6, (157, 169, 184)),
        )
        for (left_distance, left_color), (right_distance, right_color) in zip(
            color_stops, color_stops[1:]
        ):
            if distance <= right_distance:
                ratio = (distance - left_distance) / (
                    right_distance - left_distance
                )
                values = tuple(
                    round(left + (right - left) * ratio)
                    for left, right in zip(left_color, right_color)
                )
                return "#{:02X}{:02X}{:02X}".format(*values)
        return "#9DA9B8"

    def _draw_outlined_text(
        self,
        x: int,
        y: int,
        text: str,
        *,
        fill: str,
        font: tuple[Any, ...],
        tags: tuple[str, ...] = (),
    ) -> None:
        for dx, dy in self.OUTLINE_OFFSETS:
            self.canvas.create_text(
                x + dx,
                y + dy,
                text=text,
                fill="#000000",
                font=font,
                anchor="center",
                tags=tags,
            )
        self.canvas.create_text(
            x,
            y,
            text=text,
            fill=fill,
            font=font,
            anchor="center",
            tags=tags,
        )


class TeleprompterApp:
    def __init__(self) -> None:
        self.root = tk.Tk()
        self.root.title("本地语音跟随提词器")
        self.root.geometry("1040x900")
        self.root.minsize(860, 680)
        self.root.configure(bg="#0B1220")

        self.events: queue.Queue[tuple[str, Any]] = queue.Queue()
        self.cues: list[str] = []
        self.tracker: PromptTracker | None = None
        self.last_advance_at = 0.0
        self.manual_hold_until = 0.0
        self.browsing_prompt = False
        self.devices: list[tuple[int, str]] = []
        self.start_phase = "idle"
        self._loading_frame = 0
        self._loading_after_id: str | None = None
        self._preference_save_after_id: str | None = None
        self._article_refresh_after_id: str | None = None
        self._article_save_after_id: str | None = None
        self._ignore_article_modified = False
        self._article_dirty = False
        self.article_source_path: Path | None = None
        self.article_source_encoding = "utf-8"
        self._persistence_ready = False

        self.status_var = tk.StringVar(value="请导入或粘贴文章")
        self.recognition_var = tk.StringVar(value="尚未开始识别")
        self.progress_var = tk.StringVar(value="0 / 0")
        self.article_source_var = tk.StringVar(
            value="未关联原文件：可在下方直接删改文字，修改会立即更新提词窗口"
        )
        self.threshold_var = tk.DoubleVar(value=0.64)
        self.use_gpu_var = tk.BooleanVar(value=True)
        self.topmost_var = tk.BooleanVar(value=True)
        self.animation_fps_var = tk.IntVar(value=60)
        self.selected_device_var = tk.StringVar()

        self._configure_style()
        self._build_ui()
        self._fit_initial_window()
        self.overlay = TransparentPromptWindow(
            self.root,
            self.manual_move,
            self.manual_seek,
            self._set_browse_state,
            self._schedule_preferences_save,
        )
        self.follower = SpeechFollower(
            on_status=lambda text: self.events.put(("status", text)),
            on_text=lambda text: self.events.put(("text", text)),
            on_error=lambda text: self.events.put(("error", text)),
            on_spectrum=lambda bars, level: self.events.put(
                ("spectrum", (bars, level))
            ),
            on_ready=lambda device: self.events.put(("model_ready", device)),
        )
        self.mic_monitor = MicrophoneMonitor(
            on_spectrum=lambda bars, level: self.events.put(
                ("spectrum", (bars, level))
            ),
            on_status=lambda text: self.events.put(("monitor_status", text)),
        )
        self._refresh_devices()
        self._restore_session()
        self._persistence_ready = True
        self.root.after(400, self._schedule_preferences_save)
        self.overlay.update_prompt(self.cues, 0)
        self.root.after(SPECTRUM_UI_INTERVAL_MS, self._drain_events)
        self.root.after(
            900,
            lambda: self.follower.preload(use_gpu=self.use_gpu_var.get()),
        )
        self.root.bind("<Control-s>", self._save_article_shortcut)
        self.root.bind("<Configure>", self._on_main_window_configure, add="+")
        self.root.protocol("WM_DELETE_WINDOW", self.close)

    def _configure_style(self) -> None:
        style = ttk.Style(self.root)
        style.theme_use("clam")
        style.configure(".", font=("Microsoft YaHei UI", 11))
        style.configure("TFrame", background="#0B1220")
        style.configure("Card.TFrame", background="#111C2D")
        style.configure("TLabel", background="#0B1220", foreground="#EAF1FA")
        style.configure("Card.TLabel", background="#111C2D", foreground="#EAF1FA")
        style.configure("Muted.TLabel", background="#111C2D", foreground="#9FB0C5")
        style.configure(
            "Accent.TButton",
            background="#4F86FF",
            foreground="#FFFFFF",
            padding=(18, 10),
            borderwidth=0,
        )
        style.map("Accent.TButton", background=[("active", "#6898FF")])
        style.configure("TButton", padding=(14, 9))
        style.configure("TCheckbutton", background="#111C2D", foreground="#EAF1FA")
        style.map("TCheckbutton", background=[("active", "#111C2D")])
        style.configure(
            "Horizontal.TScale",
            background="#111C2D",
            troughcolor="#26364E",
        )
        style.configure(
            "TCombobox",
            fieldbackground="#17263B",
            foreground="#EAF1FA",
            arrowsize=18,
        )

    def _build_ui(self) -> None:
        header = ttk.Frame(self.root)
        header.pack(fill="x", padx=24, pady=(20, 12))
        ttk.Label(
            header,
            text="本地语音跟随提词器",
            font=("Microsoft YaHei UI", 22, "bold"),
        ).pack(side="left")
        ttk.Label(
            header,
            text="独立工具 · 本地 Paraformer · 不上传文章和语音",
            foreground="#71E3D4",
        ).pack(side="left", padx=18, pady=(8, 0))

        article_card = ttk.Frame(self.root, style="Card.TFrame", padding=18)
        article_card.pack(fill="both", expand=True, padx=24, pady=8)
        article_header = ttk.Frame(article_card, style="Card.TFrame")
        article_header.pack(fill="x", pady=(0, 10))
        ttk.Label(
            article_header,
            text="1. 导入、粘贴或直接编辑文章",
            style="Card.TLabel",
            font=("Microsoft YaHei UI", 14, "bold"),
        ).pack(side="left")
        article_actions = ttk.Frame(article_header, style="Card.TFrame")
        article_actions.pack(side="right")
        ttk.Button(
            article_actions,
            text="保存",
            command=self.save_article_as,
        ).pack(side="left", padx=(0, 6))
        ttk.Button(
            article_actions,
            text="导入 TXT / Markdown",
            command=self.import_article,
        ).pack(side="left")

        ttk.Label(
            article_card,
            textvariable=self.article_source_var,
            style="Muted.TLabel",
            wraplength=900,
        ).pack(fill="x", pady=(0, 8))

        text_frame = tk.Frame(article_card, bg="#111C2D")
        text_frame.pack(fill="both", expand=True)
        scrollbar = ttk.Scrollbar(text_frame)
        scrollbar.pack(side="right", fill="y")
        self.article_text = tk.Text(
            text_frame,
            wrap="word",
            height=8,
            bg="#0B1524",
            fg="#F1F5FA",
            insertbackground="#FFFFFF",
            selectbackground="#315E9F",
            relief="flat",
            padx=14,
            pady=12,
            font=("Microsoft YaHei UI", 13),
            yscrollcommand=scrollbar.set,
            undo=True,
            autoseparators=True,
            maxundo=-1,
        )
        self.article_text.pack(fill="both", expand=True)
        scrollbar.configure(command=self.article_text.yview)
        self.article_text.bind("<<Modified>>", self._on_article_modified)

        controls_card = ttk.Frame(self.root, style="Card.TFrame", padding=18)
        controls_card.pack(fill="x", padx=24, pady=8)
        ttk.Label(
            controls_card,
            text="2. 选择麦克风并启动",
            style="Card.TLabel",
            font=("Microsoft YaHei UI", 14, "bold"),
        ).grid(row=0, column=0, columnspan=4, sticky="w", pady=(0, 12))

        self.device_combo = ttk.Combobox(
            controls_card,
            textvariable=self.selected_device_var,
            state="readonly",
            width=52,
        )
        self.device_combo.grid(row=1, column=0, columnspan=2, sticky="ew", padx=(0, 10))
        self.device_combo.bind(
            "<<ComboboxSelected>>",
            self._on_device_selected,
        )
        ttk.Button(controls_card, text="刷新麦克风", command=self._refresh_devices).grid(
            row=1, column=2, padx=(0, 10)
        )
        ttk.Checkbutton(
            controls_card,
            text="使用显卡加速",
            variable=self.use_gpu_var,
            command=self._on_gpu_changed,
        ).grid(row=1, column=3, sticky="w")

        ttk.Label(
            controls_card,
            text="语音匹配宽松度",
            style="Muted.TLabel",
        ).grid(row=2, column=0, sticky="w", pady=(16, 0))
        self.threshold_scale = ttk.Scale(
            controls_card,
            from_=0.54,
            to=0.78,
            variable=self.threshold_var,
            command=self._threshold_changed,
        )
        self.threshold_scale.grid(row=2, column=1, sticky="ew", padx=(10, 20), pady=(16, 0))
        self.threshold_label = ttk.Label(
            controls_card,
            text="标准（64%）",
            style="Muted.TLabel",
        )
        self.threshold_label.grid(row=2, column=2, sticky="w", pady=(16, 0))
        ttk.Checkbutton(
            controls_card,
            text="提词窗口始终置顶",
            variable=self.topmost_var,
            command=self._on_topmost_changed,
        ).grid(row=2, column=3, sticky="w", pady=(16, 0))

        spectrum_frame = ttk.Frame(controls_card, style="Card.TFrame")
        spectrum_frame.grid(row=3, column=0, columnspan=4, sticky="ew", pady=(16, 0))
        self.spectrum_meter = SpectrumMeter(spectrum_frame)
        self.spectrum_meter.pack(fill="x", expand=True)

        button_bar = ttk.Frame(controls_card, style="Card.TFrame")
        button_bar.grid(row=4, column=0, columnspan=4, sticky="ew", pady=(18, 0))
        self.start_button = ttk.Button(
            button_bar,
            text="开始语音跟随",
            style="Accent.TButton",
            command=self.start_following,
        )
        self.start_button.pack(side="left")
        self.stop_button = ttk.Button(
            button_bar,
            text="停止",
            command=self.stop_following,
            state="disabled",
        )
        self.stop_button.pack(side="left", padx=8)
        ttk.Button(button_bar, text="上一行", command=lambda: self.manual_move(-1)).pack(
            side="left", padx=(18, 5)
        )
        ttk.Button(button_bar, text="下一行", command=lambda: self.manual_move(1)).pack(
            side="left", padx=5
        )
        ttk.Button(
            button_bar,
            text="找回提词窗",
            command=self.recover_overlay,
        ).pack(side="right")
        self.fps_button = ttk.Button(
            button_bar,
            text="滚动帧率：60 FPS",
            command=self._toggle_animation_fps,
        )
        self.fps_button.pack(side="right", padx=(8, 8))
        ttk.Label(
            controls_card,
            text=(
                "透明窗口：文字附近左键拖位置 · 右键上下浏览 · 滚轮逐行移动 · "
                "“找回提词窗”可恢复被 Esc 隐藏或拖出屏幕的字幕"
            ),
            style="Muted.TLabel",
        ).grid(row=5, column=0, columnspan=4, sticky="w", pady=(12, 0))
        controls_card.columnconfigure(0, weight=2)
        controls_card.columnconfigure(1, weight=2)

        status_card = ttk.Frame(self.root, style="Card.TFrame", padding=(18, 14))
        status_card.pack(fill="x", padx=24, pady=(8, 20))
        ttk.Label(status_card, text="状态", style="Muted.TLabel").grid(
            row=0, column=0, sticky="w"
        )
        ttk.Label(status_card, textvariable=self.status_var, style="Card.TLabel").grid(
            row=1, column=0, sticky="w", pady=(3, 0)
        )
        ttk.Label(status_card, text="最近识别", style="Muted.TLabel").grid(
            row=0, column=1, sticky="w", padx=(30, 0)
        )
        ttk.Label(
            status_card,
            textvariable=self.recognition_var,
            style="Card.TLabel",
            wraplength=480,
        ).grid(row=1, column=1, sticky="w", padx=(30, 0), pady=(3, 0))
        ttk.Label(status_card, text="进度", style="Muted.TLabel").grid(
            row=0, column=2, sticky="e", padx=(20, 0)
        )
        ttk.Label(
            status_card,
            textvariable=self.progress_var,
            style="Card.TLabel",
            font=("Microsoft YaHei UI", 13, "bold"),
        ).grid(row=1, column=2, sticky="e", padx=(20, 0), pady=(3, 0))
        status_card.columnconfigure(1, weight=1)

    def _fit_initial_window(self) -> None:
        """Make every control visible on launch while letting the article area shrink."""

        self.root.update_idletasks()
        screen_width = self.root.winfo_screenwidth()
        screen_height = self.root.winfo_screenheight()
        usable_width = max(900, screen_width - 80)
        usable_height = max(700, screen_height - 100)

        article_lines = int(self.article_text.cget("height"))
        while self.root.winfo_reqheight() + 24 > usable_height and article_lines > 4:
            article_lines -= 1
            self.article_text.configure(height=article_lines)
            self.root.update_idletasks()

        target_width = min(
            usable_width,
            max(980, self.root.winfo_reqwidth() + 24),
        )
        target_height = min(
            usable_height,
            max(760, self.root.winfo_reqheight() + 24),
        )
        x = max(0, (screen_width - target_width) // 2)
        y = max(0, (screen_height - target_height) // 2)
        self.root.geometry(f"{target_width}x{target_height}+{x}+{y}")
        self.root.minsize(min(900, target_width), min(700, target_height))

    def _threshold_changed(self, value: str) -> None:
        percent = round(float(value) * 100)
        if percent <= 59:
            label = "宽松"
        elif percent <= 68:
            label = "标准"
        else:
            label = "严格"
        self.threshold_label.configure(text=f"{label}（{percent}%）")
        if self.tracker is not None:
            self.tracker.threshold = float(value)
        self._schedule_preferences_save()

    def _toggle_animation_fps(self) -> None:
        fps = 30 if self.animation_fps_var.get() == 60 else 60
        self.animation_fps_var.set(fps)
        self.overlay.set_animation_fps(fps)
        self.fps_button.configure(text=f"滚动帧率：{fps} FPS")
        self.status_var.set(
            "已切换为 60 FPS 顺滑滚动"
            if fps == 60
            else "已切换为 30 FPS 滚动（占用更低）"
        )
        self._schedule_preferences_save()

    def _on_device_selected(self, event: tk.Event | None = None) -> None:
        del event
        self._start_mic_monitor()
        self._schedule_preferences_save()

    def _on_gpu_changed(self) -> None:
        self.status_var.set(
            "已记住：下次使用显卡加速"
            if self.use_gpu_var.get()
            else "已记住：下次使用 CPU 识别"
        )
        self._schedule_preferences_save()

    def _on_topmost_changed(self) -> None:
        self.overlay.set_topmost(self.topmost_var.get())
        self._schedule_preferences_save()

    def _schedule_preferences_save(self) -> None:
        if not self._persistence_ready:
            return
        if self._preference_save_after_id is not None:
            try:
                self.root.after_cancel(self._preference_save_after_id)
            except tk.TclError:
                pass
        self._preference_save_after_id = self.root.after(
            250,
            self._save_scheduled_preferences,
        )

    def _on_main_window_configure(self, event: tk.Event) -> None:
        if event.widget is self.root:
            self._schedule_preferences_save()

    def _save_scheduled_preferences(self) -> None:
        self._preference_save_after_id = None
        try:
            self._save_session()
        except Exception:
            LOGGER.exception("Could not persist teleprompter preferences")

    def _set_start_phase(self, phase: str) -> None:
        self.start_phase = phase
        if self._loading_after_id is not None:
            try:
                self.root.after_cancel(self._loading_after_id)
            except tk.TclError:
                pass
            self._loading_after_id = None

        if phase == "loading":
            self.start_button.configure(state="disabled")
            self.stop_button.configure(state="normal")
            self._loading_frame = 0
            self._animate_loading_button()
        elif phase == "connecting":
            self.start_button.configure(text="正在连接麦克风…", state="disabled")
            self.stop_button.configure(state="normal")
        elif phase == "active":
            self.start_button.configure(text="正在语音跟随", state="disabled")
            self.stop_button.configure(state="normal")
        elif phase == "stopping":
            self.start_button.configure(text="正在停止…", state="disabled")
            self.stop_button.configure(state="disabled")
        else:
            self.start_button.configure(text="开始语音跟随", state="normal")
            self.stop_button.configure(state="disabled")

    def _animate_loading_button(self) -> None:
        if self.start_phase != "loading":
            self._loading_after_id = None
            return
        dots = "·" * (self._loading_frame % 3 + 1)
        self.start_button.configure(text=f"正在加载本地模型{dots}", state="disabled")
        self._loading_frame += 1
        self._loading_after_id = self.root.after(380, self._animate_loading_button)

    def _refresh_devices(self) -> None:
        self.mic_monitor.stop()
        _, selected_name = self._selected_device_details()
        try:
            self.devices, default_index = input_device_snapshot(refresh=True)
        except Exception as exc:
            self.devices = []
            self.status_var.set(f"读取麦克风失败：{exc}")
        values = [f"[{index}] {name}" for index, name in self.devices]
        self.device_combo["values"] = values
        if values:
            selected = find_saved_device_position(self.devices, selected_name, default_index)
            self.device_combo.current(selected if selected is not None else 0)
            self.root.after(250, self._start_mic_monitor)
        else:
            self.selected_device_var.set("没有找到可用麦克风")

    def _selected_device_index(self) -> int | None:
        position = self.device_combo.current()
        if 0 <= position < len(self.devices):
            return self.devices[position][0]
        return None

    def _selected_device_details(self) -> tuple[int | None, str]:
        position = self.device_combo.current()
        if 0 <= position < len(self.devices):
            return self.devices[position]
        return None, ""

    def _start_mic_monitor(self) -> None:
        if self.follower.running:
            return
        device_index = self._selected_device_index()
        if device_index is None:
            return
        self.status_var.set("正在接入所选麦克风…")
        self.mic_monitor.start(device_index)

    def _set_article_editor_text(self, text: str) -> None:
        self._ignore_article_modified = True
        try:
            self.article_text.delete("1.0", "end")
            self.article_text.insert("1.0", text)
            self.article_text.edit_reset()
            self.article_text.edit_modified(False)
        finally:
            self._ignore_article_modified = False

    def _on_article_modified(self, event: tk.Event | None = None) -> None:
        del event
        if not self.article_text.edit_modified():
            return
        self.article_text.edit_modified(False)
        if self._ignore_article_modified:
            return

        self._article_dirty = True
        self._schedule_article_refresh()
        self._schedule_article_source_save()
        self._schedule_preferences_save()
        self._update_article_source_label("saving")

    def _schedule_article_refresh(self) -> None:
        if self._article_refresh_after_id is not None:
            try:
                self.root.after_cancel(self._article_refresh_after_id)
            except tk.TclError:
                pass
        self._article_refresh_after_id = self.root.after(
            120,
            self._refresh_prompt_from_editor,
        )

    def _schedule_article_source_save(self) -> None:
        if self.article_source_path is None:
            return
        if self._article_save_after_id is not None:
            try:
                self.root.after_cancel(self._article_save_after_id)
            except tk.TclError:
                pass
        self._article_save_after_id = self.root.after(
            180,
            self._save_article_to_source,
        )

    def _refresh_prompt_from_editor(self) -> bool:
        self._article_refresh_after_id = None
        article = self.article_text.get("1.0", "end-1c")
        new_cues = build_cues(article, max_chars=10)
        old_cues = self.cues
        old_index = self.tracker.current_index if self.tracker is not None else 0

        self.cues = new_cues
        if not new_cues:
            self.tracker = None
            self.overlay.update_prompt([], 0, animate=False)
            self._update_progress()
            return False

        preserved_index = preserve_prompt_index(
            old_cues,
            old_index,
            new_cues,
        )
        self.tracker = PromptTracker(
            new_cues,
            threshold=float(self.threshold_var.get()),
            lookahead=2,
        )
        self.tracker.set_index(preserved_index)
        self.overlay.update_prompt(
            self.cues,
            self.tracker.current_index,
            animate=False,
        )
        self._update_progress()
        return True

    def _update_article_source_label(self, state: str = "saved") -> None:
        if self.article_source_path is None:
            self.article_source_var.set(
                "未关联原文件：可在下方直接删改文字；导入 TXT/Markdown 后可自动写回"
            )
            return
        source_path = str(self.article_source_path)
        if state == "saving":
            message = f"已关联原文件：{source_path} · 正在同步修改…"
        elif state == "error":
            message = f"已关联原文件：{source_path} · 自动保存失败，请查看下方状态"
        else:
            message = f"已关联原文件：{source_path} · 修改会自动写回"
        self.article_source_var.set(message)

    def _save_article_to_source(self, show_status: bool = False) -> bool:
        if self._article_save_after_id is not None:
            try:
                self.root.after_cancel(self._article_save_after_id)
            except tk.TclError:
                pass
            self._article_save_after_id = None

        if self.article_source_path is None:
            self._update_article_source_label()
            if show_status:
                self.status_var.set(
                    "当前文章没有关联原文件；提词窗口已同步，但没有文件可写回"
                )
            return False

        article = self.article_text.get("1.0", "end-1c")
        try:
            write_article_file(
                self.article_source_path,
                article,
                self.article_source_encoding,
            )
        except Exception as exc:
            LOGGER.exception("Could not save linked article source")
            self._update_article_source_label("error")
            self.status_var.set(f"原文件保存失败：{exc}")
            return False

        self._article_dirty = False
        self._update_article_source_label("saved")
        if show_status:
            self.status_var.set(
                f"已保存到原文件：{self.article_source_path.name}；提词窗口也已同步"
            )
        self._schedule_preferences_save()
        return True

    def _save_article_shortcut(self, event: tk.Event | None = None) -> str:
        del event
        self.save_article_as()
        return "break"

    def save_article_as(self) -> None:
        if self._article_dirty and self.article_source_path is not None:
            if not self._save_article_to_source(show_status=False):
                messagebox.showerror(
                    "原文章尚未保存",
                    "当前关联文章自动保存失败，请先处理保存问题。",
                    parent=self.root,
                )
                return

        initial_directory = (
            str(self.article_source_path.parent)
            if self.article_source_path is not None
            else str(APP_DIR)
        )
        initial_filename = (
            self.article_source_path.name
            if self.article_source_path is not None
            else "提词文稿.md"
        )
        path = filedialog.asksaveasfilename(
            title="把当前文稿保存为新文件",
            initialdir=initial_directory,
            initialfile=initial_filename,
            defaultextension=".md",
            filetypes=[
                ("Markdown", "*.md"),
                ("文本文件", "*.txt"),
            ],
        )
        if not path:
            return

        target_path = Path(path).resolve()
        encoding = (
            self.article_source_encoding
            if self.article_source_path is not None
            and target_path == self.article_source_path
            else "utf-8"
        )
        article = self.article_text.get("1.0", "end-1c")
        try:
            write_article_file(target_path, article, encoding)
        except Exception as exc:
            messagebox.showerror(
                "无法保存文稿",
                str(exc),
                parent=self.root,
            )
            return

        self.article_source_path = target_path
        self.article_source_encoding = encoding
        self._article_dirty = False
        self._refresh_prompt_from_editor()
        self._update_article_source_label()
        self._save_session()
        self.status_var.set(
            f"已另存并关联：{target_path.name}；后续修改会自动写回这个文件"
        )

    def import_article(self) -> None:
        if self._article_dirty and self.article_source_path is not None:
            if not self._save_article_to_source(show_status=False):
                messagebox.showerror(
                    "原文章尚未保存",
                    "当前关联文章保存失败，请先处理保存问题再导入另一篇文章。",
                    parent=self.root,
                )
                return
        path = filedialog.askopenfilename(
            title="选择文章",
            filetypes=[
                ("文章文件", "*.txt *.md"),
                ("文本文件", "*.txt"),
                ("Markdown", "*.md"),
                ("所有文件", "*.*"),
            ],
        )
        if not path:
            return
        try:
            source_path = Path(path).resolve()
            text, encoding = read_article_file(source_path)
        except Exception as exc:
            messagebox.showerror("无法导入文章", str(exc), parent=self.root)
            return
        self.article_source_path = source_path
        self.article_source_encoding = encoding
        self._article_dirty = False
        self._set_article_editor_text(text)
        self._refresh_prompt_from_editor()
        self._update_article_source_label()
        self._save_session()
        self.status_var.set(
            f"已导入并关联：{source_path.name}；今后的修改会自动写回"
        )

    def prepare_article(self) -> bool:
        if self._article_refresh_after_id is not None:
            try:
                self.root.after_cancel(self._article_refresh_after_id)
            except tk.TclError:
                pass
            self._article_refresh_after_id = None
        if not self._refresh_prompt_from_editor():
            messagebox.showwarning(
                "还没有文章",
                "请先粘贴文章，或点击“导入 TXT / Markdown”。",
                parent=self.root,
            )
            return False
        self._save_session()
        return True

    def start_following(self) -> None:
        if self.follower.running:
            return
        if not self.prepare_article():
            return
        device_index = self._selected_device_index()
        if device_index is None:
            messagebox.showwarning(
                "没有可用麦克风",
                "请选择麦克风后再开始。",
                parent=self.root,
            )
            return
        self.mic_monitor.stop()
        self.overlay_show()
        if self.follower.model_ready:
            self._set_start_phase("connecting")
            self.status_var.set("模型已预热；正在连接麦克风…")
        else:
            self._set_start_phase("loading")
            self.status_var.set("正在加载本地模型；麦克风频谱仍会继续显示")
        self.follower.start(device_index=device_index, use_gpu=self.use_gpu_var.get())

    def stop_following(self) -> None:
        self.follower.stop()
        self._set_start_phase("stopping")
        self.status_var.set("正在停止语音跟随…")

    def overlay_show(self) -> None:
        if not self.cues:
            article = self.article_text.get("1.0", "end").strip()
            if article:
                self.prepare_article()
        self.overlay.show()

    def recover_overlay(self) -> None:
        if not self.cues:
            article = self.article_text.get("1.0", "end").strip()
            if article and not self.prepare_article():
                return
        self.overlay.recover_near(self.root)
        self.status_var.set(
            "提词窗口已重新显示，并放回当前设置窗口所在屏幕"
        )

    def manual_move(self, direction: int) -> None:
        if self.tracker is None:
            if not self.prepare_article():
                return
        assert self.tracker is not None
        if direction < 0:
            self.tracker.previous()
        else:
            self.tracker.next()
        self.manual_hold_until = time.monotonic() + 1.0
        self.overlay.update_prompt(self.cues, self.tracker.current_index)
        self._update_progress()

    def manual_seek(self, index: int) -> None:
        if self.tracker is None:
            if not self.prepare_article():
                return
        assert self.tracker is not None
        self.tracker.set_index(index)
        self.manual_hold_until = time.monotonic() + 1.0
        self.overlay.update_prompt(self.cues, self.tracker.current_index)
        self._update_progress()
        self.status_var.set(
            f"已定位到第 {self.tracker.current_index + 1} 行；"
            "可以从中心高亮文字重新朗读"
        )

    def _set_browse_state(self, active: bool) -> None:
        self.browsing_prompt = active
        if active:
            self.status_var.set("正在浏览文稿；松开右键后中心行将成为朗读位置")
        else:
            self.manual_hold_until = time.monotonic() + 1.0

    def _handle_recognized_text(self, text: str) -> None:
        self.recognition_var.set(text)
        if self.tracker is None:
            return
        if self.browsing_prompt:
            return
        if time.monotonic() < self.manual_hold_until:
            return
        # Prevent an overlapping microphone window from instantly advancing twice.
        if time.monotonic() - self.last_advance_at < 0.80:
            return
        decision = self.tracker.process(text)
        if decision.advanced:
            self.last_advance_at = time.monotonic()
            self.overlay.update_prompt(self.cues, decision.current_index)
            self._update_progress()
            matched_number = (decision.matched_index or 0) + 1
            self.status_var.set(
                f"已对齐第 {matched_number} 行（匹配 {decision.score:.0%}），"
                "下一行已移到中心"
            )
            LOGGER.info(
                "Matched cue=%s score=%.3f next=%s",
                decision.matched_index,
                decision.score,
                decision.current_index,
            )
        else:
            self.status_var.set(
                f"已收音并识别；当前可见文稿最接近第 {decision.best_index + 1} 行，"
                f"匹配 {decision.score:.0%}，尚未达到 "
                f"{self.threshold_var.get():.0%}"
            )
            LOGGER.info(
                "No advance best_cue=%s score=%.3f threshold=%.3f",
                decision.best_index,
                decision.score,
                self.threshold_var.get(),
            )

    def _update_progress(self) -> None:
        if self.tracker is None or not self.cues:
            self.progress_var.set("0 / 0")
            return
        self.progress_var.set(f"{self.tracker.current_index + 1} / {len(self.cues)}")

    def _drain_events(self) -> None:
        latest_spectrum: tuple[list[float], float] | None = None
        try:
            while True:
                event_type, value = self.events.get_nowait()
                if event_type == "text":
                    self._handle_recognized_text(value)
                elif event_type == "status":
                    self.status_var.set(value)
                    if (
                        value.startswith("正在加载本地 Paraformer")
                        and self.start_phase != "idle"
                    ):
                        self._set_start_phase("loading")
                    elif (
                        value.startswith("正在打开麦克风")
                        and self.start_phase != "loading"
                    ):
                        self._set_start_phase("connecting")
                    elif (
                        value.startswith("正在聆听")
                        or value.startswith("麦克风已接入；正在等待")
                        or value.startswith("已收到人声")
                        or value.startswith("已收到声音")
                        or value.startswith("正在聆听并")
                    ):
                        self._set_start_phase("active")
                    if value == "语音跟随已停止":
                        self._set_start_phase("idle")
                        self.root.after(500, self._start_mic_monitor)
                elif event_type == "model_ready":
                    device = str(value).upper()
                    if self.start_phase == "idle":
                        self.status_var.set(
                            f"本地 Paraformer 已在 {device} 上预热；点击后可立即开始"
                        )
                    elif self.start_phase == "loading":
                        self._set_start_phase("connecting")
                        self.status_var.set("模型加载完成；正在连接并准备识别…")
                elif event_type == "monitor_status":
                    if not self.follower.running:
                        self.status_var.set(value)
                elif event_type == "spectrum":
                    latest_spectrum = value
                elif event_type == "error":
                    self.status_var.set(f"启动或识别失败：{value}")
                    self._set_start_phase("idle")
                    self.root.after(500, self._start_mic_monitor)
                    messagebox.showerror(
                        "语音跟随失败",
                        f"{value}\n\n可以先换一个麦克风再试。",
                        parent=self.root,
                    )
        except queue.Empty:
            pass
        if latest_spectrum is not None:
            bars, level = latest_spectrum
            self.spectrum_meter.update_spectrum(bars, level)
        self.spectrum_meter.render_frame()
        self.root.after(SPECTRUM_UI_INTERVAL_MS, self._drain_events)

    def _save_session(self) -> None:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        microphone_index, microphone_name = self._selected_device_details()
        data = {
            "preferences_version": PREFERENCES_VERSION,
            "article": self.article_text.get("1.0", "end-1c"),
            "article_source": {
                "path": (
                    str(self.article_source_path)
                    if self.article_source_path is not None
                    else ""
                ),
                "encoding": self.article_source_encoding,
            },
            "threshold": float(self.threshold_var.get()),
            "use_gpu": bool(self.use_gpu_var.get()),
            "topmost": bool(self.topmost_var.get()),
            "animation_fps": int(self.animation_fps_var.get()),
            "microphone": {
                "name": microphone_name,
                "index": microphone_index,
            },
            "main_geometry": self.root.geometry(),
            "main_window_state": self.root.state(),
            "overlay_geometry": self.overlay.geometry(),
        }
        SESSION_PATH.write_text(
            json.dumps(data, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def _restore_session(self) -> None:
        if not SESSION_PATH.exists():
            return
        try:
            data = json.loads(SESSION_PATH.read_text(encoding="utf-8"))
            self.threshold_var.set(float(data.get("threshold", 0.64)))
            self.use_gpu_var.set(bool(data.get("use_gpu", True)))
            self.topmost_var.set(bool(data.get("topmost", True)))
            article = str(data.get("article") or "")
            source = data.get("article_source") or {}
            source_path_text = str(source.get("path") or "").strip()
            restored_from_source = False
            if source_path_text:
                source_path = Path(source_path_text)
                if source_path.exists() and source_path.is_file():
                    try:
                        article, encoding = read_article_file(source_path)
                        self.article_source_path = source_path.resolve()
                        self.article_source_encoding = encoding
                        restored_from_source = True
                    except Exception:
                        LOGGER.exception("Could not restore linked article source")
                        self.article_source_var.set(
                            "上次关联的原文件无法读取：当前文稿只会同步到提词窗口"
                        )
                else:
                    self.article_source_var.set(
                        "上次关联的原文件已不存在：当前文稿只会同步到提词窗口"
                    )
            if article:
                self._set_article_editor_text(article)
                self._refresh_prompt_from_editor()
            if restored_from_source:
                self._update_article_source_label()
            elif not source_path_text:
                self._update_article_source_label()
            microphone = data.get("microphone") or {}
            saved_name = str(microphone.get("name") or "")
            raw_saved_index = microphone.get("index")
            try:
                saved_index = (
                    int(raw_saved_index) if raw_saved_index is not None else None
                )
            except (TypeError, ValueError):
                saved_index = None
            preferences_version = int(data.get("preferences_version", 1))
            if (
                preferences_version < PREFERENCES_VERSION
                and saved_name.casefold()
                in {
                    "microsoft 声音映射器 - input".casefold(),
                    "主声音捕获驱动程序".casefold(),
                }
            ):
                saved_name = ""
                saved_index = None
            saved_position = find_saved_device_position(
                self.devices,
                saved_name,
                saved_index,
            )
            if saved_position is not None:
                self.device_combo.current(saved_position)
            fps = 30 if int(data.get("animation_fps", 60)) == 30 else 60
            self.animation_fps_var.set(fps)
            self.overlay.set_animation_fps(fps)
            self.fps_button.configure(text=f"滚动帧率：{fps} FPS")
            self.overlay.set_topmost(self.topmost_var.get())
            main_geometry = str(data.get("main_geometry") or "")
            if main_geometry:
                self.root.geometry(main_geometry)
            if str(data.get("main_window_state") or "") == "zoomed":
                self.root.state("zoomed")
            self.overlay.set_position(str(data.get("overlay_geometry") or ""))
            self._threshold_changed(str(self.threshold_var.get()))
            self._update_progress()
        except Exception:
            pass

    def close(self) -> None:
        self.follower.stop()
        self.mic_monitor.stop()
        for after_name in (
            "_article_refresh_after_id",
            "_article_save_after_id",
        ):
            after_id = getattr(self, after_name)
            if after_id is not None:
                try:
                    self.root.after_cancel(after_id)
                except tk.TclError:
                    pass
                setattr(self, after_name, None)
        if self._article_dirty and self.article_source_path is not None:
            self._save_article_to_source(show_status=False)
        if self._preference_save_after_id is not None:
            try:
                self.root.after_cancel(self._preference_save_after_id)
            except tk.TclError:
                pass
            self._preference_save_after_id = None
        try:
            self._save_session()
        except Exception:
            pass
        self.root.destroy()

    def run(self) -> None:
        self.root.mainloop()


if __name__ == "__main__":
    TeleprompterApp().run()
