from __future__ import annotations

import hashlib
import json
import math
import wave
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

import numpy as np

from .acoustics import find_room_tone, load_pcm
from .contracts import CharacterToken, MediaSegment
from .process import AtomicWriteBusyError, ffprobe, require_tool, run_command, write_json, write_json_atomic
from .render import assemble_audio, render_video, write_wav


DEFAULT_STEP_MS = 20.0
ABSOLUTE_MIN_SEGMENT_US = 40_000
MAX_ADJUSTMENT_US = 10_000_000


class TimelineError(ValueError):
    """Base class for editable-timeline validation failures."""


class TimelineConflict(TimelineError):
    """The requested edit would overlap a neighbor or collapse a segment."""


class TimelineRevisionConflict(TimelineError):
    """The browser edited an older timeline revision."""


def _read_json(path: str | Path) -> dict[str, Any]:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _atomic_write_json(path: str | Path, payload: dict[str, Any]) -> Path:
    target = Path(path)
    try:
        write_json_atomic(target, payload)
    except AtomicWriteBusyError as exc:
        raise TimelineError("Windows 正在短暂占用时间线文件，本次保存未生效；程序会保留界面修改并自动重试") from exc
    return target


def _to_us(milliseconds: float) -> int:
    value = float(milliseconds)
    if not np.isfinite(value):
        raise TimelineError("毫秒值必须是有限数字")
    return int(round(value * 1000.0))


def _to_ms(microseconds: int) -> float:
    return round(int(microseconds) / 1000.0, 4)


def editable_timeline_path(output_dir: str | Path) -> Path:
    return Path(output_dir) / "timeline" / "manual-edits.json"


def _active_timeline_path(output_dir: str | Path) -> Path:
    output = Path(output_dir).resolve()
    report = _read_json(output / "report.json")
    artifacts = report.get("artifacts") or {}
    candidate = artifacts.get("active_timeline") or artifacts.get("timeline")
    path = Path(str(candidate)).resolve() if candidate else (output / "timeline" / "timeline.json").resolve()
    if not path.is_file():
        raise TimelineError("实际成片使用的自动时间线不存在")
    return path


def _source_duration_us(output_dir: str | Path) -> int:
    report = _read_json(Path(output_dir) / "report.json")
    duration = float(report.get("source_duration_seconds", 0.0) or 0.0)
    if not math.isfinite(duration) or duration <= 0:
        # Streaming/unfinished MKV headers may omit duration. These are the
        # complete source audio extractions, never the shortened candidate WAV.
        for relative in ("audio/source-48k-stereo.wav", "transcription/source-16k-mono.wav"):
            try:
                with wave.open(str(Path(output_dir) / relative), "rb") as audio:
                    duration = audio.getnframes() / audio.getframerate()
                if duration > 0:
                    break
            except (OSError, EOFError, wave.Error, ZeroDivisionError):
                continue
    if not math.isfinite(duration) or duration <= 0:
        source = Path(str(report.get("source_video", "")))
        if source.is_file():
            duration = float(ffprobe(source).get("format", {}).get("duration", 0.0) or 0.0)
    if not math.isfinite(duration) or duration <= 0:
        raise TimelineError("无法取得原片时长，不能建立可编辑时间线")
    return int(round(duration * 1_000_000.0))


def _join_policy(output_dir: str | Path) -> dict[str, Any]:
    selected = _read_json(Path(output_dir) / "report.json").get("selected_candidate") or {}
    return {
        "name": str(selected.get("name", "原成片拼接策略")),
        "overlap_us": _to_us(float(selected.get("overlap_ms", 0.0) or 0.0)),
        "room_tone": bool(selected.get("room_tone", False)),
    }


