from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
from typing import Any, Callable

from .codex_app_server import (
    DEFAULT_CODEX_MODEL,
    DEFAULT_REASONING_EFFORT,
    CodexAppServerClient,
    CodexAppServerError,
    is_transient_app_server_error,
)
from .alignment import AlignmentSummary
from .contracts import CharacterToken
from .contracts import ScriptCharacter
from .process import write_json_atomic
from .cache import EditCache
from .text import normalize_content


RULE_DOCUMENT = Path(__file__).resolve().parents[1] / "rules" / "无稿剪辑-Codex逐字选稿规则.md"
KEEP_REASONS = {"complete_narration", "reasonable_elaboration", "uncertain_preserved"}
DELETE_REASONS = {"earlier_repeat", "failed_restart", "abandoned_fragment"}
OUTPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "schema_version": {"type": "string", "const": "no-script-selection-v1"},
        "kept_ranges": {
            "type": "array",
            "minItems": 1,
            "items": {
                "type": "object",
                "properties": {
                    "start_character_id": {"type": "string", "pattern": "^A[0-9]{4,}$"},
                    "end_character_id": {"type": "string", "pattern": "^A[0-9]{4,}$"},
                    "text": {"type": "string", "minLength": 1},
                    "reason": {
                        "type": "string",
                        "enum": ["complete_narration", "reasonable_elaboration", "uncertain_preserved"],
                    },
                },
                "required": ["start_character_id", "end_character_id", "text", "reason"],
                "additionalProperties": False,
            },
        },
        "deleted_ranges": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "start_character_id": {"type": "string", "pattern": "^A[0-9]{4,}$"},
                    "end_character_id": {"type": "string", "pattern": "^A[0-9]{4,}$"},
                    "text": {"type": "string", "minLength": 1},
                    "reason": {
                        "type": "string",
                        "enum": ["earlier_repeat", "failed_restart", "abandoned_fragment"],
                    },
                },
                "required": ["start_character_id", "end_character_id", "text", "reason"],
                "additionalProperties": False,
            },
        },
        "punctuated_script": {"type": "string", "minLength": 1},
    },
    "required": ["schema_version", "kept_ranges", "deleted_ranges", "punctuated_script"],
    "additionalProperties": False,
}


DEVELOPER_INSTRUCTIONS = """你是口播剪辑软件内部的逐字选择器与口播废稿清理器，不是改写器、总结器或创作助手。
只分析用户消息中提供的技术规则文档和 FunASR 逐字表，不使用工具、不联网、不读写文件。
必须返回符合 outputSchema 的 JSON。字符 ID 和字符文本是唯一事实来源。
严禁新增、改写、纠正、同义替换、概括、重排任何 FunASR 字符；只允许选择字符范围并给保留字符添加标点。
选稿必须执行两步法：
第一步，遵循“念到最后定稿那一句留下、前面的删除”，不仅删除字面重复和失败重启，还要删除被保留定稿前面用不同句式、不同语序、增减修饰词或不同同音转写词表达同一核心含义的前序试错句（绝不把换句式重念的自我介绍、开场或同义重述当成独立句子保留）。
第二步，把当前保留字符拼成连续文稿从头到尾通读一遍，找出虽然只念了一遍、没有字面重复，但本身没头没尾、话说到一半放弃并换了另一种表达重起、与前后上下文完全接不上的孤立半拉废句（以及夹在多轮重念之间的孤立碎词），一并归入 deleted_ranges（abandoned_fragment）。
【最高禁忌】如果一句话本身完整且能衔接上下文，仅仅因为 FunASR 把其中 1～2 个字识别成了同音/近音错字（如“我们→我彭”“AI→AS”“一个→因个”）或句内带有自然口语词（如“其实”“啊”“呢”），严禁删除这 1～2 个字或删除该完整句；正常递进、论证与完整临场发挥必须保留。
"""


class AutoScriptValidationError(ValueError):
    pass


@dataclass(slots=True)
class AutoScriptResult:
    punctuated_script: str
    kept_token_indices: list[int]
    payload: dict[str, Any]
    model_id: str
    reasoning_effort: str
    account_label: str
    thread_id: str
    turn_ids: list[str]
    rule_document_path: str
    uncertain_kept_token_indices: list[int]
    conservative_fallback_used: bool


