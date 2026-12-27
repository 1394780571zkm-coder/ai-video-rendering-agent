from __future__ import annotations

import threading
import time
import json
from dataclasses import asdict
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from .acoustics import create_timeline, extract_pcm
from .alignment import align_last_complete_take, build_keep_units, selected_text
from .asr import LocalFunASR
from .cache import EditCache
from .cut_padding import DEFAULT_CUT_PADDING_MS, apply_cut_padding, validate_cut_padding
from .final_audio import (
    MINIMUM_CONTINUOUS_SILENCE_MS,
    SILENCE_THRESHOLD_DBFS,
    detect_speech_gaps,
    remove_final_audio_long_silences,
)
from .manuscript_review import (
    approved_selection,
    create_manuscript_baseline,
    load_manuscript_review,
    review_auto_script,
)
from .no_script import (
    AutoScriptResult,
    apply_auto_script_selection,
    generate_auto_script,
    validate_auto_script_payload,
)
from .process import EditCancelled, ffprobe, write_json, write_json_atomic
from .post_publish import (
    apply_retry_removals,
    detect_post_publish_retries,
    refine_timeline_edges_to_decay,
)
from .progress import run_with_activity_progress
from .qc import media_qc
from .render import build_candidates, render_video
from .text import parse_script, read_text_auto, safe_stem


Progress = Callable[[str, float, str], None]


class ManuscriptReviewRequired(RuntimeError):
    def __init__(self, review: dict[str, Any]) -> None:
        super().__init__("无稿初稿和独立复审已完成，正在等待用户确认文稿。")
        self.review = review


class ProgressWriter:
    def __init__(
        self,
        path: str | Path,
        callback: Progress | None = None,
        *,
        initial_fraction: float = 0.0,
    ) -> None:
        self.path = Path(path)
        self.callback = callback
        self._lock = threading.Lock()
        self._last_fraction = min(1.0, max(0.0, float(initial_fraction)))
        self._sequence = 0
        self._started = time.monotonic()
        self._stage_started = self._started
        self._stage = ""

    def __call__(self, stage: str, fraction: float, message: str) -> None:
        with self._lock:
            incoming_fraction = min(1.0, max(0.0, float(fraction)))
            if incoming_fraction < self._last_fraction:
                return
            safe_fraction = incoming_fraction
            self._last_fraction = safe_fraction
            self._sequence += 1
            now = time.monotonic()
            if stage != self._stage:
                self._stage_started = now
                self._stage = stage
            payload = {
                "stage": stage,
                "fraction": round(safe_fraction, 4),
                "percent": round(safe_fraction * 100.0, 1),
                "message": message,
                "sequence": self._sequence,
                "updated_at": datetime.now().isoformat(timespec="milliseconds"),
                "elapsed_seconds": round(now - self._started, 3),
                "stage_elapsed_seconds": round(now - self._stage_started, 3),
            }
            target = self.path
            write_json_atomic(target, payload, busy_is_error=False)
            with target.with_name("progress-history.jsonl").open("a", encoding="utf-8") as history:
                history.write(json.dumps(payload, ensure_ascii=False) + "\n")
        if self.callback:
            self.callback(stage, safe_fraction, message)


def default_model_root() -> Path:
    return (Path(__file__).resolve().parents[2] / "models" / "funasr").resolve()


def default_runs_root() -> Path:
    return (Path(__file__).resolve().parents[1] / "runs").resolve()