def _baseline(output_dir: str | Path) -> dict[str, Any]:
    path = _active_timeline_path(output_dir)
    raw_bytes = path.read_bytes()
    source = json.loads(raw_bytes.decode("utf-8"))
    segments: list[dict[str, Any]] = []
    for index, raw in enumerate(source.get("segments", [])):
        segments.append(
            {
                "id": str(raw["id"]),
                "order": index,
                "unit_id": str(raw.get("unit_id", "")),
                "text": str(raw.get("text", "")),
                "start_character_id": str(raw.get("start_character_id", "")),
                "end_character_id": str(raw.get("end_character_id", "")),
                "original_start_us": _to_us(raw["start_ms"]),
                "original_end_us": _to_us(raw["end_ms"]),
                "start_us": _to_us(raw["start_ms"]),
                "end_us": _to_us(raw["end_ms"]),
                "reason": str(raw.get("reason", "semantic_unit")),
                "pause_after_kind": str(raw.get("pause_after_kind", "none")),
            }
        )
    if not segments:
        raise TimelineError("自动时间线没有可编辑单元")
    source_duration_us = _source_duration_us(output_dir)
    for index, segment in enumerate(segments):
        segment["ownership_min_start_us"] = (
            int(segments[index - 1]["original_end_us"])
            if index
            else 0
        )
        segment["ownership_max_end_us"] = (
            int(segments[index + 1]["original_start_us"])
            if index + 1 < len(segments)
            else source_duration_us
        )
    policy = _join_policy(output_dir)
    return {
        "base_timeline_path": str(path),
        "base_timeline_sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "source_duration_us": source_duration_us,
        "minimum_segment_us": max(ABSOLUTE_MIN_SEGMENT_US, int(policy["overlap_us"]) * 4),
        "join_policy": policy,
        "segments": segments,
    }


def _new_overlay(baseline: dict[str, Any]) -> dict[str, Any]:
    now = datetime.now().isoformat(timespec="seconds")
    return {
        "schema_version": 2,
        "base_timeline_sha256": baseline["base_timeline_sha256"],
        "revision": 0,
        "step_ms": DEFAULT_STEP_MS,
        "join_policy": baseline["join_policy"],
        "overrides": {},
        "deleted_segment_ids": [],
        "created_at": now,
        "updated_at": now,
        "last_change": None,
    }


def _load_overlay(output_dir: str | Path, baseline: dict[str, Any], *, create: bool) -> dict[str, Any]:
    path = editable_timeline_path(output_dir)
    if path.is_file():
        overlay = _read_json(path)
        if overlay.get("base_timeline_sha256") != baseline["base_timeline_sha256"]:
            raise TimelineConflict("自动时间线已经变化，旧的人工边界不能继续套用；请先恢复自动时间线")
        return overlay
    if not create:
        raise TimelineError("人工精修时间线尚未建立")
    overlay = _new_overlay(baseline)
    _atomic_write_json(path, overlay)
    return overlay


def _state_from_overlay(baseline: dict[str, Any], overlay: dict[str, Any]) -> dict[str, Any]:
    overrides = overlay.get("overrides") or {}
    raw_deleted_ids = overlay.get("deleted_segment_ids") or []
    if not isinstance(raw_deleted_ids, list):
        raise TimelineError("人工时间线的 deleted_segment_ids 必须是数组")
    deleted_segment_ids = [str(segment_id) for segment_id in raw_deleted_ids]
    if len(deleted_segment_ids) != len(set(deleted_segment_ids)):
        raise TimelineError("人工时间线包含重复的已删除单元 ID")
    baseline_ids = {str(item["id"]) for item in baseline["segments"]}
    unknown_deleted_ids = sorted(set(deleted_segment_ids) - baseline_ids)
    if unknown_deleted_ids:
        raise TimelineError(f"人工时间线包含不存在的已删除单元: {', '.join(unknown_deleted_ids)}")
    deleted = set(deleted_segment_ids)
    segments: list[dict[str, Any]] = []
    deleted_segments: list[dict[str, Any]] = []
    for item in baseline["segments"]:
        segment = dict(item)
        override = overrides.get(segment["id"]) or {}
        if "start_us" in override:
            segment["start_us"] = int(override["start_us"])
        if "end_us" in override:
            segment["end_us"] = int(override["end_us"])
        if item["id"] in deleted:
            deleted_segments.append(segment)
        else:
            segments.append(segment)
    if not segments:
        raise TimelineConflict("时间线至少要保留一个物理单元，不能删除全部单元")
    state = {
        "schema_version": max(2, int(overlay.get("schema_version", 1))),
        "revision": int(overlay.get("revision", 0)),
        "step_ms": float(overlay.get("step_ms", DEFAULT_STEP_MS)),
        "base_timeline_path": baseline["base_timeline_path"],
        "base_timeline_sha256": baseline["base_timeline_sha256"],
        "source_duration_us": int(baseline["source_duration_us"]),
        "minimum_segment_us": int(baseline["minimum_segment_us"]),
        "join_policy": dict(overlay.get("join_policy") or baseline["join_policy"]),
        "segments": segments,
        "deleted_segments": deleted_segments,
        "original_segment_count": len(baseline["segments"]),
        "deleted_segment_ids": [
            str(item["id"])
            for item in baseline["segments"]
            if str(item["id"]) in deleted
        ],
        "created_at": overlay.get("created_at"),
        "updated_at": overlay.get("updated_at"),
        "last_change": overlay.get("last_change"),
    }
    _validate_state(state)
    return _decorate_state(state)