def apply_auto_script_selection(
    tokens: list[CharacterToken],
    script: list[ScriptCharacter],
    kept_token_indices: list[int],
    uncertain_kept_token_indices: list[int] | None = None,
) -> AlignmentSummary:
    """Apply a locally validated Codex selection without fuzzy realignment."""

    selected = [tokens[index] for index in kept_token_indices]
    if len(selected) != len(script):
        raise AutoScriptValidationError(
            f"Codex 保留字符数与自动原稿字符数不一致：{len(selected)} != {len(script)}"
        )
    selected_text = "".join(token.char for token in selected)
    script_text = "".join(item.char for item in script)
    if selected_text != script_text:
        raise AutoScriptValidationError("自动原稿没有与 Codex 保留的 FunASR 字符逐字一致")

    for token in tokens:
        token.kept = False
        token.target_index = None
        token.target_char = None
        token.relation = "codex_deleted_repeat_or_restart"
    pairs: list[tuple[int, int]] = []
    uncertain = set(uncertain_kept_token_indices or [])
    for target_index, token in enumerate(selected):
        token.kept = True
        token.target_index = target_index
        token.target_char = script[target_index].char
        token.relation = (
            "codex_uncertain_preserved" if token.index in uncertain else "codex_selected_exact"
        )
        pairs.append((target_index, token.index))
    return AlignmentSummary(
        total_cost=0.0,
        exact_matches=len(selected),
        substitutions=0,
        missing_script_characters=0,
        protected_uncertain_asr_characters=0,
        mapped_pairs=pairs,
    )


def _range_indices(
    item: dict[str, Any],
    token_positions: dict[str, int],
    tokens: list[CharacterToken],
    label: str,
) -> list[int]:
    start_id = str(item.get("start_character_id") or "")
    end_id = str(item.get("end_character_id") or "")
    if start_id not in token_positions or end_id not in token_positions:
        raise AutoScriptValidationError(f"{label} 使用了不存在的字符 ID：{start_id}–{end_id}")
    start = token_positions[start_id]
    end = token_positions[end_id]
    if end < start:
        raise AutoScriptValidationError(f"{label} 字符范围顺序颠倒：{start_id}–{end_id}")
    indices = list(range(start, end + 1))
    actual = "".join(tokens[index].char for index in indices)
    claimed = str(item.get("text") or "")
    if claimed != actual:
        raise AutoScriptValidationError(
            f"{label} 的 text 不是 FunASR 原字：{start_id}–{end_id}，应为“{actual}”，收到“{claimed}”"
        )
    return indices


