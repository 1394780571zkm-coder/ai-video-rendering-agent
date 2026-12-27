from __future__ import annotations

from dataclasses import asdict
from pathlib import Path
from typing import Any, Callable

from .contracts import CharacterToken
from .cache import EditCache, transcription_tokens
from .process import require_tool, run_command, write_json
from .progress import run_with_activity_progress
from .text import is_content_character, repair_mojibake


Progress = Callable[[str, float, str], None]


class LocalFunASR:
    def __init__(self, model_root: str | Path, *, device: str = "cpu") -> None:
        self.model_root = Path(model_root).resolve()
        self.device = device
        self._model: Any | None = None
        required = ["paraformer-vad-punc", "fsmn-vad", "ct-punc"]
        missing = [name for name in required if not (self.model_root / name).is_dir()]
        if missing:
            raise FileNotFoundError(f"本地 FunASR 模型不完整: {', '.join(missing)}; 根目录={self.model_root}")

    def load(self) -> None:
        if self._model is not None:
            return
        from funasr import AutoModel

        self._model = AutoModel(
            model=str(self.model_root / "paraformer-vad-punc"),
            vad_model=str(self.model_root / "fsmn-vad"),
            punc_model=str(self.model_root / "ct-punc"),
            device=self.device,
            disable_update=True,
        )

    def transcribe(
        self,
        media_path: str | Path,
        output_dir: str | Path,
        *,
        progress: Progress | None = None,
        prefix: str = "source",
        stage_prefix: str = "transcribe",
        phase_start: float = 0.04,
        phase_end: float = 0.33,
        cache: EditCache | None = None,
    ) -> tuple[str, list[CharacterToken], dict[str, Any]]:
        phase_start = max(0.0, min(1.0, float(phase_start)))
        phase_end = max(phase_start, min(1.0, float(phase_end)))

        def at(position: float) -> float:
            return phase_start + (phase_end - phase_start) * max(0.0, min(1.0, position))

        output = Path(output_dir)
        output.mkdir(parents=True, exist_ok=True)
        wav_path = output / f"{prefix}-16k-mono.wav"
        if progress:
            progress(f"{stage_prefix}_extract", at(0.0), "FFmpeg 正在提取 16kHz 单声道音频")
        run_command(
            [
                require_tool("ffmpeg"),
                "-nostdin",
                "-y",
                "-v",
                "error",
                "-i",
                str(Path(media_path).resolve()),
                "-vn",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-c:a",
                "pcm_s16le",
                str(wav_path),
            ]
        )
        if cache is not None:
            cached = cache.load_transcription(wav_path, self.model_root)
            if cached is not None:
                tokens = transcription_tokens(cached)
                write_json(output / f"{prefix}-transcription.json", cached)
                if progress:
                    progress(f"{stage_prefix}_complete", at(1.0), f"已复用相同音频的逐字转写：{len(tokens)} 个字音")
                return cached["recognized_text"], tokens, cached
        if progress:
            progress(f"{stage_prefix}_audio_ready", at(0.10), "音频提取完成，准备本地识别环境")
            progress(
                f"{stage_prefix}_model_prepare",
                at(0.15),
                "校验 Paraformer、VAD 和标点模型",
            )
        run_with_activity_progress(
            self.load,
            progress=progress,
            stage=f"{stage_prefix}_model",
            start_fraction=at(0.18),
            ceiling_fraction=at(0.50),
            message="加载本地 FunASR 三个模型",
            time_constant_seconds=55.0,
        )
        if progress:
            progress(f"{stage_prefix}_model_ready", at(0.52), "FunASR 模型已就绪")
        raw_result = run_with_activity_progress(
            lambda: self._model.generate(
                input=str(wav_path),
                batch_size_s=300,
                sentence_timestamp=True,
            ),
            progress=progress,
            stage=f"{stage_prefix}_inference",
            start_fraction=at(0.54),
            ceiling_fraction=at(0.92),
            message="本地 FunASR 正在逐字识别",
            time_constant_seconds=30.0,
        )
        if progress:
            progress(f"{stage_prefix}_normalize", at(0.95), "整理逐字文本和时间戳")
        text, timestamp_pairs, diagnostics = normalize_funasr_result(raw_result)
        tokens = [
            CharacterToken(
                id=f"A{index + 1:04d}",
                index=index,
                char=char,
                start_ms=int(round(start_ms)),
                end_ms=max(int(round(end_ms)), int(round(start_ms)) + 1),
            )
            for index, (char, (start_ms, end_ms)) in enumerate(zip(text, timestamp_pairs))
        ]
        payload = {
            "recognized_text": text,
            "characters": [token.to_dict() for token in tokens],
            "diagnostics": diagnostics,
        }
        write_json(output / f"{prefix}-transcription.json", payload)
        if cache is not None:
            cache.save_transcription(payload)
        if progress:
            progress(f"{stage_prefix}_complete", at(1.0), f"逐字转写完成：{len(tokens)} 个字音")
        return text, tokens, payload


