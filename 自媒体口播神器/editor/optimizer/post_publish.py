from __future__ import annotations

from dataclasses import dataclass
from difflib import SequenceMatcher
import math
from typing import Any

import numpy as np

from .acoustics import PCM, best_cut_ms
from .contracts import CharacterToken, MediaSegment, ScriptCharacter


MIN_RETRY_ANCHOR_CHARACTERS = 1
MAX_RETRY_ANCHOR_CHARACTERS = 6
MAX_RETRY_ATTEMPT_CHARACTERS = 8
MIN_RETRY_PAUSE_MS = 180.0
MAX_RETRY_PAUSE_MS = 2_000.0
EDGE_MAX_OUTWARD_EXTENSION_MS = 600.0
EDGE_SPEECH_PROTECTION_MS = 20.0
EDGE_FRAME_MS = 5.0
EDGE_MIN_QUIET_MS = 15.0


@dataclass(slots=True)
class RetryCandidate:
    kind: str
    start_index: int
    end_index: int
    restart_index: int
    anchor_text: str
    removed_text: str
    pause_before_restart_ms: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "start_index": self.start_index,
            "end_index": self.end_index,
            "restart_index": self.restart_index,
            "anchor_text": self.anchor_text,
            "removed_text": self.removed_text,
            "anchor_character_count": len(self.anchor_text),
            "earlier_attempt_character_count": self.end_index - self.start_index,
            "pause_before_restart_ms": round(self.pause_before_restart_ms, 4),
            "decision_basis": "later_restart_repeats_earlier_start_after_pause",
        }


def _token_text(tokens: list[CharacterToken]) -> str:
    return "".join(token.char for token in tokens)


def detect_retry_candidates(
    tokens: list[CharacterToken],
    expected_text: str,
) -> list[RetryCandidate]:
    """Separate reasonable spoken additions from failed starts/retries.

    Character count is never the decision rule. One to several extra spoken
    characters are retained when the speaker continues forward normally. They
    become removable only when a real pause is followed by a later restart that
    repeats the earlier start; then the earlier attempt is removed and the later
    take is retained. A one-character anchor authorizes only an exact one-char
    stutter, not a longer phrase that merely begins with the same common word.
    Repetition explicitly present in the expected script is always preserved.
    """

    characters = [token.char for token in tokens]
    raw: list[RetryCandidate] = []
    count = len(tokens)
    for first in range(count):
        latest_restart = min(count, first + MAX_RETRY_ATTEMPT_CHARACTERS + 1)
        for restart in range(first + MIN_RETRY_ANCHOR_CHARACTERS, latest_restart):
            pause = float(tokens[restart].start_ms - tokens[restart - 1].end_ms)
            if not MIN_RETRY_PAUSE_MS <= pause <= MAX_RETRY_PAUSE_MS:
                continue
            maximum_anchor = min(
                MAX_RETRY_ANCHOR_CHARACTERS,
                restart - first,
                count - restart,
            )
            for length in range(maximum_anchor, MIN_RETRY_ANCHOR_CHARACTERS - 1, -1):
                if characters[first : first + length] != characters[restart : restart + length]:
                    continue
                anchor = "".join(characters[first : first + length])
                removed = "".join(characters[first:restart])
                # A single shared character is enough for an exact stutter
                # ("我｜我觉得"), but not for a changed-tail phrase such as
                # "我个人｜我觉得". Longer shared prefixes may establish a
                # restart with a changed tail ("因为外国｜因为国外").
                if length == 1 and restart != first + 1:
                    continue
                observed_sequence = removed + anchor
                if observed_sequence in expected_text:
                    break
                kind = "tandem_repeat" if restart == first + length else "restart_with_changed_tail"
                raw.append(
                    RetryCandidate(
                        kind=kind,
                        start_index=first,
                        end_index=restart,
                        restart_index=restart,
                        anchor_text=anchor,
                        removed_text=removed,
                        pause_before_restart_ms=pause,
                    )
                )
                break

    # Prefer the widest explanation of the same restart and keep decisions
    # non-overlapping. This prevents nested anchors from deleting twice.
    selected: list[RetryCandidate] = []
    for candidate in sorted(
        raw,
        key=lambda item: (
            -(item.end_index - item.start_index),
            -len(item.anchor_text),
            item.start_index,
        ),
    ):
        if any(
            candidate.start_index < other.end_index and other.start_index < candidate.end_index
            for other in selected
        ):
            continue
        selected.append(candidate)
    return sorted(selected, key=lambda item: item.start_index)