def load_editable_timeline(output_dir: str | Path, *, create: bool = True) -> dict[str, Any]:
    baseline = _baseline(output_dir)
    overlay = _load_overlay(output_dir, baseline, create=create)
    return _state_from_overlay(baseline, overlay)


def _validate_state(state: dict[str, Any]) -> None:
    segments = state.get("segments")
    if not isinstance(segments, list) or not segments:
        raise TimelineError("可编辑时间线没有单元")
    source_duration = int(state["source_duration_us"])
    minimum_duration = int(state["minimum_segment_us"])
    previous_end = 0
    ids: set[str] = set()
    for index, segment in enumerate(segments):
        segment_id = str(segment.get("id", ""))
        if not segment_id or segment_id in ids:
            raise TimelineError("时间线单元 ID 缺失或重复")
        ids.add(segment_id)
        start = int(segment["start_us"])
        end = int(segment["end_us"])
        if start < 0 or end > source_duration:
            raise TimelineError(f"{segment_id} 超出原片范围")
        if end - start < minimum_duration:
            raise TimelineError(f"{segment_id} 小于最短可编辑时长 {_to_ms(minimum_duration):g}ms")
        if index and start < previous_end:
            raise TimelineError(f"{segment_id} 与前一个单元发生重叠")
        ownership = segment.get("ownership") or {}
        if "ownership_min_start_us" in segment:
            ownership_min_start = int(segment["ownership_min_start_us"])
        elif "minimum_start_ms" in ownership:
            ownership_min_start = _to_us(ownership["minimum_start_ms"])
        elif index:
            previous = segments[index - 1]
            ownership_min_start = (
                int(previous["original_end_us"])
                if "original_end_us" in previous
                else _to_us(previous["original_end_ms"])
            )
        else:
            ownership_min_start = 0
        if "ownership_max_end_us" in segment:
            ownership_max_end = int(segment["ownership_max_end_us"])
        elif "maximum_end_ms" in ownership:
            ownership_max_end = _to_us(ownership["maximum_end_ms"])
        elif index + 1 < len(segments):
            following = segments[index + 1]
            ownership_max_end = (
                int(following["original_start_us"])
                if "original_start_us" in following
                else _to_us(following["original_start_ms"])
            )
        else:
            ownership_max_end = source_duration
        if start < ownership_min_start:
            raise TimelineError(f"{segment_id} 不能侵入前一物理单元的原始内容")
        if end > ownership_max_end:
            raise TimelineError(f"{segment_id} 不能侵入后一物理单元的原始内容")
        previous_end = end


