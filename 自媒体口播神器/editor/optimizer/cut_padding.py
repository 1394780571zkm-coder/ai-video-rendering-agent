from __future__ import annotations

import math
from dataclasses import replace
from typing import Any

from .contracts import CharacterToken, MediaSegment


MAX_CUT_PADDING_MS = 60000
DEFAULT_CUT_PADDING_MS = 20


def validate_cut_padding(value: float) -> float:
    value = float(value)
    if not math.isfinite(value) or not 0 <= value <= MAX_CUT_PADDING_MS:
        raise ValueError("剪点外扩必须是 0–60000 毫秒之间的数值")
    return value


def apply_cut_padding(
    segments: list[MediaSegment],
    tokens: list[CharacterToken],
    source_duration_ms: float,
    *,
    start_padding_ms: float = 0,
    end_padding_ms: float = 0,
) -> tuple[list[MediaSegment], list[dict[str, Any]]]:
    """Extend final acoustic cuts without shrinking any original interval.

    All source characters protect their speech, including deleted takes. When
    both sides request the same gap, share only the available gap in proportion
    to their requests. Never move an original cut to resolve a conflict.
    """
    start_padding_ms = validate_cut_padding(start_padding_ms)
    end_padding_ms = validate_cut_padding(end_padding_ms)
    if not start_padding_ms and not end_padding_ms:
        return segments, []

    positions = {token.id: index for index, token in enumerate(tokens)}
    starts: list[float] = []
    ends: list[float] = []
    for index, segment in enumerate(segments):
        lower = max(0.0, segments[index - 1].end_ms if index else 0.0)
        upper = min(source_duration_ms, segments[index + 1].start_ms if index + 1 < len(segments) else source_duration_ms)
        first = positions.get(segment.start_character_id)
        last = positions.get(segment.end_character_id)
        # Missing anchors cannot authorize bringing unselected speech back.
        if first is None or last is None:
            lower, upper = segment.start_ms, segment.end_ms
        else:
            if first > 0:
                lower = max(lower, float(tokens[first - 1].end_ms))
            if last + 1 < len(tokens):
                upper = min(upper, float(tokens[last + 1].start_ms))
        starts.append(min(start_padding_ms, max(0.0, segment.start_ms - lower)))
        ends.append(min(end_padding_ms, max(0.0, upper - segment.end_ms)))

    for index in range(len(segments) - 1):
        gap = max(0.0, segments[index + 1].start_ms - segments[index].end_ms)
        requested = ends[index] + starts[index + 1]
        if requested > gap:
            ends[index] *= gap / requested
            starts[index + 1] = gap - ends[index]

    padded: list[MediaSegment] = []
    audit: list[dict[str, Any]] = []
    for index, segment in enumerate(segments):
        # Round extension down so floating point/serialization cannot cross a
        # protected edge or push a requested outward move inward.
        start_extension = math.floor(starts[index] * 10000) / 10000
        end_extension = math.floor(ends[index] * 10000) / 10000
        updated = replace(
            segment,
            start_ms=segment.start_ms - start_extension,
            end_ms=segment.end_ms + end_extension,
        )
        padded.append(updated)
        for edge, requested, actual, original, final in (
            ("start", start_padding_ms, start_extension, segment.start_ms, updated.start_ms),
            ("end", end_padding_ms, end_extension, segment.end_ms, updated.end_ms),
        ):
            audit.append({
                "segment_id": segment.id,
                "edge": edge,
                "requested_padding_ms": requested,
                "actual_padding_ms": actual,
                "original_cut_ms": original,
                "cut_ms": final,
                "limited_by_available_space": actual + 0.0001 < requested,
            })
    return padded, audit