def _load_auto_script_result(output: Path, tokens: list[Any]) -> AutoScriptResult:
    selection_path = output / "generated-script" / "selection.json"
    payload = json.loads(selection_path.read_text(encoding="utf-8"))
    punctuated_script, kept_indices, _ = validate_auto_script_payload(payload, tokens)
    codex = payload.get("codex") or {}
    uncertain_ids: set[str] = set()
    for item in payload.get("kept_ranges") or []:
        if item.get("reason") != "uncertain_preserved":
            continue
        start = next((index for index, token in enumerate(tokens) if token.id == item.get("start_character_id")), None)
        end = next((index for index, token in enumerate(tokens) if token.id == item.get("end_character_id")), None)
        if start is not None and end is not None:
            uncertain_ids.update(token.id for token in tokens[start : end + 1])
    return AutoScriptResult(
        punctuated_script=punctuated_script,
        kept_token_indices=kept_indices,
        payload=payload,
        model_id=str(codex.get("model_id") or ""),
        reasoning_effort=str(codex.get("reasoning_effort") or ""),
        account_label=str(codex.get("account_label") or ""),
        thread_id=str(codex.get("thread_id") or ""),
        turn_ids=list(codex.get("turn_ids") or []),
        rule_document_path=str((output / "generated-script" / "无稿剪辑技术与逐字选择规则.md").resolve()),
        uncertain_kept_token_indices=[token.index for token in tokens if token.id in uncertain_ids],
        conservative_fallback_used=bool(codex.get("conservative_fallback_used")),
    )