def _decorate_state(state: dict[str, Any]) -> dict[str, Any]:
    payload = {
        key: value
        for key, value in state.items()
        if key not in {"segments", "deleted_segments", "source_duration_us", "minimum_segment_us"}
    }
    payload["source_duration_ms"] = _to_ms(state["source_duration_us"])
    payload["minimum_segment_duration_ms"] = _to_ms(state["minimum_segment_us"])
    payload["join_policy"] = {
        "name": state["join_policy"]["name"],
        "overlap_ms": _to_ms(state["join_policy"]["overlap_us"]),
        "room_tone": bool(state["join_policy"]["room_tone"]),
    }
    decorated: list[dict[str, Any]] = []
    kept_us = 0
    changed_count = 0
    for index, raw in enumerate(state["segments"]):
        previous_active_end = int(state["segments"][index - 1]["end_us"]) if index else 0
        next_active_start = (
            int(state["segments"][index + 1]["start_us"])
            if index + 1 < len(state["segments"])
            else int(state["source_duration_us"])
        )
        ownership_min_start = int(raw.get("ownership_min_start_us", 0))
        ownership_max_end = int(raw.get("ownership_max_end_us", state["source_duration_us"]))
        minimum_start = max(previous_active_end, ownership_min_start)
        maximum_end = min(next_active_start, ownership_max_end)
        start = int(raw["start_us"])
        end = int(raw["end_us"])
        changed = start != int(raw["original_start_us"]) or end != int(raw["original_end_us"])
        segment = {key: value for key, value in raw.items() if not key.endswith("_us")}
        segment.update(
            {
                "original_start_ms": _to_ms(raw["original_start_us"]),
                "original_end_ms": _to_ms(raw["original_end_us"]),
                "start_ms": _to_ms(start),
                "end_ms": _to_ms(end),
                "duration_ms": _to_ms(end - start),
                "changed": changed,
                "ownership": {
                    "minimum_start_ms": _to_ms(ownership_min_start),
                    "maximum_end_ms": _to_ms(ownership_max_end),
                },
                "constraints": {
                    "minimum_start_ms": _to_ms(minimum_start),
                    "maximum_start_ms": _to_ms(end - state["minimum_segment_us"]),
                    "minimum_end_ms": _to_ms(start + state["minimum_segment_us"]),
                    "maximum_end_ms": _to_ms(maximum_end),
                    "left_extension_available_ms": _to_ms(max(0, start - minimum_start)),
                    "right_extension_available_ms": _to_ms(max(0, maximum_end - end)),
                },
            }
        )
        decorated.append(segment)
        kept_us += end - start
        changed_count += int(changed)
    overlap_us = int(state["join_policy"]["overlap_us"])
    theoretical_us = kept_us - overlap_us * max(0, len(decorated) - 1)
    deleted_segment_ids = list(state.get("deleted_segment_ids") or [])
    payload["segments"] = decorated
    payload["deleted_segments"] = []
    for raw in state.get("deleted_segments") or []:
        start = int(raw["start_us"])
        end = int(raw["end_us"])
        original_start = int(raw["original_start_us"])
        original_end = int(raw["original_end_us"])
        segment = {key: value for key, value in raw.items() if not key.endswith("_us")}
        segment.update(
            {
                "original_start_ms": _to_ms(original_start),
                "original_end_ms": _to_ms(original_end),
                "start_ms": _to_ms(start),
                "end_ms": _to_ms(end),
                "duration_ms": _to_ms(end - start),
                "changed": start != original_start or end != original_end,
                "deleted": True,
                "ownership": {
                    "minimum_start_ms": _to_ms(int(raw.get("ownership_min_start_us", 0))),
                    "maximum_end_ms": _to_ms(int(raw.get("ownership_max_end_us", state["source_duration_us"]))),
                },
            }
        )
        payload["deleted_segments"].append(segment)
    payload["summary"] = {
        "segment_count": len(decorated),
        "original_segment_count": int(state.get("original_segment_count", len(decorated) + len(deleted_segment_ids))),
        "deleted_segment_count": len(deleted_segment_ids),
        "deleted_segment_ids": deleted_segment_ids,
        "boundary_changed_segment_count": changed_count,
        "changed_segment_count": changed_count + len(deleted_segment_ids),
        "has_manual_changes": bool(changed_count or deleted_segment_ids),
        "source_kept_duration_ms": _to_ms(kept_us),
        "theoretical_output_duration_ms": _to_ms(theoretical_us),
    }
    return payload


def _overlay_from_state(state: dict[str, Any], previous_overlay: dict[str, Any]) -> dict[str, Any]:
    overrides: dict[str, dict[str, int]] = {}
    for item in [*state["segments"], *list(state.get("deleted_segments") or [])]:
        start_us = _to_us(item["start_ms"])
        end_us = _to_us(item["end_ms"])
        original_start_us = _to_us(item["original_start_ms"])
        original_end_us = _to_us(item["original_end_ms"])
        change: dict[str, int] = {}
        if start_us != original_start_us:
            change["start_us"] = start_us
        if end_us != original_end_us:
            change["end_us"] = end_us
        if change:
            overrides[item["id"]] = change
    return {
        "schema_version": 2,
        "base_timeline_sha256": state["base_timeline_sha256"],
        "revision": state["revision"],
        "step_ms": state.get("step_ms", DEFAULT_STEP_MS),
        "join_policy": {
            "name": state["join_policy"]["name"],
            "overlap_us": _to_us(state["join_policy"]["overlap_ms"]),
            "room_tone": state["join_policy"]["room_tone"],
        },
        "overrides": overrides,
        "deleted_segment_ids": list(state.get("deleted_segment_ids") or []),
        "created_at": previous_overlay.get("created_at") or datetime.now().isoformat(timespec="seconds"),
        "updated_at": state["updated_at"],
        "last_change": state.get("last_change"),
    }


