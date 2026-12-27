"""Low-latency inference for the bundled Paraformer/FSMN short speech windows."""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import shutil
import tempfile


LOGGER = logging.getLogger("teleprompter")


def _cached_weights(source: Path) -> Path:
    # On Windows the workbench can live on a slow removable/mechanical disk.
    # Cache only model data, never Python modules or executables.
    if os.name != "nt" or source.drive.lower() == Path.home().drive.lower():
        return source
    try:
        info = source.stat()
        directory = Path.home() / ".cache" / "ai-video-desktop-workbench" / "voice"
        directory.mkdir(parents=True, exist_ok=True)
        cached = directory / source.name
        if cached.exists():
            existing = cached.stat()
            if (existing.st_size, existing.st_mtime_ns) == (info.st_size, info.st_mtime_ns):
                return cached
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as f:
            temporary = Path(f.name)
            with source.open("rb") as src:
                shutil.copyfileobj(src, f, length=8 * 1024 * 1024)
        try:
            shutil.copystat(source, temporary)
            temporary.replace(cached)
        finally:
            temporary.unlink(missing_ok=True)
        return cached
    except OSError:
        LOGGER.warning("Voice cache unavailable, reading original weights", exc_info=True)
        return source


def _cmvn(path):
    import numpy as np

    lines = path.read_text(encoding="utf-8").splitlines()
    return tuple(
        np.fromstring(lines[i + 1].split("[")[1].split("]")[0], sep=" ", dtype=np.float32)
        for i, line in enumerate(lines) if line.startswith(("<AddShift>", "<Rescale>"))
    )


def _features(frames, width, step, normalization):
    import numpy as np

    # Centre each low-frame-rate stack on its input frame, repeating edge frames.
    indices = np.arange(0, len(frames), step)[:, None] + np.arange(width) - width // 2
    stacked = frames[indices.clip(0, len(frames) - 1)].reshape(1, len(indices), -1)
    shift, scale = normalization
    return (stacked + shift) * scale


def decode(tokens, ids):
    words = []
    for index in ids:
        token = tokens[index]
        if token.startswith("<") or token == " ":
            continue
        if words and words[-1].endswith("@@"):
            words[-1] = words[-1][:-2] + token
        else:
            words.append(token)
    return " ".join(words).removesuffix("@@")


class LiveParaformer:
    def __init__(self, asr: Path, vad: Path):
        import kaldi_native_fbank as knf
        import numpy as np
        import onnxruntime as ort

        root = asr.parent / "live"
        options = ort.SessionOptions()
        options.intra_op_num_threads = min(4, os.cpu_count() or 1)
        options.inter_op_num_threads = 1
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        options.add_session_config_entry("session.disable_prepacking", "1")

        def session(path):
            return ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])

        original_vad = root / "fsmn.onnx"
        vad_path = _cached_weights(original_vad)
        try:
            self.vad = session(vad_path)
        except Exception:
            if vad_path == original_vad:
                raise
            LOGGER.warning("Invalid local VAD cache, retrying source", exc_info=True)
            self.vad = session(original_vad)
        self.vad_cache = {
            item.name: np.zeros(item.shape, np.float32) for item in self.vad.get_inputs()[1:]
        }
        self.vad_cmvn = _cmvn(vad / "am.mvn")
        self.asr_cmvn = _cmvn(asr / "am.mvn")
        self.tokens = json.loads((asr / "tokens.json").read_text(encoding="utf-8"))
        self.options = knf.FbankOptions()
        self.options.frame_opts.dither = 0
        self.options.frame_opts.window_type = "hamming"
        self.options.mel_opts.num_bins = 80
        original = root / "paraformer.int8.ort"
        path = _cached_weights(original)
        try:
            self.asr = session(path)
        except Exception:
            if path == original:
                raise
            LOGGER.warning("Invalid local voice cache, retrying source", exc_info=True)
            self.asr = session(original)
        # Int8 ONNX already runs 3.6s windows in <100ms without importing multi-GB PyTorch/CUDA DLLs.
        self.fast_local_ready = True

    def warmup(self) -> None:
        import numpy as np

        dummy_vad = np.zeros((1, 8, int(self.vad_cmvn[0].shape[-1])), dtype=np.float32)
        self.vad.run(["logits"], {"speech": dummy_vad, **self.vad_cache})
        dummy_asr = np.zeros((1, 4, int(self.asr_cmvn[0].shape[-1])), dtype=np.float32)
        self.asr.run(
            ["logits", "token_num"],
            {
                "speech": dummy_asr,
                "speech_lengths": np.array([dummy_asr.shape[1]], dtype=np.int32),
            },
        )

    def recognize(self, audio):
        import kaldi_native_fbank as knf
        import numpy as np

        bank = knf.OnlineFbank(self.options)
        bank.accept_waveform(16000, (audio * 32768).tolist())
        if bank.num_frames_ready < 20:
            return ""
        frames = np.stack([bank.get_frame(i) for i in range(bank.num_frames_ready)])
        vad_input = _features(frames, 5, 1, self.vad_cmvn)
        scores, = self.vad.run(["logits"], {"speech": vad_input, **self.vad_cache})
        # FSMN class 0 is silence. Require 150 ms of speech in a 200 ms window.
        speech = (scores[0, :, 0] <= 0.2).astype(np.int32)
        if np.convolve(speech, np.ones(20, np.int32), mode="valid").max() < 15:
            return ""
        feats = _features(frames, 7, 6, self.asr_cmvn)
        logits, length = self.asr.run(["logits", "token_num"], {
            "speech": feats, "speech_lengths": np.array([feats.shape[1]], dtype=np.int32),
        })
        return decode(self.tokens, logits[0, :int(length.item())].argmax(axis=-1))