def run_edit(
    video_path: str | Path,
    script_path: str | Path | None,
    *,
    model_root: str | Path | None = None,
    output_dir: str | Path | None = None,
    device: str = "cpu",
    progress_callback: Progress | None = None,
    cancel_requested: Callable[[], bool] | None = None,
    pause_for_manuscript_review: bool = False,
    stop_at_rough_timeline: bool = False,
    approved_manuscript: dict[str, Any] | None = None,
    cut_start_padding_ms: float = DEFAULT_CUT_PADDING_MS,
    cut_end_padding_ms: float = DEFAULT_CUT_PADDING_MS,
) -> dict[str, Any]:
    def check_cancelled() -> None:
        if cancel_requested and cancel_requested():
            raise EditCancelled("用户已停止剪辑。")

    cut_start_padding_ms = validate_cut_padding(cut_start_padding_ms)
    cut_end_padding_ms = validate_cut_padding(cut_end_padding_ms)
    check_cancelled()
    video = Path(video_path).resolve()
    script_file = Path(script_path).resolve() if script_path else None
    auto_script: AutoScriptResult | None = None
    manuscript_review: dict[str, Any] | None = None
    manuscript_review_confirmed = approved_manuscript is not None
    if not video.is_file():
        raise FileNotFoundError(f"视频不存在: {video}")
    if script_file is not None and not script_file.is_file():
        raise FileNotFoundError(f"原稿不存在: {script_file}")
    if output_dir is None:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        output = default_runs_root() / f"{stamp}-{safe_stem(video.stem)}"
    else:
        output = Path(output_dir).resolve()
    output.mkdir(parents=True, exist_ok=approved_manuscript is not None)
    cache = EditCache(output.parent.parent if output.name == "result" else output.parent)
    resume_fraction = 0.42 if approved_manuscript is not None else 0.0
    progress = ProgressWriter(
        output / "progress.json",
        progress_callback,
        initial_fraction=resume_fraction,
    )
    script_mode = "provided" if script_file is not None else "codex_generated_from_funasr"
    if approved_manuscript is not None:
        progress("resuming_after_manuscript_review", resume_fraction, "文稿已确认，正在继续剪辑")
    else:
        progress("start", 0.01, "检查视频、原稿模式和本地运行环境")

    original_script = read_text_auto(script_file) if script_file is not None else ""
    script = parse_script(original_script) if original_script else []
    if script_file is not None and not script:
        raise ValueError("原稿没有可对齐的有效文字")
    source_probe = ffprobe(video)
    input_payload = {
        "video_path": str(video),
        "script_path": str(script_file) if script_file is not None else "",
        "script_mode": script_mode,
        "model_root": str(Path(model_root or default_model_root()).resolve()),
        "device": device,
        "cut_start_padding_ms": cut_start_padding_ms,
        "cut_end_padding_ms": cut_end_padding_ms,
        "script_text": original_script,
        "script_characters": [item.to_dict() for item in script],
        "source_probe": source_probe,
        "privacy": {
            "media_uploaded_to_codex": False,
            "funasr_runs_locally": True,
            "funasr_text_sent_to_codex": script_file is None,
        },
    }
    write_json(output / "input.json", input_payload)
    progress("input_ready", 0.03, "视频、剪辑模式和本地模型路径检查完成")
    check_cancelled()

    asr = LocalFunASR(model_root or default_model_root(), device=device)
    recognized, tokens, transcription_payload = asr.transcribe(
        video,
        output / "transcription",
        progress=progress,
        prefix="source",
        stage_prefix="transcribe",
        phase_start=0.04,
        phase_end=0.33,
        cache=cache,
    )
    check_cancelled()

    if script_file is None:
        if approved_manuscript is None:
            if pause_for_manuscript_review:
                # Confirmation resumes in a separate run with its own recognizer.
                del asr
            selection_attempts = []
            for selection_round in (1, 2):
                selection_start, selection_ceiling, review_start, review_ceiling = (
                    (0.34, 0.385, 0.386, 0.415) if selection_round == 1
                    else (0.415, 0.417, 0.418, 0.419)
                )
                activity = ["正在处理文稿"]
                progress("codex_auto_script", selection_start, f"第 {selection_round} 轮：智能体正在重新按原始文稿选稿")
                auto_script = run_with_activity_progress(
                    lambda: generate_auto_script(
                        tokens,
                        output / "generated-script",
                        cwd=Path(__file__).resolve().parents[2],
                        cancel_requested=cancel_requested,
                        cache=cache if selection_round == 1 else None,
                        progress=lambda message: activity.__setitem__(0, message),
                    ),
                    progress=progress,
                    stage="codex_auto_script",
                    start_fraction=selection_start,
                    ceiling_fraction=selection_ceiling,
                    message=lambda: activity[0],
                    time_constant_seconds=35.0,
                )
                check_cancelled()
                activity[0] = "正在检查文稿"
                reviewed = run_with_activity_progress(
                    lambda: review_auto_script(
                        tokens,
                        auto_script,
                        output,
                        cwd=Path(__file__).resolve().parents[2],
                        cancel_requested=cancel_requested,
                        progress=lambda message: activity.__setitem__(0, message),
                    ),
                    progress=progress,
                    stage="codex_manuscript_review",
                    start_fraction=review_start,
                    ceiling_fraction=review_ceiling,
                    message=lambda: activity[0],
                    time_constant_seconds=25.0,
                )
                check_cancelled()
                deleted_count = len(tokens) - len(reviewed.kept_token_indices)
                selection_attempts.append({
                    "round": selection_round,
                    "deleted_character_count": deleted_count,
                    "first_thread_id": auto_script.thread_id,
                    "review_thread_id": reviewed.thread_id,
                    "discarded": selection_round == 1 and deleted_count == 0,
                })
                write_json_atomic(output / "selection-attempts.json", selection_attempts)
                if deleted_count == 0:
                    rule_path = output / "generated-script" / "无稿剪辑技术与逐字选择规则.md"
                    if rule_path.is_file():
                        cache.discard_selection(
                            tokens, rule_path.read_text(encoding="utf-8"),
                            auto_script.model_id, auto_script.reasoning_effort,
                        )
                if deleted_count > 0 or selection_round == 2:
                    break
                # Move inactive model records out of the effective result paths.
                # Preserve the original transcript and its stable character IDs.
                archive = output / "discarded-selections" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
                archive.mkdir(parents=True, exist_ok=False)
                for name in ("generated-script", "manuscript-review"):
                    source = (output / name).resolve()
                    destination = (archive / name).resolve()
                    source.relative_to(output.resolve())
                    destination.relative_to(output.resolve())
                    if source.exists():
                        source.rename(destination)
                if cache is not None:
                    cache.reused.pop("selection", None)
                progress("zero_deletion_retry", 0.415,
                         "首轮没有删除任何文字，已作废首轮结果，正在重置并自动重新剪辑一次")
                check_cancelled()
            manuscript_review = create_manuscript_baseline(
                tokens, reviewed, auto_script, output, selection_attempts=selection_attempts,
            )
            if pause_for_manuscript_review:
                progress("awaiting_manuscript_review", 0.42,
                         f"第 {selection_round} 轮选稿完成，删除 {deleted_count} 字，等待用户评判并确认文稿")
                raise ManuscriptReviewRequired(manuscript_review)
            original_script = reviewed.punctuated_script
            kept_token_indices = reviewed.kept_token_indices
            uncertain_kept_indices = auto_script.uncertain_kept_token_indices
            script_file = output / "generated-script" / "自动生成正确原稿.md"
        else:
            auto_script = _load_auto_script_result(output, tokens)
            manuscript_review = load_manuscript_review(output)
            original_script, kept_token_indices = approved_selection(approved_manuscript, tokens)
            kept_indices = set(kept_token_indices)
            uncertain_kept_indices = [
                index for index in auto_script.uncertain_kept_token_indices if index in kept_indices
            ]
            script_file = output / "manuscript-review" / "用户确认原稿.md"
        script = parse_script(original_script)
        if not script:
            raise RuntimeError("确认文稿没有可用于剪辑的有效文字")
        input_payload.update(
            {
                "script_path": str(script_file.resolve()),
                "script_text": original_script,
                "script_characters": [item.to_dict() for item in script],
                "generated_script": {
                    "model_id": auto_script.model_id,
                    "reasoning_effort": auto_script.reasoning_effort,
                    "account_label": auto_script.account_label,
                    "thread_id": auto_script.thread_id,
                    "turn_ids": auto_script.turn_ids,
                    "conservative_fallback_used": auto_script.conservative_fallback_used,
                    "uncertain_preserved_character_count": len(auto_script.uncertain_kept_token_indices),
                    "selection_path": str((output / "generated-script" / "selection.json").resolve()),
                    "rule_document_path": auto_script.rule_document_path,
                    "independent_review_path": str((output / "manuscript-review" / "model-audit.json").resolve()),
                    "user_review_confirmed": manuscript_review_confirmed,
                    "manuscript_review_path": str((output / "manuscript-review" / "approved.json").resolve())
                    if manuscript_review_confirmed
                    else "",
                },
            }
        )
        write_json_atomic(output / "input.json", input_payload)
        progress(
            "alignment",
            0.41,
            "用户逐字确认完成，正在按保留的字符 ID 建立时间线"
            if manuscript_review_confirmed
            else "双智能体本地强校验通过，正在建立时间线",
        )
        alignment = apply_auto_script_selection(
            tokens,
            script,
            kept_token_indices,
            uncertain_kept_indices,
        )
        if manuscript_review_confirmed:
            approved_ids = set(approved_manuscript.get("kept_character_ids") or [])
            baseline_ids = set((manuscript_review or {}).get("initial_kept_character_ids") or [])
            for token in tokens:
                if token.id in approved_ids - baseline_ids:
                    token.relation = "user_restored_source_character"
                elif token.id in baseline_ids - approved_ids:
                    token.relation = "user_deleted_after_model_review"
            alignment_algorithm = "user_confirmed_independent_review_funasr_character_selection"
        else:
            alignment_algorithm = "independent_reviewed_funasr_character_selection"
    else:
        progress("alignment", 0.34, "纯程序对齐原稿，重复表达保留最后一次完整版本")
        alignment = align_last_complete_take(script, tokens)
        alignment_algorithm = "global_character_dynamic_programming_last_tie_wins"
    units = build_keep_units(tokens)
    if not units:
        raise RuntimeError("程序没有找到可保留的口播单元")
    alignment_payload = {
        "algorithm": alignment_algorithm,
        "cloud_model_used": auto_script is not None,
        "summary": {
            "total_cost": alignment.total_cost,
            "exact_matches": alignment.exact_matches,
            "substitutions": alignment.substitutions,
            "missing_script_characters": alignment.missing_script_characters,
            "protected_uncertain_asr_characters": alignment.protected_uncertain_asr_characters,
            "target_coverage": round(alignment.target_coverage, 6),
            "recognized_text": recognized,
            "selected_text": selected_text(tokens),
        },
        "characters": [token.to_dict() for token in tokens],
        "keep_units": [unit.to_dict() for unit in units],
    }
    write_json(output / "alignment" / "alignment.json", alignment_payload)
    progress("alignment_complete", 0.42, f"原稿对齐完成：保留 {len(units)} 个语义单元")

    progress("acoustics", 0.45, "读取本地 PCM；单元边界只向外 30ms 搜索声学剪点")
    pcm = extract_pcm(video, output / "audio" / "source-48k-stereo.wav")
    segments, cut_audit = create_timeline(pcm, tokens, units)
    progress("rough_speech_scan", 0.49, "按逐字时间和音频能量检测满 1 秒的停顿")
    gaps = detect_speech_gaps(pcm, tokens)
    segments, rough_silences = remove_final_audio_long_silences(pcm, tokens, segments, gaps=gaps)
    check_cancelled()
    timeline_payload = {
        "cut_policy": {
            "semantic_model_millisecond_authority": False,
            "outward_only_ms": 30,
            "final_voice_tail_protection_ms": 120,
            "intra_unit_pause_compaction": True,
            "pause_detector": "timestamp_gaps_and_pcm_rms",
            "minimum_continuous_silence_ms": MINIMUM_CONTINUOUS_SILENCE_MS,
            "zero_crossing_is_auxiliary": True,
        },
        "segments": [segment.to_dict() for segment in segments],
        "cut_audit": cut_audit,
        "rough_silence_cleanup": rough_silences,
        "source_kept_duration_ms": round(sum(segment.duration_ms for segment in segments), 3),
    }
    write_json(output / "timeline" / "timeline.json", timeline_payload)
    progress("timeline_ready", 0.57, f"声学剪点完成：生成 {len(segments)} 个连续物理片段")
    active_timeline_path = output / "timeline" / "timeline.json"
    active_segments = segments

    selected_candidate, candidates, _ = build_candidates(
        pcm, segments, tokens, output / "candidates",
        progress=progress, progress_start=0.60, progress_end=0.64,
    )
    check_cancelled()
    progress("post_publish_transcription", 0.65, "复转写拼接音轨，检查重复表达")
    post_recognized, post_tokens, _ = asr.transcribe(
        selected_candidate.wav_path,
        output / "post-publish-review",
        progress=progress,
        prefix="post-publish",
        stage_prefix="post_publish_transcribe",
        phase_start=0.65,
        phase_end=0.71,
    )
    check_cancelled()
    removed_retry_indices, retry_audit = detect_post_publish_retries(
        post_tokens,
        tokens,
        script,
        segments,
        overlap_ms=selected_candidate.overlap_ms,
    )
    detected_retry_indices = set(removed_retry_indices)
    if manuscript_review_confirmed:
        # The user-approved A-ID manuscript is the semantic authority. The
        # second audio pass may report a concern, but must not silently change
        # the text after the user has approved it.
        removed_retry_indices = set()
    else:
        segments = apply_retry_removals(segments, tokens, removed_retry_indices)
    segments, edge_audit = refine_timeline_edges_to_decay(pcm, tokens, segments)
    segments, padding_audit = apply_cut_padding(
        segments, tokens, pcm.duration_ms,
        start_padding_ms=cut_start_padding_ms,
        end_padding_ms=cut_end_padding_ms,
    )
    timeline_payload["cut_padding"] = {
        "start_padding_ms": cut_start_padding_ms,
        "end_padding_ms": cut_end_padding_ms,
        "workflow_position": "before_final_silence_scan",
        "outward_only": True,
        "edits": padding_audit,
    }
    progress(
        "final_audio_silence_scan",
        0.715,
        "最终检查满 1 秒的连续无人声区间，并在两端最低谷重新拼接",
    )
    segments, silence_audit = remove_final_audio_long_silences(pcm, tokens, segments, gaps=gaps)
    timeline_payload["final_audio_silence_cleanup"] = {
        "workflow_position": "after_post_publish_review_before_final_render",
        "minimum_continuous_silence_ms": MINIMUM_CONTINUOUS_SILENCE_MS,
        "silence_threshold_dbfs": SILENCE_THRESHOLD_DBFS,
        "cut_strategy": "lowest_energy_valley_at_both_voiced_edges",
        "detected_count": len(silence_audit),
        "removed_duration_ms": round(
            sum(float(item["removed_duration_ms"]) for item in silence_audit),
            4,
        ),
        "edits": silence_audit,
    }
    timeline_payload["cut_audit_scope"] = "final_timeline_after_post_publish_review"
    retry_decisions = [item for item in retry_audit if item.get("decision") == "remove_earlier_keep_last"]
    expanded_edges = [item for item in edge_audit if item.get("status") == "expanded_to_decay_quiet_zone"]
    blocked_edges = [item for item in edge_audit if item.get("status") == "no_safe_quiet_before_neighbor_speech"]
    rework_reasons: list[str] = []
    if removed_retry_indices:
        rework_reasons.append("post_publish_retry_cleanup")
    if expanded_edges:
        rework_reasons.append("edge_decay_quiet_zone_expansion")
    if silence_audit:
        rework_reasons.append("final_audio_long_silence_cleanup")
    if any(item["actual_padding_ms"] > 0 for item in padding_audit):
        rework_reasons.append("user_cut_padding")
    rework_needed = bool(rework_reasons)

    # Keep the original semantic Unit identifiers stable while removing only
    # the source character IDs authorized by the second-pass review.
    token_by_index = {token.index: token for token in tokens}
    retained_units = []
    for unit in units:
        retained = [token_by_index[index] for index in unit.token_indices if token_by_index[index].kept]
        if not retained:
            continue
        unit.token_indices = [token.index for token in retained]
        unit.start_character_id = retained[0].id
        unit.end_character_id = retained[-1].id
        unit.start_anchor_ms = retained[0].start_ms
        unit.end_anchor_ms = retained[-1].end_ms
        unit.text = "".join(token.char for token in retained)
        retained_units.append(unit)
    units = retained_units

    post_publish_review = {
        "policy": {
            "local_funasr_second_pass": True,
            "earlier_retry_removed_later_take_retained": True,
            "short_character_count_is_not_automatic_permission": True,
            "unrepeated_spoken_addition": "retain_as_reasonable_elaboration",
            "repeated_or_restarted_spoken_addition": "remove_earlier_keep_later",
            "scripted_repetition": "retain",
            "edge_direction": "outward_only_to_decay_quiet_zone",
            "neighbor_speech_protection_ms": 20,
            "maximum_edge_extension_ms": 600,
            "final_silence_threshold_ms": MINIMUM_CONTINUOUS_SILENCE_MS,
            "final_silence_cut_strategy": "lowest_energy_valley_at_both_voiced_edges",
            "one_local_rework_limit": 1,
            "review_media": "assembled_pcm_before_video_encoding",
        },
        "recognized_text": post_recognized,
        "funasr_character_count": len(post_tokens),
        "retry_detection_count": len(retry_decisions),
        "reported_source_character_count": len(detected_retry_indices),
        "reported_source_character_ids": [
            token_by_index[index].id for index in sorted(detected_retry_indices)
        ],
        "removed_source_character_count": len(removed_retry_indices),
        "removed_source_character_ids": [token_by_index[index].id for index in sorted(removed_retry_indices)],
        "retry_decisions": retry_audit,
        "edge_check_count": len(edge_audit),
        "edge_expanded_count": len(expanded_edges),
        "edge_no_safe_quiet_count": len(blocked_edges),
        "edge_decisions": edge_audit,
        "rework_needed": rework_needed,
        "rework_reasons": rework_reasons,
        "rework_count": 1 if rework_needed else 0,
        "user_confirmed_manuscript_is_semantic_authority": manuscript_review_confirmed,
    }
    post_publish_review_path = output / "post-publish-review" / "review.json"
    write_json_atomic(post_publish_review_path, post_publish_review)
    timeline_payload["post_publish_review"] = post_publish_review
    timeline_payload["segments"] = [segment.to_dict() for segment in segments]
    timeline_payload["source_kept_duration_ms"] = round(sum(segment.duration_ms for segment in segments), 3)
    alignment_payload["summary"]["selected_text"] = selected_text(tokens)
    alignment_payload["summary"]["post_publish_removed_characters"] = len(removed_retry_indices)
    alignment_payload["characters"] = [token.to_dict() for token in tokens]
    alignment_payload["keep_units"] = [unit.to_dict() for unit in units]
    write_json_atomic(active_timeline_path, timeline_payload)
    write_json_atomic(output / "alignment" / "alignment.json", alignment_payload)
    progress(
        "post_publish_review_complete",
        0.72,
        f"二次复检完成：删除 {len(removed_retry_indices)} 个重说字音，"
        f"{len(expanded_edges)} 个切口向无声衰退区外扩，"
        f"粗剪清理 {len(rough_silences)} 处、最终补剪 {len(silence_audit)} 处满 1 秒的无人声区间",
    )

    if stop_at_rough_timeline:
        progress("rough_timeline_ready", 1.0, "建议剪点已就绪，等待在工作台确认")
        return timeline_payload

    if rework_needed:
        selected_candidate, candidates, _ = build_candidates(
            pcm,
            segments,
            tokens,
            output / "candidates",
            progress=progress,
            progress_start=0.73,
            progress_end=0.76,
        )
    else:
        progress("post_publish_no_rework", 0.76, "音频复检通过")

    check_cancelled()
    progress("render", 0.77, "时间线已确定，开始生成最终视频")
    final_path = render_video(
        video, selected_candidate.wav_path, segments, output / "最终成片.mp4",
        overlap_ms=selected_candidate.overlap_ms,
        progress=lambda fraction, message: progress("render", 0.77 + 0.18 * fraction, message),
        cancel_requested=cancel_requested,
    )
    check_cancelled()

    active_candidate = selected_candidate
    active_candidates = candidates
    active_segments = segments
    progress("render_complete", 0.96, "二次文字与切口复检完成，开始最终独立验收")

    qc = media_qc(
        final_path,
        original_script,
        asr,
        output / "qc",
        progress=progress,
        progress_start=0.96,
        progress_end=0.995,
        stage_prefix="final_qc",
    )
    check_cancelled()
    fallback_used = False

    final_probe = ffprobe(final_path)
    source_duration = float(source_probe.get("format", {}).get("duration", 0.0) or 0.0)
    if not 0 < source_duration < float("inf"):
        source_duration = pcm.duration_ms / 1000.0
    final_duration = float(final_probe.get("format", {}).get("duration", 0.0) or 0.0)
    report = {
        "status": "completed" if qc["passed"] else "completed_with_qc_warning",
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "source_video": str(video),
        "script_file": str(script_file),
        "script_mode": script_mode,
        "output_dir": str(output),
        "final_video": str(final_path.resolve()),
        "local_only": auto_script is None,
        "media_local_only": True,
        "funasr_text_sent_to_codex": auto_script is not None,
        "cloud_model_used": auto_script is not None,
        "source_duration_seconds": round(source_duration, 6),
        "final_duration_seconds": round(final_duration, 6),
        "removed_duration_seconds": round(max(0.0, source_duration - final_duration), 6),
        "asr_character_count": len(tokens),
        "script_character_count": len(script),
        "keep_unit_count": len(units),
        "media_segment_count": len(active_segments),
        "selected_candidate": active_candidate.to_dict(),
        "candidate_scores": [candidate.to_dict() for candidate in active_candidates],
        "alignment_summary": alignment_payload["summary"],
        "rough_silence_cleanup": rough_silences,
        "final_audio_silence_cleanup": timeline_payload["final_audio_silence_cleanup"],
        "cut_padding": timeline_payload["cut_padding"],
        "post_publish_review": post_publish_review,
        "manuscript_review": (
            {
                "user_confirmed": manuscript_review_confirmed,
                "revision": int((approved_manuscript or {}).get("revision") or 0),
                "baseline_sha256": str((approved_manuscript or {}).get("baseline_sha256") or ""),
                "kept_character_count": len((approved_manuscript or {}).get("kept_character_ids") or []),
                "deleted_character_count": len((approved_manuscript or {}).get("deleted_character_ids") or []),
                "approved_path": str((output / "manuscript-review" / "approved.json").resolve())
                if manuscript_review_confirmed
                else "",
            }
            if auto_script is not None
            else None
        ),
        "qc": qc,
        "fallback_used": fallback_used,
        "performance": {"video_render_count": 1, "cache_reused": cache.reused},
        "generated_script": (
            {
                "path": str(script_file.resolve()),
                "selection_path": str((output / "generated-script" / "selection.json").resolve()),
                "rule_document_path": auto_script.rule_document_path,
                "model_id": auto_script.model_id,
                "reasoning_effort": auto_script.reasoning_effort,
                "thread_id": auto_script.thread_id,
                "turn_ids": auto_script.turn_ids,
                "conservative_fallback_used": auto_script.conservative_fallback_used,
                "uncertain_preserved_character_count": len(auto_script.uncertain_kept_token_indices),
            }
            if auto_script is not None
            else None
        ),
        "artifacts": {
            "input": str((output / "input.json").resolve()),
            "transcription": str((output / "transcription" / "source-transcription.json").resolve()),
            "alignment": str((output / "alignment" / "alignment.json").resolve()),
            "timeline": str((output / "timeline" / "timeline.json").resolve()),
            "active_timeline": str(active_timeline_path.resolve()),
            "candidate_scores": str((output / "candidates" / "candidate-scores.json").resolve()),
            "post_publish_transcription": str(
                (output / "post-publish-review" / "post-publish-transcription.json").resolve()
            ),
            "post_publish_review": str(post_publish_review_path.resolve()),
            "qc": str((output / "qc" / "qc-report.json").resolve()),
        },
    }
    if auto_script is not None:
        report["artifacts"]["generated_script"] = str(script_file.resolve())
        report["artifacts"]["codex_selection"] = str(
            (output / "generated-script" / "selection.json").resolve()
        )
        report["artifacts"]["codex_rule_document"] = auto_script.rule_document_path
        report["artifacts"]["independent_manuscript_review"] = str(
            (output / "manuscript-review" / "model-audit.json").resolve()
        )
        if manuscript_review_confirmed:
            report["artifacts"]["user_manuscript_approval"] = str(
                (output / "manuscript-review" / "approved.json").resolve()
            )
    # The UI polls this file while the worker is finishing. Publish the complete
    # document in one replace so readers can never observe a half-written report.
    write_json_atomic(output / "report.json", report)
    progress("completed", 1.0, f"完成：{final_path.name}")
    return report