def adjust_boundary_operation(
    output_dir: str | Path,
    *,
    segment_id: str,
    edge: Literal["start", "end"],
    operation: Literal["extend", "trim"],
    amount_ms: float,
    expected_revision: int | None = None,
) -> dict[str, Any]:
    if edge not in {"start", "end"} or operation not in {"extend", "trim"}:
        raise TimelineError("边界操作不合法")
    amount_us = _to_us(amount_ms)
    if amount_us <= 0 or amount_us > MAX_ADJUSTMENT_US:
        raise TimelineError(f"单次调整必须大于 0 且不超过 {_to_ms(MAX_ADJUSTMENT_US):g}ms")
    baseline = _baseline(output_dir)
    overlay = _load_overlay(output_dir, baseline, create=True)
    state = _state_from_overlay(baseline, overlay)
    revision = int(state["revision"])
    if expected_revision is not None and int(expected_revision) != revision:
        raise TimelineRevisionConflict(f"时间线已更新，请刷新后重试；当前版本为 {revision}")
    try:
        index = next(index for index, item in enumerate(state["segments"]) if item["id"] == segment_id)
    except StopIteration as exc:
        raise TimelineError(f"找不到时间线单元 {segment_id}") from exc
    segment = state["segments"][index]
    before_us = _to_us(segment[f"{edge}_ms"])
    sign = -1 if edge == "start" and operation == "extend" else 1 if edge == "start" else 1 if operation == "extend" else -1
    proposed_us = before_us + sign * amount_us
    constraints = segment["constraints"]
    minimum_us = _to_us(constraints[f"minimum_{edge}_ms"])
    maximum_us = _to_us(constraints[f"maximum_{edge}_ms"])
    if proposed_us < minimum_us or proposed_us > maximum_us:
        side = "左" if edge == "start" else "右"
        neighbor = "前一个单元" if edge == "start" and proposed_us < minimum_us else "后一个单元" if edge == "end" and proposed_us > maximum_us else "本单元另一侧边界"
        raise TimelineConflict(
            f"{segment_id} 的{side}边界不能完整调整 {_to_ms(amount_us):g}ms；"
            f"允许范围 {_to_ms(minimum_us):g}–{_to_ms(maximum_us):g}ms，继续操作会侵入{neighbor}或使单元过短"
        )
    segment[f"{edge}_ms"] = _to_ms(proposed_us)
    state["revision"] = revision + 1
    state["updated_at"] = datetime.now().isoformat(timespec="seconds")
    state["last_change"] = {
        "segment_id": segment_id,
        "edge": edge,
        "operation": operation,
        "amount_ms": _to_ms(amount_us),
        "before_ms": _to_ms(before_us),
        "after_ms": _to_ms(proposed_us),
    }
    _validate_state(
        {
            "segments": [
                {**raw, "start_us": _to_us(raw["start_ms"]), "end_us": _to_us(raw["end_ms"])} for raw in state["segments"]
            ],
            "source_duration_us": _to_us(state["source_duration_ms"]),
            "minimum_segment_us": _to_us(state["minimum_segment_duration_ms"]),
        }
    )
    new_overlay = _overlay_from_state(state, overlay)
    _atomic_write_json(editable_timeline_path(output_dir), new_overlay)
    return load_editable_timeline(output_dir)


def replace_timeline_boundaries(
    output_dir: str | Path,
    *,
    boundaries: list[dict[str, Any]],
    deleted_segment_ids: list[str] | None = None,
    expected_revision: int | None = None,
) -> dict[str, Any]:
    baseline = _baseline(output_dir)
    overlay = _load_overlay(output_dir, baseline, create=True)
    current_state = _state_from_overlay(baseline, overlay)
    revision = int(current_state["revision"])
    if expected_revision is not None and int(expected_revision) != revision:
        raise TimelineRevisionConflict(f"时间线已更新，请刷新后重试；当前版本为 {revision}")
    if deleted_segment_ids is not None:
        normalized_deleted_ids = [str(segment_id) for segment_id in deleted_segment_ids]
        if len(normalized_deleted_ids) != len(set(normalized_deleted_ids)):
            raise TimelineError("批量时间线包含重复的已删除单元 ID")
        candidate_overlay = dict(overlay)
        candidate_overlay["deleted_segment_ids"] = normalized_deleted_ids
        state = _state_from_overlay(baseline, candidate_overlay)
    else:
        state = current_state
    supplied: dict[str, dict[str, Any]] = {}
    for boundary in boundaries:
        segment_id = str(boundary.get("segment_id", ""))
        if not segment_id or segment_id in supplied:
            raise TimelineError("批量边界包含空 ID 或重复 ID")
        supplied[segment_id] = boundary
    known = {item["id"] for item in state["segments"]}
    unknown = sorted(set(supplied) - known)
    if unknown:
        raise TimelineError(f"找不到时间线单元: {', '.join(unknown)}")
    for segment in state["segments"]:
        boundary = supplied.get(segment["id"])
        if boundary is None:
            continue
        segment["start_ms"] = _to_ms(_to_us(boundary["start_ms"]))
        segment["end_ms"] = _to_ms(_to_us(boundary["end_ms"]))
    _validate_state(
        {
            "segments": [
                {**raw, "start_us": _to_us(raw["start_ms"]), "end_us": _to_us(raw["end_ms"])} for raw in state["segments"]
            ],
            "source_duration_us": _to_us(state["source_duration_ms"]),
            "minimum_segment_us": _to_us(state["minimum_segment_duration_ms"]),
        }
    )
    state["revision"] = revision + 1
    state["updated_at"] = datetime.now().isoformat(timespec="seconds")
    state["last_change"] = {"batch": True, "segment_count": len(supplied)}
    _atomic_write_json(editable_timeline_path(output_dir), _overlay_from_state(state, overlay))
    return load_editable_timeline(output_dir)


