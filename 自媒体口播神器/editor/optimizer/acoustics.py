from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

import numpy as np
from scipy.io import wavfile

from .contracts import CharacterToken, KeepUnit, MediaSegment
from .process import require_tool, run_command
@dataclass(slots=True)
class PCM:
    sample_rate: int
    samples: np.ndarray
    _mono: np.ndarray | None = field(default=None, init=False, repr=False)

    @property
    def mono(self) -> np.ndarray:
        # Source PCM stays immutable throughout editing. Reuse the downmix for
        # every boundary instead of scanning the entire recording for each cut.
        if self._mono is None:
            self._mono = self.samples.mean(axis=1) if self.samples.ndim == 2 else self.samples
        return self._mono

    @property
    def duration_ms(self) -> float:
        return len(self.samples) * 1000.0 / self.sample_rate


def extract_pcm(media_path: str | Path, wav_path: str | Path, *, sample_rate: int = 48000) -> PCM:
    target = Path(wav_path)
    target.parent.mkdir(parents=True, exist_ok=True)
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
            "2",
            "-ar",
            str(sample_rate),
            "-c:a",
            "pcm_s16le",
            str(target),
        ]
    )
    return load_pcm(target)


def load_pcm(wav_path: str | Path) -> PCM:
    """Load an existing PCM WAV using the same normalization as extraction."""

    rate, raw = wavfile.read(Path(wav_path))
    if np.issubdtype(raw.dtype, np.integer):
        scale = float(max(abs(np.iinfo(raw.dtype).min), np.iinfo(raw.dtype).max))
        samples = raw.astype(np.float64) / scale
    else:
        samples = raw.astype(np.float64)
    return PCM(rate, samples)


def _window_rms(signal: np.ndarray, center: int, radius: int) -> float:
    start = max(0, center - radius)
    end = min(len(signal), center + radius + 1)
    if end <= start:
        return 0.0
    return float(np.sqrt(np.mean(np.square(signal[start:end])) + 1e-12))


