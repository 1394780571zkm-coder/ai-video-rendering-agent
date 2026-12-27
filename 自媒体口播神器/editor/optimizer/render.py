from __future__ import annotations

import math
import os
import subprocess
import time
import uuid
from functools import lru_cache
from dataclasses import asdict
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
from scipy.io import wavfile

from .acoustics import PCM, find_room_tone
from .contracts import CandidateResult, CharacterToken, MediaSegment
from .process import ffprobe, require_tool, run_command, run_ffmpeg, write_json, write_json_atomic


def _rms(samples: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(samples)) + 1e-12)) if samples.size else 0.0


def _db(value: float) -> float:
    return 20.0 * math.log10(max(value, 1e-9))


def _adaptive_right_edge(left: np.ndarray, right: np.ndarray, sample_rate: int) -> tuple[np.ndarray, dict[str, float]]:
    if not len(left) or not len(right):
        return right.copy(), {"gain_db": 0.0, "recovery_ms": 0.0, "left_rms_dbfs": -180.0, "right_rms_dbfs": -180.0}
    left_window = max(1, int(0.015 * sample_rate))
    right_window = max(1, int(0.010 * sample_rate))
    left_rms = _rms(left[-left_window:])
    right_rms = _rms(right[:right_window])
    if right_rms <= 1e-8 or left_rms <= 1e-8:
        gain = 1.0
    else:
        gain = min(1.0, left_rms / right_rms)
    # Protect consonant onsets even when the left edge is almost silent.
    gain = max(gain, 10.0 ** (-12.0 / 20.0))

    max_recovery = min(len(right), int(0.080 * sample_rate))
    min_recovery = min(max_recovery, int(0.020 * sample_rate))
    recovery = max(min_recovery, min(max_recovery, int(0.050 * sample_rate)))
    if max_recovery > min_recovery:
        block = max(1, int(0.005 * sample_rate))
        reference = _rms(right[min_recovery:max_recovery])
        for end in range(min_recovery, max_recovery + 1, block):
            start = max(0, end - block)
            if reference > 1e-8 and _rms(right[start:end]) >= reference * 0.85:
                recovery = end
                break

    output = right.copy()
    if recovery > 0 and gain < 0.999:
        u = np.linspace(0.0, 1.0, recovery, endpoint=True)
        smooth = 3.0 * u * u - 2.0 * u * u * u
        envelope = gain + (1.0 - gain) * smooth
        if output.ndim == 2:
            output[:recovery] *= envelope[:, None]
        else:
            output[:recovery] *= envelope
    return output, {
        "gain_db": round(_db(gain), 4),
        "recovery_ms": round(recovery * 1000.0 / sample_rate, 4),
        "left_rms_dbfs": round(_db(left_rms), 4),
        "right_rms_dbfs": round(_db(right_rms), 4),
    }


def _room_tone_slice(room_tone: np.ndarray, length: int) -> np.ndarray:
    if length <= 0:
        return room_tone[:0]
    if len(room_tone) == 0:
        return np.zeros((length,) + room_tone.shape[1:], dtype=np.float64)
    repeats = int(math.ceil(length / len(room_tone)))
    tiled = np.concatenate([room_tone] * repeats, axis=0)
    return tiled[:length].copy()