def delete_timeline_segment(
    output_dir: str | Path,
    *,
    segment_id: str,
    expected_revision: int | None = None,
) -> dict[str, Any]:
    baseline = _baseline(output_dir)
    overlay = _load_overlay(output_dir, baseline, create=True)
    state = _state_from_overlay(baseline, overlay)
    revision = int(state["revision"])
    if expected_revision is not None and int(expected_revision) != revision:
        raise TimelineRevisionConflict(f"时间线已更新，请刷新后重试；当前版本为 {revision}")
    active_ids = {str(item["id"]) for item in state["segments"]}
    if segment_id not in active_ids:
        if segment_id in set(state.get("deleted_segment_ids") or []):
            raise TimelineConflict(f"时间线单元 {segment_id} 已经删除")
        raise TimelineError(f"找不到时间线单元 {segment_id}")
    if len(active_ids) <= 1:
        raise TimelineConflict("时间线至少要保留一个物理单元，不能删除全部单元")

    baseline_order = {str(item["id"]): index for index, item in enumerate(baseline["segments"])}
    deleted_segment_ids = sorted(
        [*list(state.get("deleted_segment_ids") or []), segment_id],
        key=baseline_order.__getitem__,
    )
    deleted_segment = next(item for item in state["segments"] if str(item["id"]) == segment_id)
    state["segments"] = [item for item in state["segments"] if str(item["id"]) != segment_id]
    state["deleted_segments"] = sorted(
        [*list(state.get("deleted_segments") or []), {**deleted_segment, "deleted": True}],
        key=lambda item: baseline_order[str(item["id"])],
    )
    state["deleted_segment_ids"] = deleted_segment_ids
    state["revision"] = revision + 1
    state["updated_at"] = datetime.now().isoformat(timespec="seconds")
    state["last_change"] = {"segment_id": segment_id, "delete": True}
    _validate_state(
        {
            "segments": [
                {**raw, "start_us": _to_us(raw["start_ms"]), "end_us": _to_us(raw["end_ms"])}
                for raw in state["segments"]
            ],
            "source_duration_us": _to_us(state["source_duration_ms"]),
            "minimum_segment_us": _to_us(state["minimum_segment_duration_ms"]),
        }
    )
    _atomic_write_json(editable_timeline_path(output_dir), _overlay_from_state(state, overlay))
    return load_editable_timeline(output_dir)


def reset_editable_timeline(output_dir: str | Path) -> dict[str, Any]:
    baseline = _baseline(output_dir)
    overlay = _load_overlay(output_dir, baseline, create=True)
    reset = _new_overlay(baseline)
    reset["revision"] = int(overlay.get("revision", 0)) + 1
    reset["created_at"] = overlay.get("created_at") or reset["created_at"]
    reset["last_change"] = {"reset": True}
    _atomic_write_json(editable_timeline_path(output_dir), reset)
    return _state_from_overlay(baseline, reset)


def _media_segments(state: dict[str, Any]) -> list[MediaSegment]:
    return [
        MediaSegment(
            id=str(item["id"]),
            unit_id=str(item.get("unit_id", "")),
            start_ms=float(item["start_ms"]),
            end_ms=float(item["end_ms"]),
            start_character_id=str(item.get("start_character_id", "")),
            end_character_id=str(item.get("end_character_id", "")),
            text=str(item.get("text", "")),
            reason=str(item.get("reason", "semantic_unit")),
            pause_after_kind=str(item.get("pause_after_kind", "none")),
        )
        for item in state["segments"]
    ]