def validate_auto_script_payload(
    payload: dict[str, Any],
    tokens: list[CharacterToken],
) -> tuple[str, list[int], dict[str, Any]]:
    if not isinstance(payload, dict):
        raise AutoScriptValidationError("Codex 返回结果不是 JSON 对象。")
    if payload.get("schema_version") != "no-script-selection-v1":
        raise AutoScriptValidationError("Codex 返回了错误的 schema_version。")
    if not tokens:
        raise AutoScriptValidationError("FunASR 没有可供选择的逐字结果。")
    kept_ranges = payload.get("kept_ranges")
    deleted_ranges = payload.get("deleted_ranges")
    if not isinstance(kept_ranges, list) or not kept_ranges:
        raise AutoScriptValidationError("Codex 至少需要保留一个字符范围。")
    if not isinstance(deleted_ranges, list):
        raise AutoScriptValidationError("Codex deleted_ranges 必须是数组。")

    token_positions = {token.id: index for index, token in enumerate(tokens)}
    ownership: dict[int, str] = {}
    kept_indices: list[int] = []
    normalized_kept: list[dict[str, Any]] = []
    normalized_deleted: list[dict[str, Any]] = []
    previous_kept_end = -1
    for number, item in enumerate(kept_ranges, 1):
        if not isinstance(item, dict):
            raise AutoScriptValidationError(f"第 {number} 个 kept_range 不是对象。")
        indices = _range_indices(item, token_positions, tokens, f"第 {number} 个保留范围")
        if item.get("reason") not in KEEP_REASONS:
            raise AutoScriptValidationError(f"第 {number} 个 kept_range 使用了不允许的保留理由")
        if indices[0] <= previous_kept_end:
            raise AutoScriptValidationError("kept_ranges 必须按 FunASR 顺序排列且不能重叠。")
        previous_kept_end = indices[-1]
        for index in indices:
            if index in ownership:
                raise AutoScriptValidationError(f"字符 {tokens[index].id} 被重复分配。")
            ownership[index] = "keep"
        kept_indices.extend(indices)
        normalized_kept.append(dict(item))

    previous_deleted_end = -1
    for number, item in enumerate(deleted_ranges, 1):
        if not isinstance(item, dict):
            raise AutoScriptValidationError(f"第 {number} 个 deleted_range 不是对象。")
        indices = _range_indices(item, token_positions, tokens, f"第 {number} 个删除范围")
        if item.get("reason") not in DELETE_REASONS:
            raise AutoScriptValidationError(f"第 {number} 个 deleted_range 使用了不允许的删除理由")
        if indices[0] <= previous_deleted_end:
            raise AutoScriptValidationError("deleted_ranges 必须按 FunASR 顺序排列且不能重叠。")
        previous_deleted_end = indices[-1]
        for index in indices:
            if index in ownership:
                raise AutoScriptValidationError(f"字符 {tokens[index].id} 同时被保留和删除。")
            ownership[index] = "delete"
        normalized_deleted.append(dict(item))

    missing = [token.id for index, token in enumerate(tokens) if index not in ownership]
    if missing:
        preview = "、".join(missing[:12])
        raise AutoScriptValidationError(f"Codex 没有覆盖全部 FunASR 字符：{preview}")

    selected_text = "".join(tokens[index].char for index in kept_indices)
    punctuated_script = str(payload.get("punctuated_script") or "").strip()
    normalized_script = normalize_content(punctuated_script)
    if normalized_script != selected_text:
        raise AutoScriptValidationError(
            "punctuated_script 去掉标点后没有与保留字符逐字相同；"
            f"FunASR 保留字数={len(selected_text)}，稿件字数={len(normalized_script)}。"
        )
    normalized_payload = {
        "schema_version": "no-script-selection-v1",
        "kept_ranges": normalized_kept,
        "deleted_ranges": normalized_deleted,
        "punctuated_script": punctuated_script,
        "validation": {
            "all_funasr_characters_partitioned_once": True,
            "kept_order_preserved": True,
            "punctuation_only_script": True,
            "invented_character_count": 0,
            "rewritten_character_count": 0,
            "kept_character_count": len(kept_indices),
            "deleted_character_count": len(tokens) - len(kept_indices),
        },
    }
    return punctuated_script, kept_indices, normalized_payload


def validate_auto_script_result(
    result: AutoScriptResult,
    tokens: list[CharacterToken],
) -> tuple[str, list[int], dict[str, Any]]:
    """Validate both a result payload and the convenience fields derived from it."""

    script, kept_indices, payload = validate_auto_script_payload(result.payload, tokens)
    if result.punctuated_script != script:
        raise AutoScriptValidationError("选稿结果中的 punctuated_script 与 payload 不一致。")
    if result.kept_token_indices != kept_indices:
        raise AutoScriptValidationError("选稿结果中的 kept_token_indices 与 payload 不一致。")
    return script, kept_indices, payload