def _presentation_unit_ranges(
    segments: list[MediaSegment],
    overlap_ms: float,
) -> dict[str, tuple[float, float]]:
    cursor = 0.0
    result: dict[str, tuple[float, float]] = {}
    for index, segment in enumerate(segments):
        start = cursor
        end = start + segment.duration_ms
        previous = result.get(segment.unit_id)
        result[segment.unit_id] = (
            min(previous[0], start) if previous else start,
            max(previous[1], end) if previous else end,
        )
        cursor = end - (overlap_ms if index < len(segments) - 1 else 0.0)
    return result


def _source_tokens_by_unit(
    segments: list[MediaSegment],
    tokens: list[CharacterToken],
) -> dict[str, list[CharacterToken]]:
    result: dict[str, dict[int, CharacterToken]] = {}
    for segment in segments:
        bucket = result.setdefault(segment.unit_id, {})
        for token in tokens:
            if not token.kept:
                continue
            midpoint = (token.start_ms + token.end_ms) / 2.0
            if segment.start_ms <= midpoint <= segment.end_ms:
                bucket[token.index] = token
    return {
        unit_id: [items[index] for index in sorted(items)]
        for unit_id, items in result.items()
    }


def _expected_text_by_unit(
    source_by_unit: dict[str, list[CharacterToken]],
    script: list[ScriptCharacter],
) -> dict[str, str]:
    result: dict[str, str] = {}
    for unit_id, tokens in source_by_unit.items():
        targets = [token.target_index for token in tokens if token.target_index is not None]
        if not targets:
            continue
        start, end = min(targets), max(targets)
        result[unit_id] = "".join(item.char for item in script[start : end + 1])
    return result


def _equal_character_map(
    final_tokens: list[CharacterToken],
    source_tokens: list[CharacterToken],
) -> dict[int, int]:
    matcher = SequenceMatcher(
        None,
        _token_text(final_tokens),
        _token_text(source_tokens),
        autojunk=False,
    )
    mapping: dict[int, int] = {}
    for final_start, source_start, size in matcher.get_matching_blocks():
        for offset in range(size):
            mapping[final_start + offset] = source_start + offset
    return mapping


def detect_post_publish_retries(
    final_tokens: list[CharacterToken],
    source_tokens: list[CharacterToken],
    script: list[ScriptCharacter],
    segments: list[MediaSegment],
    *,
    overlap_ms: float,
) -> tuple[set[int], list[dict[str, Any]]]:
    unit_ranges = _presentation_unit_ranges(segments, overlap_ms)
    source_by_unit = _source_tokens_by_unit(segments, source_tokens)
    expected_by_unit = _expected_text_by_unit(source_by_unit, script)
    removed_source_indices: set[int] = set()
    audit: list[dict[str, Any]] = []

    for unit_id, (start_ms, end_ms) in unit_ranges.items():
        final_unit = [
            token
            for token in final_tokens
            if start_ms <= (token.start_ms + token.end_ms) / 2.0 <= end_ms
        ]
        source_unit = source_by_unit.get(unit_id, [])
        expected = expected_by_unit.get(unit_id, "")
        if not final_unit or not source_unit or not expected:
            continue
        mapping = _equal_character_map(final_unit, source_unit)
        for candidate in detect_retry_candidates(final_unit, expected):
            mapped = [mapping.get(index) for index in range(candidate.start_index, candidate.end_index)]
            if any(index is None for index in mapped):
                audit.append(
                    {
                        "unit_id": unit_id,
                        **candidate.to_dict(),
                        "decision": "mapping_incomplete_preserved",
                    }
                )
                continue
            source_positions = [int(index) for index in mapped if index is not None]
            source_selection = [source_unit[index] for index in source_positions]
            if _token_text(source_selection) != candidate.removed_text:
                continue
            source_indices = {token.index for token in source_selection}
            if source_indices & removed_source_indices:
                continue
            removed_source_indices.update(source_indices)
            audit.append(
                {
                    "unit_id": unit_id,
                    **candidate.to_dict(),
                    "decision": "remove_earlier_keep_last",
                    "final_start_ms": final_unit[candidate.start_index].start_ms,
                    "final_end_ms": final_unit[candidate.end_index - 1].end_ms,
                    "source_start_character_id": source_selection[0].id,
                    "source_end_character_id": source_selection[-1].id,
                    "source_start_ms": source_selection[0].start_ms,
                    "source_end_ms": source_selection[-1].end_ms,
                }
            )
    return removed_source_indices, audit


