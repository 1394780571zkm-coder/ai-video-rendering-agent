"""Hash-bound UTF-16 annotations shared with the writing assistant."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any


def validated_annotations(text: str, value: Any) -> dict[str, Any]:
    if not isinstance(value, dict) or value.get("version") != 1 or value.get("offsetEncoding") != "utf-16":
        return {}
    if value.get("sha256") != hashlib.sha256(text.encode("utf-8")).hexdigest():
        return {}
    encoded = text.encode("utf-16-le")
    ranges = []
    for item in value.get("onCameraRanges", []):
        if not isinstance(item, dict):
            continue
        start, end = item.get("start"), item.get("end")
        if type(start) is not int or type(end) is not int or not 0 <= start < end <= len(encoded) // 2:
            continue
        try:
            selected = encoded[start * 2:end * 2].decode("utf-16-le")
        except UnicodeDecodeError:
            continue
        if selected == item.get("text"):
            ranges.append({"start": start, "end": end, "text": selected})
    return {**value, "onCameraRanges": ranges}


def read_annotations(path: Path, text: str) -> dict[str, Any]:
    try:
        value = json.loads(Path(str(path) + ".reading.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return validated_annotations(text, value)


def matching_shared_article(path: Path, text: str) -> Path | None:
    if path.parent.parent.name != "项目" or path.suffix.lower() != ".md":
        return None
    shared = path.parent.parent.parent / "口播原稿" / f"{path.parent.name}.md"
    try:
        return shared if shared.read_text(encoding="utf-8-sig") == text else None
    except (OSError, UnicodeError):
        return None


def read_source_annotations(path: Path, text: str) -> dict[str, Any]:
    direct = read_annotations(path, text)
    if direct:
        return direct
    shared = matching_shared_article(path, text)
    return read_annotations(shared, text) if shared else {}


def cue_camera_flags(text: str, cues: list[str], value: Any) -> list[list[bool]]:
    annotations = validated_annotations(text, value)
    ranges = annotations.get("onCameraRanges", [])
    characters = []
    offset = 0
    for char in text:
        size = len(char.encode("utf-16-le")) // 2
        if not char.isspace():
            characters.append((char, any(item["start"] <= offset and offset + size <= item["end"] for item in ranges)))
        offset += size
    cursor = 0
    result = []
    for cue in cues:
        fragment = characters[cursor:cursor + len(cue)]
        result.append([flag for _, flag in fragment] if "".join(char for char, _ in fragment) == cue else [False] * len(cue))
        cursor += len(cue)
    return result
