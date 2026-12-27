"""Transcribe finished narration into ordered spoken review items."""
from __future__ import annotations

import argparse
import difflib
import json
import subprocess
import sys
import unicodedata
from pathlib import Path


SENTENCE_END = set("。！？!?；;\n")


def is_content(char: str) -> bool:
    return bool(char) and not unicodedata.category(char).startswith(("P", "Z", "C"))


def content_text(text: str) -> str:
    return "".join(char for char in text if is_content(char))


def split_sentences(text: str) -> list[str]:
    result = []
    start = 0
    for index, char in enumerate(text):
        if char in SENTENCE_END or (char in "，,、" and len(content_text(text[start:index])) >= 70):
            part = text[start:index + 1].strip()
            if content_text(part):
                result.append(part)
            start = index + 1
    tail = text[start:].strip()
    if content_text(tail):
        result.append(tail)
    return result


def spoken_chunks(characters: list[dict], raw_text: str, *, split_clauses: bool = False) -> list[dict]:
    if not characters:
        raise ValueError("FunASR 没有识别出可对齐的口播文字。")
    raw_content = content_text(raw_text)
    recognized = "".join(row["char"] for row in characters)
    chunks = []
    if raw_content == recognized:
        start_index = 0
        content_index = 0
        raw_start = 0
        for index, char in enumerate(raw_text):
            if is_content(char):
                content_index += 1
            clause_break = char in "，," and split_clauses
            long_chunk_break = char in "，,、" and content_index - start_index >= 70
            if (char in SENTENCE_END or clause_break or long_chunk_break) and content_index > start_index:
                chunks.append({"text": raw_text[raw_start:index + 1].strip(),
                               "characters": characters[start_index:content_index]})
                start_index = content_index
                raw_start = index + 1
        if content_index > start_index:
            chunks.append({"text": raw_text[raw_start:].strip(), "characters": characters[start_index:]})
    if not chunks:
        chunks = [{"text": recognized, "characters": characters}]
    expanded = []
    for chunk in chunks:
        rows = chunk["characters"]
        if len(rows) <= 120:
            expanded.append(chunk)
            continue
        begin = 0
        for index in range(1, len(rows)):
            pause = int(rows[index]["start_ms"]) - int(rows[index - 1]["end_ms"])
            if (index - begin >= 55 and pause >= 600) or index - begin >= 120:
                expanded.append({"text": "".join(row["char"] for row in rows[begin:index]),
                                 "characters": rows[begin:index]})
                begin = index
        if begin < len(rows):
            expanded.append({"text": "".join(row["char"] for row in rows[begin:]),
                             "characters": rows[begin:]})
    return expanded


def match_strength(original: str, spoken: str) -> float:
    old, new = content_text(original), content_text(spoken)
    if not old or not new:
        return 0.0
    blocks = difflib.SequenceMatcher(None, old, new, autojunk=False).get_matching_blocks()
    common = sum(block.size for block in blocks)
    longest = max((block.size for block in blocks), default=0)
    coverage = common / len(new)
    ratio = 2 * common / (len(old) + len(new))
    if common < 3 or longest < 3 or (coverage < .62 and ratio < .56):
        return 0.0
    return common + ratio * 3


def unit_overlap(original: str, spoken: str) -> tuple[float, int]:
    """How much of this spoken fragment is explained by one existing Unit."""
    old, new = content_text(original), content_text(spoken)
    if not old or not new:
        return 0.0, 0
    blocks = difflib.SequenceMatcher(None, old, new, autojunk=False).get_matching_blocks()
    return sum(block.size for block in blocks) / len(new), max((block.size for block in blocks), default=0)