def recover_auto_script_payload(
    payload: dict[str, Any] | None,
    tokens: list[CharacterToken],
    *,
    validation_errors: list[str] | None = None,
) -> tuple[str, list[int], list[int], dict[str, Any]]:
    """Recover invalid model output without deleting questionable speech.

    A deletion is accepted only when its IDs, exact FunASR text, reason, and
    ownership are all unambiguous. Every questionable or uncovered character
    is retained and surfaced as a separate user-reviewable timeline unit.
    """

    if not tokens:
        raise AutoScriptValidationError("FunASR 没有可供保守恢复的逐字结果。")

    source = payload if isinstance(payload, dict) else {}
    token_positions = {token.id: index for index, token in enumerate(tokens)}
    disposition = ["uncertain"] * len(tokens)
    reasons = ["uncertain_preserved"] * len(tokens)
    issues = list(validation_errors or [])
    kept_claimed: set[int] = set()

    def recover_indices(item: object, label: str) -> tuple[list[int] | None, str, str]:
        if not isinstance(item, dict):
            issues.append(f"{label}不是对象，无法信任其删除决定。")
            return None, "", ""
        start_id = str(item.get("start_character_id") or "")
        end_id = str(item.get("end_character_id") or "")
        if start_id not in token_positions or end_id not in token_positions:
            issues.append(f"{label}使用了不存在的字符 ID：{start_id}–{end_id}。")
            return None, "", ""
        start = token_positions[start_id]
        end = token_positions[end_id]
        if end < start:
            issues.append(f"{label}字符范围顺序颠倒：{start_id}–{end_id}。")
            return None, "", ""
        return list(range(start, end + 1)), str(item.get("text") or ""), str(item.get("reason") or "")

    for number, item in enumerate(source.get("kept_ranges") or [], 1):
        indices, claimed, reason = recover_indices(item, f"第 {number} 个保留范围")
        if indices is None:
            continue
        actual = "".join(tokens[index].char for index in indices)
        if claimed != actual:
            issues.append(
                f"第 {number} 个保留范围的文字与 FunASR 不一致；已以字符 ID 对应的原字保留。"
            )
        if reason not in KEEP_REASONS:
            issues.append(f"第 {number} 个保留范围理由无效；为安全起见仍保留。")
            reason = "uncertain_preserved"
        for index in indices:
            kept_claimed.add(index)
            disposition[index] = "keep"
            reasons[index] = reason

    delete_candidates: list[tuple[list[int], str, int]] = []
    for number, item in enumerate(source.get("deleted_ranges") or [], 1):
        indices, claimed, reason = recover_indices(item, f"第 {number} 个删除范围")
        if indices is None:
            continue
        actual = "".join(tokens[index].char for index in indices)
        if claimed != actual:
            issues.append(
                f"第 {number} 个删除范围的文字与 FunASR 不一致；该范围已改为待确认并保留。"
            )
            continue
        if reason not in DELETE_REASONS:
            issues.append(f"第 {number} 个删除范围理由无效；该范围已改为待确认并保留。")
            continue
        delete_candidates.append((indices, reason, number))

    delete_counts: dict[int, int] = {}
    for indices, _, _ in delete_candidates:
        for index in indices:
            delete_counts[index] = delete_counts.get(index, 0) + 1
    for indices, reason, number in delete_candidates:
        if any(index in kept_claimed or delete_counts[index] > 1 for index in indices):
            issues.append(f"第 {number} 个删除范围与其他范围冲突；该范围已改为待确认并保留。")
            for index in indices:
                if index not in kept_claimed:
                    disposition[index] = "uncertain"
                    reasons[index] = "uncertain_preserved"
            continue
        for index in indices:
            disposition[index] = "delete"
            reasons[index] = reason

    if not any(kind != "delete" for kind in disposition):
        issues.append("Codex 结果会删除全部内容；已改为全部待确认并保留。")
        disposition = ["uncertain"] * len(tokens)
        reasons = ["uncertain_preserved"] * len(tokens)

    def ranges_for(want_deleted: bool) -> list[dict[str, Any]]:
        ranges: list[dict[str, Any]] = []
        start = 0
        while start < len(tokens):
            if (disposition[start] == "delete") != want_deleted:
                start += 1
                continue
            reason = reasons[start]
            end = start
            while (
                end + 1 < len(tokens)
                and (disposition[end + 1] == "delete") == want_deleted
                and reasons[end + 1] == reason
            ):
                end += 1
            ranges.append(
                {
                    "start_character_id": tokens[start].id,
                    "end_character_id": tokens[end].id,
                    "text": "".join(token.char for token in tokens[start : end + 1]),
                    "reason": reason,
                }
            )
            start = end + 1
        return ranges

    kept_indices = [index for index, kind in enumerate(disposition) if kind != "delete"]
    uncertain_indices = [index for index, kind in enumerate(disposition) if kind == "uncertain"]
    selected_text = "".join(tokens[index].char for index in kept_indices)
    normalized_payload = {
        "schema_version": "no-script-selection-v1",
        "kept_ranges": ranges_for(False),
        "deleted_ranges": ranges_for(True),
        "punctuated_script": selected_text,
        "validation": {
            "all_funasr_characters_partitioned_once": True,
            "kept_order_preserved": True,
            "punctuation_only_script": True,
            "invented_character_count": 0,
            "rewritten_character_count": 0,
            "kept_character_count": len(kept_indices),
            "deleted_character_count": len(tokens) - len(kept_indices),
            "strict_validation_passed": False,
            "conservative_recovery_used": True,
            "conservative_preserved_character_count": len(uncertain_indices),
            "recovery_issues": issues,
        },
    }
    return selected_text, kept_indices, uncertain_indices, normalized_payload


