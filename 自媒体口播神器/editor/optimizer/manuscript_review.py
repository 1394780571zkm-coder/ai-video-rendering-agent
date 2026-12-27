from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import uuid
from typing import Any, Callable

from .codex_app_server import (
    DEFAULT_CODEX_MODEL,
    DEFAULT_REASONING_EFFORT,
    CodexAppServerClient,
    CodexAppServerError,
    is_transient_app_server_error,
)
from .contracts import CharacterToken
from .no_script import (
    OUTPUT_SCHEMA,
    RULE_DOCUMENT,
    AutoScriptResult,
    AutoScriptValidationError,
    _character_table,
    _decode_model_json,
    recover_auto_script_payload,
    selection_output_contract,
    validate_auto_script_payload,
    validate_auto_script_result,
)
from .process import write_json_atomic
from .retry import wait_for_retry
from .text import is_content_character, normalize_content


REVIEW_SCHEMA_VERSION = "manuscript-review-v1"
AUDIT_SCHEMA_VERSION = "no-script-audit-v1"
START_SEPARATOR_KEY = "__start__"
SECOND_REVIEW_MAX_ATTEMPTS = 3

SECOND_REVIEW_DEVELOPER_INSTRUCTIONS = """你是口播剪辑软件内部的独立二审员与保留稿全文通读终审员。
只分析用户消息提供的规则、FunASR 逐字表和第一轮候选选稿，不使用工具、不联网、不读写文件。
第一轮结果只是已完成基础删重标记的初筛稿，不是最终事实；FunASR 字符 ID、原字和先后顺序才是唯一事实来源。
你必须在第一轮标记删除的基础上，把剩余保留文稿从头到尾完整重读审阅一遍，严格执行三项核心复核：
1. 清理同义换句式重念漏删：检查每一句保留定稿前面，是否还残留着用不同句式、不同语序、增减修饰词或近似同音词（如 Hello/哈喽）反复表达同一核心含义或同一话语功能（如多次自我介绍、开场白、同一结论换句式重说）的前序句子；若有，删前留后，只保留最后一次定稿。
2. 清理无重复的孤立半拉废句与断接残稿：通读保留稿上下文，检查是否存在虽然只念了一遍、没有字面重复，但本身没头没尾、话说到一半发现不对便放弃并换了另一种表达重起、与前后保留内容完全接不上的半拉句子（如“我不知道今天怎么，今天我想聊的话题……”“今天我们来，昨天我遇到了……”）或夹在重念废稿间残留的孤立碎词；若有，移入 deleted_ranges（abandoned_fragment）。同时，第一轮已正确删除的改口起头或残句（如“或者说｜或者在……”中的“或者说”），严禁错误恢复。
3. 严守 FunASR 1～2 字误识别保护禁忌：若一句话整体结构完整、与上下文语义顺畅衔接，仅因 FunASR 将其中 1～2 个字误识别为同音/近音字（如“我们→我彭”“AI→AS”“一个→因个”）或句内带有自然口语语气词（如“其实”“啊”“呢”）而显得字面略别扭，绝对禁止删除这 1～2 个字或整句；若第一轮误在完整连贯句内部抠字，必须恢复保留。
必须返回 no-script-selection-v1 outputSchema。严禁新增、改写、纠错、同义替换、总结或重排；只能重新选择原始字符范围并补充无声标点。
"""


class ManuscriptReviewError(ValueError):
    pass


class ManuscriptReviewConflict(ManuscriptReviewError):
    pass


@dataclass(slots=True)
class AutoScriptReviewResult:
    punctuated_script: str
    kept_token_indices: list[int]
    payload: dict[str, Any]
    verdict: str
    issues: list[str]
    thread_id: str
    turn_id: str
    fallback_to_first_pass: bool
    model_id: str
    reasoning_effort: str
    account_label: str
    audit_path: str


def _review_dir(output_dir: str | Path) -> Path:
    return Path(output_dir).resolve() / "manuscript-review"


