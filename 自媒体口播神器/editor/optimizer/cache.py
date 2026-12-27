from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from .contracts import CharacterToken
from .process import write_json_atomic


def file_digest(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def _key(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def read_object(path: Path) -> dict[str, Any] | None:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else None
    except (OSError, ValueError):
        return None


def transcription_tokens(payload: dict[str, Any]) -> list[CharacterToken]:
    # Only raw ASR fields enter a new run; alignment decisions must never leak in.
    tokens = [CharacterToken(**{key: item[key] for key in ("id", "index", "char", "start_ms", "end_ms")}) for item in payload["characters"]]
    if not tokens or "".join(token.char for token in tokens) != payload["recognized_text"]:
        raise ValueError("Invalid cached transcription text")
    for index, token in enumerate(tokens):
        if token.index != index or token.id != f"A{index + 1:04d}" or len(token.char) != 1 or not 0 <= token.start_ms < token.end_ms:
            raise ValueError("Invalid cached transcription timestamps")
        if index and token.start_ms < tokens[index - 1].start_ms:
            raise ValueError("Unordered cached transcription")
    return tokens


class EditCache:
    def __init__(self, runs_root: Path) -> None:
        self.runs_root = runs_root
        self.root = runs_root / ".edit-cache"
        self.transcription_key: str | None = None
        self.reused: dict[str, str] = {}

    def load_transcription(self, wav: Path, model_root: Path) -> dict[str, Any] | None:
        audio_hash = file_digest(wav)
        models = [(str(path.relative_to(model_root)), path.stat().st_size, path.stat().st_mtime_ns)
                  for path in sorted(model_root.rglob("*")) if path.is_file()]
        self.transcription_key = _key(["funasr-cache-v1", audio_hash, str(model_root), models])
        cache_path = self.root / "transcription" / f"{self.transcription_key}.json"
        candidates = [cache_path, *self.runs_root.glob("*/result/transcription/source-transcription.json")]
        for candidate in candidates:
            payload = read_object(candidate)
            if payload is None:
                continue
            try:
                transcription_tokens(payload)
                if candidate != cache_path:
                    previous_wav = candidate.with_name("source-16k-mono.wav")
                    previous_input = read_object(candidate.parents[1] / "input.json") or {}
                    if str(model_root) != previous_input.get("model_root"):
                        continue
                    if previous_wav.resolve() == wav.resolve() or previous_wav.stat().st_size != wav.stat().st_size:
                        continue
                    # Older runs lack hashes. Verify the audio bytes before importing.
                    if file_digest(previous_wav) != audio_hash:
                        continue
                    # Do not import transcripts created before these model weights changed.
                    if models and max(item[2] for item in models) > candidate.stat().st_mtime_ns:
                        continue
                self.reused["transcription"] = str(candidate)
                self.save_transcription(payload)
                return payload
            except (OSError, ValueError, TypeError, KeyError):
                continue
        return None

    def save_transcription(self, payload: dict[str, Any]) -> None:
        if self.transcription_key:
            transcription_tokens(payload)
            write_json_atomic(self.root / "transcription" / f"{self.transcription_key}.json", payload)

    def selection_key(self, tokens: list[CharacterToken], rule: str, model: str, effort: str) -> str:
        from .no_script import DEVELOPER_INSTRUCTIONS, OUTPUT_SCHEMA
        return _key(["selection-cache-v1", [(t.id, t.char, t.start_ms, t.end_ms) for t in tokens], rule, model, effort, DEVELOPER_INSTRUCTIONS, OUTPUT_SCHEMA])

    def load_selection(self, tokens: list[CharacterToken], rule: str, model: str, effort: str) -> dict[str, Any] | None:
        from .no_script import validate_auto_script_payload
        cache_path = self.root / "selection" / f"{self.selection_key(tokens, rule, model, effort)}.json"
        candidates = [cache_path, *self.runs_root.glob("*/result/generated-script/selection.json")]
        for candidate in candidates:
            payload = read_object(candidate)
            if payload is None:
                continue
            try:
                codex = payload.get("codex") or {}
                validation = payload.get("validation") or {}
                if codex.get("conservative_fallback_used") or validation.get("conservative_recovery_used") or validation.get("strict_validation_passed") is False:
                    continue
                # Zero-deletion drafts must get a fresh selection on a new run.
                if not payload.get("deleted_ranges"):
                    continue
                if codex.get("model_id") != model or codex.get("reasoning_effort") != effort:
                    continue
                if candidate != cache_path:
                    attempts_path = candidate.parents[1] / "selection-attempts.json"
                    if attempts_path.is_file():
                        attempts = json.loads(attempts_path.read_text(encoding="utf-8"))
                        if any(
                            item.get("first_thread_id") == codex.get("thread_id")
                            and item.get("deleted_character_count") == 0
                            for item in attempts
                        ):
                            continue
                    previous_rule = candidate.with_name("无稿剪辑技术与逐字选择规则.md").read_text(encoding="utf-8")
                    if previous_rule != rule:
                        continue
                    transcription = read_object(candidate.parents[1] / "transcription" / "source-transcription.json") or {}
                    previous = transcription_tokens(transcription)
                    if [(t.id, t.char, t.start_ms, t.end_ms) for t in tokens] != [(t.id, t.char, t.start_ms, t.end_ms) for t in previous]:
                        continue
                validate_auto_script_payload(payload, tokens)
                self.reused["selection"] = str(candidate)
                self.save_selection(tokens, rule, model, effort, payload)
                return payload
            except (OSError, ValueError, TypeError, KeyError):
                continue
        return None

    def save_selection(self, tokens: list[CharacterToken], rule: str, model: str, effort: str, payload: dict[str, Any]) -> None:
        if (
            (payload.get("codex") or {}).get("conservative_fallback_used")
            or not payload.get("deleted_ranges")
        ):
            return
        write_json_atomic(self.root / "selection" / f"{self.selection_key(tokens, rule, model, effort)}.json", payload)

    def discard_selection(self, tokens: list[CharacterToken], rule: str, model: str, effort: str) -> None:
        """Invalidate a draft whose independent review restored every character."""
        path = self.root / "selection" / f"{self.selection_key(tokens, rule, model, effort)}.json"
        path.unlink(missing_ok=True)
        self.reused.pop("selection", None)