def best_cut_ms(
    pcm: PCM,
    minimum_ms: float,
    maximum_ms: float,
    *,
    preferred_ms: float | None = None,
) -> tuple[float, dict[str, float]]:
    """Choose a cut using energy, sample jump, slope and zero proximity."""

    signal = np.asarray(pcm.mono, dtype=np.float64)
    minimum_ms = max(0.0, minimum_ms)
    maximum_ms = min(pcm.duration_ms, maximum_ms)
    if maximum_ms <= minimum_ms:
        point = min(max(minimum_ms, 0.0), pcm.duration_ms)
        return point, {"score": 1.0, "rms": 0.0, "amplitude": 0.0, "slope": 0.0}
    start = max(1, int(round(minimum_ms * pcm.sample_rate / 1000.0)))
    end = min(len(signal) - 2, int(round(maximum_ms * pcm.sample_rate / 1000.0)))
    if end <= start:
        point = start * 1000.0 / pcm.sample_rate
        return point, {"score": 1.0, "rms": 0.0, "amplitude": 0.0, "slope": 0.0}
    # Roughly 0.25ms resolution is plenty and keeps the operation cheap.
    step = max(1, pcm.sample_rate // 4000)
    indices = np.arange(start, end + 1, step, dtype=np.int64)
    radius = max(1, int(round(pcm.sample_rate * 0.0015)))
    amplitude = np.abs(signal[indices])
    slope = np.abs(signal[indices + 1] - signal[indices - 1]) * 0.5
    rms = np.array([_window_rms(signal, int(index), radius) for index in indices])

    def normalized(values: np.ndarray) -> np.ndarray:
        scale = float(np.percentile(values, 90)) + 1e-9
        return np.clip(values / scale, 0.0, 2.0)

    score = 0.48 * normalized(rms) + 0.32 * normalized(amplitude) + 0.20 * normalized(slope)
    if preferred_ms is not None:
        distance = np.abs(indices * 1000.0 / pcm.sample_rate - preferred_ms)
        score += 0.025 * distance / max(1.0, maximum_ms - minimum_ms)
    best_position = int(np.argmin(score))
    best_index = int(indices[best_position])
    return best_index * 1000.0 / pcm.sample_rate, {
        "score": float(score[best_position]),
        "rms": float(rms[best_position]),
        "amplitude": float(amplitude[best_position]),
        "slope": float(slope[best_position]),
        "zero_crossing_proxy": float(amplitude[best_position]),
    }


def create_timeline(
    pcm: PCM,
    tokens: list[CharacterToken],
    units: list[KeepUnit],
    *,
    outward_ms: float = 30.0,
) -> tuple[list[MediaSegment], list[dict[str, object]]]:
    segments: list[MediaSegment] = []
    cut_audit: list[dict[str, object]] = []
    token_by_index = {token.index: token for token in tokens}

    def shared_boundary(left: CharacterToken, right: CharacterToken) -> float:
        return round(max(left.start_ms, min(right.end_ms, (left.end_ms + right.start_ms) / 2.0)), 4)

    for unit_index, unit in enumerate(units):
        group = [token_by_index[index] for index in unit.token_indices]
        first, last = group[0], group[-1]
        previous_unit = units[unit_index - 1] if unit_index else None
        next_unit = units[unit_index + 1] if unit_index + 1 < len(units) else None
        previous_adjacent = bool(
            previous_unit and previous_unit.token_indices[-1] + 1 == unit.token_indices[0]
        )
        next_adjacent = bool(next_unit and unit.token_indices[-1] + 1 == next_unit.token_indices[0])
        if previous_adjacent:
            previous_token = token_by_index[previous_unit.token_indices[-1]]
            start_ms = shared_boundary(previous_token, first)
            start_metrics = {"strategy": "shared_manual_review_boundary"}
        else:
            start_ms, start_metrics = best_cut_ms(
                pcm,
                max(0.0, first.start_ms - outward_ms),
                first.start_ms,
                preferred_ms=first.start_ms,
            )
        final_tail = 120.0 if unit is units[-1] else outward_ms
        if next_adjacent:
            next_token = token_by_index[next_unit.token_indices[0]]
            end_ms = shared_boundary(last, next_token)
            end_metrics = {"strategy": "shared_manual_review_boundary"}
        else:
            end_ms, end_metrics = best_cut_ms(
                pcm,
                last.end_ms,
                min(pcm.duration_ms, last.end_ms + final_tail),
                preferred_ms=last.end_ms,
            )
        if end_ms <= start_ms:
            start_ms = max(0.0, first.start_ms - 5.0)
            end_ms = min(pcm.duration_ms, last.end_ms + 5.0)
        segment = MediaSegment(
            id=f"M{len(segments) + 1:04d}",
            unit_id=unit.id,
            start_ms=round(start_ms, 4),
            end_ms=round(end_ms, 4),
            start_character_id=first.id,
            end_character_id=last.id,
            text="".join(token.char for token in group),
            reason=unit.reason,
        )
        segments.append(segment)
        cut_audit.extend(
            [
                {
                    "segment_id": segment.id,
                    "edge": "start",
                    "reason": "shared_manual_review_boundary" if previous_adjacent else "unit_start_outward_only",
                    "cut_ms": segment.start_ms,
                    "metrics": start_metrics,
                },
                {
                    "segment_id": segment.id,
                    "edge": "end",
                    "reason": (
                        "shared_manual_review_boundary"
                        if next_adjacent
                        else "final_voice_tail_protection"
                        if unit is units[-1]
                        else "unit_end_outward_only"
                    ),
                    "cut_ms": segment.end_ms,
                    "metrics": end_metrics,
                },
            ]
        )

    return segments, cut_audit


def speech_protected_mask(pcm: PCM, tokens: Iterable[CharacterToken], margin_ms: float = 20.0) -> np.ndarray:
    mask = np.zeros(len(pcm.samples), dtype=bool)
    for token in tokens:
        start = max(0, int((token.start_ms - margin_ms) * pcm.sample_rate / 1000.0))
        end = min(len(mask), int((token.end_ms + margin_ms) * pcm.sample_rate / 1000.0))
        mask[start:end] = True
    return mask


def find_room_tone(pcm: PCM, tokens: Iterable[CharacterToken], window_ms: float = 200.0) -> np.ndarray:
    mask = speech_protected_mask(pcm, tokens, margin_ms=20.0)
    mono = pcm.mono
    window = max(1, int(window_ms * pcm.sample_rate / 1000.0))
    step = max(1, window // 4)
    best_start: int | None = None
    best_rms = float("inf")
    for start in range(0, max(1, len(mono) - window), step):
        end = start + window
        if end > len(mono) or mask[start:end].any():
            continue
        rms = float(np.sqrt(np.mean(np.square(mono[start:end])) + 1e-12))
        # Reject digital silence: the Canvas explicitly asks for real room tone.
        if 1e-6 < rms < best_rms:
            best_start, best_rms = start, rms
    if best_start is None:
        # Safe fallback is a very quiet real source window, never generated zeros.
        rms_values: list[tuple[float, int]] = []
        for start in range(0, max(1, len(mono) - window), step):
            end = min(len(mono), start + window)
            rms_values.append((float(np.sqrt(np.mean(np.square(mono[start:end])) + 1e-12)), start))
        best_start = min(rms_values)[1] if rms_values else 0
    return pcm.samples[best_start : min(len(pcm.samples), best_start + window)].copy()