def assemble_audio(
    pcm: PCM,
    segments: list[MediaSegment],
    *,
    overlap_ms: float,
    use_room_tone: bool,
    room_tone: np.ndarray,
) -> tuple[np.ndarray, list[int], list[dict[str, float]], list[float]]:
    chunks: list[np.ndarray] = []
    for segment in segments:
        start = max(0, int(round(segment.start_ms * pcm.sample_rate / 1000.0)))
        end = min(len(pcm.samples), int(round(segment.end_ms * pcm.sample_rate / 1000.0)))
        chunks.append(pcm.samples[start:end].copy())
    if not chunks:
        raise RuntimeError("没有可渲染的保留片段")

    # Allocate once; repeatedly concatenating the entire prefix is quadratic.
    capacity = sum(len(chunk) for chunk in chunks)
    storage = np.empty((capacity,) + chunks[0].shape[1:], dtype=chunks[0].dtype)
    length = len(chunks[0])
    storage[:length] = chunks[0]
    output = storage[:length]
    seam_positions: list[int] = []
    seam_details: list[dict[str, float]] = []
    actual_overlaps_ms: list[float] = []
    requested_overlap = max(0, int(round(overlap_ms * pcm.sample_rate / 1000.0)))

    for right_original in chunks[1:]:
        right, detail = _adaptive_right_edge(output, right_original, pcm.sample_rate)
        overlap = min(requested_overlap, max(0, len(output) // 4), max(0, len(right) // 4))
        if overlap <= 0:
            seam_positions.append(len(output))
            actual_overlaps_ms.append(0.0)
            storage[length:length + len(right)] = right
            length += len(right)
            output = storage[:length]
            seam_details.append(detail)
            continue

        u = np.linspace(0.0, 1.0, overlap, endpoint=True)
        left_gain = np.cos(np.pi * u / 2.0)
        right_gain = np.sin(np.pi * u / 2.0)
        if output.ndim == 2:
            mix = output[-overlap:] * left_gain[:, None] + right[:overlap] * right_gain[:, None]
        else:
            mix = output[-overlap:] * left_gain + right[:overlap] * right_gain
        if use_room_tone:
            bridge = _room_tone_slice(room_tone, overlap)
            # Use real local room tone as a quiet continuity bed, never as digital silence.
            mix += bridge * 0.35
        seam_positions.append(len(output) - overlap // 2)
        actual_overlaps_ms.append(overlap * 1000.0 / pcm.sample_rate)
        storage[length - overlap:length] = mix
        storage[length:length + len(right) - overlap] = right[overlap:]
        length += len(right) - overlap
        output = storage[:length]
        detail["crossfade_ms"] = round(overlap * 1000.0 / pcm.sample_rate, 4)
        detail["room_tone_bridge"] = 1.0 if use_room_tone else 0.0
        seam_details.append(detail)
    return np.clip(output, -1.0, 1.0), seam_positions, seam_details, actual_overlaps_ms


def _spectral_distance(left: np.ndarray, right: np.ndarray) -> float:
    if len(left) < 8 or len(right) < 8:
        return 0.0
    size = min(len(left), len(right))
    left = left[-size:]
    right = right[:size]
    window = np.hanning(size)
    left_spec = np.log1p(np.abs(np.fft.rfft(left * window)))
    right_spec = np.log1p(np.abs(np.fft.rfft(right * window)))
    denominator = float(np.linalg.norm(left_spec) * np.linalg.norm(right_spec)) + 1e-12
    return float(np.clip(1.0 - np.dot(left_spec, right_spec) / denominator, 0.0, 2.0))


def score_audio(samples: np.ndarray, seam_positions: list[int], sample_rate: int) -> tuple[float, dict[str, float], list[dict[str, float]]]:
    mono = samples.mean(axis=1) if samples.ndim == 2 else samples
    window = max(8, int(round(0.010 * sample_rate)))
    details: list[dict[str, float]] = []
    for seam in seam_positions:
        left = mono[max(0, seam - window) : seam]
        right = mono[seam : min(len(mono), seam + window)]
        local = mono[max(0, seam - window) : min(len(mono), seam + window)]
        peak = float(np.max(np.abs(local))) + 1e-9 if len(local) else 1.0
        derivative = np.diff(local) if len(local) > 1 else np.array([0.0])
        jump = float(np.max(np.abs(derivative))) / peak
        rms_db_difference = abs(_db(_rms(left)) - _db(_rms(right)))
        spectral_distance = _spectral_distance(left, right)
        seam_score = 0.42 * min(jump, 2.0) + 0.33 * min(rms_db_difference / 18.0, 2.0) + 0.25 * spectral_distance
        details.append(
            {
                "position_ms": round(seam * 1000.0 / sample_rate, 4),
                "normalized_max_jump": round(jump, 6),
                "rms_db_difference": round(rms_db_difference, 6),
                "spectral_distance": round(spectral_distance, 6),
                "score": round(seam_score, 6),
            }
        )
    if not details:
        metrics = {"mean_jump": 0.0, "mean_rms_db_difference": 0.0, "mean_spectral_distance": 0.0, "mean_score": 0.0}
        return 0.0, metrics, details
    metrics = {
        "mean_jump": float(np.mean([item["normalized_max_jump"] for item in details])),
        "mean_rms_db_difference": float(np.mean([item["rms_db_difference"] for item in details])),
        "mean_spectral_distance": float(np.mean([item["spectral_distance"] for item in details])),
        "mean_score": float(np.mean([item["score"] for item in details])),
    }
    return metrics["mean_score"], {key: round(value, 6) for key, value in metrics.items()}, details


def write_wav(path: str | Path, sample_rate: int, samples: np.ndarray) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    data = np.round(np.clip(samples, -1.0, 1.0) * 32767.0).astype(np.int16)
    wavfile.write(target, sample_rate, data)
    return target


def build_candidates(
    pcm: PCM,
    segments: list[MediaSegment],
    tokens: list[CharacterToken],
    output_dir: str | Path,
    *,
    progress: Callable[[str, float, str], None] | None = None,
    progress_start: float = 0.60,
    progress_end: float = 0.69,
) -> tuple[CandidateResult, list[CandidateResult], dict[str, Any]]:
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    room_tone = find_room_tone(pcm, tokens)
    write_wav(output / "room-tone.wav", pcm.sample_rate, room_tone)
    if progress:
        progress("candidates_room_tone", progress_start, "已提取真实底噪，开始生成三种拼接候选")
    specs = [
        ("A-自适应音量", 0.0, False),
        ("B-自适应音量-等功率交叉", 10.0, False),
        ("C-自适应音量-等功率交叉-真实底噪", 10.0, True),
    ]
    results: list[CandidateResult] = []
    detail_payload: dict[str, Any] = {}
    span = max(0.0, progress_end - progress_start)
    for index, (name, overlap_ms, use_room_tone) in enumerate(specs):
        if progress:
            progress(
                f"candidate_{index + 1}",
                progress_start + span * (index + 0.25) / len(specs),
                f"生成并评分候选 {index + 1}/3：{name}",
            )
        samples, seams, seam_details, actual_overlaps = assemble_audio(
            pcm,
            segments,
            overlap_ms=overlap_ms,
            use_room_tone=use_room_tone,
            room_tone=room_tone,
        )
        wav_path = write_wav(output / f"{name}.wav", pcm.sample_rate, samples)
        score, metrics, scored_seams = score_audio(samples, seams, pcm.sample_rate)
        result = CandidateResult(
            name=name,
            wav_path=str(wav_path.resolve()),
            overlap_ms=overlap_ms,
            room_tone=use_room_tone,
            score=round(score, 6),
            metrics=metrics,
            seam_metrics=scored_seams,
        )
        results.append(result)
        detail_payload[name] = {
            "adaptive_gain": seam_details,
            "actual_overlaps_ms": [round(value, 4) for value in actual_overlaps],
            "sample_count": len(samples),
            "duration_ms": round(len(samples) * 1000.0 / pcm.sample_rate, 4),
        }
        if progress:
            progress(
                f"candidate_{index + 1}_complete",
                progress_start + span * (index + 1) / len(specs),
                f"候选 {index + 1}/3 已完成：{name}",
            )
    # Prefer the simpler candidate within a tiny score tie.
    results.sort(key=lambda item: (round(item.score, 4), item.room_tone, item.overlap_ms))
    selected = results[0]
    write_json(
        output / "candidate-scores.json",
        {
            "selected": selected.name,
            "candidates": [item.to_dict() for item in results],
            "details": detail_payload,
        },
    )
    if progress:
        progress("candidates_complete", progress_end, f"候选评分完成，选中：{selected.name}")
    return selected, results, detail_payload


def adjusted_video_segments(segments: list[MediaSegment], overlap_ms: float) -> list[tuple[float, float]]:
    result: list[tuple[float, float]] = []
    half = max(0.0, overlap_ms) / 2.0
    for index, segment in enumerate(segments):
        start = segment.start_ms + (half if index > 0 else 0.0)
        end = segment.end_ms - (half if index < len(segments) - 1 else 0.0)
        if end <= start:
            raise RuntimeError(f"片段过短，无法应用 {overlap_ms}ms 拼接: {segment.id}")
        result.append((start, end))
    return result


@lru_cache(maxsize=4)
def nvenc_available(executable: str) -> bool:
    try:
        run_command([
            executable, "-nostdin", "-v", "error", "-f", "lavfi", "-i",
            "color=size=1920x1080:rate=30", "-frames:v", "1", "-c:v", "h264_nvenc",
            "-f", "null", "-",
        ], timeout=15)
        return True
    except (OSError, RuntimeError, subprocess.SubprocessError):
        return False


def _concat_path(path: Path) -> str:
    # FFmpeg's concat parser uses its own quoting, not shell escaping.
    value = path.resolve().as_posix()
    if "\n" in value or "\r" in value:
        raise ValueError("媒体路径不能包含换行符")
    return "'" + value.replace("'", "'\\''") + "'"


def render_video(
    source_video: str | Path,
    chosen_wav: str | Path,
    segments: list[MediaSegment],
    output_path: str | Path,
    *,
    overlap_ms: float,
    video_preset: str = "fast",
    video_crf: int = 18,
    video_width: int | None = None,
    video_fps: float | None = None,
    encoder: str = "auto",
    progress: Callable[[float, str], None] | None = None,
    cancel_requested: Callable[[], bool] | None = None,
) -> Path:
    adjusted = adjusted_video_segments(segments, overlap_ms)
    if not adjusted:
        raise ValueError("没有可渲染的片段")
    if encoder not in {"auto", "h264_nvenc", "libx264"}:
        raise ValueError(f"不支持的视频编码器：{encoder}")
    source = Path(source_video).resolve()
    probe = ffprobe(source)
    video_stream = next((item for item in probe.get("streams", []) if item.get("codec_type") == "video"), None)
    if video_stream is None:
        raise ValueError("当前导出需要包含画面的视频文件")
    source_duration = float(probe.get("format", {}).get("duration") or 0)
    duration = sum(end - start for start, end in adjusted) / 1000.0
    executable = require_tool("ffmpeg")
    full_source = (
        len(adjusted) == 1 and abs(adjusted[0][0]) < 0.001
        and abs(adjusted[0][1] / 1000 - source_duration) < 0.001
        and video_width is None and video_fps is None
        and video_stream.get("codec_name") == "h264"
    )
    chosen_encoder = "copy" if full_source else (
        "h264_nvenc" if encoder == "auto" and nvenc_available(executable)
        else "libx264" if encoder == "auto" else encoder
    )
    target = Path(output_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    build_token = uuid.uuid4().hex
    temporary = target.with_name(f".{target.stem}.{build_token}.building.mp4")
    concat_file = temporary.with_suffix(".ffconcat")
    part_dir = target.with_name(f".{target.stem}.{build_token}.parts")
    log_path = target.with_suffix(".ffmpeg.log")
    rate = str(video_stream.get("r_frame_rate") or "30/1")
    try:
        numerator, denominator = rate.split("/")
        fps = float(numerator) / float(denominator)
        if fps <= 0:
            fps = 30.0
    except (ValueError, ZeroDivisionError):
        fps = 30.0
    target_fps = float(video_fps or fps)
    timescale = max(1000, int(round(target_fps * 1000)))
    use_cuda_decode = (
        chosen_encoder == "h264_nvenc"
        and str(video_stream.get("codec_name") or "").lower() in {"h264", "hevc"}
        and str(video_stream.get("pix_fmt") or "").lower() in {"yuv420p", "yuvj420p"}
    )

    if full_source:
        command = [
            executable, "-nostdin", "-y", "-v", "warning",
            "-i", str(source), "-i", str(Path(chosen_wav).resolve()),
            "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
            "-t", f"{duration:.6f}", "-shortest", str(temporary.resolve()),
        ]
    else:
        command = [
            executable, "-nostdin", "-y", "-v", "warning",
            "-f", "concat", "-safe", "0", "-i", str(concat_file.resolve()),
            "-i", str(Path(chosen_wav).resolve()),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
            "-t", f"{duration:.6f}", "-shortest", str(temporary.resolve()),
        ]

    started = time.monotonic()
    audit_path = target.with_suffix(".render.json")
    audit = {
        "encoder": chosen_encoder,
        "strategy": "stream_copy" if full_source else "per_segment_frame_exact_concat",
        "segment_count": len(adjusted),
        "expected_duration_seconds": duration,
        "command": command,
        "status": "running",
    }
    write_json_atomic(audit_path, audit)
    try:
        if full_source:
            run_ffmpeg(command, log_path=log_path, duration_seconds=duration, progress=progress, cancel_requested=cancel_requested)
        else:
            # Avoid FFmpeg concat demuxer inpoint/outpoint + select=concatdec_select,
            # which drops trailing GOP frames (~0.97s freeze before each cut) on HEVC/B-frame sources.
            # Instead, decode+encode each interval with accurate input seek and exact frame count,
            # then stream-copy concatenate with uniform codec/timescale parameters.
            part_dir.mkdir(parents=True, exist_ok=True)
            part_paths: list[Path] = []
            cum_seconds = 0.0
            emitted_frames = 0
            total_segments = len(adjusted)
            for idx, (start_ms, end_ms) in enumerate(adjusted):
                seg_dur = max(0.001, (end_ms - start_ms) / 1000.0)
                cum_seconds += seg_dur
                target_total = max(emitted_frames + 1, int(round(cum_seconds * target_fps)))
                n_frames = target_total - emitted_frames
                emitted_frames = target_total
                part_path = part_dir / f"seg_{idx:05d}.mp4"
                vf_parts = [f"fps={target_fps:.9f}:round=near"]
                if video_width is not None:
                    vf_parts.append(f"scale={int(video_width)}:-2")
                seg_cmd = [executable, "-nostdin", "-y", "-v", "warning"]
                if use_cuda_decode:
                    seg_cmd += ["-hwaccel", "cuda"]
                seg_cmd += [
                    "-ss", f"{start_ms / 1000.0:.6f}",
                    "-i", str(source),
                    "-an", "-sn", "-dn",
                    "-vf", ",".join(vf_parts),
                    "-frames:v", str(n_frames),
                    "-c:v", chosen_encoder,
                ]
                if chosen_encoder == "h264_nvenc":
                    seg_cmd += ["-preset", "p4", "-tune", "hq", "-rc", "vbr", "-cq", str(video_crf), "-b:v", "0"]
                else:
                    seg_cmd += ["-preset", video_preset, "-crf", str(video_crf)]
                seg_cmd += ["-pix_fmt", "yuv420p", "-video_track_timescale", str(timescale), str(part_path.resolve())]

                base_frac = (idx / total_segments) * 0.94
                span_frac = (1.0 / total_segments) * 0.94

                def _seg_progress(frac: float, _msg: str, _b: float = base_frac, _s: float = span_frac, _i: int = idx) -> None:
                    if progress:
                        progress(min(0.95, _b + max(0.0, min(1.0, frac)) * _s), f"精确切片渲染 {_i + 1}/{total_segments}")

                run_ffmpeg(
                    seg_cmd,
                    log_path=part_path.with_suffix(".log"),
                    duration_seconds=seg_dur,
                    progress=_seg_progress if progress else None,
                    cancel_requested=cancel_requested,
                )
                part_paths.append(part_path)

            concat_lines = [f"file {_concat_path(p)}" for p in part_paths]
            concat_file.write_text("\n".join(concat_lines) + "\n", encoding="utf-8")
            run_ffmpeg(
                command,
                log_path=log_path,
                duration_seconds=duration,
                progress=(lambda f, _: progress(0.95 + 0.04 * max(0.0, min(1.0, f)), "无损封装最终视频")) if progress else None,
                cancel_requested=cancel_requested,
            )

        result = ffprobe(temporary)
        streams = {item.get("codec_type") for item in result.get("streams", [])}
        actual = float(result.get("format", {}).get("duration") or 0)
        if not {"audio", "video"}.issubset(streams) or abs(actual - duration) > 0.25:
            raise RuntimeError(f"成片流或时长异常：期望 {duration:.3f}s，实际 {actual:.3f}s")
        os.replace(temporary, target)
        audit.update(status="completed", duration_seconds=actual)
        if progress:
            progress(1.0, f"{chosen_encoder} 编码完成")
    except Exception as exc:
        audit.update(status="failed", error=str(exc))
        raise
    finally:
        audit["elapsed_seconds"] = round(time.monotonic() - started, 3)
        write_json_atomic(audit_path, audit)
        temporary.unlink(missing_ok=True)
        concat_file.unlink(missing_ok=True)
        if part_dir.exists():
            import shutil
            shutil.rmtree(part_dir, ignore_errors=True)
    return target
