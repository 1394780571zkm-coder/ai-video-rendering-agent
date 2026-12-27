from __future__ import annotations

from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

from .asr import LocalFunASR, Progress
from .process import ffprobe, require_tool, run_command, write_json
from .progress import run_with_activity_progress
from .text import normalize_content


def media_qc(
    output_video: str | Path,
    original_script: str,
    asr: LocalFunASR,
    qc_dir: str | Path,
    *,
    progress: Progress | None = None,
    progress_start: float = 0.88,
    progress_end: float = 0.959,
    stage_prefix: str = "qc",
) -> dict[str, Any]:
    progress_start = max(0.0, min(1.0, float(progress_start)))
    progress_end = max(progress_start, min(1.0, float(progress_end)))

    def at(position: float) -> float:
        return progress_start + (progress_end - progress_start) * max(0.0, min(1.0, position))

    output = Path(qc_dir)
    output.mkdir(parents=True, exist_ok=True)
    if progress:
        progress(f"{stage_prefix}_transcription", at(0.0), "开始用 FunASR 独立复转写最终成片")
    recognized, tokens, transcription = asr.transcribe(
        output_video,
        output,
        progress=progress,
        prefix="final",
        stage_prefix=f"{stage_prefix}_transcribe",
        phase_start=at(0.0),
        phase_end=at(0.70),
    )
    expected = normalize_content(original_script)
    actual = normalize_content(recognized)
    similarity = SequenceMatcher(None, expected, actual).ratio()
    if progress:
        progress(f"{stage_prefix}_media_probe", at(0.76), "ffprobe 正在检查音视频流")
    probe = ffprobe(output_video)
    stream_types = {stream.get("codec_type") for stream in probe.get("streams", [])}
    stream_ok = {"video", "audio"}.issubset(stream_types)
    decode_ok = True
    decode_error = ""
    try:
        run_with_activity_progress(
            lambda: run_command(
                [
                    require_tool("ffmpeg"),
                    "-nostdin",
                    "-v",
                    "error",
                    "-i",
                    str(Path(output_video).resolve()),
                    "-f",
                    "null",
                    "-",
                ]
            ),
            progress=progress,
            stage=f"{stage_prefix}_media_decode",
            start_fraction=at(0.82),
            ceiling_fraction=at(0.98),
            message="FFmpeg 正在完整解码成片",
            time_constant_seconds=15.0,
        )
    except Exception as exc:  # pragma: no cover - exercised by corrupt media only
        decode_ok = False
        decode_error = str(exc)
    result = {
        "expected_text": expected,
        "recognized_text": actual,
        "similarity": round(similarity, 6),
        "semantic_qc_passed": similarity >= 0.85,
        "stream_qc_passed": stream_ok,
        "full_decode_ok": decode_ok,
        "decode_error": decode_error,
        "probe": probe,
        "transcription_character_count": len(tokens),
    }
    result["passed"] = bool(result["semantic_qc_passed"] and stream_ok and decode_ok)
    write_json(output / "qc-report.json", result)
    if progress:
        progress(f"{stage_prefix}_complete", at(1.0), "独立复转写、流检查和完整解码均已完成")
    return result