def apply_retry_removals(
    segments: list[MediaSegment],
    tokens: list[CharacterToken],
    removed_token_indices: set[int],
) -> list[MediaSegment]:
    if not removed_token_indices:
        return list(segments)
    token_position = {token.id: index for index, token in enumerate(tokens)}
    members_by_segment: dict[str, list[CharacterToken]] = {}
    for segment in segments:
        first = token_position.get(segment.start_character_id)
        last = token_position.get(segment.end_character_id)
        if first is None or last is None:
            members_by_segment[segment.id] = []
            continue
        members_by_segment[segment.id] = [
            token
            for token in tokens[first : last + 1]
            if token.kept
            and token.end_ms > segment.start_ms
            and token.start_ms < segment.end_ms
        ]

    for token in tokens:
        if token.index in removed_token_indices:
            token.kept = False
            token.target_index = None
            token.target_char = None
            token.relation = "post_publish_retry_removed"

    cleaned: list[MediaSegment] = []
    for segment in segments:
        original = members_by_segment.get(segment.id, [])
        remaining = [token for token in original if token.kept]
        if not remaining:
            continue
        groups: list[list[CharacterToken]] = []
        current: list[CharacterToken] = []
        for token in remaining:
            if current and token.index != current[-1].index + 1:
                groups.append(current)
                current = []
            current.append(token)
        if current:
            groups.append(current)
        for group in groups:
            unchanged_start = bool(original and group[0].index == original[0].index)
            unchanged_end = bool(original and group[-1].index == original[-1].index)
            cleaned.append(
                MediaSegment(
                    id="",
                    unit_id=segment.unit_id,
                    start_ms=segment.start_ms if unchanged_start else float(group[0].start_ms),
                    end_ms=segment.end_ms if unchanged_end else float(group[-1].end_ms),
                    start_character_id=group[0].id,
                    end_character_id=group[-1].id,
                    text=_token_text(group),
                    reason=(
                        segment.reason
                        if len(groups) == 1 and unchanged_start and unchanged_end
                        else "post_publish_retry_cleanup"
                    ),
                )
            )
    for index, segment in enumerate(cleaned, 1):
        segment.id = f"M{index:04d}"
    return cleaned


def _dbfs(value: float) -> float:
    return 20.0 * math.log10(max(value, 1e-9))


