# -*- coding: utf-8 -*-
"""Generate 24-frame labeled contact sheet for mandatory visual inspection (SOP v2 Stage 4)."""
import argparse, os, subprocess
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

FFMPEG = str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffmpeg.exe')
FFPROBE = str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffprobe.exe')
if not os.path.exists(FFMPEG): FFMPEG = "ffmpeg"
if not os.path.exists(FFPROBE): FFPROBE = "ffprobe"


def build_sheet(video_path, out_jpg, count=24):
    import json
    info = json.loads(subprocess.check_output([
        FFPROBE, "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height,duration", "-show_entries", "format=duration",
        "-of", "json", video_path
    ]).decode("utf-8"))
    s = info["streams"][0]
    w, h = int(s["width"]), int(s["height"])
    dur = float(s.get("duration") or info["format"].get("duration") or 10.0)
    is_port = h > w
    cols = 6 if is_port else 4
    rows = (count + cols - 1) // cols
    cw = 300 if is_port else 480
    ch = int(round(cw * h / w))
    pad = 8
    sheet = Image.new("RGB", (cols * (cw + pad) + pad, rows * (ch + pad) + pad), (18, 20, 24))
    draw = ImageDraw.Draw(sheet)

    for i in range(count):
        t = (i + 0.5) / count * max(0.1, dur - 0.05)
        raw = subprocess.check_output([
            FFMPEG, "-v", "error", "-ss", f"{t:.3f}", "-i", video_path,
            "-frames:v", "1", "-vf", f"scale={cw}:{ch}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
        ])
        if len(raw) < cw * ch * 3:
            continue
        fr = Image.fromarray(np.frombuffer(raw[:cw * ch * 3], dtype=np.uint8).reshape((ch, cw, 3)))
        r, c = divmod(i, cols)
        x, y = pad + c * (cw + pad), pad + r * (ch + pad)
        sheet.paste(fr, (x, y))
        draw.rectangle([x + 4, y + 4, x + 92, y + 24], fill=(0, 0, 0))
        draw.text((x + 8, y + 7), f"#{i+1:02d} {t:5.2f}s", fill=(120, 245, 180))

    Path(out_jpg).parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_jpg, quality=90)
    print(f"SAVED SHEET ({w}x{h}, {dur:.2f}s): {out_jpg}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("out_jpg")
    ap.add_argument("--count", type=int, default=24)
    args = ap.parse_args()
    build_sheet(args.video, args.out_jpg, args.count)