def _tokens(output_dir: str | Path) -> list[CharacterToken]:
    alignment = _read_json(Path(output_dir) / "alignment" / "alignment.json")
    fields = CharacterToken.__dataclass_fields__
    return [CharacterToken(**{key: value for key, value in item.items() if key in fields}) for item in alignment.get("characters", [])]


def _preview_segments(segments: list[MediaSegment], segment_id: str, edge: str, context_ms: float = 750.0) -> list[MediaSegment]:
    try:
        index = next(index for index, item in enumerate(segments) if item.id == segment_id)
    except StopIteration as exc:
        raise TimelineError(f"找不到时间线单元 {segment_id}") from exc
    current = segments[index]
    if edge == "start" and index > 0:
        previous = segments[index - 1]
        return [
            replace(previous, id=f"{previous.id}-preview", start_ms=max(previous.start_ms, previous.end_ms - context_ms)),
            replace(current, id=f"{current.id}-preview", end_ms=min(current.end_ms, current.start_ms + context_ms)),
        ]
    if edge == "end" and index + 1 < len(segments):
        following = segments[index + 1]
        return [
            replace(current, id=f"{current.id}-preview", start_ms=max(current.start_ms, current.end_ms - context_ms)),
            replace(following, id=f"{following.id}-preview", end_ms=min(following.end_ms, following.start_ms + context_ms)),
        ]
    if edge == "start":
        return [replace(current, id=f"{current.id}-preview", end_ms=min(current.end_ms, current.start_ms + context_ms * 2.0))]
    if edge == "end":
        return [replace(current, id=f"{current.id}-preview", start_ms=max(current.start_ms, current.end_ms - context_ms * 2.0))]
    raise TimelineError("edge 只能是 start 或 end")


def _assemble_fixed_policy_audio(output: Path, state: dict[str, Any], segments: list[MediaSegment], wav_path: Path) -> Path:
    pcm = load_pcm(output / "audio" / "source-48k-stereo.wav")
    policy = state["join_policy"]
    use_room_tone = bool(policy["room_tone"])
    room_tone = find_room_tone(pcm, _tokens(output)) if use_room_tone else pcm.samples[:0]
    samples, _, _, _ = assemble_audio(
        pcm,
        segments,
        overlap_ms=float(policy["overlap_ms"]),
        use_room_tone=use_room_tone,
        room_tone=room_tone,
    )
    return write_wav(wav_path, pcm.sample_rate, samples)


def render_boundary_preview(
    output_dir: str | Path,
    *,
    segment_id: str,
    edge: str,
    timeline_state: dict[str, Any] | None = None,
) -> dict[str, Any]:
    output = Path(output_dir)
    state = timeline_state or load_editable_timeline(output)
    segments = _preview_segments(_media_segments(state), segment_id, edge)
    preview_dir = output / "manual" / "previews"
    preview_dir.mkdir(parents=True, exist_ok=True)
    stem = f"r{int(state['revision']):04d}-{segment_id}-{edge}"
    wav_path = _assemble_fixed_policy_audio(output, state, segments, preview_dir / f"{stem}.wav")
    video_path = render_video(
        _read_json(output / "report.json")["source_video"],
        wav_path,
        segments,
        preview_dir / f"{stem}.mp4",
        overlap_ms=float(state["join_policy"]["overlap_ms"]),
        video_preset="ultrafast",
        video_crf=26,
        video_width=960,
        video_fps=30,
    )
    probe = ffprobe(video_path)
    return {
        "revision": state["revision"],
        "segment_id": segment_id,
        "edge": edge,
        "video_path": str(video_path.resolve()),
        "filename": video_path.name,
        "duration_seconds": round(float(probe.get("format", {}).get("duration", 0.0) or 0.0), 6),
    }


