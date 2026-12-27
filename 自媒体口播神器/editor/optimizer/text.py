from __future__ import annotations

import re
import unicodedata
from pathlib import Path

from .contracts import ScriptCharacter


PUNCTUATION = set("，。！？、；：,.!?;:\n\r\t（）()【】[]《》<>“”‘’\"'—…· ")
COMMA_PUNCTUATION = set("，、；：,;:")
TERMINAL_PUNCTUATION = set("。！？.!?")
MOJIBAKE_MARKERS = ("锛", "銆", "浜", "鏄", "鐨", "瑙", "鍓", "绋", "鈫")


def _mojibake_score(text: str) -> int:
    return sum(text.count(marker) for marker in MOJIBAKE_MARKERS)


def repair_mojibake(text: str) -> str:
    """Repair the UTF-8-as-GBK text found in the supplied test assets.

    The original file is never rewritten. A conversion is accepted only when it
    measurably removes known mojibake markers.
    """

    before = _mojibake_score(text)
    if before == 0:
        return text
    for encoding in ("gbk", "gb18030"):
        try:
            candidate = text.encode(encoding).decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            continue
        if _mojibake_score(candidate) < before:
            return candidate
    return text


def read_text_auto(path: str | Path) -> str:
    raw = Path(path).read_bytes()
    decoded: str | None = None
    for encoding in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            decoded = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            pass
    if decoded is None:
        decoded = raw.decode("utf-8", errors="replace")
    return repair_mojibake(decoded).strip()


def is_content_character(char: str) -> bool:
    if not char or char in PUNCTUATION:
        return False
    category = unicodedata.category(char)
    return not category.startswith(("P", "Z", "C"))


def normalize_content(text: str) -> str:
    text = unicodedata.normalize("NFKC", repair_mojibake(text))
    return "".join(char for char in text if is_content_character(char))


def parse_script(text: str) -> list[ScriptCharacter]:
    text = unicodedata.normalize("NFKC", repair_mojibake(text))
    result: list[ScriptCharacter] = []
    pending_punctuation = ""
    for char in text:
        if is_content_character(char):
            if pending_punctuation and result:
                result[-1].punctuation_after += pending_punctuation
            pending_punctuation = ""
            index = len(result)
            result.append(ScriptCharacter(f"S{index + 1:04d}", index, char))
        elif char.strip():
            pending_punctuation += char
    if pending_punctuation and result:
        result[-1].punctuation_after += pending_punctuation
    return result


def punctuation_kind(value: str) -> str:
    if any(char in TERMINAL_PUNCTUATION for char in value):
        return "terminal"
    if any(char in COMMA_PUNCTUATION for char in value):
        return "comma"
    return "none"


def safe_stem(value: str) -> str:
    value = re.sub(r"[^\w\-\u4e00-\u9fff]+", "-", value, flags=re.UNICODE).strip("-")
    return value[:60] or "media"