def _frame_measurements(
    pcm: PCM,
    start_ms: float,
    end_ms: float,
    *,
    frame_ms: float = EDGE_FRAME_MS,
    mono: np.ndarray | None = None,
) -> list[dict[str, float]]:
    mono = np.asarray(pcm.mono if mono is None else mono, dtype=np.float64)
    start_sample = max(0, int(round(start_ms * pcm.sample_rate / 1000.0)))
    end_sample = min(len(mono), int(round(end_ms * pcm.sample_rate / 1000.0)))
    frame = max(8, int(round(frame_ms * pcm.sample_rate / 1000.0)))
    result: list[dict[str, float]] = []
    for offset in range(start_sample, end_sample, frame):
        window = mono[offset : min(end_sample, offset + frame)]
        if len(window) < 2:
            continue
        rms = float(np.sqrt(np.mean(np.square(window)) + 1e-12))
        taper = np.hanning(len(window))
        spectrum = np.fft.rfft(window * taper)
        spectral_rms = float(np.linalg.norm(spectrum) / max(1.0, len(window)))
        result.append(
            {
                "start_ms": offset * 1000.0 / pcm.sample_rate,
                "end_ms": min(end_sample, offset + frame) * 1000.0 / pcm.sample_rate,
                "rms_dbfs": _dbfs(rms),
                "spectral_dbfs": _dbfs(spectral_rms),
            }
        )
    return result


def _window_rms_dbfs(
    pcm: PCM,
    start_ms: float,
    end_ms: float,
    *,
    mono: np.ndarray | None = None,
) -> float:
    mono = np.asarray(pcm.mono if mono is None else mono, dtype=np.float64)
    start = max(0, int(round(start_ms * pcm.sample_rate / 1000.0)))
    end = min(len(mono), int(round(end_ms * pcm.sample_rate / 1000.0)))
    window = mono[start:end]
    if len(window) == 0:
        return -180.0
    return _dbfs(float(np.sqrt(np.mean(np.square(window)) + 1e-12)))


def _quiet_threshold(frames: list[dict[str, float]], speech_reference_dbfs: float) -> float:
    if not frames:
        return -45.0
    values = np.asarray([frame["rms_dbfs"] for frame in frames], dtype=np.float64)
    noise_floor = float(np.percentile(values, 20))
    relative_to_speech = max(speech_reference_dbfs, -36.0) - 12.0
    return min(-26.0, relative_to_speech, max(-48.0, noise_floor + 6.0))


def _quiet_runs(
    frames: list[dict[str, float]],
    threshold_dbfs: float,
    *,
    minimum_ms: float = EDGE_MIN_QUIET_MS,
) -> list[tuple[float, float]]:
    result: list[tuple[float, float]] = []
    start: float | None = None
    end = 0.0
    for frame in frames:
        quiet = (
            frame["rms_dbfs"] <= threshold_dbfs
            and frame["spectral_dbfs"] <= threshold_dbfs + 6.0
        )
        if quiet and start is None:
            start = frame["start_ms"]
        if quiet:
            end = frame["end_ms"]
        if not quiet and start is not None:
            if end - start >= minimum_ms:
                result.append((start, end))
            start = None
    if start is not None and end - start >= minimum_ms:
        result.append((start, end))
    return result


def _edge_phase(before_dbfs: float, after_dbfs: float) -> str:
    if after_dbfs >= before_dbfs + 3.0:
        return "rising"
    if after_dbfs <= before_dbfs - 3.0:
        return "falling"
    return "flat"