def align_review_items(unit_texts: list[str], chunks: list[dict], duration_ms: int, *, preserve_chunks: bool = False) -> dict:
    original = [(unit_index, sentence) for unit_index, text in enumerate(unit_texts)
                for sentence in split_sentences(text)]
    count_old, count_new = len(original), len(chunks)

    # Store only the decisions and two score rows so long recordings don't
    # depend on the Python recursion limit.
    decisions = [bytearray(count_new) for _ in original]
    following = [0.0] * (count_new + 1)
    max_join = 1 if preserve_chunks else 3
    for old_index in range(count_old - 1, -1, -1):
        scores = [0.0] * (count_new + 1)
        for new_index in range(count_new - 1, -1, -1):
            score, decision = following[new_index], 0
            if scores[new_index + 1] > score:
                score, decision = scores[new_index + 1], 1
            joined = ""
            for length in range(1, min(max_join, count_new - new_index) + 1):
                joined += chunks[new_index + length - 1]["text"]
                match = match_strength(original[old_index][1], joined)
                if match and match + following[new_index + length] > score:
                    score, decision = match + following[new_index + length], length + 1
            scores[new_index] = score
            decisions[old_index][new_index] = decision
        following = scores

    items = []
    matched_original = set()
    old_index = new_index = 0
    while new_index < count_new:
        decision = 1 if old_index >= count_old else decisions[old_index][new_index]
        if decision == 0:
            old_index += 1
            continue
        if decision > 1:
            length = decision - 1
            selected = chunks[new_index:new_index + length]
            unit_index, original_text = original[old_index]
            kind = "compare"
            matched_original.add(old_index)
            old_index += 1
            new_index += length
        else:
            selected = [chunks[new_index]]
            unit_index, original_text = None, ""
            kind = "new"
            new_index += 1
        rows = [row for chunk in selected for row in chunk["characters"]]
        if not rows:
            continue
        items.append({"id": f"r{len(items) + 1:04d}", "kind": kind,
                      "sourceUnitIndex": unit_index, "originalText": original_text,
                      "text": "".join(chunk["text"] for chunk in selected).strip(),
                      "characters": [{"char": row["char"], "startMs": int(row["start_ms"]),
                                      "endMs": int(row["end_ms"])} for row in rows],
                      "startMs": 0, "endMs": 0})
    # Sentence matching can miss a fragment when FunASR has no punctuation and
    # a long spoken sentence was cut at a timing boundary. Match those fragments
    # against whole original Units before declaring them entirely new material.
    for position, item in enumerate(items):
        if item["kind"] != "new":
            continue
        previous_unit = next((row["sourceUnitIndex"] for row in reversed(items[:position])
                              if row["kind"] == "compare"), None)
        next_unit = next((row["sourceUnitIndex"] for row in items[position + 1:]
                          if row["kind"] == "compare"), None)
        candidates = []
        for unit_index, text in enumerate(unit_texts):
            if previous_unit is not None and unit_index < previous_unit:
                continue
            if next_unit is not None and unit_index > next_unit:
                continue
            coverage, longest = unit_overlap(text, item["text"])
            if coverage >= .5 and longest >= 8:
                candidates.append((coverage, longest, unit_index))
        if not candidates:
            continue
        _, _, unit_index = max(candidates)
        same_unit_sentences = [(index, sentence) for index, (index_unit, sentence) in enumerate(original)
                               if index_unit == unit_index]
        closest_index, closest_text = max(same_unit_sentences,
                                          key=lambda row: unit_overlap(row[1], item["text"]))
        item.update(kind="compare", sourceUnitIndex=unit_index, originalText=closest_text)
        matched_original.add(closest_index)
    if not items:
        raise ValueError("口播文本无法分成可核对的条目。")
    for index, item in enumerate(items):
        item["startMs"] = 0 if index == 0 else item["characters"][0]["startMs"]
        item["endMs"] = (duration_ms if index == len(items) - 1
                         else items[index + 1]["characters"][0]["startMs"])
        if item["endMs"] <= item["startMs"]:
            item["endMs"] = item["startMs"] + 1
    return {"items": items, "unmatchedOriginals": [
        {"sourceUnitIndex": unit_index, "text": text}
        for index, (unit_index, text) in enumerate(original) if index not in matched_original]}


def build_alignment(unit_texts: list[str], transcript: dict, duration_ms: int, *, preserve_chunks: bool = False) -> dict:
    characters = transcript["characters"]
    raw = transcript.get("diagnostics", {}).get("raw_text", "")
    chunks = spoken_chunks(characters, raw, split_clauses=preserve_chunks)
    review = align_review_items(unit_texts, chunks, duration_ms, preserve_chunks=preserve_chunks)
    return {"recognizedText": raw or "".join(row["char"] for row in characters),
            **review, "durationMs": duration_ms,
            "unmatchedOriginalCount": len(review["unmatchedOriginals"])}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--media", required=True)
    parser.add_argument("--units", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    workspace = Path(__file__).resolve().parents[2]
    media = Path(args.media).resolve()
    output = Path(args.output).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    sys.path.insert(0, str(workspace / "自媒体口播神器"))
    from editor.optimizer.asr import LocalFunASR

    ffprobe = workspace / "自媒体口播神器" / "tools" / "ffmpeg" / "bin" / "ffprobe.exe"
    probe = subprocess.run([str(ffprobe), "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(media)], capture_output=True, text=True, check=True)
    duration_ms = round(float(probe.stdout.strip()) * 1000)
    if duration_ms <= 0:
        raise ValueError("媒体文件没有可用时长。")
    model = LocalFunASR(workspace / "自媒体口播神器" / "models" / "funasr")
    _, _, transcript = model.transcribe(media, output.parent / "transcription")
    units = json.loads(Path(args.units).read_text(encoding="utf-8"))
    result = build_alignment([str(row["text"]) for row in units], transcript, duration_ms)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
