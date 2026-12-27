from __future__ import annotations

from dataclasses import dataclass, field, replace
import math
from typing import Any

import numpy as np
from scipy.signal import butter, sosfilt, sosfilt_zi

from .acoustics import PCM, best_cut_ms
from .contracts import CharacterToken, MediaSegment


MINIMUM_CONTINUOUS_SILENCE_MS = 1_000.0
SILENCE_THRESHOLD_DBFS = -45.0
SILENCE_ANALYSIS_FRAME_MS = 10.0
SILENCE_EDGE_INSIDE_MS = 20.0
SPEECH_BAND_LOW_HZ = 140.0
SPEECH_BAND_HIGH_HZ = 3_800.0
MIN_BANDPASS_SAMPLE_RATE = 8_000
MAX_TRANSIENT_PULSE_MS = 220.0


def _speech_band_sos(sample_rate: int) -> np.ndarray | None:
    """ Attenuate sub-140 Hz desk/mouse rumble and >3.8 kHz microswitch snaps."""
    if sample_rate < MIN_BANDPASS_SAMPLE_RATE:
        return None
    high_hz = min(SPEECH_BAND_HIGH_HZ, sample_rate * 0.45)
    if high_hz <= SPEECH_BAND_LOW_HZ * 1.2:
        return None
    return butter(
        4,
        [SPEECH_BAND_LOW_HZ, high_hz],
        btype="bandpass",
        fs=sample_rate,
        output="sos",
    )


def _filter_speech_band(samples: np.ndarray, sos: np.ndarray | None) -> np.ndarray:
    if sos is None or len(samples) < 8:
        return samples
    zi_base = sosfilt_zi(sos)
    zi = zi_base[:, :, None] * samples[0:1, :] if samples.ndim == 2 else zi_base * samples[0]
    filtered, _ = sosfilt(sos, samples, axis=0, zi=zi)
    return filtered


def _core_vocal_ratio(raw_window: np.ndarray, sample_rate: int) -> float:
    """Share of broadband energy in the 140-1200 Hz vocal fundamental/F1 band."""
    if sample_rate < MIN_BANDPASS_SAMPLE_RATE or len(raw_window) < 32:
        return 1.0
    mono = raw_window.mean(axis=1) if raw_window.ndim == 2 else raw_window
    mono = np.asarray(mono, dtype=np.float64) - float(np.mean(mono))
    taper = np.hanning(len(mono))
    power = np.square(np.abs(np.fft.rfft(mono * taper)))
    total = float(np.sum(power))
    if total <= 1e-18:
        return 0.0
    freqs = np.fft.rfftfreq(len(mono), d=1.0 / sample_rate)
    core = (freqs >= SPEECH_BAND_LOW_HZ) & (freqs <= 1_200.0)
    return float(np.sum(power[core]) / total)


