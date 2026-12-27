"""
preview_sheet.py — 一键抽取 15 / 24 帧全片节奏拼图，供交付前 1:1 肉眼视觉终审。
"""
import math
import os
import sys
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont


def make_preview_sheet(mp4_path, out_jpg, count=20, cols=5):
    cap = cv2.VideoCapture(mp4_path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if n <= 0:
        raise RuntimeError(f"无法读取视频帧：{mp4_path}")

    is_portrait = (h > w)
    tile_w = 270 if is_portrait else 440
    tile_h = int(round(tile_w * h / float(w)))

    idxs = np.linspace(0, max(0, n - 1), count, dtype=int)
    try:
        font = ImageFont.truetype(r"C:\Windows\Fonts\consolab.ttf", 16)
    except Exception:
        font = ImageFont.load_default()

    rows = math.ceil(count / cols)
    sheet = Image.new("RGB", (cols * tile_w, rows * tile_h), (18, 20, 24))
    for i, fi in enumerate(idxs):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            continue
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        tile = Image.fromarray(rgb).resize((tile_w, tile_h), Image.Resampling.LANCZOS)
        d = ImageDraw.Draw(tile)
        t_sec = fi / fps
        lbl = f"#{i+1:02d} {t_sec:.2f}s"
        d.rectangle([4, 4, 130, 25], fill=(16, 18, 22))
        d.text((8, 6), lbl, fill=(255, 240, 90), font=font)
        r, c = divmod(i, cols)
        sheet.paste(tile, (c * tile_w, r * tile_h))

    cap.release()
    os.makedirs(os.path.dirname(os.path.abspath(out_jpg)), exist_ok=True)
    sheet.save(out_jpg, quality=92)
    print(f"[preview_sheet] Saved {count}-frame contact sheet: {out_jpg}")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Usage: python preview_sheet.py <input.mp4> <output.jpg> [count=20] [cols=5]")
        sys.exit(1)
    cnt = int(sys.argv[3]) if len(sys.argv) > 3 else 20
    cls = int(sys.argv[4]) if len(sys.argv) > 4 else 5
    make_preview_sheet(sys.argv[1], sys.argv[2], count=cnt, cols=cls)