def normalize_funasr_result(raw_result: Any) -> tuple[str, list[tuple[float, float]], dict[str, Any]]:
    if not isinstance(raw_result, list) or not raw_result or not isinstance(raw_result[0], dict):
        raise RuntimeError(f"FunASR 返回格式不符合预期: {type(raw_result).__name__}")
    item = raw_result[0]
    raw_text = repair_mojibake(str(item.get("text", "")))
    content_chars = [char for char in raw_text if is_content_character(char)]
    timestamps = _normalize_timestamp_pairs(item.get("timestamp"))

    source = "top_level_timestamp"
    if len(timestamps) != len(content_chars):
        sentence_chars, sentence_timestamps = _from_sentence_info(item.get("sentence_info"))
        if sentence_chars and len(sentence_chars) == len(sentence_timestamps):
            content_chars, timestamps = sentence_chars, sentence_timestamps
            source = "sentence_info"
    if len(timestamps) != len(content_chars):
        raise RuntimeError(
            "FunASR 逐字数量与时间戳数量不一致: "
            f"characters={len(content_chars)}, timestamps={len(timestamps)}, keys={sorted(item.keys())}"
        )
    diagnostics = {
        "raw_text": raw_text,
        "character_count": len(content_chars),
        "timestamp_count": len(timestamps),
        "timestamp_source": source,
        "result_keys": sorted(item.keys()),
    }
    return "".join(content_chars), timestamps, diagnostics


def _normalize_timestamp_pairs(value: Any) -> list[tuple[float, float]]:
    if not isinstance(value, list):
        return []
    result: list[tuple[float, float]] = []
    for pair in value:
        if isinstance(pair, (list, tuple)) and len(pair) >= 2:
            try:
                result.append((float(pair[0]), float(pair[1])))
            except (TypeError, ValueError):
                pass
    return result


def _from_sentence_info(value: Any) -> tuple[list[str], list[tuple[float, float]]]:
    if not isinstance(value, list):
        return [], []
    characters: list[str] = []
    timestamps: list[tuple[float, float]] = []
    for sentence in value:
        if not isinstance(sentence, dict):
            continue
        sentence_text = [char for char in repair_mojibake(str(sentence.get("text", ""))) if is_content_character(char)]
        sentence_pairs = _normalize_timestamp_pairs(sentence.get("timestamp"))
        if len(sentence_text) == len(sentence_pairs):
            characters.extend(sentence_text)
            timestamps.extend(sentence_pairs)
            continue
        start = sentence.get("start")
        end = sentence.get("end")
        if sentence_text and isinstance(start, (int, float)) and isinstance(end, (int, float)) and end > start:
            step = (float(end) - float(start)) / len(sentence_text)
            for index, char in enumerate(sentence_text):
                characters.append(char)
                timestamps.append((float(start) + index * step, float(start) + (index + 1) * step))
    return characters, timestamps