def _canonical_sha256(value: Any) -> str:
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _read_json_object(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ManuscriptReviewError(f"审稿文件无法读取：{path.name}") from exc
    if not isinstance(value, dict):
        raise ManuscriptReviewError(f"审稿文件不是 JSON 对象：{path.name}")
    return value


def _write_text_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        temporary.write_text(text, encoding="utf-8")
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def _kept_manuscript_overview(first_payload: dict[str, Any]) -> str:
    kept_ranges = list(first_payload.get("kept_ranges") or [])
    lines = [
        f"{index}. [{item.get('start_character_id')}–{item.get('end_character_id')} | {item.get('reason')}] {item.get('text')}"
        for index, item in enumerate(kept_ranges, 1)
        if isinstance(item, dict)
    ]
    kept_listing = "\n".join(lines) if lines else "（无）"
    punctuated = str(first_payload.get("punctuated_script") or "").strip()
    return (
        "## 第一轮删除后拼接的待通读保留全文（punctuated_script）\n\n"
        f"{punctuated}\n\n"
        "## 第一轮保留片段与字符 ID 对照清单（kept_ranges）\n\n"
        f"{kept_listing}"
    )


def _second_review_prompt(
    tokens: list[CharacterToken],
    rule_document: str,
    first_payload: dict[str, Any],
) -> str:
    return f"""# 审校规则

{rule_document.strip()}

# 第一轮初筛后待通读复审的保留文稿视图

{_kept_manuscript_overview(first_payload)}

# 第一轮候选结构化结果（完整 JSON）

```json
{json.dumps(first_payload, ensure_ascii=False, indent=2)}
```

# FunASR 原始逐字表（唯一字符事实来源）

{_character_table(tokens)}

# 独立二审任务（全文通读与二次清理）

{selection_output_contract()}

不要默认接受第一轮结果。请先从头到尾通读上方《第一轮删除后拼接的待通读保留全文》，再对照 FunASR 逐字表执行二次审阅：
1. 检查保留全文中是否仍有“前面用不同句式/语序/修饰词重说了后面定稿同一意思”的前序同义重念句（例如多遍不同句式的自我介绍或换句式重说同一结论），若有，必须删前留后（earlier_repeat 或 failed_restart）。
2. 检查保留全文中是否有“虽然只说了一遍、无字面重复，但本身没头没尾、说到一半放弃并换新句表达、与上下文语序完全接不上”的半拉废句或重念夹层碎词（例如“我不知道今天怎么，今天我想聊……”“今天我们来，昨天我遇到了……”），若有，必须移入 deleted_ranges（abandoned_fragment）；同时不要把第一轮已正确删掉的改口半句错误恢复回来。
3. 严守禁忌：完整且衔接上下文的句子里，因 FunASR 同音误识别导致的 1～2 个别扭错字，以及完整句内的自然口语语气词、正常递进发挥，一律保留，严禁抠字删除。
4. 返回一份完整的 `no-script-selection-v1` 结果：所有 FunASR 字符恰好分入 kept_ranges 或 deleted_ranges 一次，最终 punctuated_script 只能由保留原字按原顺序组成并增加无声标点。
"""


def review_auto_script(
    tokens: list[CharacterToken],
    first_result: AutoScriptResult,
    output_dir: str | Path,
    *,
    cwd: str | Path,
    model_id: str = DEFAULT_CODEX_MODEL,
    reasoning_effort: str = DEFAULT_REASONING_EFFORT,
    progress: Callable[[str], None] | None = None,
    cancel_requested: Callable[[], bool] | None = None,
    client_factory: Callable[[], CodexAppServerClient] = CodexAppServerClient,
) -> AutoScriptReviewResult:
    """Run an independent second selection, falling back only to a valid first pass."""

    first_script, first_kept, first_payload = validate_auto_script_result(first_result, tokens)
    review_dir = _review_dir(output_dir)
    review_dir.mkdir(parents=True, exist_ok=True)
    rule_document = RULE_DOCUMENT.read_text(encoding="utf-8")
    prompt = _second_review_prompt(tokens, rule_document, first_payload)
    (review_dir / "发送给Codex的独立二审任务.md").write_text(prompt, encoding="utf-8")

    issues: list[str] = []
    thread_id = ""
    turn_id = ""
    account_label = ""
    raw_content = ""
    selected_script = first_script
    selected_kept = first_kept
    selected_payload = first_payload
    fallback = False
    verdict = "fallback_first_pass"

    for attempt in range(1, SECOND_REVIEW_MAX_ATTEMPTS + 1):
        try:
            with client_factory() as client:
                account_label = client.account_label
                thread_id = client.start_thread(
                    cwd=cwd,
                    developer_instructions=SECOND_REVIEW_DEVELOPER_INSTRUCTIONS,
                    model_id=model_id,
                    reasoning_effort=reasoning_effort,
                )
                result = client.run_turn(
                    thread_id,
                    cwd=cwd,
                    input_text=prompt,
                    output_schema=OUTPUT_SCHEMA,
                    model_id=model_id,
                    reasoning_effort=reasoning_effort,
                    progress=progress,
                    cancel_requested=cancel_requested,
                )
                account_label = result.account_label
                turn_id = result.turn_id
                raw_content = result.content
                try:
                    candidate = _decode_model_json(result.content)
                    selected_script, selected_kept, selected_payload = validate_auto_script_payload(candidate, tokens)
                except AutoScriptValidationError as exc:
                    first_validation_error = exc
                    write_json_atomic(review_dir / "invalid-second-selection.json", {
                        "raw_content": raw_content, "error": str(exc), "turn_id": turn_id,
                    })
                    result = client.run_turn(
                        thread_id,
                        cwd=cwd,
                        input_text=f"二审结果未通过本地校验：{exc}。请修复格式并返回完整 JSON，"
                        "所有原字与范围仍须逐字匹配，禁止改写。\n\n" + selection_output_contract(),
                        output_schema=OUTPUT_SCHEMA,
                        model_id=model_id,
                        reasoning_effort=reasoning_effort,
                        progress=progress,
                        cancel_requested=cancel_requested,
                    )
                    turn_id = result.turn_id
                    raw_content = result.content
                    try:
                        repaired_candidate = _decode_model_json(raw_content)
                        selected_script, selected_kept, selected_payload = validate_auto_script_payload(
                            repaired_candidate, tokens,
                        )
                    except AutoScriptValidationError as repaired_error:
                        try:
                            recovery_candidate = _decode_model_json(raw_content)
                        except AutoScriptValidationError:
                            recovery_candidate = candidate
                        selected_script, selected_kept, _, selected_payload = recover_auto_script_payload(
                            recovery_candidate,
                            tokens,
                            validation_errors=[str(first_validation_error), str(repaired_error)],
                        )
                        recovered_deleted_count = len(tokens) - len(selected_kept)
                        issues.append(
                            "独立二审修复结果仍有局部逐字校验问题；"
                            f"已保留 {recovered_deleted_count} 个能够由字符 ID、原字和理由共同验证的删除字，"
                            "仅将有问题或冲突的范围恢复为待人工确认。"
                        )
                        verdict = "recovered"
                if verdict != "recovered":
                    verdict = "pass" if selected_payload == first_payload else "revised"
            break
        except (AutoScriptValidationError, CodexAppServerError) as exc:
            if (
                attempt < SECOND_REVIEW_MAX_ATTEMPTS
                and isinstance(exc, CodexAppServerError)
                and is_transient_app_server_error(exc)
            ):
                wait_for_retry(attempt, progress=progress, cancel_requested=cancel_requested)
                continue
            fallback = True
            issues.append(f"独立二审未通过，已保守使用第一轮有效选稿：{exc}")
            break

    audit = {
        "schema_version": AUDIT_SCHEMA_VERSION,
        "verdict": verdict,
        "independent_thread": True,
        "fallback_to_first_pass": fallback,
        "issues": issues,
        "first_selection_sha256": _canonical_sha256(first_payload),
        "reviewed_selection_sha256": _canonical_sha256(selected_payload),
        "selection": selected_payload,
        "codex": {
            "model_id": model_id,
            "reasoning_effort": reasoning_effort,
            "account_label": account_label,
            "thread_id": thread_id,
            "turn_id": turn_id,
        },
        "raw_content": raw_content,
    }
    audit_path = review_dir / "model-audit.json"
    write_json_atomic(audit_path, audit)
    return AutoScriptReviewResult(
        punctuated_script=selected_script,
        kept_token_indices=selected_kept,
        payload=selected_payload,
        verdict=verdict,
        issues=issues,
        thread_id=thread_id,
        turn_id=turn_id,
        fallback_to_first_pass=fallback,
        model_id=model_id,
        reasoning_effort=reasoning_effort,
        account_label=account_label,
        audit_path=str(audit_path.resolve()),
    )


def _selection_separators(
    punctuated_script: str,
    selected_tokens: list[CharacterToken],
) -> dict[str, str]:
    separators: dict[str, str] = {}
    token_position = 0
    current_key = START_SEPARATOR_KEY
    for raw_char in punctuated_script:
        normalized = normalize_content(raw_char)
        if normalized:
            for content_char in normalized:
                if token_position >= len(selected_tokens):
                    raise ManuscriptReviewError("选稿文字多于二审保留的字符。")
                token = selected_tokens[token_position]
                if content_char != token.char:
                    raise ManuscriptReviewError(
                        f"选稿文字与 {token.id} 的 FunASR 原字不一致。"
                    )
                current_key = token.id
                token_position += 1
        else:
            separators[current_key] = separators.get(current_key, "") + raw_char
    if token_position != len(selected_tokens):
        raise ManuscriptReviewError("选稿文字少于二审保留的字符。")
    return {key: value for key, value in separators.items() if value}


def _render_markdown(
    token_by_id: dict[str, CharacterToken],
    kept_character_ids: list[str],
    separators: dict[str, str],
) -> str:
    parts = [separators.get(START_SEPARATOR_KEY, "")]
    for character_id in kept_character_ids:
        parts.append(token_by_id[character_id].char)
        parts.append(separators.get(character_id, ""))
    return "".join(parts)


def _validate_editor_selection(
    tokens: list[CharacterToken],
    kept_character_ids: object,
    separators: object,
    *,
    allowed_character_ids: set[str] | None = None,
) -> tuple[str, list[int], list[str], dict[str, str]]:
    if not isinstance(kept_character_ids, list) or not kept_character_ids:
        raise ManuscriptReviewError("用户确认稿至少要保留一个有声字符。")
    if any(not isinstance(item, str) or not item for item in kept_character_ids):
        raise ManuscriptReviewError("kept_character_ids 只能包含非空字符 ID。")
    if len(kept_character_ids) != len(set(kept_character_ids)):
        raise ManuscriptReviewError("kept_character_ids 不能包含重复字符 ID。")

    token_by_id = {token.id: token for token in tokens}
    if len(token_by_id) != len(tokens):
        raise ManuscriptReviewError("FunASR 字符 ID 不唯一。")
    indices: list[int] = []
    for character_id in kept_character_ids:
        token = token_by_id.get(character_id)
        if token is None:
            raise ManuscriptReviewError(f"用户确认稿使用了不存在的字符 ID：{character_id}")
        if allowed_character_ids is not None and character_id not in allowed_character_ids:
            raise ManuscriptReviewError(f"用户确认稿不能加入审稿基线以外的字符：{character_id}")
        indices.append(token.index)
    if any(right <= left for left, right in zip(indices, indices[1:])):
        raise ManuscriptReviewError("kept_character_ids 必须严格保持 FunASR 原始顺序。")

    if not isinstance(separators, dict):
        raise ManuscriptReviewError("separators 必须是对象。")
    normalized_separators: dict[str, str] = {}
    allowed_separator_keys = set(kept_character_ids) | {START_SEPARATOR_KEY}
    for key, value in separators.items():
        if not isinstance(key, str) or key not in allowed_separator_keys:
            raise ManuscriptReviewError(f"separator 使用了无效锚点：{key}")
        if not isinstance(value, str):
            raise ManuscriptReviewError(f"separator {key} 必须是字符串。")
        if any(is_content_character(char) for char in value):
            raise ManuscriptReviewError(f"separator {key} 只能包含标点、空白或换行。")
        if value:
            normalized_separators[key] = value

    ids = list(kept_character_ids)
    markdown = _render_markdown(token_by_id, ids, normalized_separators)
    selected_text = "".join(token_by_id[character_id].char for character_id in ids)
    if normalize_content(markdown) != selected_text:
        raise ManuscriptReviewError("用户确认稿去除标点后没有与保留字符逐字一致。")
    return markdown, indices, ids, normalized_separators


def _baseline_hash_material(baseline: dict[str, Any]) -> dict[str, Any]:
    return {
        key: baseline[key]
        for key in (
            "schema_version",
            "characters",
            "initial_kept_character_ids",
            "initial_separators",
            "first_selection_sha256",
            "reviewed_selection_sha256",
            "model_deleted_character_ids",
            "audit",
        )
    }


def create_manuscript_baseline(
    tokens: list[CharacterToken],
    reviewed_result: AutoScriptReviewResult,
    first_result: AutoScriptResult,
    output_dir: str | Path,
    *,
    selection_attempts: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    first_script, first_kept, first_payload = validate_auto_script_result(first_result, tokens)
    del first_script
    reviewed_script, reviewed_kept, reviewed_payload = validate_auto_script_payload(
        reviewed_result.payload,
        tokens,
    )
    if reviewed_result.punctuated_script != reviewed_script:
        raise ManuscriptReviewError("二审稿件字段与二审 payload 不一致。")
    if reviewed_result.kept_token_indices != reviewed_kept:
        raise ManuscriptReviewError("二审保留索引与二审 payload 不一致。")

    selected_tokens = [tokens[index] for index in reviewed_kept]
    kept_ids = [token.id for token in selected_tokens]
    separators = _selection_separators(reviewed_script, selected_tokens)
    markdown, _, kept_ids, separators = _validate_editor_selection(
        tokens,
        kept_ids,
        separators,
        allowed_character_ids={token.id for token in tokens},
    )
    first_set = set(first_kept)
    reviewed_set = set(reviewed_kept)
    uncertain = set(first_result.uncertain_kept_token_indices)
    characters = [
        {
            "source_character_id": token.id,
            "source_index": token.index,
            "char": token.char,
            "start_ms": token.start_ms,
            "end_ms": token.end_ms,
            "selected_by_first_pass": token.index in first_set,
            "selected_by_second_pass": token.index in reviewed_set,
            "review_disagreement": (token.index in first_set) != (token.index in reviewed_set),
            "uncertain_preserved": token.index in uncertain,
        }
        for token in tokens
    ]
    audit = {
        "verdict": reviewed_result.verdict,
        "issues": list(reviewed_result.issues),
        "first_pass_conservative_fallback": first_result.conservative_fallback_used,
        "automatic_selection_failed": (
            reviewed_result.fallback_to_first_pass
            or (first_result.conservative_fallback_used and first_kept == reviewed_kept)
            or bool(reviewed_result.payload.get("validation", {}).get("conservative_recovery_used"))
        ),
        "selection_attempts": selection_attempts or [],
        "fallback_to_first_pass": reviewed_result.fallback_to_first_pass,
        "thread_id": reviewed_result.thread_id,
        "turn_id": reviewed_result.turn_id,
        "audit_path": reviewed_result.audit_path,
    }
    baseline: dict[str, Any] = {
        "schema_version": REVIEW_SCHEMA_VERSION,
        "state": "awaiting_user",
        "revision": 0,
        "characters": characters,
        "initial_kept_character_ids": kept_ids,
        "initial_separators": separators,
        "kept_character_ids": kept_ids,
        "separators": separators,
        "markdown": markdown,
        "first_selection_sha256": _canonical_sha256(first_payload),
        "reviewed_selection_sha256": _canonical_sha256(reviewed_payload),
        "model_deleted_character_ids": [
            token.id for token in tokens if token.index not in reviewed_set
        ],
        "audit": audit,
        "created_at": datetime.now().isoformat(timespec="seconds"),
    }
    baseline["baseline_sha256"] = _canonical_sha256(_baseline_hash_material(baseline))

    path = _review_dir(output_dir) / "baseline.json"
    if path.is_file():
        existing = _read_json_object(path)
        _verify_baseline(existing)
        if existing["baseline_sha256"] != baseline["baseline_sha256"]:
            raise ManuscriptReviewConflict("审稿基线已经存在且与本次二审结果不同。")
        return existing
    write_json_atomic(path, baseline)
    return baseline


def _verify_baseline(baseline: dict[str, Any]) -> None:
    if baseline.get("schema_version") != REVIEW_SCHEMA_VERSION:
        raise ManuscriptReviewError("审稿基线 schema_version 不受支持。")
    expected = _canonical_sha256(_baseline_hash_material(baseline))
    if baseline.get("baseline_sha256") != expected:
        raise ManuscriptReviewConflict("审稿基线内容已变化，不能继续应用旧草稿。")
    characters = baseline.get("characters")
    if not isinstance(characters, list) or not characters:
        raise ManuscriptReviewError("审稿基线没有可编辑字符。")
    ids = [item.get("source_character_id") for item in characters if isinstance(item, dict)]
    if len(ids) != len(characters) or len(ids) != len(set(ids)):
        raise ManuscriptReviewError("审稿基线字符 ID 缺失或重复。")
    tokens = _tokens_from_baseline(baseline)
    for index, token in enumerate(tokens):
        if (
            token.index != index
            or token.id != f"A{index + 1:04d}"
            or len(token.char) != 1
            or not 0 <= token.start_ms < token.end_ms
        ):
            raise ManuscriptReviewError("审稿基线的字符 ID、索引或时间戳不合法。")
        if index and token.start_ms < tokens[index - 1].start_ms:
            raise ManuscriptReviewError("审稿基线的字符时间戳顺序不合法。")
    markdown, _, kept_ids, separators = _validate_editor_selection(
        tokens,
        baseline.get("initial_kept_character_ids"),
        baseline.get("initial_separators"),
        allowed_character_ids=set(ids),
    )
    if (
        baseline.get("state") != "awaiting_user"
        or int(baseline.get("revision", -1)) != 0
        or baseline.get("kept_character_ids") != kept_ids
        or baseline.get("separators") != separators
        or baseline.get("markdown") != markdown
    ):
        raise ManuscriptReviewConflict("审稿基线的显示稿与不可变 A-ID 数据不一致。")


def _tokens_from_baseline(baseline: dict[str, Any]) -> list[CharacterToken]:
    tokens: list[CharacterToken] = []
    for item in baseline["characters"]:
        tokens.append(
            CharacterToken(
                id=str(item["source_character_id"]),
                index=int(item["source_index"]),
                char=str(item["char"]),
                start_ms=int(item["start_ms"]),
                end_ms=int(item["end_ms"]),
            )
        )
    return tokens


def _merged_review_state(baseline: dict[str, Any], overlay: dict[str, Any] | None) -> dict[str, Any]:
    if overlay is None:
        return dict(baseline)
    if overlay.get("schema_version") != REVIEW_SCHEMA_VERSION:
        raise ManuscriptReviewError("审稿覆盖层 schema_version 不受支持。")
    if overlay.get("baseline_sha256") != baseline["baseline_sha256"]:
        raise ManuscriptReviewConflict("审稿覆盖层不属于当前基线。")
    tokens = _tokens_from_baseline(baseline)
    allowed = {token.id for token in tokens}
    markdown, _, ids, separators = _validate_editor_selection(
        tokens,
        overlay.get("kept_character_ids"),
        overlay.get("separators"),
        allowed_character_ids=allowed,
    )
    if overlay.get("markdown") != markdown:
        raise ManuscriptReviewConflict("审稿覆盖层的 Markdown 与 A-ID 数据不一致。")
    state = str(overlay.get("state") or "")
    if state not in {"draft", "approved"}:
        raise ManuscriptReviewError("审稿覆盖层状态无效。")
    result = dict(baseline)
    result.update(overlay)
    result["characters"] = baseline["characters"]
    result["audit"] = baseline["audit"]
    result["kept_character_ids"] = ids
    result["separators"] = separators
    result["markdown"] = markdown
    return result


def load_manuscript_review(output_dir: str | Path) -> dict[str, Any]:
    review_dir = _review_dir(output_dir)
    baseline_path = review_dir / "baseline.json"
    if not baseline_path.is_file():
        raise ManuscriptReviewError("审稿基线尚未生成。")
    baseline = _read_json_object(baseline_path)
    _verify_baseline(baseline)
    approved_path = review_dir / "approved.json"
    draft_path = review_dir / "draft.json"
    overlay = (
        _read_json_object(approved_path)
        if approved_path.is_file()
        else _read_json_object(draft_path)
        if draft_path.is_file()
        else None
    )
    return _merged_review_state(baseline, overlay)


def save_manuscript_draft(
    output_dir: str | Path,
    expected_revision: int,
    baseline_sha256: str,
    kept_character_ids: list[str],
    separators: dict[str, str],
) -> dict[str, Any]:
    current = load_manuscript_review(output_dir)
    if current["state"] == "approved":
        raise ManuscriptReviewConflict("用户确认稿已经批准，不能继续覆盖草稿。")
    if baseline_sha256 != current["baseline_sha256"]:
        raise ManuscriptReviewConflict("审稿基线已经变化，请刷新后再保存。")
    if int(expected_revision) != int(current["revision"]):
        raise ManuscriptReviewConflict("审稿版本已经变化，请刷新后再保存。")
    tokens = _tokens_from_baseline(current)
    allowed = {token.id for token in tokens}
    markdown, _, ids, normalized_separators = _validate_editor_selection(
        tokens,
        kept_character_ids,
        separators,
        allowed_character_ids=allowed,
    )
    overlay = {
        "schema_version": REVIEW_SCHEMA_VERSION,
        "state": "draft",
        "baseline_sha256": baseline_sha256,
        "revision": int(current["revision"]) + 1,
        "kept_character_ids": ids,
        "separators": normalized_separators,
        "markdown": markdown,
        "updated_at": datetime.now().isoformat(timespec="seconds"),
    }
    write_json_atomic(_review_dir(output_dir) / "draft.json", overlay)
    return {**current, **overlay}


def approve_manuscript(
    output_dir: str | Path,
    expected_revision: int,
    baseline_sha256: str,
    kept_character_ids: list[str] | None = None,
    separators: dict[str, str] | None = None,
) -> dict[str, Any]:
    current = load_manuscript_review(output_dir)
    if baseline_sha256 != current["baseline_sha256"]:
        raise ManuscriptReviewConflict("审稿基线已经变化，请刷新后再批准。")
    baseline = _read_json_object(_review_dir(output_dir) / "baseline.json")
    tokens = _tokens_from_baseline(baseline)
    allowed = {token.id for token in tokens}
    requested_ids = kept_character_ids if kept_character_ids is not None else current["kept_character_ids"]
    requested_separators = separators if separators is not None else current["separators"]
    markdown, _, ids, normalized_separators = _validate_editor_selection(
        tokens,
        requested_ids,
        requested_separators,
        allowed_character_ids=allowed,
    )

    if current["state"] == "approved":
        if ids == current["kept_character_ids"] and normalized_separators == current["separators"]:
            return current
        raise ManuscriptReviewConflict("用户确认稿已经批准，不能批准另一份内容。")
    if int(expected_revision) != int(current["revision"]):
        raise ManuscriptReviewConflict("审稿版本已经变化，请刷新后再批准。")

    approved = {
        "schema_version": REVIEW_SCHEMA_VERSION,
        "state": "approved",
        "baseline_sha256": baseline_sha256,
        "revision": int(current["revision"]) + 1,
        "kept_character_ids": ids,
        "separators": normalized_separators,
        "markdown": markdown,
        "approved_at": datetime.now().isoformat(timespec="seconds"),
    }
    review_dir = _review_dir(output_dir)
    write_json_atomic(review_dir / "approved.json", approved)
    _write_text_atomic(review_dir / "用户确认原稿.md", markdown.rstrip() + "\n")
    return _merged_review_state(baseline, approved)


def approved_selection(
    approved: dict[str, Any],
    tokens: list[CharacterToken],
) -> tuple[str, list[int]]:
    if approved.get("state") != "approved":
        raise ManuscriptReviewError("稿件尚未获得用户批准。")
    markdown, indices, _, _ = _validate_editor_selection(
        tokens,
        approved.get("kept_character_ids"),
        approved.get("separators"),
    )
    if approved.get("markdown") != markdown:
        raise ManuscriptReviewConflict("批准稿的 Markdown 与 A-ID 数据不一致。")
    return markdown, indices