def render_timeline_playback_preview(
    output_dir: str | Path,
    *,
    timeline_state: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build a cached, lightweight full-track preview with no browser-side seeks."""
    output = Path(output_dir)
    state = timeline_state or load_editable_timeline(output)
    revision = int(state["revision"])
    preview_dir = output / "manual" / "playback"
    preview_dir.mkdir(parents=True, exist_ok=True)
    video_path = preview_dir / f"timeline-r{revision:04d}.mp4"
    cache_ok = False
    if video_path.is_file():
        try:
            cached_probe = ffprobe(video_path)
            cached_streams = cached_probe.get("streams") or []
            cache_ok = (
                float(cached_probe.get("format", {}).get("duration", 0.0) or 0.0) > 0
                and any(item.get("codec_type") == "video" for item in cached_streams)
                and any(item.get("codec_type") == "audio" for item in cached_streams)
            )
            if cache_ok:
                run_command(
                    [require_tool("ffmpeg"), "-nostdin", "-v", "error", "-i", str(video_path), "-f", "null", "-"]
                )
        except Exception:
            cache_ok = False
    if not cache_ok:
        segments = _media_segments(state)
        wav_path = _assemble_fixed_policy_audio(output, state, segments, preview_dir / f"timeline-r{revision:04d}.wav")
        temporary_path = preview_dir / f"timeline-r{revision:04d}.building.mp4"
        temporary_path.unlink(missing_ok=True)
        try:
            render_video(
                _read_json(output / "report.json")["source_video"],
                wav_path,
                segments,
                temporary_path,
                overlap_ms=float(state["join_policy"]["overlap_ms"]),
                video_preset="ultrafast",
                video_crf=27,
                video_width=960,
                video_fps=30,
            )
            rendered_probe = ffprobe(temporary_path)
            rendered_streams = rendered_probe.get("streams") or []
            if (
                float(rendered_probe.get("format", {}).get("duration", 0.0) or 0.0) <= 0
                or not any(item.get("codec_type") == "video" for item in rendered_streams)
                or not any(item.get("codec_type") == "audio" for item in rendered_streams)
            ):
                raise TimelineError("连续时间线预览缺少完整音视频流")
            try:
                run_command(
                    [require_tool("ffmpeg"), "-nostdin", "-v", "error", "-i", str(temporary_path), "-f", "null", "-"]
                )
            except Exception as exc:
                raise TimelineError("连续时间线预览完整解码失败") from exc
            temporary_path.replace(video_path)
        finally:
            temporary_path.unlink(missing_ok=True)
    probe = ffprobe(video_path)
    return {
        "revision": revision,
        "filename": video_path.name,
        "video_path": str(video_path.resolve()),
        "duration_seconds": round(float(probe.get("format", {}).get("duration", 0.0) or 0.0), 6),
        "cached": True,
    }


def render_refined_video(output_dir: str | Path, *, timeline_state: dict[str, Any] | None = None) -> dict[str, Any]:
    output = Path(output_dir)
    state = timeline_state or load_editable_timeline(output)
    segments = _media_segments(state)
    revision_dir = output / "manual" / f"revision-{int(state['revision']):04d}"
    revision_dir.mkdir(parents=True, exist_ok=True)
    source_video = Path(_read_json(output / "report.json")["source_video"])
    source_stat = source_video.stat()
    cache_key = hashlib.sha256(json.dumps({
        "version": "nvenc-export-v1", "state": state,
        "source": str(source_video.resolve()), "size": source_stat.st_size,
        "mtime_ns": source_stat.st_mtime_ns,
    }, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()
    report_path = revision_dir / "manual-report.json"
    if report_path.is_file():
        try:
            cached = _read_json(report_path)
            cached_path = Path(cached["video_path"])
            if cached.get("cache_key") == cache_key and cached.get("full_decode_ok") and cached_path.is_file():
                if cached_path.stat().st_size == cached.get("video_size"):
                    return cached
        except (OSError, ValueError, KeyError):
            pass
    wav_path = _assemble_fixed_policy_audio(output, state, segments, revision_dir / "人工精修音轨.wav")
    video_path = render_video(
        _read_json(output / "report.json")["source_video"],
        wav_path,
        segments,
        revision_dir / f"人工精修成片-r{int(state['revision']):04d}.mp4",
        overlap_ms=float(state["join_policy"]["overlap_ms"]),
    )
    decode_ok = True
    decode_error = ""
    try:
        run_command([require_tool("ffmpeg"), "-nostdin", "-v", "error", "-i", str(video_path), "-f", "null", "-"])
    except Exception as exc:  # pragma: no cover - corrupt media only
        decode_ok = False
        decode_error = str(exc)
    probe = ffprobe(video_path)
    payload = {
        "status": "completed" if decode_ok else "completed_with_decode_warning",
        "revision": state["revision"],
        "base_timeline_sha256": state["base_timeline_sha256"],
        "changed_segment_count": state["summary"]["changed_segment_count"],
        "join_policy": state["join_policy"],
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "video_path": str(video_path.resolve()),
        "filename": video_path.name,
        "duration_seconds": round(float(probe.get("format", {}).get("duration", 0.0) or 0.0), 6),
        "full_decode_ok": decode_ok,
        "decode_error": decode_error,
        "manual_edits": str(editable_timeline_path(output).resolve()),
        "cache_key": cache_key,
        "video_size": video_path.stat().st_size,
    }
    write_json(revision_dir / "manual-report.json", payload)
    return payload
