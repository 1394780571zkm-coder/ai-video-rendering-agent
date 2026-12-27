"""Use the same offline word timing model as the narration workbench."""
import json
import os
from pathlib import Path
import sys

base, source, output = map(Path, sys.argv[1:])
sys.path.insert(0, str(base / "editor"))
os.environ["PATH"] = str(base / "tools/ffmpeg/bin") + os.pathsep + os.environ["PATH"]
from optimizer.asr import LocalFunASR

_, tokens, payload = LocalFunASR(base / "models/funasr").transcribe(source, output)
from optimizer.text import is_content_character

breaks = set()
count = 0
for char in payload["diagnostics"]["raw_text"]:
    if is_content_character(char):
        count += 1
    elif char in "。！？；.!?;":
        breaks.add(count)
if count != len(tokens):
    breaks.clear()

sentences = []
for i, token in enumerate(tokens):
    if not i or i in breaks or token.start_ms - tokens[i-1].end_ms >= 360 or len(sentences[-1]["text"]) >= 45:
        sentences.append(dict(start=token.start_ms / 1000, text=""))
    sentences[-1]["text"] += token.char
    sentences[-1]["end"] = token.end_ms / 1000
(output / "timing.json").write_text(json.dumps(sentences, ensure_ascii=False), encoding="utf8")
