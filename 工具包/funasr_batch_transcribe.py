from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path


ROOT = Path(str(Path(__file__).resolve().parents[1] / "口播素材"))
REPORT_ROOT = Path(str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / 'tmp/funasr_batch'))
OUT = ROOT
TMP = REPORT_ROOT / "_wav"
MODEL_ROOT = Path(str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/models/funasr'))
FFMPEG = Path(str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffmpeg.exe'))


def stamp(ms: int) -> str:
    ms = max(0, int(ms))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1_000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def safe_name(name: str) -> str:
    return re.sub(r"[\\/:*?\"<>|]", "_", Path(name).stem)


def extract_audio(video: Path, wav: Path) -> None:
    wav.parent.mkdir(parents=True, exist_ok=True)
    cmd = [str(FFMPEG), "-y", "-i", str(video), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(wav)]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def write_outputs(video: Path, result: dict, corrections: dict[str, str]) -> dict:
    raw_text = str(result.get("text", ""))
    timestamps = result.get("timestamp") or result.get("timestamps") or []
    # ASR timestamps align to the raw text, while the punctuation model may
    # insert commas/periods into result["text"]. Give inserted punctuation the
    # interval between the previous and next spoken characters.
    timestamp_text = str(result.get("raw_text", raw_text))
    mapped = []
    raw_i = 0
    previous = [0, 0]
    for char in raw_text:
        if raw_i < len(timestamp_text) and char == timestamp_text[raw_i]:
            pair = timestamps[raw_i] if raw_i < len(timestamps) else previous
            pair = [int(pair[0]), int(pair[1])]
            raw_i += 1
            previous = pair
        else:
            next_pair = timestamps[raw_i] if raw_i < len(timestamps) else previous
            pair = [previous[1], int(next_pair[0])]
            if pair[1] < pair[0]:
                pair = previous
        mapped.append((char, pair))
    applied = []
    for bad, good in corrections.items():
        current = "".join(char for char, _ in mapped)
        if bad in current:
            start = current.find(bad)
            old = mapped[start : start + len(bad)]
            span = [min((x[1][0] for x in old), default=0), max((x[1][1] for x in old), default=0)]
            mapped = mapped[:start] + [(char, span) for char in good] + mapped[start + len(bad) :]
            applied.append({"from": bad, "to": good})
    text = "".join(char for char, _ in mapped)
    # FunASR timestamps are per character/token in milliseconds.
    chars = []
    for i, (char, pair) in enumerate(mapped):
        start, end = int(pair[0]), int(pair[1])
        chars.append({"id": i + 1, "char": char, "start_ms": start, "end_ms": end})

    sentences = []
    for item in result.get("sentence_info", []) or []:
        sentences.append({
            "text": item.get("text", ""),
            "start_ms": int(item.get("start", 0)),
            "end_ms": int(item.get("end", 0)),
        })
    if not sentences and text:
        buf = []
        start_ms = chars[0]["start_ms"]
        for char, pair in mapped:
            buf.append(char)
            if char in "。！？!?；;":
                sentences.append({"text": "".join(buf), "start_ms": start_ms, "end_ms": pair[1]})
                buf = []
                start_ms = pair[1]
        if buf:
            sentences.append({"text": "".join(buf), "start_ms": start_ms, "end_ms": chars[-1]["end_ms"]})

    base = safe_name(video.name)
    md_path = OUT / f"{base}_逐字时间戳.md"
    txt_path = OUT / f"{base}_纯净文本.txt"
    json_path = REPORT_ROOT / f"{base}_原始结果.json"

    lines = [f"# {video.stem} - FunASR 逐字时间戳", "", f"- 来源：`{video}`", f"- 原始识别：{raw_text}"]
    if applied:
        lines.append(f"- 已修正：{json.dumps(applied, ensure_ascii=False)}")
    lines += ["", "## 纯净文本", "", text, "", "## 分句时间戳", "", "|序号|开始|结束|文本|", "|---:|---:|---:|---|"]
    for i, s in enumerate(sentences, 1):
        lines.append(f"|{i}|{stamp(s['start_ms'])}|{stamp(s['end_ms'])}|{str(s['text']).replace('|', '\\|')}|")
    lines += ["", "## 逐字时间戳", "", "|ID|字|开始|结束|开始毫秒|结束毫秒|", "|---:|:---:|---:|---:|---:|---:|"]
    for c in chars:
        lines.append(f"|{c['id']}|{c['char'].replace('|', '\\|')}|{stamp(c['start_ms'])}|{stamp(c['end_ms'])}|{c['start_ms']}|{c['end_ms']}|")

    md_path.write_text("\n".join(lines) + "\n", encoding="utf-8-sig")
    txt_path.write_text(text + "\n", encoding="utf-8-sig")
    json_path.write_text(json.dumps({"video": str(video), "raw_text": raw_text, "text": text, "timestamp": timestamps, "sentence_info": result.get("sentence_info", []), "corrections": applied}, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"video": video.name, "text": text, "text_chars": len(text), "timestamp_count": len(timestamps), "corrections": applied, "md": str(md_path), "txt": str(txt_path)}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    TMP.mkdir(parents=True, exist_ok=True)
    REPORT_ROOT.mkdir(parents=True, exist_ok=True)
    corrections_path = REPORT_ROOT / "人工修正词典.json"
    corrections = json.loads(corrections_path.read_text(encoding="utf-8")) if corrections_path.exists() else {}

    if "--postprocess" in sys.argv:
        for json_path in sorted(REPORT_ROOT.glob("*_原始结果.json")):
            raw = json.loads(json_path.read_text(encoding="utf-8"))
            write_outputs(ROOT / (json_path.stem.removesuffix("_原始结果") + ".mp4"), raw, corrections)
        print(json.dumps({"mode": "postprocess", "corrections": corrections, "out": str(OUT)}, ensure_ascii=False, indent=2))
        return

    if "--repunc" in sys.argv:
        from funasr import AutoModel

        punc_model = AutoModel(model=str(MODEL_ROOT / "ct-punc"), device="cpu", disable_update=True)
        for json_path in sorted(REPORT_ROOT.glob("*_原始结果.json")):
            raw = json.loads(json_path.read_text(encoding="utf-8"))
            punctuated = punc_model.generate(input=str(raw.get("raw_text", raw.get("text", ""))))[0].get("text", "")
            result = {"raw_text": raw.get("raw_text", ""), "text": punctuated, "timestamp": raw.get("timestamp", [])}
            video = ROOT / (json_path.stem.removesuffix("_原始结果") + ".mp4")
            item = write_outputs(video, result, corrections)
            raw["text_before_repunctuation"] = raw.get("text", "")
            raw["text"] = item["text"] if "text" in item else punctuated
            raw["punctuation_pass"] = "FunASR ct-punc second pass"
            json_path.write_text(json.dumps(raw, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps({"mode": "repunc", "out": str(OUT)}, ensure_ascii=False, indent=2))
        return

    from funasr import AutoModel

    model = AutoModel(
        model=str(MODEL_ROOT / "paraformer-vad-punc"),
        vad_model=str(MODEL_ROOT / "fsmn-vad"),
        punc_model=str(MODEL_ROOT / "ct-punc"),
        device="cpu",
        disable_update=True,
    )
    videos = sorted(ROOT.glob("*.mp4"))
    summary = []
    for n, video in enumerate(videos, 1):
        print(f"[{n}/{len(videos)}] {video.name}", flush=True)
        wav = TMP / f"{safe_name(video.name)}.wav"
        extract_audio(video, wav)
        result = model.generate(input=str(wav), batch_size_s=300, sentence_timestamp=True, return_raw_text=True)
        item = result[0] if isinstance(result, list) else result
        summary.append(write_outputs(video, item, corrections))
    (REPORT_ROOT / "批量转写汇总.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"count": len(summary), "out": str(OUT), "report": str(REPORT_ROOT)}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