def _character_table(tokens: list[CharacterToken]) -> str:
    lines = ["| 字符ID | 开始ms | 结束ms | FunASR原字 |", "|---|---:|---:|---|"]
    lines.extend(
        f"| {token.id} | {token.start_ms} | {token.end_ms} | {token.char.replace('|', '｜')} |"
        for token in tokens
    )
    return "\n".join(lines)


def build_auto_script_prompt(tokens: list[CharacterToken], rule_document: str) -> str:
    recognized = "".join(token.char for token in tokens)
    return f"""# 输入文件一：无稿剪辑技术与逐字选择规则.md

{rule_document.strip()}

# 输入文件二：FunASR逐字转写.md

## 原始连续识别文本

{recognized}

## 带时间戳逐字表

{_character_table(tokens)}

# 本次任务

{selection_output_contract()}

严格按照输入文件一的两阶段流程执行。把所有 FunASR 字符恰好分入 kept_ranges 或 deleted_ranges：
1. 先按“留最后定稿、删前序试错”清理所有字面重复、失败重启，以及用不同句式/语序/修饰词反复表达同一含义的前序同义重念句（reason 用 earlier_repeat 或 failed_restart）。
2. 再把剩余拟保留的文稿从头到尾通读审阅一遍：检查是否残留“只念了一遍但没头没尾、说到一半废掉换新句、与前后上下文完全接不上”的半拉废句或重念夹层碎词，将其一并删除（reason 用 abandoned_fragment）。
3. 严守禁忌：完整连贯句子内部因 FunASR 误识别产生的 1～2 个同音别扭字、以及完整句内的自然语气词与正常发挥，必须原样保留，不得抠字或误删。
4. punctuated_script 只能由 kept_ranges 的原字按原顺序组成，允许增加标点和分段，禁止改变任何一个字。
"""


def selection_output_contract() -> str:
    return "# 必须遵守的输出 JSON Schema（字段名和枚举值不得翻译或省略）\n" + json.dumps(
        OUTPUT_SCHEMA, ensure_ascii=False, indent=2,
    )


def _decode_model_json(content: str) -> dict[str, Any]:
    text = content.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        raise AutoScriptValidationError(f"Codex 返回的结构化结果不是合法 JSON：{exc}") from exc
    if not isinstance(payload, dict):
        raise AutoScriptValidationError("Codex 返回的 JSON 顶层不是对象。")
    return payload