def refine_timeline_edges_to_decay(
    pcm: PCM,
    tokens: list[CharacterToken],
    segments: list[MediaSegment],
    *,
    maximum_extension_ms: float = EDGE_MAX_OUTWARD_EXTENSION_MS,
    speech_protection_ms: float = EDGE_SPEECH_PROTECTION_MS,
) -> tuple[list[MediaSegment], list[dict[str, Any]]]:
    """Expand audible cuts outward to a verified low-energy spectral valley.

    The pass never moves a boundary inward and never crosses the protected
    timestamp of a neighboring spoken character, including a deleted retry.
    """

    token_position = {token.id: index for index, token in enumerate(tokens)}
    mono = np.asarray(pcm.mono, dtype=np.float64)
    mono_pcm = PCM(pcm.sample_rate, mono)
    refined = [
        MediaSegment(
            id=segment.id,
            unit_id=segment.unit_id,
            start_ms=segment.start_ms,
            end_ms=segment.end_ms,
            start_character_id=segment.start_character_id,
            end_character_id=segment.end_character_id,
            text=segment.text,
            reason=segment.reason,
            pause_after_kind=segment.pause_after_kind,
        )
        for segment in segments
    ]
    audit: list[dict[str, Any]] = []

    for segment in refined:
        first_position = token_position.get(segment.start_character_id)
        last_position = token_position.get(segment.end_character_id)
        if first_position is None or last_position is None:
            continue
        first = tokens[first_position]
        last = tokens[last_position]
        previous = tokens[first_position - 1] if first_position > 0 else None
        following = tokens[last_position + 1] if last_position + 1 < len(tokens) else None

        for edge in ("start", "end"):
            current = segment.start_ms if edge == "start" else segment.end_ms
            before_dbfs = _window_rms_dbfs(pcm, current - 30.0, current - 10.0, mono=mono)
            at_dbfs = _window_rms_dbfs(pcm, current - 10.0, current + 10.0, mono=mono)
            after_dbfs = _window_rms_dbfs(pcm, current + 10.0, current + 30.0, mono=mono)
            speech_reference = after_dbfs if edge == "start" else before_dbfs
            if edge == "start":
                lower = max(0.0, current - maximum_extension_ms)
                if previous is not None:
                    lower = max(lower, previous.end_ms + speech_protection_ms)
                upper = min(current, float(first.start_ms))
            else:
                lower = max(current, float(last.end_ms))
                upper = min(pcm.duration_ms, current + maximum_extension_ms)
                if following is not None:
                    upper = min(upper, following.start_ms - speech_protection_ms)
            frames = _frame_measurements(pcm, lower, upper, mono=mono)
            threshold = _quiet_threshold(frames, speech_reference)
            runs = _quiet_runs(frames, threshold)
            safe_now = at_dbfs <= threshold
            chosen = current
            status = "already_quiet"
            metrics: dict[str, float] = {}
            if not safe_now:
                available = [run for run in runs if run[1] <= current] if edge == "start" else [run for run in runs if run[0] >= current]
                run = available[-1] if edge == "start" and available else available[0] if available else None
                if run is None:
                    status = "no_safe_quiet_before_neighbor_speech"
                else:
                    if edge == "start":
                        safe_lower = max(run[0], run[1] - 20.0)
                        safe_upper = max(safe_lower, run[1] - 5.0)
                        preferred = max(safe_lower, run[1] - 10.0)
                    else:
                        safe_lower = min(run[1], run[0] + 5.0)
                        safe_upper = min(run[1], run[0] + 20.0)
                        preferred = min(safe_upper, run[0] + 10.0)
                    chosen, metrics = best_cut_ms(
                        mono_pcm,
                        safe_lower,
                        safe_upper,
                        preferred_ms=preferred,
                    )
                    if edge == "start":
                        chosen = min(current, chosen)
                        segment.start_ms = round(chosen, 4)
                    else:
                        chosen = max(current, chosen)
                        segment.end_ms = round(chosen, 4)
                    status = "expanded_to_decay_quiet_zone"
            audit.append(
                {
                    "segment_id": segment.id,
                    "unit_id": segment.unit_id,
                    "edge": edge,
                    "status": status,
                    "phase_at_original_cut": _edge_phase(before_dbfs, after_dbfs),
                    "original_cut_ms": round(current, 4),
                    "refined_cut_ms": round(chosen, 4),
                    "outward_extension_ms": round(abs(chosen - current), 4),
                    "before_rms_dbfs": round(before_dbfs, 4),
                    "cut_rms_dbfs": round(at_dbfs, 4),
                    "after_rms_dbfs": round(after_dbfs, 4),
                    "quiet_threshold_dbfs": round(threshold, 4),
                    "search_lower_ms": round(lower, 4),
                    "search_upper_ms": round(upper, 4),
                    "neighbor_speech_protected": True,
                    "cut_metrics": {key: round(value, 8) for key, value in metrics.items()},
                }
            )
    return refined, audit