def _estimate_speech_power(pcm: PCM, tokens: list[CharacterToken]) -> float | None:
    """Estimate the recording's spoken vocal-band reference power from ASR tokens."""
    candidates = [t for t in tokens if t.kept and t.end_ms > t.start_ms] or [
        t for t in tokens if t.end_ms > t.start_ms
    ]
    if not candidates:
        return None
    step = max(1, len(candidates) // 200)
    sr = pcm.sample_rate
    sos = _speech_band_sos(sr)
    powers: list[float] = []
    for token in candidates[::step]:
        start = max(0, int(round(token.start_ms * sr / 1000.0)))
        end = min(len(pcm.samples), int(round(token.end_ms * sr / 1000.0)))
        if end - start < 16:
            continue
        window = _filter_speech_band(pcm.samples[start:end], sos)
        power = (
            float(np.mean(np.square(window), axis=0).max())
            if window.ndim == 2
            else float(np.mean(np.square(window)))
        )
        if power > 1e-10:
            powers.append(power)
    if not powers:
        return None
    return float(np.percentile(powers, 60))


@dataclass(slots=True)
class SilenceRemoval:
    segment_id: str
    unit_id: str
    silence_start_ms: float
    silence_end_ms: float
    removed_start_ms: float
    removed_end_ms: float
    left_cut_metrics: dict[str, float]
    right_cut_metrics: dict[str, float]

    def to_dict(self) -> dict[str, Any]:
        return {
            "segment_id": self.segment_id,
            "unit_id": self.unit_id,
            "silence_start_ms": round(self.silence_start_ms, 4),
            "silence_end_ms": round(self.silence_end_ms, 4),
            "silence_duration_ms": round(self.silence_end_ms - self.silence_start_ms, 4),
            "removed_start_ms": round(self.removed_start_ms, 4),
            "removed_end_ms": round(self.removed_end_ms, 4),
            "removed_duration_ms": round(self.removed_end_ms - self.removed_start_ms, 4),
            "cut_strategy": "lowest_energy_valley_at_both_voiced_edges",
            "left_cut_metrics": {
                key: round(value, 8) for key, value in self.left_cut_metrics.items()
            },
            "right_cut_metrics": {
                key: round(value, 8) for key, value in self.right_cut_metrics.items()
            },
        }


def _continuous_silences(
    pcm: PCM,
    start_ms: float,
    end_ms: float,
    *,
    minimum_ms: float,
    threshold_dbfs: float,
    speech_power: float | None = None,
) -> list[tuple[float, float]]:
    if end_ms <= start_ms:
        return []
    start_sample = max(0, int(round(start_ms * pcm.sample_rate / 1000.0)))
    end_sample = min(len(pcm.samples), int(round(end_ms * pcm.sample_rate / 1000.0)))
    raw_samples = pcm.samples[start_sample:end_sample]
    if not len(raw_samples):
        return []
    frame = max(1, int(round(SILENCE_ANALYSIS_FRAME_MS * pcm.sample_rate / 1000.0)))
    n_frames = (len(raw_samples) + frame - 1) // frame
    # Use the louder channel so opposite stereo phases cannot cancel speech.
    levels = np.empty(n_frames, dtype=np.float64)
    peaks = np.empty(n_frames, dtype=np.float64)
    sos = _speech_band_sos(pcm.sample_rate)
    zi = None
    if sos is not None and len(raw_samples) >= 8:
        zi_base = sosfilt_zi(sos)
        zi = (
            zi_base[:, :, None] * raw_samples[0:1, :]
            if raw_samples.ndim == 2
            else zi_base * raw_samples[0]
        )
    for offset in range(0, len(raw_samples), frame * 4096):
        raw_block = raw_samples[offset : offset + frame * 4096]
        if zi is not None:
            block, zi = sosfilt(sos, raw_block, axis=0, zi=zi)
        else:
            block = raw_block
        whole = len(block) // frame * frame
        if whole:
            windows = block[:whole].reshape(whole // frame, frame, -1)
            levels[offset // frame : (offset + whole) // frame] = (
                np.mean(np.square(windows), axis=1).max(axis=1)
            )
            peaks[offset // frame : (offset + whole) // frame] = (
                np.max(np.abs(windows), axis=1).max(axis=1)
            )
        if whole < len(block):
            tail = block[whole:]
            levels[-1] = float(np.mean(np.square(tail), axis=0).max())
            peaks[-1] = float(np.max(np.abs(tail), axis=0).max())

    # Power in dBFS. Allow a steady noise floor + 8 dB and frames >= 20 dB
    # below spoken voice reference, capped at -35 dBFS so sustained -34 dBFS
    # audio remains protected.
    cap_power = 10.0 ** (-35.0 / 10.0)
    limit = 10.0 ** (threshold_dbfs / 10.0)
    if len(levels) >= 50:
        floor = float(np.percentile(levels, 20))
        limit = max(limit, min(cap_power, floor * 6.3))
    has_speech_ref = speech_power is not None and speech_power > 1e-12
    if has_speech_ref:
        limit = max(limit, min(cap_power, float(speech_power) * 0.01))

    silent_frames = levels <= limit
    # Suppress non-speech mouse clicks, keyboard typing bursts, and low-volume
    # micro-fluctuations inside inter-word gaps without clipping boundary tails.
    if len(levels) >= 5 and not silent_frames.all():
        active = ~silent_frames
        bridged = active.copy()
        if len(bridged) >= 3:
            bridged[1:-1] |= bridged[:-2] & bridged[2:]
        edges = np.flatnonzero(np.diff(np.r_[False, bridged, False]))
        starts, ends = edges[::2], edges[1::2]

        speech_db = 10.0 * math.log10(float(speech_power)) if has_speech_ref else -20.0
        speech_band_gate = (
            float(speech_power) * 0.10 if has_speech_ref else 10.0 ** (-30.0 / 10.0)
        )
        loud_frames = levels >= max(limit * 4.0, speech_band_gate)
        quiet_short_db = min(-24.0, speech_db - 10.0) if has_speech_ref else -28.0
        quiet_medium_db = min(-26.0, speech_db - 11.5) if has_speech_ref else -31.0

        for s_idx, e_idx in zip(starts, ends):
            if s_idx == 0 or e_idx == len(levels):
                continue
            pulse_ms = int(e_idx - s_idx) * SILENCE_ANALYSIS_FRAME_MS
            if pulse_ms > MAX_TRANSIENT_PULSE_MS:
                continue

            p_mean_power = float(np.mean(levels[s_idx:e_idx]) + 1e-18)
            p_rms_db = 10.0 * math.log10(p_mean_power)
            p_peak = float(np.max(peaks[s_idx:e_idx]) + 1e-18)
            crest_db = 20.0 * math.log10(p_peak) - p_rms_db

            center = (int(s_idx) + int(e_idx)) // 2
            w0 = max(0, center - 30)
            w1 = min(len(levels), center + 30)
            speech_duty = float(np.mean(loud_frames[w0:w1]))

            is_transient_noise = False
            if pulse_ms <= 30.0:
                is_transient_noise = speech_duty <= 0.45
            elif pulse_ms <= 130.0:
                if p_rms_db <= quiet_short_db and speech_duty <= 0.35:
                    is_transient_noise = True
                elif crest_db >= 8.5 and speech_duty <= 0.40:
                    raw_slice = raw_samples[
                        int(s_idx) * frame : min(len(raw_samples), int(e_idx) * frame)
                    ]
                    is_transient_noise = (
                        p_rms_db <= speech_db - 3.0
                        or crest_db >= 12.0
                        or _core_vocal_ratio(raw_slice, pcm.sample_rate) < 0.55
                    )
            else:
                if p_rms_db <= quiet_medium_db and crest_db >= 6.5 and speech_duty <= 0.30:
                    is_transient_noise = True
                elif crest_db >= 10.5 and speech_duty <= 0.30:
                    raw_slice = raw_samples[
                        int(s_idx) * frame : min(len(raw_samples), int(e_idx) * frame)
                    ]
                    is_transient_noise = (
                        p_rms_db <= speech_db - 4.0
                        or crest_db >= 13.5
                        or _core_vocal_ratio(raw_slice, pcm.sample_rate) < 0.55
                    )

            if is_transient_noise:
                silent_frames[s_idx:e_idx] = True

    result: list[tuple[float, float]] = []
    run_start: int | None = None
    for index in range(len(silent_frames) + 1):
        is_silent = index < len(silent_frames) and silent_frames[index]
        if is_silent and run_start is None:
            run_start = index
        if not is_silent and run_start is not None:
            silence_start = start_sample + run_start * frame
            silence_end = min(end_sample, start_sample + index * frame)
            duration_ms = (silence_end - silence_start) * 1000.0 / pcm.sample_rate
            if duration_ms >= minimum_ms:
                result.append(
                    (
                        silence_start * 1000.0 / pcm.sample_rate,
                        silence_end * 1000.0 / pcm.sample_rate,
                    )
                )
            run_start = None
    return result


def detect_speech_gaps(
    pcm: PCM,
    tokens: list[CharacterToken],
    *,
    threshold_dbfs: float = SILENCE_THRESHOLD_DBFS,
) -> list[tuple[float, float]]:
    """Measure only between existing word timestamps, with no model inference.
    Keep short runs too, as they may join across cuts on the final timeline.
    """
    speech_power = _estimate_speech_power(pcm, tokens)
    gaps = []
    left = 0.0
    for token in tokens:
        if left > 0 and token.start_ms > left:
            gaps.extend(_continuous_silences(
                pcm,
                left,
                token.start_ms,
                minimum_ms=0,
                threshold_dbfs=threshold_dbfs,
                speech_power=speech_power,
            ))
        left = max(left, float(token.end_ms))
    return gaps


@dataclass(slots=True)
class _RetainedPause:
    start_ms: float
    end_ms: float
    pieces: list[tuple[MediaSegment, float, float]] = field(default_factory=list)


def remove_final_audio_long_silences(
    pcm: PCM,
    tokens: list[CharacterToken],
    segments: list[MediaSegment],
    *,
    minimum_ms: float = MINIMUM_CONTINUOUS_SILENCE_MS,
    threshold_dbfs: float = SILENCE_THRESHOLD_DBFS,
    gaps: list[tuple[float, float]] | None = None,
) -> tuple[list[MediaSegment], list[dict[str, Any]]]:
    """Count only retained audio, joining pauses that straddle edit boundaries."""
    if gaps is None:
        gaps = detect_speech_gaps(pcm, tokens, threshold_dbfs=threshold_dbfs)
    runs: list[_RetainedPause] = []
    offset = 0.0
    gap_index = 0
    for segment in segments:
        while gap_index < len(gaps) and gaps[gap_index][1] <= segment.start_ms:
            gap_index += 1
        for i in range(gap_index, len(gaps)):
            start, end = gaps[i]
            if start >= segment.end_ms:
                break
            start, end = max(segment.start_ms, start), min(segment.end_ms, end)
            position = offset + (start - segment.start_ms)
            if not runs or position > runs[-1].end_ms + 1e-6:
                runs.append(_RetainedPause(position, position))
            runs[-1].end_ms = position + (end - start)
            runs[-1].pieces.append((segment, start, end))
        offset += segment.duration_ms

    removals: dict[str, list[tuple[float, float]]] = {}
    audit = []
    for pause in runs:
        begin, finish, pieces = pause.start_ms, pause.end_ms, pause.pieces
        if begin <= 0 or finish >= offset or finish - begin + 1e-6 < minimum_ms:
            continue
        first, start, first_end = pieces[0]
        last, last_start, end = pieces[-1]
        a, lm = best_cut_ms(pcm, start, min(first_end, start + SILENCE_EDGE_INSIDE_MS), preferred_ms=start)
        b, rm = best_cut_ms(pcm, max(last_start, end - SILENCE_EDGE_INSIDE_MS), end, preferred_ms=end)
        for segment, lo, hi in pieces:
            if segment is first:
                lo = max(lo, min(a, hi))
            if segment is last:
                hi = min(hi, max(b, lo))
            if hi > lo:
                removals.setdefault(segment.id, []).append((lo, hi))
        item = SilenceRemoval(first.id, first.unit_id, start, end, a, b, lm, rm).to_dict()
        # A pre-existing cut between pieces is not part of the new removal.
        item["silence_duration_ms"] = round(finish - begin, 4)
        item["removed_duration_ms"] = round(finish - begin - (a - start) - (end - b), 4)
        audit.append(item)

    if not audit:
        return segments, []
    positions = {token.id: index for index, token in enumerate(tokens)}
    cleaned = []
    for segment in segments:
        cursor = segment.start_ms
        cuts = removals.get(segment.id, [])
        for stop, resume in [*cuts, (segment.end_ms, segment.end_ms)]:
            if stop > cursor:
                part = replace(segment, id=f"M{len(cleaned)+1:04d}",
                               start_ms=round(cursor, 4), end_ms=round(stop, 4))
                if cuts:
                    part.reason = "final_audio_long_silence_cleanup"
                    if stop < segment.end_ms:
                        part.pause_after_kind = "none"
                    if segment.start_character_id in positions and segment.end_character_id in positions:
                        members = tokens[positions[segment.start_character_id]:positions[segment.end_character_id]+1]
                        members = [t for t in members if t.kept and t.end_ms > cursor and t.start_ms < stop]
                        part.start_character_id = members[0].id if members else ""
                        part.end_character_id = members[-1].id if members else ""
                        part.text = "".join(t.char for t in members)
                cleaned.append(part)
            cursor = resume
    return cleaned, audit