def generate_auto_script(
    tokens: list[CharacterToken],
    output_dir: str | Path,
    *,
    cwd: str | Path,
    model_id: str = DEFAULT_CODEX_MODEL,
    reasoning_effort: str = DEFAULT_REASONING_EFFORT,
    progress: Callable[[str], None] | None = None,
    cancel_requested: Callable[[], bool] | None = None,
    client_factory: Callable[[], CodexAppServerClient] = CodexAppServerClient,
    cache: EditCache | None = None,
) -> AutoScriptResult:
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    rule_document = RULE_DOCUMENT.read_text(encoding="utf-8")
    (output / "无稿剪辑技术与逐字选择规则.md").write_text(rule_document, encoding="utf-8")
    prompt = build_auto_script_prompt(tokens, rule_document)
    (output / "发送给Codex的FunASR逐字任务.md").write_text(prompt, encoding="utf-8")

    cached = cache.load_selection(tokens, rule_document, model_id, reasoning_effort) if cache else None
    if cached is not None:
        script, kept, _ = validate_auto_script_payload(cached, tokens)
        write_json_atomic(output / "selection.json", cached)
        (output / "自动生成正确原稿.md").write_text(script.strip() + "\n", encoding="utf-8")
        codex = cached["codex"]
        return AutoScriptResult(
            script, kept, cached, model_id, reasoning_effort,
            str(codex.get("account_label") or ""), str(codex.get("thread_id") or ""),
            list(codex.get("turn_ids") or []),
            str((output / "无稿剪辑技术与逐字选择规则.md").resolve()), [], False,
        )

    turn_ids: list[str] = []
    raw_attempts: list[dict[str, Any]] = []
    uncertain_kept_indices: list[int] = []
    conservative_fallback_used = False
    result = None
    client = None
    thread_id = ""
    from .retry import wait_for_retry

    for attempt in range(1, 4):
        try:
            with client_factory() as client:
                thread_id = client.start_thread(
                    cwd=cwd,
                    developer_instructions=DEVELOPER_INSTRUCTIONS,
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
                turn_ids.append(result.turn_id)
                raw_attempts.append({"attempt": attempt, "turn_id": result.turn_id, "content": result.content})
                write_json_atomic(output / "codex-raw-attempts.json", raw_attempts)
                try:
                    first_payload = _decode_model_json(result.content)
                    punctuated_script, kept_indices, validated = validate_auto_script_payload(first_payload, tokens)
                except AutoScriptValidationError as first_error:
                    try:
                        first_payload = _decode_model_json(result.content)
                    except AutoScriptValidationError:
                        first_payload = None
                    repair_prompt = f"""上一次结构化结果没有通过本地强制校验：
{first_error}

请在同一 Thread 中重新返回完整 JSON。仍必须只使用最初 FunASR 表中的字符 ID 和原字；
不得新增、改写、纠错、总结或重排；所有字符必须恰好覆盖一次。"""
                    repair_prompt += "\n\n" + selection_output_contract()
                    repaired = None
                    try:
                        repaired = client.run_turn(
                            thread_id,
                            cwd=cwd,
                            input_text=repair_prompt,
                            output_schema=OUTPUT_SCHEMA,
                            model_id=model_id,
                            reasoning_effort=reasoning_effort,
                            progress=progress,
                            cancel_requested=cancel_requested,
                        )
                        turn_ids.append(repaired.turn_id)
                        raw_attempts.append({"attempt": attempt, "turn_id": repaired.turn_id, "content": repaired.content})
                        write_json_atomic(output / "codex-raw-attempts.json", raw_attempts)
                        result = repaired
                        repaired_payload = _decode_model_json(repaired.content)
                        punctuated_script, kept_indices, validated = validate_auto_script_payload(
                            repaired_payload, tokens,
                        )
                    except (AutoScriptValidationError, CodexAppServerError) as second_error:
                        if isinstance(second_error, CodexAppServerError) and is_transient_app_server_error(second_error):
                            raise
                        try:
                            recovery_payload = _decode_model_json(repaired.content) if repaired is not None else None
                        except AutoScriptValidationError:
                            recovery_payload = first_payload
                        punctuated_script, kept_indices, uncertain_kept_indices, validated = recover_auto_script_payload(
                            recovery_payload,
                            tokens,
                            validation_errors=[str(first_error), str(second_error)],
                        )
                        conservative_fallback_used = True
            break
        except CodexAppServerError as transport_error:
            raw_attempts.append({"attempt": attempt, "error": str(transport_error)})
            write_json_atomic(output / "codex-raw-attempts.json", raw_attempts)
            if attempt < 3 and is_transient_app_server_error(transport_error):
                wait_for_retry(attempt, progress=progress, cancel_requested=cancel_requested)
                continue
            raise CodexAppServerError(
                f"选稿未完成，已保留转写结果并停止视频编码。重新开始同一素材可复用转写。原因：{transport_error}"
            ) from transport_error

    validated["codex"] = {
        "model_id": model_id,
        "reasoning_effort": reasoning_effort,
        "account_label": result.account_label if result is not None else client.account_label,
        "thread_id": thread_id,
        "turn_ids": turn_ids,
        "validation_repair_count": max(0, len(turn_ids) - 1),
        "conservative_fallback_used": conservative_fallback_used,
    }
    write_json_atomic(output / "selection.json", validated)
    if cache is not None and not conservative_fallback_used:
        cache.save_selection(tokens, rule_document, model_id, reasoning_effort, validated)
    generated_path = output / "自动生成正确原稿.md"
    generated_path.write_text(punctuated_script.strip() + "\n", encoding="utf-8")
    return AutoScriptResult(
        punctuated_script=punctuated_script,
        kept_token_indices=kept_indices,
        payload=validated,
        model_id=model_id,
        reasoning_effort=reasoning_effort,
        account_label=result.account_label if result is not None else client.account_label,
        thread_id=thread_id,
        turn_ids=turn_ids,
        rule_document_path=str((output / "无稿剪辑技术与逐字选择规则.md").resolve()),
        uncertain_kept_token_indices=uncertain_kept_indices,
        conservative_fallback_used=conservative_fallback_used,
    )
